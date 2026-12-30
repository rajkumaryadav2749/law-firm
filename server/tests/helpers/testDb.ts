import { randomUUID } from 'node:crypto';

import mongoose, { type Connection } from 'mongoose';

import {
  extractDatabaseName,
  isLocalhostMongoUri,
  isPlaceholderMongoUri,
  maskMongoUri,
} from '@/seeds/guard.js';

export const TEST_DB_PREFIX = 'erp_test_' as const;
export const MAX_MONGO_DB_NAME_LENGTH = 63 as const;

const FORBIDDEN_BASE_DB_PATTERN = /prod|production|live/i;
const BLOCKED_NODE_ENVS = new Set(['production', 'staging']);

export interface ResolveIsolatedTestUriOptions {
  nodeEnv?: string;
  uniqueToken?: string;
}

export interface IsolatedTestUriResult {
  uri: string;
  dbName: string;
  maskedUri: string;
  isLocalhost: boolean;
}

export interface IsolatedTestDbHandle {
  connection: Connection;
  dbName: string;
  maskedUri: string;
  cleanup: () => Promise<void>;
}

/**
 * Returns true when a non-placeholder `MONGODB_TEST_URI` or `MONGODB_URI` is present.
 */
export function isLiveTestDbConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const candidate = env.MONGODB_TEST_URI?.trim() || env.MONGODB_URI?.trim();
  return !isPlaceholderMongoUri(candidate);
}

/**
 * Sanitizes a test suite label for safe inclusion in a MongoDB database name.
 */
export function sanitizeSuiteName(suiteName: string): string {
  const sanitized = suiteName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return sanitized || 'suite';
}

/**
 * Builds a unique isolated test database name prefixed with `erp_test_` and
 * strictly capped at MongoDB's 63-character database name limit.
 */
export function buildIsolatedTestDbName(suiteName: string, uniqueToken?: string): string {
  const token = (uniqueToken ?? randomUUID().replace(/-/g, '').slice(0, 12))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  if (!token) {
    throw new Error('Invalid uniqueToken for isolated test database name');
  }

  const fixedOverhead = TEST_DB_PREFIX.length + 1 + token.length;
  const maxSuiteChars = MAX_MONGO_DB_NAME_LENGTH - fixedOverhead;
  if (maxSuiteChars < 1) {
    throw new Error('uniqueToken is too long to fit inside MongoDB 63-char database name limit');
  }

  const truncatedSuite = sanitizeSuiteName(suiteName).slice(0, maxSuiteChars).replace(/_+$/g, '');
  const dbName = `${TEST_DB_PREFIX}${truncatedSuite || 's'}_${token}`;
  assertDroppableTestDbName(dbName);
  return dbName;
}

/**
 * Hard safety invariant: only databases prefixed with `erp_test_` (<= 63 chars)
 * may ever be dropped by the test harness.
 */
export function assertDroppableTestDbName(dbName: string): void {
  if (!dbName.startsWith(TEST_DB_PREFIX)) {
    throw new Error(
      `SAFETY BLOCK: Refusing to drop database "${dbName}" because it does not start with "${TEST_DB_PREFIX}".`,
    );
  }
  if (dbName.length > MAX_MONGO_DB_NAME_LENGTH) {
    throw new Error(
      `SAFETY BLOCK: Database name "${dbName}" exceeds MongoDB limit of ${MAX_MONGO_DB_NAME_LENGTH} characters.`,
    );
  }
}

function replaceUriDatabaseName(uri: string, targetDbName: string): string {
  const schemeEnd = uri.indexOf('://');
  if (schemeEnd === -1) {
    throw new Error('Invalid MongoDB URI: missing scheme separator "://"');
  }
  const afterScheme = schemeEnd + 3;
  const queryIdx = uri.indexOf('?', afterScheme);
  const query = queryIdx === -1 ? '' : uri.slice(queryIdx);
  const withoutQuery = queryIdx === -1 ? uri : uri.slice(0, queryIdx);
  const slashIdx = withoutQuery.indexOf('/', afterScheme);
  const authorityPart = slashIdx === -1 ? withoutQuery : withoutQuery.slice(0, slashIdx);

  return `${authorityPart}/${targetDbName}${query}`;
}

/**
 * Validates safety rules and returns a rewritten MongoDB URI targeting a unique
 * `erp_test_<suite>_<token>` database without exposing credentials in errors.
 */
export function resolveIsolatedTestUri(
  baseUri: string | undefined,
  suiteName: string,
  options: ResolveIsolatedTestUriOptions = {},
): IsolatedTestUriResult {
  const normalizedEnv = (options.nodeEnv ?? '').trim().toLowerCase();
  if (BLOCKED_NODE_ENVS.has(normalizedEnv)) {
    throw new Error(
      `SAFETY BLOCK: Isolated test DB refused because NODE_ENV="${options.nodeEnv}".`,
    );
  }

  if (isPlaceholderMongoUri(baseUri)) {
    throw new Error(
      'Missing or placeholder MONGODB_TEST_URI / MONGODB_URI. Configure a non-production replica-set URI before running live DB tests.',
    );
  }

  const trimmedUri = (baseUri as string).trim();
  const maskedBaseUri = maskMongoUri(trimmedUri);
  const baseDbName = extractDatabaseName(trimmedUri);

  if (baseDbName && FORBIDDEN_BASE_DB_PATTERN.test(baseDbName)) {
    throw new Error(
      `SAFETY BLOCK: Refusing to derive test DB from "${baseDbName}" (${maskedBaseUri}) because it matches prod/production/live.`,
    );
  }

  const dbName = buildIsolatedTestDbName(suiteName, options.uniqueToken);
  if (baseDbName && dbName === baseDbName) {
    throw new Error(`SAFETY BLOCK: Isolated test DB name collided with base DB "${baseDbName}".`);
  }

  const uri = replaceUriDatabaseName(trimmedUri, dbName);
  return {
    uri,
    dbName,
    maskedUri: maskMongoUri(uri),
    isLocalhost: isLocalhostMongoUri(uri),
  };
}

/**
 * Connects a dedicated Mongoose connection to an isolated `erp_test_*` database,
 * verifies replica-set topology for ACID transactions, and returns a safe cleanup handle.
 */
export async function connectIsolatedTestDb(
  suiteName: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<IsolatedTestDbHandle> {
  const rawUri = env.MONGODB_TEST_URI?.trim() || env.MONGODB_URI?.trim();
  const resolved = resolveIsolatedTestUri(rawUri, suiteName, {
    nodeEnv: env.NODE_ENV,
  });

  const connection = await mongoose.createConnection(resolved.uri, { autoIndex: true }).asPromise();

  try {
    const db = connection.db;
    if (!db) {
      throw new Error('Mongoose connection opened without an attached database handle');
    }
    const helloResult = await db.admin().command({ hello: 1 });
    const setName = typeof helloResult.setName === 'string' ? helloResult.setName.trim() : '';
    if (!setName) {
      throw new Error(
        `Isolated test DB (${resolved.maskedUri}) is not a replica set; multi-document ACID transactions require a replica set.`,
      );
    }
  } catch (err) {
    await connection.close().catch(() => undefined);
    throw err;
  }

  const cleanup = async (): Promise<void> => {
    assertDroppableTestDbName(resolved.dbName);
    try {
      await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  };

  return {
    connection,
    dbName: resolved.dbName,
    maskedUri: resolved.maskedUri,
    cleanup,
  };
}
