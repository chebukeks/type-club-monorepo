import { createRequire } from 'node:module'
import * as original from './docxPlan.ts'
import type { ExportToken, Run } from './docxPlan.ts'
import MarkdownIt from 'markdown-it'
import texmath from 'markdown-it-texmath'
import katex from 'katex'
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  PageNumber,
  Footer,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  Math as DocxMath,
  MathRun as DocxMathRun,
} from 'docx'

export interface DocxExportOptions {
  preset?: 'standard' | 'gost'
  title?: string
}

function loadPlanner(): typeof original {
  if (process.env.TYPE_CLUB_RUST_EXPORT !== '1') return original
  try {
    const native: typeof original = createRequire(import.meta.url)('../rust/docx-plan/index.cjs')
    return {
      cleanExportMarkdown(markdown) {
        try {
          return native.cleanExportMarkdown(markdown)
        } catch {
          return original.cleanExportMarkdown(markdown)
        }
      },
      planDocx(tokens, gost) {
        try {
          return native.planDocx(tokens, gost)
        } catch {
          return original.planDocx(tokens, gost)
        }
      },
    }
  } catch (error) {
    console.warn('Rust DOCX planner unavailable, using TypeScript', error)
    return original
  }
}

const planner = loadPlanner()

/**
 * Преобразует Markdown-документ в бинарный буфер .docx (Word)
 * с поддержкой формул (OMML Math), таблиц, списков, цитат, блоков кода и профиля ГОСТ 7.32 / 2.105.
 */
export async function markdownToDocxBuffer(
  markdown: string,
  options: DocxExportOptions = {}
): Promise<Buffer> {
  const preset = options.preset || 'standard'
  const isGost = preset === 'gost'

  // Настройки шрифтов и геометрии
  const bodyFont = isGost ? 'Times New Roman' : 'Calibri'
  const bodySize = isGost ? 28 : 22 // в half-points: 28 = 14pt, 22 = 11pt
  const bodyLineSpacing = isGost ? 360 : 276 // 360 = 1.5 строки, 276 = 1.15 строки
  const bodyAlignment = isGost ? AlignmentType.JUSTIFIED : AlignmentType.LEFT
  const firstLineIndent = isGost ? 709 : undefined // 1.25 см = 709 twips

  // Поля страницы
  const pageMargins = isGost
    ? {
        left: 1701, // 30 мм (ГОСТ 7.32)
        right: 567, // 10 мм
        top: 1134, // 20 мм
        bottom: 1134, // 20 мм
      }
    : {
        left: 1440, // 25.4 мм (1 дюйм)
        right: 1440,
        top: 1440,
        bottom: 1440,
      }

  const md = new MarkdownIt({
    html: false,
    breaks: true,
    linkify: true,
  })
  md.use(texmath, { engine: katex, delimiters: 'dollars' })

  // Передаём только поля, которые используются при экспорте.
  const tokens: ExportToken[] = md.parse(planner.cleanExportMarkdown(markdown), {}).map(token => ({
    type: token.type,
    content: token.content,
    tag: token.tag,
    ...(token.children && { children: token.children.map(({ type, content }) => ({ type, content })) }),
  }))
  const docElements: (Paragraph | Table)[] = []

  function renderRuns(runs: Run[], base: { italic?: boolean, bold?: boolean, size?: number }) {
    return runs.map(run => {
      if (run.kind === 'math') {
        return new DocxMath({ children: [new DocxMathRun(run.text)] })
      }
      if (run.kind !== 'text') {
        return new TextRun({
          text: run.text,
          style: 'Code',
          font: 'Consolas',
          size: isGost ? 24 : 20,
          shading: isGost ? undefined : { fill: 'F3F4F6' },
        })
      }
      return new TextRun({
        text: run.text,
        font: bodyFont,
        size: base.size || bodySize,
        bold: run.marks.includes('bold') || base.bold,
        italics: run.marks.includes('italic') || base.italic,
        strike: run.marks.includes('strike') || undefined,
        color: isGost ? '000000' : undefined,
      })
    })
  }

  for (const block of planner.planDocx(tokens, isGost)) {
    switch (block.kind) {
      case 'heading': {
        const { level: levelNum, text: headingText } = block
        const headingLevels = [
          HeadingLevel.HEADING_1,
          HeadingLevel.HEADING_2,
          HeadingLevel.HEADING_3,
          HeadingLevel.HEADING_4,
          HeadingLevel.HEADING_5,
          HeadingLevel.HEADING_6,
        ]
        const headingLevel = headingLevels[levelNum - 1] || HeadingLevel.HEADING_1

        docElements.push(
          new Paragraph({
            heading: headingLevel,
            alignment: isGost && levelNum === 1 ? AlignmentType.CENTER : AlignmentType.LEFT,
            indent: isGost && levelNum > 1 ? { firstLine: 709 } : undefined,
            spacing: {
              before: isGost ? (levelNum === 1 ? 360 : 240) : 240,
              after: isGost ? (levelNum === 1 ? 240 : 180) : 120,
              line: bodyLineSpacing,
            },
            children: [
              new TextRun({
                text: headingText,
                font: bodyFont,
                bold: true,
                size: isGost
                  ? (levelNum === 1 ? 32 : 28)
                  : (levelNum === 1 ? 36 : levelNum === 2 ? 28 : 24),
                color: isGost ? '000000' : levelNum === 1 ? '1F4E79' : levelNum === 2 ? '2F5597' : '333333',
              }),
            ],
          })
        )
        break
      }

      case 'code': {
        docElements.push(
          new Paragraph({
            style: 'CodeBlock',
            spacing: { before: 0, after: 0, line: 240 },
            shading: isGost ? undefined : { fill: 'F4F5F7' },
            border: isGost
              ? undefined
              : {
                  left: { style: BorderStyle.SINGLE, size: 12, color: 'D0D5DD' },
                },
            children: [
              new TextRun({
                text: block.text,
                font: 'Consolas',
                size: isGost ? 22 : 19,
              }),
            ],
          })
        )
        break
      }

      case 'math': {
        docElements.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 180, after: 180, line: 240 },
            children: [
              new DocxMath({
                children: [new DocxMathRun(block.text)],
              }),
            ],
          })
        )
        break
      }

      case 'bullet':
      case 'ordered':
      case 'quote':
      case 'paragraph': {
        const children = renderRuns(block.runs, { italic: block.quote })
        if (block.kind === 'bullet' || block.kind === 'ordered') {
          docElements.push(
            new Paragraph({
              numbering: {
                reference:
                  block.kind === 'bullet'
                    ? isGost
                      ? 'gost-bullet'
                      : 'default-bullet'
                    : 'default-numbering',
                level: 0,
              },
              spacing: { before: 40, after: 40, line: bodyLineSpacing },
              alignment: bodyAlignment,
              children,
            })
          )
        } else if (block.kind === 'quote') {
          docElements.push(
            new Paragraph({
              style: 'Quote',
              spacing: { before: 120, after: 120, line: bodyLineSpacing },
              indent: { left: 709 },
              border: {
                left: { style: BorderStyle.SINGLE, size: 24, color: isGost ? '000000' : '4F81BD' },
              },
              children,
            })
          )
        } else {
          // Обычный абзац текста
          docElements.push(
            new Paragraph({
              alignment: bodyAlignment,
              indent: firstLineIndent ? { firstLine: firstLineIndent } : undefined,
              spacing: {
                before: isGost ? 0 : 80,
                after: isGost ? 0 : 80,
                line: bodyLineSpacing,
              },
              children,
            })
          )
        }
        break
      }

      case 'table': {
        const rows = block.rows.map(({ header, cells }) => new TableRow({
          tableHeader: header,
          children: cells.map(runs => new TableCell({
            shading: header && !isGost ? { fill: 'F9FAFB' } : undefined,
            children: [
              new Paragraph({
                alignment: header ? AlignmentType.CENTER : AlignmentType.LEFT,
                spacing: { before: 40, after: 40, line: 240 },
                children: renderRuns(runs, { bold: header, size: isGost ? 24 : 20 }),
              }),
            ],
          })),
        }))
        docElements.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }))
        break
      }

      case 'hr': {
        docElements.push(
          new Paragraph({
            spacing: { before: 180, after: 180 },
            border: {
              bottom: { style: BorderStyle.SINGLE, size: 6, color: isGost ? '000000' : 'CCCCCC' },
            },
            children: [],
          })
        )
        break
      }

      default:
        break
    }
  }

  // Создаем секцию документа Word
  const doc = new Document({
    styles: {
      paragraphStyles: [
        {
          id: 'CodeBlock',
          name: 'CodeBlock',
          basedOn: 'Normal',
          next: 'Normal',
          run: { font: 'Consolas' },
        },
        {
          id: 'Quote',
          name: 'Quote',
          basedOn: 'Normal',
          next: 'Normal',
          run: { italics: true },
        },
      ],
      characterStyles: [
        {
          id: 'Code',
          name: 'Code',
          run: { font: 'Consolas' },
        },
      ],
    },
    numbering: {
      config: [
        {
          reference: 'default-bullet',
          levels: [
            {
              level: 0,
              format: 'bullet',
              text: '\u2022',
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: {
                  indent: { left: 709, hanging: 360 },
                },
              },
            },
          ],
        },
        {
          reference: 'gost-bullet',
          levels: [
            {
              level: 0,
              format: 'bullet',
              text: '\u2013', // en-dash тире по ГОСТ 7.32 п. 6.7
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: {
                  indent: { left: 709, hanging: 360 },
                },
              },
            },
          ],
        },
        {
          reference: 'default-numbering',
          levels: [
            {
              level: 0,
              format: 'decimal',
              text: '%1.',
              alignment: AlignmentType.LEFT,
              style: {
                paragraph: {
                  indent: { left: 709, hanging: 360 },
                },
              },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            margin: pageMargins,
          },
        },
        footers: isGost
          ? {
              default: new Footer({
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [
                      new TextRun({
                        children: [PageNumber.CURRENT],
                        font: 'Times New Roman',
                        size: 28, // 14pt по центру (ГОСТ 7.32)
                        color: '000000',
                      }),
                    ],
                  }),
                ],
              }),
            }
          : undefined,
        children: docElements.length > 0 ? docElements : [new Paragraph({ text: '' })],
      },
    ],
  })

  return await Packer.toBuffer(doc)
}
