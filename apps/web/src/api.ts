import { checkScope } from './scope';
import { createClient } from '@supabase/supabase-js';
import { useQuery, QueryClient } from '@tanstack/react-query';
import * as S from '@ai-leadflow/shared';

type Schema<T> = { parse: (input: unknown) => T };
const origin = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '');
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
function configured() {
  try {
    for (const address of [origin, url]) {
      const u = new URL(address);
      if (
        u.origin !== address ||
        (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname))
      )
        return false;
    }
    return (
      key?.startsWith('sb_publishable_') ||
      JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon'
    );
  } catch {
    return false;
  }
}
export const auth: ReturnType<typeof createClient>['auth'] | null = configured()
  ? createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    }).auth
  : null;
export const newCache = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 15000, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
export class Failure extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function explain(e: unknown) {
  if (e instanceof Failure) return e.message;
  if (e && typeof e === 'object' && 'issues' in e && Array.isArray(e.issues))
    return e.issues
      .map((i) => [i.path?.join(' '), i.message].filter(Boolean).join(' · '))
      .join(' / ');
  return 'Something went wrong. Refresh and try again.';
}
type Options = {
  method?: 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  org?: string;
  signal?: AbortSignal;
};
export async function api<T>(
  path: string,
  schema: Schema<T>,
  options: Options = {},
  refresh = true,
  expectedUser?: string,
): Promise<T> {
  const session = (await auth?.getSession())?.data.session;
  if (!session || (expectedUser && expectedUser !== session.user.id))
    throw new Failure(401, 'Sign in again to continue.');
  const { method, body, org, signal } = options;
  const headers: Record<string, string> = { Authorization: 'Bearer ' + session.access_token };
  if (org) headers['X-Organization-Id'] = org;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    const timer = AbortSignal.timeout(method ? 120000 : 20000);
    response = await fetch(origin + '/api/' + path, {
      headers,
      method: method || 'GET',
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timer]) : timer,
      redirect: 'error',
      cache: 'no-store',
    });
  } catch {
    throw new Failure(
      0,
      method
        ? 'Request interrupted. Check the current status before trying again.'
        : 'Cannot reach the API. Check your connection.',
    );
  }
  const verifySession = async () => {
    signal?.throwIfAborted();
    if ((await auth?.getSession())?.data.session?.user.id !== session.user.id)
      throw new Failure(401, 'Session changed. Sign in again.');
  };
  await verifySession();
  if (response.status === 401) {
    if (refresh && !method && (await auth?.refreshSession())?.data.session)
      return api(path, schema, options, false, session.user.id);
    await verifySession();
    await auth?.signOut({ scope: 'local' });
    throw new Failure(401, 'Session expired. Sign in again.');
  }
  const json = await response.json().catch(() => null);
  await verifySession();
  if (!response.ok) {
    const issues = json?.error?.details;
    const message =
      response.status === 403
        ? 'You no longer have permission for this action.'
        : response.status === 429
          ? 'Too many requests. Try again shortly.'
          : response.status >= 500
            ? 'Service unavailable. Check configuration or try again later.'
            : Array.isArray(issues)
              ? issues.map((i) => [i.path, i.message].filter(Boolean).join(' · ')).join(' / ')
              : json?.error?.message;
    throw new Failure(
      response.status,
      typeof message === 'string' && message ? message : 'Request failed. Refresh and try again.',
    );
  }
  try {
    const parsed = schema.parse(json);
    checkScope(path, parsed, session.user.id, org);
    return parsed;
  } catch {
    throw new Failure(502, 'Unexpected API response. Refresh or check the server version.');
  }
}
export function useRead<T>(
  path: string,
  schema: Schema<T>,
  org?: string,
  interval?: number,
  enabled = true,
) {
  return useQuery({
    queryKey: [path, org ?? ''],
    queryFn: ({ signal }) => api(path, schema, { signal, org }),
    refetchInterval: interval,
    enabled,
  });
}
export const post = <T>(path: string, schema: Schema<T>, body: unknown = {}) =>
  api(path, schema, { method: 'POST', body });
export const patch = <T>(path: string, schema: Schema<T>, body: unknown) =>
  api(path, schema, { method: 'PATCH', body });
export function pages<T>(path: string, schema: Schema<T[]>) {
  return async ({ signal }: { signal: AbortSignal }) => {
    const result: T[] = [];
    for (;;) {
      const rows = await api(path + '?limit=100&offset=' + result.length, schema, { signal });
      result.push(...rows);
      if (rows.length < 100) return result;
    }
  };
}
export type Members = ReturnType<typeof S.MemberListResponseSchema.parse>['data'];
export function members(org: string) {
  return async ({ signal }: { signal: AbortSignal }) =>
    (await api('orgs/' + org + '/members/me', S.MemberListResponseSchema, { signal })).data;
}
export function useMemberPage(org: string, page: number) {
  return useRead(
    'orgs/' + org + '/members?limit=20&offset=' + (page - 1) * 20,
    S.MemberListResponseSchema,
  );
}

export function useMemberNames(org: string, self: Members, ids: (string | null | undefined)[]) {
  const names = [...new Set(ids.filter((id): id is string => !!id && id !== self[0]?.userId))]
    .sort()
    .slice(0, 20);
  const result = useRead(
    'orgs/' + org + '/members?userIds=' + names.join(','),
    S.MemberListResponseSchema,
    undefined,
    undefined,
    names.length > 0,
  );
  return [...self, ...(result.data?.data ?? [])];
}
