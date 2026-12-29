import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { Navigate, useLocation } from "react-router-dom"
import { api, ApiError } from "../api"
import { useAuth } from "./AuthContext"
import { useLanguage } from "./LanguageContext"
import { Setup } from "../pages/Instance"

export type Instance = {
  providers?: ("oidc" | "ldap")[]
  exports_enabled?: boolean
  maintenance?: boolean
  announcement?: string
  trash_days?: number
  welcome?: string
  logo?: string | null
  administration: boolean
  name: string
  private: boolean
  registration_open: boolean
  guest_editing: boolean
  view_tracking: boolean
  publication_policy: "all" | "review" | "trusted" | "links" | "private"
  search_indexing: boolean
  comments_open: boolean
  api_keys_enabled: boolean
  remote_images: boolean
  mail: boolean
  setup_required: boolean
}

export function usePublicationRights() {
  const { publication_policy: policy } = useInstance()
  const { user } = useAuth()
  const publish = !policy || policy === "all" || (policy === "trusted" && !!(user?.trusted_author || user?.instance_owner))
  return { public: publish, link: publish || policy === "links" }
}

const legacy: Instance = { publication_policy: "all", guest_editing: true, view_tracking: true, search_indexing: true, administration: false, comments_open: true, api_keys_enabled: true, remote_images: true, name: "Type Club", private: false, registration_open: true, mail: true, setup_required: false }
const Context = createContext<Instance>(legacy)
export const useInstance = () => useContext(Context)

export function InstanceProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<Instance>()
  const [failed, setFailed] = useState(false)
  const { user, loading } = useAuth()
  const { t } = useLanguage()
  const { pathname, search } = useLocation()

  useEffect(() => {
    api.get<Instance>("/instance").then(setConfig).catch(error => {
      if (error instanceof ApiError && error.status === 404) setConfig(legacy)
      else setFailed(true)
    })
  }, [])

  if (failed) return <div role="alert" className="p-10 text-center">
    {t("instance.configError")}
    <button className="ml-3 underline" onClick={() => location.reload()}>{t("instance.retry")}</button>
  </div>
  if (!config || (config.private && loading)) return <div className="p-10 text-center">{t("common.loading")}</div>
  if (config.setup_required) return <Setup />
  if ((!config.registration_open && pathname === "/register") || (!config.mail && pathname === "/forgot-password"))
    return <Navigate to="/login" replace />
  if (config.private && !user && !["/login", "/reset-password", "/forgot-password", "/verify-email"].includes(pathname)) {
    const target = pathname.startsWith("//") ? "/" : pathname + search
    return <Navigate to={"/login?redirect=" + encodeURIComponent(target)} replace />
  }
  const closed = config.maintenance && !user?.instance_owner && pathname !== "/login"
  return <Context.Provider value={config}>
    {(config.announcement || config.maintenance) && <div role="status" className="whitespace-pre-wrap break-words bg-amber-100 px-5 py-3 text-center text-sm text-amber-950">
      {config.maintenance && <strong className="block">{t("instance.maintenance")}</strong>}
      {config.announcement}
    </div>}
    {closed ? <div className="p-10 text-center"><a href="/login" className="underline">{t("auth.login")}</a></div> : children}
  </Context.Provider>
}
