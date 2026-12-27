# AI LeadFlow
## Product Requirements Document (PRD)

**Version:** 1.0  
**Status:** Initial Product Specification  
**Product Type:** Multi-tenant SaaS  
**Category:** AI-powered CRM and Sales Automation

---

# 1. Product Overview

AI LeadFlow is an AI-powered lead management and sales automation platform designed to help businesses capture, organize, qualify, prioritize, and follow up with potential customers.

The platform combines traditional CRM functionality with AI-powered lead analysis and workflow automation.

Businesses can collect leads from different sources, automatically analyze their potential, generate personalized follow-up messages, and execute approved actions through automated workflows.

The primary objective is to reduce manual lead management, improve response times, and help businesses convert more potential customers into paying customers.

# 2. Problem Statement

Businesses receive customer enquiries through multiple channels, including websites, contact forms, and other communication platforms.

Managing these enquiries manually creates several problems:

- Leads get lost or forgotten.
- Businesses struggle to identify high-quality prospects.
- Follow-ups are delayed or inconsistent.
- Employees spend excessive time organizing enquiries.
- Businesses lack visibility into their sales pipeline.
- Generic follow-up messages produce poor engagement.

AI LeadFlow addresses these problems through centralized lead management, AI-powered qualification, and controlled automation.

# 3. Product Vision

To build an intelligent sales assistant that helps businesses manage their entire lead journey, from the first enquiry to successful conversion.

# 4. Target Users

## Primary Users

### 4.1 Business Owners
- Monitor incoming leads.
- Track sales performance.
- Review AI recommendations.
- Configure business automation.

### 4.2 Sales Representatives
- Manage assigned leads.
- Review lead information.
- Communicate with prospects.
- Track follow-up activities.

### 4.3 Organization Administrators
- Manage team members.
- Configure organization settings.
- Control access permissions.
- Manage integrations and automation settings.

# 5. Product Goals

1. Centralize leads from multiple sources.
2. Automate lead qualification using AI.
3. Prioritize leads based on their potential.
4. Generate personalized follow-up messages.
5. Reduce repetitive manual tasks.
6. Maintain human control over external communications.
7. Provide actionable sales analytics.
8. Support multiple businesses through isolated workspaces.

# 6. Core Features and Requirements

## 6.1 Authentication and Organization Management

Users must be able to:
- Register and log in securely.
- Create or join an organization.
- Manage their profile.
- Invite team members.
- Assign roles and permissions.
- Switch between organizations where authorized.

Supported roles:

- Owner
- Admin
- Sales Representative

Each organization must have isolated data.

## 6.2 Lead Management System

Users must be able to:
- Create leads manually.
- Receive leads through website forms.
- View all leads in a centralized dashboard.
- Edit lead information.
- Delete or archive leads.
- Search and filter leads.
- Assign leads to team members.
- Add internal notes.
- View lead activity history.

Lead information:

- Full name
- Email address
- Phone number
- Company
- Lead source
- Interested service or product
- Enquiry message
- Assigned representative
- Current status
- AI score
- Priority
- Creation date

## 6.3 AI Lead Qualification

The AI engine analyzes incoming lead information.

It must:
- Analyze enquiry content.
- Identify customer intent.
- Categorize the lead.
- Estimate lead quality.
- Generate a qualification summary.
- Explain the reasoning behind its recommendation.

Lead scoring:

- 80–100: Hot
- 50–79: Warm
- 0–49: Cold

The score is an AI-generated estimate, not a guarantee of conversion.

AI-generated information must be distinguishable from verified customer information.

## 6.4 AI Message Generation

The system generates personalized follow-up messages based on:

- Customer enquiry.
- Business information.
- Interested product or service.
- Lead qualification results.
- Previous interactions.
- Configured communication tone.

Supported initial message types:

- Initial response.
- Follow-up message.
- Appointment enquiry.
- Service information.
- Re-engagement message.

Users can edit, regenerate, approve, or reject generated messages.

## 6.5 Human Approval System

Every external message requires explicit human approval, including scheduled follow-ups and retries.

Approval workflow:

1. AI generates a message.
2. Message enters the approval queue.
3. Authorized user reviews the content.
4. User edits, approves, or rejects it.
5. Approved messages enter the automation workflow.
6. The system records execution status.

The platform must prevent rejected or unapproved messages from being sent.

## 6.6 Automation Engine

See [native delivery operations](./AUTOMATION.md) for the implemented Phase 5 API and recovery rules.

AI LeadFlow owns scheduling, execution and recovery in Node.js and Supabase PostgreSQL. No external workflow platform is required or supported.

Initial automation capabilities:

- Trigger workflows when new leads arrive.
- Trigger AI qualification.
- Notify team members.
- Create message approval tasks.
- Process approved follow-ups.
- Record workflow execution results.

The backend remains responsible for authorization and approval validation.

- Queue one durable job per organization and approved delivery. Enforce membership, role permissions and tenant isolation on every operation.
- Support immediate, delayed and scheduled delivery. Preserve the chosen time zone and store the due instant in UTC.
- Workers claim due jobs independently of HTTP requests. Track pending, running, successful, failed, cancelled and uncertain jobs. Recover expired claims safely. A successful submission means provider acceptance. Final delivery requires separate evidence.
- Review the exact version shown to the human approver. Require fresh approval after edits or 30 days. Serialize revocation against one-use send authorization. Allow five seconds to initiate provider submission after authorization. After that decision an in-flight send cannot be recalled.
- Immediately before every send, verify the current approval, organization, recipient, channel and approved content hash. Block rejected, stale or previously delivered messages. Changes require fresh approval.
- Use server-only credentials and separate email and WhatsApp adapters. Ship email first. WhatsApp delivery remains outside the initial MVP.
- Retry confirmed transient failures with bounded backoff and a stable delivery key. Quarantine unknown outcomes permanently and record the verified decision with an evidence reference. A confirmed non-acceptance requires fresh review for a replacement. Never resend blindly.
- Show authorized members each attempt, timestamps, provider reference, sanitized errors and next retry. Record results atomically with approval and message updates.

## 6.7 Dashboard and Analytics

The dashboard should display:

- Total leads.
- New leads.
- Hot, warm, and cold leads.
- Converted leads.
- Conversion rate.
- Pending approvals.
- Recent activities.
- Lead source distribution.
- Lead status distribution.

Users should be able to filter analytics by date range.

## 6.8 Integration Management

The architecture should support integrations with:

- Website forms.
- AI model providers.
- Email services.
- External CRM systems.

Initial release should prioritize website form integration and one reliable outbound messaging channel.

Additional integrations can be introduced incrementally.

# 7. Lead Lifecycle

The default lead lifecycle:

1. New
2. Qualified
3. Contacted
4. Follow-up
5. Converted
6. Lost

Each lead must have an activity history.

Organizations should be able to configure additional statuses in future versions.

# 8. Main User Workflow

## Incoming Lead Workflow

1. Customer submits an enquiry.
2. Backend validates the submission.
3. Lead is saved in the database.
4. AI qualification process begins.
5. AI returns a score, category, and summary.
6. AI generates an appropriate response.
7. Approval task is created.
8. Authorized employee reviews the response.
9. Approved message enters the automation workflow.
10. Execution result is saved.
11. Dashboard updates the lead activity.

## Manual Lead Workflow

1. User logs in.
2. Opens the leads section.
3. Creates a new lead.
4. Adds customer information.
5. Requests AI qualification.
6. Reviews AI results.
7. Generates a follow-up message.
8. Approves the message.
9. Tracks the lead's progress.

# 9. Non-Functional Requirements

## Security
- Secure authentication.
- Organization-level data isolation.
- Role-based authorization.
- Server-side validation.
- Protection against unauthorized API access.
- Secure storage of API credentials.
- No exposure of service-role keys in frontend code.

## Performance
- Dashboard should load efficiently.
- Lead lists should use pagination.
- AI operations should execute asynchronously.
- Long-running workflows should not block API requests.

## Reliability
- Failed workflows must be recorded.
- Duplicate webhook submissions must be handled safely.
- AI failures must not corrupt lead records.
- Automation retries must avoid duplicate message sending.
- Approval and execution states must remain consistent.

## Scalability
- Support multiple organizations.
- Support growing lead volumes.
- Use modular backend services.
- Allow additional AI providers and integrations.

# 10. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React |
| Language | TypeScript |
| Build Tool | Vite |
| Styling | Tailwind CSS |
| Backend | Node.js |
| API Framework | Express |
| Database | PostgreSQL |
| Backend Platform | Supabase |
| Authentication | Supabase Auth |
| AI Integration | LLM API abstraction |
| Automation | Native Node.js workers and Supabase PostgreSQL job queue |
| Frontend Hosting | Vercel |
| Backend Hosting | Render |
| Version Control | Git and GitHub |

# 11. Proposed System Architecture

The system consists of five main components:

1. Frontend application: User interface and dashboard.
2. Backend API: Business logic, validation, authorization, and orchestration.
3. Supabase: Authentication and persistent data storage.
4. AI service: Lead qualification and message generation.
5. Native engine: PostgreSQL stores jobs and attempts. Node.js workers schedule and deliver approved messages through provider adapters.

The backend coordinates the system and controls sensitive operations.

The frontend must never directly authorize external message delivery.

# 12. MVP Scope

The first production-oriented MVP must include:

- User authentication.
- Organization creation.
- Role-based access.
- Lead CRUD operations.
- Website lead capture.
- AI lead qualification.
- AI message generation.
- Human approval queue.
- Approved message execution.
- Basic dashboard analytics.
- Automation history.
- Secure multi-tenant data isolation.

# 13. Features Outside Initial MVP

The following features are postponed:

- Advanced subscription billing.
- Mobile applications.
- WhatsApp Business integration.
- Social media inbox management.
- Advanced sales forecasting.
- Custom AI model training.
- Advanced workflow builder.
- White-label functionality.
- Complex enterprise reporting.

These features may be introduced in later versions.

# 14. Success Metrics

The product will be evaluated using:

- Number of leads successfully captured.
- Percentage of leads successfully qualified.
- Average lead response time.
- Number of approved follow-ups executed.
- Workflow success rate.
- Number of converted leads.
- User engagement and retention.

# 15. Acceptance Criteria

The MVP is considered complete when:

1. Users can register and authenticate.
2. Organizations can securely manage their own data.
3. Leads can be created and managed.
4. Website submissions appear in the dashboard.
5. AI can analyze and score leads.
6. AI can generate personalized messages.
7. Messages require authorized human approval.
8. Only approved messages can be executed.
9. Automation results are recorded.
10. Dashboard statistics reflect database records.
11. Unauthorized users cannot access another organization's data.
12. Critical workflows pass integration and security tests.

# 16. Future Vision

AI LeadFlow should eventually become a complete AI-powered sales operations platform.

Future capabilities may include:

- AI sales agents.
- Intelligent customer segmentation.
- Multi-channel communication.
- Automated appointment scheduling.
- Predictive lead scoring.
- Advanced workflow customization.
- Subscription-based SaaS plans.

# 17. Product Principles

1. AI assists humans rather than replacing accountability.
2. Security and tenant isolation are fundamental.
3. Every important action must be traceable.
4. Automation must be reliable and controllable.
5. AI-generated information must be transparent.
6. The product must be modular and extensible.

---

**Document Status:** Initial PRD v1.0  
**Next Development Document:** Software Requirements Specification (SRS)  
**Next Milestone:** System Architecture and Database Design
