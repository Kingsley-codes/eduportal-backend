# EduPortal — Full-stack AI build prompts

**18 milestones | Companion to `design.md` and the School Management System PRD v1.1**

## How to use this playbook

1. Put `design.md` and the original PRD in the repository root (or tell the agent their actual paths). If the agent cannot read PDFs, provide a text extraction of the original PRD as well. Keep both documents unchanged unless the product owner approves an amendment.
2. Start a coding-agent session in the repository. Give it the master prompt below, then only the next milestone prompt. Keep the master prompt in your agent's project instructions if supported. In a new session, supply it again and have the agent read the project handoff files.
3. Review the actual running application and test evidence before approving a milestone. Use a branch per milestone; commit only reviewed changes. Do not give every prompt to the agent in one turn or authorize automatic continuation.
4. If a milestone is blocked by a policy decision or an external credential, finish the unaffected work, mark the blocker, and keep the affected feature disabled or fail-closed. A blocked milestone is not complete. Use synthetic test fixtures and provider adapters in tests, not fake production success. Never send real school data to a test environment.
5. The prompts describe implementation tasks, not completed software. Verify supported package versions and external provider capabilities against current official documentation during implementation.

## Milestone sequence

This plan expands `design.md` §18 into smaller reviewable vertical slices. The order moves finance ahead of live family-facing results, defers full dashboards until real module APIs exist, and introduces authorization, audit and jobs early. It does not change the agreed product scope.

| # | Milestone | Review outcome |
|---|---|---|
| 01 | Repository and foundation | Working web/API/DB, checks, contracts and handoff |
| 02 | Design system and shells | Responsive school-branded UI foundation |
| 03 | Provisioning and identity | School setup, login, secure sessions and RBAC |
| 04 | Staff management | Admin/teacher invitation and account lifecycle |
| 05 | Student admissions | Registration, review, activation and student history |
| 06 | Parents and links | Active parents and securely approved child context |
| 07 | Academic structure | Configurable levels, arms, departments, subjects, terms/calendar |
| 08 | Teaching and enrollment | Scoped teacher assignments and student subject selections |
| 09 | Assessments and assignments | Valid 100-mark structure and assignment submission/grading |
| 10 | Attendance | Explicitly saved class and subject registers |
| 11 | Scorebook and imports | Validated scores and preview/confirm import |
| 12 | Fee structures | Approved immutable term fees and fee accounts |
| 13 | Payment ledger | Verified online/manual payment, refunds, reversals and live access gate |
| 14 | Results | Ranking and controlled publication, fee-gated reads |
| 15 | Reports and progression | Versioned reports/PDF, promotion and session rollover |
| 16 | Communication | Scoped conversations, notes, support and notifications |
| 17 | Portal completion | All seven integrated dashboards, settings, PWA |
| 18 | Release | E2E, security, accessibility, performance, deployment and recovery |

## Master prompt — give this to the AI first

```text
Act as the senior full-stack engineer responsible for implementing EduPortal, a production-grade school management platform for premium Nigerian private and international schools. Work in the existing repository and implement code, tests and working interfaces, not merely a plan or code snippets in chat.

SOURCE OF TRUTH
Read design.md and the original PRD in full. The product-owner decisions and explicit overrides in design.md §1 take precedence over conflicting older PRD wording. Other PRD requirements still apply. Follow design.md §§2–6 for UI, §§7–10 for architecture, identity, models and API conventions, §§11–16 for business logic and engineering, §17 for acceptance tests, §19 for QA and §21 for unresolved decisions. Proposed defaults are not confirmed school policy. Do not make up business rules. If an issue is unresolved, record its D-ID and impact, implement unaffected work, and keep affected production behavior disabled or deny access by default. Ask for the owner's decision only when necessary to unblock that behavior. Do not rewrite the source requirements without approval.

STACK AND SCOPE
Next.js App Router + TypeScript, customized shadcn/ui, Tailwind CSS, Lucide, Plus Jakarta Sans; Node.js + Express + TypeScript REST API under /api/v1; MongoDB with Mongoose and replica-set transactions; JWT access cookies with secure rotating refresh sessions; private Cloudinary assets; Paystack; managed per-school hosting; responsive installable PWA. Use the modular monolith and repository organization defined in design.md. Use compatible supported stable package versions, pin dependencies and document any proposed changes. Do not replace the selected stack or introduce a shared multi-tenant database, microservices, native apps or unrelated features.

DESIGN
Default burgundy #521F35, muted rose #9B4763, blush #F0E3E7 and ivory #FCF9F5; use the full semantic tokens from design.md, not just these four colors. Complete school white-labeling, light/dark modes, staff dual sidebar, distinct simpler parent/student experiences, mobile bottom navigation for families and adaptive staff navigation. Use reusable accessible components, clear status labels, precise typography, meaningful charts, appropriate density, and responsive tables/forms. Avoid generic dashboard templates, decorative gradients, excessive cards/pills, mock counts, and public EduPortal attribution in school deployments. Verify every new screen at phone, tablet and desktop sizes.

ENGINEERING CONTRACT
Implement each milestone vertically: model and indexes -> domain services and validation -> scoped routes and DTOs -> real frontend API integration -> automated tests and manual QA. Express owns business rules and authorization. Every query and mutation enforces actor, status, capability, record scope and historical context. Never trust role, student ID, class, amount or scope provided by the browser. No unrestricted document serialization or public student files. Use server-generated IDs, whitelisted inputs, typed contracts, consistent response/error envelopes, pagination, audit records, optimistic concurrency and idempotency where specified. Use transactions for multi-record invariants with a replica set. Store money as integer kobo; handle scores with exact configured precision; preserve historical versions. Never hard-delete original payment records or bypass approved active-term fee locks. All result reads and files must use the central fee/publication/relationship gate; missing finance data denies family result access. No sensitive information in service-worker/CDN caches, client storage, logs or notifications. Never commit credentials or run destructive commands on production.

WORKFLOW FOR EVERY MILESTONE
First inspect the repo, git status, prior handoff and test results. Identify existing functionality, relevant spec sections, affected routes/collections, permissions, dependencies, unresolved decisions and test cases. Present a concise plan, then implement the requested milestone only. Reuse existing modules; do not reset the codebase, duplicate services, rewrite unrelated files or discard previous work. Make a minimal, maintainable patch. Run lint, typecheck, unit tests, real-replica-set integration tests where applicable, relevant browser tests and builds. Add negative authorization, invalid input, concurrency and error-state tests for the workflow. Use synthetic seed data only in dev/test. Live provider actions need explicit credentials, environment configuration and authorization; do not make real charges, refunds or send real messages during development. Distinguish tests that ran from tests that could not run. Fix regressions before declaring completion.

CONTINUITY AND DELIVERY
Maintain docs/implementation-status.md (milestone status, requirements, actual test evidence, next dependencies), docs/decisions.md (confirmed decisions, unresolved D-IDs and proposed choices), and docs/api-contracts.md or a generated OpenAPI contract. Maintain README, .env.example and setup/test commands. Update existing equivalent files rather than duplicating them. At the end report: completed frontend routes and backend endpoints; collection/index/migration changes; permissions and invariants; files changed; actual test commands and outcomes; manual review instructions and synthetic test accounts if appropriate; remaining blockers/risks; and whether the milestone meets its exit gate. Do not claim production-ready status based on a mockup, a passing build, or unrun tests. Stop after this milestone; wait for the product owner's explicit approval before starting the next.

For now, acknowledge these operating rules, inspect the source documents and repository, and identify any missing prerequisites. Do not start implementing a milestone until I provide its prompt.
```

---

## Milestone 01 — Repository initialization and engineering foundation

**References:** design.md §§0, 7, 9.5, 10.1, 13, 15–19, 21. **Dependency:** master prompt and source documents.

```text
Implement Milestone 01: EduPortal repository and engineering foundation.

Inspect existing files first. Establish the design.md monorepo layout with apps/web (Next.js App Router), apps/api (Express TypeScript), shared contracts/config packages where useful, tests and docs. Select a workspace package manager and compatible supported versions; document choices. Set up scripts for development, build, lint, formatting, typecheck, test and seed, with lockfile, CI, .gitignore and safe .env.example files. Do not overwrite existing working project configuration without cause.

Backend: implement validated environment config, MongoDB/Mongoose connection, graceful shutdown, health/readiness endpoints, request IDs, centralized typed error handling and response envelopes, safe logging, body limits, trusted origin configuration, security middleware and request validation utilities. Provide a local/test replica-set setup and prove transaction support. Define module boundaries and common repository/service patterns, audit event and transactional outbox/job contracts (no fake delivery). Add a provider-adapter boundary for future Cloudinary, Paystack, email and push. Choose or record the unresolved durable job runner choice; no provider secrets in code.

Frontend: configure the app, query provider, typed API client with credential support, environment validation, basic error boundaries, shared formatting utilities and development-only connectivity screen showing real API health. No production dashboard placeholders or fabricated metrics. Define same-origin API routing/proxy or another explicitly secure cookie topology and test browser access; document how it maps to managed hosting.

Tests: basic API health, malformed input and standard error response, database connectivity and transaction rollback, frontend API connectivity, CI checks. Use only synthetic dev fixtures.

Exit gate: one documented setup command sequence runs the web app, API and replica-set DB; real health call succeeds; failed DB readiness is not shown as healthy; lint/typecheck/build and foundational tests pass. Record exact commands, workspace layout, dependency versions, environment requirements and unresolved infrastructure decisions. Do not implement domain modules yet.
```

## Milestone 02 — Premium design system and application shells

**References:** §§1–6, 14, 16, 19. **Dependency:** 01.

```text
Implement Milestone 02: EduPortal's reusable design system, public/auth layouts and portal shells. Use the exact color and semantic token definitions, typography scale, spacing, layout rules and component requirements in design.md, including dark mode, school white-labeling and Plus Jakarta Sans. Build an accessible token/theme layer with a safe school-branding override mechanism and contrast fallback. Do not invent colors per page or add vendor branding to school portals.

Frontend: customize shadcn/ui and Lucide; implement buttons, inputs, selects, date controls, form errors, status labels, cards, metric/empty states, tabs, dialogs, confirmation dialogs, toasts, tables with responsive behavior, pagination, filters, skeletons, breadcrumbs, context selector, upload control, loading/error/locked states and keyboard focus. Create a staff dual-sidebar shell, mobile staff drawer and distinct student/parent shells with mobile bottom navigation. Implement public school welcome layout and four category-specific login layouts. Define navigation groups and route map matching §3. Keep actual authorization for Milestone 03; unimplemented routes must be explicitly unavailable and not expose private data. A dev-only component gallery may use labeled synthetic data.

Backend/integration: define the minimal public school-branding DTO and configuration boundary; where provisioning is not yet implemented, use safe explicit development defaults only. Prepare the app to consume live branding in Milestone 03. No fake authenticated sessions or public sensitive data.

Tests: theme switching, contrasting custom brand, keyboard navigation, responsive shells at 375/768/1440px, loading/error/empty components, basic accessibility and visual snapshots. Review both light and dark mode, especially dense staff tables and mobile touch targets.

Exit gate: working design preview and shells, consistent components with no unrelated template styling, no unauthorized production navigation behavior. Provide screenshot locations or instructions to review real screens, and list any accessibility gaps.
```

## Milestone 03 — School provisioning, authentication and permissions

**References:** §§1, 6.1, 7–10.2, 11.1, 15, 17, 21. **Dependency:** 01–02.

```text
Implement Milestone 03: school provisioning, identity, secure authentication and server-side RBAC. One school deployment and database, not multi-tenant. Provide a secure one-time provisioning command for initial school configuration and first Super Admin (no public bootstrap endpoint, hardcoded credentials or production demo accounts).

Backend: build identity/account, refresh-session, password setup/reset token, school configuration and audit/outbox schemas per design.md. Implement password hashing, category-specific login, JWT access cookie, rotating refresh sessions and reuse detection, logout, reset/setup tokens with expiry and single use, rate limits, CSRF/origin checks, secure cookie topology, GET /me, permitted profile/preferences updates and public school settings. Server reads current status, role and session validity for protected requests. Four fixed admin roles plus parent/student/teacher categories; teacher scopes derive from assignments, never UI selection. Enforce active/pending/suspended/expelled rules, immediate revocation on role/status/password changes and minimal DTOs. Build authorization helpers for ownership/approved links/assignments that default to deny until those modules exist. Scaffold central result-access gate that denies family access until both publication and verified approved fee data are available. Implement atomic audit/outbox persistence for sensitive mutations.

Frontend: connect school welcome and four login pages to real API; handle incorrect category, errors, refresh expiry, logout, password recovery/setup, status screens, account menu and profile. Real guarded routes and navigation from GET /me. Redirect to the correct category/role workspace; no client role manipulation. Do not expose future modules as functioning features. Develop email delivery using a configurable adapter, with test mailbox/stub in tests; missing live config remains a blocker, not success.

Tests: category mismatch, login/reset rate limits, token expiry/reuse, refresh rotation/replay, CSRF, unauthorized direct endpoints, status or role changes invalidating existing sessions, safe first-admin provisioning, public branding field allowlist. Browser login/logout/reset flows with synthetic users.

Exit gate: actual authentication and authorization across category-specific entry points; inaccessible data remains inaccessible even by direct API calls. Pending/suspended/expelled scenarios pass. Record exact setup and recovery steps without publishing secrets.
```

## Milestone 04 — Staff administration and account lifecycle

**References:** PRD §§3–4, 9.2; design.md §§5–6.2, 8–11.1, 17. **Dependency:** 03.

```text
Implement Milestone 04: teacher and administrator management, staff invitations and account lifecycle. Super Admin alone may create teacher/admin accounts, assign or change fixed admin roles, and manage staff account statuses. Do not allow public teacher/admin signup or Records Admin account creation.

Backend: implement teacher/admin profiles, list/detail endpoints with pagination/filters, invitation using the setup-token mechanism, profile completion (including required teacher photo via protected media adapter), allowed updates, activation/suspension/expulsion and status history. Enforce expelled admin cannot be reinstated; prevent loss of the last operational Super Admin using a documented safety control; clarify unresolved suspended-teacher read policy D-10, deny modification regardless. Audit every privileged action and revoke sessions as required. Implement scoped teacher directory for later Records Admin assignment use without broad staff details. Implement signed/private Cloudinary upload and authorized retrieval primitives with file validation and cleanup, no public student/staff asset URLs; verify capabilities before live deployment.

Frontend: Super Admin staff directories, filters, invitation form, staff detail and status history, role editor, reason/confirmation dialogs, pending invitation and teacher onboarding. Reuse existing shells/tokens and show truthful pending/failed invite states. Provide only allowed actions for other roles.

Tests: forbidden staff creation/role updates by other admins, expired/reused invite, invalid media, status revocation, expulsion/reinstatement restriction, field-level privacy and audit. Confirm admin and teacher invitation through browser with test adapter.

Exit gate: Super Admin can invite and manage staff end-to-end; invited staff can set password and complete profile; other roles cannot mutate staff lifecycle. Assigning academic classes/subjects is deferred to 08.
```

## Milestone 05 — Student registration, admissions and status management

**References:** PRD §§4–6, 9.1; design.md §§1, 6.1–6.2, 8–11.1, 17, 21 D-01–03. **Dependency:** 03–04; minimal approved class/term configuration needed for approval.

```text
Implement Milestone 05: student onboarding, admissions and student records. Registration creates Pending account; approval generates unique admission number and activates account atomically. Student photo optional at signup; guardian 1 name/phone/address required, guardian email optional, max two guardians. Student name/email/residential address required, own phone optional; collect DOB, gender, previous school and emergency contact name/relationship/phone (mandatory), email optional. Follow D-01 for unresolved field requiredness and do not invent later photo deadlines. Intended class required and department conditional. Guardian contacts are not automatically approved parent-account links.

Dependency handling: full academic structure is Milestone 07. Implement/reuse the minimal real level/arm/department/session/term/enrollment contracts needed by registration and atomic approval now, with synthetic seeded configuration for local tests, and extend the same collections in 07. Never invent a default production class or approve into a nonexistent arm/term. If no valid placement exists, preserve Pending and show the configuration blocker. Resolve D-02 admission number format/reapplication and D-03 placement policy before production activation; use a test-only agreed sequence fixture for concurrency tests if unresolved.

Backend: validated student registration, profile fields, optional photo upload, Pending read restrictions, admissions list/detail/corrections, approval/rejection with transaction, unique admission number, enrollment and audit/outbox, student list/detail with scoped DTOs, status history, suspension/reinstatement/expulsion. Date-based suspension expiry must be safe against later expulsion. Implement idempotency and concurrent approval protections. No public record lookup beyond permitted registration options.

Frontend: accessible multi-step registration wizard, safe draft handling without persisting sensitive child data to browser storage, conditional class/department and guardian fields, review/submit and Pending/rejection state, admissions dashboard queue and detail correction/approval/rejection, student directories/profile/status history, status change dialogs. Use live API and real configuration, with empty/blocked states.

Tests: signup without photo, mandatory contact validation, max guardians, class/department invalid combinations, concurrent approvals producing one admission number and enrollment, rejection, suspended read-only and expelled denial, privacy and date-based suspension expiry. Test a full registration-to-approval flow in a configured synthetic school.

Exit gate: pending student registration and staff review work end-to-end; approval works with valid configured placement; no academic access before activation. If real policy or configuration remains unresolved, flag production approval as blocked and do not fake completion.
```

## Milestone 06 — Parent accounts, child linking and family context

**References:** PRD §§4.2, 6; design.md §§6.1–6.2, 8–11.1, 17. **Dependency:** 05. Class-teacher approval completes once 08 supplies assignment scopes.

```text
Implement Milestone 06: parent registration and secure child relationship management. Parent accounts become Active after registration without requiring a child. A parent may request multiple child links; each student may have at most two active linked parents/guardians. Admission number + staff review is the confirmed process; no mandatory evidence uploads.

Backend: parent profile, rate-limited admission-number lookup returning only the minimal student verification fields specified by design.md, link request list/submit/review, approve/reject, remove/reassign with audit history. Admission number knowledge grants no record access. Admissions/Super may approve and correct links; assigned class teacher may approve initial links only, never alter established ones. Until teacher assignments are available, fail closed for teacher approval and complete integration in 08. Use transaction and guard/index strategy so concurrent approvals cannot exceed two guardians. Prevent duplicate pending/active requests. Re-evaluate link scope on every child read, including files, and invalidate affected access/caches upon change. Provide GET /me or scoped child-list contract for approved children only.

Frontend: parent registration wizard, optional admission-number entry and minimal preview/remove, active parent dashboard empty state, add-child flow, pending/rejected request statuses, approved child selector and school support entry (defer live communication to 16), staff review queue and history. Child switch clears prior child's query context. Do not display academic/fee data not yet implemented or not allowed.

Tests: no-child signup, lookup privacy and rate limits, unapproved link denial, concurrent final-slot claims, duplicate requests, class-teacher scope and mutation restriction once available, removal while parent logged in, cross-child access and cache invalidation.

Exit gate: an approved linked parent can see permitted child profile data; pending/rejected/removed links never reveal protected records. Parent with multiple approved children can switch contexts safely. Record deferred teacher-scoped integration explicitly.
```

## Milestone 07 — Academic structure, sessions and calendar

**References:** PRD §§7–9; design.md §§6.3, 8–11.2, 17, 21 D-03/04/12. **Dependency:** 05 minimal academic models.

```text
Implement Milestone 07: configurable academic structure and calendar. Extend the existing level, arm, department, subject, session, term and enrollment contracts introduced in 05; do not create parallel data models. Records and Super Admin manage these structures. Names, class counts, subject lists, departments and term dates are school-configurable.

Backend: CRUD with deactivate/archive rather than deleting referenced historical data; class levels and separate arms, department applicability, compulsory/optional subject eligibility, session and term lifecycle, calendar events and instructional-day calculations. Ensure term dates and school calendar are valid; use school timezone and local academic dates. Support holidays, configured weekends, actual class dates, revision and examination days, resumption and closing, term extensions. Exclude holidays/weekends from attendance eligibility and include valid revision/exam days. Preserve historical enrollments and config versions; prevent destructive changes to referenced records. Default three-term structure, alternate final-term policy remains D-12. Provide real public registration options and placement validation to admissions, and scoped read-only calendars to families and staff.

Frontend: Records/Super structure workspace with levels and arms hierarchy, departments, subject catalog, academic sessions/term editor and calendar views, instructional-day summaries and validation. Add session/term selection and historical read-only contexts; integrate real configuration in admissions and all existing academic context controls. Show clearly which changes affect current/future configuration, never silently rewrite history.

Tests: duplicate names where constrained, class-department mismatch, historical reference protection, invalid term/calendar dates, holiday/weekend/exam day calculations, role restrictions, real registration options and no hardcoded class names. Resolve D-04 before subject attendance eligibility is exposed.

Exit gate: authorized admins can configure a new school from scratch, after which student registration and admission approval use actual valid academic data. No synthetic configuration is required in production. Test both an empty school and a populated synthetic school.
```

## Milestone 08 — Teacher assignments and student subject enrollment

**References:** PRD §7; design.md §§6.3, 8–11.2, 17, 21 D-03/10. **Dependency:** 04–07.

```text
Implement Milestone 08: teacher assignments, class subject offerings and student subject selection. A teacher may hold multiple responsibilities and assigned subjects/classes; one subject teacher per arm-subject-session-term. Preserve assignment history. Confirm class-teacher uniqueness and placement/cohort policy D-03 before production use.

Backend: assignment and subject-offering services, unique compound indexes and transaction guards, class and subject teacher capability derivation, class roster and scoped student reads, historical teacher assignments and student enrollment/subject selections. Records/Super configure assignments and academic catalog; assigned class teacher manages class subject availability and selection deadline within valid department/class rules. Compulsory subjects preselected and locked; optional choices limited to allowed offerings; student self-selection blocked after deadline. Assigned class teacher may make audited manual changes with reason after deadline. Recheck scope and deadline on server at write time. Handle assignment replacement without losing history. Complete scoped initial parent-link approval for assigned class teachers from 06 and verify removal/reassignment remains Admissions/Super only.

Frontend: Records/Super assignment management, teacher directory picker and duplicate conflict states; teacher workspace switcher between class and subject contexts based on actual assignments; class roster, subject offering/deadline screen, student selection with locked compulsory rows, confirmation and historical status; class teacher manual change dialog with reason. Parent and student subject lists reflect approved enrollment. Context switch must clear prior scoped query state.

Tests: simultaneous duplicate subject teacher assignment, teacher outside assigned arm denied, teacher with both duties union of valid scopes only, assignment replacement revokes former scope, compulsory and department rules, deadline race, manual change history and scoped teacher parent-link approval.

Exit gate: real teachers see and manage only assigned classes/subjects; students have valid subject enrollments; all future score, attendance and assignment workflows can resolve an authoritative roster and context.
```

## Milestone 09 — Assessments, assignments and submissions

**References:** PRD §§10–11; design.md §§6.4, 6.6, 8–11.3, 17, 21 D-05/06. **Dependency:** 08.

```text
Implement Milestone 09: assessment configuration and assignment management. Assigned subject teachers configure their own class-subject-session-term structure directly, without an admin approval step. Every saved active structure must total exactly 100 marks; at most five assignments, two tests and one examination. Preserve historical versions; do not silently change a structure after scores exist. Apply D-06 to unresolved edit and examination-minimum rules.

Backend: assessment structure/components with version, max marks and exact totals; scoped assignment creation, draft/publication state, instructions, deadline, component/max score association, submission metadata and private Cloudinary images; allow at most five JPG/JPEG/PNG images per assignment with validated type, size and access. Link grading to the same assessment score source of truth used by the later scorebook, not an independent duplicate total. Teacher grading and feedback, reason/audit on post-publication correction, status checks and deadline/resubmission rules per D-05. Family assignment instructions and submission status may be visible when permitted, but grades and score-bearing feedback must pass the central result gate, which stays deny-by-default until 13/14. Use protected uploads, authorization before finalization and cleanup of unused uploads.

Frontend: teacher assessment builder with allocated/remaining marks, inline validation and component limits; assignment list/detail/create/edit/publish, submissions list, image viewer, grading interface; student assignment list, detail, deadline/status, mobile image selection/preview/upload progress and submit confirmation; parent read-only submission status. Loading, failed upload, invalid total, locked and overdue states. No fake uploads or marks.

Tests: 99/101 totals, too many assessment components, out-of-scope creation, invalid or six images, unapproved/unenrolled student denied, suspended student submission denied, deadline policy, upload access and cleanup, score max and correction reason, no family score leakage.

Exit gate: a subject teacher configures a valid 100-mark structure and posts an assignment; an enrolled active student submits images, teacher reviews and grades, families see permitted status but not ungated scores. Document policy blockers, media test evidence and integration with the upcoming scorebook.
```

## Milestone 10 — Class and subject attendance

**References:** PRD §13; design.md §§6.5, 8–11.5, 17, 21 D-04. **Dependency:** 07–08.

```text
Implement Milestone 10: separate class and subject attendance registers. Class teacher records class attendance; subject teacher records assigned subject attendance. Students as rows and eligible local dates as columns, with individual and select-all-per-date controls. An unsaved register is UNRECORDED, not absence. Only upon explicit save do unchecked eligible students count as absent.

Backend: separate register scopes and entries, valid roster/date checks, unique keys and optimistic version controls, bulk save transaction, previous-date corrections with audit. Reject future dates and nonattendance days; weekends/holidays excluded, revision/exam days included when eligible. Subject attendance must use confirmed meeting-day eligibility (D-04); do not assume a subject occurs daily. Preserve historical student roster eligibility and distinguish not recorded, present and absent. Provide scoped attendance summaries and percentages using the documented recorded eligible denominator, including unrecorded counts separately. Avoid divide-by-zero and never turn missing data into 0% attendance.

Frontend: staff attendance matrix with sticky headers/names and date navigation, select all, dirty-state warning, explicit save and conflict recovery; mobile date-focused checklist alternative, historical edit flow, correction confirmation, student and parent separate class/subject attendance views and summaries. Indicate weekends, holidays, future and unrecorded days distinctly; no color-only meaning.

Tests: unsaved vs saved unchecked, holiday/weekend/future, class vs subject independence, wrong scope denied, historical corrections and stale-write conflict, newly enrolled students and denominator accuracy, mobile save flow. If D-04 unresolved, keep affected subject-register production writes disabled and implement/test the interface with clearly defined test schedule.

Exit gate: assigned teachers save and correct permitted registers, eligible families view real summaries, and missing registers never incorrectly record absences.
```

## Milestone 11 — Scorebook, grading rules and bulk imports

**References:** PRD §11; design.md §§6.6, 8–11.4, 17, 21 D-06/13. **Dependency:** 09.

```text
Implement Milestone 11: unified academic scorebook, school-configured grading scale and Excel/Word score imports. Reuse the assessment components and assignment scores created in 09. Scorebook keys include student enrollment, assessment component, arm, subject, session and term. Assigned subject teachers enter only their own scores. No independent duplicate totals.

Backend: individual/bulk score commands, exact configured precision and component-max validation; distinguish blank/missing from zero, reject negative/out-of-range values, stale writes and wrong rosters. Calculate component and subject completeness/total without treating missing required scores as zero. Configure grading scales through Records/Super with validation, versioning and no invented production grade bands (D-13). Audit admin overrides and post-publication score corrections, integrate report-lock contract that later 15 will enforce. Implement bounded XLSX and DOCX table parsing, no macro/formula execution, explicit class/subject/component target, match authorized enrolled student identifiers, detect duplicates/unmatched/missing/invalid/locked scores, preview with row-level errors and version, explicit confirmation, revalidation and atomic commit; for large imports use durable jobs with visible progress/failure, not partial silent saving. Provide example format as PRD requires. Do not expose family score reads before 13/14.

Frontend: teacher score grid with frozen student column, keyboard editing, mobile per-student input, component maxima, dirty state, errors and save; assessment completeness summary, authorized admin score review and override dialog with reason; grading scale settings; import wizard with upload, mapping/preview, row errors, correction and confirmation, progress/result. Read-only historical and locked states.

Tests: zero vs missing, invalid maximum, duplicate scores, wrong teacher or student scope, precision, import duplicate/unmatched/out-of-range/locked values, stale preview and idempotent confirmation, rollback when one row fails, audit, no score leakage. Test XLSX and DOCX independently with synthetic files.

Exit gate: valid scores and imports persist accurately, invalid/unauthorized writes fail, existing assignment grades are represented consistently, and all family score paths remain fail-closed. Do not publish results yet.
```

## Milestone 12 — Fee configuration and student fee accounts

**References:** PRD §§17, 20; design.md §§6.8, 8–10.4, 12.1–12.2, 17, 21 D-08/09. **Dependency:** 07–08.

```text
Implement Milestone 12: itemized fee configuration, approval and student fee accounts. Finance Admin creates/edits future-term fee structures; Super Admin approves/rejects before term start. Approved active-term fee structures are locked for EVERY role, including Super Admin. Do not introduce exceptions, discounts or waivers not approved by owner. Fees vary by class/department/session/term, with historical approved structures preserved.

Backend: fee items/structures/version/status/approval history, exact integer-kobo arithmetic, immutable approved active-term snapshots, enrollment-specific fee accounts and balances. Resolve scope precedence, missing fee configuration and prepayment rules D-08 before affected production billing. Prevent ambiguous or missing fee structures from granting result access. Validate future term and approved context atomically when approval races term activation; prevent mutation through all code paths, not only UI. Implement per-student/term account initialization and read projections from ledger contract with no fake payments. Financial read endpoints limited to Finance/Super and own/approved child; students see permitted own fee status only.

Frontend: Finance fee builder with itemized amounts and live validated totals, class/department scopes, draft list, submit, Super review/reject/approve, version history, active-term locked state, student account lists and outstanding balance filters; parent selected-child term fee breakdown and balance screen, student fee status. Payment action remains disabled until 13 and shows explicit unavailability.

Tests: integer arithmetic, scope collision/missing fee config, unauthorized approval, active-term edits denied to both Finance/Super, historical versions unchanged, per-child account scope, invalid/negative amounts, approval timing and stale writes.

Exit gate: approved fees create correct payable balances without ledger credits; parent and student see only permitted accounts; approved active fees are immutable, no unapproved fee becomes payable and missing config never unlocks scores.
```

## Milestone 13 — Payments, reconciliation, refunds and live access gate

**References:** PRD §§18–20; design.md §§6.8, 8–10.5, 12, 15, 17, 21 D-08/09/14. **Dependency:** 03, 06, 12.

```text
Implement Milestone 13: verified payment ledger and finance operations. This is a high-risk milestone. Read design.md §12 in full. Implement Paystack adapter with current official integration contract and test-mode credentials; do not make live financial transactions. The parent selects an approved child and term and may pay a valid partial amount. Follow D-09 for unresolved overpayments, limits, credit/adjustment handling; block affected actions until confirmed. No direct payment deletion or editing of original ledger effects.

Backend: create pending payment attempt and server-owned unique reference, idempotency key and expected NGN/kobo amount; authorize child and fee account before initialization. Validate Paystack webhook signature against raw bytes, durably record/retry events, independently verify transaction status/reference/amount/currency/gateway account; mismatch goes to reconciliation, redirect alone never credits. Shared posting service atomically deduplicates ledger effect, updates student balance, audit/outbox. Handle timeouts by reconciling existing reference, not blindly creating another. Finance/Super manual payment recording with method/date/reference/notes and reason for corrections; immutable linked adjustment/reversal/refund events. Central payment filters, detail, reconciliation and history. Implement partial/full refund reservations transactionally so simultaneous requests cannot exceed remaining refundable amount. Online refunds initiate and track provider state; manual refunds record only after external return; pending/failed refunds do not reduce settled net paid; successful refunds/reversals recompute balances; handle overlapping effects without double reduction. No deletion endpoint. Implement central authorizeResultRead service for ownership, status, publication and approved fully paid term fee account; staff bypass fee only as allowed, not scope. All result-bearing endpoints and future PDFs use this service; deny missing records/config. No-score cache, no-store and invalidation contracts.

Frontend: parent fee payment amount/confirmation/Paystack checkout, pending/verified/failed/reconciliation status (no success on redirect), history/refunds and updated balance, locked/unlocked eligibility indicator without exposing unpublished scores. Finance/Super collections, ledger detail, filters, manual record, verify/reconcile, refund amount and remaining limit, reason confirmation, status/error, adjustment and reversal display. Preserve financial history; no delete controls.

Tests: amount mismatch, invalid webhook signature, duplicate webhook/callback/manual verify race gives exactly one credit, retry after timeout, partial then full payment, concurrent refund exceeding remainder rejected, failed/pending refund no debit, successful refund and reversal re-lock, replay safety, parent cross-child denial, no original record deletion. Test central gate for unpublished/underpaid/missing fee account versus verified full payment and staff scoped access. Use provider stubs plus real Paystack sandbox where credentials available; document unavailable external tests.

Exit gate: verified ledger arithmetic and all critical finance/concurrency tests pass against test replica set. Demonstrate ₦150,000 fee, ₦100,000 paid (locked), another verified ₦50,000 (eligible if published), successful ₦30,000 refund (locked again). Do not enable live payments until credentials, reconciliation and provider tests are reviewed. No claim of provider verification if sandbox tests could not run.
```

## Milestone 14 — Ranking, result calculation and publication

**References:** PRD §§12, 14, 20; design.md §§6.6, 8–11.4, 12.5, 17, 21 D-03/06/13. **Dependency:** 11 and 13.

```text
Implement Milestone 14: results calculation, ranking, publication and gated academic history. Use the existing unified scorebook, assessment versions, valid approved subject loads and school grading configuration. Equal subject weighting, competition ranking (1,1,3); overall ranking uses mean final subject percentages, not raw total when subject counts differ. Confirm ranking cohort D-03 and score precision/rounding D-13; compare exact approved values rather than rounded display values. Do not rank incomplete results as final or invent grade bands.

Backend: pure calculation services for subject total/percentage, grade, student/subject/class averages and rank with explicit eligible cohort and complete scores; result publication state and audit. Subject teacher can publish/unpublish assigned assignment/test scores but not examination scores. Class teacher can publish within assigned class scope; Records/Super can publish/unpublish authorized results. Post-publication score changes require reason/audit; before report publication subject teacher can correct own scores; integrate shared report publication lock contract (15 completes report-specific lifecycle). Use versioned result data and stable historical sessions/terms. Every parent/student score, grade, rank, feedback, chart, summary and history endpoint must call the central gate from 13; no unpublished scores and no data for underpaid terms. Scope staff reads and return least-privilege DTOs. No score values in notifications before eligibility check.

Frontend: teacher/class/Records result review and completeness workspace, publication controls by capability, explicit confirmation, publication history, class/subject performance tables; student/parent results and academic history with term selector, separate unpaid/not yet published/no data states, no locked data in HTML or client payload, link parent to payment page. Use own/child context and invalidate on focus/reconnect and fee changes.

Tests: ties 90/90/89 -> 1/1/3, different subject counts, incomplete results, exact precision, wrong teacher scope, subject teacher exam publish denied, correct audited score before report publication, publication/unpublication, child/term separate gates, partial/full/refund sequence with actual result endpoints, server-rendering/cache/direct API leakage.

Exit gate: authorized staff publish valid results; family result access requires both publication and fully paid approved term fees, and refund immediately blocks subsequent reads. Historical results use historical configs and term-specific fees. No report card PDF exposure yet.
```

## Milestone 15 — Report cards, PDFs, promotion and session rollover

**References:** PRD §§15–16, 8.2; design.md §§6.7, 8–11.6, 12.5, 17, 21 D-07/12/13/14. **Dependency:** 10, 14.

```text
Implement Milestone 15: report card workflow, protected PDFs, student promotion and session rollover. Use actual assessment scores, ranks, attendance, fee gating and immutable historical versions. Super Admin fulfils principal comment responsibilities; no separate principal role. Predefined premium report templates with configurable approved fields and school branding; no drag-and-drop designer.

Backend: report draft/snapshot with required PRD fields (student identity, class/department/session/term, component scores, totals, grades, averages, positions, class and subject attendance, class teacher and principal comments, promotion status). Class teacher prepares/submits; Records/Super review, return with reason, approve and explicitly publish; support validated bulk approval and Super individual/bulk principal comments with author history. Flag missing/invalid inputs, scope bulk actions and show per-item errors. Resolve D-07/13 for required comment/metric definitions and correction visibility. After a student's report is published only Records/Super may correct underlying scores; reason, audit, versioned revised results/reports and explicit republication, including affected cohort ranks; never overwrite prior snapshot or silently mix incompatible ranks. Generate deterministic school-branded PDFs from approved published snapshot via durable worker; keep private in Cloudinary, stream through authorized API after a fresh result gate. No reusable public PDF URL; no-store; already downloaded files cannot be recalled. Staff read/download irrespective of fee only as authorized. Promotion: class teacher marks promoted/not promoted only final term, admins with mandatory reason per policy; preserve class history. Rollover requires explicit preview/confirmation and authorized Records/Super, valid promotion data, next session, correct repeat/promoted class placement, idempotent job/transaction strategy and history preservation. Resolve D-12 before alternative-term/mid-term production paths; do not automatically carry scores or invent mappings.

Frontend: report preparation/completeness checklist, comments, submission/review queue, return/resubmit, bulk approval and comment flows, preview, approved template settings, version/history, publication and restricted PDF download for eligible families; promotion roster and reason dialogs; rollover preview showing proposed movements/conflicts, destructive-action confirmation, progress and outcome. Mobile report view remains readable.

Tests: missing data blocks approval, role-separated publication, returned/resubmitted report, bulk scope, principal comments, teacher score edit after published report denied, admin revision and cohort consistency, PDF content matches snapshot, direct URL and cache leakage, refund re-locks later download, final-term only teacher promotion, unpromoted repeats, duplicate rollover no duplicate enrollment and old records intact.

Exit gate: complete authorized report workflow with real gated download, tested revision lock, and idempotent session transition preserving old academic/financial history. Report and rollover policy blockers stay explicitly disabled, not guessed.
```

## Milestone 16 — Communication, notifications and support

**References:** PRD §21; design.md §§6.9, 8–10.4, 13, 17, 21 D-10/11/14. **Dependency:** 03–15, outbox contracts from 01/03.

```text
Implement Milestone 16: in-app notifications, web push, email-ready adapter, teacher-parent chat, school support tickets and internal teacher notes. Messaging is separate from notifications. No SMS or unrestricted student messaging. Confirm support assignment, thread history on teacher reassignment and oversight D-11 before opening affected production threads.

Backend: durable outbox processing, idempotent event-to-notification mapping, retry/backoff and failed-job visibility, read/unread state and pagination. Automatic events: admissions/link decisions, assignments/deadlines, attendance, results/report publication, fee reminders, verified payments/failure/refunds, account status, school events. Resolve recipients at send/read time with current permissions; notification previews/push/email contain no restricted scores or sensitive child data, deep links recheck scope. Push opt-in/subscription lifecycle and in-app fallback; optional school email notification channel, separate mandatory account recovery/invite service. Authorized admin broadcasts; class teacher class parents/students; subject teacher assigned subject students only. Implement parent selected-child class-teacher conversation and class teacher to individual parent with relationship checks; school administration support separate from child context with ticket routing/status; subject teacher internal student notes to assigned class teacher, note detail separate from student profile action. Never expose internal notes to families. Scope history and attachments if permitted; no broad admin access to private threads by assumption.

Frontend: notifications inbox/bell, read state, authorized composer with audience preview, push preference; chat-style parent/class teacher conversations with empty/unavailable/reassignment states, separate support ticket interface, subject teacher note creation, class teacher notes list and detail with separate profile link. All messages connected to live API with truthful delivery states. Do not claim push/email delivery when not configured.

Tests: outbox retry/dedupe, unauthorized recipients denied, removed parent links/reassigned teacher no new access, subject teacher notes private, deep links scope and score gate, push unsupported/denied fallback, delivery failure and unread state, no sensitive preview. Real provider smoke tests only with explicit test credentials and synthetic recipients.

Exit gate: actual scoped conversations, school support and internal notes work, business events create durable in-app notifications exactly once logically, and external delivery is tested or clearly marked blocked/disabled.
```

## Milestone 17 — Integrated dashboards, settings and PWA

**References:** PRD §§22–25; design.md §§2–6, 8, 14–17, 19, 21 D-15. **Dependency:** 03–16.

```text
Implement Milestone 17: complete portal integration, role dashboards, audit interface, school settings and installable PWA. Review every route and dashboard against design.md §§3–6 and PRD §22. Reuse established design system; do not replace working screens or invent widgets.

Backend: role-specific dashboard summary endpoints with scoped aggregation, stable filters and explicit data timestamps/context; indexes and bounded query plans. Super overview user counts/status/queues/collections/audit, Finance collections/outstanding/reconciliation/refunds, Admissions registration/link/status queues, Records academic structures/calendar/review/publication/reports/promotion queues, Teacher assigned work and attendance/assignment/score tasks, Parent approved child-specific assignments/attendance/fees/messages/results only if gated, Student own subjects/tasks/attendance/fee status/results only if gated. Missing values must remain missing, not synthetic zeros or counts. Settings endpoints for school identity, branding, registration fields, academic/calendar/attendance/grading/report/fee/payment/notification configuration within permissions. Never return gateway secrets; validate branding contrast and upload. Super full audit searchable by actor/action/date/entity/context with redaction; scoped history elsewhere, broad exports disabled until D-15 approval.

Frontend: finish seven dashboards using real data and meaningful actions, route navigation, context selectors, quick actions and queues; audit UI and permitted settings, school preview in light/dark mode; responsive consistency, accessibility, mobile bottom nav and staff drawer, empty/loading/error/locked/unauthorized states. Complete PWA manifest, school identity/icons, install guidance, offline shell and reconnect behavior. Cache public static assets only; auth/private API/HTML/results/PDF/media never cached in service worker. Clear sensitive in-memory state on logout/account/child change. Do not implement offline academic/financial mutation queues or cache student data without approved design.

Tests: each dashboard's real counts vs fixtures, capability filtering, parent/child switch, no result data leaks through summaries, empty school, branding across themes, direct route guards, navigation keyboard and mobile behavior, PWA installability/offline shell/logout and cache inspection, audit redaction, settings permissions. Review key screens on 375/768/1440px.

Exit gate: all seven role experiences navigate coherently to functional permitted modules; no fake stats or unfinished feature presented as available; PWA safe on offline/reconnect and each school portal is genuinely white-labeled. Produce a route/feature coverage report against design.md.
```

## Milestone 18 — Security, end-to-end QA and deployment readiness

**References:** PRD §§25, 27–31; design.md §§14–22. **Dependency:** 01–17.

```text
Implement Milestone 18: production readiness, quality assurance and deployment preparation. First produce a traceability matrix from PRD business rules BR-001–037, acceptance criteria, design.md §17, all 18 milestones and the unresolved decision register. Verify actual code, not only status documents. Fix defects and missing required functionality; do not expand scope. Classify each requirement as passed, failed, blocked or not applicable with evidence. No unresolved critical permission, finance, data integrity or privacy defect may pass release.

Execute full automated suites and real-replica-set integration tests. Run browser E2E across all seven roles: new school provision -> invite staff -> configure session/classes/subjects -> student registers -> admission approved -> parent link approved -> teacher assigned -> subject selection -> assessment/assignment/attendance/scores/import -> fee approval -> partial payment locked -> full verified payment -> publish results -> approve report -> PDF eligible -> successful refund -> new result/PDF requests blocked -> promotion/rollover -> historical records intact. Also cover rejected/suspended/expelled accounts, no-child parent, wrong role/category, cross-class and cross-child access, concurrent guardian/payment/refund/admission/assignment writes, missing config, gateway failure and recovery. Test data is synthetic only.

Security: review JWT/refresh/revocation, cookies/CORS/CSRF, password reset, object authorization, NoSQL injection, input and upload validation, private Cloudinary delivery and gated PDFs, webhook verification, idempotency and ledger immutability, no data leaks in server rendering/cache/PWA/logs/notifications, secret scanning, dependency vulnerabilities, least-privilege infrastructure. Review school privacy/retention and privileged MFA policy D-15; record approvals rather than inventing compliance certification.

Quality: WCAG 2.2 AA-oriented automated and manual checks (keyboard, focus, contrast, labels, error announcements, screen reader paths), responsive tests on phone/tablet/desktop, both themes, slow/failed network, realistic synthetic school of 1,500–3,000 students. Use design.md §14.2 proposed targets for measured performance review; document workload/concurrency, actual latency/error rates and bottlenecks. Test worker retry and queues for imports, PDFs, notices and reconciliation. Validate indexes and resource limits. Do not claim load or device coverage that was not tested.

Deployment: verify managed frontend, Express/worker, MongoDB replica set and private Cloudinary plan/provider/regions, Paystack sandbox, email/push, domain/TLS and cookie topology. Provide per-school provisioning, environment variables/secrets checklist, CI/CD staging pipeline, health/monitoring/alerts, backup/restore rehearsal in disposable environment, safe migrations, rollback strategy, incident/runbook and operations handoff. Separate development, staging and production credentials/databases. Do not provision paid services or deploy to production without explicit authorization. Resolve D-14/15 and all relevant policy blockers with owner before launch; do not weaken gates.

Exit gate: actual passing critical acceptance and integration/E2E/security tests, release checklist, reproducible staging setup and backup/restore evidence, explicit unresolved external/provider/policy risks. Produce a go/no-go recommendation with evidence. If tests, credentials, accessibility review or recovery rehearsal are missing, state the gap and do not label the product production-ready. Stop for owner sign-off and pilot school review.
```

---

## Review prompt — use after every milestone, before approving the next

```text
Act as an independent senior full-stack reviewer of the current EduPortal milestone. Read the original PRD, design.md, the milestone prompt, current git diff and implementation-status.md. Review actual code and run the relevant tests, not merely trust the implementing agent's summary. Verify frontend/backend integration, permissions and scope, database invariants and concurrency, error handling, data privacy, responsive design and accessibility, and regression risk. Inspect whether business rules were invented, confirmed requirements skipped, credentials committed, fake production successes added, or tests weakened to pass. Classify findings as critical/high/medium/low with file and line references, reproduction steps and expected behavior. Run exact commands and report actual outcomes and any unavailable tests. Do not advance to the next milestone. First present findings; after my approval, fix the confirmed defects without unrelated rewrites, rerun tests and update the milestone status. A milestone with unresolved critical/high findings is not approved.
```

## Handoff prompt — use when moving to a new AI session

```text
Continue the existing EduPortal project without restarting or re-scaffolding it. Read design.md, the original PRD, docs/implementation-status.md, docs/decisions.md, API contract, README and relevant repository code. Inspect git status, latest commits and previous test evidence. Summarize verified current milestone, completed functionality, blockers and next dependency. Distinguish actual code/test evidence from documentation claims. Follow the master operating rules. Do not alter earlier decisions or start new work until I give the next milestone prompt.
```

## Owner's review checklist

Before approving any milestone, verify: the web application runs against its actual API and database; expected roles can perform their intended workflow and other roles cannot; validation and failure states are real; light/dark and mobile/desktop screens are usable; old records and prior workflows remain intact; tests have actually run; credentials are not committed; blockers are documented; and the agent stopped at the requested scope. For financial milestones, verify all payment/reversal/refund/idempotency and result access tests before exposing any family score or PDF. Approve with an explicit message such as `Milestone 07 approved. Proceed with Milestone 08 using the master rules.`
