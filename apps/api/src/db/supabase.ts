import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../middleware/errors.js';
import type { Database } from '../types/database.js';

let client: SupabaseClient<Database> | null = null;

/**
 * Creates (once) a Supabase client using the service-role key.
 * The service role bypasses RLS — authorization MUST be enforced by the
 * backend RBAC middleware on every request. Never expose this client to the
 * frontend; it is server-side only.
 */
export function getSupabaseAdmin(): SupabaseClient<Database> {
  if (client) return client;

  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url) throw AppError.internal('SUPABASE_URL is not configured');
  if (!serviceRoleKey) throw AppError.internal('SUPABASE_SERVICE_ROLE_KEY is not configured');

  client = createClient<Database>(url, serviceRoleKey, {
    // REST/RPC only. Never initialize GoTrue or use a request's session on this singleton.
    // A null user token retains the SDK's normal server-key handling.
    accessToken: async () => null,
  });
  return client;
}