import React, { useEffect, useState } from "react";
import {
  Key,
  Plus,
  Trash2,
  Copy,
  Check,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";
import { apiKeysApi, ApiKeyItem, ApiKeyCreatedItem } from "../api";
import { useInstance } from "../context/InstanceContext"
import { useLanguage } from "../context/LanguageContext";
import { getMcpSetup, mcpClients, type McpClient } from "./mcpSetup";

export function ApiKeySettings() {
  const { t } = useLanguage();
  const { api_keys_enabled } = useInstance()
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createdKey, setCreatedKey] = useState<ApiKeyCreatedItem | null>(null);
  const [keyToRevoke, setKeyToRevoke] = useState<ApiKeyItem | null>(null);
  const [revoking, setRevoking] = useState(false);

  // Form fields
  const [keyName, setKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    "articles:read",
  ]);
  const [expiresInDays, setExpiresInDays] = useState<number | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState("");
  const [copyError, setCopyError] = useState(false);
  const [client, setClient] = useState<McpClient>("cursor");
  const [openCodeVersion, setOpenCodeVersion] = useState<"v1" | "v2">("v2");
  const [vscodeMode, setVscodeMode] = useState<"copilot" | "editor">("copilot");

  const loadKeys = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiKeysApi.list();
      setKeys(data);
    } catch (err: any) {
      setError(err.message || t("settings.mcp.loadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKeys();
  }, []);

  const handleScopeToggle = (scope: string) => {
    setSelectedScopes((prev) => {
      if (!prev.includes(scope)) return [...prev, scope];
      return prev.filter(s => s !== scope &&
        !(scope === "projects:read" && s.startsWith("board:")) &&
        !(scope === "board:read" && s === "board:move") && !(scope === "notifications:read" && s === "notifications:write"));
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyName.trim()) return;
    setCreating(true);
    setError("");
    try {
      const res = await apiKeysApi.create({
        name: keyName.trim(),
        scopes: selectedScopes,
        expires_in_days: expiresInDays,
      });
      setCreatedKey(res);
      setShowCreateModal(false);
      setKeyName("");
      setSelectedScopes(["articles:read"]);
      loadKeys();
    } catch (err: any) {
      setError(err.message || t("settings.mcp.createFailed"));
    } finally {
      setCreating(false);
    }
  };

  const confirmRevoke = async () => {
    if (!keyToRevoke) return;
    setRevoking(true);
    setError("");
    try {
      await apiKeysApi.delete(keyToRevoke.id);
      setKeyToRevoke(null);
      loadKeys();
    } catch (err: any) {
      setError(err.message || t("settings.mcp.deleteFailed"));
    } finally {
      setRevoking(false);
    }
  };

  const setupUrl = `${window.location.origin}/api/mcp`;
  const setupOptions = { openCodeVersion, vscodeMode };
  const setup = getMcpSetup(client, setupUrl, setupOptions);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  const keyHint = setup.kind === "file" && t(
    setup.keyMethod === "prompt" ? "settings.mcp.keyPrompt"
      : setup.keyMethod === "env" ? "settings.mcp.keyEnv" : "settings.mcp.keyReplace",
  );
  const prompt = setup.kind === "file" ? [
    t("settings.mcp.agentPrompt", { client: mcpClients[client] }),
    setup.paths && `Windows — ${setup.paths.windows}\nmacOS / Linux — ${setup.paths.unix}`,
    setup.instructions && t(setup.instructions),
    keyHint,
    setup.config,
  ].filter(Boolean).join("\n\n") : "";

  async function copyText(value: string, field: string) {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(value);
      setCopied(field);
      setTimeout(() => setCopied((current) => current === field ? "" : current), 2000);
    } catch {
      setCopyError(true);
    }
  }

  function copyButton(value: string, field: string, label: string) {
    const isCopied = copied === field;
    return (
      <button
        type="button"
        onClick={() => void copyText(value, field)}
        className="inline-flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800"
      >
        {isCopied ? <Check size={15} /> : <Copy size={15} />}
        {isCopied ? t("settings.mcp.copied") : label}
      </button>
    );
  }

  const getScopeMeta = (id: string) => {
    switch (id) {
      case "articles:read":
        return {
          title: t("settings.mcp.scopeReadTitle"),
          tag: "read",
          desc: t("settings.mcp.scopeReadDesc"),
        };
      case "articles:suggest":
        return {
          title: t("settings.mcp.scopeSuggestTitle"),
          tag: "suggest",
          desc: t("settings.mcp.scopeSuggestDesc"),
        };
      case "articles:write":
        return {
          title: t("settings.mcp.scopeWriteTitle"),
          tag: "write",
          desc: t("settings.mcp.scopeWriteDesc"),
        };
      case "articles:manage":
        return {
          title: t("settings.mcp.scopeManageTitle"),
          tag: "manage",
          desc: t("settings.mcp.scopeManageDesc"),
        };
      case "articles:delete":
        return {
          title: t("settings.mcp.scopeDeleteTitle"),
          tag: "delete",
          desc: t("settings.mcp.scopeDeleteDesc"),
        };
      case "projects:read":
        return {
          title: t("settings.mcp.scopeProjectsTitle"),
          tag: "projects:read",
          desc: t("settings.mcp.scopeProjectsDesc"),
        };
      case "board:read":
        return { title: t("project.board_read"), tag: id, desc: t("project.boardReadDesc") };
      case "board:move":
        return { title: t("project.board_move"), tag: id, desc: t("project.boardMoveDesc") };
      case "projects:write":
        return {
          title: t("settings.mcp.scopeProjectWriteTitle"),
          tag: "projects:write",
          desc: t("settings.mcp.scopeProjectWriteDesc"),
        };
      case "projects:invite":
        return {
          title: t("settings.mcp.scopeProjectInviteTitle"),
          tag: "projects:invite",
          desc: t("settings.mcp.scopeProjectInviteDesc"),
        };
      case "chat:read":
        return {
          title: t("settings.mcp.scopeChatReadTitle"),
          tag: "chat:read",
          desc: t("settings.mcp.scopeChatReadDesc"),
        };
      case "chat:send":
        return {
          title: t("settings.mcp.scopeChatSendTitle"),
          tag: "chat:send",
          desc: t("settings.mcp.scopeChatSendDesc"),
        };
      case "notifications:read":
        return {
          title: t("settings.mcp.scopeNotificationsTitle"),
          tag: "notifications:read",
          desc: t("settings.mcp.scopeNotificationsDesc"),
        };
      case "notifications:write":
        return {
          title: t("settings.mcp.scopeNotificationWriteTitle"),
          tag: "notifications:write",
          desc: t("settings.mcp.scopeNotificationWriteDesc"),
        };
      case "tasks:write":
        return {
          title: t("settings.mcp.scopeTasksTitle"),
          tag: "tasks:write",
          desc: t("settings.mcp.scopeTasksDesc"),
        };
      default:
        return { title: id, tag: id, desc: "" };
    }
  };

  return (
    <div className="space-y-8">
      <section className="space-y-5 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900 sm:p-6">
        <h2 className="text-lg font-semibold">{t("settings.mcp.connect")}</h2>
        <div className="flex flex-wrap gap-2" aria-label={t("settings.mcp.selectClient")}>
          {(Object.keys(mcpClients) as McpClient[]).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={client === id}
              onClick={() => { setClient(id); setCopied(""); }}
              className={`rounded-lg border px-3 py-2 text-sm transition-colors ${
                client === id
                  ? "border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300"
                  : "border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-gray-800 dark:text-gray-400 dark:hover:bg-gray-800"
              }`}
            >
              {mcpClients[id] || t("settings.mcp.otherClients")}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <p className="text-sm text-gray-600 dark:text-gray-300">{t("settings.mcp.step1")}</p>
          <button
            type="button"
            disabled={!api_keys_enabled}
            onClick={() => {
              setKeyName(mcpClients[client] || "Type Club MCP");
              setError("");
              setShowCreateModal(true);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <Key size={16} /> {t("settings.mcp.createBtn")}
          </button>
        </div>

        {setup.kind === "connector" ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-600 dark:text-gray-300">{t(setup.instructions)}</p>
            {client !== "chatgpt" && <>
              <pre className="overflow-x-auto rounded-lg bg-gray-100 p-3 text-xs dark:bg-gray-950">{setup.config}</pre>
              {copyButton(setup.config, "config", t("settings.mcp.copyServerUrl"))}
            </>}
          </div>
        ) : (
          <div className="space-y-3">
            {client === "opencode" && (
              <label className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                {t("settings.mcp.openCodeVersion")} <code className="text-xs">opencode --version</code>
                <select
                  className="rounded-lg border border-gray-200 bg-white px-2 py-1 dark:border-gray-700 dark:bg-gray-950"
                  value={openCodeVersion}
                  onChange={(event) => {
                    setOpenCodeVersion(event.target.value === "v1" ? "v1" : "v2");
                    setCopied("");
                  }}
                >
                  <option value="v2">2.x</option>
                  <option value="v1">1.x</option>
                </select>
              </label>
            )}
            {client === "vscode" && (
              <label className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                {t("settings.mcp.vscodeMode")}
                <select
                  className="rounded-lg border border-gray-200 bg-white px-2 py-1 dark:border-gray-700 dark:bg-gray-950"
                  value={vscodeMode}
                  onChange={(event) => {
                    setVscodeMode(event.target.value === "editor" ? "editor" : "copilot");
                    setCopied("");
                  }}
                >
                  <option value="copilot">Copilot</option>
                  <option value="editor">{t("settings.mcp.vscodeEditorMode")}</option>
                </select>
              </label>
            )}
            <p className="text-sm text-gray-600 dark:text-gray-300">{t("settings.mcp.agentStep")}</p>
            {copyButton(prompt, "prompt", t("settings.mcp.copyPrompt"))}
            <details className="space-y-3">
              <summary className="cursor-pointer text-sm font-medium">{t("settings.mcp.manualSetup")}</summary>
              {setup.instructions && (
                <p className="text-sm text-gray-600 dark:text-gray-300">{t(setup.instructions)}</p>
              )}
              {setup.paths && (
                <dl className="grid gap-x-4 gap-y-1 text-sm text-gray-600 min-[460px]:grid-cols-[auto_1fr] dark:text-gray-300">
                  <dt>Windows</dt>
                  <dd><code className="select-all break-all text-xs">{setup.paths.windows}</code></dd>
                  <dt>macOS / Linux</dt>
                  <dd><code className="select-all break-all text-xs">{setup.paths.unix}</code></dd>
                </dl>
              )}
              <p className="text-sm text-gray-600 dark:text-gray-300">{t("settings.mcp.manualHint")} {keyHint}</p>
              <pre className="overflow-x-auto rounded-lg bg-gray-100 p-3 text-xs dark:bg-gray-950">{setup.config}</pre>
              {copyButton(setup.config, "config", t("settings.mcp.copyConfig"))}
            </details>
          </div>
        )}
        {loopback && (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {t(client === "chatgpt" || client === "claude" ? "settings.mcp.loopbackCloud" : "settings.mcp.loopback")}
          </p>
        )}
        {copyError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t("settings.mcp.copyFailed")}</p>}
      </section>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/50 text-red-800 dark:text-red-200 text-sm flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
              {t("settings.mcp.activeKeys")} ({keys.length})
            </h3>
          </div>

          {loading ? (
            <div className="p-8 text-center text-sm text-gray-400 bg-white dark:bg-gray-900/40 rounded-2xl border border-gray-200 dark:border-gray-800">
              {t("settings.uploading")}
            </div>
          ) : keys.length === 0 ? (
            <div className="p-8 text-center rounded-2xl border border-dashed border-gray-300 dark:border-gray-800 bg-white/50 dark:bg-gray-900/20 space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-gray-100 dark:bg-gray-800/80 flex items-center justify-center text-gray-400">
                <Key size={20} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("settings.mcp.noKeys")}
                </p>
                <p className="text-xs text-gray-400 max-w-sm mx-auto">
                  {t("settings.mcp.emptyDesc")}
                </p>
              </div>
              <button
                type="button"
                disabled={!api_keys_enabled}
                onClick={() => setShowCreateModal(true)}
                className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <Plus size={14} />
                <span>{t("settings.mcp.createFirstKey")}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {keys.map((k) => (
                <div
                  key={k.id}
                  className="p-5 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900/60 shadow-xs flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:border-gray-300 dark:hover:border-gray-700 transition-colors"
                >
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-gray-900 dark:text-gray-100">
                        {k.name}
                      </span>
                      <code className="text-[11px] font-mono bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded-md text-gray-600 dark:text-gray-300">
                        {k.prefix}
                      </code>
                    </div>

                    {/* Scopes Badges */}
                    <div className="flex flex-wrap gap-1.5">
                      {k.scopes.map((s) => {
                        const meta = getScopeMeta(s);
                        return (
                          <span
                            key={s}
                            className="text-[11px] px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-100 dark:border-blue-900/40 font-medium"
                          >
                            {meta.title}
                          </span>
                        );
                      })}
                    </div>

                    {/* Metadata line */}
                    <div className="text-xs text-gray-400 flex flex-wrap gap-x-4 gap-y-1 pt-1 font-mono">
                      <span>
                        {t("settings.mcp.lastUsed")}:{" "}
                        {k.last_used_at
                          ? new Date(k.last_used_at).toLocaleDateString()
                          : t("settings.mcp.neverUsed")}
                      </span>
                      {k.expires_at ? (
                        <span>
                          {t("settings.mcp.expiresAt")}:{" "}
                          {new Date(k.expires_at).toLocaleDateString()}
                        </span>
                      ) : (
                        <span>{t("settings.mcp.expiresNeverBadge")}</span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setKeyToRevoke(k)}
                    className="inline-flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 font-medium self-end sm:self-center px-2.5 py-1.5 rounded-lg border border-red-200/60 dark:border-red-900/40 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer shrink-0"
                    title={t("settings.mcp.revoke")}
                  >
                    <Trash2 size={13} />
                    <span>{t("settings.mcp.revoke")}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
      </section>

      {/* Modal 1: Create Key Modal */}
      {showCreateModal && (
        <div className="animate-in fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="animate-in zoom-in-95 bg-white dark:bg-gray-900 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-gray-200 dark:border-gray-800 space-y-5 my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <span className="p-1 rounded-md bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400">
                  <Key size={16} />
                </span>
                <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
                  {t("settings.mcp.createBtn")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 text-lg leading-none cursor-pointer"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                  {t("settings.mcp.keyName")} *
                </label>
                <input
                  type="text"
                  required
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder={t("settings.mcp.keyNamePlaceholder")}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                />
              </div>

              {/* Scopes with detailed explanations */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
                  {t("settings.mcp.scopes")}
                </label>
                <div className="space-y-2">
                  {[
                    "articles:read",
                    "articles:suggest",
                    "articles:write",
                    "articles:manage",
                    "articles:delete",
                    "projects:read",
                    "board:read",
                    "board:move",
                    "projects:write",
                    "projects:invite",
                    "chat:read",
                    "chat:send",
                    "notifications:read",
                    "notifications:write",
                    "tasks:write",
                  ].map((scopeId) => {
                    const meta = getScopeMeta(scopeId);
                    const isChecked = selectedScopes.includes(scopeId);
                    const disabled = scopeId === "board:read" && !selectedScopes.includes("projects:read") ||
                      scopeId === "board:move" && !selectedScopes.includes("board:read") ||
                      scopeId === "notifications:write" && !selectedScopes.includes("notifications:read");
                    return (
                      <label
                        key={scopeId}
                        className={`p-3 rounded-xl border transition-all select-none flex items-start gap-3 ${disabled ? "opacity-60 cursor-not-allowed" : "cursor-pointer"} ${
                          isChecked
                            ? "border-blue-500 bg-blue-50/40 dark:bg-blue-950/30"
                            : "border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 hover:border-gray-300 dark:hover:border-gray-700"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={disabled}
                          onChange={() => handleScopeToggle(scopeId)}
                          className="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 pointer-events-none"
                        />
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-gray-900 dark:text-gray-100">
                              {meta.title}
                            </span>
                            <code className="text-[10px] font-mono text-gray-400">
                              {scopeId}
                            </code>
                          </div>
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-normal">
                            {meta.desc}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                  {t("settings.mcp.expires")}
                </label>
                <select
                  value={expiresInDays || ""}
                  onChange={(e) =>
                    setExpiresInDays(e.target.value ? Number(e.target.value) : undefined)
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="">{t("settings.mcp.expiresNever")}</option>
                  <option value="30">{t("settings.mcp.expires30")}</option>
                  <option value="90">{t("settings.mcp.expires90")}</option>
                  <option value="365">{t("settings.mcp.expires365")}</option>
                </select>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-gray-100 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={creating || !keyName.trim() || selectedScopes.length === 0}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer shadow-xs"
                >
                  {creating ? t("settings.uploading") : t("settings.mcp.createBtn")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Success Modal with Key & Injected Config Snippet */}
      {createdKey && (
        <div className="animate-in fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="animate-in zoom-in-95 bg-white dark:bg-gray-900 rounded-2xl max-w-xl w-full p-6 sm:p-7 shadow-2xl border border-gray-200 dark:border-gray-800 space-y-5 my-8">
            <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold text-base">
              <ShieldCheck size={20} />
              <span>{t("settings.mcp.createdSuccess")}</span>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5 leading-relaxed">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span>{t("settings.mcp.copyWarning")}</span>
            </div>

            {/* Token box */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                {t("settings.mcp.apiTokenLabel", { name: createdKey.name })}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={createdKey.token}
                  className="w-full px-3.5 py-2.5 font-mono text-xs rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100 select-all focus:outline-none"
                />
                {copyButton(createdKey.token, "token", t("settings.mcp.copyToken"))}
              </div>
            </div>

            {client === "chatgpt" ? copyButton(
              getMcpSetup(client, setupUrl, { token: createdKey.token }).config, "secure-url", t("settings.mcp.copyPrivateUrl"),
            ) : setup.kind === "file" && setup.keyMethod === "replace" ? copyButton(
              getMcpSetup(client, setupUrl, { ...setupOptions, token: createdKey.token }).config, "ready-config", t("settings.mcp.copyConfig"),
            ) : null}
            {copyError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t("settings.mcp.copyFailed")}</p>}

            <div className="pt-3 border-t border-gray-100 dark:border-gray-800 flex justify-end">
              <button
                type="button"
                onClick={() => setCreatedKey(null)}
                className="px-6 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition-colors cursor-pointer shadow-xs"
              >
                {t("common.close")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Custom Revoke Confirmation Modal */}
      {keyToRevoke && (
        <div className="animate-in fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="animate-in zoom-in-95 bg-white dark:bg-gray-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-gray-200 dark:border-gray-800 space-y-4 my-8">
            <div className="flex items-center gap-3">
              <span className="p-2 rounded-xl bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 shrink-0">
                <Trash2 size={18} />
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
                  {t("settings.mcp.revokeTitle")}
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 font-mono">
                  {keyToRevoke.name} ({keyToRevoke.prefix})
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200/60 dark:border-red-900/40 text-red-800 dark:text-red-300 text-xs leading-relaxed space-y-1.5">
              <p className="font-semibold">
                {t("settings.mcp.revokeQuestion", { name: keyToRevoke.name })}
              </p>
              <p className="text-red-700 dark:text-red-400">
                {t("settings.mcp.revokeWarning")}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-gray-100 dark:border-gray-800">
              <button
                type="button"
                disabled={revoking}
                onClick={() => setKeyToRevoke(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={revoking}
                onClick={confirmRevoke}
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50 transition-colors cursor-pointer shadow-xs"
              >
                {revoking ? t("settings.uploading") : t("settings.mcp.revoke")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
