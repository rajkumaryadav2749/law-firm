import type { RequestHandler } from 'express';

import type { RoleTemplateService } from '@/services/roleTemplate.service.js';
import { sendSuccess } from '@/utils/apiResponse.js';
import { AppError } from '@/utils/appError.js';
import type {
  AssignUserRolePermissionsDto,
  CreateRoleTemplateDto,
  ListRoleTemplatesQueryDto,
  RoleTemplateIdParams,
  RoleTemplateOptionalReasonDto,
  RoleTemplateRequiredReasonDto,
  UpdateRoleTemplateDto,
} from '@/validations/roleTemplate.validation.js';
import type { UserIdParams } from '@/validations/user.validation.js';

export interface RoleTemplateControllerDeps {
  roleTemplateService: RoleTemplateService;
}

/**
 * Thin MVC HTTP controller for `/api/v1/role-templates/*` and
 * `/api/v1/users/{me|id}/permissions`. Zero Mongoose imports.
 */
export function createRoleTemplateController(deps: RoleTemplateControllerDeps) {
  const { roleTemplateService } = deps;

  const listTemplates: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const query = req.validated?.query as ListRoleTemplatesQueryDto;
      const result = await roleTemplateService.listRoleTemplates(query, req.tenant);
      sendSuccess(res, { items: result.items }, 200, result.meta);
    } catch (err) {
      next(err);
    }
  };

  const getTemplateById: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const params = req.validated?.params as RoleTemplateIdParams;
      const template = await roleTemplateService.getRoleTemplateById(params.id, req.tenant);
      sendSuccess(res, { template }, 200);
    } catch (err) {
      next(err);
    }
  };

  const seedDefaults: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const result = await roleTemplateService.seedDefaultRoleTemplates(req.tenant);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  };

  const createTemplate: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const body = req.validated?.body as CreateRoleTemplateDto;
      const template = await roleTemplateService.createRoleTemplate(body, req.tenant);
      sendSuccess(res, { template }, 201);
    } catch (err) {
      next(err);
    }
  };

  const updateTemplate: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const params = req.validated?.params as RoleTemplateIdParams;
      const body = req.validated?.body as UpdateRoleTemplateDto;
      const result = await roleTemplateService.updateRoleTemplate(params.id, body, req.tenant);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  };

  const activateTemplate: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const params = req.validated?.params as RoleTemplateIdParams;
      const body = (req.validated?.body as RoleTemplateOptionalReasonDto | undefined) ?? {};
      const template = await roleTemplateService.activateRoleTemplate(params.id, body, req.tenant);
      sendSuccess(res, { template }, 200);
    } catch (err) {
      next(err);
    }
  };

  const deactivateTemplate: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const params = req.validated?.params as RoleTemplateIdParams;
      const body = req.validated?.body as RoleTemplateRequiredReasonDto;
      const template = await roleTemplateService.deactivateRoleTemplate(
        params.id,
        body,
        req.tenant,
      );
      sendSuccess(res, { template }, 200);
    } catch (err) {
      next(err);
    }
  };

  const getSelfPermissions: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const permissions = await roleTemplateService.getSelfEffectivePermissions(req.tenant);
      sendSuccess(res, permissions, 200);
    } catch (err) {
      next(err);
    }
  };

  const getUserPermissions: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const params = req.validated?.params as UserIdParams;
      const permissions = await roleTemplateService.getUserEffectivePermissions(
        params.id,
        req.tenant,
      );
      sendSuccess(res, permissions, 200);
    } catch (err) {
      next(err);
    }
  };

  const updateUserPermissions: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const params = req.validated?.params as UserIdParams;
      const body = req.validated?.body as AssignUserRolePermissionsDto;
      const permissions = await roleTemplateService.updateUserRoleAndOverrides(
        params.id,
        body,
        req.tenant,
      );
      sendSuccess(res, permissions, 200);
    } catch (err) {
      next(err);
    }
  };

  return {
    listTemplates,
    getTemplateById,
    seedDefaults,
    createTemplate,
    updateTemplate,
    activateTemplate,
    deactivateTemplate,
    getSelfPermissions,
    getUserPermissions,
    updateUserPermissions,
  };
}
