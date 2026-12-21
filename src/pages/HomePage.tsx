import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BadgeCheck, Bell, ChevronLeft, ChevronRight, Eye, Heart, MessageCircle, Plus, PlusSquare, RefreshCw, Send, Star, Trash2, X } from "lucide-react";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { useAuth } from "@/auth/useAuth";
import { Logo } from "@/components/ui/Logo";
import { socialApi, type MessageUser, type SocialPost, type SocialUser, type Story, type StoryComment, type StoryViewerEntry } from "@/social/api";
import { NotesBar } from "@/social/NotesBar";
import { PostCard } from "@/social/PostCard";
import { formatRelativeTime } from "@/social/formatRelativeTime";

type StoryGroup = { authorId: number; user: Story; stories: Story[] };

export function HomePage() {
  const { user } = useAuth();
  const storyInput = useRef<HTMLInputElement>(null);
  const [searchParams] = useSearchParams();
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [people, setPeople] = useState<SocialUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [storyError, setStoryError] = useState("");
  const [storiesLoadError, setStoriesLoadError] = useState("");
  const [suggestionsError, setSuggestionsError] = useState("");
  const [storyBusy, setStoryBusy] = useState(false);
  const [activeStory, setActiveStory] = useState<Story | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [feedMode, setFeedMode] = useState<"all" | "following" | "favorites">("all");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hiddenUndoId, setHiddenUndoId] = useState<number | null>(null);
  const [sharePost, setSharePost] = useState<SocialPost | null>(null);
  const [shareUsers, setShareUsers] = useState<MessageUser[]>([]);
  const [shareRecipientId, setShareRecipientId] = useState<number | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareSending, setShareSending] = useState(false);
  const [shareError, setShareError] = useState("");
  const [shareFeedback, setShareFeedback] = useState("");
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!user?.username) return;
    let active = true;
    socialApi.getProfile(user.username)
      .then(({ profile }) => {
        if (active) setMyAvatarUrl(profile.avatar_url);
      })
      .catch(() => {
        // Fallback to initials
      });
    return () => {
      active = false;
    };
  }, [user?.username]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    socialApi.listPosts(undefined, undefined, undefined, undefined, 15, {
      followingOnly: feedMode === "following",
      favoritesOnly: feedMode === "favorites",
    })
      .then(({ posts: loadedPosts, has_more }) => {
        if (active) {
          setPosts(loadedPosts);
          setHasMore(Boolean(has_more));
        }
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Could not load your feed.");
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      });
    socialApi.listStories()
      .then(({ stories: loadedStories }) => {
        if (active) {
          setStories(loadedStories);
          setStoriesLoadError("");
        }
      })
      .catch((requestError: unknown) => {
        if (active) setStoriesLoadError(requestError instanceof Error ? requestError.message : "Could not load stories.");
      });
    socialApi.listUsers("", 6)
      .then(({ users }) => {
        if (active) {
          setPeople(users.filter((item) => !item.is_following));
          setSuggestionsError("");
        }
      })
      .catch((requestError: unknown) => {
        if (active) setSuggestionsError(requestError instanceof Error ? requestError.message : "Could not load suggestions.");
      });
    return () => {
      active = false;
    };
  }, [feedMode, refreshKey]);

  useEffect(() => {
    const requestedId = Number(searchParams.get("post"));
    if (!loading && Number.isInteger(requestedId) && requestedId > 0) {
      document.getElementById(`post-${requestedId}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  }, [loading, posts, searchParams]);

  const storyGroups = useMemo(() => {
    const groups = new Map<number, StoryGroup>();
    for (const story of stories) {
      const current = groups.get(story.author_id);
      if (current) current.stories.push(story);
      else groups.set(story.author_id, { authorId: story.author_id, user: story, stories: [story] });
    }
    return [...groups.values()];
  }, [stories]);
  const ownStoryGroup = storyGroups.find((group) => group.authorId === user?.id);

  async function uploadStory(file?: File) {
    if (!file) return;
    setStoryBusy(true);
    setStoryError("");
    try {
      const { story } = await socialApi.createStory(file);
      setStories((current) => [...current.filter((item) => item.id !== story.id), story]);
    } catch (requestError) {
      setStoryError(requestError instanceof Error ? requestError.message : "Could not publish your story.");
    } finally {
      setStoryBusy(false);
      if (storyInput.current) storyInput.current.value = "";
    }
  }

  async function toggleFollow(person: SocialUser) {
    try {
      const result = person.is_following || person.follow_requested
        ? await socialApi.unfollowUser(person.id)
        : await socialApi.followUser(person.id);
      setPeople((current) => current.map((item) => item.id === person.id
        ? { ...item, is_following: result.following, follow_requested: result.requested }
        : item));
      setRefreshKey((key) => key + 1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update follow status.");
    }
  }

  function handleRefreshFeed() {
    setRefreshing(true);
    setRefreshKey((k) => k + 1);
  }

  function handleHiddenPost(postId: number) {
    setPosts((current) => current.filter((item) => item.id !== postId));
    setHiddenUndoId(postId);
    window.setTimeout(() => {
      setHiddenUndoId((current) => (current === postId ? null : current));
    }, 5000);
  }

  async function undoHidePost() {
    if (!hiddenUndoId) return;
    const id = hiddenUndoId;
    setHiddenUndoId(null);
    await socialApi.unhidePost(id).catch(() => undefined);
    setRefreshKey((k) => k + 1);
  }

  async function loadMorePosts() {
    if (!hasMore || loadingMore || posts.length === 0) return;
    const lastId = posts[posts.length - 1]?.id;
    if (!lastId) return;
    setLoadingMore(true);
    try {
      const { posts: morePosts, has_more } = await socialApi.listPosts(undefined, undefined, undefined, lastId, 15, {
        followingOnly: feedMode === "following",
        favoritesOnly: feedMode === "favorites",
      });
      setPosts((current) => {
        const existing = new Set(current.map((item) => item.id));
        return [...current, ...morePosts.filter((item) => !existing.has(item.id))];
      });
      setHasMore(Boolean(has_more));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not load more posts.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function openPostShare(post: SocialPost) {
    setSharePost(post);
    setShareUsers([]);
    setShareRecipientId(null);
    setShareLoading(true);
    setShareError("");
    setShareFeedback("");
    try {
      const { users } = await socialApi.listMessageUsers();
      setShareUsers(users);
      setShareRecipientId(users[0]?.id ?? null);
    } catch (requestError) {
      setShareError(requestError instanceof Error ? requestError.message : "Could not load message recipients.");
    } finally {
      setShareLoading(false);
    }
  }

  async function sendPostToMessage() {
    if (!sharePost || shareRecipientId === null || shareSending) return;
    setShareSending(true);
    setShareError("");
    try {
      const targetUrl =
        sharePost.kind === "reel"
          ? `${window.location.origin}/reels?userId=${sharePost.author_id}&post=${sharePost.id}`
          : `${window.location.origin}/?post=${sharePost.id}`;
      await socialApi.sendMessage(shareRecipientId, `Check out this ${sharePost.kind}: ${targetUrl}`);
      setSharePost(null);
      setShareFeedback("Shared in messages.");
    } catch (requestError) {
      setShareError(requestError instanceof Error ? requestError.message : "Could not share this post.");
    } finally {
      setShareSending(false);
    }
  }

  const moveStory = useCallback((direction: 1 | -1) => {
    if (!activeStory) return;
    const index = stories.findIndex((story) => story.id === activeStory.id);
    const next = index + direction;
    if (next < 0 || next >= stories.length) {
      setActiveStory(null);
      return;
    }
    setActiveStory(stories[next]);
  }, [activeStory, stories]);

  async function removeActiveStory() {
    if (!activeStory || activeStory.author_id !== user?.id) return;
    try {
      await socialApi.deleteStory(activeStory.id);
      setStories((current) => current.filter((story) => story.id !== activeStory.id));
      setActiveStory(null);
    } catch (requestError) {
      setStoryError(requestError instanceof Error ? requestError.message : "Could not delete the story.");
    }
  }

  function updateActiveStory(updatedStory: Story) {
    setStories((current) => current.map((item) => item.id === updatedStory.id ? updatedStory : item));
    setActiveStory(updatedStory);
  }

  return (
    <div className="mx-auto max-w-[1080px] px-3 pb-24 pt-3 sm:px-5 md:py-7">
      <header className="relative mb-5 flex items-center justify-between border-b border-line/[0.08] pb-3 md:hidden">
        <Logo compact />
        <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 bg-gradient-to-r from-cyan-400 via-fuchsia-400 to-amber-300 bg-clip-text text-[15px] font-extrabold tracking-[0.16em] text-transparent">KSHITIJ</span>
        <div className="flex items-center gap-1">
          <Link to="/create" aria-label="Create a post" className="grid h-10 w-10 place-items-center rounded-full text-ink hover:bg-surface"><PlusSquare size={22} /></Link>
          <Link to="/notifications" aria-label="Notifications" className="grid h-10 w-10 place-items-center rounded-full text-ink hover:bg-surface"><Bell size={21} /></Link>
          <Link to="/messages" aria-label="Messages" className="grid h-10 w-10 place-items-center rounded-full text-ink hover:bg-surface"><Send size={21} /></Link>
        </div>
      </header>

      <div className="grid gap-8 xl:grid-cols-[minmax(0,630px)_300px] xl:justify-center">
        <main className="min-w-0">
          <header className="relative mb-5 hidden items-center justify-between md:flex">
            <div>
              <h1 className="text-2xl font-extrabold">Home</h1>
            </div>
            <p className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 bg-gradient-to-r from-cyan-400 via-fuchsia-400 to-amber-300 bg-clip-text text-xs font-bold uppercase tracking-[0.16em] text-transparent">KSHITIJ</p>
            <div className="flex gap-2">
              <Link to="/notifications" aria-label="Notifications" className="grid h-10 w-10 place-items-center rounded-full border border-line/[0.08] text-ink hover:bg-surface"><Bell size={19} /></Link>
              <Link to="/messages" aria-label="Messages" className="grid h-10 w-10 place-items-center rounded-full border border-line/[0.08] text-ink hover:bg-surface"><MessageCircle size={19} /></Link>
              <Link to="/create" className="flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-bold text-white transition hover:brightness-110"><PlusSquare size={17} /> Create post</Link>
            </div>
          </header>

          <NotesBar myAvatarUrl={myAvatarUrl} />

          <section className="mb-5 overflow-hidden rounded-[24px] border border-line/[0.08] bg-gradient-to-br from-surface via-surface to-primary/[0.07] px-4 py-4 shadow-[0_12px_36px_rgba(0,0,0,0.12)] sm:px-5" aria-label="Stories">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold tracking-tight">Stories</h2>
                <p className="mt-0.5 text-[11px] text-muted">Moments that disappear after 24 hours</p>
              </div>
              <span className="rounded-full border border-line/[0.08] bg-canvas/40 px-2.5 py-1 text-[10px] font-semibold text-muted">24 hours</span>
            </div>
            <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1">
              <div className="relative flex w-[80px] shrink-0 flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => ownStoryGroup ? setActiveStory(ownStoryGroup.stories[0]) : storyInput.current?.click()}
                  disabled={storyBusy}
                  aria-label={ownStoryGroup ? "View your story" : "Add to your story"}
                  className="group grid h-[76px] w-[76px] place-items-center rounded-full bg-gradient-to-br from-primary via-fuchsia-500 to-amber-400 p-[3px] transition-transform duration-200 hover:scale-[1.04] disabled:opacity-60"
                >
                  <ProfileAvatar
                    name={user?.full_name || "Your story"}
                    avatarUrl={ownStoryGroup?.user.avatar_url || myAvatarUrl}
                    size="lg"
                    className="h-full w-full border-[3px] border-surface shadow-lg"
                  />
                </button>
                <span className="w-full truncate text-center text-[11px] font-semibold text-ink">{storyBusy ? "Uploading…" : "Your story"}</span>
                <button
                  type="button"
                  onClick={() => storyInput.current?.click()}
                  disabled={storyBusy}
                  aria-label="Add to your story"
                  className="absolute right-0 top-[48px] grid h-7 w-7 place-items-center rounded-full border-[3px] border-surface bg-primary text-white shadow-lg transition hover:brightness-110 disabled:opacity-60"
                >
                  <Plus size={14} strokeWidth={3} />
                </button>
              </div>
              {storyGroups.filter((group) => group.authorId !== user?.id).map((group) => (
                <button key={group.authorId} type="button" onClick={() => setActiveStory(group.stories[0])} aria-label={`View ${group.user.author_name}'s story`} className="group flex w-[80px] shrink-0 flex-col items-center gap-2">
                  <span className="grid h-[76px] w-[76px] place-items-center rounded-full bg-gradient-to-br from-primary via-fuchsia-500 to-amber-400 p-[3px] transition-transform duration-200 group-hover:scale-[1.04]">
                    <ProfileAvatar name={group.user.author_name} avatarUrl={group.user.avatar_url} size="lg" className="h-full w-full border-[3px] border-surface shadow-lg" />
                  </span>
                  <span className="w-full truncate text-center text-[11px] font-medium text-muted group-hover:text-ink">{group.user.author_name}</span>
                </button>
              ))}
            </div>
            <input ref={storyInput} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" className="hidden" onChange={(event) => void uploadStory(event.target.files?.[0])} />
            {storiesLoadError && <p role="alert" className="mt-3 text-xs text-red-500">{storiesLoadError}</p>}
            {storyError && <p role="alert" className="mt-3 text-xs text-red-500">{storyError}</p>}
          </section>

          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-line/[0.09] bg-surface/90 p-1.5 shadow-sm" role="tablist" aria-label="Feed filter">
            <button
              type="button"
              role="tab"
              aria-selected={feedMode === "all"}
              onClick={() => setFeedMode("all")}
              className={`h-10 flex-1 rounded-xl text-[11px] font-extrabold uppercase tracking-wider transition ${feedMode === "all" ? "bg-gradient-to-r from-primary to-secondary text-white shadow-sm" : "text-muted hover:text-ink"}`}
            >
              For You
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={feedMode === "following"}
              onClick={() => setFeedMode("following")}
              className={`h-10 flex-1 rounded-xl text-[11px] font-extrabold uppercase tracking-wider transition ${feedMode === "following" ? "bg-gradient-to-r from-primary to-secondary text-white shadow-sm" : "text-muted hover:text-ink"}`}
            >
              Following
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={feedMode === "favorites"}
              onClick={() => setFeedMode("favorites")}
              className={`inline-flex h-10 flex-1 items-center justify-center gap-1 rounded-xl text-[11px] font-extrabold uppercase tracking-wider transition ${feedMode === "favorites" ? "bg-gradient-to-r from-amber-500 to-fuchsia-500 text-white shadow-sm" : "text-muted hover:text-ink"}`}
            >
              <Star size={12} fill={feedMode === "favorites" ? "currentColor" : "none"} /> Favorites
            </button>
            <button
              type="button"
              onClick={handleRefreshFeed}
              disabled={refreshing}
              aria-label="Refresh feed"
              title="Refresh feed"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-elevated hover:text-ink"
            >
              <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />
            </button>
          </div>

          {error && <p role="alert" className="mb-4 rounded-2xl bg-red-500/10 p-4 text-sm text-red-500">{error}</p>}
          {loading && (
            <div className="space-y-5" aria-label="Loading feed">
              {[0, 1].map((item) => (
                <div key={item} className="overflow-hidden rounded-[22px] border border-line/[0.08] bg-surface">
                  <div className="flex animate-pulse items-center gap-3 p-4"><span className="h-10 w-10 rounded-full bg-elevated" /><span className="h-3 w-32 rounded bg-elevated" /></div>
                  <div className="aspect-square animate-pulse bg-elevated/70" />
                </div>
              ))}
            </div>
          )}

          {!loading && !error && posts.length === 0 && (
            <div className="rounded-[24px] border border-line/[0.08] bg-surface px-6 py-12 text-center sm:px-10">
              <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-primary/10 text-primary"><PlusSquare size={28} /></span>
              <h2 className="mt-5 text-xl font-extrabold">Your feed starts here</h2>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted">Follow people to see their posts and reels here, or share your first post.</p>
              <Link to="/create" className="mt-6 inline-flex h-11 items-center rounded-full bg-primary px-5 text-sm font-bold text-white">Create your first post</Link>
            </div>
          )}

          <div className="space-y-5">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUserId={user?.id}
                onDeleted={() => setPosts((current) => current.filter((item) => item.id !== post.id))}
                onHidden={handleHiddenPost}
                onShareToMessages={() => void openPostShare(post)}
              />
            ))}
          </div>
          {hasMore && (
            <div className="mt-6 text-center">
              <button
                type="button"
                onClick={() => void loadMorePosts()}
                disabled={loadingMore}
                className="h-11 rounded-full border border-line/[0.12] bg-surface px-6 text-xs font-bold hover:bg-elevated disabled:opacity-50"
              >
                {loadingMore ? "Loading…" : "Load more posts"}
              </button>
            </div>
          )}
        </main>

        <aside className="hidden xl:block">
          <div className="sticky top-8 space-y-5">
            <section className="flex items-center gap-3 px-1 py-2">
              <ProfileAvatar name={user?.full_name || "Your account"} avatarUrl={myAvatarUrl} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{user?.full_name || "Your account"}</p>
                <p className="truncate text-xs text-muted">@{user?.username || "username"}</p>
              </div>
              <Link to={`/profile/${encodeURIComponent(user?.username || "")}`} className="text-xs font-bold text-primary">Profile</Link>
            </section>

            <section className="rounded-[20px] border border-line/[0.08] bg-surface p-4">
              <div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-bold">Discover people</h2><Link to="/explore" className="text-xs font-bold text-primary">See all</Link></div>
              <div className="space-y-4">
                {people.map((person) => (
                  <div key={person.id} className="flex items-center gap-2">
                    <Link to={`/profile/${encodeURIComponent(person.username)}`}><ProfileAvatar name={person.full_name} avatarUrl={person.avatar_url} size="sm" /></Link>
                    <Link to={`/profile/${encodeURIComponent(person.username)}`} className="min-w-0 flex-1 truncate text-xs font-bold">{person.full_name}</Link>
                    <button onClick={() => void toggleFollow(person)} aria-pressed={person.is_following || person.follow_requested} className="text-[11px] font-bold text-primary">{person.is_following ? "Following" : person.follow_requested ? "Requested" : "Follow"}</button>
                  </div>
                ))}
                {suggestionsError && <p role="alert" className="text-xs text-red-500">{suggestionsError}</p>}
                {!people.length && <p className="text-xs leading-5 text-muted">New people will show up here as they join KSHITIJ.</p>}
              </div>
            </section>

            <div className="px-1 text-[11px] leading-5 text-muted">
              <p>KSHITIJ · Connect with your world</p>
              <p className="mt-1">Stories disappear after 24 hours.</p>
            </div>
          </div>
        </aside>
      </div>

      {activeStory && (
        <StoryViewer
          story={activeStory}
          stories={stories}
          isOwn={activeStory.author_id === user?.id}
          onClose={() => setActiveStory(null)}
          onMove={moveStory}
          onDelete={() => void removeActiveStory()}
          onUpdate={updateActiveStory}
        />
      )}

      {sharePost && (
        <div
          className="fixed inset-0 z-[120] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={(event) => {
            if (event.target === event.currentTarget && !shareSending) setSharePost(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-post-title"
            className="max-h-[80dvh] w-full max-w-sm overflow-hidden rounded-[24px] border border-line/[0.10] bg-surface shadow-2xl"
          >
            <header className="flex h-14 items-center border-b border-line/[0.08] px-4">
              <h2 id="share-post-title" className="font-extrabold">Share in messages</h2>
              <button
                type="button"
                onClick={() => setSharePost(null)}
                disabled={shareSending}
                className="ml-auto grid h-9 w-9 place-items-center rounded-full bg-canvas text-muted disabled:opacity-50"
                aria-label="Close share dialog"
              >
                <X size={17} />
              </button>
            </header>
            <div className="max-h-[calc(80dvh-56px)] overflow-y-auto p-4">
              <p className="mb-3 text-xs leading-5 text-muted">
                Choose someone you follow to send @{sharePost.author_username}’s {sharePost.kind}.
              </p>
              {shareError && <p role="alert" className="mb-3 rounded-xl bg-red-500/10 p-3 text-xs text-red-500">{shareError}</p>}
              {shareLoading && <p className="py-6 text-center text-sm text-muted">Loading people…</p>}
              {!shareLoading && shareUsers.length === 0 && !shareError && (
                <p className="rounded-2xl border border-line/[0.08] p-5 text-center text-sm text-muted">Follow someone to start a conversation before sharing.</p>
              )}
              {!shareLoading && shareUsers.map((person) => (
                <button
                  type="button"
                  key={person.id}
                  onClick={() => setShareRecipientId(person.id)}
                  aria-pressed={shareRecipientId === person.id}
                  className={`mb-1 flex w-full items-center gap-3 rounded-2xl p-3 text-left transition ${shareRecipientId === person.id ? "bg-primary/10 ring-1 ring-primary/25" : "hover:bg-canvas/70"}`}
                >
                  <ProfileAvatar name={person.full_name} avatarUrl={person.avatar_url} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{person.full_name}</span>
                    <span className="block truncate text-xs text-muted">@{person.username}</span>
                  </span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => void sendPostToMessage()}
                disabled={shareLoading || shareSending || shareRecipientId === null}
                className="mt-4 h-11 w-full rounded-xl bg-primary text-sm font-bold text-white disabled:opacity-50"
              >
                {shareSending ? "Sending…" : "Send"}
              </button>
            </div>
          </section>
        </div>
      )}

      {hiddenUndoId !== null && (
        <div role="status" className="animate-toast-in fixed bottom-20 left-1/2 z-[120] flex -translate-x-1/2 items-center gap-3 rounded-full border border-line/[0.12] bg-surface px-4 py-2.5 text-xs font-bold shadow-2xl">
          <span>Post hidden from feed</span>
          <button type="button" onClick={() => void undoHidePost()} className="text-primary underline">
            Undo
          </button>
        </div>
      )}

      {shareFeedback && (
        <div role="status" className="animate-toast-in fixed bottom-20 left-1/2 z-[110] flex -translate-x-1/2 items-center gap-3 rounded-full border border-line/[0.10] bg-surface px-4 py-2 text-sm shadow-xl">
          {shareFeedback}
          <button type="button" onClick={() => setShareFeedback("")} aria-label="Dismiss share status" className="grid h-6 w-6 place-items-center rounded-full text-muted hover:bg-elevated"><X size={14} /></button>
        </div>
      )}
    </div>
  );
}

function StoryViewer({ story, stories, isOwn, onClose, onMove, onDelete, onUpdate }: {
  story: Story;
  stories: Story[];
  isOwn: boolean;
  onClose: () => void;
  onMove: (direction: 1 | -1) => void;
  onDelete: () => void;
  onUpdate: (story: Story) => void;
}) {
  const [remaining, setRemaining] = useState(5);
  const advanced = useRef(false);
  const authorStories = stories.filter((item) => item.author_id === story.author_id);
  const currentStoryIndex = authorStories.findIndex((item) => item.id === story.id);
  const isVideo = story.media_type.startsWith("video/");
  const [videoProgress, setVideoProgress] = useState(0);
  const [comments, setComments] = useState<StoryComment[]>([]);
  const [showComments, setShowComments] = useState(false);
  const [showViewers, setShowViewers] = useState(false);
  const [viewers, setViewers] = useState<StoryViewerEntry[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const [commentError, setCommentError] = useState("");
  const [storyPaused, setStoryPaused] = useState(false);
  useEffect(() => {
    setVideoProgress(0);
    setStoryPaused(false);
    if (isVideo) return;
    advanced.current = false;
    setRemaining(5);
  }, [story.id, isVideo]);
  useEffect(() => {
    if (isVideo || storyPaused || showComments || showViewers || commentBusy) return;
    const timer = window.setInterval(() => setRemaining((value) => value - 1), 1000);
    return () => window.clearInterval(timer);
  }, [story.id, isVideo, storyPaused, showComments, showViewers, commentBusy]);
  useEffect(() => {
    let active = true;
    setComments([]);
    setViewers([]);
    setShowViewers(false);
    setCommentError("");
    setShowComments(false);
    if (!isOwn) {
      void socialApi.recordStoryView(story.id).catch(() => undefined);
    }
    socialApi.listStoryComments(story.id)
      .then(({ comments: loadedComments }) => {
        if (active) setComments(loadedComments);
      })
      .catch((requestError: unknown) => {
        if (active) setCommentError(requestError instanceof Error ? requestError.message : "Could not load story comments.");
      });
    return () => {
      active = false;
    };
  }, [story.id, isOwn]);

  function openViewers() {
    setShowViewers(true);
    setShowComments(false);
    socialApi.listStoryViewers(story.id)
      .then(({ viewers: loaded }) => setViewers(loaded))
      .catch(() => undefined);
  }
  useEffect(() => {
    if (remaining <= 0 && !advanced.current) {
      advanced.current = true;
      onMove(1);
    }
  }, [remaining, onMove]);

  async function toggleLike() {
    if (likeBusy) return;
    setLikeBusy(true);
    setCommentError("");
    try {
      const result = story.liked_by_me
        ? await socialApi.unlikeStory(story.id)
        : await socialApi.likeStory(story.id);
      onUpdate({ ...story, ...result });
    } catch (requestError) {
      setCommentError(requestError instanceof Error ? requestError.message : "Could not update story like.");
    } finally {
      setLikeBusy(false);
    }
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = commentDraft.trim();
    if (!body || commentBusy) return;
    setCommentBusy(true);
    setCommentError("");
    try {
      const { comment } = await socialApi.addStoryComment(story.id, body);
      setComments((current) => [...current, comment]);
      setCommentDraft("");
      onUpdate({ ...story, comment_count: story.comment_count + 1 });
    } catch (requestError) {
      setCommentError(requestError instanceof Error ? requestError.message : "Could not add your comment.");
    } finally {
      setCommentBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/85 p-0 backdrop-blur-md sm:p-5" role="dialog" aria-modal="true" aria-label={`${story.author_name}'s story`}>
      <div className="relative flex h-[100dvh] w-full max-w-[430px] flex-col overflow-hidden border border-white/10 bg-black text-white shadow-2xl sm:h-[min(88dvh,780px)] sm:rounded-[28px]">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-40 bg-gradient-to-b from-black/75 to-transparent" />
        <div className="absolute left-3 right-3 top-3 z-30 flex gap-1.5" aria-label={`Story ${currentStoryIndex + 1} of ${authorStories.length}`}>
          {authorStories.map((item, index) => (
            <span key={item.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
              <span
                className="block h-full rounded-full bg-white transition-[width] duration-300"
                style={{ width: index < currentStoryIndex ? "100%" : index === currentStoryIndex ? `${isVideo ? videoProgress : Math.max(0, Math.min(100, ((5 - remaining) / 5) * 100))}%` : "0%" }}
              />
            </span>
          ))}
        </div>
        <header className="absolute left-4 right-3 top-7 z-20 flex items-center gap-2.5">
          <ProfileAvatar name={story.author_name} avatarUrl={story.avatar_url} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold">{story.author_name}</span>
            <span className="mt-0.5 block text-[10px] font-medium text-white/65">{formatRelativeTime(story.created_at)}</span>
          </span>
          {isOwn && (
            <button
              type="button"
              onClick={openViewers}
              className="inline-flex h-9 items-center gap-1 rounded-full bg-black/35 px-2.5 text-xs font-bold text-white/95 backdrop-blur-sm transition hover:bg-white/15"
              aria-label="View story viewers"
            >
              <Eye size={15} /> {story.view_count ?? 0}
            </button>
          )}
          {isOwn && <button onClick={onDelete} className="grid h-9 w-9 place-items-center rounded-full bg-black/35 text-white/90 transition hover:bg-white/15" aria-label="Delete story"><Trash2 size={17} /></button>}
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full bg-black/35 text-white/90 transition hover:bg-white/15" aria-label="Close story"><X size={19} /></button>
        </header>
        {isVideo ? (
          <video
            src={story.media_url}
            autoPlay
            controls
            playsInline
            onTimeUpdate={(event) => {
              const { currentTime, duration } = event.currentTarget;
              if (duration > 0) setVideoProgress((currentTime / duration) * 100);
            }}
            onEnded={() => onMove(1)}
            className="h-full w-full object-contain"
          />
        ) : (
          <img src={story.media_url} alt={`${story.author_name}'s story`} className="h-full w-full object-contain" />
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-64 bg-gradient-to-t from-black via-black/80 to-transparent" />
        <button onClick={() => onMove(-1)} className="absolute bottom-1/2 left-3 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/35 text-white/90 backdrop-blur-sm transition hover:bg-black/60" aria-label="Previous story"><ChevronLeft size={22} /></button>
        <button onClick={() => onMove(1)} className="absolute bottom-1/2 right-3 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/35 text-white/90 backdrop-blur-sm transition hover:bg-black/60" aria-label="Next story"><ChevronRight size={22} /></button>
        {!story.media_type.startsWith("video/") && <span className="absolute bottom-3 right-4 z-20 rounded-full bg-black/35 px-2.5 py-1 text-[10px] font-semibold text-white/80 backdrop-blur-sm">{remaining}s</span>}
        {showViewers && isOwn && (
          <section className="absolute bottom-[142px] left-3 right-3 z-30 max-h-[42%] overflow-hidden rounded-2xl border border-white/10 bg-black/85 shadow-2xl backdrop-blur-xl" aria-label="Story viewers">
            <header className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <h2 className="text-sm font-bold">Viewers ({viewers.length})</h2>
              <button onClick={() => setShowViewers(false)} className="grid h-8 w-8 place-items-center rounded-full text-white/75 hover:bg-white/10" aria-label="Close viewers"><X size={17} /></button>
            </header>
            <div className="max-h-52 overflow-y-auto px-3 py-2">
              {viewers.map((viewer) => (
                <Link key={viewer.id} to={`/profile/${encodeURIComponent(viewer.username)}`} onClick={onClose} className="flex items-center gap-2.5 rounded-xl p-2 hover:bg-white/10">
                  <ProfileAvatar name={viewer.full_name} avatarUrl={viewer.avatar_url} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 truncate text-xs font-bold text-white">
                      {viewer.full_name}
                      {viewer.is_verified && <BadgeCheck size={12} className="text-sky-400" />}
                    </span>
                    <span className="block truncate text-[10px] text-white/60">@{viewer.username} · {formatRelativeTime(viewer.viewed_at)}</span>
                  </span>
                </Link>
              ))}
              {viewers.length === 0 && <p className="py-6 text-center text-xs text-white/60">No viewers yet.</p>}
            </div>
          </section>
        )}
        {showComments && (
          <section className="absolute bottom-[142px] left-3 right-3 z-30 max-h-[38%] overflow-hidden rounded-2xl border border-white/10 bg-black/80 shadow-2xl backdrop-blur-xl" aria-label="Story comments">
            <header className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <h2 className="text-sm font-bold">Comments</h2>
              <button onClick={() => setShowComments(false)} className="grid h-8 w-8 place-items-center rounded-full text-white/75 hover:bg-white/10" aria-label="Close comments"><X size={17} /></button>
            </header>
            <div className="max-h-48 overflow-y-auto px-4 py-2">
              {comments.map((comment) => (
                <p key={comment.id} className="py-2 text-xs leading-5 text-white/85">
                  <span className="mr-2 font-bold text-white">{comment.author_name}</span>{comment.body}
                </p>
              ))}
              {!comments.length && <p className="py-5 text-center text-xs text-white/60">Be the first to comment.</p>}
            </div>
          </section>
        )}
        <footer className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black via-black/95 to-transparent px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-8">
          {story.caption && <p className="mb-3 line-clamp-2 text-center text-sm font-medium leading-5 text-white drop-shadow-lg">{story.caption}</p>}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleLike()}
              disabled={likeBusy}
              aria-label={story.liked_by_me ? "Unlike story" : "Like story"}
              className={`flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition disabled:opacity-60 ${story.liked_by_me ? "border-rose-400/40 bg-rose-500/15 text-rose-300" : "border-white/20 bg-white/10 text-white hover:bg-white/15"}`}
            >
              <Heart size={17} fill={story.liked_by_me ? "currentColor" : "none"} />
              <span>{story.like_count}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowComments((visible) => !visible)}
              aria-expanded={showComments}
              aria-label={`View ${story.comment_count} comments`}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/15"
            >
              <MessageCircle size={17} />
              <span>{story.comment_count}</span>
            </button>
            {!isOwn && (
              <Link
                to={`/messages?userId=${story.author_id}`}
                onClick={onClose}
                aria-label={`Message ${story.author_name}`}
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/15"
              >
                <Send size={16} /><span>Message</span>
              </Link>
            )}
          </div>
          <form onSubmit={(event) => void submitComment(event)} className="mt-2 flex h-11 items-center gap-2 rounded-full border border-white/20 bg-white/10 pl-4 pr-1.5 backdrop-blur-md">
            <input
              value={commentDraft}
              onChange={(event) => setCommentDraft(event.target.value)}
              onFocus={() => setStoryPaused(true)}
              onBlur={() => setStoryPaused(false)}
              maxLength={1000}
              aria-label="Write a story comment"
              placeholder="Write a comment…"
              className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-white/55"
            />
            <button type="submit" disabled={!commentDraft.trim() || commentBusy} aria-label="Send comment" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-white disabled:opacity-45">
              <Send size={15} />
            </button>
          </form>
          {commentError && <p role="alert" className="mt-2 rounded-lg bg-black/60 px-3 py-1.5 text-center text-[11px] text-rose-200">{commentError}</p>}
        </footer>
      </div>
    </div>
  );
}
