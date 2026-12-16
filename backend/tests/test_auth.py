import os
import hashlib
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from unittest.mock import MagicMock, patch

import httpx

JWT_SECRET = "test-jwt-secret-that-is-long-enough-123456"
AUTH_SECRET = "test-auth-secret-that-is-different-and-long-456"

os.environ.setdefault("JWT_SECRET", JWT_SECRET)
os.environ.setdefault("AUTH_HASH_SECRET", AUTH_SECRET)

from argon2 import extract_parameters
from fastapi.testclient import TestClient

from app.main import (
    PASSWORD_HASHER,
    Settings,
    _postgres_statement,
    _send_password_reset_email,
    _sign_session,
    _verify_session,
    create_app,
)


class PasswordAuthTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.database_path = str(Path(self.temporary_directory.name) / "auth.sqlite3")
        self.settings = Settings(
            environment="test",
            jwt_secret=JWT_SECRET,
            auth_hash_secret=AUTH_SECRET,
            database_path=self.database_path,
            jwt_ttl_seconds=900,
            cors_origins=("http://localhost:5173",),
        )
        self.app = create_app(self.settings)
        self.client = TestClient(self.app)

    def tearDown(self):
        self.client.close()
        self.temporary_directory.cleanup()

    def register(self, *, name="Student Example", email="student@gmail.com", password="correct-horse-battery"):
        return self.client.post(
            "/api/auth/register",
            json={"full_name": name, "email": email, "password": password},
        )

    def login(self, username="student.example", password="correct-horse-battery"):
        return self.client.post(
            "/api/auth/login",
            json={"username": username, "password": password},
        )

    def test_postgres_sql_translation_handles_sqlite_dialect_features(self):
        self.assertIn(
            "id SERIAL PRIMARY KEY",
            _postgres_statement("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT)"),
        )
        self.assertEqual(
            _postgres_statement("INSERT OR IGNORE INTO follows VALUES (?, ?)"),
            "INSERT INTO follows VALUES (%s, %s) ON CONFLICT DO NOTHING",
        )
        self.assertIn(
            "ON CONFLICT (session_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at",
            _postgres_statement(
                "INSERT OR REPLACE INTO revoked_sessions(session_hash, expires_at) VALUES (?, ?)"
            ),
        )

    def test_production_environment_requires_persistent_database_url(self):
        with patch.dict(os.environ, {"APP_ENV": "production", "DATABASE_URL": ""}):
            with self.assertRaisesRegex(RuntimeError, "DATABASE_URL is required in production"):
                Settings.from_env()

    def test_database_url_rejects_non_postgresql_schemes(self):
        with patch.dict(os.environ, {"APP_ENV": "development", "DATABASE_URL": "sqlite:///local.db"}):
            with self.assertRaisesRegex(RuntimeError, "DATABASE_URL must be a PostgreSQL connection string"):
                Settings.from_env()

    def test_registration_assigns_username_hashes_password_and_sets_secure_session(self):
        response = self.register()
        self.assertEqual(response.status_code, 201)
        user = response.json()["user"]
        self.assertEqual(user["username"], "student.example")
        self.assertEqual(response.json()["username"], user["username"])
        self.assertEqual(user["role"], "student")
        cookie = response.headers.get("set-cookie", "").lower()
        self.assertIn("httponly", cookie)
        self.assertIn("samesite=strict", cookie)
        self.assertNotIn("password", response.text)

        with closing(sqlite3.connect(self.database_path)) as connection:
            password_hash = connection.execute(
                "SELECT password_hash FROM users WHERE email = ?", ("student@gmail.com",)
            ).fetchone()[0]
        self.assertNotEqual(password_hash, "correct-horse-battery")
        self.assertEqual(extract_parameters(password_hash).type.name, "ID")
        self.assertTrue(PASSWORD_HASHER.verify(password_hash, "correct-horse-battery"))

    def test_login_accepts_generated_username_and_invalid_password_has_generic_error(self):
        self.assertEqual(self.register().status_code, 201)
        valid = self.login()
        self.assertEqual(valid.status_code, 200)
        self.assertEqual(valid.json()["user"]["email"], "student@gmail.com")
        self.assertIn("httponly", valid.headers.get("set-cookie", "").lower())

        invalid = self.login(password="incorrect-password")
        missing = self.login(username="no.such.user", password="incorrect-password")
        self.assertEqual(invalid.status_code, 401)
        self.assertEqual(invalid.json(), missing.json())

    def test_password_reset_request_is_unavailable_without_brevo_configuration(self):
        response = self.client.post(
            "/api/auth/password-reset/request",
            json={"email": "student@gmail.com"},
        )
        self.assertEqual(response.status_code, 503)
        self.assertIn("not configured", response.json()["detail"])

    def test_password_reset_email_link_is_single_use_and_revokes_active_sessions(self):
        settings = replace(
            self.settings,
            brevo_api_key="test-brevo-api-key",
            mail_from_email="sender@gmail.com",
        )
        client = TestClient(create_app(settings))
        try:
            self.assertEqual(client.post(
                "/api/auth/register",
                json={
                    "email": "student@gmail.com",
                    "full_name": "Student Example",
                    "password": "correct-horse-battery",
                },
            ).status_code, 201)
            with patch("app.main._send_password_reset_email", return_value=True) as send_email:
                sent = client.post(
                    "/api/auth/password-reset/request",
                    json={"email": "STUDENT@gmail.com"},
                )
                missing = client.post(
                    "/api/auth/password-reset/request",
                    json={"email": "nobody@gmail.com"},
                )
            self.assertEqual(sent.status_code, 202)
            self.assertEqual(sent.json(), missing.json())
            send_email.assert_called_once()

            reset_url = send_email.call_args.args[2]
            token = parse_qs(urlparse(reset_url).query)["token"][0]
            with closing(sqlite3.connect(self.database_path)) as connection:
                stored_token_hash = connection.execute(
                    "SELECT token_hash FROM password_reset_tokens WHERE used_at IS NULL"
                ).fetchone()[0]
            self.assertEqual(stored_token_hash, hashlib.sha256(token.encode("utf-8")).hexdigest())
            self.assertNotEqual(stored_token_hash, token)

            with patch("app.main.time.time", return_value=int(time.time()) + 1801):
                expired = client.post(
                    "/api/auth/password-reset/confirm",
                    json={"token": token, "new_password": "new-correct-password-123"},
                )
            self.assertEqual(expired.status_code, 400)
            reset = client.post(
                "/api/auth/password-reset/confirm",
                json={"token": token, "new_password": "new-correct-password-123"},
            )
            self.assertEqual(reset.status_code, 200)
            self.assertEqual(reset.json(), {"password_reset": True})
            self.assertEqual(client.get("/api/auth/me").status_code, 401)
            self.assertEqual(
                client.post(
                    "/api/auth/password-reset/confirm",
                    json={"token": token, "new_password": "another-correct-password-123"},
                ).status_code,
                400,
            )
            self.assertEqual(self.login().status_code, 401)
            self.assertEqual(
                client.post(
                    "/api/auth/login",
                    json={"username": "student.example", "password": "new-correct-password-123"},
                ).status_code,
                200,
            )
        finally:
            client.close()

    def test_password_reset_email_uses_brevo_https_api(self):
        settings = replace(
            self.settings,
            brevo_api_key="test-brevo-api-key",
            mail_from_email="sender@gmail.com",
        )
        response = MagicMock()
        response.status_code = 201
        with patch("app.main.httpx.post", return_value=response) as post:
            sent = _send_password_reset_email(
                settings,
                "student@gmail.com",
                "https://example.test/password-reset?token=one-time-token",
            )
        self.assertTrue(sent)
        post.assert_called_once_with(
            "https://api.brevo.com/v3/smtp/email",
            headers={"accept": "application/json", "api-key": "test-brevo-api-key"},
            json={
                "sender": {"name": "KSHITIJ", "email": "sender@gmail.com"},
                "to": [{"email": "student@gmail.com"}],
                "subject": "Reset your KSHITIJ password",
                "textContent": (
                    "We received a request to reset your KSHITIJ password.\n\n"
                    "Use this one-time link within 30 minutes:\n"
                    "https://example.test/password-reset?token=one-time-token\n\n"
                    "If you did not request this, you can ignore this email."
                ),
            },
            timeout=15.0,
        )

    def test_password_reset_email_reports_brevo_http_failures(self):
        settings = replace(
            self.settings,
            brevo_api_key="test-brevo-api-key",
            mail_from_email="sender@gmail.com",
        )
        with patch(
            "app.main.httpx.post",
            side_effect=httpx.ConnectError("network unavailable"),
        ):
            sent = _send_password_reset_email(
                settings,
                "student@gmail.com",
                "https://example.test/password-reset?token=one-time-token",
            )
        self.assertFalse(sent)

    def test_password_reset_delivery_failure_does_not_leave_an_active_token(self):
        settings = replace(
            self.settings,
            brevo_api_key="test-brevo-api-key",
            mail_from_email="sender@gmail.com",
        )
        client = TestClient(create_app(settings))
        try:
            self.assertEqual(client.post(
                "/api/auth/register",
                json={
                    "email": "student@gmail.com",
                    "full_name": "Student Example",
                    "password": "correct-horse-battery",
                },
            ).status_code, 201)
            with patch("app.main._send_password_reset_email", return_value=False):
                response = client.post(
                    "/api/auth/password-reset/request",
                    json={"email": "student@gmail.com"},
                )
            self.assertEqual(response.status_code, 202)
            with closing(sqlite3.connect(self.database_path)) as connection:
                active_tokens = connection.execute(
                    "SELECT COUNT(*) FROM password_reset_tokens WHERE used_at IS NULL"
                ).fetchone()[0]
            self.assertEqual(active_tokens, 0)
        finally:
            client.close()

    def test_username_collision_gets_unique_case_insensitive_suffix(self):
        first = self.register()
        second = self.register(email="second@gmail.com")
        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 201)
        self.assertEqual(second.json()["user"]["username"], "student.example_1")

    def test_public_registration_cannot_assign_admin_role(self):
        response = self.client.post(
            "/api/auth/register",
            json={
                "email": "attacker@gmail.com",
                "full_name": "Normal Student",
                "password": "a-very-long-password",
                "role": "admin",
                "is_admin": True,
            },
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["user"]["role"], "student")
        with closing(sqlite3.connect(self.database_path)) as connection:
            role = connection.execute(
                "SELECT role FROM users WHERE email = ?", ("attacker@gmail.com",)
            ).fetchone()[0]
        self.assertEqual(role, "student")

    def test_duplicate_email_is_rejected(self):
        self.assertEqual(self.register().status_code, 201)
        with closing(sqlite3.connect(self.database_path)) as connection:
            connection.execute("UPDATE users SET email = upper(email)")
            connection.commit()
        self.assertEqual(self.register().status_code, 409)

    def test_login_rate_limit_applies(self):
        self.assertEqual(self.register().status_code, 201)
        responses = [
            self.login(username="student.example", password=f"wrong-password-{index}")
            for index in range(11)
        ]
        self.assertEqual(responses[-1].status_code, 429)

    def test_registration_rate_limit_applies(self):
        responses = [
            self.register(email=f"student{index}@gmail.com")
            for index in range(6)
        ]
        self.assertEqual([response.status_code for response in responses], [201] * 5 + [429])

    def test_logout_revokes_existing_session(self):
        self.assertEqual(self.register().status_code, 201)
        original_cookie = self.client.cookies.get("kshitij_session")
        self.assertEqual(self.client.get("/api/auth/me").status_code, 200)
        self.assertEqual(self.client.post("/api/auth/logout").status_code, 204)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

        self.client.cookies.set("kshitij_session", original_cookie, path="/api")
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

    def test_login_does_not_invalidate_other_active_sessions(self):
        self.assertEqual(self.register().status_code, 201)
        other_client = TestClient(self.app)
        try:
            self.assertEqual(
                other_client.post(
                    "/api/auth/login",
                    json={"username": "student.example", "password": "correct-horse-battery"},
                ).status_code,
                200,
            )
            self.assertEqual(self.client.get("/api/auth/me").status_code, 200)
            self.assertEqual(other_client.get("/api/auth/me").status_code, 200)
        finally:
            other_client.close()

    def test_session_expires(self):
        self.assertEqual(self.register().status_code, 201)
        with patch("app.main.time.time", return_value=int(time.time()) + 901):
            self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

    def test_active_session_is_refreshed_before_expiry(self):
        self.assertEqual(self.register().status_code, 201)
        now = int(time.time())
        old_cookie = _sign_session(
            "student@gmail.com",
            self.settings,
            now=now - 800,
        )
        self.client.cookies.set("kshitij_session", old_cookie, path="/api")

        response = self.client.get("/api/auth/me")

        self.assertEqual(response.status_code, 200)
        old_claims = _verify_session(old_cookie, self.settings)
        refreshed_cookie = response.cookies.get("kshitij_session")
        self.assertIsNotNone(refreshed_cookie)
        new_claims = _verify_session(refreshed_cookie, self.settings)
        self.assertIsNotNone(old_claims)
        self.assertIsNotNone(new_claims)
        self.assertGreater(new_claims["exp"], old_claims["exp"])

    def test_deactivation_hides_account_and_login_reactivates_it(self):
        self.assertEqual(self.register().status_code, 201)
        incorrect_password = self.client.post("/api/me/deactivate", json={"password": "wrong-password"})
        self.assertEqual(incorrect_password.status_code, 401)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 200)
        response = self.client.post("/api/me/deactivate", json={"password": "correct-horse-battery"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"deactivated": True})
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

        self.assertEqual(self.login().status_code, 200)
        with closing(sqlite3.connect(self.database_path)) as connection:
            deactivated_at, deletion_requested_at = connection.execute(
                "SELECT deactivated_at, deletion_requested_at FROM users WHERE email = ?",
                ("student@gmail.com",),
            ).fetchone()
        self.assertIsNone(deactivated_at)
        self.assertIsNone(deletion_requested_at)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 200)

    def test_deletion_request_is_cancelled_by_login_during_grace_period(self):
        self.assertEqual(self.register().status_code, 201)
        response = self.client.post(
            "/api/me/delete-request",
            json={"password": "correct-horse-battery"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["grace_period_seconds"], 30 * 24 * 60 * 60)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

        self.assertEqual(self.login().status_code, 200)
        with closing(sqlite3.connect(self.database_path)) as connection:
            deletion_requested_at = connection.execute(
                "SELECT deletion_requested_at FROM users WHERE email = ?",
                ("student@gmail.com",),
            ).fetchone()[0]
        self.assertIsNone(deletion_requested_at)

    def test_login_after_deletion_grace_period_purges_account(self):
        self.assertEqual(self.register().status_code, 201)
        now = int(time.time())
        self.assertEqual(
            self.client.post(
                "/api/me/delete-request",
                json={"password": "correct-horse-battery"},
            ).status_code,
            200,
        )
        with closing(sqlite3.connect(self.database_path)) as connection:
            connection.execute(
                "UPDATE users SET deletion_requested_at = ? WHERE email = ?",
                (now - 30 * 24 * 60 * 60, "student@gmail.com"),
            )
            connection.commit()

        response = self.login()
        self.assertEqual(response.status_code, 401)
        with closing(sqlite3.connect(self.database_path)) as connection:
            user = connection.execute(
                "SELECT id FROM users WHERE email = ?", ("student@gmail.com",)
            ).fetchone()
        self.assertIsNone(user)

    def test_production_session_cookie_is_secure(self):
        production_app = create_app(replace(self.settings, environment="production"))
        production_client = TestClient(production_app)
        try:
            response = production_client.post(
                "/api/auth/register",
                json={
                    "email": "production@gmail.com",
                    "full_name": "Production Student",
                    "password": "a-production-password",
                },
            )
            self.assertEqual(response.status_code, 201)
            cookie = response.headers.get("set-cookie", "").lower()
            self.assertIn("secure", cookie)
            self.assertIn("httponly", cookie)
            self.assertIn("samesite=strict", cookie)
        finally:
            production_client.close()

    def test_authenticated_normal_user_cannot_access_admin_api(self):
        self.assertEqual(self.register().status_code, 201)
        self.assertEqual(self.client.get("/api/admin/overview").status_code, 404)

    def test_untrusted_and_trusted_cors_origins(self):
        untrusted = self.client.options(
            "/api/auth/login",
            headers={
                "Origin": "https://untrusted.example",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        self.assertNotIn("access-control-allow-origin", untrusted.headers)

        trusted = self.client.options(
            "/api/auth/login",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        self.assertEqual(trusted.headers.get("access-control-allow-origin"), "http://localhost:5173")
        self.assertEqual(trusted.headers.get("access-control-allow-credentials"), "true")

    def test_legacy_user_migrates_with_username_but_no_password_or_otp_login(self):
        legacy_path = str(Path(self.temporary_directory.name) / "legacy.sqlite3")
        with closing(sqlite3.connect(legacy_path)) as connection:
            connection.execute(
                """
                CREATE TABLE users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    email TEXT NOT NULL UNIQUE,
                    full_name TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'student',
                    created_at INTEGER NOT NULL
                )
                """
            )
            connection.execute(
                "INSERT INTO users(email, full_name, role, created_at) VALUES (?, ?, ?, ?)",
                ("legacy@gmail.com", "Legacy User", "student", 1),
            )
            connection.commit()

        migrated_app = create_app(replace(self.settings, database_path=legacy_path))
        migrated_client = TestClient(migrated_app)
        try:
            with closing(sqlite3.connect(legacy_path)) as connection:
                username, password_hash = connection.execute(
                    "SELECT username, password_hash FROM users WHERE email = ?",
                    ("legacy@gmail.com",),
                ).fetchone()
            self.assertEqual(username, "legacy.user")
            self.assertIsNone(password_hash)
            response = migrated_client.post(
                "/api/auth/login",
                json={"username": username, "password": "any-password"},
            )
            self.assertEqual(response.status_code, 401)
        finally:
            migrated_client.close()

    def test_otp_routes_are_retired(self):
        self.assertEqual(
            self.client.post("/api/auth/request-otp", json={"email": "student@gmail.com"}).status_code,
            404,
        )
        self.assertEqual(
            self.client.post(
                "/api/auth/verify-otp",
                json={"email": "student@gmail.com", "otp": "000000"},
            ).status_code,
            404,
        )

    def test_configuration_requires_distinct_secrets_and_explicit_cors(self):
        with self.assertRaisesRegex(RuntimeError, "must be different"):
            replace(self.settings, auth_hash_secret=JWT_SECRET).validate()
        with self.assertRaisesRegex(RuntimeError, "explicit trusted origins"):
            replace(self.settings, cors_origins=("*",)).validate()


if __name__ == "__main__":
    unittest.main()
