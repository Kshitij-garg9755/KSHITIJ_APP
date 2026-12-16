# KSHITIJ Development Roadmap

## Purpose and guardrails

This roadmap sequences the move from the current React demo plus self-hosted FastAPI/SQLite authentication to a persistent social platform. It is a proposal only; the initial social MVP described below does not mean the production PostgreSQL migration or full media pipeline is complete.

**Implementation update (2026-12-15):** the code now includes a first SQLite-backed social MVP: authenticated text/photo/video posts, reels, private-path media serving, and one-to-one text messages with REST polling. The production PostgreSQL/Alembic migration, self-hosted object-storage cluster, video transcoding, privacy/follow rules, WebSockets, and remaining social features are still pending. See `DEVELOPMENT_PROGRESS.md` for current test results and limitations.

Preserve the current authentication only as a bounded legacy transition. The target is username/email/phone plus password with Argon2id, short-lived access tokens, rotating refresh sessions, secure email links for verification/recovery, and server-side revocation. Public registration creates ordinary users only; admin grants remain a trusted audited server-side process. Keep storage and operational services self-hosted. Replace mock screens only when backed by real APIs; never present seeded/dummy content as production user content.

## Approved planning choices

Approved on 2026-12-15; approval records direction only and does not authorize implementation without a separate task:

- PostgreSQL single primary initially.
- KSHITIJ-operated object-storage cluster for v1 media.
- Plan to RPO <= 15 minutes and RTO <= 4 hours, subject to successful restore/capacity validation.
- Defer realtime broker until measured need.
- Version new resources under `/api/v1`; preserve current `/api/auth/*` paths initially.

## Phase 0 — Architecture and operating decisions (approval gate)

- Confirm exact PostgreSQL version and migration/cutover policy.
- Select object-storage implementation and deployment capacity, upload size/duration limits, and backup target.
- Confirm self-operated SMTP/MTA deployment and mail-delivery limits; the current Gmail SMTP example is an external hosted dependency and is not acceptable for the strict self-hosted target.
- Approve password policy, access/refresh lifetimes, account verification behavior, phone-alias establishment/change without SMS, and recovery support for accounts without trusted email.
- Confirm visibility/privacy rules: private-account semantics, follow approval, block behavior, story lifetime, message retention, comment policy, and deletion/appeal requirements.
- Confirm deployment topology, TLS termination, domain/origin allowlist, logging/monitoring, RPO/RTO, and staffing for PostgreSQL, storage, and FFmpeg.
- Decide which realtime events require WebSockets in the first release; defer a self-hosted fan-out broker until multi-worker requirements are measured.
- **Exit:** written approval of architecture and explicit non-goals. Do not alter auth schemas or deployment topology before this gate.

## Phase 1 — Backend foundation and database

- Add PostgreSQL connection/configuration and SQLAlchemy 2.x models organized by domain; implement username/email/optional phone login, Argon2id password storage, refresh rotation, session inventory/revocation, email-link verification/recovery, CSRF, and cookie/session contracts.
- Introduce Alembic with a reviewed initial schema and environment-aware migration command. Remove runtime `create_all` only as part of a tested migration release.
- Migrate auth users/revocation data with pre/post validation; give legacy users a secure expiring password-setup link, expire OTP state, and preserve legacy JWT/revocation keys only for the bounded session-compatibility window. Public registration must never set admin; retain existing admin grants only after explicit verification.
- Add request IDs, structured redacted logs, DB health/readiness checks, connection-pool settings, and explicit configuration validation.
- Add repository/service boundaries and test fixtures using disposable PostgreSQL databases.
- **Exit:** clean install migrates to head; password registration/login by each supported identifier, wrong-password handling, password hashing, recovery-link expiry/reuse, refresh rotation/reuse, one-device/logout-all, role-escalation, CSRF/CORS/cookie, and legacy transition tests pass on PostgreSQL; no plaintext credentials or tokens in logs.

## Phase 2 — Identity, profiles, follows, and safety

- Build real profile and privacy-setting read/update APIs.
- Implement follows, private-account requests, and blocks with transactional constraints and shared authorization policies.
- Build reporting/moderation APIs only after trusted admin provisioning/audit process is defined; UI mock actions must not be represented as real moderation.
- Add cross-account isolation and privacy/block test matrix before connecting screens.
- **Exit:** user A cannot read or mutate user B's private data; private/follow/block rules are consistent across profile and search.

## Phase 3 — Media foundation

- Create metadata schema, upload-intent/streaming API, private quarantine storage, quotas, and upload lifecycle cleanup.
- Implement image validation/re-encoding first; deploy isolated FFmpeg worker for video only after resource and security limits are measured.
- Add authenticated media delivery with visibility checks; coordinate PostgreSQL and media backups and test full restore.
- **Exit:** unauthorized asset IDs/keys never yield media; corrupt/hostile test files fail closed; restore drill verifies bytes and metadata.

## Phase 4 — Posts, feed, interactions, and discovery

- Replace home/profile/create mock data with real post CRUD and media attachments.
- Add likes, comments, bookmarks, mentions, hashtags, and cursor-based feed/search endpoints.
- Add notification event creation transactionally (outbox pattern if async delivery is needed); avoid duplicate events on retries.
- Add indexes from measured query plans and privacy filters from shared policy services.
- **Exit:** pagination is stable; duplicate interaction requests are idempotent; blocked/private content never leaks through discovery or feeds.

## Phase 5 — Stories and reels

- Add expiring stories, story views, audience checks, and cleanup jobs.
- Add reel metadata and derived video renditions on the existing post/media foundations; avoid a second unrelated content model.
- **Exit:** story expiry and visibility are server-enforced; processing retry/failure and media deletion paths are covered.

## Phase 6 — Messaging and realtime

- Add conversations, membership, ordered messages, read cursors, and attachment ownership.
- Add WebSocket delivery after REST authorization is proven. Persist before broadcast; support reconnect via REST cursor recovery.
- Add self-hosted pub/sub only when deployment uses multiple workers and realtime fan-out requires it.
- **Exit:** non-members cannot enumerate/read/send; revoked/expired sessions are disconnected; ordering and recovery tests pass.

## Phase 7 — Android client, reliability, and launch readiness

- Define generated/shared OpenAPI contracts; Android consumes the same REST and WebSocket contracts and uses an OS cookie jar for HttpOnly sessions.
- Validate mobile upload resilience, offline/error states, and secure credential handling. Use the same password/session APIs; keep credentials in OS-protected storage if native Android cannot use a secure cookie jar. Google FCM/Apple APNs are external hosted dependencies; defer push or obtain explicit approval for that exception. WebSockets and REST catch-up are the self-hosted baseline but cannot guarantee delivery while the app is suspended.
- Add load tests, dependency/security scans, backups/restore, incident runbooks, data-retention workflows, and production monitoring.
- **Exit:** approved RPO/RTO demonstrated in restore drills; performance budgets and abuse limits measured; no mock data shown in production features.

## Dependency order

```text
Approval gate
   -> PostgreSQL + Alembic + password-auth migration and bounded legacy-session cutover
   -> identity/privacy/follow/block authorization
   -> media metadata + safe private uploads
   -> posts/feed/interactions
   -> stories/reels
   -> messaging persistence
   -> WebSockets and Android parity
   -> launch hardening
```

## Cross-cutting quality gates

- Every endpoint has authentication, ownership, visibility, and negative authorization tests.
- All database schema changes ship through reviewed Alembic migrations; no production `create_all`.
- No cloud-hosted database, object store, media processor, notification bus, or realtime service.
- Stable API contracts and cursor pagination; Android uses identical business rules.
- No direct access to private files or messages by guessed IDs/paths.
- Logs redact passwords, password hashes, legacy OTP state, recovery links, session cookies, SMTP credentials, access/refresh tokens, message bodies, and private media details.
- Run backend unit/integration tests, frontend build/lint, migration upgrade/rollback-or-forward-recovery tests, and restore drills before releases.

## Decisions requiring approval before implementation

1. Exact PostgreSQL version, host topology, operations ownership, and production deployment environment; the approved direction is one primary initially.
2. Exact self-operated object-storage implementation, sizing, upload limits, recovery topology, and backup retention.
3. Legal/operational retention policy and demonstrated RPO/RTO; the approved targets are not yet validated.
4. Self-operated SMTP/MTA deployment, domain reputation, deliverability, bounce/abuse handling, and any unavoidable external mail-network exposure. The existing Gmail SMTP example must not be used for production under the self-hosted requirement.
5. Password policy and session lifetimes; non-SMS process to establish/change a phone login alias; recovery handling when email ownership cannot be trusted.
6. Privacy defaults and retention for profiles, follows, stories, and messaging; whether to adopt PostgreSQL RLS and when a self-hosted WebSocket fan-out broker is justified.
7. Whether to approve external Android push via FCM/APNs; otherwise defer push and document suspended-app delivery limitations.
