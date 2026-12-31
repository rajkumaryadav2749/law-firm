import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import {
  createDefaultFieldVisibilityFlags,
  createFullFirmAdminFieldVisibilityFlags,
  filterExportColumns,
  maskBankAccountNumber,
  maskGstin,
  maskIfscCode,
  maskPan,
  redactExportRows,
  redactSensitiveFields,
  redactSensitiveList,
  resolveEffectiveFieldVisibility,
  SENSITIVE_FIELD_FLAG_KEYS,
} from '@/utils/sensitiveFieldRedaction.js';

describe('sensitiveFieldRedaction (RBAC-007)', () => {
  it('defines the exact 6 canonical visibility flags and resolves deterministically fail-closed', () => {
    expect(SENSITIVE_FIELD_FLAG_KEYS).toEqual([
      'canViewInternalSynopsis',
      'canViewBillingTotals',
      'canViewProjectProfitLoss',
      'canViewCounselFees',
      'canViewTaxAndBankDetails',
      'canViewAuditDiffs',
    ]);

    const defaults = createDefaultFieldVisibilityFlags();
    expect(Object.values(defaults).every((v) => v === false)).toBe(true);

    const full = createFullFirmAdminFieldVisibilityFlags();
    expect(Object.values(full).every((v) => v === true)).toBe(true);

    // Non-firmAdmin defaults canViewAuditDiffs to false even if template sets true unless explicit on user
    const resolvedAssoc = resolveEffectiveFieldVisibility({
      userType: 'user',
      templateDefaults: {
        canViewInternalSynopsis: true,
        canViewAuditDiffs: true,
        canViewBillingTotals: true,
      },
      userFieldVisibility: {
        canViewBillingTotals: false,
      },
    });
    expect(resolvedAssoc).toEqual({
      canViewInternalSynopsis: true,
      canViewBillingTotals: false,
      canViewProjectProfitLoss: false,
      canViewCounselFees: false,
      canViewTaxAndBankDetails: false,
      canViewAuditDiffs: false,
    });

    // Explicit user flag overrides even for canViewAuditDiffs
    const resolvedExplicitAudit = resolveEffectiveFieldVisibility({
      userType: 'user',
      templateDefaults: defaults,
      userFieldVisibility: { canViewAuditDiffs: true },
    });
    expect(resolvedExplicitAudit.canViewAuditDiffs).toBe(true);

    // firmAdmin inherits templateDefaults for canViewAuditDiffs when user flag is absent
    const resolvedAdmin = resolveEffectiveFieldVisibility({
      userType: 'firmAdmin',
      templateDefaults: full,
      userFieldVisibility: {},
    });
    expect(resolvedAdmin).toEqual(full);
  });

  it('masks PAN, GSTIN (without leaking embedded PAN), bank account number, and IFSC safely', () => {
    expect(maskPan('ABCDE1234F')).toBe('XXXXXX234F');
    expect(maskPan('AB12')).toBe('****');
    expect(maskPan(null)).toBeNull();
    expect(maskPan('')).toBe('');

    const maskedGstin = maskGstin('27ABCDE1234F1Z5');
    expect(maskedGstin).toBe('27XXXXXXXXXX1Z5');
    expect(maskedGstin).not.toContain('ABCDE');
    expect(maskedGstin).not.toContain('1234F');
    expect(maskGstin('27AB')).toBe('****');
    expect(maskGstin(undefined)).toBeUndefined();

    expect(maskBankAccountNumber('123456789012')).toBe('********9012');
    expect(maskBankAccountNumber('1234')).toBe('****');
    expect(maskBankAccountNumber(null)).toBeNull();

    expect(maskIfscCode('HDFC0001234')).toBe('HDFC*******');
    expect(maskIfscCode('HDFC')).toBe('****');
    expect(maskIfscCode(null)).toBeNull();
  });

  it('redacts all 6 sensitive groups recursively while preserving safe fields, BSON leaves, immutability, and circular safety', () => {
    const objectId = new Types.ObjectId();
    const decimal = Types.Decimal128.fromString('125000.50');
    const createdAt = new Date('2026-12-31T08:00:00.000Z');
    const pattern = /case/i;

    const payload: Record<string, unknown> = {
      id: objectId,
      createdAt,
      pattern,
      amountDecimal: decimal,
      action: 'user.updated',
      targetType: 'user',
      clientSynopsis: 'Matter listed for final arguments.',
      internalSynopsis: 'Privileged settlement floor note',
      internalNotes: 'Confidential internal note',
      strategySynopsis: 'Counter strategy',
      invoiceTotal: '118000.00',
      grandTotal: '118000.00',
      taxableSubtotal: '100000.00',
      roundOff: '0.00',
      clientBillableAmount: '50000.00',
      accrualPnl: '45000.00',
      cashProfitLoss: '32000.00',
      netProfit: '45000.00',
      netMargin: '45.00',
      counselPayableAmount: '25000.00',
      originalFee: '30000.00',
      feeSnapshot: { rate: '25000.00' },
      counselFeeLines: [{ sourceLineId: 'l1', counselPayableAmount: '25000.00' }],
      pan: 'ABCDE1234F',
      gstin: '27ABCDE1234F1Z5',
      primaryGstin: '27ABCDE1234F1Z5',
      bankAccountNumber: '123456789012',
      ifscCode: 'HDFC0001234',
      bankAccount: {
        bankName: 'HDFC Bank',
        accountNumber: '987654321098',
        ifscCode: 'HDFC0009999',
        accountRef: 'ACCT-123456789',
      },
      before: { status: 'active' },
      after: { status: 'inactive' },
      diff: { status: ['active', 'inactive'] },
      hearings: [
        {
          hearingDate: '2026-12-30',
          clientSynopsis: 'Adjourned',
          internalSynopsis: 'Judge seemed favorable',
          counselPayableAmount: '15000.00',
        },
      ],
    };
    payload.selfRef = payload;

    const allHidden = createDefaultFieldVisibilityFlags();
    const redacted = redactSensitiveFields(payload, allHidden) as Record<string, unknown>;

    // Original untouched (immutability)
    expect(payload.internalSynopsis).toBe('Privileged settlement floor note');
    expect(payload.pan).toBe('ABCDE1234F');
    expect(payload.invoiceTotal).toBe('118000.00');

    // Safe metadata & BSON/built-in leaves preserved
    expect(redacted.id).toBe(objectId);
    expect(redacted.createdAt).toBe(createdAt);
    expect(redacted.pattern).toBe(pattern);
    expect(redacted.amountDecimal).toBe(decimal);
    expect(redacted.clientSynopsis).toBe('Matter listed for final arguments.');
    expect(redacted.action).toBe('user.updated');
    expect(redacted.targetType).toBe('user');
    expect(redacted.selfRef).toBe('[Circular]');

    // Group 1: internal synopsis stripped recursively
    expect('internalSynopsis' in redacted).toBe(false);
    expect('internalNotes' in redacted).toBe(false);
    expect('strategySynopsis' in redacted).toBe(false);
    const hearings = redacted.hearings as Record<string, unknown>[];
    expect(hearings[0]?.clientSynopsis).toBe('Adjourned');
    expect('internalSynopsis' in hearings[0]!).toBe(false);
    expect('counselPayableAmount' in hearings[0]!).toBe(false);

    // Group 2: billing totals stripped
    for (const k of [
      'invoiceTotal',
      'grandTotal',
      'taxableSubtotal',
      'roundOff',
      'clientBillableAmount',
    ]) {
      expect(k in redacted).toBe(false);
    }

    // Group 3: P&L stripped
    for (const k of ['accrualPnl', 'cashProfitLoss', 'netProfit', 'netMargin']) {
      expect(k in redacted).toBe(false);
    }

    // Group 4: counsel fees stripped
    for (const k of ['counselPayableAmount', 'originalFee', 'feeSnapshot', 'counselFeeLines']) {
      expect(k in redacted).toBe(false);
    }

    // Group 5: default 'mask' mode masks tax/bank without leaking raw digits
    expect(redacted.pan).toBe('XXXXXX234F');
    expect(redacted.gstin).toBe('27XXXXXXXXXX1Z5');
    expect(redacted.primaryGstin).toBe('27XXXXXXXXXX1Z5');
    expect(redacted.bankAccountNumber).toBe('********9012');
    expect(redacted.ifscCode).toBe('HDFC*******');
    expect(redacted.bankAccount).toEqual({
      bankName: 'HDFC Bank',
      accountNumber: '********1098',
      ifscCode: 'HDFC*******',
      accountRef: '**********6789',
    });
    expect(JSON.stringify(redacted)).not.toContain('ABCDE1234F');
    expect(JSON.stringify(redacted)).not.toContain('123456789012');
    expect(JSON.stringify(redacted)).not.toContain('987654321098');

    // Group 6: audit diffs stripped
    for (const k of ['before', 'after', 'diff']) {
      expect(k in redacted).toBe(false);
    }

    // 'strip' mode omits tax/bank keys completely
    const stripped = redactSensitiveFields(payload, allHidden, {
      taxBankMode: 'strip',
    }) as Record<string, unknown>;
    for (const k of [
      'pan',
      'gstin',
      'primaryGstin',
      'bankAccountNumber',
      'ifscCode',
      'bankAccount',
    ]) {
      expect(k in stripped).toBe(false);
    }

    // redactSensitiveList handles arrays cleanly
    const list = redactSensitiveList(
      [{ clientSynopsis: 'OK', internalSynopsis: 'SECRET' }],
      allHidden,
    );
    expect(list).toEqual([{ clientSynopsis: 'OK' }]);

    // Full Firm Admin flags keep everything untouched
    const fullAdminView = redactSensitiveFields(
      { internalSynopsis: 'Shown', pan: 'ABCDE1234F', invoiceTotal: '100.00' },
      createFullFirmAdminFieldVisibilityFlags(),
    );
    expect(fullAdminView).toEqual({
      internalSynopsis: 'Shown',
      pan: 'ABCDE1234F',
      invoiceTotal: '100.00',
    });
  });

  it('supports extraKeyGroups, depth bounds fail-closed, and tabular export row/column filtering', () => {
    const allHidden = createDefaultFieldVisibilityFlags();

    const extraRedacted = redactSensitiveFields(
      { publicField: 'yes', customSecret: 'no' },
      allHidden,
      { extraKeyGroups: { canViewInternalSynopsis: ['customSecret'] } },
    );
    expect(extraRedacted).toEqual({ publicField: 'yes' });

    const deep = { a: { b: { c: { internalSynopsis: 'deep' } } } };
    const bounded = redactSensitiveFields(deep, createFullFirmAdminFieldVisibilityFlags(), {
      maxDepth: 2,
    }) as { a: { b: Record<string, unknown> } };
    expect(bounded.a.b).toEqual({});

    const columns = [
      { key: 'fileNumber', label: 'File No.' },
      { key: 'clientSynopsis', label: 'Client Synopsis' },
      { key: 'internalSynopsis', label: 'Internal Synopsis' },
      { key: 'invoiceTotal', label: 'Invoice Total' },
      { key: 'counselPayableAmount', label: 'Counsel Fee' },
      { key: 'pan', label: 'PAN' },
      { key: 'before', label: 'Before' },
    ];
    expect(filterExportColumns(columns, allHidden).map((c) => c.key)).toEqual([
      'fileNumber',
      'clientSynopsis',
    ]);
    expect(
      filterExportColumns(columns, allHidden, { taxBankMode: 'mask' }).map((c) => c.key),
    ).toEqual(['fileNumber', 'clientSynopsis', 'pan']);

    const exportRows = [
      {
        fileNumber: 'FA-26-001',
        clientSynopsis: 'Listed',
        internalSynopsis: 'Secret',
        invoiceTotal: '50000.00',
        counselPayableAmount: '12000.00',
        pan: 'ABCDE1234F',
        before: { x: 1 },
      },
    ];
    expect(redactExportRows(exportRows, allHidden)).toEqual([
      { fileNumber: 'FA-26-001', clientSynopsis: 'Listed' },
    ]);
    expect(redactExportRows(exportRows, allHidden, { taxBankMode: 'mask' })).toEqual([
      { fileNumber: 'FA-26-001', clientSynopsis: 'Listed', pan: 'XXXXXX234F' },
    ]);
  });
});
