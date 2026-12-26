# Upgrade Vault on Nest

This ZIP is a source snapshot. It includes no real credentials or profiles. The existing SQLite file stays in the application directory. On first upgrade, earlier invitations are suspended until the owner saves them again. Existing shared profiles remain stored. Review them before inviting viewers. The owner is always ADMIN_SLACK_ID. Restarting clears login sessions.

## 1. Protect the hostname first

In Cloudflare Zero Trust, configure a sign-in method such as email one-time PIN. Under Access controls → Applications, add a self-hosted application for vault.hackclubindia.com covering every path. Add one Allow policy using Emails and your exact address. Do not add Everyone, an email suffix or a bypass. Save and test in a fresh private window. Keep the existing tunnel route. Cloudflare shows its own authentication screen first. Vault then shows its generic denial page with a Hack Club sign-in link. Keep the callback at https://vault.hackclubindia.com/auth/callback. Add future viewers to both layers. Remove both grants at offboarding.

If the earlier tunnel token is still valid, rotate it in the original tunnel and disconnect old connectors. Avoid posting tokens, service command lines or environment files. Check the active tunnel before changing any connector.

## 2. Copy the archive

On your Mac, save the ZIP to Downloads and run:

    scp ~/Downloads/Vault-Private.zip itzdeep2@hackclub.app:~/Vault-Private.zip
    ssh itzdeep2@hackclub.app

The steps below assume the same Nest root shell, vault service user and paths as your existing deployment. Confirm the checkout has no uncommitted work before replacing files:

    cd /opt/vault/app
    runuser -u vault -- git status --short
    apt-get install -y unzip
    stage=$(mktemp -d /opt/vault/stage.XXXXXX)
    unzip -q ~/Vault-Private.zip -d "$stage"
    chown -R vault:vault "$stage"
    cd "$stage"
    runuser -u vault -- npm install --ignore-scripts --omit=dev
    runuser -u vault -- node test.mjs
    runuser -u vault -- node -e "import('@slack/socket-mode').then(m=>console.log(typeof m.SocketModeClient))"

Proceed only if tests pass, the import prints function and there is no local work to overwrite. Keep the same terminal open. Back up the stopped app including SQLite in a private folder outside the checkout:

    umask 077
    backup=$(mktemp -d /root/vault-backup.XXXXXX)
    echo "$backup"
    systemctl stop vault
    cp -a /opt/vault/app "$backup/app" && cp -a /opt/vault/vault.env "$backup/vault.env"

If the backup fails, restart the original service and stop. Otherwise run:

    cp -a "$stage/." /opt/vault/app/
    cd /opt/vault/app
    systemctl start vault
    systemctl is-active vault
    curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: vault.hackclubindia.com' http://127.0.0.1:3000/api

Expect 401 with no login. Test the owner login in your browser. Open Access and check invitations. Review changes before committing them to GitHub. Keep backups and secrets outside Git. To roll back immediately in the same shell, stop Vault, move the new app directory aside, copy the backed-up app and environment file back to their original locations and start Vault. This restores the previous database and access rules.

## 3. Connect the Slack app

At https://api.slack.com/apps create an app from the included slack-manifest.json in the approved workspace. If /vault is taken, resolve the name conflict before installation. Request workspace approval if needed. Install to the workspace. Enable Socket Mode and generate an app-level token with connections:write in Basic Information. Find the actual team ID (T prefix) in workspace details. The enterprise E identifier and channel C identifier are different. Add these two values privately using nano /opt/vault/vault.env:

    SLACK_APP_TOKEN=xapp-REPLACE
    SLACK_TEAM_ID=T_REPLACE

    chmod 600 /opt/vault/vault.env
    systemctl restart vault
    journalctl -u vault -n 15 --no-pager

Look for “Vault Slack commands connected”. The app uses an outbound socket. No incoming webhook, message subscriptions, history permissions, bot OAuth token or Cloudflare bypass is needed. The slash command runs independently of browser authentication. Only Slack IDs directly invited in Vault or the owner can publish from Slack. Email invitees can use the website.

- /vault join explains sharing.
- /vault join confirm publishes your own Slack handle and ID only when no profile exists.
- /vault status checks your own publication.
- /vault leave removes your own profile and synced projects. It does not cancel an invitation.

## 4. Review permissions

Unchecked invitations grant only self-service. Directory adds member names, handles, IDs and links. Projects and Status each require Directory. Categories requires Directory and Status. Sync allows an operator to trigger the shared queue. Only the owner manages grants and sees the last 20 administrative events. SQLite retains up to 200 events. A Slack ID grant takes precedence over a verified email. Revoke both to remove all access. Revoking a publishing grant also removes its associated profile.

Project sync uses the member-specific Ships key and opt-in switch described in README.md. Start with your own account. The site's GitHub repository cards use Ships links. Status is shared at publication time and trust is self-reported. Neither status is a live moderation feed. The deployment stores no Slack channel history. Remove unused keys from the server when a member leaves.
