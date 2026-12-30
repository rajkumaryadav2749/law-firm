import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  buildOpenApiDocument,
  registerOpenApiOperation,
  resetOpenApiRegistry,
} from '@/config/openapi.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';

describe('OpenAPI 3.1.0 specification generator', () => {
  afterEach(() => {
    resetOpenApiRegistry();
  });

  it('emits valid OpenAPI 3.1.0 document containing all 18 canonical ERROR_CODES', () => {
    const doc = buildOpenApiDocument() as {
      openapi: string;
      info: { title: string; version: string };
      paths: Record<string, unknown>;
      components: {
        schemas: {
          ErrorEnvelope: {
            properties: {
              error: {
                properties: {
                  code: { enum: string[] };
                };
              };
            };
          };
          HealthLiveResponse: Record<string, unknown>;
        };
      };
    };

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Multi-Firm Law Firm ERP API');
    expect(doc.paths['/api/v1/health/live']).toBeDefined();
    expect(doc.paths['/api/v1/health/ready']).toBeDefined();
    expect(doc.paths['/api/v1/openapi.json']).toBeDefined();
    expect(doc.components.schemas.HealthLiveResponse).not.toHaveProperty('$schema');

    const errorCodesEnum =
      doc.components.schemas.ErrorEnvelope.properties.error.properties.code.enum;
    expect(errorCodesEnum).toEqual(Object.values(ERROR_CODES));
    expect(errorCodesEnum).toHaveLength(18);
    expect(() => JSON.stringify(doc)).not.toThrow();
  });

  it('registers custom route operations using native Zod v4 JSON Schema generation', () => {
    registerOpenApiOperation({
      path: '/api/v1/sample',
      method: 'post',
      operationId: 'createSample',
      summary: 'Create sample',
      tags: ['Sample'],
      requestBodySchema: z.object({ name: z.string().min(1) }).strict(),
      responses: {
        '201': {
          description: 'Created',
          schema: z.object({ id: z.string() }),
        },
      },
    });

    const doc = buildOpenApiDocument() as {
      paths: Record<string, { post?: { operationId: string; requestBody: unknown } }>;
    };
    expect(doc.paths['/api/v1/sample']?.post?.operationId).toBe('createSample');
    expect(doc.paths['/api/v1/sample']?.post?.requestBody).toBeDefined();
  });
});
