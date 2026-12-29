import { useEffect, useState, type FormEvent } from "react"
import { api, manageBackup } from "../api"
import { useLanguage } from "../context/LanguageContext"

type List = { enabled: false } | {
  enabled: true; running: boolean; online: boolean; failed: boolean; limit: number
  files: { name: string; size: number }[]
}
type Job = { action: "create" | "download" | "delete"; name: string }

export function Backups() {
  const { t } = useLanguage()
  const [list, setList] = useState<List>()
  const [job, setJob] = useState<Job>()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [opened, setOpened] = useState(() => location.hash === "#backups")
  useEffect(() => {
    if (!opened) return
    let stopped = false
    let timer: number | undefined
    async function refresh() {
      try {
        const data = await api.get<List>("/instance/backups")
        if (stopped) return
        setList(data)
        if (data.enabled && data.running) timer = window.setTimeout(refresh, 3000)
      } catch { if (!stopped) setError(t("instance.backupError")) }
    }
    void refresh()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [revision, opened, t])

  const labels = { create: t("instance.makeCopy"), download: t("instance.getCopy"), delete: t("instance.dropCopy") }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!job || busy) return
    const form = event.currentTarget
    const password = String(new FormData(form).get("password"))
    form.reset()
    setBusy(true)
    setError("")
    try {
      const result = await manageBackup(job.action, password, job.name)
      if (job.action === "download") {
        const url = URL.createObjectURL(await result.blob())
        const a = document.createElement("a")
        a.href = url
        a.download = job.name
        a.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 60000)
      }
      setJob(undefined)
    } catch { setError(t("instance.backupError")) }
    finally { setBusy(false); setRevision(n => n + 1) }
  }

  return <details id="backups" open={opened} className="scroll-mt-24 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-7"
    onToggle={e => { setOpened(e.currentTarget.open); if (!e.currentTarget.open) setJob(undefined) }}>
    <summary className="cursor-pointer font-semibold">{t("instance.backups")}</summary>
    <div className="mt-4 space-y-4">
      <p>{t("instance.backupHelp")}</p>
      {list?.enabled === false && <p>{t("instance.backupUnavailable")}</p>}
      {list?.enabled && <>
        <div className="flex flex-wrap items-center gap-3">
          <button className="rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50"
            disabled={busy || list.running || !list.online || list.files.filter(f => !f.name.startsWith("auto-")).length >= list.limit}
            onClick={() => setJob({ action: "create", name: "" })}>{labels.create}</button>
          <span>{list.files.filter(f => !f.name.startsWith("auto-")).length} / {list.limit}</span>
          <span role="status">{list.running ? t("instance.backupRunning") : !list.online ? t("instance.backupOffline")
            : list.failed ? t("instance.backupFailed") : null}</span>
        </div>
        {list.files.map(file => <div key={file.name} className="flex flex-wrap items-center gap-3 border-t border-gray-200 pt-3 dark:border-gray-700">
          <span className="mr-auto break-all">{file.name} · {(file.size / 1e6).toFixed(2)} MB</span>
          <button className="text-blue-500" disabled={busy} onClick={() => setJob({ action: "download", name: file.name })}>{labels.download}</button>
          <button className="text-red-500" disabled={busy} onClick={() => setJob({ action: "delete", name: file.name })}>{labels.delete}</button>
        </div>)}
        {job && <form key={job.action + job.name} className="space-y-3 rounded-xl bg-gray-50 p-4 dark:bg-gray-800" onSubmit={submit}>
          <p className="break-all font-semibold">{labels[job.action]} {job.name}</p>
          {job.action === "delete" && <p>{t("instance.copyPermanent")}</p>}
          <label className="block">{t("instance.openPassword")}
            <input type="password" name="password" autoComplete="current-password" required
              className="mt-1 block w-full max-w-sm rounded-lg border bg-transparent p-2" />
          </label>
          <div className="flex gap-4">
            <button disabled={busy} className="font-semibold">{busy ? t("common.loading") : t("instance.confirmCopy")}</button>
            <button type="button" disabled={busy} onClick={() => setJob(undefined)}>{t("common.cancel")}</button>
          </div>
        </form>}
      </>}
      {error && <p role="alert" className="text-red-500">{error}</p>}
      <button className="text-blue-500" onClick={() => { setError(""); setRevision(n => n + 1) }}>{t("instance.reloadCopies")}</button>
    </div>
  </details>
}
