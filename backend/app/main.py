from __future__ import annotations

import asyncio
import base64
from functools import lru_cache
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import psycopg
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field, field_validator
from PIL import Image, ImageOps, UnidentifiedImageError
from dotenv import load_dotenv
from psycopg.rows import dict_row

BACKEND_DIR = Path(__file__).resolve().parents[1]
load_dotenv(BACKEND_DIR / ".env")
EMAIL_PATTERN = re.compile(r"^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@gmail\.com$", re.IGNORECASE)
SENDER_EMAIL_PATTERN = re.compile(r"^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}$", re.IGNORECASE)
USERNAME_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9._]{1,28}[a-z0-9])$")
PASSWORD_HASHER = PasswordHasher()
DUMMY_PASSWORD_HASH = PASSWORD_HASHER.hash(secrets.token_urlsafe(32))
LOGGER = logging.getLogger(__name__)
FIREBASE_APP_LOCK = threading.Lock()
MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_VIDEO_BYTES = 100 * 1024 * 1024
MAX_MESSAGE_LENGTH = 2000
ACCOUNT_DELETION_GRACE_SECONDS = 30 * 24 * 60 * 60
PASSWORD_RESET_TTL_SECONDS = 30 * 60

MEDIA_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
}


@dataclass(frozen=True)
class Settings:
    environment: str
    jwt_secret: str
    auth_hash_secret: str
    database_path: str
    jwt_ttl_seconds: int
    cors_origins: tuple[str, ...]
    media_storage_path: str = ""
    firebase_service_account_json: str = ""
    firebase_service_account_file: str = ""
    brevo_api_key: str = ""
    mail_from_email: str = ""
    mail_from_name: str = "KSHITIJ"
    s3_endpoint_url: str = ""
    s3_bucket: str = ""
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    s3_region: str = "auto"
    s3_prefix: str = "media"

    @classmethod
    def from_env(cls) -> "Settings":
        database_url = os.getenv("DATABASE_URL", "").strip()
        if database_url and not database_url.startswith(("postgres://", "postgresql://")):
            raise RuntimeError("DATABASE_URL must be a PostgreSQL connection string")
        database_path = database_url or os.getenv("AUTH_DATABASE_PATH", "data/kshitij-auth.sqlite3")
        environment = os.getenv("APP_ENV", "development").strip().lower()
        if environment == "production" and not database_url:
            raise RuntimeError("DATABASE_URL is required in production for persistent account storage")
        if not database_url and not Path(database_path).is_absolute():
            database_path = str(BACKEND_DIR / database_path)
        media_storage_path = os.getenv("MEDIA_STORAGE_PATH", "data/media").strip()
        if not Path(media_storage_path).is_absolute():
            media_storage_path = str(BACKEND_DIR / media_storage_path)
        cors_origins = os.getenv("CORS_ORIGINS")
        if cors_origins is None:
            cors_origins = os.getenv("RENDER_EXTERNAL_URL", "http://localhost:5173")

        return cls(
            environment=environment,
            jwt_secret=os.getenv("JWT_SECRET", ""),
            auth_hash_secret=os.getenv("AUTH_HASH_SECRET", os.getenv("OTP_HASH_SECRET", "")),
            database_path=database_path,
            jwt_ttl_seconds=int(os.getenv("JWT_TTL_SECONDS", "900")),
            cors_origins=tuple(
                origin.strip().rstrip("/")
                for origin in cors_origins.split(",")
                if origin.strip()
            ),
            media_storage_path=media_storage_path,
            firebase_service_account_json=os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip(),
            firebase_service_account_file=os.getenv("FIREBASE_SERVICE_ACCOUNT_FILE", "").strip(),
            brevo_api_key=os.getenv("BREVO_API_KEY", "").strip(),
            mail_from_email=os.getenv("MAIL_FROM_EMAIL", "").strip().lower(),
            mail_from_name=" ".join(os.getenv("MAIL_FROM_NAME", "KSHITIJ").split())[:80] or "KSHITIJ",
            s3_endpoint_url=os.getenv("S3_ENDPOINT_URL", "").strip(),
            s3_bucket=os.getenv("S3_BUCKET", "").strip(),
            s3_access_key_id=os.getenv("S3_ACCESS_KEY_ID", "").strip(),
            s3_secret_access_key=os.getenv("S3_SECRET_ACCESS_KEY", "").strip(),
            s3_region=os.getenv("S3_REGION", "auto").strip() or "auto",
            s3_prefix=os.getenv("S3_PREFIX", "media").strip().strip("/"),
        )

    def validate(self) -> None:
        if self.environment not in {"development", "test", "production"}:
            raise RuntimeError("APP_ENV must be development, test, or production")
        if len(self.jwt_secret) < 32 or len(self.auth_hash_secret) < 32:
            raise RuntimeError("JWT_SECRET and AUTH_HASH_SECRET must each be at least 32 characters")
        if self.jwt_secret.startswith("replace-with-") or self.auth_hash_secret.startswith("replace-with-"):
            raise RuntimeError("Replace the example secrets before starting the API")
        if hmac.compare_digest(self.jwt_secret, self.auth_hash_secret):
            raise RuntimeError("JWT_SECRET and AUTH_HASH_SECRET must be different")
        if not self.cors_origins or "*" in self.cors_origins:
            raise RuntimeError("CORS_ORIGINS must contain explicit trusted origins")
        if not 300 <= self.jwt_ttl_seconds <= 3600:
            raise RuntimeError("JWT_TTL_SECONDS must be between 300 and 3600")
        if self.s3_bucket and (not self.s3_access_key_id or not self.s3_secret_access_key):
            raise RuntimeError("S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required when S3_BUCKET is set")
class RegisterRequest(BaseModel):
    email: str = Field(max_length=254)
    full_name: str = Field(min_length=2, max_length=150)
    password: str = Field(min_length=12, max_length=128)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not EMAIL_PATTERN.fullmatch(normalized):
            raise ValueError("Enter a valid Gmail address")
        return normalized

    @field_validator("full_name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if len(normalized) < 2:
            raise ValueError("Enter your full name")
        return normalized


class LoginRequest(BaseModel):
    username: str = Field(min_length=3, max_length=30)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not USERNAME_PATTERN.fullmatch(normalized):
            raise ValueError("Enter a valid username")
        return normalized

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter your password")
        return value


class AccountActionRequest(BaseModel):
    password: str = Field(min_length=1, max_length=128)


class PasswordResetRequest(BaseModel):
    email: str = Field(max_length=254)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not EMAIL_PATTERN.fullmatch(normalized):
            raise ValueError("Enter a valid Gmail address")
        return normalized


class PasswordResetConfirm(BaseModel):
    token: str = Field(min_length=32, max_length=128)
    new_password: str = Field(min_length=12, max_length=128)

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Choose a non-empty password")
        return value


class PrivacyUpdate(BaseModel):
    is_private: bool


class MessageCreate(BaseModel):
    recipient_id: int = Field(gt=0)
    body: str = Field(min_length=1, max_length=MAX_MESSAGE_LENGTH)
    reply_to_id: int | None = Field(default=None, gt=0)

    @field_validator("body")
    @classmethod
    def validate_body(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Message cannot be empty")
        return normalized


class MessageUpdateRequest(BaseModel):
    body: str = Field(min_length=1, max_length=MAX_MESSAGE_LENGTH)

    @field_validator("body")
    @classmethod
    def validate_body(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Message cannot be empty")
        return normalized


class MessageReactionRequest(BaseModel):
    emoji: str = Field(min_length=1, max_length=12)

    @field_validator("emoji")
    @classmethod
    def validate_emoji(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Emoji cannot be empty")
        return normalized


class MessagesReadRequest(BaseModel):
    with_user_id: int = Field(gt=0)


class PushTokenRequest(BaseModel):
    token: str = Field(min_length=20, max_length=4096)

    @field_validator("token")
    @classmethod
    def normalize_token(cls, value: str) -> str:
        normalized = value.strip()
        if len(normalized) < 20:
            raise ValueError("Invalid push token")
        return normalized


class ProfileUpdate(BaseModel):
    username: str | None = Field(default=None, min_length=3, max_length=30)
    full_name: str | None = Field(default=None, min_length=2, max_length=150)
    bio: str | None = Field(default=None, max_length=500)
    website: str | None = Field(default=None, max_length=255)

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip().lower()
        if not USERNAME_PATTERN.fullmatch(normalized):
            raise ValueError("Enter a valid username")
        return normalized

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = " ".join(value.split())
        if len(normalized) < 2:
            raise ValueError("Enter your full name")
        return normalized

    @field_validator("website")
    @classmethod
    def validate_website(cls, value: str | None) -> str | None:
        normalized = value.strip() if value is not None else None
        if normalized and not re.fullmatch(r"https?://\S+", normalized, flags=re.IGNORECASE):
            raise ValueError("Website must start with http:// or https://")
        return normalized


class CommentCreate(BaseModel):
    body: str = Field(min_length=1, max_length=1000)
    parent_id: int | None = Field(default=None, gt=0)

    @field_validator("body")
    @classmethod
    def validate_body(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Comment cannot be empty")
        return normalized


class PostCaptionUpdate(BaseModel):
    caption: str = Field(default="", max_length=2200)


class NoteUpsertRequest(BaseModel):
    body: str = Field(min_length=1, max_length=60)
    emoji: str = Field(default="", max_length=8)

    @field_validator("body")
    @classmethod
    def validate_note_body(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("Note cannot be empty")
        return normalized


class ReportCreateRequest(BaseModel):
    target_type: str = Field(max_length=20)
    target_id: int = Field(gt=0)
    reason: str = Field(min_length=2, max_length=80)
    details: str = Field(default="", max_length=500)

    @field_validator("target_type")
    @classmethod
    def validate_target_type(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized not in {"post", "reel", "story", "comment", "user"}:
            raise ValueError("Invalid report target")
        return normalized


class ReportResolveRequest(BaseModel):
    status: str = Field(max_length=20)
    remove_content: bool = False

    @field_validator("status")
    @classmethod
    def validate_status(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized not in {"resolved", "dismissed"}:
            raise ValueError("Status must be resolved or dismissed")
        return normalized


class AdminVerifyRequest(BaseModel):
    is_verified: bool


class _PostgresConnection:
    def __init__(self, database_url: str):
        self._connection = psycopg.connect(
            database_url,
            autocommit=True,
            connect_timeout=10,
            row_factory=dict_row,
        )

    def execute(self, statement: str, parameters: tuple = ()):
        if statement.strip().upper() == "BEGIN IMMEDIATE":
            self._connection.execute("BEGIN")
            return self._connection.execute("SELECT pg_advisory_xact_lock(741239865)")
        try:
            return self._connection.execute(_postgres_statement(statement), parameters)
        except psycopg.IntegrityError as error:
            raise sqlite3.IntegrityError(str(error)) from error
        except psycopg.Error as error:
            raise sqlite3.Error(str(error)) from error

    def executescript(self, script: str) -> None:
        for statement in script.split(";"):
            if statement.strip():
                self.execute(statement)

    def commit(self) -> None:
        self._connection.commit()

    def rollback(self) -> None:
        self._connection.rollback()

    def close(self) -> None:
        self._connection.close()


def _postgres_statement(statement: str) -> str:
    query = statement.strip().rstrip(";")
    if re.match(r"INSERT\s+OR\s+IGNORE\s+INTO\b", query, flags=re.IGNORECASE):
        query = re.sub(
            r"INSERT\s+OR\s+IGNORE\s+INTO\b",
            "INSERT INTO",
            query,
            count=1,
            flags=re.IGNORECASE,
        )
        query += " ON CONFLICT DO NOTHING"
    elif re.match(r"INSERT\s+OR\s+REPLACE\s+INTO\s+revoked_sessions\b", query, flags=re.IGNORECASE):
        query = re.sub(
            r"INSERT\s+OR\s+REPLACE\s+INTO\s+revoked_sessions",
            "INSERT INTO revoked_sessions",
            query,
            count=1,
            flags=re.IGNORECASE,
        )
        query += (
            " ON CONFLICT (session_hash) DO UPDATE "
            "SET expires_at = EXCLUDED.expires_at"
        )
    query = re.sub(
        r"\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b",
        "SERIAL PRIMARY KEY",
        query,
        flags=re.IGNORECASE,
    )
    return query.replace("?", "%s")


def _connect(database_path: str):
    if database_path.startswith(("postgres://", "postgresql://")):
        database_url = database_path.replace("postgres://", "postgresql://", 1)
        return _PostgresConnection(database_url)
    connection = sqlite3.connect(database_path, timeout=10, isolation_level=None)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 10000")
    return connection


@contextmanager
def _database_connection(database_path: str):
    connection = _connect(database_path)
    try:
        yield connection
    finally:
        connection.close()


def _initialize_database(database_path: str) -> None:
    is_postgres = database_path.startswith(("postgres://", "postgresql://"))
    if not is_postgres:
        Path(database_path).parent.mkdir(parents=True, exist_ok=True)
    with _database_connection(database_path) as connection:
        if not is_postgres:
            connection.execute("PRAGMA journal_mode = WAL")
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL UNIQUE,
                full_name TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'student',
                created_at INTEGER NOT NULL,
                username TEXT,
                password_hash TEXT,
                deactivated_at INTEGER,
                deletion_requested_at INTEGER,
                session_version INTEGER NOT NULL DEFAULT 0,
                is_private INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS otp_challenges (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL,
                otp_hash TEXT NOT NULL,
                flow TEXT NOT NULL CHECK (flow IN ('login', 'register')),
                full_name TEXT,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                consumed INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_otp_email_created
                ON otp_challenges(email, created_at DESC);
            CREATE TABLE IF NOT EXISTS otp_request_state (
                email_key TEXT PRIMARY KEY,
                last_requested_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS rate_limits (
                bucket_key TEXT PRIMARY KEY,
                window_started_at INTEGER NOT NULL,
                request_count INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS password_reset_tokens (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                token_hash TEXT NOT NULL UNIQUE,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                used_at INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_password_reset_user_created
                ON password_reset_tokens(user_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS revoked_sessions (
                session_hash TEXT PRIMARY KEY,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS media_assets (
                id TEXT PRIMARY KEY,
                owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                storage_name TEXT NOT NULL UNIQUE,
                content_type TEXT NOT NULL,
                byte_size INTEGER NOT NULL CHECK (byte_size > 0),
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_media_owner_created
                ON media_assets(owner_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS posts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                media_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
                kind TEXT NOT NULL CHECK (kind IN ('post', 'reel')),
                caption TEXT NOT NULL DEFAULT '' CHECK (length(caption) <= 2200),
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_posts_kind_created
                ON posts(kind, created_at DESC, id DESC);
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
                media_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
                created_at INTEGER NOT NULL,
                CHECK (sender_id <> recipient_id),
                CHECK (length(body) > 0 OR media_id IS NOT NULL)
            );
            CREATE INDEX IF NOT EXISTS idx_messages_pair_id
                ON messages(sender_id, recipient_id, id DESC);
            CREATE INDEX IF NOT EXISTS idx_messages_recipient_id
                ON messages(recipient_id, sender_id, id DESC);
            CREATE TABLE IF NOT EXISTS message_hidden_for (
                message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                hidden_at INTEGER NOT NULL,
                PRIMARY KEY (message_id, user_id)
            );
            CREATE TABLE IF NOT EXISTS user_presence (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                last_seen_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS profiles (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                bio TEXT NOT NULL DEFAULT '' CHECK (length(bio) <= 500),
                website TEXT NOT NULL DEFAULT '',
                avatar_media_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS follows (
                follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                followed_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (follower_id, followed_id),
                CHECK (follower_id <> followed_id)
            );
            CREATE INDEX IF NOT EXISTS idx_follows_followed_created
                ON follows(followed_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS user_blocks (
                blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (blocker_id, blocked_id),
                CHECK (blocker_id <> blocked_id)
            );
            CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked
                ON user_blocks(blocked_id, blocker_id);
            CREATE TABLE IF NOT EXISTS post_likes (
                post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (post_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_post_likes_user_created
                ON post_likes(user_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS post_saves (
                post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (post_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_post_saves_user_created
                ON post_saves(user_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS post_views (
                post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (post_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_post_views_post
                ON post_views(post_id);
            CREATE TABLE IF NOT EXISTS post_reposts (
                post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (post_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_post_reposts_user_created
                ON post_reposts(user_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS story_views (
                story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
                viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                viewed_at INTEGER NOT NULL,
                PRIMARY KEY (story_id, viewer_id)
            );
            CREATE INDEX IF NOT EXISTS idx_story_views_story
                ON story_views(story_id, viewed_at DESC);
            CREATE TABLE IF NOT EXISTS message_reactions (
                message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                emoji TEXT NOT NULL CHECK (length(emoji) BETWEEN 1 AND 12),
                created_at INTEGER NOT NULL,
                PRIMARY KEY (message_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_message_reactions_msg
                ON message_reactions(message_id);
            CREATE TABLE IF NOT EXISTS post_media (
                post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
                media_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
                position INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (post_id, media_id)
            );
            CREATE INDEX IF NOT EXISTS idx_post_media_post
                ON post_media(post_id, position ASC);
            CREATE TABLE IF NOT EXISTS hidden_posts (
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
                hidden_at INTEGER NOT NULL,
                PRIMARY KEY (user_id, post_id)
            );
            CREATE TABLE IF NOT EXISTS user_favorites (
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                favorite_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (user_id, favorite_user_id),
                CHECK (user_id <> favorite_user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_user_favorites_user
                ON user_favorites(user_id);
            CREATE TABLE IF NOT EXISTS comments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
                author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_comments_post_id
                ON comments(post_id, id DESC);
            CREATE TABLE IF NOT EXISTS comment_likes (
                comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (comment_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_comment_likes_user
                ON comment_likes(user_id);
            CREATE TABLE IF NOT EXISTS user_notes (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 60),
                emoji TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_user_notes_expires
                ON user_notes(expires_at);
            CREATE TABLE IF NOT EXISTS content_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                target_type TEXT NOT NULL CHECK (target_type IN ('post', 'reel', 'story', 'comment', 'user')),
                target_id INTEGER NOT NULL,
                reason TEXT NOT NULL CHECK (length(reason) BETWEEN 2 AND 80),
                details TEXT NOT NULL DEFAULT '' CHECK (length(details) <= 500),
                status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
                created_at INTEGER NOT NULL,
                resolved_at INTEGER,
                resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS idx_content_reports_status_created
                ON content_reports(status, created_at DESC);
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                kind TEXT NOT NULL CHECK (kind IN ('follow', 'like', 'comment', 'message')),
                post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                read_at INTEGER,
                CHECK (recipient_id <> actor_id)
            );
            CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
                ON notifications(recipient_id, created_at DESC, id DESC);
            CREATE TABLE IF NOT EXISTS push_tokens (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_push_tokens_user
                ON push_tokens(user_id);
            CREATE TABLE IF NOT EXISTS stories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                media_id TEXT NOT NULL UNIQUE REFERENCES media_assets(id) ON DELETE CASCADE,
                caption TEXT NOT NULL DEFAULT '' CHECK (length(caption) <= 500),
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL CHECK (expires_at > created_at)
            );
            CREATE INDEX IF NOT EXISTS idx_stories_author_expiry
                ON stories(author_id, expires_at DESC);
            CREATE INDEX IF NOT EXISTS idx_stories_expiry
                ON stories(expires_at);
            CREATE TABLE IF NOT EXISTS story_likes (
                story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (story_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_story_likes_user_created
                ON story_likes(user_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS story_comments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
                author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_story_comments_story_id
                ON story_comments(story_id, id DESC);
            """
        )
        notification_schema = None
        if not is_postgres:
            notification_schema = connection.execute(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notifications'"
            ).fetchone()
        if notification_schema is not None and "'message'" not in notification_schema["sql"]:
            connection.execute("ALTER TABLE notifications RENAME TO notifications_legacy")
            connection.execute(
                """
                CREATE TABLE notifications (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    kind TEXT NOT NULL CHECK (kind IN ('follow', 'like', 'comment', 'message')),
                    post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,
                    created_at INTEGER NOT NULL,
                    read_at INTEGER,
                    CHECK (recipient_id <> actor_id)
                )
                """
            )
            connection.execute(
                """
                INSERT INTO notifications(id, recipient_id, actor_id, kind, post_id, created_at, read_at)
                SELECT id, recipient_id, actor_id, kind, post_id, created_at, read_at
                FROM notifications_legacy
                """
            )
            connection.execute("DROP TABLE notifications_legacy")
        connection.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
            ON notifications(recipient_id, created_at DESC, id DESC)
            """
        )
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS follow_requests (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                notification_id INTEGER NOT NULL UNIQUE REFERENCES notifications(id) ON DELETE CASCADE,
                status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
                created_at INTEGER NOT NULL,
                CHECK (requester_id <> target_id)
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_follow_requests_pending_pair
                ON follow_requests(requester_id, target_id) WHERE status = 'pending';
            CREATE INDEX IF NOT EXISTS idx_follow_requests_target_status
                ON follow_requests(target_id, status, id DESC);
            """
        )
        if not is_postgres:
            message_columns = {
                row["name"] for row in connection.execute("PRAGMA table_info(messages)").fetchall()
            }
        else:
            message_columns = {"media_id"}
        if "media_id" not in message_columns:
            connection.execute("ALTER TABLE messages RENAME TO messages_legacy")
            connection.execute(
                """
                CREATE TABLE messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
                    media_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
                    created_at INTEGER NOT NULL,
                    CHECK (sender_id <> recipient_id),
                    CHECK (length(body) > 0 OR media_id IS NOT NULL)
                )
                """
            )
            connection.execute(
                """
                INSERT INTO messages(id, sender_id, recipient_id, body, created_at)
                SELECT id, sender_id, recipient_id, body, created_at FROM messages_legacy
                """
            )
            connection.execute("DROP TABLE messages_legacy")
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_messages_pair_id ON messages(sender_id, recipient_id, id DESC)"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_messages_recipient_id ON messages(recipient_id, sender_id, id DESC)"
        )
        if not is_postgres:
            user_columns = {
                row["name"] for row in connection.execute("PRAGMA table_info(users)").fetchall()
            }
        else:
            user_columns = {"username", "password_hash"}
        if "username" not in user_columns:
            connection.execute("ALTER TABLE users ADD COLUMN username TEXT")
        if "password_hash" not in user_columns:
            connection.execute("ALTER TABLE users ADD COLUMN password_hash TEXT")
        if is_postgres:
            connection.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS deactivated_at INTEGER")
            connection.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_requested_at INTEGER")
            connection.execute(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0"
            )
            connection.execute(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_private INTEGER NOT NULL DEFAULT 0"
            )
            connection.execute(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified INTEGER NOT NULL DEFAULT 0"
            )
        else:
            if "deactivated_at" not in user_columns:
                connection.execute("ALTER TABLE users ADD COLUMN deactivated_at INTEGER")
            if "deletion_requested_at" not in user_columns:
                connection.execute("ALTER TABLE users ADD COLUMN deletion_requested_at INTEGER")
            if "session_version" not in user_columns:
                connection.execute(
                    "ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0"
                )
            if "is_private" not in user_columns:
                connection.execute(
                    "ALTER TABLE users ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0"
                )
            if "is_verified" not in user_columns:
                connection.execute(
                    "ALTER TABLE users ADD COLUMN is_verified INTEGER NOT NULL DEFAULT 0"
                )
        if is_postgres:
            connection.execute("ALTER TABLE posts ADD COLUMN IF NOT EXISTS archived_at INTEGER")
            connection.execute("ALTER TABLE posts ADD COLUMN IF NOT EXISTS pinned_at INTEGER")
            connection.execute("ALTER TABLE posts ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT ''")
            connection.execute("ALTER TABLE posts ADD COLUMN IF NOT EXISTS music_title TEXT NOT NULL DEFAULT ''")
            connection.execute("ALTER TABLE posts ADD COLUMN IF NOT EXISTS tagged_users TEXT NOT NULL DEFAULT ''")
            connection.execute("ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_id INTEGER")
            connection.execute("ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id INTEGER")
            connection.execute("ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at INTEGER")
            connection.execute("ALTER TABLE messages ADD COLUMN IF NOT EXISTS read_at INTEGER")
        else:
            post_cols = {row["name"] for row in connection.execute("PRAGMA table_info(posts)").fetchall()}
            if "archived_at" not in post_cols:
                connection.execute("ALTER TABLE posts ADD COLUMN archived_at INTEGER")
            if "pinned_at" not in post_cols:
                connection.execute("ALTER TABLE posts ADD COLUMN pinned_at INTEGER")
            if "location" not in post_cols:
                connection.execute("ALTER TABLE posts ADD COLUMN location TEXT NOT NULL DEFAULT ''")
            if "music_title" not in post_cols:
                connection.execute("ALTER TABLE posts ADD COLUMN music_title TEXT NOT NULL DEFAULT ''")
            if "tagged_users" not in post_cols:
                connection.execute("ALTER TABLE posts ADD COLUMN tagged_users TEXT NOT NULL DEFAULT ''")
            comment_cols = {row["name"] for row in connection.execute("PRAGMA table_info(comments)").fetchall()}
            if "parent_id" not in comment_cols:
                connection.execute("ALTER TABLE comments ADD COLUMN parent_id INTEGER")
            msg_cols = {row["name"] for row in connection.execute("PRAGMA table_info(messages)").fetchall()}
            if "reply_to_id" not in msg_cols:
                connection.execute("ALTER TABLE messages ADD COLUMN reply_to_id INTEGER")
            if "edited_at" not in msg_cols:
                connection.execute("ALTER TABLE messages ADD COLUMN edited_at INTEGER")
            if "read_at" not in msg_cols:
                connection.execute("ALTER TABLE messages ADD COLUMN read_at INTEGER")
        connection.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower
            ON users(lower(username)) WHERE username IS NOT NULL
            """
        )
        connection.execute("BEGIN IMMEDIATE")
        legacy_users = connection.execute(
            "SELECT id, full_name, email FROM users WHERE username IS NULL ORDER BY id"
        ).fetchall()
        for user in legacy_users:
            username = _available_username(connection, user["full_name"] or user["email"].split("@", 1)[0])
            connection.execute("UPDATE users SET username = ? WHERE id = ?", (username, user["id"]))
        connection.execute(
            "INSERT OR IGNORE INTO profiles(user_id, updated_at) SELECT id, created_at FROM users"
        )
        connection.commit()


def _available_username(connection: sqlite3.Connection, full_name: str) -> str:
    base = full_name.strip().lower().replace(" ", ".")
    base = re.sub(r"[^a-z0-9._]", "", base)
    base = re.sub(r"[._]{2,}", ".", base).strip("._") or "user"
    base = base[:30].rstrip("._") or "user"
    if len(base) < 3:
        base = f"{base}user"[:30]

    for suffix in range(0, 1_000_000):
        ending = "" if suffix == 0 else f"_{suffix}"
        candidate = f"{base[:30 - len(ending)]}{ending}"
        exists = connection.execute(
            "SELECT 1 FROM users WHERE lower(username) = lower(?)", (candidate,)
        ).fetchone()
        if exists is None:
            return candidate
    raise RuntimeError("Unable to allocate a unique username")





def _media_root(settings: Settings) -> Path:
    if settings.media_storage_path:
        return Path(settings.media_storage_path).resolve()
    return (Path(settings.database_path).resolve().parent / "media").resolve()


def _s3_enabled(settings: Settings) -> bool:
    return bool(settings.s3_bucket)


def _s3_object_key(settings: Settings, storage_name: str) -> str:
    prefix = settings.s3_prefix.strip("/")
    return f"{prefix}/{storage_name}" if prefix else storage_name


@lru_cache(maxsize=4)
def _cached_s3_client(
    endpoint_url: str,
    region_name: str,
    access_key_id: str,
    secret_access_key: str,
):
    import boto3
    from botocore.config import Config

    return boto3.client(
        "s3",
        endpoint_url=endpoint_url or None,
        region_name=region_name or "auto",
        aws_access_key_id=access_key_id,
        aws_secret_access_key=secret_access_key,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"} if endpoint_url else {}),
    )


def _s3_client(settings: Settings):
    return _cached_s3_client(
        settings.s3_endpoint_url,
        settings.s3_region,
        settings.s3_access_key_id,
        settings.s3_secret_access_key,
    )


def _delete_stored_media(settings: Settings, storage_name: str) -> None:
    if _s3_enabled(settings):
        try:
            _s3_client(settings).delete_object(
                Bucket=settings.s3_bucket,
                Key=_s3_object_key(settings, storage_name),
            )
        except Exception:
            LOGGER.warning("Could not delete media object from S3: %s", storage_name, exc_info=True)
    (_media_root(settings) / storage_name).unlink(missing_ok=True)


def _parse_byte_range(range_header: str, total_size: int) -> tuple[int, int] | None:
    if total_size <= 0:
        return None
    header = range_header.strip()
    if not header.lower().startswith("bytes="):
        return None
    spec = header[6:].strip()
    if "," in spec or "-" not in spec:
        return None
    start_str, end_str = spec.split("-", 1)
    start_str = start_str.strip()
    end_str = end_str.strip()
    try:
        if start_str == "":
            suffix_length = int(end_str)
            if suffix_length <= 0:
                return None
            start = max(0, total_size - suffix_length)
            return start, total_size - 1
        start = int(start_str)
        if start < 0 or start >= total_size:
            return None
        if end_str == "":
            return start, total_size - 1
        end = int(end_str)
        if end < start:
            return None
        return start, min(end, total_size - 1)
    except ValueError:
        return None


def _iter_file_range(path: Path, start: int, end: int, chunk_size: int = 256 * 1024):
    remaining = end - start + 1
    with path.open("rb") as handle:
        handle.seek(start)
        while remaining > 0:
            chunk = handle.read(min(chunk_size, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def _iter_s3_body(body, chunk_size: int = 512 * 1024):
    try:
        for chunk in body.iter_chunks(chunk_size=chunk_size):
            if chunk:
                yield chunk
    finally:
        body.close()


def _detected_media_type(prefix: bytes) -> str | None:
    if prefix.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if prefix.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(prefix) >= 12 and prefix[:4] == b"RIFF" and prefix[8:12] == b"WEBP":
        return "image/webp"
    if len(prefix) >= 12 and prefix[4:8] == b"ftyp":
        return "video/mp4"
    if prefix.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    return None


def _sanitize_image(path: Path, content_type: str) -> int:
    expected_formats = {
        "image/jpeg": "JPEG",
        "image/png": "PNG",
        "image/webp": "WEBP",
    }
    sanitized_path = path.with_suffix(".clean")
    try:
        with Image.open(path) as image:
            if image.format != expected_formats[content_type]:
                raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Invalid image format")
            if image.width * image.height > 25_000_000:
                raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Image dimensions are too large")
            image.load()
            clean_image = ImageOps.exif_transpose(image)
            if content_type == "image/jpeg" and clean_image.mode not in {"L", "RGB"}:
                clean_image = clean_image.convert("RGB")
            clean_image.save(sanitized_path, format=expected_formats[content_type])
        size = sanitized_path.stat().st_size
        if size > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Processed image is too large")
        os.replace(sanitized_path, path)
        return size
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Invalid image file") from exc
    finally:
        sanitized_path.unlink(missing_ok=True)


async def _store_media(upload: UploadFile, settings: Settings) -> tuple[str, str, int, Path]:
    content_type = (upload.content_type or "").split(";", 1)[0].strip().lower()
    extension = MEDIA_TYPES.get(content_type)
    if extension is None:
        raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Unsupported media type")

    is_video = content_type.startswith("video/")
    max_bytes = MAX_VIDEO_BYTES if is_video else MAX_IMAGE_BYTES
    media_id = secrets.token_urlsafe(24)
    root = _media_root(settings)
    root.mkdir(parents=True, exist_ok=True)
    storage_name = f"{media_id}{extension}"
    temporary_path = root / f".{media_id}.part"
    final_path = root / storage_name
    total_bytes = 0
    prefix = bytearray()

    try:
        with temporary_path.open("xb") as output:
            while chunk := await upload.read(64 * 1024):
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Media file is too large")
                if len(prefix) < 16:
                    prefix.extend(chunk[: 16 - len(prefix)])
                output.write(chunk)

        if total_bytes == 0:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Media file is empty")
        if _detected_media_type(bytes(prefix)) != content_type:
            raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Media content does not match its type")
        if content_type.startswith("image/"):
            total_bytes = _sanitize_image(temporary_path, content_type)

        if _s3_enabled(settings):
            await asyncio.to_thread(
                _s3_client(settings).upload_file,
                str(temporary_path),
                settings.s3_bucket,
                _s3_object_key(settings, storage_name),
                ExtraArgs={"ContentType": content_type},
            )
            temporary_path.unlink(missing_ok=True)
        else:
            os.replace(temporary_path, final_path)
        return media_id, storage_name, total_bytes, final_path
    finally:
        temporary_path.unlink(missing_ok=True)


def _b64url(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def _sign_session(
    email: str,
    settings: Settings,
    now: int | None = None,
    session_version: int = 0,
) -> str:
    issued_at = int(time.time()) if now is None else now
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = _b64url(
        json.dumps(
            {
                "sub": email,
                "sv": session_version,
                "iat": issued_at,
                "exp": issued_at + settings.jwt_ttl_seconds,
                "iss": "kshitij",
                "aud": "kshitij-web",
            },
            separators=(",", ":"),
        ).encode()
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    signature = hmac.new(settings.jwt_secret.encode(), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64url(signature)}"


def _verify_session(token: str, settings: Settings) -> dict[str, Any] | None:
    try:
        header_part, payload_part, signature_part = token.split(".")
        signing_input = f"{header_part}.{payload_part}".encode("ascii")
        expected = _b64url(hmac.new(settings.jwt_secret.encode(), signing_input, hashlib.sha256).digest())
        if not hmac.compare_digest(signature_part, expected):
            return None

        header = json.loads(base64.urlsafe_b64decode(header_part + "=" * (-len(header_part) % 4)))
        claims = json.loads(base64.urlsafe_b64decode(payload_part + "=" * (-len(payload_part) % 4)))
        now = int(time.time())
        if (
            header.get("alg") != "HS256"
            or header.get("typ") != "JWT"
            or claims.get("iss") != "kshitij"
            or claims.get("aud") != "kshitij-web"
            or not isinstance(claims.get("exp"), int)
            or claims["exp"] <= now
            or not isinstance(claims.get("sub"), str)
            or type(claims.get("sv", 0)) is not int
            or claims.get("sv", 0) < 0
        ):
            return None
        return claims
    except (ValueError, TypeError, KeyError, json.JSONDecodeError):
        return None


def _keyed_hash(secret: str, value: str) -> str:
    return hmac.new(secret.encode(), value.encode(), hashlib.sha256).hexdigest()


def _allow_rate(
    connection: sqlite3.Connection,
    secret: str,
    scope: str,
    identity: str,
    now: int,
    limit: int,
    window_seconds: int,
) -> bool:
    key = _keyed_hash(secret, f"{scope}:{identity}")
    row = connection.execute(
        "SELECT window_started_at, request_count FROM rate_limits WHERE bucket_key = ?", (key,)
    ).fetchone()
    if row is None or now - row["window_started_at"] >= window_seconds:
        connection.execute(
            """
            INSERT INTO rate_limits(bucket_key, window_started_at, request_count)
            VALUES (?, ?, 1)
            ON CONFLICT(bucket_key) DO UPDATE SET
                window_started_at = excluded.window_started_at,
                request_count = 1
            """,
            (key, now),
        )
        return True
    if row["request_count"] >= limit:
        return False
    connection.execute(
        "UPDATE rate_limits SET request_count = request_count + 1 WHERE bucket_key = ?", (key,)
    )
    return True


def _is_blocked(connection: sqlite3.Connection, first_user_id: int, second_user_id: int) -> bool:
    if first_user_id == second_user_id:
        return False
    return connection.execute(
        """
        SELECT 1 FROM user_blocks
        WHERE (blocker_id = ? AND blocked_id = ?)
           OR (blocker_id = ? AND blocked_id = ?)
        LIMIT 1
        """,
        (first_user_id, second_user_id, second_user_id, first_user_id),
    ).fetchone() is not None


def _require_visible_profile(
    connection: sqlite3.Connection,
    profile_user_id: int,
    viewer_id: int,
) -> sqlite3.Row:
    row = connection.execute(
        """
        SELECT id, is_private FROM users
        WHERE id = ? AND deactivated_at IS NULL AND deletion_requested_at IS NULL
        """,
        (profile_user_id,),
    ).fetchone()
    if row is None or _is_blocked(connection, profile_user_id, viewer_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
    return row


def _can_view_profile_content(
    connection: sqlite3.Connection,
    profile_user_id: int,
    viewer_id: int,
) -> bool:
    profile = _require_visible_profile(connection, profile_user_id, viewer_id)
    if profile_user_id == viewer_id or not profile["is_private"]:
        return True
    return connection.execute(
        "SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?",
        (viewer_id, profile_user_id),
    ).fetchone() is not None


def _require_profile_content(
    connection: sqlite3.Connection,
    profile_user_id: int,
    viewer_id: int,
) -> None:
    if not _can_view_profile_content(connection, profile_user_id, viewer_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Content not found")


def _profile_data(connection: sqlite3.Connection, profile_user_id: int, viewer_id: int) -> dict:
    profile = _require_visible_profile(connection, profile_user_id, viewer_id)
    row = connection.execute(
        """
        SELECT u.id, u.username, u.full_name, u.is_private, u.is_verified, p.bio, p.website, p.avatar_media_id,
               (SELECT COUNT(*) FROM posts p JOIN users author ON author.id = p.author_id
                WHERE p.author_id = u.id
                  AND author.deactivated_at IS NULL AND author.deletion_requested_at IS NULL) AS post_count,
               (SELECT COUNT(*) FROM follows f JOIN users follower ON follower.id = f.follower_id
                WHERE f.followed_id = u.id
                  AND follower.deactivated_at IS NULL AND follower.deletion_requested_at IS NULL
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = follower.id AND b.blocked_id = u.id)
                         OR (b.blocker_id = u.id AND b.blocked_id = follower.id)
                  )) AS follower_count,
               (SELECT COUNT(*) FROM follows f JOIN users followed ON followed.id = f.followed_id
                WHERE f.follower_id = u.id
                  AND followed.deactivated_at IS NULL AND followed.deletion_requested_at IS NULL
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = followed.id AND b.blocked_id = u.id)
                         OR (b.blocker_id = u.id AND b.blocked_id = followed.id)
                  )) AS following_count,
               EXISTS(
                   SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = u.id
               ) AS is_following,
               EXISTS(
                   SELECT 1 FROM follow_requests
                   WHERE requester_id = ? AND target_id = u.id AND status = 'pending'
               ) AS follow_requested
        FROM users u
        LEFT JOIN profiles p ON p.user_id = u.id
        WHERE u.id = ?
        """,
        (viewer_id, viewer_id, profile_user_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
    result = dict(row)
    result["avatar_url"] = f"/api/media/{result.pop('avatar_media_id')}" if result.get("avatar_media_id") else None
    result["is_private"] = bool(result["is_private"])
    result["is_verified"] = bool(result.get("is_verified", 0))
    result["can_view_content"] = _can_view_profile_content(connection, profile_user_id, viewer_id)
    result["is_following"] = bool(result["is_following"])
    result["follow_requested"] = bool(result["follow_requested"])
    return result


def _user_summary(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "username": row["username"],
        "full_name": row["full_name"],
        "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
        "is_following": bool(row["is_following"]) if "is_following" in row.keys() else False,
        "follow_requested": bool(row["follow_requested"]) if "follow_requested" in row.keys() else False,
    }


def _create_notification(
    connection: sqlite3.Connection,
    recipient_id: int,
    actor_id: int,
    kind: str,
    created_at: int,
    post_id: int | None = None,
) -> bool:
    if recipient_id != actor_id:
        result = connection.execute(
            """
            INSERT INTO notifications(recipient_id, actor_id, kind, post_id, created_at)
            SELECT ?, ?, ?, ?, ?
            WHERE EXISTS(
                SELECT 1 FROM users recipient
                WHERE recipient.id = ?
                  AND recipient.deactivated_at IS NULL
                  AND recipient.deletion_requested_at IS NULL
            )
              AND EXISTS(
                SELECT 1 FROM users actor
                WHERE actor.id = ?
                  AND actor.deactivated_at IS NULL
                  AND actor.deletion_requested_at IS NULL
            )
            AND NOT EXISTS(
              SELECT 1 FROM user_blocks
              WHERE (blocker_id = ? AND blocked_id = ?)
                 OR (blocker_id = ? AND blocked_id = ?)
            )
            """,
            (
              recipient_id,
              actor_id,
              kind,
              post_id,
              created_at,
              recipient_id,
              actor_id,
              recipient_id,
              actor_id,
              actor_id,
              recipient_id,
            ),
        )
        return result.rowcount > 0
    return False


def _load_firebase_service_account(settings: Settings) -> dict[str, Any] | None:
    credential_json = settings.firebase_service_account_json
    if not credential_json and settings.firebase_service_account_file:
        try:
            credential_json = Path(settings.firebase_service_account_file).read_text(encoding="utf-8")
        except OSError:
            LOGGER.exception("Firebase push credentials file could not be read.")
            return None
    if not credential_json:
        return None

    try:
        service_account = json.loads(credential_json)
    except json.JSONDecodeError:
        LOGGER.exception("Firebase push credentials are invalid JSON.")
        return None
    if not isinstance(service_account, dict):
        LOGGER.error("Firebase push credentials must be a JSON object.")
        return None
    return service_account


def _send_password_reset_email(settings: Settings, recipient: str, reset_url: str) -> bool:
    if (
        not settings.brevo_api_key
        or not SENDER_EMAIL_PATTERN.fullmatch(settings.mail_from_email)
    ):
        LOGGER.error("Password reset email is not configured with a valid Brevo sender.")
        return False

    payload = {
        "sender": {"name": settings.mail_from_name, "email": settings.mail_from_email},
        "to": [{"email": recipient}],
        "subject": "Reset your KSHITIJ password",
        "textContent": (
            "We received a request to reset your KSHITIJ password.\n\n"
            f"Use this one-time link within 30 minutes:\n{reset_url}\n\n"
            "If you did not request this, you can ignore this email."
        ),
    }
    try:
        response = httpx.post(
            "https://api.brevo.com/v3/smtp/email",
            headers={"accept": "application/json", "api-key": settings.brevo_api_key},
            json=payload,
            timeout=15.0,
        )
        response.raise_for_status()
    except httpx.HTTPError as error:
        LOGGER.error("Password reset email delivery failed: %s", error)
        return False
    return True


def _deliver_password_reset_email(
    settings: Settings,
    database_path: str,
    recipient: str,
    reset_url: str,
    token_hash: str,
) -> None:
    if _send_password_reset_email(settings, recipient, reset_url):
        return
    with _database_connection(database_path) as connection:
        connection.execute(
            "DELETE FROM password_reset_tokens WHERE token_hash = ? AND used_at IS NULL",
            (token_hash,),
        )


def _send_push_notification(
    settings: Settings,
    recipient_id: int,
    actor_id: int,
    kind: str,
    post_id: int | None = None,
) -> None:
    service_account = _load_firebase_service_account(settings)
    if service_account is None:
        return

    try:
        from firebase_admin import credentials, get_app, initialize_app, messaging
        from firebase_admin.exceptions import FirebaseError

        with FIREBASE_APP_LOCK:
            try:
                firebase_app = get_app("kshitij")
            except ValueError:
                firebase_app = initialize_app(
                    credentials.Certificate(service_account),
                    name="kshitij",
                )
    except ValueError:
        LOGGER.exception("Firebase push credentials are invalid.")
        return

    try:
        with _database_connection(settings.database_path) as connection:
            tokens = connection.execute(
                """
                SELECT pt.token FROM push_tokens pt
                JOIN users recipient ON recipient.id = pt.user_id
                WHERE pt.user_id = ?
                  AND recipient.deactivated_at IS NULL
                  AND recipient.deletion_requested_at IS NULL
                """,
                (recipient_id,),
            ).fetchall()
            actor = connection.execute(
                """
                SELECT username, full_name FROM users
                WHERE id = ? AND deactivated_at IS NULL AND deletion_requested_at IS NULL
                """,
                (actor_id,),
            ).fetchone()
            follows_actor = connection.execute(
                "SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?",
                (recipient_id, actor_id),
            ).fetchone() is not None
            blocked = _is_blocked(connection, recipient_id, actor_id)
    except sqlite3.Error:
        LOGGER.exception("Could not load push notification recipients.")
        return

    if not tokens or actor is None or blocked:
        return

    actor_name = actor["full_name"]
    if kind == "message":
        title, body = "New message", f"{actor_name} sent you a message."
    elif kind == "like":
        title, body = "New like", f"{actor_name} liked your post."
    elif kind == "comment":
        title, body = "New comment", f"{actor_name} commented on your post."
    else:
        title, body = "Follow request", f"{actor_name} requested to follow you."

    if kind == "message" and follows_actor:
        href = f"/messages?userId={actor_id}"
    elif kind == "like" or kind == "comment":
        href = f"/?post={post_id}"
    else:
        href = f"/profile/{actor['username']}"
    data = {"kind": kind, "actor_id": str(actor_id), "href": href}
    if post_id is not None:
        data["post_id"] = str(post_id)

    for row in tokens:
        try:
            messaging.send(
                messaging.Message(
                    token=row["token"],
                    notification=messaging.Notification(title=title, body=body),
                    data=data,
                    android=messaging.AndroidConfig(
                        priority="high",
                        notification=messaging.AndroidNotification(channel_id="kshitij_activity"),
                    ),
                ),
                app=firebase_app,
            )
        except messaging.UnregisteredError:
            try:
                with _database_connection(settings.database_path) as connection:
                    connection.execute("DELETE FROM push_tokens WHERE token = ?", (row["token"],))
            except sqlite3.Error:
                LOGGER.exception("Could not remove an expired push token.")
        except FirebaseError:
            LOGGER.exception("Could not deliver a Firebase push notification.")


def _cleanup_expired_stories(settings: Settings, now: int) -> None:
    orphaned_media_paths: list[Path] = []
    with _database_connection(settings.database_path) as connection:
        connection.execute("BEGIN IMMEDIATE")
        expired = connection.execute(
            """
            SELECT s.media_id, m.storage_name
            FROM stories s JOIN media_assets m ON m.id = s.media_id
            WHERE s.expires_at <= ?
            """,
            (now,),
        ).fetchall()
        connection.execute("DELETE FROM stories WHERE expires_at <= ?", (now,))
        for item in expired:
            referenced = connection.execute(
                """
                SELECT 1 FROM posts WHERE media_id = ?
                UNION ALL SELECT 1 FROM profiles WHERE avatar_media_id = ?
                UNION ALL SELECT 1 FROM stories WHERE media_id = ?
                LIMIT 1
                """,
                (item["media_id"], item["media_id"], item["media_id"]),
            ).fetchone()
            if referenced is None:
                connection.execute("DELETE FROM media_assets WHERE id = ?", (item["media_id"],))
                orphaned_media_paths.append(item["storage_name"])
        connection.commit()
    for storage_name in orphaned_media_paths:
        _delete_stored_media(settings, storage_name)


def _purge_expired_accounts(settings: Settings, now: int) -> None:
    media_storage_names: list[str] = []
    cutoff = now - ACCOUNT_DELETION_GRACE_SECONDS
    with _database_connection(settings.database_path) as connection:
        connection.execute("BEGIN IMMEDIATE")
        expired_users = connection.execute(
            "SELECT id FROM users WHERE deletion_requested_at IS NOT NULL AND deletion_requested_at <= ?",
            (cutoff,),
        ).fetchall()
        for expired_user in expired_users:
            media_rows = connection.execute(
                "SELECT storage_name FROM media_assets WHERE owner_id = ?",
                (expired_user["id"],),
            ).fetchall()
            for row in media_rows:
                storage_name = row["storage_name"]
                if (
                    not storage_name
                    or storage_name in {".", ".."}
                    or Path(storage_name).name != storage_name
                    or "/" in storage_name
                    or "\\" in storage_name
                ):
                    connection.rollback()
                    raise RuntimeError("Account media path is invalid.")
                media_storage_names.append(storage_name)
            connection.execute("DELETE FROM users WHERE id = ?", (expired_user["id"],))
        connection.commit()
    for storage_name in media_storage_names:
        _delete_stored_media(settings, storage_name)


def create_app(settings: Settings | None = None) -> FastAPI:
    config = settings or Settings.from_env()
    config.validate()
    _initialize_database(config.database_path)
    _media_root(config).mkdir(parents=True, exist_ok=True)
    _purge_expired_accounts(config, int(time.time()))
    app = FastAPI(title="KSHITIJ API", docs_url=None, redoc_url=None)
    app.state.settings = config
    app.state.last_account_purge_at = 0.0
    account_purge_lock = threading.Lock()

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(config.cors_origins),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type"],
    )

    @app.middleware("http")
    async def no_store_auth_responses(request: Request, call_next):
        monotonic_now = time.monotonic()
        if monotonic_now - app.state.last_account_purge_at >= 60:
            with account_purge_lock:
                monotonic_now = time.monotonic()
                if monotonic_now - app.state.last_account_purge_at >= 60:
                    _purge_expired_accounts(config, int(time.time()))
                    app.state.last_account_purge_at = monotonic_now
        response = await call_next(request)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
            response.headers["Pragma"] = "no-cache"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response

    def current_user(request: Request, response: Response) -> dict:
        token = request.cookies.get("kshitij_session")
        claims = _verify_session(token or "", config)
        if not claims:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            revoked = connection.execute(
                "SELECT 1 FROM revoked_sessions WHERE session_hash = ? AND expires_at > ?",
                (_keyed_hash(config.auth_hash_secret, token or ""), now),
            ).fetchone()
            if revoked:
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
            user = connection.execute(
                """
                SELECT id, email, full_name, role, username, deactivated_at,
                       deletion_requested_at, session_version
                FROM users WHERE email = ?
                """,
                (claims["sub"],),
            ).fetchone()
        if (
            user is None
            or user["deactivated_at"] is not None
            or user["deletion_requested_at"] is not None
            or user["session_version"] != claims.get("sv", 0)
        ):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
        if claims["exp"] - now <= config.jwt_ttl_seconds // 2:
            response.set_cookie(
                key="kshitij_session",
                value=_sign_session(user["email"], config, now, user["session_version"]),
                max_age=config.jwt_ttl_seconds,
                httponly=True,
                secure=config.environment == "production",
                samesite="strict",
                path="/api",
            )
        return {
            key: user[key]
            for key in ("id", "email", "full_name", "role", "username")
        }

    @app.get("/api/health")
    def health():
        return {"status": "ok"}

    @app.get("/api/me/privacy")
    def get_privacy_settings(user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            row = connection.execute(
                "SELECT is_private FROM users WHERE id = ?", (user["id"],)
            ).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")
        return {"is_private": bool(row["is_private"])}

    @app.patch("/api/me/privacy")
    def update_privacy_settings(payload: PrivacyUpdate, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                "UPDATE users SET is_private = ? WHERE id = ?",
                (int(payload.is_private), user["id"]),
            )
            if not payload.is_private:
                pending = connection.execute(
                    """
                    SELECT requester_id, notification_id FROM follow_requests
                    WHERE target_id = ? AND status = 'pending'
                    """,
                    (user["id"],),
                ).fetchall()
                for request in pending:
                    connection.execute(
                        "INSERT OR IGNORE INTO follows(follower_id, followed_id, created_at) VALUES (?, ?, ?)",
                        (request["requester_id"], user["id"], now),
                    )
                    connection.execute(
                        "UPDATE follow_requests SET status = 'accepted' WHERE notification_id = ?",
                        (request["notification_id"],),
                    )
                    connection.execute(
                        "UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?",
                        (now, request["notification_id"]),
                    )
            connection.commit()
        return {"is_private": payload.is_private}

    @app.get("/api/me/blocked")
    def list_blocked_users(user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT u.id, u.username, u.full_name, p.avatar_media_id
                FROM user_blocks b
                JOIN users u ON u.id = b.blocked_id
                LEFT JOIN profiles p ON p.user_id = u.id
                WHERE b.blocker_id = ?
                ORDER BY b.created_at DESC
                """,
                (user["id"],),
            ).fetchall()
        return {"users": [_user_summary(row) for row in rows]}

    @app.post("/api/users/{target_user_id}/block")
    def block_user(target_user_id: int, user: dict = Depends(current_user)):
        if target_user_id == user["id"]:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="You cannot block yourself")
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            target = connection.execute(
                """
                SELECT id FROM users
                WHERE id = ? AND deactivated_at IS NULL AND deletion_requested_at IS NULL
                """,
                (target_user_id,),
            ).fetchone()
            if target is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
            connection.execute(
                "INSERT OR IGNORE INTO user_blocks(blocker_id, blocked_id, created_at) VALUES (?, ?, ?)",
                (user["id"], target_user_id, now),
            )
            connection.execute(
                """
                DELETE FROM follows
                WHERE (follower_id = ? AND followed_id = ?)
                   OR (follower_id = ? AND followed_id = ?)
                """,
                (user["id"], target_user_id, target_user_id, user["id"]),
            )
            connection.execute(
                """
                DELETE FROM notifications
                WHERE (recipient_id = ? AND actor_id = ?)
                   OR (recipient_id = ? AND actor_id = ?)
                """,
                (user["id"], target_user_id, target_user_id, user["id"]),
            )
            connection.commit()
        return {"blocked": True}

    @app.delete("/api/users/{target_user_id}/block")
    def unblock_user(target_user_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            result = connection.execute(
                "DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?",
                (user["id"], target_user_id),
            )
        return {"blocked": False, "changed": result.rowcount > 0}

    @app.get("/api/users")
    def list_users(
        q: str = Query(default="", max_length=50),
        limit: int = Query(default=20, ge=1, le=50),
        user: dict = Depends(current_user),
    ):
        search = f"%{q.strip()}%"
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT u.id, u.username, u.full_name, p.bio, p.avatar_media_id,
                       EXISTS(
                           SELECT 1 FROM follows
                           WHERE follower_id = ? AND followed_id = u.id
                       ) AS is_following,
                       EXISTS(
                           SELECT 1 FROM follow_requests
                           WHERE requester_id = ? AND target_id = u.id AND status = 'pending'
                       ) AS follow_requested
                FROM users u
                LEFT JOIN profiles p ON p.user_id = u.id
                WHERE u.id <> ?
                  AND u.deactivated_at IS NULL AND u.deletion_requested_at IS NULL
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
                         OR (b.blocker_id = u.id AND b.blocked_id = ?)
                  )
                  AND (? = '' OR u.full_name LIKE ? OR u.username LIKE ?)
                ORDER BY lower(u.full_name)
                LIMIT ?
                """,
                (
                    user["id"], user["id"], user["id"], user["id"], user["id"],
                    q.strip(), search, search, limit,
                ),
            ).fetchall()
        return {
            "users": [
                {
                    "id": row["id"],
                    "username": row["username"],
                    "full_name": row["full_name"],
                    "bio": row["bio"] or "",
                    "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "is_following": bool(row["is_following"]),
                    "follow_requested": bool(row["follow_requested"]),
                }
                for row in rows
            ]
        }

    @app.get("/api/profiles/{username}")
    def get_profile(username: str, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            target = connection.execute(
                """
                SELECT id FROM users
                WHERE lower(username) = lower(?)
                  AND deactivated_at IS NULL AND deletion_requested_at IS NULL
                """,
                (username,),
            ).fetchone()
            if target is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
            return {"profile": _profile_data(connection, target["id"], user["id"])}

    @app.patch("/api/me/profile")
    def update_profile(payload: ProfileUpdate, user: dict = Depends(current_user)):
        values = payload.model_dump(exclude_unset=True)
        if not values:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="No profile fields supplied")
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            if "username" in values and values["username"] is not None:
                existing = connection.execute(
                    "SELECT 1 FROM users WHERE lower(username) = lower(?) AND id <> ?",
                    (values["username"], user["id"]),
                ).fetchone()
                if existing is not None:
                    connection.rollback()
                    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="That username is already taken")
                try:
                    connection.execute(
                        "UPDATE users SET username = ? WHERE id = ?",
                        (values["username"], user["id"]),
                    )
                except sqlite3.IntegrityError:
                    connection.rollback()
                    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="That username is already taken") from None
            if "full_name" in values and values["full_name"] is not None:
                connection.execute(
                    "UPDATE users SET full_name = ? WHERE id = ?",
                    (values["full_name"], user["id"]),
                )
            if "bio" in values and values["bio"] is not None:
                connection.execute(
                    "UPDATE profiles SET bio = ?, updated_at = ? WHERE user_id = ?",
                    (values["bio"].strip(), now, user["id"]),
                )
            if "website" in values and values["website"] is not None:
                connection.execute(
                    "UPDATE profiles SET website = ?, updated_at = ? WHERE user_id = ?",
                    (values["website"], now, user["id"]),
                )
            connection.commit()
            profile = _profile_data(connection, user["id"], user["id"])
        return {"profile": profile}

    @app.post("/api/me/avatar", status_code=status.HTTP_201_CREATED)
    async def upload_avatar(
        file: UploadFile = File(...),
        user: dict = Depends(current_user),
    ):
        content_type = (file.content_type or "").split(";", 1)[0].strip().lower()
        if content_type not in {"image/jpeg", "image/png", "image/webp"}:
            await file.close()
            raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Profile pictures must be JPEG, PNG, or WebP")
        stored_media: tuple[str, str, int, Path] | None = None
        committed = False
        try:
            stored_media = await _store_media(file, config)
            now = int(time.time())
            with _database_connection(config.database_path) as connection:
                connection.execute("BEGIN IMMEDIATE")
                previous = connection.execute(
                    "SELECT avatar_media_id FROM profiles WHERE user_id = ?", (user["id"],)
                ).fetchone()
                connection.execute(
                    """
                    INSERT INTO media_assets(id, owner_id, storage_name, content_type, byte_size, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (stored_media[0], user["id"], stored_media[1], content_type, stored_media[2], now),
                )
                connection.execute(
                    "UPDATE profiles SET avatar_media_id = ?, updated_at = ? WHERE user_id = ?",
                    (stored_media[0], now, user["id"]),
                )
                if previous and previous["avatar_media_id"]:
                    old_id = previous["avatar_media_id"]
                    connection.execute("DELETE FROM media_assets WHERE id = ?", (old_id,))
                connection.commit()
                committed = True
            return {"avatar_url": f"/api/media/{stored_media[0]}"}
        finally:
            if stored_media and not committed:
                _delete_stored_media(config, stored_media[1])
            await file.close()

    @app.get("/api/profiles/{username}/followers")
    def list_followers(username: str, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            target = connection.execute(
                """
                SELECT id FROM users
                WHERE lower(username) = lower(?)
                  AND deactivated_at IS NULL AND deletion_requested_at IS NULL
                """,
                (username,),
            ).fetchone()
            if target is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
            _require_visible_profile(connection, target["id"], user["id"])
            rows = connection.execute(
                """
                SELECT u.id, u.username, u.full_name, p.avatar_media_id,
                       EXISTS(
                           SELECT 1 FROM follows f2
                           WHERE f2.follower_id = ? AND f2.followed_id = u.id
                       ) AS is_following
                FROM follows f
                JOIN users u ON u.id = f.follower_id
                LEFT JOIN profiles p ON p.user_id = u.id
                WHERE f.followed_id = ?
                  AND u.deactivated_at IS NULL AND u.deletion_requested_at IS NULL
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = u.id AND b.blocked_id = ?)
                         OR (b.blocker_id = ? AND b.blocked_id = u.id)
                         OR (b.blocker_id = u.id AND b.blocked_id = ?)
                         OR (b.blocker_id = ? AND b.blocked_id = u.id)
                  )
                ORDER BY f.created_at DESC
                """,
                (user["id"], target["id"], target["id"], target["id"], user["id"], user["id"]),
            ).fetchall()
        return {"users": [_user_summary(row) for row in rows]}

    @app.get("/api/profiles/{username}/following")
    def list_following(username: str, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            target = connection.execute(
                """
                SELECT id FROM users
                WHERE lower(username) = lower(?)
                  AND deactivated_at IS NULL AND deletion_requested_at IS NULL
                """,
                (username,),
            ).fetchone()
            if target is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
            _require_visible_profile(connection, target["id"], user["id"])
            rows = connection.execute(
                """
                SELECT u.id, u.username, u.full_name, p.avatar_media_id,
                       EXISTS(
                           SELECT 1 FROM follows f2
                           WHERE f2.follower_id = ? AND f2.followed_id = u.id
                       ) AS is_following
                FROM follows f
                JOIN users u ON u.id = f.followed_id
                LEFT JOIN profiles p ON p.user_id = u.id
                WHERE f.follower_id = ?
                  AND u.deactivated_at IS NULL AND u.deletion_requested_at IS NULL
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = u.id AND b.blocked_id = ?)
                         OR (b.blocker_id = ? AND b.blocked_id = u.id)
                         OR (b.blocker_id = u.id AND b.blocked_id = ?)
                         OR (b.blocker_id = ? AND b.blocked_id = u.id)
                  )
                ORDER BY f.created_at DESC
                """,
                (user["id"], target["id"], target["id"], target["id"], user["id"], user["id"]),
            ).fetchall()
        return {"users": [_user_summary(row) for row in rows]}

    @app.post("/api/users/{target_user_id}/follow")
    def follow_user(target_user_id: int, user: dict = Depends(current_user)):
        if target_user_id == user["id"]:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="You cannot follow yourself")
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            target = connection.execute(
                """
                SELECT id, is_private FROM users
                WHERE id = ? AND deactivated_at IS NULL AND deletion_requested_at IS NULL
                """,
                (target_user_id,),
            ).fetchone()
            if target is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
            if _is_blocked(connection, user["id"], target_user_id):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
            already_following = connection.execute(
                "SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?",
                (user["id"], target_user_id),
            ).fetchone()
            if already_following:
                connection.commit()
                return {"following": True, "requested": False}
            existing_request = connection.execute(
                """
                SELECT 1 FROM follow_requests
                WHERE requester_id = ? AND target_id = ? AND status = 'pending'
                """,
                (user["id"], target_user_id),
            ).fetchone()
            if existing_request:
                connection.commit()
                return {"following": False, "requested": True}
            if not _allow_rate(
                connection, config.auth_hash_secret, "follow-user", str(user["id"]), now, 60, 3600
            ):
                connection.commit()
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Follow rate limit reached")
            if not target["is_private"]:
                connection.execute(
                    "INSERT INTO follows(follower_id, followed_id, created_at) VALUES (?, ?, ?)",
                    (user["id"], target_user_id, now),
                )
                connection.commit()
                return {"following": True, "requested": False}
            notification = connection.execute(
                """
                INSERT INTO notifications(recipient_id, actor_id, kind, created_at)
                VALUES (?, ?, 'follow', ?)
                RETURNING id
                """,
                (target_user_id, user["id"], now),
            )
            connection.execute(
                """
                INSERT INTO follow_requests(requester_id, target_id, notification_id, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (user["id"], target_user_id, notification.fetchone()["id"], now),
            )
            connection.commit()
        _send_push_notification(config, target_user_id, user["id"], "follow")
        return {"following": False, "requested": True}

    @app.delete("/api/users/{target_user_id}/follow")
    def unfollow_user(target_user_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                "DELETE FROM follows WHERE follower_id = ? AND followed_id = ?",
                (user["id"], target_user_id),
            )
            pending = connection.execute(
                """
                SELECT notification_id FROM follow_requests
                WHERE requester_id = ? AND target_id = ? AND status = 'pending'
                  AND EXISTS(
                      SELECT 1 FROM users requester
                      WHERE requester.id = follow_requests.requester_id
                        AND requester.deactivated_at IS NULL
                        AND requester.deletion_requested_at IS NULL
                  )
                """,
                (user["id"], target_user_id),
            ).fetchone()
            if pending:
                connection.execute(
                    "DELETE FROM notifications WHERE id = ? AND recipient_id = ?",
                    (pending["notification_id"], target_user_id),
                )
            connection.commit()
        return {"following": False, "requested": False}

    @app.post("/api/follow-requests/{requester_id}/accept")
    def accept_follow_request(requester_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            request = connection.execute(
                """
                SELECT notification_id FROM follow_requests
                WHERE requester_id = ? AND target_id = ? AND status = 'pending'
                  AND EXISTS(
                      SELECT 1 FROM users requester
                      WHERE requester.id = follow_requests.requester_id
                        AND requester.deactivated_at IS NULL
                        AND requester.deletion_requested_at IS NULL
                  )
                """,
                (requester_id, user["id"]),
            ).fetchone()
            if request is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Follow request not found")
            connection.execute(
                "UPDATE follow_requests SET status = 'accepted' WHERE notification_id = ?",
                (request["notification_id"],),
            )
            connection.execute(
                "INSERT OR IGNORE INTO follows(follower_id, followed_id, created_at) VALUES (?, ?, ?)",
                (requester_id, user["id"], now),
            )
            connection.execute(
                """
                UPDATE notifications SET read_at = COALESCE(read_at, ?)
                WHERE id = ? AND recipient_id = ?
                """,
                (now, request["notification_id"], user["id"]),
            )
            connection.commit()
        return {"following": True, "accepted": True}

    @app.post("/api/follow-requests/{requester_id}/reject")
    def reject_follow_request(requester_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            request = connection.execute(
                """
                SELECT notification_id FROM follow_requests
                WHERE requester_id = ? AND target_id = ? AND status = 'pending'
                """,
                (requester_id, user["id"]),
            ).fetchone()
            if request is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Follow request not found")
            connection.execute(
                "DELETE FROM notifications WHERE id = ? AND recipient_id = ?",
                (request["notification_id"], user["id"]),
            )
            connection.commit()
        return {"rejected": True}

    @app.get("/api/notifications")
    def list_notifications(
        limit: int = Query(default=50, ge=1, le=100),
        user: dict = Depends(current_user),
    ):
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT n.id, n.kind, n.post_id, n.created_at, n.read_at,
                       EXISTS(
                           SELECT 1 FROM follows
                           WHERE follower_id = ? AND followed_id = actor.id
                       ) AS actor_is_following,
                       EXISTS(
                           SELECT 1 FROM follow_requests fr
                           WHERE fr.notification_id = n.id
                             AND fr.requester_id = actor.id
                             AND fr.target_id = n.recipient_id
                             AND fr.status = 'pending'
                       ) AS actor_follow_request_pending,
                       actor.id AS actor_id, actor.username AS actor_username,
                       actor.full_name AS actor_name, p.avatar_media_id
                FROM notifications n
                JOIN users actor ON actor.id = n.actor_id
                LEFT JOIN profiles p ON p.user_id = actor.id
                WHERE n.recipient_id = ?
                  AND actor.deactivated_at IS NULL
                  AND actor.deletion_requested_at IS NULL
                ORDER BY n.id DESC LIMIT ?
                """,
                (user["id"], user["id"], limit),
            ).fetchall()
            unread_count = connection.execute(
                """
                SELECT COUNT(*) AS count FROM notifications n
                JOIN users actor ON actor.id = n.actor_id
                WHERE n.recipient_id = ? AND n.read_at IS NULL
                  AND actor.deactivated_at IS NULL
                  AND actor.deletion_requested_at IS NULL
                """,
                (user["id"],),
            ).fetchone()["count"]
        return {
            "notifications": [
                {
                    "id": row["id"],
                    "kind": row["kind"],
                    "post_id": row["post_id"],
                    "created_at": row["created_at"],
                    "read": row["read_at"] is not None,
                    "actor": {
                        "id": row["actor_id"],
                        "username": row["actor_username"],
                        "full_name": row["actor_name"],
                        "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                        "is_following": bool(row["actor_is_following"]),
                        "follow_request_pending": bool(row["actor_follow_request_pending"]),
                    },
                }
                for row in rows
            ],
            "unread_count": unread_count,
        }

    @app.patch("/api/notifications/{notification_id}/read")
    def mark_notification_read(notification_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            result = connection.execute(
                "UPDATE notifications SET read_at = ? WHERE id = ? AND recipient_id = ?",
                (int(time.time()), notification_id, user["id"]),
            )
        if result.rowcount == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
        return {"read": True}

    @app.patch("/api/notifications/read-all")
    def mark_all_notifications_read(user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute(
                "UPDATE notifications SET read_at = ? WHERE recipient_id = ? AND read_at IS NULL",
                (int(time.time()), user["id"]),
            )
        return {"read": True}

    @app.delete("/api/notifications/{notification_id}")
    def delete_notification(notification_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            result = connection.execute(
                "DELETE FROM notifications WHERE id = ? AND recipient_id = ?",
                (notification_id, user["id"]),
            )
        if result.rowcount == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
        return {"deleted": True}

    @app.get("/api/stories")
    def list_stories(user: dict = Depends(current_user)):
        now = int(time.time())
        _cleanup_expired_stories(config, now)
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT s.id, s.author_id, s.media_id, s.caption, s.created_at, s.expires_at,
                       u.username AS author_username, u.full_name AS author_name,
                       m.content_type AS media_type, p.avatar_media_id,
                       (SELECT COUNT(*) FROM story_likes sl
                        JOIN users liker ON liker.id = sl.user_id
                        WHERE sl.story_id = s.id
                          AND liker.deactivated_at IS NULL
                          AND liker.deletion_requested_at IS NULL) AS like_count,
                       EXISTS(
                           SELECT 1 FROM story_likes sl
                           WHERE sl.story_id = s.id AND sl.user_id = ?
                       ) AS liked_by_me,
                       (SELECT COUNT(*) FROM story_comments sc
                        JOIN users commenter ON commenter.id = sc.author_id
                        WHERE sc.story_id = s.id
                          AND commenter.deactivated_at IS NULL
                          AND commenter.deletion_requested_at IS NULL) AS comment_count,
                       (SELECT COUNT(*) FROM story_views sv
                        JOIN users viewer ON viewer.id = sv.viewer_id
                        WHERE sv.story_id = s.id
                          AND viewer.deactivated_at IS NULL
                          AND viewer.deletion_requested_at IS NULL) AS view_count
                FROM stories s
                JOIN users u ON u.id = s.author_id
                JOIN media_assets m ON m.id = s.media_id
                LEFT JOIN profiles p ON p.user_id = u.id
                WHERE s.expires_at > ?
                  AND u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                  AND (s.author_id = ? OR u.is_private = 0 OR EXISTS(
                      SELECT 1 FROM follows f
                      WHERE f.follower_id = ? AND f.followed_id = s.author_id
                  ))
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = ? AND b.blocked_id = s.author_id)
                         OR (b.blocker_id = s.author_id AND b.blocked_id = ?)
                  )
                ORDER BY s.author_id, s.created_at
                """,
                (user["id"], now, user["id"], user["id"], user["id"], user["id"]),
            ).fetchall()
        return {
            "stories": [
                {
                    "id": row["id"],
                    "author_id": row["author_id"],
                    "author_username": row["author_username"],
                    "author_name": row["author_name"],
                    "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "media_url": f"/api/media/{row['media_id']}",
                    "media_type": row["media_type"],
                    "caption": row["caption"],
                    "created_at": row["created_at"],
                    "expires_at": row["expires_at"],
                    "like_count": row["like_count"],
                    "liked_by_me": bool(row["liked_by_me"]),
                    "comment_count": row["comment_count"],
                    "view_count": row["view_count"] if row["author_id"] == user["id"] else 0,
                }
                for row in rows
            ]
        }

    @app.post("/api/stories", status_code=status.HTTP_201_CREATED)
    async def create_story(
        file: UploadFile = File(...),
        caption: str = Form(default="", max_length=500),
        user: dict = Depends(current_user),
    ):
        content_type = (file.content_type or "").split(";", 1)[0].strip().lower()
        if content_type not in MEDIA_TYPES:
            await file.close()
            raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Unsupported story media type")
        stored_media: tuple[str, str, int, Path] | None = None
        committed = False
        try:
            stored_media = await _store_media(file, config)
            now = int(time.time())
            with _database_connection(config.database_path) as connection:
                connection.execute("BEGIN IMMEDIATE")
                if not _allow_rate(
                    connection, config.auth_hash_secret, "story-create-user", str(user["id"]), now, 10, 86400
                ):
                    connection.commit()
                    raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Daily story limit reached")
                connection.execute(
                    """
                    INSERT INTO media_assets(id, owner_id, storage_name, content_type, byte_size, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (stored_media[0], user["id"], stored_media[1], content_type, stored_media[2], now),
                )
                cursor = connection.execute(
                    """
                    INSERT INTO stories(author_id, media_id, caption, created_at, expires_at)
                    VALUES (?, ?, ?, ?, ?)
                    RETURNING id
                    """,
                    (user["id"], stored_media[0], caption.strip(), now, now + 86400),
                )
                story_id = cursor.fetchone()["id"]
                profile = connection.execute(
                    "SELECT avatar_media_id FROM profiles WHERE user_id = ?", (user["id"],)
                ).fetchone()
                connection.commit()
                committed = True
            return {
                "story": {
                    "id": story_id,
                    "author_id": user["id"],
                    "author_username": user["username"],
                    "author_name": user["full_name"],
                    "avatar_url": (
                        f"/api/media/{profile['avatar_media_id']}"
                        if profile and profile["avatar_media_id"]
                        else None
                    ),
                    "media_url": f"/api/media/{stored_media[0]}",
                    "media_type": content_type,
                    "caption": caption.strip(),
                    "created_at": now,
                    "expires_at": now + 86400,
                    "like_count": 0,
                    "liked_by_me": False,
                    "comment_count": 0,
                    "view_count": 0,
                }
            }
        finally:
            if stored_media and not committed:
                _delete_stored_media(config, stored_media[1])
            await file.close()

    @app.post("/api/stories/{story_id}/view")
    def record_story_view(story_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            story = connection.execute(
                "SELECT id, author_id FROM stories WHERE id = ? AND expires_at > ?",
                (story_id, now),
            ).fetchone()
            if story is None or not _can_view_profile_content(connection, story["author_id"], user["id"]):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
            if story["author_id"] != user["id"]:
                connection.execute(
                    "INSERT OR IGNORE INTO story_views(story_id, viewer_id, viewed_at) VALUES (?, ?, ?)",
                    (story_id, user["id"], now),
                )
            view_count = connection.execute(
                "SELECT COUNT(*) AS c FROM story_views WHERE story_id = ?",
                (story_id,),
            ).fetchone()["c"]
            connection.commit()
        return {"view_count": view_count}

    @app.get("/api/stories/{story_id}/viewers")
    def list_story_viewers(story_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            story = connection.execute(
                "SELECT id FROM stories WHERE id = ? AND author_id = ?",
                (story_id, user["id"]),
            ).fetchone()
            if story is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
            rows = connection.execute(
                """
                SELECT u.id, u.username, u.full_name, u.is_verified, pr.avatar_media_id, sv.viewed_at
                FROM story_views sv
                JOIN users u ON u.id = sv.viewer_id
                LEFT JOIN profiles pr ON pr.user_id = u.id
                WHERE sv.story_id = ?
                  AND u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                ORDER BY sv.viewed_at DESC
                LIMIT 100
                """,
                (story_id,),
            ).fetchall()
        return {
            "viewers": [
                {
                    "id": row["id"],
                    "username": row["username"],
                    "full_name": row["full_name"],
                    "is_verified": bool(row["is_verified"]),
                    "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "viewed_at": row["viewed_at"],
                }
                for row in rows
            ]
        }

    @app.delete("/api/stories/{story_id}")
    def delete_story(story_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            story = connection.execute(
                """
                SELECT s.media_id, m.storage_name FROM stories s
                JOIN media_assets m ON m.id = s.media_id
                WHERE s.id = ? AND s.author_id = ?
                  AND EXISTS(
                      SELECT 1 FROM users owner
                      WHERE owner.id = s.author_id
                        AND owner.deactivated_at IS NULL
                        AND owner.deletion_requested_at IS NULL
                  )
                """,
                (story_id, user["id"]),
            ).fetchone()
            if story is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
            connection.execute("DELETE FROM stories WHERE id = ?", (story_id,))
            connection.execute("DELETE FROM media_assets WHERE id = ?", (story["media_id"],))
        _delete_stored_media(config, story["storage_name"])
        return {"deleted": True}

    @app.post("/api/stories/{story_id}/likes")
    def like_story(story_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            story = connection.execute(
                """
                SELECT s.author_id FROM stories s
                WHERE s.id = ? AND s.expires_at > ?
                  AND EXISTS(
                      SELECT 1 FROM users owner
                      WHERE owner.id = s.author_id
                        AND owner.deactivated_at IS NULL
                        AND owner.deletion_requested_at IS NULL
                  )
                """,
                (story_id, now),
            ).fetchone()
            if story is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
            if not _can_view_profile_content(connection, story["author_id"], user["id"]):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
            if not _allow_rate(
                connection, config.auth_hash_secret, "story-like-user", str(user["id"]), now, 120, 3600
            ):
                connection.commit()
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Like rate limit reached")
            connection.execute(
                "INSERT OR IGNORE INTO story_likes(story_id, user_id, created_at) VALUES (?, ?, ?)",
                (story_id, user["id"], now),
            )
            like_count = connection.execute(
                """
                SELECT COUNT(*) AS count FROM story_likes sl JOIN users liker ON liker.id = sl.user_id
                WHERE sl.story_id = ? AND liker.deactivated_at IS NULL
                  AND liker.deletion_requested_at IS NULL
                """,
                (story_id,),
            ).fetchone()["count"]
            connection.commit()
        return {"liked": True, "like_count": like_count}

    @app.delete("/api/stories/{story_id}/likes")
    def unlike_story(story_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            story = connection.execute(
                """
                SELECT s.id, s.author_id FROM stories s
                WHERE s.id = ? AND s.expires_at > ?
                  AND EXISTS(
                      SELECT 1 FROM users owner
                      WHERE owner.id = s.author_id
                        AND owner.deactivated_at IS NULL
                        AND owner.deletion_requested_at IS NULL
                  )
                """,
                (story_id, now),
            ).fetchone()
            if story is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
            _require_profile_content(connection, story["author_id"], user["id"])
            connection.execute(
                "DELETE FROM story_likes WHERE story_id = ? AND user_id = ?", (story_id, user["id"])
            )
            like_count = connection.execute(
                """
                SELECT COUNT(*) AS count FROM story_likes sl JOIN users liker ON liker.id = sl.user_id
                WHERE sl.story_id = ? AND liker.deactivated_at IS NULL
                  AND liker.deletion_requested_at IS NULL
                """,
                (story_id,),
            ).fetchone()["count"]
        return {"liked": False, "like_count": like_count}

    @app.get("/api/stories/{story_id}/comments")
    def list_story_comments(
        story_id: int,
        limit: int = Query(default=50, ge=1, le=100),
        user: dict = Depends(current_user),
    ):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            story = connection.execute(
                """
                SELECT s.id, s.author_id FROM stories s
                WHERE s.id = ? AND s.expires_at > ?
                  AND EXISTS(
                      SELECT 1 FROM users owner
                      WHERE owner.id = s.author_id
                        AND owner.deactivated_at IS NULL
                        AND owner.deletion_requested_at IS NULL
                  )
                """,
                (story_id, now),
            ).fetchone()
            if story is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
            _require_profile_content(connection, story["author_id"], user["id"])
            rows = connection.execute(
                """
                SELECT c.id, c.story_id, c.author_id, u.username AS author_username,
                       u.full_name AS author_name, c.body, c.created_at
                FROM story_comments c JOIN users u ON u.id = c.author_id
                WHERE c.story_id = ?
                  AND u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = u.id AND b.blocked_id = ?)
                         OR (b.blocker_id = ? AND b.blocked_id = u.id)
                  )
                ORDER BY c.id DESC LIMIT ?
                """,
                (story_id, user["id"], user["id"], limit),
            ).fetchall()
        return {"comments": [dict(row) for row in reversed(rows)]}

    @app.post("/api/stories/{story_id}/comments", status_code=status.HTTP_201_CREATED)
    def create_story_comment(story_id: int, payload: CommentCreate, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            story = connection.execute(
                """
                SELECT s.author_id FROM stories s
                WHERE s.id = ? AND s.expires_at > ?
                  AND EXISTS(
                      SELECT 1 FROM users owner
                      WHERE owner.id = s.author_id
                        AND owner.deactivated_at IS NULL
                        AND owner.deletion_requested_at IS NULL
                  )
                """,
                (story_id, now),
            ).fetchone()
            if story is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
            if not _can_view_profile_content(connection, story["author_id"], user["id"]):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
            if not _allow_rate(
                connection, config.auth_hash_secret, "story-comment-user", str(user["id"]), now, 30, 3600
            ):
                connection.commit()
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Comment rate limit reached")
            cursor = connection.execute(
                "INSERT INTO story_comments(story_id, author_id, body, created_at) VALUES (?, ?, ?, ?) RETURNING id",
                (story_id, user["id"], payload.body, now),
            )
            comment = {
                "id": cursor.fetchone()["id"],
                "story_id": story_id,
                "author_id": user["id"],
                "author_username": user["username"],
                "author_name": user["full_name"],
                "body": payload.body,
                "created_at": now,
            }
            connection.commit()
        return {"comment": comment}

    @app.get("/api/me/favorites")
    def list_favorites(user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT u.id, u.username, u.full_name, u.is_verified, pr.avatar_media_id
                FROM user_favorites uf
                JOIN users u ON u.id = uf.favorite_user_id
                LEFT JOIN profiles pr ON pr.user_id = u.id
                WHERE uf.user_id = ?
                  AND u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                ORDER BY uf.created_at DESC
                """,
                (user["id"],),
            ).fetchall()
        return {
            "users": [
                {
                    "id": row["id"],
                    "username": row["username"],
                    "full_name": row["full_name"],
                    "is_verified": bool(row["is_verified"]),
                    "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "is_online": False,
                }
                for row in rows
            ]
        }

    @app.post("/api/users/{target_user_id}/favorite")
    def add_favorite(target_user_id: int, user: dict = Depends(current_user)):
        if target_user_id == user["id"]:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Cannot favorite yourself")
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute(
                "INSERT OR IGNORE INTO user_favorites(user_id, favorite_user_id, created_at) VALUES (?, ?, ?)",
                (user["id"], target_user_id, now),
            )
            connection.commit()
        return {"favorite": True}

    @app.delete("/api/users/{target_user_id}/favorite")
    def remove_favorite(target_user_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute(
                "DELETE FROM user_favorites WHERE user_id = ? AND favorite_user_id = ?",
                (user["id"], target_user_id),
            )
            connection.commit()
        return {"favorite": False}

    @app.get("/api/posts")
    def list_posts(
        kind: str | None = Query(default=None),
        author_id: int | None = Query(default=None, gt=0),
        post_id: int | None = Query(default=None, gt=0),
        before_id: int | None = Query(default=None, gt=0),
        q: str | None = Query(default=None, max_length=100),
        following_only: bool = Query(default=False),
        favorites_only: bool = Query(default=False),
        limit: int = Query(default=30, ge=1, le=50),
        user: dict = Depends(current_user),
    ):
        if kind is not None and kind not in {"post", "reel"}:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid post type")
        filters: list[str] = [
            "u.deactivated_at IS NULL AND u.deletion_requested_at IS NULL",
            "p.archived_at IS NULL",
            "NOT EXISTS(SELECT 1 FROM hidden_posts hp WHERE hp.user_id = ? AND hp.post_id = p.id)",
            "(p.author_id = ? OR u.is_private = 0 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = p.author_id))",
            "NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id = ? AND b.blocked_id = p.author_id) OR (b.blocker_id = p.author_id AND b.blocked_id = ?))",
        ]
        parameters: list[object] = [user["id"], user["id"], user["id"], user["id"], user["id"]]
        if author_id is not None:
            filters.append("p.author_id = ?")
            parameters.append(author_id)
        if post_id is not None:
            filters.append("p.id = ?")
            parameters.append(post_id)
        if before_id is not None:
            filters.append("p.id < ?")
            parameters.append(before_id)
        if kind is not None:
            filters.append("p.kind = ?")
            parameters.append(kind)
        if following_only:
            filters.append(
                "(p.author_id = ? OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = p.author_id))"
            )
            parameters.extend([user["id"], user["id"]])
        if favorites_only:
            filters.append(
                "EXISTS(SELECT 1 FROM user_favorites uf WHERE uf.user_id = ? AND uf.favorite_user_id = p.author_id)"
            )
            parameters.append(user["id"])
        search_term = (q or "").strip()
        if search_term:
            filters.append("LOWER(p.caption) LIKE LOWER(?)")
            parameters.append(f"%{search_term}%")
        parameters.append(limit + 1)
        order_clause = (
            "(CASE WHEN p.pinned_at IS NOT NULL THEN 0 ELSE 1 END), p.pinned_at DESC, p.id DESC"
            if author_id is not None
            else "p.id DESC"
        )
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                f"""
                SELECT p.id, p.author_id, u.username AS author_username,
                       u.full_name AS author_name, u.is_verified AS author_is_verified,
                       p.media_id, ma.content_type AS media_type,
                       pr.avatar_media_id, p.kind, p.caption, p.created_at,
                       p.pinned_at, p.archived_at, p.location, p.music_title, p.tagged_users,
                       (SELECT COUNT(*) FROM post_likes pl
                        JOIN users liker ON liker.id = pl.user_id
                        WHERE pl.post_id = p.id
                          AND liker.deactivated_at IS NULL
                          AND liker.deletion_requested_at IS NULL) AS like_count,
                       (SELECT COUNT(*) FROM comments c
                        JOIN users commenter ON commenter.id = c.author_id
                        WHERE c.post_id = p.id
                          AND commenter.deactivated_at IS NULL
                          AND commenter.deletion_requested_at IS NULL) AS comment_count,
                       (SELECT COUNT(*) FROM post_views pv
                        JOIN users viewer ON viewer.id = pv.user_id
                        WHERE pv.post_id = p.id
                          AND viewer.deactivated_at IS NULL
                          AND viewer.deletion_requested_at IS NULL) AS view_count,
                       (SELECT COUNT(*) FROM post_reposts rp
                        JOIN users reposter ON reposter.id = rp.user_id
                        WHERE rp.post_id = p.id
                          AND reposter.deactivated_at IS NULL
                          AND reposter.deletion_requested_at IS NULL) AS repost_count,
                       EXISTS(
                           SELECT 1 FROM post_likes pl
                           WHERE pl.post_id = p.id AND pl.user_id = ?
                       ) AS liked_by_me,
                       EXISTS(
                           SELECT 1 FROM post_saves ps
                           WHERE ps.post_id = p.id AND ps.user_id = ?
                       ) AS saved_by_me,
                       EXISTS(
                           SELECT 1 FROM post_reposts rp
                           WHERE rp.post_id = p.id AND rp.user_id = ?
                       ) AS reposted_by_me
                FROM posts p
                JOIN users u ON u.id = p.author_id
                LEFT JOIN media_assets ma ON ma.id = p.media_id
                LEFT JOIN profiles pr ON pr.user_id = u.id
                WHERE {' AND '.join(filters)}
                ORDER BY {order_clause} LIMIT ?
                """,
                (user["id"], user["id"], user["id"], *parameters),
            ).fetchall()
        has_more = len(rows) > limit
        rows = rows[:limit]
        carousel_by_post: dict[int, list[dict[str, str]]] = {}
        post_ids = [row["id"] for row in rows]
        if post_ids:
            with _database_connection(config.database_path) as connection:
                placeholders = ",".join("?" for _ in post_ids)
                pm_rows = connection.execute(
                    f"""
                    SELECT pm.post_id, pm.media_id, ma.content_type
                    FROM post_media pm
                    JOIN media_assets ma ON ma.id = pm.media_id
                    WHERE pm.post_id IN ({placeholders})
                    ORDER BY pm.post_id, pm.position ASC
                    """,
                    tuple(post_ids),
                ).fetchall()
            for pm in pm_rows:
                carousel_by_post.setdefault(pm["post_id"], []).append(
                    {"url": f"/api/media/{pm['media_id']}", "type": pm["content_type"]}
                )
        return {
            "posts": [
                {
                    "id": row["id"],
                    "author_id": row["author_id"],
                    "author_username": row["author_username"],
                    "author_name": row["author_name"],
                    "author_is_verified": bool(row["author_is_verified"]),
                    "author_avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "media_url": f"/api/media/{row['media_id']}" if row["media_id"] else None,
                    "media_type": row["media_type"],
                    "media_items": carousel_by_post.get(row["id"]) or (
                        [{"url": f"/api/media/{row['media_id']}", "type": row["media_type"]}]
                        if row["media_id"] and row["media_type"]
                        else []
                    ),
                    "kind": row["kind"],
                    "caption": row["caption"],
                    "location": row["location"] or "",
                    "music_title": row["music_title"] or "",
                    "tagged_users": [t.strip() for t in (row["tagged_users"] or "").split(",") if t.strip()],
                    "created_at": row["created_at"],
                    "pinned": row["pinned_at"] is not None,
                    "archived": row["archived_at"] is not None,
                    "like_count": row["like_count"],
                    "comment_count": row["comment_count"],
                    "view_count": row["view_count"],
                    "repost_count": row["repost_count"],
                    "liked_by_me": bool(row["liked_by_me"]),
                    "saved_by_me": bool(row["saved_by_me"]),
                    "reposted_by_me": bool(row["reposted_by_me"]),
                }
                for row in rows
            ],
            "has_more": has_more,
        }

    @app.get("/api/posts/archived")
    def list_archived_posts(user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT p.id, p.author_id, u.username AS author_username,
                       u.full_name AS author_name, u.is_verified AS author_is_verified,
                       p.media_id, ma.content_type AS media_type,
                       pr.avatar_media_id, p.kind, p.caption, p.created_at, p.archived_at
                FROM posts p
                JOIN users u ON u.id = p.author_id
                LEFT JOIN media_assets ma ON ma.id = p.media_id
                LEFT JOIN profiles pr ON pr.user_id = u.id
                WHERE p.author_id = ? AND p.archived_at IS NOT NULL
                ORDER BY p.archived_at DESC, p.id DESC
                """,
                (user["id"],),
            ).fetchall()
        return {
            "posts": [
                {
                    "id": row["id"],
                    "author_id": row["author_id"],
                    "author_username": row["author_username"],
                    "author_name": row["author_name"],
                    "author_is_verified": bool(row["author_is_verified"]),
                    "author_avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "media_url": f"/api/media/{row['media_id']}" if row["media_id"] else None,
                    "media_type": row["media_type"],
                    "kind": row["kind"],
                    "caption": row["caption"],
                    "created_at": row["created_at"],
                    "archived": True,
                    "pinned": False,
                    "like_count": 0,
                    "comment_count": 0,
                    "view_count": 0,
                    "repost_count": 0,
                    "liked_by_me": False,
                    "saved_by_me": False,
                    "reposted_by_me": False,
                }
                for row in rows
            ]
        }

    @app.get("/api/posts/reposts")
    def list_reposted_posts(
        user_id: int | None = Query(default=None, gt=0),
        user: dict = Depends(current_user),
    ):
        target_id = user_id or user["id"]
        with _database_connection(config.database_path) as connection:
            if not _can_view_profile_content(connection, target_id, user["id"]):
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
            rows = connection.execute(
                """
                SELECT p.id, p.author_id, u.username AS author_username,
                       u.full_name AS author_name, u.is_verified AS author_is_verified,
                       p.media_id, ma.content_type AS media_type,
                       pr.avatar_media_id, p.kind, p.caption, p.created_at,
                       (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = p.id) AS like_count,
                       (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count,
                       (SELECT COUNT(*) FROM post_views pv WHERE pv.post_id = p.id) AS view_count,
                       (SELECT COUNT(*) FROM post_reposts r2 WHERE r2.post_id = p.id) AS repost_count,
                       EXISTS(SELECT 1 FROM post_likes pl WHERE pl.post_id = p.id AND pl.user_id = ?) AS liked_by_me,
                       EXISTS(SELECT 1 FROM post_saves ps WHERE ps.post_id = p.id AND ps.user_id = ?) AS saved_by_me,
                       EXISTS(SELECT 1 FROM post_reposts r3 WHERE r3.post_id = p.id AND r3.user_id = ?) AS reposted_by_me
                FROM post_reposts rp
                JOIN posts p ON p.id = rp.post_id
                JOIN users u ON u.id = p.author_id
                LEFT JOIN media_assets ma ON ma.id = p.media_id
                LEFT JOIN profiles pr ON pr.user_id = u.id
                WHERE rp.user_id = ?
                  AND p.archived_at IS NULL
                  AND u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                  AND (p.author_id = ? OR u.is_private = 0 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = p.author_id))
                ORDER BY rp.created_at DESC, p.id DESC
                """,
                (user["id"], user["id"], user["id"], target_id, user["id"], user["id"]),
            ).fetchall()
        return {
            "posts": [
                {
                    "id": row["id"],
                    "author_id": row["author_id"],
                    "author_username": row["author_username"],
                    "author_name": row["author_name"],
                    "author_is_verified": bool(row["author_is_verified"]),
                    "author_avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "media_url": f"/api/media/{row['media_id']}" if row["media_id"] else None,
                    "media_type": row["media_type"],
                    "kind": row["kind"],
                    "caption": row["caption"],
                    "created_at": row["created_at"],
                    "pinned": False,
                    "archived": False,
                    "like_count": row["like_count"],
                    "comment_count": row["comment_count"],
                    "view_count": row["view_count"],
                    "repost_count": row["repost_count"],
                    "liked_by_me": bool(row["liked_by_me"]),
                    "saved_by_me": bool(row["saved_by_me"]),
                    "reposted_by_me": bool(row["reposted_by_me"]),
                }
                for row in rows
            ]
        }

    @app.post("/api/posts/{post_id}/archive")
    def archive_post(post_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            updated = connection.execute(
                "UPDATE posts SET archived_at = ?, pinned_at = NULL WHERE id = ? AND author_id = ?",
                (now, post_id, user["id"]),
            ).rowcount
            if not updated:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            connection.commit()
        return {"archived": True}

    @app.delete("/api/posts/{post_id}/archive")
    def unarchive_post(post_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            updated = connection.execute(
                "UPDATE posts SET archived_at = NULL WHERE id = ? AND author_id = ?",
                (post_id, user["id"]),
            ).rowcount
            if not updated:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            connection.commit()
        return {"archived": False}

    @app.post("/api/posts/{post_id}/pin")
    def pin_post(post_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            updated = connection.execute(
                "UPDATE posts SET pinned_at = ? WHERE id = ? AND author_id = ? AND archived_at IS NULL",
                (now, post_id, user["id"]),
            ).rowcount
            if not updated:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            connection.commit()
        return {"pinned": True}

    @app.delete("/api/posts/{post_id}/pin")
    def unpin_post(post_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            updated = connection.execute(
                "UPDATE posts SET pinned_at = NULL WHERE id = ? AND author_id = ?",
                (post_id, user["id"]),
            ).rowcount
            if not updated:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            connection.commit()
        return {"pinned": False}

    @app.post("/api/posts/{post_id}/repost")
    def repost_post(post_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            post = connection.execute(
                """
                SELECT p.id, p.author_id FROM posts p JOIN users owner ON owner.id = p.author_id
                WHERE p.id = ? AND p.archived_at IS NULL AND owner.deactivated_at IS NULL AND owner.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()
            if post is None or not _can_view_profile_content(connection, post["author_id"], user["id"]):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            connection.execute(
                "INSERT OR IGNORE INTO post_reposts(post_id, user_id, created_at) VALUES (?, ?, ?)",
                (post_id, user["id"], now),
            )
            repost_count = connection.execute(
                "SELECT COUNT(*) AS c FROM post_reposts WHERE post_id = ?", (post_id,)
            ).fetchone()["c"]
            connection.commit()
        return {"reposted": True, "repost_count": repost_count}

    @app.delete("/api/posts/{post_id}/repost")
    def unrepost_post(post_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute(
                "DELETE FROM post_reposts WHERE post_id = ? AND user_id = ?",
                (post_id, user["id"]),
            )
            repost_count = connection.execute(
                "SELECT COUNT(*) AS c FROM post_reposts WHERE post_id = ?", (post_id,)
            ).fetchone()["c"]
            connection.commit()
        return {"reposted": False, "repost_count": repost_count}

    @app.get("/api/hashtags/trending")
    def list_trending_hashtags(
        limit: int = Query(default=10, ge=1, le=20),
        user: dict = Depends(current_user),
    ):
        hashtag_pattern = re.compile(r"#([a-zA-Z0-9_]{1,50})")
        counts: dict[str, int] = {}
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT p.caption
                FROM posts p
                JOIN users u ON u.id = p.author_id
                WHERE u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                  AND p.caption LIKE '%#%'
                  AND (p.author_id = ? OR u.is_private = 0 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = p.author_id))
                  AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id = ? AND b.blocked_id = p.author_id) OR (b.blocker_id = p.author_id AND b.blocked_id = ?))
                ORDER BY p.id DESC
                LIMIT 200
                """,
                (user["id"], user["id"], user["id"], user["id"]),
            ).fetchall()
        for row in rows:
            seen_in_post: set[str] = set()
            for match in hashtag_pattern.findall(row["caption"] or ""):
                tag = match.lower()
                if tag not in seen_in_post:
                    seen_in_post.add(tag)
                    counts[tag] = counts.get(tag, 0) + 1
        ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:limit]
        return {"hashtags": [{"tag": tag, "count": count} for tag, count in ranked]}

    @app.get("/api/posts/saved")
    def list_saved_posts(
        limit: int = Query(default=30, ge=1, le=50),
        user: dict = Depends(current_user),
    ):
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT p.id, p.author_id, u.username AS author_username,
                       u.full_name AS author_name, p.media_id, ma.content_type AS media_type,
                       pr.avatar_media_id, p.kind, p.caption, p.created_at,
                       (SELECT COUNT(*) FROM post_likes pl
                        JOIN users liker ON liker.id = pl.user_id
                        WHERE pl.post_id = p.id
                          AND liker.deactivated_at IS NULL
                          AND liker.deletion_requested_at IS NULL) AS like_count,
                       (SELECT COUNT(*) FROM comments c
                        JOIN users commenter ON commenter.id = c.author_id
                        WHERE c.post_id = p.id
                          AND commenter.deactivated_at IS NULL
                          AND commenter.deletion_requested_at IS NULL) AS comment_count,
                       (SELECT COUNT(*) FROM post_views pv
                        JOIN users viewer ON viewer.id = pv.user_id
                        WHERE pv.post_id = p.id
                          AND viewer.deactivated_at IS NULL
                          AND viewer.deletion_requested_at IS NULL) AS view_count,
                       EXISTS(
                           SELECT 1 FROM post_likes pl
                           WHERE pl.post_id = p.id AND pl.user_id = ?
                       ) AS liked_by_me
                FROM post_saves ps
                JOIN posts p ON p.id = ps.post_id
                JOIN users u ON u.id = p.author_id
                LEFT JOIN media_assets ma ON ma.id = p.media_id
                LEFT JOIN profiles pr ON pr.user_id = u.id
                WHERE ps.user_id = ?
                  AND u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                  AND (p.author_id = ? OR u.is_private = 0 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = p.author_id))
                  AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id = ? AND b.blocked_id = p.author_id) OR (b.blocker_id = p.author_id AND b.blocked_id = ?))
                ORDER BY ps.created_at DESC, p.id DESC
                LIMIT ?
                """,
                (user["id"], user["id"], user["id"], user["id"], user["id"], user["id"], limit),
            ).fetchall()
        return {
            "posts": [
                {
                    "id": row["id"],
                    "author_id": row["author_id"],
                    "author_username": row["author_username"],
                    "author_name": row["author_name"],
                    "author_avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "media_url": f"/api/media/{row['media_id']}" if row["media_id"] else None,
                    "media_type": row["media_type"],
                    "kind": row["kind"],
                    "caption": row["caption"],
                    "created_at": row["created_at"],
                    "like_count": row["like_count"],
                    "comment_count": row["comment_count"],
                    "view_count": row["view_count"],
                    "liked_by_me": bool(row["liked_by_me"]),
                    "saved_by_me": True,
                }
                for row in rows
            ]
        }

    @app.post("/api/posts", status_code=status.HTTP_201_CREATED)
    async def create_post(
        caption: str = Form(default="", max_length=2200),
        kind: str = Form(default="post"),
        location: str = Form(default="", max_length=100),
        music_title: str = Form(default="", max_length=100),
        tagged_users: str = Form(default="", max_length=300),
        file: UploadFile | None = File(default=None),
        files: list[UploadFile] = File(default=[]),
        user: dict = Depends(current_user),
    ):
        caption = caption.strip()
        location = " ".join(location.split())[:100]
        music_title = " ".join(music_title.split())[:100]
        tag_list = []
        for raw in tagged_users.split(","):
            cleaned = raw.strip().lstrip("@").lower()
            if cleaned and USERNAME_PATTERN.fullmatch(cleaned) and cleaned not in tag_list:
                tag_list.append(cleaned)
        tag_list = tag_list[:10]
        tagged_csv = ",".join(tag_list)

        upload_list = [u for u in ([file] if file is not None else []) + list(files) if u is not None]
        if len(upload_list) > 10:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Maximum 10 media items per post")
        if kind not in {"post", "reel"}:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid post type")
        if kind == "reel" and not upload_list:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="A video file is required for a reel")

        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            allowed = _allow_rate(
                connection, config.auth_hash_secret, "post-create-user", str(user["id"]), now, 10, 600
            )
            connection.commit()
        if not allowed:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many posts. Try again later.")

        stored_list: list[tuple[str, str, int, Path, str]] = []
        committed = False
        try:
            for item in upload_list:
                ct = (item.content_type or "").split(";", 1)[0].strip().lower()
                if kind == "reel" and not ct.startswith("video/"):
                    raise HTTPException(status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Reels must be videos")
                stored = await _store_media(item, config)
                stored_list.append((*stored, ct))

            with _database_connection(config.database_path) as connection:
                connection.execute("BEGIN IMMEDIATE")
                primary_media_id = stored_list[0][0] if stored_list else None
                for stored in stored_list:
                    connection.execute(
                        """
                        INSERT INTO media_assets(id, owner_id, storage_name, content_type, byte_size, created_at)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (stored[0], user["id"], stored[1], stored[4], stored[2], now),
                    )
                cursor = connection.execute(
                    """
                    INSERT INTO posts(author_id, media_id, kind, caption, location, music_title, tagged_users, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
                    """,
                    (user["id"], primary_media_id, kind, caption, location, music_title, tagged_csv, now),
                )
                post_id = cursor.fetchone()["id"]
                for idx, stored in enumerate(stored_list):
                    connection.execute(
                        "INSERT INTO post_media(post_id, media_id, position) VALUES (?, ?, ?)",
                        (post_id, stored[0], idx),
                    )
                profile = connection.execute(
                    "SELECT avatar_media_id FROM profiles WHERE user_id = ?", (user["id"],)
                ).fetchone()
                connection.commit()
                committed = True
            return {
                "post": {
                    "id": post_id,
                    "author_id": user["id"],
                    "author_username": user["username"],
                    "author_name": user["full_name"],
                    "author_is_verified": bool(user.get("is_verified", False)),
                    "author_avatar_url": (
                        f"/api/media/{profile['avatar_media_id']}"
                        if profile and profile["avatar_media_id"]
                        else None
                    ),
                    "media_url": f"/api/media/{primary_media_id}" if primary_media_id else None,
                    "media_type": stored_list[0][4] if stored_list else None,
                    "media_items": [
                        {"url": f"/api/media/{s[0]}", "type": s[4]} for s in stored_list
                    ],
                    "kind": kind,
                    "caption": caption,
                    "location": location,
                    "music_title": music_title,
                    "tagged_users": tag_list,
                    "created_at": now,
                    "pinned": False,
                    "archived": False,
                    "like_count": 0,
                    "comment_count": 0,
                    "view_count": 0,
                    "repost_count": 0,
                    "liked_by_me": False,
                    "saved_by_me": False,
                    "reposted_by_me": False,
                }
            }
        finally:
            if not committed:
                for stored in stored_list:
                    _delete_stored_media(config, stored[1])
            for item in upload_list:
                await item.close()

    @app.post("/api/posts/{post_id}/hide")
    def hide_post(post_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute(
                "INSERT OR IGNORE INTO hidden_posts(user_id, post_id, hidden_at) VALUES (?, ?, ?)",
                (user["id"], post_id, now),
            )
            connection.commit()
        return {"hidden": True}

    @app.delete("/api/posts/{post_id}/hide")
    def unhide_post(post_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute(
                "DELETE FROM hidden_posts WHERE user_id = ? AND post_id = ?",
                (user["id"], post_id),
            )
            connection.commit()
        return {"hidden": False}

    @app.patch("/api/posts/{post_id}")
    def update_post_caption(post_id: int, payload: PostCaptionUpdate, user: dict = Depends(current_user)):
        caption = payload.caption.strip()
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            updated = connection.execute(
                "UPDATE posts SET caption = ? WHERE id = ? AND author_id = ?",
                (caption, post_id, user["id"]),
            ).rowcount
            if not updated:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            connection.commit()
        return {"id": post_id, "caption": caption}

    @app.delete("/api/posts/{post_id}")
    def delete_post(post_id: int, user: dict = Depends(current_user)):
        storage_name: str | None = None
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            post = connection.execute(
                "SELECT media_id FROM posts WHERE id = ? AND author_id = ?",
                (post_id, user["id"]),
            ).fetchone()
            if post is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")

            connection.execute(
                "DELETE FROM posts WHERE id = ? AND author_id = ?",
                (post_id, user["id"]),
            )
            if post["media_id"]:
                media = connection.execute(
                    """
                    SELECT storage_name FROM media_assets ma
                    WHERE ma.id = ? AND ma.owner_id = ?
                      AND NOT EXISTS (SELECT 1 FROM posts WHERE media_id = ma.id)
                      AND NOT EXISTS (SELECT 1 FROM stories WHERE media_id = ma.id)
                      AND NOT EXISTS (SELECT 1 FROM profiles WHERE avatar_media_id = ma.id)
                    """,
                    (post["media_id"], user["id"]),
                ).fetchone()
                if media is not None:
                    connection.execute("DELETE FROM media_assets WHERE id = ?", (post["media_id"],))
                    storage_name = media["storage_name"]
            connection.commit()

        if storage_name:
            _delete_stored_media(config, storage_name)
        return {"deleted": True}

    @app.get("/api/posts/{post_id}/likes")
    def list_post_likes(
        post_id: int,
        limit: int = Query(default=50, ge=1, le=100),
        user: dict = Depends(current_user),
    ):
        with _database_connection(config.database_path) as connection:
            post = connection.execute(
                """
                SELECT p.id, p.author_id FROM posts p JOIN users owner ON owner.id = p.author_id
                WHERE p.id = ? AND owner.deactivated_at IS NULL
                  AND owner.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()
            if post is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            _require_profile_content(connection, post["author_id"], user["id"])
            rows = connection.execute(
                """
                SELECT u.id, u.username, u.full_name, pr.avatar_media_id,
                       EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = u.id) AS is_following
                FROM post_likes pl
                JOIN users u ON u.id = pl.user_id
                LEFT JOIN profiles pr ON pr.user_id = u.id
                WHERE pl.post_id = ?
                  AND u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = u.id AND b.blocked_id = ?)
                         OR (b.blocker_id = ? AND b.blocked_id = u.id)
                  )
                ORDER BY pl.created_at DESC
                LIMIT ?
                """,
                (user["id"], post_id, user["id"], user["id"], limit),
            ).fetchall()
        return {
            "users": [
                {
                    "id": row["id"],
                    "username": row["username"],
                    "full_name": row["full_name"],
                    "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "is_following": bool(row["is_following"]),
                    "is_online": False,
                }
                for row in rows
            ]
        }

    @app.post("/api/posts/{post_id}/view")
    def record_post_view(post_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            post = connection.execute(
                """
                SELECT p.id, p.author_id FROM posts p JOIN users owner ON owner.id = p.author_id
                WHERE p.id = ? AND owner.deactivated_at IS NULL
                  AND owner.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()
            if post is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            if not _can_view_profile_content(connection, post["author_id"], user["id"]):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            connection.execute(
                "INSERT OR IGNORE INTO post_views(post_id, user_id, created_at) VALUES (?, ?, ?)",
                (post_id, user["id"], now),
            )
            view_count = connection.execute(
                """
                SELECT COUNT(*) AS count FROM post_views pv JOIN users viewer ON viewer.id = pv.user_id
                WHERE pv.post_id = ? AND viewer.deactivated_at IS NULL
                  AND viewer.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()["count"]
            connection.commit()
        return {"view_count": view_count}

    @app.post("/api/posts/{post_id}/likes")
    def like_post(post_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            post = connection.execute(
                """
                SELECT p.author_id FROM posts p JOIN users owner ON owner.id = p.author_id
                WHERE p.id = ? AND owner.deactivated_at IS NULL
                  AND owner.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()
            if post is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            if not _can_view_profile_content(connection, post["author_id"], user["id"]):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            if not _allow_rate(
                connection, config.auth_hash_secret, "post-like-user", str(user["id"]), now, 120, 3600
            ):
                connection.commit()
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Like rate limit reached")
            inserted = connection.execute(
                "INSERT OR IGNORE INTO post_likes(post_id, user_id, created_at) VALUES (?, ?, ?)",
                (post_id, user["id"], now),
            ).rowcount
            should_notify = False
            if inserted:
                should_notify = _create_notification(
                    connection, post["author_id"], user["id"], "like", now, post_id
                )
            like_count = connection.execute(
                """
                SELECT COUNT(*) AS count FROM post_likes pl JOIN users liker ON liker.id = pl.user_id
                WHERE pl.post_id = ? AND liker.deactivated_at IS NULL
                  AND liker.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()["count"]
            connection.commit()
        if should_notify:
            _send_push_notification(config, post["author_id"], user["id"], "like", post_id)
        return {"liked": True, "like_count": like_count}

    @app.delete("/api/posts/{post_id}/likes")
    def unlike_post(post_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            post = connection.execute(
                """
                SELECT p.id, p.author_id FROM posts p JOIN users owner ON owner.id = p.author_id
                WHERE p.id = ? AND owner.deactivated_at IS NULL
                  AND owner.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()
            if post is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            _require_profile_content(connection, post["author_id"], user["id"])
            connection.execute(
                "DELETE FROM post_likes WHERE post_id = ? AND user_id = ?", (post_id, user["id"])
            )
            like_count = connection.execute(
                """
                SELECT COUNT(*) AS count FROM post_likes pl JOIN users liker ON liker.id = pl.user_id
                WHERE pl.post_id = ? AND liker.deactivated_at IS NULL
                  AND liker.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()["count"]
        return {"liked": False, "like_count": like_count}

    @app.post("/api/posts/{post_id}/save")
    def save_post(post_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            post = connection.execute(
                """
                SELECT p.id, p.author_id FROM posts p JOIN users owner ON owner.id = p.author_id
                WHERE p.id = ? AND owner.deactivated_at IS NULL
                  AND owner.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()
            if post is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            _require_profile_content(connection, post["author_id"], user["id"])
            connection.execute(
                "INSERT OR IGNORE INTO post_saves(post_id, user_id, created_at) VALUES (?, ?, ?)",
                (post_id, user["id"], now),
            )
            connection.commit()
        return {"saved": True}

    @app.delete("/api/posts/{post_id}/save")
    def unsave_post(post_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            post = connection.execute(
                """
                SELECT p.id, p.author_id FROM posts p JOIN users owner ON owner.id = p.author_id
                WHERE p.id = ? AND owner.deactivated_at IS NULL
                  AND owner.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()
            if post is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            _require_profile_content(connection, post["author_id"], user["id"])
            connection.execute(
                "DELETE FROM post_saves WHERE post_id = ? AND user_id = ?",
                (post_id, user["id"]),
            )
            connection.commit()
        return {"saved": False}

    @app.get("/api/posts/{post_id}/comments")
    def list_post_comments(
        post_id: int,
        limit: int = Query(default=50, ge=1, le=100),
        user: dict = Depends(current_user),
    ):
        with _database_connection(config.database_path) as connection:
            post = connection.execute(
                """
                SELECT p.id, p.author_id FROM posts p JOIN users owner ON owner.id = p.author_id
                WHERE p.id = ? AND owner.deactivated_at IS NULL
                  AND owner.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()
            if post is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            _require_profile_content(connection, post["author_id"], user["id"])
            rows = connection.execute(
                """
                SELECT c.id, c.post_id, c.parent_id, c.author_id, u.username AS author_username,
                       u.full_name AS author_name, pr.avatar_media_id, c.body, c.created_at,
                       (SELECT COUNT(*) FROM comment_likes cl
                        JOIN users liker ON liker.id = cl.user_id
                        WHERE cl.comment_id = c.id
                          AND liker.deactivated_at IS NULL
                          AND liker.deletion_requested_at IS NULL) AS like_count,
                       EXISTS(
                           SELECT 1 FROM comment_likes cl
                           WHERE cl.comment_id = c.id AND cl.user_id = ?
                       ) AS liked_by_me
                FROM comments c
                JOIN users u ON u.id = c.author_id
                LEFT JOIN profiles pr ON pr.user_id = u.id
                WHERE c.post_id = ?
                  AND u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = u.id AND b.blocked_id = ?)
                         OR (b.blocker_id = ? AND b.blocked_id = u.id)
                  )
                ORDER BY c.id DESC LIMIT ?
                """,
                (user["id"], post_id, user["id"], user["id"], limit),
            ).fetchall()
        return {
            "comments": [
                {
                    "id": row["id"],
                    "post_id": row["post_id"],
                    "parent_id": row["parent_id"],
                    "author_id": row["author_id"],
                    "author_username": row["author_username"],
                    "author_name": row["author_name"],
                    "author_avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "body": row["body"],
                    "created_at": row["created_at"],
                    "like_count": row["like_count"],
                    "liked_by_me": bool(row["liked_by_me"]),
                }
                for row in reversed(rows)
            ]
        }

    @app.post("/api/posts/{post_id}/comments", status_code=status.HTTP_201_CREATED)
    def create_post_comment(post_id: int, payload: CommentCreate, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            post = connection.execute(
                """
                SELECT p.author_id FROM posts p JOIN users owner ON owner.id = p.author_id
                WHERE p.id = ? AND owner.deactivated_at IS NULL
                  AND owner.deletion_requested_at IS NULL
                """,
                (post_id,),
            ).fetchone()
            if post is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            if not _can_view_profile_content(connection, post["author_id"], user["id"]):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found")
            if not _allow_rate(
                connection, config.auth_hash_secret, "post-comment-user", str(user["id"]), now, 30, 3600
            ):
                connection.commit()
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Comment rate limit reached")
            parent_id = None
            if payload.parent_id is not None:
                parent_row = connection.execute(
                    "SELECT id FROM comments WHERE id = ? AND post_id = ?",
                    (payload.parent_id, post_id),
                ).fetchone()
                if parent_row is not None:
                    parent_id = parent_row["id"]
            cursor = connection.execute(
                "INSERT INTO comments(post_id, parent_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
                (post_id, parent_id, user["id"], payload.body, now),
            )
            should_notify = _create_notification(
                connection, post["author_id"], user["id"], "comment", now, post_id
            )
            profile = connection.execute(
                "SELECT avatar_media_id FROM profiles WHERE user_id = ?", (user["id"],)
            ).fetchone()
            comment = {
                "id": cursor.fetchone()["id"],
                "post_id": post_id,
                "parent_id": parent_id,
                "author_id": user["id"],
                "author_username": user["username"],
                "author_name": user["full_name"],
                "author_avatar_url": (
                    f"/api/media/{profile['avatar_media_id']}"
                    if profile and profile["avatar_media_id"]
                    else None
                ),
                "body": payload.body,
                "created_at": now,
                "like_count": 0,
                "liked_by_me": False,
            }
            connection.commit()
        if should_notify:
            _send_push_notification(config, post["author_id"], user["id"], "comment", post_id)
        return {"comment": comment}

    @app.post("/api/comments/{comment_id}/likes")
    def like_comment(comment_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                """
                SELECT c.id, p.author_id AS post_author_id
                FROM comments c
                JOIN posts p ON p.id = c.post_id
                JOIN users owner ON owner.id = p.author_id
                WHERE c.id = ? AND owner.deactivated_at IS NULL AND owner.deletion_requested_at IS NULL
                """,
                (comment_id,),
            ).fetchone()
            if row is None or not _can_view_profile_content(connection, row["post_author_id"], user["id"]):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found")
            connection.execute(
                "INSERT OR IGNORE INTO comment_likes(comment_id, user_id, created_at) VALUES (?, ?, ?)",
                (comment_id, user["id"], now),
            )
            like_count = connection.execute(
                "SELECT COUNT(*) AS count FROM comment_likes WHERE comment_id = ?",
                (comment_id,),
            ).fetchone()["count"]
            connection.commit()
        return {"liked": True, "like_count": like_count}

    @app.delete("/api/comments/{comment_id}/likes")
    def unlike_comment(comment_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute(
                "DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?",
                (comment_id, user["id"]),
            )
            like_count = connection.execute(
                "SELECT COUNT(*) AS count FROM comment_likes WHERE comment_id = ?",
                (comment_id,),
            ).fetchone()["count"]
            connection.commit()
        return {"liked": False, "like_count": like_count}

    @app.get("/api/notes")
    def list_notes(user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT n.user_id, n.body, n.emoji, n.created_at, n.expires_at,
                       u.username, u.full_name, u.is_verified, pr.avatar_media_id
                FROM user_notes n
                JOIN users u ON u.id = n.user_id
                LEFT JOIN profiles pr ON pr.user_id = u.id
                WHERE n.expires_at > ?
                  AND u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                  AND (
                      n.user_id = ?
                      OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = n.user_id)
                  )
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = u.id AND b.blocked_id = ?)
                         OR (b.blocker_id = ? AND b.blocked_id = u.id)
                  )
                ORDER BY (CASE WHEN n.user_id = ? THEN 0 ELSE 1 END), n.created_at DESC
                LIMIT 50
                """,
                (now, user["id"], user["id"], user["id"], user["id"], user["id"]),
            ).fetchall()
        return {
            "notes": [
                {
                    "user_id": row["user_id"],
                    "username": row["username"],
                    "full_name": row["full_name"],
                    "is_verified": bool(row["is_verified"]),
                    "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "body": row["body"],
                    "emoji": row["emoji"],
                    "created_at": row["created_at"],
                    "expires_at": row["expires_at"],
                }
                for row in rows
            ]
        }

    @app.put("/api/notes")
    def upsert_note(payload: NoteUpsertRequest, user: dict = Depends(current_user)):
        now = int(time.time())
        expires_at = now + 24 * 60 * 60
        emoji = payload.emoji.strip()
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                """
                INSERT INTO user_notes(user_id, body, emoji, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    body = excluded.body,
                    emoji = excluded.emoji,
                    created_at = excluded.created_at,
                    expires_at = excluded.expires_at
                """,
                (user["id"], payload.body, emoji, now, expires_at),
            )
            profile = connection.execute(
                "SELECT avatar_media_id FROM profiles WHERE user_id = ?", (user["id"],)
            ).fetchone()
            connection.commit()
        return {
            "note": {
                "user_id": user["id"],
                "username": user["username"],
                "full_name": user["full_name"],
                "is_verified": bool(user.get("is_verified", False)),
                "avatar_url": (
                    f"/api/media/{profile['avatar_media_id']}"
                    if profile and profile["avatar_media_id"]
                    else None
                ),
                "body": payload.body,
                "emoji": emoji,
                "created_at": now,
                "expires_at": expires_at,
            }
        }

    @app.delete("/api/notes")
    def delete_note(user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute("DELETE FROM user_notes WHERE user_id = ?", (user["id"],))
            connection.commit()
        return {"deleted": True}

    @app.post("/api/reports", status_code=status.HTTP_201_CREATED)
    def create_report(payload: ReportCreateRequest, user: dict = Depends(current_user)):
        now = int(time.time())
        reason = payload.reason.strip()
        details = payload.details.strip()
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            allowed = _allow_rate(
                connection, config.auth_hash_secret, "report-create-user", str(user["id"]), now, 20, 3600
            )
            if not allowed:
                connection.commit()
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many reports submitted")
            existing = connection.execute(
                """
                SELECT id FROM content_reports
                WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'open'
                """,
                (user["id"], payload.target_type, payload.target_id),
            ).fetchone()
            if existing is not None:
                connection.commit()
                return {"report_id": existing["id"], "status": "open", "duplicate": True}
            cursor = connection.execute(
                """
                INSERT INTO content_reports(reporter_id, target_type, target_id, reason, details, status, created_at)
                VALUES (?, ?, ?, ?, ?, 'open', ?)
                RETURNING id
                """,
                (user["id"], payload.target_type, payload.target_id, reason, details, now),
            )
            report_id = cursor.fetchone()["id"]
            connection.commit()
        return {"report_id": report_id, "status": "open", "duplicate": False}

    def require_admin(user: dict = Depends(current_user)) -> dict:
        if user.get("role") != "admin":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required")
        return user

    @app.get("/api/admin/overview")
    def admin_overview(_admin: dict = Depends(require_admin)):
        now = int(time.time())
        day_ago = now - 86_400
        with _database_connection(config.database_path) as connection:
            total_users = connection.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
            active_24h = connection.execute(
                "SELECT COUNT(*) AS c FROM user_presence WHERE last_seen_at >= ?", (day_ago,)
            ).fetchone()["c"]
            total_posts = connection.execute(
                "SELECT COUNT(*) AS c FROM posts WHERE kind = 'post'"
            ).fetchone()["c"]
            total_reels = connection.execute(
                "SELECT COUNT(*) AS c FROM posts WHERE kind = 'reel'"
            ).fetchone()["c"]
            total_stories = connection.execute("SELECT COUNT(*) AS c FROM stories").fetchone()["c"]
            total_comments = connection.execute("SELECT COUNT(*) AS c FROM comments").fetchone()["c"]
            total_likes = connection.execute("SELECT COUNT(*) AS c FROM post_likes").fetchone()["c"]
            total_messages = connection.execute("SELECT COUNT(*) AS c FROM messages").fetchone()["c"]
            open_reports = connection.execute(
                "SELECT COUNT(*) AS c FROM content_reports WHERE status = 'open'"
            ).fetchone()["c"]
            daily_activity: list[dict[str, Any]] = []
            for days_back in range(6, -1, -1):
                bucket_end = now - days_back * 86_400
                bucket_start = bucket_end - 86_400
                posts_in_day = connection.execute(
                    "SELECT COUNT(*) AS c FROM posts WHERE created_at >= ? AND created_at < ?",
                    (bucket_start, bucket_end),
                ).fetchone()["c"]
                users_in_day = connection.execute(
                    "SELECT COUNT(*) AS c FROM users WHERE created_at >= ? AND created_at < ?",
                    (bucket_start, bucket_end),
                ).fetchone()["c"]
                daily_activity.append(
                    {
                        "day_offset": days_back,
                        "posts": posts_in_day,
                        "signups": users_in_day,
                    }
                )
        return {
            "stats": {
                "total_users": total_users,
                "active_24h": active_24h,
                "total_posts": total_posts,
                "total_reels": total_reels,
                "total_stories": total_stories,
                "total_comments": total_comments,
                "total_likes": total_likes,
                "total_messages": total_messages,
                "open_reports": open_reports,
            },
            "daily_activity": daily_activity,
        }

    @app.get("/api/admin/users")
    def admin_list_users(
        q: str = Query(default="", max_length=100),
        limit: int = Query(default=50, ge=1, le=100),
        _admin: dict = Depends(require_admin),
    ):
        term = q.strip()
        with _database_connection(config.database_path) as connection:
            if term:
                rows = connection.execute(
                    """
                    SELECT u.id, u.email, u.username, u.full_name, u.role, u.is_verified,
                           u.created_at, u.deactivated_at, pr.avatar_media_id,
                           (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) AS post_count,
                           (SELECT COUNT(*) FROM follows f WHERE f.followed_id = u.id) AS follower_count
                    FROM users u
                    LEFT JOIN profiles pr ON pr.user_id = u.id
                    WHERE LOWER(u.username) LIKE LOWER(?) OR LOWER(u.full_name) LIKE LOWER(?) OR LOWER(u.email) LIKE LOWER(?)
                    ORDER BY u.id DESC
                    LIMIT ?
                    """,
                    (f"%{term}%", f"%{term}%", f"%{term}%", limit),
                ).fetchall()
            else:
                rows = connection.execute(
                    """
                    SELECT u.id, u.email, u.username, u.full_name, u.role, u.is_verified,
                           u.created_at, u.deactivated_at, pr.avatar_media_id,
                           (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) AS post_count,
                           (SELECT COUNT(*) FROM follows f WHERE f.followed_id = u.id) AS follower_count
                    FROM users u
                    LEFT JOIN profiles pr ON pr.user_id = u.id
                    ORDER BY u.id DESC
                    LIMIT ?
                    """,
                    (limit,),
                ).fetchall()
        return {
            "users": [
                {
                    "id": row["id"],
                    "email": row["email"],
                    "username": row["username"],
                    "full_name": row["full_name"],
                    "role": row["role"],
                    "is_verified": bool(row["is_verified"]),
                    "is_deactivated": row["deactivated_at"] is not None,
                    "created_at": row["created_at"],
                    "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "post_count": row["post_count"],
                    "follower_count": row["follower_count"],
                }
                for row in rows
            ]
        }

    @app.patch("/api/admin/users/{target_user_id}/verify")
    def admin_verify_user(
        target_user_id: int,
        payload: AdminVerifyRequest,
        _admin: dict = Depends(require_admin),
    ):
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            updated = connection.execute(
                "UPDATE users SET is_verified = ? WHERE id = ?",
                (1 if payload.is_verified else 0, target_user_id),
            ).rowcount
            if not updated:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
            connection.commit()
        return {"user_id": target_user_id, "is_verified": payload.is_verified}

    @app.get("/api/admin/reports")
    def admin_list_reports(
        status_filter: str = Query(default="open", alias="status"),
        _admin: dict = Depends(require_admin),
    ):
        if status_filter not in {"open", "resolved", "dismissed", "all"}:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid report status")
        with _database_connection(config.database_path) as connection:
            if status_filter == "all":
                rows = connection.execute(
                    """
                    SELECT r.id, r.reporter_id, u.username AS reporter_username, r.target_type,
                           r.target_id, r.reason, r.details, r.status, r.created_at, r.resolved_at
                    FROM content_reports r
                    JOIN users u ON u.id = r.reporter_id
                    ORDER BY r.created_at DESC
                    LIMIT 100
                    """
                ).fetchall()
            else:
                rows = connection.execute(
                    """
                    SELECT r.id, r.reporter_id, u.username AS reporter_username, r.target_type,
                           r.target_id, r.reason, r.details, r.status, r.created_at, r.resolved_at
                    FROM content_reports r
                    JOIN users u ON u.id = r.reporter_id
                    WHERE r.status = ?
                    ORDER BY r.created_at DESC
                    LIMIT 100
                    """,
                    (status_filter,),
                ).fetchall()
        return {"reports": [dict(row) for row in rows]}

    @app.patch("/api/admin/reports/{report_id}")
    def admin_resolve_report(
        report_id: int,
        payload: ReportResolveRequest,
        admin: dict = Depends(require_admin),
    ):
        now = int(time.time())
        storage_to_delete: str | None = None
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            report = connection.execute(
                "SELECT id, target_type, target_id FROM content_reports WHERE id = ?",
                (report_id,),
            ).fetchone()
            if report is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found")
            if payload.remove_content and report["target_type"] in {"post", "reel"}:
                post = connection.execute(
                    "SELECT media_id FROM posts WHERE id = ?", (report["target_id"],)
                ).fetchone()
                connection.execute("DELETE FROM posts WHERE id = ?", (report["target_id"],))
                if post and post["media_id"]:
                    media = connection.execute(
                        """
                        SELECT storage_name FROM media_assets ma
                        WHERE ma.id = ?
                          AND NOT EXISTS (SELECT 1 FROM posts WHERE media_id = ma.id)
                          AND NOT EXISTS (SELECT 1 FROM stories WHERE media_id = ma.id)
                          AND NOT EXISTS (SELECT 1 FROM profiles WHERE avatar_media_id = ma.id)
                        """,
                        (post["media_id"],),
                    ).fetchone()
                    if media:
                        connection.execute("DELETE FROM media_assets WHERE id = ?", (post["media_id"],))
                        storage_to_delete = media["storage_name"]
            elif payload.remove_content and report["target_type"] == "comment":
                connection.execute("DELETE FROM comments WHERE id = ?", (report["target_id"],))
            connection.execute(
                """
                UPDATE content_reports
                SET status = ?, resolved_at = ?, resolved_by = ?
                WHERE id = ?
                """,
                (payload.status, now, admin["id"], report_id),
            )
            connection.commit()
        if storage_to_delete:
            _delete_stored_media(config, storage_to_delete)
        return {"report_id": report_id, "status": payload.status, "content_removed": bool(payload.remove_content)}

    @app.delete("/api/comments/{comment_id}")
    def delete_comment(comment_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                """
                SELECT c.id, c.author_id, p.author_id AS post_author_id
                FROM comments c
                JOIN posts p ON p.id = c.post_id
                WHERE c.id = ?
                """,
                (comment_id,),
            ).fetchone()
            if row is None or (row["author_id"] != user["id"] and row["post_author_id"] != user["id"]):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found")
            connection.execute("DELETE FROM comments WHERE id = ?", (comment_id,))
            connection.commit()
        return {"deleted": True}

    @app.api_route("/api/media/{media_id}", methods=["GET", "HEAD"])
    def get_media(media_id: str, request: Request, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            media = connection.execute(
                """
                SELECT ma.storage_name, ma.content_type, ma.byte_size, ma.owner_id,
                       EXISTS(SELECT 1 FROM messages dm WHERE dm.media_id = ma.id) AS is_message_attachment,
                       EXISTS(SELECT 1 FROM posts post WHERE post.media_id = ma.id) AS is_post_media,
                       EXISTS(SELECT 1 FROM stories story WHERE story.media_id = ma.id) AS is_story_media,
                       EXISTS(SELECT 1 FROM profiles profile WHERE profile.avatar_media_id = ma.id) AS is_profile_avatar,
                       EXISTS(
                           SELECT 1 FROM messages dm
                           WHERE dm.media_id = ma.id AND (dm.sender_id = ? OR dm.recipient_id = ?)
                             AND EXISTS(
                                 SELECT 1 FROM users sender
                                 WHERE sender.id = dm.sender_id
                                   AND sender.deactivated_at IS NULL
                                   AND sender.deletion_requested_at IS NULL
                             )
                             AND EXISTS(
                                 SELECT 1 FROM users recipient
                                 WHERE recipient.id = dm.recipient_id
                                   AND recipient.deactivated_at IS NULL
                                   AND recipient.deletion_requested_at IS NULL
                             )
                             AND NOT EXISTS (
                                 SELECT 1 FROM message_hidden_for mh
                                 WHERE mh.message_id = dm.id AND mh.user_id = ?
                             )
                             AND NOT EXISTS(
                                 SELECT 1 FROM user_blocks b
                                 WHERE (b.blocker_id = dm.sender_id AND b.blocked_id = dm.recipient_id)
                                    OR (b.blocker_id = dm.recipient_id AND b.blocked_id = dm.sender_id)
                             )
                       ) AS can_view_message_attachment
                FROM media_assets ma
                JOIN users owner ON owner.id = ma.owner_id
                WHERE ma.id = ? AND owner.deactivated_at IS NULL
                  AND owner.deletion_requested_at IS NULL
                """,
                (user["id"], user["id"], user["id"], media_id),
            ).fetchone()
            can_view_content = True
            can_view_avatar = True
            if media is not None and (media["is_post_media"] or media["is_story_media"]):
                can_view_content = _can_view_profile_content(connection, media["owner_id"], user["id"])
            elif media is not None and media["is_profile_avatar"]:
                can_view_avatar = not _is_blocked(connection, media["owner_id"], user["id"])
        if (
            media is None
            or (media["is_message_attachment"] and not media["can_view_message_attachment"])
            or not can_view_content
            or not can_view_avatar
            or (
                media["owner_id"] != user["id"]
                and not media["is_message_attachment"]
                and not media["is_post_media"]
                and not media["is_story_media"]
                and not media["is_profile_avatar"]
            )
            or Path(media["storage_name"]).name != media["storage_name"]
        ):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media not found")

        range_header = request.headers.get("range")
        base_headers = {
            "Cache-Control": "private, max-age=86400",
            "Accept-Ranges": "bytes",
        }

        if _s3_enabled(config):
            client = _s3_client(config)
            object_key = _s3_object_key(config, media["storage_name"])
            try:
                head = client.head_object(Bucket=config.s3_bucket, Key=object_key)
            except Exception as exc:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media not found") from exc

            total_size = int(head.get("ContentLength") or media["byte_size"] or 0)
            if range_header:
                byte_range = _parse_byte_range(range_header, total_size)
                if byte_range is None:
                    return Response(
                        status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE,
                        headers={**base_headers, "Content-Range": f"bytes */{total_size}"},
                    )
                start, end = byte_range
                headers = {
                    **base_headers,
                    "Content-Range": f"bytes {start}-{end}/{total_size}",
                    "Content-Length": str(end - start + 1),
                }
                if request.method == "HEAD":
                    return Response(status_code=status.HTTP_206_PARTIAL_CONTENT, media_type=media["content_type"], headers=headers)
                obj = client.get_object(Bucket=config.s3_bucket, Key=object_key, Range=f"bytes={start}-{end}")
                return StreamingResponse(
                    _iter_s3_body(obj["Body"]),
                    status_code=status.HTTP_206_PARTIAL_CONTENT,
                    media_type=media["content_type"],
                    headers=headers,
                )

            headers = {**base_headers, "Content-Length": str(total_size)}
            if request.method == "HEAD":
                return Response(status_code=status.HTTP_200_OK, media_type=media["content_type"], headers=headers)
            obj = client.get_object(Bucket=config.s3_bucket, Key=object_key)
            return StreamingResponse(
                _iter_s3_body(obj["Body"]),
                status_code=status.HTTP_200_OK,
                media_type=media["content_type"],
                headers=headers,
            )

        media_path = _media_root(config) / media["storage_name"]
        if not media_path.is_file():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media not found")

        total_size = media_path.stat().st_size
        if range_header:
            byte_range = _parse_byte_range(range_header, total_size)
            if byte_range is None:
                return Response(
                    status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE,
                    headers={**base_headers, "Content-Range": f"bytes */{total_size}"},
                )
            start, end = byte_range
            headers = {
                **base_headers,
                "Content-Range": f"bytes {start}-{end}/{total_size}",
                "Content-Length": str(end - start + 1),
            }
            if request.method == "HEAD":
                return Response(status_code=status.HTTP_206_PARTIAL_CONTENT, media_type=media["content_type"], headers=headers)
            return StreamingResponse(
                _iter_file_range(media_path, start, end),
                status_code=status.HTTP_206_PARTIAL_CONTENT,
                media_type=media["content_type"],
                headers=headers,
            )

        headers = {**base_headers, "Content-Length": str(total_size)}
        if request.method == "HEAD":
            return Response(status_code=status.HTTP_200_OK, media_type=media["content_type"], headers=headers)
        return StreamingResponse(
            _iter_file_range(media_path, 0, total_size - 1) if total_size > 0 else iter(()),
            status_code=status.HTTP_200_OK,
            media_type=media["content_type"],
            headers=headers,
        )

    @app.post("/api/presence/heartbeat")
    def heartbeat_presence(user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute(
                """
                INSERT INTO user_presence(user_id, last_seen_at) VALUES (?, ?)
                ON CONFLICT(user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at
                """,
                (user["id"], now),
            )
        return {"online": True}

    @app.delete("/api/presence")
    def clear_presence(user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute("DELETE FROM user_presence WHERE user_id = ?", (user["id"],))
        return {"online": False}

    @app.post("/api/push-tokens")
    def register_push_token(payload: PushTokenRequest, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute(
                """
                INSERT INTO push_tokens(token, user_id, updated_at) VALUES (?, ?, ?)
                ON CONFLICT(token) DO UPDATE SET
                    user_id = excluded.user_id,
                    updated_at = excluded.updated_at
                """,
                (payload.token, user["id"], int(time.time())),
            )
        return {
            "registered": True,
            "push_enabled": _load_firebase_service_account(config) is not None,
        }

    @app.delete("/api/push-tokens")
    def unregister_push_token(payload: PushTokenRequest, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            result = connection.execute(
                "DELETE FROM push_tokens WHERE token = ? AND user_id = ?",
                (payload.token, user["id"]),
            )
        return {"removed": result.rowcount > 0}

    @app.get("/api/messages/users")
    def list_message_users(user: dict = Depends(current_user)):
        online_since = int(time.time()) - 60
        with _database_connection(config.database_path) as connection:
            rows = connection.execute(
                """
                SELECT u.id, u.username, u.full_name, p.avatar_media_id,
                       CASE WHEN up.last_seen_at >= ? THEN 1 ELSE 0 END AS is_online
                FROM users u
                LEFT JOIN profiles p ON p.user_id = u.id
                LEFT JOIN user_presence up ON up.user_id = u.id
                WHERE u.deactivated_at IS NULL
                  AND u.deletion_requested_at IS NULL
                  AND (
                      EXISTS(
                          SELECT 1 FROM follows f
                          WHERE f.follower_id = ? AND f.followed_id = u.id
                      )
                      OR EXISTS(
                          SELECT 1 FROM messages dm
                          WHERE ((dm.sender_id = ? AND dm.recipient_id = u.id)
                             OR (dm.sender_id = u.id AND dm.recipient_id = ?))
                            AND NOT EXISTS(
                                SELECT 1 FROM message_hidden_for mh
                                WHERE mh.message_id = dm.id AND mh.user_id = ?
                            )
                      )
                  )
                  AND NOT EXISTS(
                      SELECT 1 FROM user_blocks b
                      WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
                         OR (b.blocker_id = u.id AND b.blocked_id = ?)
                  )
                ORDER BY lower(u.full_name) LIMIT 500
                """,
                (online_since, user["id"], user["id"], user["id"], user["id"], user["id"], user["id"]),
            ).fetchall()
        return {
            "users": [
                {
                    "id": row["id"],
                    "username": row["username"],
                    "full_name": row["full_name"],
                    "avatar_url": f"/api/media/{row['avatar_media_id']}" if row["avatar_media_id"] else None,
                    "is_online": bool(row["is_online"]),
                }
                for row in rows
            ]
        }

    @app.get("/api/messages")
    def list_messages(
        with_user_id: int = Query(gt=0),
        limit: int = Query(default=100, ge=1, le=100),
        user: dict = Depends(current_user),
    ):
        if with_user_id == user["id"]:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Cannot message yourself")
        with _database_connection(config.database_path) as connection:
            if _is_blocked(connection, user["id"], with_user_id):
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
            follows_recipient = connection.execute(
                """
                SELECT 1 FROM follows f JOIN users recipient ON recipient.id = f.followed_id
                WHERE f.follower_id = ? AND f.followed_id = ?
                  AND recipient.deactivated_at IS NULL
                  AND recipient.deletion_requested_at IS NULL
                """,
                (user["id"], with_user_id),
            ).fetchone()
            if follows_recipient is None:
                previous_message = connection.execute(
                    """
                    SELECT 1 FROM messages m
                    WHERE ((m.sender_id = ? AND m.recipient_id = ?)
                       OR (m.sender_id = ? AND m.recipient_id = ?))
                      AND NOT EXISTS(
                          SELECT 1 FROM message_hidden_for mh
                          WHERE mh.message_id = m.id AND mh.user_id = ?
                      )
                    LIMIT 1
                    """,
                    (user["id"], with_user_id, with_user_id, user["id"], user["id"]),
                ).fetchone()
                if previous_message is None:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Follow this user before viewing messages",
                    )
            rows = connection.execute(
                """
                SELECT m.id, m.sender_id, m.recipient_id, m.body, m.created_at,
                       m.reply_to_id, m.edited_at, m.read_at,
                       ma.id AS attachment_id, ma.content_type AS media_type,
                       rm.sender_id AS reply_sender_id, rm.body AS reply_body, rma.content_type AS reply_media_type
                FROM messages m
                JOIN users sender ON sender.id = m.sender_id
                JOIN users recipient ON recipient.id = m.recipient_id
                LEFT JOIN media_assets ma ON ma.id = m.media_id
                LEFT JOIN messages rm ON rm.id = m.reply_to_id
                LEFT JOIN media_assets rma ON rma.id = rm.media_id
                WHERE ((m.sender_id = ? AND m.recipient_id = ?)
                   OR (m.sender_id = ? AND m.recipient_id = ?))
                  AND sender.deactivated_at IS NULL AND sender.deletion_requested_at IS NULL
                  AND recipient.deactivated_at IS NULL AND recipient.deletion_requested_at IS NULL
                  AND NOT EXISTS (
                      SELECT 1 FROM message_hidden_for mh
                      WHERE mh.message_id = m.id AND mh.user_id = ?
                  )
                ORDER BY m.id DESC LIMIT ?
                """,
                (user["id"], with_user_id, with_user_id, user["id"], user["id"], limit),
            ).fetchall()
            ordered_rows = list(reversed(rows))
            msg_ids = [row["id"] for row in ordered_rows]
            reactions_by_msg: dict[int, list[dict[str, Any]]] = {}
            if msg_ids:
                placeholders = ",".join("?" for _ in msg_ids)
                reaction_rows = connection.execute(
                    f"""
                    SELECT message_id, user_id, emoji
                    FROM message_reactions
                    WHERE message_id IN ({placeholders})
                    ORDER BY created_at ASC
                    """,
                    tuple(msg_ids),
                ).fetchall()
                grouped: dict[int, dict[str, dict[str, Any]]] = {}
                for rr in reaction_rows:
                    bucket = grouped.setdefault(rr["message_id"], {})
                    entry = bucket.setdefault(rr["emoji"], {"emoji": rr["emoji"], "count": 0, "reacted_by_me": False})
                    entry["count"] += 1
                    if rr["user_id"] == user["id"]:
                        entry["reacted_by_me"] = True
                for mid, bucket in grouped.items():
                    reactions_by_msg[mid] = list(bucket.values())
        return {
            "messages": [
                {
                    "id": row["id"],
                    "sender_id": row["sender_id"],
                    "recipient_id": row["recipient_id"],
                    "body": row["body"],
                    "created_at": row["created_at"],
                    "edited_at": row["edited_at"],
                    "read_at": row["read_at"],
                    "media_url": f"/api/media/{row['attachment_id']}" if row["attachment_id"] else None,
                    "media_type": row["media_type"],
                    "reply_to": (
                        {
                            "id": row["reply_to_id"],
                            "sender_id": row["reply_sender_id"],
                            "body": row["reply_body"] or "",
                            "media_type": row["reply_media_type"],
                        }
                        if row["reply_to_id"] and row["reply_sender_id"] is not None
                        else None
                    ),
                    "reactions": reactions_by_msg.get(row["id"], []),
                }
                for row in ordered_rows
            ]
        }

    @app.post("/api/messages/read")
    def mark_messages_read(payload: MessagesReadRequest, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            updated = connection.execute(
                """
                UPDATE messages SET read_at = ?
                WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL
                """,
                (now, payload.with_user_id, user["id"]),
            ).rowcount
            connection.commit()
        return {"marked_read": updated, "read_at": now}

    @app.patch("/api/messages/{message_id}")
    def edit_message(message_id: int, payload: MessageUpdateRequest, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            updated = connection.execute(
                "UPDATE messages SET body = ?, edited_at = ? WHERE id = ? AND sender_id = ?",
                (payload.body, now, message_id, user["id"]),
            ).rowcount
            if not updated:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
            connection.commit()
        return {"id": message_id, "body": payload.body, "edited_at": now}

    @app.put("/api/messages/{message_id}/reaction")
    def react_to_message(message_id: int, payload: MessageReactionRequest, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            msg = connection.execute(
                "SELECT id FROM messages WHERE id = ? AND (sender_id = ? OR recipient_id = ?)",
                (message_id, user["id"], user["id"]),
            ).fetchone()
            if msg is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
            connection.execute(
                """
                INSERT INTO message_reactions(message_id, user_id, emoji, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(message_id, user_id) DO UPDATE SET
                    emoji = excluded.emoji,
                    created_at = excluded.created_at
                """,
                (message_id, user["id"], payload.emoji, now),
            )
            reaction_rows = connection.execute(
                "SELECT user_id, emoji FROM message_reactions WHERE message_id = ? ORDER BY created_at ASC",
                (message_id,),
            ).fetchall()
            connection.commit()
        bucket: dict[str, dict[str, Any]] = {}
        for rr in reaction_rows:
            entry = bucket.setdefault(rr["emoji"], {"emoji": rr["emoji"], "count": 0, "reacted_by_me": False})
            entry["count"] += 1
            if rr["user_id"] == user["id"]:
                entry["reacted_by_me"] = True
        return {"message_id": message_id, "reactions": list(bucket.values())}

    @app.delete("/api/messages/{message_id}/reaction")
    def unreact_message(message_id: int, user: dict = Depends(current_user)):
        with _database_connection(config.database_path) as connection:
            connection.execute(
                "DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?",
                (message_id, user["id"]),
            )
            reaction_rows = connection.execute(
                "SELECT user_id, emoji FROM message_reactions WHERE message_id = ? ORDER BY created_at ASC",
                (message_id,),
            ).fetchall()
            connection.commit()
        bucket: dict[str, dict[str, Any]] = {}
        for rr in reaction_rows:
            entry = bucket.setdefault(rr["emoji"], {"emoji": rr["emoji"], "count": 0, "reacted_by_me": False})
            entry["count"] += 1
            if rr["user_id"] == user["id"]:
                entry["reacted_by_me"] = True
        return {"message_id": message_id, "reactions": list(bucket.values())}

    @app.delete("/api/messages/conversations/{other_user_id}")
    def hide_conversation_for_me(other_user_id: int, user: dict = Depends(current_user)):
        if other_user_id == user["id"]:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Cannot delete your own conversation")
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            has_conversation = connection.execute(
                """
                SELECT 1 FROM messages
                WHERE (sender_id = ? AND recipient_id = ?)
                   OR (sender_id = ? AND recipient_id = ?)
                LIMIT 1
                """,
                (user["id"], other_user_id, other_user_id, user["id"]),
            ).fetchone()
            if has_conversation is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
            connection.execute(
                """
                INSERT OR IGNORE INTO message_hidden_for(message_id, user_id, hidden_at)
                SELECT id, ?, ? FROM messages
                WHERE (sender_id = ? AND recipient_id = ?)
                   OR (sender_id = ? AND recipient_id = ?)
                """,
                (user["id"], now, user["id"], other_user_id, other_user_id, user["id"]),
            )
            connection.commit()
        return {"deleted": True, "scope": "me"}

    @app.delete("/api/messages/{message_id}/for-me")
    def hide_message_for_me(message_id: int, user: dict = Depends(current_user)):
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            message = connection.execute(
                """
                SELECT id FROM messages
                WHERE id = ? AND (sender_id = ? OR recipient_id = ?)
                """,
                (message_id, user["id"], user["id"]),
            ).fetchone()
            if message is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
            connection.execute(
                "INSERT OR IGNORE INTO message_hidden_for(message_id, user_id, hidden_at) VALUES (?, ?, ?)",
                (message_id, user["id"], now),
            )
            connection.commit()
        return {"deleted": True, "scope": "me"}

    @app.delete("/api/messages/{message_id}")
    def delete_message_for_everyone(message_id: int, user: dict = Depends(current_user)):
        storage_name: str | None = None
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            message = connection.execute(
                "SELECT media_id FROM messages WHERE id = ? AND sender_id = ?",
                (message_id, user["id"]),
            ).fetchone()
            if message is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
            connection.execute(
                "DELETE FROM messages WHERE id = ? AND sender_id = ?",
                (message_id, user["id"]),
            )
            if message["media_id"]:
                media = connection.execute(
                    """
                    SELECT storage_name FROM media_assets ma
                    WHERE ma.id = ? AND ma.owner_id = ?
                      AND NOT EXISTS (SELECT 1 FROM posts WHERE media_id = ma.id)
                      AND NOT EXISTS (SELECT 1 FROM stories WHERE media_id = ma.id)
                      AND NOT EXISTS (SELECT 1 FROM messages WHERE media_id = ma.id)
                      AND NOT EXISTS (SELECT 1 FROM profiles WHERE avatar_media_id = ma.id)
                    """,
                    (message["media_id"], user["id"]),
                ).fetchone()
                if media is not None:
                    connection.execute("DELETE FROM media_assets WHERE id = ?", (message["media_id"],))
                    storage_name = media["storage_name"]
            connection.commit()

        if storage_name:
            _delete_stored_media(config, storage_name)
        return {"deleted": True, "scope": "everyone"}

    @app.post("/api/messages", status_code=status.HTTP_201_CREATED)
    def send_message(payload: MessageCreate, user: dict = Depends(current_user)):
        if payload.recipient_id == user["id"]:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Cannot message yourself")
        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            recipient = connection.execute(
                """
                SELECT id FROM users WHERE id = ?
                  AND deactivated_at IS NULL AND deletion_requested_at IS NULL
                """,
                (payload.recipient_id,),
            ).fetchone()
            if recipient is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipient not found")
            if _is_blocked(connection, user["id"], payload.recipient_id):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipient not found")
            follows_recipient = connection.execute(
                "SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?",
                (user["id"], payload.recipient_id),
            ).fetchone()
            if follows_recipient is None:
                connection.rollback()
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Follow this user before sending messages",
                )
            if not _allow_rate(
                connection, config.auth_hash_secret, "message-send-user", str(user["id"]), now, 60, 60
            ):
                connection.commit()
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Message rate limit reached")
            reply_to_obj = None
            if payload.reply_to_id is not None:
                rm = connection.execute(
                    """
                    SELECT m.id, m.sender_id, m.body, ma.content_type AS media_type
                    FROM messages m
                    LEFT JOIN media_assets ma ON ma.id = m.media_id
                    WHERE m.id = ?
                      AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
                    """,
                    (payload.reply_to_id, user["id"], payload.recipient_id, payload.recipient_id, user["id"]),
                ).fetchone()
                if rm is not None:
                    reply_to_obj = {
                        "id": rm["id"],
                        "sender_id": rm["sender_id"],
                        "body": rm["body"] or "",
                        "media_type": rm["media_type"],
                    }
            cursor = connection.execute(
                "INSERT INTO messages(sender_id, recipient_id, body, reply_to_id, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
                (user["id"], payload.recipient_id, payload.body, reply_to_obj["id"] if reply_to_obj else None, now),
            )
            message = {
                "id": cursor.fetchone()["id"],
                "sender_id": user["id"],
                "recipient_id": payload.recipient_id,
                "body": payload.body,
                "created_at": now,
                "edited_at": None,
                "read_at": None,
                "media_url": None,
                "media_type": None,
                "reply_to": reply_to_obj,
                "reactions": [],
            }
            _create_notification(connection, payload.recipient_id, user["id"], "message", now)
            connection.commit()
        _send_push_notification(config, payload.recipient_id, user["id"], "message")
        return {"message": message}

    @app.post("/api/messages/media", status_code=status.HTTP_201_CREATED)
    async def send_media_message(
        recipient_id: int = Form(gt=0),
        body: str = Form(default="", max_length=MAX_MESSAGE_LENGTH),
        file: UploadFile = File(...),
        user: dict = Depends(current_user),
    ):
        body = body.strip()
        if recipient_id == user["id"]:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Cannot message yourself")

        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            recipient = connection.execute(
                """
                SELECT id FROM users WHERE id = ?
                  AND deactivated_at IS NULL AND deletion_requested_at IS NULL
                """,
                (recipient_id,),
            ).fetchone()
            if recipient is None:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipient not found")
            if _is_blocked(connection, user["id"], recipient_id):
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipient not found")
            follows_recipient = connection.execute(
                "SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?",
                (user["id"], recipient_id),
            ).fetchone()
            if follows_recipient is None:
                connection.rollback()
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Follow this user before sending messages",
                )
            if not _allow_rate(
                connection, config.auth_hash_secret, "message-send-user", str(user["id"]), now, 60, 60
            ):
                connection.commit()
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Message rate limit reached")
            connection.commit()

        stored_media: tuple[str, str, int, Path] | None = None
        committed = False
        try:
            stored_media = await _store_media(file, config)
            content_type = (file.content_type or "").split(";", 1)[0].strip().lower()
            with _database_connection(config.database_path) as connection:
                connection.execute("BEGIN IMMEDIATE")
                if connection.execute(
                    """
                    SELECT id FROM users WHERE id = ?
                      AND deactivated_at IS NULL AND deletion_requested_at IS NULL
                    """,
                    (recipient_id,),
                ).fetchone() is None:
                    connection.rollback()
                    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipient not found")
                if _is_blocked(connection, user["id"], recipient_id):
                    connection.rollback()
                    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipient not found")
                follows_recipient = connection.execute(
                    "SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?",
                    (user["id"], recipient_id),
                ).fetchone()
                if follows_recipient is None:
                    connection.rollback()
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Follow this user before sending messages",
                    )
                connection.execute(
                    """
                    INSERT INTO media_assets(id, owner_id, storage_name, content_type, byte_size, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (stored_media[0], user["id"], stored_media[1], content_type, stored_media[2], now),
                )
                cursor = connection.execute(
                    """
                    INSERT INTO messages(sender_id, recipient_id, body, media_id, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    RETURNING id
                    """,
                    (user["id"], recipient_id, body, stored_media[0], now),
                )
                message_id = cursor.fetchone()["id"]
                _create_notification(connection, recipient_id, user["id"], "message", now)
                connection.commit()
                committed = True
            _send_push_notification(config, recipient_id, user["id"], "message")
            return {
                "message": {
                    "id": message_id,
                    "sender_id": user["id"],
                    "recipient_id": recipient_id,
                    "body": body,
                    "created_at": now,
                    "media_url": f"/api/media/{stored_media[0]}",
                    "media_type": content_type,
                }
            }
        finally:
            if stored_media and not committed:
                _delete_stored_media(config, stored_media[1])
            await file.close()

    @app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
    def register(payload: RegisterRequest, request: Request, response: Response):
        email = payload.email
        now = int(time.time())
        client_ip = request.client.host if request.client else "unknown"
        password_hash = PASSWORD_HASHER.hash(payload.password)
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            allowed = _allow_rate(
                connection, config.auth_hash_secret, "register-ip", client_ip, now, 5, 3600
            )
            if not allowed:
                connection.commit()
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many registration attempts. Try again later.",
                )
            existing_user = connection.execute(
                "SELECT 1 FROM users WHERE lower(email) = lower(?)", (email,)
            ).fetchone()
            if existing_user is not None:
                connection.commit()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An account with this email already exists.",
                )
            username = _available_username(connection, payload.full_name)
            try:
                cursor = connection.execute(
                    """
                    INSERT INTO users(email, full_name, role, created_at, username, password_hash)
                    VALUES (?, ?, 'student', ?, ?, ?)
                    RETURNING id
                    """,
                    (email, payload.full_name, now, username, password_hash),
                )
                user_id = cursor.fetchone()["id"]
                connection.execute(
                    "INSERT INTO profiles(user_id, updated_at) VALUES (?, ?)",
                    (user_id, now),
                )
            except sqlite3.IntegrityError:
                connection.rollback()
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An account with this email already exists.",
                ) from None
            connection.commit()

        user = {
            "id": user_id,
            "username": username,
            "email": email,
            "full_name": payload.full_name,
            "role": "student",
        }
        response.set_cookie(
            key="kshitij_session",
            value=_sign_session(email, config, now),
            max_age=config.jwt_ttl_seconds,
            httponly=True,
            secure=config.environment == "production",
            samesite="strict",
            path="/api",
        )
        return {"user": user, "username": username}

    @app.post("/api/auth/login")
    def login(payload: LoginRequest, request: Request, response: Response):
        now = int(time.time())
        client_ip = request.client.host if request.client else "unknown"
        user: sqlite3.Row | None = None
        _purge_expired_accounts(config, now)
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            allowed = _allow_rate(
                connection, config.auth_hash_secret, "login-username", payload.username, now, 10, 900
            ) and _allow_rate(
                connection, config.auth_hash_secret, "login-ip", client_ip, now, 30, 900
            )
            if not allowed:
                connection.commit()
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many login attempts. Try again later.",
                )
            user = connection.execute(
                """
                SELECT id, username, email, full_name, role, password_hash
                FROM users WHERE lower(username) = lower(?)
                """,
                (payload.username,),
            ).fetchone()
            connection.commit()

        password_hash = user["password_hash"] if user and user["password_hash"] else DUMMY_PASSWORD_HASH
        try:
            PASSWORD_HASHER.verify(password_hash, payload.password)
            password_matches = user is not None and user["password_hash"] is not None
        except (InvalidHashError, VerificationError, VerifyMismatchError):
            password_matches = False
        if not password_matches or user is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password")
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            restored = connection.execute(
                """
                UPDATE users
                SET deactivated_at = NULL, deletion_requested_at = NULL
                WHERE id = ?
                  AND (deletion_requested_at IS NULL OR deletion_requested_at > ?)
                """,
                (user["id"], now - ACCOUNT_DELETION_GRACE_SECONDS),
            ).rowcount == 1
            refreshed_user = connection.execute(
                """
                SELECT id, username, email, full_name, role, session_version
                FROM users WHERE id = ? AND deactivated_at IS NULL
                  AND deletion_requested_at IS NULL
                """,
                (user["id"],),
            ).fetchone()
            connection.commit()
        if not restored or refreshed_user is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password")
        auth_user = {key: refreshed_user[key] for key in ("id", "username", "email", "full_name", "role")}
        response.set_cookie(
            key="kshitij_session",
            value=_sign_session(user["email"], config, now, refreshed_user["session_version"]),
            max_age=config.jwt_ttl_seconds,
            httponly=True,
            secure=config.environment == "production",
            samesite="strict",
            path="/api",
        )
        return {"user": auth_user}

    @app.post("/api/auth/password-reset/request", status_code=status.HTTP_202_ACCEPTED)
    def request_password_reset(
        payload: PasswordResetRequest,
        request: Request,
        background_tasks: BackgroundTasks,
    ):
        if (
            not SENDER_EMAIL_PATTERN.fullmatch(config.mail_from_email)
            or not config.brevo_api_key
        ):
            LOGGER.error("Password reset was requested but Brevo email is not configured.")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Password recovery is not configured yet. Please contact the app owner.",
            )

        now = int(time.time())
        client_ip = request.client.host if request.client else "unknown"
        token: str | None = None
        token_hash: str | None = None
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            allowed = _allow_rate(
                connection, config.auth_hash_secret, "password-reset-request-ip", client_ip, now, 10, 3600
            ) and _allow_rate(
                connection,
                config.auth_hash_secret,
                "password-reset-request-email",
                payload.email,
                now,
                5,
                3600,
            )
            if not allowed:
                connection.commit()
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many password reset requests. Try again later.",
                )
            connection.execute(
                "DELETE FROM password_reset_tokens WHERE expires_at <= ? OR used_at IS NOT NULL",
                (now,),
            )
            account = connection.execute(
                "SELECT id, email FROM users WHERE lower(email) = lower(?)",
                (payload.email,),
            ).fetchone()
            if account is not None:
                token = secrets.token_urlsafe(32)
                token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
                connection.execute(
                    "UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
                    (now, account["id"]),
                )
                connection.execute(
                    """
                    INSERT INTO password_reset_tokens(user_id, token_hash, created_at, expires_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (account["id"], token_hash, now, now + PASSWORD_RESET_TTL_SECONDS),
                )
            connection.commit()

        if token is not None and token_hash is not None:
            reset_url = f"{config.cors_origins[0]}/password-reset?token={token}"
            background_tasks.add_task(
                _deliver_password_reset_email,
                config,
                config.database_path,
                payload.email,
                reset_url,
                token_hash,
            )

        return {
            "message": "If an account matches this Gmail address, we will try to send a reset link. "
            "If no email arrives, try again or contact the app owner."
        }

    @app.post("/api/auth/password-reset/confirm")
    def confirm_password_reset(payload: PasswordResetConfirm, request: Request):
        now = int(time.time())
        client_ip = request.client.host if request.client else "unknown"
        token_hash = hashlib.sha256(payload.token.encode("utf-8")).hexdigest()
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            if not _allow_rate(
                connection, config.auth_hash_secret, "password-reset-confirm-ip", client_ip, now, 20, 3600
            ):
                connection.commit()
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many password reset attempts. Try again later.",
                )
            reset_token = connection.execute(
                """
                SELECT id, user_id FROM password_reset_tokens
                WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
                """,
                (token_hash, now),
            ).fetchone()
            if reset_token is None:
                connection.rollback()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="This reset link is invalid, expired, or already used.",
                )

            password_hash = PASSWORD_HASHER.hash(payload.new_password)
            consumed = connection.execute(
                """
                UPDATE password_reset_tokens SET used_at = ?
                WHERE id = ? AND used_at IS NULL AND expires_at > ?
                """,
                (now, reset_token["id"], now),
            ).rowcount
            if consumed != 1:
                connection.rollback()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="This reset link is invalid, expired, or already used.",
                )
            connection.execute(
                """
                UPDATE users
                SET password_hash = ?, session_version = session_version + 1
                WHERE id = ?
                """,
                (password_hash, reset_token["user_id"]),
            )
            connection.execute(
                """
                UPDATE password_reset_tokens SET used_at = ?
                WHERE user_id = ? AND used_at IS NULL
                """,
                (now, reset_token["user_id"]),
            )
            connection.commit()
        return {"password_reset": True}

    def account_action(
        payload: AccountActionRequest,
        response: Response,
        user: dict,
        *,
        delete_requested: bool,
    ) -> dict[str, int | bool]:
        with _database_connection(config.database_path) as connection:
            stored = connection.execute(
                "SELECT password_hash FROM users WHERE id = ?", (user["id"],)
            ).fetchone()
        password_hash = stored["password_hash"] if stored and stored["password_hash"] else DUMMY_PASSWORD_HASH
        try:
            password_matches = bool(stored and stored["password_hash"]) and PASSWORD_HASHER.verify(
                password_hash, payload.password
            )
        except (InvalidHashError, VerificationError, VerifyMismatchError):
            password_matches = False
        if not password_matches:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect password")

        now = int(time.time())
        with _database_connection(config.database_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            if delete_requested:
                updated = connection.execute(
                    """
                    UPDATE users
                    SET deactivated_at = NULL, deletion_requested_at = ?,
                        session_version = session_version + 1
                    WHERE id = ? AND deactivated_at IS NULL
                      AND deletion_requested_at IS NULL
                    """,
                    (now, user["id"]),
                ).rowcount
            else:
                updated = connection.execute(
                    """
                    UPDATE users
                    SET deactivated_at = ?, deletion_requested_at = NULL,
                        session_version = session_version + 1
                    WHERE id = ? AND deactivated_at IS NULL
                      AND deletion_requested_at IS NULL
                    """,
                    (now, user["id"]),
                ).rowcount
            if updated != 1:
                connection.rollback()
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
            connection.execute("DELETE FROM user_presence WHERE user_id = ?", (user["id"],))
            connection.commit()

        response.delete_cookie(
            key="kshitij_session",
            httponly=True,
            secure=config.environment == "production",
            samesite="strict",
            path="/api",
        )
        if delete_requested:
            return {"deletion_requested_at": now, "grace_period_seconds": ACCOUNT_DELETION_GRACE_SECONDS}
        return {"deactivated": True}

    @app.post("/api/me/deactivate")
    def deactivate_account(
        payload: AccountActionRequest,
        response: Response,
        user: dict = Depends(current_user),
    ):
        return account_action(payload, response, user, delete_requested=False)

    @app.post("/api/me/delete-request")
    def request_account_deletion(
        payload: AccountActionRequest,
        response: Response,
        user: dict = Depends(current_user),
    ):
        return account_action(payload, response, user, delete_requested=True)

    @app.get("/api/auth/me")
    def get_current_user(user: dict = Depends(current_user)):
        return {"user": user}

    @app.post("/api/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
    def logout(request: Request, response: Response, _user: dict = Depends(current_user)):
        token = request.cookies.get("kshitij_session")
        if token:
            with _database_connection(config.database_path) as connection:
                connection.execute(
                    "INSERT OR REPLACE INTO revoked_sessions(session_hash, expires_at) VALUES (?, ?)",
                    (
                        _keyed_hash(config.auth_hash_secret, token),
                        int(time.time()) + config.jwt_ttl_seconds,
                    ),
                )
        response.delete_cookie(
            key="kshitij_session",
            httponly=True,
            secure=config.environment == "production",
            samesite="strict",
            path="/api",
        )
        response.status_code = status.HTTP_204_NO_CONTENT
        return response

    @app.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException):
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail},
            headers=exc.headers,
        )

    frontend_directory = BACKEND_DIR.parent / "dist"
    if (frontend_directory / "index.html").is_file():
        def serve_frontend(request: Request, requested_path: str = ""):
            if requested_path == "api" or requested_path.startswith("api/"):
                return JSONResponse(status_code=404, content={"detail": "Not Found"})
            if request.method != "GET":
                return JSONResponse(status_code=404, content={"detail": "Not Found"})

            requested_file = (frontend_directory / requested_path).resolve()
            if not requested_file.is_relative_to(frontend_directory):
                return JSONResponse(status_code=404, content={"detail": "Not Found"})
            if requested_file.is_file():
                return FileResponse(requested_file)
            return FileResponse(frontend_directory / "index.html")

        app.add_api_route("/", serve_frontend, methods=["GET"], include_in_schema=False)
        app.add_api_route(
            "/{requested_path:path}",
            serve_frontend,
            methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
            include_in_schema=False,
        )

    return app


app = create_app()
