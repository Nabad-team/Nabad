# Nabad architecture

Nabad has two deployable parts: a **Next.js web app** and a **Node.js/Express API** backed by **MongoDB**. The browser only ever talks to the web app's own site; the web app forwards every `/api/*` request to the API. That keeps the login cookie first-party (`SameSite=Lax`) even though the API runs on another domain.

- Frontend: [frontend/](../frontend) (Next.js pages router, React)
- Backend: [backend/](../backend) (Express, Mongoose)
- Local development: [docker.md](./docker.md)
- Tests: [testing.md](./testing.md)
- Database backups and restore: [backups.md](./backups.md)
- Staging and production, releasing: [environments.md](./environments.md); release log: [releases.md](./releases.md)
- Rolling back a bad release: [rollback.md](./rollback.md)
- Operations (services, access, secrets, what to do when something breaks): [operations.md](./operations.md)

## Production

This diagram shows production. Staging is a second copy with its own Vercel URL, Render service and Atlas database; see [environments.md](./environments.md).

```mermaid
flowchart LR
    user(["User's browser"])
    uptime["UptimeRobot<br/>(every 5 minutes)"]

    subgraph vercel["Vercel"]
        next["Next.js web app<br/>pages + /api/* proxy<br/>(BACKEND_URL, API_PROXY_SECRET)"]
    end

    subgraph render["Render (behind Cloudflare)"]
        api["Node/Express API<br/>health check: /api/health/ready"]
    end

    subgraph ai["AI provider"]
        gemini["Google Gemini<br/>(OpenAI-compatible endpoint)"]
        backup["Backup model<br/>(optional, LLM_FALLBACK_*)"]
    end

    subgraph atlas["MongoDB Atlas"]
        db[("nabad_production")]
    end

    brevo["Brevo<br/>(SMTP relay, port 2525)"]
    google["Google sign-in<br/>(OAuth 2.0 / OpenID Connect)"]
    hibp["Have I Been Pwned<br/>(password range API)"]
    ors["HeiGIT OpenRouteService<br/>(driving times)"]
    sentry["Sentry<br/>(error reports, scrubbed)"]
    osm["OpenStreetMap<br/>(map tiles)"]

    subgraph github["GitHub"]
        repo["Nabad repository<br/>main and production branches"]
        ci["GitHub Actions<br/>tests, safety sets, Docker,<br/>end-to-end, ZAP scan"]
        backupjob["Nightly backup workflow"]
    end
    b2[("Backblaze B2, EU<br/>encrypted backups")]

    user -- "HTTPS: pages and /api/*" --> next
    uptime -- "GET /api/health/ready" --> next
    next -- "HTTPS /api/* + visitor IP" --> api
    api -- "only when the user asks:<br/>symptoms, questions, reports,<br/>prescription photos, history questions" --> gemini
    api -. "if the main model fails" .-> backup
    api -- "TLS, least-privilege user" --> db
    api -- "account and care circle emails" --> brevo
    api -- "sign-in: code exchange, ID token check" --> google
    api -- "first 5 hash characters only" --> hibp
    api -- "coordinates only, on request" --> ors
    api -. "5xx and crashes: type, stack, route" .-> sentry
    next -. "page errors: type, stack, route" .-> sentry
    next -. "map tiles (browser)" .-> osm

    repo -- "pull request" --> ci
    repo -- "release: merge to production" --> next
    repo -- "release: render.yaml Blueprint" --> api
    backupjob -- "dump, test restore, encrypt" --> b2
    db -. "read nightly" .-> backupjob
```

- **Vercel** builds and hosts the web app from `frontend/` (https://nabad-psi.vercel.app). [next.config.js](../frontend/next.config.js) rewrites `/api/*` to `BACKEND_URL`; a production build without it fails on purpose.
- **Render** runs the API from [render.yaml](../render.yaml) (`npm ci`, `npm start`, Node 24) and only routes traffic to it once `/api/health/ready` answers, which requires a working database connection. Secrets are entered in the Render dashboard, never committed.
- **Google Gemini** currently provides the AI for the symptom check, the health assistant and report review, reading prescription photos, and answers about your own history when the user ticks "Let AI write the answer". Each is used only when the user takes that action; what each one sends is listed in the [Privacy Policy](../frontend/pages/privacy.js) and summarised on My profile (Privacy at a glance). An optional backup model (`LLM_FALLBACK_*`) answers symptom checks when the main model fails; see [AI fallback and usage limits](./ai-fallback.md). The API calls Gemini's OpenAI-compatible endpoint over HTTPS with an API key; `LLM_PROVIDER`, `LLM_API_URL`, `LLM_API_KEY` and `LLM_MODEL` are set on the Render dashboard, so Blueprint deploys never overwrite them. Symptom descriptions, questions and attached reports are sent to Google, but never the user's name, email or profile, and the API does not log them. A self-hosted Ollama server is an optional alternative for the future; see [self-hosted AI](./self-hosted-ai.md).
- **MongoDB Atlas** holds one database per environment (`nabad_production`, `nabad_staging`); the API refuses to start in a hosted environment if `MONGO_DB_NAME` doesn't match `APP_ENV`. The free cluster has no built-in backups, so a nightly GitHub Actions workflow backs up `nabad_production`, encrypted, to a private Backblaze B2 bucket in the EU; see [backups.md](./backups.md).
- **Brevo** sends email over SMTP. Render's free tier blocks the usual SMTP ports, so it uses port 2525 with STARTTLS.
- **Google sign-in** is optional and goes through the frontend's `/api` rewrite, so the OAuth state cookie stays on the same site.
- **Cloudflare** sits in front of Render (Render's own edge). The API learns each visitor's IP from the Next.js proxy, which vouches for it with `API_PROXY_SECRET`; see [Client IP](./environments.md#client-ip).
- **HeiGIT OpenRouteService** estimates driving times to facilities in the provider directory, only when the user asks. The API sends coordinates, never an account id or health data (`OPENROUTESERVICE_API_KEY`). The browser loads map tiles from **OpenStreetMap**.
- **Backblaze B2** keeps the encrypted nightly backups made by GitHub Actions, in the EU; see [backups.md](./backups.md).
- **Sentry** receives error reports from the API, the web app's server and the browser, when `SENTRY_DSN` (Render) and `NEXT_PUBLIC_SENTRY_DSN` (Vercel) are set. They never contain health or personal data; see [Error tracking](#error-tracking-sentry).
- **UptimeRobot** checks https://nabad-psi.vercel.app/api/health/ready every 5 minutes, which tests Vercel, the API and the database in one request, emails us when it fails and runs the public [status page](https://stats.uptimerobot.com/GFwdUOKlhv). Our 99% monthly uptime target and what to do on an alert are in [uptime.md](./uptime.md).
- **GitHub Actions** runs on every pull request to `main`: frontend tests and build, backend tests against a temporary in-memory MongoDB, the triage quality and clinical safety sets, the medical report safety gate, the backup tooling checks, a build of both Docker images, and the Selenium end-to-end suite against a throwaway Docker Compose copy of the app (see [testing.md](./testing.md)). Merging to `main` deploys staging; a release pull request from `main` to `production` deploys production ([environments.md](./environments.md)).

## Local development (Docker Compose)

```mermaid
flowchart LR
    dev(["Developer's browser"])

    subgraph host["Your machine (ports bound to 127.0.0.1)"]
        subgraph net["Compose network: nabad"]
            frontend["frontend<br/>Next.js standalone server<br/>:3000"]
            backend["backend<br/>Node/Express API, APP_ENV=development<br/>:5000"]
            mongo[("mongo<br/>mongo:7.0.43<br/>nabad_development")]
            mailpit["mailpit<br/>SMTP :1025, inbox :8025"]
        end
        vol[("volume: mongo7-data")]
    end

    dev -- "localhost:3000" --> frontend
    dev -- "localhost:8025 (inbox)" --> mailpit
    dev -. "localhost:5000 (API, optional)" .-> backend
    dev -. "localhost:27018 (Compass, optional)" .-> mongo
    frontend -- "/api/* to http://backend:5000" --> backend
    backend -- "mongodb://mongo:27017" --> mongo
    backend -- "SMTP mailpit:1025" --> mailpit
    mongo --- vol
```

`docker compose up` starts the web app, API, database and local email inbox for regular development and Selenium. Add [docker-compose.ai.yml](../docker-compose.ai.yml) to run Ollama locally; this downloads several GB of model data on first use. Every email lands in Mailpit. Configuration comes from [.env.docker.example](../.env.docker.example) and the Compose files. See [docker.md](./docker.md).

## Backend modules

The API ([backend/src/app.js](../backend/src/app.js)) mounts one router per area under `/api`. Every route except sign-in, signup, email verification, password reset and the health checks requires a session (`requireAuth`).

| Area | Code | What it does |
| --- | --- | --- |
| Health checks | `routes/health.js` | `/api/health` (alive) and `/api/health/ready` (database reachable), used by Render and the Docker health checks. |
| Authentication | `routes/auth.js`, `email.js`, `session.js`, `sessionConfig.js`, `twoFactorProtection.js`, `passwordHashing.js`, `passwordPolicy.js` | Signup with email verification, sign-in, email 2FA with trusted devices, password reset, Google sign-in, sign-out. |
| Profiles and linked profiles | `routes/profile.js`, `routes/emergencyContact.js`, `middleware/profileAccess.js` | The user's own profile (details, picture, emergency contact), up to 30 linked profiles for people they look after (child, parent, spouse, or "other", such as a nurse's residents), and account deletion. |
| Medications | `routes/medications.js`, `models/Medication.js` | Each profile's medication list: add, edit, mark discontinued, delete. The [medication overview](#medication-overview) shows every profile's list on one page. |
| Water and sleep | `routes/wellbeing.js`, `models/Wellbeing.js` | Daily water glasses against a target, sleep hours and quality, and history. Days are the user's local calendar date. |
| My health | `routes/healthProfile.js`, `healthProfile.js`, `models/HealthFact.js` | Health facts per profile (sex, height, weight, blood type, pregnancy, conditions, allergies, smoking), each with a source and a confirmed/suggested status, and the **AI health summary**. |
| Notifications | `notifications.js`, `routes/notifications.js`, `models/Notification.js`, `appointmentReminders.js` | In-app notifications per profile: history, unread count, mark read, delete, and which types the user gets. Created only through `notify()`; see [Notifications](#notifications). |
| Care circle | `careCircle.js`, `routes/careCircle.js`, `models/CareCircle.js`, `email.js` | People a user invites by email to be alerted when one of their symptom checks needs attention. Invitations, membership, and the alerts; see [Care circle](#care-circle). |
| Download my data | `dataExport.js`, `routes/account.js` | One JSON file of everything stored about the account (`GET /api/account/export`), after the user confirms it's them; see [Download my data](#download-my-data). |
| Appointments | `routes/appointments.js`, `models/Appointment.js`, `appointmentReminders.js` | Each profile's appointments, with a reminder in the bell before each one; see [Notifications](#notifications). |
| Vitals | `routes/vitals.js`, `models/VitalReading.js` | Blood pressure, heart rate and temperature readings per profile. |
| Medical documents | `routes/medicalDocuments.js`, `models/MedicalDocument.js` | Lab results, imaging, letters and other files per profile (upload, rename, date, download, delete). |
| Identification and coverage | `routes/profileCoverage.js`, `models/ProfileCoverage.js` | A profile's ID, insurance and NSSF files and flags, kept apart from medical records and never shared with a doctor link. |
| Visit preparation | `routes/visitPrep.js`, `models/VisitPrep.js`, `routes/visitPrepShares.js`, `models/VisitPrepShare.js` | The visit sheet's edits, notes, chosen documents and **questions for my doctor** (SCRUM-333), and read-only doctor links: a hashed, expiring, revocable token that the clinician can mark accurate. The link, the export and the PDF are built in the browser from the sheet. |
| History | `routes/history.js`, `historyQuestions.js`, `healthStory.js` | **My health story** (SCRUM-332), a month-by-month timeline of a profile's symptom checks, appointments, medication changes, documents and vitals (`GET /api/history/timeline`), and [questions about your history](./history-questions.md) (`POST /api/history/ask`). |
| Emergency card | `routes/emergencyCard.js` | The printable emergency information card of a profile; the browser can keep one offline copy ([offline-emergency-info.md](./offline-emergency-info.md)). |
| Provider directory | `routes/providers.js`, `providers/`, `models/Provider*.js` | Hospitals, clinics, laboratories and imaging centres: search, filters, opening hours, favourites, visit feedback, corrections and driving times; see [provider-directory.md](./provider-directory.md). |
| Health assistant and reports | `routes/reports.js`, `reports/`, `models/ReportConversation.js` | Health questions and written report explanations with the AI; see [AI report explanations](#ai-report-explanations). |
| Prescription photos | `routes/prescriptions.js`, `prescriptionReader.js` | Reads the medicines on a prescription photo for the person to confirm; see [prescription-photos.md](./prescription-photos.md). |
| Header search | `routes/search.js`, `searchPages.js` | Finds pages and the active profile's own records from the header ([header-search.md](./header-search.md)). |
| Usage dashboard | `routes/usage.js`, `usageAnalytics.js`, `models/UsageDaily.js` | Anonymous daily totals for the team (SCRUM-311), team members only. |
| Triage | `routes/triage.js`, `triage/` | One triage engine: urgency classification with follow-up questions, red-flag detection, emergency routing and self-care (`triage/careGuidance.js`). The Sprint 1 safety check (`policy.js`, `/assess`, `/emergency-route`, the `/triage` page) is retired. The rules are the safety floor; `triage/ai/` adds an optional language-model assessment on top (`POST /api/triage/ai-assess`). |
| Logging | `logger.js` | One JSON line per event with allowlisted fields only. |
| Error tracking | `errorTracking.js`, `logger.js` (central error handler) | Sends crashes and 5xx errors to Sentry, scrubbed, when `SENTRY_DSN` is set; see [Error tracking](#error-tracking-sentry). |

### The shared ownership check

All health data is stored per profile with two ids: `owner` (the account) and `profileId` (the owner's own profile, stored as the user id, or one of their linked profiles). [middleware/profileAccess.js](../backend/src/middleware/profileAccess.js) `resolveProfile` is the one place that decides whose data a request is about: it reads `?profileId=` (`self` by default), checks that a linked profile belongs to the signed-in user, and sets `req.profileId`. Medications, water and sleep, and My health all use it, and every query filters by both `owner` and `profileId`. Anything that isn't the user's (another user's dependent, a malformed id) answers **404, exactly like something that doesn't exist**, so ids can't be probed.

### Medication overview

The **Medication overview** page (`/medication-overview`, SCRUM-150) shows the medications of the signed-in user and **all their linked profiles** on one page, for example a nurse (Layla) checking her residents during a shift. It **reuses linked profiles**: a nurse adds each resident as a linked profile (relationship "other"), exactly like a caregiver adds a family member. There is no new sharing or permission system and no new model.

- `GET /api/medications/overview` answers with one entry per profile (`self` first, then linked profiles oldest first): id, name, counts, and each medication's name, dose, unit, form, frequency, times, status, dates and `updatedAt` (not its notes). It needs no `?profileId=` and makes three queries in total, whatever the number of residents: the user, their linked profiles, and every medication with `owner` = the signed-in user whose `profileId` is one of those profiles. Another account's profiles and medications can never appear.
- The server computes the shift flags: **no medications recorded**, an active medication **missing a dose** or **missing a schedule** (no frequency and no times), and **changed in the last 7 days** (`updatedAt`).
- The page is read-only: search by person or medication name, "only people with active medications", "show discontinued medications", and **Print for handover**, which prints only what is on screen. Each section's edit link switches the header's active profile and opens that person's normal Medications page.
- Every value is labelled, on screen and on paper (Dose, Route / form, Frequency, Times, Started or Dates, Last updated), so nothing is a bare number. A missing dose or frequency reads "Not recorded".
- **Same names:** when two or more people share a name (ignoring case and extra spaces), each heading adds a distinguishing detail from existing profile fields only: who they are to the user (relationship, or "You"), date of birth if saved, and, only if those match too, the date the profile was added. Each also gets a "Same name as another person, check carefully" note. The response includes `dateOfBirth` and `addedOn` for this.
- **Printing** adds "Confidential health information. Do not leave unattended.": at the bottom of every page through a CSS page margin box (Chrome and Edge), and once at the end of the printout in every browser.
- Limit: an account can link up to 30 profiles (`MAX_LINKED_PROFILES` in `routes/profile.js` and `frontend/lib/profileApi.js`), raised from 10 for nurses. The overview itself handles up to 100.

### Notifications

[notifications.js](../backend/src/notifications.js) `notify(owner, profileId, type, data)` is **the single way to create a notification**. Features call it; nothing else writes to the `Notification` model, and the API (`/api/notifications`) can only read, mark read and delete them.

```js
await notify(caregiverId, "self", "caregiver_urgent", {
  title: "Care circle alert",
  message: "Rana's symptom check needs attention (emergency).",
  link: "/notifications",                   // optional, a page inside Nabad
  phone: "+96170123456",                    // optional, the bell shows a Call button
  dedupeKey: `care:${ranaId}:${profileId}:${checkHash}`, // the same event always gives the same key
});
```

- **Types:** `appointment_reminder`, `emergency_alert`, `caregiver_urgent`, `document_ready`, `system`.
- **Profiles:** `profileId` is `"self"`, the owner's id or one of their linked profiles, checked with the shared ownership check (`ownedProfileId` in `middleware/profileAccess.js`). Anything else creates nothing.
- **Preferences:** users turn types off on the profile page (`PUT /api/notifications/preferences`, stored as `mutedNotificationTypes` on the user). `emergency_alert` and `caregiver_urgent` are safety-critical: they are always on, the API refuses to turn them off and the schema can't store them as muted.
- **Dedupe:** a unique index on `(owner, dedupeKey)`. Calling `notify` again for the same event, even from two servers at once, creates nothing and returns `null`.
- **Minimal content:** a title (80 characters), message (200) and optional phone number that say who and what, never symptom text, appointment titles or notes, or other health details. `link` must be a path inside Nabad.
- **Emails are stricter than the bell.** The care circle alert email's subject and first line can show in inbox previews and on locked phones, so they carry no level and no medical words: "Please contact Rana now" (emergency) or "Please check in with Rana" (urgent), then "Open Nabad to see why." The in-app alert keeps "Rana's symptom check needs attention (emergency)." behind sign-in.
- **Retention:** a TTL index deletes notifications 90 days after they are created. Removing a linked profile or the account deletes theirs through the [health-data deletion helper](#the-health-data-deletion-helper).

`notify` returns the new notification, or `null` when the type is turned off, the profile isn't the owner's, the account is gone or the key was already used.

**API** (`/api/notifications`, sign-in required, every query filtered by `owner`): `GET /` (newest first; `page`, `limit` up to 50, `profileId`, `unread=true`), `GET /unread-count`, `POST /:id/read`, `POST /read-all`, `DELETE /:id`, `GET` and `PUT /preferences`. Another user's notification or dependent answers 404. Reads are limited to 300 and writes to 100 per account per 15 minutes; nothing about a notification is logged.

**Appointment reminders.** The appointments page still shows its own browser reminder while it is open. That pop-up can appear on a locked screen, so it says only "Nabad reminder" and "You have an appointment at 16:30. Open Nabad for details.": never the appointment's title, clinic or date (`frontend/lib/appointmentPopup.js`). On top of that, [appointmentReminders.js](../backend/src/appointmentReminders.js) runs every minute in the API process and calls `notify` for every appointment whose reminder time has come and that hasn't started (the same window as the page's "Reminder due"). Each save stores the appointment's `startsAt` and `remindAt`, worked out from its local date and time in the browser's time zone (sent with each save; `Asia/Beirut` for appointments saved before). The dedupe key is `appointment:<id>:<startsAt>:<reminderMinutes>`, so a rerun or a second server never repeats a reminder, and rescheduling arms a new one. Older appointments get `startsAt` and `remindAt` when the API starts. The message names only who, the hospital and when: "Sami's appointment at AUBMC is in 1 hour (09:30)."

**Frontend:** the bell in the header ([NotificationBell.js](../frontend/components/NotificationBell.js)) shows the unread count (checked every 60 seconds, when the tab regains focus, and after a change on the page) and a panel with the latest five; [/notifications](../frontend/pages/notifications.js) has the full history; the preferences are on the profile page ([NotificationPreferences.js](../frontend/components/NotificationPreferences.js)).

### Care circle

Any user can invite up to 5 people to their **care circle**. Members are told when one of the inviter's symptom checks (their own, or one of their linked profiles') comes out **urgent or emergency**. They never see symptoms, answers, advice or any other health detail: only the person's name, the level, and the inviter's phone number if they saved one on their profile.

**Model** ([models/CareCircle.js](../backend/src/models/CareCircle.js)): one document per person in a circle, `inviter` (the account being looked after), `member` (the caregiver's account, once accepted), `status` (`pending` or `active`), `inviteEmail`, `inviteTokenHash` (SHA-256 of the one-time token; the token itself is only in the email), `expiresAt` (7 days; a TTL index removes expired invitations) and the created and accepted dates. Relationships work in any direction and a person can be in several circles. Unique indexes stop the same address being invited twice at once or the same person joining a circle twice.

**API** (`/api/care-circle`, [routes/careCircle.js](../backend/src/routes/careCircle.js); every query filtered by `inviter` or `member` = the signed-in user):

| Route | Who | What |
| --- | --- | --- |
| `GET /` | anyone signed in | `members`, `pending` invitations, `circles` the user is in (the inviter's name only), `maxMembers`. |
| `POST /invites` `{ email }` | inviter | Emails a link to `/care-circle/accept?token=…` through the email service ([email.js](../backend/src/email.js)). Inviting the same address again replaces the link. **Never looks the address up**, so the answer (202) is the same whether or not it has a Nabad account. 10 invitations per account per hour. |
| `POST /invites/lookup` `{ token }` | no sign-in | Who sent the invitation and to which email, for the accept page. |
| `POST /invites/accept` `{ token }` | the invited email | Only an account signed in with the invited email can accept (403 otherwise); the token is checked and removed in one atomic update, so a link works once. Expired or used links answer 400. The inviter gets a `system` notification. |
| `DELETE /invites/:id`, `DELETE /members/:id` | inviter | Cancel an invitation, remove a member. |
| `DELETE /circles/:id` | member | Leave a circle. |

Anything that isn't the user's answers 404. Deleting either account removes its relationships in both directions (`deleteCareCircles` in [careCircle.js](../backend/src/careCircle.js), called by account deletion).

**The alert flow:**

1. The symptoms page sends a `checkId` (a random id per check) to `POST /api/triage/ai-assess`, and the same id again with the follow-up answers.
2. After the result is final and the response has been sent, the triage route makes **one call**, `alertCareCircleInBackground({ owner, profileId, level, checkId })`. Only the level goes in, never the symptoms or answers, and a failure is logged without failing the check.
3. For `urgent` and `emergency` only, every **active** member (never a pending invitee) gets `notify(member, "self", "caregiver_urgent", …)`, always on whatever their preferences say, and a short email. The message is "Rana's symptom check needs attention (emergency)." (for a linked profile: "Sami's symptom check needs attention (urgent), from Rana's account."), with a link to Nabad and Rana's phone number if saved.
4. **One alert per check:** the dedupe key is `care:<inviter>:<profileId>:<sha256(checkId)>`, so a retry or the follow-up answers never alert twice; the email is only sent when `notify` created the notification. Without a `checkId`, one alert per profile per 10 minutes.
5. Logs say only `care_circle_alerted` with how many members were told: no names, levels, emails or phone numbers.

The first urgent or emergency result of a check alerts, even if follow-up questions are still offered: the user may skip them, and then that result is the final one.

**Frontend:** [/care-circle](../frontend/pages/care-circle/index.js) (in the account menu) to invite, see pending invitations, remove members and leave circles; [/care-circle/accept](../frontend/pages/care-circle/accept.js) from the email, which sends signed-out visitors to log in or sign up with the invited email (`?next=` brings them back); alerts appear in the bell and on `/notifications` with a **Call** button when there is a phone number.

### The AI health summary

[healthProfile.js](../backend/src/healthProfile.js) `buildHealthSummary` turns a profile's age, confirmed health facts and active medications into a short plain-text summary. The user sees it on My health, and `getHealthSummary(owner, profileId)` is the entry point the AI triage will use for context. Only **confirmed** facts are included (suggested ones wait for the user), and free text is collapsed to one line so it can never pose as another line of the summary.

### AI triage

`POST /api/triage/ai-assess` (`triage/ai/`) adds a language model to triage, with the rules keeping the final say:

| File | Role |
| --- | --- |
| `llmClient.js` | Uses Ollama's native `/api/chat` when `LLM_PROVIDER=ollama`, or an OpenAI-compatible endpoint otherwise. Hosted URLs require HTTPS; private Docker Ollama HTTP requires an explicit flag. Default timeout is 15 s (up to 60 s). Unset means model-assisted triage is off. |
| `prompt.js` | The fixed instructions (levels, never diagnose, no medicines or doses, no phone numbers or links, never below the minimum level) and the user message with the user's text inside `<symptoms>` tags, treated as data. |
| `guardrails.js` | Before the model: removes `<symptoms>` tags and control characters, and skips the model when the text tries to give it orders. After: the reply must be JSON with a known level and a reason; sentences with a dose, a phone number, a link, a certain diagnosis or false reassurance are dropped; the final level is the more serious of the rules and the model. |
| `aiTriage.js` | Runs the rules first. An emergency answers at once without the model. If the model is off, slow, unreachable or its reply is rejected, the rules answer alone and `ai.reason` says why. |
| `modelAccess.js` | Where every route gets its model client (SCRUM-310). Symptom checks try the main model, then an optional backup model (`LLM_FALLBACK_*`); usage limits stop calls before the provider's free quota runs out, and a model that just answered 429/401/403 or failed three times in a row is paused briefly. See [AI fallback and usage limits](./ai-fallback.md). |

The model can raise the urgency but never lower it. Self-care steps are only shown for routine results. Only the outcome code and duration are logged, never the symptoms or the model's words. Each account can run 30 AI assessments per 15 minutes. The unit tests use a fake model, so they need no API key.

### My history: health story and questions

`GET /api/history/timeline` (`healthStory.js`, SCRUM-332) returns a profile's symptom checks, appointments, medication changes (started and stopped), documents and vitals month by month, newest first, six months at a time, with a link to each record's page. Vitals are grouped into one entry per day. It is read-only, filtered by `owner` and `profileId` like every health query, and never sent to the AI. See [My health story](./history-questions.md#my-health-story-scrum-332).

`POST /api/history/ask` answers questions such as "When did I last have a headache?" from the profile's own symptom checks, appointments, medications and documents, with an optional AI-written answer. See [Asking questions about your own history](./history-questions.md).

### Prescription photos

`POST /api/prescriptions/read` reads the medicines on a prescription photo or PDF with the configured model, and `POST /api/prescriptions/apply` adds the ones the person confirms to the medication list. See [Adding medicines from a prescription photo](./prescription-photos.md).

### AI report explanations

`POST /api/reports/analyze` requires sign-in and accepts PDF, DOCX, UTF-8 TXT/CSV, or a JPG/PNG/WebP photo (3 MB maximum). `reports/extract.js` extracts searchable PDF text in memory (up to 25 pages / 30,000 characters), reads the Word document body without extracting files to disk, and limits all extracted text. Photos are sent as image input only when `LLM_VISION_ENABLED=true` and the configured model supports vision. Only written reports are in scope: raw MRI/CT/X-ray/ultrasound images and DICOM are not interpreted. The report and optional question are sent to the configured model server, are not persisted by Nabad, and are excluded from logs. Each account can request five structured report explanations per 15 minutes.

`POST /api/reports/chat` supports general health-information questions and follow-up questions about an optional supported attachment. The browser keeps the conversation in memory and sends only the last eight messages to the API; Nabad does not persist the chat. An attachment is re-sent to the configured provider on every follow-up. Chat is limited to 20 messages per account every 15 minutes. Answers are filtered for unsafe content and, for text reports, their numeric values and quoted evidence are checked against the extracted report.

`reports/analyze.js` asks for a fixed JSON schema and validates every output field. It rejects non-report documents, unverifiable quotes from extracted report text, unsafe or malformed model replies, and unavailable model responses; it never substitutes fabricated output. Explicit critical/urgent wording in extracted text cannot be downgraded below same-day review. The health assistant uses a configurable general-purpose language model, not a clinically validated diagnostic device. It can answer common health-information questions, but it cannot guarantee a reliable answer to every question. A clinician/product owner must approve the prompts, provider/data handling, and clinical behavior before enabling it for patients; it must not be presented as a diagnosis or confirmation that a result is safe.

The health assistant can optionally retrieve reviewed knowledge before generation. Set `RAG_ENABLED=true`, `RAG_KNOWLEDGE_PATH` to an absolute JSON corpus path, and optionally `RAG_MAX_RESULTS` from 1 to 8 (default 4). Each record must have a stable `id`, semantic `version` (`major.minor.patch`), `title`, `passage`, an HTTPS `sourceUrl`, `publisher`, `languages`, `approved: true`, `reviewedAt`, and a future `reviewExpiresAt`. Invalid, unversioned, unapproved, future-reviewed, or expired records are excluded. Change the version whenever a passage or its interpretation changes. Only the current question is used as the retrieval query; report text and conversation history are never sent to retrieval. Returned citation IDs are checked against the retrieved set and the UI receives source metadata—including version and review date—from the server, not model-authored links. This local retrieval boundary works with both Gemini and Ollama. Keep RAG disabled until a clinician/product owner has approved the corpus.

The customized health assistant and report explainer are English-only. Requests containing clearly non-English scripts are rejected before retrieval or model invocation, retrieved corpus records must declare exactly `languages: ["en"]`, prompts require English output, and non-English generated replies are regenerated once and then blocked. This deterministic script boundary is intentionally narrower than general language identification: it preserves Latin-script names and medical terminology but does not prove that every Latin-script sentence is English. The separate synthetic customization datasets and their validation workflow are documented in [backend/datasets/README.md](../backend/datasets/README.md); HealthBench and the advanced evaluation cases remain held out from training.

### Download my data

`GET /api/account/export` answers with one JSON file (`nabad-data-YYYY-MM-DD.json`, `Content-Disposition: attachment`, `Cache-Control: no-store`) with `format`, `formatVersion` and `exportedAt`, then: `account`, `emergencyContact`, `notificationPreferences`, `favoriteProviders`, `careCircle` (`peopleIInvited` with names and emails, `circlesIBelongTo` with the inviter's name only), and `profiles`: the account owner's (`id: "self"`) and each linked profile's, with every kind of health data stored for it.

- **Confirmation.** `POST /api/account/export/confirm` takes the password, or the email for Google-only accounts (as for account deletion), and sets a `dataExportConfirm` cookie (HttpOnly, path `/api/account/export`, 5 minutes) bound to the account, the session and its `authVersion`. The download clears it, so each confirmation allows one download. Confirming is limited to 10 tries in 15 minutes per account.
- **Limits, email and logs.** At most 3 downloads an hour per account. After each one the user is emailed "A copy of your Nabad data was downloaded. If this wasn't you, change your password." Logs record only `data_exported` and the file's size in `bytes`.
- **The registry.** [dataExport.js](../backend/src/dataExport.js) lists every exported model, and for each one which database fields go into the file (with readable names) and which never do, with the reason (password and token hashes, 2FA data, trusted devices, internal keys). Models that hold nothing about an account (the provider directory) are in `EXCLUDED_MODELS` with a reason. [dataExport.test.js](../backend/tests/dataExport.test.js) fails when a model or a field is in neither, so a new feature has to decide what its data looks like in the export. Every query filters by the signed-in account, so nothing of another user's can be in the file.

### Error tracking (Sentry)

Production errors are reported to [Sentry](https://sentry.io), which alerts the team. Nothing is set up or sent unless the DSN is set, so local runs, tests, Docker and CI never send anything.

| Where | Code | Turned on by | What is reported |
| --- | --- | --- | --- |
| API | [errorTracking.js](../backend/src/errorTracking.js), the central error handler in [logger.js](../backend/src/logger.js), [server.js](../backend/src/server.js) | `SENTRY_DSN` (Render) | Every 5xx answered by the central error handler, uncaught exceptions and unhandled rejections (the process still exits, as without Sentry), and a failed startup |
| Web app, browser | [instrumentation-client.js](../frontend/instrumentation-client.js), [lib/sentry.js](../frontend/lib/sentry.js) | `NEXT_PUBLIC_SENTRY_DSN` (Vercel, fixed at build) | Unhandled errors and promise rejections on a page, and pages that crash in the browser ([_error.js](../frontend/pages/_error.js), which looks like the 500 page) |
| Web app, server | [instrumentation.js](../frontend/instrumentation.js) | `NEXT_PUBLIC_SENTRY_DSN` | Pages that fail on the server, the cases where visitors see the 500 page (`onRequestError`) |

**Matching a report to the logs:** API reports are tagged with the `requestId`, which is the `X-Request-ID` response header and the `requestId` in every log line for that request.

**Scrubbing rules.** Health and personal data never leave Nabad in an error report. Both SDKs (`@sentry/node` and `@sentry/nextjs`, version pinned) use the same rules:

1. **Allowlist, not blocklist.** `beforeSend` (`scrubEvent`) builds a new event from these fields only:
   - the error **type** (`TypeError`), without its message, which can repeat a value;
   - the **stack trace**: file (without any query string), function, line and column per frame;
   - the tags **`route`** (the route pattern, such as `/api/profile/linked/:id` or `/care-circle/accept`, never the URL with ids or a query string), **`status`** and **`requestId`**;
   - the **environment**.

   Everything else is dropped: the message, request body, cookies, headers (including `Authorization` and `Cookie`), URL and query string, user, email, IP address, extra data, contexts, breadcrumbs, release and server name.
2. **Nothing collected in the first place.** Only the integrations that catch errors are used, with no default integrations. There are no breadcrumbs (clicks, inputs, console, URLs), no request data, no local variable values or source lines, and no tracing.
   - `sendDefaultPii` is `false`. Sentry v11 no longer reads that option, so every `dataCollection` category is off as well (`COLLECT_NOTHING`). This includes `userInfo`, so the SDK tells Sentry not to infer the visitor's IP address (`infer_ip: "never"`).
3. **No recording.** Session replay, user feedback, profiling and every other feature that records screens or inputs are off: they are never added.
4. **Browser.** The Content-Security-Policy's `connect-src` allows the DSN's ingest host (for example `https://o123.ingest.de.sentry.io`) and nothing else of Sentry's. Without a DSN it is unchanged, and the SDK isn't even downloaded.

The tests send real events through each SDK and check what would go out ([errorTracking.test.js](../backend/tests/errorTracking.test.js) with a fake Sentry server, [sentry.test.js](../frontend/__tests__/sentry.test.js) with a recording transport). They use a symptom text, an email, a cookie, an `Authorization` header, a query string and an IP address, including data deliberately attached to the user, extra and request fields, and check that none of it is sent.

**Setup**

1. Create two Sentry projects, Node.js (API) and Next.js (web app), preferably in Sentry's EU region.
   - In each project's **Security & Privacy** settings, turn on **Prevent Storing of IP Addresses** and keep the server-side **Data Scrubber** on, as a second line of defense.
2. On Render, set `SENTRY_DSN` to the Node.js project's DSN (it's in [render.yaml](../render.yaml) as a secret).
3. On Vercel, set `NEXT_PUBLIC_SENTRY_DSN` to the Next.js project's DSN, then redeploy (it is fixed at build time). Optionally set `NEXT_PUBLIC_SENTRY_ENVIRONMENT`; otherwise staging and PR previews report `staging` and production reports `production`.
   - For readable browser stack traces, also set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT`: source maps are then uploaded at build and deleted from the deployment.
4. In Sentry, add alert rules, for example "a new issue is created" and "an issue happens more than 10 times in an hour", sent to the team by email.

### The health-data deletion helper

[profileData.js](../backend/src/profileData.js) lists every per-profile model in `PROFILE_MODELS` (visit sheets with their questions for the doctor, doctor links, medications and their check-ins, symptom checks, health assistant conversations, appointments, water, sleep, wellbeing settings, health facts, notifications, medical documents, identification and coverage files, vitals). `deleteProfileData(owner, profileId)` deletes one profile's data when a linked profile is removed, or everything the account owns when the account is deleted. A new kind of health data is added to that list, so it can never be left behind, and to the export registry ([Download my data](#download-my-data)); a test checks both.

## Security layers

| Layer | How |
| --- | --- |
| Sessions | A signed JWT (HS256) in an `httpOnly`, `SameSite=Lax` cookie (`Secure` in staging and production). 30-minute idle timeout renewed on use, 12-hour absolute maximum, a warning before expiry. Each user has an `authVersion`: sign-out and password reset increment it, which ends every existing session. |
| Two-factor authentication | A 6-digit code by email, valid 10 minutes, stored only as an HMAC keyed with `TWO_FACTOR_CODE_SECRET`. At most 5 codes per hour (one per minute); 10 wrong codes in an hour lock the 2FA step for 30 minutes and send an alert. "Remember this device" sets a 30-day trusted-device cookie (stored as a hash, at most 10 per account). |
| Rate limits | Sign-in, 2FA codes and email verification: per account and network (20 per 15 minutes), plus 200 per 15 minutes per network, so people sharing a campus or mobile IP don't lock each other out. Sign-up and password reset: 3 per email address per hour, plus 60 sign-ups and 30 reset requests per network per hour. Per IP on Google sign-in; per account on health-data writes and account deletion. The visitor's IP comes from our Next.js proxy, which vouches for it with `API_PROXY_SECRET`; no `X-Forwarded-For` header is trusted ([environments.md](./environments.md#client-ip)). On top of these, each account locks password sign-in after 5 consecutive wrong passwords, from any network (Password sign-in lock, below). |
| Password policy | One shared check ([passwordPolicy.js](../backend/src/passwordPolicy.js), mirrored in the frontend) following NIST SP 800-63B-4: 15 to 128 characters (checked only when a password is set, never at sign-in), any characters, no forced mixes; blocks common passwords, the user's name or email, and breached passwords (Have I Been Pwned range search, k-anonymity). |
| Password sign-in lock | Per account, in the database ([passwordLockout.js](../backend/src/passwordLockout.js)). Every 5 consecutive wrong passwords, from any IP, lock password sign-in for 15, then 30, then 60 minutes (never longer), and email the owner one alert. The count is not cleared when a lock ends; only a successful password sign-in or a completed password reset sets it back to 0. A locked account gets the same 401 "Invalid email or password." as a wrong password or an unknown email, after the same hash work, so nobody can tell that it exists or is locked. Google sign-in is unaffected. Temporary and escalating rather than permanent, so an attacker can't lock the owner out for more than an hour ([ADR-07](./quality-attributes.md#adr-07-lock-password-sign-in-temporarily-never-permanently)). |
| Password hashing | Argon2id with OWASP parameters (19 MiB, 2 iterations). Older bcrypt hashes are replaced at the next successful sign-in. Unknown emails take the same time as wrong passwords. |
| Origin check | Every state-changing request (not GET/HEAD/OPTIONS) must carry an `Origin` equal to `CLIENT_ORIGIN`, otherwise 403. CORS allows only that origin. Staging alone also accepts PR previews through `PREVIEW_ORIGIN_PATTERN`; the API refuses to start if it is set anywhere else. |
| HTTP headers and errors | `nosniff`, `X-Frame-Options: DENY`, `no-referrer`, `no-store`. Users only ever see fixed, safe messages, never library or database errors. |
| Logging | Allowlisted fields only: no passwords, codes, tokens, email addresses or health values; connection strings are redacted. |
| Error tracking | Sentry reports are built from an allowlist: error type, stack trace, route pattern, status, requestId and environment. No message, request data, cookies, headers, user, IP address or breadcrumbs; no session replay. See [Error tracking](#error-tracking-sentry). |
| Configuration | With `APP_ENV=production` the API refuses to start if any required secret is missing, a secret is too short, `CLIENT_ORIGIN` isn't HTTPS, or the database name doesn't match the environment. `APP_ENV=staging` has the same checks (Google sign-in optional), and also refuses `nabad_production` and a `JWT_SECRET` equal to `TWO_FACTOR_CODE_SECRET`. |
| Database user | The API connects to Atlas with a dedicated, least-privilege user: read and write on its own environment's database only, no admin or cluster roles. Each environment has its own user and database. |

## AI triage design

AI triage runs **inside the API**, not as a separate service. The API calls **Google Gemini** through its **OpenAI-compatible endpoint**; a **self-hosted Ollama** server is an optional future path that needs only a configuration change.

```mermaid
flowchart LR
    next["Next.js web app"] -- "/api/triage/ai-assess" --> api

    subgraph api["Node/Express API"]
        rules["Red-flag rules<br/>(safety floor)"]
        guard["Guardrails<br/>(prompt, reply checks)"]
        client["llmClient.js"]
        rules --> guard --> client
    end

    client -- "HTTPS + API key<br/>(today)" --> gemini["Google Gemini<br/>(OpenAI-compatible endpoint)"]
    client -. "private network<br/>(optional, future)" .-> ollama["Self-hosted Ollama"]
    api --> db[("MongoDB")]
```

- **The browser never calls the model.** The API checks the session and the profile with `resolveProfile`, then sends the symptoms, the rules' minimum level, any follow-up answers and the profile's last three checks. Never the user's name, email or profile, and the My health summary is not sent today.
- **The rules keep the final say.** Red-flag rules run first. An emergency answers at once without the model (with the 140 emergency route), and the final level is the more serious of the rules and the model: the AI can raise urgency, never lower it. If the model is off, slow, unreachable or its reply fails the guardrails, the rules answer alone. See [AI triage](#ai-triage).
- **Provider by configuration.** `LLM_PROVIDER`, `LLM_API_URL`, `LLM_API_KEY` and `LLM_MODEL` on Render choose the model. Moving to Ollama means setting `LLM_PROVIDER=ollama` and its URL; the rules, guardrails, routes and UI don't change. Locally, [docker-compose.ai.yml](../docker-compose.ai.yml) already runs Ollama; see [self-hosted AI](./self-hosted-ai.md).
- **Monitoring.** Errors in the triage route reach [Sentry](#error-tracking-sentry), scrubbed of health data. Uptime is watched from outside through the health checks: `/api/health` (the API is alive) and `/api/health/ready` (the database is reachable), which Render also uses before sending traffic to a new deploy. UptimeRobot checks production's `/api/health/ready` every 5 minutes against our 99% monthly target, and publishes a [status page](https://stats.uptimerobot.com/GFwdUOKlhv); see [uptime.md](./uptime.md).

## Diagrams

Sequence and activity diagrams of the main flows, accurate to the current code, with PNG copies for slides in [diagrams/png/](./diagrams/png):

- [AI symptom check](./diagrams/ai-symptom-check.md): rules, Gemini, the safety floor, the emergency path, saving the record and the care circle alert.
- [Sign-in with password and 2FA](./diagrams/login-2fa.md): remember this device and both lockouts.
- [Care circle](./diagrams/care-circle.md): invite by email, accept, and an emergency alert that shares no health details.
- [Activity diagram: symptom triage and care navigation](./diagrams/triage-activity.md), with swimlanes for the user, Nabad AI, Nabad System, the caregiver and the healthcare provider.
- [Security layers](./diagrams/security-layers.md): the application's trust boundaries; the quality attributes and decisions behind them are in [quality-attributes.md](./quality-attributes.md).
- The diagrams on this page: [production](./diagrams/png/architecture-production.png), [local development](./diagrams/png/architecture-local.png) and [AI triage design](./diagrams/png/architecture-ai-triage.png).
