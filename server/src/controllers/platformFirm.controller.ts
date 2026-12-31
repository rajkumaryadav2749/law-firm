import type { RequestHandler } from 'express';

import type { PlatformFirmService } from '@/services/platformFirm.service.js';
import type { UserService } from '@/services/user.service.js';
import { sendSuccess } from '@/utils/apiResponse.js';
import { AppError } from '@/utils/appError.js';
import type {
  ActivateFirmCommandDto,
  CreatePlatformFirmDto,
  FirmReasonCommandDto,
  ListFirmAuditQuery,
  ListPlatformFirmsQuery,
  PlatformFirmIdParams,
  UpdatePlatformFirmDto,
} from '@/validations/platformFirm.validation.js';
import type { ProvisionFirmAdminDto } from '@/validations/user.validation.js';

export interface PlatformFirmControllerDeps {
  platformFirmService: PlatformFirmService;
  userService?: UserService;
}

/**
 * Thin MVC HTTP controller for `/api/v1/platform/firms/*` and `/api/v1/firm/profile`.
 * Never imports Mongoose models or runs business logic.
 */
export function createPlatformFirmController(deps: PlatformFirmControllerDeps) {
  const { platformFirmService, userService } = deps;

  const listFirms: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const query = req.validated?.query as ListPlatformFirmsQuery;
      const result = await platformFirmService.listFirms(req.platformContext, query);
      sendSuccess(res, { items: result.items }, 200, result.meta);
    } catch (err) {
      next(err);
    }
  };

  const getFirmById: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformFirmIdParams;
      const firm = await platformFirmService.getFirmById(req.platformContext, params.id);
      sendSuccess(res, { firm }, 200);
    } catch (err) {
      next(err);
    }
  };

  const createFirm: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const body = req.validated?.body as CreatePlatformFirmDto;
      const firm = await platformFirmService.createFirm(req.platformContext, body);
      sendSuccess(res, { firm }, 201);
    } catch (err) {
      next(err);
    }
  };

  const updateFirm: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformFirmIdParams;
      const body = req.validated?.body as UpdatePlatformFirmDto;
      const firm = await platformFirmService.updateFirm(req.platformContext, params.id, body);
      sendSuccess(res, { firm }, 200);
    } catch (err) {
      next(err);
    }
  };

  const activateFirm: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformFirmIdParams;
      const body = (req.validated?.body as ActivateFirmCommandDto | undefined) ?? {};
      const firm = await platformFirmService.activateFirm(req.platformContext, params.id, body);
      sendSuccess(res, { firm }, 200);
    } catch (err) {
      next(err);
    }
  };

  const suspendFirm: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformFirmIdParams;
      const body = req.validated?.body as FirmReasonCommandDto;
      const firm = await platformFirmService.suspendFirm(req.platformContext, params.id, body);
      sendSuccess(res, { firm }, 200);
    } catch (err) {
      next(err);
    }
  };

  const reactivateFirm: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformFirmIdParams;
      const body = req.validated?.body as FirmReasonCommandDto;
      const firm = await platformFirmService.reactivateFirm(req.platformContext, params.id, body);
      sendSuccess(res, { firm }, 200);
    } catch (err) {
      next(err);
    }
  };

  const archiveFirm: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformFirmIdParams;
      const body = req.validated?.body as FirmReasonCommandDto;
      const firm = await platformFirmService.archiveFirm(req.platformContext, params.id, body);
      sendSuccess(res, { firm }, 200);
    } catch (err) {
      next(err);
    }
  };

  const listFirmAuditEvents: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformFirmIdParams;
      const query = req.validated?.query as ListFirmAuditQuery;
      const result = await platformFirmService.listFirmGovernanceAuditEvents(
        req.platformContext,
        params.id,
        query,
      );
      sendSuccess(res, { items: result.items }, 200, result.meta);
    } catch (err) {
      next(err);
    }
  };

  const provisionFirmAdmin: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      if (!userService) {
        throw AppError.internal('Firm administrator provisioning is unavailable');
      }
      const params = req.validated?.params as PlatformFirmIdParams;
      const body = req.validated?.body as ProvisionFirmAdminDto;
      const user = await userService.provisionFirmAdmin(req.platformContext, params.id, body);
      sendSuccess(res, { user }, 201);
    } catch (err) {
      next(err);
    }
  };

  const getOwnFirmProfile: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const firm = await platformFirmService.getOwnFirmProfile(req.tenant);
      sendSuccess(res, { firm }, 200);
    } catch (err) {
      next(err);
    }
  };

  return {
    listFirms,
    getFirmById,
    createFirm,
    updateFirm,
    activateFirm,
    suspendFirm,
    reactivateFirm,
    archiveFirm,
    listFirmAuditEvents,
    provisionFirmAdmin,
    getOwnFirmProfile,
  };
}
