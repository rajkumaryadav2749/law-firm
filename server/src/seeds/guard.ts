/**
 * Pure safety guards for local development seed and database verification scripts.
 *
 * Zero side effects at import time. Guarantees:
 * - No seed/reset can ever run when NODE_ENV is "production" or "staging".
 * - No seed/reset can ever target a database named like prod/production/live.
 * - Credentials in MongoDB URIs are always masked before logging.
 */

const PLACEHOLDER_PATTERN = /<username>|<password>|<cluster>|replace-with/i;
const FORBIDDEN_DB_NAME_PATTERN = /prod|production|live/i;
const ALLOWED_NODE_ENVS = new Set(['', 'development', 'test', 'local']);

export interface SafeSeedEnvOptions {
  nodeEnv?: string;
  mongoUri?: string;
  requireUri?: boolean;
}

export interface SafeSeedEnvResult {
  databaseName: string | null;
  maskedUri: string | null;
}

/**
 * Redacts user credentials in `mongodb://` or `mongodb+srv://` URIs so secrets
 * never reach stdout, stderr, or error messages.
 */
export function maskMongoUri(uri: string): string {
  const schemeEnd = uri.indexOf('://');
  if (schemeEnd === -1) {
    return '<invalid-mongo-uri>';
  }
  const authorityStart = schemeEnd + 3;
  const slashIdx = uri.indexOf('/', authorityStart);
  const queryIdx = uri.indexOf('?', authorityStart);
  let authorityEnd = uri.length;
  if (slashIdx !== -1 && slashIdx < authorityEnd) authorityEnd = slashIdx;
  if (queryIdx !== -1 && queryIdx < authorityEnd) authorityEnd = queryIdx;

  const atIdx = uri.lastIndexOf('@', authorityEnd - 1);
  if (atIdx < authorityStart) {
    return uri;
  }

  return `${uri.slice(0, authorityStart)}***:***${uri.slice(atIdx)}`;
}

/**
 * Returns true if the URI is missing or still contains template placeholders.
 */
export function isPlaceholderMongoUri(uri: string | undefined): boolean {
  if (!uri || uri.trim() === '') {
    return true;
  }
  return PLACEHOLDER_PATTERN.test(uri);
}

/**
 * Extracts the explicit database name from a MongoDB URI pathname, or null if absent.
 */
export function extractDatabaseName(uri: string): string | null {
  const schemeEnd = uri.indexOf('://');
  if (schemeEnd === -1) {
    return null;
  }
  const afterScheme = schemeEnd + 3;
  const queryIdx = uri.indexOf('?', afterScheme);
  const withoutQuery = queryIdx === -1 ? uri : uri.slice(0, queryIdx);
  const slashIdx = withoutQuery.indexOf('/', afterScheme);
  if (slashIdx === -1) {
    return null;
  }
  const rawDbName = withoutQuery.slice(slashIdx + 1).trim();
  if (!rawDbName) {
    return null;
  }
  try {
    return decodeURIComponent(rawDbName) || null;
  } catch {
    return rawDbName;
  }
}

/**
 * Returns true ONLY when using standard `mongodb://` and every host is
 * `127.0.0.1` or `localhost`. Always false for `mongodb+srv://` Atlas URIs.
 */
export function isLocalhostMongoUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (!trimmed.toLowerCase().startsWith('mongodb://')) {
    return false;
  }
  const authorityStart = 'mongodb://'.length;
  const slashIdx = trimmed.indexOf('/', authorityStart);
  const queryIdx = trimmed.indexOf('?', authorityStart);
  let authorityEnd = trimmed.length;
  if (slashIdx !== -1 && slashIdx < authorityEnd) authorityEnd = slashIdx;
  if (queryIdx !== -1 && queryIdx < authorityEnd) authorityEnd = queryIdx;

  const rawAuthority = trimmed.slice(authorityStart, authorityEnd);
  const atIdx = rawAuthority.lastIndexOf('@');
  const hostList = (atIdx === -1 ? rawAuthority : rawAuthority.slice(atIdx + 1)).trim();
  if (!hostList) {
    return false;
  }

  const hosts = hostList.split(',');
  return hosts.every((entry) => {
    const trimmedEntry = entry.trim().toLowerCase();
    if (!trimmedEntry) return false;
    const colonIdx = trimmedEntry.lastIndexOf(':');
    const hostname = colonIdx === -1 ? trimmedEntry : trimmedEntry.slice(0, colonIdx);
    return hostname === '127.0.0.1' || hostname === 'localhost';
  });
}

/**
 * Validates that local dev seed, reset, or probe scripts cannot accidentally run
 * against staging/production environments or production-named databases.
 */
export function assertSafeLocalSeedEnvironment(options: SafeSeedEnvOptions): SafeSeedEnvResult {
  const normalizedEnv = (options.nodeEnv ?? '').trim().toLowerCase();

  if (normalizedEnv === 'production' || normalizedEnv === 'staging') {
    throw new Error(
      `SAFETY BLOCK: Local DB script refused because NODE_ENV="${options.nodeEnv}". Only development, test, or local environments are permitted.`,
    );
  }
  if (!ALLOWED_NODE_ENVS.has(normalizedEnv)) {
    throw new Error(
      `SAFETY BLOCK: Unsupported NODE_ENV="${options.nodeEnv}". Allowed values: development, test, local.`,
    );
  }

  const requireUri = options.requireUri ?? true;
  const rawUri = options.mongoUri?.trim();

  if (isPlaceholderMongoUri(rawUri)) {
    if (requireUri) {
      throw new Error(
        'Missing or placeholder MONGODB_URI. Copy server/.env.example to server/.env and set a MongoDB Atlas dev URI (or optional local-mongo fallback URI) with an explicit database name.',
      );
    }
    return { databaseName: null, maskedUri: null };
  }

  const uri = rawUri as string;
  const maskedUri = maskMongoUri(uri);
  const databaseName = extractDatabaseName(uri);

  if (databaseName === null) {
    if (requireUri) {
      throw new Error(
        `SAFETY BLOCK: MONGODB_URI (${maskedUri}) must include an explicit database name (e.g., /lawfirm_dev) so scripts never write to the implicit default "test" database.`,
      );
    }
    return { databaseName: null, maskedUri };
  }

  if (FORBIDDEN_DB_NAME_PATTERN.test(databaseName)) {
    throw new Error(
      `SAFETY BLOCK: Refusing to run against database "${databaseName}" (${maskedUri}) because its name matches prod/production/live.`,
    );
  }

  return { databaseName, maskedUri };
}
