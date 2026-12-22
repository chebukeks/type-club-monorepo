import { askConfirmation } from "@type-club/editor";
import { useEffect, useState } from "react";
import { LogOut, Monitor, Globe } from "lucide-react";
import { ApiError, authApi, type AuthSession } from "../api";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";

const logoutButton = "inline-flex items-center gap-2 rounded-lg border border-red-200 dark:border-red-900/60 px-3 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50";

export function DeviceSettings() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [sessions, setSessions] = useState<AuthSession[] | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<"load" | "logout" | null>(null);

  useEffect(() => {
    let active = true;
    authApi.listSessions().then((items) => {
      if (active) setSessions(items);
    }).catch((err) => {
      if (!active) return;
      if (err instanceof ApiError && err.status === 401) logout(false);
      else setError("load");
    });
    return () => { active = false; };
  }, [logout]);

  async function revoke(device?: AuthSession) {
    if (!await askConfirmation(t, t(device ? "settings.devices.confirmOne" : "settings.devices.confirmAll"))) return;
    setWorking(true);
    setError(null);
    try {
      if (device) await authApi.revokeSession(device.id);
      else await authApi.revokeAllSessions();
      if (!device || device.current) logout(false);
      else setSessions((items) => items?.filter((item) => item.id !== device.id) ?? []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout(false);
      else setError("logout");
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">{t("settings.devices.title")}</h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("settings.devices.description")}</p>
        </div>
        <button type="button" className={logoutButton} disabled={working || !sessions?.length} onClick={() => void revoke()}>
          <LogOut size={15} /> {t("settings.devices.logoutAll")}
        </button>
      </header>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        {t(error === "load" ? "settings.devices.loadError" : "settings.devices.logoutError")}
      </p>}
      {!sessions && !error && <p role="status">{t("common.loading")}</p>}
      {sessions?.length === 0 && <p>{t("settings.devices.empty")}</p>}
      <ul className="space-y-2">
        {sessions?.map((device) => {
          const Icon = device.client_type === "web" ? Globe : Monitor;
          const clientLabel = device.client_type === "desktop" ? "settings.devices.desktop"
            : device.client_type === "web" ? "settings.devices.web" : "settings.devices.unknown";
          return (
            <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
              <div className="flex min-w-0 items-center gap-3">
                <Icon size={20} className="shrink-0 text-gray-500" />
                <div>
                  <p className="text-sm font-semibold">
                    {device.operating_system === "unknown" ? t("settings.devices.unknownOs") : device.operating_system} · {t(clientLabel)}
                    {device.current && <span className="ml-2 text-blue-600 dark:text-blue-400">{t("settings.devices.current")}</span>}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {device.ip_address ? `IP ${device.ip_address}` : t("settings.devices.unknownIp")} · {new Date(device.created_at).toLocaleString()}
                  </p>
                  {device.last_sync && <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t("settings.devices.sync")} · {new Date(device.last_sync).toLocaleString()} · {t("settings.devices.links")} {device.connections}
                  </p>}
                </div>
              </div>
              <button type="button" className={logoutButton} disabled={working} onClick={() => void revoke(device)}>
                {t("settings.devices.logout")}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
