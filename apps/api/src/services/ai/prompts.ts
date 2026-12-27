// Prompt builders. Only information present in the lead/context is used; the
// prompts explicitly forbid inventing details when data is missing.

export interface LeadContext {
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  leadSource?: string | null;
  interestedService?: string | null;
  enquiryMessage?: string | null;
  createdAt?: string | null;
}

const QUALIFICATION_SYSTEM = `You are a lead-qualification analyst for a B2B sales team.
Given only the lead information provided, produce a JSON object with:
- score: integer 0-100 (fit/intent/opportunity strength).
- customerIntent: one concise sentence on what the contact appears to want.
- summary: a 2-3 sentence summary for a sales rep.
- reasoning: brief explanation of the score.
- positiveSignals: array of strings (facts present in the data).
- concerns: array of strings (gaps or risks, or "none").
- recommendedNextAction: one concise next step.
Rules: use ONLY the provided information. If a field is missing or unknown, do not invent it — say it is unavailable/unknown. Do not fabricate company details, budgets, urgency, or intent. Score honestly; low scores are fine. Return JSON only.`;

export function buildQualificationPrompt(lead: LeadContext): { systemPrompt: string; userPrompt: string } {
  const lines: string[] = ['Qualify this lead using only the data below:'];
  if (lead.fullName) lines.push(`Name: ${lead.fullName}`);
  if (lead.email) lines.push(`Email: ${lead.email}`);
  if (lead.phone) lines.push(`Phone: ${lead.phone}`);
  if (lead.company) lines.push(`Company: ${lead.company}`);
  if (lead.leadSource) lines.push(`Lead source: ${lead.leadSource}`);
  if (lead.interestedService) lines.push(`Interested service: ${lead.interestedService}`);
  if (lead.enquiryMessage) lines.push(`Enquiry message:\n${lead.enquiryMessage}`);
  if (!lead.enquiryMessage && !lead.interestedService && !lead.company && !lead.email) {
    lines.push('Enquiry message: (not provided)');
  }
  if (lead.createdAt) lines.push(`Created at: ${lead.createdAt}`);
  return { systemPrompt: QUALIFICATION_SYSTEM, userPrompt: lines.join('\n') };
}

const MESSAGE_SYSTEM = `You write a concise, professional follow-up message for a sales rep.
Given the lead context, any available qualification, the requested message type, channel and optional tone, produce a JSON object:
- subject: short subject line (include for email; omit/null for chat/WhatsApp-style).
- body: the message body.
Rules: base everything ONLY on the provided information. Be relevant to the original enquiry. Professional, natural tone. Do NOT invent offers, discounts, pricing, availability, product claims, or promises. Do NOT claim a human has already contacted the lead. Do not fabricate company details. Keep it ready for a human to edit. Return JSON only.`;

export interface MessagePromptInput {
  lead: LeadContext;
  qualification?: { score: number; tier: string; intent: string; summary: string } | null;
  messageType: string;
  channel: 'email' | 'whatsapp';
  tone?: string | null;
  organizationName?: string | null;
}

export function buildMessagePrompt(input: MessagePromptInput): { systemPrompt: string; userPrompt: string } {
  const lines: string[] = [`Message type: ${input.messageType}`, `Channel: ${input.channel}`];
  if (input.tone) lines.push(`Tone: ${input.tone}`);
  if (input.organizationName) lines.push(`Organization: ${input.organizationName}`);
  lines.push('', 'Lead:');
  if (input.lead.fullName) lines.push(`Name: ${input.lead.fullName}`);
  if (input.lead.company) lines.push(`Company: ${input.lead.company}`);
  if (input.lead.email) lines.push(`Email: ${input.lead.email}`);
  if (input.lead.phone) lines.push(`Phone: ${input.lead.phone}`);
  if (input.lead.interestedService) lines.push(`Interested service: ${input.lead.interestedService}`);
  if (input.lead.enquiryMessage) lines.push(`Original enquiry:\n${input.lead.enquiryMessage}`);
  else lines.push('Original enquiry: (not provided)');
  if (input.qualification) {
    lines.push('', `Qualification: score ${input.qualification.score} (${input.qualification.tier}); intent: ${input.qualification.intent}; summary: ${input.qualification.summary}`);
  } else {
    lines.push('', 'Qualification: (not available)');
  }
  if (input.channel === 'whatsapp') {
    lines.push('', 'Format: a short chat/WhatsApp-style message (1-3 sentences), no subject line.');
  } else {
    lines.push('', 'Format: an email follow-up with a concise subject and a short body.');
  }
  return { systemPrompt: MESSAGE_SYSTEM, userPrompt: lines.join('\n') };
}
