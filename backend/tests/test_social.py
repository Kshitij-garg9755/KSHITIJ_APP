import io
import sqlite3
import tempfile
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path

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

    def test_owner_can_delete_posts_and_reels_but_other_users_cannot(self):
        owner = self.register(self.first, "owner@gmail.com", "Post Owner")
        self.register(self.second, "follower@gmail.com", "Follower")
        self.register(self.third, "outsider@gmail.com", "Outsider")
        self.second.post(f"/api/users/{owner['id']}/follow")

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
        self.first.post(f"/api/users/{recipient['id']}/follow")
        self.second.post(f"/api/users/{sender['id']}/follow")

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
        self.register(self.first, "first@gmail.com", "First Student")
        followed = self.register(self.second, "followed@gmail.com", "Followed Student")
        self.first.post(f"/api/users/{followed['id']}/follow")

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
        self.first.delete(f"/api/users/{followed['id']}/follow")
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
        self.first.post(f"/api/users/{recipient['id']}/follow")
        self.second.post(f"/api/users/{sender['id']}/follow")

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
        self.first.post(f"/api/users/{recipient['id']}/follow")
        self.second.post(f"/api/users/{sender['id']}/follow")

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

    def test_presence_heartbeat_marks_users_online_until_stale(self):
        owner = self.register(self.first, "owner@gmail.com", "Presence Owner")
        other = self.register(self.second, "other@gmail.com", "Other User")
        self.first.post(f"/api/users/{other['id']}/follow")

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
            json={"full_name": "  Updated Student  ", "bio": "A real profile", "website": "https://example.com"},
        )
        self.assertEqual(updated.status_code, 200)
        profile = updated.json()["profile"]
        self.assertEqual(profile["full_name"], "Updated Student")
        self.assertEqual(profile["bio"], "A real profile")
        self.assertEqual(profile["website"], "https://example.com")
        self.assertEqual(self.first.patch("/api/me/profile", json={"full_name": "  "}).status_code, 422)

        avatar = self.first.post("/api/me/avatar", files={"file": self.png_upload()})
        self.assertEqual(avatar.status_code, 201)
        self.assertTrue(avatar.json()["avatar_url"].startswith("/api/media/"))
        stored_profile = self.first.get(f"/api/profiles/{user['username']}").json()["profile"]
        self.assertEqual(stored_profile["avatar_url"], avatar.json()["avatar_url"])
        self.assertEqual(self.first.get(stored_profile["avatar_url"]).status_code, 200)

    def test_follow_updates_feed_connections_and_recipient_notification(self):
        author = self.register(self.first, "author@gmail.com", "Author Student")
        follower = self.register(self.second, "follower@gmail.com", "Follower Student")
        created = self.first.post("/api/posts", data={"kind": "post", "caption": "Only visible after follow"})
        post_id = created.json()["post"]["id"]

        self.assertEqual(self.second.get("/api/posts").json()["posts"], [])
        followed = self.second.post(f"/api/users/{author['id']}/follow")
        self.assertEqual(followed.status_code, 200)
        self.assertEqual(self.second.get("/api/posts").json()["posts"][0]["id"], post_id)

        followers = self.first.get(f"/api/profiles/{author['username']}/followers").json()["users"]
        self.assertEqual([item["id"] for item in followers], [follower["id"]])
        notifications = self.first.get("/api/notifications").json()["notifications"]
        self.assertEqual(notifications[0]["kind"], "follow")
        self.assertEqual(notifications[0]["actor"]["id"], follower["id"])
        self.assertEqual(self.second.delete(f"/api/users/{author['id']}/follow").json(), {"following": False})
        self.assertEqual(self.second.get("/api/posts").json()["posts"], [])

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
        unliked = self.second.delete(f"/api/posts/{post['id']}/likes")
        self.assertEqual(unliked.json(), {"liked": False, "like_count": 0})
        author_post = self.first.get("/api/posts").json()["posts"][0]
        self.assertFalse(author_post["liked_by_me"])
        self.assertEqual(author["id"], post["author_id"])

    def test_story_visibility_owner_delete_and_expiration(self):
        owner = self.register(self.first, "owner@gmail.com", "Story Owner")
        follower = self.register(self.second, "follower@gmail.com", "Story Follower")
        self.register(self.third, "outsider@gmail.com", "Story Outsider")
        self.second.post(f"/api/users/{owner['id']}/follow")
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

    def test_story_likes_comments_and_visibility_are_persisted(self):
        owner = self.register(self.first, "owner@gmail.com", "Story Owner")
        follower = self.register(self.second, "follower@gmail.com", "Story Follower")
        self.register(self.third, "outsider@gmail.com", "Story Outsider")
        self.second.post(f"/api/users/{owner['id']}/follow")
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


if __name__ == "__main__":
    unittest.main()
