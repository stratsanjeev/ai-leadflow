# AI LeadFlow — Phase 6 frontend implementation plan

**Phase 6 implemented locally.** See apps/web/README.md for setup and integration constraints. The design decisions and original planning notes below remain a reference. Live Supabase, provider and deployment verification remain open.

## 1. Current state and architecture

- `apps/web` declares React/React DOM 19.3, TypeScript 7, Vite 8, Tailwind 4 and its Vite plugin. Strict app config uses bundler resolution, JSX and no emit. The Node config uses NodeNext. Both vite.config.ts and generated JS exist. Keep them consistent and verify which Vite loads.
- The Vite entry now mounts the authenticated application. React Router handles protected routes and TanStack Query caches API results per workspace. Phase 6.1 closes F1 at the API and database boundary in migration 0015. Team invitation controls remain disabled.
- Preserve `src/index.css`. It already imports Tailwind, Inter and Source Code Pro and defines matching semantic colors and typography. Inspect font weights at render time. Remove starter styles/assets only during approved implementation.
- `packages/shared/src/index.ts` exports constants and Zod contracts for orgs, leads, AI and automation. Build shared before web. Express mounts the routers in `apps/api/src/app.ts`. Services use privileged Supabase access. All application data must travel through Express. The browser may use Supabase Auth only. PostgreSQL holds jobs and the independent tenant worker performs delivery.
- Evidence here comes from source inspection, local API tests and isolated PostgreSQL verification. No live account, provider, browser or production database was used.

## 2. Visual implementation

Use `design-preference/ai_leadflow_design_system.md` and each directory’s `code.html` below. Rebuild in React using real application state. Keep reference files immutable. Do not paste HTML, sample records, scripts or hard-coded dimensions into pages.

**Shared frame.** Target 1440 × 900 desktop. Use a 240 px white sidebar with brand, organization switcher, grouped navigation and current user. Use a sticky 56 px header with breadcrumb, lead search (Ctrl/Cmd+K), pending-review indicator and account menu. Collapse to a focus-managed drawer below 1024 px. Use 24 px workspace padding, 16–24 px gutters and a 4/8 px spacing grid. Ignore fixed Stitch artboard widths/heights. Keep long tables scrollable within the panel, stack grids and keep selected detail reachable with Back on narrow screens.

**Tokens.** Canvas #F8F9FB, white surfaces, 1 px #E8EAF0 borders, 8 px cards, 4–6 px controls. Inter 24/32, 20/28 and 16 px semibold headings, 13–14 px body and 12–13 px labels. Use tabular numerals and 12 px Source Code Pro for identifiers. Ink #17191F, accessible secondary text #585F6B, #777E8B for suitable metadata, primary #4263EB. Pair semantic tints (#16A36A, #E5A000, #DC5252) with text/icons. Use restrained elevation, 100–150 ms ease-out transitions and reduced-motion overrides. Match outlined symbols with an accessible local icon set. No gradients or chatbot presentation.

| Reference | React composition and behavior |
|---|---|
| overview_dashboard | Greeting, date range, four KPI cards (1/2/4 columns), 8/4 activity SVG and sources, pipeline stages, 7/5 recent leads and review queue, recent executions. Give charts accessible summaries. Link reviews and runs to selected records. Show comparison only with a comparable prior query. |
| leads_management | Heading and Add Lead, compact search, status/source/owner/date filters, selectable table, numeric score badges, owner and date, row menu, previous/next pages. Add sort headers, tier and archive filters. Use a labeled create/edit dialog, inline validation and explicit destructive confirmation. Scope selection to visible results. |
| lead_details | Back breadcrumb, identity and score banner, edit menu and Generate Follow-up. Stack 5/7 columns with contact/company, original enquiry and notes beside AI summary, intent, reasoning, actual signals, concerns, next action, re-analysis and timeline. Omit unsupported job titles, company size and invented score contributions. |
| approval_center | Status tabs, paged 5/7 queue and selected review editor, channel/recipient, qualification context, subject/body, reviewer/history, edit, regenerate, reject, approve and separate scheduling. Use a rejection dialog and read-only approved view. Mobile opens detail as its own route. Never infer an assigned reviewer from the current user. |
| automation_management | Four cards for workflow count, active definitions, accepted and failed runs. Workflow table and 6/6 detail/history panels with status filter, attempt timeline, provider reference, next retry, duration, cancellation, retry and reconciliation dialogs. Replace legacy platform steps with verified native stages. Label static explanations as guidance, never live step progress. |

No standalone modal references were found in the five screens. Derive dialogs from the same field, card and action tokens. Return focus on close, support Escape, announce errors and preserve unsaved edits.

## 3. Proposed application structure and routes

| Location under apps/web/src | Responsibility |
|---|---|
| app/ | Router, providers, auth and membership guards, route error boundaries and shell |
| lib/ | Auth client, configuration, typed fetch, runtime response parsing, query keys, date and number helpers |
| components/ui/ | Button, IconButton, Badge, Card, Input, Select, Textarea, Tabs, DataTable, Pagination, Dialog, Drawer, Menu, Toast, Skeleton, EmptyState and ErrorState |
| components/layout/ | Sidebar, Header, OrgSwitcher, Breadcrumbs, Search and UserMenu |
| features/ | auth, organizations, dashboard, leads, qualifications, approvals, automations and settings. Each owns API adapters, hooks, forms, tests and screen components. |
| features shared across pages | Reuse LeadIdentity, ScoreBadge, QualificationPanel, DraftEditor, ReviewSummary, ActivityTimeline and ExecutionStatus. Keep business permissions in named helpers with server enforcement. |

Proposed browser routes, separate from HTTP API paths:

- Public `/login`, `/signup`, `/auth/callback` for confirmation/session resolution. Protected `/organizations` and `/organizations/new`. Root restores a validated last workspace or opens selection.
- Under `/o/:orgId` use `overview`, `leads`, `leads/:leadId`, `approvals`, `approvals/:approvalId`, `automations`, `automations/:executionId`, `team`, `settings` and `integrations`. Support deep links, 403, 404 and safe relative return paths. Keep lead editor and scheduling in dialogs. Persist non-sensitive page, filter, sort and selected workflow state in the URL. Keep free-text search, drafts and recipients out of URLs and telemetry.
- Settings shows account and workspace details. Integrations explains intake and supported channels without showing secrets or asserting connectivity. Keep Pipeline as an overview section. Omit unsupported Contacts, separate Analytics, notification inbox and workflow-builder links. Keep product navigation groups without dead controls.
- Proposed additions only after approval: React Router, Supabase JS for Auth and TanStack Query for scoped caching, cancellation and polling. Use existing shared schemas, native forms, fetch, Intl, SVG and React local state. Declare Zod directly in web only if composing local validators. No Redux, separate form framework, chart suite or external automation SDK. Use existing test tooling where possible and add browser/component tooling only when approved and needed.

## 4. Session, API and state rules

1. Validate public Vite variables VITE_API_BASE_URL (origin, without /api), VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY. Development defaults to API port 4000 and web origin http://localhost:5173. Verify CORS_ORIGIN. Never bundle JWT secrets, service keys, provider credentials or worker variables.
2. Create one Auth client with session persistence and refresh. Subscribe once with cleanup. Handle confirmation-required signup, callback errors, reload, refresh and cross-tab sign-out. Keep a restoring state before protected routes mount. Do not copy tokens into separate storage. Validate the active bearer token with GET /api/auth/me.
3. Fetch organizations, select by validated ID and page through members using pagination.hasMore. Match userId to the verified user ID for role. Never assume the first organization or trust a saved role. Offer creation for zero memberships. Fail closed on missing membership. Clear prior tenant queries, subscriptions, selection, review snapshots, optimistic state and drafts on switch or logout. Abort outstanding reads and ignore late responses.
4. Construct URLs from the configured origin and encoded IDs only. Send Authorization Bearer and JSON bodies as needed. Analytics requires X-Organization-Id. Parse JSON from unknown, validate with shared or explicit adapter schemas and normalize the error envelope `{error:{code,message,details?}}`. Never render raw server errors or HTML. On 401 refresh once for safe reads, on 403 recheck access, on 404 clear stale selections, on 409 show actionable conflicts, on 400 bind field errors and on 429 respect delay. No blind mutation retries.
5. Query keys start with user ID and organization ID, then resource, ID and canonical filters. Keep server data in memory. Debounce lead search, reset page on filter changes and cancel superseded reads. Invalidate related list, detail, history, dashboard and counts after mutations. Poll visible active runs every 5–10 seconds with backoff, stop at terminal states and pause in hidden tabs. No automatic AI calls or delivery mutations on render.
6. Use per-panel skeletons, meaningful empty states and retryable read errors. Preserve visible data during refresh, label stale metrics and do not show zero on failure. Use success toasts only after confirmation, persistent notices for uncertain outcomes, aria-live for status and keyboard-accessible actions. Never persist PII in caches across sessions.

## 5. Backend integration map

Paths in this section are relative to `/api` unless identified as SDK calls. O, L, N, U, A, M and E in paths mean organization, lead, note, user, approval, message and execution UUIDs respectively. Expand them to actual IDs. Schema names refer to `packages/shared/src/schemas/{orgs,leads,ai,automation}.ts`. Braced shapes describe actual responses without a dedicated shared schema. Blank input means no payload. Success defaults to 200.

**Access:** signed = authenticated, member = any verified organization member, admin = Admin or Owner. **State:** I = implemented in source, live behavior unverified. P = partial or mismatched. M = missing from Express. U = external setup or behavior unverified. Prior passing mocked/SQL checks are separate from these states.

### Auth and workspace

| Method and path | Request | Success | Access and state |
|---|---|---|---|
| Supabase Auth signUp / signInWithPassword | email, password, approved confirmation redirect for signup | SDK user/session or confirmation pending, SDK errors | Public · U. No Express signup/login. |
| SDK getSession / onAuthStateChange / signOut | SDK-managed refresh and cleanup | Session or null, event, sign-out result | Browser · U. No Express refresh/logout. |
| GET /auth/me | bearer | CurrentUserResponseSchema | Signed · I |
| POST /orgs | CreateOrganizationSchema | 201 OrganizationResponseSchema | Signed · I. Creator becomes Owner. |
| GET /orgs | ListOrganizationsQuerySchema | OrganizationListResponseSchema | Signed · I. Use limit and offset. |
| GET /orgs/O | GetOrganizationParamsSchema | OrganizationResponseSchema | Member · I |
| GET /orgs/O/members | ListMembersParamsSchema + limit/offset | MemberListResponseSchema {data,pagination} | Member · I. Default 50, maximum 100. Email optional. |
| POST /orgs/O/invite | ListMembersParamsSchema + InviteMemberSchema | 201 {userId,role} | Admin · P. Adds an existing account only. No invite email or pending invite. Pages through registered users. |
| PATCH /orgs/O/members/U/role | MemberRoleUpdateParamsSchema + UpdateMemberRoleSchema | {userId,role} | Admin · I. Migration 0013 rechecks membership under lock. Only an Owner can assign or change an Owner. Preserve last Owner. |

No confirmed routes for password recovery UI, member removal, organization edits, provider settings, notification read state or integration health. Do not invent them. For organization reads normalize created_at and updated_at. Members return organization_id, user_id, joined_at, created_at, updated_at and user.id with optional fullName/avatarUrl. Do not require a missing email or substitute a fabricated one.

### Overview

| Method and path | Request | Success | Access and state |
|---|---|---|---|
| GET /analytics/overview | AnalyticsQuerySchema, from/to ISO UTC, X-Organization-Id | AnalyticsOverviewResponseSchema | Member · I. Requires 0012. Maximum interval 366 days. |
| GET /leads/O | ListLeadsQuerySchema, newest first, small page | LeadListResponseSchema | Member · I |
| GET /approvals/O | ListApprovalsQuerySchema, status=pending | ApprovalListResponseSchema | Member · I. Use pagination.total for badge. |
| GET /automations/O/stats and GET /automations/O/executions | OrgParamsSchema, list query for history | AutomationStatsSchema and execution page below | Member · I. Current totals and recent runs, no date filter. |

Use total_leads, new_leads, conversion_rate (fraction) and qualified_leads with explicit lifecycle labels. Keep Hot/Warm/Cold separate from lifecycle. Leads are non-archived and creation-range filtered. Daily inbound and completed qualifications use different event dates. Daily qualified counts reflect stored qualification rows, not an immutable log of all analyses. Render daily[{date,inbound,qualified}], sources[{source,count}] and pipeline[{status,count}]. Pending approvals and executed follow-ups are organization-wide snapshots. Label them independently of the date picker. Default range is the past 30 days. Bound chart ranges, verify database day boundaries and avoid invented deltas. No organization-wide activity stream, previous-period fields or export endpoint.

### Leads, notes and intake

Use OrgListParamsSchema for O, OrgLeadParamsSchema for O/L and OrgLeadNoteParamsSchema for O/L/N.

| Method and path | Request | Success | Access and state |
|---|---|---|---|
| GET /leads/O | ListLeadsQuerySchema | LeadListResponseSchema {data,pagination} | Member · I |
| POST /leads/O | CreateLeadSchema | 201 LeadResponseSchema | Member · I. Optional initial assignment must be an existing member. |
| GET /leads/O/L | Path only | LeadDetailResponseSchema with qualificationState, current qualification, activities and notes | Member · I. Up to 50 activities and 50 notes included. |
| PATCH /leads/O/L | UpdateLeadSchema | LeadResponseSchema | Admin or assigned Sales Representative · I. Reassignment and archive changes admin only. |
| DELETE /leads/O/L | Path only | {success,leadId} | Admin · P. Hard delete may be blocked by retained execution references. Prefer archive and verify dependent-history behavior. |
| GET /leads/O/L/activity | ListLeadNotesQuerySchema | LeadActivityListResponseSchema | Member · I |
| GET /leads/O/L/notes | ListLeadNotesQuerySchema | LeadNoteListResponseSchema | Member · I |
| POST /leads/O/L/notes | CreateLeadNoteSchema, content | 201 LeadNoteResponseSchema | Member · I |
| PATCH /leads/O/L/notes/N | UpdateLeadNoteSchema, content | LeadNoteResponseSchema | Author or admin · I |
| DELETE /leads/O/L/notes/N | Path only | {success,leadId}, not noteId | Author or admin · I |
| POST /public/leads | PublicLeadIngestSchema | PublicLeadIngestResponseSchema | Public · I. Uniform 202 acknowledgment for new, duplicate and honeypot submissions. |

Use snake_case writes (full_name, email, company, lead_source, assigned_to, enquiry_message) and camelCase reads. Never submit computed fields. Intake uses organization_id or organization_slug, message and an empty website honeypot. Dedupe is by organization and email within 24 hours. Do not call public intake for internal creation. Refresh the CRM after intake. No verified automatic AI trigger.

Lead queries use page/pageSize (1–100 per page), q, CSV status/leadSource/aiScoreTier, assignedTo, includeArchived, createdFrom/createdTo, sortBy and sortOrder. Pass CSV strings on the wire, not Zod-transformed arrays. Use the schema allowlist for sortable fields. Use actual shared lifecycle values including Awaiting Approval, In Review and Nurture. Do not infer status from an AI tier. No bulk/import/export API or source catalog was found. Defer CSV import and full export. If approved, bulk assignment or requalification can coordinate explicit bounded single-record calls with progress, per-item errors and AI cost confirmation.

### Qualification, drafting and human review

| Method and path | Request | Success | Access and state |
|---|---|---|---|
| POST /leads/O/L/qualify | OrgLeadParamsSchema + QualifyLeadRequestSchema {force?} | QualificationResponseSchema | Member · I |
| POST /leads/O/L/messages | OrgLeadParamsSchema + GenerateMessageRequestSchema | GenerateMessageResponseSchema {message,approval,channel} | Member · I. messageType required, channel email/whatsapp, optional tone. |
| POST /leads/O/L/messages/M/regenerate | OrgLeadMessageParamsSchema + RegenerateMessageRequestSchema | GenerateMessageResponseSchema | Member · I. New draft and approval. Prior records remain. |
| GET /approvals/O | OrgIdParamsSchema + ListApprovalsQuerySchema | ApprovalListResponseSchema {items,pagination} | Member · I. N1 regression verified locally. |
| GET /approvals/O/A | OrgApprovalParamsSchema | ApprovalDetailResponseSchema {approval,lead,message,history} | Member · I. Lead reference lacks score, fetch lead detail for context. |
| PATCH /approvals/O/A | EditApprovalRequestSchema, subject and/or body | {approval,message} | Pending only, admin, draft creator or assigned lead rep · I |
| POST /approvals/O/A/approve | ApproveApprovalRequestSchema {expectedVersion,notes?} | {approval,message} | Admin · I. Does not enqueue. |
| POST /approvals/O/A/reject | RejectApprovalRequestSchema {reason?} | {approval,message} | Member · I. Pending only. |
| POST /approvals/O/A/revoke | OrgApprovalParamsSchema, no body | {revoked:true} | Admin · I. Before send authorization only. |

Use OrgApprovalParamsSchema on every O/A mutation. Compose mutation response validators from the shared approval/detail shapes. Tabs send lowercase pending, approved, rejected, executed or failed. Ignore title-case display constants on the wire. Use leadId filter, page/pageSize and created_at or updated_at sorting. Get tab totals from actual filtered pagination. No dedicated status aggregate or reviewer-assignment API.

Qualification is explicit. Treat 409 QUALIFICATION_CONFLICT as a signal to refresh the lead. With no current completed qualification the score is absent and nested qualification is null. Malformed stored evidence is returned as null. Reuse unchanged input via force=false and reserve force=true for intentional re-analysis. Show score, tier, intent, summary, reasoning, positive signals, concerns, recommended action and timestamp. On 503 AI_NOT_CONFIGURED show an admin setup notice. On 502 AI_UNAVAILABLE keep existing data and offer user-initiated retry. Never retry AI automatically. Regeneration opens the returned approval ID and preserves the old record. Warn that regenerating alone does not revoke existing approvals or cancel jobs.

### Native automation

Use OrgParamsSchema for O and ExecutionParamsSchema for O/E. All paths below are under /api.

| Method and path | Request | Success | Access and state |
|---|---|---|---|
| GET /automations/O/workflows | Path only | WorkflowListResponseSchema | Member · P. No step metadata or per-workflow totals. |
| GET /automations/O/stats | Path only | AutomationStatsSchema, total, status counts, overdue | Member · I. Organization-wide, no range. |
| GET /automations/O/executions | AutomationExecutionsListSchema | {executions:AutomationExecutionSchema[],limit,offset} | Member · I. No total, workflow, lead or approval filter. |
| GET /automations/O/executions/E | Path only | ExecutionStatusResponseSchema {execution,approvalStatus,messageStatus} | Member · I. Includes attempts. |
| POST /automations/O/execute | ExecuteAutomationRequestSchema {approvalId,idempotencyKey?,scheduledAt?,timeZone?} | DeliveryCommandSchema, 202 queued or 200 replay | Admin · I. Send only after explicit confirmation. |
| POST /automations/O/E/cancel | Empty object or no body | DeliveryCommandSchema | Admin · I. Pending only. |
| POST /automations/O/E/retry | Empty object or no body | DeliveryCommandSchema | Admin · I. Eligible failed job only. |
| POST /automations/O/E/reconcile | ReconcileDeliverySchema {decision,evidenceRef} | DeliveryCommandSchema | Admin · I. One immutable decision, historical status stays uncertain. |

Query limit 1–200, offset and optional pending/running/success/failed/skipped/cancelled/uncertain. Use Previous/Next, avoid invented page totals. Display dueAt, scheduledAt, timeZone, retryAfter, attemptCount, durationMs, sanitized errors and each attempt’s times, outcome, code and providerId. Show success as “Provider accepted”. Do not claim final delivery. Unknown outcomes stay quarantined. Show result.reconciliation, resolvedBy and resolvedAt if present. Reconcile only with verified evidence, accepted or not_accepted, and a non-sensitive 4–128 character reference following the shared schema. No retry after either decision. Evidence detail retrieval, rescheduling, workflow creation/toggling, provider receipts and automatic reconciliation are absent.

## 6. Review and scheduling invariants

1. Open the selected approval detail and pin an immutable snapshot of user, organization, approval, message, reviewVersion, recipient, channel, subject and body. Display the actual delivery target. Never derive a recipient from the current lead or send overrides. Block approval if required fields are missing.
2. Background queries may signal change but cannot replace a visible review snapshot. Disable approve while dirty, saving or changing selection. After edit, display the saved version and require renewed review. Regeneration selects a new ID. Discard prior versions when navigating away.
3. On explicit approval submit exactly `{expectedVersion: displayedMessage.reviewVersion, notes?}` to the displayed approval and org. No pre-submit refetch, silent refresh or automatic conflict retry. On 409 retain safe edits in memory, show changed-state notice and require explicit reload and new review. A lost response requires checking status before offering another action.
4. Use distinct Approve and Schedule delivery actions. Only after approval, confirm the bound destination and immediate or future time. Check revokedAt and expiresAt, including legacy missing expiry. New approvals expire in 30 days. Resolve browser-local time with the matching IANA zone and explicit offset. Detect DST gaps and require a choice for overlaps. Show the exact instant. Test non-hour offsets. Omit both fields for immediate work.
5. Generate one stable idempotency key per confirmed execution intent. Reuse only for identical replay. Preserve the returned executionId for navigation. On ambiguous responses inspect history before any deliberate replay. No queued send from a React effect. An offline worker can delay processing. Revocation ends at final authorization and cannot recall submitted messages. Never promise cancellation after that boundary.
6. Manual retry requires failed, retryable, retryAfter elapsed and fewer than five attempts. Respect three automatic attempts, higher provider delays and server revalidation. No browser retry engine. If authority is lost mid-action, close restricted controls and reconcile state through authorized reads.

## 7. Integration findings and decisions

**Local backend verification.** Six API suites passed 125 tests with test doubles. PostgreSQL 17 passed 57 analytics and isolation checks with local Supabase-compatible roles. Live sessions and provider calls remain unverified.

| Area | Backend status | Integration guidance |
|---|---|---|
| Workspace | Organization and membership responses use camelCase. Organization paging is validated. | Use optional display identity and page through memberships. |
| AI evidence | Both schemas accept positiveSignals, concerns and recommendedNextAction or legacy numeric records. | Render each format separately. |
| Score consistency | Migration 0012 projects only completed qualifications matching the current input revision for listing, filtering, sorting and KPIs. | Refresh lead pages, detail and analytics after requalification. Keep lifecycle separate. |
| Tenant isolation | Composite ownership FK, server-only qualification access and scoped AI reads and writes. | Apply 0011 through 0013 after 0010 on PostgreSQL 15+. Investigate any ownership mismatch before retrying. |
| Public intake | Uniform acknowledgment excludes prior lead data, duplicate status and unknown or mismatched tenants. | Display a generic receipt. |
| Live integration | Backend examples use AI_* variables. Authentication requires HS256, expected issuer and authenticated audience. | Verify signing settings, confirmation redirect, CORS and server credentials. Live Supabase, AI, email and WhatsApp remain U. |
| Scope decision | No bulk/import, separate notifications, workflow authoring, settings writes or provider configuration API. Public API and workflow detail do not supply all Stitch fields. | Keep core five screens. Use read-only supporting views, an approval indicator and actual workflow metadata. Defer unsupported controls or approve distinct backend scope. Email first. Enable WhatsApp delivery only after business and provider approval. |

Validate analytics, workflow and execution lists, auth, activity and mutation responses with the corresponding shared schemas. Do not weaken existing schemas globally. If approval-related reads return null related records, show unavailable and disable review actions. The shared list/detail schemas expect non-null references. Use a distinct guarded error state for malformed or incomplete results.

## 8. One implementation sequence after approval

1. Confirm decisions above and capture serialized API fixtures with column projections in tests. Establish the typed client, response adapters, configuration, error states and test harness. Keep fixtures out of production.
2. Build the shell and primitives alongside Supabase Auth, route guards, selection, creation, switching and team access. Verify a second organization cannot reuse first-organization data.
3. Deliver real lead list, filters, forms, lead detail, notes and activity. Then connect qualification, AI failure states and draft generation. Keep lifecycle and tier independent.
4. Implement the review workflow end to end, including pinned version, edit, regenerate, reject, approve and revoke. Connect explicit execution scheduling, monitoring, retry, cancellation and reconciliation.
5. Compose overview from validated feature queries and analytics. Finish team, settings and integrations within available capabilities. Compare the five pages to Stitch and complete accessibility and responsive checks.

These stages form one coding assignment with one review. No separate task prompts or automatic progression.

## 9. Acceptance and definition of done

- Contract tests validate serialized responses including empty pages, member casing, absent email, structured signals, legacy qualifications, approval message IDs/version, nullable metadata, analytics and attempts. Surface schema drift without exposing PII.
- Exercise sign-up with and without confirmation, sign-in, reload, refresh, sign-out, invalid deep links, 401/403, empty memberships, role changes, rapid org switches and late responses. Test Owner, Admin, assigned and unassigned Sales Representative and a non-member.
- Verify lead writes cannot set AI fields. Exercise filters and pagination, note ownership, archive, failed deletes and external intake visibility. Confirm qualification updates the displayed source of truth. No fake production data, inferred scores or automatic paid retries.
- Run a two-session review race. Reviewer sees V1, editor saves V2, original request sends V1 and receives 409. Require explicit V2 review. Test missing version, changed contact, duplicate clicks, approval without enqueue, expired/revoked approval and regenerated IDs.
- Test scheduled and immediate jobs, DST transitions, stopped workers, retry delays, lease recovery, cancellation conflicts, uncertain outcomes and read-only resolved history. Use mocked transport for automated tests. No real provider send without separate authorization and controlled recipient.
- Compare all five pages at 1440, 1024, 768 and 390 px. Test keyboard-only navigation, visible focus, dialog return, screen-reader names and status, contrast and reduced motion. Verify no document overflow, broken deep links, dead buttons or credential-bearing frontend bundles.
- During implementation run shared build, web typecheck, web build and affected lint/tests. Report exact commands, failures, unresolved live checks and reference comparisons. Existing web package has no test script. Define the focused component/browser runner before claiming those results.
- Done requires all five real-data screens, safe auth and organization flow, passing critical integration paths in development and a recorded decision on every gap. A blocked feature must be explicitly deferred or remain open. Production deployment and Phase 7 require separate approval.
