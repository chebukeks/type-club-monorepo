import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { authApi } from "../api";
import { useLanguage } from "../context/LanguageContext";

export default function ResetPassword() {
  const { t } = useLanguage();
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const [account, setAccount] = useState<{ email: string; nickname: string }>();
  const [searchParams] = useSearchParams();
  const fragment = new URLSearchParams(location.hash.slice(1));
  const activation = fragment.get("activate");
  const token = activation || fragment.get("reset") || searchParams.get("token");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function enter() {
    if (!account) return;
    setLoading(true);
    try {
      await login(account.email, password);
      navigate("/", { replace: true });
    } catch {
      setError(t("auth.activateLoginFailed"));
    } finally {
      setLoading(false);
    }
  }

  if (account) {
    return (
      <div className="max-w-md mx-auto px-4 py-20 text-center space-y-4">
        <h1 className="text-2xl font-bold">{t("auth.activated")}</h1>
        <p className="break-words">{t("auth.loginIdentifier")}<br />
          <strong>{account.email}</strong> · @{account.nickname}
        </p>
        {user && <p>{t("auth.currentAccount", { name: user.nickname })}</p>}
        {error && <p role="alert" className="text-red-500">{error}</p>}
        <button disabled={loading} onClick={enter}
          className="rounded-xl bg-blue-600 px-6 py-3 text-white font-semibold disabled:opacity-50">
          {t("auth.enterAccount", { name: account.nickname })}
        </button>
        <Link className="block text-blue-600" to={user ? "/" : "/login"} replace>
          {user ? t("auth.goHome") : t("auth.backToSignIn")}
        </Link>
      </div>
    );
  }

  if (done) {
    return (
      <div className="max-w-md mx-auto px-4 py-20 text-center">
        <h1 className="text-2xl font-bold mb-4 text-green-600">{t('auth.passwordResetSuccess')}</h1>
        <p className="text-gray-500 dark:text-gray-400 mb-6">{t('auth.passwordUpdated')}</p>
        <Link to="/login" className="inline-block px-6 py-3 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700">
          {t('auth.login')}
        </Link>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="max-w-md mx-auto px-4 py-20 text-center">
        <h1 className="text-2xl font-bold mb-4 text-red-600">{t('auth.invalidLink')}</h1>
        <p className="text-gray-500 dark:text-gray-400 mb-6">{t('auth.noResetToken')}</p>
        <Link to="/forgot-password" className="text-blue-600 hover:underline">{t('auth.requestNewResetLink')}</Link>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password !== confirm) {
      setError(t('auth.passwordsDoNotMatch'));
      return;
    }
    if (password.length < 8) {
      setError(t('auth.passwordMinLength'));
      return;
    }
    setLoading(true);
    try {
      const saved = await authApi.resetPassword(token, password, confirm);
      setConfirm("");
      if (saved.activated_email && saved.activated_nickname) {
        setAccount({ email: saved.activated_email, nickname: saved.activated_nickname });
      } else {
        setPassword("");
        setDone(true);
      }
      navigate("/reset-password", { replace: true });
    } catch (err: any) {
      setError(err.message || t('auth.resetFailed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-20">
      <h1 className="text-3xl font-bold mb-8 text-center">{activation ? t('instance.setPassword') : t('auth.resetPasswordTitle')}</h1>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950 text-red-600 text-sm">{error}</div>}
        <div>
          <label className="block text-sm font-medium mb-1">{t('auth.newPassword')}</label>
          <input type="password" name="new-password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <small>{t("instance.passwordHint")}</small>
        <div>
          <label className="block text-sm font-medium mb-1">{t('auth.confirmNewPassword')}</label>
          <input type="password" name="confirm-password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        <button type="submit" disabled={loading}
          className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors">
          {loading ? t('auth.resetting') : activation ? t('instance.savePassword') : t('auth.resetPasswordBtn')}
        </button>
      </form>
      {!loading && <p className="text-center mt-6 text-sm text-gray-500">
        <Link to="/login" className="text-blue-600 hover:underline">{t('auth.backToSignIn')}</Link>
      </p>}
    </div>
  );
}
