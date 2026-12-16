# KSHITIJ Database Architecture

## Scope and inspected baseline

This document describes the planned PostgreSQL architecture beyond the current MVP. The workspace contains a React 19/TypeScript/Vite frontend and FastAPI service. The backend supports SQLite for local development and PostgreSQL through `DATABASE_URL` for live deployments, using direct SQL in `backend/app/main.py` and psycopg. Both store users, legacy unused OTP tables, rate-limit/revocation state, plus MVP `posts`, `media_assets`, and `messages` tables. Current users have integer IDs, email, full name, role, creation time, generated username, and nullable Argon2id password hash. Legacy rows get a username during startup migration but remain passwordless. There is no SQLAlchemy model package, Alembic setup, or WebSocket service. Media bytes remain on the configured local filesystem and therefore need separate durable storage in deployments with ephemeral disks.

The MVP stores media bytes in a private local directory configured by `MEDIA_STORAGE_PATH`; post and reel metadata and direct text messages are stored in SQLite. Most other social screens and interactions remain frontend demos.

The design below targets PostgreSQL as the authoritative relational store. Media bytes remain outside PostgreSQL in KSHITIJ-operated storage. No hosted database or media vendor is required.

## Target authentication data model

The target authentication mode is username/email/phone plus password. OTP is not part of target login or registration. Email-link confirmation/recovery is separate from OTP and uses one-time, expiring, hashed tokens.

- `users`: UUID primary key for new records; normalized unique username and email; nullable unique normalized `phone_e164`; full name and required profile details; role/status; `password_hash` encoded Argon2id value; `password_set_at`, `email_verified_at`, `auth_version`, timestamps. Public registration must set role to the ordinary `user` value in trusted server code; only a separately authorized administrative process may grant `admin`, with audit logging. New accounts require a password hash. Keep `password_hash` nullable only during the legacy-account transition, with a constrained `password_setup_required` state; add `NOT NULL` only after all legacy accounts have completed secure setup or are disabled.
- `auth_sessions`: one device/session per account; UUID `id`, user FK, device label/platform (untrusted descriptive values), created/last-used timestamps, idle and absolute expiry, revoked time/reason. Index `(user_id, revoked_at, last_seen_at DESC)` and expiry cleanup. Do not use client device labels for authorization.
- `refresh_tokens`: auth-session FK, token-family ID, keyed digest of a random high-entropy refresh token, issue/expiry/used/revoked times, and replacement link/digest for rotation/reuse detection. Unique token digest; index `(session_id, issued_at DESC)` and `(family_id, expires_at)`. Never store raw refresh tokens.
- `account_action_tokens`: user FK, purpose (`email_verify`, `password_setup`, `password_reset`), keyed token digest, creation/expiry/consumption timestamps. Unique digest; partial unique index for one unconsumed token per `(user_id, purpose)` if policy allows one active link. Tokens are random, single-use, short-lived, and never stored in plaintext.
- `auth_rate_limits`: keyed normalized identifier/IP buckets, scope, window start/count, expiry. Unique `(scope, key_digest)` and expiry index; avoid storing raw passwords, full IP history, or submitted tokens.
- `security_events`: user FK nullable for pre-auth events, event type, timestamp, coarse source metadata, request/correlation ID, and outcome. Index `(user_id, created_at DESC)` and `(event_type, created_at DESC)`; never store credentials, reset links, refresh tokens, or request bodies.

Use Argon2id via a locally installed, maintained library (for example `argon2-cffi`); persist the library's encoded hash including salt and parameters. Benchmark production hardware and choose parameters at least as strong as current OWASP guidance, with rehash-on-success when policy changes. Password reset and email verification tokens use independent high-entropy random values and a dedicated keyed digest secret, not a password hash and not a token placed in logs. Keep separate keys for refresh-token digests, account-action token digests, and legacy session-revocation digests; support key IDs/overlap during rotation. Never reuse `JWT_SECRET`, SMTP credentials, or a token digest key for another purpose.

Username/email/phone lookup must be unambiguous: normalized username uniqueness, normalized email uniqueness (case-insensitive policy decided explicitly), and a partial unique index for non-null E.164 phone. Phone is a login alias, not a password-recovery channel. Since SMS verification is prohibited, define a non-SMS process for adding/changing phone aliases and acknowledge that it cannot prove current phone possession unless a trusted verification process is approved. Never send password-reset links to phone numbers.

## Approved planning decisions

The user approved these choices for planning on 2026-12-15; they are not yet deployed:

- PostgreSQL single primary initially, with encrypted backups and WAL archiving.
- KSHITIJ-operated object-storage cluster for v1 media.
- Plan around RPO <= 15 minutes and RTO <= 4 hours; these remain unverified objectives.
- Defer a realtime broker until measured multi-worker fan-out requires one.
- Version new social resources under `/api/v1` and preserve existing `/api/auth/*` paths initially.

## Recommended design decisions

- PostgreSQL 16+ (confirm supported production version before deployment), one primary initially, UTF-8, UTC timestamps, UUID primary keys for domain entities, and `BIGINT`/identity sequence for high-volume append-only message/event tables if profiling supports it.
- Use SQLAlchemy 2.x declarative models and Alembic migrations. Keep domain models grouped by feature (`identity`, `social`, `messaging`, `moderation`, `media`), not in one monolithic models file.
- Keep a normalized relational core. Use JSONB only for constrained, versioned metadata that is genuinely variable; do not put relationships, permissions, or query-critical state in JSON.
- Store IDs in foreign keys, keep all writes transactional, and enforce invariants with unique/check/foreign-key constraints as well as application validation.
- Use keyset pagination for feeds, comments, notifications, and messages. Avoid offset pagination for unbounded timelines.
- Avoid premature table partitioning. Revisit partitioning for messages, notifications, or views when measured volume and retention policy justify it.

## ER diagram

```mermaid
erDiagram
  USERS ||--|| PROFILES : owns
  USERS ||--|| PRIVACY_SETTINGS : configures
  USERS ||--o{ AUTH_SESSIONS : authenticates
  AUTH_SESSIONS ||--o{ REFRESH_TOKENS : rotates
  USERS ||--o{ ACCOUNT_ACTION_TOKENS : verifies_or_recovers
  USERS ||--o{ SECURITY_EVENTS : records
  USERS ||--o{ FOLLOWS : follows
  USERS ||--o{ FOLLOW_REQUESTS : requests
  USERS ||--o{ POSTS : authors
  POSTS ||--o{ POST_MEDIA : contains
  MEDIA_ASSETS ||--o{ POST_MEDIA : referenced_by
  POSTS ||--o{ LIKES : receives
  USERS ||--o{ LIKES : creates
  POSTS ||--o{ COMMENTS : has
  USERS ||--o{ COMMENTS : writes
  USERS ||--o{ BOOKMARKS : saves
  POSTS ||--o{ BOOKMARKS : saved_as
  POSTS ||--o{ POST_HASHTAGS : tagged
  HASHTAGS ||--o{ POST_HASHTAGS : indexes
  POSTS ||--o{ POST_MENTIONS : mentions
  USERS ||--o{ POST_MENTIONS : mentioned
  USERS ||--o{ STORIES : authors
  STORIES ||--o{ STORY_VIEWS : viewed
  USERS ||--o{ STORY_VIEWS : views
  POSTS ||--o| REEL_METADATA : specializes
  USERS ||--o{ NOTIFICATIONS : receives
  USERS ||--o{ CONVERSATION_MEMBERS : joins
  CONVERSATIONS ||--o{ CONVERSATION_MEMBERS : contains
  CONVERSATIONS ||--o{ MESSAGES : has
  USERS ||--o{ MESSAGES : sends
  USERS ||--o{ BLOCKS : blocks
  USERS ||--o{ REPORTS : files
  MEDIA_ASSETS ||--o{ MESSAGES : attachment
```

`NOTIFICATIONS` and `REPORTS` need a typed target reference because their targets span several feature tables. Keep this polymorphic reference in these two cases only, validate target visibility/existence in the service layer, and do not treat it as a substitute for foreign keys in core relationships. Alternatively, split these tables by target type if referential integrity or reporting needs demand it.

## Tables, relationships, and indexes

All tables use `created_at TIMESTAMPTZ NOT NULL DEFAULT now()` where applicable. Mutable records also use `updated_at`. Use server-generated UUIDs; never accept an owner ID or role from an untrusted client.

| Table | Important fields and relationships | Constraints and indexes |
|---|---|---|
| `users` | UUID `id`, normalized unique `username` and `email`, nullable `phone_e164`, `full_name`, Argon2id `password_hash`, `password_set_at`, `email_verified_at`, `auth_version`, `role`, `status`, timestamps | Unique normalized username/email; partial unique phone; constrained role/status; public registration creates only `user`; `admin` requires trusted server-side provisioning; index `(status, created_at)`; transitional password-null state restricted to legacy setup |
| `auth_sessions` | user FK, device/platform label, created/last-seen, idle/absolute expiry, revoked time/reason | Index `(user_id, revoked_at, last_seen_at DESC)` and expiry; revoke one device or all sessions without storing raw tokens |
| `refresh_tokens` | auth-session FK, family ID, keyed token digest, issue/expiry/used/revoked timestamps, replacement reference | Unique digest; indexes `(session_id, issued_at DESC)` and `(family_id, expires_at)`; rotation is single-use; reuse revokes the family |
| `account_action_tokens` | user FK, purpose, keyed digest, created/expiry/consumed timestamps | Unique digest; index `(user_id, purpose, expires_at)`; purpose allowlist; single-use; active-link uniqueness where chosen |
| `auth_rate_limits` | hashed normalized identifier/IP key, scope, window, count, expiry | Unique `(scope, key_digest)`; expiry index; bounded retention |
| `security_events` | optional user FK, type, outcome, timestamp, coarse source and request ID | Index `(user_id, created_at DESC)` and `(event_type, created_at DESC)`; strictly redact secrets and credentials |
| `profiles` | `user_id` PK/FK to users, display name, bio, avatar asset | One-to-one user; canonical username lives only in `users`; no duplicated visibility state |
| `privacy_settings` | `user_id` PK/FK, account visibility, story/message/comment permissions | One-to-one user; booleans/enums constrained; index visibility as needed for filtered discovery; evaluated by policy service for every read/write |
| `follows` | `follower_id`, `followed_id`, created time | Composite PK/unique pair; `CHECK (follower_id <> followed_id)`; indexes `(followed_id, created_at DESC, follower_id)` and `(follower_id, created_at DESC, followed_id)` |
| `follow_requests` | requester, target, status, created/updated | Unique requester-target; no self-request; indexes by target/status/time and requester/status/time. Accept in one transaction: create `follows`, mark request accepted |
| `posts` | author FK, type (`post`/`reel`), caption, audience, status, created/updated, optional `published_at` | Index `(author_id, created_at DESC, id DESC)`, `(status, audience, published_at DESC, id DESC)`; enforce valid type/status |
| `media_assets` | owner FK, opaque storage key, media kind, MIME, byte size, checksum, dimensions/duration, processing state | Unique storage key; index `(owner_id, created_at DESC)` and `(state, created_at)`; DB stores metadata, never file bytes |
| `post_media` | post FK, media asset FK, position, alt text | PK/unique `(post_id, position)`; indexes both FKs; service verifies asset owner/authorization before linking |
| `reel_metadata` | post PK/FK, duration, poster asset, processing/visibility metadata | One-to-one with a `posts.type='reel'` row; validate in transaction; indexes on published ordering and duration only if product queries need them |
| `likes` | user FK, post FK, created time | Unique `(user_id, post_id)`; indexes `(post_id, created_at DESC, user_id)` and `(user_id, created_at DESC, post_id)` |
| `comments` | post FK, author FK, optional self-FK `parent_id`, body, status, timestamps | Index `(post_id, created_at, id)`, `(author_id, created_at DESC, id DESC)`, `(parent_id, created_at, id)`; constrain parent comment to same post in service/transaction |
| `bookmarks` | user FK, post FK, created time | Unique `(user_id, post_id)`; index `(user_id, created_at DESC, post_id)` |
| `hashtags` | normalized unique tag | Unique normalized tag; optionally index popularity via a maintained aggregate only after query profiling |
| `post_hashtags` | post FK, hashtag FK | Composite PK; indexes on hashtag/post |
| `post_mentions` | post FK, mentioned user FK, optional source position | Unique `(post_id, mentioned_user_id, source_position)` as product semantics require; indexes by mentioned user/time and post |
| `stories` | author FK, media asset FK, audience, created, expiry, state | Index `(expires_at)` for cleanup and `(author_id, created_at DESC)`; reads must exclude expired/blocked/invisible stories |
| `story_views` | story FK, viewer FK, viewed time | Unique `(story_id, viewer_id)`; indexes `(story_id, viewed_at DESC)` and `(viewer_id, viewed_at DESC)` |
| `notifications` | recipient FK, actor FK nullable, type, typed target, read/dismissed time, creation time | Index `(recipient_id, read_at, created_at DESC, id DESC)`; dedupe key where repeated event delivery must be idempotent |
| `conversations` | id, kind, created/last activity, optional title | Index `(last_activity_at DESC, id DESC)`; no message body stored here |
| `conversation_members` | conversation FK, user FK, joined/left time, last-read message cursor, mute/archive state | Unique `(conversation_id, user_id)`; index `(user_id, left_at, conversation_id)`; membership changes are transactional |
| `messages` | conversation FK, sender FK, monotonic per-conversation sequence, body or media FK, created/edited/deleted times | Unique `(conversation_id, sequence)`; index `(conversation_id, sequence DESC)`; index `(sender_id, created_at DESC)`; message reads/writes require current membership |
| `blocks` | blocker FK, blocked FK, created time | Unique pair; no self-block; indexes in both directions. Block rules apply to follows, search, feed, messaging, and notifications |
| `reports` | reporter FK, target type/id, reason, status, reviewer FK, timestamps | Index `(status, created_at)` and `(reporter_id, created_at DESC)`; authorization prevents reporter from reading internal reviewer notes |

### Privacy, visibility, and ownership rules

1. Derive acting user ID from the authenticated session on the server. Never trust `user_id`, `author_id`, `sender_id`, or role values in request bodies for ownership.
2. Scope every owner resource query by `(resource.id, resource.owner_id == current_user.id)`; return 404 for inaccessible private objects where that avoids ID enumeration.
3. Enforce follow/private-account, audience, block, and story expiry policy in a shared service/query layer. Do not copy different visibility logic into each route.
4. Consider PostgreSQL row-level security as defense in depth after policies and tests are established. If enabled, set the actor with transaction-local settings (`SET LOCAL`) and verify pooled connections cannot retain identity between requests. RLS does not replace service authorization.
5. Add cross-user tests for every private resource and negative tests for blocked users, private profiles, non-members, and non-owners.

## SQLAlchemy model organization

Proposed package layout:

```text
backend/app/
  db.py                 # PostgreSQL engine/session lifecycle
  models/
    identity.py         # User, Profile, PrivacySettings, AuthSession
    auth.py             # RefreshToken, AccountActionToken, AuthRateLimit, SecurityEvent
    graph.py            # Follow, FollowRequest, Block
    content.py          # Post, Comment, Like, Bookmark, Hashtag, Mention, Story
    media.py            # MediaAsset, PostMedia, ReelMetadata, StoryView
    messaging.py        # Conversation, ConversationMember, Message
    moderation.py       # Notification, Report
  schemas/              # Pydantic request/response types (never ORM entities)
  services/             # authorization, visibility, feed, notifications
  api/v1/               # routers
```

Use explicit SQLAlchemy relationships and delete behavior. Prefer soft deletion for user content and messages where moderation/audit policy requires it; use cascading hard deletes only for dependent joins where data-retention requirements permit. Specify `ON DELETE` rules intentionally, and do not cascade user deletion into legally required moderation/audit records.

## Alembic and SQLite-to-PostgreSQL strategy

1. **Confirm deployment details:** exact PostgreSQL release, primary host/operations plan, backup target, and data-retention requirements.
2. **Build a testable PostgreSQL baseline:** add SQLAlchemy models, PostgreSQL driver, Alembic config, and an initial migration. Production startup must not call `Base.metadata.create_all`; apply migrations as an explicit release step (`alembic upgrade head`) and fail startup on schema mismatch.
3. **Review migrations:** commit hand-authored/edited revisions; test both empty-database upgrade and upgrade from the previous revision. Avoid destructive data changes in the same revision as code switching.
4. **Map legacy identity carefully:** snapshot the SQLite DB and map integer `users.id` to a stable UUID, retaining a legacy-ID mapping for API compatibility only during an agreed transition. Canonicalize emails and detect collisions before unique constraints. Generate deterministic unique usernames for existing accounts and resolve collisions for human review; do not derive usernames from email in public responses. Convert epoch-second timestamps to UTC `TIMESTAMPTZ`. Map legacy `student` to ordinary `user` (with a temporary response adapter if an old client requires `student`); preserve `admin` only for explicitly verified existing administrators. Never accept role from the client.
5. **Bootstrap legacy credentials safely:** old users have no password hash. Mark them `password_setup_required`; do not invent, share, or email a password. Send a single-use expiring password-setup link only to an email whose ownership/provenance is trusted; otherwise require account recovery/support review. Keep a transitional nullable hash only until accounts are set up or disabled. New accounts always require a password hash and verified email-link workflow, not OTP.
6. **Preserve or expire legacy sessions deliberately:** the current JWT `sub` is email and the cookie is `kshitij_session`; current session revocations are HMAC digests keyed with `AUTH_HASH_SECRET` (the runtime also accepts the prior `OTP_HASH_SECRET` environment name for local compatibility). To honor active sessions during cutover, preserve `JWT_SECRET` and the configured auth hash secret, import all revocation digests exactly, support the legacy token/cookie verifier only until the maximum configured legacy JWT expiry (default 15 minutes, configurable up to one hour), and validate current user status. Alternatively, explicitly revoke all legacy sessions and require login again. Do not silently rotate either key while claiming session continuity. The new access/refresh tokens must use independently keyed/versioned claims and session records; rotate the legacy keys after the compatibility window.
7. **Retire OTP state:** stop issuing OTPs before cutover. Expire/delete OTP challenges, OTP cooldown state, and OTP-specific rate buckets according to a documented retention policy; do not migrate raw codes (only keyed digests exist today). Migrate/translate session revocations before traffic switches. New account recovery is by email link, not OTP or SMS.
8. **Validate:** compare counts, normalized identity uniqueness, role distributions, UUID mapping, password setup state, indexes, constraints, and sample account/session checks. Test correct/wrong password, Argon2id parameter upgrades, email recovery link expiry/reuse, refresh rotation/reuse detection, single-device/all-device logout, and legacy session compatibility/revocation against PostgreSQL.
9. **Cut over with a rollback window:** pause writes, take a final SQLite backup, import deltas, deploy code compatible with both transitional and target auth records, switch backend configuration from `AUTH_DATABASE_PATH` to `DATABASE_URL`, smoke-test new password auth and legacy-cookie policy, then resume writes. Keep SQLite read-only until acceptance; rollback must not silently lose writes made after cutover.
10. **Operate forward-only:** use expand/contract migrations for future changes (add nullable/new columns, deploy compatible code, backfill, enforce constraints, remove old columns in later releases). Document downgrade limitations for irreversible data transforms.

## Backup, restore, and recovery proposal

- Use PostgreSQL-native base backups plus continuous WAL archiving to a separate KSHITIJ-controlled host/volume. Encrypt backups in transit and at rest; keep keys separate from backup storage.
- Approved planning objectives: point-in-time recovery target (RPO) <= 15 minutes and restore-service target (RTO) <= 4 hours. These are targets, not verified guarantees; hardware, media volume, and staffing need validation.
- Keep daily/weekly/monthly retention tiers based on legal and operating policy. Back up uploaded media independently and preserve a manifest/checksum so relational references can be reconciled.
- Run scheduled restore drills into an isolated environment; verify row counts, media checksums, application health, and ability to validate existing session revocations.
- Monitor WAL/archive lag, backup age, disk capacity, replication health, slow queries, connection pool saturation, and migration state. Never treat a successful backup command as proof of recoverability.
- Back up the independent Argon2id password hashes and keyed refresh/session revocation records as sensitive authentication data; restrict backup access and test password login/session revocation after a restore without exposing tokens.
