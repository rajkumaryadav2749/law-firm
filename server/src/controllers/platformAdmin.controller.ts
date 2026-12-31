import type { RequestHandler } from 'express';

import type { PlatformAdminService } from '@/services/platformAdmin.service.js';
import { sendSuccess } from '@/utils/apiResponse.js';
import { AppError } from '@/utils/appError.js';
import type {
  ChangePlatformAdminStatusDto,
  CreatePlatformAdminDto,
  ListPlatformAdminsQuery,
  PlatformAdminIdParams,
  UpdatePlatformAdminDto,
} from '@/validations/platformAdmin.validation.js';

export interface PlatformAdminControllerDeps {
  platformAdminService: PlatformAdminService;
}

/**
 * Thin MVC HTTP controller for `/api/v1/platform/admins/*`.
 * Never imports Mongoose models or touches `req.tenant`.
 */
export function createPlatformAdminController(deps: PlatformAdminControllerDeps) {
  const { platformAdminService } = deps;

  const getMe: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const admin = await platformAdminService.getSelfProfile(req.platformContext);
      sendSuccess(res, { admin }, 200);
    } catch (err) {
      next(err);
    }
  };

  const listAdmins: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const query = req.validated?.query as ListPlatformAdminsQuery;
      const result = await platformAdminService.listPlatformAdmins(req.platformContext, query);
      sendSuccess(res, { items: result.items }, 200, result.meta);
    } catch (err) {
      next(err);
    }
  };

  const getAdminById: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformAdminIdParams;
      const admin = await platformAdminService.getPlatformAdminById(req.platformContext, params.id);
      sendSuccess(res, { admin }, 200);
    } catch (err) {
      next(err);
    }
  };

  const createAdmin: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const body = req.validated?.body as CreatePlatformAdminDto;
      const admin = await platformAdminService.createPlatformAdmin(req.platformContext, body);
      sendSuccess(res, { admin }, 201);
    } catch (err) {
      next(err);
    }
  };

  const updateAdmin: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformAdminIdParams;
      const body = req.validated?.body as UpdatePlatformAdminDto;
      const admin = await platformAdminService.updatePlatformAdmin(
        req.platformContext,
        params.id,
        body,
      );
      sendSuccess(res, { admin }, 200);
    } catch (err) {
      next(err);
    }
  };

  const changeStatus: RequestHandler = async (req, res, next) => {
    try {
      if (!req.platformContext) {
        throw AppError.forbidden('Platform administrator context is required');
      }
      const params = req.validated?.params as PlatformAdminIdParams;
      const body = req.validated?.body as ChangePlatformAdminStatusDto;
      const admin = await platformAdminService.changePlatformAdminStatus(
        req.platformContext,
        params.id,
        body,
      );
      sendSuccess(res, { admin }, 200);
    } catch (err) {
      next(err);
    }
  };

  return {
    getMe,
    listAdmins,
    getAdminById,
    createAdmin,
    updateAdmin,
    changeStatus,
  };
}
