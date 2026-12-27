import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { loadMembership, requireAdminOrOwner } from '../middleware/rbac.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/errors.js';
import * as automation from '../services/automation.js';
import { z } from 'zod';
import {
  ExecuteAutomationRequestSchema,
  ExecutionParamsSchema,
  ReconcileDeliverySchema,
  OrgParamsSchema,
  AutomationExecutionsListSchema,
} from '@ai-leadflow/shared';

export const automationsRouter = Router();

automationsRouter.post(
  '/:orgId/execute',
  requireAuth,
  validate({ params: OrgParamsSchema, body: ExecuteAutomationRequestSchema }),
  loadMembership,
  requireAdminOrOwner,
  asyncHandler(async (req, res) => {
    const result = await automation.enqueue(req.membership!.organizationId, req.user!.id, req.body);
    res.status(result.replayed ? 200 : 202).json(result);
  }),
);

for (const action of ['cancel', 'retry'] as const) {
  automationsRouter.post(
    '/:orgId/:executionId/' + action,
    requireAuth,
    validate({ params: ExecutionParamsSchema, body: z.object({}).strict().optional() }),
    loadMembership,
    requireAdminOrOwner,
    asyncHandler(async (req, res) => {
      res.json(
        await automation.manage(
          req.membership!.organizationId,
          req.user!.id,
          req.params.executionId,
          action,
        ),
      );
    }),
  );
}

automationsRouter.get(
  '/:orgId/stats',
  requireAuth,
  validate({ params: OrgParamsSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    res.json(await automation.stats(req.membership!.organizationId));
  }),
);

/** Get an execution with its approval/message status (org-scoped, any member). */
automationsRouter.get(
  '/:orgId/executions/:executionId',
  requireAuth,
  validate({ params: ExecutionParamsSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const orgId = req.membership!.organizationId;
    res.json(await automation.getExecution(orgId, req.params.executionId));
  }),
);

/** List execution history (org-scoped, paginated, optional status filter; any member). */
automationsRouter.get(
  '/:orgId/executions',
  requireAuth,
  validate({ params: OrgParamsSchema, query: AutomationExecutionsListSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const orgId = req.membership!.organizationId;
    const q = req.query as unknown as { limit: number; offset: number; status?: string };
    res.json(
      await automation.listAutomationExecutions(orgId, {
        limit: q.limit,
        offset: q.offset,
        status: q.status,
      }),
    );
  }),
);

/** List automation workflows (org-scoped; any member). */
automationsRouter.get(
  '/:orgId/workflows',
  requireAuth,
  validate({ params: OrgParamsSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const orgId = req.membership!.organizationId;
    res.json(await automation.listAutomationWorkflows(orgId));
  }),
);

automationsRouter.post(
  '/:orgId/:executionId/reconcile',
  requireAuth,
  validate({ params: ExecutionParamsSchema, body: ReconcileDeliverySchema }),
  loadMembership,
  requireAdminOrOwner,
  asyncHandler(async (req, res) => {
    res.json(
      await automation.reconcile(
        req.membership!.organizationId,
        req.user!.id,
        req.params.executionId,
        req.body,
      ),
    );
  }),
);
