import { z } from 'zod';

/** Structured output the qualification prompt must produce. */
export const qualificationOutputSchema = z.object({
  score: z.number().int().min(0).max(100),
  customerIntent: z.string().min(1),
  summary: z.string().min(1),
  reasoning: z.string().optional().default(''),
  positiveSignals: z.array(z.string()).default([]),
  concerns: z.array(z.string()).default([]),
  recommendedNextAction: z.string().min(1),
});
export type QualificationOutput = z.infer<typeof qualificationOutputSchema>;

/** Structured output for a follow-up draft. */
export const messageOutputSchema = z.object({
  subject: z.string().optional(),
  body: z.string().min(1),
});
export type MessageOutput = z.infer<typeof messageOutputSchema>;

/** Category is derived from the score so it can never disagree. */
export function tierFromScore(score: number): 'Hot' | 'Warm' | 'Cold' {
  if (score >= 80) return 'Hot';
  if (score >= 50) return 'Warm';
  return 'Cold';
}

export function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}
