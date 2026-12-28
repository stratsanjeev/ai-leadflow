import { test, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { fixtures, uuid, org, leadId, approvalId, exec } from './fixtures';
let server: ViteDevServer,
  browser: Browser,
  base: string,
  page: Page,
  state: ReturnType<typeof fixtures>['state'];
const errors: string[] = [];
beforeAll(async () => {
  server = await createServer({
    mode: 'test',
    envDir: false,
    server: { host: '127.0.0.1', port: 0, hmr: false },
    define: {
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify('http://127.0.0.1:49000'),
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://127.0.0.1:49001'),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('sb_publishable_test'),
    },
  });
  await server.listen();
  base = server.resolvedUrls!.local[0].replace(/\/$/, '');
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
  });
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});
beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const f = fixtures();
  state = f.state;
  await f.attach(page, base);
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
});
afterEach(async (ctx) => {
  if (ctx.task.result?.state === 'fail')
    console.log(errors, (await page.locator('body').innerText()).slice(-380));
  await page.close();
  expect(errors).toEqual([]);
});
const btn = (name: string) => page.getByRole('button', { name, exact: true });
const text = (v: string) => page.getByText(v, { exact: true }).first().waitFor();
const review = '/approvals/' + approvalId;
async function login(path = '/') {
  await page.goto(base + path);
  await page.getByLabel('Email', { exact: true }).fill('reviewer@example.test');
  await page.getByLabel('Password').fill('test-only-password');
  await btn('Sign in').click();
  if (!state.noWorkspace) await page.locator('main').waitFor();
}
test('protected navigation, login failure, persisted session, dashboard, logout', async () => {
  await page.goto(base + '/leads');
  await text('Welcome back');
  expect(state.requests.filter((r) => r.path === 'auth/me')).toHaveLength(0);
  state.loginFail = true;
  await page.getByLabel('Email').fill('bad@example.test');
  await page.getByLabel('Password').fill('wrong');
  await btn('Sign in').click();
  await page.getByText(/Sign-in failed/).waitFor();
  state.loginFail = false;
  await login();
  await text('Lead Activity');
  await text('Qualified Leads');
  await page.reload();
  await text('Lead Sources');
  await page.locator('aside').getByRole('button', { name: 'Sign out' }).click();
  await text('Welcome back');
});
test('expired token clears protected content', async () => {
  await login('/leads');
  await text('Jamie Rowe');
  state.expired = true;
  await page.reload();
  await text('Welcome back');
  expect(await page.locator('main').count()).toBe(0);
});
test('server search, filters, pagination and create form validation', async () => {
  await login('/leads');
  await text('Jamie Rowe');
  await page.getByPlaceholder('Search name, email, company…').fill('Jamie');
  await btn('Search').click();
  await page.getByLabel('AI tier').selectOption('Hot');
  await btn('Next').click();
  await page.getByText(/Page 2/).waitFor();
  await expect.poll(() =>
    state.requests.some(
      (r) =>
        r.query.includes('q=Jamie') &&
        r.query.includes('aiScoreTier=Hot') &&
        r.query.includes('page=2'),
    ),
  ).toBe(true);
  await btn('Add Lead').click();
  await btn('Create lead').click();
  expect(await page.locator('dialog input:invalid').count()).toBeGreaterThan(0);
  expect(state.requests.some((r) => r.method === 'POST' && r.path === 'leads/' + org)).toBe(false);
});
test('API failure and retry', async () => {
  state.failed = true;
  await login('/leads');
  await btn('Try again').waitFor();
  state.failed = false;
  await btn('Try again').click();
  await text('Jamie Rowe');
});
test('lead details, evidence, generate and edit message', async () => {
  await login('/leads/' + leadId);
  await text('Budget set');
  await text('Discuss scope');
  await btn('Generate Follow-up').click();
  await btn('Generate draft').click();
  await btn('Edit').click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Message' }).fill('Changed draft');
  await btn('Save draft').click();
  await text('Changed draft');
  expect(state.requests.some((r) => r.method === 'PATCH' && r.body.body === 'Changed draft')).toBe(
    true,
  );
});
test.each(['stale', 'pending', 'missing'])(
  'qualification %s hides score and handles conflict',
  async (value) => {
    state.qual = value;
    state.conflict = true;
    await login('/leads/' + leadId);
    await text('AI Qualification Summary');
    expect(await page.getByText('87', { exact: true }).count()).toBe(0);
    await btn(value === 'stale' ? 'Re-analyze' : 'Qualify lead').click();
    await btn('Refresh result').waitFor();
  },
);
async function approve() {
  await btn('Approve').click();
  await page.getByRole('checkbox').check();
  await btn('Approve draft').click();
}
test('pins reviewed version, blocks stale decision until explicit reload and re-review', async () => {
  await login(review);
  await text(state.text);
  state.version = uuid(17);
  state.text = 'Revised offer';
  const reads = () =>
    state.requests.filter(
      (r) => r.path === 'approvals/' + org + '/' + approvalId && r.method === 'GET',
    ).length;
  const n = reads();
  await approve();
  await btn('Load updated review').waitFor();
  expect(reads()).toBe(n);
  expect(await btn('Approve').count()).toBe(0);
  const versions = () =>
    state.requests.filter((r) => r.path.endsWith('/approve')).map((r) => r.body.expectedVersion);
  expect(versions()).toEqual([uuid(7)]);
  await btn('Load updated review').click();
  await text('Revised offer');
  await approve();
  await btn('Revoke').waitFor();
  expect(versions()).toEqual([uuid(7), uuid(17)]);
  expect(state.requests.some((r) => r.path.endsWith('/execute'))).toBe(false);
});
test('approval failure leaves human in control', async () => {
  state.forbid = true;
  await login(review);
  await approve();
  await page
    .getByText(/no longer have permission/)
    .first()
    .waitFor();
  expect(state.status).toBe('pending');
});
test('rejects a pending draft with reason', async () => {
  await login('/approvals');
  await btn('Reject').click();
  await page.getByLabel('Review notes').fill('Check recipient');
  await btn('Reject draft').click();
  await text('rejected');
  expect(state.requests.find((r) => r.path.endsWith('/reject'))?.body.reason).toBe(
    'Check recipient',
  );
});
test.each(['pending', 'failed', 'running', 'uncertain', 'success'])(
  'execution history and action restrictions for %s',
  async (status) => {
    state.execStatus = status;
    await login('/automations/' + exec);
    await text('Attempt history');
    expect(await btn('Cancel job').count()).toBe(status === 'pending' ? 1 : 0);
    expect(await btn('Retry job').count()).toBe(status === 'failed' ? 1 : 0);
    if (status === 'failed' || status === 'pending') {
      const action = status === 'pending' ? 'cancel' : 'retry';
      await btn(action === 'cancel' ? 'Cancel job' : 'Retry job').click();
      await btn('Confirm ' + action).click();
      await text('Execution updated');
      expect(state.requests.some((r) => r.path.endsWith('/' + action))).toBe(true);
    }
    if (status === 'success') await page.getByText(/Final delivery is unverified/).waitFor();
  },
);
test('membership pages, sales permissions and organization cache isolation', async () => {
  state.extraMembers = true;
  state.role = 'Sales Representative';
  await login('/team');
  await page.getByText(/101 members/).waitFor();
  expect(state.requests.some((r) => r.query.includes('offset=20'))).toBe(false);
  await btn('Next').click();
  await page.getByText(/101 members/).waitFor();
  expect(await btn('Change role').count()).toBe(0);
  expect(state.requests.some((r) => r.query.includes('offset=20'))).toBe(true);
  await page.locator('aside').getByText('Leads', { exact: true }).click();
  await text('Jamie Rowe');
  expect(await btn('Edit Jamie Rowe').count()).toBe(0);
  state.org = uuid(22);
  await page.getByLabel('Workspace', { exact: true }).selectOption(state.org);
  await page
    .locator('main')
    .getByText(/Second tenant/)
    .first()
    .waitFor();
  expect(await page.locator('body').innerText()).not.toContain('Jamie Rowe');
});
test('creates a validated lead, adds a note and edits the lead', async () => {
  await login('/leads');
  await btn('Add Lead').click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Full name' }).fill('Jamie Rowe');
  await page.getByLabel('Email', { exact: true }).fill('jamie@example.test');
  await page.getByRole('dialog').getByRole('textbox', { name: 'Company' }).fill('Example Labs');
  await btn('Create lead').click();
  await page.getByPlaceholder('Add a private team note…').fill('Verify timing');
  await btn('Add note').click();
  await text('Note added');
  await btn('Edit lead').click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Company' }).fill('Updated Labs');
  await btn('Save changes').click();
  await text('Lead saved');
  const writes = state.requests.filter((r) => r.method !== 'GET' && r.path.startsWith('leads/'));
  expect(writes.map((r) => r.method)).toEqual(['POST', 'POST', 'PATCH']);
  expect(writes[2].body).toEqual({
    company: 'Updated Labs',
    expectedUpdatedAt: expect.any(String),
  });
  expect(writes[2].body).not.toHaveProperty('ai_score');
});
test('only explicit confirmation queues an approved message', async () => {
  state.status = 'approved';
  await login(review);
  await btn('Schedule delivery').click();
  expect(state.requests.some((r) => r.path.endsWith('/execute'))).toBe(false);
  await btn('Confirm queue submission').click();
  await text('Attempt history');
  expect(state.requests.find((r) => r.path.endsWith('/execute'))?.body.approvalId).toEqual(
    approvalId,
  );
});
test('five screens fit desktop, tablet and phone widths', async () => {
  await login();
  for (const [path, heading] of [
    ['/', 'Lead Activity'],
    ['/leads', 'Jamie Rowe'],
    ['/leads/' + leadId, 'Budget set'],
    [review, 'Review history'],
    ['/automations/' + exec, 'Attempt history'],
  ]) {
    await page.goto(base + path);
    await text(heading);
    for (const width of [1440, 1024, 768, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 900 });
      if (path === '/') {
        await page.waitForFunction(() => {
          const svg = document.querySelector<SVGSVGElement>('.chart');
          return svg && Math.abs(svg.viewBox.baseVal.width - svg.clientWidth) < 2;
        });
        expect(
          await page
            .locator('.chart text')
            .first()
            .evaluate((el) => el.getBoundingClientRect().height),
        ).toBeGreaterThanOrEqual(12);
      }
      if (process.env.WEB_PREVIEWS && (width === 1440 || width === 390)) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path:
            process.env.WEB_PREVIEWS + '/' + heading.replaceAll(' ', '-') + '-' + width + '.png',
        });
      }
      if (path === '/leads' && width === 390)
        expect(
          await page.getByText('Jamie Rowe', { exact: true }).evaluate((el) => el.clientHeight),
        ).toBeLessThan(45);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        path + ' at ' + width,
      ).toBeLessThanOrEqual(width);
    }
  }
});

test.each(['list', 'related', 'tenant'])(
  'blocks mismatched %s responses before rendering',
  async (mixed) => {
    state.mixed = mixed;
    await login(mixed === 'list' ? '/leads' : review);
    await page
      .getByText(/Unexpected API response/)
      .first()
      .waitFor();
    expect(await page.locator('body').innerText()).not.toMatch(
      /Foreign lead|Jamie Rowe|Please review this message/,
    );
    expect(await btn('Approve').count()).toBe(0);
  },
);
test.each(['Edit', 'Reject'])('stale %s requires re-review', async (action) => {
  await login(review);
  await btn(action).click();
  state.version = uuid(44);
  if (action === 'Edit')
    await page.getByRole('dialog').getByRole('textbox', { name: 'Message' }).fill('Another edit');
  await btn(action === 'Edit' ? 'Save draft' : 'Reject draft').click();
  await btn('Load updated review').waitFor();
  expect(state.status).toBe('pending');
  expect(state.text).toBe('Please review this message');
  expect(
    state.requests.find((r) => r.method === 'PATCH' || r.path.endsWith('/reject'))?.body
      .expectedVersion,
  ).toBe(uuid(7));
});
test('switch discards pending reads and nested approval names', async () => {
  let release!: () => void;
  state.delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  await login('/');
  try {
    await page
      .getByText(/Jamie Rowe/)
      .first()
      .waitFor();
    await page.getByLabel('Workspace', { exact: true }).selectOption(uuid(22));
    await page
      .getByText(/Second tenant/)
      .first()
      .waitFor();
  } finally {
    release();
  }
  await page.getByRole('table', { name: 'Recent leads' }).getByText('Second tenant').waitFor();
  expect(await page.locator('body').innerText()).not.toContain('Jamie Rowe');
  expect(state.requests.filter((r) => r.path.endsWith('/members'))).toHaveLength(0);
});
test('revocation removes scheduling controls', async () => {
  state.status = 'approved';
  await login(review);
  await btn('Revoke').click();
  await btn('Revoke approval').click();
  await text('revoked');
  expect(await btn('Schedule delivery').count()).toBe(0);
});
test('scheduled submission preserves the local instant', async () => {
  state.status = 'approved';
  await login(review);
  await btn('Schedule delivery').click();
  const local = '2030-03-15T12:30';
  await page.locator('[name=at]').fill(local);
  await btn('Confirm queue submission').click();
  await text('Attempt history');
  const request = state.requests.find((r) => r.path.endsWith('/execute'))!.body;
  expect(Date.parse(String(request.scheduledAt))).toEqual(
    await page.evaluate((v) => new Date(v).getTime(), local),
  );
  expect(request.timeZone).toEqual(
    await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
});
test('keyboard closes the draft dialog and returns focus', async () => {
  await login(review);
  await btn('Edit').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  expect(await btn('Edit').evaluate((el) => el === document.activeElement)).toBe(true);
});

test('sign up without session requires confirmation', async () => {
  await page.goto(base);
  await btn('Create an account').click();
  await page.getByLabel('Email', { exact: true }).fill('reviewer@example.test');
  await page.getByLabel('Password').fill('Passphrase-12345');
  await btn('Create account').click();
  await page.getByText(/Check your inbox/).waitFor();
  expect(state.requests.some((r) => r.path === 'orgs')).toBe(false);
});
test('first workspace opens after creation', async () => {
  state.noWorkspace = true;
  await login();
  await page.getByLabel('Organization name').fill('Northstar');
  await page.getByLabel('Workspace slug').fill('northstar');
  await btn('Create workspace').click();
  await text('Lead Activity');
  expect(state.requests.filter((r) => r.path === 'orgs' && r.method === 'POST')).toHaveLength(1);
});
test('regeneration opens a separate pending review', async () => {
  await login(review);
  await btn('Regenerate').click();
  await btn('Generate draft').click();
  await page.waitForURL('**/approvals/' + uuid(70));
  await btn('Approve').waitFor();
  expect(state.requests.some((r) => r.path.endsWith('/execute'))).toBe(false);
});
test('permanent failure cannot be retried', async () => {
  state.execStatus = 'failed';
  state.retryable = false;
  await login('/automations/' + exec);
  await text('Attempt history');
  expect(await btn('Retry job').count()).toBe(0);
});
test('uncertain outcome requires reconciliation evidence', async () => {
  state.execStatus = 'uncertain';
  await login('/automations/' + exec);
  await btn('Reconcile').click();
  await btn('Confirm reconcile').click();
  expect(state.requests.some((r) => r.path.endsWith('/reconcile'))).toBe(false);
  await page.getByLabel('Provider finding').selectOption('accepted');
  await page.getByLabel('Non-sensitive evidence reference').fill('receipt-123');
  await btn('Confirm reconcile').click();
  await text('Execution updated');
  expect(state.requests.filter((r) => r.path.endsWith('/reconcile'))).toHaveLength(1);
  expect(state.requests.some((r) => r.path.endsWith('/retry'))).toBe(false);
});

test('workflow details can be collapsed and reopened from the table', async () => {
  await login('/automations');
  const trigger = page.getByRole('table', { name: 'Workflows' }).getByRole('button');
  await btn('Close details').click();
  expect(await trigger.getAttribute('aria-expanded')).toBe('false');
  await trigger.click();
  await btn('Close details').waitFor();
  expect(await trigger.getAttribute('aria-expanded')).toBe('true');
});
test('assignee selection survives member page changes', async () => {
  state.extraMembers = true;
  await login('/leads');
  await btn('Add Lead').click();
  const select = page.getByRole('combobox', { name: 'Assigned to', exact: true });
  await select.selectOption(uuid(300));
  await btn('More members').click();
  await select.locator('option[value="' + uuid(320) + '"]').waitFor({ state: 'attached' });
  expect(await select.inputValue()).toBe(uuid(300));
});

test('workflow mismatch is rejected before rendering', async () => {
  state.mixed = 'workflow';
  await login('/automations');
  await page
    .getByText(/Unexpected API response/)
    .first()
    .waitFor();
  expect(await page.getByRole('table', { name: 'Workflows' }).count()).toBe(0);
});
test('delayed workflow response stays out of the next workspace', async () => {
  let release!: () => void;
  state.delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested = page.waitForRequest(
    (r) => r.url().endsWith('/' + org + '/workflows') && r.method() === 'GET',
  );
  try {
    await login('/automations');
    await requested;
    await page.getByLabel('Workspace', { exact: true }).selectOption(uuid(22));
    await page
      .getByText(/Second tenant/)
      .first()
      .waitFor();
    await page.locator('aside').getByText('Automations', { exact: true }).click();
    await page.getByRole('table', { name: 'Workflows' }).getByText('Second workflow').waitFor();
  } finally {
    release();
  }
  const table = page.getByRole('table', { name: 'Workflows' });
  expect(await table.getByRole('button').innerText()).toContain('Second workflow');
});
