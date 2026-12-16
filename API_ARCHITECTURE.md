# KSHITIJ API Architecture

## Current state

The current frontend uses React/TypeScript and calls FastAPI through `/api` (Vite proxies to `127.0.0.1:8000`). Implemented authentication routes are `/api/auth/register`, `/api/auth/login`, `/api/auth/me`, and `/api/auth/logout`. Registration uses a generated username and Argon2id password hash; session JWTs are held in an HttpOnly cookie and logout stores a keyed digest in SQLite. Legacy OTP endpoints have been removed from the runtime, though old OTP tables remain unused in SQLite pending a data-retention cleanup. Authenticated post/reel, media-serving, and direct-message REST endpoints are implemented as a small MVP. No WebSockets or PostgreSQL service exists yet.

This document defines a target contract. It is not endpoint implementation. Target authentication uses username/email/phone plus password; OTP and SMS are not required for registration, login, refresh, or account recovery.

## Current social MVP

- `GET /api/posts` and `POST /api/posts` read/create authenticated text or media posts; `?kind=reel` lists reels. `GET /api/media/{media_id}` serves uploaded bytes only to a signed-in user. Uploaded content is stored on the backend host, not a hosted media service.
- `GET /api/messages/users` lists only accounts the signed-in user follows, with their online state; authenticated clients send `POST /api/presence/heartbeat` every 20 seconds, and a user is considered offline when the last heartbeat is over 60 seconds old. `DELETE /api/presence` clears presence on logout.
- `GET /api/messages?with_user_id={id}` reads a conversation only when the signed-in user follows that account; `POST /api/messages` sends bounded text, and `POST /api/messages/media` sends an image or video with an optional caption under the same follow requirement. `DELETE /api/messages/{id}/for-me` hides a message for the current participant; only its sender can `DELETE /api/messages/{id}` for everyone. SQLite stores messages, per-user hidden state, and attachment metadata; the browser polls the active conversation. No WebSocket is implemented.
- `GET /api/notifications` returns follow, like, comment, and message activity with an unread count; individual and all-notification read state can be updated through the corresponding `PATCH` routes. Android system push delivery still requires Firebase configuration.
- This MVP treats posts as visible to all authenticated accounts and media as authenticated-only. Private accounts, follow requests, moderation, and production video processing are not implemented.
- These actual paths are not the future `/api/v1/*` resource proposal below. Version and migrate them deliberately before mobile or external clients depend on the contracts.

## API conventions

- HTTPS only outside local development; stable `/api/v1` prefix for new resource endpoints.
- **Approved:** version new social resources under `/api/v1` and preserve `/api/auth/*` during the initial migration. Add `/api/v1/auth/*` aliases only when contract tests prove equivalent behavior; deprecate old paths over an agreed client-upgrade period. Keep cookie name/path compatible unless an explicit coordinated session invalidation is approved.
- JSON request/response envelopes, UTF-8, UTC ISO-8601 timestamps, UUIDs serialized as strings, and explicit Pydantic schemas. Do not expose ORM models or storage paths directly.
- Derive owner/actor IDs, role, audience, and moderation authority from server session state; reject or ignore client-supplied identity/role claims.
- Use cursor/keyset pagination with opaque signed cursors and stable `(created_at, id)` ordering. Enforce bounded page size (for example 50). Return `next_cursor`, never unbounded lists.
- Standard errors: `{ "error": { "code": "...", "message": "...", "request_id": "..." } }`; do not include stack traces, SQL, passwords, password hashes, access/refresh tokens, recovery links, secrets, or private existence details.
- Idempotency keys for retry-prone creation/upload-completion/message endpoints. Unique DB constraints remain the final duplicate-prevention mechanism.
- Set no-store on authentication/private responses where appropriate. Validate content type, request size, field lengths, URL schemes, and upload ownership.

## Authentication contract

### Registration and login

- `POST /api/auth/register`: accepts `username`, `email`, `password`, required profile details (at minimum `full_name`), and optional `phone_e164`. Server normalizes/uniquely constrains identifiers, stores only an Argon2id hash, creates the account with a server-fixed ordinary-user role, and sends an email verification link. Reject a supplied `role`, `is_admin`, user ID, or other privilege field; never accept role assignment from frontend state. Only a trusted, audited server-side administrative process can grant `admin`. No OTP or SMS step is required.
- `POST /api/auth/login`: accepts `{ "identifier": "...", "password": "..." }`; resolve the identifier against normalized username, email, or an optional unique E.164 phone alias, then verify the Argon2id hash using constant-time library verification. Use one generic error for unknown identifiers and bad passwords. Do not allow role or user ID in the payload.
- Phone is only a login alias, never a recovery channel. Because SMS verification is prohibited, define a secure non-SMS process to establish/change a phone alias; require password re-authentication and email notification, and address phone-number recycling. Do not claim that email confirmation proves control of a phone number.
- Send a single-use, short-lived email verification link for new registrations. Put the token in a URL fragment where practical so it is not sent in the initial HTTP request; the landing page must require an explicit POST confirmation rather than consume the token on GET, because mail scanners may prefetch links. Clear it from browser history immediately. Tokens must be random, stored only as keyed digests, excluded from logs/referrers, and invalidated after use.
- Keep account-action-token, refresh-token-digest, legacy-session-revocation, and JWT signing keys separate. Support key identifiers and a bounded overlap window for rotation; keep all secrets server-side and out of source control, frontend bundles, and logs.
- Password policy: accept long passphrases (recommend minimum 12 characters and a generous maximum such as 128), reject common/compromised passwords using a locally maintained list if adopted, avoid arbitrary composition rules, and never log or persist the submitted password. Argon2id parameters must be benchmarked and versioned in the encoded hash; rehash on successful login when parameters are outdated.

### Access, refresh, persistence, and logout

- Issue a short-lived access JWT (proposed 10 minutes) with `sub` as the UUID user ID, `sid` session ID, `jti`, `iat`, `exp`, `iss`, and `aud`. Do not trust a role claim from the token for authorization; fetch current account status/role and active session state server-side.
- Issue a high-entropy opaque refresh token (proposed 30-day idle expiry with a bounded absolute lifetime such as 90 days). Store only a keyed digest. Rotate it atomically at each refresh; mark the previous value used and link its replacement. Reuse of a consumed token revokes the token family/session and triggers a security event.
- Browser delivery: set access and refresh values only in `HttpOnly`, `Secure` (production), `SameSite=Strict` cookies with narrow paths, `no-store` responses, and a short access-cookie lifetime. Keep JWT/refresh values out of JavaScript, localStorage, URLs, analytics, and logs. Preserve the existing `kshitij_session` cookie only for the explicitly bounded legacy transition.
- `POST /api/auth/refresh` rotates the refresh token and issues a new access token; the backend checks session, account status, absolute/idle expiry, and revocation.
- `POST /api/auth/logout` revokes the current device session and clears cookies. `POST /api/auth/logout-all` revokes every session for the authenticated account (and advances `auth_version`); `GET /api/auth/sessions` and `DELETE /api/auth/sessions/{session_id}` provide device-session management. Access JWTs must be rejected immediately after their session is revoked (server-side `sid`/version check), not merely after expiry.
- Persistent login is refresh-token rotation with bounded idle and absolute expiry, not a long-lived access token.

### Password recovery and protection

- `POST /api/auth/password/forgot` always returns a generic success-shaped response independent of account existence; send a recovery email only for eligible verified addresses. Rate-limit by IP and keyed account identifier without leaking whether an account exists.
- `POST /api/auth/password/reset` consumes a single-use random link token stored as a keyed digest, with a short expiry (proposed 30 minutes), and accepts the new password. Do not place email, user IDs, password, or token in redirect/referrer/log data; set `Referrer-Policy: no-referrer` on recovery pages and avoid third-party assets there.
- On reset, update the Argon2id hash transactionally, consume all outstanding reset tokens, revoke all device sessions, rotate/invalidate any legacy session state, and send a notification to the verified email. Do not use SMS or OTP fallback.
- Apply layered login/recovery/registration limits per IP and keyed identifier, bounded progressive delay, credential-stuffing detection, generic errors, and security-event logging. Avoid permanent automatic account lockouts that attackers can abuse for denial of service. Do not log identifiers together with raw passwords or tokens.

### API transition and external dependencies

- Keep `/api/auth/me` and `/api/auth/logout` paths compatible where semantics permit; add `/api/auth/register`, `/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout-all`, session-management, email-verification, and password-recovery endpoints.
- OTP login and registration are no longer part of runtime behavior; the former endpoints return 404. The implementation currently supports Gmail registration and username/password login. Email/phone login aliases, rotating refresh tokens, email verification, and password recovery links remain planned work. Old OTP tables remain cleanup-only and are not exposed to clients.
- Current `backend/.env.example` points SMTP at `smtp.gmail.com`, which is an external hosted email dependency and conflicts with a strict self-hosted-infrastructure requirement. Before production, use a KSHITIJ-operated SMTP MTA/relay or explicitly approve a provider exception. Email delivery to recipient mailboxes still traverses external mail networks; do not describe it as wholly private.
- Development email testing may use an isolated local mail sink; it must not return recovery/verification links or tokens from application APIs, and production configuration must reject development mail backends.
- Android push notifications commonly depend on Google FCM or Apple APNs, which are external hosted services and conflict with a strict self-hosted requirement. Defer native push or explicitly approve that data-flow exception after a privacy review; WebSocket delivery while connected and REST catch-up are the self-hosted baseline, not a guarantee of background delivery.
- FastAPI, SQLAlchemy, Alembic, PostgreSQL, Argon2id library, and FFmpeg are software dependencies, not hosted services. Pin/review/patch them through a software supply-chain process. No hosted identity, database, storage, video, messaging, or push provider is approved.

## Resource endpoint proposal

| Area | Proposed endpoints | Authorization notes |
|---|---|---|
| Identity/profile | `GET /api/v1/me`, `GET/PATCH /api/v1/users/{username}`, `GET/PATCH /api/v1/me/profile`, `GET/PATCH /api/v1/me/privacy` | Private fields only to owner or explicit policy; profile lookup applies block/privacy visibility |
| Follows | `GET /api/v1/users/{username}/followers`, `/following`; `POST/DELETE /api/v1/users/{id}/follow`; `GET /api/v1/me/follow-requests`; `POST /api/v1/follow-requests/{id}/accept|decline` | Actor always current user; target privacy and blocks enforced transactionally |
| Posts | `POST /api/v1/posts`, `GET /api/v1/posts/{id}`, `PATCH/DELETE /api/v1/posts/{id}`, `GET /api/v1/feed?cursor=...` | Create as current user; edit/delete owner or approved moderation role; feed uses shared visibility policy |
| Media attachment | `POST /api/v1/media/uploads`, `POST /api/v1/media/{id}/complete`, `GET /api/v1/media/{id}` | Owner-bound upload session; never accept arbitrary filesystem paths; media delivery validates access/audience |
| Reactions/comments | `PUT/DELETE /api/v1/posts/{id}/like`, `GET/POST /api/v1/posts/{id}/comments`, `PATCH/DELETE /api/v1/comments/{id}`, `PUT/DELETE /api/v1/posts/{id}/bookmark` | Idempotent like/bookmark; comment tree limits and ownership checks |
| Discovery | `GET /api/v1/search?q=...`, `GET /api/v1/tags/{tag}/posts`, `GET /api/v1/mentions` | Apply privacy/block filters before returning candidates; rate-limit search |
| Stories/reels | `GET/POST /api/v1/stories`, `DELETE /api/v1/stories/{id}`, `POST /api/v1/stories/{id}/views`; `GET /api/v1/reels?cursor=...` | Story expiry and audience enforced on every read; views deduplicated |
| Notifications | `GET /api/v1/notifications?cursor=...`, `POST /api/v1/notifications/{id}/read`, `POST /api/v1/notifications/read-all` | Recipient-only access; write actions are idempotent |
| Messaging | `GET/POST /api/v1/conversations`, `GET /api/v1/conversations/{id}/messages`, `POST /api/v1/conversations/{id}/messages`, `POST /api/v1/conversations/{id}/read-cursor` | Verify membership on every call; never authorize from conversation ID alone |
| Safety | `POST /api/v1/users/{id}/block`, `DELETE /api/v1/users/{id}/block`, `POST /api/v1/reports`, `GET /api/v1/me/blocks` | Reports private to reporter/moderators; block policy applied across all surfaces |
| Admin | No public admin API in this phase. Future `/api/v1/admin/*` must be separately authenticated, role-gated server-side, audited, and tested. | UI route guards are never an authorization boundary |

Keep request/response contracts in `backend/app/schemas` and endpoint handlers thin. Put cross-resource rules (private profile access, block filtering, membership checks, ownership, follow approval) in shared service/policy functions so REST and WebSocket behavior cannot diverge.

## WebSocket design

Use WebSockets only for low-latency conversation events and optional notification delivery; REST remains authoritative for history and state changes.

- Suggested route: `wss://<same-origin>/api/v1/ws/conversations/{conversation_id}`. A separate `/api/v1/ws/notifications` channel may be added when needed.
- Authenticate from the HttpOnly access cookie during handshake. Validate the `Origin` against the same explicit allowlist; CORS middleware does not secure WebSockets. Reject expired/revoked session IDs and non-members before accepting; terminate sockets when logout-all or password reset revokes the session.
- Recheck conversation membership/block state on each message; enforce payload size, event allowlist, per-user rate limits, connection limits, heartbeat, idle timeout, and message ack IDs.
- Client message events are commands, not trusted broadcasts: server validates and persists in a DB transaction before emitting `message.created`. Use the persisted per-conversation sequence as ordering cursor. REST can recover missed events.
- Do not send secrets, full private profiles, or unfiltered notification data over sockets. Emit minimal identifiers and let authorized clients fetch details through REST.
- **Approved:** defer a fan-out broker until measured multi-worker needs require it. Start with REST; introduce WebSockets only for justified low-latency use. For multiple workers, choose a self-hosted broker (for example, KSHITIJ-operated Redis) or a carefully designed Postgres `LISTEN/NOTIFY` bridge. The database remains source of truth; broker loss must not lose messages. Avoid an external hosted realtime provider.
- Android clients use the same REST/WebSocket contracts, password login, refresh rotation, and logout-all semantics. Prefer the platform cookie jar for the same HttpOnly cookies; do not expose tokens to JavaScript/WebView storage or logs. If a native client cannot safely use cookies, separately review access-token storage in Android Keystore and refresh-token storage in an OS-protected credential store before adding bearer-token transport.

## Authorization and data isolation

- Authentication dependency verifies cookie signature, expiry, revocation, and live user status. `current_user` becomes the sole actor source.
- Resource services require an explicit policy decision for owner, visibility, block, group membership, and role. Fail closed if policy data is unavailable.
- Query patterns always include owner/member filters; do not fetch arbitrary objects then rely on frontend hiding.
- Use 404 for inaccessible private objects where appropriate; 403 for authenticated but disallowed actions when existence disclosure is acceptable.
- Add audit events for admin/moderation actions without recording passwords, password hashes, legacy OTPs, message bodies, recovery links, or bearer/cookie values. Admin role grants require a trusted server-side process and an audit event.
- Apply CSRF protection to all cookie-authenticated mutations, including refresh and logout-all. Use `SameSite=Strict`, exact-origin credentialed CORS, plus server-side Origin/Referer validation and a synchronizer/double-submit CSRF token; CORS alone is not CSRF protection. Exempt only narrowly defined endpoints with a documented safe reason.

## Contract and security testing

- Auth tests for registration/login by username/email/phone, duplicate normalized identifiers, Argon2id hash/no plaintext, wrong-password generic errors, login limits, email verification/recovery expiry and reuse, refresh rotation/reuse, one-device logout, logout-all, CSRF, legacy-session cutoff, and user-data isolation.
- Route tests for unauthenticated requests, user A reading/updating user B resources, private profiles, blocks, follow requests, non-member conversations, admin-role checks, expiry/revocation, and invalid media ownership.
- OpenAPI snapshot/diff review for breaking changes; schema tests for error envelopes and pagination.
- WebSocket tests for missing/invalid/revoked cookies, disallowed Origin, non-member access, size/rate limits, reconnect/replay ordering, and REST recovery.
- Android contract tests use the same API schemas and session behavior; no separate business rules in the client.
