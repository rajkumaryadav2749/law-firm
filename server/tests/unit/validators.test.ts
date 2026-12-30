import { describe, expect, it } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import {
  ACCOUNT_STATUSES,
  APPROVAL_STATUSES,
  BILLABLE_ACTIVITY_STATUSES,
  EXPENSE_PAYMENT_STATUSES,
  FINANCIAL_PERIOD_STATUSES,
  FIRM_STATUSES,
  JOURNAL_SOURCE_TYPES,
  JOURNAL_STATUSES,
  SEQUENCE_SCOPE_TYPES,
  SESSION_ACTOR_TYPES,
  USER_TYPES,
} from '@/constants/enums.js';
import {
  type CollectionGovernanceSpec,
  FOUNDATION_COLLECTION_SPECS,
} from '@/models/validators/collectionValidators.js';

function getSpec(collectionName: string): CollectionGovernanceSpec {
  const spec = FOUNDATION_COLLECTION_SPECS.find((entry) => entry.collection === collectionName);
  if (!spec) {
    throw new Error(`Missing validator spec for collection "${collectionName}"`);
  }
  return spec;
}

function getProperties(spec: CollectionGovernanceSpec): Record<string, Record<string, unknown>> {
  const schema = spec.validator.$jsonSchema as {
    properties?: Record<string, Record<string, unknown>>;
  };
  return schema.properties ?? {};
}

describe('foundation $jsonSchema validators and indexes', () => {
  it('defines strict error-level governance specs for 14 unique canonical collections', () => {
    expect(FOUNDATION_COLLECTION_SPECS).toHaveLength(14);

    const validNames = new Set<string>(Object.values(COLLECTIONS));
    const seen = new Set<string>();

    for (const spec of FOUNDATION_COLLECTION_SPECS) {
      expect(validNames.has(spec.collection)).toBe(true);
      expect(seen.has(spec.collection)).toBe(false);
      seen.add(spec.collection);

      expect(spec.validationLevel).toBe('strict');
      expect(spec.validationAction).toBe('error');
      expect(spec.validator.$jsonSchema).toBeDefined();
      expect(spec.validator.$jsonSchema.bsonType).toBe('object');
      expect(spec.indexes.length).toBeGreaterThan(0);

      const indexNames = spec.indexes.map((index) => index.name);
      expect(new Set(indexNames).size).toBe(indexNames.length);
    }
  });

  it('keeps validator enum arrays in exact parity with canonical domain enums', () => {
    expect(getProperties(getSpec(COLLECTIONS.PLATFORM_ADMINS)).status?.enum).toEqual([
      ...ACCOUNT_STATUSES,
    ]);
    expect(getProperties(getSpec(COLLECTIONS.PLATFORM_FIRMS)).status?.enum).toEqual([
      ...FIRM_STATUSES,
    ]);
    expect(FIRM_STATUSES).toContain('archived');

    expect(getProperties(getSpec(COLLECTIONS.USERS)).userType?.enum).toEqual([...USER_TYPES]);
    expect(getProperties(getSpec(COLLECTIONS.USERS)).status?.enum).toEqual([...ACCOUNT_STATUSES]);

    expect(getProperties(getSpec(COLLECTIONS.LOGIN_SESSIONS)).actorType?.enum).toEqual([
      ...SESSION_ACTOR_TYPES,
    ]);
    expect(getProperties(getSpec(COLLECTIONS.SEQUENCE_COUNTERS)).scopeType?.enum).toEqual([
      ...SEQUENCE_SCOPE_TYPES,
    ]);
    expect(getProperties(getSpec(COLLECTIONS.BILLABLE_ACTIVITIES)).billingStatus?.enum).toEqual([
      ...BILLABLE_ACTIVITY_STATUSES,
    ]);
    expect(getProperties(getSpec(COLLECTIONS.EXPENSES)).paymentStatus?.enum).toEqual([
      ...EXPENSE_PAYMENT_STATUSES,
    ]);
    expect(getProperties(getSpec(COLLECTIONS.EXPENSES)).approvalStatus?.enum).toEqual([
      ...APPROVAL_STATUSES,
    ]);
    expect(getProperties(getSpec(COLLECTIONS.JOURNAL_ENTRIES)).sourceType?.enum).toEqual([
      ...JOURNAL_SOURCE_TYPES,
    ]);
    expect(JOURNAL_SOURCE_TYPES).toContain('counselFeeRecognition');
    expect(getProperties(getSpec(COLLECTIONS.JOURNAL_ENTRIES)).status?.enum).toEqual([
      ...JOURNAL_STATUSES,
    ]);
    expect(getProperties(getSpec(COLLECTIONS.FINANCIAL_PERIODS)).status?.enum).toEqual([
      ...FINANCIAL_PERIOD_STATUSES,
    ]);
  });

  it('enforces platform-vs-firm scope invariants on platform_admins, login_sessions, and sequence_counters', () => {
    expect(getProperties(getSpec(COLLECTIONS.PLATFORM_ADMINS)).firmId).toEqual({
      bsonType: 'null',
    });

    const loginSchema = getSpec(COLLECTIONS.LOGIN_SESSIONS).validator.$jsonSchema as {
      oneOf?: Array<Record<string, unknown>>;
    };
    expect(loginSchema.oneOf).toEqual([
      {
        required: ['actorType', 'firmId'],
        properties: {
          actorType: { enum: ['platformAdmin'] },
          firmId: { bsonType: 'null' },
        },
      },
      {
        required: ['actorType', 'firmId'],
        properties: {
          actorType: { enum: ['firmUser'] },
          firmId: { bsonType: 'objectId' },
        },
      },
    ]);

    const sequenceSchema = getSpec(COLLECTIONS.SEQUENCE_COUNTERS).validator.$jsonSchema as {
      oneOf?: Array<Record<string, unknown>>;
    };
    expect(sequenceSchema.oneOf).toEqual([
      {
        required: ['scopeType', 'firmId'],
        properties: {
          scopeType: { enum: ['platform'] },
          firmId: { bsonType: 'null' },
        },
      },
      {
        required: ['scopeType', 'firmId'],
        properties: {
          scopeType: { enum: ['firm'] },
          firmId: { bsonType: 'objectId' },
        },
      },
    ]);
  });

  it('enforces Decimal128 expense, journal, and Pre-P012 unique/partial index guardrails', () => {
    expect(getProperties(getSpec(COLLECTIONS.EXPENSES)).expenseAmount).toEqual({
      bsonType: 'decimal',
      minimum: 0.01,
    });

    const journalSpec = getSpec(COLLECTIONS.JOURNAL_ENTRIES);
    expect(getProperties(journalSpec).lines?.minItems).toBe(2);
    expect(journalSpec.indexes).toContainEqual({
      name: 'uq_journal_entries_original_source',
      key: { firmId: 1, sourceType: 1, sourceId: 1 },
      unique: true,
      partialFilterExpression: { reversalOfJournalId: { $type: 'null' } },
    });

    const projectClientsSpec = getSpec(COLLECTIONS.PROJECT_CLIENTS);
    expect(projectClientsSpec.indexes).toContainEqual({
      name: 'uq_project_clients_single_primary',
      key: { firmId: 1, projectId: 1 },
      unique: true,
      partialFilterExpression: { isPrimary: true },
    });

    const globalRefSpec = getSpec(COLLECTIONS.GLOBAL_REFERENCE_MASTERS);
    expect(globalRefSpec.indexes).toContainEqual({
      name: 'uq_global_ref_masters_type_parent_norm_name',
      key: { masterType: 1, parentId: 1, normalizedName: 1 },
      unique: true,
    });

    const billableSpec = getSpec(COLLECTIONS.BILLABLE_ACTIVITIES);
    expect(billableSpec.indexes).toContainEqual({
      name: 'uq_billable_activities_source_line',
      key: { firmId: 1, sourceType: 1, sourceId: 1, sourceLineId: 1 },
      unique: true,
    });
    const hasDuplicateSourceOnlyUnique = billableSpec.indexes.some(
      (index) =>
        index.unique === true &&
        Object.keys(index.key).length === 3 &&
        index.key.firmId === 1 &&
        index.key.sourceType === 1 &&
        index.key.sourceId === 1,
    );
    expect(hasDuplicateSourceOnlyUnique).toBe(false);
  });
});
