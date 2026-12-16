import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, ChevronRight, MessageCircle, MessagesSquare, MoreHorizontal, Paperclip, Search, Send, Trash2, X } from "lucide-react";
import { useAuth } from "@/auth/useAuth";
import { ProfileAvatar } from "@/components/ui/ProfileAvatar";
import { socialApi, type DirectMessage, type MessageUser } from "@/social/api";

export function MessengerPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRecipientId = useRef(Number(searchParams.get("userId"))).current;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [users, setUsers] = useState<MessageUser[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [attachment, setAttachment] = useState<File | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState<string | null>(null);
  const [openMessageMenu, setOpenMessageMenu] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ messageId: number; scope: "me" | "everyone" } | null>(null);
  const [deletingMessage, setDeletingMessage] = useState(false);
  const [deleteMessageError, setDeleteMessageError] = useState("");
  const [deleteConversationOpen, setDeleteConversationOpen] = useState(false);
  const [deletingConversation, setDeletingConversation] = useState(false);
  const [deleteConversationError, setDeleteConversationError] = useState("");
  const [search, setSearch] = useState("");
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [mobileChat, setMobileChat] = useState(false);
  const messageEndRef = useRef<HTMLDivElement>(null);

  const selectedUser = users.find((item) => item.id === selectedId) ?? null;
  const filteredUsers = useMemo(
    () => users.filter((item) => `${item.full_name} ${item.username}`.toLowerCase().includes(search.trim().toLowerCase())),
    [users, search],
  );

  useEffect(() => {
    let active = true;
    socialApi.listMessageUsers()
      .then(({ users: availableUsers }) => {
        if (!active) return;
        setUsers(availableUsers);
        const requestedUser = availableUsers.find((item) => item.id === initialRecipientId);
        setSelectedId((current) => current ?? requestedUser?.id ?? availableUsers[0]?.id ?? null);
        if (requestedUser) setMobileChat(true);
        else if (initialRecipientId) setSearchParams({}, { replace: true });
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Could not load accounts.");
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });
    return () => {
      active = false;
    };
  }, [initialRecipientId, setSearchParams]);

  useEffect(() => {
    let active = true;
    const refreshPresence = () => {
      if (document.visibilityState !== "visible") return;
      socialApi.listMessageUsers()
        .then(({ users: updatedUsers }) => {
          if (active) setUsers(updatedUsers);
        })
        .catch((requestError: unknown) => {
          if (active) setError(requestError instanceof Error ? requestError.message : "Could not refresh account status.");
        });
    };
    const timer = window.setInterval(refreshPresence, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (loadingUsers || selectedId === null || users.some((item) => item.id === selectedId)) {
      return;
    }

    const nextUser = users[0] ?? null;
    setSelectedId(nextUser?.id ?? null);
    setMobileChat(false);
    setError("");
    setSearchParams(nextUser ? { userId: String(nextUser.id) } : {}, { replace: true });
  }, [loadingUsers, selectedId, setSearchParams, users]);

  useEffect(() => {
    setOpenMessageMenu(null);
    setDeleteTarget(null);
    setDeleteMessageError("");
    setDeleteConversationOpen(false);
    setDeleteConversationError("");
    if (selectedId === null) {
      setMessages([]);
      setLoadingMessages(false);
      return;
    }

    let active = true;
    const loadMessages = () => {
      socialApi.listMessages(selectedId)
        .then(({ messages: conversation }) => {
          if (active) {
            setMessages((current) => {
              const currentLastId = current[current.length - 1]?.id;
              const conversationLastId = conversation[conversation.length - 1]?.id;
              return current.length === conversation.length && currentLastId === conversationLastId
                ? current
                : conversation;
            });
            setError("");
          }
        })
        .catch((requestError: unknown) => {
          if (active) setError(requestError instanceof Error ? requestError.message : "Could not load messages.");
        })
        .finally(() => {
          if (active) setLoadingMessages(false);
        });
    };

    setLoadingMessages(true);
    loadMessages();
    const timer = window.setInterval(loadMessages, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [selectedId]);

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, selectedId]);

  useEffect(() => {
    if (!attachment) {
      setAttachmentPreview(null);
      return;
    }
    const previewUrl = URL.createObjectURL(attachment);
    setAttachmentPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [attachment]);

  useEffect(() => {
    if (!deleteTarget) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deletingMessage) setDeleteTarget(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [deleteTarget, deletingMessage]);

  async function send() {
    if (!selectedId || (!draft.trim() && !attachment) || sending) return;
    setSending(true);
    setError("");
    try {
      const { message } = attachment
        ? await socialApi.sendMediaMessage(selectedId, attachment, draft.trim())
        : await socialApi.sendMessage(selectedId, draft.trim());
      setMessages((items) => [...items, message]);
      setDraft("");
      setAttachment(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Message could not be sent.");
    } finally {
      setSending(false);
    }
  }

  async function deleteMessage() {
    if (!deleteTarget || deletingMessage) return;
    setDeletingMessage(true);
    setDeleteMessageError("");
    try {
      const result = deleteTarget.scope === "everyone"
        ? await socialApi.deleteMessageForEveryone(deleteTarget.messageId)
        : await socialApi.deleteMessageForMe(deleteTarget.messageId);
      if (!result.deleted) throw new Error("Message could not be deleted.");
      setMessages((items) => items.filter((item) => item.id !== deleteTarget.messageId));
      setDeleteTarget(null);
      setOpenMessageMenu(null);
    } catch (requestError) {
      setDeleteMessageError(requestError instanceof Error ? requestError.message : "Message could not be deleted.");
    } finally {
      setDeletingMessage(false);
    }
  }

  async function deleteConversation() {
    if (!selectedId || deletingConversation) return;
    setDeletingConversation(true);
    setDeleteConversationError("");
    try {
      const result = await socialApi.deleteConversationForMe(selectedId);
      if (!result.deleted) throw new Error("Conversation could not be deleted.");
      setMessages([]);
      setDeleteConversationOpen(false);
    } catch (requestError) {
      setDeleteConversationError(requestError instanceof Error ? requestError.message : "Conversation could not be deleted.");
    } finally {
      setDeletingConversation(false);
    }
  }

  return (
    <>
    <div className="h-[calc(100dvh-68px)] md:h-screen md:p-4">
      <div className="mx-auto flex h-full max-w-[1180px] overflow-hidden bg-surface md:rounded-[26px] md:border md:border-line/[0.08] md:shadow-[var(--surface-shadow)]">
        <aside className={`${mobileChat ? "hidden md:flex" : "flex"} w-full shrink-0 flex-col border-r border-line/[0.08] bg-canvas/35 md:flex md:w-[320px]`}>
          <header className="flex min-h-[88px] items-center gap-3 px-5">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-primary to-secondary text-white shadow-[0_8px_24px_rgba(118,87,245,0.25)]">
              <MessagesSquare size={20} />
            </span>
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-primary">Your inbox</p>
              <h1 className="mt-0.5 text-xl font-extrabold tracking-tight">Messages</h1>
            </div>
          </header>
          <div className="px-4 pb-4">
            <label className="flex h-11 items-center gap-2.5 rounded-2xl border border-line/[0.07] bg-surface px-3.5 transition focus-within:border-primary/35 focus-within:ring-4 focus-within:ring-primary/10">
              <Search size={17} className="shrink-0 text-muted" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
                placeholder="Search people"
                aria-label="Search accounts"
              />
            </label>
          </div>
          {error && !selectedUser && <p role="alert" className="mx-4 mb-3 rounded-2xl border border-red-500/15 bg-red-500/10 p-3 text-xs text-red-500">{error}</p>}
          <div className="flex-1 overflow-y-auto px-3 pb-3">
            <div className="mb-2 flex items-center justify-between px-2 pt-1">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-muted">People</p>
              <span className="text-[10px] font-semibold text-muted">{filteredUsers.length}</span>
            </div>
            {loadingUsers && <p className="rounded-2xl p-4 text-sm text-muted">Loading accounts…</p>}
            {!loadingUsers && filteredUsers.length === 0 && (
              <div className="rounded-2xl border border-line/[0.07] bg-surface/70 p-4 text-sm leading-6 text-muted">
                No people found. Try another name or username.
              </div>
            )}
            {filteredUsers.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => {
                  setSelectedId(item.id);
                  setMobileChat(true);
                  setError("");
                  setSearchParams({ userId: String(item.id) });
                }}
                aria-pressed={selectedId === item.id}
                className={`focus-ring group mb-1 flex min-h-[78px] w-full items-center gap-3 rounded-[20px] border px-3 text-left transition ${
                  selectedId === item.id
                    ? "border-primary/20 bg-gradient-to-r from-primary/12 to-secondary/[0.07] shadow-sm"
                    : "border-transparent hover:bg-surface/80"
                }`}
              >
                <span className="relative shrink-0">
                  <ProfileAvatar name={item.full_name} avatarUrl={item.avatar_url} size="md" />
                  <span className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-surface ${item.is_online ? "bg-emerald-400" : "bg-muted/50"}`} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-extrabold">{item.full_name}</span>
                  <span className="mt-1 flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[10px] text-muted">@{item.username}</span>
                    <span className={`shrink-0 text-[10px] font-bold ${item.is_online ? "text-emerald-500" : "text-muted"}`}>{item.is_online ? "Online" : "Offline"}</span>
                  </span>
                </span>
                <ChevronRight className={`shrink-0 transition ${selectedId === item.id ? "text-primary" : "text-muted/60 group-hover:text-muted"}`} size={17} />
              </button>
            ))}
          </div>
        </aside>
        <section className={`${mobileChat ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col bg-gradient-to-b from-surface to-canvas/70`}>
          {error && selectedUser && <p role="alert" className="mx-4 mt-3 rounded-2xl border border-red-500/15 bg-red-500/10 p-3 text-xs text-red-500 md:mx-6">{error}</p>}
          {selectedUser ? (
            <>
              <header className="flex min-h-[78px] items-center border-b border-line/[0.08] bg-surface/70 px-3 backdrop-blur-xl md:px-6">
                <button onClick={() => setMobileChat(false)} className="mr-1 grid h-10 w-10 place-items-center rounded-xl text-muted transition hover:bg-elevated hover:text-ink md:hidden" aria-label="Back"><ArrowLeft size={19} /></button>
                <Link to={`/profile/${encodeURIComponent(selectedUser.username)}`} className="rounded-full ring-2 ring-primary/25 ring-offset-2 ring-offset-surface">
                  <ProfileAvatar name={selectedUser.full_name} avatarUrl={selectedUser.avatar_url} size="md" />
                </Link>
                <div className="ml-3 min-w-0">
                  <Link to={`/profile/${encodeURIComponent(selectedUser.username)}`} className="block truncate text-sm font-extrabold hover:underline">{selectedUser.full_name}</Link>
                  <p className={`mt-1 flex items-center gap-1.5 text-[11px] font-semibold ${selectedUser.is_online ? "text-emerald-500" : "text-muted"}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${selectedUser.is_online ? "bg-emerald-400" : "bg-muted/60"}`} />
                    {selectedUser.is_online ? "Online" : "Offline"}
                    <span className="font-normal text-muted">· @{selectedUser.username}</span>
                  </p>
                </div>
                <Link to={`/profile/${encodeURIComponent(selectedUser.username)}`} className="ml-auto hidden items-center gap-1 rounded-full border border-line/[0.08] bg-canvas/60 px-3 py-2 text-xs font-bold text-muted transition hover:border-primary/20 hover:text-primary sm:flex">
                  View profile <ChevronRight size={14} />
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteConversationError("");
                    setDeleteConversationOpen(true);
                  }}
                  aria-label={`Delete conversation with ${selectedUser.full_name} for me`}
                  title="Delete conversation for me"
                  className="ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-red-500/10 hover:text-red-500 sm:ml-2"
                >
                  <Trash2 size={17} />
                </button>
              </header>
              <div className="relative flex-1 overflow-y-auto px-3 py-5 sm:px-5 md:px-7">
                <div aria-hidden="true" className="pointer-events-none absolute -top-20 left-1/2 h-52 w-[min(80%,520px)] -translate-x-1/2 rounded-full bg-primary/[0.06] blur-3xl" />
                <div className="relative mx-auto max-w-[760px]">
                  {loadingMessages && messages.length === 0 && <p className="rounded-2xl border border-line/[0.07] bg-surface/70 p-4 text-center text-sm text-muted">Loading messages…</p>}
                  {!loadingMessages && messages.length === 0 && (
                    <div className="mx-auto mt-10 max-w-sm rounded-[24px] border border-line/[0.08] bg-surface/70 px-6 py-8 text-center shadow-sm">
                      <span className="mx-auto grid h-14 w-14 place-items-center rounded-[20px] bg-primary/10 text-primary"><MessageCircle size={25} /></span>
                      <h2 className="mt-4 text-base font-extrabold">Start the conversation</h2>
                      <p className="mt-1.5 text-sm leading-6 text-muted">Send a message to {selectedUser.full_name} and say hello.</p>
                    </div>
                  )}
                  {messages.map((message) => {
                    const mine = message.sender_id === user?.id;
                    return (
                      <div key={message.id} className={`mb-3 flex items-end gap-2 ${mine ? "justify-end" : "justify-start"}`}>
                        {!mine && <ProfileAvatar name={selectedUser.full_name} avatarUrl={selectedUser.avatar_url} size="sm" className="mb-1 h-7 w-7 shrink-0 text-[10px]" />}
                        {mine && (
                          <div className="relative shrink-0">
                            <button
                              type="button"
                              onClick={() => setOpenMessageMenu((current) => current === message.id ? null : message.id)}
                              aria-label="Message options"
                              aria-expanded={openMessageMenu === message.id}
                              className="grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-elevated hover:text-ink"
                            >
                              <MoreHorizontal size={18} />
                            </button>
                            {openMessageMenu === message.id && (
                              <div className="absolute right-0 top-full z-30 mt-2 w-44 overflow-hidden rounded-2xl border border-line/[0.10] bg-surface p-1.5 shadow-xl">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMessageMenu(null);
                                    setDeleteMessageError("");
                                    setDeleteTarget({ messageId: message.id, scope: "me" });
                                  }}
                                  className="flex h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-bold transition hover:bg-elevated"
                                >
                                  <Trash2 size={14} /> Delete for me
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMessageMenu(null);
                                    setDeleteMessageError("");
                                    setDeleteTarget({ messageId: message.id, scope: "everyone" });
                                  }}
                                  className="flex h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-bold text-red-500 transition hover:bg-red-500/10"
                                >
                                  <Trash2 size={14} /> Delete for everyone
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                        <div className={`max-w-[82%] whitespace-pre-wrap break-words px-4 py-3 text-sm leading-5 shadow-sm sm:max-w-[76%] ${
                          mine
                            ? "rounded-[20px] rounded-br-md bg-gradient-to-br from-primary to-secondary text-white shadow-[0_8px_22px_rgba(118,87,245,0.17)]"
                            : "rounded-[20px] rounded-bl-md border border-line/[0.08] bg-surface text-ink"
                        }`}>
                          {message.media_url && message.media_type?.startsWith("image/") && (
                            <img src={message.media_url} alt="Shared image" loading="lazy" className="mb-2 max-h-72 max-w-full rounded-xl object-contain" />
                          )}
                          {message.media_url && message.media_type?.startsWith("video/") && (
                            <video src={message.media_url} controls playsInline preload="metadata" className="mb-2 max-h-72 max-w-full rounded-xl bg-black" />
                          )}
                          {message.body.trim() && <p>{message.body}</p>}
                          <div className={`mt-1.5 text-right text-[10px] tabular-nums ${mine ? "text-white/70" : "text-muted"}`}>
                            {new Date(message.created_at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <div ref={messageEndRef} />
                </div>
              </div>
              <footer className="border-t border-line/[0.08] bg-surface/80 p-3 backdrop-blur-xl sm:p-4 md:px-6">
                <div className="mx-auto max-w-[760px]">
                  {attachment && attachmentPreview && (
                    <div className="mb-2 flex items-center gap-3 rounded-2xl border border-line/[0.08] bg-canvas/55 p-2.5">
                      {attachment.type.startsWith("image/") ? (
                        <img src={attachmentPreview} alt="Attachment preview" className="h-12 w-12 rounded-lg object-cover" />
                      ) : (
                        <video src={attachmentPreview} className="h-12 w-12 rounded-lg bg-black object-cover" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-bold">{attachment.name}</span>
                        <span className="mt-0.5 block text-[10px] text-muted">Ready to send</span>
                      </span>
                      <button type="button" onClick={() => setAttachment(null)} className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-elevated hover:text-ink" aria-label="Remove attachment"><X size={16} /></button>
                    </div>
                  )}
                  <div className="flex items-center gap-2 rounded-[20px] border border-line/[0.08] bg-canvas/55 p-1.5 pl-2 transition focus-within:border-primary/35 focus-within:ring-4 focus-within:ring-primary/10">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        if (!["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm"].includes(file.type)) {
                          setAttachment(null);
                          setError("Choose a JPG, PNG, WebP, MP4, or WebM file.");
                          return;
                        }
                        const maxBytes = file.type.startsWith("video/") ? 100 * 1024 * 1024 : 15 * 1024 * 1024;
                        if (file.size > maxBytes) {
                          setAttachment(null);
                          setError(file.type.startsWith("video/") ? "Videos must be 100 MB or smaller." : "Images must be 15 MB or smaller.");
                          return;
                        }
                        setError("");
                        setAttachment(file);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={sending}
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-[15px] text-muted transition hover:bg-elevated hover:text-primary disabled:opacity-50"
                      aria-label="Attach an image or video"
                      title="Attach an image or video"
                    >
                      <Paperclip size={18} />
                    </button>
                    <input
                      value={draft}
                      maxLength={2000}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }}
                      className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
                      placeholder="Write a message…"
                      aria-label="Message"
                    />
                    <button disabled={(!draft.trim() && !attachment) || sending} onClick={() => void send()} className="grid h-10 w-10 shrink-0 place-items-center rounded-[15px] bg-gradient-to-br from-primary to-secondary text-white shadow-[0_6px_18px_rgba(118,87,245,0.2)] transition hover:brightness-110 disabled:opacity-45" aria-label="Send">
                      <Send size={17} />
                    </button>
                  </div>
                </div>
              </footer>
            </>
          ) : (
            <div className="grid flex-1 place-items-center p-6 text-center">
              <div className="max-w-sm">
                <span className="mx-auto grid h-16 w-16 place-items-center rounded-[22px] bg-primary/10 text-primary"><MessagesSquare size={28} /></span>
                <h2 className="mt-5 text-lg font-extrabold">Your conversations</h2>
                <p className="mt-2 text-sm leading-6 text-muted">{loadingUsers ? "Loading accounts…" : "Choose someone from your inbox to start a conversation."}</p>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
    {deleteTarget && createPortal(
      <div
        className="fixed inset-0 z-[120] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
        onClick={(event) => {
          if (event.target === event.currentTarget && !deletingMessage) setDeleteTarget(null);
        }}
      >
        <section
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-message-title"
          aria-describedby="delete-message-description"
          className="w-full max-w-sm rounded-[24px] border border-line/[0.10] bg-surface p-5 shadow-2xl"
        >
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-red-500/10 text-red-500"><Trash2 size={20} /></span>
          <h2 id="delete-message-title" className="mt-4 text-lg font-extrabold">
            Delete message {deleteTarget.scope === "everyone" ? "for everyone" : "for me"}?
          </h2>
          <p id="delete-message-description" className="mt-2 text-sm leading-6 text-muted">
            {deleteTarget.scope === "everyone"
              ? "This removes the message for both people in this conversation. It cannot be undone."
              : "This hides the message only from your chat. The other person can still see it."}
          </p>
          {deleteMessageError && <p role="alert" className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">{deleteMessageError}</p>}
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              disabled={deletingMessage}
              className="h-11 flex-1 rounded-xl border border-line/[0.10] text-sm font-bold text-muted transition hover:bg-elevated disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void deleteMessage()}
              disabled={deletingMessage}
              className="h-11 flex-1 rounded-xl bg-red-500 text-sm font-bold text-white transition hover:bg-red-600 disabled:opacity-60"
            >
              {deletingMessage ? "Deleting…" : "Delete"}
            </button>
          </div>
        </section>
      </div>,
      document.body,
    )}
    {deleteConversationOpen && selectedUser && createPortal(
      <div
        className="fixed inset-0 z-[120] grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
        onClick={(event) => {
          if (event.target === event.currentTarget && !deletingConversation) setDeleteConversationOpen(false);
        }}
      >
        <section
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-conversation-title"
          aria-describedby="delete-conversation-description"
          className="w-full max-w-sm rounded-[24px] border border-line/[0.10] bg-surface p-5 shadow-2xl"
        >
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-red-500/10 text-red-500"><Trash2 size={20} /></span>
          <h2 id="delete-conversation-title" className="mt-4 text-lg font-extrabold">Delete this conversation?</h2>
          <p id="delete-conversation-description" className="mt-2 text-sm leading-6 text-muted">
            This hides the conversation only from your inbox. {selectedUser.full_name} will still see their messages.
          </p>
          {deleteConversationError && <p role="alert" className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">{deleteConversationError}</p>}
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={() => setDeleteConversationOpen(false)}
              disabled={deletingConversation}
              className="h-11 flex-1 rounded-xl border border-line/[0.10] text-sm font-bold text-muted transition hover:bg-elevated disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void deleteConversation()}
              disabled={deletingConversation}
              className="h-11 flex-1 rounded-xl bg-red-500 text-sm font-bold text-white transition hover:bg-red-600 disabled:opacity-60"
            >
              {deletingConversation ? "Deleting…" : "Delete for me"}
            </button>
          </div>
        </section>
      </div>,
      document.body,
    )}
    </>
  );
}
