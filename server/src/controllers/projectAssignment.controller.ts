import type { RequestHandler } from 'express';

import type { ProjectAssignmentService } from '@/services/projectAssignment.service.js';
import { sendSuccess } from '@/utils/apiResponse.js';
import { AppError } from '@/utils/appError.js';
import type {
  CreateProjectAssignmentDto,
  ListMyProjectAssignmentsQueryDto,
  ListProjectAssignmentsQueryDto,
  ProjectAssignmentIdParams,
  UnassignProjectAssignmentDto,
  UpdateProjectAssignmentDto,
} from '@/validations/projectAssignment.validation.js';

export interface ProjectAssignmentControllerDeps {
  projectAssignmentService: ProjectAssignmentService;
}

/**
 * Thin MVC HTTP controller for `/api/v1/project-assignments/*`.
 * Zero Mongoose imports; zero hard-delete handler (`AUTH-05`).
 */
export function createProjectAssignmentController(deps: ProjectAssignmentControllerDeps) {
  const { projectAssignmentService } = deps;

  const listMyAssignments: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const query = req.validated?.query as ListMyProjectAssignmentsQueryDto;
      const result = await projectAssignmentService.listMyActiveAssignments(query, req.tenant);
      sendSuccess(res, { items: result.items }, 200, result.meta);
    } catch (err) {
      next(err);
    }
  };

  const listAssignments: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const query = req.validated?.query as ListProjectAssignmentsQueryDto;
      const result = await projectAssignmentService.listAssignments(query, req.tenant);
      sendSuccess(res, { items: result.items }, 200, result.meta);
    } catch (err) {
      next(err);
    }
  };

  const getAssignmentById: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const params = req.validated?.params as ProjectAssignmentIdParams;
      const assignment = await projectAssignmentService.getAssignmentById(params.id, req.tenant);
      sendSuccess(res, { assignment }, 200);
    } catch (err) {
      next(err);
    }
  };

  const createAssignment: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const body = req.validated?.body as CreateProjectAssignmentDto;
      const assignment = await projectAssignmentService.assignUserToProject(body, req.tenant);
      sendSuccess(res, { assignment }, 201);
    } catch (err) {
      next(err);
    }
  };

  const updateAssignment: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const params = req.validated?.params as ProjectAssignmentIdParams;
      const body = req.validated?.body as UpdateProjectAssignmentDto;
      const assignment = await projectAssignmentService.updateActiveAssignment(
        params.id,
        body,
        req.tenant,
      );
      sendSuccess(res, { assignment }, 200);
    } catch (err) {
      next(err);
    }
  };

  const unassignAssignment: RequestHandler = async (req, res, next) => {
    try {
      if (!req.tenant) throw AppError.forbidden('Firm tenant context is required');
      const params = req.validated?.params as ProjectAssignmentIdParams;
      const body = req.validated?.body as UnassignProjectAssignmentDto;
      const assignment = await projectAssignmentService.unassignUserFromProject(
        params.id,
        body,
        req.tenant,
      );
      sendSuccess(res, { assignment }, 200);
    } catch (err) {
      next(err);
    }
  };

  return {
    listMyAssignments,
    listAssignments,
    getAssignmentById,
    createAssignment,
    updateAssignment,
    unassignAssignment,
  };
}
