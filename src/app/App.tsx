import { lazy, Suspense } from "react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { AppLayout } from "@/layouts/AppLayout";
import { PageSkeleton } from "@/components/ui/PageSkeleton";
import { AuthProvider } from "@/auth/AuthContext";
import { useAuth } from "@/auth/useAuth";

const HomePage = lazy(() => import("@/pages/HomePage").then((module) => ({ default: module.HomePage })));
const ExplorePage = lazy(() => import("@/pages/ExplorePage").then((module) => ({ default: module.ExplorePage })));
const ReelsPage = lazy(() => import("@/pages/ReelsPage").then((module) => ({ default: module.ReelsPage })));
const MessengerPage = lazy(() => import("@/pages/MessengerPage").then((module) => ({ default: module.MessengerPage })));
const NotificationsPage = lazy(() => import("@/pages/NotificationsPage").then((module) => ({ default: module.NotificationsPage })));
const CreatePage = lazy(() => import("@/pages/CreatePage").then((module) => ({ default: module.CreatePage })));
const ProfilePage = lazy(() => import("@/pages/ProfilePage").then((module) => ({ default: module.ProfilePage })));
const SettingsPage = lazy(() => import("@/pages/SettingsPage").then((module) => ({ default: module.SettingsPage })));
const AdminPage = lazy(() => import("@/pages/AdminPage").then((module) => ({ default: module.AdminPage })));
const AuthPage = lazy(() => import("@/pages/AuthPage").then((module) => ({ default: module.AuthPage })));
const PasswordResetPage = lazy(() => import("@/pages/PasswordResetPage").then((module) => ({ default: module.PasswordResetPage })));

export default function App() {
  return (
    <AuthProvider>
      <Suspense fallback={<PageSkeleton />}>
        <Routes>
          <Route path="/welcome" element={<AuthPage />} />
          <Route path="/password-reset" element={<PasswordResetPage />} />
          <Route element={<RequireAuth />}>
            <Route element={<AppLayout />}>
              <Route path="/" element={<HomePage />} />
              <Route path="/explore" element={<ExplorePage />} />
              <Route path="/reels" element={<ReelsPage />} />
              <Route path="/messages" element={<MessengerPage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/create" element={<CreatePage />} />
              <Route path="/profile/:username?" element={<ProfilePage />} />
              <Route path="/settings/*" element={<SettingsPage />} />
              <Route element={<RequireAdmin />}>
                <Route path="/admin/*" element={<AdminPage />} />
              </Route>
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </AuthProvider>
  );
}

function RequireAuth() {
  const { user, loading, error } = useAuth();
  if (loading) return <PageSkeleton />;
  if (error) return <main className="grid min-h-screen place-items-center p-6 text-sm text-muted">{error} Start the KSHITIJ authentication API and try again.</main>;
  return user ? <Outlet /> : <Navigate to="/welcome" replace />;
}

function RequireAdmin() {
  const { user } = useAuth();
  return user?.role === "admin" ? <Outlet /> : <Navigate to="/" replace />;
}
