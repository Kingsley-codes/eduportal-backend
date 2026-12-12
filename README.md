# EduPortal API

Express, TypeScript and MongoDB backend, paired with the sibling `../eduportal` Next.js frontend. The existing category-based account models and authentication routes are retained. Scope: implementation through milestone 04; see [implementation status](docs/implementation-status.md) for verification and remaining release gates.

## Local setup

Requires Node.js 22+, pnpm 12.28.0, and a MongoDB replica set. Use a dedicated development database.

1. Run `pnpm install`.
2. Copy `.env.example` to `.env`; keep your existing values if already configured.
3. Generate a JWT secret and a separate email encryption key with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Put the generated values in `JWT_SECRET` and `EMAIL_ENCRYPTION_KEY`, respectively.
4. Start a local replica set with `docker compose up -d --wait`, or configure a development Atlas replica-set URI. Docker Desktop is required for the local Compose option. This Compose service is for local development.
5. Set the five provisioning fields in `.env`: school name, first/last name, email and a password of 12+ characters (maximum 72 UTF-8 bytes). Run `pnpm provision` once. Remove the provisioning password afterwards. The command refuses an existing school or Super Admin; there is no public provisioning endpoint.
6. Run `pnpm dev`.
7. In `../eduportal`, follow its README, then open `http://localhost:3000`. Admin login is directly accessible at `/admin/login`; it is absent from the public homepage.

Never run provisioning against an existing school to recover access. An active administrator sends account recovery links from the portal.

## Create a Super Admin from the terminal

Set `MONGODB_URI` in `.env`, then run `pnpm create:superadmin`. Enter the first
name, last name, email, and password when prompted. Password input is hidden;
use at least 12 characters and at most 72 UTF-8 bytes.

The command creates an active Super Admin and an audit entry. It refuses duplicate
administrator emails and can add another Super Admin to an existing school. It
does not create school settings; use `pnpm provision` for initial school setup.
For non-interactive use, supply `SUPER_ADMIN_FIRST_NAME`, `SUPER_ADMIN_LAST_NAME`,
`SUPER_ADMIN_EMAIL`, and `SUPER_ADMIN_PASSWORD` as environment variables. Remove
the password afterwards if you save it in `.env`.

## Gmail and private photos

See [Gmail credential setup](GMAIL_SETUP.md) for step-by-step OAuth credentials,
sender configuration, encryption-key setup, and direct delivery testing.

Create a Google OAuth client, enable Gmail API, and authorize the sending mailbox with the `https://www.googleapis.com/auth/gmail.send` scope and offline access. Set the Gmail values in `.env.example`. The sender must belong to the authorized mailbox or a permitted send-as identity. Keep OAuth tokens and encryption keys on the API server.

Staff invitations and admin-triggered password resets write an encrypted email job in the same transaction as the token/audit changes. The API process polls the durable MongoDB queue every five seconds. No SMTP, public forgot-password endpoint or development-only fake delivery is used. Missing configuration returns 503. Provider failures become a visible failed delivery state; resend a pending invitation from staff details after fixing configuration. A queued response confirms queueing, not delivery. Crash recovery uses a one-minute lease and at-least-once delivery, so an interrupted send can produce duplicate email containing the same single-use link.

Teacher setup requires a phone number and JPEG/PNG/WebP photo, up to 5 MB. Configure Cloudinary authenticated image support. Uploads use authenticated delivery; staff photo reads pass through the authorized API, never a public asset URL. Abandoned/replaced photos are recorded for durable cleanup, processed by the API worker. Verify private originals and delivery using your actual Cloudinary account before production.

See [Gmail sending](https://developers.google.com/workspace/gmail/api/guides/sending) and [Cloudinary authenticated access](https://cloudinary.com/documentation/control_access_to_media).

## Checks

Non-auth endpoints are organized by the user performing the action. Each of
`admin`, `teacher`, `parent`, and `student` has a matching file in `src/routes/`
and `src/controllers/`. Admin files contain staff management, private staff photo
reads, password reset requests, the teacher directory, and the admin's own profile.
Teacher files contain profile updates and invitation photo uploads. Parent and
student files currently contain their own profile updates.

Shared account-link inspection and completion live in `account.routes.ts` and
`account.controller.ts`; public school details live in the matching `school`
files. Common profile persistence lives in `src/services/profile.service.ts`.
These routers are mounted at `/api/school` in `src/app.ts`, retaining the existing
endpoint paths. Authentication remains in the existing auth files.

- `pnpm lint`
- `pnpm typecheck`
- `pnpm build`
- `pnpm test:unit`: category authentication tests using model doubles.
- `pnpm test:integration`: real temporary MongoDB replica set, transactions, lifecycle, provisioning and provider adapters.
- `pnpm exec tsx --test test/user-routes.test.ts`: current route paths, all four role profiles, account setup, and admin access restrictions.
- `pnpm verify`: all API checks.

The integration suite downloads a MongoDB binary on first use (large on Windows), then caches it. It creates synthetic databases and does not use your `MONGODB_URI` or send live email. The memory-server install script is intentionally disabled; download occurs only when tests run.

## Deployment

Route browser `/api/*` traffic through the Next.js proxy to this API. Set backend `FRONTEND_URL` to the exact HTTPS browser origin and frontend `API_URL` to the API origin. Do not expose secrets using `NEXT_PUBLIC_` variables. Set `TRUST_PROXY=1` only behind one trusted reverse proxy. Use HTTPS and the existing auth cookie/CSRF configuration. JWT lifetimes remain controlled by your existing environment settings.

`/api/v1/health` is liveness; `/api/v1/ready` pings the database and returns 503 when unavailable. Use a per-school database and separate provider credentials per environment. Back up encryption keys securely: changing the email key makes existing queued bodies unreadable.

Existing login email handling and account models are preserved. Review legacy public media before rollout; no destructive migration is run automatically.
