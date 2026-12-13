# Parity

Parity is a COBOL modernization and behavioural verification platform. A generated
Python candidate stays untrusted until it produces **byte-identical stdout** to the
original COBOL program for the same input.

This repository is now a genuine multi-user application:

- real accounts, sessions and role-based access control;
- PostgreSQL persistence with row-level security;
- private per-user, per-project file storage;
- sandboxed code execution;
- an append-only audit trail;
- an automated security and regression test suite.

## Architecture

| Layer | Technology | Location |
| --- | --- | --- |
| Frontend | React 18 + Vite | `src/` |
| API server | Node.js (no framework), same process serves the built frontend | `server/` |
| Database | PostgreSQL 16 (`pg`) | `server/db.mjs` |
| File storage | Private host directories, one object per file | `server/storage.mjs` |
| Execution | Docker, bubblewrap or macOS `sandbox-exec` | `server/sandbox.mjs` |
| AI | Google Gemini via server-side proxy | `server/gemini.mjs` |

`backend/` contains the retired FastAPI prototype. It is not used and is not
connected to the active frontend.

### Database model

`users`, `sessions`, `auth_tokens`, `organizations`, `org_members`, `projects`,
`project_access`, `files`, `translation_cache`, `verification_runs`, `evidence`,
`repairs`, `reviews`, `audit_events`, `download_tokens`.

Every private row carries `owner_id` and, where it makes sense, `project_id`.
`projects`, `project_access`, `files`, `translation_cache`, `verification_runs`,
`evidence`, `repairs`, `reviews` and `audit_events` have row-level security enabled
and forced. Each request runs inside a transaction that publishes the acting user
to the database (`app.user_id`, `app.is_admin`), and policies read those settings.
The API also performs explicit ownership checks, so a missing `WHERE` clause still
cannot leak rows.

`audit_events` is append-only: a trigger rejects `UPDATE` and `DELETE`.

> The application must connect as a **non-superuser, non-owner** role. Superusers
> and table owners bypass row-level security. `npm run db:init` creates the
> `parity_app` role with least privilege.

## Setup

### 1. Requirements

- Node.js 22 or later
- PostgreSQL 16 (or another recent version)
- Python 3.11+ (`python3` on PATH)
- GnuCOBOL (`cobc` on PATH)
- One execution sandbox: Docker, bubblewrap (Linux), or macOS `sandbox-exec`

### 2. Database

```sh
createdb paritygate

export MIGRATION_DATABASE_URL="postgres://$USER@127.0.0.1:5432/paritygate"
export DATABASE_URL="postgres://parity_app:local-dev-password@127.0.0.1:5432/paritygate"
export PARITY_APP_DB_PASSWORD="local-dev-password"

npm run db:init
```

`db:init` creates the database if needed, applies the schema, policies and
indexes, and provisions the least-privilege application role. It is idempotent.

### 3. Environment

Copy `.env.example` to `.env` and fill in the values. Required variables:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Application connection (non-superuser role) |
| `MIGRATION_DATABASE_URL` | Owner connection used only for migrations |
| `PARITY_APP_DB_PASSWORD` | Password used to provision the app role |
| `COOKIE_SECURE=1` | Required in production (HTTPS-only session cookie) |

Optional: `GEMINI_API_KEY`, `GMAIL_SENDER_EMAIL` + `GMAIL_APP_PASSWORD` (or Gmail
OAuth2), `APP_BASE_URL`, `PARITYGATE_BOOTSTRAP_ADMIN_EMAIL`, `PARITYGATE_SANDBOX`.

### 4. Run

```sh
npm install
npm run dev        # http://127.0.0.1:5273  (Vite; the same API handler runs in middleware)
npm run build
npm start          # http://127.0.0.1:8787
```

The first account whose email matches `PARITYGATE_BOOTSTRAP_ADMIN_EMAIL` becomes
an administrator. Administrators promote reviewers:

```
PATCH /api/admin/users/:id   { "role": "REVIEWER" }
```

## Authentication

- Passwords are hashed with scrypt (N=16384, r=8, p=1) and a per-user salt.
- Sessions are random 256-bit tokens. Only their SHA-256 digest is stored.
- The session cookie is `HttpOnly`, `SameSite=Strict`, `Path=/`, and `Secure`
  whenever the request is HTTPS or `COOKIE_SECURE=1`.
- Absolute lifetime 12 hours, idle lifetime 60 minutes, both configurable.
- Every login creates a new session id (no session fixation). Logout, password
  change and account deletion revoke sessions. Administrators can revoke a
  session and disabling an account revokes all of its sessions.
- Five failed sign-ins lock the account for 15 minutes. Login, registration and
  password-reset requests are also rate limited per IP and per email.
- State-changing requests require the `x-csrf-token` header that matches the
  session, plus a same-origin check.
- Email verification and password reset use single-use, expiring tokens.

### Email delivery (Gmail SMTP / OAuth2)

Parity sends verification and password-reset emails exclusively through the
backend using Gmail SMTP over TLS (`smtp.gmail.com:465`):

1. Create or choose a dedicated Gmail account for Parity transactional mail.
2. Enable **2-Step Verification** on that Google account.
3. Create a Google **App Password** (16 characters) for Mail and set
   `GMAIL_SENDER_EMAIL` and `GMAIL_APP_PASSWORD` in `.env` (or set
   `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, and `GMAIL_REFRESH_TOKEN` for
   OAuth2).
4. Set `APP_BASE_URL` (`https://your-host` in production — HTTPS is enforced
   for verification and reset links when `NODE_ENV=production`).

Tokens are 256-bit random values stored only as SHA-256 hashes, expire in
30 minutes by default, are single-use, and are never returned in API responses
or written to logs. Check provider health safely via `GET /api/health/email`.

## Authorization

| Role | Capabilities |
| --- | --- |
| `USER` | Own projects, uploads, verification, repair, deletion |
| `REVIEWER` | Read and review projects they are explicitly granted |
| `ADMIN` | All projects, user administration, quarantine adoption |

- Roles live on the user row. A client cannot set its own role.
- Project access is granted by the owner (`POST /api/projects/:id/access`).
- The reviewer identity comes from the authenticated session, never from the
  request body.
- Reviewers and viewers cannot write files. Only the owner (or an admin) can
  delete a project.

## Private storage

```
<PARITYGATE_DATA_DIR>/storage/u/<userId>/p/<projectId>/<fileId>
```

- Internal paths are never returned to a client and never served statically.
- Downloads require a short-lived (60 s), single-use token bound to the session.
- Quota, file-size, file-count and project-count limits are enforced per user.
- Deleting a file removes the object, invalidates dependent evidence and clears
  cache entries. Deleting a project removes its whole directory tree and records.
- Files from earlier shared-storage builds are moved to
  `<data>/quarantine/` at startup. They are never adopted automatically; an
  administrator lists them (`GET /api/admin/quarantine`) and adopts them into a
  named account (`POST /api/admin/quarantine/adopt`).

## Execution sandbox

Untrusted COBOL and Python never run in the application process.

| Mode | Isolation |
| --- | --- |
| `docker` | `--network none`, `--read-only`, `--cap-drop ALL`, `--pids-limit 64`, `--memory 256m`, `--cpus 1`, non-root user, work dir mounted at `/work` |
| `bwrap` | user namespaces, no network, read-only system, private `/tmp` |
| `sandbox-exec` | deny network, deny reads of the application directory and data directory, writes only in the work directory |

All modes: scrubbed environment (no `GEMINI_API_KEY`, no `DATABASE_URL`), output
caps, wall-clock timeouts, and a kill of the whole process group. Only the
project's own datasets are copied into the run directory.

If no sandbox is available, execution is **refused** with HTTP 503 unless
`PARITYGATE_ALLOW_UNSANDBOXED_EXECUTION=1` is set for trusted local use.

## API

All endpoints except `/api/health` and `/api/auth/*` require a session.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` / `/api/health/ready` | Readiness, database, email and sandbox status |
| `GET` | `/api/health/live` | Process liveness probe |
| `GET` | `/api/health/email` | Safe live Gmail/SMTP connectivity check |
| `POST` | `/api/auth/register` | Create an unverified account and send verification email |
| `POST` | `/api/auth/login` / `logout` | Session lifecycle (blocks unverified accounts) |
| `GET` | `/api/auth/session` | Current user and CSRF token |
| `POST` | `/api/auth/verify-email` | Consume single-use verification token |
| `POST` | `/api/auth/verify-email/resend` | Resend verification link (cooldown + rate-limited) |
| `POST` | `/api/auth/password/forgot` / `reset` / `change` | Password lifecycle |
| `GET/DELETE` | `/api/auth/sessions[/:id]` | List or revoke sessions |
| `GET/PATCH/DELETE` | `/api/auth/account` | Profile, AI consent, deletion |
| `GET/POST` | `/api/orgs` | List or create organizations |
| `GET/POST/DELETE` | `/api/orgs/:id[/members[/:userId]]` | Organization membership management |
| `GET/POST` | `/api/projects` | List or create projects |
| `GET/DELETE` | `/api/projects/:id` | Project detail or deletion |
| `POST/GET` | `/api/projects/:id/files` | Upload (multipart) or list |
| `PUT/DELETE` | `/api/projects/:id/files/:fileId` | New candidate version or delete |
| `POST` | `/api/projects/:id/files/:fileId/download-url` | Signed download link |
| `GET` | `/api/download/:token` | Redeem an atomic single-use download token |
| `GET` | `/api/projects/:id/analyze` | Parse copybook offsets, PICs, and COBOL diagnostics |
| `POST` | `/api/projects/:id/verify` | Execute both programs, compare bytes |
| `POST` | `/api/projects/:id/verify-batch` | Execute multi-case test matrix (up to 10 cases) |
| POST | `/api/projects/:id/repair` | Gemini repair + full re-verification |
| GET | `/api/projects/:id/evidence` | Evidence for a project |
| POST | `/api/projects/:id/evidence/:evidenceId/review` | Approve or reject |
| POST/GET | `/api/projects/:id/translation-cache` | Get or register a cached translation |
| GET/POST/DELETE | `/api/projects/:id/access[/:userId]` | Project grants |
| GET | `/api/projects/:id/usage` | Storage used by the project |
| GET | `/api/gemini/status` | Configuration (key is never exposed) |
| POST | `/api/gemini/translate` / `repair` | AI calls, consent and quota enforced |
| GET | `/api/privacy` | Data-handling statement |
| GET/PATCH | `/api/admin/users[/:id]` | User administration |
| GET | `/api/admin/audit` | Full audit trail |
| GET | `/api/admin/quarantine` | Quarantined legacy storage |
| GET | `/api/admin/system` | Counts, sandbox and mail status |

The single-workspace routes (`/api/projects/upload`, `/files`, `/verify`,
`/repair`, `/python`, `/translation-cache`, `/evidence`, `/review`) remain for the
existing UI. They resolve to the caller's own default project and enforce the same
ownership checks.

## Verification rules

- A PASS means the exact stdout bytes matched for the supplied input, including
  spaces, padding, numeric formatting, line endings and the final newline.
- Evidence records the source hash, candidate hash, candidate version, input hash
  and full execution output.
- Editing a candidate creates a new version and invalidates evidence for the older
  version.
- Approval is possible only for evidence that shows parity, is not invalidated,
  and still matches the current candidate hash.
- Confidence remains limited to the executed input.

## Tests

```sh
npm test
```

- `test/security.test.mjs` — authentication, CSRF, multi-user isolation, path
  traversal, oversized and binary uploads, signed downloads, reviewer
  authorization, evidence staleness, sandbox probes (secrets, filesystem,
  network, timeout, output cap), rate limiting, concurrency, deletion, restart
  persistence and audit immutability.
- `test/enterprise-security.test.mjs` — multi-organization PostgreSQL RLS
  isolation, atomic concurrent download-token redemption, SQL injection/IDOR/path
  traversal checks, PostgreSQL rate limiter, prototype-pollution stripping, and
  CSRF hygiene checks.
- `test/email-verification.test.mjs` — Gmail SMTP/OAuth2 configuration checks,
  verification & reset token hashing, expiration, replay prevention, resend
  cooldowns, anti-enumeration, and log secret scrubbing.
- `test/equivalence.test.mjs` — real GnuCOBOL copybook compilation, fixed-width
  datasets, rounding/precision/sign/trailing-space parity, CRLF/trailing-newline
  diagnostics, compile & runtime failures.
- `test/regression.test.mjs` — full COBOL → Python workflow with real GnuCOBOL
  compilation, byte-exact comparison, translation cache scoping, candidate
  versioning, safe repair failure, review, restart and project deletion.
- `test/cobol-numeric.test.mjs` — PIC analysis and prompt guardrails.
- `test/frontend.test.mjs` — SSR component rendering (`CodeBlock`, `ErrorBoundary`,
  `AuthScreens`, UI primitives), ARIA attributes, CSS responsive breakpoints, and
  frontend CSRF/secret hygiene.

The suites create and drop their own PostgreSQL databases. They need a reachable
PostgreSQL server (`TEST_ADMIN_URL`, default `postgres://$USER@127.0.0.1:5432/postgres`),
GnuCOBOL and a working sandbox.

## Deployment & Operations Runbook

1. **Local development setup:** Copy `.env.example` to `.env`, ensure Node.js 22+, PostgreSQL 16+, `cobc` (GnuCOBOL), and `python3` are installed, run `npm install`, then `npm run dev`.
2. **PostgreSQL setup:** Create the `paritygate` database and configure `MIGRATION_DATABASE_URL` (owner/superuser) and `DATABASE_URL` (least-privilege `parity_app` role).
3. **Database initialization & migrations:** Run `npm run db:init`. It idempotently applies tables, indexes, RLS policies, `schema_migrations` stamps, and provisions `parity_app`.
4. **Email configuration:** Set `GMAIL_SENDER_EMAIL` and `GMAIL_APP_PASSWORD` (Google 2-Step Verification + App Password) or Gmail OAuth2 variables, plus `APP_BASE_URL` (`https://...` in production). Verify via `GET /api/health/email?fresh=1`.
5. **Gemini configuration:** Set `GEMINI_API_KEY` and `GEMINI_MODEL` (optional; verification works without AI).
6. **Execution runner setup & threat analysis:**
   ```sh
   docker build -t paritygate .
   docker build -t paritygate-runner:latest sandbox/
   ```
   - The application image intentionally omits Python and GnuCOBOL (`PARITYGATE_SANDBOX=none` by default in `docker-compose.yml`).
   - **Never mount `/var/run/docker.sock` directly into an unprivileged web container without a restricted socket proxy or dedicated runner host**, because unrestricted Docker socket access grants root-equivalent host control.
   - For production execution, run the Node.js API on a dedicated Linux host with `bubblewrap` (`PARITYGATE_SANDBOX=bwrap`) or with a rootless/scoped Docker runner daemon and `PARITYGATE_SANDBOX=docker` + `paritygate-runner:latest`.
7. **Production deployment:** Set `NODE_ENV=production`, `COOKIE_SECURE=1`, `ENFORCE_HTTPS=1`, `RATE_LIMIT_STORE=postgres`, `APP_ORIGIN=https://your-host`, `APP_BASE_URL=https://your-host`. Use `docker compose up -d` (the `migrate` service initializes the database automatically before `app` starts).
8. **Backup & restore:** Always back up the PostgreSQL volume (`pgdata`) and private object storage volume (`paritydata` / `PARITYGATE_DATA_DIR`) in the same maintenance window because database `files.storage_key` rows reference objects on disk. Restore both together before starting `app`.
9. **Troubleshooting:**
   - `503 SANDBOX_UNAVAILABLE`: Verify `docker`/`bwrap`/`sandbox-exec` availability and `PARITYGATE_SANDBOX`.
   - `503 MAIL_NOT_CONFIGURED` / `MAIL_AUTH_FAILED`: Check `GMAIL_SENDER_EMAIL`, `GMAIL_APP_PASSWORD`, and `GET /api/health/email?fresh=1`.
   - RLS errors or unexpected empty rows: Confirm `DATABASE_URL` connects as the non-superuser `parity_app` role and `npm run db:init` has been run.

## Remaining external requirements

- A Gemini API key for live translation and repair (everything else works without it).
- An email provider (`RESEND_API_KEY`, `EMAIL_FROM`) for real verification and
  reset delivery.
- A container runtime for Docker-mode sandboxing in production.

## Limits worth knowing

- Evidence proves parity only for the inputs executed.
- Heuristics in the mismatch explanation are advisory.
- Rate limits are per application instance; use a shared edge limiter when running
  several replicas.
- The legacy FastAPI folder is inactive and unauthenticated; do not deploy it.
