import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Clapperboard, Flame, Heart, MessageCircle, Search } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { socialApi, type SocialPost, type SocialUser, type TrendingHashtag } from "@/social/api";
import { seekVideoPreviewFrame } from "@/social/seekVideoPreviewFrame";

type ExploreFilter = "All" | "Posts" | "Reels";

export function ExplorePage() {
  const [searchParams] = useSearchParams();
  const initialTag = searchParams.get("tag");
  const [query, setQuery] = useState(initialTag ? `#${initialTag}` : "");
  const [filter, setFilter] = useState<ExploreFilter>("All");
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [users, setUsers] = useState<SocialUser[]>([]);
  const [trendingTags, setTrendingTags] = useState<TrendingHashtag[]>([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [usersLoading, setUsersLoading] = useState(true);
  const [postsError, setPostsError] = useState("");
  const [usersError, setUsersError] = useState("");
  const [actionError, setActionError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const kind = filter === "Posts" ? "post" : filter === "Reels" ? "reel" : undefined;

  useEffect(() => {
    let active = true;
    socialApi.listTrendingHashtags(10)
      .then(({ hashtags }) => {
        if (active) setTrendingTags(hashtags);
      })
      .catch(() => {
        // Non-critical section
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  useEffect(() => {
    const tag = searchParams.get("tag");
    if (tag) setQuery(`#${tag}`);
  }, [searchParams]);

  useEffect(() => {
    let active = true;
    setPostsLoading(true);
    setPostsError("");
    const timer = window.setTimeout(() => {
      socialApi.listPosts(kind, undefined, undefined, undefined, 30, { q: query.trim() || undefined })
        .then(({ posts: loadedPosts }) => {
          if (active) setPosts(loadedPosts);
        })
        .catch((requestError: unknown) => {
          if (active) setPostsError(requestError instanceof Error ? requestError.message : "Could not load posts.");
        })
        .finally(() => {
          if (active) setPostsLoading(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [kind, query, refreshKey]);

  useEffect(() => {
    let active = true;
    setUsersLoading(true);
    setUsersError("");
    const timer = window.setTimeout(() => {
      socialApi.listUsers(query.trim(), 20)
        .then(({ users: results }) => {
          if (active) setUsers(results);
        })
        .catch((requestError: unknown) => {
          if (active) setUsersError(requestError instanceof Error ? requestError.message : "Could not search accounts.");
        })
        .finally(() => {
          if (active) setUsersLoading(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, refreshKey]);

  async function toggleFollow(person: SocialUser) {
    setActionError("");
    try {
      const result = person.is_following || person.follow_requested
        ? await socialApi.unfollowUser(person.id)
        : await socialApi.followUser(person.id);
      setUsers((current) => current.map((item) => item.id === person.id
        ? { ...item, is_following: result.following, follow_requested: result.requested }
        : item));
      setRefreshKey((key) => key + 1);
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : "Could not update follow status.");
    }
  }

  return (
    <div className="mx-auto max-w-[1080px] px-4 pb-24 pt-5 md:px-7 md:py-7">
      <header className="mb-5">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Discover</p>
        <h1 className="mt-1 text-2xl font-extrabold">Explore KSHITIJ</h1>
      </header>
      <label className="flex h-12 items-center rounded-2xl border border-line/[0.08] bg-surface px-4">
        <Search size={19} className="text-muted" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} className="h-full flex-1 bg-transparent px-3 text-sm outline-none placeholder:text-muted" placeholder="Search people, captions, or #hashtags" aria-label="Search people and posts" />
      </label>

      {trendingTags.length > 0 && (
        <section className="mt-4" aria-label="Trending hashtags">
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-extrabold text-primary">
              <Flame size={14} /> Trending
            </span>
            {trendingTags.map((item) => {
              const activeTag = query.trim().toLowerCase() === `#${item.tag}`;
              return (
                <button
                  key={item.tag}
                  type="button"
                  onClick={() => setQuery(activeTag ? "" : `#${item.tag}`)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition ${
                    activeTag
                      ? "border-primary bg-primary text-white"
                      : "border-line/[0.10] bg-surface text-ink hover:border-primary/50"
                  }`}
                >
                  #{item.tag}
                  <span className={`text-[10px] ${activeTag ? "text-white/80" : "text-muted"}`}>{item.count}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="mt-6" aria-label="People">
        <div className="mb-3 flex items-center justify-between"><h2 className="text-base font-bold">{query.trim() ? "Search results" : "People to follow"}</h2><span className="text-xs text-muted">Real KSHITIJ accounts</span></div>
        {actionError && <p role="alert" className="mb-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-500">{actionError}</p>}
        {usersError && <p role="alert" className="mb-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-500">{usersError}</p>}
        {usersLoading && <p className="py-5 text-sm text-muted">Searching accounts…</p>}
        {!usersLoading && users.length > 0 && (
          <div className="no-scrollbar flex gap-3 overflow-x-auto pb-2">
            {users.map((person) => (
              <article key={person.id} className="flex w-[190px] shrink-0 flex-col items-center rounded-[20px] border border-line/[0.08] bg-surface p-5">
                <Link to={`/profile/${encodeURIComponent(person.username)}`} aria-label={`View ${person.full_name}'s profile`}><ProfileAvatar name={person.full_name} avatarUrl={person.avatar_url} size="lg" /></Link>
                <Link to={`/profile/${encodeURIComponent(person.username)}`} className="mt-3 max-w-full truncate text-sm font-bold hover:underline">{person.full_name}</Link>
                <p className="max-w-full truncate text-xs text-muted">@{person.username}</p>
                {person.bio && <p className="mt-2 line-clamp-2 text-center text-xs text-muted">{person.bio}</p>}
                <button onClick={() => void toggleFollow(person)} aria-pressed={person.is_following || person.follow_requested} className={`mt-4 h-9 w-full rounded-full text-xs font-bold ${person.is_following || person.follow_requested ? "bg-elevated text-muted" : "bg-primary text-white"}`}>{person.is_following ? "Following" : person.follow_requested ? "Requested" : "Follow"}</button>
              </article>
            ))}
          </div>
        )}
        {!usersLoading && !usersError && users.length === 0 && <p className="rounded-2xl border border-line/[0.08] p-6 text-center text-sm text-muted">{query.trim() ? "No accounts match your search." : "No other accounts are available yet."}</p>}
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold">Posts from your community</h2>
          <div className="flex gap-1 rounded-full bg-surface p-1">
            {(["All", "Posts", "Reels"] as const).map((item) => (
              <button key={item} onClick={() => setFilter(item)} className={`h-8 rounded-full px-3 text-xs font-bold ${filter === item ? "bg-primary text-white" : "text-muted"}`}>{item}</button>
            ))}
          </div>
        </div>
        {postsError && <p role="alert" className="mb-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-500">{postsError}</p>}
        {postsLoading && <p className="py-8 text-center text-sm text-muted">Loading posts…</p>}
        {!postsLoading && posts.length > 0 && (
          <div className="grid grid-cols-2 items-start gap-2 md:grid-cols-3 md:gap-3">
            {posts.map((post) => (
              <Link key={post.id} to={post.kind === "reel" ? `/reels?post=${post.id}` : `/?post=${post.id}`} aria-label={`Open ${post.kind} by ${post.author_name}`} className={`group relative w-full overflow-hidden rounded-xl bg-elevated ${post.kind === "reel" ? "aspect-[9/16]" : "aspect-[4/5]"}`}>
                {post.media_url && post.media_type?.startsWith("video/") ? (
                  <video src={post.media_url} muted playsInline preload="metadata" onLoadedMetadata={(event) => seekVideoPreviewFrame(event.currentTarget)} className="h-full w-full object-cover" />
                ) : post.media_url ? (
                  <img src={post.media_url} alt={post.caption || "Post"} loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <span className="grid h-full place-items-center bg-gradient-to-br from-primary/20 to-secondary/20 p-4 text-center text-sm">{post.caption}</span>
                )}
                {post.kind === "reel" && (
                  <span className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/50 text-white backdrop-blur-md" aria-hidden="true">
                    <Clapperboard size={13} />
                  </span>
                )}
                <span className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/80 via-black/15 to-transparent p-3 text-left opacity-0 transition group-hover:opacity-100">
                  <span className="mb-1 flex items-center gap-3 text-[11px] font-bold text-white">
                    <span className="inline-flex items-center gap-1"><Heart size={12} fill="white" /> {post.like_count}</span>
                    <span className="inline-flex items-center gap-1"><MessageCircle size={12} fill="white" /> {post.comment_count}</span>
                  </span>
                  <span className="line-clamp-2 text-xs font-semibold text-white">{post.author_name}{post.caption ? ` · ${post.caption}` : ""}</span>
                </span>
              </Link>
            ))}
          </div>
        )}
        {!postsLoading && !postsError && posts.length === 0 && <p className="rounded-2xl border border-line/[0.08] p-8 text-center text-sm text-muted">Posts from you and the people you follow will appear here.</p>}
      </section>
    </div>
  );
}
