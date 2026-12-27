<p align="center">
  <img src="https://assets.hackclub.com/flag-standalone.png" width="110" alt="Hack Club flag">
</p>

<h1 align="center">Vault</h1>
<p align="center"><strong>Private member directory and project sharing</strong></p>


## About

Vault is an independent community project that provides a private, searchable directory of member-authorized profiles and shared Hack Club projects. It brings selected profile information and project records into one dashboard, with controlled visibility and administrative tools.

## Features

- Hack Club Auth sign-in with an explicit access allowlist.
- Search shared profiles by username, display name or Slack ID.
- Individual member permission requests through the Vault Slack bot.
- Consent-based profile imports and member-controlled withdrawal.
- JSON contact selection and self-profile import.
- Ships project synchronization, with automatic refresh for opted-in members.
- Custom categories, filters and project views.
- Activity history and role-based permissions.
- Session management and private deployment backups.

## Privacy and security

Vault uses Hack Club Auth to authenticate users. Access to the directory is limited to accounts approved by the Vault administrator, with additional permissions governing available sections.

The reviewed application includes HTTPS deployment support, secure HTTP-only session cookies, same-origin request validation, role checks and restrictions on anonymous API access. Private profile fields are restricted to authorized parties, and member approval is required before importing their SlackScan details.

Authentication is one layer of protection. No software can guarantee complete security. Database files, environment credentials, backups and administrative access must also be protected by the operator. Third-party service availability and permissions may affect integrations.

## Technology

| Component | Technology |
| --- | --- |
| Backend | Node.js 24+ |
| Database | SQLite |
| Frontend | HTML, CSS and JavaScript |
| Authentication | Hack Club Auth |
| Slack integration | Slack Socket Mode |
| Project integration | Ships API |
| Deployment | Nest, systemd and Cloudflare Tunnel |

## Development and testing

From the repository's `source` directory:

```sh
npm install
npm test
```

The tests use simulated external services. Successful tests do not establish that every live integration works or that the application has undergone an independent security audit.

Never commit environment files, OAuth secrets, Slack tokens, databases, logs containing personal information or private backups.

## Disclaimer

Vault is an independent, unofficial community project. It is not an official Hack Club product and is not affiliated with or endorsed by Hack Club unless explicitly stated by Hack Club.

The Hack Club name and logo belong to their respective owners and are used for identification. Vault must be operated with the appropriate workspace permissions and respect for members' privacy, consent, withdrawal choices and applicable community rules. Shared information may be incomplete or outdated. Vault should not be used for surveillance, harassment, profiling or unauthorized collection of personal information.

Do not upload private member records to a public repository.

---

<p align="center">Built for community collaboration, with privacy in mind.</p>
