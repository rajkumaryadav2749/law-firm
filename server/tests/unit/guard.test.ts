import { describe, expect, it } from 'vitest';

import {
  assertSafeLocalSeedEnvironment,
  extractDatabaseName,
  isLocalhostMongoUri,
  isPlaceholderMongoUri,
  maskMongoUri,
} from '@/seeds/guard.js';

describe('seed safety guard', () => {
  describe('maskMongoUri', () => {
    it('masks credentials in mongodb and mongodb+srv URIs', () => {
      expect(maskMongoUri('mongodb://devuser:supersecret@127.0.0.1:27017/law_firm_erp_dev')).toBe(
        'mongodb://***:***@127.0.0.1:27017/law_firm_erp_dev',
      );
      expect(
        maskMongoUri(
          'mongodb+srv://atlasUser:p@ssword@cluster0.example.mongodb.net/law_firm_erp_dev?retryWrites=true',
        ),
      ).toBe(
        'mongodb+srv://***:***@cluster0.example.mongodb.net/law_firm_erp_dev?retryWrites=true',
      );
    });

    it('leaves URIs without credentials unchanged', () => {
      expect(maskMongoUri('mongodb://127.0.0.1:27017/law_firm_erp_dev')).toBe(
        'mongodb://127.0.0.1:27017/law_firm_erp_dev',
      );
    });

    it('returns a placeholder for invalid URI strings', () => {
      expect(maskMongoUri('not-a-uri')).toBe('<invalid-mongo-uri>');
    });
  });

  describe('isPlaceholderMongoUri', () => {
    it('detects missing, blank, and template URIs', () => {
      expect(isPlaceholderMongoUri(undefined)).toBe(true);
      expect(isPlaceholderMongoUri('   ')).toBe(true);
      expect(isPlaceholderMongoUri('mongodb+srv://<username>:<password>@<cluster>/dev')).toBe(true);
      expect(isPlaceholderMongoUri('mongodb://dev:replace-with-pass@localhost:27017/dev')).toBe(
        true,
      );
    });

    it('accepts concrete URIs', () => {
      expect(isPlaceholderMongoUri('mongodb://127.0.0.1:27017/law_firm_erp_dev')).toBe(false);
    });
  });

  describe('extractDatabaseName', () => {
    it('extracts explicit database names with or without query strings', () => {
      expect(extractDatabaseName('mongodb://127.0.0.1:27017/law_firm_erp_dev')).toBe(
        'law_firm_erp_dev',
      );
      expect(
        extractDatabaseName('mongodb+srv://u:p@c.mongodb.net/law_firm_dev?retryWrites=true'),
      ).toBe('law_firm_dev');
      expect(extractDatabaseName('mongodb://127.0.0.1:27017/my%20dev')).toBe('my dev');
    });

    it('returns null when no explicit database name is present', () => {
      expect(extractDatabaseName('mongodb://127.0.0.1:27017')).toBeNull();
      expect(extractDatabaseName('mongodb://127.0.0.1:27017/')).toBeNull();
      expect(extractDatabaseName('mongodb://127.0.0.1:27017?replicaSet=rs0')).toBeNull();
      expect(extractDatabaseName('invalid')).toBeNull();
    });
  });

  describe('isLocalhostMongoUri', () => {
    it('accepts standard mongodb:// URIs targeting only localhost or 127.0.0.1', () => {
      expect(isLocalhostMongoUri('mongodb://127.0.0.1:27017/dev')).toBe(true);
      expect(isLocalhostMongoUri('mongodb://localhost:27017/dev')).toBe(true);
      expect(isLocalhostMongoUri('mongodb://u:p@127.0.0.1:27017,localhost:27018/dev')).toBe(true);
    });

    it('rejects SRV, remote, mixed, and empty-host URIs', () => {
      expect(isLocalhostMongoUri('mongodb+srv://localhost/dev')).toBe(false);
      expect(isLocalhostMongoUri('mongodb://cluster0.example.com:27017/dev')).toBe(false);
      expect(isLocalhostMongoUri('mongodb://127.0.0.1:27017,remote.example.com:27017/dev')).toBe(
        false,
      );
      expect(isLocalhostMongoUri('mongodb:///dev')).toBe(false);
    });
  });

  describe('assertSafeLocalSeedEnvironment', () => {
    it('blocks production, staging, and unsupported NODE_ENV values', () => {
      expect(() =>
        assertSafeLocalSeedEnvironment({
          nodeEnv: 'production',
          mongoUri: 'mongodb://127.0.0.1:27017/law_firm_erp_dev',
        }),
      ).toThrow(/SAFETY BLOCK/);

      expect(() =>
        assertSafeLocalSeedEnvironment({
          nodeEnv: 'staging',
          mongoUri: 'mongodb://127.0.0.1:27017/law_firm_erp_dev',
        }),
      ).toThrow(/SAFETY BLOCK/);

      expect(() =>
        assertSafeLocalSeedEnvironment({
          nodeEnv: 'qa',
          mongoUri: 'mongodb://127.0.0.1:27017/law_firm_erp_dev',
        }),
      ).toThrow(/Unsupported NODE_ENV/);
    });

    it('blocks missing or placeholder URIs when requireUri is true and allows dry-run when false', () => {
      expect(() =>
        assertSafeLocalSeedEnvironment({
          nodeEnv: 'development',
          mongoUri: undefined,
        }),
      ).toThrow(/Missing or placeholder MONGODB_URI/);

      expect(
        assertSafeLocalSeedEnvironment({
          nodeEnv: 'development',
          mongoUri: undefined,
          requireUri: false,
        }),
      ).toEqual({ databaseName: null, maskedUri: null });
    });

    it('blocks URIs without an explicit database name when requireUri is true', () => {
      expect(() =>
        assertSafeLocalSeedEnvironment({
          nodeEnv: 'development',
          mongoUri: 'mongodb://user:topsecret@127.0.0.1:27017/?replicaSet=rs0',
        }),
      ).toThrow(/must include an explicit database name/);

      expect(
        assertSafeLocalSeedEnvironment({
          nodeEnv: 'development',
          mongoUri: 'mongodb://user:topsecret@127.0.0.1:27017/',
          requireUri: false,
        }),
      ).toEqual({
        databaseName: null,
        maskedUri: 'mongodb://***:***@127.0.0.1:27017/',
      });
    });

    it('blocks prod/production/live database names without leaking credentials', () => {
      for (const dbName of ['law_firm_prod', 'ERP_PRODUCTION', 'live_db']) {
        let errorMessage = '';
        try {
          assertSafeLocalSeedEnvironment({
            nodeEnv: 'development',
            mongoUri: `mongodb://admin:never-leak-me@127.0.0.1:27017/${dbName}`,
          });
        } catch (err) {
          errorMessage = err instanceof Error ? err.message : String(err);
        }
        expect(errorMessage).toContain('SAFETY BLOCK');
        expect(errorMessage).toContain(dbName);
        expect(errorMessage).not.toContain('never-leak-me');
      }
    });

    it('allows development, test, local, and empty NODE_ENV with a safe dev database', () => {
      for (const nodeEnv of ['', 'development', 'test', 'local']) {
        expect(
          assertSafeLocalSeedEnvironment({
            nodeEnv,
            mongoUri: 'mongodb://devuser:devpass@127.0.0.1:27017/law_firm_erp_dev',
          }),
        ).toEqual({
          databaseName: 'law_firm_erp_dev',
          maskedUri: 'mongodb://***:***@127.0.0.1:27017/law_firm_erp_dev',
        });
      }
    });
  });
});
