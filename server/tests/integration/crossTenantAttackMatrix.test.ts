import { type PipelineStage, Types } from 'mongoose';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  createTenantJobHandler,
  enqueueTenantJob,
  type TenantJobPayloadWrapper,
} from '@/jobs/tenantJobContext.js';
import { buildTenantScopedPopulate } from '@/repositories/baseTenantRepository.js';
import { AppError } from '@/utils/appError.js';
import { runWithPlatformContext, runWithTenantContext } from '@/utils/tenantContext.js';
import { assertSameFirmReferences } from '@/utils/tenantScope.js';

import {
  createMultiFirmIsolationHarness,
  HARNESS_IDS,
  type MultiFirmIsolationHarness,
} from '../helpers/multiFirmIsolationHarness.js';

const FORBIDDEN_TRACKING_KEYS = new Set(['ip', 'ipaddress', 'useragent', 'deviceid']);

function collectForbiddenTrackingKeys(value: unknown, visited = new WeakSet<object>()): string[] {
  if (value === null || typeof value !== 'object') {
    return [];
  }
  if (visited.has(value)) {
    return [];
  }
  visited.add(value);
  const found: string[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      found.push(...collectForbiddenTrackingKeys(item, visited));
    }
    return found;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_TRACKING_KEYS.has(key.toLowerCase())) {
      found.push(key);
    }
    found.push(...collectForbiddenTrackingKeys(entry, visited));
  }
  return found;
}

async function waitForJob(harness: MultiFirmIsolationHarness, jobId: string) {
  for (let i = 0; i < 60; i += 1) {
    const status = await harness.queue.getJobStatus(jobId);
    if (status && (status.status === 'completed' || status.status === 'failed')) {
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

const activeHarnesses: MultiFirmIsolationHarness[] = [];

function spawnHarness(): MultiFirmIsolationHarness {
  const h = createMultiFirmIsolationHarness();
  activeHarnesses.push(h);
  return h;
}

afterEach(async () => {
  while (activeHarnesses.length > 0) {
    await activeHarnesses.pop()!.close();
  }
});

describe('P014.4 cross-tenant attack matrix & 3-firm isolation suite', () => {
  it('Vector 1 — isolates concurrent list reads and blocks query/body/header tenant spoofing (incl. own firmId)', async () => {
    const h = spawnHarness();

    const [resA, resB] = await Promise.all([
      request(h.app)
        .get('/api/v1/private/projects?delayMs=25')
        .set('Authorization', `Bearer ${h.tokens.firmA}`),
      request(h.app)
        .get('/api/v1/private/projects?delayMs=2')
        .set('Authorization', `Bearer ${h.tokens.firmB}`),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const idsA = (resA.body.data.items as Array<{ _id: string }>).map((d) => d._id);
    const idsB = (resB.body.data.items as Array<{ _id: string }>).map((d) => d._id);
    expect(idsA).toEqual([
      HARNESS_IDS.private.firmA.project,
      HARNESS_IDS.private.firmA.projectWithCrossFirmRef,
    ]);
    expect(idsB).toEqual([HARNESS_IDS.private.firmB.project]);
    expect(JSON.stringify(resA.body)).not.toContain(HARNESS_IDS.private.firmB.project);
    expect(JSON.stringify(resB.body)).not.toContain(HARNESS_IDS.private.firmA.project);

    const spoofAttempts = [
      request(h.app)
        .get(`/api/v1/private/projects?firmId=${HARNESS_IDS.firms.B}`)
        .set('Authorization', `Bearer ${h.tokens.firmA}`),
      request(h.app)
        .get(`/api/v1/private/projects?firm_id=${HARNESS_IDS.firms.B}`)
        .set('Authorization', `Bearer ${h.tokens.firmA}`),
      request(h.app)
        .get(`/api/v1/private/projects?tenantId=${HARNESS_IDS.firms.B}`)
        .set('Authorization', `Bearer ${h.tokens.firmA}`),
      request(h.app)
        .get(`/api/v1/private/projects?tenant_id=${HARNESS_IDS.firms.B}`)
        .set('Authorization', `Bearer ${h.tokens.firmA}`),
      request(h.app)
        .get(`/api/v1/private/projects?firmId=${HARNESS_IDS.firms.A}`)
        .set('Authorization', `Bearer ${h.tokens.firmA}`),
      request(h.app)
        .post('/api/v1/private/projects/search')
        .set('Authorization', `Bearer ${h.tokens.firmA}`)
        .send({ filter: { nested: { firmId: HARNESS_IDS.firms.B } } }),
      request(h.app)
        .get('/api/v1/private/projects')
        .set('Authorization', `Bearer ${h.tokens.firmA}`)
        .set('X-Firm-Id', HARNESS_IDS.firms.B),
      request(h.app)
        .get('/api/v1/private/projects')
        .set('Authorization', `Bearer ${h.tokens.firmA}`)
        .set('X-Tenant-Id', HARNESS_IDS.firms.B),
    ];

    const responses = await Promise.all(spoofAttempts);
    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);
      expect(JSON.stringify(res.body)).not.toContain(HARNESS_IDS.firms.B);
      expect(JSON.stringify(res.body)).not.toContain(HARNESS_IDS.firms.A);
      expect(collectForbiddenTrackingKeys(res.body)).toEqual([]);
    }
  });

  it('Vector 2 — blocks direct ObjectId guessing across 7 private collections with zero existence side channel (TEN-001)', async () => {
    const h = spawnHarness();

    const targets: Array<{ slug: string; firmBId: string }> = [
      { slug: 'projects', firmBId: HARNESS_IDS.private.firmB.project },
      { slug: 'invoices', firmBId: HARNESS_IDS.private.firmB.invoice },
      { slug: 'client-payments', firmBId: HARNESS_IDS.private.firmB.clientPayment },
      { slug: 'counsel-payments', firmBId: HARNESS_IDS.private.firmB.counselPayment },
      { slug: 'documents', firmBId: HARNESS_IDS.private.firmB.document },
      { slug: 'journal-entries', firmBId: HARNESS_IDS.private.firmB.journalEntry },
      { slug: 'client-profiles', firmBId: HARNESS_IDS.private.firmB.clientProfile },
    ];

    for (const { slug, firmBId } of targets) {
      const [probeCrossFirm, probeMissing] = await Promise.all([
        request(h.app)
          .get(`/api/v1/private/${slug}/${firmBId}`)
          .set('Authorization', `Bearer ${h.tokens.firmA}`),
        request(h.app)
          .get(`/api/v1/private/${slug}/${HARNESS_IDS.nonexistentId}`)
          .set('Authorization', `Bearer ${h.tokens.firmA}`),
      ]);

      expect(probeCrossFirm.status).toBe(404);
      expect(probeMissing.status).toBe(404);
      expect(probeCrossFirm.body.error.code).toBe(probeMissing.body.error.code);
      expect(probeCrossFirm.body.error.message).toBe(probeMissing.body.error.message);
      expect(probeCrossFirm.body.error.message).toBe('Resource not found');
      expect(JSON.stringify(probeCrossFirm.body)).not.toContain(firmBId);
    }

    // Cross-firm PATCH & soft-DELETE leave Firm B's document untouched
    const patchRes = await request(h.app)
      .patch(`/api/v1/private/projects/${HARNESS_IDS.private.firmB.project}`)
      .set('Authorization', `Bearer ${h.tokens.firmA}`)
      .send({ $set: { title: 'Tampered By A' } });
    expect(patchRes.status).toBe(404);

    const deleteRes = await request(h.app)
      .delete(`/api/v1/private/projects/${HARNESS_IDS.private.firmB.project}`)
      .set('Authorization', `Bearer ${h.tokens.firmA}`);
    expect(deleteRes.status).toBe(404);

    const firmBStored = h.stores
      .get(COLLECTIONS.PROJECTS)
      ?.find((d) => (d._id as Types.ObjectId).toHexString() === HARNESS_IDS.private.firmB.project);
    expect(firmBStored?.title).toBe('Firm B Secret Project');
    expect(firmBStored?.isDeleted).toBe(false);
  });

  it('Vector 3 — blocks write & foreign-key spoofing across HTTP, repository operators, and same-firm reference checks (TEN-002)', async () => {
    const h = spawnHarness();

    // HTTP POST/PATCH carrying firmId: firmB -> 403
    const createSpoof = await request(h.app)
      .post('/api/v1/private/projects')
      .set('Authorization', `Bearer ${h.tokens.firmA}`)
      .send({ title: 'Spoofed', firmId: HARNESS_IDS.firms.B });
    expect(createSpoof.status).toBe(403);
    expect(createSpoof.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);

    const patchSpoof = await request(h.app)
      .patch(`/api/v1/private/projects/${HARNESS_IDS.private.firmA.project}`)
      .set('Authorization', `Bearer ${h.tokens.firmA}`)
      .send({ $set: { firmId: HARNESS_IDS.firms.B } });
    expect(patchSpoof.status).toBe(403);
    expect(patchSpoof.body.error.code).toBe(ERROR_CODES.TENANT_ISOLATION_VIOLATION);

    // Legitimate POST stamps session firmId only
    const legitCreate = await request(h.app)
      .post('/api/v1/private/projects')
      .set('Authorization', `Bearer ${h.tokens.firmA}`)
      .send({
        title: 'Clean A Project',
        clientProfileId: HARNESS_IDS.private.firmA.clientProfile,
        counselProfileId: HARNESS_IDS.private.firmA.counselProfile,
        sharedClientId: HARNESS_IDS.shared.clientPublicA,
        sharedCaseId: HARNESS_IDS.shared.caseRestrictedA,
        globalReferenceId: HARNESS_IDS.shared.forumActive,
      });
    expect(legitCreate.status).toBe(201);
    expect(legitCreate.body.data.firmId).toBe(HARNESS_IDS.firms.A);

    // Cross-firm private FK, opt-out shared client, and unauthorized restricted case rejected (neutral 404)
    const badFkRequests = [
      { title: 'Bad Client FK', clientProfileId: HARNESS_IDS.private.firmB.clientProfile },
      { title: 'Bad Counsel FK', counselProfileId: HARNESS_IDS.private.firmB.counselProfile },
      { title: 'Opt-Out Shared Client', sharedClientId: HARNESS_IDS.shared.clientPrivateB },
      { title: 'Inactive Forum Ref', globalReferenceId: HARNESS_IDS.shared.forumInactive },
    ];
    for (const payload of badFkRequests) {
      const res = await request(h.app)
        .post('/api/v1/private/projects')
        .set('Authorization', `Bearer ${h.tokens.firmA}`)
        .send(payload);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.NOT_FOUND);
      expect(res.body.error.message).toBe('Referenced resource not found');
    }

    const badRestrictedFk = await request(h.app)
      .post('/api/v1/private/projects')
      .set('Authorization', `Bearer ${h.tokens.firmB}`)
      .send({ title: 'Unauthorized Restricted', sharedCaseId: HARNESS_IDS.shared.caseRestrictedA });
    expect(badRestrictedFk.status).toBe(404);
    expect(badRestrictedFk.body.error.message).toBe('Referenced resource not found');

    // Direct repository update operators tampering with firmId rejected
    await runWithTenantContext(h.contexts.firmA, async () => {
      const badUpdates: unknown[] = [
        { $set: { firmId: HARNESS_IDS.firms.B } },
        { $setOnInsert: { firmId: HARNESS_IDS.firms.B } },
        { $unset: { firmId: '' } },
        { $rename: { title: 'firmId' } },
        { $expr: { $eq: ['$firmId', HARNESS_IDS.firms.B] } },
        [{ $set: { title: 'pipeline-bypass' } }],
      ];
      for (const bad of badUpdates) {
        await expect(
          h.privateRepos.projects.updateById(
            HARNESS_IDS.private.firmA.project,
            bad as Record<string, unknown>,
          ),
        ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
        await expect(
          h.privateRepos.projects.updateOne(
            { _id: new Types.ObjectId(HARNESS_IDS.private.firmA.project) },
            bad as Record<string, unknown>,
          ),
        ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
      }

      // Direct assertSameFirmReferences integration
      await expect(
        assertSameFirmReferences(
          [{ field: 'clientProfileId', id: HARNESS_IDS.private.firmB.clientProfile }],
          h.privateRefVerifier,
          { globalVerifier: h.globalRefVerifier },
        ),
      ).rejects.toMatchObject({ statusCode: 404, code: ERROR_CODES.NOT_FOUND });
    });
  });

  it('Vector 4 — enforces shared directory consent, restricted cases, aliases, links, and tampering guards (TEN-003..TEN-006, CASE-04/05)', async () => {
    const h = spawnHarness();

    // TEN-003: Firm B sees Firm A's sharingConsent:true basic identity only (no private sentinels)
    const ten003 = await request(h.app)
      .get('/api/v1/shared/clients?mode=globalSearch')
      .set('Authorization', `Bearer ${h.tokens.firmB}`);
    expect(ten003.status).toBe(200);
    expect(ten003.body.data.count).toBe(1);
    const publicClient = ten003.body.data.items[0] as Record<string, unknown>;
    expect(publicClient.sharedClientCode).toBe('SC-0001');
    for (const forbidden of [
      'privateOwnerFirmId',
      'createdByFirmId',
      'gstin',
      'pan',
      'billingNameOverride',
      'client_profiles',
    ]) {
      expect(publicClient[forbidden]).toBeUndefined();
    }

    // TEN-004: Firm B searches Firm A's sharingConsent:false client across name/email/phone/code/_id
    for (const query of [
      'Stealth Holdings Pvt Ltd',
      'stealth@private.example',
      '9876543210',
      'SC-0002',
    ]) {
      const res = await request(h.app)
        .get(`/api/v1/shared/clients?mode=firmAccessible&q=${encodeURIComponent(query)}`)
        .set('Authorization', `Bearer ${h.tokens.firmB}`);
      expect(res.status).toBe(200);
      expect(res.body.data.items).toEqual([]);
      expect(res.body.data.count).toBe(0);
    }
    const ten004Direct = await request(h.app)
      .get(`/api/v1/shared/clients/${HARNESS_IDS.shared.clientPrivateA}`)
      .set('Authorization', `Bearer ${h.tokens.firmB}`);
    expect(ten004Direct.status).toBe(404);
    expect(ten004Direct.body.error.message).toBe('Resource not found');

    // Owner Firm A retains access in firmAccessible mode
    const ownerAccess = await request(h.app)
      .get(`/api/v1/shared/clients/${HARNESS_IDS.shared.clientPrivateA}?mode=firmAccessible`)
      .set('Authorization', `Bearer ${h.tokens.firmA}`);
    expect(ownerAccess.status).toBe(200);
    expect(ownerAccess.body.data.sharedClientCode).toBe('SC-0002');
    expect(ownerAccess.body.data.privateOwnerFirmId).toBeUndefined();

    // TEN-005: Firm B cannot discover Firm A's restricted case via globalSearch, aliases, or direct ID
    const ten005Global = await request(h.app)
      .get('/api/v1/shared/cases?mode=globalSearch')
      .set('Authorization', `Bearer ${h.tokens.firmB}`);
    expect(ten005Global.status).toBe(200);
    expect(JSON.stringify(ten005Global.body)).not.toContain(HARNESS_IDS.shared.caseRestrictedA);

    for (const q of ['in-camera secret alpha', 'secret-cnr-999']) {
      const aliasRes = await request(h.app)
        .get(`/api/v1/shared/case-aliases?mode=firmAccessible&q=${encodeURIComponent(q)}`)
        .set('Authorization', `Bearer ${h.tokens.firmB}`);
      expect(aliasRes.status).toBe(200);
      expect(aliasRes.body.data.items).toEqual([]);
      expect(aliasRes.body.data.total).toBe(0);
    }
    const ten005Direct = await request(h.app)
      .get(`/api/v1/shared/cases/${HARNESS_IDS.shared.caseRestrictedA}?mode=firmAccessible`)
      .set('Authorization', `Bearer ${h.tokens.firmB}`);
    expect(ten005Direct.status).toBe(404);

    // TEN-006: Authorized Firm C sees ONLY public allowlisted fields in firmAccessible mode, still hidden in globalSearch
    const ten006Direct = await request(h.app)
      .get(`/api/v1/shared/cases/${HARNESS_IDS.shared.caseRestrictedA}?mode=firmAccessible`)
      .set('Authorization', `Bearer ${h.tokens.firmC}`);
    expect(ten006Direct.status).toBe(200);
    expect(ten006Direct.body.data.sharedCaseCode).toBe('SCA-0003');
    for (const forbidden of [
      'creatorFirmId',
      'authorizedFirmIds',
      'projects',
      'fileNumber',
      'internalSynopsis',
    ]) {
      expect(ten006Direct.body.data[forbidden]).toBeUndefined();
    }
    const ten006Alias = await request(h.app)
      .get('/api/v1/shared/case-aliases?mode=firmAccessible&q=secret-cnr-999')
      .set('Authorization', `Bearer ${h.tokens.firmC}`);
    expect(ten006Alias.status).toBe(200);
    expect(ten006Alias.body.data.total).toBe(1);

    const ten006Global = await request(h.app)
      .get('/api/v1/shared/cases?mode=globalSearch')
      .set('Authorization', `Bearer ${h.tokens.firmC}`);
    expect(JSON.stringify(ten006Global.body)).not.toContain(HARNESS_IDS.shared.caseRestrictedA);

    // CASE-05: Dual-endpoint link visibility
    const linksB = await request(h.app)
      .get('/api/v1/shared/case-links')
      .set('Authorization', `Bearer ${h.tokens.firmB}`);
    const linksC = await request(h.app)
      .get('/api/v1/shared/case-links')
      .set('Authorization', `Bearer ${h.tokens.firmC}`);
    expect((linksB.body.data.items as Array<{ _id: string }>).map((l) => l._id)).toEqual([
      HARNESS_IDS.shared.linkPublicToPublic,
    ]);
    expect((linksC.body.data.items as Array<{ _id: string }>).map((l) => l._id).sort()).toEqual([
      HARNESS_IDS.shared.linkPublicToPublic,
      HARNESS_IDS.shared.linkPublicToRestricted,
    ]);

    // Filter & projection tampering on SharedDirectoryRepository fails closed
    await runWithTenantContext(h.contexts.firmB, async () => {
      await expect(
        h.sharedRepos.sharedCases.findMany({
          $or: [{ isRestricted: false }, { isRestricted: true }],
        }),
      ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
      await expect(
        h.sharedRepos.sharedClients.findMany({ sharingConsent: false }),
      ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
      await expect(
        h.sharedRepos.sharedCases.findMany({}, { projection: { authorizedFirmIds: 1 } }),
      ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
      await expect(
        h.sharedRepos.sharedClients.findMany(
          {},
          { projection: { privateOwnerFirmId: 1, projects: 1 } },
        ),
      ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
    });
  });

  it('Vector 5 — eliminates count and exists side channels across private and shared collections', async () => {
    const h = spawnHarness();

    const statsA = await request(h.app)
      .get(`/api/v1/private/invoices/meta/stats?existsId=${HARNESS_IDS.private.firmB.invoice}`)
      .set('Authorization', `Bearer ${h.tokens.firmA}`);
    expect(statsA.status).toBe(200);
    expect(statsA.body.data.count).toBe(1);
    expect(statsA.body.data.exists).toBe(false);

    const clientsB = await request(h.app)
      .get('/api/v1/shared/clients?mode=firmAccessible')
      .set('Authorization', `Bearer ${h.tokens.firmB}`);
    expect(clientsB.status).toBe(200);
    // Firm B sees public client A + its own private client B (NOT Firm A private client)
    expect(clientsB.body.data.count).toBe((clientsB.body.data.items as unknown[]).length);
    expect(clientsB.body.data.count).toBe(2);

    const casesB = await request(h.app)
      .get('/api/v1/shared/cases?mode=firmAccessible')
      .set('Authorization', `Bearer ${h.tokens.firmB}`);
    expect(casesB.status).toBe(200);
    expect(casesB.body.data.count).toBe((casesB.body.data.items as unknown[]).length);
    expect(casesB.body.data.count).toBe(2); // Public A + Public B (NOT Restricted A)
  });

  it('Vector 6 — isolates sync export bundles and aborts revoked async export jobs without producing artifacts', async () => {
    const h = spawnHarness();

    const exportA = await request(h.app)
      .post('/api/v1/exports/bundle')
      .set('Authorization', `Bearer ${h.tokens.firmA}`)
      .send({ sharedMode: 'globalSearch' });
    expect(exportA.status).toBe(200);
    const bodyStr = JSON.stringify(exportA.body);
    expect(bodyStr).toContain(HARNESS_IDS.private.firmA.invoice);
    expect(bodyStr).not.toContain(HARNESS_IDS.private.firmB.invoice);
    expect(bodyStr).not.toContain(HARNESS_IDS.private.firmB.project);
    expect(bodyStr).not.toContain(HARNESS_IDS.shared.clientPrivateB);
    expect(bodyStr).not.toContain(HARNESS_IDS.shared.caseRestrictedA);

    // Async export fails closed when firm suspended, user deactivated, authzVersion bumped, or authorizeJob denied
    const revocationCases: Array<{
      name: string;
      mutate: () => void;
      restore: () => void;
    }> = [
      {
        name: 'firm suspended before worker runs',
        mutate: () => {
          h.mutableFirms.get(HARNESS_IDS.firms.A)!.status = 'suspended';
        },
        restore: () => {
          h.mutableFirms.get(HARNESS_IDS.firms.A)!.status = 'active';
        },
      },
      {
        name: 'user deactivated before worker runs',
        mutate: () => {
          h.mutableUsers.get(`${HARNESS_IDS.firms.A}:${HARNESS_IDS.users.A}`)!.status = 'inactive';
        },
        restore: () => {
          h.mutableUsers.get(`${HARNESS_IDS.firms.A}:${HARNESS_IDS.users.A}`)!.status = 'active';
        },
      },
      {
        name: 'authzVersion incremented before worker runs',
        mutate: () => {
          h.mutableUsers.get(`${HARNESS_IDS.firms.A}:${HARNESS_IDS.users.A}`)!.authzVersion = 9;
        },
        restore: () => {
          h.mutableUsers.get(`${HARNESS_IDS.firms.A}:${HARNESS_IDS.users.A}`)!.authzVersion = 2;
        },
      },
    ];

    for (const c of revocationCases) {
      // Enqueue synchronously and revoke before the next setImmediate worker tick
      const status = await runWithTenantContext(h.contexts.firmA, async () => {
        const queued = await enqueueTenantJob(h.queue, 'export.excel', {
          reportType: 'pnl',
          delayMs: 0,
        });
        c.mutate();
        return queued;
      });
      const jobStatus = await waitForJob(h, status.jobId);
      c.restore();
      expect(jobStatus.status).toBe('failed');
      expect(h.exportArtifacts).toHaveLength(0);
    }

    // Verify HTTP async export endpoint succeeds cleanly when firm/user remain active
    const activeEnqueue = await request(h.app)
      .post('/api/v1/exports/async')
      .set('Authorization', `Bearer ${h.tokens.firmA}`)
      .send({ reportType: 'pnl', delayMs: 0 });
    expect(activeEnqueue.status).toBe(202);
    const activeStatus = await waitForJob(h, activeEnqueue.body.data.jobId);
    expect(activeStatus.status).toBe('completed');
    expect(h.exportArtifacts).toHaveLength(1);
    expect(h.exportArtifacts[0]?.firmId).toBe(HARNESS_IDS.firms.A);
    expect(h.exportArtifacts[0]?.invoiceIds).toEqual([HARNESS_IDS.private.firmA.invoice]);

    // Revoked authorizeJob permission blocks export artifact production
    const deniedSpy = vi.fn(async () => undefined);
    h.queue.registerHandler<TenantJobPayloadWrapper<{ reportType: string }>>(
      'pdf.render',
      createTenantJobHandler(deniedSpy, {
        verifier: h.jobVerifier,
        authorizeJob: async () => false,
      }),
    );
    const pdfJob = await runWithTenantContext(h.contexts.firmA, () =>
      enqueueTenantJob(h.queue, 'pdf.render', { reportType: 'invoice-pdf' }),
    );
    const pdfStatus = await waitForJob(h, pdfJob.jobId);
    expect(pdfStatus.status).toBe('failed');
    expect(deniedSpy).not.toHaveBeenCalled();
  });

  it('Vector 7 — isolates aggregation math, blocks unsafe stages/lookups, and hydrates cross-firm populate as null', async () => {
    const h = spawnHarness();

    // Firm A invoice aggregation sums strictly Firm A's 1000 (not Firm B's 9500)
    const statsA = await request(h.app)
      .get('/api/v1/private/invoices/meta/stats')
      .set('Authorization', `Bearer ${h.tokens.firmA}`);
    expect(statsA.status).toBe(200);
    expect(statsA.body.data.totals).toEqual([
      { _id: HARNESS_IDS.firms.A, totalAmount: 1000, count: 1 },
    ]);

    // Project aggregation excludes both Firm B's 7777 and Firm A's soft-deleted 999
    const projStatsA = await request(h.app)
      .get('/api/v1/private/projects/meta/stats')
      .set('Authorization', `Bearer ${h.tokens.firmA}`);
    expect(projStatsA.body.data.totals).toEqual([
      { _id: HARNESS_IDS.firms.A, totalAmount: 600, count: 2 }, // 500 + 100
    ]);

    await runWithTenantContext(h.contexts.firmA, async () => {
      // buildTenantScopedPopulate actually hydrates cross-firm FK as null on real store
      const populated = (await h.privateRepos.projects.findById(
        HARNESS_IDS.private.firmA.projectWithCrossFirmRef,
        {
          populate: {
            path: 'clientProfileId',
            collectionName: COLLECTIONS.CLIENT_PROFILES,
            model: COLLECTIONS.CLIENT_PROFILES,
          },
        },
      )) as Record<string, unknown>;
      expect(populated.clientProfileId).toBeNull();

      // Same-firm FK hydrates properly
      const populatedOwn = (await h.privateRepos.projects.findById(
        HARNESS_IDS.private.firmA.project,
        {
          populate: {
            path: 'clientProfileId',
            collectionName: COLLECTIONS.CLIENT_PROFILES,
            model: COLLECTIONS.CLIENT_PROFILES,
          },
        },
      )) as { clientProfileId: { internalClientCode: string } };
      expect(populatedOwn.clientProfileId.internalClientCode).toBe('FA-CL-001');

      // Direct check on buildTenantScopedPopulate
      expect(
        buildTenantScopedPopulate({
          path: 'clientProfileId',
          collectionName: COLLECTIONS.CLIENT_PROFILES,
        }),
      ).toMatchObject({
        match: { firmId: new Types.ObjectId(HARNESS_IDS.firms.A), isDeleted: { $ne: true } },
      });

      const badPrivatePipelines: PipelineStage[][] = [
        [{ $out: 'stolen' }],
        [{ $merge: { into: 'stolen' } }],
        [{ $unionWith: { coll: COLLECTIONS.INVOICES } }],
        [
          {
            $graphLookup: {
              from: COLLECTIONS.PROJECTS,
              startWith: '$_id',
              connectFromField: 'parentId',
              connectToField: '_id',
              as: 'g',
            },
          },
        ],
        [
          {
            $facet: {
              sneaky: [{ $out: 'stolen' }],
            },
          } as unknown as PipelineStage,
        ],
        [
          {
            $lookup: {
              from: COLLECTIONS.CLIENT_PROFILES,
              localField: 'clientProfileId',
              foreignField: '_id',
              as: 'cp',
            },
          },
        ],
      ];
      for (const bad of badPrivatePipelines) {
        await expect(h.privateRepos.projects.aggregate(bad)).rejects.toMatchObject({
          statusCode: 403,
          code: ERROR_CODES.TENANT_ISOLATION_VIOLATION,
        });
      }

      // SharedDirectoryRepository blocks private lookups & private populate
      for (const privCol of [
        COLLECTIONS.PROJECTS,
        COLLECTIONS.CLIENT_PROFILES,
        COLLECTIONS.INVOICES,
        COLLECTIONS.COUNSEL_PROFILES,
        COLLECTIONS.USERS,
      ]) {
        await expect(
          h.sharedRepos.sharedCases.aggregate([
            {
              $lookup: {
                from: privCol,
                localField: '_id',
                foreignField: 'sharedCaseId',
                as: 'leak',
              },
            },
          ]),
        ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
      }
      await expect(
        h.sharedRepos.sharedCases.findById(HARNESS_IDS.shared.casePublicA, {
          populate: {
            path: 'projects',
            collectionName: COLLECTIONS.PROJECTS as unknown as typeof COLLECTIONS.SHARED_CASES,
          },
        }),
      ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
    });
  });

  it('Vector 8 — isolates concurrent Firm A/B background jobs and rejects tampered envelopes', async () => {
    const h = spawnHarness();

    const [jobA, jobB] = await Promise.all([
      runWithTenantContext(h.contexts.firmA, () =>
        enqueueTenantJob(h.queue, 'export.excel', { reportType: 'ledger-a', delayMs: 25 }),
      ),
      runWithTenantContext(h.contexts.firmB, () =>
        enqueueTenantJob(h.queue, 'export.excel', { reportType: 'ledger-b', delayMs: 2 }),
      ),
    ]);

    const [statusA, statusB] = await Promise.all([
      waitForJob(h, jobA.jobId),
      waitForJob(h, jobB.jobId),
    ]);
    expect(statusA.status).toBe('completed');
    expect(statusB.status).toBe('completed');

    const artA = h.exportArtifacts.find((a) => a.jobId === jobA.jobId)!;
    const artB = h.exportArtifacts.find((a) => a.jobId === jobB.jobId)!;
    expect(artA.firmId).toBe(HARNESS_IDS.firms.A);
    expect(artA.invoiceIds).toEqual([HARNESS_IDS.private.firmA.invoice]);
    expect(artB.firmId).toBe(HARNESS_IDS.firms.B);
    expect(artB.invoiceIds).toEqual([HARNESS_IDS.private.firmB.invoice]);
    expect(collectForbiddenTrackingKeys(h.exportArtifacts)).toEqual([]);

    // Tampered envelopes fail closed without invoking handler
    const handlerSpy = vi.fn(async () => undefined);
    h.queue.registerHandler<TenantJobPayloadWrapper<{ reportType: string }>>(
      'notification.dispatch',
      createTenantJobHandler(handlerSpy, { verifier: h.jobVerifier }),
    );

    const tamperedJobs = await Promise.all([
      // securityContext vs tenantEnvelope firmId mismatch
      h.queue.enqueue<TenantJobPayloadWrapper<{ reportType: string }>>(
        'notification.dispatch',
        {
          tenantEnvelope: {
            firmId: HARNESS_IDS.firms.A,
            actorUserId: HARNESS_IDS.users.A,
            actorPanel: 'firmAdmin',
            authzVersionSnapshot: 2,
            requestId: 'req-mismatch',
          },
          data: { reportType: 'x' },
        },
        {
          actorType: 'firmUser',
          actorId: HARNESS_IDS.users.A,
          firmId: HARNESS_IDS.firms.B,
          authzVersionSnapshot: 2,
          requestId: 'req-mismatch',
        },
      ),
      // Firm A user paired with Firm B firmId
      h.queue.enqueue<TenantJobPayloadWrapper<{ reportType: string }>>(
        'notification.dispatch',
        {
          tenantEnvelope: {
            firmId: HARNESS_IDS.firms.B,
            actorUserId: HARNESS_IDS.users.A,
            actorPanel: 'firmAdmin',
            authzVersionSnapshot: 2,
            requestId: 'req-cross-user',
          },
          data: { reportType: 'x' },
        },
        {
          actorType: 'firmUser',
          actorId: HARNESS_IDS.users.A,
          firmId: HARNESS_IDS.firms.B,
          authzVersionSnapshot: 2,
          requestId: 'req-cross-user',
        },
      ),
      // platformAdmin actorPanel rejected
      h.queue.enqueue<TenantJobPayloadWrapper<{ reportType: string }>>(
        'notification.dispatch',
        {
          tenantEnvelope: {
            firmId: HARNESS_IDS.firms.A,
            actorUserId: HARNESS_IDS.users.superAdmin,
            actorPanel: 'platformAdmin' as 'firmAdmin',
            authzVersionSnapshot: 1,
            requestId: 'req-plat-job',
          },
          data: { reportType: 'x' },
        },
        {
          actorType: 'platformAdmin',
          actorId: HARNESS_IDS.users.superAdmin,
          firmId: null,
          authzVersionSnapshot: 1,
          requestId: 'req-plat-job',
        },
      ),
      // Spoofed firmId inside business payload
      h.queue.enqueue<TenantJobPayloadWrapper<{ reportType: string }>>(
        'notification.dispatch',
        {
          tenantEnvelope: {
            firmId: HARNESS_IDS.firms.A,
            actorUserId: HARNESS_IDS.users.A,
            actorPanel: 'firmAdmin',
            authzVersionSnapshot: 2,
            requestId: 'req-payload-spoof',
          },
          data: { reportType: 'x', firmId: HARNESS_IDS.firms.B } as unknown as {
            reportType: string;
          },
        },
        {
          actorType: 'firmUser',
          actorId: HARNESS_IDS.users.A,
          firmId: HARNESS_IDS.firms.A,
          authzVersionSnapshot: 2,
          requestId: 'req-payload-spoof',
        },
      ),
    ]);

    const statuses = await Promise.all(tamperedJobs.map((j) => waitForJob(h, j.jobId)));
    for (const s of statuses) {
      expect(s.status).toBe('failed');
    }
    expect(handlerSpy).not.toHaveBeenCalled();
  });

  it('Platform Admin boundary, Hold H-05 safe baseline, and OOS-16 zero IP/device hygiene', async () => {
    const h = spawnHarness();

    // Super Admin JWT blocked on firm-private HTTP routes
    const platformOnPrivate = await request(h.app)
      .get('/api/v1/private/projects')
      .set('Authorization', `Bearer ${h.tokens.platformAdmin}`)
      .set('User-Agent', 'AttackBrowser/1.0');
    expect(platformOnPrivate.status).toBe(403);
    expect(collectForbiddenTrackingKeys(platformOnPrivate.body)).toEqual([]);

    // Firm JWT blocked on platform route
    const firmOnPlatform = await request(h.app)
      .get('/api/v1/platform/shared-cases')
      .set('Authorization', `Bearer ${h.tokens.firmA}`);
    expect(firmOnPlatform.status).toBe(403);

    // PlatformContext cannot invoke BaseTenantRepository even when explicit Firm A TenantContext is passed
    await runWithPlatformContext(h.contexts.platformAdmin, async () => {
      await expect(
        h.privateRepos.projects.findMany({}, { context: h.contexts.firmA }),
      ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });

      // PlatformContext cannot read private collections via SharedDirectoryRepository lookup
      await expect(
        h.sharedRepos.sharedCases.aggregate(
          [
            {
              $lookup: {
                from: COLLECTIONS.PROJECTS,
                localField: '_id',
                foreignField: 'sharedCaseId',
                as: 'p',
              },
            },
          ],
          { platformRead: true },
        ),
      ).rejects.toMatchObject({ statusCode: 403, code: ERROR_CODES.TENANT_ISOLATION_VIOLATION });
    });

    // Hold H-05: Platform Admin default fails closed on isRestricted: true
    const platDefault = await request(h.app)
      .get('/api/v1/platform/shared-cases')
      .set('Authorization', `Bearer ${h.tokens.platformAdmin}`);
    expect(platDefault.status).toBe(200);
    expect(JSON.stringify(platDefault.body)).not.toContain(HARNESS_IDS.shared.caseRestrictedA);

    // Explicit audited policy override allows public allowlisted metadata only (no private fields)
    const platOverride = await request(h.app)
      .get('/api/v1/platform/shared-cases?allowRestricted=true')
      .set('Authorization', `Bearer ${h.tokens.platformAdmin}`);
    expect(platOverride.status).toBe(200);
    expect(JSON.stringify(platOverride.body)).toContain(HARNESS_IDS.shared.caseRestrictedA);
    expect(JSON.stringify(platOverride.body)).not.toContain('TOP-SECRET-STRATEGY-A');
    expect(JSON.stringify(platOverride.body)).not.toContain('FA/2026-27/001');
    expect(collectForbiddenTrackingKeys(platOverride.body)).toEqual([]);

    // Confirm error responses remain AppError-safe with zero tracking keys
    const errRes = await request(h.app)
      .get(`/api/v1/private/projects/${HARNESS_IDS.private.firmB.project}`)
      .set('Authorization', `Bearer ${h.tokens.firmA}`)
      .set('User-Agent', 'ProbeAgent/9.9');
    expect(errRes.status).toBe(404);
    expect(collectForbiddenTrackingKeys(errRes.body)).toEqual([]);
    expect(AppError.notFound().statusCode).toBe(404);
  });
});
