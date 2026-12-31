import { handleSendKey } from '@type-club/editor'
import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { MessageCircleMore, X } from "lucide-react";
import { useEditorTranslation } from "../context/EditorContext";

interface AddNoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (noteText: string) => void;
}

export function AddNoteModal({ isOpen, onClose, onSubmit }: AddNoteModalProps) {
  const t = useEditorTranslation();
  const [text, setText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const overlayMouseDownRef = useRef(false);

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    overlayMouseDownRef.current = (e.target === e.currentTarget);
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && overlayMouseDownRef.current) {
      onClose();
    }
    overlayMouseDownRef.current = false;
  };

  useEffect(() => {
    if (isOpen) {
      setText("");
      setTimeout(() => textareaRef.current?.focus(), 50);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = () => {
    if (!text.trim()) return;
    onSubmit(text.trim());
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else {
      handleSendKey(e.nativeEvent, handleSubmit);
    }
  };

  return createPortal(
    <div
      className="modal-overlay"
      style={{ zIndex: 99999 }}
      onMouseDown={handleOverlayMouseDown}
      onClick={handleOverlayClick}
    >
      <div
        className="modal-panel"
        style={{ maxWidth: "448px", padding: 20 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header" style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div className="rounded-xl bg-amber-500/10 text-amber-500" style={{ padding: 8 }}>
              <MessageCircleMore size={18} />
            </div>
            <h3 className="modal-title">{t('suggestion.addNoteTitle')}</h3>
          </div>
          <button onPointerDown={e => e.preventDefault()} onClick={onClose} className="modal-close" aria-label={t('common.close')}>
            <X size={18} />
          </button>
        </div>

        <div>
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('suggestion.addNotePlaceholder')}
            rows={6}
            className="modal-input"
            style={{ display: "block", width: "100%", padding: 12, borderRadius: 12, fontSize: 14, lineHeight: "20px", resize: "vertical", marginBottom: 16 }}
          />

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <button className="btn-secondary" onPointerDown={e => e.preventDefault()} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              style={{ width: "auto" }}
              onPointerDown={e => e.preventDefault()}
              onClick={handleSubmit}
              disabled={!text.trim()}
            >
              {t('common.create')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
