import { z } from 'zod';

export const payloadSchema = z.object({
  organizationId: z.string().uuid(),
  validForMs: z.number().int().positive().max(5000),
  key: z.string().min(1),
  channel: z.enum(['email', 'whatsapp']),
  recipient: z.string(),
  subject: z.string().nullable(),
  body: z.string().min(1),
});
type Payload = z.infer<typeof payloadSchema>;
export type DeliveryResult =
  | { outcome: 'accepted'; reference: string }
  | {
      outcome: 'configuration' | 'permanent' | 'uncertain' | 'transient';
      code: string;
      retryAfter?: number;
    };

export interface EmailProvider {
  sendEmail(input: Payload): Promise<DeliveryResult>;
}
export interface WhatsAppProvider {
  sendWhatsApp(input: Payload): Promise<DeliveryResult>;
}

const email = z.string().email().max(254);
const secret = z
  .string()
  .min(10)
  .regex(/^[!-~]+$/)
  .refine((v) => !/^your[-_]/i.test(v));
const emailConfig = z.object({ RESEND_API_KEY: secret, RESEND_FROM: email });
const whatsappConfig = z.object({
  WHATSAPP_ACCESS_TOKEN: secret,
  WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d+$/),
  WHATSAPP_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/),
});
const unconfigured: DeliveryResult = { outcome: 'configuration', code: 'provider_not_configured' };
const invalid: DeliveryResult = { outcome: 'permanent', code: 'invalid_message' };
const ambiguous: DeliveryResult = { outcome: 'uncertain', code: 'unknown_provider_outcome' };

export type TenantProviders = EmailProvider &
  WhatsAppProvider & {
    organizationId: string;
    channels: ('email' | 'whatsapp')[];
  };

export function workerProviders(env: NodeJS.ProcessEnv, transport: typeof fetch = fetch): TenantProviders {
  const org = z.string().uuid().safeParse(env.DELIVERY_ORG_ID);
  if (!org.success) throw new Error('Set DELIVERY_ORG_ID to the sending organization UUID');
  const adapters = providers(env,transport);
  if (
    !adapters.channels.length ||
    (Object.keys(emailConfig.shape).some((k) => env[k]) && !adapters.channels.includes('email')) ||
    (Object.keys(whatsappConfig.shape).some((k) => env[k]) &&
      !adapters.channels.includes('whatsapp'))
  ) {
    throw new Error('Provide one or more complete delivery channel configurations');
  }
  return adapters;
}

async function rejection(response: Response, emailChannel: boolean): Promise<DeliveryResult> {
  if (response.status >= 500 || response.status === 408 || response.status === 409)
    return ambiguous;
  const json = await response.json().catch(() => null);
  const parsed = z
    .object({ name: z.string().optional(), error: z.object({ code: z.number() }).optional() })
    .safeParse(json);
  const code = parsed.success ? parsed.data.error?.code : undefined;
  const name = parsed.success ? parsed.data.name : undefined;
  const header = response.headers.get('retry-after');
  const seconds =
    header && /^\d+$/.test(header)
      ? Number(header)
      : header
        ? Math.ceil((Date.parse(header) - Date.now()) / 1000)
        : 0;
  const delay = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 2147483647) : undefined;
  if (emailChannel && (name === 'daily_quota_exceeded' || name === 'monthly_quota_exceeded'))
    return { outcome: 'configuration', code: 'provider_quota', retryAfter: delay };
  if (response.status === 401 || response.status === 403 || (!emailChannel && code === 190))
    return { outcome: 'configuration', code: 'provider_access', retryAfter: delay };
  if (
    response.status === 429 ||
    (emailChannel ? name === 'rate_limit_exceeded' : code === 130429 || code === 131056)
  )
    return { outcome: 'transient', code: 'rate_limited', retryAfter: delay };
  if ([400, 404, 413, 422].includes(response.status))
    return { outcome: 'permanent', code: 'provider_rejected' };
  return ambiguous;
}

export function providers(
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
): TenantProviders {
  const organizationId = env.DELIVERY_ORG_ID?.toLowerCase() ?? '';
  const mail = emailConfig.safeParse(env);
  const chat = whatsappConfig.safeParse(env);
  async function post(
    url: string,
    token: string,
    body: object,
    key?: string,
  ): Promise<DeliveryResult> {
    try {
      const response = await transport(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: JSON.stringify(body),
      });
      if (!response.ok) return await rejection(response, !!key);
      const result = z
        .object({
          id: z.string().optional(),
          messages: z.array(z.object({ id: z.string() })).optional(),
        })
        .parse(await response.json());
      const id = key ? result?.id : result?.messages?.[0]?.id;
      if (typeof id !== 'string' || !/^[\w.+=:/-]{1,256}$/.test(id) || id.includes(token))
        return ambiguous;
      return { outcome: 'accepted', reference: id };
    } catch {
      // Neither transport errors nor an unreadable acknowledgement prove rejection.
      return ambiguous;
    }
  }
  const channels: TenantProviders['channels'] = [];
  if (mail.success) channels.push('email');
  if (chat.success) channels.push('whatsapp');
  return {
    organizationId,
    channels,
    async sendEmail(input) {
      if (!organizationId || input.organizationId !== organizationId || !mail.success)
        return unconfigured;
      if (
        input.channel !== 'email' ||
        !email.safeParse(input.recipient).success ||
        !input.subject?.trim() ||
        /[\r\n]/.test(input.subject)
      )
        return invalid;
      return post(
        'https://api.resend.com/emails',
        mail.data.RESEND_API_KEY,
        {
          from: mail.data.RESEND_FROM,
          to: [input.recipient],
          subject: input.subject,
          text: input.body,
        },
        input.key,
      );
    },
    async sendWhatsApp(input) {
      if (!organizationId || input.organizationId !== organizationId || !chat.success)
        return unconfigured;
      if (
        input.channel !== 'whatsapp' ||
        !/^\+[1-9]\d{7,14}$/.test(input.recipient) ||
        input.body.length > 4096
      )
        return invalid;
      const cfg = chat.data;
      return post(
        'https://graph.facebook.com/' +
          cfg.WHATSAPP_GRAPH_VERSION +
          '/' +
          cfg.WHATSAPP_PHONE_NUMBER_ID +
          '/messages',
        cfg.WHATSAPP_ACCESS_TOKEN,
        {
          messaging_product: 'whatsapp',
          to: input.recipient.slice(1),
          type: 'text',
          text: { body: input.body },
        },
      );
    },
  };
}
