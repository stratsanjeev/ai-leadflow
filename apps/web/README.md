# AI LeadFlow web

React, TypeScript, Vite and Tailwind v4. Use Node 26 and npm from the repository root. Install dependencies with `npm ci` on a fresh checkout. Build shared contracts before starting the API and web app.

## Local setup

Copy `apps/web/.env.example` to `apps/web/.env.local`. Set these public values and restart Vite.

| Variable | Value |
| --- | --- |
| VITE_API_BASE_URL | Express origin without /api, normally http://localhost:4000 |
| VITE_SUPABASE_URL | Supabase project origin |
| VITE_SUPABASE_ANON_KEY | Publishable key or legacy public anon JWT |

Keep provider credentials, JWT signing secrets and the service-role key in the API environment only. Configure the API from its own example with CORS_ORIGIN=http://localhost:5173 and the same project. Use an environment already provisioned through migration 0015. Enable email/password authentication, allow the web origin for confirmation redirects and verify the signing configuration against the API verifier. Never weaken JWT validation to make a mismatched project work.

```sh
npm run build -w packages/shared
npm run dev:api
```

In another terminal run `npm run dev:web`. Open http://localhost:5173 and sign in or create an account. New users without memberships can create a workspace. A separate native worker is required to process deliveries. See AUTOMATION.md before starting one. Use a test environment for integration checks. SPA hosts must serve index.html for application routes.

## Implementation

- App.tsx restores Supabase Auth, verifies /api/auth/me and loads workspace memberships through Express. React Router handles protected deep links. Switching workspaces remounts the tenant query cache. Workspace startup requests only /members/me. Team and assignee controls fetch 20 members per page. Name lookups request only referenced IDs. Invitation controls remain disabled. Existing-account invitations use a locked, service-only RPC on the backend.
- api.ts handles authentication, timeouts, HTTP failures and response schemas. Workflow rows, analytics and delivery statistics must include organizationId and pass scope checks before caching. Only reads may refresh and replay once after a 401. ui.tsx contains shared layout, dialogs and action feedback.
- Dashboard.tsx combines analytics, latest leads, approvals and execution summaries. Report dates apply to lead analytics. Approval and execution counts are organization-wide.
- Leads.tsx stores search, sorting and pagination in the URL. Detail.tsx uses the API's qualificationState field and lead-filtered approvals for draft history. A running request shows local progress. Other sessions' in-flight claims are not exposed as a live feed. Lead changes include expectedUpdatedAt from the opened record. Refresh after conflicts before reapplying changes.
- Approvals.tsx loads a separate review snapshot. Edit, reject and approve submit the exact reviewVersion as expectedVersion. A stale decision requires explicit reload and another confirmation. Scheduling is a separate action. Local scheduling uses the browser timezone.
- Automations.tsx shows workflow definitions, executions, attempt history and eligible controls. Provider acceptance is not proof of final delivery. Uncertain jobs cannot be retried. Overdue work is a signal to check the worker. There is no heartbeat API.

## Verification

```sh
npm run typecheck -w apps/web
npm run lint -w apps/web
npm run test -w apps/web
npm run build -w apps/web
```

Vitest launches installed Chrome through playwright-core. Set BROWSER_CHANNEL=msedge for installed Edge. Browser tests use intercepted fixtures. The loopback suite exercises real Express and JWT validation with simulated Supabase Auth and storage. They cover protected routes, membership and workspace changes, lead workflows, review conflicts, automation restrictions and viewport checks. Verify actual Supabase sessions, PostgREST permissions, CORS, approval races and configured providers separately before production use.
