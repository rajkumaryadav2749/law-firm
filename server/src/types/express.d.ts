export interface ValidatedRequestParts {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      correlationId: string;
      validated?: ValidatedRequestParts;
    }
  }
}

export {};
