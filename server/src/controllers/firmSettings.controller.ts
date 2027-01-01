import type { RequestHandler } from 'express';

import { redactResponseForRequest } from '@/middlewares/requirePermission.js';
import type { FirmSettingsService } from '@/services/firmSettings.service.js';
import type { SequenceCounterService } from '@/services/sequenceCounter.service.js';
import { sendSuccess } from '@/utils/apiResponse.js';
import { AppError } from '@/utils/appError.js';
import {
  APPROVAL_FLAG_API_ALIASES,
  resolveEffectiveApprovalFlags,
} from '@/utils/firmPolicyResolver.js';
import type {
  ListFirmSettingsAuditQueryDto,
  ListNumberingCountersQueryDto,
  UpdateFirmApprovalFlagsDto,
  UpdateFirmNumberingPrefixesDto,
  UpdateFirmPrivacyFlagsDto,
  UpdateFirmProfileSettingsDto,
} from '@/validations/firmSettings.validation.js';

export interface FirmSettingsControllerDeps {
  firmSettingsService: FirmSettingsService;
  sequenceCounterService?: SequenceCounterService;
}

/**
 * Thin MVC controller for `/api/v1/firm-settings`.
 * Applies `RBAC-007` tax/bank masking strictly via `redactResponseForRequest`
 * when `req.authz` is attached (fail-closed to all-`false` if unexpectedly missing).
 * Zero Mongoose imports; zero hard-delete handlers.
 */
export function createFirmSettingsController(deps: FirmSettingsControllerDeps) {
  const { firmSettingsService } = deps;

  const getFirmSettings: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const settings = await firmSettingsService.getFirmSettings(req.tenant);
      const rawPayload = {
        settings,
        effectiveApprovalFlags: resolveEffectiveApprovalFlags(settings),
        approvalFlagAliases: APPROVAL_FLAG_API_ALIASES,
      };
      const payload =
        req.authz !== undefined
          ? redactResponseForRequest(req, rawPayload, { taxBankMode: 'mask' })
          : req.tenant.userType === 'firmAdmin'
            ? rawPayload
            : redactResponseForRequest(req, rawPayload, { taxBankMode: 'mask' });
      sendSuccess(res, payload, 200);
    } catch (err) {
      next(err);
    }
  };

  const updateFirmProfileSettings: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const body = req.validated?.body as UpdateFirmProfileSettingsDto;
      const settings = await firmSettingsService.updateFirmProfileSettings(body, req.tenant);
      const payload =
        req.authz !== undefined
          ? redactResponseForRequest(req, { settings }, { taxBankMode: 'mask' })
          : { settings };
      sendSuccess(res, payload, 200);
    } catch (err) {
      next(err);
    }
  };

  const updateFirmNumberingPrefixes: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const body = req.validated?.body as UpdateFirmNumberingPrefixesDto;
      const settings = await firmSettingsService.updateFirmNumberingPrefixes(body, req.tenant);
      const payload =
        req.authz !== undefined
          ? redactResponseForRequest(req, { settings }, { taxBankMode: 'mask' })
          : { settings };
      sendSuccess(res, payload, 200);
    } catch (err) {
      next(err);
    }
  };

  const listFirmNumberingCounters: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      if (!deps.sequenceCounterService) {
        throw AppError.internal('Sequence counter service is not configured');
      }
      const query = (req.validated?.query ?? {}) as ListNumberingCountersQueryDto;
      const result = await deps.sequenceCounterService.listActiveFirmCounters(query, req.tenant);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  };

  const updateFirmApprovalFlags: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const body = req.validated?.body as UpdateFirmApprovalFlagsDto;
      const settings = await firmSettingsService.updateFirmApprovalFlags(body, req.tenant);
      const rawPayload = {
        settings,
        effectiveApprovalFlags: resolveEffectiveApprovalFlags(settings),
        approvalFlagAliases: APPROVAL_FLAG_API_ALIASES,
      };
      const payload =
        req.authz !== undefined
          ? redactResponseForRequest(req, rawPayload, { taxBankMode: 'mask' })
          : rawPayload;
      sendSuccess(res, payload, 200);
    } catch (err) {
      next(err);
    }
  };

  const updateFirmPrivacyFlags: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const body = req.validated?.body as UpdateFirmPrivacyFlagsDto;
      const settings = await firmSettingsService.updateFirmPrivacyFlags(body, req.tenant);
      const payload =
        req.authz !== undefined
          ? redactResponseForRequest(req, { settings }, { taxBankMode: 'mask' })
          : { settings };
      sendSuccess(res, payload, 200);
    } catch (err) {
      next(err);
    }
  };

  const listFirmSettingsAuditEvents: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const query = (req.validated?.query ?? {}) as ListFirmSettingsAuditQueryDto;
      const result = await firmSettingsService.listFirmSettingsAuditEvents(query, req.tenant);
      const payload =
        req.authz !== undefined
          ? redactResponseForRequest(req, { items: result.items })
          : req.tenant.userType === 'firmAdmin'
            ? { items: result.items }
            : redactResponseForRequest(req, { items: result.items });
      sendSuccess(res, payload, 200, result.meta);
    } catch (err) {
      next(err);
    }
  };

  return {
    getFirmSettings,
    updateFirmProfileSettings,
    updateFirmNumberingPrefixes,
    listFirmNumberingCounters,
    updateFirmApprovalFlags,
    updateFirmPrivacyFlags,
    listFirmSettingsAuditEvents,
  };
}
