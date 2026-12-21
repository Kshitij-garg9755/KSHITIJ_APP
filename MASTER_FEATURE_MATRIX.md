# KSHITIJ — Master Feature Matrix & Implementation Status

> Honest engineering tracker against the 33-section KSHITIJ Master Specification.
> Every item marked **Implemented & Tested** has real backend APIs, persistent database tables, real frontend UI, and automated tests. No mock/fake counters remain in the live app.

## Summary of Architecture

- **Frontend:** React + TypeScript + Vite + Tailwind CSS + Capacitor Android wrapper (`src/`)
- **Backend:** FastAPI monolith (`backend/app/main.py`) with modular route groups
- **Database:** SQLite (local dev/tests) & Neon PostgreSQL (production via `DATABASE_URL`)
- **Media Storage:** S3-compatible object storage (Supabase Storage / Cloudflare R2 / AWS S3 via `S3_*` env vars) with HTTP `Range` (`206 Partial Content`) & `HEAD` streaming and private caching (`Cache-Control: private, max-age=86400`).

---

## Feature-to-Module Matrix

| # | Section | Implemented & Tested | Planned / Future Phases |
| :- | :--- | :--- | :--- |
| 1 | **Home Feed** | **For You, Following & Favorites feeds**, **Refresh button**, cursor pagination (`before_id`, `has_more`, Load More), single & **multi-image/video mixed Carousel posts (up to 10)**, **Camera Capture + 8 Live Filters** baked into HD image via `<canvas>`, double-tap `heart-pop` like, optimistic like & bookmark, comments drawer with **nested Comment Replies**, quick emojis, comment likes, delete comment, **Caption Expand/Collapse (`more`/`less`)**, **Location, Music Track & Tagged Users chips**, copy link, share to DM, **Hide / Not Interested + Undo**, report post, edit caption, clickable `#hashtags`, repost | Post translation, Sponsored posts (requires ad billing infra) |
| 2 | **Stories** | Photo & video stories, 24h auto-expiry, progress bars, prev/next/pause/play, story likes & comments, **story views & owner viewer list**, delete own story, real profile avatar on Your Story | Camera capture filters/stickers/text editor, Close Friends stories, Highlights, Story Archive |
| 3 | **Reels** | Full-screen snap vertical player, right-side floating action rail (**Like, Comment, Repost, Share, Save, Link, Delete**), tap to play/pause with icon flash, double-tap heart-pop, live progress bar, mute/unmute, keyboard nav, unique view counter, infinite scroll pagination, range-streaming playback, S3 persistence, comments sheet, likes modal | Remix, Audio library/pages, Video trimming/editing/effects/AR filters, Drafts, Scheduling, Creator watch-time retention analytics |
| 4 | **Direct Messaging** | 1:1 text, image & video attachments, online presence heartbeat, **emoji reactions, reply-to message, edit own message, seen/read receipts (`CheckCheck`)**, delete for me / everyone / delete conversation, share posts & reels directly into DM, note replies to DM | Typing indicators, forward/pin messages, voice notes, group chats, WebRTC voice/video calls, WebSockets |
| 5 | **Explore & Discovery** | Live user search, caption & `#hashtag` search, live Trending `#Hashtags` strip, All/Posts/Reels filter, likes & comments badges on tiles | Personalized recommendation engine, audio/place search, recent search history |
| 6 | **User Profile** | Profile picture upload & preview, username/name/bio/website edit, public/private toggle, verified checkmark (`is_verified`), followers/following lists, follow/unfollow/requests, **Posts / Reels / Reposts / Saved / Archive tabs**, **Pin/Unpin posts**, delete own posts/reels | Multiple links, pronouns, QR code, Highlights, Recently Deleted, Tagged tab |
| 7 | **Followers & Following** | Follow/unfollow, private account follow requests (accept/reject), followers & following modals, block/unblock | Remove follower, mutual followers, Close Friends, Favorites list, search/sort followers |
| 8 | **Live Streaming** | — | Requires WebRTC/SFU/HLS media infrastructure (e.g., LiveKit / MediaMTX) |
| 9 | **Notes** | 24h Notes bar above Stories (`user_notes` table), create/edit/delete note with emoji, view friends' notes, reply in DM | Music notes, video notes, Close Friends audience filter |
| 10 | **Broadcast Channels** | — | Phase 5 (channel tables, membership, polls, push updates) |
| 11 | **Search System** | Username/full name search, caption & `#hashtag` search, trending hashtags | Search history, audio/location search, suggestions |
| 12 | **Notifications** | Follow, follow request accept/reject, like, comment, message notifications, unread badge polling, mark read / mark all read, delete, FCM Android push hook | Comment reply/like notifications, quiet/sleep mode, email/SMS preferences |
| 13 | **Saved & Archive** | Save/unsave posts & reels (`post_saves`), Saved tab on own profile, **Archive/Unarchive posts & reels** (`archived_at`) with Archive tab & Restore | Custom collections (create/rename/delete/share), Recently Deleted |
| 14 | **Collaboration & Tagging** | `#hashtag` mentions in captions & comments | `@user` tagging, collaborator invitations, brand partnerships |
| 15–19 | **Music, Shopping, Pro Dashboard, Monetization, Ads** | — | Phase 6 (requires audio licensing / payment processor / ad billing infra) |
| 20 | **Privacy & Security** | Argon2 password hashing, HS256 JWT HttpOnly cookies, session revocation/versioning, rate limiting, public/private accounts, block/unblock, password reset (Brevo HTTPS API), deactivate & delete grace period | 2FA (TOTP/backup codes), login devices list, hidden words filter, restrict/mute |
| 21 | **Account Management** | Register, login, logout, forgot/reset password, edit profile, deactivate, delete request, Dark/Light/System theme, English/Hindi toggle | Multi-account switching, download your data export |
| 22–25 | **AI Features, Reposts, Maps, Accessibility** | Responsive UI, keyboard navigation on Reels, focus rings, semantic ARIA labels, reduced/smooth animations | AI assistant/stickers/moderation, reposts, live location maps, auto captions/alt text |
| 26 | **Safety & Moderation** | Report post/reel (`POST /api/reports`, `content_reports` table, duplicate prevention, rate limited), Report menu in `PostCard`, Admin review & content removal | Appeal system, automated spam/keyword moderation, parental supervision |
| 27–29 | **Backend Architecture** | FastAPI + SQLite/Postgres + S3-compatible object storage + Range streaming + Alembic-free safe additive migrations | Split into service modules, Redis cache, WebSockets, Celery/worker queue, FFmpeg transcoding |
| 30 | **Admin Panel** | **Replaced mock dashboard with 100% live Admin Console**: real Overview stats (users, active 24h, posts, reels, likes, comments, messages, open reports, 7-day activity chart), live User search & **Verify badge toggle**, live Reports queue (dismiss / resolve / remove content) | Audit logs, suspension/ban controls, announcements, copyright queue |

---

## Recently Completed Verification

- **Database Migrations:** All new tables (`post_saves`, `post_views`, `comment_likes`, `user_notes`, `content_reports`) and `users.is_verified` column use safe additive `IF NOT EXISTS` migrations so existing Neon PostgreSQL data is preserved.
- **Duplicate Route Cleanup:** Removed duplicate `/api/posts/{post_id}/save` handlers from `backend/app/main.py`.
- **Testing:** Covered by automated `backend/tests/test_social.py` suite and `npm run build` (`tsc -b && vite build`).
