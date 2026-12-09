# Optional automatic email verification

Server 0.9.0 and extension 0.5.0 can complete an eKool email-code challenge during a requested read. This feature is **off by default**. It does not automate Google verification, passwords, CAPTCHA, SMS, account recovery, registration, consent or device-trust changes.

## Use an existing local Gmail connection

A local Gmail integration using the signed `codex-gmail-bridge-v1` Apps Script protocol is supported. The configuration directory must hold `bridge.dpapi` (Windows CurrentUser DPAPI) or `bridge.json` (other platforms). The existing Gmail integration's credentials are read locally; no key is copied into the browser, repository, environment or command line. The protocol is implemented in [server/verification-mail.js](server/verification-mail.js).

Run with the same Windows account that configured Gmail:

```powershell
node configure-email-verification.js --account student@example.org --gmail-data-dir "$env:LOCALAPPDATA\CodexGmailMcp"
```

The helper verifies the saved and live mailbox accounts before enabling the feature. Set the same exact email in the extension's Google recovery settings and enable recovery there. Reload the extension and eKool tab once. Restart the MCP/local broker after upgrading from an older server. No Gmail browser tab or Gmail MCP process needs to remain open.

## Set up a standalone Gmail bridge

If you do not already have a compatible Gmail connection:

1. While signed in to the intended Gmail/Google Workspace mailbox, create a Google Apps Script project. Copy [gmail-bridge/Code.gs](gmail-bridge/Code.gs) into it and change `EXPECTED_ACCOUNT` to your own exact email. Do not modify or overwrite another integration's deployed script.
2. Show the manifest in project settings and copy [gmail-bridge/appsscript.json](gmail-bridge/appsscript.json). Enable the advanced Gmail API service (and Gmail API in the linked Google Cloud project if requested).
3. Run `initializeBridge` as the mailbox owner and grant the listed read-only Gmail and account-email scopes. Google's Gmail scope covers the mailbox; the supplied bridge code narrows its responses to recent eKool verification mail. School administrators may prohibit the required deployment or authorization.
4. Deploy as a web app, **execute as Me**, with access **Anyone**, so the local broker can call it without a browser session. Requests require an HMAC signing key, fresh timestamp and single-use nonce. Anonymous calls do not return mail or connection credentials. If your organisation prevents this deployment mode, leave this optional feature disabled.
5. Open the deployed `/exec?setup=1` URL while signed in as the mailbox owner and download the connection file. If the owner cannot be identified, setup refuses access; do not loosen that check.
6. Import the file locally:

```powershell
node configure-email-verification.js --account student@example.org --connection-file "C:\path\to\ekool-gmail-connection.json"
```

The imported connection is encrypted with Windows CurrentUser DPAPI under the local eKool data directory; other systems use a mode-0600 JSON file. Delete the downloaded plaintext connection file after successful import. For a previously imported connection, use `--gmail-data-dir` with its local `verification-gmail` directory. Keep both the connection file and deployment signing key private.

## Behaviour and limits

- Only a recognised, visible eKool email-code form at `https://login.ekool.eu` is eligible. It must display the exact configured recipient and have one six-digit code field or six single-digit fields and one recognised confirmation button. Unsupported/masked-recipient layouts require manual completion. New website layouts may need an extension update.
- The challenge is tied to the current tab, page URL, exact account, form elements and an expiring single-use identifier. Navigation, changed input, replacement controls or trusted user keyboard/pointer activity abort submission. No verification links from emails are opened.
- A short Gmail poll happens only when that challenge is encountered during an explicit eKool read. Search is limited to the exact sender/recipient and current login attempt, allowing five seconds of delivery clock skew. Mail older than two minutes is rejected. Pre-existing older challenges need manual completion or a fresh code requested by the user; the MCP never resends codes automatically.
- Both the saved bridge account and live mailbox profile must match. Only `no-reply@ekool.eu` with the exact recipient and Gmail `Delivered-To`, Google's receiving DKIM pass for `ekool.eu`, and aligned DMARC pass qualify. The six-digit code must agree between the recognised subject and body. Missing headers, inconsistent codes, multiple candidates or pagination cause a manual handoff.
- The broker consumes a selected message before attempting submission; an uncertain outcome is not automatically retried. Codes live only in memory and the target form. Codes, subjects and email bodies are never returned by MCP tools or written to application logs. No Gmail mail is modified or marked read.
- Verification shares the existing bounded read budget (up to 45 seconds for browser/mail work). A mail poll has at most 30 seconds; late mail, network errors or a rejected code return `interaction_required` and preserve Brave. A successful response reports `automatically_email_verified: true`, then continues the original eKool read.
- Browser session reuse, `finish_session`, two-minute idle cleanup and user takeover protections remain in effect. The MCP does not select “Trust this device”.

To disable:

```powershell
node configure-email-verification.js --disable
```

This changes only the local eKool setting and takes effect on the next challenge, without a broker restart. It does not delete or revoke a shared Gmail connection. To revoke access entirely, also revoke/delete the relevant Apps Script deployment/authorization in your Google account. Never post verification emails, codes or connection files in issues.
