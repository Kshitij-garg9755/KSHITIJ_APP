import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Clapperboard, MessageCircle, Volume2, VolumeX } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { PostActions } from "@/social/PostActions";
import { socialApi, type SocialPost } from "@/social/api";

export function ReelsPage() {
  const [reels, setReels] = useState<SocialPost[]>([]);
  const [index, setIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [playbackError, setPlaybackError] = useState("");
  const [searchParams] = useSearchParams();
  const listRef = useRef<HTMLDivElement>(null);
  const videosRef = useRef(new Map<number, HTMLVideoElement>());

  useEffect(() => {
    let active = true;
    const requestedUserId = Number(searchParams.get("userId"));
    const authorId = Number.isInteger(requestedUserId) && requestedUserId > 0 ? requestedUserId : undefined;
    socialApi.listPosts("reel", authorId)
      .then(({ posts }) => {
        if (active) setReels(posts);
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Could not load reels.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [searchParams]);

  useEffect(() => {
    if (!reels.length) return;
    const requestedId = Number(searchParams.get("post"));
    if (Number.isInteger(requestedId) && requestedId > 0) {
      const requestedIndex = reels.findIndex((reel) => reel.id === requestedId);
      if (requestedIndex >= 0) setIndex(requestedIndex);
    }
  }, [reels, searchParams]);

  useEffect(() => {
    const root = listRef.current;
    if (!root || !reels.length) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          const itemIndex = Number((entry.target as HTMLElement).dataset.index);
          if (Number.isInteger(itemIndex)) setIndex(itemIndex);
        }
      }
    }, { root, threshold: [0.6] });
    root.querySelectorAll<HTMLElement>("[data-index]").forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [reels]);

  useEffect(() => {
    videosRef.current.forEach((video, videoIndex) => {
      const isActive = videoIndex === index;
      video.muted = muted || !isActive;
      if (!isActive) video.pause();
    });
  }, [index, muted, reels]);

  useEffect(() => {
    let active = true;
    setPlaybackError("");
    const activeVideo = videosRef.current.get(index);
    if (activeVideo?.paused) {
      activeVideo.play().catch((playError: unknown) => {
        if (!active || (playError instanceof DOMException && playError.name === "AbortError")) return;
        setPlaybackError(
          playError instanceof DOMException && playError.name === "NotAllowedError"
            ? "Tap the video to start playback."
            : "This reel could not start playing.",
        );
      });
    }

    return () => {
      active = false;
    };
  }, [index, reels]);

  useEffect(() => {
    const activeReel = reels[index];
    if (!activeReel) return;
    document.getElementById(`reel-${activeReel.id}`)?.scrollIntoView({ block: "start" });
  }, [index, reels]);

  function removeReel(reelId: number) {
    const deletedIndex = reels.findIndex((reel) => reel.id === reelId);
    setReels((current) => current.filter((reel) => reel.id !== reelId));
    setIndex((current) => {
      if (deletedIndex < current) return current - 1;
      if (deletedIndex === current) return Math.max(0, Math.min(current, reels.length - 2));
      return current;
    });
  }

  if (loading) return <div className="grid h-[calc(100dvh-68px)] place-items-center text-sm text-muted">Loading reels…</div>;
  if (error) return <div role="alert" className="grid h-[calc(100dvh-68px)] place-items-center p-6 text-center text-sm text-red-500">{error}</div>;
  if (reels.length === 0) {
    return (
      <div className="grid h-[calc(100dvh-68px)] place-items-center p-6 text-center">
        <div><h1 className="text-xl font-bold">No reels yet</h1><p className="mt-2 text-sm text-muted">Share the first video with your community.</p><Link to="/create" className="mt-5 inline-flex rounded-full bg-primary px-5 py-3 text-sm font-bold text-white">Create a reel</Link></div>
      </div>
    );
  }

  return (
    <div ref={listRef} className="h-[calc(100dvh-68px)] snap-y snap-mandatory overflow-y-auto overscroll-contain bg-[#09090d] md:h-screen" aria-label="Reels feed">
      {reels.map((reel, itemIndex) => (
        <article key={reel.id} id={`reel-${reel.id}`} data-index={itemIndex} className="relative mx-auto h-[calc(100dvh-68px)] min-h-[480px] max-w-[540px] snap-start snap-always overflow-hidden bg-black text-white sm:p-2 md:h-screen md:p-4">
          <div className="absolute inset-0 overflow-hidden bg-black sm:rounded-[26px]">
          {reel.media_url && reel.media_type?.startsWith("video/") ? (
            <video
              ref={(video) => {
                if (video) videosRef.current.set(itemIndex, video);
                else videosRef.current.delete(itemIndex);
              }}
              src={reel.media_url}
              controls
              autoPlay={index === itemIndex}
              muted={muted || index !== itemIndex}
              loop
              playsInline
              preload={index === itemIndex ? "auto" : "metadata"}
              onPlay={(event) => {
                const currentVideo = event.currentTarget;
                if (itemIndex !== index) {
                  currentVideo.pause();
                  currentVideo.muted = true;
                  return;
                }
                videosRef.current.forEach((otherVideo, otherIndex) => {
                  if (otherIndex !== itemIndex) {
                    otherVideo.pause();
                    otherVideo.muted = true;
                  }
                });
                currentVideo.muted = muted;
                setPlaybackError("");
              }}
              onPlaying={() => setPlaybackError("")}
              className="absolute inset-0 h-full w-full object-contain sm:object-cover"
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center bg-gradient-to-br from-primary/30 via-black to-secondary/20 p-8 text-center text-sm text-white/80">This reel does not have a playable video.</div>
          )}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-black/65 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-t from-black/95 via-black/45 to-transparent" />

          <header className="absolute left-4 right-4 top-4 z-10 flex items-center gap-2 sm:left-7 sm:right-7 sm:top-7">
            <span className="grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-black/35 backdrop-blur-md"><Clapperboard size={17} /></span>
            <div className="flex-1">
              <p className="text-sm font-extrabold tracking-wide">Reels</p>
              <p className="text-[10px] text-white/65">Swipe to explore</p>
            </div>
            <span className="rounded-full border border-white/15 bg-black/35 px-3 py-1.5 text-[10px] font-semibold tabular-nums text-white/85 backdrop-blur-md">{itemIndex + 1} <span className="text-white/45">/</span> {reels.length}</span>
            <button onClick={() => setMuted((value) => !value)} className="grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-black/35 backdrop-blur-md transition hover:bg-black/60" aria-label={muted ? "Unmute reel" : "Mute reel"}>{muted ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
          </header>

          <div className="absolute bottom-0 left-0 right-0 z-10 p-4 pb-5 sm:p-7">
            {playbackError && <p role="status" className="mb-2 inline-flex rounded-full border border-white/15 bg-black/55 px-3 py-1.5 text-xs text-white/90 backdrop-blur-md">{playbackError}</p>}
            <div className="mb-3 flex items-center gap-3">
              <Link to={`/profile/${encodeURIComponent(reel.author_username)}`} aria-label={`${reel.author_name}'s profile`} className="rounded-full ring-2 ring-white/80 ring-offset-2 ring-offset-black/30">
                <ProfileAvatar name={reel.author_name} avatarUrl={reel.author_avatar_url} size="sm" />
              </Link>
              <div className="min-w-0 flex-1">
                <Link to={`/profile/${encodeURIComponent(reel.author_username)}`} className="block truncate text-sm font-extrabold">{reel.author_name}</Link>
                <p className="truncate text-[11px] text-white/65">@{reel.author_username}</p>
              </div>
              <Link to={`/messages?userId=${reel.author_id}`} className="flex h-9 items-center gap-1.5 rounded-full border border-white/20 bg-black/30 px-3 text-xs font-bold backdrop-blur-md transition hover:bg-white/15" aria-label={`Message ${reel.author_name}`}><MessageCircle size={15} /> Message</Link>
            </div>
            {reel.caption && <p className="mb-3 line-clamp-2 max-w-[92%] text-sm leading-5 text-white/90">{reel.caption}</p>}
            <div className="rounded-[18px] border border-white/10 bg-black/30 pt-3 backdrop-blur-md">
              <PostActions post={reel} dark onDeleted={() => removeReel(reel.id)} />
            </div>
          </div>
          </div>
        </article>
      ))}
    </div>
  );
}
