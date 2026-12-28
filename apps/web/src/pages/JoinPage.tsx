import { useInstance } from "../context/InstanceContext"
import { useEffect, useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router-dom"
import { api, collaborationApi, type CollaborationInvitation } from "../api"
import { useAuth } from "../context/AuthContext"
import { useLanguage } from "../context/LanguageContext"

type ProjectInvitation = Pick<CollaborationInvitation, "already_joined" | "role"> & {
  project_id: number; name: string; nickname: string
}

const actionClass = "px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
const linkClass = "px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-700 text-sm font-medium hover:bg-gray-100 dark:hover:bg-gray-800"

export default function JoinPage() {
  const { token, invitationId, projectToken, projectId } = useParams()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { user, loading: authLoading } = useAuth()
  const { language, t } = useLanguage()
  const instance = useInstance()
  const [result, setResult] = useState<{ path: string; userId?: number; invitation: CollaborationInvitation | ProjectInvitation | null }>()
  const [actionError, setActionError] = useState(false)
  const [joining, setJoining] = useState(false)

  const redirect = encodeURIComponent(pathname)
  const login = `/login?redirect=${redirect}`
  const register = `/register?redirect=${redirect}`
  const userId = user?.id
  const invitation = result?.path === pathname && result.userId === userId ? result.invitation : undefined

  const projectPath = projectId ? "/projects/" + encodeURIComponent(projectId)
    : "/projects/shared/" + encodeURIComponent(projectToken ?? "")
  const destination = invitation && "project_id" in invitation
    ? "/projects?project=" + invitation.project_id
    : "/editor/" + invitation?.article_id

  useEffect(() => {
    if (authLoading || (!projectToken && !token && (!(invitationId || projectId) || !user))) return
    let cancelled = false
    const request = projectId ? api.get<ProjectInvitation>(projectPath + "/invitation")
      : projectToken ? api.get<ProjectInvitation>(projectPath) : token
      ? collaborationApi.getByToken(token)
      : collaborationApi.getInvitation(invitationId!)
    request.then((preview) => {
      if (!cancelled) setResult({ path: pathname, userId, invitation: preview })
    }).catch(() => {
      if (!cancelled) setResult({ path: pathname, userId, invitation: null })
    })
    return () => { cancelled = true }
  }, [projectId, projectPath, projectToken, token, invitationId, pathname, authLoading, user, userId])

  const join = async (asGuest: boolean) => {
    if (!invitation || joining) return
    setJoining(true)
    setActionError(false)
    try {
      if (asGuest && token) {
        const guest = await collaborationApi.joinAsGuest(token, language)
        sessionStorage.setItem(`collaboration-guest:${guest.article_id}`, JSON.stringify(guest))
        navigate(`/editor/guest/${guest.article_id}`, { replace: true })
      } else {
        if (projectId) await api.post(projectPath + "/accept")
        else if (projectToken) await api.post(projectPath + "/join")
        else if (token) await collaborationApi.joinByToken(token)
        else if (invitationId) await collaborationApi.acceptInvitation(invitationId)
        navigate(destination, { replace: true })
      }
    } catch {
      setActionError(true)
    } finally {
      setJoining(false)
    }
  }

  return (
    <div className="min-h-[50vh] flex items-center justify-center p-4">
      <section className="w-full max-w-lg space-y-4 rounded-2xl border border-gray-200 dark:border-gray-800 p-6">
        <h1 className="text-xl font-semibold">{t(projectId || projectToken ? "project.join" : "join.title")}</h1>
        {!authLoading && !user && (invitationId || projectId) ? (
          <Link className={actionClass} to={login}>{t("join.signIn")}</Link>
        ) : invitation === undefined || authLoading ? (
          <p role="status">{t("join.loadingInvitation")}</p>
        ) : !invitation ? (
          <>
            <p role="alert">{t("join.unavailable")}</p>
            <Link to="/" className="text-blue-600 dark:text-blue-400">{t("auth.goHome")}</Link>
          </>
        ) : (
          <>
            <div>
              <h2 className="text-lg font-medium">{"project_id" in invitation ? invitation.name : invitation.article_title}</h2>
              <p className="text-sm text-gray-600 dark:text-gray-300">
                {"project_id" in invitation ? "@" + invitation.nickname + " · " + t(invitation.role === "editor" ? "role.editor" : "role.co_author") : t(invitation.role === "co_author" ? "join.coAuthor" : "join.advisor", { author: invitation.author_nickname })}
              </p>
            </div>
            {user && !(user.can_participate ?? user.email_verified) && (
              <p className="text-sm">
                {t("join.verifyEmail")}{" "}
                <Link to="/settings" className="text-blue-600 dark:text-blue-400 underline">{t("settings.title")}</Link>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {(user?.can_participate ?? user?.email_verified) && (
                invitation.already_joined ? (
                  <Link to={destination} className={actionClass}>{t(projectId || projectToken ? "project.open" : "join.openEditor")}</Link>
                ) : (
                  <button className={actionClass} disabled={joining} onClick={() => void join(false)}>{t("join.accept")}</button>
                )
              )}
              {!user && (
                <>
                  {instance.registration_open && <Link className={linkClass} to={register}>{t("join.register")}</Link>}
                  <Link className={linkClass} to={login}>{t("join.signIn")}</Link>
                </>
              )}
              {token && "authenticated_only" in invitation && !invitation.authenticated_only && !(user?.can_participate ?? user?.email_verified) && (
                <button className={actionClass} disabled={joining} onClick={() => void join(true)}>{t("join.asGuest")}</button>
              )}
              {joining && <span role="status" className="self-center text-sm">{t("join.joining")}</span>}
            </div>
            {actionError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t("join.joinError")}</p>}
          </>
        )}
      </section>
    </div>
  )
}
