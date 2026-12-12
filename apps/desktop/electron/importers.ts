import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import JSZip from 'jszip'
import mammoth from 'mammoth'

import { cleanPdfText as cleanPdfTextTs } from './pdfText.ts'
import * as documentText from './documentText.ts'

const requireModule = createRequire(import.meta.url)

type Converter = (text: string) => string

function loadNative(enabled: boolean, modulePath: string): Partial<Record<string, Converter>> {
  if (!enabled) return {}
  try {
    return requireModule(modulePath)
  } catch (error) {
    console.warn('Rust module unavailable, using TypeScript', modulePath, error)
    return {}
  }
}

function withFallback(native: Converter | undefined, original: Converter): Converter {
  if (typeof native !== 'function') return original
  return text => {
    try {
      return native(text)
    } catch {
      // Unpaired UTF-16 surrogates and deeply nested OMML stay in TypeScript.
      return original(text)
    }
  }
}

const pdf = loadNative(process.env.TYPE_CLUB_RUST_PDF === '1', '../rust/pdf-text/index.cjs')
const documents = loadNative(process.env.TYPE_CLUB_RUST_DOCS === '1', '../rust/document-text/index.cjs')

export const cleanPdfText = withFallback(pdf.cleanPdfText, cleanPdfTextTs)
export const ommlToLatex = withFallback(documents.ommlToLatex, documentText.ommlToLatex)
export const mammothHtmlToMarkdown = withFallback(documents.mammothHtmlToMarkdown, documentText.mammothHtmlToMarkdown)

/**
 * Предобработка document.xml внутри docx архива:
 * Преобразует уравнения Office OpenXML Math (<m:oMath>, <m:oMathPara>) в текстовые формулы LaTeX,
 * чтобы Mammoth не терял их при парсинге в HTML.
 */
export async function preprocessDocxMath(buffer: Buffer): Promise<Buffer> {
  try {
    const zip = await JSZip.loadAsync(buffer)
    const docXmlFile = zip.file('word/document.xml')
    if (!docXmlFile) return buffer

    let xml = await docXmlFile.async('string')

    // Обработка строго абзац за абзацем во избежание захвата соседних параграфов
    xml = xml.replace(/<w:p\b[\s\S]*?<\/w:p>/g, (pXml) => {
      if (!pXml.includes('<m:oMath')) return pXml

      const isCentered = pXml.includes('<w:jc w:val="center"/>') || pXml.includes('<m:oMathPara')
      const nonMathText = pXml
        .replace(/<w:pPr\b[\s\S]*?<\/w:pPr>/g, '')
        .replace(/<m:oMath\b[\s\S]*?<\/m:oMath>/g, '')
        .replace(/<m:oMathPara\b[\s\S]*?<\/m:oMathPara>/g, '')
        .replace(/<[^>]+>/g, '')
        .trim()

      // Если в абзаце нет текста кроме формулы (или формула выровнена по центру) — это блочная формула
      if ((isCentered || !nonMathText) && !nonMathText) {
        return pXml.replace(/<m:oMath\b[\s\S]*?>([\s\S]*?)<\/m:oMath>/g, (_, inner) => {
          const tex = ommlToLatex(inner)
          return `<w:r><w:t xml:space="preserve">$$\n${tex}\n$$</w:t></w:r>`
        })
      }

      // Иначе — строчная (инлайн) формула
      return pXml.replace(/<m:oMath\b[\s\S]*?>([\s\S]*?)<\/m:oMath>/g, (_, inner) => {
        const tex = ommlToLatex(inner)
        return `<w:r><w:t xml:space="preserve">$${tex}$</w:t></w:r>`
      })
    })

    zip.file('word/document.xml', xml)
    return await zip.generateAsync({ type: 'nodebuffer' })
  } catch (err) {
    console.error('Ошибка в preprocessDocxMath:', err)
    return buffer
  }
}

/**
 * Импорт PDF-файла из буфера
 */
export async function importPdfBuffer(buffer: Buffer): Promise<string> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PDFParse } = requireModule('pdf-parse')
    const parser = new PDFParse({ data: buffer })
    const result = await parser.getText()
    await parser.destroy()
    return cleanPdfText(result.text || '')
  } catch (err) {
    console.error('Ошибка импорта PDF:', err)
    throw new Error(`Не удалось прочитать PDF-документ: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Импорт DOCX-файла из буфера с сохранением формул, таблиц, стилей и извлечением картинок в base64
 */
export async function importDocxBuffer(buffer: Buffer): Promise<string> {
  try {
    // 1. Извлекаем формулы из OMML XML
    const preprocessedBuffer = await preprocessDocxMath(buffer)

    
    const options = {
      styleMap: [
        "p[style-name='CodeBlock'] => pre > code:fresh",
        "p[style-name='Quote'] => blockquote:fresh",
        "r[style-name='Code'] => code",
      ],
      convertImage: mammoth.images.imgElement(async (element: any) => {
        const base64 = await element.read('base64')
        return {
          src: `data:${element.contentType};base64,${base64}`,
        }
      }),
    }
    const result = await mammoth.convertToHtml({ buffer: preprocessedBuffer }, options)
    return mammothHtmlToMarkdown(result.value || '')
  } catch (err) {
    console.error('Ошибка импорта DOCX:', err)
    throw new Error(`Не удалось сконвертировать Word-документ (.docx): ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Импорт HTML-файла из буфера в Markdown
 */
export function importHtmlBuffer(buffer: Buffer): string {
  const html = buffer.toString('utf-8')
  return mammothHtmlToMarkdown(html)
}

/**
 * Импорт TXT-файла из буфера (UTF-8 с обработкой BOM)
 */
export function importTxtBuffer(buffer: Buffer): string {
  // Проверка на UTF-8 BOM (0xEF, 0xBB, 0xBF)
  let start = 0
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    start = 3
  }
  return buffer.subarray(start).toString('utf-8')
}

/**
 * Универсальный импорт любого поддерживаемого файла по пути
 */
export async function importFileFromPath(filePath: string): Promise<{ fileName: string; content: string }> {
  const ext = path.extname(filePath).toLowerCase()
  const baseName = path.basename(filePath, ext)
  const targetName = `${baseName}.md`

  const buffer = fs.readFileSync(filePath)
  let content = ''

  switch (ext) {
    case '.docx':
      content = await importDocxBuffer(buffer)
      break
    case '.html':
    case '.htm':
      content = importHtmlBuffer(buffer)
      break
    case '.pdf':
      content = await importPdfBuffer(buffer)
      break
    case '.txt':
      content = importTxtBuffer(buffer)
      break
    case '.md':
    case '.markdown':
      content = buffer.toString('utf-8')
      break
    default:
      // Попытка прочитать как текст
      content = buffer.toString('utf-8')
      break
  }

  return {
    fileName: targetName,
    content,
  }
}
