import { QualificationResponseSchema, ScoreBreakdownSchema, LeadQualificationResponseSchema } from '@ai-leadflow/shared';

// Never return unvalidated JSON. Invalid legacy evidence is unavailable.
export function mapQualification(row: Record<string, unknown>, requalified = false) {
  const evidence = ScoreBreakdownSchema.safeParse(row.score_breakdown);
  const result = QualificationResponseSchema.parse({
    id: row.id, leadId: row.lead_id, organizationId: row.organization_id,
    aiScore: row.ai_score, aiScoreTier: row.ai_score_tier, customerIntent: row.customer_intent,
    qualificationSummary: row.qualification_summary, reasoning: row.reasoning ?? null,
    scoreBreakdown: evidence.success ? evidence.data : null, status: row.status,
    provider: row.provider ?? null, model: row.model ?? null,
    analyzedAt: row.analyzed_at ?? null, createdAt: row.created_at, requalified,
  });
  return { ...result, ...LeadQualificationResponseSchema.parse(result), requalified,
    model: result.model ?? null, provider: result.provider ?? null };
}
