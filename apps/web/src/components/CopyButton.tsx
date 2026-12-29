import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";

export default function CopyButton({ label, read }: { label: string; read: () => string }) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<"idle" | "done" | "error">("idle");
  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), 3000);
    return () => clearTimeout(timer);
  }, [status]);

  return (
    <button type="button" aria-live="polite" onPointerDown={e => e.preventDefault()}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(read());
          setStatus("done");
        } catch {
          setStatus("error");
        }
      }}>
      {status === "done" ? <Check size={16}/> : <Copy size={16}/>}
      {status === "done" ? t("common.copied") : status === "error" ? t("showcase.copyError") : label}
    </button>
  );
}
