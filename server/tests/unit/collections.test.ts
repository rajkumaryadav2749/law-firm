import { describe, expect, it } from 'vitest';

import {
  COLLECTION_REGISTRY,
  COLLECTIONS,
  type CollectionScope,
  SCHEMA_MIGRATIONS_COLLECTION,
} from '@/constants/collections.js';

const EXPECTED_DECIMAL128_COLLECTIONS = [
  'counsel_fee_versions',
  'project_clients',
  'court_transactions',
  'conferences',
  'drafting_activities',
  'expenses',
  'billable_activities',
  'invoices',
  'tax_rate_masters',
  'credit_notes',
  'client_payments',
  'client_payment_allocations',
  'counsel_payments',
  'financial_adjustments',
  'refund_reversals',
  'journal_entries',
] as const;

const EXPECTED_ACID_COLLECTIONS = [
  'idempotency_records',
  'global_reference_masters',
  'shared_clients',
  'client_profiles',
  'shared_cases',
  'shared_change_requests',
  'shared_merge_history',
  'projects',
  'project_clients',
  'expenses',
  'billable_activities',
  'invoices',
  'credit_notes',
  'client_payments',
  'client_payment_allocations',
  'counsel_payments',
  'financial_adjustments',
  'refund_reversals',
  'journal_entries',
  'approvals',
  'documents',
  'document_versions',
  'audit_events',
  'sequence_counters',
  'tax_rate_masters',
  'financial_periods',
] as const;

const VALID_SCOPES = new Set<CollectionScope>(['global', 'platform', 'private']);

describe('46-collection registry', () => {
  it('registers exactly 46 unique contiguous collections matching COLLECTIONS', () => {
    expect(COLLECTION_REGISTRY).toHaveLength(46);

    const names = COLLECTION_REGISTRY.map((entry) => entry.name);
    const numbers = COLLECTION_REGISTRY.map((entry) => entry.number);
    const expectedNumbers = Array.from({ length: 46 }, (_, index) => index + 1);

    expect(new Set(names).size).toBe(46);
    expect(numbers).toEqual(expectedNumbers);

    const constantValues = Object.values(COLLECTIONS);
    expect(constantValues).toHaveLength(46);
    expect(new Set(constantValues)).toEqual(new Set(names));

    expect(names).not.toContain(SCHEMA_MIGRATIONS_COLLECTION);
    expect(SCHEMA_MIGRATIONS_COLLECTION).toBe('_schema_migrations');
  });

  it('locks Pre-P012 addendum collections #45 and #46 and valid scopes', () => {
    const entry45 = COLLECTION_REGISTRY[44];
    const entry46 = COLLECTION_REGISTRY[45];

    expect(entry45).toMatchObject({
      number: 45,
      name: 'tax_rate_masters',
      scope: 'private',
      usesDecimal128: true,
      usesAcidTransactions: true,
    });
    expect(entry46).toMatchObject({
      number: 46,
      name: 'financial_periods',
      scope: 'private',
      usesDecimal128: false,
      usesAcidTransactions: true,
    });

    for (const entry of COLLECTION_REGISTRY) {
      expect(VALID_SCOPES.has(entry.scope)).toBe(true);
      expect(entry.domain.length).toBeGreaterThan(0);
      expect(entry.phase).toMatch(/^P\d{3}$/);
    }
  });

  it('marks exactly 16 Decimal128 collections and 26 ACID transactional collections', () => {
    const decimal128Names = COLLECTION_REGISTRY.filter((entry) => entry.usesDecimal128).map(
      (entry) => entry.name,
    );
    const acidNames = COLLECTION_REGISTRY.filter((entry) => entry.usesAcidTransactions).map(
      (entry) => entry.name,
    );

    expect(decimal128Names).toHaveLength(16);
    expect(new Set(decimal128Names)).toEqual(new Set(EXPECTED_DECIMAL128_COLLECTIONS));

    expect(acidNames).toHaveLength(26);
    expect(new Set(acidNames)).toEqual(new Set(EXPECTED_ACID_COLLECTIONS));
  });
});
