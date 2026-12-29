import { useState, type FormEvent } from "react"
import { ApiError, memberFile } from "../api"
import { useLanguage } from "../context/LanguageContext"

type Format = "csv" | "xlsx"
type Mode = "invite" | "register"

function download(blob: Blob, name: string) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

export function MemberImport({ group, groupName, onComplete, busy, setBusy }: {
  group: number; groupName?: string; onComplete: (register: boolean) => void
  busy: boolean; setBusy: (busy: boolean) => void
}) {
  const { t } = useLanguage()
  const [mode, setMode] = useState<Mode>("invite")
  const [file, setFile] = useState<File>()
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const register = mode === "register"

  async function template(format: Format) {
    setError("")
    try {
      const result = await memberFile(mode, format)
      download(await result.blob(), mode + "." + format)
    } catch { setError(t("instance.templateError")) }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !file) return
    const form = event.currentTarget
    const format = file.name.split(".").pop()?.toLowerCase()
    setNotice("")
    setError("")
    if (format !== "csv" && format !== "xlsx") return setError(t("instance.batchFormat"))
    if (file.size > (format === "csv" ? 65536 : 1048576)) return setError(t("instance.batchSize"))
    setBusy(true)
    try {
      const result = await memberFile(mode, format, file, group)
      if (register) {
        const { created } = await result.json()
        setNotice(t("instance.registerDone", { count: created }))
      } else {
        download(await result.blob(), "invitations." + format)
        setNotice(t("instance.batchDone"))
      }
      form.reset()
      setFile(undefined)
      onComplete(register)
    } catch (e) {
      const [reason, row] = e instanceof ApiError ? e.message.split(":") : []
      if (row && /^\d+$/.test(row)) {
        const hint = reason === "duplicate" ? t("instance.batchDuplicate")
          : reason === "domain" ? t("instance.batchDomain")
          : reason === "text" ? t("instance.batchText") : t("instance.batchFields")
        setError(t("instance.batchRow", { row, hint }))
      } else if (e instanceof ApiError && e.status === 422) setError(t("instance.batchFormat"))
      else if (e instanceof ApiError && e.status === 429) setError(t("instance.batchRate"))
      else setError(t("instance.batchError"))
    } finally { setBusy(false) }
  }

  return <details className="space-y-4 border-t border-gray-200 pt-4 dark:border-gray-700">
    <summary className="cursor-pointer font-semibold">{t("instance.batchTitle")}</summary>
    <div className="flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-800">
      {(["invite", "register"] as const).map(value => <button key={value} type="button" disabled={busy}
        aria-pressed={mode === value} onClick={() => {
          if (value !== mode) { setMode(value); setFile(undefined); setError(""); setNotice("") }
        }}
        className={"flex-1 rounded-lg px-3 py-2 text-sm font-medium " +
          (value === mode ? "bg-white text-blue-700 shadow-sm dark:bg-gray-700 dark:text-blue-300" : "")}>
        {t(value === "invite" ? "instance.batchInvite" : "instance.batchRegister")}
      </button>)}
    </div>
    <form key={mode} onSubmit={submit} className="space-y-3 text-sm">
      <p>{t(register ? "instance.registerHelp" : "instance.inviteBatchHelp")}</p>
      <p className="font-medium">{groupName ? t("instance.destination", {name:groupName}) : t("instance.noGroup")}</p>
      <div className="space-y-2 rounded-xl bg-gray-50 p-4 dark:bg-gray-800">
        <code className="block break-all">{register ? "nickname,email,password" : "nickname,email"}</code>
        <p>{t("instance.batchLimits")}</p>
        <div className="flex flex-wrap gap-3">
          {t("instance.template")}
          {(["csv", "xlsx"] as const).map(format => <button key={format} type="button"
            className="font-medium text-blue-700 underline dark:text-blue-300" onClick={() => template(format)}>
            {format.toUpperCase()}
          </button>)}
        </div>
      </div>
      {register && <p className="text-amber-800 dark:text-amber-300">{t("instance.passwordSheet")}</p>}
      <input type="file" name="members" accept=".csv,.xlsx" required disabled={busy}
        aria-label={t("instance.batchTitle")} className="block max-w-full file:mr-3 file:cursor-pointer file:rounded-lg file:border file:border-gray-300 file:px-3 file:py-2"
        onChange={e => { setFile(e.target.files?.[0]); setError(""); setNotice("") }}/>
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
      {notice && <p role="status" className="text-green-700 dark:text-green-300">{notice}</p>}
      <button className="rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50" disabled={busy || !file}>
        {t(busy ? "common.loading" : register ? "instance.registerNow" : "instance.importCsv")}
      </button>
    </form>
  </details>
}
