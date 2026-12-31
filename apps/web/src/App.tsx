import { lazy } from "react";
import { useLanguage } from './context/LanguageContext'
import { api } from './api'
import { useParams, Routes, Route, Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import Layout from "./components/Layout";
import Landing from "./pages/Landing";
import Home from "./pages/Home";

const MyProjects = lazy(() => import("./pages/MyProjects"));
const InstanceSettings = lazy(() => import("./pages/Instance"));
const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const Settings = lazy(() => import("./pages/Settings"));
const Articles = lazy(() => import("./pages/Articles"));
const MyArticles = lazy(() => import("./pages/MyArticles"));
const Editor = lazy(() => import("./pages/Editor"));
const GuestEditor = lazy(() => import("./pages/Editor").then(m => ({ default: m.GuestEditor })));
const ReadArticle = lazy(() => import("./pages/ReadArticle"));
const UserProfile = lazy(() => import("./pages/UserProfile"));
const Download = lazy(() => import("./pages/Download"));
const VerifyEmail = lazy(() => import("./pages/VerifyEmail"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const JoinPage = lazy(() => import("./pages/JoinPage"));
const QrLogin = lazy(() => import("./pages/QrLogin"));
const PublicProject = lazy(() => import("@type-club/editor/src/Projects").then(m => ({ default: m.PublicProject })));

function ProjectPage() {
  const { token = "" } = useParams()
  const { t } = useLanguage()
  return <PublicProject key={token} token={token} api={api} t={t} />
}

function Protected({ children, redirect }: { children: React.ReactNode; redirect?: string }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex items-center justify-center min-h-screen"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900 dark:border-white" /></div>;
  if (!user) return <Navigate replace to={redirect ? "/login?redirect=" + encodeURIComponent(redirect) : "/login"} />;
  return <>{children}</>;
}

function RootPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const view = searchParams.get("view");

  if (view === "landing") return <Landing />;
  if (view === "home") return <Home />;

  const hasVisited = typeof window !== "undefined" && localStorage.getItem("typeclub_visited") === "true";
  if (user || hasVisited) {
    return <Home />;
  }

  return <Landing />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<RootPage />} />
        <Route path="/home" element={<Home />} />
        <Route path="/landing" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/settings/instance/manage" element={<Protected redirect="/settings/instance/manage"><InstanceSettings /></Protected>} />
        <Route path="/settings" element={<Protected><Settings /></Protected>} />
        <Route path="/projects/invite/:projectId" element={<JoinPage />} />
        <Route path="/projects/join/:projectToken" element={<JoinPage />} />
        <Route path="/projects" element={<Protected><MyProjects /></Protected>} />
        <Route path="/projects/:token" element={<ProjectPage />} />
        <Route path="/articles" element={<Articles />} />
        <Route path="/my-articles" element={<Protected><MyArticles /></Protected>} />
        <Route path="/editor" element={<Protected><Editor /></Protected>} />
        <Route path="/editor/guest/:id" element={<GuestEditor />} />
        <Route path="/editor/:id" element={<Protected><Editor /></Protected>} />
        <Route path="/download" element={<Download />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/qr-login" element={<QrLogin />} />
        <Route path="/join/:token" element={<JoinPage />} />
        <Route path="/invite/:invitationId" element={<JoinPage />} />
        <Route path="/:username" element={<UserProfile />} />
        <Route path="/:username/:slug" element={<ReadArticle />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Route>
    </Routes>
  );
}
