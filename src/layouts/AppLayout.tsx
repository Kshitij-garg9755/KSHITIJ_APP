import { useEffect, useState } from "react";
import { Outlet, NavLink, useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { PushNotifications } from "@capacitor/push-notifications";
import type { PluginListenerHandle } from "@capacitor/core";
import {
  Bell,
  Compass,
  Film,
  Home,
  LogOut,
  Mail,
  PlusSquare,
  Search,
  Settings,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { useAuth } from "@/auth/useAuth";
import { socialApi } from "@/social/api";

const desktopNav = [
  { to: "/", label: "Home", icon: Home },
  { to: "/explore", label: "Explore", icon: Compass },
  { to: "/reels", label: "Reels", icon: Film },
  { to: "/messages", label: "Messages", icon: Mail },
  { to: "/notifications", label: "Notifications", icon: Bell },
  { to: "/create", label: "Create", icon: PlusSquare },
  { to: "/profile", label: "Profile", icon: UserRound },
];

export function AppLayout() {
  const navigate = useNavigate();
  const { logout, user } = useAuth();
  const [logoutError, setLogoutError] = useState("");
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const avatarInitial = user?.full_name.trim().charAt(0).toUpperCase() || "U";
  const userId = user?.id;

  useEffect(() => {
    if (userId === undefined) return;
    const heartbeat = () => {
      void socialApi.heartbeatPresence().catch((requestError: unknown) => {
        console.error("Could not update online presence.", requestError);
      });
    };
    heartbeat();
    const timer = window.setInterval(heartbeat, 20_000);
    return () => window.clearInterval(timer);
  }, [userId]);

  useEffect(() => {
    if (userId === undefined) {
      setUnreadNotifications(0);
      return;
    }

    let active = true;
    const refreshNotifications = () => {
      if (document.visibilityState !== "visible") return;
      socialApi.listNotifications()
        .then(({ unread_count: unreadCount, notifications }) => {
          if (active) {
            setUnreadNotifications(
              typeof unreadCount === "number"
                ? unreadCount
                : notifications.filter((notification) => !notification.read).length,
            );
          }
        })
        .catch((requestError: unknown) => {
          console.error("Could not refresh notification count.", requestError);
        });
    };

    refreshNotifications();
    const timer = window.setInterval(refreshNotifications, 15_000);
    window.addEventListener("notifications:updated", refreshNotifications);
    document.addEventListener("visibilitychange", refreshNotifications);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("notifications:updated", refreshNotifications);
      document.removeEventListener("visibilitychange", refreshNotifications);
    };
  }, [userId]);

  useEffect(() => {
    if (userId === undefined || !Capacitor.isNativePlatform()) return;

    let active = true;
    const listeners: PluginListenerHandle[] = [];
    const registerToken = async (token: string) => {
      localStorage.setItem("kshitij.push-token", token);
      try {
        const result = await socialApi.registerPushToken(token);
        if (!result.push_enabled) {
          console.warn("Push tokens are saved, but Firebase sending is not configured on the backend.");
        }
      } catch (requestError) {
        console.error("Could not register this device for push notifications.", requestError);
      }
    };

    const initializePushNotifications = async () => {
      const permissions = await PushNotifications.checkPermissions();
      const permission = permissions.receive === "granted"
        ? permissions
        : await PushNotifications.requestPermissions();
      if (permission.receive !== "granted") return;

      const localPermission = await LocalNotifications.checkPermissions();
      if (localPermission.display !== "granted") {
        const requestedPermission = await LocalNotifications.requestPermissions();
        if (requestedPermission.display !== "granted") return;
      }
      if (Capacitor.getPlatform() === "android") {
        await LocalNotifications.createChannel({
          id: "kshitij_activity",
          name: "KSHITIJ activity",
          description: "Messages, likes, comments, and follows",
          importance: 4,
          sound: "default",
        });
      }

      listeners.push(await PushNotifications.addListener("registration", ({ value }) => {
        if (active) void registerToken(value);
      }));
      listeners.push(await PushNotifications.addListener("registrationError", (error) => {
        console.error("Could not receive a push notification token.", error);
      }));
      listeners.push(await PushNotifications.addListener("pushNotificationReceived", (notification) => {
        window.dispatchEvent(new Event("notifications:updated"));
        if (!notification.title && !notification.body) return;
        void LocalNotifications.schedule({
          notifications: [{
            id: Date.now() % 2_147_483_647,
            title: notification.title ?? "KSHITIJ",
            body: notification.body ?? "",
            extra: notification.data,
            channelId: "kshitij_activity",
          }],
        }).catch((requestError: unknown) => {
          console.error("Could not display the foreground push notification.", requestError);
        });
      }));
      listeners.push(await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
        const href = notification.data?.href;
        if (typeof href === "string" && href.startsWith("/") && !href.startsWith("//")) {
          navigate(href);
        }
      }));

      const savedToken = localStorage.getItem("kshitij.push-token");
      if (savedToken) await registerToken(savedToken);
      await PushNotifications.register();
    };

    void initializePushNotifications().catch((requestError: unknown) => {
      console.error("Could not initialize push notifications.", requestError);
    });

    return () => {
      active = false;
      for (const listener of listeners) void listener.remove();
    };
  }, [navigate, userId]);

  const handleLogout = async () => {
    try {
      await logout();
      navigate("/welcome", { replace: true });
    } catch {
      setLogoutError("Could not sign out. Please try again.");
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {logoutError && <p role="alert" className="fixed right-4 top-16 z-50 rounded-xl bg-red-500 px-4 py-3 text-sm font-semibold text-white">{logoutError}</p>}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[72px] flex-col items-center border-r border-line/[0.08] px-2 py-5 md:flex xl:w-[244px] xl:items-stretch xl:px-5 xl:py-6">
        <NavLink to="/" className="mb-8 flex justify-center px-0 xl:justify-start xl:px-3" aria-label="KSHITIJ home">
          <Logo compact className="xl:hidden" />
          <Logo className="hidden xl:flex" />
        </NavLink>
        <nav className="flex w-full flex-1 flex-col gap-1.5" aria-label="Primary navigation">
          {desktopNav.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              aria-label={label}
              className={({ isActive }) =>
                `focus-ring group flex h-12 items-center justify-center gap-3 rounded-2xl px-2 text-sm font-semibold transition xl:justify-start xl:px-3 ${
                  isActive ? "bg-primary text-white" : "text-muted hover:bg-surface hover:text-ink"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className="relative">
                    <Icon size={21} strokeWidth={isActive ? 2.5 : 1.8} />
                    {to === "/notifications" && unreadNotifications > 0 && (
                      <span className="absolute -right-2 -top-2 grid min-h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[9px] font-extrabold leading-none text-white">
                        {unreadNotifications > 99 ? "99+" : unreadNotifications}
                      </span>
                    )}
                  </span>
                  <span className="sr-only xl:not-sr-only">{label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="w-full space-y-1.5">
          <NavLink to="/settings" className="focus-ring flex h-12 items-center justify-center gap-3 rounded-2xl px-2 text-sm font-semibold text-muted hover:bg-surface hover:text-ink xl:justify-start xl:px-3">
            <Settings size={21} /> <span className="sr-only xl:not-sr-only">Settings</span>
          </NavLink>
          <NavLink to="/admin" className="focus-ring flex h-12 items-center justify-center gap-3 rounded-2xl px-2 text-sm font-semibold text-muted hover:bg-surface hover:text-ink xl:justify-start xl:px-3">
            <ShieldCheck size={21} /> <span className="sr-only xl:not-sr-only">Admin</span>
          </NavLink>
        </div>
      </aside>

      <main className="md:ml-[72px] xl:ml-[244px]">
        <Outlet />
      </main>

      <nav className="fixed bottom-0 left-0 right-0 z-50 grid h-[68px] grid-cols-6 border-t border-line/[0.08] bg-canvas/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden" aria-label="Mobile navigation">
        {[
          { to: "/", icon: Home, label: "Home" },
          { to: "/explore", icon: Search, label: "Explore" },
          { to: "/create", icon: PlusSquare, label: "Create" },
          { to: "/reels", icon: Film, label: "Reels" },
          { to: "/notifications", icon: Bell, label: "Alerts" },
          { to: "/profile", icon: UserRound, label: "Profile" },
        ].map(({ to, icon: Icon, label }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `focus-ring flex flex-col items-center justify-center gap-1 text-[10px] font-bold ${isActive ? "text-primary" : "text-muted"}`}>
            <span className="relative">
              <Icon size={22} strokeWidth={2} />
              {to === "/notifications" && unreadNotifications > 0 && (
                <span className="absolute -right-2 -top-2 grid min-h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[9px] font-extrabold leading-none text-white">
                  {unreadNotifications > 99 ? "99+" : unreadNotifications}
                </span>
              )}
            </span>
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="fixed right-4 top-4 z-40 hidden items-center gap-2 md:flex">
        <NavLink to="/messages" className="focus-ring grid h-10 w-10 place-items-center rounded-full border border-line/[0.08] bg-surface text-muted hover:text-ink xl:hidden" aria-label="Messages">
          <Mail size={18} />
        </NavLink>
        <NavLink to="/notifications" className="focus-ring grid h-10 w-10 place-items-center rounded-full border border-line/[0.08] bg-surface text-muted hover:text-ink xl:hidden" aria-label="Notifications">
          <span className="relative">
            <Bell size={18} />
            {unreadNotifications > 0 && (
              <span className="absolute -right-2 -top-2 grid min-h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[9px] font-extrabold leading-none text-white">
                {unreadNotifications > 99 ? "99+" : unreadNotifications}
              </span>
            )}
          </span>
        </NavLink>
        <NavLink to="/settings" className="focus-ring grid h-10 w-10 place-items-center rounded-full border border-line/[0.08] bg-surface p-0.5" aria-label="Settings">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-primary/15 text-sm font-bold text-primary" aria-hidden="true">{avatarInitial}</span>
        </NavLink>
        <button onClick={handleLogout} className="focus-ring grid h-10 w-10 place-items-center rounded-full border border-line/[0.08] bg-surface text-muted hover:text-ink" aria-label="Log out">
          <LogOut size={18} />
        </button>
      </div>
    </div>
  );
}
