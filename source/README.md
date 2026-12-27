# Vault directory — Nest + Cloudflare Tunnel

This release extends the recovery/operations deployment. Nest runs Node 24, Socket Mode and SQLite. Cloudflare Tunnel fronts the local server. This is not a Workers or Pages build.

## 1. Slack
In https://api.slack.com/apps choose the existing Vault app. Compare slack-manifest.json with App Manifest. Preserve unrelated settings and existing redirect URLs. Keep Socket Mode and Interactivity enabled. Use the existing bot name and App Home settings. Add commands, channels:history, chat:write, channels:read, users:read and users:read.email to bot scopes, reinstall the app after changing scopes, and invite the bot to the intended public channel. Use a test workspace/channel first. Only run invitations where workspace moderators permit them. Use the actual workspace team ID, not the enterprise ID. The Slash command must be /vault.
## 2. Environment
Edit /opt/vault/vault.env with nano as root. Preserve the real ORIGIN, CLIENT_ID, CLIENT_SECRET, ADMIN_SLACK_ID, PORT, SLACK_TEAM_ID and SLACK_APP_TOKEN. Add SLACK_BOT_TOKEN with the bot OAuth token and VAULT_CHANNEL with the public channel ID. Set SLACKSCAN_USER_ID to the verified SlackScan app's U… member ID. See .env.example. No token values go in GitHub. The application ignores SLACK_USER_TOKEN, GITHUB_TOKEN, SLACKSCAN_DM_CHANNEL, REQUIRE_CF_ACCESS and DATABASE_PATH. It retains /opt/vault/app/vault-private-recovery.sqlite. Remove unused credentials from this service. Cloudflare Access policies are configured separately in Zero Trust. Use a named allow policy for the entire hostname, including the callback, if needed. Cloudflare Access does not replace the app allowlist. Keep the OAuth callback at https://vault.hackclubindia.com/auth/callback.
## 3. Install
Copy Vault-Permissions.sh to /root on Nest, outside the app directory. Run:
    bash /root/Vault-Permissions.sh --check
    bash /root/Vault-Permissions.sh
The installer tests in a temporary directory, fetches the official Hack Club flag PNG, backs up existing files under /root, deploys the app, restarts vault.service, and checks the local origin. It requires the existing service and installed @slack/socket-mode. It disables the old duplicate vault-bot.service if loaded. Application files roll back on failed HTTP checks. Keep private backups protected. Backups may contain deleted data. Manually expire them under your retention policy. Restart clears sessions. No invitations run during installation.
## 4. Pilot
Sign in as owner. Go to Consent requests. Enter your own Slack ID for a one-person DM test. Preview, then confirm Send. No matching profile is needed for an ID. The bot sends a one-time code, not an automated /scan. Run /vault allow CODE ships in Slack with the supplied code. Check /vault status and Activity History. Ships queues on approval and the worker runs every 65 seconds, subject to cooldowns. Check Ships Sync and Projects. A Slack-only participant gets no access to the directory. Use /vault leave to remove the profile, end refreshes and suppress future invitations. Do not use leave on a profile you want to keep.
## 5. Thread requests
Clear the individual target. Select DD/MM/YY dates (inclusive IST, up to 184 days) and preview. Only the owner can preview or send. The preview reads up to five pages of top-level message metadata, discards body content, and takes up to 20 distinct authors with replies per manual batch. Slack may return fewer. A preview expires after five minutes. Confirm Send only after reviewing the count. Refresh for progress. No full channel archive or live message subscription. Repeated runs skip recent invitations for 30 days. Blocked members are excluded indefinitely. If no more results appear, narrow the date window. The dates select parent messages, not child reply timestamps.
## 6. Member choices
/vault allow CODE — one-time Slack ID, handle and display name.
Use /vault allow CODE all to approve exactly the listed groups, or press Allow everything listed and confirm. Only fresh requests support all. Never paste the code in another app. To select a subset, use e.g. /vault allow CODE details scan. The new scan permission is separate from details.

/vault allow CODE details adds Slack profile bio, up to ten HTTPS links, real name and available email.
/vault allow CODE scan imports the matching SlackScan result. A thread invitation uses that thread. A DM checks up to five recent history pages for the newest thread with replies started by the consenting member. It checks up to ten pages of that thread for the newest matching reply. No other profiles are saved. If the thread is absent, post your own request in #what-is-my-slack-id, wait for the SlackScan result, and retry the same failed command before expiry. Vault cannot invoke another app's /scan. It cannot reconstruct hidden channels or verify current memberships. A missing HCA or trust value fails the scan and preserves the prior record. Other unavailable fields may be blank. Only the owner and the member can see imported private fields. HCA and trust require status access for other viewers. Successful approval replaces the previous record and clears omitted groups.
/vault allow CODE ships enables hourly Ships updates and public repository details returned by Ships.
/vault decline CODE — suppress new requests, keeping existing records.
/vault leave — withdraw and remove current record and queued projects; audit records and previous backups remain.
If processing fails, review Activity History. A failed request can be retried with its code within 48 hours. Slack may restrict thread reads by token type or installation. If access is denied, do not use a session cookie. Confirm app permissions with the workspace administrator. No access means no thread import.
## Code map
consent.mjs: invitation() is the exact message. preview() selects recent authors or a single authorized handle/Slack ID. send() posts a thread reply or direct request. answer() binds the approval code to the participant, scope and expiry. collect() checks withdrawal before saving. parseReply() checks SlackScan's user ID and record ID. leave() withdraws.
slack.mjs: command() verifies workspace and sender and routes /vault allow, decline and leave. connect() uses Socket Mode.
server.mjs: /invite-preview and /invite-send require owner, session and same-origin JSON. sync() handles Ships v2 paging, rate limits and the queue. /api filters fields. /settings manages session duration.
app.js: invitationPage(), lookupPage(), profile(), shipsPage(), activityPage(), settingsPage(). style.css and index.html control presentation.
Run node test.mjs and node test-consent.mjs from this folder for isolated tests. External services are mocked. No live Slack, OAuth, Cloudflare or Ships verification is implied.

## Request permission again
Open Directory, open a member, scroll to Request permission again, select groups and confirm. The owner can retest their own approved or failed profile immediately. Other members retain a 30-day cooldown. Pending requests and opt-outs are respected. Old approvals do not expand. No database reset is needed.

## Source locations
- app.js lines 220–224 and 340–345 render the controls and submit the selection.
- server.mjs line 222 guards the owner route behind authentication, same-origin and JSON checks.
- consent.mjs lines 16–35 describe each grant and create Slack buttons. Line 36 parses replies. Lines 109–129 create a fresh request. Line 151 starts collection. Line 200 checks the sender-bound code, expiry and scope allowlist.
- slack.mjs lines 23–39 route button clicks through the slash command handler.

## Deployment safeguards
The installer replaces application source files, backs up the entire app and vault.env, and disables the older standalone vault-bot service to avoid competing consumers. Use only on the recovery deployment with vault-private-recovery.sqlite. Review local changes before deployment. It does not migrate vault.db. Keep backups private. It restarts Vault and checks HTTP 200 for / and 401 for an anonymous /api. Health check failure restores previous source files. Session maximum defaults to 72 hours without an idle timer.
