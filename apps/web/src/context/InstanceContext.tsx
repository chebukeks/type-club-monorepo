import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { Navigate, useLocation } from "react-router-dom"
import { api, ApiError } from "../api"
import { useAuth } from "./AuthContext"
import { useLanguage } from "./LanguageContext"
import { Setup } from "../pages/Instance"

export type Instance = {
  name: string
  private: boolean
  registration_open: boolean
  comments_open: boolean
  api_keys_enabled: boolean
  remote_images: boolean
  mail: boolean
  setup_required: boolean
}

const legacy = { comments_open: true, api_keys_enabled: true, remote_images: true, name: "Type Club", private: false, registration_open: true, mail: true, setup_required: false }
const Context = createContext(legacy)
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
  return <Context.Provider value={config}>{children}</Context.Provider>
}
