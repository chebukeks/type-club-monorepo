import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import { encodePhoto } from "../utils/cameraPhoto";

interface Props {
  onClose: () => void;
  onPhoto: (photo: File) => void;
  onNative: () => void;
}

export function CameraDialog({ onClose, onPhoto, onNative }: Props) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState<File>();
  const [preview, setPreview] = useState("");

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (failed) return;
    if (photo) {
      const url = URL.createObjectURL(photo);
      setPreview(url);
      return () => URL.revokeObjectURL(url);
    }
    const player = video.current!;
    let disposed = false;
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    const hide = () => {
      if (document.hidden) setFailed(true);
    };
    document.addEventListener("visibilitychange", hide);
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    }).then(async result => {
      stream = result;
      if (disposed) return stop();
      player.srcObject = result;
      await player.play();
      if (!disposed) setReady(true);
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", hide);
      stop();
      player.srcObject = null;
    };
  }, [failed, photo]);

  async function capture() {
    const player = video.current;
    if (!player || busy || !ready) return;
    setBusy(true);
    try {
      setPhoto(await encodePhoto(player, player.videoWidth, player.videoHeight));
      setReady(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-label={t("toolbar.takePhoto")} onCancel={onClose}
      className="m-auto w-full max-w-lg bg-black text-white backdrop:bg-black">
      {failed ? <p className="p-5 text-center" role="alert">{t("toolbar.cameraFailed")}</p>
        : photo ? <img src={preview || undefined} alt={t("toolbar.takePhoto")} className="w-full max-h-[65dvh] object-contain" />
        : <video ref={video} muted playsInline className="w-full h-[65dvh] object-contain" />}
      <div className="flex flex-wrap justify-around items-center gap-2 p-3 text-sm">
        <button type="button" className="p-3" onPointerDown={e => e.preventDefault()} onClick={onClose}>{t("common.cancel")}</button>
        {photo && <button type="button" className="p-3" onPointerDown={e => e.preventDefault()}
          onClick={() => { setPreview(""); setPhoto(undefined); }}>{t("toolbar.retakePhoto")}</button>}
        <button type="button" className="rounded-full bg-blue-600 px-4 py-3 disabled:opacity-50"
          disabled={!failed && !photo && (!ready || busy)} onPointerDown={e => e.preventDefault()}
          onClick={() => {
            if (failed) {
              dialog.current?.close();
              onNative();
            } else if (photo) {
              onPhoto(photo);
            } else {
              void capture();
            }
          }}>
          {failed ? t("toolbar.nativeCamera") : photo ? t("toolbar.usePhoto") : t("toolbar.takePhoto")}
        </button>
      </div>
    </dialog>
  );
}
