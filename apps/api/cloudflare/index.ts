import { nativeRead } from '../src/nativeRead.js';
import { httpServerHandler } from 'cloudflare:node';
import { createApp } from '../src/app.js';
import { getSupabaseAdmin } from '../src/db/supabase.js';
import { validateEnv } from '../src/config/env.js';

// nodejs_compat exposes deployment bindings through process.env. Never write
// per-request values into it or share a request's authorization header.
const config = validateEnv('production');
function secureOrigin(value: string) {
  const url = new URL(value);
  return url.protocol === 'https:' && url.origin === value;
}
if (
  !secureOrigin(config.supabaseUrl) ||
  !process.env.CORS_ORIGIN ||
  !config.corsOrigin.length ||
  !config.corsOrigin.every(secureOrigin)
) {
  throw new Error('Worker requires an HTTPS Supabase origin and exact HTTPS browser origins');
}
if (process.env.AI_API_KEY && process.env.AI_BASE_URL) {
  const ai = new URL(process.env.AI_BASE_URL);
  if (ai.protocol !== 'https:' || ai.username || ai.password || ai.search || ai.hash) {
    throw new Error('Invalid AI endpoint');
  }
}
// Construct the server-only client once at isolate startup. No queries or user sessions.
getSupabaseAdmin();
const app = createApp(config);
app.locals.cloudflareIngress = true;
app.listen(3000);
const bridge = httpServerHandler({ port: 3000 });
export default {
  fetch(request: Request) {
    return nativeRead(request, config.corsOrigin) ?? bridge.fetch(request);
  },
};
