# KSHITIJ Media Architecture

## Goals and current state

The current Create, Reels, feed, and direct-message screens use authenticated FastAPI endpoints for a minimal social MVP. Direct messages support image and video attachments stored on the backend host under `MEDIA_STORAGE_PATH`; SQLite stores ownership and MIME/size metadata, and retrieval requires an authenticated cookie. Images are decoded and re-encoded with Pillow. Videos are size/signature checked but not transcoded or deeply inspected. No object-storage cluster, background worker, malware scanner, or FFmpeg processing is implemented. The remaining sections describe the future production architecture.

Requirements: media bytes stay on infrastructure controlled by KSHITIJ, PostgreSQL stores metadata only, media ownership follows the authenticated user, processing is isolated, and unauthorized delivery is denied. No hosted Cloudinary/AWS S3 or other external media service is proposed. A self-operated object-storage implementation may expose an S3-compatible protocol, but its endpoint and credentials must remain on KSHITIJ-controlled infrastructure.

## Storage topology proposal

1. **Approved v1 direction:** KSHITIJ-operated object-storage cluster on owned/leased infrastructure behind a private network. This is self-hosted and is not an external hosted object-storage account. Require encryption at rest, restrictive service credentials, capacity/quota controls, independent backups, replication/recovery procedures, and monitoring before production use. Select and threat-model the exact implementation before deployment.
2. Keep a private local filesystem implementation available for developer tests and isolated worker scratch space, but not as the selected production media store. The backend storage adapter must prevent providers from leaking into API contracts.
3. Maintain separate `quarantine`, `source`, `derived`, and `trash` namespaces. Only derived approved files may be served. Retain the original only where product/legal policy requires it.
4. PostgreSQL stores `media_assets` metadata: owner ID, opaque key, media type, detected MIME, byte length, checksum, processing state, dimensions, video duration, variant metadata, and timestamps. Do not store raw bytes or public absolute paths.

## Upload and processing flow

```text
Authenticated client
    -> POST upload intent (owner, type, limits)
    -> short-lived scoped upload authorization to private quarantine
    -> verify size, checksum, magic bytes, extension/MIME agreement
    -> mark asset pending in PostgreSQL
    -> isolated worker claims job
    -> inspect/re-encode image or transcode video with FFmpeg
    -> write derived variants under opaque keys
    -> mark ready transactionally and emit completion event
    -> authorized media endpoint streams/redirects only approved variants
```

### Upload endpoint behavior

- Require authentication and rate/size quotas by user and IP. Associate upload intent with the current account; do not accept a client-selected `owner_id`.
- The upload API can proxy bounded streams for small files or issue a short-lived, object-specific signed upload authorization from the self-hosted storage cluster for large files. The latter is a KSHITIJ-controlled storage URL, not a hosted presigned service. Restrict key, method, content-length/checksum where supported, and expiry; never return cluster credentials. On completion, independently verify object existence, size, checksum, type, and owner before marking it pending.
- Enforce request limits at reverse proxy and application layer. For large video, use resumable/multipart upload with server-issued, per-part authorization and bounded part counts; do not make a client-supplied key authoritative.
- Generate random object keys on the server; ignore the client filename for path creation. Store a sanitized display filename only if the product needs it.
- Validate declared MIME against file signatures and decoded media. Reject executables, archives, SVG/HTML until explicitly threat-modeled, malformed files, oversized dimensions/durations, and unsupported codecs.
- Before content becomes visible, re-encode images to safe formats, strip EXIF/GPS metadata, compute dimensions/checksum, and optionally scan quarantine with a KSHITIJ-operated malware scanner.
- Add object and account quotas, upload expiration/cleanup, idempotency, and an abuse reporting/takedown path.

### FFmpeg worker

- Run FFmpeg as a non-root worker in a restricted container/process profile with no shell interpolation, no outbound network, read-only application filesystem, bounded CPU/memory/runtime, and per-job temporary storage limits.
- Invoke subprocesses with a fixed argument array; never build a command string from user input. Validate that the source object key resolves inside the designated quarantine root.
- Use `ffprobe` to inspect duration/streams; apply strict duration, dimensions, frame-rate, audio-track, and output-size ceilings.
- Generate a poster/thumbnail, normalized playback rendition, and (if product approves) adaptive HLS variants. Record each output as a child/variant of a media asset; publish only after all required outputs pass validation.
- Store state transitions such as `uploaded -> queued -> processing -> ready|rejected|failed` and retry transient failures with bounded attempts. A failed worker must not leave the asset publicly readable.

## Serving and privacy

- Keep storage private by default. A KSHITIJ media delivery endpoint checks owner/audience/follow/block/story-expiry policy before serving. Use internal web-server acceleration only after authorization has succeeded.
- For object storage, resolve asset IDs through PostgreSQL and issue a very short-lived, object-specific read authorization only after checking current visibility. Private HLS manifests/segments need equivalent authorization; a private manifest must not point at indefinitely public segments. Prevent referrer/log leakage and keep signed URLs out of analytics.
- Public assets may use immutable cache headers once public exposure is intentional; private media must not become public due to predictable URLs. Do not put email, account ID, or secrets in storage keys or URLs.
- Do not add a generic “read any object key” endpoint. Resolve only asset IDs through PostgreSQL and authorize before opening a file.
- Log asset ID, actor ID, and outcome; never log passwords, password hashes, access/refresh tokens, recovery/email-verification links, cookies, or file contents. Avoid logging sensitive original filenames.
- Deletion removes references transactionally, transitions assets to pending deletion, then removes files asynchronously after retention/legal checks. Reconcile orphan files and missing database objects periodically.

## Data model relation

`media_assets.owner_id -> users.id`. `post_media` links an asset to an owned post with a position. `stories.media_asset_id -> media_assets.id`; `reel_metadata` belongs to a `posts` row of type `reel` and references poster/video assets. Messages may reference approved media through an attachment relation. Every attach operation verifies actor ownership or explicit allowed sharing; attachment IDs alone confer no access.

## Reliability, backup, and risks

- Snapshot/backup media on a cadence compatible with PostgreSQL metadata backups and preserve checksums/manifests for reconciliation. Restore tests must include both DB and bytes.
- Approved planning targets: align media recovery point with the database RPO of <= 15 minutes and work toward <= 4-hour service recovery. These are unverified objectives; capacity and restore drills are required before promising them. Measure upload-to-ready SLO before commitment.
- Main risks: disk exhaustion, malicious/polyglot files, decoder vulnerabilities, unbounded FFmpeg workloads, privacy leakage through direct file paths, dangling records, and backups that restore DB metadata without corresponding files.
- Mitigations: quotas, isolated workers, timely FFmpeg/security updates, private storage, strict media allowlist/re-encoding, monitoring, atomic state transitions, checksums, restore drills, and lifecycle cleanup.
- Before selecting the cluster implementation and sizing it, estimate expected monthly uploads, video bitrate/retention, peak concurrent uploads, replication topology, network bandwidth, and available operations capacity.
