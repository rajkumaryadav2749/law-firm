import { z, type ZodType } from 'zod';

import { ERROR_CODES } from '@/constants/errorCodes.js';

export type OpenApiHttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface OpenApiOperationDefinition {
  path: string;
  method: OpenApiHttpMethod;
  summary: string;
  tags?: readonly string[];
  operationId: string;
  requestBodySchema?: ZodType;
  responses: Record<
    string,
    {
      description: string;
      schemaRef?: string;
      schema?: ZodType;
    }
  >;
}

export interface BuildOpenApiOptions {
  apiPrefix?: string;
  title?: string;
  version?: string;
}

const registeredOperations: OpenApiOperationDefinition[] = [];

function toOpenApiSchema(zodSchema: ZodType): Record<string, unknown> {
  const raw = z.toJSONSchema(zodSchema) as Record<string, unknown>;
  const { $schema: _unusedSchema, ...openApiSchema } = raw;
  return openApiSchema;
}

const validationIssueSchema = z.object({
  field: z.string(),
  issue: z.string(),
});

const paginationMetaSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1).max(100),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
  nextCursor: z.string().optional(),
});

const healthLiveDataSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  timestamp: z.string(),
});

const healthLiveResponseSchema = z.object({
  success: z.literal(true),
  data: healthLiveDataSchema,
  requestId: z.string(),
});

const errorCodeValues = Object.values(ERROR_CODES) as [string, ...string[]];

const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.enum(errorCodeValues),
    message: z.string(),
    details: z.array(validationIssueSchema).optional(),
    retryable: z.boolean(),
  }),
  requestId: z.string(),
});

const successEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.unknown(),
  meta: paginationMetaSchema.optional(),
  requestId: z.string(),
});

/**
 * Registers a route operation into the single source-of-truth OpenAPI 3.1
 * registry so future phases (`P013`–`P089`) plug their Zod DTOs in cleanly.
 */
export function registerOpenApiOperation(operation: OpenApiOperationDefinition): void {
  const existingIndex = registeredOperations.findIndex(
    (entry) => entry.path === operation.path && entry.method === operation.method,
  );
  if (existingIndex >= 0) {
    registeredOperations[existingIndex] = operation;
    return;
  }
  registeredOperations.push(operation);
}

/**
 * Clears custom registered operations (intended for isolated unit tests only).
 */
export function resetOpenApiRegistry(): void {
  registeredOperations.length = 0;
}

/**
 * Generates an OpenAPI 3.1.0 specification document directly from Zod v4
 * schemas via native `z.toJSONSchema()` (zero extra OpenAPI dependencies).
 */
export function buildOpenApiDocument(options: BuildOpenApiOptions = {}): Record<string, unknown> {
  const apiPrefix = options.apiPrefix ?? '/api/v1';
  const title = options.title ?? 'Multi-Firm Law Firm ERP API';
  const version = options.version ?? '0.1.0';

  const paths: Record<string, Record<string, unknown>> = {
    [`${apiPrefix}/health/live`]: {
      get: {
        operationId: 'getHealthLive',
        summary: 'API process liveness probe',
        tags: ['Health'],
        responses: {
          '200': {
            description: 'API process is healthy and accepting requests',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthLiveResponse' },
              },
            },
          },
        },
      },
    },
    [`${apiPrefix}/openapi.json`]: {
      get: {
        operationId: 'getOpenApiSpec',
        summary: 'OpenAPI 3.1.0 specification document (gated by ENABLE_OPENAPI_DOCS)',
        tags: ['Meta'],
        responses: {
          '200': {
            description: 'OpenAPI 3.1.0 JSON specification',
            content: {
              'application/json': {
                schema: { type: 'object' },
              },
            },
          },
          '404': {
            description: 'Disabled when ENABLE_OPENAPI_DOCS is false',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorEnvelope' },
              },
            },
          },
        },
      },
    },
  };

  for (const op of registeredOperations) {
    const pathItem = (paths[op.path] ??= {});
    const responsesObj: Record<string, unknown> = {};
    for (const [statusCode, spec] of Object.entries(op.responses)) {
      responsesObj[statusCode] = {
        description: spec.description,
        content: {
          'application/json': {
            schema: spec.schemaRef
              ? { $ref: spec.schemaRef }
              : spec.schema
                ? toOpenApiSchema(spec.schema)
                : { $ref: '#/components/schemas/SuccessEnvelope' },
          },
        },
      };
    }

    pathItem[op.method] = {
      operationId: op.operationId,
      summary: op.summary,
      ...(op.tags ? { tags: [...op.tags] } : {}),
      ...(op.requestBodySchema
        ? {
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: toOpenApiSchema(op.requestBodySchema),
                },
              },
            },
          }
        : {}),
      responses: responsesObj,
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title,
      version,
      description:
        'Versioned REST /api/v1 specification for the Multi-Firm Law Firm Management System & Legal Accounting ERP.',
    },
    paths,
    components: {
      schemas: {
        ValidationIssue: toOpenApiSchema(validationIssueSchema),
        PaginationMeta: toOpenApiSchema(paginationMetaSchema),
        HealthLiveResponse: toOpenApiSchema(healthLiveResponseSchema),
        SuccessEnvelope: toOpenApiSchema(successEnvelopeSchema),
        ErrorEnvelope: toOpenApiSchema(errorEnvelopeSchema),
      },
    },
  };
}
