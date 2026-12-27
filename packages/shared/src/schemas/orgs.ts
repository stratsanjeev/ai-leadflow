import { z } from 'zod';
import { USER_ROLES } from '../constants/index.js';

export const CreateOrganizationSchema = z.object({
  name: z.string().min(1, 'Organization name is required').max(120),
  slug: z
    .string()
    .min(1, 'Slug is required')
    .max(60)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase letters, numbers, and hyphens (no leading/trailing hyphen)'),
}).strict();

export const CreateOrganizationResponseSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  createdAt: z.string(),
});

export const ListOrganizationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
}).optional();

export const ListMembersQuerySchema = ListOrganizationsQuerySchema.unwrap().extend({
  userIds: z.string().max(739).refine(value => value.split(',').every(id => z.string().uuid().safeParse(id).success), 'Invalid member IDs').optional(),
});
export const GetOrganizationParamsSchema = z.object({
  orgId: z.string().uuid(),
});

export const ListMembersParamsSchema = z.object({
  orgId: z.string().uuid(),
});

export const InviteMemberSchema = z.object({
  email: z.string().email('A valid email is required'),
  role: z.enum([USER_ROLES.ADMIN, USER_ROLES.SALES_REP]).default(USER_ROLES.SALES_REP),
}).strict();

export const UpdateMemberRoleSchema = z.object({
  role: z.enum([USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.SALES_REP]),
}).strict();

export const MemberRoleUpdateParamsSchema = z.object({
  orgId: z.string().uuid(),
  userId: z.string().uuid(),
});

export const OrganizationResponseSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const OrganizationMemberResponseSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  userId: z.string().uuid(),
  role: z.enum([USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.SALES_REP]),
  joinedAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  user: z.object({
    id: z.string().uuid(),
    email: z.string().email().optional(),
    avatarUrl: z.string().optional(),
    fullName: z.string().optional(),
  }).optional(),
});

export type CreateOrganizationInput = z.infer<typeof CreateOrganizationSchema>;
export type InviteMemberInput = z.infer<typeof InviteMemberSchema>;
export type UpdateMemberRoleInput = z.infer<typeof UpdateMemberRoleSchema>;
export type ListOrganizationsQuery = z.infer<typeof ListOrganizationsQuerySchema>;
export const CurrentUserResponseSchema = z.object({ user: z.object({
  id: z.string().uuid(), email: z.string().email().optional(),
}) });
export const OrganizationListResponseSchema = z.array(OrganizationResponseSchema);
export const MemberListResponseSchema = z.object({
  data: z.array(OrganizationMemberResponseSchema),
  pagination: z.object({
    total: z.number().int().nonnegative(), limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(), hasMore: z.boolean(),
  }),
});
export const MemberMutationResponseSchema = OrganizationMemberResponseSchema.pick({ userId: true, role: true });
export type OrganizationResponse = z.infer<typeof OrganizationResponseSchema>;
export type OrganizationMemberResponse = z.infer<typeof OrganizationMemberResponseSchema>;
