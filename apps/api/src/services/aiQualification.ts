import { mapQualification } from './qualificationResult.js';
import { createHash } from 'crypto';
import { getSupabaseAdmin } from '../db/supabase.js';
import { AppError } from '../middleware/errors.js';
import { logActivity } from './leads.js';
import { getAiProvider, AIConfigurationError, AIError } from './ai/index.js';
import { qualificationOutputSchema, tierFromScore, clampScore } from './ai/outputs.js';
import { buildQualificationPrompt, type LeadContext } from './ai/prompts.js';
import { LEAD_ACTIVITY_TYPES, type LeadQualificationResponse } from '@ai-leadflow/shared';

interface LeadRow {
  qualification_revision: string;
  id: string;
  organization_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  company: string;
  lead_source: string;
  interested_service: string | null;
  enquiry_message: string | null;
  created_at: string;
  status: string;
  assigned_to: string | null;
}

/** Stable fingerprint of the fields that affect qualification, for idempotent requalification. */
function fingerprint(lead: LeadRow): string {
  const stable = JSON.stringify([
    lead.created_at, lead.full_name, lead.email, lead.phone, lead.company,
    lead.lead_source, lead.interested_service, lead.enquiry_message,
  ]);
  return createHash('sha256').update(stable).digest('hex');
}

function toLeadContext(lead: LeadRow): LeadContext {
  return {
    fullName: lead.full_name, email: lead.email, phone: lead.phone, company: lead.company,
    leadSource: lead.lead_source, interestedService: lead.interested_service,
    enquiryMessage: lead.enquiry_message, createdAt: lead.created_at,
  };
}

function aiError(e: unknown): AppError {
  if (e instanceof AIConfigurationError) return new AppError(503, 'AI_NOT_CONFIGURED', e.message);
  if (e instanceof AIError) return new AppError(502, 'AI_UNAVAILABLE', e.message);
  return new AppError(502, 'AI_UNAVAILABLE', 'AI qualification failed');
}

export async function qualifyLead(
  orgId: string,
  leadId: string,
  userId: string,
  opts: { force?: boolean } = {},
): Promise<LeadQualificationResponse & { requalified: boolean; provider: string | null; model: string | null }> {
  const sb = getSupabaseAdmin();
  const { data: lead, error: leadErr } = await sb
    .from('leads').select('*').eq('id', leadId).eq('organization_id', orgId).maybeSingle();
  if (leadErr) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to load lead');
  if (!lead) throw new AppError(404, 'NOT_FOUND', 'Lead not found');

  const leadRow = lead as unknown as LeadRow;
  const fp = fingerprint(leadRow);

  const { data: existing, error: lookupError } = await sb.from('lead_qualifications').select('*')
    .eq('organization_id', orgId).eq('lead_id', leadId).maybeSingle();
  if (lookupError) throw AppError.internal('Failed to read qualification');
  if (existing?.input_revision === leadRow.qualification_revision && existing?.status === 'completed' && !opts.force && existing.input_fingerprint === fp) {
    return mapQualification(existing, false); // idempotent: unchanged input, no re-call
  }

  const scope = { p_org: orgId, p_lead: leadId, p_actor: userId };
  const { data: token, error: claimError } = await sb.rpc('claim_qualification', {
    ...scope, p_revision: leadRow.qualification_revision, p_force: opts.force ?? false,
  });
  if (claimError) throw AppError.internal('Failed to claim qualification');
  if (!token) throw AppError.conflict('Qualification in progress or lead changed. Refresh the lead.', 'QUALIFICATION_CONFLICT');
  const ticket = { ...scope, p_token: token };
  let out;
  let providerName = '';
  let providerModel = '';
  try {
    const provider = getAiProvider();
    providerName = provider.name;
    providerModel = provider.model;
    const { systemPrompt, userPrompt } = buildQualificationPrompt(toLeadContext(leadRow));
    out = qualificationOutputSchema.parse(await provider.generateStructured({
      systemPrompt, userPrompt, outputSchema: qualificationOutputSchema, temperature: 0.2,
    }));
  } catch (e) {
    await sb.rpc('finish_qualification', { ...ticket, p_result: null });
    // Leave the lead intact; log the failure. Never fabricate a result.
    await logActivity(orgId, leadId, LEAD_ACTIVITY_TYPES.QUALIFICATION, 'Qualification failed',
      { status: 'failed' }, userId).catch(() => {});
    throw aiError(e);
  }

  const score = clampScore(Number(out.score));
  const tier = tierFromScore(score); // category always derived from the score
  const row = {
    lead_id: leadId,
    organization_id: orgId,
    ai_score: score,
    ai_score_tier: tier,
    customer_intent: out.customerIntent,
    qualification_summary: out.summary,
    reasoning: out.reasoning ?? null,
    score_breakdown: {
      positiveSignals: out.positiveSignals ?? [],
      concerns: out.concerns ?? [],
      recommendedNextAction: out.recommendedNextAction,
    },
    status: 'completed',
    provider: providerName,
    model: providerModel,
    input_fingerprint: fp,
  };

  const { data: saved, error } = await sb.rpc('finish_qualification', { ...ticket, p_result: row });
  if (error) throw AppError.internal('Failed to save qualification');
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    throw AppError.conflict('Lead or qualification changed. Refresh the lead.', 'QUALIFICATION_CONFLICT');
  }

  await logActivity(orgId, leadId, LEAD_ACTIVITY_TYPES.QUALIFICATION,
    `Lead qualified (${score}/${tier})`,
    { aiScore: score, tier, requalified: Boolean(opts.force || existing) }, userId,
  ).catch(() => {});

  return mapQualification(saved, true);
}
