import { useState, useMemo, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import {
  X,
  FileText,
  Code2,
  FileSpreadsheet,
  AlignLeft,
  Download,
  BookOpen,
} from 'lucide-react'
import { useEditor } from '../context/EditorContext'
import { articlesApi } from '../api'
import { exportBook } from '../utils/books'
import { exportLatex, type TexOptions } from '../utils/latex'
import { exportNotebook } from '../utils/notebook'
import { generateExportHtml, readerMarkdown, splitContents, stripMarkdown } from '@type-club/editor'

export type ExportFormat = 'pdf' | 'docx' | 'html' | 'txt' | 'ipynb' | 'tex' | 'fb2' | 'epub'

interface ExportModalProps {
  onClose: () => void
}

function Segments<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: [T, string][]
  onChange: (value: T) => void
}) {
  return <div role="group" aria-label={label}>
    <div>{label}</div>
    <div className="export-segments">
      {options.map(([id, name]) => <button key={id} type="button" aria-pressed={id === value}
        onClick={() => onChange(id)}>{name}</button>)}
    </div>
  </div>
}

export function ExportModal({ onClose }: ExportModalProps) {
  const { state, t } = useEditor()
  const activeTab = state.tabs.find((tab) => tab.id === state.activeTabId)
  const content = activeTab?.content || ''
  const defaultBaseName = activeTab?.fileName || (state.language === 'ru' ? 'Документ' : 'Document')

  const [format, setFormat] = useState<ExportFormat>('pdf')

  const [notes, setNotes] = useState<'end' | 'page'>('end')
  const referencesTitle = t('export.references')
  const [book, setBook] = useState({ title: defaultBaseName.replace(/\.md$/i, ''), author: '', language: String(state.language), depth: 6 })
  const [tex, setTex] = useState<TexOptions>({ paper: 'a4paper', size: '11pt', numbered: false })
  const isBook = format === 'epub' || format === 'fb2'
  const field = 'export-field'

  // PDF options
  const [pdfPageSize, setPdfPageSize] = useState<'A4' | 'Letter'>('A4')
  const [pdfLandscape, setPdfLandscape] = useState<boolean>(false)
  const [pdfPreset, setPdfPreset] = useState<'light' | 'dark' | 'gost'>('light')
  const [pdfPageNumbers, setPdfPageNumbers] = useState<boolean>(true)

  // HTML options
  const [htmlTheme, setHtmlTheme] = useState<'light' | 'dark'>('dark')

  // DOCX options
  const [docxPreset, setDocxPreset] = useState<'standard' | 'gost'>('standard')

  // TXT options
  const [stripMd, setStripMd] = useState<boolean>(true)

  const [isExporting, setIsExporting] = useState<boolean>(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const overlayMouseDownRef = useRef(false)

  // Закрытие по клавише Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    overlayMouseDownRef.current = e.target === e.currentTarget
  }

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && overlayMouseDownRef.current) {
      onClose()
    }
    overlayMouseDownRef.current = false
  }

  // Превью для HTML / PDF
  const previewHtml = useMemo(() => {
    if (format === 'html') {
      return generateExportHtml(content, { theme: htmlTheme, title: defaultBaseName })
    }
    if (format === 'pdf') {
      if (pdfPreset === 'gost') {
        return generateExportHtml(content, { preset: 'gost', notes, referencesTitle, title: defaultBaseName })
      }
      return generateExportHtml(content, { theme: pdfPreset, notes, referencesTitle, title: defaultBaseName })
    }
    return ''
  }, [content, format, htmlTheme, pdfPreset, defaultBaseName, notes, referencesTitle])

  const textPreview = useMemo(() => {
    if (!isBook && format !== 'docx') return ''
    return stripMarkdown(splitContents(readerMarkdown(content)).body)
      .replace(/^(\s*\d+)\\\.(?=\s)/gm, '$1.')
  }, [isBook, format, content])

  const previewTxt = useMemo(() => {
    if (format === 'txt') {
      return stripMd ? stripMarkdown(splitContents(content).body) : splitContents(content).body
    }
    return ''
  }, [content, format, stripMd])

  const source = useMemo(() => {
    try {
      if (format === 'tex') return exportLatex(readerMarkdown(content), { ...tex, notes, referencesTitle })
      if (format === 'ipynb') return exportNotebook(splitContents(readerMarkdown(content)).body)
      return ''
    } catch {
      return null
    }
  }, [format, content, tex, notes, referencesTitle])

  const handleExport = async () => {
    setIsExporting(true)
    setErrorMessage(null)
    try {
      if (activeTab?.articleId && !(await articlesApi.get(activeTab.articleId)).can_download) {
        setErrorMessage(t('publish.downloadDenied'))
        return
      }
      let success = false

      if (format === 'pdf') {
        const html = previewHtml
        success = await window.api.exportPdf(html, defaultBaseName, {
          documentPath: activeTab?.filePath,
          pageSize: pdfPageSize,
          landscape: pdfLandscape,
          pageNumbers: pdfPageNumbers,
        })
      } else if (format === 'html') {
        const html = generateExportHtml(content, { theme: htmlTheme, title: defaultBaseName })
        success = await window.api.exportHtml(html, defaultBaseName)
      } else if (format === 'docx') {
        success = await window.api.exportDocx(content, defaultBaseName, {
          preset: docxPreset, notes, referencesTitle,
          title: defaultBaseName,
        })
      } else if (format === 'epub' || format === 'fb2') {
        const data = exportBook(readerMarkdown(content), format, { ...book, notes, referencesTitle })
        success = await window.api.exportSource(data, defaultBaseName, format)
      } else if (format === 'tex' || format === 'ipynb') {
        if (source !== null) success = await window.api.exportSource(source, defaultBaseName, format)
      } else if (format === 'txt') {
        const txt = stripMd ? stripMarkdown(splitContents(content).body) : splitContents(content).body
        success = await window.api.exportTxt(txt, defaultBaseName)
      }

      if (success) {
        onClose()
      }
    } catch (err) {
      console.error('Ошибка при экспорте:', err)
      setErrorMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setIsExporting(false)
    }
  }

  const formats: { id: ExportFormat; label: string; ext: string; icon: typeof FileText }[] = [
    { id: 'pdf', label: 'PDF', ext: '.pdf', icon: FileText },
    { id: 'epub', label: 'EPUB', ext: '.epub', icon: BookOpen },
    { id: 'fb2', label: 'FB2', ext: '.fb2', icon: BookOpen },
    { id: 'docx', label: 'Word', ext: '.docx', icon: FileSpreadsheet },
    { id: 'html', label: 'HTML', ext: '.html', icon: Code2 },
    { id: 'ipynb', label: 'Jupyter', ext: '.ipynb', icon: BookOpen },
    { id: 'tex', label: 'LaTeX', ext: '.tex', icon: Code2 },
    { id: 'txt', label: t('export.format') === 'Формат' ? 'Текст' : 'Text', ext: '.txt', icon: AlignLeft },
  ]

  return createPortal(
    <div
      className="modal-overlay animate-in fade-in duration-150 ease-out"
      onMouseDown={handleOverlayMouseDown}
      onClick={handleOverlayClick}
    >
      <div
        className="modal-panel export-panel animate-in zoom-in-95 duration-150 ease-out"
        style={{
          width: 'calc(100vw - 32px)',
          maxWidth: '1280px',
          height: 'min(900px, 92dvh)',
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          color: 'var(--text-primary)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Шапка */}
        <div
          className="flex items-center justify-between border-b border-[var(--border-default)] select-none shrink-0"
          style={{ padding: '16px 20px' }}
        >
          <div className="flex items-center" style={{ gap: '12px' }}>
            <div
              className="w-8 h-8 rounded-lg bg-[var(--accent)]/10 text-[var(--accent)] flex items-center justify-center shrink-0 border border-[var(--accent)]/20"
            >
              <Download size={18} />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)] leading-tight">{t('export.title')}</h2>
              <p className="text-[11.5px] text-[var(--text-dim)] truncate" style={{ maxWidth: 'min(420px, 52vw)', marginTop: '2px' }}>{defaultBaseName}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--text-dim)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            title={t('common.close') || 'Close'}
          >
            <X size={16} />
          </button>
        </div>

        {/* Форматы (вкладки) */}
        <div
          className="export-formats flex items-center border-b border-[var(--border-default)] bg-[var(--bg-surface)] select-none shrink-0"
          style={{ padding: '8px 20px', gap: '8px' }}
        >
          {formats.map((f) => {
            const Icon = f.icon
            const active = format === f.id
            return (
              <button
                key={f.id}
                aria-pressed={active}
                title={f.label + " (" + f.ext + ")"}
                onPointerDown={e => e.preventDefault()}
                onClick={() => { setErrorMessage(null); setFormat(f.id) }}
                className={`flex items-center rounded-lg text-[12px] font-medium transition-all cursor-pointer ${
                  active
                    ? 'bg-[var(--accent)] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
                style={{ padding: '6px 9px', gap: '8px' }}
              >
                <Icon size={14} />
                <span>{f.label}</span>
              </button>
            )
          })}
        </div>

        {/* Тело модального окна: Настройки (слева) + Предпросмотр (справа) */}
        <div className="export-body flex flex-1 overflow-hidden">
          {/* Левая колонка: Настройки выбранного формата */}
          <div
            className="export-settings"
          >
            {(isBook || ['tex', 'docx', 'pdf'].includes(format)) && /\[\^[^\s\[\]]+\]:/.test(content) && <div>
              <label>{t('export.notes')}
                <select className={field} value={notes} onChange={event => setNotes(event.target.value === 'page' ? 'page' : 'end')}>
                  <option value="end">{t('export.notesEnd')}</option>
                  <option value="page">{t(isBook ? 'export.notesBook' : 'export.notesPage')}</option>
                </select>
              </label>
              {format === 'pdf' && notes === 'page' && <p className="mt-2">{t('export.notesPrint')}</p>}
              {isBook && notes === 'page' && <p className="mt-2">{t('export.notesHint')}</p>}
            </div>}
            {isBook && <>
              {(['title', 'author'] as const).map(key => <label key={key}>
                {t(key === 'title' ? 'export.bookTitle' : 'export.author')}
                <input className={field} value={book[key]} required={key === 'title'}
                  onChange={e => setBook({ ...book, [key]: e.target.value })} />
              </label>)}
              <label>{t('export.languageBook')}
                <select className={field} value={book.language} onChange={e => setBook({ ...book, language: e.target.value })}>
                  {['ru', 'en', 'es', 'de', 'fr', 'it', 'pt', 'uk', 'zh', 'ja'].map(code =>
                    <option key={code} value={code}>{new Intl.DisplayNames([state.language], { type: 'language' }).of(code)}</option>)}
                </select>
              </label>
              <label>{t('export.depth')}
                <select className={field} value={book.depth} onChange={e => setBook({ ...book, depth: Number(e.target.value) })}>
                  {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n === 1 ? 'H1' : 'H1 – H' + n}</option>)}
                </select>
              </label>
              <p>{t('export.imagesText')}</p>
            </>}
            {format === 'tex' && <>
              <label>{t('export.paper')}
                <select className={field} value={tex.paper} onChange={e => setTex({ ...tex, paper: e.target.value as TexOptions['paper'] })}>
                  <option value="a4paper">A4</option><option value="letterpaper">Letter</option>
                </select>
              </label>
              <label>{t('export.sizeTex')}
                <select className={field} value={tex.size} onChange={e => setTex({ ...tex, size: e.target.value as TexOptions['size'] })}>
                  {['10pt', '11pt', '12pt'].map(size => <option key={size}>{size}</option>)}
                </select>
              </label>
              <label><input type="checkbox" checked={tex.numbered} onChange={e => setTex({ ...tex, numbered: e.target.checked })} /> {t('export.numbered')}</label>
            </>}
            {format === 'pdf' && <>
              <Segments label={t('export.pageSize')} value={pdfPageSize} onChange={setPdfPageSize}
                options={[['A4', 'A4'], ['Letter', 'Letter']]} />
              <Segments label={t('export.orientation')} value={pdfLandscape ? 'landscape' : 'portrait'}
                onChange={value => setPdfLandscape(value === 'landscape')}
                options={[['portrait', t('export.portrait')], ['landscape', t('export.landscape')]]} />
              <Segments label={t('export.theme')} value={pdfPreset} onChange={setPdfPreset}
                options={[['light', t('export.themeLight')], ['dark', t('export.themeDark')], ['gost', 'ГОСТ']]} />
              <label><input type="checkbox" checked={pdfPageNumbers} onChange={e => setPdfPageNumbers(e.target.checked)} />
                {t('export.pageNumbers')}</label>
            </>}
            {format === 'docx' && <>
              <Segments label={t('export.preset')} value={docxPreset} onChange={setDocxPreset}
                options={[['standard', t('export.presetStandard')], ['gost', t('export.presetGost')]]} />
              <p>{t(docxPreset === 'gost' ? 'export.presetGostDesc' : 'export.presetStandardDesc')}</p>
            </>}
            {format === 'html' && <>
              <Segments label={t('export.theme')} value={htmlTheme} onChange={setHtmlTheme}
                options={[['light', t('export.themeLight')], ['dark', t('export.themeDark')]]} />
              <p>{t('export.htmlNotice')}</p>
            </>}
            {format === 'txt' && <>
              <label><input type="checkbox" checked={stripMd} onChange={e => setStripMd(e.target.checked)} />
                {t('export.stripMarkdown')}</label>
              <p>{t('export.stripMarkdownDesc')}</p>
            </>}
            {(format === 'tex' || format === 'ipynb') && (
              <p>{t(format === 'tex' ? 'export.texHint' : 'export.notebookHint')}</p>
            )}
            {source === null && <p role="alert">{t('export.sourceError')}</p>}
            {errorMessage && (
              <div
                className="bg-red-500/10 border border-red-500/20 text-red-400 rounded-lg text-xs leading-relaxed"
                style={{ padding: '10px 14px' }}
              >
                {errorMessage}
              </div>
            )}
          </div>

          {/* Правая колонка: Живой предпросмотр */}
          <div className="export-preview flex-1 flex flex-col bg-[var(--bg-base)] overflow-hidden">
            <div
              className="export-canvas flex-1 overflow-auto flex items-center justify-center"
              style={{ padding: '16px' }}
            >
              {/* Для HTML и PDF рендерим iframe с готовым HTML */}
              {isBook && <article className="w-full h-full overflow-auto bg-white text-black rounded-lg p-6 whitespace-pre-wrap break-words">
                <small>{t('export.textPreview')} · {book.language.toUpperCase()}</small>
                <h2 className="text-xl font-bold my-2">{book.title}</h2><i>{book.author}</i>
                <p className="mt-4">{textPreview}</p>
              </article>}
              {(format === 'html' || format === 'pdf') && (
                <iframe
                  title="Export Preview"
                  srcDoc={previewHtml}
                  className="w-full h-full border border-[var(--border-default)] rounded-lg shadow-xs bg-white"
                  sandbox="allow-scripts"
                />
              )}

              {/* Для Word отображаем стилизованный блок документа */}
              {format === 'docx' && (
                <div
                  className="w-full h-full overflow-y-auto bg-white text-black rounded-lg border border-[var(--border-default)] shadow-xs"
                  style={{
                    padding: '24px',
                    fontFamily: docxPreset === 'gost' ? '"Times New Roman", serif' : 'Calibri, sans-serif',
                    fontSize: docxPreset === 'gost' ? '14pt' : '11pt',
                    lineHeight: docxPreset === 'gost' ? '1.5' : '1.15',
                    textAlign: docxPreset === 'gost' ? 'justify' : 'left',
                  }}
                >
                  <div className="max-w-xl mx-auto" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <h1
                      style={{
                        fontSize: docxPreset === 'gost' ? '16pt' : '18pt',
                        fontWeight: 'bold',
                        textAlign: docxPreset === 'gost' ? 'center' : 'left',
                        color: docxPreset === 'gost' ? '#000000' : '#1F4E79',
                        marginBottom: '12pt',
                      }}
                    >
                      {defaultBaseName.replace(/\.md$/i, '')}
                    </h1>
                    <div className="whitespace-pre-wrap text-black/90">
                      {textPreview}
                    </div>
                  </div>
                </div>
              )}

              {(format === 'txt' || format === 'tex' || format === 'ipynb') && (
                <div
                  className="w-full h-full bg-[var(--bg-surface)] rounded-lg border border-[var(--border-default)] overflow-auto"
                  style={{ padding: '16px' }}
                >
                  <pre className="font-mono text-xs whitespace-pre-wrap text-[var(--text-primary)] leading-relaxed">
                    {(format === 'txt' ? previewTxt : source) || (
                      <span className="text-[var(--text-dim)] italic">
                        {state.language === 'ru' ? 'Документ пуст' : 'Document is empty'}
                      </span>
                    )}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Подвал */}
        <div
          className="flex items-center justify-end border-t border-[var(--border-default)] bg-[var(--bg-surface)] select-none shrink-0"
          style={{ padding: '14px 20px', gap: '10px' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            style={{ padding: '8px 16px' }}
          >
            {t('export.cancel')}
          </button>
          <button
            type="button"
            disabled={isExporting || source === null || (isBook && !book.title.trim())}
            onClick={handleExport}
            className="flex items-center rounded-xl text-[12.5px] font-semibold bg-[var(--accent)] hover:brightness-110 text-white shadow-xs transition-all disabled:opacity-50 cursor-pointer"
            style={{ padding: '8px 20px', gap: '8px' }}
          >
            <Download size={14} />
            <span>{isExporting ? '...' : t('export.btn')}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
