import type { RequestHandler } from 'express';

import type { UserService } from '@/services/user.service.js';
import { sendSuccess } from '@/utils/apiResponse.js';
import { AppError } from '@/utils/appError.js';
import type {
  CreateFirmUserDto,
  ListUsersQuery,
  UpdateFirmUserProfileDto,
  UpdateSelfProfileDto,
  UserIdParams,
  UserOptionalReasonDto,
  UserRequiredReasonDto,
} from '@/validations/user.validation.js';

export interface UserControllerDeps {
  userService: UserService;
}

/**
 * Thin MVC HTTP controller for `/api/v1/users/*`.
 * Zero business logic or Mongoose imports.
 */
export function createUserController(deps: UserControllerDeps) {
  const { userService } = deps;

  const getMe: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const user = await userService.getSelfProfile(req.tenant);
      sendSuccess(res, { user }, 200);
    } catch (err) {
      next(err);
    }
  };

  const updateMe: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const body = req.validated?.body as UpdateSelfProfileDto;
      const user = await userService.updateSelfProfile(body, req.tenant);
      sendSuccess(res, { user }, 200);
    } catch (err) {
      next(err);
    }
  };

  const listUsers: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const query = req.validated?.query as ListUsersQuery;
      const result = await userService.listUsers(query, req.tenant);
      sendSuccess(res, { items: result.items }, 200, result.meta);
    } catch (err) {
      next(err);
    }
  };

  const createUser: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const body = req.validated?.body as CreateFirmUserDto;
      const user = await userService.createOrInviteUser(body, req.tenant);
      sendSuccess(res, { user }, 201);
    } catch (err) {
      next(err);
    }
  };

  const getUserById: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const params = req.validated?.params as UserIdParams;
      const user = await userService.getUserById(params.id, req.tenant);
      sendSuccess(res, { user }, 200);
    } catch (err) {
      next(err);
    }
  };

  const updateUser: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const params = req.validated?.params as UserIdParams;
      const body = req.validated?.body as UpdateFirmUserProfileDto;
      const user = await userService.updateUserProfile(params.id, body, req.tenant);
      sendSuccess(res, { user }, 200);
    } catch (err) {
      next(err);
    }
  };

  const activateUser: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const params = req.validated?.params as UserIdParams;
      const body = (req.validated?.body as UserOptionalReasonDto | undefined) ?? {};
      const user = await userService.activateUser(params.id, body, req.tenant);
      sendSuccess(res, { user }, 200);
    } catch (err) {
      next(err);
    }
  };

  const deactivateUser: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const params = req.validated?.params as UserIdParams;
      const body = req.validated?.body as UserRequiredReasonDto;
      const user = await userService.deactivateUser(params.id, body, req.tenant);
      sendSuccess(res, { user }, 200);
    } catch (err) {
      next(err);
    }
  };

  const lockUser: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const params = req.validated?.params as UserIdParams;
      const body = req.validated?.body as UserRequiredReasonDto;
      const user = await userService.lockUser(params.id, body, req.tenant);
      sendSuccess(res, { user }, 200);
    } catch (err) {
      next(err);
    }
  };

  const unlockUser: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const params = req.validated?.params as UserIdParams;
      const body = (req.validated?.body as UserOptionalReasonDto | undefined) ?? {};
      const user = await userService.unlockUser(params.id, body, req.tenant);
      sendSuccess(res, { user }, 200);
    } catch (err) {
      next(err);
    }
  };

  const resetPassword: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) {
        throw AppError.forbidden('Firm tenant context is required');
      }
      const params = req.validated?.params as UserIdParams;
      const body = req.validated?.body as UserRequiredReasonDto;
      const result = await userService.triggerAdminPasswordReset(params.id, body, req.tenant);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  };

  return {
    getMe,
    updateMe,
    listUsers,
    createUser,
    getUserById,
    updateUser,
    activateUser,
    deactivateUser,
    lockUser,
    unlockUser,
    resetPassword,
  };
}
