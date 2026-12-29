import { useEffect, useRef, useState, type FormEvent } from "react"
import { MemberImport } from "../components/MemberImport"
import { StorageLimits } from "../components/StorageLimits"
import { Connectors, IdentityLink, type Provider } from "../components/Identity"
import { ReviewQueue } from "../components/Reviews"
import { Backups } from "../components/Backups"
import { Diagnostics } from "../components/Diagnostics"
import { Branding } from "../components/Branding"
import { ModerationLog } from "../components/ModerationLog"
import { MailSettings } from "../components/MailSettings"
import { InstanceOverview, type Totals } from "../components/InstanceOverview"
import "./Instance.css"
import { Link, useSearchParams } from "react-router-dom"
import { ArrowUpRight, BookOpen, ChevronDown, Globe, LayoutDashboard, LockKeyhole, Mail, Paintbrush,
  Search, Server, Settings2, ShieldCheck, UserPlus, Users } from "lucide-react"
import { api, ApiError, canModerate } from "../api"
import { useAuth } from "../context/AuthContext"
import { useInstance } from "../context/InstanceContext"
import { useLanguage } from "../context/LanguageContext"

const card = "space-y-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-5 sm:p-7"
const input = "mt-1.5 w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-transparent px-3 py-2.5"
const button = "rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
const adminPath = "/settings/instance/manage"

function PolicySwitch({ label, hint, checked, disabled, onChange }: {
  label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void
}) {
  return <label className="flex items-start justify-between gap-5 py-4">
    <span>
      <span className="block font-semibold">{label}</span>
      <span className="mt-1 block text-xs leading-relaxed text-gray-600 dark:text-gray-400">{hint}</span>
    </span>
    <input type="checkbox" role="switch" aria-label={label} className="admin-switch" checked={checked}
      disabled={disabled} onChange={e => onChange(e.target.checked)} />
  </label>
}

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
      <p>{t("instance.firstAdmin")}</p>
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

type Member = { identities?: Partial<Record<Provider,string>>; groups?: number[]; trusted_author?: boolean; invite_until?: string; email?: string; id: number; owner: boolean; role: string; suspended: boolean; nickname: string; pending: boolean; email_verified: boolean; locally_approved: boolean }

export default function InstanceSettings() {
  const { t } = useLanguage()
  const config = useInstance()
  const { user } = useAuth()
  const staff = config.administration && canModerate(user)
  const admin = user?.instance_owner
  const [params, setParams] = useSearchParams()
  const pages = [
    ["overview", t("instance.overview"), LayoutDashboard],
    ["members", t("instance.people"), Users],
    ["access", t("instance.access"), LockKeyhole],
    ["branding", t("instance.brandTab"), Paintbrush],
    ["mail", t("instance.mailTab"), Mail],
    ["service", t("instance.serviceTab"), Server],
    ["help", t("instance.guide"), BookOpen],
  ] as const
  const selected = admin ? pages.find(([id]) => id === params.get("tab")) ?? pages[0] : pages[1]
  const [tab, title, TabIcon] = selected
  const inviting = params.get("invite") === "1"
  const [sessionNotice, setSessionNotice] = useState("")
  const [review, setReview] = useState(false)
  const [openError, setOpenError] = useState("")
  const [open, setOpen] = useState(config.registration_open)
  const [features, setFeatures] = useState({
    publication_policy: config.publication_policy ?? "all",
    guest_editing: !config.private && (config.guest_editing ?? true),
    exports_enabled: config.exports_enabled ?? true,
    view_tracking: config.view_tracking ?? true,
    search_indexing: config.search_indexing ?? false,
    comments_open: config.comments_open, api_keys_enabled: config.api_keys_enabled, remote_images: config.remote_images
  })
  const [totals, setTotals] = useState<Totals>()
  const [loadingMembers, setLoadingMembers] = useState(true)
  const [members, setMembers] = useState<Member[]>([])
  const [link, setLink] = useState<{ url: string; resetFor?: string }>()
  const linkInput = useRef<HTMLInputElement>(null)
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle")
  useEffect(() => {
    setCopyState("idle")
    if (!link) return
    linkInput.current?.focus()
    if (link.resetFor) {
      const timeout = window.setTimeout(() => setLink(undefined), 15 * 60 * 1000)
      return () => window.clearTimeout(timeout)
    }
  }, [link])
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState("")
  const [invitations, setInvitations] = useState(false)
  const [revision, setRevision] = useState(0)
  const [groups, setGroups] = useState<{id:number; name:string}[]>([])
  const [group, setGroup] = useState(0)
  useEffect(() => {
    if (admin && tab === "members") api.get<typeof groups>("/instance/groups").then(setGroups)
      .catch(() => setMessage(t("instance.usersError")))
  }, [admin, tab, revision])
  const [offset, setOffset] = useState(0)
  const refresh = () => {
    setRevision(n => n + 1)
    if (!admin) return Promise.resolve()
    return api.get<Totals>("/instance/overview").then(setTotals)
  }
  useEffect(() => {
    if (user?.instance_owner) void refresh().catch(() => setMessage(t("instance.usersError")))
  }, [user?.instance_owner])

  useEffect(() => {
    if (!staff || tab !== "members") return
    let active = true
    setLoadingMembers(true)
    const handle = window.setTimeout(() => {
      api.get<Member[]>("/instance/users?group=" + group + "&invitations=" + invitations + "&q=" + encodeURIComponent(query) + "&offset=" + offset)
        .then(rows => { if (active) setMembers(rows) })
        .catch(() => { if (active) setMessage(t("instance.usersError")) })
        .finally(() => { if (active) setLoadingMembers(false) })
    }, query ? 180 : 0)
    return () => { active = false; window.clearTimeout(handle) }
  }, [staff, admin, tab, query, offset, revision, invitations, group])

  useEffect(() => {
    setSessionNotice("")
    setReview(false)
    setOpenError("")
    setLink(undefined)
    setMessage("")
    window.scrollTo(0, 0)
  }, [tab])

  useEffect(() => {
    if (tab !== "service" || !totals || !["#storage", "#backups"].includes(location.hash)) return
    const frame = requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView())
    return () => cancelAnimationFrame(frame)
  }, [tab, !!totals])

  async function manageGroup(action: () => Promise<unknown>) {
    setBusy(true)
    setMessage("")
    try {
      await action()
      await refresh()
    } catch { setMessage(t("instance.groupError")) }
    finally { setBusy(false) }
  }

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

  async function endSessions(member: Member) {
    if (!window.confirm(t("instance.logoutConfirm", { name: member.nickname }))) return
    setBusy(true)
    setMessage("")
    try {
      await api.delete("/instance/users/" + member.id + "/sessions")
      await refresh()
      setSessionNotice(t("instance.logoutDone", { name: member.nickname }))
    } catch { setMessage(t("instance.accessError")) }
    finally { setBusy(false) }
  }

  async function changeTrust(member: Member) {
    if (!window.confirm(t(member.trusted_author ? "instance.confirmUntrust" : "instance.confirmTrust", { name: member.nickname }))) return
    setBusy(true)
    setMessage("")
    try {
      await api.patch("/instance/users/" + member.id + "/trust", { trusted: !member.trusted_author })
      setRevision(n => n + 1)
    } catch { setMessage(t("instance.accessError")) }
    finally { setBusy(false) }
  }

  async function changeRole(member: Member) {
    const promote = member.role !== "moderator"
    if (!window.confirm(t(promote ? "instance.confirmPromote" : "instance.confirmDemote", { name: member.nickname }))) return
    setBusy(true)
    setMessage("")
    try {
      await api.patch("/instance/users/" + member.id + "/role", { role: promote ? "moderator" : "user" })
      setRevision(n => n + 1)
    } catch { setMessage(t("instance.roleError")) }
    finally { setBusy(false) }
  }

  if (!staff) return <div className="p-10 text-center">{t("instance.noAccess")}</div>

  async function resetPassword(member: Member) {
    if (!window.confirm(t("instance.confirmReset", { name: member.nickname }))) return
    setBusy(true)
    setMessage("")
    setLink(undefined)
    try {
      const result = await api.post<{ token: string }>(`/instance/users/${member.id}/reset-password`, undefined)
      setLink({ url: location.origin + "/reset-password#reset=" + result.token, resetFor: member.nickname })
      setRevision(n => n + 1)
    } catch {
      setMessage(t("instance.resetError"))
    } finally { setBusy(false) }
  }

  async function copyLink() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link.url)
      setCopyState("copied")
    } catch {
      linkInput.current?.select()
      setCopyState("manual")
    }
  }

  async function revokeInvite(member: Member) {
    if (!window.confirm(t("instance.confirmRevoke", { name: member.nickname }))) return
    setBusy(true)
    setMessage("")
    setLink(undefined)
    try {
      await api.delete("/instance/invitations/" + member.id)
    } catch {
      setMessage(t("instance.revokeFailed"))
    } finally {
      setRevision(n => n + 1)
      setBusy(false)
    }
  }

  async function invite(form?: HTMLFormElement, uid?: number) {
    setBusy(true)
    setMessage("")
    setLink(undefined)
    try {
      const result = await api.post<{ token: string }>(uid ? "/instance/invitations/" + uid : "/instance/invitations",
        form ? Object.fromEntries(new FormData(form)) : undefined)
      setLink({ url: location.origin + "/reset-password#activate=" + result.token })
      form?.reset()
      if (form) setParams({ tab: "members" }, { replace: true })
      setQuery("")
      setOffset(0)
      await refresh()
    } catch (e) {
      setMessage(e instanceof ApiError && e.status === 403 ? t("instance.domainDenied") : e instanceof ApiError && e.status === 409
        ? t("instance.conflict")
        : t("instance.inviteError"))
    } finally { setBusy(false) }
  }

  async function changeVisibility(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!totals || busy) return
    const form = event.currentTarget
    const { public_articles, link_articles, listed_projects } = totals
    setBusy(true)
    setOpenError("")
    try {
      await api.post(config.private ? "/instance/open" : "/instance/close", {
        public_articles, link_articles, listed_projects,
        password: new FormData(form).get("password"),
        ...(config.private ? { confirm_public: true } : { confirm_private: true }),
      })
      location.reload()
    } catch (error) {
      form.reset()
      setOpenError(error instanceof ApiError && error.status === 409
        ? t("instance.openConflict") : config.private ? t("instance.openError") : t("instance.closeError"))
      setBusy(false)
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage("")
    setBusy(true)
    try {
      const data = new FormData(event.currentTarget)
      const allowed_domains = String(data.get("domains") ?? "").split(/[,;\s]+/).filter(Boolean)
      await api.patch("/instance", { name: data.get("name"), registration_open: open, ...features, allowed_domains, session_minutes: Number(data.get("minutes")) })
      location.reload()
    } catch (error) {
      setMessage(error instanceof ApiError && error.status === 422 ? t("instance.domainInvalid") : t("instance.saveError"))
      setBusy(false)
    }
  }

  const VisibilityIcon = config.private ? LockKeyhole : Globe
  const inviteAction = admin && (tab === "overview" || tab === "members") && (
    <Link className={button + " inline-flex items-center gap-2"}
      to={tab === "members" && inviting ? "?tab=members" : "?tab=members&invite=1"}>
      {tab === "members" && inviting ? t("common.cancel") : <><UserPlus size={17}/>{t("instance.inviteShort")}</>}
    </Link>
  )
  const panelTitle = admin ? t("instance.panel") : t("instance.moderation")

  return <div className="instance-panel mx-auto max-w-6xl px-4 py-6 text-sm sm:py-9">
    <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-blue-600 text-white"><ShieldCheck size={24}/></span>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{panelTitle}</h1>
          <p className="truncate text-gray-500 dark:text-gray-400">{config.name}</p>
        </div>
      </div>
      {admin && <div className="flex flex-wrap gap-2 text-xs font-medium">
        <Link to="?tab=access" className="admin-pill"><VisibilityIcon size={14}/>{config.private ? t("instance.private") : t("instance.public")}</Link>
        <Link to="?tab=mail" className="admin-pill"><Mail size={14}/>{config.mail ? t("instance.mail") : t("instance.noMail")}</Link>
      </div>}
    </header>
    <div className="grid items-start gap-5 md:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
      <nav aria-label={panelTitle} className="flex items-center gap-2 md:sticky md:top-20 md:block md:space-y-3">
        {admin && <>
          <label className="admin-surface relative flex min-w-0 flex-1 items-center md:hidden">
            <TabIcon size={18} className="pointer-events-none absolute left-4 text-blue-600"/>
            <select className="w-full appearance-none rounded-2xl bg-transparent px-11 py-3 font-semibold" aria-label={t("instance.navHelp")}
              value={tab} onChange={e => setParams({tab:e.target.value})}>
              {pages.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <ChevronDown size={16} className="pointer-events-none absolute right-4"/>
          </label>
          {inviteAction && <div className="md:hidden">{inviteAction}</div>}
          <div className="hidden space-y-1 md:block">
            {pages.map(([id, label, Icon]) => <Link key={id} to={"?tab=" + id} className="admin-nav" aria-current={id === tab ? "page" : undefined}>
              <Icon size={18}/>{label}
            </Link>)}
          </div>
        </>}
        <div className={(admin ? "hidden md:block " : "") + "space-y-1 md:border-t md:border-gray-200 md:pt-3 dark:md:border-gray-800"}>
          <Link className="admin-nav" to="/articles"><ArrowUpRight size={18}/>{t("instance.moderateArticles")}</Link>
          <Link className="admin-nav" to="/settings"><Settings2 size={18}/>{t("instance.settings")}</Link>
        </div>
      </nav>
      <div className="min-w-0 space-y-4">
        <div className={(admin ? "hidden md:flex" : "flex") + " flex-wrap items-center justify-between gap-3"}>
          <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
          {inviteAction}
        </div>
        {message && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-700 dark:bg-red-950 dark:text-red-200">{message}</p>}
        {admin && tab === "overview" && <>
          {totals ? <InstanceOverview totals={totals}/> : !message && <p role="status">{t("common.loading")}</p>}
          <ModerationLog revision={revision}/>
        </>}
        {admin && tab === "access" && totals && <>
          <form className={card} onSubmit={save}>
            <h2 className="text-base font-semibold">{t("instance.features")}</h2>
            <label className="block">{t("instance.name")}
              <input className={input} name="name" required maxLength={80} defaultValue={config.name} />
            </label>
            {config.private ? (
              <div className="space-y-1 rounded-xl bg-blue-50 p-4 dark:bg-blue-950">
                <strong className="flex items-center gap-2"><LockKeyhole size={16} />{t("instance.inviteOnly")}</strong>
                <p>{t("instance.inviteOnlyHelp")}</p>
              </div>
            ) : (
              <PolicySwitch label={t("instance.registration")} hint={t("instance.publicHelp")} checked={open}
                disabled={!config.mail && !config.registration_open} onChange={setOpen} />
            )}
            {config.private && <p>{t("instance.privateHelp")}</p>}
            <label className="block font-semibold">{t("instance.sessionCap")}
              <input className={input + " font-normal"} name="minutes" type="number" min={0} max={525600} required defaultValue={totals.session_minutes} />
              <span className="mt-2 block text-xs font-normal text-gray-500 dark:text-gray-400">{t("instance.sessionHint")}</span>
            </label>
            <label className="block font-semibold">{t("instance.domains")}
              <input className={input + " font-normal"} name="domains" placeholder="example.com" autoCapitalize="none"
                defaultValue={totals.allowed_domains?.join(", ")} />
              <span className="mt-2 block text-xs font-normal text-gray-500 dark:text-gray-400">{t("instance.domainHelp")}</span>
            </label>
            <label className="block font-semibold">{t("instance.publicationRule")}
              <select className={input + " font-normal"} value={features.publication_policy}
                onChange={e => setFeatures({ ...features, publication_policy: e.target.value as typeof features.publication_policy })}>
                <option value="all">{t("instance.publishAll")}</option>
                <option value="review">{t("instance.reviewMode")}</option>
                <option value="trusted">{t("instance.publishTrusted")}</option>
                <option value="links">{t("instance.publishLinks")}</option>
                <option value="private">{t("instance.publishNone")}</option>
              </select>
              <span className="mt-2 block text-xs font-normal text-gray-500 dark:text-gray-400">{t("instance.publicationHelp")}</span>
            </label>
            {features.publication_policy === "review" && <p>{t("instance.reviewHelp")}</p>}
            <div className="divide-y divide-gray-200 border-y border-gray-200 dark:divide-gray-700 dark:border-gray-700">
              <PolicySwitch label={t("instance.indexing")} hint={config.private ? t("instance.indexPrivate") : t("instance.indexHint")}
                checked={features.search_indexing} disabled={config.private}
                onChange={value => setFeatures({ ...features, search_indexing: value })} />
              {([
                ["guest_editing", t("instance.guestEditing"), config.private ? t("instance.guestsPrivate") : t("instance.guestHint")],
                ["view_tracking", t("instance.trackViews"), t("instance.viewHint")],
                ["comments_open", t("instance.comments"), t("instance.commentHint")],
                ["api_keys_enabled", t("instance.apiKeys"), t("instance.keysHelp")],
                ["exports_enabled", t("instance.exports"), t("instance.exportHelp")],
                ["remote_images", t("instance.images"), t("instance.imageHint")],
              ] as const).map(([field, label, hint]) => <PolicySwitch key={field} label={label} hint={hint}
                checked={features[field]} disabled={field === "guest_editing" && config.private}
                onChange={value => setFeatures({ ...features, [field]: value })} />)}
            </div>
            <button className={button} disabled={busy}>{t("instance.save")}</button>
          </form>
          <Connectors/>
        {totals && <section className={card}>
          <h2 className="text-lg font-semibold">{t("instance.visibility")}</h2>
          <p>{config.private ? t("instance.visibilityPrivate") : t("instance.visibilityPublic")}</p>
          <dl className="grid gap-3 sm:grid-cols-3">
            {([
              ["instance.visibleArticles", totals.public_articles],
              ["instance.linkArticles", totals.link_articles],
              ["instance.listedProjects", totals.listed_projects],
            ] as const).map(([label, count]) => <div key={label} className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 dark:bg-gray-800 p-3">
              <dt>{t(label)}</dt><dd className="text-lg font-semibold">{count}</dd>
            </div>)}
          </dl>
          {review ? <form onSubmit={changeVisibility} className="space-y-4 border-t border-gray-200 dark:border-gray-700 pt-4">
            <p className="rounded-lg bg-amber-50 p-4 text-amber-950 dark:bg-amber-950 dark:text-amber-100">{config.private ? t("instance.openWarning") : t("instance.closeWarning")}</p>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" required />
              {config.private ? t("instance.openAgree") : t("instance.closeAgree")}
            </label>
            <label className="block max-w-sm">{t("instance.openPassword")}
              <input className={input} type="password" autoComplete="current-password" name="password" required />
            </label>
            {openError && <p role="alert" className="text-red-500">{openError}</p>}
            <div className="flex flex-wrap gap-4">
              <button type="submit" className="rounded-lg bg-red-700 px-4 py-2.5 font-semibold text-white hover:bg-red-800 disabled:opacity-50" disabled={busy}>
                {config.private ? t("instance.openAction") : t("instance.closeAction")}
              </button>
              <button type="button" disabled={busy} onClick={() => setReview(false)}>{t("common.cancel")}</button>
            </div>
          </form> : <button className="font-semibold text-blue-600 dark:text-blue-400" disabled={busy}
            onClick={() => { setOpenError(""); setReview(true) }}>{config.private ? t("instance.openReview") : t("instance.closeReview")} →</button>}
        </section>}
        </>}
        {admin && tab === "help" && (
          <section className={card + " leading-relaxed [&>p]:border-t [&>p]:border-gray-100 [&>p]:pt-4 dark:[&>p]:border-gray-800"}>
            <h2 className="text-lg font-semibold">{t("instance.help")}</h2>
            <p>{t("instance.navGuide")}</p>
            <p>{t("instance.enterpriseHelp")}</p>
            <p>{t("instance.reviewHelp")}</p>
            <p>{t("instance.publicationHelp")}</p>
            <p>{t("instance.domainHelp")}</p>
            <p>{t("instance.discoveryHelp")}</p>
            <p>{t("instance.roleHelp")}</p>
            <p>{t("instance.helpInvite")}</p>
            <p>{t("instance.helpPending")}</p>
            <p>{t("instance.helpDashboard")}</p>
            <p>{t("instance.capacityGuide")}</p>
            <p>{t("instance.limitHelp")}</p>
            <p>{t("instance.exportHelp")}</p>
            <p>{t("instance.sessionHint")}</p>
            <p>{t("instance.batchHelp")}</p>
            <p>{t("instance.serviceHelp")}</p>
            <p>{t("instance.scheduleHelp")}</p>
            <p>{t("instance.helpBackups")}</p>
            <p>{t("instance.helpReset")}</p>
            <p>{t("instance.helpSuspend")}</p>
            <p>{config.private ? t("instance.openHelp") : t("instance.closeHelp")}</p>
            {config.private && <p>{t("instance.helpRecovery")}</p>}
          </section>
        )}
        {admin && tab === "branding" && <Branding />}
        {admin && tab === "mail" && <MailSettings />}
        {admin && tab === "service" && <>
          {totals && <StorageLimits totals={totals} />}
          <Diagnostics report={totals?.capacity} refresh={refresh}/>
          {totals && <form className={card} onSubmit={async e => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const trash_days = Number(data.get("trash_days"))
            if (trash_days < (config.trash_days ?? 30) && !confirm(t("instance.trashWarning"))) return
            setBusy(true)
            try {
              await api.patch("/instance/service", {
                maintenance: data.has("maintenance"), announcement: data.get("announcement"),
                trash_days, backup_schedule: data.get("schedule") || "off"
              })
              location.reload()
            } catch { setMessage(t("instance.accessError")) }
            finally { setBusy(false) }
          }}>
            <h2 className="text-lg font-semibold">{t("instance.serviceTab")}</h2>
            <label className="block">{t("instance.announcement")}
              <textarea name="announcement" className={input} maxLength={500} defaultValue={config.announcement} />
            </label>
            <label className="flex items-center gap-2"><input name="maintenance" type="checkbox" defaultChecked={config.maintenance}/>{t("instance.maintenance")}</label>
            <p className="text-sm">{t("instance.serviceHelp")}</p>
            <label className="block">{t("instance.trashDays")}
              <input className={input} type="number" name="trash_days" min={1} max={365} defaultValue={config.trash_days ?? 30} required/>
            </label>
            {totals.backup_schedule && <label className="block">{t("instance.schedule")}
              <select name="schedule" className={input} defaultValue={totals.backup_schedule}>
                {(["off", "daily", "weekly"] as const).map(s => <option key={s} value={s}>{t(`instance.schedule_${s}`)}</option>)}
              </select>
              <span className="text-sm">{t("instance.scheduleHelp")}</span>
            </label>}
            <button className={button} disabled={busy}>{t("instance.save")}</button>
          </form>}
          <Backups />
        </>}
        {tab === "members" && <>
          {config.publication_policy === "review" && <ReviewQueue/>}
          {admin && <section className={card}>
            <label>{t("instance.groups")}
              <select className={input} disabled={busy} value={group} onChange={e => { setGroup(Number(e.target.value)); setOffset(0) }}>
                <option value={0}>{t("instance.allMembers")}</option>
                {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
            <details className="space-y-3">
              <summary className="cursor-pointer font-medium">{t("instance.groupTools")}</summary>
              <form className="flex flex-wrap gap-2" onSubmit={e => {
                e.preventDefault()
                const form = e.currentTarget
                void manageGroup(async () => {
                  const g = await api.post<{id:number}>("/instance/groups", {name:new FormData(form).get("name")})
                  setGroup(g.id)
                  setOffset(0)
                  form.reset()
                })
              }}>
                <input className={input} name="name" required maxLength={64} aria-label={t("instance.groupName")} placeholder={t("instance.groupName")} />
                <button className={button} disabled={busy}>{t("instance.newGroup")}</button>
                {!!group && <button type="button" className="text-red-600" disabled={busy} onClick={() => {
                  if (confirm(t("instance.deleteGroupConfirm"))) void manageGroup(async () => {
                    await api.delete("/instance/groups/" + group)
                    setGroup(0)
                    setOffset(0)
                  })
                }}>{t("instance.deleteGroup")}</button>}
              </form>
            </details>
            <MemberImport group={group} groupName={groups.find(g => g.id === group)?.name}
              busy={busy} setBusy={setBusy} onComplete={registered => {
                setQuery("")
                setOffset(0)
                setInvitations(!registered)
                setMessage("")
                setSessionNotice("")
                void refresh().catch(() => setMessage(t("instance.usersError")))
              }}/>
          </section>}
          {!admin && <p>{t("instance.staffHelp")}</p>}
          {admin && inviting && (
            <form className={card} onSubmit={e => { e.preventDefault(); void invite(e.currentTarget) }}>
              <h2 className="flex items-center gap-2 text-lg font-semibold"><Users size={20} />{t("instance.invite")}</h2>
              <div className="grid gap-3 sm:grid-cols-2"><Identity /></div>
              <button className={button} disabled={busy}>{t("instance.createLink")}</button>
            </form>
          )}
          {sessionNotice && <p role="status">{sessionNotice}</p>}
          {admin && link && <section className={card}>
            <p id="link-help">{link.resetFor ? t("instance.resetHelp", { name: link.resetFor }) : t("instance.linkHelp")}</p>
            <input ref={linkInput} aria-labelledby="link-help" className={input} readOnly value={link.url} onFocus={e => e.target.select()} />
            <div className="flex flex-wrap items-center gap-4">
              <button className={button} onClick={copyLink}>{copyState === "copied" ? t("common.copied") : t("publish.copyLink")}</button>
              <button onClick={() => setLink(undefined)}>{t("instance.hide")}</button>
              {copyState === "manual" && <span role="status">{t("instance.manualCopy")}</span>}
            </div>
          </section>}
          <section className={card}>
            <label className="relative flex items-center">
              <Search size={17} className="absolute left-3 text-gray-400"/>
              <input type="search" className="w-full rounded-xl border border-gray-200 bg-transparent py-3 pl-10 pr-3 dark:border-gray-700"
                aria-label={t("instance.search")} placeholder={t("instance.search")}
                maxLength={80} value={query} onChange={e => { setOffset(0); setQuery(e.target.value) }} />
            </label>
            {admin && <label className="flex items-center gap-2">
              <input type="checkbox" checked={invitations} onChange={e => { setInvitations(e.target.checked); setOffset(0) }} />
              {t("instance.onlyInvites")}
            </label>}
            {loadingMembers && !members.length && <p role="status">{t("common.loading")}</p>}
            {!loadingMembers && !members.length && <p>{t("instance.empty")}</p>}
            {members.map(m => {
              const live = m.invite_until && Date.parse(m.invite_until) > Date.now()
              const moderator = m.role === "moderator"
              const active = !m.pending && !m.suspended && (m.email_verified || m.locally_approved)
              return <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 dark:border-gray-700 pt-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-blue-50 text-base font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300">{m.nickname[0]?.toUpperCase()}</span>
                  <div className="min-w-0">
                  <strong>@{m.nickname} <small className="font-normal text-gray-500">#{m.id}</small></strong>
                  {admin && groups.length > 0 && <details className="my-1 text-sm">
                    <summary className="cursor-pointer text-blue-600 dark:text-blue-400">
                      {t("instance.groups")} · {groups.filter(g => m.groups?.includes(g.id)).map(g => g.name).join(", ") || "—"}
                    </summary>
                    {groups.map(g => <label key={g.id} className="flex gap-2 py-1">
                      <input type="checkbox" disabled={busy} checked={m.groups?.includes(g.id) ?? false}
                        onChange={e => void manageGroup(() => api.patch("/instance/groups/" + g.id + "/" + m.id + "?join=" + e.target.checked, {}))}/>
                      {g.name}
                    </label>)}
                  </details>}
                  {admin && m.invite_until && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{live
                    ? t("instance.inviteUntil", { date: new Date(m.invite_until).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) })
                    : t("instance.inviteExpired")}</p>}
                  {admin && !m.owner && !m.pending && config.providers?.map(kind =>
                    <IdentityLink key={kind} kind={kind} uid={m.id} value={m.identities?.[kind]} refresh={refresh}/>)}
                  {admin && m.email && <p className="text-sm text-gray-600 dark:text-gray-300">{m.email}</p>}
                  <p className="text-xs mt-1 text-gray-500 dark:text-gray-400">
                    {m.owner ? t("instance.owner") : moderator ? t("instance.moderator") : t("instance.member")} ·{" "}
                    {m.trusted_author && <>{t("instance.trusted")} · </>}
                    {m.suspended ? t("instance.suspended") : active ? t("instance.active") : t("instance.pending")}
                  </p>
                  </div>
                </div>
                <div className="admin-actions flex flex-wrap gap-2">
                  {admin && !m.owner && (active || m.trusted_author) && (config.publication_policy === "trusted" || m.trusted_author) &&
                    <button className="text-blue-500" disabled={busy} onClick={() => changeTrust(m)}>
                      {m.trusted_author ? t("instance.untrust") : t("instance.trust")}
                    </button>}
                  {admin && !m.owner && active && <button className="text-blue-500" disabled={busy}
                    onClick={() => resetPassword(m)}>{t("instance.resetPassword")}</button>}
                  {admin && !m.owner && active && <button className="text-blue-500" disabled={busy}
                    onClick={() => endSessions(m)}>{t("instance.logoutUser")}</button>}
                  {admin && live && <button className="text-red-500" disabled={busy}
                    onClick={() => revokeInvite(m)}>{t("instance.revokeInvite")}</button>}
                  {admin && m.pending && !m.suspended && <button className="text-blue-500" disabled={busy}
                    onClick={() => invite(undefined, m.id)}>{t("instance.renew")}</button>}
                  {admin && !m.owner && (active || moderator) && <button className="text-blue-500" disabled={busy}
                    onClick={() => changeRole(m)}>{moderator ? t("instance.demote") : t("instance.promote")}</button>}
                  {!m.owner && (admin || (!moderator && !m.suspended)) && <button
                    className={m.suspended ? "text-blue-500" : "text-red-500"} disabled={busy} onClick={() => changeAccess(m)}>
                    {m.suspended ? t("instance.restore") : t("instance.suspend")}
                  </button>}
                </div>
              </div>
            })}
            <div className="flex justify-between">
              {offset > 0 && <button onClick={() => setOffset(offset - 50)}>← {t("instance.previous")}</button>}
              {members.length === 50 && <button onClick={() => setOffset(offset + 50)}>{t("instance.next")} →</button>}
            </div>
          </section>
        </>}
        {admin && <div className="flex flex-wrap justify-between gap-3 py-2 md:hidden">
          <Link className="admin-nav" to="/articles"><ArrowUpRight size={16}/>{t("instance.moderateArticles")}</Link>
          <Link className="admin-nav" to="/settings"><Settings2 size={16}/>{t("instance.settings")}</Link>
        </div>}
      </div>
    </div>
  </div>
}
