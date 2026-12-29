import { api, ApiError } from "../api"
import { useInstance } from "../context/InstanceContext"
import { useState, useRef, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { QRCodeSection } from "../components/QRCodeSection";

export default function Login() {
  const { login, loginWithToken } = useAuth();
  const { t } = useLanguage();
  const instance = useInstance()
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get("redirect") || "/";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handled = useRef(false)
  const [directory, setDirectory] = useState(false)
  useEffect(() => {
    const code = searchParams.get("code")
    const state = searchParams.get("state")
    if (handled.current || !state || !instance.providers?.includes("oidc")) return
    handled.current = true
    window.history.replaceState(null, "", "/login")
    if (!code) { setError(t("instance.externalError")); return }
    setLoading(true)
    api.post<{access_token:string}>("/identity/complete", {code, state})
      .then(result => loginWithToken(result.access_token, false))
      .then(() => navigate("/", {replace:true}))
      .catch(() => setError(t("instance.externalError")))
      .finally(() => setLoading(false))
  }, [searchParams, instance.providers])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (directory) {
        const result = await api.post<{access_token:string}>("/identity/ldap", {identifier:email.trim(), password})
        await loginWithToken(result.access_token, rememberMe)
      } else await login(email, password, rememberMe);
      navigate(redirect);
    } catch (err: any) {
      setError(err instanceof ApiError && err.status === 401 ? t("auth.badCredentials") : err.message || t("auth.loginFailed"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-16">
      <h1 className="text-3xl font-bold mb-8 text-center">{t('auth.login')}</h1>
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-3xl shadow-sm overflow-hidden flex flex-col md:flex-row">
        <div className="flex-1 p-6 sm:p-8">
          {instance.logo && <img className="mx-auto mb-4 max-h-24 max-w-full" alt="" src={instance.logo} />}
          {instance.welcome && <p className="mb-4 whitespace-pre-wrap break-words text-center">{instance.welcome}</p>}
          {instance.name !== "Type Club" && <p className="mb-4 text-center">{instance.name}</p>}
          {instance.providers?.includes("oidc") && <a className="mb-4 block rounded-lg border p-3 text-center font-medium" href="/api/identity/start">{t("instance.ssoLogin")}</a>}
          {instance.providers?.includes("ldap") && <label className="mb-4 flex items-center gap-2">
            <input type="checkbox" checked={directory} onChange={e => { setDirectory(e.target.checked); setPassword(""); setError("") }}/>
            {t("instance.directoryLogin")}
          </label>}
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950 text-red-600 text-sm">{error}</div>}
            <div>
              <label className="block text-sm font-medium mb-1">{t('auth.loginIdentifier')}</label>
              <input
                type="text" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">{t('auth.password')}</label>
              <input
                type="password" name="password" autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              />
            </div>

            <div className="flex items-center justify-between text-sm">
              <label className="flex items-center gap-2 cursor-pointer select-none text-gray-600 dark:text-gray-400">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 w-4 h-4"
                />
                <span className="text-xs sm:text-sm">{t('auth.rememberMe')}</span>
              </label>

              {!directory && instance.mail && <Link to="/forgot-password" className="text-xs sm:text-sm text-blue-600 hover:underline">
                {t('auth.forgotPassword')}
              </Link>}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors text-sm"
            >
              {loading ? t('auth.signingIn') : t('auth.login')}
            </button>
          </form>

          {instance.registration_open && <p className="text-center mt-6 text-sm text-gray-500">
            {t('auth.noAccount')}{" "}
            <Link
              to={redirect && redirect !== "/" ? `/register?redirect=${encodeURIComponent(redirect)}` : "/register"}
              className="text-blue-600 hover:underline font-medium"
            >
              {t('auth.register')}
            </Link>
          </p>}
        </div>

        <QRCodeSection onApproved={() => navigate(redirect)} />
      </div>
    </div>
  );
}
