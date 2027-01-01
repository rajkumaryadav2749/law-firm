import { format } from 'date-fns';

import type { PanelId } from '@/store/uiStore';

export type PanelIconName =
  | 'activity'
  | 'archive'
  | 'barChart'
  | 'bookOpen'
  | 'briefcase'
  | 'building'
  | 'checkSquare'
  | 'clipboardList'
  | 'creditCard'
  | 'fileText'
  | 'folderOpen'
  | 'gavel'
  | 'globe'
  | 'layoutDashboard'
  | 'receipt'
  | 'scale'
  | 'settings'
  | 'shieldCheck'
  | 'userCheck'
  | 'users'
  | 'wallet';

export interface PanelNavItem {
  key: string;
  label: string;
  route: string;
  icon: PanelIconName;
  shared?: boolean;
  description: string;
}

export interface PanelKpiItem {
  key: string;
  label: string;
  value: string;
  hint: string;
  numeric?: boolean;
}

export interface PanelConfig {
  id: PanelId;
  label: string;
  shortLabel: string;
  scopeBadge: string;
  scopeDescription: string;
  isPlatform: boolean;
  privacyNotice?: string;
  navItems: PanelNavItem[];
  kpis: PanelKpiItem[];
}

/**
 * Static tenant identity badge shown on firm panels (RC-08).
 * Strictly NO multi-firm dropdown switcher exists anywhere in the UI.
 */
export const STATIC_FIRM_BADGE = {
  firmCode: 'FA',
  firmName: 'Verma & Associates LLP',
  label: 'FA · Verma & Associates LLP',
} as const;

export const PANEL_ORDER: readonly PanelId[] = ['super-admin', 'firm-admin', 'user', 'staff'];

const IST_TIMEZONE = 'Asia/Kolkata';

const istYearMonthFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: IST_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
});

export interface FinancialYearBadgeInfo {
  fyCode: string;
  rangeLabel: string;
  pillText: string;
}

/**
 * Computes the current Indian Financial Year (April–March) in Asia/Kolkata
 * without UTC-host `-1 day` shift, formatting month labels via `date-fns`.
 */
export function getIndianFinancialYearInfo(
  referenceDate: Date = new Date(),
): FinancialYearBadgeInfo {
  const parts = istYearMonthFormatter.formatToParts(referenceDate);
  const year = Number(parts.find((part) => part.type === 'year')?.value ?? '2026');
  const month = Number(parts.find((part) => part.type === 'month')?.value ?? '4');

  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  const startLabel = format(new Date(Date.UTC(startYear, 3, 15)), 'MMM yyyy');
  const endLabel = format(new Date(Date.UTC(endYear, 2, 15)), 'MMM yyyy');
  const fyCode = `FY ${startYear}-${String(endYear % 100).padStart(2, '0')}`;

  return {
    fyCode,
    rangeLabel: `${startLabel} – ${endLabel}`,
    pillText: `${fyCode} · Apr–Mar`,
  };
}

export const PANEL_DEFINITIONS: Record<PanelId, PanelConfig> = {
  'super-admin': {
    id: 'super-admin',
    label: 'Super Admin',
    shortLabel: 'Super Admin',
    scopeBadge: 'GLOBAL PLATFORM SCOPE',
    scopeDescription:
      'Platform governance, firm onboarding, global reference masters, and shared directory change requests. Private firm records stay isolated.',
    isPlatform: true,
    privacyNotice:
      'Group Finance Summary is hidden by default and displays aggregate figures only when a firm opts in (allowGroupFinanceSummary: true).',
    navItems: [
      {
        key: 'dashboard',
        label: 'Platform Overview',
        route: '/platform',
        icon: 'layoutDashboard',
        description:
          'Platform registry health, pending approvals, and opt-in group summary status.',
      },
      {
        key: 'firms',
        label: 'Firm Registry',
        route: '/platform/firms',
        icon: 'building',
        description: 'Onboard, activate, suspend, or archive tenant law firms.',
      },
      {
        key: 'admins',
        label: 'Platform Admins',
        route: '/platform/admins',
        icon: 'shieldCheck',
        description: 'Manage platform administrators and provision Firm Admin accounts.',
      },
      {
        key: 'reference-masters',
        label: 'Global Masters',
        route: '/platform/reference-masters',
        icon: 'globe',
        shared: true,
        description: 'Approve forums, courts, benches, judges, case types, and sub-types.',
      },
      {
        key: 'change-requests',
        label: 'Change Requests',
        route: '/platform/change-requests',
        icon: 'clipboardList',
        shared: true,
        description: 'Review field-level diffs submitted by Firm Admins for shared records.',
      },
      {
        key: 'merge-tool',
        label: 'Duplicate Merge',
        route: '/platform/merge-tool',
        icon: 'scale',
        shared: true,
        description: 'Merge duplicate shared directory records with redirect history.',
      },
      {
        key: 'archives',
        label: 'Soft Archives',
        route: '/platform/archives',
        icon: 'archive',
        description: 'Inspect and restore soft-archived shared directory entities.',
      },
      {
        key: 'health',
        label: 'Platform Health',
        route: '/platform/health',
        icon: 'activity',
        description: 'Monitor replica-set status, async queues, and backup readiness.',
      },
      {
        key: 'audit',
        label: 'Audit Log',
        route: '/platform/audit',
        icon: 'fileText',
        description: 'Scoped platform audit trail (zero IP/device tracking per OOS-16).',
      },
    ],
    kpis: [
      {
        key: 'active-firms',
        label: 'Active Firms',
        value: '3',
        hint: 'FA · FB · FC (synthetic)',
        numeric: true,
      },
      {
        key: 'pending-onboarding',
        label: 'Pending Onboarding',
        value: '1',
        hint: 'Awaiting activation',
        numeric: true,
      },
      {
        key: 'open-change-requests',
        label: 'Open Change Requests',
        value: '4',
        hint: 'Shared masters & directory',
        numeric: true,
      },
      {
        key: 'platform-health',
        label: 'Queue & Backup Health',
        value: 'Healthy',
        hint: 'Mock readiness status',
      },
    ],
  },
  'firm-admin': {
    id: 'firm-admin',
    label: 'Firm Admin',
    shortLabel: 'Firm Admin',
    scopeBadge: STATIC_FIRM_BADGE.label,
    scopeDescription:
      'Full single-firm workspace across legal operations, counsel fees, GST/RCM billing, collections, payables, approvals, and dual P&L.',
    isPlatform: false,
    navItems: [
      {
        key: 'dashboard',
        label: 'Dashboard',
        route: '/app/dashboard',
        icon: 'layoutDashboard',
        description: '10 core firm KPIs for the current April–March financial year.',
      },
      {
        key: 'shared-clients',
        label: 'Shared Clients',
        route: '/app/shared/clients',
        icon: 'globe',
        shared: true,
        description: 'Search consenting shared clients and auto-fill private profiles.',
      },
      {
        key: 'shared-cases',
        label: 'Shared Cases',
        route: '/app/shared/cases',
        icon: 'scale',
        shared: true,
        description: 'Discover public shared cases (restricted cases filtered server-side).',
      },
      {
        key: 'clients',
        label: 'Client Profiles',
        route: '/app/clients',
        icon: 'users',
        description: 'Firm-private client codes, contact overrides, and masked tax fields.',
      },
      {
        key: 'counsels',
        label: 'Counsel Master',
        route: '/app/counsels',
        icon: 'userCheck',
        description: 'Counsel profiles and W.E.F. versioned fee schedules (6 locked heads).',
      },
      {
        key: 'projects',
        label: 'Projects',
        route: '/app/projects',
        icon: 'briefcase',
        description: 'Matters, primary client shares, team assignments, and related links.',
      },
      {
        key: 'hearings',
        label: 'Court Transactions',
        route: '/app/hearings',
        icon: 'gavel',
        description: 'Strict hearing records, dual synopsis, and per-counsel fee lines.',
      },
      {
        key: 'cause-list',
        label: 'Cause List',
        route: '/app/cause-list',
        icon: 'clipboardList',
        description: 'Printable list grouped by Forum / Court Number / Judge / Counsel.',
      },
      {
        key: 'conferences',
        label: 'Conferences',
        route: '/app/conferences',
        icon: 'users',
        description: 'Conference logs across chamber, court, online, phone, or other modes.',
      },
      {
        key: 'drafting',
        label: 'Drafting',
        route: '/app/drafting',
        icon: 'fileText',
        description: 'Drafting & settling lifecycle with 1x/2x/3x fee multipliers.',
      },
      {
        key: 'expenses',
        label: 'Expenses',
        route: '/app/expenses',
        icon: 'receipt',
        description: 'Project-linked expenses with single-payment settlement.',
      },
      {
        key: 'documents',
        label: 'Documents',
        route: '/app/documents',
        icon: 'folderOpen',
        description: 'Append-only versioned files stored in private object storage.',
      },
      {
        key: 'invoices',
        label: 'Invoices',
        route: '/app/invoices',
        icon: 'fileText',
        description: 'Single-project GST/RCM invoices with half-up roundOff.',
      },
      {
        key: 'client-payments',
        label: 'Client Receipts',
        route: '/app/client-payments',
        icon: 'creditCard',
        description: 'Receipts, TDS, and zero-unallocated multi-invoice allocations.',
      },
      {
        key: 'counsel-payments',
        label: 'Counsel Payouts',
        route: '/app/counsel-payments',
        icon: 'wallet',
        description: 'Installment payouts capped at accrued counsel payable.',
      },
      {
        key: 'accounting',
        label: 'Ledgers & Dual P&L',
        route: '/app/accounting/pnl',
        icon: 'bookOpen',
        description: 'Dynamic opening balances, double-entry journals, and Accrual/Cash P&L.',
      },
      {
        key: 'approvals',
        label: 'Approvals Queue',
        route: '/app/approvals',
        icon: 'checkSquare',
        description: 'Single-level approvals with creator self-approval blocked.',
      },
      {
        key: 'reports',
        label: 'Reports (16)',
        route: '/app/reports',
        icon: 'barChart',
        description: 'Operational and financial reports exported as PDF or .xlsx.',
      },
      {
        key: 'settings',
        label: 'Firm Settings',
        route: '/firm/settings',
        icon: 'settings',
        description: 'FY numbering, 5 approval toggles, and group finance privacy flag.',
      },
      {
        key: 'users',
        label: 'Users & Staff',
        route: '/firm/users',
        icon: 'shieldCheck',
        description: 'Firm users, staff accounts, lifecycle controls, and project access scope.',
      },
      {
        key: 'assignments',
        label: 'Project Assignments',
        route: '/firm/assignments',
        icon: 'briefcase',
        description:
          'Assign Users and Staff to projects, apply restrict-only overrides, and inspect dated history.',
      },
      {
        key: 'role-templates',
        label: 'Role Templates',
        route: '/firm/roles',
        icon: 'settings',
        description:
          'Configure 16×6 permission matrices, starter defaults, and sensitive field visibility.',
      },
      {
        key: 'profile',
        label: 'My Profile',
        route: '/firm/profile',
        icon: 'userCheck',
        description: 'View your role and project access and update contact details.',
      },
    ],
    kpis: [
      {
        key: 'total-clients',
        label: 'Total Clients',
        value: '48',
        hint: 'Active profiles',
        numeric: true,
      },
      {
        key: 'total-counsels',
        label: 'Total Counsels',
        value: '14',
        hint: 'Engaged panel',
        numeric: true,
      },
      {
        key: 'total-projects',
        label: 'Total Projects',
        value: '62',
        hint: 'FY 2026-27',
        numeric: true,
      },
      {
        key: 'active-cases',
        label: 'Active Cases',
        value: '41',
        hint: 'Ongoing matters',
        numeric: true,
      },
      {
        key: 'total-billing',
        label: 'Total Billing',
        value: '₹42,50,000.00',
        hint: 'Finalized invoices',
        numeric: true,
      },
      {
        key: 'payment-received',
        label: 'Total Payment Received',
        value: '₹31,20,000.00',
        hint: 'Gross incl. TDS',
        numeric: true,
      },
      {
        key: 'pending-payments',
        label: 'Total Pending Client Payments',
        value: '₹11,30,000.00',
        hint: 'Outstanding due',
        numeric: true,
      },
      {
        key: 'counsel-payables',
        label: 'Total Counsel Payables',
        value: '₹6,85,000.00',
        hint: 'Accrued unpaid',
        numeric: true,
      },
      {
        key: 'total-expenses',
        label: 'Total Expenses',
        value: '₹1,94,500.00',
        hint: 'Project-linked',
        numeric: true,
      },
      {
        key: 'project-pnl',
        label: 'Project-wise Profit / Loss',
        value: '₹22,40,500.00',
        hint: 'Accrual & Cash view',
        numeric: true,
      },
    ],
  },
  user: {
    id: 'user',
    label: 'User · Associate',
    shortLabel: 'User',
    scopeBadge: STATIC_FIRM_BADGE.label,
    scopeDescription:
      'Assigned projects only, governed by one role template, user overrides, and sensitive-field visibility flags.',
    isPlatform: false,
    navItems: [
      {
        key: 'dashboard',
        label: 'Dashboard',
        route: '/app/dashboard',
        icon: 'layoutDashboard',
        description: '8 assigned-project KPIs (payment overview gated by flag).',
      },
      {
        key: 'shared-clients',
        label: 'Shared Clients',
        route: '/app/shared/clients',
        icon: 'globe',
        shared: true,
        description: 'Search consenting shared clients and add new shared entries.',
      },
      {
        key: 'shared-cases',
        label: 'Shared Cases',
        route: '/app/shared/cases',
        icon: 'scale',
        shared: true,
        description: 'Search public shared cases (restricted matters hidden).',
      },
      {
        key: 'clients',
        label: 'Client Profiles',
        route: '/app/clients',
        icon: 'users',
        description: 'View authorized client profile details.',
      },
      {
        key: 'counsels',
        label: 'Counsel Master',
        route: '/app/counsels',
        icon: 'userCheck',
        description: 'View counsel contacts and permitted schedules.',
      },
      {
        key: 'projects',
        label: 'Assigned Projects',
        route: '/app/projects',
        icon: 'briefcase',
        description: 'Matters explicitly assigned via project_assignments.',
      },
      {
        key: 'hearings',
        label: 'Court Transactions',
        route: '/app/hearings',
        icon: 'gavel',
        description: 'Log hearings and manage client synopsis drafts.',
      },
      {
        key: 'cause-list',
        label: 'Cause List',
        route: '/app/cause-list',
        icon: 'clipboardList',
        description: 'Printable court list for assigned matters.',
      },
      {
        key: 'conferences',
        label: 'Conferences',
        route: '/app/conferences',
        icon: 'users',
        description: 'Log conferences for assigned projects.',
      },
      {
        key: 'drafting',
        label: 'Drafting',
        route: '/app/drafting',
        icon: 'fileText',
        description: 'Track drafting and settling milestones.',
      },
      {
        key: 'expenses',
        label: 'Expenses',
        route: '/app/expenses',
        icon: 'receipt',
        description: 'Submit project-linked expenses.',
      },
      {
        key: 'documents',
        label: 'Documents',
        route: '/app/documents',
        icon: 'folderOpen',
        description: 'Upload and download versioned case files.',
      },
      {
        key: 'reports',
        label: 'Reports (11)',
        route: '/app/reports',
        icon: 'barChart',
        description: 'Up to 11 assigned-scope operational and permitted reports.',
      },
      {
        key: 'profile',
        label: 'My Profile',
        route: '/firm/profile',
        icon: 'userCheck',
        description: 'View your role and project access and update contact details.',
      },
    ],
    kpis: [
      {
        key: 'assigned-projects',
        label: 'Total Assigned Projects',
        value: '12',
        hint: 'Active scope',
        numeric: true,
      },
      {
        key: 'active-cases',
        label: 'Active Cases',
        value: '9',
        hint: 'Assigned matters',
        numeric: true,
      },
      {
        key: 'recent-hearings',
        label: 'Recent Court Transactions',
        value: '16',
        hint: 'Last 30 days',
        numeric: true,
      },
      {
        key: 'upcoming-hearings',
        label: 'Upcoming Hearing Dates',
        value: '7',
        hint: 'List view (no calendar)',
        numeric: true,
      },
      {
        key: 'pending-activities',
        label: 'Pending Activities',
        value: '5',
        hint: 'Needs follow-up',
        numeric: true,
      },
      {
        key: 'recent-drafting',
        label: 'Recent Drafting Work',
        value: '8',
        hint: 'In progress / review',
        numeric: true,
      },
      {
        key: 'work-summary',
        label: 'Project-wise Work Summary',
        value: '12',
        hint: 'Tracked matters',
        numeric: true,
      },
      {
        key: 'payment-overview',
        label: 'Payment Status Overview',
        value: 'Flag-Gated',
        hint: 'Shown only if granted',
      },
    ],
  },
  staff: {
    id: 'staff',
    label: 'Staff · Clerk',
    shortLabel: 'Staff',
    scopeBadge: STATIC_FIRM_BADGE.label,
    scopeDescription:
      'Operational court-clerk entry on assigned projects only. Counsel payout module (PAYMENT_PAY) and user administration are hard-blocked.',
    isPlatform: false,
    navItems: [
      {
        key: 'dashboard',
        label: 'Dashboard',
        route: '/app/dashboard',
        icon: 'layoutDashboard',
        description: '7 operational KPIs for assigned daily court work.',
      },
      {
        key: 'shared-clients',
        label: 'Shared Clients',
        route: '/app/shared/clients',
        icon: 'globe',
        shared: true,
        description: 'Search consenting shared clients and add new entries.',
      },
      {
        key: 'shared-cases',
        label: 'Shared Cases',
        route: '/app/shared/cases',
        icon: 'scale',
        shared: true,
        description: 'Search public shared cases (restricted cases excluded).',
      },
      {
        key: 'projects',
        label: 'Assigned Projects',
        route: '/app/projects',
        icon: 'briefcase',
        description: 'Read-only overview of assigned matters.',
      },
      {
        key: 'hearings',
        label: 'Court Transactions',
        route: '/app/hearings',
        icon: 'gavel',
        description: 'Enter daily court transactions and next hearing dates.',
      },
      {
        key: 'cause-list',
        label: 'Cause List',
        route: '/app/cause-list',
        icon: 'clipboardList',
        description: 'Printable court list grouped by Forum / Court / Judge / Counsel.',
      },
      {
        key: 'conferences',
        label: 'Conferences',
        route: '/app/conferences',
        icon: 'users',
        description: 'Record scheduled conference entries.',
      },
      {
        key: 'drafting',
        label: 'Drafting',
        route: '/app/drafting',
        icon: 'fileText',
        description: 'Update drafting task status on assigned matters.',
      },
      {
        key: 'expenses',
        label: 'Expenses',
        route: '/app/expenses',
        icon: 'receipt',
        description: 'Log project-linked court and filing expenses.',
      },
      {
        key: 'documents',
        label: 'Documents',
        route: '/app/documents',
        icon: 'folderOpen',
        description: 'Upload bills and court filings to assigned projects.',
      },
      {
        key: 'reports',
        label: 'Reports (9)',
        route: '/app/reports',
        icon: 'barChart',
        description: 'Up to 9 assigned operational reports (no finance/ageing).',
      },
      {
        key: 'profile',
        label: 'My Profile',
        route: '/firm/profile',
        icon: 'userCheck',
        description: 'View your role and project access and update contact details.',
      },
    ],
    kpis: [
      {
        key: 'assigned-projects',
        label: 'Assigned Projects',
        value: '8',
        hint: 'Active scope',
        numeric: true,
      },
      {
        key: 'todays-court',
        label: "Today's Court Activities",
        value: '3',
        hint: 'Logged today',
        numeric: true,
      },
      {
        key: 'upcoming-hearings',
        label: 'Upcoming Hearing Details',
        value: '6',
        hint: 'List feed only',
        numeric: true,
      },
      {
        key: 'pending-entries',
        label: 'Pending Entries',
        value: '4',
        hint: 'Awaiting update',
        numeric: true,
      },
      {
        key: 'recent-transactions',
        label: 'Recent Transactions',
        value: '11',
        hint: 'Last 7 days',
        numeric: true,
      },
      {
        key: 'drafting-tasks',
        label: 'Drafting Tasks',
        value: '5',
        hint: 'Assigned drafts',
        numeric: true,
      },
      {
        key: 'daily-summary',
        label: 'Daily Work Summary',
        value: '7',
        hint: 'Items completed',
        numeric: true,
      },
    ],
  },
};
