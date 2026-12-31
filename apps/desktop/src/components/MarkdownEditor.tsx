import { documentEdit, editMarkdown, openInsertMenu, type Typography } from "@type-club/editor"
import { selectionDrag } from '../selectionDrag'
import { ContextPopup, clearInlineAction, isMarkdownFile } from '@type-club/editor'
import { rawDocument } from '../utils/rawDocument'
import { createEmptyTable, listAndQuoteActions, editorShortcutCommands } from '@type-club/editor'
import { runShortcut, useShortcuts } from '../context/ShortcutContext'
import { eventShortcut, formatBinding, getBinding, shortcuts, type ShortcutId } from '../utils/shortcuts'
/**
 * MarkdownEditor.tsx — Desktop wrapper around @type-club/editor EditorCore.
 * Adds desktop-specific features: zoom, data URI placeholders, search bar,
 * typewriter mode, focus mask, context menu.
 */
import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { toggleMark } from 'prosemirror-commands'
import { Plugin, TextSelection, NodeSelection, Selection } from 'prosemirror-state'
import { deleteTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { injectEditorStyles, schema, tableEditPluginKey, spellcheckService, insertImageNode, PASTE_IMAGE_FILES_EVENT } from '@type-club/editor'
import { DesktopEditor } from './DesktopEditor'
import { ChangeImageSourceModal } from './ChangeImageSourceModal'
import { useEditor } from '../context/EditorContext'
import { useAuth } from '../context/AuthContext'
import { config } from '../config'
import { useOffline } from '../utils/offlineMode'
import { diskFormat } from '../utils/fileExchange'
import { useLiveFile } from '../hooks/useLiveFile'
import { useCollaboration } from '../hooks/useCollaboration'
import { ChevronRight } from 'lucide-react'
import { api, articlesApi } from '../api'
import { SearchBar, RawSearchBar, searchPlugin } from './SearchBar'
import { AddNoteModal } from './AddNoteModal'
import TableOfContents from './TableOfContents'
import { StatsToast } from './StatsToast'
import type { SuggestionItem, PasteImageFilesDetail } from '@type-club/editor'

import { Monitor, Type, FileText } from 'lucide-react'
import { syncStore } from '../utils/syncStore'
import { assetsFolder } from '../utils/syncImages'
import { resolveDesktopImageSrc, resolveDocumentImageSrc } from '../utils/fileUtils'
import { resolveCached } from '../utils/syncCache'
import { uploadPath } from '../utils/syncImages'
import { observeRuledPaper } from '../utils/notebookRuling'

function imageBlobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export function MarkdownEditor() {
  const { overrides } = useShortcuts()
  const { state, userRole, dispatch, setTextZoom, setDocumentZoom, t } = useEditor()
  const [editorView, setEditorView] = useState<EditorView | null>(null)
  const [rawTextarea, setRawTextarea] = useState<HTMLTextAreaElement | null>(null)
  const [rawSearchMatch, setRawSearchMatch] = useState<{ from: number; to: number } | null>(null)
  useEffect(() => {
    if (!editorView || editorView.isDestroyed) return
    return observeRuledPaper(editorView.dom)
  }, [state.documentZoom, state.textZoom, state.typewriterMode, editorView])
  const containerRef = useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = useState(0)
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([])
  const [showSearch, setShowSearch] = useState(false)
  const lastWheelTimeRef = useRef(0)

  // Инициализация провайдера спеллчекера и синхронизация словарей при старте
  useEffect(() => {
    if (window.api?.isWordMisspelled) {
      spellcheckService.setProvider({
        initialDelayMs: 200,
        isWordMisspelled: (word) => window.api.isWordMisspelled(word),
        getWordSuggestions: (word) => window.api.getWordSuggestions(word),
        checkWords: (words) => window.api.checkWords(words),
      })
    }

    if (window.api?.getCustomDictionaryWords) {
      Promise.all([
        window.api.getCustomDictionaryWords(),
        window.api.getSpellcheckLanguages(),
        window.api.getSpellcheck(),
      ])
        .then(([words, langs, enabled]) => {
          spellcheckService.init(words, langs, enabled)
        })
        .catch(() => {})
    }
  }, [])

  const [zoomToast, setZoomToast] = useState<{ type: 'app' | 'text' | 'document'; percent: number } | null>(null)
  const zoomToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showZoomToast = useCallback((type: 'app' | 'text' | 'document', percent: number) => {
    setZoomToast({ type, percent })
    if (zoomToastTimerRef.current) clearTimeout(zoomToastTimerRef.current)
    zoomToastTimerRef.current = setTimeout(() => {
      setZoomToast(null)
    }, 1500)
  }, [])

  useEffect(() => {
    if (!containerRef.current) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width)
      }
    })
    observer.observe(containerRef.current)
    return () => observer.disconnect()
  }, [])


  const { user, localAccount } = useAuth()
  const activeTab = state.tabs.find((t) => t.id === state.activeTabId)
  const content = activeTab?.content || ''
  const articleId = activeTab?.articleId ?? null

  const [showAddNoteModal, setShowAddNoteModal] = useState(false)

  useEffect(() => {
    const handler = () => setShowAddNoteModal(true)
    window.addEventListener('editor-open-add-note-modal', handler)
    return () => window.removeEventListener('editor-open-add-note-modal', handler)
  }, [])

  const handleAddNoteSubmit = useCallback((noteText: string) => {
    if (!editorView || !noteText.trim()) return
    const { from } = editorView.state.selection
    const noteNode = editorView.state.schema.nodes.suggestion_note.create({
      noteId: crypto.randomUUID(),
      sugAuthorId: user?.id ?? 0,
      sugAuthorName: user?.nickname || t('suggestion.anonymous'),
      sugColor: '#f59e0b',
      noteText: noteText.trim(),
      sugCreatedAt: new Date().toISOString(),
    })
    const tr = editorView.state.tr.insert(from, noteNode)
    tr.setMeta('suggestionAction', true)
    editorView.dispatch(tr)
    editorView.focus()
  }, [editorView, user, t])

  const onlineRoom = useCollaboration(articleId, user, userRole)
  const live = useLiveFile(activeTab, user, import.meta.env.VITE_FILE_SYNC === 'true' && state.editorMode === 'seamless')
  const collab = live ?? onlineRoom
  const suggestionModeActive = articleId != null && (activeTab?.suggestionMode ?? false)

  useEffect(() => {
    if (articleId != null || live) {
      dispatch({ type: 'SET_COLLAB_STATUS', payload: { status: collab.status } })
    } else {
      dispatch({ type: 'SET_COLLAB_STATUS', payload: { status: 'idle' } })
    }
  }, [articleId, collab.status, dispatch])

  useEffect(() => {
    if (articleId != null && userRole === 'editor' && activeTab && !activeTab.suggestionMode) {
      dispatch({ type: 'SET_SUGGESTION_MODE', payload: { tabId: activeTab.id, active: true } })
    }
  }, [articleId, userRole, activeTab?.id, activeTab?.suggestionMode, dispatch])

  const [codeLangPicker, setCodeLangPicker] = useState<{
    pos: number
    currentLang: string
    rect: { top: number; left: number; bottom: number; right: number }
  } | null>(null)

  const [changeImageSrcTarget, setChangeImageSrcTarget] = useState<{ pos: number; src: string } | null>(null)
  const [imageContextMenu, setImageContextMenu] = useState<{
    visible: boolean
    x: number
    y: number
    src: string
    alt: string
    title: string
    pos: number
  } | null>(null)

  const offline = useOffline()
  const isReadOnly = state.editorMode === 'preview' || (articleId != null && (offline || userRole == null))

  useEffect(() => {
    const handleCodeBlockLang = (e: Event) => {
      if (state.editorMode !== 'seamless' || isReadOnly) return
      const { pos, currentLang, rect } = (e as CustomEvent).detail
      setCodeLangPicker({ pos, currentLang, rect })
    }
    window.addEventListener('editor-change-code-block-lang', handleCodeBlockLang)

    const handleImageContextMenu = (e: Event) => {
      const event = e as CustomEvent<{
        pos: number
        src: string
        alt: string
        title: string
        clientX: number
        clientY: number
      }>
      setImageContextMenu({
        visible: true,
        x: event.detail.clientX,
        y: event.detail.clientY,
        src: event.detail.src,
        alt: event.detail.alt,
        title: event.detail.title,
        pos: event.detail.pos,
      })
    }
    window.addEventListener('editor-image-context-menu', handleImageContextMenu)
    
    const closeImageMenu = () => setImageContextMenu(null)
    window.addEventListener('click', closeImageMenu)

    return () => {
      window.removeEventListener('editor-change-code-block-lang', handleCodeBlockLang)
      window.removeEventListener('editor-image-context-menu', handleImageContextMenu)
      window.removeEventListener('click', closeImageMenu)
    }
  }, [state.editorMode, isReadOnly])

  const handleSelectCodeLang = useCallback((newLang: string) => {
    if (editorView && codeLangPicker) {
      const tr = editorView.state.tr
      const node = editorView.state.doc.nodeAt(codeLangPicker.pos)
      if (node && (node.type.name === 'code_block' || node.type.name === 'fence')) {
        tr.setNodeMarkup(codeLangPicker.pos, null, {
          ...node.attrs,
          params: newLang === 'plaintext' ? '' : newLang,
        })
        editorView.dispatch(tr)
        editorView.focus()
      }
    }
    setCodeLangPicker(null)
  }, [editorView, codeLangPicker])

  const isOnlineArticle = Boolean(articleId != null || (activeTab?.filePath && activeTab.filePath.startsWith('__online__')))
  const localDocumentPath = window.api && !isOnlineArticle && activeTab?.filePath !== '__draft__' ? activeTab?.filePath : undefined
  const isLocalFile = Boolean(localDocumentPath)
  const resolveImageSrc = useMemo(() => localDocumentPath
    ? (src: string) => {
        if (localAccount && import.meta.env.VITE_FILE_SYNC === 'true' && uploadPath(src, config.siteUrl))
          return resolveCached(localAccount, localDocumentPath, src)
        if (src.startsWith('/uploads/')) return new URL(src, config.siteUrl).href
        if (window.api.localImageUrl) {
          const url = resolveDocumentImageSrc(src, localDocumentPath)
          return url.startsWith('file:') ? window.api.localImageUrl(url) : url
        }
        return resolveDesktopImageSrc(src, localDocumentPath, window.location.protocol)
      }
    : undefined, [localDocumentPath, localAccount])

  const handleCopyImage = async (src: string) => {
    try {
      if (localDocumentPath && window.api.localImageUrl) {
        const url = resolveDocumentImageSrc(src, localDocumentPath)
        if (url.startsWith('file:')) src = await window.api.readLocalImageAsDataUrl(url)
      }
      let blob: Blob
      if (src.startsWith('data:')) {
        const comma = src.indexOf(',')
        const header = src.slice(0, comma)
        const base64 = src.slice(comma + 1)
        const mime = header.match(/data:([^;]+)/)?.[1] || 'image/png'
        const binary = atob(base64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        blob = new Blob([bytes], { type: mime })
      } else {
        let resolvedSrc = src
      if (resolvedSrc.startsWith('/uploads/')) {
        const baseUrl = config.siteUrl || 'https://type-club.ru'
        resolvedSrc = `${baseUrl.replace(/\/$/, '')}${resolvedSrc}`
      }
      const res = await fetch(resolvedSrc)
        blob = await res.blob()
      }
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
    } catch (e) {
      console.error('Failed to copy image', e)
    }
  }

  const handleEmbedImage = async (src: string, pos: number) => {
    const view = editorView
    const image = view?.state.doc.nodeAt(pos)
    if (!view || image?.type !== schema.nodes.image || image.attrs.src !== src) return

    try {
      let resolvedSrc = localDocumentPath ? resolveDocumentImageSrc(src, localDocumentPath) : src
      let dataUrl: string
      if (resolvedSrc.startsWith('file:')) {
        dataUrl = await window.api.readLocalImageAsDataUrl(resolvedSrc)
      } else {
        if (resolvedSrc.startsWith('/uploads/')) {
          const baseUrl = config.siteUrl || 'https://type-club.ru'
          resolvedSrc = new URL(resolvedSrc, baseUrl).href
        }
        const response = await fetch(resolvedSrc)
        if (!response.ok) throw new Error(`HTTP error ${response.status}`)
        const blob = await response.blob()
        if (!blob.type.startsWith('image/')) throw new Error('Expected an image')
        dataUrl = await imageBlobToDataUrl(blob)
      }

      if (view.isDestroyed || view.state.doc.nodeAt(pos) !== image) return
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...image.attrs, src: dataUrl }))
    } catch (e) {
      console.error('Failed to embed image', e)
      if (!view.isDestroyed) alert(t('image.contextMenu.embedFailed'))
    }
  }

  const handleUploadImage = async (src: string, pos: number) => {
    const aid = articleId || activeTab?.articleId
    if (!aid) {
      alert(t('image.contextMenu.onlineArticleOnly') || 'Not an online article')
      return
    }
    if (!user) {
      alert(t('image.contextMenu.notLoggedIn') || 'Not logged in')
      return
    }
    try {
      let response: { url: string } | null = null
      if (src.startsWith('data:')) {
        const comma = src.indexOf(',')
        const header = src.slice(0, comma)
        const base64 = src.slice(comma + 1)
        const mime = header.match(/data:([^;]+)/)?.[1] || 'image/png'
        const ext = mime.split('/')[1] || 'png'
        const binary = atob(base64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const file = new File([bytes], `image-${Date.now()}.${ext}`, { type: mime })
        response = await articlesApi.uploadImage(aid, file)
      } else {
        let resolvedSrc = src
        if (resolvedSrc.startsWith('/uploads/')) {
          const baseUrl = config.siteUrl || 'https://type-club.ru'
          resolvedSrc = `${baseUrl.replace(/\/$/, '')}${resolvedSrc}`
        }
        try {
          const res = await fetch(resolvedSrc)
          if (!res.ok) throw new Error(`HTTP error ${res.status}`)
          const blob = await res.blob()
          const ext = blob.type.split('/')[1] || 'png'
          const file = new File([blob], `image-${Date.now()}.${ext}`, { type: blob.type })
          response = await articlesApi.uploadImage(aid, file)
        } catch (fetchErr) {
          console.warn('Desktop fetch failed, falling back to backend download:', fetchErr)
          response = await articlesApi.uploadImageFromUrl(aid, resolvedSrc)
        }
      }
      if (editorView && response?.url) {
        const node = editorView.state.doc.nodeAt(pos)
        if (node) {
          const fullUrl = response.url.startsWith('/')
            ? `${(config.siteUrl || 'https://type-club.ru').replace(/\/$/, '')}${response.url}`
            : response.url
          const tr = editorView.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: fullUrl })
          editorView.dispatch(tr)
        }
      }
    } catch (e) {
      console.error('Failed to upload image', e)
      alert(t('image.contextMenu.uploadFailed') || 'Failed to upload image')
    }
  }

  const handleInsertImageFile = async (file: File, alt: string | null = null) => {
    if (!editorView) return
    const aid = articleId || activeTab?.articleId

    // Онлайн-статья: сначала загружаем на сервер и вставляем только URL.
    // base64 в Yjs-документе превышает лимит сообщения коллаб-сервера (1 МБ),
    // сокет рвётся, а изображение не синхронизируется.
    if (aid && user) {
      try {
        const response = await articlesApi.uploadImage(aid, file)
        const fullUrl = response.url.startsWith('/')
          ? `${(config.siteUrl || 'https://type-club.ru').replace(/\/$/, '')}${response.url}`
          : response.url
        insertImageNode(editorView, fullUrl, alt)
      } catch (e: unknown) {
        console.error('Failed to upload pasted image', e)
        const detail = (e as any)?.detail || (e as any)?.message
        alert(`${t('image.contextMenu.uploadFailed') || 'Failed to upload image'}${detail ? `: ${detail}` : ''}`)
      }
      return
    }

    // Локальный файл без коллаборации: встраиваем как data: URI
    const dataUri = await imageBlobToDataUrl(file)
    if (import.meta.env.VITE_FILE_SYNC === 'true' && localAccount && localDocumentPath &&
        /^image\/(png|gif|jpeg|webp)$/.test(file.type)) {
      try {
        const links = await syncStore.list(localAccount)
        if (links.some(link => link.path === localDocumentPath)) {
          const filename = 'image-' + crypto.randomUUID() + '.' + file.type.split('/')[1]
          const saved = await window.api.saveLocalImage(localDocumentPath, filename, dataUri.split(',')[1], assetsFolder())
          if (saved && !editorView.isDestroyed) {
            insertImageNode(editorView, saved, alt)
            return
          }
        }
      } catch {
        alert(t('image.contextMenu.saveFailed'))
        return
      }
    }
    insertImageNode(editorView, dataUri, alt)
  }

  const handleInsertImageFileRef = useRef(handleInsertImageFile)
  handleInsertImageFileRef.current = handleInsertImageFile

  // Картинки-файлы из буфера обмена (Ctrl+V): событие диспатчит pastePlugin
  useEffect(() => {
    const onPasteImageFiles = (e: Event) => {
      const detail = (e as CustomEvent<PasteImageFilesDetail>).detail
      if (!detail) return
      void (async () => {
        for (const [index, file] of detail.files.entries()) {
          await handleInsertImageFileRef.current(file, detail.altTexts?.[index])
        }
      })()
    }
    window.addEventListener(PASTE_IMAGE_FILES_EVENT, onPasteImageFiles)
    return () => window.removeEventListener(PASTE_IMAGE_FILES_EVENT, onPasteImageFiles)
  }, [])

  const handleChangeImageSource = (newSrc: string) => {
    if (!changeImageSrcTarget || !editorView) return
    const node = editorView.state.doc.nodeAt(changeImageSrcTarget.pos)
    if (node) {
      const tr = editorView.state.tr.setNodeMarkup(changeImageSrcTarget.pos, undefined, {
        ...node.attrs,
        src: newSrc,
      })
      editorView.dispatch(tr)
      editorView.focus()
    }
    setChangeImageSrcTarget(null)
  }

  const handleSaveLocally = async (src: string, pos: number) => {
    if (!window.api) return
    if (!localDocumentPath) {
      alert(t('image.contextMenu.saveFileFirst') || 'Save file first')
      return
    }
    try {
      let base64 = ''
      let mime = 'image/png'
      if (src.startsWith('data:')) {
        const comma = src.indexOf(',')
        const header = src.slice(0, comma)
        base64 = src.slice(comma + 1)
        mime = header.match(/data:([^;]+)/)?.[1] || 'image/png'
      } else {
        let resolvedSrc = src
      if (resolvedSrc.startsWith('/uploads/')) {
        const baseUrl = config.siteUrl || 'https://type-club.ru'
        resolvedSrc = `${baseUrl.replace(/\/$/, '')}${resolvedSrc}`
      }
      const res = await fetch(resolvedSrc)
        const blob = await res.blob()
        mime = blob.type
        const buf = await blob.arrayBuffer()
        base64 = btoa(String.fromCharCode(...new Uint8Array(buf)))
      }
      const ext = mime.split('/')[1] || 'png'
      const filename = `image-${Date.now()}.${ext}`
      const savedPath = await window.api.saveLocalImage(localDocumentPath, filename, base64)
      if (savedPath && editorView) {
        const node = editorView.state.doc.nodeAt(pos)
        if (node) {
          const tr = editorView.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: savedPath })
          editorView.dispatch(tr)
        }
      }
    } catch (e) {
      console.error('Failed to save locally', e)
      alert(t('image.contextMenu.saveFailed') || 'Failed to save locally')
    }
  }


  useEffect(() => {
    injectEditorStyles()
  }, [])

  // ── Zoom: Ctrl+scroll ──
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const now = Date.now()
        if (now - lastWheelTimeRef.current < 30) return
        lastWheelTimeRef.current = now
        const delta = e.deltaY < 0 ? 10 : -10
        if (e.altKey) {
          const next = Math.max(50, Math.min(300, state.documentZoom + delta))
          setDocumentZoom(next)
          showZoomToast('document', next)
        } else if (e.shiftKey) {
          const next = Math.max(50, Math.min(200, state.textZoom + delta))
          setTextZoom(next)
          showZoomToast('text', next)
        } else {
          const next = Math.max(50, Math.min(300, state.documentZoom + delta))
          setDocumentZoom(next)
          showZoomToast('document', next)
        }
      }
    }
    // Only editor zoom needs a blocking wheel listener. Keep settings scrolling independent.
    const container = containerRef.current
    container?.addEventListener('wheel', onWheel, { passive: false })
    return () => container?.removeEventListener('wheel', onWheel)
  }, [state.documentZoom, state.textZoom, setDocumentZoom, setTextZoom, showZoomToast])

  useEffect(() => {
    const zoomDocument = (delta: number) => {
      const next = delta ? Math.max(50, Math.min(300, state.documentZoom + delta)) : 100
      setDocumentZoom(next)
      showZoomToast('document', next)
    }
    const zoomText = (delta: number) => {
      const next = delta ? Math.max(50, Math.min(200, state.textZoom + delta)) : 100
      setTextZoom(next)
      showZoomToast('text', next)
    }
    const zoomApp = (delta: number) => {
      const next = delta === 0 ? window.api.zoomReset() : delta > 0 ? window.api.zoomIn() : window.api.zoomOut()
      if (next != null) showZoomToast('app', next)
    }
    const editorIds = Object.keys(editorShortcutCommands) as (keyof typeof editorShortcutCommands)[]
    const handleKeyDown = (event: KeyboardEvent) => {
      if (document.documentElement.dataset.shortcutRecording) return
      if (runShortcut(event, overrides, {
        search: () => setShowSearch(open => !open),
        appZoomIn: () => zoomApp(1), appZoomOut: () => zoomApp(-1), appZoomReset: () => zoomApp(0),
        textZoomIn: () => zoomText(10), textZoomOut: () => zoomText(-10), textZoomReset: () => zoomText(0),
        documentZoomIn: () => zoomDocument(10), documentZoomOut: () => zoomDocument(-10), documentZoomReset: () => zoomDocument(0),
      })) {
        event.stopPropagation()
        return
      }
      if (!editorView?.editable || editorView.isDestroyed || !editorView.hasFocus()) return
      const binding = eventShortcut(event)
      const command = editorIds.find(id => getBinding(overrides, id) === binding)
      if (command || editorIds.some(id => shortcuts[id][2] === binding && !applicationShortcutUses(binding))) {
        event.preventDefault()
        event.stopPropagation()
        if (command) editorShortcutCommands[command](editorView.state, editorView.dispatch, editorView)
      }
    }
    const applicationShortcutUses = (binding: string) =>
      (Object.keys(shortcuts) as ShortcutId[]).some(id => shortcuts[id][0] !== 'editor' && getBinding(overrides, id) === binding)
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [editorView, overrides, state.textZoom, state.documentZoom, setTextZoom, setDocumentZoom, showZoomToast])

  const activeTabId = activeTab?.id
  useEffect(() => {
    if (!editorView || isReadOnly || state.editorMode !== 'seamless' || suggestionModeActive ||
        (articleId != null && userRole === 'editor')) return
    const edit = (event: Event) => {
      const { action, activeTabId: id } = (event as CustomEvent<{ action: Typography | 'toc' | 'removeToc', activeTabId: string }>).detail
      if (id !== activeTabId || editorView.isDestroyed || !editorView.editable) return
      const tr = documentEdit(editorView.state, action, state.language)
      if (tr.docChanged) editorView.dispatch(tr)
      editorView.focus()
      if (action === 'toc') editorView.dom.scrollIntoView({ block: 'start' })
    }
    window.addEventListener('typeclub-document-edit', edit)
    return () => window.removeEventListener('typeclub-document-edit', edit)
  }, [editorView, isReadOnly, state.editorMode, state.language, suggestionModeActive, userRole, articleId, activeTabId])
  // ── Content handlers ──
  const handleChange = useCallback((md: string) => {
    if (!activeTabId) {
      if (md.length > 0) {
        dispatch({
          type: 'CREATE_DRAFT_TAB',
          payload: {
            content: md,
            fileName: state.language === 'ru' ? 'Без названия' : 'Untitled',
          },
        })
      }
      return
    }
    dispatch({ type: 'UPDATE_CONTENT', payload: { tabId: activeTabId,
      content: live && activeTab?.diskContent != null ? diskFormat(activeTab.diskContent, md) : md } })
  }, [activeTabId, dispatch, state.language, !!live, activeTab?.diskContent])
  useEffect(() => {
    if (!live || !activeTab) return
    const receive = (event: Event) => {
      const { path, content } = (event as CustomEvent).detail
      if (path === activeTab.filePath) handleChange(content)
    }
    window.addEventListener('file-live-content', receive)
    return () => window.removeEventListener('file-live-content', receive)
  }, [!!live, activeTab?.filePath, handleChange])

  const raw = useMemo(() => state.editorMode === 'raw' && articleId == null
    ? rawDocument(content) : null, [state.editorMode, articleId, content])
  const handleRawChange = useCallback((text: string) => {
    handleChange(raw ? raw.restore(text) : text)
  }, [raw, handleChange])

  // ── Typewriter plugin ──
  const isTypewriterModeRef = useRef(state.typewriterMode)
  useEffect(() => {
    isTypewriterModeRef.current = state.typewriterMode
    if (state.typewriterMode && editorView && !editorView.isDestroyed) {
      requestAnimationFrame(() => {
        if (editorView.isDestroyed) return
        const { head } = editorView.state.selection
        const scrollContainer = editorView.dom.closest('.overflow-auto') as HTMLElement
        if (!scrollContainer) return
        try {
          const coords = editorView.coordsAtPos(head)
          const containerRect = scrollContainer.getBoundingClientRect()
          const caretCenterY = (coords.top + coords.bottom) / 2
          const containerCenterY = containerRect.top + containerRect.height / 2
          const offset = caretCenterY - containerCenterY
          if (Math.abs(offset) > 1) scrollContainer.scrollBy({ top: offset })
        } catch {
          const pt = parseFloat(getComputedStyle(editorView.dom).paddingTop) || 0
          scrollContainer.scrollTop = Math.max(0, pt - scrollContainer.clientHeight / 2)
        }
      })
    }
  }, [state.typewriterMode, editorView])

  const isMouseSelectingRef = useRef(false)
  const caretDocY = useRef(-1)

  function updateFocusMaskFromDocY(scrollContainer: HTMLElement) {
    if (state.focusMode !== 'lines' || caretDocY.current < 0) return
    scrollContainer.style.setProperty('--focus-mask-y', `${caretDocY.current - scrollContainer.scrollTop}px`)
  }

  function updateCaretDocY(view: EditorView) {
    const scrollContainer = view.dom.closest('.overflow-auto') as HTMLElement
    if (!scrollContainer) return

    let caretCenterY: number
    const activeEl = document.activeElement as HTMLElement
    if (activeEl && activeEl !== view.dom && scrollContainer.contains(activeEl)) {
      const rect = activeEl.getBoundingClientRect()
      caretCenterY = (rect.top + rect.bottom) / 2
    } else {
      try {
        const coords = view.coordsAtPos(view.state.selection.head)
        caretCenterY = (coords.top + coords.bottom) / 2
      } catch { return }
    }

    const containerRect = scrollContainer.getBoundingClientRect()
    caretDocY.current = (caretCenterY - containerRect.top) + scrollContainer.scrollTop
    updateFocusMaskFromDocY(scrollContainer)
    return { scrollContainer, caretCenterY, containerRect }
  }

  function typewriterScrollToHead(view: EditorView) {
    const result = updateCaretDocY(view)
    if (!result) return
    const { scrollContainer, caretCenterY, containerRect } = result
    const containerCenterY = containerRect.top + containerRect.height / 2
    const offset = caretCenterY - containerCenterY
    if (Math.abs(offset) > 1) {
      scrollContainer.scrollBy({ top: offset, behavior: 'smooth' })
    }
  }

  const typewriterPlugin = useMemo(() => new Plugin({
    props: {
      handleScrollToSelection() {
        return isTypewriterModeRef.current
      },
      handleDOMEvents: {
        mousedown: () => { isMouseSelectingRef.current = true; return false },
        mouseup: (view) => {
          isMouseSelectingRef.current = false
          requestAnimationFrame(() => {
            if (isTypewriterModeRef.current) typewriterScrollToHead(view)
            else updateCaretDocY(view)
          })
          return false
        },
      },
    },
    view() {
      let scrollHandler: (() => void) | null = null
      let scrollContainer: HTMLElement | null = null

      return {
        update(view, prevState) {
          if (!scrollHandler) {
            scrollContainer = view.dom.closest('.overflow-auto') as HTMLElement
            if (scrollContainer) {
              scrollHandler = () => updateFocusMaskFromDocY(scrollContainer!)
              scrollContainer.addEventListener('scroll', scrollHandler, { passive: true })
            }
          }

          const needsUpdate = !view.state.selection.eq(prevState.selection) || !view.state.doc.eq(prevState.doc)
          if (needsUpdate && !isMouseSelectingRef.current) {
            if (isTypewriterModeRef.current) typewriterScrollToHead(view)
            else if (state.focusMode === 'lines') updateCaretDocY(view)
          }
        },
        destroy() {
          if (scrollHandler && scrollContainer) {
            scrollContainer.removeEventListener('scroll', scrollHandler)
          }
        },
      }
    },
  }), [])

  // ── Focus mask-image style ──
  const containerStyle = useMemo((): React.CSSProperties => {
    if (state.focusMode !== 'lines') return { backgroundColor: 'transparent' }
    return {
      backgroundColor: 'transparent',
      maskImage: 'linear-gradient(to bottom, rgba(0,0,0,0.3) calc(var(--focus-mask-y, 50%) - calc(50px * var(--doc-scale, 1))), black calc(var(--focus-mask-y, 50%) - calc(30px * var(--doc-scale, 1))), black calc(var(--focus-mask-y, 50%) + calc(30px * var(--doc-scale, 1))), rgba(0,0,0,0.3) calc(var(--focus-mask-y, 50%) + calc(50px * var(--doc-scale, 1))))',
      WebkitMaskImage: 'linear-gradient(to bottom, rgba(0,0,0,0.3) calc(var(--focus-mask-y, 50%) - calc(50px * var(--doc-scale, 1))), black calc(var(--focus-mask-y, 50%) - calc(30px * var(--doc-scale, 1))), black calc(var(--focus-mask-y, 50%) + calc(30px * var(--doc-scale, 1))), rgba(0,0,0,0.3) calc(var(--focus-mask-y, 50%) + calc(50px * var(--doc-scale, 1))))',
    }
  }, [state.focusMode])

  // ── TOC ──
  const handleTocUpdate = useCallback((toc: any[]) => {
    dispatch({ type: 'SET_ACTIVE_TOC', payload: toc })
  }, [dispatch])

  // ── Search open event ──
  useEffect(() => {
    const handler = () => setShowSearch(true)
    window.addEventListener('editor-open-search', handler)
    return () => window.removeEventListener('editor-open-search', handler)
  }, [])

  // ── Relative link open event ──
  useEffect(() => {
    const handler = async (e: Event) => {
      const { href } = (e as CustomEvent<{ href: string }>).detail
      const [relative, hash] = href.split('#', 2)
      if (articleId) {
        try {
          const result = await api.get<{ path: string }>('/articles/' + articleId + '/relative?working=true&href=' + encodeURIComponent(href))
          const url = new URL(result.path, config.siteUrl)
          if (hash) url.hash = hash
          if (url.origin === new URL(config.siteUrl).origin) window.api.openExternal(url.href)
        } catch { window.alert(t('projectSync.linkError')) }
        return
      }
      const currentFilePath = activeTab?.filePath
      if (!currentFilePath) return

      const dir = window.api?.dirname(currentFilePath)
      if (!dir) return

      let decoded: string
      try { decoded = decodeURIComponent(relative) } catch { return }
      const resolved = window.api?.resolvePath(dir, decoded)
      if (!resolved) return

      if (isMarkdownFile(resolved)) {
        if (hash) {
          const anchor = () => {
            try { document.getElementById(decodeURIComponent(hash))?.scrollIntoView() } catch {}
          }
          window.addEventListener('editor-mode-ready', anchor, { once: true })
          window.setTimeout(() => window.removeEventListener('editor-mode-ready', anchor), 3000)
        }
        const existingTab = state.tabs.find(t => t.filePath === resolved)
        if (existingTab) {
          dispatch({ type: 'SET_ACTIVE_TAB', payload: { tabId: existingTab.id } })
        } else {
          try {
            const fileContent = await window.api.readFile(resolved)
            const fileName = resolved.split(/[/\\]/).pop() || 'Untitled.md'
            dispatch({
              type: 'OPEN_FILE',
              payload: {
                filePath: resolved,
                fileName: fileName,
                content: fileContent,
              }
            })
          } catch (err) {
            console.error('Failed to open relative md file', err)
          }
        }
      } else {
        window.api?.openExternal(resolved)
      }
    }
    window.addEventListener('editor-open-relative-link', handler)
    return () => window.removeEventListener('editor-open-relative-link', handler)
  }, [activeTab?.filePath, state.tabs, dispatch])

  // ── TOC scroll-to event ──
  useEffect(() => {
    const handler = (e: Event) => {
      const { pos } = (e as CustomEvent<{ pos: number }>).detail
      if (!editorView || editorView.isDestroyed) return
      try {
        let domNode: Node | null = null
        try { domNode = editorView.nodeDOM(pos) } catch {}
        if (!domNode) {
          try { domNode = editorView.domAtPos(pos).node } catch {}
        }
        const el = domNode instanceof Element ? domNode : domNode?.parentElement
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      } catch { /* ignore */ }
    }
    window.addEventListener('editor-scroll-to', handler)
    return () => window.removeEventListener('editor-scroll-to', handler)
  }, [editorView])

  // ── TOC scroll-to-suggestion event ──
  useEffect(() => {
    const handler = (e: Event) => {
      const { pos, toPos } = (e as CustomEvent<{ pos: number; toPos?: number }>).detail
      if (!editorView || editorView.isDestroyed) return

      try {
        const docSize = editorView.state.doc.content.size
        const targetPos = Math.min(Math.max(1, pos), docSize)
        let selection
        if (toPos && toPos > targetPos && toPos <= docSize) {
          selection = TextSelection.create(editorView.state.doc, targetPos, toPos)
        } else {
          selection = Selection.near(editorView.state.doc.resolve(targetPos))
        }

        const tr = editorView.state.tr.setSelection(selection)
        editorView.dispatch(tr)
        editorView.focus()
      } catch { /* ignore selection errors */ }

      try {
        let domNode: Node | null = null
        try { domNode = editorView.nodeDOM(pos) } catch {}
        if (!domNode) {
          try { domNode = editorView.domAtPos(pos).node } catch {}
        }

        const el = domNode instanceof Element ? domNode : domNode?.parentElement
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        }
      } catch { /* ignore scroll errors */ }
    }
    window.addEventListener('editor-scroll-to-suggestion', handler)
    return () => window.removeEventListener('editor-scroll-to-suggestion', handler)
  }, [editorView])

  // ── Context menu ──
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null)
  const [ctxSubmenu, setCtxSubmenu] = useState<'table' | 'code' | 'lists' | null>(null)
  const [ctxTable, setCtxTable] = useState<number | null>(null)
  const [tableCols, setTableCols] = useState(3)
  const [tableRows, setTableRows] = useState(3)
  const [codeLang, setCodeLang] = useState('')
  const [showLangDropdown, setShowLangDropdown] = useState(false)
  const langDropdownRef = useRef<HTMLDivElement>(null)

  const CODE_LANGUAGES = [
    'javascript', 'typescript', 'python', 'bash', 'html', 'css', 'json', 'sql',
    'rust', 'go', 'java', 'cpp', 'c', 'ruby', 'php', 'yaml', 'xml', 'diff',
    'markdown', 'dockerfile', 'graphql'
  ]

  // Извлечение слова и диапазона по координатам курсора или текущей позиции
  const getWordAtDocPos = (
    view: EditorView,
    clientX: number,
    clientY: number
  ): { word: string; from: number; to: number } | null => {
    try {
      let pos: number | null = null
      try {
        const posInfo = view.posAtCoords({ left: clientX, top: clientY })
        if (posInfo) pos = posInfo.pos
      } catch { /* ignore */ }

      if (pos == null) {
        pos = view.state.selection.from
      }

      const $pos = view.state.doc.resolve(pos)
      const textblock = $pos.parent
      if (!textblock || !textblock.isTextblock) return null

      const text = textblock.textContent
      const offset = $pos.parentOffset
      if (!text) return null

      const isWordChar = (c: string) => /[\p{L}\p{N}_'-]/u.test(c)

      let start = Math.min(Math.max(0, offset), text.length)
      if (start > 0 && !isWordChar(text[start]) && isWordChar(text[start - 1])) {
        start--
      }
      if (start >= text.length || !isWordChar(text[start])) {
        return null
      }

      while (start > 0 && isWordChar(text[start - 1])) {
        start--
      }
      let end = start
      while (end < text.length && isWordChar(text[end])) {
        end++
      }

      const rawWord = text.slice(start, end).trim()
      const cleanWord = rawWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/u, '')
      if (!cleanWord || cleanWord.length < 1) return null

      const wordFrom = $pos.start() + start
      const wordTo = $pos.start() + end

      return {
        word: cleanWord,
        from: wordFrom,
        to: wordTo,
      }
    } catch {
      return null
    }
  }

  const [ctxMenuMounted, setCtxMenuMounted] = useState(false)
  const [ctxSpellcheck, setCtxSpellcheck] = useState<{
    misspelledWord: string
    dictionarySuggestions: string[]
    range: { from: number; to: number } | null
  } | null>(null)

  const handleContextMenu = async (e: React.MouseEvent) => {
    if (state.editorMode !== 'seamless') return
    const target = e.target as HTMLElement
    if (target && target.closest('.image-block, .media-container, img')) {
      return
    }
    e.preventDefault()
    setCtxTable(null)
    setCtxSubmenu(null)
    setTableCols(3)
    setTableRows(3)
    setCodeLang('')

    let spellcheckInfo: {
      misspelledWord: string
      dictionarySuggestions: string[]
      range: { from: number; to: number } | null
    } | null = null

    if (editorView) {
      // 1. Проверяем, был ли клик по таблице
      try {
        const clickPos = editorView.posAtDOM(e.target as Node, 0)
        const $click = editorView.state.doc.resolve(clickPos)
        for (let d = $click.depth; d > 0; d--) {
          if ($click.node(d).type.name === 'table') {
            setCtxTable($click.before(d))
            setCtxSpellcheck(null)
            setCtxMenu({ x: e.clientX, y: e.clientY })
            return
          }
        }
      } catch { /* ignore */ }

      // 2. Проверяем слово под курсором или выделение для спеллчекера
      try {
        const { from, to } = editorView.state.selection
        let targetWord: string | null = null
        let targetRange: { from: number; to: number } | null = null

        if (from !== to) {
          const selText = editorView.state.doc.textBetween(from, to).trim()
          if (selText && !selText.includes(' ') && !selText.includes('\n')) {
            const clean = selText.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/u, '')
            if (clean) {
              targetWord = clean
              targetRange = { from, to }
            }
          }
        }

        if (!targetWord) {
          const wordAtPos = getWordAtDocPos(editorView, e.clientX, e.clientY)
          if (wordAtPos) {
            targetWord = wordAtPos.word
            targetRange = { from: wordAtPos.from, to: wordAtPos.to }
            try {
              const clickPos = editorView.posAtCoords({ left: e.clientX, top: e.clientY })
              if (clickPos && (clickPos.pos < from || clickPos.pos > to)) {
                editorView.dispatch(editorView.state.tr.setSelection(Selection.near(editorView.state.doc.resolve(clickPos.pos))))
              }
            } catch { /* ignore */ }
          }
        }

        if (targetWord) {
          const isMisspelled = await spellcheckService.isWordMisspelled(targetWord)
          if (isMisspelled) {
            const suggestions = await spellcheckService.getWordSuggestions(targetWord)
            spellcheckInfo = {
              misspelledWord: targetWord,
              dictionarySuggestions: suggestions,
              range: targetRange,
            }
          }
        }
      } catch (err) {
        console.error('Error resolving spellcheck on contextmenu:', err)
      }
    }

    setCtxSpellcheck(spellcheckInfo)
    setCtxMenu({ x: e.clientX, y: e.clientY })
  }


  useEffect(() => {
    if (ctxMenu) {
      setCtxMenuMounted(true)
    } else {
      const timer = setTimeout(() => {
        setCtxMenuMounted(false)
        setCtxSpellcheck(null)
        setCtxSubmenu(null)
        setCtxTable(null)
      }, 100)
      return () => clearTimeout(timer)
    }
  }, [ctxMenu])

  const ctxMenuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!ctxMenu) return
    const handleClickOutside = (e: MouseEvent) => {
      if (e.button === 0) {
        if (ctxMenuRef.current && ctxMenuRef.current.contains(e.target as Node)) {
          return
        }
        setCtxMenu(null)
      }
    }
    window.addEventListener('mousedown', handleClickOutside)
    return () => window.removeEventListener('mousedown', handleClickOutside)
  }, [ctxMenu])

  const closeCtxMenu = () => {
    setCtxMenu(null)
  }

  const handleApplySuggestion = (suggestion: string) => {
    if (!editorView || !ctxSpellcheck?.misspelledWord) return
    const { state: pmState, dispatch } = editorView
    let tr = pmState.tr
    if (ctxSpellcheck.range) {
      tr = tr.insertText(suggestion, ctxSpellcheck.range.from, ctxSpellcheck.range.to)
    } else {
      const { from, to } = pmState.selection
      tr = tr.insertText(suggestion, from, to)
    }
    dispatch(tr.setMeta('spellcheckRefresh', true))
    editorView.focus()
    closeCtxMenu()
  }

  const handleAddToDictionary = async () => {
    if (!ctxSpellcheck?.misspelledWord) return
    const word = ctxSpellcheck.misspelledWord
    spellcheckService.addCustomWord(word)
    await window.api?.addCustomWord(word)
    if (editorView) {
      editorView.dispatch(editorView.state.tr.setMeta('spellcheckRefresh', true))
      editorView.focus()
    }
    closeCtxMenu()
  }

  const handleTableCopy = () => {
    if (!editorView || ctxTable == null) return
    const tr = editorView.state.tr.setSelection(NodeSelection.create(editorView.state.doc, ctxTable))
    editorView.dispatch(tr)
    editorView.dom.focus()
    document.execCommand('copy')
    closeCtxMenu()
  }

  const handleTableCut = () => {
    if (!editorView || ctxTable == null) return
    const tr = editorView.state.tr.setSelection(NodeSelection.create(editorView.state.doc, ctxTable))
    editorView.dispatch(tr)
    editorView.dom.focus()
    document.execCommand('copy')
    deleteTable(editorView.state, editorView.dispatch)
    editorView.focus()
    closeCtxMenu()
  }

  const handleTableEdit = () => {
    if (!editorView || ctxTable == null) return
    editorView.dispatch(editorView.state.tr.setMeta(tableEditPluginKey, ctxTable))
    editorView.focus()
    closeCtxMenu()
  }

  const handleTableDelete = () => {
    if (!editorView || ctxTable == null) return
    deleteTable(editorView.state, editorView.dispatch)
    editorView.focus()
    closeCtxMenu()
  }

  // Вычисление позиции меню с учётом viewport
  const lastMenuStyleRef = useRef<React.CSSProperties | null>(null)
  const ctxMenuStyle = useMemo((): React.CSSProperties | null => {
    if (!ctxMenu) return lastMenuStyleRef.current
    const st: React.CSSProperties = {
      top: ctxMenu.y,
      left: ctxMenu.x,
      minWidth: ctxSubmenu === 'table' ? '260px' : ctxSubmenu === 'code' ? '250px' : '230px',
    }
    lastMenuStyleRef.current = st
    return st
  }, [ctxMenu, ctxSubmenu])

  const applyFormat = (markName: string) => {
    if (!editorView) return
    const mark = (schema.marks as Record<string, unknown>)[markName]
    if (mark) {
      toggleMark(mark as import('prosemirror-model').MarkType)(editorView.state, editorView.dispatch)
      editorView.focus()
    }
    closeCtxMenu()
  }

  const handleClipboard = (action: 'copy' | 'cut' | 'paste') => {
    if (!editorView) return
    editorView.dom.focus()
    document.execCommand(action)
    closeCtxMenu()
  }

  const insertBlockNode = (blockNode: import('prosemirror-model').Node) => {
    if (!editorView) return
    const { $head } = editorView.state.selection

    // Ищем родительский блок
    let blockDepth = -1
    for (let d = $head.depth; d >= 0; d--) {
      const name = $head.node(d).type.name
      if (name === 'paragraph' || name === 'heading' || name === 'code_block' || name === 'math_block') {
        blockDepth = d
        break
      }
    }
    if (blockDepth === -1) return

    const blockStart = $head.before(blockDepth)
    const blockEnd = $head.after(blockDepth)
    const blockNodeAt = editorView.state.doc.nodeAt($head.before(blockDepth))

    // Если блок пустой — заменяем его; иначе вставляем после
    const isEmpty = !blockNodeAt || blockNodeAt.textContent.trim() === ''
    let tr: import('prosemirror-state').Transaction

    if (isEmpty) {
      tr = editorView.state.tr.replaceWith(blockStart, blockEnd, blockNode)
      tr.setSelection(TextSelection.near(tr.doc.resolve(blockStart + 1)))
    } else {
      tr = editorView.state.tr.insert(blockEnd, blockNode)
      tr.setSelection(TextSelection.near(tr.doc.resolve(blockEnd + 1)))
    }

    editorView.dispatch(tr)
    editorView.focus()
    closeCtxMenu()
  }

  const insertTable = () => {
    insertBlockNode(createEmptyTable(tableRows, tableCols))
  }

  const insertCodeBlock = (lang = codeLang) => {
    const codeBlock = schema.nodes.code_block.create({ params: lang })
    insertBlockNode(codeBlock)
  }

  const insertMathBlock = () => {
    const mathBlock = schema.nodes.math_block.create()
    insertBlockNode(mathBlock)
  }

  const formatItems = [
    { label: t('md.sup'), hotkey: 'Ctrl+Shift+/', command: 'sup' },
    { label: t('md.sub'), hotkey: 'Ctrl+Shift+,', command: 'sub' },
    { label: t('editor.format.bold'), hotkey: formatBinding(getBinding(overrides, 'bold')), command: 'strong' },
    { label: t('editor.format.italic'), hotkey: formatBinding(getBinding(overrides, 'italic')), command: 'em' },
    { label: t('editor.format.code'), hotkey: formatBinding(getBinding(overrides, 'inlineCode')), command: 'code' },
    { label: t('editor.format.strikethrough'), hotkey: formatBinding(getBinding(overrides, 'strike')), command: 's' },
    { label: t('editor.format.highlight'), hotkey: formatBinding(getBinding(overrides, 'highlight')), command: 'highlight' },
    { label: t('editor.format.spoiler'), hotkey: '', command: 'spoiler' },
  ]

  const sep = <div className="border-t border-[var(--border-default)] my-1 mx-1.5 opacity-80" />

  const ctxMenuItem = (label: string, hotkey?: React.ReactNode, onClick?: () => void, extraClass?: string) => (
    <div
      onPointerDown={(e) => e.preventDefault()}
      className={`menu-item enabled ${extraClass || ''}`}
      style={{ padding: '6px 12px' }}
      onClick={onClick}
    >
      <span>{label}</span>
      {hotkey && (
        typeof hotkey === 'string'
          ? <span className="text-[10px] text-[var(--text-dim)]">{hotkey}</span>
          : hotkey
      )}
    </div>
  )

  const numInput = (label: string, value: number, setValue: (v: number) => void, min = 1, max = 10) => (
    <div style={{ padding: '6px 12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
      <span className="text-xs text-[var(--text-dim)] w-16">{label}</span>
      <button
        className="w-5 h-5 flex items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--menu-hover-bg)] disabled:opacity-30 text-xs"
        disabled={value <= min}
        onClick={() => setValue(value - 1)}
      >−</button>
      <span className="w-6 text-center text-xs text-[var(--text-secondary)]">{value}</span>
      <button
        className="w-5 h-5 flex items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--menu-hover-bg)] disabled:opacity-30 text-xs"
        disabled={value >= max}
        onClick={() => setValue(value + 1)}
      >+</button>
    </div>
  )

  const tablePreview = useMemo(() => {
    const rows: JSX.Element[] = []
    for (let r = 0; r < tableRows; r++) {
      const cells: JSX.Element[] = []
      for (let c = 0; c < tableCols; c++) {
        cells.push(
          <td key={c} className={`border border-[var(--border-strong)] px-2 py-0.5 text-[11px] ${r === 0 ? 'font-semibold bg-[var(--menu-hover-bg)]' : ''}`}>
            &nbsp;
          </td>
        )
      }
      rows.push(<tr key={r}>{cells}</tr>)
    }
    return rows
  }, [tableCols, tableRows])

  const languagesList = useMemo(() => [
    { label: t('editor.noLanguage'), value: '' },
    ...CODE_LANGUAGES.map((lang) => ({
      label: lang.charAt(0).toUpperCase() + lang.slice(1),
      value: lang,
    }))
  ], [t])

  const isSuggestionActive = articleId != null && (userRole === 'editor' || suggestionModeActive) && state.editorMode === 'seamless'

  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingScrollMapRef = useRef<Map<string, number>>(new Map())
  const activeTabIdRef = useRef(activeTabId)
  activeTabIdRef.current = activeTabId

  const flushScroll = useCallback((tabId: string) => {
    const st = pendingScrollMapRef.current.get(tabId)
    if (st !== undefined) {
      pendingScrollMapRef.current.delete(tabId)
      dispatch({ type: 'SAVE_SCROLL_POSITION', payload: { tabId, scrollTop: st } })
    }
  }, [dispatch])

  const handleScroll = useCallback((st: number) => {
    const tabId = activeTabIdRef.current
    if (!tabId) return
    pendingScrollMapRef.current.set(tabId, st)
    if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current)
    scrollTimeoutRef.current = setTimeout(() => {
      flushScroll(tabId)
    }, 200)
  }, [flushScroll])

  const lastActiveTabForScrollRef = useRef<string | undefined>(activeTabId)
  useEffect(() => {
    const prevTabId = lastActiveTabForScrollRef.current
    if (prevTabId && prevTabId !== activeTabId) {
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current)
      flushScroll(prevTabId)
    }
    lastActiveTabForScrollRef.current = activeTabId
  }, [activeTabId, flushScroll])

  // Resolve the target before the popup covers the click coordinates.
  const clearFormat = useMemo(() => clearInlineAction(editorView, ctxMenu), [editorView, ctxMenu])
  const clearItem = !isSuggestionActive && clearFormat && (
    <button className="menu-item enabled" style={{ padding: '6px 12px' }} onPointerDown={event => event.preventDefault()}
      onClick={() => { clearFormat(); closeCtxMenu() }}>
      <span>{t('editor.menu.clearInline')}</span>
    </button>
  )

  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current)
      const curTabId = activeTabIdRef.current
      if (curTabId) flushScroll(curTabId)
    }
  }, [flushScroll])

  const docScale = (state.documentZoom || 100) / 100
  const docHalfWidth = 430 * docScale
  const leftPos = containerWidth / 2 + docHalfWidth + 16
  const rightPos = 32
  const availableWidth = containerWidth - rightPos - leftPos

  const showRightSidebar = availableWidth >= 180 && containerWidth >= 900

  return (
    <div
      ref={containerRef}
      className="theme-editor-background flex-1 flex flex-col overflow-hidden bg-[var(--bg-base)] rounded-[inherit] relative"
      onContextMenu={handleContextMenu}
      onClick={() => closeCtxMenu()}
    >
      {changeImageSrcTarget && (
        <ChangeImageSourceModal
          currentSrc={changeImageSrcTarget.src}
          onClose={() => setChangeImageSrcTarget(null)}
          onApply={handleChangeImageSource}
        />
      )}

      {state.editorMode !== 'raw' && showSearch && editorView && (
        <SearchBar view={editorView} onClose={() => setShowSearch(false)} />
      )}

      {state.editorMode === 'raw' && showSearch && rawTextarea && activeTab && (
        <RawSearchBar
          textarea={rawTextarea}
          content={raw?.text ?? content}
          onMatchChange={setRawSearchMatch}
          onClose={() => setShowSearch(false)}
        />
      )}

      <DesktopEditor
        key={localAccount ?? 'guest'}
        tab={activeTab}
        tabs={state.tabs}
        content={raw?.text ?? content}
        editorMode={state.editorMode}
        sharedTasks={activeTab?.edition?.shared_tasks}
        onChange={state.editorMode === 'raw' ? handleRawChange : handleChange}
        useDefaultCommandShortcuts={false}
        menuShortcut={(id, event) => {
          const binding = getBinding(overrides, id as ShortcutId)
          if (event && eventShortcut(event) !== binding) return ''
          return formatBinding(binding)
        }}
        textZoom={state.textZoom}
        documentZoom={state.documentZoom}
        readOnly={isReadOnly}
        collaboration={collab.config ?? undefined}
        userRole={live ? live.role : articleId != null ? userRole : null}
        userId={user?.id}
        userNickname={user?.nickname || ''}
        suggestionModeActive={isSuggestionActive}
        onEditorView={(v) => setEditorView(v)}
        onRawTextarea={setRawTextarea}
        rawSearchMatch={rawSearchMatch}
        className={state.typewriterMode ? 'typewriter-mode' : ''}
        focusMode={state.focusMode}
        onTocUpdate={(tocItems, sugItems) => {
          handleTocUpdate(tocItems)
          if (sugItems) setSuggestions(previous =>
            previous.length === sugItems.length && sugItems.every((item, index) => {
              const old = previous[index]
              return item.id === old.id && item.type === old.type && item.authorName === old.authorName &&
                item.text === old.text && item.pos === old.pos && item.toPos === old.toPos
            }) ? previous : sugItems)
        }}
        extraPlugins={[typewriterPlugin, searchPlugin, ...(window.__TAURI__ ? [selectionDrag] : [])]}
        resolveImageSrc={resolveImageSrc}
        containerStyle={containerStyle}
        scrollTop={activeTab?.scrollTop}
        onScroll={handleScroll}
      />

      {showAddNoteModal && (
        <AddNoteModal
          isOpen={showAddNoteModal}
          onClose={() => setShowAddNoteModal(false)}
          onSubmit={handleAddNoteSubmit}
        />
      )}

      {/* Контекстные меню */}
      {ctxMenuMounted && ctxTable !== null && (
        <ContextPopup
          ref={ctxMenuRef}
          className={`fixed bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-lg shadow-xl z-50 py-0.5 flex flex-col text-[12px] text-[var(--text-secondary)] ${
            ctxMenu ? 'animate-in fade-in zoom-in-95 duration-100 ease-out' : 'animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards'
          }`}
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {clearItem}
          {ctxMenuItem(t('editor.table.copy'), undefined, handleTableCopy)}
          {!isSuggestionActive && (
            <>
              {ctxMenuItem(t('md.edit'), undefined, () => { closeCtxMenu(); if (editorView) editMarkdown(editorView, ctxMenu) })}
              {ctxMenuItem(t('editor.table.cut'), undefined, handleTableCut)}
              {ctxMenuItem(t('editor.table.edit'), undefined, handleTableEdit)}
              {ctxMenuItem(t('editor.table.delete'), undefined, handleTableDelete)}
            </>
          )}
        </ContextPopup>
      )}

      {ctxMenuMounted && !ctxSubmenu && ctxTable === null && (
        <ContextPopup
          ref={ctxMenuRef}
          className={`fixed bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-lg shadow-xl z-50 py-0.5 flex flex-col text-[12px] text-[var(--text-secondary)] ${
            ctxMenu ? 'animate-in fade-in zoom-in-95 duration-100 ease-out' : 'animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards'
          }`}
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {/* Спеллчекер: варианты исправлений и добавление в словарь */}
          {ctxSpellcheck?.misspelledWord && (
            <>
              {ctxSpellcheck.dictionarySuggestions.length > 0 && (
                <>
                  {ctxSpellcheck.dictionarySuggestions.slice(0, 5).map((suggestion) => (
                    <div
                      key={suggestion}
                      className="menu-item enabled font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                      style={{ padding: '6px 12px' }}
                      onClick={() => handleApplySuggestion(suggestion)}
                    >
                      <span>{suggestion}</span>
                    </div>
                  ))}
                  {sep}
                </>
              )}
              {ctxMenuItem(t('editor.menu.addToDictionary'), undefined, handleAddToDictionary)}
              {sep}
            </>
          )}

          {clearItem}
          {ctxMenuItem(t('editor.menu.copy'), 'Ctrl+C', () => handleClipboard('copy'))}
          {ctxMenuItem(t('editor.menu.cut'), 'Ctrl+X', () => handleClipboard('cut'))}
          {ctxMenuItem(t('editor.menu.paste'), 'Ctrl+V', () => handleClipboard('paste'))}
          {!isSuggestionActive && (
            <>
              {sep}
              {ctxMenuItem(t('md.insert'), '/', () => { closeCtxMenu(); openInsertMenu(editorView) })}
              {ctxMenuItem(t('md.edit'), undefined, () => { closeCtxMenu(); if (editorView) editMarkdown(editorView, ctxMenu) })}
              {formatItems.map((item) => (
                <div
                  key={item.command}
                  className="menu-item enabled"
                  style={{ padding: '6px 12px' }}
                  onClick={() => applyFormat(item.command)}
                >
                  <span>{item.label}</span>
                  <span className="text-[10px] text-[var(--text-dim)]">{item.hotkey}</span>
                </div>
              ))}
              {sep}
              {ctxMenuItem(t('editor.menu.listsAndQuotes'), <ChevronRight size={13} className="text-[var(--text-dim)]" />, () => setCtxSubmenu('lists'))}
              {ctxMenuItem(t('editor.menu.createTable'), <ChevronRight size={13} className="text-[var(--text-dim)]" />, () => setCtxSubmenu('table'))}
              {ctxMenuItem(t('editor.menu.createCodeBlock'), <ChevronRight size={13} className="text-[var(--text-dim)]" />, () => setCtxSubmenu('code'))}
              {ctxMenuItem(t('editor.menu.createMathBlock'), undefined, insertMathBlock)}
            </>
          )}
          {isSuggestionActive && (
            <>
              {sep}
              {ctxMenuItem(t('editor.menu.createNote'), formatBinding(getBinding(overrides, 'note')), () => {
                closeCtxMenu()
                setShowAddNoteModal(true)
              })}
            </>
          )}
        </ContextPopup>
      )}

      {ctxMenuMounted && ctxSubmenu === 'lists' && (
        <ContextPopup
          ref={ctxMenuRef}
          className={`fixed bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-lg shadow-xl z-50 py-1 flex flex-col text-[12px] text-[var(--text-secondary)] ${
            ctxMenu ? 'animate-in fade-in zoom-in-95 duration-100 ease-out' : 'animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards'
          }`}
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {ctxMenuItem(t('common.back'), undefined, () => setCtxSubmenu(null))}
          {sep}
          {listAndQuoteActions.map(({ label, command }) => (
            <button
              key={label}
              type="button"
              className="menu-item enabled"
              style={{ padding: '6px 12px' }}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                closeCtxMenu()
                if (!editorView) return
                command(editorView.state, editorView.dispatch)
                editorView.focus()
              }}
            >
              {t(label)}
            </button>
          ))}
        </ContextPopup>
      )}

      {ctxMenuMounted && ctxSubmenu === 'table' && (
        <ContextPopup
          ref={ctxMenuRef}
          className={`fixed bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-lg shadow-xl z-50 py-1 flex flex-col text-[12px] text-[var(--text-secondary)] ${
            ctxMenu ? 'animate-in fade-in zoom-in-95 duration-100 ease-out' : 'animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards'
          }`}
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {ctxMenuItem(t('common.back'), undefined, () => setCtxSubmenu(null))}
          {sep}
          {numInput(t('editor.table.columns'), tableCols, setTableCols)}
          {numInput(t('editor.table.rows'), tableRows, setTableRows)}
          {sep}
          <div className="overflow-x-auto" style={{ padding: '6px 12px' }}>
            <table className="w-full border-collapse border border-[var(--border-strong)]">
              <tbody>{tablePreview}</tbody>
            </table>
          </div>
          {sep}
          <div style={{ padding: '4px 12px' }}>
            <button
              className="w-full py-1.5 rounded text-white text-xs font-medium hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)' }}
              onClick={insertTable}
            >{t('common.create')}</button>
          </div>
        </ContextPopup>
      )}

      {ctxMenuMounted && ctxSubmenu === 'code' && (
        <ContextPopup
          ref={ctxMenuRef}
          className={`fixed bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-lg shadow-xl z-50 py-1 flex flex-col text-[12px] text-[var(--text-secondary)] ${
            ctxMenu ? 'animate-in fade-in zoom-in-95 duration-100 ease-out' : 'animate-out fade-out zoom-out-95 duration-100 ease-in fill-mode-forwards'
          }`}
          style={ctxMenuStyle ?? undefined}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {ctxMenuItem(t('common.back'), undefined, () => setCtxSubmenu(null))}
          {sep}
          <div style={{ padding: '6px 12px' }}>
            <span className="text-[11px] text-[var(--text-dim)]">{t('editor.code.language')}</span>
            <div className="relative mt-1" ref={langDropdownRef}>
              <input
                className="w-full bg-[var(--bg-base)] border border-[var(--border-strong)] rounded px-2 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--text-dim)]"
                placeholder={t('editor.noLanguage')}
                value={codeLang}
                onChange={(e) => setCodeLang(e.target.value)}
                onFocus={() => setShowLangDropdown(true)}
                onBlur={() => setTimeout(() => setShowLangDropdown(false), 200)}
              />
              {showLangDropdown && (
                <div className="absolute left-0 right-0 top-full mt-0.5 max-h-40 overflow-y-auto bg-[var(--bg-elevated)] backdrop-blur-xl border border-[var(--border-strong)] rounded-lg shadow-xl z-[60] animate-in fade-in zoom-in-95 duration-100 ease-out">
                  {languagesList.filter(l => !codeLang || l.label.toLowerCase().includes(codeLang.toLowerCase()) || l.value.includes(codeLang)).map((l) => (
                    <div
                      key={l.value}
                      className="menu-item enabled text-xs"
                      style={{ padding: '6px 12px' }}
                      onMouseDown={() => { setCodeLang(l.value); setShowLangDropdown(false) }}
                    >{l.label}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
          {sep}
          <div style={{ padding: '4px 12px' }} className="flex gap-2">
            <button
              className="flex-1 py-1.5 rounded text-white text-xs font-medium hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)' }}
              onClick={() => insertCodeBlock()}
            >{t('common.create')}</button>
            {codeLang && (
              <button
                className="flex-1 py-1.5 rounded bg-[var(--bg-base)] border border-[var(--border-strong)] text-[var(--text-secondary)] text-xs hover:bg-[var(--menu-hover-bg)]"
                onClick={() => insertCodeBlock('')}
              >{t('editor.noLanguage')}</button>
            )}
          </div>
        </ContextPopup>
      )}

      {zoomToast && (
        <div
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-lg backdrop-blur-md text-xs animate-in fade-in zoom-in-95 duration-150"
          style={{ padding: '6px 14px' }}
        >
          {zoomToast.type === 'app' && <Monitor size={14} className="text-[var(--accent)] shrink-0" />}
          {zoomToast.type === 'text' && <Type size={14} className="text-[var(--accent)] shrink-0" />}
          {zoomToast.type === 'document' && <FileText size={14} className="text-[var(--accent)] shrink-0" />}
          <span>
            {zoomToast.type === 'app' && `Интерфейс: ${zoomToast.percent}%`}
            {zoomToast.type === 'text' && `Текст: ${zoomToast.percent}%`}
            {zoomToast.type === 'document' && `Документ: ${zoomToast.percent}%`}
          </span>
        </div>
      )}

      {showRightSidebar ? (
        <div
          style={{
            right: '32px',
            width: `${Math.min(280, availableWidth)}px`,
            maxWidth: '280px',
            top: '16px',
            bottom: (state.showStats && state.statsLayoutMode === 'right') ? '84px' : '24px',
          }}
          className="absolute z-30 pointer-events-auto"
        >
          <TableOfContents
            variant="sidebar"
            toc={state.activeToc}
            suggestions={suggestions}
            tocLayoutMode={state.tocLayoutMode}
          />
        </div>
      ) : (
        <TableOfContents
          variant="floating"
          toc={state.activeToc}
          suggestions={suggestions}
          tocLayoutMode={state.tocLayoutMode}
          showStats={state.showStats}
        />
      )}

      {state.showStats && state.statsLayoutMode === 'right' && (
        <StatsToast mode="right" containerWidth={containerWidth} />
      )}

      {codeLangPicker && (
        <CodeBlockLangPopover
          currentLang={codeLangPicker.currentLang}
          rect={codeLangPicker.rect}
          onSelect={handleSelectCodeLang}
          onClose={() => setCodeLangPicker(null)}
          t={t}
        />
      )}

      {imageContextMenu && imageContextMenu.visible && (
        <ContextPopup
          className="fixed z-50 bg-[var(--bg-elevated)] border border-[var(--border-default)] rounded-lg shadow-xl flex flex-col backdrop-blur-xl"
          style={{
            top: imageContextMenu.y,
            left: imageContextMenu.x,
            minWidth: '200px',
            padding: '4px 0',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="menu-item enabled text-left w-full"
            style={{ padding: '6px 12px', border: 'none', background: 'transparent' }}
            onClick={() => {
              handleCopyImage(imageContextMenu.src)
              setImageContextMenu(null)
            }}
          >
            <span>{t('image.contextMenu.copy') || 'Copy Image'}</span>
          </button>

          <button
            className="menu-item enabled text-left w-full"
            style={{ padding: '6px 12px', border: 'none', background: 'transparent' }}
            onClick={() => {
              setChangeImageSrcTarget({ pos: imageContextMenu.pos, src: imageContextMenu.src })
              setImageContextMenu(null)
            }}
          >
            <span>{t('image.contextMenu.changeSource') || 'Change Source'}</span>
          </button>
          
          {!imageContextMenu.src.startsWith('data:') && (
            <button
              className="menu-item enabled text-left w-full"
              style={{ padding: '6px 12px', border: 'none', background: 'transparent' }}
              onClick={() => {
                navigator.clipboard.writeText(imageContextMenu.src)
                setImageContextMenu(null)
              }}
            >
              <span>{t('image.contextMenu.copyLink') || 'Copy Image Link'}</span>
            </button>
          )}

          {!imageContextMenu.src.startsWith('data:') && (
            <button
              className="menu-item enabled text-left w-full"
              style={{ padding: '6px 12px', border: 'none', background: 'transparent' }}
              onClick={() => {
                handleEmbedImage(imageContextMenu.src, imageContextMenu.pos)
                setImageContextMenu(null)
              }}
            >
              <span>{t('image.contextMenu.embed') || 'Embed in document'}</span>
            </button>
          )}

          {isOnlineArticle && (
            <button
              className="menu-item enabled text-left w-full"
              style={{ padding: '6px 12px', border: 'none', background: 'transparent' }}
              onClick={() => {
                handleUploadImage(imageContextMenu.src, imageContextMenu.pos)
                setImageContextMenu(null)
              }}
            >
              <span>{t('image.contextMenu.uploadToTypeClub') || 'Upload to type-club.ru'}</span>
            </button>
          )}

          {isLocalFile && (
            <button
              className="menu-item enabled text-left w-full"
              style={{ padding: '6px 12px', border: 'none', background: 'transparent' }}
              onClick={() => {
                handleSaveLocally(imageContextMenu.src, imageContextMenu.pos)
                setImageContextMenu(null)
              }}
            >
              <span>{t('image.contextMenu.saveLocally') || 'Save Locally'}</span>
            </button>
          )}
        </ContextPopup>
      )}
    </div>
  )
}

const POPULAR_LANGUAGES = [
  'javascript', 'typescript', 'python', 'bash', 'html', 'css', 'json', 'mermaid',
  'markdown', 'sql', 'cpp', 'c', 'csharp', 'java', 'go', 'rust', 'ruby', 'php',
  'yaml', 'xml', 'dockerfile', 'graphql', 'diff', 'latex'
]

function CodeBlockLangPopover({
  currentLang,
  rect,
  onSelect,
  onClose,
  t,
}: {
  currentLang: string
  rect: { top: number; left: number; bottom: number; right: number }
  onSelect: (lang: string) => void
  onClose: () => void
  t: (key: any) => string
}) {
  const [search, setSearch] = useState(currentLang || '')
  const popoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const handleScroll = (e: Event) => {
      if (popoverRef.current && popoverRef.current.contains(e.target as Node)) {
        return
      }
      onClose()
    }
    window.addEventListener('mousedown', handleDown)
    window.addEventListener('keydown', handleKey)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      window.removeEventListener('mousedown', handleDown)
      window.removeEventListener('keydown', handleKey)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [onClose])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return POPULAR_LANGUAGES
    return POPULAR_LANGUAGES.filter(l => l.toLowerCase().includes(q))
  }, [search])

  const top = Math.min(window.innerHeight - 280, rect.bottom + 6)
  const left = Math.max(12, Math.min(window.innerWidth - 230, rect.left))

  return (
    <div
      ref={popoverRef}
      className="fixed z-50 bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-lg shadow-2xl flex flex-col backdrop-blur-xl"
      style={{
        top,
        left,
        width: '220px',
        padding: '8px 10px',
        gap: '6px',
        boxSizing: 'border-box',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        style={{
          fontSize: '11px',
          fontWeight: 600,
          color: 'var(--text-dim)',
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
          padding: '2px 4px',
        }}
      >
        {t('editor.code.language')}
      </div>
      <input
        type="text"
        autoFocus
        value={search}
        placeholder={t('editor.noLanguage')}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            onSelect(search.trim())
          }
        }}
        className="w-full bg-[var(--bg-input)] border border-[var(--border-default)] rounded text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
        style={{ padding: '6px 10px', boxSizing: 'border-box' }}
      />
      <div
        className="max-h-44 overflow-y-auto flex flex-col"
        style={{ gap: '2px', paddingRight: '2px' }}
      >
        <button
          className={`text-left text-xs rounded hover:bg-[var(--bg-hover)] transition-colors ${
            !search ? 'font-semibold text-[var(--accent)]' : 'text-[var(--text-secondary)]'
          }`}
          style={{ padding: '6px 12px', border: 'none', background: 'transparent', cursor: 'pointer' }}
          onClick={() => onSelect('')}
        >
          {t('editor.noLanguage')}
        </button>
        {filtered.map((lang) => (
          <button
            key={lang}
            className={`text-left text-xs rounded hover:bg-[var(--bg-hover)] transition-colors ${
              lang === currentLang ? 'font-semibold text-[var(--accent)] bg-[var(--bg-active)]' : 'text-[var(--text-secondary)]'
            }`}
            style={{
              padding: '6px 12px',
              border: 'none',
              background: lang === currentLang ? 'var(--bg-active)' : 'transparent',
              cursor: 'pointer',
            }}
            onClick={() => onSelect(lang)}
          >
            {lang}
          </button>
        ))}
      </div>
      {search.trim() && !filtered.includes(search.trim().toLowerCase()) && (
        <button
          className="w-full rounded bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] transition-colors"
          style={{ padding: '6px 12px', border: 'none', cursor: 'pointer', marginTop: '4px' }}
          onClick={() => onSelect(search.trim())}
        >
          {search.trim()}
        </button>
      )}
    </div>
  )
}

