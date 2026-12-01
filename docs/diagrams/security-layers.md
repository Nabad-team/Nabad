# Security layers

Sprint 5, SCRUM-351. This is a view of the existing application boundaries.

```mermaid
flowchart TD
    user["Browser<br/>HTTPS, same-origin API calls<br/>permission prompts for location and microphone"]
    web["Vercel / Next.js<br/>CSP, anti-framing and nosniff headers<br/>strip spoofed IP headers"]
    boundary["Render API boundary<br/>trusted proxy secret and client IP<br/>origin checks, body limits and rate limits"]
    session["Authentication<br/>signed session cookie<br/>password / Google sign-in and 2FA controls<br/>new passwords: 15+ characters (NIST SP 800-63B-4)<br/>per-account password lock: 15, 30, 60 min"]
    owner["Authorization<br/>self or owned linked profile<br/>404 for inaccessible private records"]
    domain["Domain validation<br/>allowlisted inputs and capability filters<br/>triage rules set urgency floor"]
    db[("MongoDB Atlas<br/>separate staging and production databases")]
    ai["Configured AI service<br/>selected symptoms, questions and report content"]
    routing["HeiGIT<br/>requested starting and destination coordinates"]
    tracking["Sentry / request logs<br/>allowlisted error metadata and request IDs"]
    backup[("Private B2 backup storage<br/>encrypted production backup")]
    public["Public directory routes<br/>read-only facility information"]

    user --> web --> boundary
    boundary --> session --> owner --> domain --> db
    boundary --> public --> db
    domain --> ai
    public -->|"explicit driving-time request"| routing
    boundary -. "scrubbed failures" .-> tracking
    db -->|"scheduled authorized backup workflow"| backup
```

Password guessing meets two layers. At the API boundary, rate limits count per account and network, and per network. In the authentication layer, each account counts its consecutive wrong passwords in the database, from any network: every 5 lock password sign-in for 15, then 30, then 60 minutes (capped), and email the owner one alert. The lock is temporary and capped, never permanent, so nobody can keep the owner locked out by typing wrong passwords for their email (a lockout denial of service). A locked account gets the same answer, after the same password-hash work, as a wrong password or an unknown email. Google sign-in is not affected. See [ADR-07](../quality-attributes.md#adr-07-lock-password-sign-in-temporarily-never-permanently).

The public facility directory and its driving-time endpoint work without sign-in. Favorites and contribution writes require a signed-in account. The ownership layer applies to private patient data.

Google sign-in and email introduce additional service boundaries documented in [architecture](../architecture.md). The [privacy policy](../../frontend/pages/privacy.js) describes what each external service receives.

Pull-request checks protect the change path before the running system. Separate database credentials, required environment validation, the release branch, readiness checks, monitoring and restore drills cover deployment and recovery. See [quality attributes](../quality-attributes.md), [backups](../backups.md) and [operations](../operations.md).

New passwords need at least 15 characters, as [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) (July 2025), section 3.1.1.2 requires for a password that is the only sign-in factor (two-factor sign-in is optional in Nabad). The length is checked only when a password is set, at sign-up and password reset, never at sign-in, so older accounts with 12 to 14-character passwords still sign in. See [ADR-08](../quality-attributes.md#adr-08-require-15-character-passwords-when-one-is-set-never-at-sign-in).
