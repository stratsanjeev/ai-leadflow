import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { loadMembership } from '../middleware/rbac.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/errors.js';
import * as aiQualification from '../services/aiQualification.js';
import * as aiMessage from '../services/aiMessage.js';
import {
  OrgLeadParamsSchema,
  QualifyLeadRequestSchema,
  GenerateMessageRequestSchema,
  RegenerateMessageRequestSchema,
  OrgLeadMessageParamsSchema,
} from '@ai-leadflow/shared';

export const aiRouter = Router();

// On-demand (and requalification) lead qualification. Never changes lifecycle
// status or the lead's legacy ai_score fields; the result lives in
// lead_qualifications (source of truth).
aiRouter.post(
  '/leads/:orgId/:leadId/qualify',
  requireAuth,
  validate({ params: OrgLeadParamsSchema, body: QualifyLeadRequestSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const { orgId, leadId } = req.params;
    const force = (req.body as { force?: boolean } | undefined)?.force ?? false;
    const result = await aiQualification.qualifyLead(orgId, leadId, req.user!.id, { force });
    res.json(result);
  }),
);

// Generate a personalized follow-up draft (persisted pending) + approval queue item.
aiRouter.post(
  '/leads/:orgId/:leadId/messages',
  requireAuth,
  validate({ params: OrgLeadParamsSchema, body: GenerateMessageRequestSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const { orgId, leadId } = req.params;
    const result = await aiMessage.generateMessage(orgId, leadId, req.user!.id, req.body);
    res.json(result);
  }),
);

// Regenerate a draft as a NEW message + approval; prior approved/sent records stay intact.
aiRouter.post(
  '/leads/:orgId/:leadId/messages/:messageId/regenerate',
  requireAuth,
  validate({ params: OrgLeadMessageParamsSchema, body: RegenerateMessageRequestSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const { orgId, leadId, messageId } = req.params;
    const result = await aiMessage.regenerateMessage(orgId, leadId, req.user!.id, messageId, req.body);
    res.json(result);
  }),
);
