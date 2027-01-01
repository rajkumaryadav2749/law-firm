import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import {
  APPROVAL_FLAG_API_ALIASES,
  createDefaultApprovalFlags,
  createDefaultExpenseCategories,
  createDefaultNumberingPrefixes,
  createDefaultPrivacyFlags,
  DEFAULT_EXPENSE_CATEGORIES,
  FirmSettingsModel,
  hasMatchingPanAndGstin,
} from '@/models/platform/firmSettings.model.js';
import { FOUNDATION_COLLECTION_SPECS } from '@/models/validators/collectionValidators.js';

const FIRM_ID = new Types.ObjectId('680000000000000000000001');

describe('FirmSettingsModel schema, indexes & validator parity (019.1)', () => {
  it('defines immutable unique firmId, locked locale defaults, C22-05/RC-06 flags, 7 default categories, and zero OOS-16 tracking fields', () => {
    const schema = FirmSettingsModel.schema;

    expect(schema.path('firmId').options.required).toBe(true);
    expect(schema.path('firmId').options.immutable).toBe(true);

    const indexes = schema.indexes();
    const uqFirm = indexes.find(([, opts]) => opts.name === 'uq_firm_settings_firm_id');
    expect(uqFirm?.[0]).toEqual({ firmId: 1 });
    expect(uqFirm?.[1].unique).toBe(true);

    for (const forbidden of [
      'ip',
      'ipAddress',
      'userAgent',
      'deviceId',
      'bankAccounts',
      'gstins',
    ]) {
      expect(schema.path(forbidden)).toBeUndefined();
    }

    const doc = new FirmSettingsModel({ firmId: FIRM_ID });
    expect(doc.validateSync()).toBeUndefined();
    expect(doc.currency).toBe('INR');
    expect(doc.timezone).toBe('Asia/Kolkata');
    expect(doc.financialYearStartMonth).toBe(4);
    expect(doc.version).toBe(1);
    expect(doc.defaultInvoiceDueDays).toBe(30);
    expect(doc.bankAccount).toBeNull();
    expect(doc.pan).toBeNull();
    expect(doc.primaryGstin).toBeNull();
    expect(doc.updatedBy).toBeNull();

    // C22-05 & RC-06 defaults match 001 collectionValidators.ts verbatim
    const plain = doc.toObject();
    expect(plain.approvalFlags).toEqual({
      expense: false,
      counselFeeOverride: true,
      invoiceFinalization: true,
      financialAdjustment: true,
      creditNote: true,
    });
    expect(plain.privacyFlags).toEqual({ allowGroupFinanceSummary: false });

    const validatorSpec = FOUNDATION_COLLECTION_SPECS.find((s) => s.collection === 'firm_settings');
    expect(validatorSpec).toBeDefined();
    const schemaProps = (
      validatorSpec!.validator.$jsonSchema as {
        properties: {
          approvalFlags: { required: string[] };
          privacyFlags: { required: string[] };
        };
      }
    ).properties;
    expect(Object.keys(createDefaultApprovalFlags()).sort()).toEqual(
      [...schemaProps.approvalFlags.required].sort(),
    );
    expect(Object.keys(createDefaultPrivacyFlags()).sort()).toEqual(
      [...schemaProps.privacyFlags.required].sort(),
    );
    expect(APPROVAL_FLAG_API_ALIASES.expense).toBe('expenseRequiresApproval');

    // Exact 7 default expense categories from docs/02 EXP-01 / docs/03
    expect(DEFAULT_EXPENSE_CATEGORIES.map((c) => c.label)).toEqual([
      'Xerox',
      'Printing',
      'Typing',
      'Scanning',
      'Stenographer/Steno',
      'Court Expenses',
      'Miscellaneous',
    ]);
    expect(createDefaultExpenseCategories()).toHaveLength(7);
    expect(createDefaultNumberingPrefixes('verma').filePrefix).toBe('VERMA');
    expect(createDefaultNumberingPrefixes('***').filePrefix).toBe('FILE');
  });

  it('rejects invalid currency, timezone, FY start month, PAN/GSTIN mismatch, bad IFSC, duplicate categories, and version < 1', () => {
    expect(hasMatchingPanAndGstin('ABCDE1234F', '27ABCDE1234F1Z5')).toBe(true);
    expect(hasMatchingPanAndGstin('ABCDE1234F', '27ZZZZZ9999Z1Z5')).toBe(false);

    const badLocale = new FirmSettingsModel({
      firmId: FIRM_ID,
      currency: 'USD',
      timezone: 'UTC',
      financialYearStartMonth: 1,
      version: 0,
    });
    const localeErr = badLocale.validateSync();
    expect(localeErr?.errors.currency).toBeDefined();
    expect(localeErr?.errors.timezone).toBeDefined();
    expect(localeErr?.errors.financialYearStartMonth).toBeDefined();
    expect(localeErr?.errors.version).toBeDefined();

    const badTaxBank = new FirmSettingsModel({
      firmId: FIRM_ID,
      pan: 'INVALID',
      primaryGstin: '27ABCDE1234F1Z5',
      bankAccount: {
        accountHolderName: 'Verma LLP',
        bankName: 'HDFC Bank',
        branchName: 'Fort',
        accountNumber: '12AB',
        ifscCode: 'BADIFSC',
        accountType: 'current',
      },
    });
    const taxErr = badTaxBank.validateSync();
    expect(taxErr?.errors.pan).toBeDefined();
    expect(taxErr?.errors['bankAccount.accountNumber']).toBeDefined();
    expect(taxErr?.errors['bankAccount.ifscCode']).toBeDefined();

    const mismatched = new FirmSettingsModel({
      firmId: FIRM_ID,
      pan: 'ABCDE1234F',
      primaryGstin: '27ZZZZZ9999Z1Z5',
    });
    expect(mismatched.validateSync()?.errors.primaryGstin).toBeDefined();

    const dupCategories = new FirmSettingsModel({
      firmId: FIRM_ID,
      expenseCategories: [
        { code: 'XEROX', label: 'Xerox', isSystemDefault: true, isActive: true },
        { code: 'XEROX_2', label: 'xerox', isSystemDefault: false, isActive: true },
      ],
    });
    expect(dupCategories.validateSync()?.errors.expenseCategories).toBeDefined();

    const validFull = new FirmSettingsModel({
      firmId: FIRM_ID,
      officeAddress: {
        line1: '101 Chambers',
        line2: null,
        city: 'Mumbai',
        state: 'Maharashtra',
        stateCode: '27',
        pincode: '400001',
        country: 'India',
      },
      contact: {
        phone: '+91-22-12345678',
        alternatePhone: null,
        email: 'desk@vermallp.in',
        website: 'https://vermallp.in',
      },
      pan: 'ABCDE1234F',
      primaryGstin: '27ABCDE1234F1Z5',
      bankAccount: {
        accountHolderName: 'Verma LLP',
        bankName: 'HDFC Bank',
        branchName: 'Fort',
        accountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
        accountType: 'current',
      },
    });
    expect(validFull.validateSync()).toBeUndefined();
  });

  it('rejects bankAccount array payload per OOS-11', () => {
    const doc = new FirmSettingsModel({
      firmId: FIRM_ID,
    });
    doc.set('bankAccount', [
      {
        accountHolderName: 'Verma LLP',
        bankName: 'HDFC Bank',
        accountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
      },
    ]);
    expect(doc.validateSync()?.errors.bankAccount).toBeDefined();
  });
});
