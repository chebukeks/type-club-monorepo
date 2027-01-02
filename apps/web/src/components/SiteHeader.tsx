import { canModerate } from "../api"
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useInstance } from "../context/InstanceContext"
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { Shield, PenTool, BookOpen, User, LogOut, LogIn, Menu, X, Download } from "lucide-react";
import { useEffect, useState } from "react";
import ThemeSwitcher from "./ThemeSwitcher";
import NotificationBell from "./NotificationBell";

interface SiteHeaderProps {
  onLogoClick?: () => void;
}

export default function SiteHeader({ onLogoClick }: SiteHeaderProps) {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    setHidden(false);
    if (menuOpen) return;
    const mobile = window.matchMedia("(width < 48rem)");
    let previous = window.scrollY;
    const track = () => {
      if (!mobile.matches) return;
      const y = Math.max(0, Math.min(window.scrollY, document.documentElement.scrollHeight - window.innerHeight));
      if (y > 56 && Math.abs(y - previous) < 6) return;
      setHidden(y > 56 && y > previous);
      previous = y;
    };
    window.addEventListener("scroll", track, { passive: true });
    return () => window.removeEventListener("scroll", track);
  }, [menuOpen, location.pathname]);

  const instance = useInstance()
  const home = location.pathname === "/" || location.pathname === "/home";
  const navLinks = [
    { to: "/articles", label: t('nav.articles'), icon: BookOpen },
    ...(!instance.private ? [{ to: "/download", label: t('nav.download'), icon: Download }] : []),
  ];

  if (user) {
    navLinks.push({ to: "/my-articles", label: t('nav.myArticles'), icon: PenTool });
  }

  const LogoContent = (
    <span className="flex items-center gap-2 text-xl font-bold tracking-tight">
      <img src="/icons/icon_48x48.png" alt="Type Club" className="h-8 w-8" />
      <span className="hidden min-[480px]:inline-block max-w-36 truncate">{instance.name}</span>
    </span>
  );

  return (
    <header data-hidden={hidden} className="site-header border-b border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-950/80 backdrop-blur sticky top-0 z-50">
      <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between">
        {onLogoClick ? (
          <button onClick={onLogoClick} className="hover:opacity-80">
            {LogoContent}
          </button>
        ) : (
          <Link to="/" className="hover:opacity-80">
            {LogoContent}
          </Link>
        )}

        <div className="flex items-center">
          {!home && <button className="md:hidden p-1" onClick={() => setMenuOpen(!menuOpen)}>
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>}

          <nav className="flex items-center">
            {!home && navLinks.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors hidden md:flex items-center gap-1.5 ${location.pathname === l.to ? "bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100" : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"}`}
              >
                {l.to === "/download" && <Download size={14} className="opacity-70" />}
                {l.label}
              </Link>
            ))}

            {user ? (
              <>
                {!home && <Link
                  to="/editor"
                  className="hidden md:block px-4 py-2 ml-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors"
                >
                  {t('nav.newArticle')}
                </Link>}

                {instance.administration && canModerate(user) && <Link to="/settings/instance/manage"
                  aria-label={user.instance_owner ? t("instance.panel") : t("instance.moderation")}
                  title={user.instance_owner ? t("instance.panel") : t("instance.moderation")}
                  className="p-2 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-gray-100 dark:hover:bg-gray-800">
                  <Shield size={19} />
                </Link>}
                <NotificationBell onOpen={() => setMenuOpen(false)} />

                <Link
                  to={`/${user.nickname}`}
                  className={`${home ? "" : "hidden md:block"} p-2 rounded-lg text-sm font-medium transition-colors ${location.pathname === `/${user.nickname}` ? "bg-gray-100 dark:bg-gray-800" : "hover:bg-gray-100 dark:hover:bg-gray-800"}`}
                  title={t('nav.profile')}
                >
                  <User size={18} />
                </Link>
                <button
                  onClick={() => { logout(); navigate("/"); }}
                  className={`${home ? "" : "hidden md:block"} p-2 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950 transition-colors`}
                  title={t('auth.logout')}
                >
                  <LogOut size={18} />
                </button>
              </>
            ) : (
              <Link
                to="/login"
                className={`px-3 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors ${home ? "flex" : "hidden md:flex"} items-center gap-1`}
              >
                <LogIn size={16} /> {t('auth.login')}
              </Link>
            )}
          </nav>

          <ThemeSwitcher />
        </div>
      </div>

      {!home && menuOpen && (
        <div className="md:hidden border-t border-gray-200 dark:border-gray-800 p-4 bg-white dark:bg-gray-950 animate-in slide-in-from-top-2 fade-in duration-200 ease-out">
          {navLinks.map((l) => (
            <Link key={l.to} to={l.to} onClick={() => setMenuOpen(false)}
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-800">
              <l.icon size={16} className="opacity-70" /> {l.label}
            </Link>
          ))}
          {user ? (
            <>
              <Link to="/editor" onClick={() => setMenuOpen(false)}
                className="block px-3 py-2 mt-1 rounded-lg bg-blue-600 text-white text-sm font-medium">
                {t('nav.newArticle')}
              </Link>
              <Link to={`/${user.nickname}`} onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-800">
                {t('nav.profile')}
              </Link>
              <button onClick={() => { logout(); navigate("/"); setMenuOpen(false); }}
                className="block w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950">
                {t('auth.logout')}
              </button>
            </>
          ) : (
            <Link to="/login" onClick={() => setMenuOpen(false)}
              className="block px-3 py-2 mt-1 rounded-lg bg-blue-600 text-white text-sm font-medium">
              {t('auth.login')}
            </Link>
          )}
        </div>
      )}
    </header>
  );
}
