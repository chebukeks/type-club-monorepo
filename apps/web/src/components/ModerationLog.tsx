import { useEffect, useState } from "react"
import { api } from "../api"
import { useLanguage } from "../context/LanguageContext"

const actions = {
  revoke_invite: "instance.inviteRevoked",
  register_member: "instance.logRegistration",
  provider: "instance.providerLog", identity: "instance.identityLog",
  approve: "instance.approved", decline: "instance.declined",
  service: "instance.serviceChanged", group_add: "instance.logGroup", group_delete: "instance.logRemoveGroup",
  join: "instance.logJoin", leave: "instance.logLeave",
  policy: "instance.logPolicy", storage: "instance.logStorage", branding: "instance.logBrand",
  mail_save: "instance.logMail", mail_off: "instance.logMailOff", logout: "instance.logoutUser",
  invite: "instance.logInvite", renew: "instance.logRenew", backup_create: "instance.logBackup",
  backup_download: "instance.logDownload", backup_delete: "instance.logDeleteCopy",
  trust: "instance.logTrust", untrust: "instance.logUntrust",
  close_server: "instance.logClose",
  open_server: "instance.logOpen",
  password_reset: "instance.logReset",
  promote: "instance.logPromote", demote: "instance.logDemote",
  suspend: "instance.logSuspend", restore: "instance.logRestore",
  block: "instance.logBlock", unblock: "instance.logUnblock", delete: "instance.logDelete"
} as const

type Event = {
  id: number
  actor: string | null
  target: string | null
  actor_id: number
  target_id: number
  article_id: number | null
  created_at: string
  action: keyof typeof actions
}

export function ModerationLog({ revision }: { revision: number }) {
  const { t, language } = useLanguage()
  const [rows, setRows] = useState<Event[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState<{ before?: number; revision?: number }>({})

  useEffect(() => {
    let current = true
    const before = query.revision === revision ? query.before : undefined
    setLoading(true)
    setFailed(false)
    api.get<{ items: Event[]; more: boolean }>("/instance/moderation-log" + (before ? "?before=" + before : ""))
      .then(result => {
        if (!current) return
        setRows(old => before ? [...old, ...result.items] : result.items)
        setMore(result.more)
      })
      .catch(() => { if (current) setFailed(true) })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [revision, query])

  return <section className="space-y-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-5 sm:p-7">
    <div className="flex flex-wrap justify-between gap-2">
      <h2 className="text-lg font-semibold">{t("instance.log")}</h2>
      <button className="text-blue-500" disabled={loading} onClick={() => setQuery({})}>{t("instance.logRefresh")}</button>
    </div>
    {failed && <p role="alert">{t("instance.logFailed")}</p>}
    {!failed && !loading && !rows.length && <p>{t("instance.logEmpty")}</p>}
    {rows.map(event => <div key={event.id} className="flex flex-wrap justify-between gap-2 border-t border-gray-200 dark:border-gray-700 pt-3">
      <div>
        <strong>{t(actions[event.action])} {event.article_id && "#" + event.article_id}</strong>
        <p className="break-all">{event.actor && "@" + event.actor} #{event.actor_id}{event.actor_id !== event.target_id && <> → {event.target && "@" + event.target} #{event.target_id}</>}</p>
      </div>
      <time className="text-gray-500 dark:text-gray-400" dateTime={event.created_at}>{new Date(event.created_at).toLocaleString(language)}</time>
    </div>)}
    {more && <button className="text-blue-500" disabled={loading}
      onClick={() => setQuery({ before: rows[rows.length - 1].id, revision })}>{t("instance.logMore")}</button>}
  </section>
}
