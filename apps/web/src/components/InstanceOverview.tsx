import { Activity, Eye, FileText, Folders, LogIn, MessageSquare, Monitor, Users } from "lucide-react"
import { StorageCard, type Capacity } from "./StorageReport"
import { useLanguage } from "../context/LanguageContext"

type VisibilityCounts = { public_articles: number; link_articles: number; listed_projects: number }
export type Totals = VisibilityCounts & {
  capacity?: Capacity
  storage: { image_mb: number; article_mb: number; user_mb: number; server_mb: number }
  backup_schedule: string | null; session_minutes: number; allowed_domains: string[]; signed_in: number; new_articles: number; new_comments: number; views: number
  users: number; articles: number; projects: number; sessions: number; images_bytes: number }

export function InstanceOverview({ totals }: { totals: Totals }) {
  const { t, language } = useLanguage()
  const format = (n: number) => n.toLocaleString(language, { maximumFractionDigits: 1 })
  return <>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-2 lg:grid-cols-4">
      {([
        ["instance.accounts", totals.users, Users, "bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300"],
        ["instance.articles", totals.articles, FileText, "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"],
        ["instance.projects", totals.projects, Folders, "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300"],
        ["instance.sessions", totals.sessions, Monitor, "bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300"],
      ] as const).map(([label, total, Icon, tone]) =>
        <div key={label} className="admin-surface p-4 sm:p-5">
          <dt className="flex items-center justify-between gap-1 font-medium text-gray-600 dark:text-gray-300">
            {t(label)}<span className={"rounded-xl p-2 " + tone}><Icon size={18}/></span>
          </dt>
          <dd className="mt-2 text-3xl font-semibold tabular-nums">{format(total)}</dd>
        </div>)}
    </dl>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="admin-surface p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-base font-semibold"><Activity size={18}/>{t("instance.week")}</h2>
        <dl className="mt-3 divide-y divide-gray-100 dark:divide-gray-800">
          {([
            ["instance.signedIn", totals.signed_in, LogIn], ["instance.created", totals.new_articles, FileText],
            ["instance.discussion", totals.new_comments, MessageSquare], ["instance.reads", totals.views, Eye],
          ] as const).map(([label, count, Icon]) => <div key={label} className="flex justify-between gap-3 py-2.5 last:pb-0">
            <dt className="flex items-center gap-3 text-gray-600 dark:text-gray-300"><Icon size={16} className="text-gray-400"/>{t(label)}</dt>
            <dd className="font-semibold tabular-nums">{format(count)}</dd>
          </div>)}
        </dl>
      </section>
      <StorageCard totals={totals}/>
    </div>
  </>
}
