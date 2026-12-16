# KSHITIJ live demo deployment

This setup deploys the website and FastAPI API together as one HTTPS service. Neon PostgreSQL stores account and social metadata outside Render's temporary filesystem. The Android APK can then load the same public URL, so its API requests and secure login cookies stay on the same origin.

## Important: free-demo limitations

The included Render service uses the free plan:

- The service can sleep after 15 minutes without traffic; the first request after sleeping can take about a minute.
- Its filesystem is temporary. Uploaded media can be lost when the service sleeps, restarts, or redeploys; media files are not stored in Neon. This setup persists database rows, but is still a free-tier demo with provider limits.
- Login cookies expire after one hour. This signs the user out; it does not delete their account.
- Render's free service has monthly usage limits. Check the current Render plan details before sharing it widely.
- The database starts fresh on the hosted service. The laptop's local database and media are not uploaded or copied.

Render's free plan documentation: <https://render.com/docs/free>

## Deploy from your Render account

1. Create a free Neon project and copy its pooled PostgreSQL connection string from the Neon dashboard. Keep it private; do not put it in source control or chat.
2. Make a **private** Git repository for this project and push the source from your computer. Do not include `.env`, `backend/data`, personal uploads, passwords, or secret values. They are excluded by `.gitignore` and `.dockerignore`; check the repository contents before pushing.
3. Sign in to Render and choose **New → Blueprint**. Connect your repository and select the branch containing `render.yaml`.
4. In the Render service's Environment settings, set `DATABASE_URL` to the Neon connection string, then deploy. The live backend refuses to start without this setting so it cannot silently fall back to temporary SQLite storage.
5. Wait for the service health check at `/api/health` to pass, then open its public HTTPS URL. New registrations and profile/social database records will persist in Neon.

To enable password recovery on Render Free, use Brevo's HTTPS email API. Render Free blocks outbound SMTP ports 25, 465, and 587, so Gmail SMTP/App Password cannot send mail from this service. Create a Brevo account, generate an API key, and add a sender under **Settings → Senders**. Verify that sender; for reliable inbox delivery, use and authenticate a domain you own.

- `BREVO_API_KEY`: the Brevo API key.
- `MAIL_FROM_EMAIL`: the exact email address of the verified Brevo sender.
- `MAIL_FROM_NAME`: optional sender label; defaults to `KSHITIJ`.

Save and redeploy after adding them. Keep the API key in Render's secret settings; never put it in `.env.example`, source control, or chat. Remove the old Gmail SMTP variables from Render and revoke any Google App Password previously created for this integration. Until Brevo is configured, the forgot-password endpoint reports that recovery is unavailable.

The existing Render SQLite database is not copied automatically. If you have a backup of that SQLite file, stop writes and import it into an empty Neon database before switching traffic:

```powershell
$env:DATABASE_URL = "PASTE_THE_NEON_CONNECTION_STRING_HERE"
python -m pip install -r backend\requirements.txt
python backend\migrate_sqlite_to_postgres.py C:\path\to\kshitij-auth.sqlite3
```

The importer refuses to merge into a non-empty database and reports row counts; it does not migrate media files. Render Free does not provide durable local storage, so a SQLite file that has already disappeared cannot be recovered by this project.

The blueprint generates independent JWT and auth-hashing secrets at the hosting provider. Never put those values into frontend code, this guide, or a chat message.

If Render says the service name is already taken, change `name` in `render.yaml`, redeploy, and use the exact URL Render assigns.

## Build an APK for the live website

The APK bundles the frontend locally. API calls use Capacitor's native HTTP plugin, and media requests use Android's native network stack, so the app does not depend on WebView's DNS resolver. Set `VITE_API_BASE_URL` to the exact HTTPS origin shown by Render (no trailing slash), then build. Recipients do not need to change their phone DNS settings.

Android push notifications also require a Firebase project. Add an Android app with package ID `com.kshitij.social` and place its `google-services.json` at `android\app\google-services.json` (this file is git-ignored). Upload the service-account JSON as a Render secret file, then set `FIREBASE_SERVICE_ACCOUNT_FILE` to its `/etc/secrets/<filename>` path. Alternatively, set the JSON directly in Render as `FIREBASE_SERVICE_ACCOUNT_JSON`. Never commit or share the service-account key. In-app notifications work without Firebase; phone push delivery does not.

```powershell
Set-Location C:\Users\admin\Desktop\Kshitij
$env:VITE_API_BASE_URL = "https://YOUR-SERVICE.onrender.com"
Remove-Item Env:CAPACITOR_SERVER_URL -ErrorAction SilentlyContinue
npm run build
npx cap sync android
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
Set-Location C:\Users\admin\Desktop\Kshitij\android
.\gradlew.bat assembleDebug
```

The APK is created at:

`android\app\build\outputs\apk\debug\app-debug.apk`

Send that APK to Android users. They must allow installing apps from the source they use to receive it. This is a **debug APK**, not a Play Store release; share it only with people you trust. When you change the public URL or app, build a new APK. Free-service restarts may log users out or temporarily make requests slower while Neon wakes. Account and social database rows remain in Neon; uploaded media still uses Render's temporary filesystem and needs a separate durable media store.

## Local development remains unchanged

For laptop development, use [RUN_GUIDE.md](./RUN_GUIDE.md). Leave `VITE_API_BASE_URL` unset for a locally bundled Android APK.
