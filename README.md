# EduPortal API

Express, TypeScript, and MongoDB backend for the sibling `../eduportal` Next.js frontend.

## Local setup

Requires Node.js 22+, pnpm 12.28.0, and a MongoDB replica set. Use a dedicated development database.

1. Run `pnpm install`.
2. Copy `.env.example` to `.env`; keep your existing values if already configured.
3. Generate a JWT secret and a separate email encryption key with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Put the generated values in `JWT_SECRET` and `EMAIL_ENCRYPTION_KEY`, respectively.
4. Set `MONGODB_URI` to a local replica set or a dedicated development database on Atlas.
5. Set `SCHOOL_NAME` in `.env` and run `pnpm provision:school` to create the school record in the configured database. Rerunning the command preserves existing school settings. Staff invitations also require an active Super Admin.
6. Run `pnpm dev`.
7. In `../eduportal`, follow its README, then open `http://localhost:3000`. Admin login is directly accessible at `/admin/login`; it is absent from the public homepage.

## API routes

The paths below combine each router's mount in [`src/app.ts`](src/app.ts) with the route declared in `src/routes/`. They are the paths used by both the Express API and the frontend's `/api/*` proxy.

### Public endpoints

| Method | Path          | Purpose                                                                       |
| ------ | ------------- | ----------------------------------------------------------------------------- |
| `GET`  | `/api`        | Check that the Express server responds.                                       |
| `GET`  | `/api/school` | Read the school's public name, motto, contact email, and provisioning status. |

### Authentication

Use `admin`, `teacher`, `parent`, or `student` for `:category`.

| Method | Path                          | Purpose                                                                   |
| ------ | ----------------------------- | ------------------------------------------------------------------------- |
| `POST` | `/api/auth/:category/login`   | Sign in and set session cookies for the category.                         |
| `POST` | `/api/auth/:category/logout`  | Sign out and revoke the account's sessions.                               |
| `POST` | `/api/auth/:category/refresh` | Refresh a remembered session.                                             |
| `GET`  | `/api/auth/:category/me`      | Read the signed-in account, including its role-specific ID when assigned. |

### Profile updates

Each endpoint updates the signed-in user's own name or phone number.

| Method  | Path                           |
| ------- | ------------------------------ |
| `PATCH` | `/api/admin/profile/admin`     |
| `PATCH` | `/api/teacher/profile/teacher` |
| `PATCH` | `/api/parent/profile/parent`   |
| `PATCH` | `/api/student/profile/student` |

### Staff administration

All `/api/admin/staff` routes require a Super Admin. For staff record paths, `:category` is `admin` or `teacher`, and `:id` is the MongoDB account ID.

| Method  | Path                                    | Purpose                                                                     |
| ------- | --------------------------------------- | --------------------------------------------------------------------------- |
| `GET`   | `/api/admin/staff`                      | List staff with pagination, search, and status filters.                     |
| `POST`  | `/api/admin/staff`                      | Create a pending staff account and queue an invitation.                     |
| `GET`   | `/api/admin/staff/:category/:id`        | Read staff details, status history, and the latest email delivery status.   |
| `GET`   | `/api/admin/staff/:category/:id/photo`  | Return the staff member's private profile photo.                            |
| `PATCH` | `/api/admin/staff/:category/:id`        | Update staff details, role, or status and revoke existing sessions.         |
| `POST`  | `/api/admin/staff/:category/:id/invite` | Queue a new invitation for a pending staff account.                         |
| `POST`  | `/api/admin/accounts/reset`             | Let a signed-in administrator request a reset link for an eligible account. |
| `GET`   | `/api/admin/teachers/directory`         | List active teachers' names for Super Admins and records administrators.    |

### Invitation and password reset links

Send the one-time token in the `X-Account-Token` header. Invited teachers upload their photo before completing account setup.

| Method | Path                            | Purpose                                                    |
| ------ | ------------------------------- | ---------------------------------------------------------- |
| `GET`  | `/api/account/account/link`     | Inspect an invitation or reset link.                       |
| `POST` | `/api/account/account/complete` | Set the password and complete invitation setup or a reset. |
| `POST` | `/api/teacher/account/photo`    | Upload a private profile photo during teacher setup.       |

## Gmail and private photos

See [Gmail credential setup](GMAIL_SETUP.md) for step-by-step OAuth credentials,
sender configuration, encryption-key setup, and direct delivery testing.

Create a Google OAuth client, enable Gmail API, and authorize the sending mailbox with the `https://www.googleapis.com/auth/gmail.send` scope and offline access. Set the Gmail values in `.env.example`. The sender must belong to the authorized mailbox or a permitted send-as identity. Keep OAuth tokens and encryption keys on the API server.

Staff invitations and admin-triggered password resets write an encrypted email job in the same transaction as the token/audit changes. The API process polls the durable MongoDB queue every five seconds. No SMTP, public forgot-password endpoint or development-only fake delivery is used. Missing configuration returns 503. Provider failures become a visible failed delivery state; resend a pending invitation from staff details after fixing configuration. A queued response confirms queueing, not delivery. Crash recovery uses a one-minute lease and at-least-once delivery, so an interrupted send can produce duplicate email containing the same single-use link.

Teacher setup requires a phone number and JPEG/PNG/WebP photo, up to 5 MB. Configure Cloudinary authenticated image support. Uploads use authenticated delivery; staff photo reads pass through the authorized API, never a public asset URL. Abandoned/replaced photos are recorded for durable cleanup, processed by the API worker. Verify private originals and delivery using your actual Cloudinary account before production.

See [Gmail sending](https://developers.google.com/workspace/gmail/api/guides/sending) and [Cloudinary authenticated access](https://cloudinary.com/documentation/control_access_to_media).

## Checks

- `pnpm lint`
- `pnpm typecheck`
- `pnpm build`
- `pnpm test`: run the tests under `test/`.
- `pnpm exec tsx --test test/user-routes.test.ts`: current route paths, all four role profiles, account setup, and admin access restrictions.
- `pnpm verify`: all API checks.

The integration suite downloads a MongoDB binary on first use (large on Windows), then caches it. It creates synthetic databases and does not use your `MONGODB_URI` or send live email. The memory-server install script is intentionally disabled; download occurs only when tests run.

## Deployment

Route browser `/api/*` traffic through the Next.js proxy to this API. Set backend `FRONTEND_URL` to the exact HTTPS browser origin and frontend `API_URL` to the API origin. Keep secrets on the server. The Express app trusts one proxy hop in `src/app.ts`. Use HTTPS for cookie-based sessions. JWT lifetimes are controlled by the backend environment settings.

Use `GET /api` for the HTTP health check and `GET /api/school` to verify that the app can read school settings. Use a per-school database and separate provider credentials per environment. Retain the email encryption key across deploys so the worker can read queued messages. [Render deployment guide](RENDER_DEPLOYMENT.md).

Existing login email handling and account models are preserved. Review legacy public media before rollout; no destructive migration is run automatically.
