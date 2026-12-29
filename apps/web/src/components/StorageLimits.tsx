import { useState, type FormEvent } from "react"
import { sources, StorageSummary, type Capacity } from "./StorageReport"
import { HardDrive } from "lucide-react"
import { api } from "../api"
import { useLanguage } from "../context/LanguageContext"
import type { Totals } from "./InstanceOverview"

export function StorageLimits({ totals }: { totals: Totals }) {
  const { t } = useLanguage()
  const [mode, setMode] = useState<Capacity["mode"]>(totals.capacity?.mode ?? "auto")
  const [warning, setWarning] = useState(String(totals.capacity?.warning ?? 15))
  const [critical, setCritical] = useState(String(totals.capacity?.critical ?? 5))
  const invalid = Number(critical) >= Number(warning)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true)
    try {
      await api.patch("/instance/storage", {
        ...Object.fromEntries([...data].map(([key, value]) => [key, Number(value)])),
        storage_mode: mode, storage_warning: Number(warning), storage_critical: Number(critical),
      })
      location.reload()
    } catch { setFailed(true); setBusy(false) }
  }
  if (!totals.storage) return null
  return <form id="storage" className="scroll-mt-24 admin-surface space-y-4 p-5 sm:p-7" onSubmit={save}>
    <h2 className="flex items-center gap-2 text-base font-semibold"><HardDrive size={18}/>{t("instance.limitTitle")}</h2>
    <StorageSummary totals={totals}/>
    <div className="space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700">
      <label className="block font-medium">{t("instance.sourceTitle")}
        <select className="mt-1.5 block w-full min-w-0 rounded-lg border border-gray-300 bg-transparent px-3 py-2.5 dark:border-gray-700"
          value={mode} onChange={e => setMode(e.target.value as Capacity["mode"])}>
          {Object.entries(sources).map(([id, [label]]) => <option value={id} key={id}>{t(label)}</option>)}
        </select>
      </label>
      <p className={mode === "filesystem" ? "text-sm text-amber-800 dark:text-amber-300" : "text-sm text-gray-600 dark:text-gray-300"}>{t(sources[mode][1])}</p>
    </div>
    <fieldset className="space-y-3">
      <legend className="font-medium">{t("instance.thresholds")}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>{t("instance.warningAt")}
          <input className="mt-1.5 w-full rounded-lg border border-gray-300 bg-transparent px-3 py-2 dark:border-gray-700" name="storage_warning"
            type="number" min={2} max={100} required value={warning} onChange={e => setWarning(e.target.value)}/>
        </label>
        <label>{t("instance.criticalAt")}
          <input className="mt-1.5 w-full rounded-lg border border-gray-300 bg-transparent px-3 py-2 dark:border-gray-700" name="storage_critical"
            type="number" min={1} max={99} required value={critical} onChange={e => setCritical(e.target.value)}/>
        </label>
      </div>
      {invalid && <p role="alert" className="text-sm text-red-600 dark:text-red-300">{t("instance.thresholdError")}</p>}
    </fieldset>
    <p className="border-t border-gray-200 pt-4 dark:border-gray-700">{t("instance.limitHelp")}</p>
    <div className="grid gap-4 sm:grid-cols-2">
      {([
        ["image_mb", t("instance.perImage"), 1, 10],
        ["article_mb", t("instance.perArticle"), 1, 1000000],
        ["user_mb", t("instance.perUser"), 0, 1000000],
        ["server_mb", t("instance.perServer"), 0, 100000000],
      ] as const).map(([field, label, min, max]) =>
        <label key={field} className="font-medium">{label}
          <input type="number" name={field} required min={min} max={max} defaultValue={totals.storage[field]}
            className="mt-1.5 block w-full rounded-lg border border-gray-300 bg-transparent px-3 py-2.5 dark:border-gray-700"/>
        </label>)}
    </div>

    {failed && <p role="alert" className="text-red-500">{t("instance.saveError")}</p>}
    <button className="rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white" disabled={busy || invalid}>{t("instance.save")}</button>
  </form>
}
