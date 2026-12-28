import { useEffect, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { FileUp, LoaderCircle, Lock, X } from "lucide-react"
import { articlesApi, getToken } from "../api"
import { useAuth } from "../context/AuthContext"
import { useLanguage } from "../context/LanguageContext"
import { generateRandomSlug } from "./PublishModal"

type Problem = "home.dropType" | "home.dropError" | "home.dropLogin" | "home.dropVerify"

export function MarkdownDrop() {
  const { user } = useAuth()
  const { t } = useLanguage()
  const navigate = useNavigate()
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<Problem>()
  const userId = user?.id
  const verified = (user?.can_participate ?? user?.email_verified)

  useEffect(() => {
    let current = true
    let busy = false
    let depth = 0
    setSaving(false)
    setProblem(undefined)
    const files = (e: DragEvent) => e.dataTransfer?.types.includes("Files")
    const blocked = () => document.querySelector("dialog[open]") !== null
    function enter(e: DragEvent) {
      if (!files(e)) return
      e.preventDefault()
      if (++depth === 1 && !blocked()) setDragging(true)
    }
    function over(e: DragEvent) {
      if (!files(e)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = busy || blocked() ? "none" : "copy"
    }
    function leave(e: DragEvent) {
      if (files(e) && depth && --depth === 0) setDragging(false)
    }
    function reset() {
      depth = 0
      setDragging(false)
    }
    async function drop(e: DragEvent) {
      if (!files(e)) return
      e.preventDefault()
      reset()
      if (busy || blocked()) return
      const dropped = e.dataTransfer!.files
      const file = dropped[0]
      if (dropped.length !== 1 || !/\.(md|markdown)$/i.test(file.name)) return setProblem("home.dropType")
      if (!userId) return setProblem("home.dropLogin")
      if (!verified) return setProblem("home.dropVerify")
      const session = getToken()
      busy = true
      setProblem(undefined)
      setSaving(true)
      try {
        const content = await file.text()
        if (!current || getToken() !== session) return
        const title = file.name.replace(/\.(md|markdown)$/i, "").trim() || file.name
        const article = await articlesApi.create({ title, content, access_state: "private", slug: generateRandomSlug() })
        if (current && getToken() === session) navigate("/editor/" + article.id)
      } catch {
        if (current) setProblem("home.dropError")
      } finally {
        busy = false
        if (current) setSaving(false)
      }
    }
    window.addEventListener("dragenter", enter)
    window.addEventListener("dragover", over)
    window.addEventListener("dragleave", leave)
    window.addEventListener("drop", drop)
    window.addEventListener("dragend", reset)
    window.addEventListener("blur", reset)
    return () => {
      current = false
      window.removeEventListener("dragenter", enter)
      window.removeEventListener("dragover", over)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("drop", drop)
      window.removeEventListener("dragend", reset)
      window.removeEventListener("blur", reset)
    }
  }, [navigate, userId, verified])

  if (dragging || saving) return (
    <div role="status" className="fixed inset-0 z-[100] pointer-events-none grid place-items-center bg-slate-950/40 backdrop-blur-sm p-5">
      <div className="flex flex-col items-center text-center gap-3 p-10 rounded-2xl bg-white dark:bg-gray-900 outline-dashed outline-2 -outline-offset-8 outline-blue-500 shadow-xl">
        {saving ? <LoaderCircle className="animate-spin text-blue-500" size={36}/> : <FileUp className="text-blue-500" size={36}/>}
        <strong className="text-lg text-gray-900 dark:text-gray-100">{t(saving ? "home.importing" : !userId ? "home.dropLogin" : !verified ? "home.dropVerify" : "home.dropTitle")}</strong>
        <span className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300"><Lock size={15}/>{t("home.dropPrivate")}</span>
      </div>
    </div>
  )
  if (!problem) return null
  return (
    <div role="alert" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-4 py-3 text-sm text-gray-900 dark:text-gray-100 w-max max-w-[94vw]">
      {t(problem)}
      {problem === "home.dropLogin" && <Link className="text-blue-500" to="/login?redirect=/home">{t("auth.login")}</Link>}
      {problem === "home.dropVerify" && <Link className="text-blue-500" to="/settings">{t("settings.title")}</Link>}
      <button onClick={() => setProblem(undefined)} aria-label={t("project.close")}><X size={16}/></button>
    </div>
  )
}
