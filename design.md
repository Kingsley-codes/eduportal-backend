# EduPortal — Product Design & System Architecture

**Version:** 1.0 | **Status:** Implementation design baseline | **Date:** 8 December 2026  
**Source:** School Management System PRD v1.1 (19 November 2026), supplemented by the product owner's confirmed EduPortal design decisions.  
**Audience:** Product designers, frontend/backend developers, QA engineers and AI coding agents.  
**Scope:** Entire product; delivery in phases. This is a design specification, not an implemented or tested system.

## 0. How to use this specification

- **MUST** is mandatory; **SHOULD** is the recommended implementation unless a justified exception is documented; **MAY** is optional.
- Product-owner decisions in §1 supersede conflicting older PRD wording. Other PRD requirements remain in force. The source PRD is not modified by this document.
- Proposed implementation choices (including numeric limits, route names, collection names, libraries not explicitly selected, UX copy and operational targets) are defaults to review, not newly confirmed business rules.
- If a school policy is not settled in §1 or the PRD, do not invent a production rule. Use the decision register in §21, document the dependency and implement only unaffected work.
- UI permission checks improve usability; the Express API is authoritative. Client data, navigation state, user-selected roles and gateway responses cannot establish permissions.
- Implement vertically by workflow, including permissions, failure states, data integrity, audit history, accessibility and responsive behavior. Never implement a visually complete screen backed by fabricated success states.

## 1. Product direction and decisions

EduPortal is a standalone, configurable school management platform for premium private and international secondary schools in Nigeria. Its goal is to make academic, administrative, financial and communication work reliable and simple, without sacrificing the sophistication expected of a premium institution. The platform must be adaptable to primary schools and alternative academic systems in the future.

### 1.1 Confirmed product decisions

| Area | Decision |
| --- | --- |
| Product / scope | EduPortal; complete UI/UX and technical design; entire PRD designed now, implemented in phases |
| Visual direction | Premium, original, understated; burgundy and ivory default palette; wordmark; Plus Jakarta Sans |
| Branding | Complete school white-labelling; school name, logo and colours in deployed portals; no visible EduPortal attribution by default |
| Themes | Light and dark |
| Navigation | Dual desktop sidebar for staff; simpler distinct parent/student layouts; adaptive mobile navigation; balanced density |
| Public entry | School-branded welcome page; separate login screens for parent, student, teacher and admin categories |
| Teacher workspace | Switch between class and subject teacher contexts, subject to assignments |
| Onboarding | Multi-step registration wizard |
| Communication | Conversation-style teacher/parent messaging; ticket-style school support |
| Customisation | School branding and operating configuration; not arbitrary dashboard layout builders |
| Frontend | Next.js + TypeScript, customised shadcn/ui, Tailwind CSS, Lucide |
| Backend | Node.js + Express (TypeScript proposed for consistency) |
| Database | MongoDB; separate deployment and database per school |
| Authentication | JWT, secure HTTP-only cookies |
| Media | Cloudinary, protected delivery |
| Hosting | Managed frontend, backend and database; Vercel frontend, managed Node.js service and MongoDB Atlas proposed |
| Mobile | Responsive web app and installable PWA; no native app in initial scope |
| Design capacity | Approximately 1,500–3,000 students per school |
| Registration | Student photo optional at initial registration; first guardian address required; DOB, gender, previous school and emergency contact collected; emergency contact name, relationship and phone mandatory, email optional |
| Principal | Super Admin fulfils principal-comment responsibilities; no dedicated Principal role |
| Assessments | Subject teachers configure their assigned assessments directly, subject to constraints; no pre-approval workflow |
| Ranking | Equal weighting across registered subjects; competition ranking for ties |
| Fees | Approved active-term fee structures locked; no exceptional in-place correction; amount-based partial payments |
| Guardian linking | Admission number and authorised staff review; no mandatory supporting documents |
| Report cards | Premium predefined templates with configurable branding/fields; no drag-and-drop builder |
| Class structure | Distinct class levels and arms |
| Published report corrections | Once report card is published, only authorised admin can correct underlying scores; audited correction workflow |
| Attendance | Unrecorded until explicitly saved; unchecked students count absent upon save |

### 1.2 Explicit PRD overrides and reconciliations

| Original PRD | Effective design |
| --- | --- |
| §5, OD-01: photo requirement open | Photo optional at registration; no assumed mandatory later deadline. Teacher onboarding photo requirement unchanged. |
| OD-02/03: guardian address and extra fields open | First guardian address required; additional fields collected as above. Requiredness for DOB/gender/previous school remains to be confirmed; proposed optional by default. |
| OD-04/09: weighting open | Equal subject weighting only for initial product. Do not expose a weighted ranking setting. |
| OD-05: principal access open | Super Admin writes individual and bulk principal comments; no eighth role. |
| OD-06: active fee correction open | Active-term fee structures locked for everyone. Financial ledger corrections remain available but cannot rewrite fee line items. |
| OD-07/08 | Basic link verification; teachers directly configure 100-mark structures. |
| §§10–11: teachers may edit published scores | Applies to published assignment/test/exam scores before a report card is published. Once a report card for that student/term is published, only Super/Records Admin may correct its scores; preserve old report versions and require explicit revised publication. |
| §13: unchecked attendance absent | Only after register submission. A missing register is not absence. |
| §7: class-subject uniqueness | Interpret instructional class as an arm, e.g. JSS1 Gold. Department-specific subjects may be offered within an arm; no duplicate teacher for the same arm-subject-session-term. |
| §8/16: Third Term | Default three-term system; use designated final term for promotion and rollover if an alternative term structure is configured. Confirm this interpretation before enabling non-three-term schools. |
| §3.3/3.6: rollover authority | Super and Records Admin can prepare and execute a confirmed rollover, in accordance with §§3.6, 8.2; Super Admin retains full access. |

### 1.3 Design principles

1. **Clarity over decoration:** every component must support a task, decision or meaningful state.
2. **Institutional confidence:** measured typography, strong alignment, restrained colour and visible provenance for sensitive records.
3. **Role-specific simplicity:** a parent sees what matters to their child; staff see the tools and queues required for their work.
4. **Context before action:** explicitly identify student, arm, subject, session and term before operations that affect records.
5. **Trust and accountability:** distinguish pending, verified, approved and published; make irreversible effects explicit.
6. **Mobile parity without desktop imitation:** provide a usable workflow on phones; adapt tables rather than shrinking them.
7. **Inclusive by default:** WCAG 2.2 AA target; no colour-only meaning; clear language; low-bandwidth resilience.

### 1.4 Non-goals

No shared multi-tenant database, generic public school marketplace, payroll, inventory, transport, hostel management, timetable engine, live video classes, SMS, social feeds, native apps, configurable permission builder, drag-and-drop dashboard designer, or weighted ranking in this release. A future feature must be approved separately rather than inferred from common school software.

## 2. Visual identity and design tokens

### 2.1 Creative direction

**Burgundy & Ivory — contemporary academic heritage.** The reference is an original, modern academic institution identity: warm neutral canvas, ink-like headings, rich wine accents, disciplined borders and high-quality typesetting. Avoid making it resemble a luxury retail site or a colourful children's LMS. The interface is calm and functional, with premium detail in spacing, hierarchy and consistency.

EduPortal's product-level wordmark is `EduPortal`, in Plus Jakarta Sans 700 with restrained tracking (-0.025em). No invented crest, graduation cap or book logo. In white-labelled deployments show the school's own identity, not EduPortal branding. If school logo is unavailable, use a text-only school name; no fabricated crest. Reserve EduPortal's wordmark for the vendor's own materials or development placeholders. School logos and names must also appear in auth, manifest, emails (if enabled) and report PDFs.

### 2.2 Colour primitives

| Token | Value | Usage |
| --- | --- | --- |
| wine-950 | `#2C101D` | Light-mode brand rail / deep accent |
| wine-900 | `#3D1729` | Strong brand background |
| wine-800 | `#521F35` | Original primary brand |
| wine-700 | `#6B2B46` | Hover and emphasis |
| wine-600 | `#843954` | Secondary accent |
| wine-500 | `#9B4763` | Decorative accent, not default small text |
| wine-300 | `#D697AC` | Dark theme accent |
| wine-200 | `#E8BCCC` | Dark theme strong hover |
| wine-100 | `#F0E3E7` | Selected backgrounds |
| wine-50 | `#F8EFF2` | Subtle tint |
| ivory-50 | `#FCF9F5` | Light canvas |
| ink-950 | `#211A1E` | Light body text |

### 2.3 Semantic tokens

Never use primitive colours directly in feature components. Use semantic tokens (`bg-background`, `text-foreground`, `bg-primary`, etc.). Map shadcn aliases and chart tokens centrally. Values below are proposed production defaults; ensure actual foreground/background combinations pass contrast checks, including school overrides.

| Token | Light | Dark | Purpose |
| --- | --- | --- | --- |
| background | `#FCF9F5` | `#171417` | App canvas |
| surface | `#FFFFFF` | `#211C20` | Cards, dialogs, tables |
| surface-subtle | `#F5F0EC` | `#2A2429` | Sidebars, inactive tabs |
| surface-raised | `#FFFFFF` | `#302930` | Menus, popovers |
| foreground | `#211A1E` | `#F5EDF1` | Primary text |
| muted-foreground | `#655B60` | `#C0B2BB` | Secondary text |
| border | `#E5DCD9` | `#493D46` | Subtle separators |
| input-border | `#94848A` | `#8D7C86` | Input boundaries |
| primary | `#521F35` | `#E8BCCC` | Primary action |
| primary-foreground | `#FFFFFF` | `#321321` | Primary action text |
| primary-hover | `#3D1729` | `#F0CDD9` | Action hover |
| accent | `#F0E3E7` | `#412834` | Selected surface |
| accent-foreground | `#521F35` | `#F0CDD9` | Selected text |
| rail | `#2C101D` | `#21141C` | Staff icon rail |
| rail-foreground | `#F8EFF2` | `#F8EFF2` | Rail icons/text |
| focus | `#843954` | `#E8BCCC` | Focus ring |
| success | `#166534` | `#86D5A0` | Verified, approved |
| success-bg | `#E9F6ED` | `#193326` | Success tint |
| warning | `#854D0E` | `#F5CB80` | Pending, attention |
| warning-bg | `#FFF3D9` | `#392C1B` | Warning tint |
| danger | `#B42318` | `#FDA29B` | Rejected, failure |
| danger-bg | `#FDECE9` | `#432323` | Error tint |
| info | `#1D4E89` | `#A6CAFA` | Information |
| info-bg | `#EAF1FA` | `#24364D` | Info tint |

Example CSS foundation (adapt to chosen Tailwind release; do not duplicate theme values in components):

```css
:root {
  color-scheme: light;
  --background: #fcf9f5;
  --foreground: #211a1e;
  --card: #ffffff;
  --card-foreground: #211a1e;
  --popover: #ffffff;
  --popover-foreground: #211a1e;
  --primary: #521f35;
  --primary-foreground: #ffffff;
  --secondary: #f5f0ec;
  --secondary-foreground: #211a1e;
  --muted: #f5f0ec;
  --muted-foreground: #655b60;
  --accent: #f0e3e7;
  --accent-foreground: #521f35;
  --border: #e5dcd9;
  --input: #94848a;
  --ring: #843954;
  --destructive: #b42318;
  --radius: 0.5rem;
}
.dark {
  color-scheme: dark;
  --background: #171417;
  --foreground: #f5edf1;
  --card: #211c20;
  --card-foreground: #f5edf1;
  --popover: #302930;
  --popover-foreground: #f5edf1;
  --primary: #e8bccc;
  --primary-foreground: #321321;
  --secondary: #2a2429;
  --secondary-foreground: #f5edf1;
  --muted: #2a2429;
  --muted-foreground: #c0b2bb;
  --accent: #412834;
  --accent-foreground: #f0cdd9;
  --border: #493d46;
  --input: #8d7c86;
  --ring: #e8bccc;
  --destructive: #fda29b;
}
```

School theming: store validated branding config (school display name, logo asset, optional secondary logo, primary/secondary brand colours, contact information). Generate compatible light/dark semantic pairs; require 4.5:1 for normal text, 3:1 for large text and meaningful non-text controls. Use stable semantic warning/success/error colours, not arbitrary school colours. If a palette fails validation, show a preview with a suggested accessible replacement; do not save invalid combinations. Default theme follows system; user may choose light/dark/system; persist non-sensitive preference only. Report PDFs always use print theme.

### 2.4 Typography

Use Plus Jakarta Sans, preferably self-hosted through Next.js font handling; fallback `Arial, sans-serif`. Use tabular numerals for scores, money, counts, tables and dates. Never use a different font for every feature.

| Style | Size / line height | Weight | Use |
| --- | --- | --- | --- |
| Display | 40/48 px (mobile 32/40) | 700 | Public welcome page only |
| Page H1 | 28/36 (mobile 24/32) | 700 | Page heading |
| Section H2 | 20/28 | 650–700 | Sections |
| H3 | 16/24 | 600 | Card titles, dialogs |
| Body | 14/22 staff; 16/24 parent/student | 400–500 | Main content |
| Label | 13/20 | 600 | Form labels |
| Table | 13–14/20 | 400–500 | Data-heavy workspaces |
| Caption | 12/18 | 400–500 | Supplemental metadata, never critical alone |
| KPI | 30/38 | 700 | Key number with label and scope |

### 2.5 Spacing, shape and elevation

4px base spacing: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64. Use 24–32px desktop page gutters, 16px mobile; 16–24px card padding; 12–16px dense controls. Radii: 4px tiny; 8px controls/cards; 12px dialogs; pill only for short status chips. Borders are 1px. Default cards have no shadow; popover shadow `0 4px 16px rgba(33,26,30,.10)`; dialog shadow `0 16px 48px rgba(33,26,30,.18)`. No glassmorphism, excessive gradients or floating cards. Focus ring 2px plus 2px offset; keep clearly visible on both themes.

Icons: Lucide, 18–20px standard, 24px mobile navigation; consistent 1.75–2 stroke. Pair with labels for non-obvious actions; icon-only buttons have accessible names and tooltips. Never use emoji as functional status icons. Motion: 120–180ms feedback, 200–250ms panel transitions, reduced-motion support. Avoid continuous animations and distracting chart entry effects.

## 3. Layout, navigation and responsive system

### 3.1 Breakpoints and application shells

| Viewport | Layout |
| --- | --- |
| <640px | Single column, 16px gutter, 44px touch targets; parent/student bottom navigation; staff drawer |
| 640–1023px | Tablet, two-column summaries when content fits; staff rail optional and drawer secondary nav |
| 1024–1279px | Staff 64px rail + collapsible 224px secondary sidebar; 24px content gutter |
| ≥1280px | Full staff shell (64 + 232px sidebar), 64px header, 32px gutter; flexible content grid |
| ≥1536px | 12-column staff grid; allow wider operational tables; prose/detail pages max ~1200px |

Staff shell: icon rail represents broad module groups; secondary navigation shows the current group's permitted pages. Sidebar collapses with preference persistence. Rail icon active indicator, text label/tooltip; no duplicate groups. Header includes breadcrumb, context selector (session/term when relevant), notifications, theme and account menu. No mandatory global search until permission-aware search is implemented; provide module search from launch. On mobile, one accessible drawer exposes both navigation levels; no two permanent sidebars. Never hide core functionality because viewport is narrow.

Parent/student shell: school logo/name, contextual title, notifications, profile. Desktop light single sidebar (200–224px), page canvas max 1200px; mobile bottom navigation with at most five destinations and an accessible More menu. Child switcher persists within parent portal, visible at top of child-scoped pages. Student portal does not include parent payment controls. Staff navigation may use compact tables; parent/student use clear summaries and drill-down.

```text
Desktop staff (example, 1440px)
┌──────┬───────────────────┬─────────────────────────────────────────────┐
│ Rail │ School / section  │ Breadcrumb       Term ▾  Bell   Account ▾ │
│      │ Overview          ├─────────────────────────────────────────────┤
│      │ Students          │ Page title                        [Action] │
│      │ Parent links      │ Context / filter bar                       │
│      │ Status history    │ ┌───────────┐ ┌───────────┐ ┌───────────┐ │
│      │                   │ │ KPI       │ │ KPI       │ │ KPI       │ │
│      │                   │ └───────────┘ └───────────┘ └───────────┘ │
│      │                   │ Records / work queue / detail             │
└──────┴───────────────────┴─────────────────────────────────────────────┘
```

### 3.2 Context rules

- Staff academic pages always show session, term, arm and subject as applicable. Historical contexts are visibly labeled; never silently edit a prior term.
- Teacher workspace switch: `Class teaching` / `Subject teaching` only if both assignments exist. Select active assignment and show its scope; no access expansion on switch. Reset incompatible filters on switch; warn about unsaved changes.
- Parent child switch: linked active/approved children only; each child has independent term and fee state. Clear cached scoped UI on switch, reload authorised data, never briefly display another child's details.
- Session/term selector defaults to active term; changing it must refetch results, fees, calendar and scoped records. Shareable list filters in URL, never put personal data or secrets in URLs.
- Use contextual breadcrumbs, e.g. Academics / Results / JSS1 Gold / English. Back preserves filters and scroll where possible.

### 3.3 Navigation groups and routes

Routes below are proposed stable frontend paths. `[id]` represents opaque resource identifiers, not student admission numbers or email addresses. All admin variants share a shell and use entitlement-filtered navigation. Every direct route must independently check access. A dash indicates no access, not an empty menu.

| Group / pages | Super | Finance | Admissions | Records | Teacher | Parent | Student |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Overview `/[portal]/dashboard` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| People: students, applications, links | All | Fee-related read subset | Manage | Academic read subset | Assigned only | Own children | Self |
| People: teachers / admins | Manage | — | — | Teacher assignments read/manage | Own | — | — |
| Academics: levels, arms, departments, subjects, sessions, calendar, assignments | All | Class filters only | Class selection read | Manage | Assigned | Child calendar/assignments | Own |
| Attendance | Oversight | — | — | Academic oversight | Assigned edit | Child view | Own view |
| Assessment / scorebook | All | — | — | Review/override | Assigned edit | Published, gated | Published, gated |
| Reports / promotions | All | — | — | Manage | Class prepare/submit | Published, gated | Published, gated |
| Finance: fees / payments / refunds | All | Manage | — | No ledger access | — | Own child fees/pay | Own fee status |
| Communication | Admin channels | Allowed admin channels | Allowed admin channels | Allowed admin channels | Assigned | Own threads/support | Notifications |
| Audit / settings | Full | Own workflows only, proposed | Own workflows only, proposed | Own workflows only, proposed | Context history if permitted | — | — |

`/admin/*` navigation groups: Overview, People, Academics, Attendance, Results, Finance, Communication, Settings. For each group show only authorized pages. Full audit module is Super-only; other workflow histories are limited to records their role can access, pending audit-visibility policy. `/teacher/*`: Home, My Classes, My Subjects, Assignments, Attendance, Scorebook, Reports (class teacher), Communication. `/parent/*`: Home, Children, Academics, Fees, Messages, Notifications, Profile. `/student/*`: Home, Subjects, Assignments, Attendance, Results, Calendar, Notifications, Profile. Mobile parent bottom: Home, Academics, Fees, Messages, More; student: Home, Subjects, Assignments, Results, More. Staff settings and account items in header/footer, not scattered.

## 4. Component and interaction specification

Build shared components on customised shadcn/ui primitives; never use stock shadcn styling unmodified as the visual identity. All components have loading, disabled, focus, hover and error states where appropriate. Use semantic HTML and accessible headless primitives. Proposed supporting libraries: TanStack Query for server state, TanStack Table for operational tables, React Hook Form + Zod for form UX, Recharts for justified data charts. Backend validates all input independently.

| Component | Behavior / specification |
| --- | --- |
| Button | Primary solid burgundy, secondary outline, tertiary ghost, destructive explicit; 40px standard, 44px touch; one dominant primary action per section; spinner + disabled duplicate submission; keep label meaningful |
| Input / Select | Visible labels, 40–44px height, helper text and inline error; use appropriate input types, autocomplete and inputmode; searchable select for large student lists; no placeholder-only labels |
| Status chip | Small tint + icon/text; never use colour alone; separate approval, publication, account, payment and refund states |
| DataTable | Server filters/sort/pagination, sticky headers, select rows, bulk toolbar, column visibility for authorized columns, row actions, empty/loading/error; default 25 rows, optional 50/100 proposed; no sensitive data in hidden columns |
| Summary card | Label + key value + contextual period; optional meaningful trend; no decorative analytics. Show unknown as em dash, not 0 |
| Context bar | Session / term / arm / subject selectors; selected context stays visible on scrolling large matrices; mobile collapses into named chips/filter sheet |
| Tabs | Underline or segmented tabs for related data; count when helpful; retain deep link; permissions evaluated per tab |
| Dialog / drawer | Dialog for short decisions; detail page or side sheet for reviewing records; full-screen mobile sheet for complex tasks; trap focus and restore on close |
| Destructive confirmation | Specific item, affected scope, consequence, reason where needed; typed confirmation for expulsion/rollover; never use generic “Are you sure?” alone |
| Wizard | Step title, current step number, step validation, back/continue, summary before submission; sensitive drafts server-side only with expiry; draft support proposed, avoid localStorage PII |
| File uploader | File count, type/size guidance, upload progress, thumbnails, reorder/remove before final submit, retry one file, mobile camera/gallery selection, scan/validation status |
| Empty state | Distinguish no records, no matches, no assigned scope, not yet published and access restricted; relevant next action only |
| Toast / alert | Short non-critical confirmation, screen reader live announcement; use persistent inline alerts for payment/refund state, validation, partial failure and access locks |
| Calendar | Month/list views, term range and event type labels; responsive agenda on phone; school day vs non-school day distinction |
| Chart | Label, units, period, accessible table/summary; categorical palettes with adequate contrast, no 3D/pie for precise comparisons; show meaningful data only |
| Audit timeline | Actor, action, timestamp, reason, before/after when authorized; filter and immutable event reference; mask sensitive values |
| Money display | `₦150,000.00` when precise; tabular alignment; distinguish zero vs unavailable; no JS floating-point accounting |
| Report preview | Print-like preview, zoom, page navigation; only authorized and eligible users can receive score data or files |

### 4.1 Standard page pattern

Title + short descriptive subtitle (only when needed); breadcrumb for depth; primary action aligned to title; context bar; actionable summary (optional); main table/list/detail; pagination and persistent error state. Details use identity summary and tabs. Use skeletons that match actual content and never expose stale unauthorized content. Failed loads offer Retry; offline banner explains connectivity. Disable a control only with explanation when discoverability matters; hide actions never permitted. On server conflict keep draft, show changed state, let user reload or reconcile rather than silently overwrite.

### 4.2 Status vocabulary

| Domain | States / visual intent |
| --- | --- |
| Account | Pending (amber), Active (green), Suspended (amber), Expelled (red); admission Rejected separately |
| Parent link | Pending, Approved, Rejected, Removed; only approved active relationship grants access |
| Assignment submission | Pending, Submitted, Overdue, Graded; publication state separate |
| Assessment/publication | Draft / Published / Unpublished; score completeness separate from publication |
| Report card | Draft, Submitted for review, Returned, Approved, Published; revised draft version separate |
| Fee structure | Draft, Pending approval, Rejected, Approved; active-term locked indicator |
| Payment | Pending verification, Successful, Failed; original status preserved, derived refund/reversal labels shown separately |
| Refund | Requested, Processing, Successful, Failed (mapped from provider); partial/full is amount classification |
| Result access | Available, Not published, Locked — outstanding fees, Restricted — account/relationship; no leaked grades |
| Attendance | Unrecorded, Present, Absent, Not a school day; do not treat missing data as absent |
| Support ticket | Open, In progress, Resolved, Closed (proposed workflow) |

### 4.3 Localization and copy

Use clear Nigerian English, `en-NG`, NGN, school timezone default `Africa/Lagos`, dates `8 Dec 2026` and explicit times (`1:30 pm`). Store UTC timestamps; calendar dates use school-local YYYY-MM-DD. School-defined terminology (class/grade/year, terms, department names) via configuration, not hardcoded labels. Use verbs: `Approve admission`, `Submit report cards`, `Verify payment`, `Record refund`, `Save attendance`. Avoid blaming students for fees; example: “Results for this term are currently unavailable. An outstanding fee balance remains.” Display only authorized balance details; student sees fee status, parent sees payment CTA.

## 5. Role dashboards and screen inventory

All dashboard metrics must be real, scope-filtered and labeled with their period. No arbitrary demo values in production. Suggested widget ordering below defines initial design; change only with design review. Main KPIs link to filtered actionable lists. For wireframe examples, see §6.

### 5.1 Super Admin — `/admin/dashboard`

Purpose: overview of school operations, cross-module approval and accountability.

- Header: school context, active session/term, critical operational warnings (no active term, failed rollover, payment integration failure) when applicable.
- KPI row: active students, active teachers, approved linked parents, active admins; distinguish pending admissions and suspensions separately.
- Action queue: pending admission and link approvals, future fee approvals, report approvals, flagged reconciliation or failed jobs. Each card links to permitted queue.
- Finance snapshot: verified net collections, outstanding balance, online/manual breakdown for selected term. Define net collections and exclusions in tooltip.
- Academics snapshot: arm counts, assessment/report completeness, publication progress; no misleading average across unlike terms.
- Recent audited activity and quick actions: create teacher/admin, review fee proposals, open audit, school settings.

### 5.2 Finance Admin — `/admin/dashboard` (finance entitlement)

KPIs: net collected, outstanding, verified online/manual collections, pending verification. Collection chart with term/date filter, transaction work queue, refunds and reconciliation exceptions. Actions: record offline payment, create future fee structure, reconcile transaction. Never display scores or report content; may see name/admission no./arm where necessary to identify payer/student. Fee approval action is Super-only.

### 5.3 Admissions Admin

KPIs: pending applications, approved/rejected this period, pending links, current suspensions. Two prioritized queues: admission reviews and link requests. Recent student status changes. Quick actions: search student, review registration, manage parent relationships. No scores, report approvals or full financial ledger.

### 5.4 Records Admin

KPIs: active class arms, subjects, incomplete assessment structures, submitted reports, promotion completeness. Work queues: unassigned subjects, score validation exceptions, pending report cards, academic calendar/session tasks. Academic records available regardless of payment state. No teacher/admin account creation or role changes.

### 5.5 Teacher

First choose workspace when assigned multiple responsibilities. Class workspace: assigned arm, attendance today, pending reports, parent messages, subject teacher notes, subject selection deadline and enrollment issues. Subject workspace: assignment list, submissions to grade, assessment setup, score completeness, subject attendance, permitted publication controls. Show actionable links for current assignment only. No arbitrary school-wide analytics; class teacher sees permitted academic summaries for their class. Suspended teacher: explicit restricted banner; prohibit mutations; read access policy limited as in §21.

### 5.6 Parent

Top: greeting, approved child switcher (name, photo fallback, class/department), current session/term. If zero links, show link-child action and pending/rejected request list, no academic placeholder values. Selected child dashboard: attendance summary, assignments due, term fee balance and `Pay fees`, published results availability, recent school announcements, teacher/support messages. Fee-related access state is computed independently per child and term. Historical data via term picker. A pending request never shows child records.

### 5.7 Student

Top: greeting, class/department/admission number after activation, term. Priorities: due assignments and submission status, subject selection deadline, attendance summary, results availability, school calendar/notifications. Pending account shows application status, not normal academic dashboard. Suspended account shows read-only state and disables submissions, changes and other restricted actions. Expelled account cannot authenticate.

## 6. Screen-level design and wireframes

These are functional layout specifications, not pixel-perfect Figma frames. Apply §2–4 to every screen. For each list include server-side search, scope-aware filters, loading/empty/error states and an authorized detail view. Each form includes validation, unsaved-change protection and a clear submit result. Route labels below are suggestions; use consistent nested routing.

### 6.1 Public entry and account flows

| Screen / route | Required content and interactions |
| --- | --- |
| `/` school welcome | School crest/name, concise welcome, four portal entry links, support contact, restrained warm ivory canvas. No generic SaaS pricing/marketing or vendor branding. Mobile: stacked portal entries. |
| `/student/login`, `/parent/login`, `/teacher/login`, `/admin/login` | School identity, role label, email/password, show password, forgot password, sign in, appropriate registration link (parent/student only), change portal link. No login role selector that grants a role. |
| `/student/register` | 1 Account and personal details; 2 academic placement; 3 guardian information; 4 emergency contact and optional photo/additional fields; 5 review and submit. Server validates school-defined fields; pending confirmation page. |
| `/parent/register` | Account/profile details, optional link step (admission number(s), limited verification preview, remove incorrect candidate), review/submit. Account active; child access independently pending. |
| `/student/application` | Status, submitted date, next step, contact school; approved state offers sign-in/dashboard; rejected state shows permitted explanation. No admission number before approval. |
| `/auth/setup-password` | Secure single-use staff invitation link; password + confirmation, expired/invalid/reused link state, request support; teacher completes profile/photo. |
| `/auth/forgot-password`, `/auth/reset-password` | Email request with generic acknowledgement; expiring reset link (proposed method); new password + confirmation; revoke previous sessions on success. |
| `/[portal]/profile` | Personal details, permitted edit fields, photo, password/security, theme and notification preferences. Official school record fields read-only unless role permits change. |
| Access denied / not found | Neutral message, permitted destination, support; do not reveal existence of another student's record. Expelled/suspended admin login denied with safe guidance. |

Student registration field grouping: required full name, email, residential address, intended class, department if applicable; optional student phone/photo; at least one and at most two guardians; guardian 1 name, phone and address required, email optional. When second guardian is added require minimum name/phone (address requiredness for optional second guardian proposed same as first, confirm §21). Emergency name, relationship and phone mandatory, email optional. Collect DOB, gender and previous school; requiredness configurable until confirmed. A guardian's contact record does not automatically create or link a parent login. Student password and confirmation are required account inputs; never show password in review.

Registration conditional UI: class selector first level then arm if school allows self-selection (otherwise staff assigns during approval); show department only where configured. Draft progress server-side if implemented; unsubmitted drafts are private and expire. Admission preview shows only details needed to verify the child; rate-limit searches, do not show full profile, address, grades or guardian contacts before approval. Rejected request can be resubmitted subject to staff policy; no duplicate concurrent requests.

```text
School welcome (desktop)               Student registration
┌─────────────────────────────┐       ┌─────────────────────────────┐
│ [School logo] School name   │       │ School name    Student portal│
│ Welcome to your school      │       │ Step 2 of 5 • Academic       │
│ portal                      │       │ [1 ✓] [2] [3] [4] [5]        │
│ [Student]     [Parent]      │       │ Intended class [Select ▾]    │
│ [Teacher]     [Admin]       │       │ Department     [Select ▾]    │
│ Need help? Contact school   │       │ [Back]            [Continue] │
└─────────────────────────────┘       └─────────────────────────────┘
```

### 6.2 People and admissions

| Route (admin unless stated) | Layout and actions |
| --- | --- |
| `/admin/admissions` | Pending/approved/rejected tabs; submitted date, applicant, intended class/dept, contact completeness, status; row opens review; no bulk blind approvals. |
| `/admin/admissions/[id]` | Personal, guardian, emergency, class/department and photo blocks; editable corrections with diff, optional photo placeholder, approve/reject confirmation. Approval allocates admission number and enrollment atomically; rejection reason and notification. |
| `/admin/students` | Name/admission no./class level/arm/department/session/status filters, photo/name, status, enrollment; role-limited columns. |
| `/admin/students/[id]` | Identity header, admission no., current class, status; tabs Profile, Enrollment history, Subjects, Guardians, Attendance, Academic results, Fees, Status history, as permitted. Sensitive emergency data limited to need-to-know. |
| `/admin/students/[id]/status` | Suspend (reason/start/end), reinstate, expel with confirmation; timeline shows actor, previous/new status, dates, reason. Expelled record is historical, not deleted. |
| `/admin/parents`, `/admin/parents/[id]` | Search parents; contact and approved/pending links, link history, correction/removal/reassignment only Admissions/Super. No full student records by association unless separately entitled. |
| `/admin/parent-links` | Pending queue, candidate identity, existing guardian count, requestor details, approve/reject; enforce maximum two; conflict if another reviewer fills last slot. |
| `/teacher/parent-links` | Assigned class initial link reviews/creation only, no change/remove existing approved relationship. |
| `/parent/children` | Approved children list, pending/rejected requests, link another child; no navigation into pending records. |
| `/admin/teachers`, `/admin/teachers/[id]` | Super manages profile, invitation, status and role responsibilities. Records Admin sees permitted assignment information through academic module, not account creation controls. |
| `/admin/admins`, `/admin/admins/[id]` | Super-only list, invitation, fixed role selection, activation/suspension/expulsion, status history; protect last active Super Admin as proposed safety guard. |

### 6.3 Academic structure, calendar and subject enrollment

| Route | Content and action |
| --- | --- |
| `/admin/academics/levels` | Configurable names/order, active/inactive, department applicability; add/edit/deactivate. Historical references preserved. |
| `/admin/academics/arms` | Group by level; e.g. JSS1 Gold/Blue; assigned class teacher, student count, department filters; details and assignment links. |
| `/admin/academics/departments` | School-defined department names, applicable levels, active status; edit availability without rewriting old enrollment. |
| `/admin/academics/subjects` | Subject code/name, active status, optional/compulsory offerings; class/department-specific configuration separate from subject catalog. |
| `/admin/academics/teacher-assignments` | Matrix/list by arm, subject and term; select existing active teacher, show current assignment and conflict; one teacher per arm-subject-term; preserve history when replaced. Class assignments separate. |
| `/admin/academics/sessions` | Session list, active term, status, create next session; configurable term names/order, date validity and overlap checks. |
| `/admin/academics/calendar` | Month/agenda, selected term and day categories: resumption, instruction, revision, exams, holidays, closing, extensions; instructional days/weeks summary; warn if calendar edit affects saved registers. |
| `/teacher/classes/[id]/subjects` | Assigned arm offerings, compulsory/optional and department scope, selection deadline, roster; manual changes require reason and record prior/new selection. |
| `/student/subjects` | Compulsory selected/locked; optional choices eligible for class/department only; deadline and submit; after deadline show teacher contact guidance, no self edits. |
| `/[portal]/calendar` | Read-only school agenda scoped to role, current term highlighted; no attendance on weekends/holidays. |

### 6.4 Assignment and grading screens

| Route | Content and action |
| --- | --- |
| `/teacher/assignments` | Subject/arm/term context; title, max, due, draft/published state, submitted/graded counts; create/edit draft, publish with confirmation. |
| `/teacher/assignments/new`, `/teacher/assignments/[id]/edit` | Title, instructions, due date/time, subject assessment slot, maximum mark inherited from valid assessment structure, preview; prevent exceeding configured slots. |
| `/teacher/assignments/[id]` | Details, student submission roster, status filters, grade queue; edit publication according to permitted policy. |
| `/teacher/assignments/[id]/submissions/[studentId]` | Student identity, upload timestamps, up to five images in viewer with zoom/rotate, score/max and feedback, previous/next student; audited correction after score publication if report not locked. |
| `/student/assignments` | Due/overdue/submitted/graded list, subject filters; distinguish graded from score visible (fee + publication checks). |
| `/student/assignments/[id]` | Instructions, deadline, max marks, submission status, image upload/preview/remove, submit confirmation, receipt timestamp. No score/grade leakage in feedback until applicable access policy is met. |
| `/parent/academics/assignments` | Selected child's assignment list, submission status, due dates; read-only. Scores/feedback only when eligible. |

Proposed upload constraints: JPG/JPEG/PNG only; up to five assignment images; 10 MiB each and 50 MiB total before compression; profile photo 5 MiB; import file 10 MiB. Validate MIME by content, decode images, strip EXIF, reject invalid files; optimize images without making handwriting illegible. File limits are deployable technical configuration and must be visible before upload. Store drafts separately from final submissions. Do not infer late submission, resubmission or assignment unpublish policy; see §21. Until configured, block late/new replacement submissions conservatively and display deadline guidance.

### 6.5 Attendance

`/teacher/attendance/class` and `/teacher/attendance/subject`: context header, date/week selector, saved/unrecorded progress, matrix of eligible students × dates. Desktop sticky student column and date headers, horizontal scroll inside matrix; header checkbox selects all for one eligible date. Mobile defaults to one-date register: searchable roster, Present checkbox, mark all present, explicit save. Weekend/holiday/future date cells disabled and labeled. Unsaved/unrecorded dates use distinct marker `—`, not absence cross. On save, unchecked eligible roster entries become absent and changes on previous saved dates write audit. Present count and absent count preview before save; mark all present is not auto-submit. If roster changes between load and save return conflict rather than guessing. Historical enrollments determine eligible students for a date. Class and subject registers are separate; subject register uses actual eligible subject dates (schedule policy §21). 

```text
Attendance / JSS1 Gold / Class      [Week: 7–11 Dec] [Today]
Student              Mon    Tue    Wed    Thu    Fri
                     Saved  Draft  Future Future Future
Mark all present     —      [ ]    —      —      —
Ada Obi              ✓      [✓]    —      —      —
Tobi Ade             A      [ ]    —      —      —
Present 1 • Absent on save 1                [Save 8 Dec register]
```

Admin attendance oversight `/admin/attendance`: filter class/subject/term, missing registers, totals, authorized corrections/history (specific correction authority pending §21). Parent/student `/[portal]/attendance`: class/subject tabs, present/absent totals and percentage, recorded days vs expected eligible days, missing registers explicitly counted separately. A date with no register is not an absent date.

### 6.6 Assessment, scorebook, import and publication

| Route | Layout / controls |
| --- | --- |
| `/teacher/assessments` | Select assigned arm/subject/session/term; configuration list with completeness; add up to 5 assignments, 2 tests, 1 exam; maximum marks inputs and live allocated/remaining counter; save only if total exactly 100. |
| `/teacher/scorebook` | Context, assessment maxima, student rows, assignment/test/exam cells, computed total/grade once complete, save draft, bulk import; sticky identity, keyboard navigation; distinguish blank from numeric zero. |
| `/teacher/scorebook/import` | 1 context/assessment selection; 2 example format and upload .xlsx/.docx (supported legacy formats pending); 3 parsed preview with matched student, errors, existing/new marks; 4 confirm valid import; 5 summary. No downloadable template required. |
| `/teacher/results` | Permitted publishing controls by role; completeness indicators, preview scope, confirm publication/unpublication; exam publish absent for subject teacher. |
| `/admin/results` | Results queue, completeness, validation, subject and overall ranks, publication history, authorized override with reason; read regardless of fees. |
| `/[portal]/results` | Term selector; show not-published or fee-locked state without returning numeric results; if allowed, individual scores and published reports, download PDF. No hidden sensitive payload. |

Scorebook example (illustrative only):

```text
Scorebook / JSS1 Gold / English / First Term
Assessment maxima: A1 5 | A2 5 | A3 5 | Test 20 | Exam 65 = 100
Student          A1/5   A2/5   A3/5   T/20   E/65   Total   State
Ada Obi          4      5      4      17     58     88      Complete
Tobi Ade         3      —      5      16     —      —       Incomplete
[Import scores]                                  [Save changes]
```

Mobile scorebook selects one component at a time; large numeric controls per row, input mode decimal, max visible, inline errors; summary view for full results. Bulk import example columns `Admission Number | Score` (optional display Name; match by admission number, not fuzzy name alone). Errors include unmatched or ineligible student, duplicate rows, missing required value, invalid number, above maximum, locked report, mismatched version. Require explicit confirmation; proposed all-or-nothing commit for selected import batch; do not silently save only some rows. Any post-publication edit needs reason, even via import. A gradebook with unfilled cells is not a completed score set.

### 6.7 Report cards, promotion and historical records

| Route | Layout / controls |
| --- | --- |
| `/teacher/reports` | Assigned class term roster; status, scores complete, comments, missing prerequisites, select individual/bulk prepare and submit for review. |
| `/teacher/reports/[id]` | Report preview, class teacher comment, calculated fields read-only, validation list, submit/resubmit. Principal comment read-only; Super writes it. |
| `/admin/reports` | Queue tabs Draft/Submitted/Returned/Approved/Published; class, term and completeness filters, select eligible bulk approve, preview, return with reason, publish approved records. |
| `/admin/reports/[id]` | Full preview, source/version details, class comment, Super-only principal comment, review history, approve/return/publish, permitted admin score correction with reason and revised draft. |
| `/admin/reports/principal-comments` | Super-only choose session/term/arm, select students, individual/bulk comment, preview affected records, confirm; audit author and content. |
| `/admin/settings/report-templates` | Predefined template choice, logo, school contact, approved optional presentation fields, preview example; core required contents cannot be removed. |
| `/teacher/promotions` | Final-term-only roster; Promoted / Not promoted decisions and target level/arm, preview; no academic history overwritten. |
| `/admin/promotions` | Review and override promotion at any time with mandatory reason, record effective class and session; resolve missing target mappings. |
| `/admin/sessions/rollover` | Wizard: target session, validate promotion/placement, unresolved enrollments and class mappings, preview counts, explicit confirmation, progress/summary/audit. |
| `/[portal]/results/[termId]/report` | Eligible published report preview and download; otherwise explicit gate state. Staff academic exports permitted according to role, not automatically every module. |

Report template: A4 portrait by default, school logo/name/contact, term/session and report title; student identity, class/dept/admission no.; table of registered subjects with configured assignment/test/exam columns, total/grade, class/subject average and subject position; student overall average and class position; class and subject attendance, class teacher and principal comments, promotion status when applicable. Preserve variable assessment maxima; use a legend or per-subject breakdown where component distributions differ. Do not invent signatures or school seals; display only configured/authorized sign-off text. Multi-page when necessary; repeat headers, prevent clipped rows, page numbers, generated date, revision identifier. Print theme white/ink, limited school accent. Archived PDF records are immutable by revision; access is checked again on every download. PRD phrase “student average per subject” is interpreted as the student's final subject percentage (confirm whether a separate measure is needed); do not invent duplicate metrics.

Report lifecycle and revisions:

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Submitted: Class teacher submits
    Submitted --> Returned: Records/Super returns with reason
    Returned --> Submitted: Correct and resubmit
    Submitted --> Approved: Records/Super approves
    Approved --> Published: Records/Super publishes
    Approved --> Draft: Source changed before publication
    Published --> Published: Old version retained while revised draft reviewed
```

Published corrections: authorized admin changes source score with reason, identifies all affected ranks/averages/reports in the same comparison group, creates revised draft(s), reruns validation and approval, and publishes a consistent revision cohort. Do not silently update an already published snapshot. Show “revision under review” without leaking unapproved scores; old approved version remains viewable if eligible until replacement (proposed, confirm §21). Do not publish new results and stale contradictory report versions as if they are the same revision. Preserve previous published versions for audit; parent/student sees latest permitted published version by default.

### 6.8 Finance screens

| Route | Layout / controls |
| --- | --- |
| `/admin/fees` | Future/current/historical tabs; session/term/level/arm/dept, fee total, approval status, lock indicator. Create/edit future drafts; current read-only for all. |
| `/admin/fees/new`, `/admin/fees/[id]` | Scope selector, itemized lines (name, description, amount), computed total, validation and submit to Super. Super approve/reject with reason, before term start. |
| `/admin/payments` | KPI net collections/outstanding, online/manual breakdown, date/term/arm/dept/status/student filters, transaction table, export only if policy approves; payment records not deletable. |
| `/admin/payments/new` | Student lookup, exact term, outstanding, amount, method cash/transfer, payment date/reference, notes, review and record; mandatory actor on server. |
| `/admin/payments/[id]` | Original amount/reference/method/date/status, verification state, ledger timeline, remaining refundable amount, linked refunds/reversals/adjustments. Actions Verify, Reconcile, Refund when authorized. No Edit/Delete original amount. |
| `/admin/payments/reconciliation` | Gateway/local reference, amount/currency/status mismatch, failed verification, retry; no mark-success override from frontend. |
| `/admin/refunds`, `/admin/refunds/[id]` | Requested/processing/successful/failed, original payment, amount, reason, status history, provider/external reference; retry only with provider-safe reconciliation. |
| `/admin/payments/[id]/refund` | Original payment, already refunded/reversed, refundable remaining, amount, required reason; online initiates gateway; manual requires confirmation that money returned externally and records reference where available. Preview new balance and possible result lock, confirm. |
| `/parent/fees` | Selected child + session/term, itemized fee table, total/net paid/outstanding; amount-based payment CTA; payment and refund history; no pay if zero due. |
| `/parent/fees/pay` | Confirm child, term, amount (default outstanding, editable positive up to balance), Paystack handoff, payment verification screen. |
| `/parent/payments/[id]` | Pending verification / success / failed, reference and amount; receipt-style summary after verified success; link to fee balance. No false success on callback. |
| `/student/fees` | Own term fee status and balance where authorized; no payment UI; results access guidance. |

```text
Parent / Fees — JSS1 Gold, First Term
Child [Ada Obi ▾]                       Term [First Term ▾]
Total fees        Net paid             Outstanding
₦150,000         ₦100,000              ₦50,000
[Payment progress: 67%]
Academic fee                         ₦120,000
Security                              ₦30,000
Results currently unavailable: outstanding fees remain.
Amount to pay  [₦50,000.00]              [Continue to payment]
Payment history  |  Refund history
```

Payment status must be based on verified backend state. Show a durable pending screen with reference and check status/retry verification; never reinitialize payment simply because a callback was lost. Confirm the specific child/term before sending to gateway. After confirmed full payment, invalidate eligible result and fee queries. After refund/reversal, lock results immediately on backend, refresh UI, remove cached grades and disable future PDF access; cannot recall a file legitimately downloaded earlier.

### 6.9 Communication, support, notes and notifications

| Route | Content / actions |
| --- | --- |
| `/parent/messages`, `/teacher/messages` | Conversation list and thread (desktop two panes, mobile separate views). Parent selects approved child then current class teacher; teacher sees permitted individual parent threads. Header displays child/arm and recipient; no unrelated student info. |
| `/parent/support` | Separate school support tickets not tied to child; create subject/message, status, replies, ticket reference. |
| `/admin/support` | Authorized admin queue, ticket details, reply, resolve/close (assignment/routing policy pending). |
| `/teacher/notes`, `/teacher/notes/[id]` | Internal subject-to-class-teacher notes list: student, subject, teacher, date, preview; click opens note itself, separate action opens student profile. Not visible to parent/student. |
| `/[portal]/notifications` | Read/unread list, category, timestamp, safe deep link; mark read/all read; permission checks on target; no confidential push payload. |
| `/admin/announcements`, `/teacher/announcements` | Compose title/body, allowed recipient groups, preview counts, send confirmation; class teacher class/parents, subject teacher assigned students, admin permitted school recipients. Audit audience and actor. |
| `/[portal]/settings/notifications` | In-app enabled; optional push subscription with clear opt-in and supported browser state; email option only if school enables it. No SMS. |

Messaging is not a general social network. No student-to-student messaging or unauthorized direct parent–subject teacher messaging. Support tickets remain separate from child threads. Proposed initial messaging text-only, bounded length, pagination and near-real-time polling; attachments, read receipts, typing indicators and realtime sockets optional future features. Render text safely, no raw HTML. Notify via in-app events; push message text generic (“You have a new school notification”) to protect minors on shared devices. School-defined staff access to conversations must not silently expand to all administrators.

### 6.10 Audit and configuration

`/admin/audit` Super-only: search actor/action/resource/date, before/after summary, reason, timestamp, detail with masked fields; no edit/delete. Workflow-specific histories visible only when permitted. `/admin/settings` Super: school identity and contacts, theme preview, academic terminology, additional registration fields, calendar/weekends, grading scale, fee settings, gateway connection/status (secret replacement only, never reveal secrets), notifications and report templates. Records Admin receives academic configuration pages only. Settings changes versioned and audited; preview and validate before saving. Never allow school branding configuration to bypass contrast/accessibility or expose vendor marks when white-labelled.

## 7. System architecture

### 7.1 Selected and proposed stack

| Layer | Implementation |
| --- | --- |
| UI | Next.js App Router + TypeScript, shadcn/ui, Tailwind CSS, Lucide; responsive PWA |
| State/forms | TanStack Query, React Hook Form, Zod, TanStack Table (proposed); local state for view controls only |
| API | Node.js + Express + TypeScript, REST JSON under `/api/v1`; modular monolith |
| Persistence | MongoDB managed replica set; Mongoose proposed; schema validation, compound unique indexes, transactional writes |
| Authentication | Signed short-lived JWT access cookie + rotating refresh token session (proposed); secure HTTP-only cookies |
| Files | Cloudinary authenticated/private delivery; signed server-side uploads or backend-mediated; secure proxy for gated PDFs |
| Payments | Paystack first; gateway adapter for verification/refunds/reconciliation |
| Background work | Durable worker, queue/outbox; MongoDB-backed jobs initially or managed Redis/BullMQ if justified (proposed; choose before building) |
| PDF | Server-side HTML/CSS render with managed worker and headless Chromium (proposed); deterministic immutable revision |
| Imports | Bounded XLSX/DOCX parsers, no execution of formulas/macros; worker for large imports |
| Deployment | Managed Next frontend, managed Express/worker service and Atlas database per school; provider/region/cost TBD |
| Monitoring | Structured logs, error reporting, metrics, health endpoints, alerting, backups; exact services TBD |

Choose compatible supported stable releases and pin them in lockfiles at implementation. Do not copy arbitrary versions from another project. Verify provider support for private media, PDF/raw delivery, transactions, backups, regional processing and long-running jobs before purchase.

### 7.2 Deployment diagram

```mermaid
flowchart LR
    U[School users / browser / PWA] -->|HTTPS| W[School portal / Next.js]
    W -->|same-origin API route / proxy| A[Express API]
    A --> M[(School MongoDB replica set)]
    A --> C[School-scoped Cloudinary]
    A --> P[Paystack adapter]
    P -->|signed webhook| A
    A --> O[(Transactional outbox / jobs)]
    O --> J[School background worker]
    J --> M
    J --> C
    J --> N[Web Push / optional email]
    J --> P
```

One deployment unit per school: own school domain/config, Next app deployment, Express service, worker, database and database credentials, provider credentials, asset environment or strict isolation, JWT keys and backups. No school selector in normal login, no school ID supplied by clients to switch database. Provision staging separately with synthetic data; never copy real student data into demos. Shared source code and reusable deployment automation are allowed; shared production student data is not.

Preferred same-origin browser API path: `/api/v1/*` reverse proxy from the school portal to Express, with forwarded cookie handling and verified origin; keep Paystack webhook publicly reachable at a dedicated HTTPS API endpoint. Alternative dedicated API subdomain requires exact CORS origin allowlist, credentials, safe cookies and CSRF testing. Do not use wildcard CORS or broadly scoped parent-domain cookies. Ensure frontend rewrite/proxy preserves raw webhook body if webhook is routed through it; otherwise bypass frontend for webhook. Authoritative rules live in Express; Next route guards and UI are not authorization barriers.

### 7.3 Repository organization

```text
eduportal/
  apps/
    web/
      src/app/(public)/
      src/app/(auth)/
      src/app/(portal)/{admin,teacher,parent,student}/
      src/components/{ui,layout,shared}/
      src/features/{admissions,academics,attendance,results,finance,communication}/
      src/lib/{api,auth,query,theme,formatting}/
      src/styles/tokens.css
      public/manifest-assets/
    api/
      src/modules/
        auth/ users/ admissions/ guardians/ school-settings/
        academic-structure/ enrollment/ calendar/ assignments/
        attendance/ assessments/ results/ reports/ promotions/
        fees/ payments/ refunds/ communication/ audit/ files/
      src/common/{middleware,errors,validation,permissions,db,logging}/
      src/integrations/{paystack,cloudinary,notifications}/
      src/jobs/
      src/app.ts
      src/server.ts
    worker/
      src/{handlers,runner}/
  packages/
    contracts/        # shared schemas, types, enum values; no server secrets
    config/           # lint/tsconfig shared config
  scripts/{provision,seed,migrate,backup-verify}/
  tests/{integration,e2e,fixtures}/
  docs/
  design.md
```

Each API module: routes → authentication/scope middleware → request schema → controller → service (business rules and transactions) → repository/model. Module service owns writes; cross-module operations use explicit service contracts rather than arbitrary model edits. Audit and outbox within same transaction where required. Controllers never trust raw `req.body` for actor, role, student ID ownership, max marks, fee balance, publication state or monetary calculations. Worker calls same domain services and obeys idempotency.

## 8. Identity, authorization and privacy

### 8.1 Authentication

Separate login category pages send intended category to API; server checks account category and credentials, then fixed role/assignment scope. Wrong category does not authenticate into that portal. Generic invalid credential responses; category-specific successful redirects. No public teacher/admin registration. Super creates staff invites, expiring single-use password setup token stored as hash. Proposed secure reset-link workflow with generic request response, hash + expiry + attempt limits + invalidation on use. Use Argon2id (or suitable bcrypt configuration) for passwords, never encrypt recoverable passwords. Proposed password minimum 12 characters, allow password managers/paste, rate-limit login/reset/lookup and require safe password policy; MFA for privileged roles recommended as separate launch decision.

JWT design (proposed): 10–15 minute access lifetime, refresh session up to 7 days with rotation and reuse detection; claims `sub`, `sid`, `iss`, `aud`, `iat`, `exp`, optional token version. Role in JWT only a hint; server loads current account status, fixed role, session validity and assignment/relationship scope. Logout revokes refresh session; role/status/password changes revoke relevant sessions immediately; check access/session version on protected request so suspension/expulsion takes effect without waiting for token expiry. Store refresh token hash server-side, avoid browser localStorage. Cookie `HttpOnly`, `Secure`, `SameSite=Lax`, host-only, scoped paths where practical; CSRF token/origin validation for unsafe methods, plus exact trusted origin. Webhook exempt from browser CSRF but requires its own signature and verification. Avoid caching auth responses in Next/PWA/CDN.

Account behavior: pending student can see application state only; active student normal scoped access; suspended student read-only (allow authentication and permitted record reads; no mutations except essential security/logout if approved); expelled student/teacher/admin no login; suspended admin no login/dashboard; suspended teacher no modifying academic/student records, conservative scope until policy confirmed. Auto-end dated student suspension via idempotent job plus status evaluation on request; audit reinstatement. Preserve historical records; no hard delete for account statuses. Never allow an expired suspension job to undo a later expulsion/status change.

### 8.2 Authorization matrix (server-enforced)

Legend: `M` manage; `R` read; `S` assigned scope; `O` own/approved child; `—` deny. Super has full administrative access, not unrestricted ability to impersonate or bypass ledger/active fee locks. Staff operations further restricted by status, term, report lock, assignment and workflow.

| Capability | Super | Finance | Admissions | Records | Class teacher | Subject teacher | Parent | Student |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Invite admins/teachers, change staff status/roles | M | — | — | — | — | — | — | — |
| Review student admissions/status | M | — | M | R academic subset | R S | R S | — | O application |
| Approve initial parent links | M | — | M | — | M S | — | Request O | — |
| Alter/remove existing parent links | M | — | M | — | — | — | — | — |
| Configure academic structure, calendar, assignments | M | — | — | M | R S | R S | R O calendar | R O calendar |
| Configure class subject offering / manual selections | M | — | — | M structure | M S | — | R O | Select O before deadline |
| Create/grade assignments | Oversight | — | — | Review | R S | M S | R O | Submit O |
| Configure assessment / enter scores | Override | — | — | Review/override | R S | M S | — | — |
| Publish assignment/test scores | M | — | — | M | M S | M S | — | — |
| Publish exam scores | M | — | — | M | M S | — | — | — |
| Correct scores after report published | M | — | — | M | — | — | — | — |
| Record class/subject attendance | Oversight | — | — | Oversight | Class M S | Subject M S | R O | R O |
| Prepare/submit report | M | — | — | Review | M S | — | — | — |
| Principal comments | M | — | — | R | R S | — | — | — |
| Approve/return/publish report | M | — | — | M | — | — | — | — |
| View published scores/PDF | R all | — | — | R all | R S | R S | R O + fee | R O + fee |
| Promotion | M + reason | — | — | M + reason | M S final term | — | R O gated report | R O gated report |
| Rollover | M | — | — | M | — | — | — | — |
| Create future fee draft | M | M | — | — | — | — | — | — |
| Approve/reject future fees | M | — | — | — | — | — | — | — |
| Modify active fee structure | — | — | — | — | — | — | — | — |
| Record/verify/reconcile payments, refunds | M | M | — | — | — | — | Pay O | R O status |
| Delete original ledger transactions | — | — | — | — | — | — | — | — |
| Message parent/class teacher | Admin support | Admin support if allowed | Admin support if allowed | Admin support if allowed | M S | — | M O | — |
| Internal student notes | Oversight only if authorized | — | — | — | Receive S | Send S | — | — |
| Notify recipients | M | M authorized audience | M authorized audience | M authorized audience | Class S | Subject S | R O | R O |
| Full audit | R | — | — | — | — | — | — | — |
| School settings | M | — | — | M academic subset | — | — | — | — |

Enforce capabilities + record scope at query layer and again for mutations inside transaction when needed. A teacher with both duties gets union of assigned capabilities, not blanket access to all classes. A parent-child link must be approved and current, not merely an admission number. Return DTOs with explicit field allowlists; do not return complete documents then hide fields in React. Payment status read for student limited to own term fee information; no parent payment credentials or unrelated transaction details. Use 404 for unauthorized object lookup when existence itself is sensitive, 403 for known but forbidden action. Reject mass assignment/NoSQL operators and unexpected fields. Role and scope changes invalidate relevant sessions and cached queries.

### 8.3 Data protection and media

Treat minors' records, guardian data, medical/emergency details, images, grades and finance as sensitive. Least privilege, minimization, access logs for sensitive actions, encrypted transport/storage, managed secrets, protected backups. Establish school/vendor privacy responsibilities, lawful basis, retention/deletion processes, incident response and cross-border hosting assessment before launch; do not claim legal compliance from architecture alone. Limit emergency contact data to school staff with legitimate need; no PII in logs, URLs, analytics, push messages or test fixtures. Do not store card data; Paystack handles checkout.

Cloudinary: store asset ID/public ID, resource/delivery type, size, ownership, purpose, checksum where useful; school logos may be intentionally public, student photos/assignment images/imports/report PDFs must not use public upload delivery. Use authenticated delivery for originals and derivatives, short-lived access when available; a mere signed transformation URL is not sufficient authorization or automatic expiry. Server checks scope before issuing access. For score-bearing PDFs or any strictly fee-gated files, use API-mediated streaming with fresh permission/fee check and `Cache-Control: private, no-store`; no persistent public link or reusable bearer URL exposed to browser. Protect score-bearing image derivatives similarly. Verify plan features for restricted raw/PDF access. If required protection cannot be achieved in Cloudinary, do not upload the asset publicly; keep it behind secure server generation/storage pending approved alternative. Signed upload parameters created server-side, constrained folder/type/size, validate final upload before attaching; cleanup abandoned files via worker. Validate image content, malware scan documents as feasible, reject executable content and unsafe archives. Never expose Cloudinary API secret.

## 9. MongoDB data model

This is a logical collection design, not copy-paste Mongoose code. Use ObjectId references, explicit DTOs, schema validators, timestamps, revisions and compound indexes. Each school database is independently provisioned; a singleton settings document can hold school identity. Use immutable references/snapshots for historical records. Do not embed unbounded attendance, messages, score history or ledger arrays in student documents. Use MongoDB replica set transactions for multi-document invariants; a managed standalone deployment is not sufficient. Initialize indexes/migrations before traffic. Database uniqueness plus transactional contention guards, not `findOne` checks alone.

### 9.1 Identity and organization collections

| Collection | Essential fields / constraints |
| --- | --- |
| `schoolSettings` | singleton key, school identity/contacts, branding, timezone, currency, enabled optional fields, weekend policy, gateway config references, notification prefs, version |
| `users` | emailNormalized unique, passwordHash, category, adminRole (fixed enum only for admin), status, tokenVersion, profileRef, timestamps; no password returned |
| `authSessions` | userId, refreshHash unique, familyId, expiresAt, revokedAt, tokenVersion; TTL cleanup; explicit expiry checks |
| `authTokens` | userId, tokenHash unique, purpose invite/reset, expiresAt, consumedAt, attempt count; TTL cleanup |
| `studentProfiles` | userId unique, admissionNumber unique partial index when assigned, fullName, address, phone, DOB, gender, previousSchool, photoAssetId nullable, emergencyContact, profileVersion |
| `guardianContacts` | studentId, slot 1/2, name, phone, email optional, address; unique student+slot; separate from portal relationship |
| `parentProfiles` | userId unique, name, phone and approved profile fields |
| `teacherProfiles`, `adminProfiles` | userId unique, fullName, contact and photo fields (teacher photo workflow); no role authority from profile |
| `admissionApplications` | studentId, proposed level/arm/dept, application data/version, status, submittedAt, reviewedBy, reviewedAt, reason; one active pending application per student |
| `admissionCounters` | school-specific sequence key unique, next value; allocate atomically; school-defined format TBD |
| `parentLinks` | parentId, studentId, status, request/review info, activeSlot nullable 1/2, created/removed times; unique active pair and partial unique active student+slot; retain historical links |
| `statusHistory` | userId, actorId, previous/new status, reason, start/end/reinstatement date, event version; append-only |
| `classLevels` | name/code normalized unique, displayOrder, usesDepartments, active |
| `classArms` | levelId, name, normalized name, active; unique levelId+name; class level not itself a teaching assignment |
| `departments` | name/code unique, applicableLevelIds, active |
| `subjects` | name/code unique, active; subject names remain configurable |
| `academicSessions` | name, start/end, status, version; unique session name; singleton active pointer in settings |
| `terms` | sessionId, name, order, start/end, finalTerm flag, status; unique session+order; one final term per session |
| `calendarEvents` | termId, category, date range, overrides, description, version; calendar day resolution service |
| `enrollments` | studentId, sessionId, termId, levelId, armId, departmentId nullable, effectiveFrom/To, status, historical labels; one current enrollment per student+term, historical intervals non-overlapping |
| `teacherAssignments` | teacherId, armId, subjectId nullable, sessionId, termId, kind CLASS/SUBJECT, effective dates, isCurrent; partial unique current arm+subject+session+term for subject, current arm+term for class proposed |
| `subjectOfferings` | armId, subjectId, sessionId, termId, department scope, compulsory, active, selectionDeadline; unique arm+subject+term+scope key |
| `studentSubjects` | studentId, enrollmentId, subjectId, termId, offeringId, status, change history reference, selectedAt; unique student+subject+term for current selection |

### 9.2 Academic operations collections

| Collection | Essential fields / constraints |
| --- | --- |
| `assessmentConfigs` | armId, subjectId, sessionId, termId, version, components [{componentId, type, label, maxUnits, order}], isCurrent, state; unique scope+version, one current; validate total 100 and count limits |
| `assignments` | assessmentConfigId, componentId, teacherId, armId, subjectId, termId, title, instructions, maxUnits, deadline, publicationState, version; one assignment per configured slot |
| `submissions` | assignmentId, studentId, assetIds (≤5), submittedAt, version, feedback reference/status; unique assignment+student current; preserve revisions when allowed |
| `scores` | studentId, enrollmentId, termId, armId, subjectId, assessmentConfigId, componentId, valueUnits, version, teacherId, updatedBy; unique student+config+component; validate eligible student and max |
| `scoreRevisions` | scoreId, old/new value, actor, reason, timestamp, previous/current revision, related report change set; append-only |
| `resultPublications` | armId, subjectId, termId, assessment category/component scope, state, actor, changedAt, version; unique scope; history in audit |
| `attendanceRegisters` | kind CLASS/SUBJECT, armId, subjectId nullable, termId, localDate, savedBy, savedAt, version, roster snapshot; unique kind+arm+subject+term+date; absence only after finalized save |
| `attendanceEntries` | registerId, studentId, enrollmentId, state Present/Absent; unique register+student; historical corrections audited |
| `gradingScales` | school-defined bands, version, effective term, validation no overlap/gap, history preserved |
| `resultSnapshots` | studentId, termId, enrollmentId, cohortId, version, approved final scores/averages/ranks and source revision references; immutable once published |
| `reportTemplates` | preset key, version, branding/optional display settings, createdBy; no arbitrary executable HTML |
| `reportCards` | studentId, termId, currentPublishedRevisionId, workingRevisionId, workflow state, version; unique student+term |
| `reportRevisions` | reportId, revision number, source result snapshot/config versions, class/principal comments + actors, attendance summary, promotion snapshot, review state, PDF asset reference, approval/publication timestamps; immutable published revisions |
| `promotions` | studentId, sourceEnrollmentId, sessionId, targetLevelId/armId, decision, actor, reason if required, status/version; one effective decision per student+session, history retained |
| `rolloverRuns` | source/target session, preview/version/hash, status, actor, idempotency key, progress, failures and affected record IDs; unique source→target operation |

### 9.3 Finance and communication collections

| Collection | Essential fields / constraints |
| --- | --- |
| `feeStructures` | level/arm/department scope (resolved policy), sessionId, termId, version, itemized lines [{name, description, amountKobo}], totalKobo, status, author/reviewer, effectiveAt; unique scope+version, one approved structure per exact scope; active lock |
| `studentFeeAccounts` | studentId, termId, feeStructureId/version, immutable fee snapshot, totalKobo, verifiedNetPaidKobo projection, balanceKobo, revision, state; unique student+term |
| `payments` | paymentId/reference unique, studentId, termId, feeAccountId, amountKobo, method, currency, original date/reference, gatewayReference unique partial, createdBy, original status/events; immutable original facts |
| `paymentAttempts` | initiation idempotency key, paymentId, expected amount/currency/reference, checkout state, verification events; unique key scoped actor/operation |
| `ledgerEntries` | paymentId, feeAccountId, kind PAYMENT/REFUND/REVERSAL/ADJUSTMENT, signed amountKobo, externalEventId, status/effect, actor/reason, occurredAt, recordedAt; unique effect key; append-only successful effects |
| `refunds` | originalPaymentId, requested amountKobo, status, reservation amount, reason, actor, external ref, event history, timestamps; unique idempotency key and external ref when present |
| `webhookEvents` | provider, dedupe key, event type, safe payload digest/reference, receivedAt, processing state; unique provider+key |
| `paymentReconciliation` | paymentId, discrepancy type, expected/observed values, provider check history, status/actor |
| `conversations` | kind PARENT_CLASS_TEACHER, childId, parentId, teacherId, assignmentId, lastMessageAt, status; scoped participant set |
| `messages` | conversationId, senderId, body, createdAt, sequence, clientMessageId; unique conversation+sender+clientMessageId for retries |
| `supportTickets` / `supportReplies` | parentId, subject, state, assigned staff if approved, thread entries with sender/time, ticket reference |
| `teacherNotes` | studentId, armId, subjectId, senderTeacherId, recipientClassTeacherId, body, createdAt; separate from profile |
| `notifications` | recipientUserId, eventType, safe summary, target reference, createdAt, readAt, dedupe key |
| `pushSubscriptions` | userId, endpoint hash unique, encrypted subscription credentials, browser info, createdAt, lastSuccessAt, revokedAt |
| `assets` | owner/context, purpose, provider asset identifiers, protected delivery type, bytes/MIME, validation state, createdAt, retention marker |
| `auditEvents` | actorId/system, action, affected collection/id, scope, before/after safe values, reason, timestamp, correlationId; append-only |
| `outboxEvents`, `jobs`, `idempotencyKeys` | event/operation keys, payload refs, status, attempts, lease expiry, nextAttempt, result/failure; unique keys, TTL only for safe short-lived records |

### 9.4 Entity relationships (logical)

```mermaid
erDiagram
    USER ||--o| STUDENT_PROFILE : has
    USER ||--o| PARENT_PROFILE : has
    USER ||--o| TEACHER_PROFILE : has
    STUDENT_PROFILE ||--o{ PARENT_LINK : receives
    PARENT_PROFILE ||--o{ PARENT_LINK : requests
    CLASS_LEVEL ||--o{ CLASS_ARM : contains
    ACADEMIC_SESSION ||--o{ TERM : contains
    STUDENT_PROFILE ||--o{ ENROLLMENT : has
    CLASS_ARM ||--o{ ENROLLMENT : groups
    TERM ||--o{ ENROLLMENT : dates
    TEACHER_PROFILE ||--o{ TEACHER_ASSIGNMENT : holds
    CLASS_ARM ||--o{ TEACHER_ASSIGNMENT : scopes
    SUBJECT ||--o{ SUBJECT_OFFERING : offered
    ENROLLMENT ||--o{ STUDENT_SUBJECT : selects
    SUBJECT ||--o{ ASSESSMENT_CONFIG : defines
    ASSESSMENT_CONFIG ||--o{ ASSIGNMENT : allocates
    ASSIGNMENT ||--o{ SUBMISSION : receives
    STUDENT_PROFILE ||--o{ SCORE : earns
    ASSESSMENT_CONFIG ||--o{ SCORE : constrains
    ATTENDANCE_REGISTER ||--o{ ATTENDANCE_ENTRY : contains
    STUDENT_PROFILE ||--o{ REPORT_CARD : receives
    REPORT_CARD ||--o{ REPORT_REVISION : versions
    FEE_STRUCTURE ||--o{ STUDENT_FEE_ACCOUNT : snapshots
    STUDENT_PROFILE ||--o{ STUDENT_FEE_ACCOUNT : owes
    STUDENT_FEE_ACCOUNT ||--o{ PAYMENT : receives
    PAYMENT ||--o{ REFUND : references
    PAYMENT ||--o{ LEDGER_ENTRY : records
```

### 9.5 Index and integrity strategy

- All uniqueness must be actual MongoDB indexes; Mongoose `unique` is not validation. Use partial indexes for assigned admission numbers, active relationship slots, current configs/assignments/enrollments. Explicit null vs missing policy; normalize keys before insert.
- Two guardian links: active slot 1 or 2, unique student+activeSlot and active parent+student. In transaction read/update student relationship guard revision and insert/update link. Concurrent approvals must produce one conflict, not three links. Guardian contact count enforced separately.
- Single subject teacher: unique current scope; replacement retires current and inserts new assignment in transaction; retain effective dates. Historical overlap check via guard/version.
- Concurrent changes to score/config/attendance/report use version checks (`If-Match` or version field), transactional audit and retry only safe conflicts. Report revision generation locks/snapshots source versions; final publish rechecks cohort readiness.
- Use appropriate compound indexes: students admission number/email normalized, enrollments term+arm+dept+status, scores term+arm+subject+student, assignments teacher+term+deadline, attendance term+arm+localDate, payments feeAccount+date, refunds paymentId+status, notifications recipient+createdAt, audit resource+timestamp and actor+timestamp. Build query plans with representative dataset; no unbounded regex searches. Use normalized prefix search or configured search service for names, paginate and enforce scope before search.
- Fee-account/refund concurrency: update a shared payment/fee-account guard document in the same transaction before checking available refundable balance or accepting ledger effect; unique effect keys prevent duplicate gateway callbacks. Do not call provider inside MongoDB transaction; use outbox/state machine.
- Store money as integer kobo with safe integer validation (or BSON Long/Decimal128 with explicit conversion), not binary float. Scores proposed hundredths of a mark as integer units; all maxima sum 10,000 units (=100.00 marks). Return exact decimal strings or validated number display conversion; choose one contract and test ties/rounding.
- Preserve effective-dated enrollment, subject selections, assignment mapping, fee snapshot and grading configuration. Rename/deactivate master records without changing historical display snapshots. Version migrations; never run destructive schema changes automatically on application startup.

## 10. REST API design

API base `/api/v1`. JSON request/response; ISO UTC timestamps, local dates `YYYY-MM-DD`; opaque string IDs. OpenAPI contract maintained alongside code. All paths below are proposed endpoint families and must be expanded into typed schemas before implementation. Each endpoint declares capability, record scope, input schema, response DTO, audit requirement and error cases. Never implement a generic unrestricted collection CRUD API.

### 10.1 Conventions

```json
{"data":{"id":"opaque-id","status":"PENDING","version":1},"meta":{"requestId":"req-id"}}
```

```json
{"error":{"code":"ASSESSMENT_TOTAL_INVALID","message":"Assessment maximum marks must total 100.","fields":{"components":"Allocated 95 of 100 marks."},"requestId":"req-id"}}
```

List: `data: []`, `meta: {page, pageSize, total, requestId}` for operational tables; cursor pagination for audit/messages/notifications. Cap page size (100 proposed); stable sort with ID tie-breaker; whitelist filters/sorts. Return 200 read/update, 201 create, 202 durable async accepted, 204 no content, 400 malformed input, 401 unauthenticated, 403 forbidden, 404 inaccessible/not found, 409 conflict, 422 business validation, 429 rate limit, 503 temporary integration outage. No stack traces or provider secrets. For sensitive files stream binary with safe content type, filename and no-store.

Mutation request uses `version` or `If-Match` for stale-write protection; `Idempotency-Key` for critical operations (payment init, refund, admission approval, rollover, import confirmation). Scope key to actor and operation; same key + same body returns existing outcome, changed body returns conflict. Never retry a payment/refund by generating a new reference without checking existing provider state.

### 10.2 Identity, people and configuration endpoints

| Method/path | Actor / behavior |
| --- | --- |
| `GET /public/school`, `/public/registration-options` | Public minimal branding and allowed registration choices, no sensitive school data |
| `POST /auth/login`, `/auth/refresh`, `/auth/logout` | Cookie-based auth; server checks category/status; logout revokes session |
| `POST /auth/student/register`, `/auth/parent/register` | Public validated signup; pending student vs active parent |
| `POST /auth/password/forgot`, `/auth/password/reset`, `/auth/password/setup` | Rate-limited, token-based recovery/setup |
| `GET /me`, `PATCH /me/profile`, `PATCH /me/preferences` | Self permitted fields; capability/assignment context in me response |
| `GET /admissions`, `/admissions/:id`; `PATCH /admissions/:id` | Admissions/Super review/correct |
| `POST /admissions/:id/approve`, `/reject` | Atomic approval + admission number + enrollment; rejection reason |
| `GET /students`, `/students/:id`, `/students/:id/enrollments`, `/students/:id/status-history` | Scoped field-specific DTOs |
| `POST /students/:id/suspend`, `/reinstate`, `/expel` | Admissions/Super; reasons and audit |
| `GET /parents`, `/parents/:id` | Authorized admin subset |
| `POST /parent-links/lookup`, `POST /parent-links`, `GET /parent-links` | Parent lookup/minimal preview and requests; staff queue scoped |
| `POST /parent-links/:id/approve`, `/reject`, `/remove`, `/reassign` | Initial approval class teacher assigned or Admissions/Super; changes Admissions/Super only |
| `GET /teachers`, `/teachers/:id`, `/admins`, `/admins/:id` | Super manages accounts; separate assignment-specific teacher lookup for Records |
| `POST /teachers/invite`, `/admins/invite`; `PATCH /teachers/:id`, `/admins/:id` | Super-only create/update allowed details/roles |
| `POST /teachers/:id/{activate,suspend,expel}`, `/admins/:id/{activate,suspend,expel}` | Super; prohibit expelled admin reinstatement |
| `GET /settings`, `PATCH /settings/{branding,registration,academic,attendance,grading,fees,notifications}` | Authorized settings subsets; version/audit |

### 10.3 Academic endpoints

| Method/path | Actor / behavior |
| --- | --- |
| `GET/POST /class-levels`, `/class-arms`, `/departments`, `/subjects` | Super/Records manage; scoped list reads; PATCH by ID, deactivate action |
| `GET/POST /sessions`, `/sessions/:id/terms`, `PATCH /terms/:id` | Super/Records; calendar/date checks |
| `GET/POST /calendar/events`, `PATCH /calendar/events/:id`, `GET /calendar/days` | Authorized manage/read; local date resolution |
| `GET/POST /teacher-assignments`, `POST /teacher-assignments/:id/replace` | Super/Records; uniqueness and history |
| `GET/POST /subject-offerings`, `PATCH /subject-offerings/:id` | Structure admin or assigned class teacher within scope |
| `GET /students/:id/subjects`, `PUT /me/subjects` | Student own selection before deadline; compulsory enforcement |
| `POST /students/:id/subjects/change` | Class teacher assigned/admin allowed; reason and audit |
| `GET/POST /assignments`, `PATCH /assignments/:id`, `POST /assignments/:id/publish` | Assigned subject teacher; validate component and deadline |
| `POST /assignments/:id/submissions`, `GET /assignments/:id/submissions` | Student own submission / assigned teacher review |
| `POST /assignments/:id/submissions/:id/grade` | Assigned subject teacher; score service, version, report lock |
| `GET/PUT /assessment-configs/:scopeId` | Assigned teacher directly configures valid version; Super/Records override only with authority |
| `GET /scorebook`, `PUT /scores/batch`, `POST /scores/:id/correct` | Scoped context, draft save, reasons/locks; admin-only after report published |
| `POST /score-imports`, `GET /score-imports/:id`, `POST /score-imports/:id/confirm` | Parse preview, validate and confirm exact reviewed version |
| `GET /attendance/registers`, `PUT /attendance/registers/:scopeKey` | Assigned class/subject teacher; date and roster validation, explicit save |
| `GET /attendance/summary` | Scoped, no absent inference for unrecorded |
| `POST /result-publications`, `POST /result-publications/:id/unpublish`, `GET /result-publications` | Capabilities depend on assessment type; preserve history |
| `GET /students/:id/results?termId=...` | Authorized staff or eligible self/child; gating inside service |
| `GET/POST /reports`, `GET/PATCH /reports/:id` | Prepare/preview/comment by permitted role; published revision immutable |
| `POST /reports/:id/{submit,return,approve,publish}`, `POST /reports/bulk/{approve,publish}` | Workflow and validation; bulk action response includes per-item outcome |
| `POST /reports/principal-comments` | Super-only individual/bulk scope + comment |
| `GET /reports/:id/pdf` | Fresh scope/publication/fee check; private streaming |
| `GET/POST /report-templates`, `PATCH /report-templates/:id` | Authorized template configuration |
| `GET/POST /promotions`, `POST /promotions/:id/override` | Class teacher final term; admin reason |
| `POST /rollovers/preview`, `POST /rollovers`, `GET /rollovers/:id` | Super/Records; stale preview check, idempotent worker |

### 10.4 Finance and communication endpoints

| Method/path | Actor / behavior |
| --- | --- |
| `GET/POST /fee-structures`, `PATCH /fee-structures/:id` | Finance/Super future drafts only; read current/history |
| `POST /fee-structures/:id/submit`, `/approve`, `/reject` | Finance submit; Super review before term start |
| `GET /students/:id/fees?termId=...` | Parent approved child, student own limited status, Finance/Super |
| `POST /payments/initialize` | Parent own approved child + term + amountKobo, idempotency; API derives provider reference |
| `GET /payments/:id/status`, `POST /payments/:id/verify` | Authorized payer/staff; backend verification, no client trust |
| `POST /webhooks/paystack` | Provider signature, raw body, dedupe, durable processing |
| `GET /payments`, `/payments/:id`, `GET /payments/:id/ledger` | Finance/Super scoped filters, parent own authorized history DTO |
| `POST /payments/manual`, `POST /payments/:id/adjustments` | Finance/Super; auditable corrections, original immutable |
| `POST /payments/:id/refunds`, `GET /refunds`, `/refunds/:id` | Finance/Super; remaining amount/reservation, online/manual flow |
| `GET /reconciliation`, `POST /reconciliation/:id/resolve` | Finance/Super; provider-verified resolution |
| `GET/POST /conversations`, `GET/POST /conversations/:id/messages` | Approved parent + current assigned class teacher context |
| `GET/POST /support-tickets`, `GET/POST /support-tickets/:id/replies`, `POST /support-tickets/:id/resolve` | Parent own ticket and authorized support staff |
| `GET/POST /teacher-notes`, `GET /teacher-notes/:id` | Assigned teacher note routes; separate student profile link |
| `POST /announcements/preview`, `POST /announcements` | Authorized audience validated server-side |
| `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all` | Own only |
| `POST/DELETE /push-subscriptions` | Authenticated user's browser opt-in/revocation |
| `POST /assets/upload-intent`, `POST /assets/:id/complete`, `GET /assets/:id/content` | Purpose and ownership checks, validation and private access |
| `GET /audit-events`, `/audit-events/:id` | Super full audit; workflow histories separately scoped |
| `GET /health/live`, `/health/ready` | Minimal infrastructure health, no PII or config secrets |

### 10.5 Representative command contracts

Admission approval: `{levelId,armId,departmentId,version}` → `{studentId,admissionNumber,status:"ACTIVE",enrollmentId,version}`. API chooses number; never accept client-generated admission number. Link approval: `{version}` → `{linkId,status:"APPROVED",version}`; third guardian returns `409 GUARDIAN_LIMIT_REACHED`.

Assessment configuration: `{version,components:[{id,type,label,maxUnits}]}`; validate exact integer sum 10000, max five assignment/two test/one exam, positive component maxima. Score batch: `{assessmentConfigId,changes:[{studentId,componentId,valueUnits,version,reason?}]}`; do not accept calculated totals/ranks from client. Attendance save: `{localDate,rosterVersion,version,presentStudentIds:[...]}`; server calculates eligible roster complement; no arbitrary absent IDs. Import confirm: `{previewId,previewHash,version,reason?}`; revalidate all rows against current state.

Payment init: `{studentId,termId,amountKobo}` → `{paymentId,reference,checkoutUrl,status:"PENDING"}`; idempotency required. Refund: `{amountKobo,reason,externalReference?,manualReturnConfirmed?}` → `{refundId,status,remainingRefundableKobo}`; server selects method from original payment. Report publish: `{revisionId,version}`; validate current approval, source versions and group consistency. Result access response when locked includes only status/reason/authorized fee summary; never attach restricted score payload or file URL.

## 11. Academic business logic

### 11.1 Admission, relationship and status invariants

Admission approval transaction: verify pending application and reviewer authorization, validate corrected fields and valid placement, allocate unique number, create effective enrollment, update student account to Active, write application review + status/audit + notification outbox. Idempotent replay returns same admission number. Rejection records reason and notifies; account remains unable to access academic portal. Reapplication policy pending.

Parent registration independent of link. Resolve admission number with minimal preview, rate-limit to prevent enumeration. On approval, verify class teacher's current scope or admin role, active student relationship eligibility, unique pair and available slot. In transaction claim slot and approve link, write history and notify. Parent gets access only after commit. Removing/reassigning a relationship invalidates access immediately (including conversations and file requests), historical records retained for authorized staff. A guardian contact and linked account are distinct entities.

### 11.2 Academic structure and calendars

Academic sessions contain configurable ordered terms; one active session/term pointer. Reject date ranges outside session, overlaps, invalid event windows and ambiguous active terms. Default weekends Sat/Sun, configurable. Resolve daily eligibility using school-local dates: instruction/revision/exam days count; weekends/holidays excluded unless school explicitly changes applicable calendar policy. Do not infer subject meeting dates from class attendance; timetable/subject schedule source pending. Calculate instructional days and weeks from effective calendar policy; historical attendance registers retain day classification or auditable revisions if calendar correction approved.

Offer subjects per class arm and department eligibility. If all compulsory, preselect and lock; otherwise compulsory + allowed optional choices. Reject out-of-scope subjects; deadline server-side school timezone; post-deadline class teacher changes require reason and audit. If subject removal affects existing scores, do not delete them; preserve history and require resolution of report inclusion before publishing. Student cannot self-edit after deadline.

### 11.3 Assessment and assignment rules

Per arm/subject/session/term: up to five assignments, two tests, one examination; maxima sum exactly 100. Store marks as hundredths of a mark; enforce positive integer units per configured component. Exam minimum/required policy pending; proposed one exam component mandatory unless school approves otherwise. Teachers configure directly within assignment scope; no approval stage. Once scores/submissions exist, do not silently alter maxima or remove components; require controlled versioned admin resolution, audit, revalidation and report impact check (policy pending). Future term config never changes prior results. Published assignment/test scores editable by owner before report publication with reason; after publication of report only authorized admin can change scores. Grade action and scorebook use same score service, no duplicated sources of truth.

Scores: `0 <= valueUnits <= maxUnits`; blank is missing, never 0. A complete subject total is sum of all required component values. Publish only validated values according to role; prevent publication of incomplete result sets where applicable (component-level partial publication policy pending). Grade bands configured by school, non-overlapping and cover 0–100; no guessed grading scale. A score correction writes old/new value, actor, timestamp, reason, source version and affected snapshot references. Admin overrides always require reason.

### 11.4 Ranking and averages

Subject total = sum of component marks out of 100. Subject average = sum of complete final subject percentages for eligible cohort / count of eligible complete results. Student overall average = sum of final subject percentages across approved registered subjects / number of those subjects. No weighting or advantage from extra subjects. No rank when required results are incomplete. Use class arm as initial overall comparison group; compare across departments within arm by overall mean; subject ranking among registered students in same arm/subject/term. Confirm comparison-group interpretation in §21 before release.

Competition rank: sort descending; rank = 1 + number of students with strictly greater result. Example 90, 90, 89, 85, 80 → 1, 1, 3, 4, 5. For overall rank compare exact rational sums/counts by cross multiplication (safe integer or BigInt); do not introduce false ties from display rounding. Display two decimal places (proposed); use actual calculation for grade/rank per school policy. Publish ranks and averages from a consistent final approved cohort, not mixed live scores. Staff see draft calculated previews explicitly labeled provisional. No parent/student leaderboard or exposure of peers' names.

### 11.5 Attendance math

On save, verify eligible local date <= today, class/subject assignment and roster membership on that date. All eligible students not selected present become absent. Missing register remains Unrecorded; not counted in present/absent denominator. `recordedDays = present + absent`; `attendancePct = present / recordedDays * 100` when recordedDays > 0, otherwise unavailable. Show expected eligible days to date and missing-register count separately; do not imply 100% attendance if half the registers are missing. Revision and exam days count under configured calendar; no weekends/holidays. Corrections after save require audit with before/after (reason proposed). Register writes and entries atomic; no partially saved day. Calendar and roster changes affecting historical registers require explicit reconciliation.

### 11.6 Report generation and promotion

Report card draft aggregates validated assessment configs, registered subjects, scores, attendance, grades, ranks, comments, promotion status. Class teacher submits; Records/Super returns with reason or approves. Super alone writes principal comments including bulk. Final publication requires approved current revision, valid source versions, all required contents and generated PDF readiness. Any source change before publication invalidates stale approval. Generate PDF from same immutable report data used by on-screen view. Never derive a PDF from current live tables after publication. Historical version includes school branding/template snapshot, not current settings.

For a score change affecting a published report, admin must provide reason; mark impacted reports/ranks for revision, create consistent result snapshots, require review and explicit publication, retain originals. Proposed gating: preserve old approved snapshot until revised cohort published, unless staff explicitly unpublish affected results via permitted workflow. Do not expose new scores as final prematurely. Publication and unpublication events audit actor, date/time, subject/class and type. Parent/student can only see published content when fee gate permits.

Class teacher sets Promoted/Not promoted only final term (Third Term by default). Admin may promote at any time with reason; use effective-dated enrollment and never overwrite prior class history. Not promoted repeats current level next session, arm mapping explicitly reviewed. End-of-session rollover preview validates decisions, target classes/departments, teacher assignments and new session/term setup; show unresolved records. Confirm with preview version and idempotency key. Worker processes bounded transactional batches; staged next-session enrollments remain inactive until final pointer switch. On interruption resume same run, report failed rows; no double promotions or partially active session. Finalize only when all required rows and mappings succeed; audit counts and outcomes. Do not automatically copy fees, assessments or subject selections without approved policy.

## 12. Finance business logic and access control

### 12.1 Fee structures and student accounts

Future fee structure item lines have name/description/amountKobo; total derived. Scope per class and department, session, term; proposed resolution: exact arm+department first, arm default second, level+department third, level default last, with no overlapping equal-priority matches. Confirm this precedence (§21) before enrollment billing; no implicit zero fees. Finance submits, Super approves/rejects before term start; approved fee becomes official/payable. A future approved structure is not edited in place: create a new draft version and reapprove before activation, preserve history, resolve prepayments before replacing. Once term starts, fee structure locked for every role. No hidden exception button. Approved structure snapshot materialized per student-term; historical amounts unchanged. If no applicable approved fee exists, account state `FEE_NOT_CONFIGURED`, not paid; block payment/result access until resolved by approved policy (staff still see academics). A legitimately approved zero-fee structure is fully satisfied.

Partial amount-based payments: parent chooses child and term, amount >0 and <= current outstanding at initiation. Do not support payment by line item in v1. Manual payments use same ledger rules; actor/date/method/reference where available/notes. Overpayment caused by concurrent or external payments must be retained as actual verified money, not dropped; expose credit and reconciliation queue, no automatic cross-term transfer (policy §21). Prevent avoidable duplicate attempts and enforce server-calculated balance.

### 12.2 Ledger arithmetic

All amounts in kobo (₦1 = 100 kobo). Original transaction facts append-only, no delete or amount overwrite. Derived status may change through verified events and linked effects; record all events. Let `netPaid = sum(successful payment credits) - sum(successful refund and reversal debits) + sum(signed authorized adjustments)`; no double count for the same economic effect. `outstanding = max(totalFee - netPaid, 0)`; `credit = max(netPaid - totalFee, 0)`. Reject adjustments/refund combinations that create invalid negative retained amounts without reconciliation. Keep actual ledger as source of truth; fee-account balance projection updated atomically and periodically reconciled. Pending or failed attempts/refunds have no settled effect.

Example: ₦150,000 approved fee, ₦100,000 verified paid → ₦50,000 outstanding, locked. Another ₦50,000 verified → ₦0 outstanding, unlocked if published. A successful ₦30,000 refund → ₦120,000 net paid, ₦30,000 outstanding, locked again. Requested or failed refund does not reduce net paid. An already downloaded legitimate PDF cannot be remotely revoked; all subsequent server requests enforce current access.

### 12.3 Online payments and reconciliation

```mermaid
sequenceDiagram
    participant B as Parent browser
    participant A as Express API
    participant D as MongoDB
    participant P as Paystack
    B->>A: Initialize (child, term, amount, idempotency key)
    A->>D: Check link, fee balance; create pending attempt/reference
    A->>P: Initialize with server-owned amount/currency/reference
    P-->>A: Checkout URL
    A-->>B: Pending attempt + checkout URL
    B->>P: Complete checkout
    P-->>B: Redirect (not authoritative)
    P->>A: Signed webhook
    A->>P: Verify transaction/reference
    P-->>A: Verified provider state
    A->>D: Atomic dedupe + ledger credit + balance + audit/outbox
    B->>A: Get verified status
    A-->>B: Pending / failed / successful + updated balance
```

Verify provider signature on raw request bytes before processing (Paystack documented signature mechanism; consult current API integration docs). Verify transaction via provider API; match internal reference, expected amount, currency, gateway account and successful status. On mismatch queue reconciliation, do not credit automatically. Dedupe by provider event identity and unique ledger-effect key even when webhook event identifiers vary; callbacks and manual verification share the same posting service. Return webhook acknowledgement only after durable acceptance; worker handles transient retries, reconciliation and poison-event handling. Never trust browser redirect as proof. If gateway call times out after request, reconcile existing reference before creating another. Maintain provider and application states independently.

### 12.4 Refunds and reversals

Remaining refundable for a payment = original verified credit minus settled refunds, settled reversals and other allocated reductions, minus outstanding refund reservations, clamped at zero. Check in transaction using shared original-payment guard. Reserve requested amount before provider request; don't reserve twice on retry. Online: persist request/outbox, initiate via Paystack, track status via verification/webhook or reconciliation; only confirmed successful amount posts debit; failure releases reservation, ambiguous state remains reserved until resolved. Manual: record after Finance Admin confirms school returned money externally; reason and reference where available. Cumulative effects must not exceed original retained payment. Provider reversal invalidates payment economically; dedupe, avoid counting a refund and reversal twice for same funds, escalate conflicting events. Refund/reversal transactions atomically update fee account, audit and notification outbox. Never delete payment record.

### 12.5 Central result access gate

One backend service used by all score/result/report/PDF/grade/feedback/export routes, plus notification generators and cache boundaries. For parent/student require current authorized self or approved child, permitted account state, requested result published, correct term fee account configured/approved and netPaid >= totalFee. No partial exemptions. Staff Super/Records bypass fee restriction, not identity/permission checks. Assigned teachers see records needed for their job, not other classes. For parent/student do not include scores in dashboards, search, notifications, initial server-rendered HTML, cached payloads, charts, URLs, grade feedback or download links when gate fails.

```ts
// Illustrative domain contract, not production implementation.
async function authorizeResultRead(actor, studentId, termId, resultRef) {
  await assertActiveOrPermittedReadSession(actor);
  await assertAcademicRecordScope(actor, studentId, termId);
  if (actor.category === 'PARENT' || actor.category === 'STUDENT') {
    await assertPublishedResult(resultRef, studentId, termId);
    const account = await getCurrentApprovedFeeAccount(studentId, termId);
    if (!account || account.netPaidKobo < account.totalKobo) {
      throw new DomainError('RESULTS_FEE_LOCKED');
    }
  } else {
    await assertStaffAcademicReadCapability(actor, resultRef);
  }
}
```

Use fresh authoritative state for each sensitive read, including file delivery; `no-store` for score-bearing requests; client queries invalidated on payment/refund/reversal, child/context switch and focus/reconnect. Avoid long-lived authorization caches. For streaming check immediately before beginning; future requests locked after ledger update, existing downloaded copies cannot be recalled. Staff access audit and sensitive download monitoring proposed.

## 13. Communication, jobs and integrations

Notification triggers from PRD: admission/link review, assignment publish/deadline, attendance, score/report publication, fee reminder/payment verification/failure, refund updates, suspension/reinstatement and important school events. Use domain outbox events committed with business transaction, fan-out to authorized recipients, unique recipient+event key, retry and dead-letter. Respect current relationship/status at delivery; stale recipient should not see a confidential event. In-app notification persistent; push opt-in, optional email channel adapter disabled until configured (staff invitation and reset transactional emails are still required infrastructure). No SMS. Email/push templates school-branded; no scores or private financial details in push previews; gated deep links recheck access.

Worker tasks: assignment deadline reminders, status auto-reinstatement, payment verification and reconciliation, refund status follow-up, import parsing, PDF generation, rollover batches, notification delivery, cleanup expired drafts/assets/auth tokens. Each job has stable idempotency key, bounded retries with backoff, lease/heartbeat, visibility into failed jobs, correlation ID, safe replay. Do not execute financial provider calls inside database transaction or assume exactly-once delivery. Separate queue workers from web request lifecycle. Avoid putting full student data in job payload; reference records.

## 14. PWA, performance and accessibility

### 14.1 PWA behavior

School-specific manifest name/icons/theme/start URL; install prompt offered only when supported, iPhone Home Screen instructions where needed. Web push depends on device/browser/install/permission support; in-app notifications remain reliable fallback. Use HTTPS service worker. Cache static fonts/icons/app shell only; network-only for authenticated pages/API, assignments, media, fees, results and report PDFs; never cache student data or credentials in service worker/IndexedDB/localStorage. On logout clear private in-memory query cache, remove user-specific state/subscription association; prevent back-navigation disclosure. Offline mode shows generic shell and connectivity guidance; no offline mutation queue for payment, attendance, score or approval in initial release. Form drafts survive transient connection failures in memory and optionally secure server drafts, not indefinite local PII. Avoid automatic destructive retries.

### 14.2 Proposed capacity and performance targets

Initial design envelope: up to ~3,000 students, guardian accounts potentially up to 6,000 linked accounts, staff population school-dependent. Not a verified load-test result. Proposed test fixture: 3,000 students, 6,000 parent accounts, 200 teachers/admins, 3 sessions, 3 terms/session and realistic subjects/records. Load-test initial target 300 concurrent active users with a report publication/payment spike; validate with actual schools and scale accordingly. API p95 ordinary indexed reads <500ms server time, ordinary writes <1s excluding providers; async accepted <1s; browser target LCP ≤2.5s, INP ≤200ms, CLS ≤0.1 at p75 on representative devices/networks. These are engineering targets, not promises. Keep client bundles small, lazy-load chart/import/PDF modules, use pagination/virtualization, server-side aggregation with indexes, thumbnail images and bounded response sizes. Avoid N+1 and full-school downloads. Staff matrices paginate by roster/date window; PDF generation batched with controlled concurrency.

### 14.3 Accessibility and usability checklist

WCAG 2.2 AA target: keyboard navigation including matrices and bulk selection, logical focus order, skip link, visible focus, accessible labels and errors, status announcements, semantic tables with headers, text alternative for chart data, no colour-only meaning, reduced motion, 200% zoom/reflow except intentionally scrollable data grids, contrast checks in both themes and every school palette. Mobile controls ≥44px preferred. Forms preserve entered data after correctable errors. Test screen readers on desktop/mobile, real Android/iPhone browsers, touch and keyboard, 320px narrow view, slow/unstable networks. Test text expansion for long school/class names and large naira values. Do not truncate essential status/reason/amount without accessible reveal.

## 15. Security engineering and operational readiness

- HTTPS everywhere, HSTS where applicable, strict CSP including necessary Paystack/Cloudinary origins only, secure headers, request/body limits, input validation and output encoding. Prevent stored XSS in message/notes/comments, NoSQL injection, IDOR, CSRF, brute force, account enumeration, upload abuse and replay.
- Secret manager/environment config: `MONGODB_URI`, JWT signing keys, refresh token secret if used, school origin, Cloudinary credentials, Paystack secret, webhook verification key, email credentials, VAPID keys, worker settings. Never prefix secrets with `NEXT_PUBLIC_`, commit them or expose in logs. Key rotation and per-school separation.
- Secure initial Super Admin provisioning via one-time setup/invite; no shared default password. Maintain at least one active Super Admin; document recovery and incident process. MFA for privileged roles recommended, pending confirmation. Limit finance/refund high-risk actions and log actor.
- Audit: append-only API and storage access policy, event created in same transaction as sensitive domain change; restrict database admin privileges and export tamper-evident backup/checksum if practical. Record before/after, scope, actor, time, reason where required; redact passwords, tokens, payment credentials and unnecessary personal data. Audit history not substitute for financial ledger.
- Backups: managed daily backup minimum proposed, point-in-time recovery where available, separate encrypted copies and restore rehearsal; proposed RPO ≤24h (prefer PITR), RTO ≤4h, school-approved service targets required. Include Cloudinary asset manifests, config, keys recovery process and published PDF regeneration plan. Verify restore in isolated environment. Establish incident alerting, responsible contacts, privacy process and breach-response plan.
- Logging/metrics: request correlation, latency, error rates, auth rate limits, queue backlog, webhook failures, duplicate events, ledger discrepancies, stuck refunds, report jobs, missing attendance registers, backup success. No PII in observability payloads. Health checks for API and worker; readiness verifies critical dependencies without expensive probes.

## 16. Frontend and backend implementation rules

- TypeScript strict mode, lint/format, shared enums and request/response schemas; no `any` in domain contracts without justified boundary. Use domain services for business logic; avoid duplicating calculations in UI. Frontend previews may calculate locally but server response authoritative.
- Server components for public shell and safe initial rendering; client components only for interactivity. Sensitive routes request-scoped and uncached; avoid static generation of personal pages. API wrapper handles credentials, CSRF, typed errors and one bounded refresh attempt. Query keys include role/user/scope/student/term; clear on logout and scope change; do not globally cache results without eligibility.
- Form patterns: schema-driven validation plus server messages, field-specific errors, accessible summary, explicit submit, optimistic UI only for safely reversible actions such as mark notification read; never optimistic payment success, report approval, score publication or admissions. Prevent double click, preserve drafts on 409/422.
- Avoid frontend state as source of authorization. Do not use user-provided ID filters without backend scope. Do not use plain public media URLs for student assets. Do not put sensitive data in demo fixtures, analytics, PWA cache or URLs.
- Use versioned migrations, seed synthetic dev data only, CI tests/lint/typecheck/build and staging before release. Dependency scanning and patch cadence; lockfile commits. Feature flags can disable incomplete modules but must not weaken mandatory restrictions.
- No artificial hardcoded counts, names, fees, grading scale, school class names or assessment allocation in production. Sample data only clearly marked in isolated preview/test environments.

## 17. Testing strategy and acceptance matrix

Tests at unit (pure domain math/state), integration (real test replica set, provider stubs), contract (API DTOs/permissions), E2E (browser role workflows), security (cross-role direct access, CSRF, injection, cache and asset leakage), accessibility, visual regression, load and disaster recovery. Synthetic data only. Gate deployment on passing critical finance/permission tests. No claims of test completion in this design document.

| Scenario | Expected outcome |
| --- | --- |
| Register student without photo and with complete required guardians/emergency details | Pending application; no admission no./academic access until approved |
| Approve same admission twice concurrently | One enrollment and one unique admission number; idempotent response |
| Parent registers without child | Active account, zero child data, link CTA |
| Two concurrent reviewers claim final guardian slot | Only one approved, other conflict; max two active links |
| Parent enters another student's admission number | Minimal preview only; no academic/financial data before approved link |
| Parent link removed during active session | Next API/file request denied; no stale child cache |
| Teacher accesses another arm directly | Denied even if route/ID guessed |
| Two subject teachers assigned same arm/subject/term | Second assignment rejected; history preserved on replacement |
| Student compulsory subjects and deadline | Compulsory locked; only allowed optional selected; after deadline no self change |
| Upload six images or invalid MIME | Reject; no invalid submission record |
| Assessment total 99 or 101, >5 assignments, >2 tests, >1 exam | Reject; exactly 100 required |
| Score above max, negative or blank required | Reject; blank distinct from zero |
| Import duplicate/unmatched/out-of-range/locked score | Preview errors, no commit until valid confirmation |
| Teacher publishes test, then corrects before report publication | Allowed with reason and audit |
| Subject teacher attempts exam publication | Denied |
| Teacher attempts score correction after published report | Denied; authorized admin can revise with reason |
| Ranking 90,90,89; unequal subject counts | 1,1,3; overall uses mean, exact tie comparison |
| Unsaved register / future / holiday | Unrecorded, no absent; future/holiday save rejected |
| Save register with unchecked eligible student | Student becomes absent on saved date, audit correction on edit |
| Parent with two children, one fee unpaid | Separate eligibility; no data leakage across switch |
| Fee partly paid and published result | Locked, no grades in API/PDF/dashboard/notifications |
| Full verified payment | Immediate next-request result access if published |
| Callback says successful but provider verification fails | Pending/failed/reconciliation; no ledger credit or unlock |
| Duplicate webhook and verify request race | Exactly one successful ledger effect |
| Concurrent partial refunds exceeding remaining amount | Reject excess through transactional reservation |
| Refund requested/failed | No settled balance reduction |
| Successful refund/reversal creates debt | Balance recalculated, next score/PDF request locked |
| Direct old Cloudinary result URL / cached result | No reusable public score URL or cached restricted response |
| Finance Admin modifies active fee / Super attempts same | Denied for both; immutable approved active structure |
| Any actor deletes original payment | No delete endpoint; deny storage mutation path |
| Records Admin views student academic records with debt | Allowed, no finance-only action access |
| Report submitted with missing data | Flag errors, prevent approval/publication |
| Report returned, corrected, approved, published | Versioned workflow and audit, eligible PDF matches snapshot |
| Super bulk principal comment | Applies to selected scope only, author preserved |
| Correct published score affects ranks | Create revised cohort/snapshots; old history retained; no silent inconsistent final ranks |
| Final-term promotions/rollover replay | Non-promoted repeat; prior records preserved; no duplicate enrollment |
| Expelled user/suspended admin has unexpired JWT | API denied immediately |
| Suspended student reads permitted data, attempts submission | Read allowed subject to gate; mutation denied |
| Subject teacher sends note | Class teacher opens note detail, separate profile link, no parent exposure |
| Push unsupported/offline | In-app fallback; no sensitive offline caching |
| Custom light/dark school palette | Accessible contrast, no vendor branding, no broken components |

## 18. Delivery roadmap

Design entire scope before implementation. Phases reflect PRD §29 with early integration of finance gating architecture. Each phase must satisfy relevant tests before production exposure; no ungated result endpoint deployed while finance is incomplete.

| Phase | Deliverables / exit gate |
| --- | --- |
| 0 — Design foundation | Tokens, shells, reusable components, design review, route/permission contracts, chosen infrastructure, resolved blocking policy decisions, synthetic data |
| 1 — Identity and people | Per-school provisioning, auth, statuses, registration, admissions, parent links, teacher/admin invitations, audit foundation; concurrent approval and role tests |
| 2 — Academic structure | Levels/arms/depts/subjects, sessions/terms/calendar, teacher assignments, student subject selection, historical enrollment; uniqueness/scope tests |
| 3 — Academic operations | Assignment submissions, 100-mark configs, scorebook, import preview, attendance registers, audit; math and mobile workflows |
| 4 — Results | Ranking, publication permissions, report snapshots, template/PDF, comments, promotions and rollover; test gate service against synthetic fee accounts; no parent/student score exposure until phase 5 |
| 5 — Finance | Fee approvals, verified Paystack/manual payments, ledger, reconciliation, refunds/reversals, live result gate; gateway sandbox and race-condition tests |
| 6 — Communication | In-app/push, school email adapter, parent/class teacher chat, support tickets, teacher notes, notifications, audit UI; privacy tests |
| 7 — Launch | Full end-to-end across seven roles, accessibility, responsive/device tests, security review, load testing, backup restoration, school pilot, operational handover |

Dependencies: identity before every scoped module; academic calendar/enrollment before attendance/scores; configured assessments before grading; results + fee accounts before family result access; report snapshots before PDF; valid promotions before rollover; transactional outbox foundation before background notifications. Build a small vertical slice first: register student → approve → link parent → assign teacher → record attendance/score → approve fee/report → verify payment → eligible result → refund → lock again. This is a development integration test, not a reduced product scope.

## 19. Design QA and AI agent instructions

This file is the default implementation design reference. Before changing a module, read relevant PRD section and §1 decisions, screen requirements, permissions and domain rules. If inconsistent, use §1 explicit overrides; if unresolved, stop only affected production behavior and mark decision. Never broaden access or invent school policy to make UI work.

Required design review: visual tokens (no random colours), consistent typography/spacing, correct school identity, adaptive layouts, precise status copy, complete loading/empty/error/conflict/locked states, responsive matrix behavior, keyboard accessibility, privacy in DTOs/caching/media, exact role scope, all business rules tested. Reuse shared primitives instead of creating different buttons/tables in each feature. Do not render giant promotional headings on staff pages, rounded pills for every element, gradients everywhere, stock avatars, decorative charts, random shadows or unstructured card grids. Premium = coherent, usable, trustworthy, not unnecessary ornament.

Agent workflow: (1) identify route/module and actors; (2) map PRD and decision dependencies; (3) design DTO and authorization before UI; (4) implement model/index/service and unit tests; (5) create UI states and responsive behavior; (6) integration tests including negative paths; (7) note any deviation and update this file only with approved decisions. Never claim implementation is production-ready based solely on a mockup or passing typecheck. Do not install a new library/provider or select a pricing plan without reviewing compatibility/cost/security. Use fake data only in explicit demo/test mode. Do not fake transactions, emails, uploads, score publication or report generation in a production route.

## 20. PRD traceability

| PRD section / business rule | Design coverage |
| --- | --- |
| §§1–3; BR-001, BR-006, BR-035–037 | §§1,3,5,7,8: standalone deployment and role scope/status |
| §§4–6; BR-002–005, BR-033–034 | §§6.1–6.2,8,9.1,10.2,11.1: registration, account status, linking |
| §§7–9; BR-007–009, BR-032 | §§6.3,6.7,9.1,11.2,11.6: structures, assignments, calendars, enrollment/rollover |
| §§10–11; BR-010–012, BR-015–016 | §§6.4,6.6,9.2,11.3: assignments, score config/import/corrections |
| §12; BR-013–014 | §11.4: equal-weight average and competition ranking |
| §13 | §§6.5,9.2,11.5: separate attendance registers and explicit save |
| §§14–16; BR-017–020 | §§6.6–6.7,8.2,11.6: publication, report cards, comments, promotion |
| §§17–20; BR-021–031 | §§6.8,9.3,10.4,12: fee approval/lock, verified ledger, refunds and gate |
| §§21–22 | §§5,6.9,13: dashboards, messaging, notes, notifications |
| §§23–25 | §§6.10,7–9,14–16: audit, settings, security, responsive/performance |
| §§26–30 | §§6,10,17–18,21: full module inventory, acceptance, phases, open decisions |

## 21. Outstanding decisions and launch dependencies

The owner has confirmed the major design choices. The following are implementation-level details not explicitly resolved by the PRD or owner answers; proposed defaults above are not final school policy. They do not prevent creating the design baseline. Resolve before implementing affected production behavior.

| ID | Decision to confirm | Proposed direction / impact |
| --- | --- | --- |
| D-01 | DOB, gender, previous school requiredness; second guardian address; photo later | Collect DOB/gender/previous school as configurable/optional until confirmed; guardian 1 address mandatory; require second address if second guardian supplied (confirm); photo optional at signup, no automatic later deadline |
| D-02 | Admission number format, rejected applications and reapplication | School-defined unique sequence format; preserve rejected history; controlled reapply, no duplicate pending application |
| D-03 | Placement/arm self-selection, class-teacher uniqueness, ranking cohort | Staff confirms actual arm; one current class teacher per arm/term proposed; rank within arm across departments by equal subject mean; subject cohort within arm; confirm |
| D-04 | Subject attendance eligible meeting dates and calendar corrections | Define scheduling source and historical correction procedure; no blanket absence for non-meeting days |
| D-05 | Late submissions, resubmissions, assignment unpublish | Proposed block late/replacement by default until policy confirmed; preserve all submitted versions |
| D-06 | Assessment config after scores exist, exam minimum, partial component publication | Preserve versioned configs, no silent changes; require controlled admin resolution; proposed one exam; confirm partial publish rules |
| D-07 | Report correction visibility and cohort revision; report average wording; required principal comment | Proposed retain last approved report until revised cohort published; confirm unpublish policy, metric meaning, comment completeness rules |
| D-08 | Fee scope precedence, future approved fee replacements and prepayments, missing fee configuration | Exact scope precedence in §12.1 proposed; no automatic free access; decide prepayment reconciliation and late/missing fee approval handling under strict lock |
| D-09 | Overpayment, payment limits, discounts/waivers/credits, financial adjustment approval | Retain verified overpayment as credit, no automatic transfer; no discounts/waivers unless approved; determine adjustment permissions and approval thresholds |
| D-10 | Teacher suspension reads, parent account lifecycle, staff sensitive fields and scoped audit | Default least privilege; clarify status actions for parent, emergency access, history visibility and whether staff access persists after reassignment |
| D-11 | School support routing, conversation history after teacher change, admin oversight | Support ticket staff assignment policy; no blanket access to private threads; re-evaluate permissions after reassignment |
| D-12 | Final term alternative structures, mid-term promotion, rollover carry-forward | Default final term maps to Third Term; confirm alternative term semantics, fee/score impact of mid-term transfers and which mappings copy |
| D-13 | Grading scale, score precision, grade rounding and required report fields | No default school grading bands invented; hundredths proposed; exact ranking before display rounding; confirm field rules |
| D-14 | Provider selection/regions, Cloudinary private/raw PDF support, backup/SLA, email/push provider, queue | Managed hosting chosen in principle; validate plan capabilities, student data privacy, availability and cost before provisioning |
| D-15 | MFA, retention, export permissions, operational recovery | MFA recommended for privileged roles; school/vendor privacy and retention policy required; do not enable broad export until approved |

## 22. Technical references and verification notes

Primary source: `School_Management_System_PRD_v1.1 (1).pdf`, 22 pages; user-confirmed EduPortal decisions in conversation dated 8 December 2026. Technical guidance below supports implementation choices, not additional product requirements. Check current provider documentation again when implementing.

- MongoDB transactions: https://www.mongodb.com/docs/manual/core/transactions/ — replica set/sharded transactional support; use transactions for cross-document invariants, not as a replacement for sound schema design.
- MongoDB unique indexes and validation: https://www.mongodb.com/docs/manual/tutorial/unique-indexes-schema-validation/ — actual uniqueness and schema constraints; test partial index behavior.
- Cloudinary media access: https://cloudinary.com/documentation/control_access_to_media — authenticated/private delivery and access options; signed delivery alone is not a guarantee of revocable application authorization.
- Cloudinary upload parameters: https://cloudinary.com/documentation/upload_parameters — authenticated delivery for original and derived assets; verify plan and PDF/raw delivery configuration.
- Next.js PWA guide: https://nextjs.org/docs/app/guides/progressive-web-apps — installable web app and push patterns; test actual browser support.
- Paystack integration reference (implementation verification required): https://paystack.com/docs/ — use current official transaction verification, webhook and refund documentation before integrating.

---

**Design baseline complete.** The selected visual identity, full product scope and technical stack are established. This specification intentionally separates confirmed rules from proposed implementation defaults and unresolved policies; it is not a substitute for implementation, legal review, provider validation or actual testing.
