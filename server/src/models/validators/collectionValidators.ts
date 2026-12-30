import { type CollectionName, COLLECTIONS } from '@/constants/collections.js';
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

export interface CollectionValidatorSpec {
  readonly $jsonSchema: Record<string, unknown>;
}

export interface CollectionIndexSpec {
  readonly name: string;
  readonly key: Record<string, 1 | -1>;
  readonly unique?: boolean;
  readonly partialFilterExpression?: Record<string, unknown>;
}

export interface CollectionGovernanceSpec {
  readonly collection: CollectionName;
  readonly validationLevel: 'strict';
  readonly validationAction: 'error';
  readonly validator: CollectionValidatorSpec;
  readonly indexes: readonly CollectionIndexSpec[];
}

/**
 * MongoDB-native `$jsonSchema` validators and critical unique/partial indexes
 * for the 14 foundation & Pre-P012 guardrail collections.
 * All enum arrays are imported directly from `@/constants/enums.js`.
 */
export const FOUNDATION_COLLECTION_SPECS: readonly CollectionGovernanceSpec[] = [
  {
    collection: COLLECTIONS.PLATFORM_ADMINS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['email', 'normalizedEmail', 'passwordHash', 'status'],
        properties: {
          email: { bsonType: 'string', minLength: 3 },
          normalizedEmail: { bsonType: 'string', minLength: 3 },
          passwordHash: { bsonType: 'string', minLength: 20 },
          status: { enum: [...ACCOUNT_STATUSES] },
          firmId: { bsonType: 'null' },
        },
      },
    },
    indexes: [
      {
        name: 'uq_platform_admins_normalized_email',
        key: { normalizedEmail: 1 },
        unique: true,
      },
      { name: 'idx_platform_admins_status', key: { status: 1 } },
    ],
  },
  {
    collection: COLLECTIONS.PLATFORM_FIRMS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['firmCode', 'shortCode', 'legalName', 'displayName', 'status'],
        properties: {
          firmCode: { bsonType: 'string', minLength: 2 },
          shortCode: { bsonType: 'string', minLength: 2 },
          legalName: { bsonType: 'string', minLength: 2 },
          displayName: { bsonType: 'string', minLength: 2 },
          status: { enum: [...FIRM_STATUSES] },
        },
      },
    },
    indexes: [
      { name: 'uq_platform_firms_firm_code', key: { firmCode: 1 }, unique: true },
      { name: 'uq_platform_firms_short_code', key: { shortCode: 1 }, unique: true },
      { name: 'idx_platform_firms_status_created', key: { status: 1, createdAt: -1 } },
    ],
  },
  {
    collection: COLLECTIONS.FIRM_SETTINGS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'firmId',
          'financialYearStartMonth',
          'timezone',
          'currency',
          'approvalFlags',
          'privacyFlags',
          'version',
        ],
        properties: {
          firmId: { bsonType: 'objectId' },
          financialYearStartMonth: { bsonType: 'int', minimum: 1, maximum: 12 },
          timezone: { bsonType: 'string', minLength: 1 },
          currency: { enum: ['INR'] },
          approvalFlags: {
            bsonType: 'object',
            required: [
              'expense',
              'counselFeeOverride',
              'invoiceFinalization',
              'financialAdjustment',
              'creditNote',
            ],
            properties: {
              expense: { bsonType: 'bool' },
              counselFeeOverride: { bsonType: 'bool' },
              invoiceFinalization: { bsonType: 'bool' },
              financialAdjustment: { bsonType: 'bool' },
              creditNote: { bsonType: 'bool' },
            },
          },
          privacyFlags: {
            bsonType: 'object',
            required: ['allowGroupFinanceSummary'],
            properties: {
              allowGroupFinanceSummary: { bsonType: 'bool' },
            },
          },
          version: { bsonType: 'int', minimum: 1 },
        },
      },
    },
    indexes: [{ name: 'uq_firm_settings_firm_id', key: { firmId: 1 }, unique: true }],
  },
  {
    collection: COLLECTIONS.USERS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'firmId',
          'userType',
          'normalizedEmail',
          'passwordHash',
          'roleTemplateId',
          'authzVersion',
          'status',
        ],
        properties: {
          firmId: { bsonType: 'objectId' },
          userType: { enum: [...USER_TYPES] },
          normalizedEmail: { bsonType: 'string', minLength: 3 },
          normalizedMobile: { bsonType: ['string', 'null'] },
          passwordHash: { bsonType: 'string', minLength: 20 },
          roleTemplateId: { bsonType: 'objectId' },
          authzVersion: { bsonType: 'int', minimum: 1 },
          status: { enum: [...ACCOUNT_STATUSES] },
        },
      },
    },
    indexes: [
      {
        name: 'uq_users_firm_normalized_email',
        key: { firmId: 1, normalizedEmail: 1 },
        unique: true,
        partialFilterExpression: { normalizedEmail: { $type: 'string' } },
      },
      {
        name: 'uq_users_firm_normalized_mobile',
        key: { firmId: 1, normalizedMobile: 1 },
        unique: true,
        partialFilterExpression: { normalizedMobile: { $type: 'string' } },
      },
      { name: 'idx_users_firm_status_type', key: { firmId: 1, status: 1, userType: 1 } },
      { name: 'idx_users_firm_role_template', key: { firmId: 1, roleTemplateId: 1 } },
    ],
  },
  {
    collection: COLLECTIONS.LOGIN_SESSIONS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['actorType', 'actorId', 'firmId', 'refreshTokenHash', 'expiresAt'],
        properties: {
          actorType: { enum: [...SESSION_ACTOR_TYPES] },
          actorId: { bsonType: 'objectId' },
          firmId: { bsonType: ['objectId', 'null'] },
          refreshTokenHash: { bsonType: 'string', minLength: 16 },
          expiresAt: { bsonType: 'date' },
        },
        oneOf: [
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
        ],
      },
    },
    indexes: [
      {
        name: 'idx_login_sessions_actor_expires',
        key: { actorType: 1, actorId: 1, expiresAt: -1 },
      },
      {
        name: 'idx_login_sessions_firm_actor_expires',
        key: { firmId: 1, actorId: 1, expiresAt: -1 },
        partialFilterExpression: { actorType: 'firmUser' },
      },
    ],
  },
  {
    collection: COLLECTIONS.SEQUENCE_COUNTERS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['scopeType', 'firmId', 'numberType', 'financialYear', 'currentValue'],
        properties: {
          scopeType: { enum: [...SEQUENCE_SCOPE_TYPES] },
          firmId: { bsonType: ['objectId', 'null'] },
          numberType: { bsonType: 'string', minLength: 1 },
          financialYear: { bsonType: 'string', minLength: 4 },
          currentValue: { bsonType: ['int', 'long'], minimum: 0 },
        },
        oneOf: [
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
        ],
      },
    },
    indexes: [
      {
        name: 'uq_sequence_counters_scope_key',
        key: { scopeType: 1, firmId: 1, numberType: 1, financialYear: 1 },
        unique: true,
      },
    ],
  },
  {
    collection: COLLECTIONS.IDEMPOTENCY_RECORDS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['firmId', 'idempotencyKey', 'requestHash', 'actionType', 'status', 'expiresAt'],
        properties: {
          firmId: { bsonType: 'objectId' },
          idempotencyKey: { bsonType: 'string', minLength: 8 },
          requestHash: { bsonType: 'string', minLength: 16 },
          actionType: { bsonType: 'string', minLength: 1 },
          status: { bsonType: 'string', minLength: 1 },
          expiresAt: { bsonType: 'date' },
        },
      },
    },
    indexes: [
      {
        name: 'uq_idempotency_firm_action_key',
        key: { firmId: 1, actionType: 1, idempotencyKey: 1 },
        unique: true,
      },
    ],
  },
  {
    collection: COLLECTIONS.GLOBAL_REFERENCE_MASTERS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['masterType', 'name', 'normalizedName', 'status'],
        properties: {
          masterType: { bsonType: 'string', minLength: 1 },
          parentId: { bsonType: ['objectId', 'null'] },
          name: { bsonType: 'string', minLength: 1 },
          normalizedName: { bsonType: 'string', minLength: 1 },
          status: { bsonType: 'string', minLength: 1 },
        },
      },
    },
    indexes: [
      {
        name: 'uq_global_ref_masters_type_parent_norm_name',
        key: { masterType: 1, parentId: 1, normalizedName: 1 },
        unique: true,
      },
      {
        name: 'idx_global_ref_masters_type_status_name',
        key: { masterType: 1, status: 1, name: 1 },
      },
    ],
  },
  {
    collection: COLLECTIONS.PROJECT_CLIENTS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['firmId', 'projectId', 'clientProfileId', 'isPrimary'],
        properties: {
          firmId: { bsonType: 'objectId' },
          projectId: { bsonType: 'objectId' },
          clientProfileId: { bsonType: 'objectId' },
          isPrimary: { bsonType: 'bool' },
        },
      },
    },
    indexes: [
      {
        name: 'uq_project_clients_firm_project_client',
        key: { firmId: 1, projectId: 1, clientProfileId: 1 },
        unique: true,
      },
      {
        name: 'uq_project_clients_single_primary',
        key: { firmId: 1, projectId: 1 },
        unique: true,
        partialFilterExpression: { isPrimary: true },
      },
    ],
  },
  {
    collection: COLLECTIONS.BILLABLE_ACTIVITIES,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'firmId',
          'projectId',
          'sourceType',
          'sourceId',
          'sourceLineId',
          'counselPayableAmount',
          'clientBillableAmount',
          'billingStatus',
        ],
        properties: {
          firmId: { bsonType: 'objectId' },
          projectId: { bsonType: 'objectId' },
          sourceType: { bsonType: 'string', minLength: 1 },
          sourceId: { bsonType: 'objectId' },
          sourceLineId: { bsonType: 'objectId' },
          counselPayableAmount: { bsonType: 'decimal', minimum: 0 },
          clientBillableAmount: { bsonType: 'decimal', minimum: 0 },
          billingStatus: { enum: [...BILLABLE_ACTIVITY_STATUSES] },
        },
      },
    },
    indexes: [
      {
        name: 'uq_billable_activities_source_line',
        key: { firmId: 1, sourceType: 1, sourceId: 1, sourceLineId: 1 },
        unique: true,
      },
      {
        name: 'idx_billable_activities_project_status',
        key: { firmId: 1, projectId: 1, billingStatus: 1 },
      },
    ],
  },
  {
    collection: COLLECTIONS.EXPENSES,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'firmId',
          'projectId',
          'expenseDate',
          'category',
          'expenseAmount',
          'paidAmount',
          'paymentStatus',
          'approvalStatus',
        ],
        properties: {
          firmId: { bsonType: 'objectId' },
          projectId: { bsonType: 'objectId' },
          expenseDate: { bsonType: 'date' },
          category: { bsonType: 'string', minLength: 1 },
          expenseAmount: { bsonType: 'decimal', minimum: 0.01 },
          paidAmount: { bsonType: 'decimal', minimum: 0 },
          paymentStatus: { enum: [...EXPENSE_PAYMENT_STATUSES] },
          approvalStatus: { enum: [...APPROVAL_STATUSES] },
        },
      },
    },
    indexes: [
      { name: 'idx_expenses_firm_project_date', key: { firmId: 1, projectId: 1, expenseDate: -1 } },
      {
        name: 'idx_expenses_firm_payment_date',
        key: { firmId: 1, paymentStatus: 1, expenseDate: -1 },
      },
      {
        name: 'idx_expenses_firm_approval_date',
        key: { firmId: 1, approvalStatus: 1, expenseDate: -1 },
      },
    ],
  },
  {
    collection: COLLECTIONS.JOURNAL_ENTRIES,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'firmId',
          'journalNumber',
          'postingDate',
          'financialYear',
          'sourceType',
          'sourceId',
          'lines',
          'totalDebit',
          'totalCredit',
          'status',
        ],
        properties: {
          firmId: { bsonType: 'objectId' },
          journalNumber: { bsonType: 'string', minLength: 1 },
          postingDate: { bsonType: 'date' },
          financialYear: { bsonType: 'string', minLength: 4 },
          sourceType: { enum: [...JOURNAL_SOURCE_TYPES] },
          sourceId: { bsonType: 'objectId' },
          reversalOfJournalId: { bsonType: ['objectId', 'null'] },
          lines: {
            bsonType: 'array',
            minItems: 2,
            maxItems: 100,
            items: {
              bsonType: 'object',
              required: ['accountId', 'debit', 'credit'],
              properties: {
                accountId: { bsonType: 'objectId' },
                debit: { bsonType: 'decimal', minimum: 0 },
                credit: { bsonType: 'decimal', minimum: 0 },
              },
            },
          },
          totalDebit: { bsonType: 'decimal', minimum: 0 },
          totalCredit: { bsonType: 'decimal', minimum: 0 },
          status: { enum: [...JOURNAL_STATUSES] },
        },
      },
    },
    indexes: [
      {
        name: 'uq_journal_entries_firm_number',
        key: { firmId: 1, journalNumber: 1 },
        unique: true,
      },
      {
        name: 'uq_journal_entries_original_source',
        key: { firmId: 1, sourceType: 1, sourceId: 1 },
        unique: true,
        partialFilterExpression: { reversalOfJournalId: { $type: 'null' } },
      },
      {
        name: 'idx_journal_entries_firm_posting_fy',
        key: { firmId: 1, postingDate: 1, financialYear: 1 },
      },
    ],
  },
  {
    collection: COLLECTIONS.TAX_RATE_MASTERS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: [
          'firmId',
          'sacCode',
          'taxCategory',
          'gstRate',
          'isExemptDefault',
          'isRcmDefault',
          'effectiveFrom',
          'version',
          'status',
        ],
        properties: {
          firmId: { bsonType: 'objectId' },
          sacCode: { bsonType: 'string', minLength: 1 },
          taxCategory: { bsonType: 'string', minLength: 1 },
          gstRate: { bsonType: 'decimal', minimum: 0, maximum: 100 },
          isExemptDefault: { bsonType: 'bool' },
          isRcmDefault: { bsonType: 'bool' },
          effectiveFrom: { bsonType: 'date' },
          effectiveTo: { bsonType: ['date', 'null'] },
          version: { bsonType: 'int', minimum: 1 },
          status: { bsonType: 'string', minLength: 1 },
        },
      },
    },
    indexes: [
      {
        name: 'idx_tax_rate_masters_firm_sac_effective',
        key: { firmId: 1, sacCode: 1, effectiveFrom: -1 },
      },
    ],
  },
  {
    collection: COLLECTIONS.FINANCIAL_PERIODS,
    validationLevel: 'strict',
    validationAction: 'error',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['firmId', 'financialYear', 'status', 'closeThroughDate'],
        properties: {
          firmId: { bsonType: 'objectId' },
          financialYear: { bsonType: 'string', minLength: 4 },
          status: { enum: [...FINANCIAL_PERIOD_STATUSES] },
          closeThroughDate: { bsonType: ['date', 'null'] },
        },
      },
    },
    indexes: [
      {
        name: 'uq_financial_periods_firm_fy',
        key: { firmId: 1, financialYear: 1 },
        unique: true,
      },
    ],
  },
];
