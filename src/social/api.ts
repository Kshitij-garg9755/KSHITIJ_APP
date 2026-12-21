import { apiRequestUrl, fetchApiRequest, parseApiResponse } from "@/utils/apiUrl";

export type PostMediaItem = {
  url: string;
  type: string;
};

export type SocialPost = {
  id: number;
  author_id: number;
  author_username: string;
  author_name: string;
  author_avatar_url: string | null;
  media_url: string | null;
  media_type: string | null;
  media_items?: PostMediaItem[];
  kind: "post" | "reel";
  caption: string;
  location?: string;
  music_title?: string;
  tagged_users?: string[];
  created_at: number;
  like_count: number;
  comment_count: number;
  view_count?: number;
  repost_count?: number;
  liked_by_me: boolean;
  saved_by_me?: boolean;
  reposted_by_me?: boolean;
  pinned?: boolean;
  archived?: boolean;
  author_is_verified?: boolean;
};

export type MessageUser = {
  id: number;
  username: string;
  full_name: string;
  avatar_url: string | null;
  is_online: boolean;
};

export type SocialUser = MessageUser & {
  bio?: string;
  is_following?: boolean;
  follow_requested?: boolean;
  follow_request_pending?: boolean;
};

export type SocialProfile = SocialUser & {
  website: string;
  post_count: number;
  follower_count: number;
  following_count: number;
  is_private: boolean;
  is_verified?: boolean;
  can_view_content: boolean;
};

export type PostComment = {
  id: number;
  post_id: number;
  parent_id?: number | null;
  author_id: number;
  author_username: string;
  author_name: string;
  author_avatar_url?: string | null;
  body: string;
  created_at: number;
  like_count?: number;
  liked_by_me?: boolean;
};

export type TrendingHashtag = {
  tag: string;
  count: number;
};

export type UserNote = {
  user_id: number;
  username: string;
  full_name: string;
  is_verified?: boolean;
  avatar_url: string | null;
  body: string;
  emoji: string;
  created_at: number;
  expires_at: number;
};

export type AdminOverview = {
  stats: {
    total_users: number;
    active_24h: number;
    total_posts: number;
    total_reels: number;
    total_stories: number;
    total_comments: number;
    total_likes: number;
    total_messages: number;
    open_reports: number;
  };
  daily_activity: { day_offset: number; posts: number; signups: number }[];
};

export type AdminUser = {
  id: number;
  email: string;
  username: string;
  full_name: string;
  role: string;
  is_verified: boolean;
  is_deactivated: boolean;
  created_at: number;
  avatar_url: string | null;
  post_count: number;
  follower_count: number;
};

export type ContentReport = {
  id: number;
  reporter_id: number;
  reporter_username: string;
  target_type: "post" | "reel" | "story" | "comment" | "user";
  target_id: number;
  reason: string;
  details: string;
  status: "open" | "resolved" | "dismissed";
  created_at: number;
  resolved_at: number | null;
};

export type Story = {
  id: number;
  author_id: number;
  author_username: string;
  author_name: string;
  avatar_url: string | null;
  media_url: string;
  media_type: string;
  caption: string;
  created_at: number;
  expires_at: number;
  like_count: number;
  liked_by_me: boolean;
  comment_count: number;
  view_count?: number;
};

export type StoryViewerEntry = {
  id: number;
  username: string;
  full_name: string;
  is_verified?: boolean;
  avatar_url: string | null;
  viewed_at: number;
};

export type StoryComment = {
  id: number;
  story_id: number;
  author_id: number;
  author_username: string;
  author_name: string;
  body: string;
  created_at: number;
};

export type SocialNotification = {
  id: number;
  kind: "follow" | "like" | "comment" | "message";
  post_id: number | null;
  created_at: number;
  read: boolean;
  actor: SocialUser;
};

export type MessageReaction = {
  emoji: string;
  count: number;
  reacted_by_me: boolean;
};

export type MessageReplyPreview = {
  id: number;
  sender_id: number;
  body: string;
  media_type: string | null;
};

export type DirectMessage = {
  id: number;
  sender_id: number;
  recipient_id: number;
  body: string;
  created_at: number;
  edited_at?: number | null;
  read_at?: number | null;
  media_url: string | null;
  media_type: string | null;
  reply_to?: MessageReplyPreview | null;
  reactions?: MessageReaction[];
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetchApiRequest(apiRequestUrl(path), {
    ...init,
    credentials: "include",
  });

  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new Event("auth:session-expired"));
    }
    const body = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail || "The request could not be completed.");
  }

  return parseApiResponse<T>(response);
}

export const socialApi = {
  getPrivacySettings: () => request<{ is_private: boolean }>("/me/privacy"),
  updatePrivacySettings: (isPrivate: boolean) =>
    request<{ is_private: boolean }>("/me/privacy", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_private: isPrivate }),
    }),
  listBlockedUsers: () => request<{ users: SocialUser[] }>("/me/blocked"),
  blockUser: (userId: number) =>
    request<{ blocked: boolean }>(`/users/${userId}/block`, { method: "POST" }),
  unblockUser: (userId: number) =>
    request<{ blocked: boolean; changed: boolean }>(`/users/${userId}/block`, { method: "DELETE" }),
  listPosts: (
    kind?: "post" | "reel",
    authorId?: number,
    postId?: number,
    beforeId?: number,
    limit?: number,
    options?: { q?: string; followingOnly?: boolean; favoritesOnly?: boolean },
  ) => {
    const query = new URLSearchParams();
    if (kind) query.set("kind", kind);
    if (authorId) query.set("author_id", String(authorId));
    if (postId) query.set("post_id", String(postId));
    if (beforeId) query.set("before_id", String(beforeId));
    if (limit) query.set("limit", String(limit));
    if (options?.q) query.set("q", options.q);
    if (options?.followingOnly) query.set("following_only", "true");
    if (options?.favoritesOnly) query.set("favorites_only", "true");
    const suffix = query.size ? `?${query.toString()}` : "";
    return request<{ posts: SocialPost[]; has_more?: boolean }>(`/posts${suffix}`);
  },
  listFavorites: () => request<{ users: SocialUser[] }>("/me/favorites"),
  addFavorite: (userId: number) =>
    request<{ favorite: boolean }>(`/users/${userId}/favorite`, { method: "POST" }),
  removeFavorite: (userId: number) =>
    request<{ favorite: boolean }>(`/users/${userId}/favorite`, { method: "DELETE" }),
  hidePost: (postId: number) =>
    request<{ hidden: boolean }>(`/posts/${postId}/hide`, { method: "POST" }),
  unhidePost: (postId: number) =>
    request<{ hidden: boolean }>(`/posts/${postId}/hide`, { method: "DELETE" }),
  updatePostCaption: (postId: number, caption: string) =>
    request<{ id: number; caption: string }>(`/posts/${postId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caption }),
    }),
  listSavedPosts: () => request<{ posts: SocialPost[] }>("/posts/saved"),
  listArchivedPosts: () => request<{ posts: SocialPost[] }>("/posts/archived"),
  listRepostedPosts: (userId?: number) =>
    request<{ posts: SocialPost[] }>(userId ? `/posts/reposts?user_id=${userId}` : "/posts/reposts"),
  archivePost: (postId: number) =>
    request<{ archived: boolean }>(`/posts/${postId}/archive`, { method: "POST" }),
  unarchivePost: (postId: number) =>
    request<{ archived: boolean }>(`/posts/${postId}/archive`, { method: "DELETE" }),
  pinPost: (postId: number) =>
    request<{ pinned: boolean }>(`/posts/${postId}/pin`, { method: "POST" }),
  unpinPost: (postId: number) =>
    request<{ pinned: boolean }>(`/posts/${postId}/pin`, { method: "DELETE" }),
  repostPost: (postId: number) =>
    request<{ reposted: boolean; repost_count: number }>(`/posts/${postId}/repost`, { method: "POST" }),
  unrepostPost: (postId: number) =>
    request<{ reposted: boolean; repost_count: number }>(`/posts/${postId}/repost`, { method: "DELETE" }),
  listTrendingHashtags: (limit = 10) =>
    request<{ hashtags: TrendingHashtag[] }>(`/hashtags/trending?limit=${limit}`),
  listPostLikes: (postId: number) =>
    request<{ users: SocialUser[] }>(`/posts/${postId}/likes`),
  recordPostView: (postId: number) =>
    request<{ view_count: number }>(`/posts/${postId}/view`, { method: "POST" }),
  createPost: (input: {
    caption: string;
    kind: "post" | "reel";
    file?: File;
    files?: File[];
    location?: string;
    musicTitle?: string;
    taggedUsers?: string;
  }) => {
    const body = new FormData();
    body.set("caption", input.caption);
    body.set("kind", input.kind);
    if (input.location) body.set("location", input.location);
    if (input.musicTitle) body.set("music_title", input.musicTitle);
    if (input.taggedUsers) body.set("tagged_users", input.taggedUsers);
    if (input.files && input.files.length > 0) {
      input.files.forEach((f) => body.append("files", f));
    } else if (input.file) {
      body.set("file", input.file);
    }
    return request<{ post: SocialPost }>("/posts", { method: "POST", body });
  },
  listMessageUsers: () => request<{ users: MessageUser[] }>("/messages/users"),
  heartbeatPresence: () =>
    request<{ online: boolean }>("/presence/heartbeat", { method: "POST" }),
  clearPresence: () =>
    request<{ online: boolean }>("/presence", { method: "DELETE" }),
  listMessages: (withUserId: number) =>
    request<{ messages: DirectMessage[] }>(`/messages?with_user_id=${withUserId}`),
  deleteMessageForMe: (messageId: number) =>
    request<{ deleted: boolean; scope: "me" }>(`/messages/${messageId}/for-me`, { method: "DELETE" }),
  deleteMessageForEveryone: (messageId: number) =>
    request<{ deleted: boolean; scope: "everyone" }>(`/messages/${messageId}`, { method: "DELETE" }),
  deleteConversationForMe: (otherUserId: number) =>
    request<{ deleted: boolean; scope: "me" }>(`/messages/conversations/${otherUserId}`, { method: "DELETE" }),
  sendMessage: (recipientId: number, body: string, replyToId?: number) =>
    request<{ message: DirectMessage }>("/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipient_id: recipientId, body, ...(replyToId ? { reply_to_id: replyToId } : {}) }),
    }),
  editMessage: (messageId: number, body: string) =>
    request<{ id: number; body: string; edited_at: number }>(`/messages/${messageId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    }),
  markMessagesRead: (withUserId: number) =>
    request<{ marked_read: number; read_at: number }>("/messages/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ with_user_id: withUserId }),
    }),
  reactToMessage: (messageId: number, emoji: string) =>
    request<{ message_id: number; reactions: MessageReaction[] }>(`/messages/${messageId}/reaction`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emoji }),
    }),
  unreactMessage: (messageId: number) =>
    request<{ message_id: number; reactions: MessageReaction[] }>(`/messages/${messageId}/reaction`, {
      method: "DELETE",
    }),
  sendMediaMessage: (recipientId: number, file: File, body = "") => {
    const formData = new FormData();
    formData.set("recipient_id", String(recipientId));
    formData.set("body", body);
    formData.set("file", file);
    return request<{ message: DirectMessage }>("/messages/media", { method: "POST", body: formData });
  },
  listUsers: (q = "", limit = 20) => {
    const query = new URLSearchParams({ q, limit: String(limit) });
    return request<{ users: SocialUser[] }>(`/users?${query.toString()}`);
  },
  getProfile: (username: string) =>
    request<{ profile: SocialProfile }>(`/profiles/${encodeURIComponent(username)}`),
  updateProfile: (input: { username?: string; full_name?: string; bio?: string; website?: string }) =>
    request<{ profile: SocialProfile }>("/me/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  uploadAvatar: (file: File) => {
    const body = new FormData();
    body.set("file", file);
    return request<{ avatar_url: string }>("/me/avatar", { method: "POST", body });
  },
  listConnections: (username: string, type: "followers" | "following") =>
    request<{ users: SocialUser[] }>(`/profiles/${encodeURIComponent(username)}/${type}`),
  followUser: (userId: number) =>
    request<{ following: boolean; requested: boolean }>(`/users/${userId}/follow`, { method: "POST" }),
  unfollowUser: (userId: number) =>
    request<{ following: boolean; requested: boolean }>(`/users/${userId}/follow`, { method: "DELETE" }),
  acceptFollowRequest: (requesterId: number) =>
    request<{ following: boolean; accepted: boolean }>(`/follow-requests/${requesterId}/accept`, { method: "POST" }),
  rejectFollowRequest: (requesterId: number) =>
    request<{ rejected: boolean }>(`/follow-requests/${requesterId}/reject`, { method: "POST" }),
  listStories: () => request<{ stories: Story[] }>("/stories"),
  createStory: (file: File, caption = "") => {
    const body = new FormData();
    body.set("file", file);
    body.set("caption", caption);
    return request<{ story: Story }>("/stories", { method: "POST", body });
  },
  deleteStory: (storyId: number) =>
    request<{ deleted: boolean }>(`/stories/${storyId}`, { method: "DELETE" }),
  likeStory: (storyId: number) =>
    request<{ liked: boolean; like_count: number }>(`/stories/${storyId}/likes`, { method: "POST" }),
  unlikeStory: (storyId: number) =>
    request<{ liked: boolean; like_count: number }>(`/stories/${storyId}/likes`, { method: "DELETE" }),
  listStoryComments: (storyId: number) =>
    request<{ comments: StoryComment[] }>(`/stories/${storyId}/comments`),
  addStoryComment: (storyId: number, body: string) =>
    request<{ comment: StoryComment }>(`/stories/${storyId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body }),
    }),
  recordStoryView: (storyId: number) =>
    request<{ view_count: number }>(`/stories/${storyId}/view`, { method: "POST" }),
  listStoryViewers: (storyId: number) =>
    request<{ viewers: StoryViewerEntry[] }>(`/stories/${storyId}/viewers`),
  likePost: (postId: number) =>
    request<{ liked: boolean; like_count: number }>(`/posts/${postId}/likes`, { method: "POST" }),
  unlikePost: (postId: number) =>
    request<{ liked: boolean; like_count: number }>(`/posts/${postId}/likes`, { method: "DELETE" }),
  savePost: (postId: number) =>
    request<{ saved: boolean }>(`/posts/${postId}/save`, { method: "POST" }),
  unsavePost: (postId: number) =>
    request<{ saved: boolean }>(`/posts/${postId}/save`, { method: "DELETE" }),
  listComments: (postId: number) =>
    request<{ comments: PostComment[] }>(`/posts/${postId}/comments`),
  addComment: (postId: number, body: string, parentId?: number) =>
    request<{ comment: PostComment }>(`/posts/${postId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, ...(parentId ? { parent_id: parentId } : {}) }),
    }),
  deleteComment: (commentId: number) =>
    request<{ deleted: boolean }>(`/comments/${commentId}`, { method: "DELETE" }),
  likeComment: (commentId: number) =>
    request<{ liked: boolean; like_count: number }>(`/comments/${commentId}/likes`, { method: "POST" }),
  unlikeComment: (commentId: number) =>
    request<{ liked: boolean; like_count: number }>(`/comments/${commentId}/likes`, { method: "DELETE" }),
  listNotes: () => request<{ notes: UserNote[] }>("/notes"),
  upsertNote: (body: string, emoji = "") =>
    request<{ note: UserNote }>("/notes", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, emoji }),
    }),
  deleteNote: () => request<{ deleted: boolean }>("/notes", { method: "DELETE" }),
  createReport: (input: {
    target_type: "post" | "reel" | "story" | "comment" | "user";
    target_id: number;
    reason: string;
    details?: string;
  }) =>
    request<{ report_id: number; status: string; duplicate: boolean }>("/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  adminOverview: () => request<AdminOverview>("/admin/overview"),
  adminListUsers: (q = "") =>
    request<{ users: AdminUser[] }>(`/admin/users?q=${encodeURIComponent(q)}`),
  adminVerifyUser: (userId: number, isVerified: boolean) =>
    request<{ user_id: number; is_verified: boolean }>(`/admin/users/${userId}/verify`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_verified: isVerified }),
    }),
  adminListReports: (status: "open" | "resolved" | "dismissed" | "all" = "open") =>
    request<{ reports: ContentReport[] }>(`/admin/reports?status=${status}`),
  adminResolveReport: (reportId: number, status: "resolved" | "dismissed", removeContent = false) =>
    request<{ report_id: number; status: string; content_removed: boolean }>(`/admin/reports/${reportId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, remove_content: removeContent }),
    }),
  deletePost: (postId: number) =>
    request<{ deleted: boolean }>(`/posts/${postId}`, { method: "DELETE" }),
  listNotifications: () =>
    request<{ notifications: SocialNotification[]; unread_count: number }>("/notifications"),
  markNotificationRead: (notificationId: number) =>
    request<{ read: boolean }>(`/notifications/${notificationId}/read`, { method: "PATCH" }),
  markAllNotificationsRead: () =>
    request<{ read: boolean }>("/notifications/read-all", { method: "PATCH" }),
  deleteNotification: (notificationId: number) =>
    request<{ deleted: boolean }>(`/notifications/${notificationId}`, { method: "DELETE" }),
  registerPushToken: (token: string) =>
    request<{ registered: boolean; push_enabled: boolean }>("/push-tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }),
  unregisterPushToken: (token: string) =>
    request<{ removed: boolean }>("/push-tokens", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }),
};
