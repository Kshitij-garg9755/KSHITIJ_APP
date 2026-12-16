# KSHITIJ

KSHITIJ is a self-hosted React/FastAPI application. Username/password authentication and the social MVP use SQLite; uploaded media is stored on the backend host. The current MVP supports profiles, public/private visibility, blocking, follows, posts/reels, likes/comments, 24-hour stories, notifications, and direct text messages.

For the optional Render free demo deployment and a public-URL Android debug APK, see [DEPLOY_LIVE.md](DEPLOY_LIVE.md). Free hosting can sleep and lose its local database and uploaded media; it is not intended for real user data.

## Authentication architecture

- The FastAPI backend owns registration, password verification, account records, and signed sessions. OTP endpoints are not used; Gmail SMTP is used only to send password-reset links.
- Registration accepts a name, Gmail address, and password. The backend generates a unique username and creates only `student` accounts. Login accepts that username and password. Legacy accounts without a password hash can use the reset flow to set one.
- Passwords are hashed using Argon2id (`argon2-cffi`); plaintext passwords are never stored. Registration requires at least 12 characters. Login failures use a generic message, and SQLite-backed limits allow up to 10 attempts per username and 30 per client IP per 15 minutes. Registration is limited to five attempts per client IP per hour.
- Successful registration or login creates an HS256 JWT (15 minutes by default) in an `HttpOnly`, `SameSite=Strict` cookie scoped to `/api`; active sessions are refreshed as authenticated requests arrive, and expire after that period without activity. Browser JavaScript cannot read the cookie. Production cookies are `Secure`. The API returns user identity and the generated username only, not the token or password hash.
- Logout clears the cookie and revokes the presented token server-side by storing only a keyed digest until its expiry, so replaying a copied cookie after logout is rejected.
- The login page's “Forgot password?” flow sends a single-use link to the registered Gmail address through Brevo's HTTPS API. Links expire after 30 minutes, password-reset requests are rate limited, responses do not reveal whether an email is registered, and changing a password signs out all active sessions. Configure `BREVO_API_KEY` and a verified `MAIL_FROM_EMAIL` in the deployment environment; never commit or share the API key. A sender on a domain you own, authenticated with Brevo, is recommended for reliable delivery. If configuration is missing, the reset endpoint returns an explicit unavailable response.
- Account actions are available from Settings and require the current password: `POST /api/me/deactivate` hides the account until the next successful login, while `POST /api/me/delete-request` hides it immediately and schedules permanent removal of the account, content, and owned media after 30 days. Logging in during that period cancels the deletion; expired requests are purged during startup and API traffic.
- All app pages require a server-verified session; the admin page additionally requires an `admin` role. This is a UI guard only: the current demo has no admin/student data API or real privileged operations. Any future data endpoint must independently enforce authentication, role checks, and per-user authorization on the server.
- CORS allows only explicit origins with credentials. The Vite development server proxies `/api` to the backend. In production, deploy behind HTTPS and preferably a same-origin reverse proxy so the strict cookie policy is preserved.
- CSRF defense relies on `SameSite=Strict`, exact-origin credentialed CORS, and JSON-only auth POST requests (which require preflight cross-origin); there is no separate synchronizer CSRF token. Keep the frontend and API same-site and do not add cookie-authenticated state-changing endpoints without reviewing this strategy.
- Public registration has no role field in its schema and creates accounts with the server-fixed `student` role. There is no public admin-provisioning endpoint or admin data API. Admin privileges must only be assigned by an authorized operator through a trusted server-side database administration process.

## Posts, reels, and messages

- Authenticated `POST /api/posts` creates text/photo posts or video reels. `GET /api/posts` returns the signed-in feed; use `?kind=reel` for reels.
- Media uploads are stored under `MEDIA_STORAGE_PATH` (default `backend/data/media`), never served as public static files, and require an authenticated session to retrieve through `GET /api/media/{media_id}`. Accepted images are JPEG, PNG, and WebP, are decoded/re-encoded to strip metadata, and are limited to 15 MB / 25 megapixels. Accepted videos are MP4 or WebM, limited to 100 MB. Video transcoding, malware scanning, and thumbnail generation are not implemented.
- `POST/DELETE /api/users/{user_id}/follow` persist follows; public profiles accept follows immediately, while private profiles create requests that the owner must approve. Profiles expose follower/following lists, and owners can edit their profile and upload an avatar.
- Likes and comments are persisted and generate notifications for the post owner. Sharing uses the browser's native share sheet where supported, otherwise it copies a link.
- Stories accept image/video media and stop appearing after 24 hours. Public profiles' posts, reels, and stories are visible to signed-in users; private profiles' content is visible only to the owner and approved followers. Profile settings can change privacy, search/block accounts, and unblock them later.
- Blocking hides both profiles and their content, removes follows, pending follow requests, and notifications between the accounts, and prevents new messages. Prior messages can be seen again after unblocking unless either person separately hid them; following again is required to send new messages.
- Deactivated and pending-deletion accounts are excluded from signed-in discovery, profiles, feeds, stories, notifications, messaging, and media access.
- Authenticated `GET /api/messages/users`, `GET /api/messages?with_user_id=<id>`, and `POST /api/messages` provide persistent one-to-one messages. Following a user is required to send new messages; existing, unblocked conversations remain available in the inbox. The browser refreshes the active conversation every three seconds; WebSockets, groups, and read receipts are not implemented.
- The in-app Notifications page includes follow, like, comment, and message activity, refreshes while open, and shows an unread badge. Android system push notifications require Firebase project configuration.
- The database remains SQLite and is initialized additively on backend startup. This MVP is for a single self-hosted instance, not Instagram-scale traffic or multi-host deployment.

## Setup

### Backend

Use Python 3.10 or newer:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Set `JWT_SECRET` and `AUTH_HASH_SECRET` to different, independently generated random values (at least 32 characters). Set `MEDIA_STORAGE_PATH` to a private directory with enough disk capacity. Keep `.env` out of source control and do not send secrets in chat.

Run the API from `backend`:

```powershell
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

### Frontend

```powershell
npm install
npm run dev
```

The local Vite server proxies `/api` to `http://127.0.0.1:8000`.

### Android local debug install

The Android project uses the free Capacitor wrapper. A USB-debug build can load the local Vite app from the PC using ADB reverse port forwarding; keep the phone connected by USB and both backend/frontend servers running on the PC.

Start these in two separate PowerShell terminals from the project root:

```powershell
Set-Location backend
py -3.12 -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

```powershell
Set-Location C:\Users\admin\Desktop\Kshitij
npm run dev -- --host 127.0.0.1
```

Then build/install from a third terminal:

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:Path += ";$env:ANDROID_HOME\platform-tools"
adb reverse tcp:5173 tcp:5173
adb reverse tcp:8000 tcp:8000
npm run build
$env:CAPACITOR_SERVER_URL = "http://localhost:5173"
npx cap sync android
cd android
.\gradlew.bat assembleDebug
adb install -r .\app\build\outputs\apk\debug\app-debug.apk
adb shell am start -n com.kshitij.social/.MainActivity
```

This is a **debug-only tethered build**, not an independent public release: its web UI and API are served by the PC through the connected USB bridge. Do not publish it; `CAPACITOR_SERVER_URL` uses cleartext HTTP intentionally for local development. A production APK needs a stable HTTPS deployment, production API configuration, signed release key, privacy policy, and a separate release build.

## Configuration

See [backend/.env.example](backend/.env.example). Authentication requires independent JWT and auth hashing secrets; production cookies require HTTPS. There is no OTP response path. Never put secrets or passwords in frontend environment variables or logs.

## Tests and checks

```powershell
cd backend
python -m unittest discover -s tests -v
cd ..
npm run build
npm run lint
```

## Security limitations

- Email verification and password-recovery links are not implemented. Legacy OTP tables remain in SQLite but are unused; old OTP routes return 404. Existing passwordless users cannot sign in until a secure recovery/setup workflow is added.
- The project folder is not a Git repository, so whether any secret was committed to Git history could not be established. A source scan found no actual SMTP/JWT/OTP secrets; the only secret-like values found are dummy test fixtures and environment variable names. `.env` files and local database files are gitignored.
- SQLite rate limits, social records, and local media storage are appropriate only for a single self-hosted host with backups and adequate disk/network capacity, not a multi-region/distributed deployment. PostgreSQL migration, shared rate limiting, media replication, backup/restore drills, and high availability remain future work.
- Refresh tokens, password recovery, account deletion, CAPTCHA, security-event alerting, backup/restore, and admin provisioning are not implemented. Logout revokes the current session; there is no refresh-token/session inventory or logout-all-devices flow.
- Video files are signature/size checked but are not transcoded or deeply inspected by FFmpeg. Do not expose this MVP publicly for untrusted video uploads without isolated processing, monitoring, abuse controls, backups, TLS, and operational review.
- There is no public hosting or domain configured here. Open-source code avoids software license fees, but a public service still requires an always-on host, electricity/network bandwidth, domain/DNS if desired, and working email delivery; free cannot be guaranteed at Instagram scale.
- Admin moderation and analytics still use demo data. The social MVP is single-host SQLite/local media; it has no private-account controls, WebSockets, FFmpeg processing, media malware scanning, or production-scale deployment.
