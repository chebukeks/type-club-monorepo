import { AlertTriangle, ArrowUpRight, HardDrive } from "lucide-react"
import { Link } from "react-router-dom"
import { useLanguage } from "../context/LanguageContext"
import type { Totals } from "./InstanceOverview"

export const sources = {
  auto: ["instance.capacityAuto", "instance.capacityAutoHint"],
  filesystem: ["instance.capacityFs", "instance.capacityFsHint"],
  quota: ["instance.capacityQuota", "instance.capacityQuotaHint"],
  hidden: ["instance.capacityHidden", "instance.capacityHiddenHint"],
} as const

const reasons = {
  local: "instance.reasonLocal", wsl: "instance.reasonWsl", virtual: "instance.reasonVirtual",
  remote: "instance.reasonRemote", layered: "instance.reasonLayered", unknown: "instance.reasonUnknown",
  unavailable: "instance.reasonUnavailable", disabled: "instance.reasonDisabled",
} as const

type Level = "ok" | "warning" | "critical"
export type Capacity = {
  mode: keyof typeof sources
  warning: number
  critical: number
  reason: keyof typeof reasons
  filesystem?: string
  disk?: { total: number; used: number; available: number }
  remaining?: number
  quota_level?: Level | "exhausted"
  disk_level?: Level
  disk_smaller?: boolean
}

export function formatSize(bytes: number, language: string) {
  const units = language === "ru" ? ["Б", "КиБ", "МиБ", "ГиБ", "ТиБ", "ПиБ"] : ["B", "KiB", "MiB", "GiB", "TiB", "PiB"]
  let i = 0
  while (bytes >= 1023.95 && i < units.length - 1) { bytes /= 1024; i++ }
  return bytes.toLocaleString(language, { maximumFractionDigits: bytes < 10 ? 2 : 1 }) + " " + units[i]
}

export function StorageDiagnostics({ report }: { report: Capacity }) {
  const { t } = useLanguage()
  return <div className="space-y-2 border-t border-gray-200 pt-3 text-sm dark:border-gray-700">
    <strong>{t("instance.sourceTitle")} · {t(sources[report.mode][0])}</strong>
    <p>{t("instance.sourceImages")}</p>
    {report.reason !== "disabled" && <p>{t("instance.sourceProbe")} {report.filesystem && "(" + report.filesystem + ")"}</p>}
    <p>{t(reasons[report.reason])}</p>
    {report.mode === "filesystem" && <p className="text-amber-800 dark:text-amber-300">{t("instance.capacityFsHint")}</p>}
  </div>
}

function StorageAlerts({ report }: { report: Capacity }) {
  const { t } = useLanguage()
  const alerts: [string, boolean][] = []
  const { quota_level, disk_level, disk_smaller, critical, warning } = report
  if (quota_level === "exhausted") alerts.push([t("instance.quotaFull"), true])
  else if (quota_level && quota_level !== "ok") {
    const severe = quota_level === "critical"
    alerts.push([t(severe ? "instance.quotaCritical" : "instance.quotaWarning", { percent: severe ? critical : warning }), severe])
  }
  if (disk_level && disk_level !== "ok") {
    const severe = disk_level === "critical"
    alerts.push([t(severe ? "instance.diskCritical" : "instance.diskWarning", { percent: severe ? critical : warning }), severe])
  }
  if (disk_smaller) alerts.push([t("instance.diskSmaller"), false])
  if (!alerts.length) return null
  return <ul role="alert" className="space-y-2">
    {alerts.map(([message, severe]) => <li key={message} className={"flex items-start gap-2 rounded-xl p-3 text-sm " +
      (severe ? "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200" : "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200")}>
      <AlertTriangle size={16} className="mt-0.5 shrink-0"/>{message}
    </li>)}
  </ul>
}

export function StorageSummary({ totals }: { totals: Totals }) {
  const { t, language } = useLanguage()
  const size = (n: number) => formatSize(n, language)
  const report = totals.capacity
  const quota = (totals.storage?.server_mb ?? 0) * 1048576
  const images = totals.images_bytes
  const hidden = report?.mode === "hidden"
  const disk = report?.disk
  const showDisk = disk && (!quota || report.mode === "filesystem")
  return <div className="space-y-3">
    {quota > 0 && !hidden && <div>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t("instance.quotaLabel")}</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <strong className="text-2xl font-semibold">{size(images)}</strong>
        <span className="text-gray-600 dark:text-gray-300">{t("instance.ofSize", { total: size(quota) })}</span>
      </p>
      <progress aria-label={t("instance.quotaLabel")} className="my-2 block h-2 w-full" max={quota} value={Math.min(quota, images)} />
      <p className="text-sm">{t("instance.quotaLeft", { amount: size(report?.remaining ?? Math.max(0, quota-images)) })}</p>
    </div>}
    {showDisk && <div>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t("instance.diskAvailable")}</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <strong className="text-2xl font-semibold">{size(disk.available)}</strong>
        <span className="text-gray-600 dark:text-gray-300">{t("instance.ofSize", { total: size(disk.total) })}</span>
      </p>
      <progress aria-label={t("instance.fsUsed")} className="my-2 block h-2 w-full" max={disk.total} value={disk.used} />
      <p className="text-sm text-gray-600 dark:text-gray-300">{t("instance.diskIncludes", { amount: size(disk.used) })}</p>
      {disk.total > disk.used + disk.available && <p className="text-xs">{t("instance.diskReserved", { amount: size(disk.total - disk.used - disk.available) })}</p>}
    </div>}
    {(!quota || hidden) && <div className={showDisk ? "flex flex-wrap justify-between gap-2 border-t pt-3" : ""}>
      <p className="text-sm text-gray-600 dark:text-gray-300">{t("instance.imageSize")}</p>
      <strong className={showDisk ? "font-semibold" : "mt-1 block text-2xl font-semibold"}>{size(images)}</strong>
      {!hidden && !showDisk && <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{t("instance.noImageQuota")}</p>}
    </div>}
    {report?.mode === "filesystem" && <p className="text-sm text-amber-800 dark:text-amber-300">{t("instance.capacityFsHint")}</p>}
    {report && !disk && report.mode === "filesystem" && <p className="text-sm">{t(reasons[report.reason])}</p>}
    {report && <StorageAlerts report={report}/>}
  </div>
}

export function StorageCard({ totals }: { totals: Totals }) {
  const { t } = useLanguage()
  return <section className="admin-surface flex min-w-0 flex-col gap-4 p-5 sm:p-6">
    <h2 className="flex items-center gap-2 text-base font-semibold"><HardDrive size={18}/>{t("instance.storage")}</h2>
    <StorageSummary totals={totals}/>
    <div className="mt-auto flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-blue-700 dark:text-blue-300">
      <Link className="inline-flex items-center gap-1" to="?tab=service#storage">{t("instance.storageSettings")}<ArrowUpRight size={16}/></Link>
      <Link className="inline-flex items-center gap-1" to="?tab=service#backups">{t("instance.backups")}<ArrowUpRight size={16}/></Link>
    </div>
  </section>
}
