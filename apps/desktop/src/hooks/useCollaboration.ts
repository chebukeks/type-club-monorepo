import { useEffect, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { useOffline } from "../utils/offlineMode";
import { getToken } from "../api";
import { config } from "../config";
import type { CollaborationConfig } from "@type-club/editor";

interface CollaborationState {
  config: CollaborationConfig | null;
  connected: boolean;
  status: "connected" | "connecting" | "disconnected";
  synced: boolean;
  peers: number;
}

const idle: CollaborationState = {
  config: null, connected: false, status: "disconnected", synced: false, peers: 0,
};

export function useCollaboration(
  articleId: number | null,
  user: { id?: number; nickname: string } | null,
  userRole?: string | null,
  isolatedReconnect = false,
): CollaborationState {
  const offline = useOffline();
  const token = !offline && user && getToken();
  const [room, setRoom] = useState<(CollaborationState & {
    articleId: number; token: string;
  }) | null>(null);

  useEffect(() => {
    if (!articleId || !token) {
      setRoom(null);
      return;
    }
    const doc = new Y.Doc();
    const provider = new WebsocketProvider(config.collabWsUrl, `article-${articleId}`, doc, {
      params: { articleId: String(articleId), token, ...(isolatedReconnect ? { fileSync: '1' } : {}) },
      connect: false,
      // Every session must sync through the server, including tabs on the same machine.
      disableBc: true,
    });
    const { awareness } = provider;
    let destroyed = false;
    const update = (patch: Partial<CollaborationState>) => {
      setRoom(prev => prev?.config === binding ? { ...prev, ...patch } : prev);
    };
    const updatePeers = () => {
      update({ peers: [...awareness.getStates().values()].filter(s => s.user?.name).length });
    };
    const binding: CollaborationConfig = {
      yXmlFragment: doc.getXmlFragment("content"),
      awareness,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        awareness.off("change", updatePeers);
        provider.destroy();
        doc.destroy();
      },
    };
    setRoom({ ...idle, articleId, token, config: binding, status: "connecting" });
    provider.on("status", ({ status }: { status: CollaborationState["status"] }) => {
      // y-websocket removes remote states on disconnect but keeps their clocks.
      // Accept the server's snapshot even if a peer hasn't moved since then.
      if (status === "disconnected") {
        if (isolatedReconnect) provider.shouldConnect = false;
        for (const id of awareness.meta.keys()) {
          if (id !== awareness.clientID) awareness.meta.delete(id);
        }
      }
      if (status === "connected") awareness.setLocalState(awareness.getLocalState());
      update({ status, connected: status === "connected" });
    });
    provider.on("sync", (synced: boolean) => update({ synced }));
    awareness.on("change", updatePeers);
    // StrictMode can dispose a newly mounted effect before it is committed.
    queueMicrotask(() => { if (!destroyed) provider.connect(); });
    return binding.destroy;
  }, [articleId, token, isolatedReconnect]);

  const active = room && room.articleId === articleId && room.token === token ? room : idle;
  const awareness = active.config?.awareness;
  useEffect(() => {
    if (!user || !awareness) return;
    awareness.setLocalStateField("user", {
      name: user.nickname, userId: user.id, role: userRole,
      color: awareness.getLocalState()?.user?.color ??
        "#" + Math.floor(Math.random() * 16777215).toString(16).padStart(6, "0"),
    });
  }, [user?.id, user?.nickname, userRole, awareness]);

  const { config: binding, connected, status, synced, peers } = active;
  return { config: binding, connected, status, synced, peers };
}
