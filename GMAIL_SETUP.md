# Gmail API credentials for EduPortal

Checked against Google's documentation on 10 December 2026.

This guide obtains the four backend environment values:

| Variable | Meaning | Where you get it |
| --- | --- | --- |
| `GMAIL_CLIENT_ID` | Identifies your OAuth application | Google Cloud OAuth client |
| `GMAIL_CLIENT_SECRET` | Authenticates that OAuth client | Same OAuth client |
| `GMAIL_REFRESH_TOKEN` | Allows the backend to obtain access tokens for the sending mailbox | Mailbox authorization through OAuth Playground |
| `GMAIL_SENDER` | Email address used in the From header | The mailbox you authorize, or its configured send-as alias |

The backend already implements Gmail API sending in `src/services/email.service.ts`. It exchanges the refresh token for an access token, then calls `users/me/messages/send`. You do not need an SMTP password or a Gmail app password for this implementation.

## 1. Choose the sending mailbox

1. Choose an account with Gmail enabled: a Gmail account or a Google Workspace mailbox.
2. Sign in to that account at [Gmail](https://mail.google.com/).
3. Confirm you can send a normal email from it.
4. Write down its complete email address. This will be your initial `GMAIL_SENDER`.

For example, if you authorize `school.notifications@gmail.com`, use:

```dotenv
GMAIL_SENDER=school.notifications@gmail.com
```

Use a mailbox controlled by the school for school deployments. Students, parents, and teachers receiving portal emails do not need to authorize their Google accounts; this setup authorizes the sending mailbox.

Google lists a Gmail-enabled account and a Cloud project as prerequisites. [Gmail API quickstart](https://developers.google.com/workspace/gmail/api/quickstart/nodejs).

## 2. Create or select a Google Cloud project

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Open the project selector near the top of the page.
3. Select your existing EduPortal project, or choose **New Project**.
4. Name a new project something recognizable, such as `EduPortal Mail`.
5. Choose your organization/location if applicable, then create the project.
6. Select that project before continuing. Keep all remaining configuration in this same project.

## 3. Enable Gmail API

1. Go to **APIs & Services → Library**.
2. Search for **Gmail API**.
3. Open it and click **Enable**. If it is already enabled, continue.

You can also open the [Gmail API library page](https://console.cloud.google.com/apis/library/gmail.googleapis.com) with your project selected. Enabling the API is required before using it. [Google's enablement instructions](https://developers.google.com/workspace/gmail/api/quickstart/nodejs#enable_the_api).

## 4. Configure Google Auth Platform

Open **Google Auth Platform → Overview**. If configuration has not started, click **Get Started**. Some console links still use the label **OAuth consent screen**.

1. Set an app name such as `EduPortal Mail`.
2. Select a monitored support email.
3. Choose the appropriate audience below.
4. Enter the developer/contact email requested by the console.
5. Review the policy agreement and finish setup.

The relevant settings are under **Branding**, **Audience**, **Data Access**, and **Clients**. [Google Auth Platform setup](https://support.google.com/cloud/answer/15544987).

### Choose an audience

| Audience | When it applies |
| --- | --- |
| Internal | The project belongs to a Google Cloud organization and the sending mailbox belongs to that organization. |
| External | The authorizing mailbox is outside the project's organization, including normal Gmail accounts. |
| Personal, if offered | Only the Google account that creates this OAuth app will ever authorize its mailbox. |

For **External → Testing**, open **Audience → Test users → Add users**, add the sending mailbox, and save. These are accounts allowed to authorize sending, not email recipients.

Google also offers Personal mode through its [personal onboarding page](https://console.cloud.google.com/auth/onboarding/personal). It restricts authorization to the creator, avoids the seven-day testing-token expiry, and cannot later be converted to Internal or External. Use it only if that permanent restriction suits the deployment; it is not a general school-organization configuration. Workspace administrators may still impose access controls. [Audience modes](https://support.google.com/cloud/answer/15549945).

## 5. Add the sending permission

1. Open **Google Auth Platform → Data Access**.
2. Choose **Add or remove scopes**.
3. Find or manually enter:

   ```text
   https://www.googleapis.com/auth/gmail.send
   ```

4. Select the scope, update the selection, and save.

This scope permits sending email without granting mailbox-reading access. Google classifies it as sensitive. The current backend needs this sending scope; do not add full mailbox access just to send invitations. [Gmail scope definitions](https://developers.google.com/workspace/gmail/api/auth/scopes), [consent and scope configuration](https://developers.google.com/workspace/guides/configure-oauth-consent).

## 6. Obtain GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET

1. Open **Google Auth Platform → Clients → Create client**.
2. Choose **Web application**.
3. Name it `EduPortal Mail Backend`.
4. Under **Authorized redirect URIs**, add exactly:

   ```text
   https://developers.google.com/oauthplayground
   ```

5. Leave JavaScript origins empty for this server-side Playground procedure.
6. Create the client.
7. Copy its **Client ID** into `GMAIL_CLIENT_ID`.
8. Copy its **Client secret** into `GMAIL_CLIENT_SECRET`. Save it securely when shown; download the client JSON if needed and keep it outside the repository.

This workflow uses a web OAuth client because Playground receives the authorization redirect. The backend does not currently expose a Google OAuth callback. The redirect URI must match exactly. [Google's web-server OAuth guide](https://developers.google.com/identity/protocols/oauth2/web-server).

## 7. Obtain GMAIL_REFRESH_TOKEN

1. Open [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground/).
2. Open its gear/settings panel.
3. Choose **Server-side**, Google endpoints, **Offline** access, and **Consent Screen** for the forced prompt.
4. Enable **Use your own OAuth credentials**.
5. Paste the client ID and secret from step 6. Close settings.
6. Under **Step 1**, enter `https://www.googleapis.com/auth/gmail.send` and click **Authorize APIs**.
7. Sign in as the sending mailbox and approve sending permission. If a warning appears, confirm the app is yours before proceeding; do not bypass an organization policy block.
8. Under **Step 2**, click **Exchange authorization code for tokens**.
9. Copy **Refresh token** into `GMAIL_REFRESH_TOKEN`. Do not copy the access token or authorization code instead.

Use your own client: Playground's default credentials produce refresh tokens it revokes after 24 hours. [Playground instructions](https://developers.google.com/oauthplayground/).

## 8. Set GMAIL_SENDER

Set this to the address of the account authorized in step 7. It is not the OAuth client name, the recipient address, or automatically the project's support email.

To use another From address, first configure and verify a supported send-as identity in that mailbox under **Gmail → Settings → See all settings → Accounts and Import / Accounts → Send mail as**. Start with the mailbox's own address to simplify verification. [Google's alias instructions](https://support.google.com/mail/answer/22370).

## 9. Fill in the backend .env

Replace every placeholder below with your own value:

```dotenv
GMAIL_CLIENT_ID=your-client-id.apps.googleusercontent.com
GMAIL_CLIENT_SECRET=your-client-secret
GMAIL_REFRESH_TOKEN=your-refresh-token
GMAIL_SENDER=school.notifications@gmail.com

EMAIL_ENCRYPTION_KEY=your-separately-generated-64-character-hex-key
FRONTEND_URL=http://localhost:3000
```

Use the real HTTPS frontend origin in production. Keep these values on the backend, outside source control; do not add them to `NEXT_PUBLIC_*` variables. Restart the backend after changing them.

### What EMAIL_ENCRYPTION_KEY does

This is a secret generated by you, not a value supplied by Google. Generate it once with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copy the resulting 64 hexadecimal characters into `EMAIL_ENCRYPTION_KEY`.

In this project:

1. An administrator requests an invitation or password reset.
2. `queueAccountLink()` creates the message, including a single-use account-access URL.
3. `encrypt()` uses AES-256-GCM and this key to encrypt the body into MongoDB's `EmailJob.encryptedBody`.
4. `deliverNextEmail()` decrypts the body immediately before sending it.
5. After successful sending, the worker removes the encrypted body from the job.

The account-token collection stores only a hash, but the queued email must retain the usable link for delivery. Encrypting that body prevents someone with only a database copy from reading the link without also obtaining the key.

The key does not encrypt recipient addresses or subjects, and does not replace TLS, Gmail credentials, JWT secrets, or password hashing. Keep it separate from `JWT_SECRET`. Preserve it across restarts and back it up securely: replacing it makes existing queued bodies unreadable. Rotation requires dealing with existing jobs, not just replacing the environment value.

Implementation: `src/helpers/platform.ts`, `src/services/accounts.service.ts`, and `src/services/email.service.ts`.

## 10. Test the Gmail credentials directly

This optional test sends one real email. Use an inbox you control.

Create a temporary file named `src/scripts/test-gmail.ts`:

```typescript
import "dotenv/config";
import { sendGmail } from "../services/email.service.js";

try {
  await sendGmail(
    "replace-with-your-test-inbox@example.com",
    "EduPortal Gmail test",
    "This message confirms the Gmail API credentials work.",
  );
  console.log("Test email accepted by Gmail. Check the recipient inbox and spam folder.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Gmail test failed");
  process.exitCode = 1;
}
```

Replace the recipient, save the file, then run from the backend root:

```powershell
pnpm exec tsx src/scripts/test-gmail.ts
```

Check both the recipient inbox/spam and the sender's Sent folder. Remove the temporary script after testing. This calls the existing sending service directly and does not need a MongoDB connection. It validates OAuth and Gmail sending; it does not validate queue processing or invitation links. Gmail's API accepts MIME content encoded into a message's `raw` field, as the service already implements. [Gmail sending guide](https://developers.google.com/workspace/gmail/api/guides/sending).

## 11. Check queue processing separately

`src/index.ts` starts the email worker after MongoDB connects and the HTTP server starts. The first poll runs after five seconds. Each call to `deliverNextEmail()` processes at most one job, then the worker waits five seconds before polling again. Calls do not overlap within a server process.

Successful invitation creation means the job was queued. Keep the backend running with `pnpm dev` or the built server to process those jobs. Unexpected queue errors are logged and polling continues; delivery failures are recorded on the job. On SIGINT/SIGTERM, the server stops scheduling polls, waits for the current delivery and HTTP requests, then disconnects MongoDB. Use step 10 to check credentials independently if delivery fails.

## 12. Avoid testing-token expiry in deployment

For an **External** app left in **Testing**, authorizations requesting Gmail scopes expire after seven days, including refresh tokens. For a deployment, open **Audience**, use **Publish app** when appropriate, and complete the applicable verification requirements. Reauthorize afterward to obtain a fresh token. Publishing and verification are separate; publishing does not guarantee approval or permanent tokens. [Publishing states](https://support.google.com/cloud/answer/15549945).

Refresh tokens can also stop working if access is revoked, they remain unused for six months, or the Google password changes when Gmail scopes are present. Avoid generating unnecessary replacement tokens: Google limits live refresh tokens per account/client. [Google token expiration rules](https://developers.google.com/identity/protocols/oauth2#expiration).

## 13. Troubleshooting

| Symptom | What to check |
| --- | --- |
| `redirect_uri_mismatch` | The web client's redirect URI must be exactly `https://developers.google.com/oauthplayground`, including scheme and path. |
| Authorization denied in Testing | Add the sending account to the External app's test users and select that account when authorizing. |
| `org_internal` or `client_user_mismatch` | The account does not match the selected Internal/Personal audience. |
| Refresh token missing | Confirm Offline access and forced consent, then repeat authorization and code exchange with your own client. |
| `Gmail authorization failed` | Check the client ID/secret/token belong together; reauthorize if the token expired or was revoked. |
| `Gmail delivery failed` | Check API enablement, `gmail.send` permission, sending mailbox/alias, and account restrictions. |
| `Email delivery is unavailable: ...` | Fill the named backend variable and restart. |
| Encryption key errors | Use exactly 64 hexadecimal characters and the same key that encrypted the queued messages. |
| Direct send succeeds, invitations remain pending | Check worker startup in step 11. |
| A job is marked `failed` | Fix the configuration and resend a pending invitation. The current worker does not automatically retry jobs already marked failed. |

OAuth diagnoses are covered by Google's [web-server OAuth guide](https://developers.google.com/identity/protocols/oauth2/web-server) and [token-expiration guide](https://developers.google.com/identity/protocols/oauth2#expiration). Queue states and application error messages above come from this repository's implementation.
