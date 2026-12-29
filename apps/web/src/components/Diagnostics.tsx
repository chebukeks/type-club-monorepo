import { useState } from "react"
import { StorageDiagnostics, type Capacity } from "./StorageReport"
import { api } from "../api"
import { useLanguage } from "../context/LanguageContext"

type Checks = { database: boolean; uploads: boolean; collab: boolean; mail: "configured" | "off" | "error" }

export function Diagnostics({ report, refresh }: { report?: Capacity; refresh: () => Promise<void> }) {
  const { t } = useLanguage()
  const [result, setResult] = useState<Checks>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function check() {
    setBusy(true)
    setResult(undefined)
    setFailed(false)
    try {
      const [checks] = await Promise.all([api.get<Checks>("/instance/diagnostics"), refresh()])
      setResult(checks)
    }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return <section className="space-y-3 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-7">
    <div className="flex flex-wrap justify-between gap-3">
      <h2 className="font-semibold">{t("instance.diagnostics")}</h2>
      <button className="text-blue-600 dark:text-blue-400" onClick={check} disabled={busy}>
        {busy ? t("common.loading") : t("instance.runCheck")}
      </button>
    </div>
    <p>{t("instance.checkHint")}</p>
    {report && <StorageDiagnostics report={report}/>}
    {failed && <p role="alert" className="text-red-500">{t("instance.checkFailed")}</p>}
    {result && <dl aria-live="polite">
      {([
        ["PostgreSQL", result.database], [t("instance.storageCheck"), result.uploads],
        [t("instance.collabCheck"), result.collab], ["SMTP", result.mail],
      ] as const).map(([label, state]) => <div key={label} className="flex flex-wrap justify-between gap-2 border-t border-gray-200 py-2 dark:border-gray-700">
        <dt>{label}</dt>
        <dd className={state === "off" ? "text-gray-500" : !state || state === "error" ? "text-red-500" : "text-green-700 dark:text-green-400"}>
          {state === "off" ? t("instance.noMail") : state === "configured" ? t("instance.mail")
            : state === true ? t("instance.ok") : t("instance.failed")}
        </dd>
      </div>)}
    </dl>}
  </section>
}
