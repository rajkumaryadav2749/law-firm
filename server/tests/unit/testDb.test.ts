import { describe, expect, it } from 'vitest';

import {
  assertDroppableTestDbName,
  buildIsolatedTestDbName,
  isLiveTestDbConfigured,
  MAX_MONGO_DB_NAME_LENGTH,
  resolveIsolatedTestUri,
  sanitizeSuiteName,
  TEST_DB_PREFIX,
} from '../helpers/testDb.js';

describe('isolated test database helper', () => {
  it('detects live test DB configuration while ignoring placeholders', () => {
    expect(isLiveTestDbConfigured({})).toBe(false);
    expect(
      isLiveTestDbConfigured({
        MONGODB_TEST_URI: 'mongodb+srv://<username>:<password>@<cluster>/dev',
      }),
    ).toBe(false);
    expect(
      isLiveTestDbConfigured({
        MONGODB_TEST_URI: 'mongodb://127.0.0.1:27017/law_firm_erp_dev',
      }),
    ).toBe(true);
    expect(
      isLiveTestDbConfigured({
        MONGODB_URI: 'mongodb://127.0.0.1:27017/law_firm_erp_dev',
      }),
    ).toBe(true);
  });

  it('sanitizes suite names and enforces the 63-char MongoDB database limit', () => {
    expect(sanitizeSuiteName('Tenant Isolation / API Suite!')).toBe('tenant_isolation_api_suite');
    expect(sanitizeSuiteName('---')).toBe('suite');

    const longDbName = buildIsolatedTestDbName('a'.repeat(120), 'abc123def456');
    expect(longDbName.startsWith(TEST_DB_PREFIX)).toBe(true);
    expect(longDbName.endsWith('_abc123def456')).toBe(true);
    expect(longDbName.length).toBeLessThanOrEqual(MAX_MONGO_DB_NAME_LENGTH);
  });

  it('rewrites MongoDB URIs to isolated erp_test_* databases and masks credentials', () => {
    const result = resolveIsolatedTestUri(
      'mongodb+srv://tester:secretpass@cluster0.example.mongodb.net/law_firm_erp_dev?retryWrites=true&w=majority',
      'Billing Lock',
      { nodeEnv: 'test', uniqueToken: 'deadbeef1234' },
    );

    expect(result.dbName).toBe('erp_test_billing_lock_deadbeef1234');
    expect(result.uri).toContain('/erp_test_billing_lock_deadbeef1234?retryWrites=true&w=majority');
    expect(result.uri).not.toContain('/law_firm_erp_dev');
    expect(result.maskedUri).toBe(
      'mongodb+srv://***:***@cluster0.example.mongodb.net/erp_test_billing_lock_deadbeef1234?retryWrites=true&w=majority',
    );
    expect(result.maskedUri).not.toContain('secretpass');
    expect(result.isLocalhost).toBe(false);
  });

  it('blocks production/staging NODE_ENV, placeholders, and prod-named base DBs without leaking secrets', () => {
    expect(() =>
      resolveIsolatedTestUri('mongodb://u:secret@127.0.0.1:27017/law_firm_erp_dev', 'smoke', {
        nodeEnv: 'production',
      }),
    ).toThrow(/SAFETY BLOCK/);

    expect(() =>
      resolveIsolatedTestUri('mongodb://u:secret@127.0.0.1:27017/law_firm_erp_dev', 'smoke', {
        nodeEnv: 'staging',
      }),
    ).toThrow(/SAFETY BLOCK/);

    expect(() =>
      resolveIsolatedTestUri('mongodb+srv://<username>:<password>@<cluster>/dev', 'smoke', {
        nodeEnv: 'test',
      }),
    ).toThrow(/Missing or placeholder/);

    let caughtMessage = '';
    try {
      resolveIsolatedTestUri('mongodb://admin:never-leak-pw@127.0.0.1:27017/erp_prod', 'smoke', {
        nodeEnv: 'test',
      });
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : String(err);
    }
    expect(caughtMessage).toContain('SAFETY BLOCK');
    expect(caughtMessage).not.toContain('never-leak-pw');
  });

  it('refuses to drop any database not prefixed with erp_test_', () => {
    expect(() => assertDroppableTestDbName('erp_test_suite_001')).not.toThrow();
    expect(() => assertDroppableTestDbName('law_firm_erp_dev')).toThrow(/SAFETY BLOCK/);
    expect(() => assertDroppableTestDbName('test')).toThrow(/SAFETY BLOCK/);
    expect(() => assertDroppableTestDbName(`erp_test_${'x'.repeat(60)}`)).toThrow(/63 characters/);
  });
});
