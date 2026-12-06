import { useEffect, useState, useMemo } from "react"
import * as Y from "yjs"
import { WebsocketProvider } from "y-websocket"
import { Awareness } from "y-protocols/awareness"
import { getToken } from "../api"
import type { CollaborationConfig } from "@type-club/editor"

interface CollaborationState {
  config: CollaborationConfig | null
  connected: boolean
  synced: boolean
  peers: number
  denied: boolean
}

export function useCollaboration(
  articleId: number | null,
  user: { id?: number; nickname: string } | null,
  userRole?: string | null,
  guestToken?: string,
): CollaborationState {
  const [denied, setDenied] = useState(false)
  const [connected, setConnected] = useState(false)
  const [synced, setSynced] = useState(false)
  const [peers, setPeers] = useState(0)

  const collabObj = useMemo(() => {
    if (!articleId) return null

    const ydoc = new Y.Doc()
    const yXmlFragment = ydoc.getXmlFragment("content")
    const awareness = new Awareness(ydoc)

    if (user) {
      awareness.setLocalStateField("user", {
        name: user.nickname,
        userId: user.id,
        role: userRole,
        color: "#" + Math.floor(Math.random() * 16777215).toString(16).padStart(6, "0"),
      })
    }

    const token = getToken() || ""
    const wsProtocol = location.protocol === "https:" ? "wss:" : "ws:"
    const wsUrl = `${wsProtocol}//${location.host}/collab`
    const roomName = `article-${articleId}`
    const provider = new WebsocketProvider(
      wsUrl,
      roomName,
      ydoc,
      {
        awareness,
        connect: false,
        disableBc: true,
        params: guestToken ? { articleId: String(articleId), guestToken } : { articleId: String(articleId), token },
      },
    )

    let destroyed = false
    const destroyAll = () => {
      if (destroyed) return
      destroyed = true
      provider.destroy()
      ydoc.destroy()
    }

    const configObj: CollaborationConfig = {
      yXmlFragment,
      awareness,
      destroy: destroyAll,
    }

    return { configObj, provider, awareness, articleId }
  }, [articleId, guestToken])

  useEffect(() => {
    setDenied(false)
    setConnected(false)
    setSynced(false)
    setPeers(0)
    if (!collabObj) {
      return
    }

    const { provider, awareness } = collabObj

    const onStatus = (event: { status: string }) => {
      setConnected(event.status === "connected")
    }
    const onSync = (isSynced: boolean) => {
      setSynced(isSynced)
    }
    const updatePeers = () => {
      const states = awareness.getStates()
      let count = 0
      states.forEach((state) => {
        if (state.user && state.user.name) count++
      })
      setPeers(count)
    }

    const onClose = (event: CloseEvent | null) => {
      if (event?.code === 4003) {
        provider.disconnect()
        setDenied(true)
      }
    }
    provider.on("connection-close", onClose)
    provider.on("status", onStatus)
    provider.on("sync", onSync)
    awareness.on("change", updatePeers)
    updatePeers()
    provider.connect()

    return () => {
      provider.off("connection-close", onClose)
      provider.off("status", onStatus)
      provider.off("sync", onSync)
      awareness.off("change", updatePeers)
      collabObj.configObj.destroy()
    }
  }, [collabObj])

  useEffect(() => {
    if (!user || !collabObj) return
    collabObj.awareness.setLocalStateField("user", {
      name: user.nickname,
      userId: user.id,
      role: userRole,
      color: "#" + Math.floor(Math.random() * 16777215).toString(16).padStart(6, "0"),
    })
  }, [user, userRole, collabObj])

  return {
    config: collabObj ? collabObj.configObj : null,
    connected,
    synced,
    peers,
    denied,
  }
}
