import { useEffect, useState, type FormEvent } from "react"
import { api } from "../api"
import { useLanguage } from "../context/LanguageContext"

export type Provider = "oidc" | "ldap"
type Profile = {kind:Provider; endpoint:string; client_id:string}
type Providers = {callback:string; available:boolean; items:Profile[]}
const field = "block w-full my-2 rounded-lg border border-gray-300 bg-transparent p-2 dark:border-gray-700"
const action = "rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50"

export function Connectors() {
  const { t } = useLanguage()
  const [config, setConfig] = useState<Providers>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.get<Providers>("/identity").then(setConfig).catch(() => setFailed(true))
  }, [])
  async function save(e: FormEvent<HTMLFormElement>, kind: Provider) {
    e.preventDefault()
    const values = Object.fromEntries(new FormData(e.currentTarget))
    if ((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "disable") {
      if (!confirm(t("instance.removeProvider"))) return
      values.endpoint = ""
    }
    setBusy(true)
    setFailed(false)
    try {
      await api.patch("/identity/provider/" + kind, values)
      location.reload()
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-900 sm:p-7">
    <h3 className="text-lg font-semibold">{t("instance.enterprise")}</h3>
    <p className="text-sm">{t("instance.enterpriseHelp")}</p>
    {config && (["oidc", "ldap"] as const).map(kind => {
      const current = config.items.find(p => p.kind === kind)
      return <details key={kind} className="border-t pt-3">
        <summary className="cursor-pointer font-semibold">{kind === "oidc" ? "OpenID Connect · SSO" : "LDAP · TLS"} {current && "✓"}</summary>
        <form className="mt-4 space-y-3 text-sm" onSubmit={e => save(e, kind)}>
          <label className="block">{kind === "oidc" ? "Issuer URL" : "LDAPS URL"}
            <input className={field} type="url" required name="endpoint" readOnly={!!current} defaultValue={current?.endpoint}
              placeholder={kind === "oidc" ? "https://id.example.com" : "ldaps://directory.example.com:636"}/>
          </label>
          {kind === "oidc" && <>
            <p className="break-all">Redirect URI · {config.callback}</p>
            <label className="block">Client ID<input className={field} name="client_id" required readOnly={!!current} defaultValue={current?.client_id}/></label>
            <label className="block">Client secret<input className={field} name="secret" type="password" autoComplete="new-password" required={!current}/></label>
            {!config.available && <p>{t("instance.keyNeeded")}</p>}
          </>}
          <label className="block">{t("instance.ownerPass")}<input className={field} name="password" type="password" autoComplete="current-password" required/></label>
          {(!current || kind === "oidc") && <button className={action} disabled={busy || (kind === "oidc" && !config.available)}>{t("instance.save")}</button>}
          {current && <button value="disable" className="ml-3 text-red-600" disabled={busy}>{t("instance.disableProvider")}</button>}
        </form>
      </details>
    })}
    {failed && <p role="alert">{t("instance.providerError")}</p>}
  </section>
}

export function IdentityLink({uid, kind, value, refresh}: {
  uid:number; kind:Provider; value?:string; refresh:()=>Promise<void>
}) {
  const { t } = useLanguage()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const values = Object.fromEntries(new FormData(form))
    if (!confirm(t("instance.confirmIdentity"))) return
    setBusy(true)
    setError(false)
    try {
      await api.patch("/identity/link/" + kind + "/" + uid, values)
      form.reset()
      await refresh()
      form.closest("details")?.removeAttribute("open")
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  return <details className="my-1 text-sm">
    <summary className="cursor-pointer">{kind === "ldap" ? "LDAP" : "SSO"} · {value || t("instance.linkAccount")}</summary>
    <form className="py-2" onSubmit={save}>
      <label>{kind === "ldap" ? "DN / UPN" : "OpenID Connect sub"}
        <input key={value} className={field} name="subject" required={!value} maxLength={512} defaultValue={value}/>
      </label>
      <label>{t("instance.ownerPass")}<input className={field} name="password" required type="password" autoComplete="current-password"/></label>
      <button className={action} disabled={busy}>{t("instance.save")}</button>
      {error && <p role="alert">{t("instance.providerError")}</p>}
    </form>
  </details>
}
