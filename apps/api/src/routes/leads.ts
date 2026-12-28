import { z } from 'zod';
import { getSupabaseAdmin } from '../db/supabase.js';
import { AppError } from '../middleware/errors.js';
import { Router } from 'express';
import {
  CreateLeadSchema,
  UpdateLeadSchema,
  ListLeadsQuerySchema,
  ListLeadNotesQuerySchema,
  CreateLeadNoteSchema,
  UpdateLeadNoteSchema,
  OrgLeadParamsSchema,
  OrgListParamsSchema,
  OrgLeadNoteParamsSchema,
  type ListLeadsQuery,
} from '@ai-leadflow/shared';
import { requireAuth } from '../middleware/auth.js';
import { loadMembership, requireAdminOrOwner } from '../middleware/rbac.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/errors.js';
import * as leadsService from '../services/leads.js';

export const leadRouter = Router();

// All routes are organization-scoped via :orgId. `loadMembership` verifies the
// caller belongs to that org and attaches req.membership; every service call is
// scoped to req.membership.organizationId (never the raw client-supplied param),
// and the service re-checks role/assignment rules (defense in depth).

// List leads (any member). Supports search, filters, sorting, pagination.
leadRouter.get(
  '/:orgId',
  requireAuth,
  validate({ params: OrgListParamsSchema, query: ListLeadsQuerySchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const orgId = req.membership!.organizationId;
    const result = await leadsService.listLeads(orgId, req.query as unknown as ListLeadsQuery);
    res.json(result);
  }),
);

// Create a lead (any member). Optional assignment must be an org member.
leadRouter.post(
  '/:orgId',
  requireAuth,
  validate({ params: OrgListParamsSchema, body: CreateLeadSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const lead = await leadsService.createLead(req.membership!.organizationId, req.body);
    res.status(201).json(lead);
  }),
);

// Retrieve a lead with qualification, activities and notes.
leadRouter.get(
  '/:orgId/:leadId',
  requireAuth,
  validate({ params: OrgLeadParamsSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const lead = await leadsService.getLead(req.membership!.organizationId, req.params.leadId);
    res.json(lead);
  }),
);

// Update a lead (Owner/Admin, or Sales Rep only if assigned to them).
// Reassignment and archiving are Owner/Admin only.
leadRouter.patch(
  '/:orgId/:leadId',
  requireAuth,
  validate({ params: OrgLeadParamsSchema, body: UpdateLeadSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const lead = await leadsService.updateLead(
      req.membership!.organizationId,
      req.params.leadId,
      req.membership!.role,
      req.user!.id,
      req.body,
    );
    res.json(lead);
  }),
);

// Delete a lead (Owner/Admin only). Hard delete; dependent rows cascade.
leadRouter.delete(
  '/:orgId/:leadId',
  requireAuth,
  validate({ params: OrgLeadParamsSchema }),
  loadMembership,
  requireAdminOrOwner,
  asyncHandler(async (req, res) => {
    const result = await leadsService.deleteLead(req.membership!.organizationId, req.params.leadId, req.membership!.role);
    res.json({ success: true, leadId: result.leadId });
  }),
);

// Lead activity history (any member).
leadRouter.get(
  '/:orgId/:leadId/activity',
  requireAuth,
  validate({ params: OrgLeadParamsSchema, query: ListLeadNotesQuerySchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const { page, pageSize } = req.query as unknown as { page: number; pageSize: number };
    const result = await leadsService.listActivities(req.membership!.organizationId, req.params.leadId, page, pageSize);
    res.json(result);
  }),
);

// Internal notes list (any member).
leadRouter.get(
  '/:orgId/:leadId/notes',
  requireAuth,
  validate({ params: OrgLeadParamsSchema, query: ListLeadNotesQuerySchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const { page, pageSize } = req.query as unknown as { page: number; pageSize: number };
    const result = await leadsService.listNotes(req.membership!.organizationId, req.params.leadId, page, pageSize);
    res.json(result);
  }),
);

// Add an internal note (any member).
leadRouter.post(
  '/:orgId/:leadId/notes',
  requireAuth,
  validate({ params: OrgLeadParamsSchema, body: CreateLeadNoteSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const note = await leadsService.createNote(req.membership!.organizationId, req.params.leadId, req.user!.id, req.body.content);
    res.status(201).json(note);
  }),
);

// Update an internal note (author or Owner/Admin).
leadRouter.patch(
  '/:orgId/:leadId/notes/:noteId',
  requireAuth,
  validate({ params: OrgLeadNoteParamsSchema, body: UpdateLeadNoteSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const note = await leadsService.updateNote(
      req.membership!.organizationId,
      req.params.leadId,
      req.params.noteId,
      req.membership!.role,
      req.user!.id,
      req.body.content,
    );
    res.json(note);
  }),
);

// Delete an internal note (author or Owner/Admin).
leadRouter.delete(
  '/:orgId/:leadId/notes/:noteId',
  requireAuth,
  validate({ params: OrgLeadNoteParamsSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const result = await leadsService.deleteNote(
      req.membership!.organizationId,
      req.params.leadId,
      req.params.noteId,
      req.membership!.role,
      req.user!.id,
    );
    res.json({ success: true, leadId: result.leadId });
  }),
);

leadRouter.post(
  '/:orgId/:leadId/suppress',
  requireAuth,
  validate({ params: OrgLeadParamsSchema, body: z.object({expectedUpdatedAt:z.string().datetime({offset:true})}).strict() }),
  loadMembership,
  requireAdminOrOwner,
  asyncHandler(async (req, res) => {
    const {data,error}=await getSupabaseAdmin().rpc('suppress_lead',{
      p_org:req.membership!.organizationId,p_actor:req.user!.id,
      p_lead:req.params.leadId,p_expected:req.body.expectedUpdatedAt
    });
    if(error) throw AppError.internal();
    if(!data) throw AppError.conflict('Reload the lead and check your permissions','STALE_LEAD');
    res.json({suppressed:true});
  }),
);
