/**
 * AuthContext.tsx — Auth state management for type-club.ru integration.
 */
import React, { createContext, useContext, useEffect, useState } from "react";
import { authApi, User, setToken, getToken, ApiError } from "../api";

interface AuthState {
  expired?: boolean;
  dismissExpiry: () => void;
  localAccount?: number;
  user: User | null;
  loading: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  loginWithToken: (token: string, rememberMe?: boolean) => Promise<void>;
  register: (nickname: string, email: string, password: string, confirm: string) => Promise<void>;
  verifyEmail: (code: string, email?: string) => Promise<void>;
  resendVerification: (email?: string) => Promise<void>;
  logout: () => void;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState>(null!);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const expire = () => {
    setToken(null);
    setUser(null);
    setLastAccount(0);
    setExpired(true);
  };
  const [lastAccount, setLastAccount] = useState(() => getToken() ? Number(localStorage.getItem('sync-last-account')) : 0);
  useEffect(() => {
    if (user && getToken()) {
      setExpired(false);
      localStorage.setItem('sync-last-account', String(user.id));
      setLastAccount(user.id);
    } else if (!getToken()) setLastAccount(0);
  }, [user, loading]);

  useEffect(() => {
    const session = getToken();
    if (session) {
      authApi.me()
        .then(user => { if (getToken() === session) setUser(user); })
        .catch((err) => {
          // Only clear token if server explicitly returned 401 Unauthorized
          // If server is deploying (502/503) or offline, do not clear token!
          if (getToken() === session && ((err instanceof ApiError && err.status === 401) || (err as any)?.status === 401)) {
            expire();
          }
        })
        .finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, []);

  const refresh = async () => {
    const session = getToken();
    if (!session) return;
    try {
      const u = await authApi.me();
      if (getToken() === session) setUser(u);
    } catch (err: any) {
      if (getToken() === session && ((err instanceof ApiError && err.status === 401) || (err as any)?.status === 401)) {
        expire();
      }
    }
  };

  const login = async (email: string, password: string, rememberMe: boolean = true) => {
    const res = await authApi.login({ email: email.trim().toLowerCase(), password, remember_me: rememberMe });
    setToken(res.access_token, rememberMe);
    const u = await authApi.me();
    setUser(u);
  };

  const loginWithToken = async (accessToken: string, rememberMe: boolean = true) => {
    setToken(accessToken, rememberMe);
    const u = await authApi.me();
    setUser(u);
  };

  const register = async (nickname: string, email: string, password: string, confirm: string) => {
    const res = await authApi.register({
      nickname: nickname.trim(),
      email: email.trim().toLowerCase(),
      password,
      confirm_password: confirm,
    });
    setToken(res.access_token, true);
    const u = await authApi.me();
    setUser(u);
  };

  const verifyEmail = async (code: string, email?: string) => {
    await authApi.verifyEmail({ code, email: email ? email.trim().toLowerCase() : undefined });
    await refresh();
  };

  const resendVerification = async (email?: string) => {
    await authApi.resendVerification({ email: email ? email.trim().toLowerCase() : undefined });
  };

  useEffect(() => {
    const checkSession = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", checkSession);
    window.addEventListener("online", checkSession);
    window.addEventListener("sync-session-expired", expire);
    const timer = window.setInterval(checkSession, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", checkSession);
      window.removeEventListener("online", checkSession);
      window.removeEventListener("sync-session-expired", expire);
      window.clearInterval(timer);
    };
  }, []);

  const logout = () => {
    if (getToken()) void authApi.logout().catch(() => {});
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, localAccount: user?.id ?? (lastAccount || undefined), loading, login, loginWithToken, register, verifyEmail, resendVerification, logout, refresh, expired, dismissExpiry: () => setExpired(false) }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
