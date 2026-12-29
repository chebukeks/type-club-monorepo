import { useState, type FormEvent } from "react"
import { api } from "../api"
import { useInstance } from "../context/InstanceContext"
import { useLanguage } from "../context/LanguageContext"

export function Branding() {
  const { t } = useLanguage()
  const config = useInstance()
  const [logo, setLogo] = useState<string | null>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const preview = logo === undefined ? config.logo : logo
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    try {
      await api.patch("/instance/branding", {
        welcome: new FormData(e.currentTarget).get("welcome"), logo: logo?.split(",")[1] ?? logo,
      })
      location.reload()
    } catch { setBusy(false); setError(true) }
  }
  return <section className="rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-7">
    <h2 className="text-base font-semibold">{t("instance.appearance")}</h2>
    <form className="mt-4 space-y-4" onSubmit={save}>
      <p>{t("instance.publicWelcome")}</p>
      <label className="block">{t("instance.welcome")}
        <textarea className="mt-2 block w-full rounded-lg border p-3" name="welcome" rows={3} maxLength={500} defaultValue={config.welcome} />
      </label>
      <label className="block">{t("instance.logo")}
        <input type="file" className="mt-2 block w-full" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (!file) return
          if (file.size > 1048576) { setError(true); return }
          const reader = new FileReader()
          setError(false)
          setBusy(true)
          reader.onload = () => setLogo(String(reader.result))
          reader.onerror = () => setError(true)
          reader.onloadend = () => setBusy(false)
          reader.readAsDataURL(file)
        }} />
      </label>
      {preview && <div className="flex flex-wrap items-center gap-4">
        <img alt="" className="max-h-24 max-w-full" src={preview} />
        <button type="button" className="text-red-500" onClick={() => { setLogo(null); setError(false) }}>{t("instance.removeLogo")}</button>
      </div>}
      {error && <p role="alert" className="text-red-500">{t("instance.brandError")}</p>}
      <button disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-white">{t("instance.saveBrand")}</button>
    </form>
  </section>
}
