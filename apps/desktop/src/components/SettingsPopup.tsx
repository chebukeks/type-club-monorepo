/**
 * SettingsPopup.tsx — Всплывающее окно настроек.
 * Открывается по клику на шестерёнку в TitleBar.
 * Стилизация: единый дизайн с dropdown-меню (MenuBar).
 */
import { useState, useEffect, useRef } from 'react'
import { spellcheckService } from '@type-club/editor'
import { useEditorPanels } from '../context/EditorContext'

interface SettingsPopupProps {
  onClose: () => void
  onOpenSettingsModal?: () => void
}

export function SettingsPopup({ onClose, onOpenSettingsModal }: SettingsPopupProps) {
  const { state, setAutosave, setShowStats, setTypewriterMode, t } = useEditorPanels()
  const [spellcheck, setSpellcheckState] = useState(true)
  const popupRef = useRef<HTMLDivElement>(null)

  // Загрузить текущее состояние спеллчекера при открытии
  useEffect(() => {
    window.api.getSpellcheck().then(setSpellcheckState).catch(() => { })
  }, [])

  const [closing, setClosing] = useState(false)

  const handleClose = () => {
    setClosing(true)
    setTimeout(onClose, 100)
  }

  // Закрытие при клике вне
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (popupRef.current && !popupRef.current.contains(e.target as Node)) {
        handleClose()
      }
    }
    // Немного отложим, чтобы клик по шестерёнке не закрывал сразу
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handleClickOutside)
    }, 50)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [onClose])

  // --- Загрузка и управление настройками ---
  useEffect(() => {
    window.api.getSpellcheck().then(setSpellcheckState)
  }, [])

  const handleSpellcheckToggle = async () => {
    const val = !spellcheck
    setSpellcheckState(val)
    spellcheckService.setEnabled(val)
    window.api.setSpellcheck(val)
  }

  const handleAutosaveToggle = () => {
    setAutosave(!state.autosave)
  }

  return (
    <div
      ref={popupRef}
      className={`absolute right-0 top-full mt-1 flex flex-col gap-0.5 w-max min-w-[240px] p-1 bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-xl shadow-2xl z-50 text-[13px] text-[var(--text-secondary)] select-none ${
        closing
          ? 'animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards'
          : 'animate-in fade-in zoom-in-95 duration-100 ease-out'
      }`}
    >
      {/* Заголовок / Открытие модалки */}
      <div
        className="menu-item enabled cursor-pointer"
        onClick={() => {
          handleClose()
          onOpenSettingsModal?.()
        }}
      >
        <span className="flex items-center gap-2 text-[var(--text-primary)] font-medium">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--text-muted)]">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          {t('settings.title')}
        </span>
      </div>

      <div className="border-t border-[var(--border-default)] my-1.5 mx-2 opacity-80" />

      {/* Автосохранение */}
      <div className="menu-item enabled" onClick={handleAutosaveToggle}>
        <span>{t('settings.autosave')}</span>
        <ToggleSwitch enabled={state.autosave} />
      </div>

      {/* Проверка орфографии */}
      <div className="menu-item enabled" onClick={handleSpellcheckToggle}>
        <span>{t('settings.spellcheck')}</span>
        <ToggleSwitch enabled={spellcheck} />
      </div>

      <div className="border-t border-[var(--border-default)] my-1.5 mx-2 opacity-80" />

      {/* Режим печатной машинки */}
      <div className="menu-item enabled" onClick={() => setTypewriterMode(!state.typewriterMode)}>
        <span>{t('settings.typewriter')}</span>
        <ToggleSwitch enabled={state.typewriterMode} />
      </div>

      <div className="border-t border-[var(--border-default)] my-1.5 mx-2 opacity-80" />

      {/* Статистика */}
      <div className="menu-item enabled" onClick={() => setShowStats(!state.showStats)}>
        <span>{t('settings.stats')}</span>
        <ToggleSwitch enabled={state.showStats} />
      </div>
    </div>
  )
}

/** Мини-компонент toggle-переключателя.
 *  Использует постоянный border (прозрачный при вкл.) для стабильных размеров. */
function ToggleSwitch({ enabled }: { enabled: boolean }) {
  return (
    <div
      style={{
        position: 'relative',
        width: 38,
        height: 20,
        borderRadius: 10,
        backgroundColor: enabled ? 'var(--accent)' : 'var(--bg-input)',
        border: `1px solid ${enabled ? 'transparent' : 'var(--border-strong)'}`,
        transition: 'background-color 0.25s, border-color 0.25s',
        cursor: 'pointer',
        flexShrink: 0,
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          margin: 'auto 0',
          left: 2,
          width: 14,
          height: 14,
          borderRadius: '50%',
          backgroundColor: enabled ? '#ffffff' : 'var(--text-dim)',
          boxShadow: '0 1px 2px rgba(0,0,0,0.25)',
          transition: 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.25s',
          transform: enabled ? 'translateX(18px)' : 'translateX(0)',
        }}
      />
    </div>
  )
}
