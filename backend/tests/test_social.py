import io
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from PIL import Image
from fastapi.testclient import TestClient

from app.main import Settings, _load_firebase_service_account, create_app


class SocialApiTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        root = Path(self.temporary_directory.name)
        self.database_path = str(root / "auth.sqlite3")
        self.media_path = str(root / "media")
        self.settings = Settings(
            environment="test",
            jwt_secret="test-jwt-secret-that-is-long-enough-123456",
            auth_hash_secret="test-auth-secret-that-is-different-and-long-456",
            database_path=self.database_path,
            jwt_ttl_seconds=900,
            cors_origins=("http://localhost:5173",),
            media_storage_path=self.media_path,
        )
        self.app = create_app(self.settings)
        self.first = TestClient(self.app)
        self.second = TestClient(self.app)
        self.third = TestClient(self.app)

    def tearDown(self):
        self.first.close()
        self.second.close()
        self.third.close()
        self.temporary_directory.cleanup()

    def register(self, client: TestClient, email: str, name: str) -> dict:
        response = client.post(
            "/api/auth/register",
            json={"email": email, "full_name": name, "password": "social-test-password-123"},
        )
        self.assertEqual(response.status_code, 201)
        return response.json()["user"]

    def follow_and_accept(
        self,
        requester_client: TestClient,
        requester: dict,
        target_client: TestClient,
        target: dict,
    ):
        response = requester_client.post(f"/api/users/{target['id']}/follow")
        self.assertEqual(response.status_code, 200)
        if response.json()["requested"]:
            accepted = target_client.post(f"/api/follow-requests/{requester['id']}/accept")
            self.assertEqual(accepted.status_code, 200)
        return response

    @staticmethod
    def png_upload():
        image_buffer = io.BytesIO()
        Image.new("RGB", (4, 4), (30, 80, 140)).save(image_buffer, format="PNG")
        return ("photo.png", image_buffer.getvalue(), "image/png")

    def test_built_website_and_client_routes_are_served(self):
        frontend_index = Path(__file__).resolve().parents[2] / "dist" / "index.html"
        if not frontend_index.is_file():
            self.skipTest("Frontend build is not present")

        home = self.first.get("/")
        self.assertEqual(home.status_code, 200)
        self.assertIn("text/html", home.headers["content-type"])

        client_route = self.first.get("/messages?userId=10")
        self.assertEqual(client_route.status_code, 200)
        self.assertEqual(client_route.content, home.content)

        unknown_api_route = self.first.get("/api/not-a-route")
        self.assertEqual(unknown_api_route.status_code, 404)
        self.assertEqual(unknown_api_route.json()["detail"], "Not Found")

    def test_posts_require_auth_and_text_posts_persist(self):
        self.assertEqual(self.first.get("/api/posts").status_code, 401)
        self.register(self.first, "first@gmail.com", "First Student")

        created = self.first.post(
            "/api/posts",
            data={"kind": "post", "caption": "A persistent text post"},
        )
        self.assertEqual(created.status_code, 201)
        feed = self.first.get("/api/posts")
        self.assertEqual(feed.status_code, 200)
        self.assertEqual(feed.json()["posts"][0]["caption"], "A persistent text post")
        self.assertEqual(feed.json()["posts"][0]["author_name"], "First Student")

    def test_image_upload_is_sanitized_and_served_only_to_authenticated_users(self):
        user = self.register(self.first, "first@gmail.com", "First Student")
        image_buffer = io.BytesIO()
        Image.new("RGB", (4, 4), (30, 80, 140)).save(image_buffer, format="PNG")

        created = self.first.post(
            "/api/posts",
            data={"kind": "post", "caption": "Uploaded photo"},
            files={"file": ("photo.png", image_buffer.getvalue(), "image/png")},
        )
        self.assertEqual(created.status_code, 201)
        post = created.json()["post"]
        self.assertEqual(post["author_id"], user["id"])
        self.assertEqual(post["media_type"], "image/png")
        media = self.first.get(post["media_url"])
        self.assertEqual(media.status_code, 200)
        self.assertEqual(media.headers["content-type"], "image/png")
        self.assertTrue(media.content.startswith(b"\x89PNG\r\n\x1a\n"))
        self.assertEqual(self.second.get(post["media_url"]).status_code, 401)

    def test_invalid_image_content_is_rejected(self):
        self.register(self.first, "first@gmail.com", "First Student")
        response = self.first.post(
            "/api/posts",
            data={"kind": "post", "caption": "Invalid file"},
            files={"file": ("photo.png", b"\x89PNG\r\n\x1a\nnot-an-image", "image/png")},
        )
        self.assertEqual(response.status_code, 415)
        self.assertEqual(self.first.get("/api/posts").json()["posts"], [])

    def test_reels_require_video_and_are_listed_separately(self):
        self.register(self.first, "first@gmail.com", "First Student")
        missing_video = self.first.post("/api/posts", data={"kind": "reel", "caption": "No video"})
        self.assertEqual(missing_video.status_code, 422)

        video = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 24
        created = self.first.post(
            "/api/posts",
            data={"kind": "reel", "caption": "First reel"},
            files={"file": ("clip.mp4", video, "video/mp4")},
        )
        self.assertEqual(created.status_code, 201)
        reels = self.first.get("/api/posts?kind=reel")
        self.assertEqual(reels.status_code, 200)
        self.assertEqual(reels.json()["posts"][0]["caption"], "First reel")
        self.assertEqual(reels.json()["posts"][0]["media_type"], "video/mp4")
        requested = self.first.get(f"/api/posts?kind=reel&post_id={reels.json()['posts'][0]['id']}")
        self.assertEqual([item["id"] for item in requested.json()["posts"]], [reels.json()["posts"][0]["id"]])

    def test_owner_can_delete_posts_and_reels_but_other_users_cannot(self):
        owner = self.register(self.first, "owner@gmail.com", "Post Owner")
        follower = self.register(self.second, "follower@gmail.com", "Follower")
        self.register(self.third, "outsider@gmail.com", "Outsider")
        self.follow_and_accept(self.second, follower, self.first, owner)

        post = self.first.post(
            "/api/posts",
            data={"kind": "post", "caption": "Delete this post"},
            files={"file": self.png_upload()},
        ).json()["post"]
        video = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 24
        reel = self.first.post(
            "/api/posts",
            data={"kind": "reel", "caption": "Delete this reel"},
            files={"file": ("clip.mp4", video, "video/mp4")},
        ).json()["post"]
        self.second.post(f"/api/posts/{post['id']}/likes")
        self.second.post(f"/api/posts/{post['id']}/comments", json={"body": "A comment"})

        self.assertEqual(self.third.delete(f"/api/posts/{post['id']}").status_code, 404)
        self.assertEqual(self.second.delete(f"/api/posts/{reel['id']}").status_code, 404)
        self.assertEqual(self.first.get(post["media_url"]).status_code, 200)

        self.assertEqual(self.first.delete(f"/api/posts/{post['id']}").json(), {"deleted": True})
        self.assertEqual(self.first.get(post["media_url"]).status_code, 404)
        remaining_posts = self.first.get(f"/api/posts?author_id={owner['id']}").json()["posts"]
        self.assertEqual([item["id"] for item in remaining_posts], [reel["id"]])
        with closing(sqlite3.connect(self.database_path)) as connection:
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM post_likes WHERE post_id = ?", (post["id"],)).fetchone()[0], 0)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM comments WHERE post_id = ?", (post["id"],)).fetchone()[0], 0)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM notifications WHERE post_id = ?", (post["id"],)).fetchone()[0], 0)

        self.assertEqual(self.first.delete(f"/api/posts/{reel['id']}").json(), {"deleted": True})
        self.assertEqual(self.first.get(reel["media_url"]).status_code, 404)
        self.assertEqual(self.first.get(f"/api/posts?author_id={owner['id']}").json()["posts"], [])

    def test_messages_persist_between_accounts_and_are_private_to_the_pair(self):
        sender = self.register(self.first, "first@gmail.com", "First Student")
        recipient = self.register(self.second, "second@gmail.com", "Second Student")
        self.follow_and_accept(self.first, sender, self.second, recipient)
        self.follow_and_accept(self.second, recipient, self.first, sender)

        sent = self.first.post(
            "/api/messages",
            json={"recipient_id": recipient["id"], "body": "Hello from the first account"},
        )
        self.assertEqual(sent.status_code, 201)
        incoming = self.second.get(f"/api/messages?with_user_id={sender['id']}")
        self.assertEqual(incoming.status_code, 200)
        self.assertEqual(incoming.json()["messages"][0]["body"], "Hello from the first account")
        notification = self.second.get("/api/notifications").json()["notifications"][0]
        self.assertEqual(notification["kind"], "message")
        self.assertEqual(notification["actor"]["id"], sender["id"])
        self.assertEqual(self.first.get(f"/api/messages?with_user_id={recipient['id']}").json()["messages"][0]["id"], sent.json()["message"]["id"])

    def test_message_contacts_and_sending_are_limited_to_followed_users(self):
        first_user = self.register(self.first, "first@gmail.com", "First Student")
        followed = self.register(self.second, "followed@gmail.com", "Followed Student")
        self.follow_and_accept(self.first, first_user, self.second, followed)

        users = self.first.get("/api/messages/users").json()["users"]
        self.assertEqual([item["id"] for item in users], [followed["id"]])

        new_user = self.register(self.third, "new-user@gmail.com", "New Student")
        users = self.first.get("/api/messages/users").json()["users"]
        self.assertEqual([item["id"] for item in users], [followed["id"]])
        self.assertEqual(
            self.first.post(
                "/api/messages",
                json={"recipient_id": new_user["id"], "body": "Hello"},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.first.get(f"/api/messages?with_user_id={new_user['id']}").status_code,
            403,
        )
        self.assertEqual(
            self.first.post(
                "/api/messages/media",
                data={"recipient_id": str(new_user["id"])},
                files={"file": self.png_upload()},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.first.delete(f"/api/users/{followed['id']}/follow").json(),
            {"following": False, "requested": False},
        )
        self.assertEqual(self.first.get("/api/messages/users").json()["users"], [])
        self.assertEqual(
            self.first.get(f"/api/messages?with_user_id={followed['id']}").status_code,
            403,
        )

    def test_push_tokens_are_bound_to_the_current_account_and_can_be_removed(self):
        self.register(self.first, "first@gmail.com", "First Student")
        self.register(self.second, "second@gmail.com", "Second Student")
        token = f"fcm-test-token-{'x' * 24}"

        registered = self.first.post("/api/push-tokens", json={"token": token})
        self.assertEqual(registered.status_code, 200)
        self.assertEqual(registered.json(), {"registered": True, "push_enabled": False})

        transferred = self.second.post("/api/push-tokens", json={"token": token})
        self.assertEqual(transferred.status_code, 200)
        self.assertEqual(
            self.first.request("DELETE", "/api/push-tokens", json={"token": token}).json(),
            {"removed": False},
        )
        self.assertEqual(
            self.second.request("DELETE", "/api/push-tokens", json={"token": token}).json(),
            {"removed": True},
        )

    def test_push_token_registration_recognizes_service_account_file(self):
        credentials_path = Path(self.temporary_directory.name) / "firebase.json"
        credentials_path.write_text('{"source":"file"}', encoding="utf-8")
        file_app = create_app(
            replace(self.settings, firebase_service_account_file=str(credentials_path))
        )
        file_client = TestClient(file_app)
        try:
            self.register(file_client, "file-config@gmail.com", "File Config")
            response = file_client.post(
                "/api/push-tokens",
                json={"token": f"fcm-test-token-{'y' * 24}"},
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(
                response.json(),
                {"registered": True, "push_enabled": True},
            )
        finally:
            file_client.close()

    def test_firebase_service_account_file_is_used_and_inline_json_takes_precedence(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            credentials_path = Path(temporary_directory) / "firebase.json"
            credentials_path.write_text('{"source":"file"}', encoding="utf-8")
            file_settings = replace(
                self.settings,
                firebase_service_account_file=str(credentials_path),
            )
            self.assertEqual(
                _load_firebase_service_account(file_settings),
                {"source": "file"},
            )

            inline_settings = replace(
                file_settings,
                firebase_service_account_json='{"source":"inline"}',
            )
            self.assertEqual(
                _load_firebase_service_account(inline_settings),
                {"source": "inline"},
            )

    def test_image_and_video_messages_persist_with_their_attachments(self):
        sender = self.register(self.first, "sender@gmail.com", "Message Sender")
        recipient = self.register(self.second, "recipient@gmail.com", "Message Recipient")
        self.register(self.third, "outsider@gmail.com", "Outsider")
        self.follow_and_accept(self.first, sender, self.second, recipient)
        self.follow_and_accept(self.second, recipient, self.first, sender)

        image = self.first.post(
            "/api/messages/media",
            data={"recipient_id": str(recipient["id"])},
            files={"file": self.png_upload()},
        )
        self.assertEqual(image.status_code, 201)
        image_message = image.json()["message"]
        self.assertEqual(image_message["body"], "")
        self.assertEqual(image_message["media_type"], "image/png")
        self.assertEqual(self.second.get(image_message["media_url"]).status_code, 200)
        self.assertEqual(self.third.get(image_message["media_url"]).status_code, 404)

        video_bytes = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 24
        video = self.first.post(
            "/api/messages/media",
            data={"recipient_id": str(recipient["id"]), "body": "Watch this"},
            files={"file": ("clip.mp4", video_bytes, "video/mp4")},
        )
        self.assertEqual(video.status_code, 201)
        video_message = video.json()["message"]
        self.assertEqual(video_message["body"], "Watch this")
        self.assertEqual(video_message["media_type"], "video/mp4")

        conversation = self.second.get(f"/api/messages?with_user_id={sender['id']}").json()["messages"]
        self.assertEqual([message["id"] for message in conversation], [image_message["id"], video_message["id"]])
        self.assertEqual(conversation[0]["media_url"], image_message["media_url"])
        self.assertEqual(conversation[1]["media_type"], "video/mp4")

    def test_messages_can_be_deleted_for_me_or_everyone(self):
        sender = self.register(self.first, "sender@gmail.com", "Message Sender")
        recipient = self.register(self.second, "recipient@gmail.com", "Message Recipient")
        self.register(self.third, "outsider@gmail.com", "Outsider")
        self.follow_and_accept(self.first, sender, self.second, recipient)
        self.follow_and_accept(self.second, recipient, self.first, sender)

        text_message = self.first.post(
            "/api/messages",
            json={"recipient_id": recipient["id"], "body": "Hide this for me first"},
        ).json()["message"]
        self.assertEqual(self.second.delete(f"/api/messages/{text_message['id']}").status_code, 404)
        self.assertEqual(self.third.delete(f"/api/messages/{text_message['id']}/for-me").status_code, 404)

        self.assertEqual(
            self.second.delete(f"/api/messages/{text_message['id']}/for-me").json(),
            {"deleted": True, "scope": "me"},
        )
        self.assertEqual(self.second.get(f"/api/messages?with_user_id={sender['id']}").json()["messages"], [])
        self.assertEqual(
            [item["id"] for item in self.first.get(f"/api/messages?with_user_id={recipient['id']}").json()["messages"]],
            [text_message["id"]],
        )
        self.assertEqual(
            self.first.delete(f"/api/messages/{text_message['id']}").json(),
            {"deleted": True, "scope": "everyone"},
        )
        self.assertEqual(self.first.get(f"/api/messages?with_user_id={recipient['id']}").json()["messages"], [])

        attachment = self.first.post(
            "/api/messages/media",
            data={"recipient_id": str(recipient["id"])},
            files={"file": self.png_upload()},
        ).json()["message"]
        self.assertEqual(self.second.get(attachment["media_url"]).status_code, 200)
        self.assertEqual(self.second.delete(f"/api/messages/{attachment['id']}/for-me").status_code, 200)
        self.assertEqual(self.second.get(attachment["media_url"]).status_code, 404)
        self.assertEqual(self.first.get(attachment["media_url"]).status_code, 200)

        self.assertEqual(self.first.delete(f"/api/messages/{attachment['id']}").status_code, 200)
        self.assertEqual(self.first.get(attachment["media_url"]).status_code, 404)
        self.assertEqual(self.second.get(f"/api/messages?with_user_id={sender['id']}").json()["messages"], [])

    def test_conversation_delete_hides_history_only_for_requesting_account(self):
        first_user = self.register(self.first, "first@gmail.com", "First Student")
        second_user = self.register(self.second, "second@gmail.com", "Second Student")
        self.register(self.third, "third@gmail.com", "Third Student")
        self.follow_and_accept(self.first, first_user, self.second, second_user)
        self.follow_and_accept(self.second, second_user, self.first, first_user)
        first_message = self.first.post(
            "/api/messages",
            json={"recipient_id": second_user["id"], "body": "First message"},
        ).json()["message"]
        second_message = self.second.post(
            "/api/messages",
            json={"recipient_id": first_user["id"], "body": "Second message"},
        ).json()["message"]

        self.assertEqual(
            self.third.delete(f"/api/messages/conversations/{first_user['id']}").status_code,
            404,
        )
        self.assertEqual(
            self.first.delete(f"/api/messages/conversations/{second_user['id']}").json(),
            {"deleted": True, "scope": "me"},
        )
        self.assertEqual(
            self.first.get(f"/api/messages?with_user_id={second_user['id']}").json()["messages"],
            [],
        )
        self.assertEqual(
            [item["id"] for item in self.second.get(f"/api/messages?with_user_id={first_user['id']}").json()["messages"]],
            [first_message["id"], second_message["id"]],
        )

        new_message = self.first.post(
            "/api/messages",
            json={"recipient_id": second_user["id"], "body": "A new conversation"},
        ).json()["message"]
        self.assertEqual(
            [item["id"] for item in self.first.get(f"/api/messages?with_user_id={second_user['id']}").json()["messages"]],
            [new_message["id"]],
        )

    def test_presence_heartbeat_marks_users_online_until_stale(self):
        owner = self.register(self.first, "owner@gmail.com", "Presence Owner")
        other = self.register(self.second, "other@gmail.com", "Other User")
        self.follow_and_accept(self.first, owner, self.second, other)

        users = self.first.get("/api/messages/users").json()["users"]
        self.assertFalse(next(item for item in users if item["id"] == other["id"])["is_online"])
        self.assertEqual(self.second.post("/api/presence/heartbeat").json(), {"online": True})
        users = self.first.get("/api/messages/users").json()["users"]
        self.assertTrue(next(item for item in users if item["id"] == other["id"])["is_online"])
        self.assertEqual(self.second.delete("/api/presence").json(), {"online": False})
        users = self.first.get("/api/messages/users").json()["users"]
        self.assertFalse(next(item for item in users if item["id"] == other["id"])["is_online"])

        self.second.post("/api/presence/heartbeat")

        with closing(sqlite3.connect(self.database_path)) as connection:
            connection.execute("UPDATE user_presence SET last_seen_at = 1 WHERE user_id = ?", (other["id"],))
            connection.commit()
        users = self.first.get("/api/messages/users").json()["users"]
        self.assertFalse(next(item for item in users if item["id"] == other["id"])["is_online"])
        self.assertEqual(owner["id"], self.first.get("/api/auth/me").json()["user"]["id"])

    def test_existing_messages_migrate_to_attachment_support(self):
        legacy_database = str(Path(self.temporary_directory.name) / "legacy.sqlite3")
        with closing(sqlite3.connect(legacy_database)) as connection:
            connection.executescript(
                """
                CREATE TABLE users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    email TEXT NOT NULL UNIQUE,
                    full_name TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'student',
                    created_at INTEGER NOT NULL,
                    username TEXT,
                    password_hash TEXT
                );
                INSERT INTO users(id, email, full_name, created_at) VALUES
                    (1, 'sender@gmail.com', 'Legacy Sender', 1),
                    (2, 'recipient@gmail.com', 'Legacy Recipient', 1);
                CREATE TABLE messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
                    created_at INTEGER NOT NULL,
                    CHECK (sender_id <> recipient_id)
                );
                CREATE INDEX idx_messages_pair_id ON messages(sender_id, recipient_id, id DESC);
                CREATE INDEX idx_messages_recipient_id ON messages(recipient_id, sender_id, id DESC);
                INSERT INTO messages(sender_id, recipient_id, body, created_at)
                    VALUES (1, 2, 'Keep this message', 2);
                CREATE TABLE notifications (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    kind TEXT NOT NULL CHECK (kind IN ('follow', 'like', 'comment')),
                    post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,
                    created_at INTEGER NOT NULL,
                    read_at INTEGER,
                    CHECK (recipient_id <> actor_id)
                );
                CREATE INDEX idx_notifications_recipient_created
                    ON notifications(recipient_id, created_at DESC, id DESC);
                INSERT INTO notifications(recipient_id, actor_id, kind, created_at)
                    VALUES (2, 1, 'follow', 3);
                """
            )

        settings = Settings(
            environment="test",
            jwt_secret=self.settings.jwt_secret,
            auth_hash_secret=self.settings.auth_hash_secret,
            database_path=legacy_database,
            jwt_ttl_seconds=900,
            cors_origins=self.settings.cors_origins,
            media_storage_path=self.media_path,
        )
        create_app(settings)
        with closing(sqlite3.connect(legacy_database)) as connection:
            columns = {row[1] for row in connection.execute("PRAGMA table_info(messages)")}
            self.assertIn("media_id", columns)
            self.assertEqual(connection.execute("SELECT body FROM messages WHERE id = 1").fetchone()[0], "Keep this message")
            indexes = {row[1] for row in connection.execute("PRAGMA index_list(messages)")}
            self.assertIn("idx_messages_pair_id", indexes)
            self.assertEqual(connection.execute("SELECT kind FROM notifications WHERE id = 1").fetchone()[0], "follow")
            connection.execute(
                "INSERT INTO notifications(recipient_id, actor_id, kind, created_at) VALUES (2, 1, 'message', 4)"
            )

    def test_message_recipient_and_body_are_validated(self):
        user = self.register(self.first, "first@gmail.com", "First Student")
        self.assertEqual(
            self.first.post("/api/messages", json={"recipient_id": user["id"], "body": "self"}).status_code,
            422,
        )
        self.assertEqual(
            self.first.post("/api/messages", json={"recipient_id": 9999, "body": "missing"}).status_code,
            404,
        )

    def test_profile_edit_and_avatar_upload_are_persisted(self):
        user = self.register(self.first, "first@gmail.com", "First Student")
        updated = self.first.patch(
            "/api/me/profile",
            json={
                "username": "  Updated.Student  ",
                "full_name": "  Updated Student  ",
                "bio": "A real profile",
                "website": "https://example.com",
            },
        )
        self.assertEqual(updated.status_code, 200)
        profile = updated.json()["profile"]
        self.assertEqual(profile["username"], "updated.student")
        self.assertEqual(profile["full_name"], "Updated Student")
        self.assertEqual(profile["bio"], "A real profile")
        self.assertEqual(profile["website"], "https://example.com")
        self.assertEqual(self.first.get("/api/auth/me").json()["user"]["username"], "updated.student")
        self.assertEqual(self.first.get(f"/api/profiles/{user['username']}").status_code, 404)
        self.assertEqual(self.first.patch("/api/me/profile", json={"username": "invalid name"}).status_code, 422)
        self.assertEqual(self.first.patch("/api/me/profile", json={"full_name": "  "}).status_code, 422)
        other_user = self.register(self.second, "other@gmail.com", "Other Student")
        self.assertEqual(
            self.first.patch("/api/me/profile", json={"username": other_user["username"]}).status_code,
            409,
        )

        avatar = self.first.post("/api/me/avatar", files={"file": self.png_upload()})
        self.assertEqual(avatar.status_code, 201)
        self.assertTrue(avatar.json()["avatar_url"].startswith("/api/media/"))
        stored_profile = self.first.get(f"/api/profiles/{profile['username']}").json()["profile"]
        self.assertEqual(stored_profile["avatar_url"], avatar.json()["avatar_url"])
        self.assertEqual(self.first.get(stored_profile["avatar_url"]).status_code, 200)

    def test_follow_updates_feed_connections_and_recipient_notification(self):
        author = self.register(self.first, "author@gmail.com", "Author Student")
        follower = self.register(self.second, "follower@gmail.com", "Follower Student")
        self.register(self.third, "outsider@gmail.com", "Outsider")
        self.assertEqual(self.first.patch("/api/me/privacy", json={"is_private": True}).status_code, 200)
        created = self.first.post("/api/posts", data={"kind": "post", "caption": "Only visible after follow"})
        post_id = created.json()["post"]["id"]

        self.assertEqual(self.second.get("/api/posts").json()["posts"], [])
        followed = self.second.post(f"/api/users/{author['id']}/follow")
        self.assertEqual(followed.status_code, 200)
        self.assertEqual(followed.json(), {"following": False, "requested": True})
        self.assertEqual(self.second.get("/api/posts").json()["posts"], [])
        self.assertTrue(
            self.second.get(f"/api/profiles/{author['username']}").json()["profile"]["follow_requested"]
        )
        listed_author = next(
            item for item in self.second.get("/api/users").json()["users"] if item["id"] == author["id"]
        )
        self.assertTrue(listed_author["follow_requested"])
        self.assertEqual(
            self.second.post(f"/api/users/{author['id']}/follow").json(),
            {"following": False, "requested": True},
        )

        followers = self.first.get(f"/api/profiles/{author['username']}/followers").json()["users"]
        self.assertEqual(followers, [])
        notifications = self.first.get("/api/notifications").json()["notifications"]
        self.assertEqual(len(notifications), 1)
        self.assertEqual(notifications[0]["kind"], "follow")
        self.assertEqual(notifications[0]["actor"]["id"], follower["id"])
        self.assertTrue(notifications[0]["actor"]["follow_request_pending"])
        self.assertFalse(notifications[0]["actor"]["is_following"])
        self.assertEqual(
            self.third.post(f"/api/follow-requests/{follower['id']}/accept").status_code,
            404,
        )
        self.assertEqual(
            self.first.post(f"/api/follow-requests/{follower['id']}/accept").json(),
            {"following": True, "accepted": True},
        )
        self.assertEqual(self.second.get("/api/posts").json()["posts"][0]["id"], post_id)
        self.assertFalse(
            self.second.get(f"/api/profiles/{author['username']}").json()["profile"]["follow_requested"]
        )
        followers = self.first.get(f"/api/profiles/{author['username']}/followers").json()["users"]
        self.assertEqual([item["id"] for item in followers], [follower["id"]])
        self.assertTrue(
            self.second.get(f"/api/profiles/{author['username']}").json()["profile"]["is_following"]
        )
        notifications = self.first.get("/api/notifications").json()["notifications"]
        self.assertFalse(notifications[0]["actor"]["follow_request_pending"])
        self.assertFalse(notifications[0]["actor"]["is_following"])
        self.assertTrue(notifications[0]["read"])
        self.assertEqual(
            self.second.post(f"/api/users/{author['id']}/follow").json(),
            {"following": True, "requested": False},
        )
        self.assertEqual(
            self.second.delete(f"/api/users/{author['id']}/follow").json(),
            {"following": False, "requested": False},
        )
        self.assertEqual(self.second.get("/api/posts").json()["posts"], [])

    def test_follow_requests_can_be_rejected_and_cancelled(self):
        requester = self.register(self.first, "requester@gmail.com", "Follow Requester")
        target = self.register(self.second, "target@gmail.com", "Follow Target")
        self.register(self.third, "outsider@gmail.com", "Outsider")
        self.assertEqual(self.second.patch("/api/me/privacy", json={"is_private": True}).status_code, 200)

        request = self.first.post(f"/api/users/{target['id']}/follow")
        self.assertEqual(request.json(), {"following": False, "requested": True})
        self.assertEqual(
            self.third.post(f"/api/follow-requests/{requester['id']}/reject").status_code,
            404,
        )
        self.assertEqual(
            self.second.post(f"/api/follow-requests/{requester['id']}/reject").json(),
            {"rejected": True},
        )
        self.assertEqual(self.second.get("/api/notifications").json()["notifications"], [])
        self.assertFalse(
            self.first.get(f"/api/profiles/{target['username']}").json()["profile"]["follow_requested"]
        )
        self.assertEqual(
            self.first.post(f"/api/users/{target['id']}/follow").json(),
            {"following": False, "requested": True},
        )
        self.assertEqual(
            self.first.delete(f"/api/users/{target['id']}/follow").json(),
            {"following": False, "requested": False},
        )
        self.assertEqual(self.second.get("/api/notifications").json()["notifications"], [])
        self.assertEqual(
            self.second.get(f"/api/profiles/{requester['username']}/followers").json()["users"],
            [],
        )

    def test_likes_comments_and_notification_read_are_owned_by_recipient(self):
        author = self.register(self.first, "author@gmail.com", "Author Student")
        liker = self.register(self.second, "liker@gmail.com", "Liker Student")
        post = self.first.post("/api/posts", data={"kind": "post", "caption": "Interaction target"}).json()["post"]

        first_like = self.second.post(f"/api/posts/{post['id']}/likes")
        duplicate_like = self.second.post(f"/api/posts/{post['id']}/likes")
        self.assertEqual(first_like.json(), {"liked": True, "like_count": 1})
        self.assertEqual(duplicate_like.json(), {"liked": True, "like_count": 1})
        created_comment = self.second.post(
            f"/api/posts/{post['id']}/comments",
            json={"body": "  Thoughtful comment  "},
        )
        self.assertEqual(created_comment.status_code, 201)
        self.assertEqual(created_comment.json()["comment"]["body"], "Thoughtful comment")
        self.assertEqual(self.first.get(f"/api/posts/{post['id']}/comments").json()["comments"][0]["author_id"], liker["id"])

        notification_response = self.first.get("/api/notifications").json()
        notifications = notification_response["notifications"]
        self.assertEqual({item["kind"] for item in notifications}, {"like", "comment"})
        self.assertEqual(notification_response["unread_count"], 2)
        notification_id = notifications[0]["id"]
        self.assertEqual(self.second.patch(f"/api/notifications/{notification_id}/read").status_code, 404)
        self.assertEqual(self.first.patch(f"/api/notifications/{notification_id}/read").json(), {"read": True})
        self.assertEqual(self.first.patch("/api/notifications/read-all").json(), {"read": True})
        read_notifications = self.first.get("/api/notifications").json()
        self.assertEqual(read_notifications["unread_count"], 0)
        self.assertTrue(all(item["read"] for item in read_notifications["notifications"]))
        notification_id = read_notifications["notifications"][0]["id"]
        self.assertEqual(self.second.delete(f"/api/notifications/{notification_id}").status_code, 404)
        self.assertEqual(
            self.first.delete(f"/api/notifications/{notification_id}").json(),
            {"deleted": True},
        )
        self.assertNotIn(
            notification_id,
            [item["id"] for item in self.first.get("/api/notifications").json()["notifications"]],
        )
        unliked = self.second.delete(f"/api/posts/{post['id']}/likes")
        self.assertEqual(unliked.json(), {"liked": False, "like_count": 0})
        author_post = self.first.get("/api/posts").json()["posts"][0]
        self.assertFalse(author_post["liked_by_me"])
        self.assertEqual(author["id"], post["author_id"])

    def test_story_visibility_owner_delete_and_expiration(self):
        owner = self.register(self.first, "owner@gmail.com", "Story Owner")
        follower = self.register(self.second, "follower@gmail.com", "Story Follower")
        self.register(self.third, "outsider@gmail.com", "Story Outsider")
        self.assertEqual(self.first.patch("/api/me/privacy", json={"is_private": True}).status_code, 200)
        self.follow_and_accept(self.second, follower, self.first, owner)
        created = self.first.post(
            "/api/stories",
            data={"caption": "Temporary story"},
            files={"file": self.png_upload()},
        )
        self.assertEqual(created.status_code, 201)
        story = created.json()["story"]
        self.assertGreaterEqual(story["expires_at"] - story["created_at"], 86_400)
        self.assertEqual(story["avatar_url"], None)
        self.assertEqual(len(self.second.get("/api/stories").json()["stories"]), 1)
        self.assertEqual(self.third.get("/api/stories").json()["stories"], [])
        self.assertEqual(self.second.delete(f"/api/stories/{story['id']}").status_code, 404)

        with closing(sqlite3.connect(self.database_path)) as connection:
            connection.execute(
                "UPDATE stories SET created_at = 1, expires_at = 2 WHERE id = ?",
                (story["id"],),
            )
            connection.commit()
        self.assertEqual(self.first.get("/api/stories").json()["stories"], [])
        self.assertEqual(self.first.get(story["media_url"]).status_code, 404)
        self.assertEqual(self.first.delete(f"/api/stories/{story['id']}").status_code, 404)

        second_story = self.first.post(
            "/api/stories",
            data={"caption": "Owner can delete"},
            files={"file": self.png_upload()},
        ).json()["story"]
        self.assertEqual(self.first.delete(f"/api/stories/{second_story['id']}").json(), {"deleted": True})
        self.assertEqual(self.first.get(second_story["media_url"]).status_code, 404)

    def test_private_profiles_hide_posts_stories_and_media_until_follow_request_is_approved(self):
        owner = self.register(self.first, "private-owner@gmail.com", "Private Owner")
        follower = self.register(self.second, "approved-follower@gmail.com", "Approved Follower")
        self.register(self.third, "outside-viewer@gmail.com", "Outside Viewer")
        self.assertEqual(self.first.patch("/api/me/privacy", json={"is_private": True}).json(), {"is_private": True})

        post = self.first.post(
            "/api/posts",
            data={"kind": "post", "caption": "Private post"},
            files={"file": self.png_upload()},
        ).json()["post"]
        story = self.first.post(
            "/api/stories",
            data={"caption": "Private story"},
            files={"file": self.png_upload()},
        ).json()["story"]

        profile = self.second.get(f"/api/profiles/{owner['username']}").json()["profile"]
        self.assertTrue(profile["is_private"])
        self.assertFalse(profile["can_view_content"])
        self.assertEqual(self.second.get(f"/api/posts?author_id={owner['id']}").json()["posts"], [])
        self.assertEqual(self.second.get("/api/stories").json()["stories"], [])
        self.assertEqual(self.second.get(post["media_url"]).status_code, 404)
        self.assertEqual(self.second.get(story["media_url"]).status_code, 404)

        request = self.second.post(f"/api/users/{owner['id']}/follow")
        self.assertEqual(request.json(), {"following": False, "requested": True})
        self.assertEqual(self.second.get("/api/stories").json()["stories"], [])
        self.assertEqual(
            self.first.post(f"/api/follow-requests/{follower['id']}/accept").json(),
            {"following": True, "accepted": True},
        )
        approved_profile = self.second.get(f"/api/profiles/{owner['username']}").json()["profile"]
        self.assertTrue(approved_profile["can_view_content"])
        self.assertEqual(self.second.get(f"/api/posts?author_id={owner['id']}").json()["posts"][0]["id"], post["id"])
        self.assertEqual(self.second.get("/api/stories").json()["stories"][0]["id"], story["id"])
        self.assertEqual(self.second.get(post["media_url"]).status_code, 200)
        self.assertEqual(self.second.get(story["media_url"]).status_code, 200)
        self.assertEqual(self.third.get(f"/api/posts?author_id={owner['id']}").json()["posts"], [])

    def test_public_profiles_are_visible_and_changing_private_to_public_approves_pending_requests(self):
        owner = self.register(self.first, "public-owner@gmail.com", "Public Owner")
        follower = self.register(self.second, "pending-follower@gmail.com", "Pending Follower")
        post = self.first.post("/api/posts", data={"kind": "post", "caption": "Public post"}).json()["post"]
        self.assertEqual(self.second.get(f"/api/posts?author_id={owner['id']}").json()["posts"][0]["id"], post["id"])
        self.assertTrue(self.second.get(f"/api/profiles/{owner['username']}").json()["profile"]["can_view_content"])
        self.assertEqual(
            self.second.post(f"/api/users/{owner['id']}/follow").json(),
            {"following": True, "requested": False},
        )

        self.assertEqual(
            self.second.delete(f"/api/users/{owner['id']}/follow").json(),
            {"following": False, "requested": False},
        )
        self.assertEqual(self.first.patch("/api/me/privacy", json={"is_private": True}).status_code, 200)
        self.assertEqual(
            self.second.post(f"/api/users/{owner['id']}/follow").json(),
            {"following": False, "requested": True},
        )
        self.assertEqual(self.first.patch("/api/me/privacy", json={"is_private": False}).json(), {"is_private": False})
        self.assertTrue(self.second.get(f"/api/profiles/{owner['username']}").json()["profile"]["is_following"])
        self.assertEqual(self.second.get(f"/api/posts?author_id={owner['id']}").json()["posts"][0]["id"], post["id"])
        self.assertEqual(follower["id"], self.second.get("/api/auth/me").json()["user"]["id"])

    def test_blocking_hides_profiles_content_messages_and_restores_them_on_unblock(self):
        blocker = self.register(self.first, "blocker@gmail.com", "Blocker")
        blocked = self.register(self.second, "blocked@gmail.com", "Blocked User")
        self.follow_and_accept(self.first, blocker, self.second, blocked)
        self.follow_and_accept(self.second, blocked, self.first, blocker)
        post = self.second.post(
            "/api/posts",
            data={"kind": "post", "caption": "Blocked post"},
            files={"file": self.png_upload()},
        ).json()["post"]
        message = self.first.post(
            "/api/messages",
            json={"recipient_id": blocked["id"], "body": "Existing chat"},
        ).json()["message"]

        self.assertEqual(self.first.post(f"/api/users/{blocked['id']}/block").json(), {"blocked": True})
        self.assertEqual(self.first.get(f"/api/profiles/{blocked['username']}").status_code, 404)
        self.assertEqual(self.second.get(f"/api/profiles/{blocker['username']}").status_code, 404)
        self.assertEqual(self.first.get("/api/users?q=Blocked").json()["users"], [])
        self.assertEqual(self.second.get("/api/users?q=Blocker").json()["users"], [])
        self.assertNotIn(post["id"], [item["id"] for item in self.first.get("/api/posts").json()["posts"]])
        self.assertEqual(self.first.get(post["media_url"]).status_code, 404)
        self.assertEqual(self.first.get("/api/messages/users").json()["users"], [])
        self.assertEqual(self.second.get("/api/messages/users").json()["users"], [])
        self.assertEqual(self.first.get(f"/api/messages?with_user_id={blocked['id']}").status_code, 404)
        self.assertEqual(self.second.get(f"/api/messages?with_user_id={blocker['id']}").status_code, 404)
        self.assertEqual(
            self.second.post(
                "/api/messages",
                json={"recipient_id": blocker["id"], "body": "Blocked message"},
            ).status_code,
            404,
        )
        self.assertEqual([item["id"] for item in self.first.get("/api/me/blocked").json()["users"]], [blocked["id"]])
        self.assertEqual(self.first.delete(f"/api/users/{blocked['id']}/block").json(), {"blocked": False, "changed": True})
        restored_profile = self.first.get(f"/api/profiles/{blocked['username']}").json()["profile"]
        self.assertFalse(restored_profile["is_following"])
        self.assertEqual(self.first.get(post["media_url"]).status_code, 200)
        self.assertEqual(
            [item["id"] for item in self.first.get("/api/messages/users").json()["users"]],
            [blocked["id"]],
        )
        restored = self.first.get(f"/api/messages?with_user_id={blocked['id']}").json()["messages"]
        self.assertEqual([item["id"] for item in restored], [message["id"]])
        self.assertEqual(
            self.first.post(
                "/api/messages",
                json={"recipient_id": blocked["id"], "body": "Follow first"},
            ).status_code,
            403,
        )

    def test_deactivated_account_and_owned_content_are_hidden_until_login(self):
        owner = self.register(self.first, "owner@gmail.com", "Account Owner")
        viewer = self.register(self.second, "viewer@gmail.com", "Account Viewer")
        self.follow_and_accept(self.second, viewer, self.first, owner)

        post = self.first.post(
            "/api/posts",
            data={"kind": "post", "caption": "Hidden with the account"},
            files={"file": self.png_upload()},
        ).json()["post"]
        story = self.first.post(
            "/api/stories",
            data={"caption": "Hidden story"},
            files={"file": self.png_upload()},
        ).json()["story"]
        self.assertEqual(self.second.get("/api/posts").json()["posts"][0]["id"], post["id"])
        self.assertEqual(self.second.get("/api/stories").json()["stories"][0]["id"], story["id"])

        response = self.first.post(
            "/api/me/deactivate",
            json={"password": "social-test-password-123"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.second.get("/api/users?q=Account Owner").json()["users"], [])
        self.assertEqual(self.second.get(f"/api/profiles/{owner['username']}").status_code, 404)
        self.assertEqual(self.second.get("/api/posts").json()["posts"], [])
        self.assertEqual(self.second.get("/api/stories").json()["stories"], [])
        self.assertEqual(self.second.get("/api/messages/users").json()["users"], [])
        self.assertEqual(self.second.get(post["media_url"]).status_code, 404)
        self.assertEqual(self.second.get(story["media_url"]).status_code, 404)

        login = self.first.post(
            "/api/auth/login",
            json={"username": owner["username"], "password": "social-test-password-123"},
        )
        self.assertEqual(login.status_code, 200)
        self.assertEqual(self.second.get("/api/posts").json()["posts"][0]["id"], post["id"])
        self.assertEqual(self.second.get("/api/stories").json()["stories"][0]["id"], story["id"])

    def test_expired_deletion_purges_owned_content_and_media(self):
        owner = self.register(self.first, "owner@gmail.com", "Account Owner")
        viewer = self.register(self.second, "viewer@gmail.com", "Account Viewer")
        self.follow_and_accept(self.second, viewer, self.first, owner)
        post = self.first.post(
            "/api/posts",
            data={"kind": "post", "caption": "Will be permanently removed"},
            files={"file": self.png_upload()},
        ).json()["post"]
        with closing(sqlite3.connect(self.database_path)) as connection:
            storage_name = connection.execute(
                "SELECT storage_name FROM media_assets WHERE id = ?",
                (post["media_url"].rsplit("/", 1)[-1],),
            ).fetchone()[0]
        media_path = Path(self.media_path) / storage_name
        self.assertTrue(media_path.is_file())
        self.assertEqual(
            self.first.post(
                "/api/me/delete-request",
                json={"password": "social-test-password-123"},
            ).status_code,
            200,
        )
        with closing(sqlite3.connect(self.database_path)) as connection:
            connection.execute(
                "UPDATE users SET deletion_requested_at = ? WHERE id = ?",
                (int(time.time()) - 30 * 24 * 60 * 60, owner["id"]),
            )
            connection.commit()

        self.assertEqual(
            self.first.post(
                "/api/auth/login",
                json={"username": owner["username"], "password": "social-test-password-123"},
            ).status_code,
            401,
        )
        with closing(sqlite3.connect(self.database_path)) as connection:
            self.assertIsNone(
                connection.execute("SELECT id FROM users WHERE id = ?", (owner["id"],)).fetchone()
            )
            self.assertEqual(
                connection.execute("SELECT COUNT(*) FROM posts WHERE author_id = ?", (owner["id"],)).fetchone()[0],
                0,
            )
        self.assertFalse(media_path.exists())
        self.assertEqual(self.second.get("/api/posts").json()["posts"], [])

    def test_story_likes_comments_and_visibility_are_persisted(self):
        owner = self.register(self.first, "owner@gmail.com", "Story Owner")
        follower = self.register(self.second, "follower@gmail.com", "Story Follower")
        self.register(self.third, "outsider@gmail.com", "Story Outsider")
        self.assertEqual(self.first.patch("/api/me/privacy", json={"is_private": True}).status_code, 200)
        self.follow_and_accept(self.second, follower, self.first, owner)
        story = self.first.post(
            "/api/stories",
            data={"caption": "Interactions"},
            files={"file": self.png_upload()},
        ).json()["story"]

        self.assertEqual(story["like_count"], 0)
        self.assertFalse(story["liked_by_me"])
        self.assertEqual(story["comment_count"], 0)
        self.assertEqual(self.second.post(f"/api/stories/{story['id']}/likes").json(), {"liked": True, "like_count": 1})
        self.assertEqual(self.second.post(f"/api/stories/{story['id']}/likes").json(), {"liked": True, "like_count": 1})
        created_comment = self.second.post(
            f"/api/stories/{story['id']}/comments",
            json={"body": "  Nice story!  "},
        )
        self.assertEqual(created_comment.status_code, 201)
        self.assertEqual(created_comment.json()["comment"]["body"], "Nice story!")
        self.assertEqual(self.second.get(f"/api/stories/{story['id']}/comments").json()["comments"][0]["author_id"], follower["id"])

        owner_story = self.first.get("/api/stories").json()["stories"][0]
        follower_story = self.second.get("/api/stories").json()["stories"][0]
        self.assertEqual(owner_story["like_count"], 1)
        self.assertFalse(owner_story["liked_by_me"])
        self.assertEqual(owner_story["comment_count"], 1)
        self.assertTrue(follower_story["liked_by_me"])
        self.assertEqual(self.third.get(f"/api/stories/{story['id']}/comments").status_code, 404)
        self.assertEqual(self.third.post(f"/api/stories/{story['id']}/likes").status_code, 404)
        self.assertEqual(self.third.post(f"/api/stories/{story['id']}/comments", json={"body": "Hidden"}).status_code, 404)
        self.assertEqual(
            self.second.delete(f"/api/stories/{story['id']}/likes").json(),
            {"liked": False, "like_count": 0},
        )

        self.assertEqual(self.first.delete(f"/api/stories/{story['id']}").json(), {"deleted": True})
        with closing(sqlite3.connect(self.database_path)) as connection:
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM story_likes WHERE story_id = ?", (story["id"],)).fetchone()[0], 0)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM story_comments WHERE story_id = ?", (story["id"],)).fetchone()[0], 0)

    def test_social_routes_require_an_authenticated_session(self):
        for path in (
            "/api/users",
            "/api/profiles/anyone",
            "/api/stories",
            "/api/stories/1/comments",
            "/api/notifications",
            "/api/posts",
            "/api/messages/users",
        ):
            self.assertEqual(self.third.get(path).status_code, 401, path)
        self.assertEqual(self.third.post("/api/stories/1/likes").status_code, 401)
        self.assertEqual(self.third.post("/api/stories/1/comments", json={"body": "Hello"}).status_code, 401)
        self.assertEqual(self.third.post("/api/presence/heartbeat").status_code, 401)
        self.assertEqual(self.third.delete("/api/presence").status_code, 401)
        self.assertEqual(
            self.third.post("/api/push-tokens", json={"token": f"fcm-test-token-{'x' * 24}"}).status_code,
            401,
        )
        self.assertEqual(self.third.delete("/api/messages/1/for-me").status_code, 401)
        self.assertEqual(self.third.delete("/api/messages/1").status_code, 401)
        self.assertEqual(
            self.third.post(
                "/api/messages/media",
                data={"recipient_id": "1"},
                files={"file": self.png_upload()},
            ).status_code,
            401,
        )

    def test_reel_media_supports_byte_range_streaming_and_head(self):
        self.register(self.first, "streamer@gmail.com", "Streamer")
        video = b"\x00\x00\x00\x18ftypisom" + b"0123456789ABCDEF" * 4
        created = self.first.post(
            "/api/posts",
            data={"kind": "reel", "caption": "Range reel"},
            files={"file": ("clip.mp4", video, "video/mp4")},
        )
        self.assertEqual(created.status_code, 201)
        media_url = created.json()["post"]["media_url"]

        head_res = self.first.head(media_url)
        self.assertEqual(head_res.status_code, 200)
        self.assertEqual(head_res.headers.get("accept-ranges"), "bytes")
        self.assertEqual(head_res.headers.get("content-length"), str(len(video)))

        partial = self.first.get(media_url, headers={"Range": "bytes=4-15"})
        self.assertEqual(partial.status_code, 206)
        self.assertEqual(partial.headers.get("content-range"), f"bytes 4-15/{len(video)}")
        self.assertEqual(partial.headers.get("content-length"), "12")
        self.assertEqual(partial.content, video[4:16])

        suffix = self.first.get(media_url, headers={"Range": "bytes=-8"})
        self.assertEqual(suffix.status_code, 206)
        self.assertEqual(suffix.content, video[-8:])

        invalid = self.first.get(media_url, headers={"Range": f"bytes={len(video) + 10}-"})
        self.assertEqual(invalid.status_code, 416)
        self.assertEqual(invalid.headers.get("content-range"), f"bytes */{len(video)}")

    def test_s3_media_storage_uploads_streams_range_and_deletes(self):
        stored_objects: dict[str, tuple[bytes, str]] = {}

        class FakeBody:
            def __init__(self, data: bytes):
                self._data = data

            def iter_chunks(self, chunk_size: int = 1024):
                for offset in range(0, len(self._data), chunk_size):
                    yield self._data[offset : offset + chunk_size]

            def close(self):
                return None

        class FakeS3Client:
            def upload_file(self, filename: str, bucket: str, key: str, ExtraArgs=None):
                content_type = (ExtraArgs or {}).get("ContentType", "application/octet-stream")
                stored_objects[f"{bucket}/{key}"] = (Path(filename).read_bytes(), content_type)

            def head_object(self, Bucket: str, Key: str):
                entry = stored_objects.get(f"{Bucket}/{Key}")
                if entry is None:
                    raise KeyError(Key)
                return {"ContentLength": len(entry[0]), "ContentType": entry[1]}

            def get_object(self, Bucket: str, Key: str, Range: str | None = None):
                data, _ = stored_objects[f"{Bucket}/{Key}"]
                if Range and Range.startswith("bytes="):
                    start_s, end_s = Range[6:].split("-", 1)
                    data = data[int(start_s) : int(end_s) + 1]
                return {"Body": FakeBody(data)}

            def delete_object(self, Bucket: str, Key: str):
                stored_objects.pop(f"{Bucket}/{Key}", None)

        s3_settings = replace(
            self.settings,
            s3_bucket="kshitij-media-bucket",
            s3_access_key_id="test-access-key",
            s3_secret_access_key="test-secret-key",
            s3_prefix="reels",
        )
        fake_client = FakeS3Client()
        with patch("app.main._s3_client", return_value=fake_client):
            s3_app = create_app(s3_settings)
            client = TestClient(s3_app)
            try:
                self.register(client, "r2user@gmail.com", "R2 User")
                video = b"\x00\x00\x00\x18ftypisom" + b"ABCDEFGHIJ" * 3
                created = client.post(
                    "/api/posts",
                    data={"kind": "reel", "caption": "S3 Reel"},
                    files={"file": ("clip.mp4", video, "video/mp4")},
                )
                self.assertEqual(created.status_code, 201)
                self.assertEqual(len(stored_objects), 1)
                only_key = next(iter(stored_objects))
                self.assertTrue(only_key.startswith("kshitij-media-bucket/reels/"))
                # Local media directory should not keep the uploaded object
                self.assertEqual(list(Path(self.media_path).glob("*.mp4")), [])

                media_url = created.json()["post"]["media_url"]
                partial = client.get(media_url, headers={"Range": "bytes=0-11"})
                self.assertEqual(partial.status_code, 206)
                self.assertEqual(partial.content, video[:12])

                deleted = client.delete(f"/api/posts/{created.json()['post']['id']}")
                self.assertEqual(deleted.status_code, 200)
                self.assertEqual(stored_objects, {})
            finally:
                client.close()

    def test_posts_can_be_saved_and_paginated(self):
        author = self.register(self.first, "author@gmail.com", "Author User")
        viewer = self.register(self.second, "viewer@gmail.com", "Viewer User")

        created_ids = []
        for idx in range(3):
            res = self.first.post("/api/posts", data={"kind": "post", "caption": f"Post {idx + 1}"})
            self.assertEqual(res.status_code, 201)
            created_ids.append(res.json()["post"]["id"])

        first_page = self.second.get("/api/posts?limit=2")
        self.assertEqual(first_page.status_code, 200)
        self.assertTrue(first_page.json()["has_more"])
        self.assertEqual([item["id"] for item in first_page.json()["posts"]], [created_ids[2], created_ids[1]])

        second_page = self.second.get(f"/api/posts?limit=2&before_id={created_ids[1]}")
        self.assertEqual(second_page.status_code, 200)
        self.assertFalse(second_page.json()["has_more"])
        self.assertEqual([item["id"] for item in second_page.json()["posts"]], [created_ids[0]])

        saved = self.second.post(f"/api/posts/{created_ids[2]}/save")
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json(), {"saved": True})

        saved_list = self.second.get("/api/posts/saved")
        self.assertEqual(saved_list.status_code, 200)
        self.assertEqual([item["id"] for item in saved_list.json()["posts"]], [created_ids[2]])
        self.assertTrue(saved_list.json()["posts"][0]["saved_by_me"])

        unsaved = self.second.delete(f"/api/posts/{created_ids[2]}/save")
        self.assertEqual(unsaved.status_code, 200)
        self.assertEqual(unsaved.json(), {"saved": False})
        self.assertEqual(self.second.get("/api/posts/saved").json()["posts"], [])

    def test_posts_caption_search_following_filter_and_caption_edit(self):
        author = self.register(self.first, "creator@gmail.com", "Creator")
        viewer = self.register(self.second, "reader@gmail.com", "Reader")

        post_res = self.first.post("/api/posts", data={"kind": "post", "caption": "Sunset vibes #travel"})
        self.assertEqual(post_res.status_code, 201)
        post_id = post_res.json()["post"]["id"]

        # Search by hashtag
        search_res = self.second.get("/api/posts?q=%23TRAVEL")
        self.assertEqual(search_res.status_code, 200)
        self.assertEqual([item["id"] for item in search_res.json()["posts"]], [post_id])

        # Following-only filter before following
        following_before = self.second.get("/api/posts?following_only=true")
        self.assertEqual(following_before.status_code, 200)
        self.assertEqual(following_before.json()["posts"], [])

        # Edit caption: non-owner gets 404, owner succeeds
        self.assertEqual(
            self.second.patch(f"/api/posts/{post_id}", json={"caption": "Hacked"}).status_code,
            404,
        )
        edited = self.first.patch(f"/api/posts/{post_id}", json={"caption": "Updated #nature"})
        self.assertEqual(edited.status_code, 200)
        self.assertEqual(edited.json()["caption"], "Updated #nature")

    def test_views_likes_list_comment_delete_and_trending_hashtags(self):
        self.register(self.first, "reelcreator@gmail.com", "Reel Creator")
        self.register(self.second, "fan@gmail.com", "Fan User")

        post_res = self.first.post("/api/posts", data={"kind": "post", "caption": "Hello #india #music"})
        self.assertEqual(post_res.status_code, 201)
        post_id = post_res.json()["post"]["id"]
        self.first.post("/api/posts", data={"kind": "post", "caption": "More #india vibes"})

        # Trending hashtags ranked by count
        trending = self.second.get("/api/hashtags/trending")
        self.assertEqual(trending.status_code, 200)
        self.assertEqual(trending.json()["hashtags"][0], {"tag": "india", "count": 2})

        # Views count uniquely per user
        v1 = self.second.post(f"/api/posts/{post_id}/view")
        v2 = self.second.post(f"/api/posts/{post_id}/view")
        self.assertEqual(v1.status_code, 200)
        self.assertEqual(v1.json()["view_count"], 1)
        self.assertEqual(v2.json()["view_count"], 1)

        # Who liked list
        self.second.post(f"/api/posts/{post_id}/likes")
        likes_list = self.first.get(f"/api/posts/{post_id}/likes")
        self.assertEqual(likes_list.status_code, 200)
        self.assertEqual([u["full_name"] for u in likes_list.json()["users"]], ["Fan User"])

        # Comment delete (author can delete own comment)
        c_res = self.second.post(f"/api/posts/{post_id}/comments", json={"body": "Awesome!"})
        self.assertEqual(c_res.status_code, 201)
        comment_id = c_res.json()["comment"]["id"]
        self.assertEqual(self.second.delete(f"/api/comments/{comment_id}").status_code, 200)
        self.assertEqual(self.first.get(f"/api/posts/{post_id}/comments").json()["comments"], [])

    def test_notes_comment_likes_reports_and_real_admin_console(self):
        first_user = self.register(self.first, "firstnote@gmail.com", "First Note")
        second_user = self.register(self.second, "secondnote@gmail.com", "Second Note")
        # Promote first user to admin directly in test DB
        with closing(sqlite3.connect(self.database_path)) as conn:
            conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (first_user["id"],))
            conn.commit()

        # Follow so notes are visible
        self.first.post(f"/api/users/{second_user['id']}/follow")
        self.second.post(f"/api/users/{first_user['id']}/follow")

        # Notes create / list / delete
        saved_note = self.first.put("/api/notes", json={"body": "Building Kshitij!", "emoji": "🚀"})
        self.assertEqual(saved_note.status_code, 200)
        notes_list = self.second.get("/api/notes")
        self.assertEqual(notes_list.status_code, 200)
        self.assertEqual(notes_list.json()["notes"][0]["body"], "Building Kshitij!")
        self.assertEqual(self.first.delete("/api/notes").status_code, 200)
        self.assertEqual(self.second.get("/api/notes").json()["notes"], [])

        # Comment likes
        post_id = self.first.post("/api/posts", data={"kind": "post", "caption": "Check comments"}).json()["post"]["id"]
        comment_id = self.second.post(f"/api/posts/{post_id}/comments", json={"body": "Nice!"}).json()["comment"]["id"]
        liked = self.first.post(f"/api/comments/{comment_id}/likes")
        self.assertEqual(liked.status_code, 200)
        self.assertEqual(liked.json(), {"liked": True, "like_count": 1})
        comments = self.first.get(f"/api/posts/{post_id}/comments").json()["comments"]
        self.assertTrue(comments[0]["liked_by_me"])
        self.assertEqual(comments[0]["like_count"], 1)
        unliked = self.first.delete(f"/api/comments/{comment_id}/likes")
        self.assertEqual(unliked.json(), {"liked": False, "like_count": 0})

        # Reporting + non-admin blocked from admin endpoints
        report = self.second.post("/api/reports", json={"target_type": "post", "target_id": post_id, "reason": "Spam"})
        self.assertEqual(report.status_code, 201)
        report_id = report.json()["report_id"]
        dup = self.second.post("/api/reports", json={"target_type": "post", "target_id": post_id, "reason": "Spam"})
        self.assertTrue(dup.json()["duplicate"])
        self.assertEqual(self.second.get("/api/admin/overview").status_code, 403)

        # Real admin overview, verify badge, and report resolution removing post
        overview = self.first.get("/api/admin/overview")
        self.assertEqual(overview.status_code, 200)
        self.assertEqual(overview.json()["stats"]["open_reports"], 1)
        self.assertEqual(overview.json()["stats"]["total_posts"], 1)

        verified = self.first.patch(f"/api/admin/users/{second_user['id']}/verify", json={"is_verified": True})
        self.assertEqual(verified.status_code, 200)
        self.assertTrue(self.first.get(f"/api/profiles/{second_user['username']}").json()["profile"]["is_verified"])

        resolved = self.first.patch(f"/api/admin/reports/{report_id}", json={"status": "resolved", "remove_content": True})
        self.assertEqual(resolved.status_code, 200)
        self.assertTrue(resolved.json()["content_removed"])
        self.assertEqual(self.first.get("/api/admin/overview").json()["stats"]["total_posts"], 0)
        self.assertEqual(self.first.get("/api/admin/reports?status=open").json()["reports"], [])

    def test_dm_reactions_replies_edit_seen_archive_pin_repost_and_story_views(self):
        first = self.register(self.first, "alice@gmail.com", "Alice User")
        second = self.register(self.second, "bob@gmail.com", "Bob User")
        self.first.post(f"/api/users/{second['id']}/follow")
        self.second.post(f"/api/users/{first['id']}/follow")

        # Post pin, archive, unarchive, repost
        p1 = self.first.post("/api/posts", data={"kind": "post", "caption": "Post 1"}).json()["post"]["id"]
        p2 = self.first.post("/api/posts", data={"kind": "post", "caption": "Post 2"}).json()["post"]["id"]
        self.assertEqual(self.first.post(f"/api/posts/{p1}/pin").status_code, 200)
        profile_posts = self.second.get(f"/api/posts?author_id={first['id']}").json()["posts"]
        self.assertEqual(profile_posts[0]["id"], p1)
        self.assertTrue(profile_posts[0]["pinned"])

        # Archive hides post from feed and shows in /api/posts/archived
        self.assertEqual(self.first.post(f"/api/posts/{p2}/archive").status_code, 200)
        self.assertEqual([p["id"] for p in self.second.get("/api/posts").json()["posts"]], [p1])
        self.assertEqual([p["id"] for p in self.first.get("/api/posts/archived").json()["posts"]], [p2])
        self.assertEqual(self.first.delete(f"/api/posts/{p2}/archive").status_code, 200)
        self.assertEqual(len(self.second.get("/api/posts").json()["posts"]), 2)

        # Repost
        rp = self.second.post(f"/api/posts/{p1}/repost")
        self.assertEqual(rp.status_code, 200)
        self.assertEqual(rp.json(), {"reposted": True, "repost_count": 1})
        self.assertEqual([p["id"] for p in self.second.get(f"/api/posts/reposts?user_id={second['id']}").json()["posts"]], [p1])
        self.assertEqual(self.second.delete(f"/api/posts/{p1}/repost").json(), {"reposted": False, "repost_count": 0})

        # Story views & viewer list (owner only)
        story_id = self.first.post(
            "/api/stories",
            files={"file": self.png_upload()},
        ).json()["story"]["id"]
        sv = self.second.post(f"/api/stories/{story_id}/view")
        self.assertEqual(sv.status_code, 200)
        self.assertEqual(sv.json()["view_count"], 1)
        self.assertEqual(self.second.get(f"/api/stories/{story_id}/viewers").status_code, 404)
        viewers = self.first.get(f"/api/stories/{story_id}/viewers").json()["viewers"]
        self.assertEqual([v["username"] for v in viewers], [second["username"]])

        # DM reply, edit, reaction, seen receipts
        m1 = self.first.post("/api/messages", json={"recipient_id": second["id"], "body": "Hey Bob!"}).json()["message"]
        m2 = self.second.post(
            "/api/messages",
            json={"recipient_id": first["id"], "body": "Hey Alice!", "reply_to_id": m1["id"]},
        ).json()["message"]
        self.assertEqual(m2["reply_to"]["id"], m1["id"])

        edited = self.first.patch(f"/api/messages/{m1['id']}", json={"body": "Hey Bob (edited)!"})
        self.assertEqual(edited.status_code, 200)
        reacted = self.second.put(f"/api/messages/{m1['id']}/reaction", json={"emoji": "❤️"})
        self.assertEqual(reacted.status_code, 200)
        self.assertEqual(reacted.json()["reactions"], [{"emoji": "❤️", "count": 1, "reacted_by_me": True}])

        marked = self.second.post("/api/messages/read", json={"with_user_id": first["id"]})
        self.assertEqual(marked.status_code, 200)
        self.assertEqual(marked.json()["marked_read"], 1)
        thread = self.first.get(f"/api/messages?with_user_id={second['id']}").json()["messages"]
        self.assertIsNotNone(thread[0]["read_at"])
        self.assertIsNotNone(thread[0]["edited_at"])
        self.assertEqual(thread[0]["reactions"][0]["emoji"], "❤️")

    def test_carousel_location_music_tags_comment_replies_hide_and_favorites(self):
        author = self.register(self.first, "caro@gmail.com", "Caro Author")
        viewer = self.register(self.second, "favviewer@gmail.com", "Fav Viewer")

        # Multi-media carousel post with location, music & tagged users
        created = self.first.post(
            "/api/posts",
            data={
                "kind": "post",
                "caption": "Trip dump! #goa",
                "location": "Goa, India",
                "music_title": "Sunset Beats",
                "tagged_users": f"@{viewer['username']}, invalid!, @{viewer['username']}",
            },
            files=[
                ("files", self.png_upload()),
                ("files", self.png_upload()),
            ],
        )
        self.assertEqual(created.status_code, 201)
        post = created.json()["post"]
        self.assertEqual(len(post["media_items"]), 2)
        self.assertEqual(post["location"], "Goa, India")
        self.assertEqual(post["music_title"], "Sunset Beats")
        self.assertEqual(post["tagged_users"], [viewer["username"]])

        # Comment reply threading
        parent = self.second.post(f"/api/posts/{post['id']}/comments", json={"body": "Looks amazing!"}).json()["comment"]
        reply = self.first.post(
            f"/api/posts/{post['id']}/comments",
            json={"body": "Thanks so much!", "parent_id": parent["id"]},
        ).json()["comment"]
        self.assertEqual(reply["parent_id"], parent["id"])

        # Favorites feed filter
        self.assertEqual(self.second.get("/api/posts?favorites_only=true").json()["posts"], [])
        self.assertEqual(self.second.post(f"/api/users/{author['id']}/favorite").status_code, 200)
        self.assertEqual([p["id"] for p in self.second.get("/api/posts?favorites_only=true").json()["posts"]], [post["id"]])
        self.assertEqual(self.second.delete(f"/api/users/{author['id']}/favorite").status_code, 200)

        # Hide post / undo
        self.assertEqual(self.second.post(f"/api/posts/{post['id']}/hide").status_code, 200)
        self.assertEqual(self.second.get("/api/posts").json()["posts"], [])
        self.assertEqual(self.second.delete(f"/api/posts/{post['id']}/hide").status_code, 200)
        self.assertEqual([p["id"] for p in self.second.get("/api/posts").json()["posts"]], [post["id"]])


if __name__ == "__main__":
    unittest.main()
