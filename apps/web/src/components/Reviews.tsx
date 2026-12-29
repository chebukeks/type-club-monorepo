import { useEffect, useState } from "react"
import type { Edition } from "@type-club/editor"
import { api } from "../api"
import { useLanguage } from "../context/LanguageContext"

export function Submission({ id, draft }: { id: number; draft: Edition }) {
  const { t } = useLanguage()
  const path = "/reviews/mine/" + id
  const [state, setState] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => {
    api.get<{state:string}>(path).then(r => setState(r.state)).catch(() => setError(true))
  }, [path])
  async function send(cancel: boolean) {
    setBusy(true)
    setError(false)
    try {
      if (cancel) await api.delete(path)
      else await api.post(path, draft)
      setState(cancel ? "idle" : "pending")
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  return <section className="mb-3 rounded-xl bg-blue-50 p-4 text-sm dark:bg-blue-950">
    <p>{t("instance.sendHelp")}</p>
    {state === "pending" && <p role="status">{t("instance.waiting")}</p>}
    {state === "declined" && <p>{t("instance.declined")}</p>}
    {error && <p role="alert">{t("instance.submitError")}</p>}
    <button className="mt-2 font-semibold underline" disabled={busy || !state}
      onPointerDown={e => e.preventDefault()} onClick={() => send(state === "pending")}>
      {t(state === "pending" ? "instance.cancelReview" : "instance.sendReview")}
    </button>
  </section>
}

type Item = { id:number; title:string; nickname:string; slug:string }

export function ReviewQueue() {
  const { t } = useLanguage()
  const [items, setItems] = useState<Item[]>([])
  const [preview, setPreview] = useState<{id:number; content:string}>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function run(action?: () => Promise<void>) {
    setBusy(true)
    setError(false)
    try {
      if (action) await action()
      else setItems(await api.get<Item[]>("/reviews"))
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  useEffect(() => { void run() }, [])
  async function decide(id: number, approve: boolean) {
    await api.post("/reviews/" + id + "?approve=" + approve, {})
    setPreview(undefined)
    setItems(rows => rows.filter(row => row.id !== id))
  }
  return <section className="space-y-3 rounded-2xl border border-gray-200 p-5 dark:border-gray-700">
    <h3 className="text-lg font-semibold">{t("instance.reviewQueue")} · {items.length}</h3>
    <button disabled={busy} className="text-sm underline" onClick={() => run()}>{t("instance.refreshQueue")}</button>
    {error && <p role="alert">{t("instance.stale")}</p>}
    {items.map(item => <article key={item.id} className="space-y-3 break-words border-t pt-3">
      <button disabled={busy} className="text-left" onClick={() => run(async () => {
        const {content} = await api.get<{content:string}>("/reviews/" + item.id)
        setPreview({id:item.id, content})
      })}><strong className="underline">{item.title}</strong> · @{item.nickname}/{item.slug}</button>
      {preview?.id === item.id && <>
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-100 p-3 text-sm dark:bg-gray-800">{preview.content}</pre>
        <button disabled={busy} className="mr-4 rounded-lg bg-blue-600 px-4 py-2 text-white" onClick={() => run(() => decide(item.id, true))}>{t("instance.accept")}</button>
        <button disabled={busy} onClick={() => run(() => decide(item.id, false))}>{t("instance.reject")}</button>
      </>}
    </article>)}
  </section>
}
