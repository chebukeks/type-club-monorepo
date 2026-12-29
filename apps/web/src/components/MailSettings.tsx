import { useEffect, useState, type FormEvent } from "react"
import { api, ApiError } from "../api"
import { useLanguage } from "../context/LanguageContext"

type Profile = {
  host: string
  port: number
  mode: "tls" | "starttls" | "relay"
  sender: string
  username: string
}
type State = { source: "environment" | "missing_key" | "server"; profile?: Profile }

const path = "/instance/mail"
const input = "mt-1 block w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-transparent px-3 py-2"

export function MailSettings() {
  const { t } = useLanguage()
  const [state, setState] = useState<State>()
  const [mode, setMode] = useState<Profile["mode"]>("starttls")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  useEffect(() => {
    api.get<State>(path).then(value => {
      setState(value)
      if (value.profile) setMode(value.profile.mode)
    }).catch(() => setMessage(t("instance.mailError")))
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") || "test"
    if (action === "disable" && !window.confirm(t("instance.mailConfirm"))) return
    setBusy(true)
    setMessage("")
    try {
      if (action === "disable") await api.delete(path)
      else await api.post(path + "/" + action, Object.fromEntries(new FormData(form)))
      if (action === "test") setMessage(t("instance.mailSent"))
      else location.reload()
    } catch (e) {
      setMessage(e instanceof ApiError && e.status === 409 ? t("instance.mailLocked") :
        e instanceof ApiError && e.status === 422 ? t("instance.mailInvalid") : t("instance.mailError"))
    } finally { setBusy(false) }
  }

  return <section className="space-y-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-5 sm:p-7">
    <h2 className="text-base font-semibold">{t("instance.mailTitle")}</h2>
    {state?.source === "environment" && <p>{t("instance.mailEnv")}</p>}
    {state?.source === "missing_key" && <p>{t("instance.mailKey")}</p>}
    {state?.source === "server" && <form onSubmit={submit} autoComplete="off">
      <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
        <label>{t("instance.mailHost")}<input className={input} name="host" required maxLength={253} defaultValue={state.profile?.host}/></label>
        <label>{t("instance.mailPort")}<input className={input} name="port" type="number" min={1} max={65535} required defaultValue={state.profile?.port ?? 587}/></label>
        <label>{t("instance.mailMode")}
          <select className={input} name="mode" value={mode} onChange={e => setMode(e.target.value as Profile["mode"])}>
            <option value="starttls">STARTTLS</option><option value="tls">TLS</option>
            <option value="relay">{t("instance.mailRelay")}</option>
          </select>
        </label>
        <label>{t("instance.mailFrom")}<input type="email" name="sender" required className={input} defaultValue={state.profile?.sender}/></label>
        {mode !== "relay" && <>
          <label>{t("instance.username")}<input name="username" className={input} defaultValue={state.profile?.username}/></label>
          <label>{t("instance.password")}<input type="password" autoComplete="new-password" className={input} name="password"
            placeholder={state.profile?.username ? t("instance.mailKeep") : ""}/></label>
        </>}
        <p className="sm:col-span-2">{t("instance.mailHint")}</p>
        <div className="flex flex-wrap gap-4 sm:col-span-2">
          <button value="test" className="text-blue-500">{t("instance.mailTest")}</button>
          <button value="save" className="rounded-lg bg-blue-600 px-4 py-2 text-white">{t("instance.mailSave")}</button>
          {state.profile && <button value="disable" formNoValidate className="text-red-500">{t("instance.mailDisable")}</button>}
        </div>
      </fieldset>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>
}
