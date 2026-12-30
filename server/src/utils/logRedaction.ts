export const REDACT_PLACEHOLDER = '[REDACTED]' as const;
export const MAX_REDACTION_DEPTH = 6 as const;

/**
 * Defense-in-depth Pino redact paths covering headers, top-level fields,
 * and nested objects (1 and 2 levels deep).
 */
export const PINO_REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  "req.headers['x-csrf-token']",
  "req.headers['x-api-key']",
  "res.headers['set-cookie']",
  "headers['set-cookie']",
  'password',
  'passwordHash',
  'newPassword',
  'oldPassword',
  'confirmPassword',
  'token',
  'accessToken',
  'refreshToken',
  'refreshTokenHash',
  'idToken',
  'jwt',
  'secret',
  'clientSecret',
  'apiKey',
  'authorization',
  'cookie',
  'setCookie',
  "['set-cookie']",
  'csrf',
  'otp',
  'mfa',
  'encryptionKey',
  'fieldEncryptionKey',
  'bankAccount',
  'bankAccountNumber',
  'accountNumber',
  'ifsc',
  'pan',
  'panNumber',
  'gstin',
  'cardNumber',
  'cvv',
  'upi',
  'paymentSecret',
  'transactionReference',
  'internalSynopsis',
  'clientSynopsis',
  'confidentialNotes',
  'strategyNotes',
  'privateNotes',
  'mongoUri',
  'mongodbUri',
  'redisUrl',
  '*.password',
  '*.passwordHash',
  '*.newPassword',
  '*.oldPassword',
  '*.confirmPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.refreshTokenHash',
  '*.idToken',
  '*.jwt',
  '*.secret',
  '*.clientSecret',
  '*.apiKey',
  '*.authorization',
  '*.cookie',
  '*.setCookie',
  '*.csrf',
  '*.otp',
  '*.mfa',
  '*.encryptionKey',
  '*.fieldEncryptionKey',
  '*.bankAccount',
  '*.bankAccountNumber',
  '*.accountNumber',
  '*.ifsc',
  '*.pan',
  '*.panNumber',
  '*.gstin',
  '*.cardNumber',
  '*.cvv',
  '*.upi',
  '*.paymentSecret',
  '*.transactionReference',
  '*.internalSynopsis',
  '*.clientSynopsis',
  '*.confidentialNotes',
  '*.strategyNotes',
  '*.privateNotes',
  '*.mongoUri',
  '*.mongodbUri',
  '*.redisUrl',
  '*.*.password',
  '*.*.passwordHash',
  '*.*.token',
  '*.*.accessToken',
  '*.*.refreshToken',
  '*.*.refreshTokenHash',
  '*.*.secret',
  '*.*.apiKey',
  '*.*.authorization',
  '*.*.cookie',
  '*.*.bankAccount',
  '*.*.accountNumber',
  '*.*.ifsc',
  '*.*.pan',
  '*.*.panNumber',
  '*.*.gstin',
  '*.*.cardNumber',
  '*.*.cvv',
  '*.*.upi',
  '*.*.paymentSecret',
  '*.*.transactionReference',
  '*.*.internalSynopsis',
  '*.*.clientSynopsis',
  '*.*.confidentialNotes',
  '*.*.strategyNotes',
  '*.*.privateNotes',
  '*.*.mongoUri',
  '*.*.mongodbUri',
  '*.*.redisUrl',
];

/**
 * Matches sensitive property names (case-insensitively) without false-positiving
 * on everyday words like "panel", "company", or "expanded".
 */
export const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|authorization|set-cookie|setcookie|cookie|csrf|api[_-]?key|encryption[_-]?key|bank[_-]?account|account[_-]?number|ifsc|gstin|card[_-]?number|payment[_-]?secret|transaction[_-]?reference|internal[_-]?synopsis|client[_-]?synopsis|confidential[_-]?notes|strategy[_-]?notes|private[_-]?notes|mongo(?:db)?[_-]?uri|redis[_-]?url|(^|[^a-z])(pan|pan[_-]?number|otp|mfa|jwt|cvv|upi)([^a-z]|$))/i;

const SENSITIVE_QUERY_PARAMS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'password',
  'secret',
  'signature',
  'x-amz-signature',
  'x-amz-credential',
  'api_key',
  'apikey',
  'code',
  'otp',
]);

const URI_SCHEME_PATTERN = /(mongodb(?:\+srv)?|rediss?|https?):\/\/[^\s"'<>]+/gi;

/**
 * Masks embedded user:pass credentials inside URI strings while leaving the
 * scheme, host, and path readable for diagnostics (handles "@" in passwords).
 */
export function maskEmbeddedCredentials(input: string): string {
  return input.replace(URI_SCHEME_PATTERN, (candidate) => {
    const schemeEnd = candidate.indexOf('://');
    if (schemeEnd === -1) {
      return candidate;
    }
    const authorityStart = schemeEnd + 3;
    const slashIdx = candidate.indexOf('/', authorityStart);
    const queryIdx = candidate.indexOf('?', authorityStart);
    let authorityEnd = candidate.length;
    if (slashIdx !== -1 && slashIdx < authorityEnd) authorityEnd = slashIdx;
    if (queryIdx !== -1 && queryIdx < authorityEnd) authorityEnd = queryIdx;

    const atIdx = candidate.lastIndexOf('@', authorityEnd - 1);
    if (atIdx < authorityStart) {
      return candidate;
    }
    return `${candidate.slice(0, authorityStart)}***:***${candidate.slice(atIdx)}`;
  });
}

function sanitizeRecursive(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return maskEmbeddedCredentials(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'symbol' || typeof value === 'function') {
    return `[${typeof value}]`;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: maskEmbeddedCredentials(value.message),
    };
  }
  if (typeof value !== 'object') {
    return String(value);
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  if (depth >= MAX_REDACTION_DEPTH) {
    return '[Truncated]';
  }

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeRecursive(item, depth + 1, seen));
    }

    const sanitized: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = REDACT_PLACEHOLDER;
      } else {
        sanitized[key] = sanitizeRecursive(entry, depth + 1, seen);
      }
    }
    return sanitized;
  } finally {
    seen.delete(value);
  }
}

/**
 * Recursively sanitizes log payloads with bounded depth and circular-reference
 * safety, redacting sensitive keys and masking URI credentials.
 */
export function sanitizeLogValue(value: unknown, maxDepth: number = MAX_REDACTION_DEPTH): unknown {
  const startDepth = Math.max(0, MAX_REDACTION_DEPTH - maxDepth);
  return sanitizeRecursive(value, startDepth, new WeakSet<object>());
}

/**
 * Redacts sensitive query-string parameters from request URLs while keeping
 * path segments and safe pagination/filter keys intact.
 */
export function sanitizeRequestUrl(rawUrl: string | undefined): string {
  if (!rawUrl || rawUrl.trim() === '') {
    return '';
  }

  const hashIdx = rawUrl.indexOf('#');
  const withoutHash = hashIdx === -1 ? rawUrl : rawUrl.slice(0, hashIdx);
  const queryIdx = withoutHash.indexOf('?');
  if (queryIdx === -1) {
    return maskEmbeddedCredentials(withoutHash);
  }

  const pathPart = maskEmbeddedCredentials(withoutHash.slice(0, queryIdx));
  const queryPart = withoutHash.slice(queryIdx + 1);
  if (queryPart === '') {
    return pathPart;
  }

  const sanitizedPairs = queryPart.split('&').map((pair) => {
    if (!pair) {
      return pair;
    }
    const eqIdx = pair.indexOf('=');
    const rawKey = eqIdx === -1 ? pair : pair.slice(0, eqIdx);
    let decodedKey = rawKey;
    try {
      decodedKey = decodeURIComponent(rawKey);
    } catch {
      decodedKey = rawKey;
    }

    if (SENSITIVE_QUERY_PARAMS.has(decodedKey.toLowerCase())) {
      return `${rawKey}=${REDACT_PLACEHOLDER}`;
    }
    return eqIdx === -1 ? rawKey : `${rawKey}=${maskEmbeddedCredentials(pair.slice(eqIdx + 1))}`;
  });

  return `${pathPart}?${sanitizedPairs.join('&')}`;
}
