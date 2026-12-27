// Real loopback HTTP, Express, JWT, validation and RBAC. Only Supabase Auth and storage are simulated.
import { test, expect, vi } from 'vitest';
import { once } from 'node:events';
import { SignJWT } from 'jose';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { FakeSupabase } from '../../api/tests/fake-supabase.ts';
import { org, user, uuid, leadId } from './fixtures';
import { createApp } from '../../api/src/app.ts';
const db = new FakeSupabase();
vi.mock('../../api/src/db/supabase.js', () => ({ getSupabaseAdmin: () => db }));

test('Chrome through Express scopes membership and rejects stale lead edits', async () => {
  const secret = 'local-only-web-integration-test-signing-secret';
  const email = 'test@example.test',
    now = new Date().toISOString(),
    timestamps = { created_at: now, updated_at: now };
  const auth = 'http://127.0.0.1:49001';
  const token = await new SignJWT({ email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user)
    .setIssuer(auth + '/auth/v1')
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret));
  db.seed('organizations', { id: org, name: 'Local workspace', slug: 'local', ...timestamps });
  db.seed(
    'organization_members',
    ...[user, uuid(95)].map((id, i) => ({
      id: uuid(80 + i),
      user_id: id,
      organization_id: org,
      role: 'Owner',
      joined_at: now,
      ...timestamps,
    })),
  );
  const lead = {
    id: leadId,
    organization_id: org,
    company: 'Old company',
    full_name: 'Local contact',
    email,
    lead_source: 'Website',
    status: 'New',
    priority: 'Normal',
    is_archived: false,
    assigned_to: null,
    ai_score: null,
    ai_score_tier: null,
    ...timestamps,
  };
  db.seed('leads', lead, {
    ...lead,
    id: uuid(31),
    organization_id: uuid(22),
    full_name: 'Other tenant',
  });
  const listener = (await import('node:http')).createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const api = 'http://127.0.0.1:' + listener.address().port;
  let browser, server;
  try {
    server = await createServer({
      mode: 'test',
      envDir: false,
      server: { host: '127.0.0.1', port: 0, hmr: false },
      define: {
        'import.meta.env.VITE_API_BASE_URL': JSON.stringify(api),
        'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(auth),
        'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('sb_publishable_test'),
      },
    });
    await server.listen();
    const base = new URL(server.resolvedUrls.local[0]).origin;
    for (const [key, value] of Object.entries({
      SUPABASE_URL: auth,
      SUPABASE_JWT_SECRET: secret,
      SUPABASE_SERVICE_ROLE_KEY: 'local-test',
      NODE_ENV: 'test',
      CORS_ORIGIN: base,
    }))
      vi.stubEnv(key, value);
    listener.on('request', createApp());
    browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || 'chrome',
      headless: true,
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if ([api, base].includes(url.origin)) return route.continue();
      if (url.origin !== auth) return route.abort();
      return route.fulfill({
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Methods': 'POST,OPTIONS,GET',
        },
        json: {
          access_token: token,
          refresh_token: 'test',
          expires_in: 3600,
          token_type: 'bearer',
          user: {
            id: user,
            email,
            app_metadata: {},
            user_metadata: {},
            aud: 'authenticated',
            created_at: now,
          },
        },
      });
    });
    const self = page.waitForResponse(
      (r) => r.url().endsWith('/members/me') && r.request().method() === 'GET',
    );
    await page.goto(base + '/leads');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password').fill('test-only-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    expect((await (await self).json()).data.map((m) => m.userId)).toEqual([user]);
    await page.getByText('Local contact', { exact: true }).waitFor();
    expect(await page.locator('body').innerText()).not.toContain('Other tenant');
    await page.getByRole('button', { name: 'Edit Local contact' }).click();
    const company = page.getByRole('dialog').getByLabel('Company');
    await company.fill('My change');
    const row = db.get('leads')[0];
    row.company = 'Concurrent edit';
    row.updated_at = new Date(Date.now() + 5000).toISOString();
    const response = page.waitForResponse((r) => r.request().method() === 'PATCH');
    await page.getByRole('button', { name: 'Save changes' }).click();
    expect((await response).status()).toBe(409);
    await page
      .getByText(/Lead changed/)
      .first()
      .waitFor();
    expect(await company.inputValue()).toBe('My change');
    expect(row.company).toBe('Concurrent edit');
  } finally {
    await browser?.close();
    await server?.close();
    listener.close();
    listener.closeAllConnections();
    vi.unstubAllEnvs();
  }
}, 40000);
