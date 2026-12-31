import { z } from 'zod';

const targetUserTypeSchema = z.enum(['firmAdmin', 'user', 'staff']);

export const roleTemplateMetadataFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Template name must be at least 2 characters')
    .max(100, 'Template name must be at most 100 characters'),
  description: z.string().trim().max(500, 'Description must be at most 500 characters'),
  targetUserType: targetUserTypeSchema,
});

export type RoleTemplateMetadataFormValues = z.infer<typeof roleTemplateMetadataFormSchema>;

export const deactivateRoleTemplateReasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Reason must be at least 3 characters')
    .max(500, 'Reason must be at most 500 characters'),
});

export type DeactivateRoleTemplateReasonValues = z.infer<typeof deactivateRoleTemplateReasonSchema>;
