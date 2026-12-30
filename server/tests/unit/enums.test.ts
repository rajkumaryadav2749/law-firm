import { describe, expect, it } from 'vitest';

import * as Enums from '@/constants/enums.js';

describe('canonical domain enums', () => {
  it('enforces uniqueness across every exported enum array', () => {
    for (const [name, value] of Object.entries(Enums)) {
      if (Array.isArray(value)) {
        const unique = new Set(value);
        expect(unique.size, `duplicate entries detected in ${name}`).toBe(value.length);
      }
    }
  });

  it('locks all Pre-P012 reconciled enum invariants', () => {
    expect(Enums.FIRM_STATUSES).toEqual(['pending', 'active', 'suspended', 'archived']);
    expect(Enums.SESSION_ACTOR_TYPES).toEqual(['platformAdmin', 'firmUser']);
    expect(Enums.SEQUENCE_SCOPE_TYPES).toEqual(['platform', 'firm']);
    expect(Enums.COUNSEL_TYPES).toContain('junior');
    expect(Enums.COUNSEL_TYPES).toHaveLength(6);
    expect(Enums.PROJECT_COUNSEL_ENGAGEMENT_ROLES).toHaveLength(7);
    expect(Enums.PROJECT_RELATED_LINK_TYPES).toEqual([
      'appealOf',
      'arisingOutOf',
      'crossAppeal',
      'transferPetition',
      'connected',
      'relatedProceedings',
      'clubbed',
      'tagged',
      'crossFir',
      'bail',
      'execution',
      'transferredFrom',
    ]);
    expect(Enums.JOURNAL_SOURCE_TYPES).toContain('counselFeeRecognition');
    expect(Enums.JOURNAL_SOURCE_TYPES).toHaveLength(9);
    expect(Enums.FINANCIAL_PERIOD_STATUSES).toEqual(['open', 'closed']);
    expect(Enums.CONFERENCE_MODES).toEqual(['chamber', 'court', 'online', 'phone', 'other']);
    expect(Enums.EXPENSE_PAYMENT_STATUSES).toEqual(['unpaid', 'paid']);
    expect(Enums.BILLABLE_ACTIVITY_STATUSES).toEqual([
      'unbilled',
      'reserved',
      'invoiced',
      'released',
      'cancelled',
      'nonBillable',
    ]);
    expect(Enums.PROJECT_STATUSES).toHaveLength(11);
    expect(Enums.DOCUMENT_OWNER_TYPES).toHaveLength(10);
    expect(Enums.APPROVAL_TARGET_TYPES).toHaveLength(5);
    expect(Enums.CLIENT_TYPES).toHaveLength(7);
    expect(Enums.INVOICE_STATUSES).toEqual([
      'draft',
      'pendingApproval',
      'finalized',
      'partPaid',
      'paid',
      'cancelled',
    ]);
  });
});
