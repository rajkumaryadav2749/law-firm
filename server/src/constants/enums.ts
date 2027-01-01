/**
 * Canonical domain status & type enums reconciled against:
 * - docs/02-requirement-traceability-matrix.md (v1.1 + Pre-P012 Addendum)
 * - docs/03-business-processes-and-state-machines.md (9 state machines)
 * - docs/06-solution-architecture-and-adrs.md (v1.2 Section G)
 *
 * Reconciliation notes:
 * - `FIRM_STATUSES` uses `'archived'` (not `'closed'`) per docs/02 #5, TEN-01 & docs/03 D.1.
 * - `BILLABLE_ACTIVITY_STATUSES` includes `'reserved'`, `'invoiced'` (= locked), `'nonBillable'`,
 *   and `'cancelled'` per docs/02 BILL-01 & docs/03 D.6.
 */

export const FIRM_STATUSES = ['pending', 'active', 'suspended', 'archived'] as const;
export type FirmStatus = (typeof FIRM_STATUSES)[number];

export const USER_TYPES = ['firmAdmin', 'user', 'staff'] as const;
export type UserType = (typeof USER_TYPES)[number];

/**
 * Project-level assignment roles stored on `project_assignments.assignmentRole` (ERD 5.5).
 */
export const PROJECT_ASSIGNMENT_ROLES = ['caseManager', 'associate', 'clerk'] as const;
export type ProjectAssignmentRole = (typeof PROJECT_ASSIGNMENT_ROLES)[number];

export const SESSION_ACTOR_TYPES = ['platformAdmin', 'firmUser'] as const;
export type SessionActorType = (typeof SESSION_ACTOR_TYPES)[number];

export const AUDIT_ACTOR_TYPES = ['user', 'superAdmin', 'systemJob'] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

export const ACCOUNT_STATUSES = ['invited', 'active', 'inactive', 'locked'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const SEQUENCE_SCOPE_TYPES = ['platform', 'firm'] as const;
export type SequenceScopeType = (typeof SEQUENCE_SCOPE_TYPES)[number];

export const PLATFORM_SEQUENCE_NUMBER_TYPES = ['sharedClient', 'sharedCase'] as const;
export type PlatformSequenceNumberType = (typeof PLATFORM_SEQUENCE_NUMBER_TYPES)[number];

export const FIRM_SEQUENCE_NUMBER_TYPES = [
  'file',
  'invoice',
  'receipt',
  'creditNote',
  'counselPayment',
  'journal',
  'adjustment',
] as const;
export type FirmSequenceNumberType = (typeof FIRM_SEQUENCE_NUMBER_TYPES)[number];

export const SEQUENCE_NUMBER_TYPES = [
  ...PLATFORM_SEQUENCE_NUMBER_TYPES,
  ...FIRM_SEQUENCE_NUMBER_TYPES,
] as const;
export type SequenceNumberType = (typeof SEQUENCE_NUMBER_TYPES)[number];

export const APPROVAL_STATUSES = ['notRequired', 'pending', 'approved', 'rejected'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_TARGET_TYPES = [
  'expense',
  'counselFeeOverride',
  'invoiceFinalization',
  'financialAdjustment',
  'creditNote',
] as const;
export type ApprovalTargetType = (typeof APPROVAL_TARGET_TYPES)[number];

export const EXPENSE_PAYMENT_STATUSES = ['unpaid', 'paid'] as const;
export type ExpensePaymentStatus = (typeof EXPENSE_PAYMENT_STATUSES)[number];

export const PAYMENT_MODES = ['cash', 'UPI', 'bankTransfer', 'cheque', 'other'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const BILLABLE_ACTIVITY_STATUSES = [
  'unbilled',
  'reserved',
  'invoiced',
  'released',
  'cancelled',
  'nonBillable',
] as const;
export type BillableActivityStatus = (typeof BILLABLE_ACTIVITY_STATUSES)[number];

export const BILLING_LOCK_STATES = ['unbilled', 'reserved', 'invoiced', 'released'] as const;
export type BillingLockState = (typeof BILLING_LOCK_STATES)[number];

export const CLIENT_TYPES = [
  'individual',
  'corporate',
  'government',
  'PSU',
  'trust',
  'NGO',
  'partnership',
] as const;
export type ClientType = (typeof CLIENT_TYPES)[number];

export const COUNSEL_TYPES = [
  'senior',
  'AOR',
  'retainer',
  'external',
  'inHouse',
  'junior',
] as const;
export type CounselType = (typeof COUNSEL_TYPES)[number];

/**
 * Distinct from `COUNSEL_TYPES` (profile classification): describes engagement
 * role of a counsel on a specific project (`project_counsels.engagementRole`).
 */
export const PROJECT_COUNSEL_ENGAGEMENT_ROLES = [
  'lead',
  'senior',
  'briefing',
  'junior',
  'local',
  'AOR',
  'other',
] as const;
export type ProjectCounselEngagementRole = (typeof PROJECT_COUNSEL_ENGAGEMENT_ROLES)[number];

export const FEE_SCOPE_TYPES = ['base', 'forum', 'project'] as const;
export type FeeScopeType = (typeof FEE_SCOPE_TYPES)[number];

export const FEE_LINE_HEADS = ['appearance', 'longArgument', 'conference', 'other'] as const;
export type FeeLineHead = (typeof FEE_LINE_HEADS)[number];

export const CONFERENCE_MODES = ['chamber', 'court', 'online', 'phone', 'other'] as const;
export type ConferenceMode = (typeof CONFERENCE_MODES)[number];

export const DRAFTING_WORK_TYPES = ['drafting', 'settling'] as const;
export type DraftingWorkType = (typeof DRAFTING_WORK_TYPES)[number];

export const DRAFTING_CATEGORIES = ['drafting', 'settling', 'miscellaneous'] as const;
export type DraftingCategory = (typeof DRAFTING_CATEGORIES)[number];

export const DRAFTING_DOCUMENT_TYPES = [
  'petition',
  'reply',
  'rejoinder',
  'notice',
  'affidavit',
  'application',
  'other',
] as const;
export type DraftingDocumentType = (typeof DRAFTING_DOCUMENT_TYPES)[number];

export const DRAFTING_STATUSES = [
  'assigned',
  'inProgress',
  'forSettling',
  'finalized',
  'filed',
  'cancelled',
] as const;
export type DraftingStatus = (typeof DRAFTING_STATUSES)[number];

export const CLIENT_SYNOPSIS_STATUSES = ['draft', 'pendingApproval', 'approved'] as const;
export type ClientSynopsisStatus = (typeof CLIENT_SYNOPSIS_STATUSES)[number];

export const PROJECT_STATUSES = [
  'draft',
  'active',
  'pending',
  'stayed',
  'onHold',
  'disposed',
  'withdrawn',
  'settled',
  'transferred',
  'closed',
  'archived',
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const REPRESENTING_PARTY_ROLES = [
  'petitioner',
  'respondent',
  'appellant',
  'intervenor',
  'complainant',
  'accused',
  'other',
] as const;
export type RepresentingPartyRole = (typeof REPRESENTING_PARTY_ROLES)[number];

/**
 * Exact 12 canonical related-matter link types locked in docs/02 & docs/03.
 */
export const PROJECT_RELATED_LINK_TYPES = [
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
] as const;
export type ProjectRelatedLinkType = (typeof PROJECT_RELATED_LINK_TYPES)[number];

export const INVOICE_STATUSES = [
  'draft',
  'pendingApproval',
  'finalized',
  'partPaid',
  'paid',
  'cancelled',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const CREDIT_NOTE_STATUSES = ['draft', 'pendingApproval', 'posted', 'cancelled'] as const;
export type CreditNoteStatus = (typeof CREDIT_NOTE_STATUSES)[number];

export const CLIENT_PAYMENT_STATUSES = [
  'draft',
  'posted',
  'partiallyRefunded',
  'refunded',
  'reversed',
] as const;
export type ClientPaymentStatus = (typeof CLIENT_PAYMENT_STATUSES)[number];

export const COUNSEL_PAYMENT_STATUSES = ['draft', 'pendingApproval', 'posted', 'reversed'] as const;
export type CounselPaymentStatus = (typeof COUNSEL_PAYMENT_STATUSES)[number];

export const REFUND_REVERSAL_TYPES = ['refund', 'reversal', 'cancellation'] as const;
export type RefundReversalType = (typeof REFUND_REVERSAL_TYPES)[number];

export const FINANCIAL_ADJUSTMENT_TYPES = [
  'debit',
  'credit',
  'writeOff',
  'reclassification',
  'roundOffCorrection',
] as const;
export type FinancialAdjustmentType = (typeof FINANCIAL_ADJUSTMENT_TYPES)[number];

/**
 * Includes `counselFeeRecognition` (Pre-P012 1-to-1 idempotent accrual linked
 * to `billable_activities._id`).
 */
export const JOURNAL_SOURCE_TYPES = [
  'invoice',
  'clientPayment',
  'counselFeeRecognition',
  'counselPayment',
  'expense',
  'creditNote',
  'refund',
  'adjustment',
  'openingMigration',
] as const;
export type JournalSourceType = (typeof JOURNAL_SOURCE_TYPES)[number];

export const JOURNAL_STATUSES = ['draft', 'posted', 'reversed'] as const;
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];

export const FINANCIAL_PERIOD_STATUSES = ['open', 'closed'] as const;
export type FinancialPeriodStatus = (typeof FINANCIAL_PERIOD_STATUSES)[number];

export const CHANGE_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'withdrawn'] as const;
export type ChangeRequestStatus = (typeof CHANGE_REQUEST_STATUSES)[number];

export const DOCUMENT_VISIBILITIES = ['internalOnly', 'clientShareable'] as const;
export type DocumentVisibility = (typeof DOCUMENT_VISIBILITIES)[number];

export const DOCUMENT_OWNER_TYPES = [
  'project',
  'courtTransaction',
  'conference',
  'draftingActivity',
  'expense',
  'invoice',
  'clientPayment',
  'counselPayment',
  'clientProfile',
  'sharedCase',
] as const;
export type DocumentOwnerType = (typeof DOCUMENT_OWNER_TYPES)[number];

export const REPORT_EXPORT_JOB_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
  'expired',
] as const;
export type ReportExportJobStatus = (typeof REPORT_EXPORT_JOB_STATUSES)[number];

export const BANK_ACCOUNT_TYPES = ['current', 'savings', 'overdraft'] as const;
export type BankAccountType = (typeof BANK_ACCOUNT_TYPES)[number];

export const NUMBERING_SEPARATORS = ['/', '-'] as const;
export type NumberingSeparator = (typeof NUMBERING_SEPARATORS)[number];
