import { useEffect, useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import { LockKeyhole, Mail, Users, Settings2 } from "lucide-react"
import { api, ApiError } from "../api"
import { useAuth } from "../context/AuthContext"
import { useInstance } from "../context/InstanceContext"
import { useLanguage } from "../context/LanguageContext"

const card = "space-y-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-5 sm:p-7"
const input = "mt-1.5 w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-transparent px-3 py-2.5"
const button = "rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
const adminPath = "/settings/instance/manage"

function Identity() {
  const { t } = useLanguage()
  return <>
    <label className="block">{t("instance.username")}
      <input className={input} name="nickname" autoComplete="off" required pattern="[a-zA-Z0-9_\-]{2,30}" />
      <small>{t("instance.usernameHelp")}</small>
    </label>
    <label className="block">{t("instance.signInEmail")}
      <input className={input} name="email" type="email" maxLength={255} required autoComplete="off" />
    </label>
  </>
}

export function Setup() {
  const { t, language, setLanguage } = useLanguage()
  const { login } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { code, ...body } = Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string, string>
    if (body.password !== body.confirm_password) {
      setError(t("instance.mismatch"))
      return
    }
    setBusy(true)
    setError("")
    try {
      const result = await fetch("/api/instance/setup", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Setup-Token": code.trim() },
        body: JSON.stringify(body)
      })
      if (result.status === 403) return setError(t("instance.badCode"))
      if (result.status === 409) return location.reload()
      if (!result.ok) return setError(t("instance.invalidOwner"))
      try { await login(body.email, body.password) }
      finally { location.replace(adminPath) }
    } catch {
      setError(t("instance.connectionError"))
    } finally { setBusy(false) }
  }
  return <main className="mx-auto max-w-xl p-5 text-sm">
    <div className="flex items-center justify-between py-5">
      <strong className="flex items-center gap-2 text-xl"><img src="/icons/icon_64x64.png" width="32" />Type Club</strong>
      <button onClick={() => setLanguage(language === "ru" ? "en" : "ru")}>{language === "ru" ? "English" : "Русский"}</button>
    </div>
    <form className={card} onSubmit={submit}>
      <h1 className="text-2xl font-semibold">{t("instance.setup")}</h1>
      <p>{t("instance.setupInfo")}</p>
      <label className="block">{t("instance.setupToken")}
        <input className={input} name="code" type="password" autoComplete="off" required minLength={32} />
      </label>
      <label className="block">{t("instance.name")}
        <input className={input} name="name" required maxLength={80} defaultValue="Type Club" />
      </label>
      <h2 className="pt-2 text-lg font-semibold">{t("instance.serverOwner")}</h2>
      <Identity />
      <label className="block">{t("instance.password")}
        <input type="password" name="password" required minLength={8} autoComplete="new-password" className={input} />
        <small>{t("instance.passwordHint")}</small>
      </label>
      <label className="block">{t("instance.repeatPassword")}
        <input type="password" name="confirm_password" required autoComplete="new-password" className={input} />
      </label>
      {error && <p role="alert" className="text-red-500">{error}</p>}
      <button className={button} disabled={busy}>{t("instance.create")}</button>
    </form>
  </main>
}

type Totals = { users: number; articles: number; projects: number; sessions: number; images_bytes: number }

type Member = { id: number; suspended: boolean; nickname: string; pending: boolean; email_verified: boolean; locally_approved: boolean }

export default function InstanceSettings() {
  const { t } = useLanguage()
  const config = useInstance()
  const { user } = useAuth()
  const [open, setOpen] = useState(config.registration_open)
  const [features, setFeatures] = useState({
    comments_open: config.comments_open, api_keys_enabled: config.api_keys_enabled, remote_images: config.remote_images
  })
  const [totals, setTotals] = useState<Totals>()
  const [members, setMembers] = useState<Member[]>([])
  const [link, setLink] = useState("")
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState("")
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const refresh = () => {
    setRevision(n => n + 1)
    return api.get<Totals>("/instance/overview").then(setTotals)
  }
  useEffect(() => {
    if (user?.instance_owner) void refresh().catch(() => setMessage(t("instance.usersError")))
  }, [user?.instance_owner])

  useEffect(() => {
    if (!user?.instance_owner) return
    let active = true
    const handle = window.setTimeout(() => {
      api.get<Member[]>("/instance/users?q=" + encodeURIComponent(query) + "&offset=" + offset)
        .then(rows => { if (active) setMembers(rows) })
        .catch(() => { if (active) setMessage(t("instance.usersError")) })
    }, 180)
    return () => { active = false; window.clearTimeout(handle) }
  }, [user?.instance_owner, query, offset, revision])

  async function changeAccess(member: Member) {
    if (!member.suspended && !window.confirm(t("instance.confirmSuspend", { name: member.nickname }))) return
    setBusy(true)
    setMessage("")
    try {
      await api.patch("/instance/users/" + member.id, { suspended: !member.suspended })
      await refresh()
    } catch { setMessage(t("instance.accessError")) }
    finally { setBusy(false) }
  }

  if (!user?.instance_owner) return <Link to="/settings">{t("instance.back")}</Link>

  async function invite(form?: HTMLFormElement, uid?: number) {
    setBusy(true)
    setMessage("")
    setLink("")
    try {
      const result = await api.post<{ token: string }>(uid ? "/instance/invitations/" + uid : "/instance/invitations",
        form ? Object.fromEntries(new FormData(form)) : undefined)
      setLink(location.origin + "/reset-password#activate=" + result.token)
      form?.reset()
      setQuery("")
      setOffset(0)
      await refresh()
    } catch (e) {
      setMessage(e instanceof ApiError && e.status === 409
        ? t("instance.conflict")
        : t("instance.inviteError"))
    } finally { setBusy(false) }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    try {
      await api.patch("/instance", { name: new FormData(event.currentTarget).get("name"), registration_open: open, ...features })
      location.reload()
    } catch {
      setMessage(t("instance.saveError"))
      setBusy(false)
    }
  }

  return <main className="mx-auto max-w-4xl space-y-5 px-4 py-8 text-sm">
    <Link to="/settings" className="text-blue-600">← {t("instance.settings")}</Link>
    <h1 className="text-3xl font-semibold">{config.name}</h1>
    <div className="flex flex-wrap gap-5">
      <span className="flex items-center gap-2"><LockKeyhole size={17} />{config.private ? t("instance.private") : t("instance.public")}</span>
      <span className="flex items-center gap-2"><Mail size={17} />{config.mail ? t("instance.mail") : t("instance.noMail")}</span>
    </div>
    {totals && <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {[
        [t("instance.accounts"), totals.users], [t("instance.articles"), totals.articles],
        [t("instance.projects"), totals.projects], [t("instance.sessions"), totals.sessions],
        [t("instance.imageSize"), (totals.images_bytes / 1e6).toFixed(1)]
      ].map(([label, total]) => <div key={label} className="rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
        <strong className="text-2xl">{total}</strong>
      </div>)}
    </div>}
    <details className={card}>
      <summary className="cursor-pointer font-semibold">{t("instance.help")}</summary>
      <p>{t("instance.helpInvite")}</p>
      <p>{t("instance.helpSuspend")}</p>
      {config.private && <p>{t("instance.helpRecovery")}</p>}
    </details>
    <div className="grid gap-5 md:grid-cols-2">
      <form className={card} onSubmit={save}>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Settings2 size={20} />{t("instance.access")}</h2>
        <label className="block">{t("instance.name")}
          <input className={input} name="name" required maxLength={80} defaultValue={config.name} />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={open} disabled={config.private || (!config.mail && !config.registration_open)}
            onChange={e => setOpen(e.target.checked)} />
          {t("instance.registration")}
        </label>
        <p>{config.private ? t("instance.privateHelp") :
          t("instance.publicHelp")}</p>
        {([
          ["comments_open", t("instance.comments")],
          ["api_keys_enabled", t("instance.apiKeys")],
          ["remote_images", t("instance.images")]
        ] as const).map(([field, label]) => <label key={field} className="flex items-center gap-2">
          <input type="checkbox" checked={features[field]} onChange={event => setFeatures({
            ...features, [field]: event.target.checked
          })} />{label}
        </label>)}
        <p className="text-xs">{t("instance.keysHelp")}</p>
        <button className={button} disabled={busy}>{t("instance.save")}</button>
      </form>
      <form className={card} onSubmit={e => { e.preventDefault(); void invite(e.currentTarget) }}>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Users size={20} />{t("instance.invite")}</h2>
        <Identity />
        <button className={button} disabled={busy}>{t("instance.createLink")}</button>
      </form>
    </div>
    {message && <p role="alert" className="text-red-500">{message}</p>}
    {link && <section className={card}>
      <p>{t("instance.linkHelp")}</p>
      <input className={input} readOnly value={link} onFocus={e => e.target.select()} />
      <button onClick={() => setLink("")}>{t("instance.hide")}</button>
    </section>}
    <section className={card}>
      <h2 className="text-lg font-semibold">{t("instance.accounts")}</h2>
      <input type="search" className={input} placeholder={t("instance.search")}
        maxLength={80} value={query} onChange={e => { setOffset(0); setQuery(e.target.value) }} />
      {!members.length && <p>{t("instance.empty")}</p>}
      {members.map(m => <div key={m.id} className="flex flex-wrap items-center justify-between gap-2">
        <strong>@{m.nickname} <small className="font-normal text-gray-500">#{m.id}</small></strong>
        {m.suspended ? t("instance.suspended") : m.pending ? <button className="text-blue-500" disabled={busy} onClick={() => invite(undefined, m.id)}>
          {t("instance.renew")}
        </button> : m.id === user.id ? t("instance.owner") : m.email_verified || m.locally_approved
          ? t("instance.active") : t("instance.pending")}
        {m.id !== user.id && <button className="text-blue-500" disabled={busy} onClick={() => changeAccess(m)}>
          {m.suspended ? t("instance.restore") : t("instance.suspend")}
        </button>}
      </div>)}
      <div className="flex justify-between">
        {offset > 0 && <button onClick={() => setOffset(offset - 50)}>← {t("instance.previous")}</button>}
        {members.length === 50 && <button onClick={() => setOffset(offset + 50)}>{t("instance.next")} →</button>}
      </div>
    </section>
  </main>
}
