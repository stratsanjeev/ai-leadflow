# AI LeadFlow — Comprehensive Project Development Plan

**Version:** 1.0  
**Based On:** [prd.md](./prd.md) (PRD v1.0) & [design-preference/](./design-preference/) (Official UI/UX Source of Truth)  
**Product Type:** Multi-tenant B2B SaaS — AI-powered CRM and Sales Automation  

---

## 1. Project Overview

### 1.1 Product Vision and Objectives
AI LeadFlow is an intelligent sales assistant and multi-tenant CRM platform that helps businesses manage their entire lead journey—from initial enquiry capture to successful conversion.

**Primary Objectives:**
1. Centralize leads from multiple sources (manual entry and website forms) into isolated organization workspaces.
2. Automate lead qualification, intent analysis, and scoring using AI.
3. Prioritize leads (`Hot`, `Warm`, `Cold`) based on their potential.
4. Generate personalized follow-up messages tailored to the enquiry, business context, and tone.
5. Maintain strict human-in-the-loop control over all external communications via an approval queue.
6. Deliver approved follow-ups through the native engine and record each outcome.
7. Provide actionable pipeline and conversion analytics.

### 1.2 Problem AI LeadFlow Solves
Businesses receiving enquiries across websites, contact forms, and other channels face recurring operational failures when managing leads manually:
- Leads get lost or forgotten.
- High-quality prospects are difficult to identify quickly.
- Follow-ups are delayed or inconsistent.
- Teams spend excessive time organizing enquiries.
- Leadership lacks visibility into pipeline health and conversion rates.
- Generic follow-up templates yield poor prospect engagement.

AI LeadFlow solves these problems through centralized lead management, structured AI qualification with transparent reasoning, and human-approved workflow automation.

### 1.3 Target Users and User Roles
**Primary Users & Roles (per PRD Section 4 & Section 6.1):**
- **Owner (`Owner`):** Business owner who monitors incoming leads, tracks sales performance, reviews AI recommendations, manages organization billing/lifecycle, and configures business automation.
- **Admin (`Admin`):** Organization administrator who manages team members, assigns roles and permissions, configures organization settings, and manages integrations and automation settings.
- **Sales Representative (`Sales Representative`):** Manages assigned leads, reviews lead details and AI qualification summaries, edits/approves/rejects generated follow-up messages (where authorized), and tracks follow-up activities.

---

## 2. MVP Scope

### 2.1 Core Features and Functionality (In Scope)
Based on PRD Section 12 (*MVP Scope*), the first production-oriented release includes:
- **Authentication & Multi-Tenancy:** User registration, login, profile management, organization creation, team member invitations, role-based access (`Owner`, `Admin`, `Sales Representative`), organization switching, and strict tenant data isolation.
- **Lead Management:** Manual lead creation, website form lead capture (webhook/API), centralized leads table with search, filtering, pagination, editing, archiving/deleting, representative assignment, internal notes, and per-lead activity history.
- **AI Lead Qualification:** Asynchronous analysis of enquiry content returning customer intent, category, AI score (`80–100` Hot, `50–79` Warm, `0–49` Cold), qualification summary, and reasoning/score breakdown—clearly distinguished from verified customer data.
- **AI Message Generation:** Personalized follow-up drafts (Initial response, Follow-up, Appointment enquiry, Service information, Re-engagement) with user controls to edit, regenerate, approve, or reject.
- **Human Approval Queue:** Mandatory human review gate before any external message is sent; rejected or unapproved drafts are strictly blocked from execution.
- **Native automation:** Handle lead intake events, AI qualification, internal notifications, approval tasks, approved email delivery and execution history.
- **Dashboard & Analytics:** KPI metrics (Total, New, Hot/Warm/Cold, Converted, Conversion rate, Pending approvals), lead activity chart, source/status distribution, recent activities, and date-range filtering.

### 2.2 Features Explicitly Excluded from MVP
Per PRD Section 13 (*Features Outside Initial MVP*), the following are postponed:
- Advanced subscription billing.
- Mobile applications.
- WhatsApp Business integration.
- Social media inbox management.
- Advanced sales forecasting.
- Custom AI model training.
- Advanced workflow builder.
- White-label functionality.
- Complex enterprise reporting.

### 2.3 Clear MVP Boundaries
- **Outbound Channel Boundary:** Initial release supports website form capture and **one** reliable outbound messaging channel (email).
- **Automation boundary:** AI LeadFlow owns the queue, scheduler, workers and retries. Express authorizes requests and PostgreSQL enforces tenant and approval constraints.
- **Approval boundary:** Every external send requires current human approval.
- **Visual Boundary:** Frontend implementation adheres strictly to the Linear/Attio-inspired design tokens, 240px sidebar + 56px header shell, and five canonical screen layouts in `design-preference/`.

---

## 3. Technology Stack

| Layer | Technology | Role in Architecture |
|---|---|---|
| **Frontend** | React, TypeScript, Vite, Tailwind CSS | SPA client implementing `design-preference/` tokens (`Inter`, `Source Code Pro`, `Material Symbols Outlined`, `#F8F9FB` canvas, `#4263EB` primary). |
| **Backend** | Node.js, Express, TypeScript | REST API, validation, authorization, AI orchestration and job submission. |
| **Database** | Supabase PostgreSQL | Multi-tenant relational storage for organizations, memberships, leads, qualifications, messages, approvals, activities, and workflow logs. |
| **Authentication** | Supabase Auth | JWT-based user registration, login, session management, and password/email flows. |
| **Authorization** | PostgreSQL Row Level Security (RLS) + Express RBAC Middleware | Database-level tenant isolation (`organization_id`) paired with API-level role checks (`Owner`, `Admin`, `Sales Representative`). |
| **AI** | LLM Provider Abstraction (TypeScript interface) | Provider-agnostic service supporting multiple LLM providers (e.g., Gemini, OpenAI, Anthropic) for structured JSON qualification and message drafting. |
| **Automation** | Node.js and Supabase PostgreSQL | Durable jobs, scheduling, provider delivery, retries and monitoring. |
| **Deployment** | Vercel (Frontend) & Render (Backend) | Managed hosting with environment-based configuration and GitHub CI/CD. |

---

## 4. System Modules

1. **Authentication & Organization Management**
   - Supabase Auth integration, organization onboarding, member invitations, role assignment (`Owner`, `Admin`, `Sales Representative`), and active organization context switching.
2. **Lead Management**
   - CRUD APIs, paginated/filterable leads list, website form intake endpoint with idempotency/deduplication, representative assignment, internal notes, and immutable activity timeline.
3. **AI Lead Qualification & Scoring**
   - Async job/workflow trigger on lead creation or manual re-analyze; LLM abstraction returning structured `score` (0–100), `tier` (`Hot`/`Warm`/`Cold`), `intent`, `summary`, and `reasoning` factors.
4. **AI Follow-Up Generation**
   - Context-aware draft generation using enquiry text, organization/business profile, product/service interest, qualification results, interaction history, and configured tone.
5. **Human Approval System**
   - Human reviewers approve or reject drafts. Only approved messages are eligible for delivery. Failed attempts remain distinct from approval decisions.
6. **Native Automation Management**
   - Authorized users schedule approved follow-ups and inspect job status, attempts and provider outcomes. Workers execute jobs outside HTTP requests.
7. **Dashboard & Analytics**
   - Aggregated SQL queries/views scoped to `organization_id` and date range for KPI cards, daily inbound vs. qualified time-series, lead source breakdown, and pipeline status counts.
8. **Integration Management**
   - Organization-scoped website form settings, AI provider selection and messaging provider configuration. Keep credentials server-side.

---

## 5. Development Roadmap

Phases 1–4 have backend implementations and test suites. Live Supabase Auth and PostgREST verification remains open. Phase 5 has a native delivery engine pending live integration checks. Phase 6 includes the React frontend and backend integration. See apps/web/README.md for local verification and remaining live checks. Phase 7 has not started. Historical test results do not verify the proposed engine.

### Phase 1: Foundation, Repository & Database Schema
- **Objectives:** Establish monorepo/workspace structure, database schema, RLS policies, and local development tooling.
- **Tasks:**
  - Initialize `frontend/` (Vite + React + TypeScript + Tailwind CSS) and `backend/` (Node.js + Express + TypeScript) project scaffolding.
  - Configure Tailwind theme in `frontend/` using exact color, typography, spacing, border-radius, and motion tokens from `design-preference/ai_leadflow_design_system.md`.
  - Design and author initial Supabase PostgreSQL migrations: `organizations`, `organization_members`, `leads`, `lead_qualifications`, `follow_up_messages`, `approval_queue`, `lead_activities`, `automation_workflows`, `automation_executions`, `integration_configs`.
  - Implement PostgreSQL Row Level Security (RLS) policies enforcing `organization_id` isolation across all tenant tables.
  - Configure ESLint, Prettier, TypeScript strict mode, and shared environment variable schemas.
- **Expected Deliverables:** Working repo structure, applied Supabase schema with RLS enabled, and verified Tailwind design token configuration.
- **Dependencies:** Supabase project provisioned; architectural decisions resolved (see Section 9).
- **Completion Criteria:** Migrations apply cleanly; RLS tests confirm cross-tenant queries return zero rows; frontend and backend build with zero TypeScript errors.

### Phase 2: Authentication, Multi-Tenancy & Core Backend API
- **Objectives:** Implement secure authentication, organization management, and RBAC middleware.
- **Tasks:**
  - Integrate Supabase Auth on backend (JWT verification middleware) and frontend (auth context/session handling).
  - Build `/api/orgs` endpoints: create organization, list user organizations, switch context, invite members, update member roles (`Owner`, `Admin`, `Sales Representative`).
  - Implement server-side input validation (e.g., Zod) and standardized error handling.
  - Ensure `SUPABASE_SERVICE_ROLE_KEY` is strictly isolated to backend services and never exposed to the frontend.
- **Expected Deliverables:** Auth & Organization REST endpoints, RBAC middleware, and tenant-scoped request context.
- **Dependencies:** Phase 1.
- **Completion Criteria:** Users can register, log in, create an organization, invite a member, and receive `403 Forbidden` when attempting unauthorized role actions or accessing another org's resources.

### Phase 3: Lead Management & Website Intake API
- **Objectives:** Deliver full Lead CRUD, website form capture, filtering, and activity logging.
- **Tasks:**
  - Build `/api/leads` endpoints: paginated list (search, status, source, owner, date filters), create, get by ID (with qualification & activity history), update, archive/delete, assign representative, and add internal notes.
  - Validate website enquiries at `/api/public/leads` and enforce duplicate protection and rate limits. The in-memory limiter assumes a single API instance.
  - Implement automatic `lead_activities` recording for all lead lifecycle transitions (`New`, `Qualified`, `Contacted`, `Follow-up`, `Converted`, `Lost`).
- **Expected Deliverables:** Complete Lead Management API and website form ingestion endpoint.
- **Dependencies:** Phase 2.
- **Completion Criteria:** Manual and webhook-submitted leads persist with `organization_id`, deduplication prevents duplicate records on retries, and activity history logs every change.

### Phase 4: AI Qualification, Message Generation & Human Approval Engine
- **Objectives:** Build the LLM abstraction layer, async qualification pipeline, message drafting, and approval state machine.
- **Tasks:**
  - Implement `LLMProvider` interface and initial concrete provider adapter(s) with structured output parsing, timeouts, and fallback/error handling.
  - Implement async AI Lead Qualification service: analyzes enquiry, generates score (0–100), category (`Hot`/`Warm`/`Cold`), intent, summary, and score breakdown; logs failure safely without corrupting lead records.
  - Implement AI Message Generation service supporting all 5 PRD message types (`Initial response`, `Follow-up`, `Appointment enquiry`, `Service information`, `Re-engagement`) and regeneration.
  - Support review, editing, approval and rejection through `/api/approvals`. Approval permits a separate authorized execution request.
- **Expected Deliverables:** Provider-agnostic AI service, qualification & drafting endpoints, and Human Approval Queue API.
- **Dependencies:** Phase 3.
- **Completion Criteria:** Leads are scored asynchronously, drafts enter `pending` approval state, rejected drafts cannot be sent, and AI failures leave lead records intact with logged error states.

### Phase 5: Native Automation Engine and Analytics

**Implemented for review.** The API queues approved follow-ups in PostgreSQL. An independent Node.js worker claims due jobs and submits them through email or WhatsApp adapters. Live Supabase Auth, PostgREST and provider verification remain open. See [local setup and operations](./AUTOMATION.md).

- Migration 0010 validates tenant relationships, binds approval to the displayed review version and enforces 30-day expiry. Each worker serves one configured organization. Admins and owners may revoke before final authorization and record one evidence-backed reconciliation per uncertain job.
- Migration 0009 extends automation_executions in place. Each native row holds one logical job and a bounded attempt history. Existing execution IDs and analytics remain intact. Older unsigned targets cannot be dispatched.
- New drafts store a channel and recipient. Human approval binds both to the message and tenant. The worker rechecks current permissions, content and destination before each send.
- The API accepts an absolute timestamp with an explicit offset and an optional IANA time zone. PostgreSQL resolves due times independently of the host clock zone. Claims use SKIP LOCKED, expiring leases and one-use tokens.
- Automatic retry is limited to three attempts with exponential backoff and jitter. An operator can authorize eligible retries up to five total attempts. Ambiguous delivery requires reconciliation.
- The original execution callback is disabled. Trusted worker transactions commit provider results, attempt history, activity and approval changes. The existing analytics overview remains organization scoped.

**Release gate** — Verify live authentication, restricted database access, controlled approved delivery, and execution history against configured providers before production. No frontend work belongs to this phase.

### Phase 6: Frontend Implementation and Integration

Build reusable React components from the five Stitch references. Integrate Supabase Auth, protected routes, organization switching, role-aware controls, lead CRUD, real AI qualification and drafting, editing, rejection, approval, native job monitoring and analytics. Cover loading, empty, success and error states. Keep AI keys on the server.
- **Objectives:** Build the reusable React component library and implement all five official Stitch screens faithfully.
- **Tasks:**
  - Build shared `AppShell` (`240px` collapsible sidebar with org switcher + `56px` sticky header with breadcrumb, `⌘K` search, notifications, user menu) matching `design-preference/`.
  - Build reusable UI primitives (`Button`, `Badge`, `Card`, `Input`, `Select`, `Table`, `Tabs`, `Modal`) matching `ai_leadflow_design_system.md`.
  - Implement **Overview Dashboard** (`overview_dashboard/code.html`): 4 KPI cards, SVG Lead Activity chart, Lead Sources & Pipeline Overview, Recent Leads table, Pending Approvals, and Recent Automation Activity.
  - Implement **Leads Management** (`leads_management/code.html`): Action header, filter toolbar, selectable table with AI Score pills, bulk actions, pagination, and Add/Edit Lead modal.
  - Implement **Lead Details** (`lead_details/code.html`): Contextual back header, Lead Identity Banner, Contact/Enquiry/Notes column, AI Qualification Summary & Score Breakdown, and Activity Timeline.
  - Implement **Approval Center** (`approval_center/code.html`): Status tabs, 5/7 split-panel queue list + message editor with Regenerate, Edit, Reject, and Approve & Send actions.
  - Implement **Automation Management** (`automation_management/code.html`): 4 KPI cards, workflows table, Workflow Details steps, and Execution History list.
  - Implement minimal Auth (Sign In / Sign Up / Create Org) and Settings/Team/Integrations views using the exact same design system tokens so all MVP flows are usable end-to-end.
- **Expected Deliverables:** Complete React frontend connected to all backend APIs.
- **Dependencies:** Phases 2–5.
- **Completion Criteria:** All 5 core screens match `design-preference/` layout, colors, typography, and spacing; all interactive workflows (intake → qualification → approval → execution → analytics) work end-to-end.

### Phase 7: End-to-End Testing, Security Hardening & Production Deployment
- **Objectives:** Verify functional correctness, multi-tenant security, reliability, and deploy to Vercel and Render.
- **Tasks:**
  - Execute full test suite (unit, API, integration, E2E, and cross-tenant isolation tests).
  - Audit frontend bundle to confirm zero exposure of service-role keys or secrets.
  - Verify live Auth, PostgREST, tenant isolation, AI and configured messaging adapters in staging. Block production until critical integration and recovery tests pass.
  - After release, smoke-test intake → qualification → human approval → authorized job → email to an approved test recipient → history and analytics.
- **Expected Deliverables:** Passing test reports, production deployment URLs, and verified live MVP.
- **Dependencies:** Phase 6.
- **Completion Criteria:** All 12 PRD Section 15 *Acceptance Criteria* pass in production.

---

## 6. Testing Strategy

1. **Unit Testing**
   - **Scope:** AI score tier mapping (`Hot`/`Warm`/`Cold`), approval state machine transitions, input validation schemas, LLM response parsers, and frontend utility/formatting helpers (`tabular-nums` formatters, date ranges).
   - **Tooling:** Vitest / Jest.
2. **API Testing**
   - **Scope:** All Express endpoints (`/api/orgs`, `/api/leads`, `/api/approvals`, `/api/automations`, `/api/analytics`, `/api/public`) verifying HTTP status codes, payload validation, pagination, and error responses.
   - **Tooling:** Supertest against a test PostgreSQL/Supabase instance.
3. **Integration Testing**
   - Exercise Express, real PostgreSQL and a worker with controlled providers. Test duplicate intake, AI failures, concurrent enqueue and claim, lease expiry before and after send, stale approval, retry limits, DST boundaries and idempotent results.
4. **End-to-End (E2E) Testing**
   - **Scope:** Critical browser flows (Register/Login → Create Org → Capture Lead → View AI Qualification → Edit & Approve Message → Verify Execution & Dashboard KPIs).
   - **Tooling:** Playwright.
5. **Security & Multi-Tenant Isolation Testing**
   - **Scope:** Automated tests verifying that a user in Organization A cannot read, update, delete, qualify, or approve leads/workflows belonging to Organization B—tested at both the Express API layer and directly against PostgreSQL RLS policies. Verify role restrictions (`Sales Representative` vs. `Admin`/`Owner`).

---

## 7. Deployment Strategy

### 7.1 Development Environment
- Local `frontend/` Vite dev server and `backend/` Express server (`tsx` / `nodemon`).
- Local or dedicated development Supabase project with CLI-managed SQL migrations.
- Run the API and a separate Node.js worker locally against development Supabase. Use a test adapter by default. Jobs wait when the worker is stopped.

### 7.2 Production Infrastructure
- **Frontend:** Vercel (auto-deploy from `main` branch, static/SPA build via `vite build`).
- **Backend:** Render Web Service (Node.js/Express build and start).
- **Database & Auth:** Supabase Cloud (PostgreSQL + Supabase Auth).
- **Automation:** Use existing Node.js hosting and Supabase with no paid queue or scheduler. Continuous execution requires an always-running worker. Sleeping hosting delays jobs until restart. Monitor queue age and worker heartbeat.

### 7.3 Environment Variables & Secrets
- **Frontend (Vercel — public only):** `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
- **Backend (Render):** `PORT`, `NODE_ENV`, `CORS_ORIGIN`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `AI_PROVIDER`, `AI_API_KEY`.
- **Worker:** Inject restricted database access and configured provider secrets at runtime. Never expose credentials to the browser, job payloads or logs.

### 7.4 Database Deployment & Migrations
- All schema changes and RLS policies are version-controlled as sequential SQL migrations and applied via Supabase CLI (`supabase db push` / CI pipeline) prior to backend deployment.

### 7.5 Application Deployment
1. Apply database migrations to production Supabase.
2. Deploy backend to Render and verify `/health` endpoint.
3. Deploy frontend to Vercel pointing to the Render API URL.
4. Verify old dispatch is disabled and outstanding sends are reconciled. Start the worker and verify heartbeat, queue lag and a controlled approved delivery.

---

## 8. Technical Risks & Mitigations

| Risk Category | Specific Risk | Mitigation Strategy |
|---|---|---|
| **Security & Tenant Isolation** | Cross-organization data leakage or accidental exposure of `SUPABASE_SERVICE_ROLE_KEY` in frontend code. | Enforce PostgreSQL RLS on all tables, derive `organization_id` from verified membership on the server, run automated cross-tenant tests, and keep service-role keys strictly in Render backend env vars. |
| **AI Provider Failures** | LLM API timeouts, rate limits, or malformed JSON responses corrupting lead creation. | Execute AI qualification asynchronously decoupled from lead persistence; enforce strict schema validation with retries and graceful degradation (lead saved with `qualification_status: failed` for manual retry). |
| **Duplicate delivery** | Timeout after provider acceptance | Reuse a stable delivery key and reconcile ambiguous attempts before retrying. |
| **Data consistency** | A worker crashes or reports late | Fence updates with claim tokens and atomically record results and approval transitions. |
| **Scalability** | Growing queue or slow analytics | Index due jobs, bound concurrency, paginate history and monitor query latency. |

---

## 9. Inconsistencies & Missing Decisions (PRD vs. `design-preference/`)

Before implementation begins, the following discrepancies and open decisions between `prd.md` and `design-preference/` should be clarified:

1. **Missing UI Screens for Sidebar Navigation Items:**
   - The Stitch sidebar includes **Pipeline**, **Contacts**, **Analytics**, **Team Members**, **Integrations**, **Settings**, and **Help & Support**, plus Authentication/Org Onboarding flows—none of which have HTML designs in `design-preference/`.
   - *Decision needed:* Which of these routes should be implemented in MVP using the existing design tokens (e.g., Auth, Team Members, Integrations, Settings) vs. marked as coming soon / omitted from the MVP sidebar?
2. **Lead Lifecycle Status Values:**
   - `prd.md` Section 7 defines: `New`, `Qualified`, `Contacted`, `Follow-up`, `Converted`, `Lost`.
   - `design-preference/` displays: `Qualified`, `Awaiting Approval`, `In Review`, `Nurture` (Leads table) and `New`, `AI Qualifying`, `Qualified`, `Proposal Sent` (Overview Pipeline widget).
   - *Decision needed:* Confirm the exact canonical status enum for the database and UI.
3. **Lead Fields & AI Score Breakdown:**
   - `prd.md` Section 6.2 includes `Interested service or product` and `Priority`, which are not shown in the Stitch Leads table or Lead Details card. Conversely, `lead_details/code.html` includes `Company Size`, job title, `Score Breakdown` (4 sub-scores), and `Recommended Next Action`, which are not in `prd.md`.
   - *Decision needed:* Confirm whether to include all unioned fields in the PostgreSQL `leads` / `lead_qualifications` schema.
4. **CSV Import/Export & Bulk Actions:**
   - `leads_management/code.html` includes `Import`, `Export`, and bulk `Re-qualify` / `Assign` buttons; `overview_dashboard/code.html` includes `Export`. These are not mentioned in `prd.md`.
   - *Decision needed:* Confirm whether Import/Export and bulk actions are in MVP scope or deferred.
5. **"Create Automation" Button vs. Postponed Workflow Builder:**
   - `automation_management/code.html` shows a `Create Automation` primary button, while `prd.md` Section 13 explicitly postpones the "Advanced workflow builder".
   - *Decision needed:* Offer native scheduling presets or defer this button until the builder is available.
6. **Primary LLM & Outbound Email Providers:**
   - `prd.md` specifies an LLM abstraction and one outbound messaging channel; `automation_management/code.html` references `Google Gemini` and `SMTP timeout`.
   - *Decision needed:* Confirm the AI model and email provider. Verify provider idempotency and result lookup before enabling automatic retries.
7. **Sales Representative Approval Permissions:**
   - `prd.md` Section 6.5 states "Authorized user reviews the content" and Section 4.2 lists Sales Representatives managing assigned leads.
   - *Decision needed:* Confirm whether `Sales Representative` can approve/send messages for their own assigned leads, or only `Owner` / `Admin` can approve.
8. **Global Search (`⌘K`) & Notification Center:**
   - Present in the Stitch sticky header, but not specified in `prd.md`.
   - *Decision needed:* Confirm whether `⌘K` global search and in-app notifications are functional in MVP or wired in a later phase.
