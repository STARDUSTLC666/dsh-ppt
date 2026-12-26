#! /usr/bin/env node
/**
 * deck-core.mjs —— dsh-ppt 零依赖演示文稿核心协调引擎。
 * 能力：Markdown / 结构化 slides → deck.html / deck.pptx / deck.json（纯 Node 内置模块）。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { deflateRawSync, deflateSync } from 'node:zlib'
import { buildZip, crc32Buf, fail } from './deck-utils.mjs'
import * as deckMedia from './deck-media.mjs'
import { computePaceBudget, renderDelivery, renderHandoutMarkdown, renderOnePagerHtml } from './deck-delivery.mjs'
import { renderDataView } from './deck-data-view.mjs'
import { normalizeVisual, visualHtmlStyle, visualShapeXml, VISUAL_CSS } from './deck-visual.mjs'
import { resolveTemplateMasterForSlide, adaptThemeForMasterSurface, roleThemeCssVarsInline, remapShapesXmlToSafeZone, mapBoxToSafeZone, renderMasterLayerHtml, safeInsetsHtmlPaddingStyle, TEMPLATE_MASTER_CSS, buildNativeMasterPptxSupport, buildOverlayMasterPptxSupport, buildPptxScrimShapeXml } from './deck-template-master.mjs'
import { containsLatexMath, looksLikeRawLatex, unwrapOuterMathDelimiters, splitMathSegments, parseLatexMath, astToMathMl, latexToMathMl, astToOmml, latexToOmml, astToOoxmlInlineRuns, has2dMathConstruct, measureMathAst, fitFormulaBoxIn } from './deck-math.mjs'
import { THEMES, THEME_IDS, CHROME_STYLES, DEFAULT_THEME, SMART_DEFAULT_THEME, resolveTheme, resolveChromeStyle, listThemes, CURATED_MASTER_PRESETS, listMasterPresets, deriveBrandedTheme, sanitizeAbsorbedTheme, pptxFontName, pptxEastAsianFont, contrastRatio, ensureContrast, hexToRgba, renderThemeSvg as renderThemeSvgBase, renderThemePreviewHtml as renderThemePreviewHtmlBase, buildThemePreview as buildThemePreviewBase } from './deck-themes.mjs'
import { CORE_LAYOUTS, LAYOUT_ALIASES, normalizeImageBrief, EMU_W, EMU_H, escapeXml, escapeHtml, stripInlineMarkdown, cleanRichText, parseInlineRuns, renderInlineHtml, computeTextFit, normalizeSlideItems, resolveEffectiveItems, formatSourceLine, computeBadgePillWidth, roundRectAdj, ooxmlShape, ooxmlCustGeomShape, ooxmlMathShape, ooxmlConnector, ooxmlRichParagraph, getChromeConfig, computeMockupGeometry, parseHarveyValue, computeMarimekkoModel, computeSankeyLayout, partitionValueChainItems, computeSwotModel, extractMermaidSource, detectMermaidMode, parseMermaidFlowchart, layoutMermaidFlowchart, parseMermaidSequence, layoutMermaidSequence, compileMermaidSlide, renderMermaidPptx, renderMermaidHtml, renderSlideChromePptx, renderCoreSlidePptx, renderCoreSlideHtml, LAYOUT_CSS, buildLayoutCss, EXEC_CHART_LAYOUTS, computeIssueTreeModel, computeTreemapModel, computeGaugeModel, computePricingModel } from './deck-layouts.mjs'

export { buildZip, THEMES, THEME_IDS, CHROME_STYLES, DEFAULT_THEME, SMART_DEFAULT_THEME, resolveTheme, resolveChromeStyle, listThemes, CURATED_MASTER_PRESETS, listMasterPresets, deriveBrandedTheme, sanitizeAbsorbedTheme, pptxFontName, pptxEastAsianFont, contrastRatio, ensureContrast, hexToRgba, CORE_LAYOUTS, LAYOUT_ALIASES, escapeXml, escapeHtml, stripInlineMarkdown, cleanRichText, parseInlineRuns, renderInlineHtml, computeTextFit, normalizeSlideItems, resolveEffectiveItems, formatSourceLine, computeBadgePillWidth, roundRectAdj, ooxmlCustGeomShape, ooxmlMathShape, ooxmlConnector, getChromeConfig, parseHarveyValue, computeMarimekkoModel, computeSankeyLayout, partitionValueChainItems, computeSwotModel, extractMermaidSource, detectMermaidMode, parseMermaidFlowchart, layoutMermaidFlowchart, parseMermaidSequence, layoutMermaidSequence, compileMermaidSlide, renderMermaidPptx, renderMermaidHtml, renderSlideChromePptx, containsLatexMath, looksLikeRawLatex, unwrapOuterMathDelimiters, splitMathSegments, parseLatexMath, astToMathMl, latexToMathMl, astToOmml, latexToOmml, astToOoxmlInlineRuns, has2dMathConstruct, measureMathAst, fitFormulaBoxIn, buildLayoutCss, EXEC_CHART_LAYOUTS, computeIssueTreeModel, computeTreemapModel, computeGaugeModel, computePricingModel }

function readDeckVersion() {
  for (const file of ['../../../package.json', '../package.json']) {
    try {
      const pkg = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
      if (['dsh-ppt', 'dsh-ppt-skill'].includes(pkg.name) && String(pkg.version ?? '').trim()) return String(pkg.version).trim()
    } catch {}
  }
  return '0.0.0'
}
export const DECK_VERSION = readDeckVersion()

// ---------------------------------------------------------------------------
// Bounded LRU Cache Helpers & WebP Fallback PNG
// ---------------------------------------------------------------------------

function lruGet(map, key) {
  if (!map.has(key)) return undefined
  const val = map.get(key)
  map.delete(key)
  map.set(key, val)
  return val
}
function lruSet(map, key, val, max = 256) {
  if (map.has(key)) map.delete(key)
  else if (map.size >= max) map.delete(map.keys().next().value)
  map.set(key, val)
  return val
}

const MEDIA_ENTRY_CACHE = new Map()
const PPTX_SLIDE_CACHE = new Map()
const HTML_SLIDE_CACHE = new Map()
const EMU_PER_IN = 914400
const FRAMING_LAYOUTS = new Set(['cover', 'closing', 'section'])
const safeCssFont = (v, fb = 'sans-serif') => String(v || fb).replace(/[<>{};\r\n]/g, '').trim() || fb

function hexToRgbTuple(hexColor, fallback = [226, 232, 240]) {
  const clean = String(hexColor ?? '').replace('#', '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)]
}

/** Aspect-preserving theme-tinted PNG fallback frame for PowerPoint/WPS/LibreOffice when source is WebP. */
export function buildWebpFallbackPng(srcWidth, srcHeight, theme) {
  const aspect = srcWidth > 0 && srcHeight > 0 ? srcWidth / srcHeight : 16 / 9
  const maxDim = 96
  const w = aspect >= 1 ? maxDim : Math.max(16, Math.round(maxDim * aspect))
  const h = aspect >= 1 ? Math.max(16, Math.round(maxDim / aspect)) : maxDim
  const bg = hexToRgbTuple(theme?.tokens?.surface1 || theme?.palette?.panel, [241, 245, 249])
  const border = hexToRgbTuple(theme?.palette?.accent, [30, 58, 138])
  const stripe = hexToRgbTuple(theme?.tokens?.hairline || theme?.palette?.muted, [148, 163, 184])
  const rowStride = 1 + w * 4, raw = Buffer.alloc(h * rowStride)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const off = y * rowStride + 1 + x * 4
      const rgb = (x < 2 || y < 2 || x >= w - 2 || y >= h - 2 || (x >= Math.floor(w * 0.32) && x <= Math.floor(w * 0.68) && y >= Math.floor(h * 0.42) && y <= Math.floor(h * 0.58)))
        ? border : (Math.abs((x / w) - (y / h)) < 0.025 ? stripe : bg)
      raw[off] = rgb[0]; raw[off + 1] = rgb[1]; raw[off + 2] = rgb[2]; raw[off + 3] = 255
    }
  }
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii'), len = Buffer.allocUnsafe(4), crc = Buffer.allocUnsafe(4)
    len.writeUInt32BE(data.length, 0)
    crc.writeUInt32BE(crc32Buf(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
}

// ---------------------------------------------------------------------------
// 多语言 UI 文案与参数解析
// ---------------------------------------------------------------------------

export const LANGUAGES = {
  zh: { id: 'zh', attr: 'zh-CN', ui: { slide: '第', of: '/ 共', theme: '主题', help: '← → 翻页 · F 全屏 · G 总览 · S 备注 · V/P 演讲者', coverKicker: '开场', pointKicker: '要点', statementKicker: '核心观点', quoteKicker: '金句', tableKicker: '数据', continuation: '（续）', notesLabel: '演讲者备注', notesToggle: '备注', closingTitle: '谢谢', closingSubtitle: '讨论与问答', generatedBy: '由 dsh-ppt 生成', overviewToggle: '总览', presenterToggle: '演讲者', presenterLabel: '演讲者视图 · Presenter view', helpTitle: '快捷键 · Shortcuts', noNotes: '（本页无备注）', closeLabel: '关闭', currentLabel: '当前页 · Current', nextLabel: '下一页 · Next', timerLabel: '计时 · Timer', presenterHint: '备注：未开演讲者窗口时按 S 显示在顶部；打开后只在演讲者窗口显示，观众看不到', wrapHint: '已环绕到', popupBlocked: '浏览器拦截了演讲者窗口，请允许弹出窗口后按 V 重试', fullscreenUnavailable: '当前窗口无法进入全屏，请在浏览器中独立打开演示文件后重试。', notesCloseLabel: '关闭备注', overviewHint: '点击缩略图跳页，方向键切换，Enter 进入，Esc 退出' } },
  en: { id: 'en', attr: 'en-US', ui: { slide: 'Slide', of: '/', theme: 'Theme', help: '← → navigate · F fullscreen · G overview · S notes · V/P presenter', coverKicker: 'Opening', pointKicker: 'Key point', statementKicker: 'Core idea', quoteKicker: 'Quote', tableKicker: 'Data', continuation: ' (continued)', notesLabel: 'Speaker notes', notesToggle: 'Notes', closingTitle: 'Thank You', closingSubtitle: 'Discussion & Q&A', generatedBy: 'Generated with dsh-ppt', overviewToggle: 'Overview', presenterToggle: 'Presenter', presenterLabel: 'Presenter view', helpTitle: 'Keyboard shortcuts', noNotes: '(No notes on this slide)', closeLabel: 'Close', currentLabel: 'Current', nextLabel: 'Next', timerLabel: 'Timer', presenterHint: 'Notes: S shows them on top until a presenter window is open; afterwards only in the presenter window.', wrapHint: 'Wrapped to', popupBlocked: 'The presenter window was blocked. Allow pop-ups and press V to retry.', fullscreenUnavailable: 'Fullscreen is unavailable here. Open the presentation in a browser tab and try again.', notesCloseLabel: 'Close notes', overviewHint: 'Click a thumbnail to jump; arrows move, Enter opens, Esc exits' } },
  bilingual: { id: 'bilingual', attr: 'zh-CN', ui: { slide: '第', of: '/ 共', theme: '主题 · Theme', help: '← → 翻页 · F 全屏 · G 总览 · S 备注 · V/P 演讲者', coverKicker: '开场 · Opening', pointKicker: '要点 · Key point', statementKicker: '核心观点 · Core Idea', quoteKicker: '金句 · Quote', tableKicker: '数据 · Data', continuation: '（续 · continued）', notesLabel: '演讲者备注 · Speaker notes', notesToggle: '备注 · Notes', closingTitle: '谢谢 · Thank You', closingSubtitle: '讨论与问答 · Q&A', generatedBy: '由 dsh-ppt 生成 · Generated with dsh-ppt', overviewToggle: '总览 · Overview', presenterToggle: '演讲者 · Presenter', presenterLabel: '演讲者视图 · Presenter view', helpTitle: '快捷键 · Shortcuts', noNotes: '（本页无备注 · No notes on this slide）', closeLabel: '关闭 · Close', currentLabel: '当前页 · Current', nextLabel: '下一页 · Next', timerLabel: '计时 · Timer', presenterHint: '备注：未开演讲者窗口时按 S 显示在顶部；打开后只在演讲者窗口显示 · Notes: S shows on top until a presenter window is open', wrapHint: '已环绕到 · Wrapped to', popupBlocked: '浏览器拦截了演讲者窗口 · Presenter window blocked; allow pop-ups and press V', fullscreenUnavailable: '当前窗口无法全屏，请独立打开演示文件 · Open this presentation in a browser tab for fullscreen.', notesCloseLabel: '关闭备注 · Close notes', overviewHint: '点击缩略图跳页 · Click to jump, arrows move, Enter opens, Esc exits' } },
}

export function resolveLanguage(input) {
  const id = String(input ?? 'zh').trim().toLowerCase()
  const language = LANGUAGES[id]
  if (!language) fail('未知语言 "' + id + '"，可选：zh / en / bilingual')
  return language
}

export function resolveMotion(input) {
  if (input === undefined || input === null || input === '' || input === true || input === 'on') return true
  if (input === false || input === 'off') return false
  fail('未知 motion 值 "' + String(input) + '"，可选：on / off（默认 on）')
}

export const renderThemeSvg = (input, lang = 'zh') => renderThemeSvgBase(input, lang, DECK_VERSION)
export const renderThemePreviewHtml = (lang = 'zh') => renderThemePreviewHtmlBase(lang, DECK_VERSION)
export const buildThemePreview = (options = {}) => buildThemePreviewBase(options, resolveLanguage, DECK_VERSION)

// ---------------------------------------------------------------------------
// 文本与文件名工具
// ---------------------------------------------------------------------------

export function clampInt(value, fallback, min, max) {
  const n = typeof value === 'number' ? Math.trunc(value) : fallback
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

const WINDOWS_RESERVED_FILE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
export function sanitizeFileName(input) {
  const base = String(input ?? 'deck').toWellFormed().trim().replace(/[\uFFFE\uFFFF]/g, '-').replace(/\.(html?|pptx|json)$/i, '')
  let cleaned = base
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  if (WINDOWS_RESERVED_FILE_NAME.test(cleaned)) cleaned = 'deck-' + cleaned
  return cleaned.slice(0, 120).replace(/[-.]+$/, '') || 'deck'
}

const DECK_ARTIFACT_EXTENSIONS = ['.html', '.pptx', '.json']
export function resolveDeckFileName(outputDir, requestedFileName, overwrite) {
  const existing = new Set(readdirSync(outputDir).map((n) => n.toLowerCase()))
  const isAvailable = (cand) => DECK_ARTIFACT_EXTENSIONS.every((ext) => !existing.has((cand + ext).toLowerCase()))
  if (overwrite || isAvailable(requestedFileName)) return requestedFileName
  for (let i = 1; i < 1000; i += 1) {
    const candidate = requestedFileName + '-' + i
    if (isAvailable(candidate)) return candidate
  }
  fail('找不到可用的输出文件名（同名前缀超过 999 个），请更换 fileName 或显式允许 overwrite。')
}

export function splitSentences(value) {
  const text = String(value ?? '').trim()
  if (!text) return []
  const parts = text.split(/(?<=[。！？])|(?<=[.!?…])\s+/).map((p) => p.trim()).filter(Boolean)
  return parts.length ? parts : [text]
}

export function truncate(value, max) {
  const text = String(value ?? '').trim()
  return text.length <= max ? text : text.slice(0, max - 1).replace(/\s+\S*$/, '') + '…'
}

function chunk(items, size) {
  const out = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

// ---------------------------------------------------------------------------
// Markdown → deck
// ---------------------------------------------------------------------------

const createSection = (heading = '', level = 0, coverOnly = false) => ({
  heading, level, coverOnly, bullets: [], paragraphs: [], quote: [], table: null, notes: [],
  directive: null, formula: '', mermaid: '', code: '', codeLang: '', takeaway: '', source: '',
})
const splitTableRow = (line) => { const m = /^\|(.+)\|$/.exec(line.trim()); return m ? m[1].split('|').map((c) => c.trim()) : null }
const isTableSeparator = (cells) => cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c))
const NOTES_COMMENT = /^<!--\s*(?:notes?|备注)\s*[:：]\s*([\s\S]*?)\s*-->$/i
const SOURCE_COMMENT = /^<!--\s*(?:source|来源|数据来源)\s*[:：]\s*([\s\S]*?)\s*-->$/i
const TAKEAWAY_COMMENT = /^<!--\s*(?:takeaway|结论|核心结论)\s*[:：]\s*([\s\S]*?)\s*-->$/i
const TAKEAWAY_CALLOUT = /^>\s*\[!(?:TAKEAWAY|结论|KEY)\]\s*(.*)$/i
const DIRECTIVE_OPEN = /^:::\s*([a-zA-Z][\w-]*)(?:\s+([\w-]+))?\s*$/
const DIRECTIVE_CLOSE = /^:::\s*$/
const TABLE_DIRECTIVE_LAYOUTS = new Set(['marimekko', 'harvey', 'sankey', 'map', 'isometric'])

function resolveDirectiveSpec(rawLayout, rawVariant = '') {
  const key = String(rawLayout ?? '').trim().toLowerCase(), alias = LAYOUT_ALIASES[key]
  if (alias && CORE_LAYOUTS.has(alias.layout)) return { layout: alias.layout, variant: rawVariant || alias.variant || '' }
  return CORE_LAYOUTS.has(key) ? { layout: key, variant: rawVariant || '' } : null
}

function quoteSlideFrom(section, ui) {
  const lines = [...section.quote]
  let attribution = ''
  const attrMatch = /^(?:——|—|--|-)\s*(.+)$/.exec(lines[lines.length - 1] ?? '')
  if (attrMatch && lines.length > 1) { attribution = attrMatch[1]; lines.pop() }
  return { layout: 'quote', kicker: ui.quoteKicker, title: truncate(lines.join(' '), 220), subtitle: attribution, ...(section.source ? { source: section.source } : {}) }
}

function paginateTable(slide, continuation = '（续）') {
  const rows = slide.rows, columns = Math.max(...rows.map((r) => r.length))
  if (columns > 8) fail('表格最多 8 列，请拆成多个表格后重试', 'tables support up to 8 columns')
  if (rows.some((r) => r.some((cell) => [...stripInlineMarkdown(cell)].length > 60))) {
    fail('表格单元格最多 60 个字符，请精简或拆分内容后重试', 'cells support up to 60 characters')
  }
  const padded = rows.map((r) => Array.from({ length: columns }, (_, i) => r[i] ?? ''))
  const pages = chunk(padded.slice(1), 8)
  if (!pages.length) pages.push([])
  return pages.map((body, idx) => {
    const { notes, ...rest } = slide, title = slide.title + (idx === 0 ? '' : continuation)
    return { ...rest, title, kicker: slide.kicker === slide.title ? title : slide.kicker, rows: [padded[0], ...body], ...(idx === 0 && notes ? { notes } : {}) }
  })
}

function specialSlidesFor(section, ui) {
  const out = []
  if (section.quote.length) out.push(quoteSlideFrom(section, ui))
  const dirLayout = section.directive?.layout
  if (section.table && !(dirLayout && TABLE_DIRECTIVE_LAYOUTS.has(dirLayout))) {
    const heading = section.heading || ui.tableKicker
    const tableStyle = dirLayout === 'table' && section.directive.variant ? section.directive.variant : undefined
    out.push(...paginateTable({
      layout: 'table', kicker: heading, title: heading, rows: [section.table.header, ...section.table.rows],
      ...(tableStyle ? { tableStyle } : {}), ...(section.takeaway ? { takeaway: section.takeaway } : {}), ...(section.source ? { source: section.source } : {}),
    }, ui.continuation))
  }
  if (out.length && section.notes.length) out[0].notes = section.notes.join('\n')
  return out
}

function directiveSlideFrom(section, ui, pointRef) {
  const spec = section.directive
  if (!spec || spec.layout === 'table') return null
  const label = section.heading || (ui.pointKicker + ' ' + (++pointRef.count))
  const rawPoints = [...section.bullets, ...section.paragraphs.slice(spec.layout === 'callout' ? 1 : 0)]
  const items = normalizeSlideItems(rawPoints, spec.layout)
  const dirRows = section.table && TABLE_DIRECTIVE_LAYOUTS.has(spec.layout) ? [section.table.header, ...section.table.rows] : undefined
  const effVariant = spec.variant || (spec.layout === 'mermaid' && section.mermaid ? detectMermaidMode(section.mermaid) : '')
  return {
    layout: spec.layout, ...(effVariant ? { variant: effVariant } : {}), kicker: label, title: label,
    ...(section.formula ? { formula: section.formula } : {}), ...(section.mermaid ? { mermaid: section.mermaid } : {}),
    ...(spec.layout === 'callout' && section.paragraphs[0] ? { text: section.paragraphs[0] } : {}),
    ...(dirRows ? { rows: dirRows } : {}), ...(rawPoints.length ? { bullets: rawPoints } : {}), ...(items ? { items } : {}),
    ...(section.takeaway ? { takeaway: section.takeaway } : {}), ...(section.source ? { source: section.source } : {}),
    ...(section.notes.length ? { notes: section.notes.join('\n') } : {}),
  }
}

export function parseMarkdownDeck(titleInput, content, lang = 'zh') {
  const ui = resolveLanguage(lang).ui
  let coverTitle = String(titleInput ?? '').trim(), coverSubtitle = '', coverSubtitleConsumed = false
  const body = String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*\n?/, '')

  const sections = []
  let current = null, firstH1Seen = false, inDirective = false, awaitingTakeaway = false
  let inMath = false, mathLines = [], fence = null // { kind: 'mermaid'|'code', marker, lang, lines }
  const ensure = () => (current ||= createSection())
  const appendFence = () => {
    if (!fence || !fence.lines.length) return
    ensure()
    if (fence.kind === 'mermaid') {
      const m = fence.lines.join('\n').trim()
      if (m) current.mermaid = current.mermaid ? current.mermaid + '\n' + m : m
    } else {
      const c = fence.lines.join('\n').trimEnd()
      if (c.trim()) { current.code = current.code ? current.code + '\n\n' + c : c; if (!current.codeLang && fence.lang) current.codeLang = fence.lang }
    }
    fence = null
  }
  const flush = () => {
    appendFence()
    if (current && (current.heading || current.bullets.length || current.paragraphs.length || current.formula || current.mermaid || current.code || current.table || current.quote.length || current.directive)) {
      sections.push(current)
    }
    current = null; inDirective = false; awaitingTakeaway = false; inMath = false; mathLines = []; fence = null
  }

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim()
    if (fence) {
      if (line.startsWith(fence.marker) && line.slice(fence.marker.length).trim() === '') appendFence()
      else fence.lines.push(rawLine)
      continue
    }
    const mOpen = /^(`{3,}|~{3,})\s*mermaid\b.*$/i.exec(line)
    if (mOpen) { ensure(); fence = { kind: 'mermaid', marker: mOpen[1], lang: '', lines: [] }; continue }
    const cOpen = /^(`{3,}|~{3,})\s*([a-zA-Z][\w.+-]*)\s*$/.exec(line)
    if (cOpen) { ensure(); fence = { kind: 'code', marker: cOpen[1], lang: cOpen[2], lines: [] }; continue }
    if (inMath) {
      if (line === '$$') { ensure(); const f = mathLines.join(' ').trim(); if (f) current.formula = current.formula ? current.formula + ' ; ' + f : f; inMath = false; mathLines = [] }
      else mathLines.push(line)
      continue
    }
    if (line === '$$') { ensure(); inMath = true; mathLines = []; continue }
    if (line.startsWith('$$') && line.endsWith('$$') && line.length > 4) {
      ensure(); const f = line.slice(2, -2).trim(); if (f) current.formula = current.formula ? current.formula + ' ; ' + f : f; continue
    }
    if (!line) { awaitingTakeaway = false; if (!inDirective && current && !current.heading) flush(); continue }
    if (DIRECTIVE_CLOSE.test(line)) { inDirective = false; continue }
    const dirOpen = DIRECTIVE_OPEN.exec(line)
    if (dirOpen) {
      const resolved = resolveDirectiveSpec(dirOpen[1], dirOpen[2])
      if (resolved) { if (current?.coverOnly) flush(); ensure(); current.directive = resolved; inDirective = true; continue }
    }
    const hm = /^(#{1,6})\s+(.+)$/.exec(line)
    if (hm) {
      const level = hm[1].length, heading = stripInlineMarkdown(hm[2])
      if (level === 1 && !firstH1Seen) { firstH1Seen = true; if (!coverTitle) coverTitle = heading; flush(); current = createSection(heading, level, true); continue }
      flush(); current = createSection(heading, level, false); continue
    }
    let m
    if ((m = NOTES_COMMENT.exec(line)) && m[1].trim()) { ensure(); current.notes.push(m[1].trim()); continue }
    if ((m = SOURCE_COMMENT.exec(line)) && m[1].trim()) { ensure(); current.source = stripInlineMarkdown(m[1]); continue }
    if ((m = TAKEAWAY_COMMENT.exec(line)) && m[1].trim()) { ensure(); current.takeaway = cleanRichText(m[1]); continue }
    if ((m = TAKEAWAY_CALLOUT.exec(line))) {
      ensure(); const tk = cleanRichText(m[1])
      if (tk) { current.takeaway = tk; awaitingTakeaway = false } else awaitingTakeaway = true
      continue
    }
    if (awaitingTakeaway && line.startsWith('>')) { const tk = cleanRichText(line.replace(/^>\s?/, '')); if (tk) current.takeaway = tk; awaitingTakeaway = false; continue }
    awaitingTakeaway = false
    if (inDirective && current?.directive?.layout === 'mermaid') { current.mermaid = current.mermaid ? current.mermaid + '\n' + rawLine : rawLine; continue }
    if ((m = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line))) { const b = cleanRichText(m[1]); if (b) { ensure(); current.bullets.push(b) } continue }
    const cells = splitTableRow(line)
    if (cells) {
      ensure(); if (isTableSeparator(cells)) continue
      if (!current.table) current.table = { header: cells.map(cleanRichText), rows: [] }
      else current.table.rows.push(cells.map(cleanRichText))
      continue
    }
    if ((m = /^>\s?(.*)$/.exec(line))) { const q = cleanRichText(m[1]); if (q) { ensure(); current.quote.push(q) } continue }
    const para = cleanRichText(line)
    if (para) { ensure(); current.paragraphs.push(para) }
  }
  flush()

  const slides = []
  const coverSource = sections.find((s) => s.coverOnly)
  if (coverSource && !coverSubtitle) {
    coverSubtitle = truncate(stripInlineMarkdown(coverSource.paragraphs[0] ?? coverSource.bullets[0] ?? ''), 180)
    coverSubtitleConsumed = true
  }
  let bodySections = sections.filter((s) => !s.coverOnly)
  if (!bodySections.length && coverSource) {
    const usedP = coverSource.paragraphs.length > 0
    const extras = [...(usedP ? coverSource.bullets : coverSource.bullets.slice(1)), ...coverSource.paragraphs.slice(usedP ? 1 : 0)]
    if (extras.length) { const syn = createSection(); syn.bullets = extras; syn.takeaway = coverSource.takeaway; syn.source = coverSource.source; bodySections = [syn] }
  }
  if (coverSource && (coverSource.table || coverSource.quote.length || coverSource.mermaid)) {
    const sp = createSection()
    Object.assign(sp, { table: coverSource.table, quote: coverSource.quote, mermaid: coverSource.mermaid, notes: coverSource.notes, takeaway: coverSource.takeaway, source: coverSource.source })
    bodySections.unshift(sp)
  }

  const finalTitle = coverTitle || 'Untitled'
  if (!bodySections.length) {
    const allText = coverSource ? [...coverSource.bullets, ...coverSource.paragraphs].join(' ') : String(content ?? '').trim()
    if (!coverSubtitle) coverSubtitle = truncate(splitSentences(stripInlineMarkdown(allText))[0] ?? '', 180)
    slides.push({ layout: 'cover', kicker: ui.coverKicker, title: finalTitle, subtitle: coverSubtitle })
    if (coverSubtitle) slides.push({ layout: 'statement', kicker: ui.statementKicker, title: coverSubtitle, subtitle: coverTitle })
    slides.push({ layout: 'closing', title: ui.closingTitle })
    return { title: finalTitle, subtitle: coverSubtitle, slides }
  }

  const hadHeadings = bodySections.some((s) => s.heading || s.directive || s.mermaid)
  if (!hadHeadings) {
    const ordered = bodySections.map((section) => ({ section, sentences: [...section.bullets, ...section.paragraphs].flatMap(splitSentences) }))
    if (!coverSubtitle) coverSubtitle = truncate(stripInlineMarkdown(ordered[0]?.sentences[0] ?? ''), 180)
    const bodySlides = []
    let pointIndex = 0
    ordered.forEach((group, gIdx) => {
      const specials = specialSlidesFor(group.section, ui); bodySlides.push(...specials)
      const sentences = (gIdx === 0 && !coverSubtitleConsumed) ? group.sentences.slice(1) : group.sentences
      for (const pts of chunk(sentences, 5)) {
        const kicker = ui.pointKicker + ' ' + (++pointIndex)
        const slide = { layout: 'bullets', kicker, title: truncate(stripInlineMarkdown(pts[0]), 40) || kicker, bullets: pts, ...(group.section.takeaway ? { takeaway: group.section.takeaway } : {}), ...(group.section.source ? { source: group.section.source } : {}) }
        if (!specials.length && group.section.notes.length) slide.notes = group.section.notes.join('\n')
        bodySlides.push(slide)
      }
    })
    slides.push({ layout: 'cover', kicker: ui.coverKicker, title: finalTitle, subtitle: coverSubtitle })
    if (!bodySlides.length && coverSubtitle) slides.push({ layout: 'statement', kicker: ui.statementKicker, title: coverSubtitle, subtitle: finalTitle })
    else slides.push(...bodySlides)
    slides.push({ layout: 'closing', title: ui.closingTitle })
    return { title: finalTitle, subtitle: coverSubtitle, slides }
  }

  slides.push({ layout: 'cover', kicker: ui.coverKicker, title: finalTitle, subtitle: coverSubtitle })
  const pointRef = { count: 0 }
  for (const section of bodySections) {
    const notes = section.notes.join('\n'), specials = specialSlidesFor(section, ui), meta = { ...(section.takeaway ? { takeaway: section.takeaway } : {}), ...(section.source ? { source: section.source } : {}) }
    const withNotes = (s, cond = true) => (cond && !specials.length && notes ? { ...s, notes } : s)
    slides.push(...specials)
    if (section.directive && section.directive.layout !== 'table') { const d = directiveSlideFrom(section, ui, pointRef); if (d) slides.push(d); continue }
    if (section.mermaid || section.code || section.formula) {
      const label = section.heading || (ui.pointKicker + ' ' + (++pointRef.count)), rawPts = [...section.bullets, ...section.paragraphs]
      const base = { kicker: label, title: label, ...(rawPts.length ? { bullets: rawPts } : {}), ...meta }
      if (section.mermaid) slides.push(withNotes({ layout: 'mermaid', variant: detectMermaidMode(section.mermaid), mermaid: section.mermaid, ...base }))
      else if (section.code) slides.push(withNotes({ layout: 'code', code: section.code, ...(section.codeLang ? { language: section.codeLang } : {}), ...base }))
      else { const items = normalizeSlideItems(rawPts, 'callout'); slides.push(withNotes({ layout: 'callout', variant: 'formula', formula: section.formula, ...(items ? { items } : {}), ...base })) }
      continue
    }
    if (!section.heading) {
      const pts = [...section.bullets, ...section.paragraphs].flatMap(splitSentences)
      chunk(pts, 8).forEach((pagePts, pIdx) => {
        const kicker = ui.pointKicker + ' ' + (++pointRef.count)
        slides.push(withNotes({ layout: 'bullets', kicker, title: truncate(stripInlineMarkdown(pagePts[0]), 40) || kicker, bullets: pagePts, ...meta }, pIdx === 0))
      })
      continue
    }
    const pages = chunk([...section.bullets, ...section.paragraphs.flatMap(splitSentences)], 8)
    if (pages.length) {
      pages.forEach((pagePts, pIdx) => {
        const label = pIdx === 0 ? section.heading : section.heading + ui.continuation
        slides.push(withNotes({ layout: 'bullets', kicker: label, title: label, bullets: pagePts, ...meta }, pIdx === 0))
      })
    } else if (!specials.length) {
      slides.push({ layout: 'section', kicker: section.heading, title: section.heading, ...(section.source ? { source: section.source } : {}), ...(notes ? { notes } : {}) })
    }
  }
  slides.push({ layout: 'closing', title: ui.closingTitle })
  return { title: finalTitle, subtitle: coverSubtitle, slides }
}

// ---------------------------------------------------------------------------
// 结构化幻灯片规范化
// ---------------------------------------------------------------------------

export const SLIDE_LAYOUTS = new Set([...CORE_LAYOUTS, ...Object.keys(LAYOUT_ALIASES), ...deckMedia.MEDIA_LAYOUTS])
const VALID_TABLE_STYLES = new Set(['consulting', 'booktabs', 'minimal', 'banded', 'harvey'])
const VALID_CHROME_STYLES = new Set(CHROME_STYLES)
const ROW_DATA_LAYOUTS = new Set(['harvey', 'marimekko', 'sankey', 'quadrant', 'radar', 'dumbbell', 'heatmap', 'map', 'isometric', 'treemap'])
const stripCtrl = (s, nl = true) => String(s).replace(nl ? /\r\n?/g : /\0/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
const cleanRows = (raw) => Array.isArray(raw) ? raw.map((r) => (Array.isArray(r) ? r : [r]).map((c) => cleanRichText(String(c)))).filter((r) => r.some(Boolean)) : []

function normalizeSlide(raw, index) {
  const result = normalizeSlideContent(raw, index)
  const visual = normalizeVisual(raw?.visual)
  return visual ? { ...result, visual } : result
}

function normalizeSlideContent(raw, index) {
  const source = (raw !== null && typeof raw === 'object') ? raw : {}
  const rawLayoutKey = String(source.layout ?? '').trim().toLowerCase(), alias = LAYOUT_ALIASES[rawLayoutKey]
  const candidateLayout = alias ? alias.layout : rawLayoutKey
  const rawMermaid = typeof source.mermaid === 'string' ? stripCtrl(source.mermaid).trim() : ''
  const layout = (CORE_LAYOUTS.has(candidateLayout) || deckMedia.MEDIA_LAYOUTS.has(candidateLayout))
    ? candidateLayout
    : source.chart ? 'chart' : (source.image || source.images?.length) ? 'image-right' : rawMermaid ? 'mermaid' : 'bullets'

  const pickEnum = (v, set) => { const s = String(v ?? '').trim().toLowerCase(); return set.has(s) ? s : undefined }
  const variant = stripInlineMarkdown(source.variant ?? alias?.variant ?? '')
  const chrome = VALID_CHROME_STYLES.has(String(source.chrome ?? '').trim()) ? String(source.chrome).trim() : undefined
  const cardMaterial = pickEnum(source.cardMaterial, new Set(['solid', 'frameless', 'glass', 'editorial-rule']))
  const iconMode = pickEnum(source.iconMode, new Set(['off', 'explicit', 'auto']))
  const reveal = pickEnum(source.reveal, new Set(['step', 'all']))
  const transition = pickEnum(source.transition, new Set(['fade', 'push', 'wipe', 'cover', 'cut', 'none']))
  const tableStyle = pickEnum(source.tableStyle, VALID_TABLE_STYLES)
  const coverPattern = pickEnum(source.coverPattern, new Set(['dots', 'grid', 'rings', 'waves', 'isometric-mesh', 'editorial-arcs'])) || ''

  const title = stripInlineMarkdown(source.title ?? ''), subtitle = cleanRichText(source.subtitle ?? '')
  const kicker = stripInlineMarkdown(source.kicker ?? ''), text = cleanRichText(source.text ?? '')
  const formula = typeof source.formula === 'string' ? stripCtrl(source.formula, false).trim() : ''
  const mermaid = rawMermaid || (layout === 'mermaid' && typeof source.text === 'string' && source.text.trim() ? stripCtrl(source.text).trim() : '')
  const takeaway = cleanRichText(source.takeaway ?? ''), slideSource = stripInlineMarkdown(source.source ?? '')
  const notes = String(source.notes ?? '').trim()
  const activeIndex = Number.isInteger(source.activeIndex) && source.activeIndex >= 1 ? source.activeIndex : undefined
  const numOpt = (v) => (v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : undefined)
  const start = numOpt(source.start), span = numOpt(source.span)

  const bullets = Array.isArray(source.bullets)
    ? source.bullets.map((b) => cleanRichText(String(b))).filter(Boolean)
    : (typeof source.bullets === 'string' && source.bullets.trim() ? splitSentences(cleanRichText(source.bullets)) : [])
  const hasStrCols = Array.isArray(source.columns) && source.columns.length > 0 && source.columns.every((c) => typeof c === 'string')
  const columns = hasStrCols ? source.columns.map(stripInlineMarkdown).filter(Boolean) : undefined
  const fenced = (!source.code && typeof source.text === 'string') ? /```([a-zA-Z0-9_-]*)\r?\n([\s\S]+?)\r?\n```/.exec(source.text) : null
  const rawCode = typeof source.code === 'string' ? stripCtrl(source.code).trimEnd() : (fenced ? stripCtrl(fenced[2]).trimEnd() : '')
  const codeLanguage = stripInlineMarkdown(source.language ?? (fenced?.[1] || ''))
  const filename = stripInlineMarkdown(source.filename ?? ''), url = stripInlineMarkdown(source.url ?? '')
  const imageBrief = normalizeImageBrief(source.imageBrief)
  const xLabel = stripInlineMarkdown(source.xLabel ?? ''), yLabel = stripInlineMarkdown(source.yLabel ?? '')
  const hasStrQuads = Array.isArray(source.quadrants) && source.quadrants.length === 4 && source.quadrants.every((q) => typeof q === 'string')
  const quadrantLabels = hasStrQuads ? source.quadrants.map(stripInlineMarkdown) : undefined
  const rawItems = source.items ?? source.cards ?? source.metrics ?? (!hasStrCols ? source.columns : undefined) ?? source.steps ?? (!hasStrQuads && layout !== 'quadrant' ? source.quadrants : undefined) ?? (layout === 'sankey' && bullets.length ? bullets : undefined)
  const items = normalizeSlideItems(rawItems, layout)
  const rawEvidenceIds = Array.isArray(source.evidenceIds)
    ? [...new Set(source.evidenceIds.map((id) => stripInlineMarkdown(id).trim().toUpperCase()).filter(Boolean))].slice(0, 12) : undefined

  const commonExtras = {
    ...(variant ? { variant } : {}), ...(chrome ? { chrome } : {}), ...(cardMaterial ? { cardMaterial } : {}),
    ...(iconMode ? { iconMode } : {}), ...(reveal ? { reveal } : {}), ...(transition ? { transition } : {}),
    ...(formula ? { formula } : {}), ...(mermaid ? { mermaid } : {}), ...(rawCode ? { code: rawCode } : {}),
    ...(codeLanguage ? { language: codeLanguage } : {}), ...(filename ? { filename } : {}), ...(url ? { url } : {}),
    ...(coverPattern ? { coverPattern } : {}), ...(imageBrief ? { imageBrief } : {}),
    ...(xLabel ? { xLabel } : {}), ...(yLabel ? { yLabel } : {}), ...(quadrantLabels ? { quadrants: quadrantLabels } : {}),
    ...(takeaway ? { takeaway } : {}), ...(slideSource ? { source: slideSource } : {}),
    ...(rawEvidenceIds?.length ? { evidenceIds: rawEvidenceIds } : {}), ...(activeIndex !== undefined ? { activeIndex } : {}),
    ...(columns?.length ? { columns } : {}), ...(start !== undefined ? { start } : {}), ...(span !== undefined ? { span } : {}),
    ...(items ? { items } : {}), ...(notes ? { notes } : {}),
  }

  if (deckMedia.MEDIA_LAYOUTS.has(layout)) {
    const mediaSource = alias?.chartKind && source.chart ? { ...source, variant: variant || source.variant, chart: { ...source.chart, kind: alias.chartKind } } : (variant ? { ...source, variant } : source)
    return deckMedia.normalizeMediaSlide(mediaSource, { layout, kicker, title, subtitle, text, bullets, ...commonExtras }, index)
  }
  if (layout === 'statement' && !title && text) return { layout, kicker, title: stripInlineMarkdown(text), subtitle: subtitle || '', bullets, ...commonExtras }
  if (layout === 'quote') {
    const qt = title || stripInlineMarkdown(text)
    if (!qt) return { layout: 'statement', kicker, title: stripInlineMarkdown(subtitle), subtitle: '', bullets, ...commonExtras }
    return { layout, kicker, title: truncate(qt, 220), subtitle, ...commonExtras }
  }
  if (ROW_DATA_LAYOUTS.has(layout)) {
    const rows = cleanRows(source.rows)
    return {
      layout, kicker: kicker || title, title, subtitle, text, bullets,
      ...(rows.length ? { rows } : {}), ...(tableStyle ? { tableStyle } : {}),
      ...(layout === 'radar' && source.chart ? { chart: deckMedia.normalizeChart(source.chart, index + 1) } : {}),
      ...commonExtras,
    }
  }
  if (layout === 'table') {
    const rows = cleanRows(source.rows)
    if (!rows.length) return { layout: 'bullets', kicker, title, subtitle, bullets, ...commonExtras }
    return { layout, kicker: kicker || title, title, rows, ...(tableStyle ? { tableStyle } : {}), ...commonExtras }
  }
  const preservedImage = (layout === 'cover' || layout === 'mockup') && source.image && typeof source.image === 'object' ? { image: source.image } : {}
  return { layout, kicker, title, subtitle, text, bullets, ...preservedImage, ...commonExtras }
}

function checkSlideLimit(slides, limit) {
  if (slides.length > limit) fail(`生成后共 ${slides.length} 页，超过 maxSlides=${limit}，请提高 maxSlides（最多 120）或拆分内容`, `generated ${slides.length} slides; raise maxSlides or split the deck`)
}

export function normalizeSlides(rawSlides, maxSlides = 60, lang = 'zh') {
  if (!Array.isArray(rawSlides) || !rawSlides.length) fail('slides 必须是非空数组（每个元素是 { layout, title, subtitle, kicker, bullets } 对象）')
  const limit = clampInt(maxSlides, 60, 1, 120), ui = resolveLanguage(lang).ui
  const slides = rawSlides.map(normalizeSlide).flatMap((s) => (s.layout === 'table' ? paginateTable(s, ui.continuation) : [s]))
  checkSlideLimit(slides, limit)
  if (!slides.length) fail('slides 规范化后为空')
  return slides
}

// ---------------------------------------------------------------------------
// 构建入口与原子落盘
// ---------------------------------------------------------------------------

export function normalizeBuildOptions(options = {}) {
  const title = String(options.title ?? '').trim()
  if (!title) fail('title 不能为空')
  const theme = resolveTheme(options.theme), language = resolveLanguage(options.lang), motion = resolveMotion(options.motion)
  const maxSlides = clampInt(options.maxSlides, 60, 3, 120)
  let deck
  if (Array.isArray(options.slides) && options.slides.length) {
    deck = { title, subtitle: stripInlineMarkdown(options.subtitle ?? ''), slides: normalizeSlides(options.slides, maxSlides, language.id) }
  } else {
    const content = String(options.content ?? '').trim()
    if (!content) fail('content 不能为空（或用 slides 传结构化幻灯片）')
    deck = parseMarkdownDeck(title, content, language.id)
    checkSlideLimit(deck.slides, maxSlides)
  }
  if (!deck.slides.length) fail('没有可生成的幻灯片')
  const outputDir = resolvePath(String(options.outputDir ?? '.').trim() || '.')
  const fileName = sanitizeFileName(options.fileName ?? title)
  const mp = String(options.motionProfile ?? '').trim().toLowerCase()
  const motionProfile = ['subtle', 'executive', 'keynote'].includes(mp) ? mp : undefined
  return { title, theme, language, motion, ...(motionProfile ? { motionProfile } : {}), deck, outputDir, fileName, overwrite: options.overwrite === true }
}

export function commitDeckArtifacts(artifacts) {
  const stamp = process.pid.toString(36) + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  const items = artifacts.map((item, i) => ({ ...item, tempPath: `${item.path}.${stamp}-${i}.tmp` }))
  const removeTemp = (item) => { try { rmSync(item.tempPath, { force: true }) } catch {} }

  const previous = new Map()
  for (const item of items) {
    if (!existsSync(item.path)) continue
    try { previous.set(item.path, readFileSync(item.path)) }
    catch (err) { fail(`三件套写入失败（${item.path} 已存在但无法读取），原文件未改动：${err.message}`) }
  }

  let written = 0
  try {
    for (const item of items) { writeFileSync(item.tempPath, item.data, item.encoding); written += 1 }
  } catch (err) {
    for (const item of items.slice(0, written + 1)) removeTemp(item)
    fail(`写入临时文件失败（${items[written].path}），原三件套未改动：${err.message}`)
  }

  const committed = []
  try {
    for (const item of items) { renameSync(item.tempPath, item.path); committed.push(item) }
  } catch (err) {
    const failedPath = items[committed.length].path
    for (const item of items) removeTemp(item)
    for (const item of committed) {
      try {
        const prev = previous.get(item.path)
        if (prev === undefined) rmSync(item.path, { force: true })
        else writeFileSync(item.path, prev)
      } catch {}
    }
    fail(`提交三件套失败（${failedPath}），已回滚为原文件：${err.message}`)
  }
}

export function buildDeck(options = {}) {
  if (options.dataModel !== undefined) fail('数据绑定请使用 deck-advanced.mjs 的 buildDeckAsync', 'Data models require buildDeckAsync from deck-advanced.mjs')
  if (options.brand || options.template || options.referencePptx || options.slides?.some((s) => deckMedia.MEDIA_LAYOUTS.has(s.layout) || s.image || s.images?.length || s.chart)) {
    fail('图片、图表、模板与品牌请使用异步 buildDeckAsync 或 ppt_create / CLI')
  }
  const normalized = normalizeBuildOptions(options)
  const { title, theme, language, motion, deck, outputDir, overwrite } = normalized
  mkdirSync(outputDir, { recursive: true })
  const fileName = resolveDeckFileName(outputDir, normalized.fileName, overwrite)
  const rawMin = options.targetMinutes !== undefined && options.targetMinutes !== null ? Number(options.targetMinutes) : NaN
  const targetMinutes = Number.isFinite(rawMin) && rawMin > 0 ? rawMin : undefined

  const manifest = {
    version: DECK_VERSION, title, theme: theme.id, language: language.id, motion,
    ...(normalized.motionProfile ? { motionProfile: normalized.motionProfile } : {}),
    ...(targetMinutes !== undefined ? { targetMinutes } : {}),
    slideCount: deck.slides.length, slides: deck.slides,
  }
  const jsonPath = resolvePath(outputDir, fileName + '.json'), htmlPath = resolvePath(outputDir, fileName + '.html'), pptxPath = resolvePath(outputDir, fileName + '.pptx')
  const handoutPath = options.handout === true ? resolvePath(outputDir, fileName + '.handout.md') : undefined
  const onePagerPath = options.onePager === true ? resolvePath(outputDir, fileName + '.onepager.html') : undefined
  const pace = computePaceBudget(manifest)

  const artifacts = [
    { path: jsonPath, data: JSON.stringify(manifest, null, 2) + '\n', encoding: 'utf8' },
    { path: htmlPath, data: renderHtml(manifest, theme, language, { pptx: pptxPath, json: jsonPath, ...(handoutPath ? { handout: handoutPath } : {}), ...(onePagerPath ? { onepager: onePagerPath } : {}) }, { pace }), encoding: 'utf8' },
    { path: pptxPath, data: buildPptx(manifest, theme, language) },
  ]
  if (handoutPath) artifacts.push({ path: handoutPath, data: renderHandoutMarkdown(manifest, language.id, { pace }), encoding: 'utf8' })
  if (onePagerPath) artifacts.push({ path: onePagerPath, data: renderOnePagerHtml(manifest, language.id, { pace, theme }), encoding: 'utf8' })
  commitDeckArtifacts(artifacts)

  return {
    ok: true, title, theme: theme.id, language: language.id, slideCount: deck.slides.length, outputDir,
    files: { html: htmlPath, pptx: pptxPath, json: jsonPath }, htmlPath, pptxPath, jsonPath,
    ...(handoutPath ? { handoutPath } : {}), ...(onePagerPath ? { onePagerPath } : {}),
  }
}

// ---------------------------------------------------------------------------
// HTML 网页放映（含 Per-Slide LRU 缓存 + CE-21 字体清洗 + CE-23 data-slide-id）
// ---------------------------------------------------------------------------

function assetSig(assets, id) {
  const a = id ? assets?.[id] : null
  if (!a?.data) return ''
  const d = a.data
  return `${id}:${a.width || 0}x${a.height || 0}:${d.length}:${d.slice(0, 32)}:${d.slice(-24)}`
}

function themeCacheSig(t) {
  const p = t.palette || {}, tk = t.tokens || {}, f = t.fonts || {}
  return `${t.id}|${t.dark ? 1 : 0}|${t.radiusPx}|${t.defaultTableStyle}|${p.bg}|${p.panel}|${p.fg}|${p.muted}|${p.accent}|${p.accent2}|${tk.surface1}|${tk.surface2}|${tk.hairline}|${tk.accentText}|${tk.coverBg}|${tk.coverMode}|${f.heading}|${f.body}`
}

function brandCacheSig(b) {
  if (!b) return ''
  return `${b.name || ''}|${b.footer || ''}|${b.watermark || ''}|${b.chromeStyle || ''}|${b.cardMaterial || ''}|${b.iconMode || ''}|${b.taste || ''}|${b.tasteRecipe ? JSON.stringify(b.tasteRecipe) : ''}|${b.logoAssetId || ''}`
}

function extractInlineFragment(inner, slide) {
  const frag = {}
  if (slide.chart) {
    const s = inner.indexOf('<svg class="native-chart"')
    if (s >= 0) { const e = inner.indexOf('</svg>', s); if (e >= 0) frag.chartSvg = inner.slice(s, e + 6) }
  }
  if (slide.formula) {
    const s = inner.indexOf('<math class="deck-math is-block"')
    if (s >= 0) { const e = inner.indexOf('</math>', s); if (e >= 0) frag.mathHtml = inner.slice(s, e + 7) }
  }
  return (frag.chartSvg || frag.mathHtml) ? frag : null
}

const CORE_HTML_CSS = `*{box-sizing:border-box}html,body{height:100%}body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--font-body);overflow:hidden;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}#stage{position:fixed;inset:0}.slide-frame{position:fixed;inset:0;pointer-events:none}.slide-frame.is-current,body.overview .slide-frame{pointer-events:auto}.slide{position:absolute;inset:0;display:none;flex-direction:column;justify-content:center;padding:clamp(30px,4.6vw,68px) clamp(36px,5.4vw,88px);overflow:hidden}.slide.is-active{display:flex}
.kicker{color:var(--accent-text);font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:clamp(12px,1.15vw,16px);margin-bottom:14px}h1,h2,.statement-title{font-family:var(--font-heading);line-height:1.14;letter-spacing:-.018em;margin:0;text-wrap:balance}h1{font-size:clamp(36px,4.8vw,74px);max-width:min(100%,20em);font-weight:800}h2{font-size:clamp(26px,3.2vw,48px);max-width:min(100%,26em);font-weight:750}.subtitle{color:var(--ink-secondary);font-size:clamp(17px,1.9vw,28px);line-height:1.5;max-width:min(100%,46em);margin-top:18px}.meta{color:var(--muted);font-size:clamp(12px,1.1vw,15px);margin-top:32px;letter-spacing:.04em}
.section .kicker,.slide--section .kicker{margin-bottom:10px}.section .accent-line,.slide--section .accent-line{width:min(140px,14vw);height:5px;background:var(--accent);margin:18px 0;border-radius:2px}.statement-title{font-size:clamp(28px,3.8vw,58px);max-width:min(100%,24em);font-weight:800;line-height:1.24}.slide--closing .subtitle{color:var(--accent-text);font-weight:600}.quote-mark{font-family:var(--font-heading);font-size:clamp(68px,9vw,132px);line-height:.62;color:var(--accent);margin-bottom:clamp(10px,1.4vw,20px)}.quote-text{font-family:var(--font-heading);font-size:clamp(22px,3.0vw,44px);line-height:1.34;font-weight:700;max-width:min(100%,26em);margin:0;text-wrap:balance}.quote-attr{color:var(--muted);margin-top:clamp(14px,2vw,24px);font-size:clamp(14px,1.5vw,22px);letter-spacing:.03em}
:is(html:lang(zh),html:lang(ja),html:lang(ko)) .slide{line-break:strict;overflow-wrap:anywhere;word-break:normal}:is(html:lang(zh),html:lang(ja),html:lang(ko)) h1{font-size:clamp(34px,4.4vw,66px);max-width:min(100%,22em);letter-spacing:-.01em}:is(html:lang(zh),html:lang(ja),html:lang(ko)) h2{font-size:clamp(24px,3.0vw,44px);max-width:min(100%,28em)}:is(html:lang(zh),html:lang(ja),html:lang(ko)) .slide-header h2{font-size:clamp(22px,2.35vw,36px);max-width:100%;line-height:1.24}:is(html:lang(zh),html:lang(ja),html:lang(ko)) .statement-title{font-size:clamp(26px,3.5vw,52px);max-width:min(100%,24em);line-height:1.3}:is(html:lang(zh),html:lang(ja),html:lang(ko)) .quote-text{font-size:clamp(22px,2.8vw,40px);max-width:min(100%,26em);line-height:1.42}:is(html:lang(zh),html:lang(ja),html:lang(ko)) .subtitle{line-height:1.58;max-width:min(100%,42em)}
table.deck-table{border-collapse:collapse;margin-top:clamp(12px,1.8vw,24px);width:100%;max-width:100%;font-size:clamp(14px,1.4vw,20px)}.deck-table th{background:var(--surface2);color:var(--fg);text-align:left;font-weight:700;padding:.62em .9em;letter-spacing:.02em;border-top:1.5px solid var(--accent);border-bottom:1.5px solid var(--accent)}.deck-table td{padding:.56em .9em;border-bottom:1px solid var(--hairline);color:var(--fg)}.deck-table .num{text-align:right;font-variant-numeric:tabular-nums}.deck-table tbody tr:nth-child(even){background:var(--surface1)}
#progress{position:fixed;top:0;left:0;height:3px;width:0;background:var(--accent);z-index:30;transition:width .25s}#hud{position:fixed;left:22px;right:22px;bottom:18px;z-index:50;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;align-items:center;color:var(--muted);font-size:13px;letter-spacing:.08em;font-variant-numeric:tabular-nums}#hud button{background:color-mix(in srgb, var(--panel) 88%, transparent);color:var(--fg);border:1px solid color-mix(in srgb, var(--muted) 45%, transparent);border-radius:99px;padding:8px 14px;min-height:34px;font:inherit;cursor:pointer}#hud button:hover{border-color:var(--accent);color:var(--accent)}
#notes-panel{position:fixed;left:0;right:0;bottom:64px;z-index:40;display:none;background:color-mix(in srgb, var(--panel) 96%, black 4%);border-top:2px solid var(--accent);padding:14px clamp(22px,4vw,64px) 18px;max-height:38vh;overflow:auto}body.notes-open #notes-panel{display:block}#notes-panel .notes-head{display:flex;align-items:center;justify-content:space-between;gap:16px}#notes-close{background:transparent;color:var(--muted);border:1px solid color-mix(in srgb, var(--muted) 45%, transparent);border-radius:99px;padding:4px 12px;font:inherit;cursor:pointer;min-height:30px}#notes-close:hover{color:var(--accent);border-color:var(--accent)}#notes-panel .notes-label{color:var(--accent-text);font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:12px;margin-bottom:8px}#notes-text{white-space:pre-wrap;line-height:1.65;font-size:clamp(15px,1.5vw,18px);color:var(--fg)}#notes-text.is-empty{color:var(--muted);font-style:italic}
#help-panel{position:fixed;right:22px;bottom:64px;z-index:60;max-width:390px;background:color-mix(in srgb, var(--panel) 96%, black 4%);color:var(--fg);border:1px solid color-mix(in srgb, var(--accent) 55%, transparent);border-radius:14px;padding:16px 20px;box-shadow:0 18px 50px rgba(0,0,0,.28);font-size:14px;line-height:1.8}#help-panel[hidden],#toast[hidden]{display:none}#help-panel kbd{background:color-mix(in srgb, var(--accent) 22%, transparent);border-radius:5px;padding:1px 6px;font-family:inherit;font-size:12px}#toast{position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:70;background:color-mix(in srgb, var(--panel) 96%, black 4%);color:var(--fg);border:1px solid color-mix(in srgb, var(--accent) 55%, transparent);border-radius:99px;padding:9px 18px;font-size:13px}#blank{position:fixed;inset:0;z-index:80;display:none;pointer-events:none}body.blank-black #blank{display:block;background:#000}body.blank-white #blank{display:block;background:#fff}body.blank-black #hud,body.blank-white #hud{visibility:hidden;pointer-events:none}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
body.overview #stage{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:18px;grid-auto-rows:var(--deck-thumb-height,180px);padding:18px 18px 92px;position:fixed;inset:0;overflow:auto;align-content:start}body.overview .slide-frame{position:relative;inset:auto;width:100%;aspect-ratio:16/9;overflow:hidden;border:1px solid color-mix(in srgb, var(--muted) 35%, transparent);border-radius:12px;cursor:pointer;background:var(--bg);outline:none}body.overview .slide-frame:hover{border-color:var(--accent)}body.overview .slide-frame.is-current{outline:2px solid var(--accent);outline-offset:2px}body.overview .slide-frame:focus-visible{outline:2px solid var(--accent);outline-offset:-3px}body.overview .slide-frame::after{content:attr(data-frame);position:absolute;right:8px;bottom:6px;z-index:2;font-size:12px;color:var(--muted);background:color-mix(in srgb, var(--bg) 84%, transparent);border:1px solid color-mix(in srgb, var(--muted) 40%, transparent);border-radius:6px;padding:1px 7px;font-variant-numeric:tabular-nums}
body.overview .slide{display:flex !important;position:absolute;inset:0;width:1280px;height:720px;transform:scale(var(--deck-thumb-scale,.25));transform-origin:top left;pointer-events:none;animation:none !important}body.overview .bullets li{opacity:1 !important;animation:none !important}body.overview .media-canvas,body.is-scaled-stage:not(.overview) .media-canvas{width:1280px;height:720px}body.overview #notes-panel,body.presenting #notes-panel{display:none !important}body.presenting #notes-toggle{opacity:.55}body.presenting #hud{opacity:0;pointer-events:none;transition:opacity .25s}body.presenting #hud:hover{opacity:1;pointer-events:auto}
body.is-scaled-stage:not(.overview) #stage{display:flex;align-items:center;justify-content:center;overflow:hidden}body.is-scaled-stage:not(.overview) .slide-frame{position:relative;inset:auto;width:1280px;height:720px;flex:none;display:none;transform:scale(var(--stage-scale,1));transform-origin:center center}body.is-scaled-stage:not(.overview) .slide-frame.is-current{display:block}body.is-scaled-stage:not(.overview) .slide{width:1280px;height:720px;padding:42px 52px}body.is-scaled-stage:not(.overview) h1{font-size:58px}body.is-scaled-stage:not(.overview) h2{font-size:38px}body.is-scaled-stage:not(.overview) .slide-header h2{font-size:33px}body.is-scaled-stage:not(.overview) .subtitle{font-size:21px}body.is-scaled-stage:not(.overview) .kicker{font-size:13.5px}body.is-scaled-stage:not(.overview) .statement-title{font-size:46px}body.is-scaled-stage:not(.overview) .quote-text{font-size:36px}body.is-scaled-stage:not(.overview) .quote-mark{font-size:96px}body.is-scaled-stage:not(.overview) .bullets-list li{font-size:20px}body.is-scaled-stage:not(.overview) .card-title{font-size:19px}body.is-scaled-stage:not(.overview) .card-body{font-size:16px}body.is-scaled-stage:not(.overview) .kpi-value{font-size:50px}body.is-scaled-stage:not(.overview) .kpi-label{font-size:14.5px}body.is-scaled-stage:not(.overview) .mermaid-board{flex:1 1 auto;min-height:360px}body.is-scaled-stage:not(.overview) .code-body{font-size:var(--code-fs,14px);line-height:var(--code-lh,1.46)}
:is(html:lang(zh),html:lang(ja),html:lang(ko)) body.is-scaled-stage:not(.overview) h1{font-size:52px}:is(html:lang(zh),html:lang(ja),html:lang(ko)) body.is-scaled-stage:not(.overview) .slide-header h2{font-size:31px}:is(html:lang(zh),html:lang(ja),html:lang(ko)) body.is-scaled-stage:not(.overview) .statement-title{font-size:42px}body.is-embedded #hud{left:12px;right:12px;bottom:8px;gap:6px;font-size:11.5px}body.is-embedded #hud button{padding:5px 10px;min-height:28px}body.is-embedded #theme-label{display:none}
@media (max-width:900px){body:not(.is-scaled-stage) .slide{padding:clamp(22px,5vw,44px)}body:not(.is-scaled-stage) h1{font-size:clamp(34px,8.5vw,64px)}body:not(.is-scaled-stage) h2{font-size:clamp(26px,6.5vw,48px)}body:not(.is-scaled-stage) .statement-title{font-size:clamp(26px,7vw,54px)}body:not(.is-scaled-stage) .subtitle,body:not(.is-scaled-stage) .bullets li{font-size:clamp(16px,3.4vw,24px)}body:not(.is-scaled-stage) .kicker{font-size:13px}body:not(.is-scaled-stage) .deck-table{font-size:14px}body:not(.is-scaled-stage) .deck-table th,body:not(.is-scaled-stage) .deck-table td{padding:.55em .6em}#hud{left:10px;right:10px;bottom:10px;gap:6px;font-size:12px}#hud button{padding:10px 16px;min-height:44px}#notes-panel{bottom:68px;max-height:45vh}#help-panel{right:10px;bottom:68px;left:10px;max-width:none}}@media (max-width:640px){#theme-label{display:none}}@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation:none !important;transition:none !important}}`

const MOTION_HTML_CSS = `body.motion .slide.is-active{animation:slide-in .45s cubic-bezier(.22,.8,.36,1)}body.motion .slide.is-active[data-transition="push"]{animation:slide-push .42s cubic-bezier(.22,.8,.36,1)}body.motion .slide.is-active[data-transition="wipe"]{animation:slide-wipe .42s cubic-bezier(.22,.8,.36,1)}body.motion .slide.is-active[data-transition="cover"]{animation:slide-cover .42s cubic-bezier(.22,.8,.36,1)}body.motion .slide.is-active[data-transition="cut"],body.motion .slide.is-active[data-transition="none"]{animation:none}
@keyframes slide-in{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}@keyframes slide-push{from{opacity:.15;transform:translateX(56px)}to{opacity:1;transform:none}}@keyframes slide-wipe{from{clip-path:inset(0 100% 0 0);opacity:.6}to{clip-path:inset(0 0 0 0);opacity:1}}@keyframes slide-cover{from{opacity:.25;transform:translateY(36px) scale(.985)}to{opacity:1;transform:none}}@keyframes bullet-in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
body.motion .bullets li{opacity:0;animation:bullet-in .55s cubic-bezier(.22,.8,.36,1) forwards;animation-delay:calc(var(--i, 0)*90ms + .12s)}body.motion .slide[data-reveal="step"] [data-reveal-step]{opacity:0;transform:translateY(14px);transition:opacity .38s ease,transform .38s ease}body.motion .slide[data-reveal="step"] [data-reveal-step].is-revealed,body.overview .slide[data-reveal="step"] [data-reveal-step],body.is-embedded .slide[data-reveal="step"] [data-reveal-step]{opacity:1;transform:none}`

// Distribute spare height around the main content. Takeaways and folios stay
// below it. A flex basis, unlike a minimum height, yields to longer headings.
const BODY_BLOCK = '.slide-inner > :is(.agenda-grid,.kpi-grid,.kpi-spotlight,.cards-grid,.process-grid,.pricing-grid,.iso-stack-board,.itree-board,.gantt-board,.deck-table)'
const PROJECTION_CSS = `@media screen, print {
${BODY_BLOCK}{flex:0 1 58%;margin-block:auto}
${BODY_BLOCK} + .slide-takeaway{margin-top:0}
.slide-inner > .deck-table{height:58%}
.slide-inner > .process-grid.is-steps{flex-basis:42%}
.slide-inner > .process-grid.is-steps .surface-card{justify-content:center;gap:18px}
.slide-inner > .process-grid.is-steps .card-body{margin-top:10px}
.slide-inner > .gantt-board .gantt-rows{flex:1}
.slide-inner > .gantt-board .gantt-row{flex:1;align-items:stretch}
.slide-inner > .gantt-board .gantt-label{align-items:center}
.slide-inner > .gantt-board .gantt-track{height:auto;min-height:38px}
.slide-inner > .gantt-board .gantt-bar{inset-block:18%}
.slide-inner > .kpi-spotlight .kpi-sat-row{flex:1}
.slide-inner > .itree-board .itree-branches,.slide-inner > .iso-stack-board .iso-stack-cards{align-self:stretch;justify-content:space-evenly}
.slide-inner > .iso-stack-board .iso-stack-svg{max-height:min(52vh,370px)}
.is-scaled-stage .slide-inner > .iso-stack-board .iso-stack-svg{max-height:370px}
.slide-inner > .closing-shell{min-height:65%;justify-content:center}
.slide-inner > .closing-shell .closing-cards{min-height:150px}
.slide-inner > .cards-grid .surface-card{justify-content:center}
body.is-scaled-stage:not(.overview) .slide:is(.slide--image,.slide--image-left,.slide--image-right,.slide--chart,.slide--chart-split){padding:0}
body.is-scaled-stage:not(.overview) .media-canvas{flex:none}
}`

export function renderHtml(manifest, themeInput, languageInput, files = {}, opts = {}) {
  const t = themeInput?.id ? themeInput : resolveTheme(themeInput), tk = t.tokens
  const lang = languageInput?.id ? languageInput : resolveLanguage(languageInput), ui = lang.ui
  const motion = manifest.motion !== false
  const needsMediaCss = Boolean(manifest.brand?.logoAssetId || manifest.brand?.footer || manifest.brand?.watermark || manifest.slides.some((s) => deckMedia.MEDIA_LAYOUTS.has(s.layout) || s.image || s.images?.length || s.chart))
  const hasTemplateMaster = manifest.brand?.templateMaster?.enabled === true
  const treeShakenLayoutCss = buildLayoutCss(manifest.slides)
  const total = manifest.slides.length, tSig = themeCacheSig(t), bSig = brandCacheSig(manifest.brand)
  const fragments = new Map()

  const slides = manifest.slides.map((slide, index) => {
    const label = slide.title || slide.kicker || (ui.slide + ' ' + (index + 1))
    const tmSlide = resolveTemplateMasterForSlide(manifest, slide)
    const tmAssetIds = tmSlide ? [tmSlide.roleSpec?.bgAssetId, ...(tmSlide.roleSpec?.overlayShapes || []).map((sh) => sh?.assetId)].filter(Boolean) : []
    const slideAssetSig = [
      slide.image?.assetId, ...(Array.isArray(slide.images) ? slide.images.map((im) => im?.assetId) : []),
      manifest.brand?.logoAssetId, ...tmAssetIds,
    ].filter(Boolean).map((id) => assetSig(manifest.assets, id)).join(';')
    const { id: _omitSlideId, ...slideForHtmlCache } = slide
    const cacheKey = JSON.stringify([
      slideForHtmlCache, index, total, lang.id, manifest.language || '', manifest.motionProfile || '', manifest.taste || '', manifest.title || '',
      tSig, bSig, slideAssetSig,
      tmSlide ? [tmSlide.role, tmSlide.safeInsets, tmSlide.yieldChrome, tmSlide.yieldLogo, tmSlide.yieldFooter, tmSlide.roleSpec?.dark, tmSlide.roleSpec?.needsScrim, tmSlide.roleSpec?.bgColor, tmSlide.roleSpec?.svgPreview?.length || 0] : 0,
    ])
    let entry = lruGet(HTML_SLIDE_CACHE, cacheKey)
    if (!entry) {
      const html = renderHtmlSlide(slide, index, ui, lang.id, manifest, t, tmSlide, true)
      entry = { html, frag: extractInlineFragment(html, slide) }
      lruSet(HTML_SLIDE_CACHE, cacheKey, entry, 256)
    }
    if (entry.frag) fragments.set(slide, entry.frag)
    const sidAttr = typeof slide.id === 'string' && slide.id.trim() ? ' data-slide-id="' + escapeHtml(slide.id) + '"' : ''
    const renderedSlide = entry.html.replace('__DSH_SID__', sidAttr)
    return `<div class="slide-frame" data-frame="${index + 1}" tabindex="-1" role="button" aria-label="${escapeHtml(String(label))}">${renderedSlide}</div>`
  }).join('\n')

  const themeLabel = t.name[lang.id] ?? t.name.en
  const pace = opts.pace || computePaceBudget(manifest)
  const delivery = renderDelivery(manifest, files, lang.id, { pace, theme: t, fragments })
  const dataView = renderDataView(manifest, t)
  const ambientCss = t.dark
    ? `radial-gradient(42% 34% at 82% 18%, ${hexToRgba(t.palette.accent, 0.16)}, transparent 70%),radial-gradient(36% 30% at 12% 86%, ${hexToRgba(t.palette.accent2, 0.11)}, transparent 70%),radial-gradient(70% 60% at 50% 50%, ${hexToRgba(t.palette.panel, 0.45)}, transparent 100%)`
    : `radial-gradient(48% 36% at 90% 8%, ${hexToRgba(t.palette.accent, 0.045)}, transparent 72%)`
  const titleJson = JSON.stringify(manifest.title).replace(/</g, '\\u003c')
  const uiJson = JSON.stringify(ui).replace(/</g, '\\u003c')

  return `<!DOCTYPE html>
<html lang="${lang.attr}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="icon" href="data:,">
<title>${escapeHtml(manifest.title)}</title>
<style>
:root{--bg:${t.palette.bg};--panel:${t.palette.panel};--fg:${t.palette.fg};--muted:${t.palette.muted};--accent:${t.palette.accent};--accent2:${t.palette.accent2};--surface1:${tk.surface1};--surface2:${tk.surface2};--hairline:${tk.hairline};--ink-secondary:${tk.inkSecondary};--ink-on-accent:${tk.inkOnAccent};--ink-on-accent2:${tk.inkOnAccent2 || '#FFFFFF'};--ink-on-positive:${tk.inkOnPositive || '#FFFFFF'};--ink-on-negative:${tk.inkOnNegative || '#FFFFFF'};--ink-on-warning:${tk.inkOnWarning || '#0F172A'};--accent-text:${tk.accentText};--accent-soft:${tk.accentSoft};--positive:${tk.positive};--negative:${tk.negative};--warning:${tk.warning};--cover-bg:${tk.coverBg};--radius:${t.radiusPx ?? 8}px;--font-heading:${safeCssFont(t.fonts.heading)};--font-body:${safeCssFont(t.fonts.body)}}
${CORE_HTML_CSS}
.slide::before{content:"";position:absolute;inset:-20%;pointer-events:none;z-index:-1;background:${ambientCss}}
${motion ? MOTION_HTML_CSS : ''}
${treeShakenLayoutCss}
${needsMediaCss ? deckMedia.MEDIA_CSS : ''}
${VISUAL_CSS}
${hasTemplateMaster ? TEMPLATE_MASTER_CSS : ''}
@media print{
  @page{size:1280px 720px;margin:0}
  html,body{height:auto;overflow:visible;background:#fff}
  body #stage{position:static!important;display:block!important;overflow:visible;padding:0}
  #stage .slide-frame{position:relative;display:block!important;width:100%;height:100vh;break-inside:avoid;transform:none!important;border:0}
  #stage .slide-frame:not(:last-child){break-after:page}
  #stage .slide{position:absolute;display:flex!important;width:100%;height:100%;padding:42px 52px;transform:none!important;animation:none!important;background-color:var(--bg);-webkit-print-color-adjust:exact;print-color-adjust:exact}
  #stage .slide:is(.slide--image,.slide--image-left,.slide--image-right,.slide--chart,.slide--chart-split){padding:0}
  ${motion ? 'body.motion .bullets li{opacity:1 !important;transform:none !important;animation:none !important}body.motion .slide[data-reveal="step"] [data-reveal-step]{opacity:1 !important;transform:none !important;animation:none !important}' : ''}
  #progress,#hud,#notes-panel,#help-panel,#toast,#blank{display:none!important}
}
${delivery.css}
${dataView.css}
${PROJECTION_CSS}
</style>
</head>
<body class="${motion ? 'motion' : 'no-motion'}">
<div id="progress" aria-hidden="true"></div>
${delivery.body}
${dataView.body}
<div id="stage">
${slides}
</div>
<div id="hud" aria-live="polite"><span id="counter">${ui.slide} 1 ${ui.of} ${total}</span>${delivery.navigation}<span id="theme-label">${ui.theme} · ${escapeHtml(themeLabel)}</span><button id="notes-toggle" type="button" title="S · ${escapeHtml(ui.notesToggle)}" aria-controls="notes-panel" aria-expanded="false">${escapeHtml(ui.notesToggle)}</button><button id="presenter-toggle" type="button" title="V · ${escapeHtml(ui.presenterToggle)}">${escapeHtml(ui.presenterToggle)}</button><button id="overview-toggle" type="button" title="G · ${escapeHtml(ui.overviewToggle)}" aria-pressed="false">${escapeHtml(ui.overviewToggle)}</button><button id="help-toggle" type="button" title="?" aria-label="${escapeHtml(ui.helpTitle)}">?</button><button id="fullscreen" type="button" title="F · Fullscreen" aria-label="Fullscreen">⛶</button></div>
<div id="notes-panel" role="region" aria-label="${escapeHtml(ui.notesLabel)}"><div class="notes-head"><span class="notes-label">${escapeHtml(ui.notesLabel)}</span><button id="notes-close" type="button" aria-label="${escapeHtml(ui.notesCloseLabel)}">×</button></div><div id="notes-text"></div></div>
<div id="help-panel" hidden><div class="notes-label">${escapeHtml(ui.helpTitle)}</div><p><kbd>←</kbd> <kbd>→</kbd> / <kbd>Space</kbd> 翻页 · <kbd>Home</kbd> / <kbd>End</kbd> 首末页 · <kbd>S</kbd> ${escapeHtml(ui.notesToggle)} · <kbd>V</kbd> ${escapeHtml(ui.presenterToggle)} · <kbd>G</kbd> ${escapeHtml(ui.overviewToggle)} · <kbd>F</kbd> 全屏 · <kbd>P</kbd> 打印 · <kbd>B</kbd> 黑屏 · <kbd>W</kbd> 白屏 · <kbd>Esc</kbd> ${escapeHtml(ui.closeLabel)} · <kbd>?</kbd> ${escapeHtml(ui.helpTitle)}</p><p>${escapeHtml(ui.presenterHint)}</p><p>${escapeHtml(ui.overviewHint)}</p></div>
<div id="toast" role="status" hidden></div><div id="blank" aria-hidden="true"></div>
<script>
(() => {
  const $ = id => document.getElementById(id), frames = Array.from(document.querySelectorAll('.slide-frame')), slides = Array.from(document.querySelectorAll('.slide'));
  const counter = $('counter'), progress = $('progress'), notesText = $('notes-text'), notesBtn = $('notes-toggle'), overviewBtn = $('overview-toggle'), helpPanel = $('help-panel'), toastEl = $('toast');
  let index = 0, syncDelivery = () => {}, presenterWin = null, presenterInitSent = false, toastTimer = 0;
  const total = slides.length, ui = ${uiJson}, notesOf = i => slides[i]?.dataset?.notes || '', titleOf = i => (slides[i]?.querySelector('h1,h2,.statement-title,.quote-text')?.textContent || '').trim();
  const state = () => { const n = (index + 1) % total; return { index, total, title: titleOf(index), notes: notesOf(index), nextTitle: titleOf(n), nextNotes: notesOf(n) }; };
  window.__dshPpt = { go: d => go(index + d), jump: i => go(i), state };
  const toast = m => { toastEl.textContent = m; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600); };
  const notesOpen = () => document.body.classList.contains('notes-open'), presenterOpen = () => { try { return !!(presenterWin && !presenterWin.closed); } catch (_) { return false; } };
  const sendInit = () => { if (presenterOpen()) try { presenterWin.postMessage({ __dshPpt: 'init', title: document.title.split(' · ')[1] || document.title, css: document.querySelector('style')?.textContent || '', total, slides: slides.map(s => s.outerHTML) }, '*'); } catch (_) {} };
  const sendState = () => { if (!presenterOpen()) return; const n = (index + 1) % total; try { presenterWin.postMessage({ __dshPpt: 'state', index, total, title: titleOf(index), nextTitle: titleOf(n), notes: notesOf(index), nextNotes: notesOf(n), blank: document.body.classList.contains('blank-black') ? 'black' : (document.body.classList.contains('blank-white') ? 'white' : null) }, '*'); } catch (_) {} };
  const updatePresenter = () => sendState();
  const syncNotes = () => { const notes = notesOf(index); notesText.textContent = notes || ui.noNotes; notesText.classList.toggle('is-empty', notes === ''); notesBtn.setAttribute('aria-expanded', notesOpen() ? 'true' : 'false'); updatePresenter(); };
  const isEmbedded = (() => { try { if (window.self !== window.top) return true; const sp = new URLSearchParams(window.location.search || ''); return sp.has('preview') || sp.has('static'); } catch (_) { return true; } })();
  if (isEmbedded) document.body.classList.add('is-embedded');
  function fitStage() {
    if (document.body.classList.contains('overview') || window.matchMedia?.('print').matches) {
      document.body.classList.remove('is-scaled-stage');
      return;
    }
    const vw = window.innerWidth || 1280, vh = window.innerHeight || 720;
    // Above the layout's 1560px content cap, enlarge the entire 16:9 canvas
    // instead of leaving small cards between an anchored header and footer.
    const scaleStage = isEmbedded || vw < 1040 || vh < 600 || vw > 1560 || vh > 900;
    document.body.classList.toggle('is-scaled-stage', scaleStage);
    if (scaleStage) document.documentElement.style.setProperty('--stage-scale', String(Math.min(vw / 1280, vh / 720)));
  }
  window.addEventListener('beforeprint', () => document.body.classList.remove('is-scaled-stage'));
  window.addEventListener('afterprint', fitStage);
  const resetStepReveal = el => { if (el?.dataset?.reveal === 'step') el.querySelectorAll('[data-reveal-step]').forEach(n => n.classList.remove('is-revealed')); };
  const advanceStep = dir => {
    if (document.body.classList.contains('is-embedded')) return false;
    const cur = slides[index]; if (!cur || cur.dataset.reveal !== 'step' || !document.body.classList.contains('motion')) return false;
    const steps = Array.from(cur.querySelectorAll('[data-reveal-step]')); if (!steps.length) return false;
    if (dir > 0) { const h = steps.find(n => !n.classList.contains('is-revealed')); if (h) { h.classList.add('is-revealed'); return true; } return false; }
    const rev = steps.filter(n => n.classList.contains('is-revealed')); if (rev.length) { rev[rev.length - 1].classList.remove('is-revealed'); return true; }
    return false;
  };
  function go(next) {
    if (document.body.classList.contains('blank-black') || document.body.classList.contains('blank-white')) setBlank(null);
    const wrapped = next < 0 || next >= total; index = (next + total) % total;
    slides.forEach((slide, i) => { slide.classList.toggle('is-active', i === index); if (i === index) resetStepReveal(slide); if (frames[i]) frames[i].classList.toggle('is-current', i === index); });
    counter.textContent = ui.slide + ' ' + (index + 1) + ' ' + ui.of + ' ' + total; syncDelivery(index); progress.style.width = ((index + 1) / total * 100) + '%'; document.title = (index + 1) + ' / ' + total + ' · ' + ${titleJson};
    try { history.replaceState?.(null, '', '#slide-' + (index + 1)); } catch (_) {}
    if (wrapped) toast(ui.wrapHint + ' ' + (index + 1) + ' / ' + total); syncNotes();
  }
  const setNotes = on => { document.body.classList.toggle('notes-open', on); if (on) setOverview(false); syncNotes(); };
  const updateThumbScale = () => { if (document.body.classList.contains('overview')) requestAnimationFrame(() => { const w = frames[0]?.getBoundingClientRect().width || 0; if (w > 0) { document.documentElement.style.setProperty('--deck-thumb-scale', String(w / 1280)); document.documentElement.style.setProperty('--deck-thumb-height', (w * 9 / 16) + 'px'); } }); };
  function setOverview(on) { document.body.classList.toggle('overview', on); overviewBtn.setAttribute('aria-pressed', on ? 'true' : 'false'); frames.forEach(frame => { frame.tabIndex = on ? 0 : -1; }); if (on) { document.body.classList.remove('notes-open', 'is-scaled-stage'); helpPanel.hidden = true; syncNotes(); updateThumbScale(); } else fitStage(); }
  function presenterHtml() {
    const cs = getComputedStyle(document.documentElement), val = (k, fb) => cs.getPropertyValue(k).trim() || fb;
    const css = ':root{--bg:' + val('--bg', '#070B14') + ';--panel:' + val('--panel', '#0D1424') + ';--fg:' + val('--fg', '#E8F1FF') + ';--muted:' + val('--muted', '#7E8BA8') + ';--accent:' + val('--accent', '#7C3AED') + ';--accent2:' + val('--accent2', '#06B6D4') + ';--font-heading:' + val('--font-heading', 'sans-serif') + ';--font-body:' + val('--font-body', 'sans-serif') + '}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--font-body);height:100vh;display:flex;flex-direction:column;overflow:hidden}header{display:flex;align-items:center;gap:14px;padding:9px 16px;border-bottom:1px solid color-mix(in srgb,var(--muted) 40%,transparent);font-size:13px;color:var(--muted)}header #ptitle{color:var(--fg);font-weight:700;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}header #pclock{font-variant-numeric:tabular-nums}main{flex:1;display:grid;grid-template-columns:1.12fr .88fr;gap:12px;padding:12px 16px;min-height:0}.col{display:flex;flex-direction:column;gap:10px;min-height:0}.card{background:var(--panel);border:1px solid color-mix(in srgb,var(--muted) 30%,transparent);border-radius:12px;padding:10px 12px;min-height:0;display:flex;flex-direction:column;gap:6px}.card-notes{flex:1}.lbl{color:var(--accent);font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}.pv{position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;border-radius:8px;background:var(--bg);border:1px solid color-mix(in srgb,var(--muted) 25%,transparent);--pv-scale:.3}.pv-slide{position:absolute;left:0;top:0;transform:translate(var(--pv-x,0px),var(--pv-y,0px)) scale(var(--pv-scale,.25));transform-origin:top left}.pv-slide .slide{display:flex !important;position:absolute;left:0;top:0;width:100vw;height:100vh;animation:none !important}.pv-slide .bullets li{opacity:1 !important;animation:none !important}#thumbs{display:flex;gap:8px;overflow-x:auto;padding-bottom:2px}#thumbs .thumb{position:relative;flex:0 0 128px;aspect-ratio:16/9;border-radius:8px;overflow:hidden;border:1px solid color-mix(in srgb,var(--muted) 35%,transparent);cursor:pointer;background:var(--bg);--pv-scale:.09}#thumbs .thumb.is-current{outline:2px solid var(--accent);outline-offset:1px}#pnotes{font-size:var(--notes-size,19px);line-height:1.6;white-space:pre-wrap;overflow:auto;flex:1}footer{display:flex;align-items:center;gap:8px;padding:9px 16px;border-top:1px solid color-mix(in srgb,var(--muted) 40%,transparent);flex-wrap:wrap}button{background:color-mix(in srgb,var(--panel) 90%,transparent);color:var(--fg);border:1px solid color-mix(in srgb,var(--muted) 45%,transparent);border-radius:99px;padding:6px 12px;min-height:34px;font:inherit;font-size:13px;cursor:pointer}button:hover{border-color:var(--accent);color:var(--accent)}button[aria-pressed="true"]{background:var(--accent);color:var(--bg);border-color:var(--accent)}#ptimer{font-variant-numeric:tabular-nums;font-size:20px;font-weight:700;color:var(--accent);margin-left:6px}.bar{flex:1;min-width:100px;height:8px;background:color-mix(in srgb,var(--muted) 28%,transparent);border-radius:99px;overflow:hidden}#pprog{height:100%;width:0;background:var(--accent);transition:width .2s}.hint{color:var(--muted);font-size:11px;width:100%}';
    const js = 'var total=0,index=0,elapsed=0,started=Date.now(),paused=false,notesSize=19,slides=[],curBlank=null,initialized=false,readyTries=0;function q(i){return document.getElementById(i)}function post(m){try{if(window.opener)window.opener.postMessage(m,"*")}catch(e){}}function fmt(ms){var s=Math.max(0,Math.floor(ms/1000)),m=Math.floor(s/60);s%=60;var h=Math.floor(m/60);m%=60;return(h>0?(h<10?"0":"")+h+":":"")+(m<10?"0":"")+m+":"+(s<10?"0":"")+s}function clock(){var d=new Date();return("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2)+":"+("0"+d.getSeconds()).slice(-2)}function tick(){if(!paused)elapsed=Date.now()-started;q("ptimer").textContent=fmt(elapsed);q("pclock").textContent=clock();if(window.requestAnimationFrame)requestAnimationFrame(tick);else setTimeout(tick,250)}function fitBox(b){var rw=b.clientWidth||320,rh=b.clientHeight||180,s=Math.min(rw/window.innerWidth,rh/window.innerHeight);b.style.setProperty("--pv-scale",String(s));b.style.setProperty("--pv-x",(rw-window.innerWidth*s)/2+"px");b.style.setProperty("--pv-y",(rh-window.innerHeight*s)/2+"px")}function fit(){fitBox(q("pv-cur"));fitBox(q("pv-next"));var th=q("thumbs").children;for(var i=0;i<th.length;i++)fitBox(th[i])}function setSlide(b,h){b.innerHTML="";var f=document.createElement("div");f.className="pv-slide";f.innerHTML=h;b.appendChild(f)}function buildThumbs(){var b=q("thumbs");b.innerHTML="";slides.forEach(function(h,i){var t=document.createElement("div");t.className="thumb";var f=document.createElement("div");f.className="pv-slide";f.innerHTML=h;t.appendChild(f);t.addEventListener("click",function(){post({__dshPpt:"cmd",kind:"go",index:i})});b.appendChild(t)});fit()}function renderState(st){index=st.index;total=st.total||total;q("pcounter").textContent=(index+1)+" / "+total;setSlide(q("pv-cur"),slides[index]||"");setSlide(q("pv-next"),slides[(index+1)%total]||"");q("pnotes").textContent=st.notes||' + JSON.stringify(ui.noNotes) + ';q("pprog").style.width=((index+1)/total*100)+"%";curBlank=st.blank||null;q("pv-black").setAttribute("aria-pressed",curBlank==="black"?"true":"false");q("pv-white").setAttribute("aria-pressed",curBlank==="white"?"true":"false");q("pv-black").textContent=curBlank==="black"?"取消黑屏":"黑屏";q("pv-white").textContent=curBlank==="white"?"取消白屏":"白屏";var th=q("thumbs").children;for(var i=0;i<th.length;i++)th[i].classList.toggle("is-current",i===index);fit()}function togglePause(){paused=!paused;if(!paused)started=Date.now()-elapsed;var b=q("pause");b.setAttribute("aria-pressed",paused?"true":"false");b.textContent=paused?"继续":"暂停"}function resetTimer(){started=Date.now();elapsed=0}function applyNotesSize(){document.documentElement.style.setProperty("--notes-size",notesSize+"px")}window.addEventListener("message",function(e){var d=e.data||{};if(d.__dshPpt==="init"&&!initialized){initialized=true;slides=d.slides||[];total=d.total||slides.length;var st=document.createElement("style");st.textContent=d.css||"";document.head.appendChild(st);q("ptitle").textContent=d.title||"";buildThumbs()}else if(d.__dshPpt==="state")renderState(d);else if(d.__dshPpt==="close")window.close()});window.addEventListener("resize",fit);window.addEventListener("beforeunload",function(){post({__dshPpt:"cmd",kind:"closed"})});document.addEventListener("keydown",function(e){var k=e.key,l=k.toLowerCase();if(k==="ArrowRight"||k===" "){e.preventDefault();post({__dshPpt:"cmd",kind:"go",delta:1})}else if(k==="ArrowLeft"){e.preventDefault();post({__dshPpt:"cmd",kind:"go",delta:-1})}else if(k==="Escape"){post({__dshPpt:"cmd",kind:"end"});window.close()}else if(l==="p")togglePause();else if(l==="t")resetTimer();else if(k==="+"||k==="="){notesSize=Math.min(34,notesSize+2);applyNotesSize()}else if(k==="-"){notesSize=Math.max(12,notesSize-2);applyNotesSize()}else if(l==="b")post({__dshPpt:"cmd",kind:"blank",color:curBlank==="black"?null:"black"});else if(l==="w")post({__dshPpt:"cmd",kind:"blank",color:curBlank==="white"?null:"white"})});q("prev").addEventListener("click",function(){post({__dshPpt:"cmd",kind:"go",delta:-1})});q("next").addEventListener("click",function(){post({__dshPpt:"cmd",kind:"go",delta:1})});q("pause").addEventListener("click",togglePause);q("reset").addEventListener("click",resetTimer);q("font-plus").addEventListener("click",function(){notesSize=Math.min(34,notesSize+2);applyNotesSize()});q("font-minus").addEventListener("click",function(){notesSize=Math.max(12,notesSize-2);applyNotesSize()});q("pv-black").addEventListener("click",function(){post({__dshPpt:"cmd",kind:"blank",color:curBlank==="black"?null:"black"})});q("pv-white").addEventListener("click",function(){post({__dshPpt:"cmd",kind:"blank",color:curBlank==="white"?null:"white"})});q("end").addEventListener("click",function(){post({__dshPpt:"cmd",kind:"end"});window.close()});applyNotesSize();tick();function ready(){if(initialized)return;post({__dshPpt:"ready"});if(++readyTries<5)setTimeout(ready,700)}setTimeout(ready,250);';
    return '<!DOCTYPE html><html lang=' + ${JSON.stringify(lang.attr)} + '><head><meta charset="UTF-8"><title>' + ${titleJson} + ' · 演讲者视图</title><style>' + css + '</style></head><body><header><div id="ptitle"></div><div id="pcounter"></div><div id="pclock" title="本地时间"></div></header><main><div class="col"><div class="card"><div class="lbl">' + ${JSON.stringify(ui.currentLabel)} + '</div><div class="pv" id="pv-cur"></div></div><div class="card"><div class="lbl">' + ${JSON.stringify(ui.nextLabel)} + '</div><div class="pv" id="pv-next"></div></div><div class="card"><div class="lbl">SLIDES</div><div id="thumbs"></div></div></div><div class="col"><div class="card card-notes"><div class="lbl">' + ${JSON.stringify(ui.notesLabel)} + '</div><div id="pnotes"></div></div></div></main><footer><button id="prev" title="上一页 (←)">◀</button><button id="next" title="下一页 (→)">▶</button><button id="pause" title="暂停 (P)" aria-pressed="false">暂停</button><button id="reset" title="重置计时 (T)">重置计时</button><button id="font-minus" title="备注字号减小 (-)">A−</button><button id="font-plus" title="备注字号增大 (+)">A+</button><button id="pv-black" title="黑屏 (B)">黑屏</button><button id="pv-white" title="白屏 (W)">白屏</button><button id="end" title="结束放映 (Esc)">结束放映</button><div id="ptimer">00:00</div><div class="bar"><div id="pprog"></div></div><div class="hint">← → 翻页 · P 暂停 · T 重置 · +/- 字号 · B/W 黑/白屏 · Esc 结束</div></footer><scr' + 'ipt>' + js + '</scr' + 'ipt></body></html>';
  }
  async function toggleFullscreen() { try { if (document.fullscreenElement) { await document.exitFullscreen?.(); return; } if (!document.documentElement.requestFullscreen || document.fullscreenEnabled === false) { toast(ui.fullscreenUnavailable); return; } await document.documentElement.requestFullscreen(); if (!document.fullscreenElement) toast(ui.fullscreenUnavailable); } catch (_) { toast(ui.fullscreenUnavailable); } }
  function openPresenter() {
    if (presenterOpen()) { try { presenterWin.focus(); } catch (_) {} return; }
    let url = ''; try { url = URL.createObjectURL(new Blob([presenterHtml()], { type: 'text/html' })); } catch (_) { toast(ui.popupBlocked); return; }
    presenterInitSent = false; presenterWin = window.open(url, 'dsh-ppt-presenter', 'width=1180,height=760');
    if (!presenterWin) { try { URL.revokeObjectURL(url); } catch (_) {} toast(ui.popupBlocked); return; }
    document.body.classList.add('presenting'); document.activeElement?.blur?.(); setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 5000);
  }
  const setBlank = c => { document.body.classList.remove('blank-black', 'blank-white'); if (c === 'black' || c === 'white') document.body.classList.add('blank-' + c); sendState(); };
  function closePresenter() { syncDelivery.closeConsole?.(); if (presenterOpen()) { try { presenterWin.postMessage({ __dshPpt: 'close' }, '*'); presenterWin.close(); } catch (_) {} } document.body.classList.remove('presenting'); presenterInitSent = false; if (document.fullscreenElement) { try { document.exitFullscreen?.(); } catch (_) {} } setBlank(null); }
  // The presentation console and legacy presenter use separate window handles.
  setInterval(() => {
    if (document.body.classList.contains('presenting') && !presenterOpen() && !syncDelivery.consoleOpen?.()) closePresenter();
  }, 800);
  window.addEventListener('message', e => {
    if (!presenterWin || e.source !== presenterWin) return;
    const d = e.data || {}; if (d.__dshPpt === 'cmd' && (d.kind === 'end' || d.kind === 'closed')) { closePresenter(); return; }
    if (!presenterOpen()) return;
    if (d.__dshPpt === 'ready') { if (!presenterInitSent) { presenterInitSent = true; sendInit(); } sendState(); return; }
    if (d.__dshPpt !== 'cmd') return;
    if (d.kind === 'go') { setBlank(null); go(typeof d.index === 'number' ? d.index : index + (d.delta || 0)); sendState(); } else if (d.kind === 'blank') setBlank(d.color || null);
  });
  document.addEventListener('keydown', e => {
    const key = e.key, lower = key.toLowerCase(), t = e.target;
    if ($('review-panel').open || $('dsh-jump-dialog')?.open || $('data-panel')?.open || e.ctrlKey || e.metaKey || e.altKey) return;
    if (key !== 'Escape' && t && (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || t.isContentEditable === true)) return;
    if (key === ' ' && t && (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || t.isContentEditable === true)) return;
    if (key === 'Escape') {
      if ($('dsh-review-comments')?.hidden === false || document.body.classList.contains('draw-active')) return;
      if (!helpPanel.hidden) { helpPanel.hidden = true; return; }
      if (document.body.classList.contains('overview')) { setOverview(false); return; }
      if (notesOpen()) { setNotes(false); return; }
      if (document.body.classList.contains('presenting') || document.body.classList.contains('blank-black') || document.body.classList.contains('blank-white')) { closePresenter(); return; }
      if (document.fullscreenElement) document.exitFullscreen?.(); return;
    }
    const ov = document.body.classList.contains('overview');
    if (key === 'ArrowRight' || key === 'PageDown' || key === ' ' || (key === 'ArrowDown' && !ov)) { e.preventDefault(); if (ov || !advanceStep(1)) go(index + 1); }
    else if (key === 'ArrowLeft' || key === 'PageUp' || (key === 'ArrowUp' && !ov)) { e.preventDefault(); if (ov || !advanceStep(-1)) go(index - 1); }
    else if (/^[1-9]$/.test(key) && !ov) { const jumped = Number(key); if (jumped <= total) { e.preventDefault(); go(jumped - 1); } }
    else if (key === 'Home') { e.preventDefault(); go(0); } else if (key === 'End') { e.preventDefault(); go(total - 1); } else if (key === 'Enter' && ov) { e.preventDefault(); setOverview(false); }
    else if (lower === 'f') void toggleFullscreen(); else if (lower === 'g') setOverview(!ov);
    else if (lower === 's') { if (document.body.classList.contains('presenting')) toast(ui.presenterHint); else { document.body.classList.toggle('notes-open'); syncNotes(); } }
    else if (lower === 'v' || lower === 'p') { e.preventDefault(); if (typeof window.__dshTogglePresenter === 'function') window.__dshTogglePresenter(); else if (presenterOpen()) closePresenter(); else openPresenter(); }
    else if (lower === 'b') setBlank(document.body.classList.contains('blank-black') ? null : 'black'); else if (lower === 'w') setBlank(document.body.classList.contains('blank-white') ? null : 'white'); else if (key === '?') helpPanel.hidden = !helpPanel.hidden;
  });
  let wheelLock = 0, touchStartY = 0, touchOnStage = false;
  document.addEventListener('wheel', e => { if ($('review-panel').open || e.target.closest?.('#hud,#delivery-bar,#notes-panel,#help-panel')) return; const now = Date.now(); if (now - wheelLock < 550 || document.body.classList.contains('overview') || notesOpen()) return; wheelLock = now; if (Math.abs(e.deltaY) > 12) go(index + (e.deltaY > 0 ? 1 : -1)); }, { passive: true });
  document.addEventListener('touchstart', e => { touchOnStage = !$('review-panel').open && !!e.target.closest?.('#stage'); touchStartY = e.touches[0].clientY; }, { passive: true });
  document.addEventListener('touchend', e => { const d = e.changedTouches[0].clientY - touchStartY; if (touchOnStage && Math.abs(d) > 48 && !document.body.classList.contains('overview')) go(index + (d < 0 ? 1 : -1)); }, { passive: true });
  $('fullscreen').addEventListener('click', () => { void toggleFullscreen(); });
  notesBtn.addEventListener('click', () => { if (document.body.classList.contains('presenting')) toast(ui.presenterHint); else setNotes(!notesOpen()); });
  $('notes-close').addEventListener('click', () => setNotes(false));
  $('presenter-toggle').addEventListener('click', () => { if (typeof window.__dshTogglePresenter === 'function') window.__dshTogglePresenter(); else if (presenterOpen()) closePresenter(); else openPresenter(); });
  overviewBtn.addEventListener('click', () => setOverview(!document.body.classList.contains('overview')));
  $('help-toggle').addEventListener('click', () => { helpPanel.hidden = !helpPanel.hidden; });
  frames.forEach((f, i) => { f.addEventListener('click', () => { if (document.body.classList.contains('overview')) { go(i); setOverview(false); } }); f.addEventListener('keydown', e => { if (e.key === 'Enter' && document.body.classList.contains('overview')) { go(i); setOverview(false); } }); });
  window.addEventListener('resize', () => { updateThumbScale(); fitStage(); }); window.addEventListener('beforeunload', closePresenter);
  ${delivery.script}
  window.addEventListener('dsh-data-change', () => { syncNotes(); if (presenterOpen()) sendInit(); updatePresenter(); });
  fitStage(); const start = Number.parseInt(location.hash?.replace('#slide-', ''), 10); go(Number.isInteger(start) ? start - 1 : 0);
})();
</script>
${dataView.script}
</body>
</html>`
}

function renderHtmlSlide(slide, index, ui, langId, manifest = {}, theme, tmSlideArg, useSidPlaceholder = false) {
  const layout = slide.layout || 'bullets', total = manifest.slides?.length ?? 1, number = String(index + 1).padStart(2, '0')
  const tmSlide = tmSlideArg !== undefined ? tmSlideArg : resolveTemplateMasterForSlide(manifest, slide)
  const slideTheme = tmSlide ? adaptThemeForMasterSurface(theme, tmSlide.roleSpec) : theme
  const chromeStyle = resolveChromeStyle(slideTheme, slide, manifest.brand)
  let inner = deckMedia.MEDIA_LAYOUTS.has(layout)
    ? deckMedia.renderMediaHtml(slide, manifest, slideTheme)
    : renderCoreSlideHtml(slide, index, total, ui, langId, manifest, slideTheme)

  const isStepReveal = slide.reveal === 'step'
  if (isStepReveal && inner.includes('data-item-index="')) {
    let stepSeq = 0
    inner = inner.replace(/data-item-index="(\d+)"/g, (_, idxStr) => `data-item-index="${idxStr}" data-reveal-step="${++stepSeq}"`)
  }
  const resolvedTransition = resolveSlideTransition(slide, manifest.motionProfile)
  const sidToken = useSidPlaceholder ? '__DSH_SID__' : (typeof slide.id === 'string' && slide.id.trim() ? ' data-slide-id="' + escapeHtml(slide.id) + '"' : '')
  const attrs = [
    'data-index="' + number + '"' + sidToken,
    'data-chrome="' + escapeHtml(chromeStyle) + '"',
    isStepReveal ? 'data-reveal="step"' : '',
    resolvedTransition && resolvedTransition !== 'fade' ? 'data-transition="' + escapeHtml(resolvedTransition) + '"' : '',
    typeof slide.notes === 'string' && slide.notes.trim() ? 'data-notes="' + escapeHtml(slide.notes) + '"' : '',
    slide.visual?.density ? 'data-density="' + escapeHtml(slide.visual.density) + '"' : '',
    (layout === 'table' || layout === 'harvey') ? 'data-table-style="' + escapeHtml(slide.tableStyle || slide.visual?.tableStyle || slideTheme.defaultTableStyle || 'consulting') + '"' : '',
  ].filter(Boolean).join(' ')
  const combinedStyle = [
    visualHtmlStyle(slide.visual),
    tmSlide ? roleThemeCssVarsInline(slideTheme, tmSlide.roleSpec) : '',
    tmSlide ? safeInsetsHtmlPaddingStyle(tmSlide.safeInsets, deckMedia.MEDIA_LAYOUTS.has(layout)) : '',
  ].filter(Boolean).join(';')
  const hasLogo = Boolean(manifest.brand?.logoAssetId) && !tmSlide?.yieldLogo
  const isFraming = FRAMING_LAYOUTS.has(layout)
  const slideClasses = 'slide slide--' + escapeHtml(layout) + (layout === 'bullets' ? ' bullets' : '') + (hasLogo ? ' has-brand-logo' : '')
    + (tmSlide ? ' has-template-master' + (tmSlide.yieldChrome ? ' tm-yield-chrome' : '') + (safeInsetsHtmlPaddingStyle(tmSlide.safeInsets, deckMedia.MEDIA_LAYOUTS.has(layout)) ? ' has-tm-insets' : '') : '')
  const watermarkHtml = (!isFraming && typeof manifest.brand?.watermark === 'string' && manifest.brand.watermark.trim())
    ? `<div class="brand-watermark" aria-label="Watermark">${escapeHtml(manifest.brand.watermark.trim())}</div>` : ''
  const masterLayerHtml = tmSlide ? renderMasterLayerHtml(tmSlide, manifest.assets, index) : ''
  const showFooter = Boolean(manifest.brand?.footer && !tmSlide?.yieldFooter && !isFraming && chromeStyle !== 'academic-minimal' && !inner.includes('class="brand-footer"'))
  return `<section class="${slideClasses}" ${attrs}${combinedStyle ? ' style="' + escapeHtml(combinedStyle) + '"' : ''}>${masterLayerHtml}<div class="slide-inner">${inner}</div>${watermarkHtml}${hasLogo ? `<img class="brand-logo" src="${escapeHtml(manifest.assets?.[manifest.brand.logoAssetId]?.data ?? '')}" alt="${escapeHtml(manifest.brand.name || 'Logo')}"/>` : ''}${showFooter ? `<div class="brand-footer">${escapeHtml(manifest.brand.footer)}</div>` : ''}</section>`
}

// ---------------------------------------------------------------------------
// PPTX（原生 OOXML 装配 + 图片/去重 Logo/页脚/Chart 拼接 + Per-Slide LRU 缓存）
// ---------------------------------------------------------------------------

const hex = (v) => String(v).replace('#', '').toUpperCase()
const XML_HDR = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const NS_PML = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
const GRP_HDR = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
const CLR_MAP_ATTRS = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'

function slideShapeList(slide, index, total, theme, langId, manifest = {}, tmSlideArg) {
  const lang = langId || 'zh-CN', idBase = (index + 1) * 10
  const tmSlide = tmSlideArg !== undefined ? tmSlideArg : resolveTemplateMasterForSlide(manifest, slide)
  const slideTheme = tmSlide ? adaptThemeForMasterSurface(theme, tmSlide.roleSpec) : theme
  let xml = ''
  if (deckMedia.MEDIA_LAYOUTS.has(slide.layout)) {
    const fh = { latinHeading: pptxFontName(slideTheme.fonts.heading), eaHeading: pptxEastAsianFont(slideTheme.fonts.heading), latinBody: pptxFontName(slideTheme.fonts.body), eaBody: pptxEastAsianFont(slideTheme.fonts.body) }
    const mediaShapes = typeof deckMedia.renderMediaPptxShapes === 'function' ? deckMedia.renderMediaPptxShapes(slide, index, slideTheme, lang, fh, total, manifest) : ''
    if (mediaShapes.includes('name="Page number"') || tmSlide?.yieldSlideNumber) xml = mediaShapes
    else {
      const folio = String(index + 1).padStart(2, '0') + ' / ' + String(total).padStart(2, '0')
      xml = mediaShapes + ooxmlShape(idBase + 9, 'Page number', { x: 10.65, y: 6.95, w: 2.06, h: 0.32 }, {
        txBox: true, anchor: 'ctr', marginsIn: { l: 0, r: 0, t: 0, b: 0 },
        paragraphs: [ooxmlRichParagraph(folio, { sizePt: 9.5, color: slideTheme.tokens.inkMuted, lang, align: 'r', font: slideTheme.fonts.body, lineHeight: 1.15 })],
      })
    }
  } else {
    xml = renderCoreSlidePptx(slide, index, total, slideTheme, lang, manifest)
  }
  let outXml = visualShapeXml(xml, slide.visual)
  if (tmSlide) {
    outXml = remapShapesXmlToSafeZone(outXml, tmSlide.safeInsets)
    if (tmSlide.roleSpec?.needsScrim) outXml = buildPptxScrimShapeXml(tmSlide.safeInsets, Boolean(tmSlide.roleSpec.dark), (index + 1) * 1000 + 980) + outXml
  }
  return outXml
}

function buildPicXml(spId, rId, name, alt, boxIn, asset, fit, focalPoint = 'center') {
  const bx = Math.round(boxIn.x * EMU_PER_IN), by = Math.round(boxIn.y * EMU_PER_IN)
  const bw = Math.max(1, Math.round(boxIn.w * EMU_PER_IN)), bh = Math.max(1, Math.round(boxIn.h * EMU_PER_IN))
  let fx = bx, fy = by, fw = bw, fh = bh, srcRect = ''
  const nw = asset.width || 1, nh = asset.height || 1
  if (fit === 'contain') {
    const scale = Math.min(bw / nw, bh / nh)
    fw = Math.max(1, Math.round(nw * scale)); fh = Math.max(1, Math.round(nh * scale))
    fx = bx + Math.round((bw - fw) / 2); fy = by + Math.round((bh - fh) / 2)
  } else if (fit === 'cover') {
    const natural = nw / nh, target = boxIn.w / Math.max(1e-6, boxIn.h), fp = String(focalPoint || 'center').toLowerCase()
    if (natural > target + 1e-4) {
      const ex = 1 - target / natural, l = fp === 'left' ? 0 : fp === 'right' ? ex : ex / 2, r = Math.max(0, ex - l)
      const la = Math.round(l * 100000), ra = Math.round(r * 100000)
      if (la > 0 || ra > 0) srcRect = `<a:srcRect${la > 0 ? ` l="${la}"` : ''}${ra > 0 ? ` r="${ra}"` : ''}/>`
    } else if (target > natural + 1e-4) {
      const ex = 1 - natural / target, t = fp === 'top' ? 0 : fp === 'bottom' ? ex : ex / 2, b = Math.max(0, ex - t)
      const ta = Math.round(t * 100000), ba = Math.round(b * 100000)
      if (ta > 0 || ba > 0) srcRect = `<a:srcRect${ta > 0 ? ` t="${ta}"` : ''}${ba > 0 ? ` b="${ba}"` : ''}/>`
    }
  }
  const effectiveAlt = asset.mime === 'image/webp'
    ? `${alt || name} [WebP fallback PNG — convert source image to PNG/JPEG for full PowerPoint/WPS display]` : (alt || name)
  return `<p:pic><p:nvPicPr><p:cNvPr id="${spId}" name="${escapeXml(name)}" descr="${escapeXml(effectiveAlt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/>${srcRect}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${fx}" y="${fy}"/><a:ext cx="${fw}" cy="${fh}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
}

function buildBrandFooterXml(spId, boxIn, text, slideTheme, langAttr) {
  const x = Math.round(boxIn.x * EMU_PER_IN), y = Math.round(boxIn.y * EMU_PER_IN)
  const w = Math.max(1, Math.round(boxIn.w * EMU_PER_IN)), h = Math.max(1, Math.round(boxIn.h * EMU_PER_IN))
  const lat = escapeXml(pptxFontName(slideTheme.fonts.body)), ea = escapeXml(pptxEastAsianFont(slideTheme.fonts.body))
  return `<p:sp><p:nvSpPr><p:cNvPr id="${spId}" name="Brand footer"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="45720" tIns="22860" rIns="45720" bIns="22860"/><a:lstStyle/><a:p><a:r><a:rPr lang="${escapeXml(langAttr)}" sz="950" dirty="0"><a:solidFill><a:srgbClr val="${hex(slideTheme.palette.muted)}"/></a:solidFill><a:latin typeface="${lat}"/><a:ea typeface="${ea}"/></a:rPr><a:t>${escapeXml(text)}</a:t></a:r></a:p></p:txBody></p:sp>`
}

function buildChartFrameXml(spId, chartRId, boxEmu) {
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${spId}" name="Editable data chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${boxEmu.x}" y="${boxEmu.y}"/><a:ext cx="${boxEmu.w}" cy="${boxEmu.h}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${chartRId}"/></a:graphicData></a:graphic></p:graphicFrame>`
}

function wrapTiming(clickPars, bldPs) {
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${clickPars}</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst><p:bldLst>${bldPs}</p:bldLst></p:timing>`
}

function bulletTimingXml(spid, clicks) {
  let id = 2
  const next = () => String(++id), pars = []
  for (let i = 0; i < clicks; i += 1) {
    pars.push(`<p:par><p:cTn id="${next()}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${next()}" presetID="1" presetClass="entr" presetSubtype="0" fill="hold" grpId="0" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="${next()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${spid}"><p:txEl><p:pRg st="${i}" end="${i}"/></p:txEl></p:spTgt></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`)
  }
  return wrapTiming(pars.join(''), `<p:bldP spid="${spid}" grpId="0"/>`)
}

function multiShapeTimingXml(groups) {
  let id = 2
  const next = () => String(++id), allSpids = []
  const clickPars = groups.map((g) => (Array.isArray(g) ? g : [g])).filter((g) => g.length).map((group, grpIdx) => {
    const members = group.map((spid, mIdx) => {
      allSpids.push({ spid, grpIdx })
      return `<p:par><p:cTn id="${next()}" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" grpId="${grpIdx}" nodeType="${mIdx === 0 ? 'clickEffect' : 'withEffect'}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="${next()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set><p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${next()}" dur="350"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>`
    }).join('')
    return `<p:par><p:cTn id="${next()}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${next()}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${members}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`
  })
  return wrapTiming(clickPars.join(''), allSpids.map(({ spid, grpIdx }) => `<p:bldP spid="${spid}" grpId="${grpIdx}"/>`).join(''))
}

function parseShapeBoxes(shapesXml) {
  const boxes = []
  const re = /<p:(sp|cxnSp)\b[^>]*>[\s\S]*?<p:cNvPr\s+id="(\d+)"\s+name="([^"]*)"[\s\S]*?<a:off\s+x="(\d+)"\s+y="(\d+)"\s*\/>\s*<a:ext\s+cx="(\d+)"\s+cy="(\d+)"\s*\/>[\s\S]*?<\/p:\1>/g
  for (const m of shapesXml.matchAll(re)) boxes.push({ tag: m[1], spid: m[2], name: m[3], x: Number(m[4]), y: Number(m[5]), w: Number(m[6]), h: Number(m[7]) })
  return boxes
}

const STEP_NAME_RE = /^(?:KPI Surface|KPI Hero Surface|KPI Sat Val|Card Surface|Card Hero Surface|Comparison Card|Issue Card|Matrix Surface|Matrix Cell|Matrix Quadrant|Step Surface|Timeline Card|Timeline Step|Stage |Layer |Chevron |Iso Info Card|Iso Pillar Cap|Iso Stack Card|IssueTree Branch|Pricing Card|Gauge Row)/i
const EXCLUDE_ANCHOR_RE = /hairline|rule|bar|shadow|top|bottom|accent|editorial|label|tag|badge|head|title|desc|stripe|axis|connector|number|rail|leader|anchor|tick|pill/i
const EXCLUDE_CHILD_RE = /^(?:Title|Kicker|Header|Footer|Page number|Brand|Takeaway|Slide |Beamer |Editorial folio|Gov |Watermark)/i

function extractStepRevealGroups(shapesXml) {
  const all = parseShapeBoxes(shapesXml), anchors = [], anchorSet = new Set()
  for (const b of all) if (STEP_NAME_RE.test(b.name) && !EXCLUDE_ANCHOR_RE.test(b.name) && !anchorSet.has(b.spid)) { anchorSet.add(b.spid); anchors.push(b) }
  const capped = anchors.slice(0, 8)
  if (capped.length < 2) return []
  const claimed = new Set(capped.map((a) => a.spid)), pad = 70000
  return capped.map((a) => {
    const group = [a.spid]
    for (const c of all) {
      if (claimed.has(c.spid) || c.w > 10000000 || EXCLUDE_CHILD_RE.test(c.name)) continue
      const cx = c.x + c.w / 2, cy = c.y + c.h / 2
      if (cx >= a.x - pad && cx <= a.x + a.w + pad && cy >= a.y - pad && cy <= a.y + a.h + pad) { claimed.add(c.spid); group.push(c.spid) }
    }
    return group
  })
}

const WIPE_LAYOUTS = new Set(['chart', 'chart-split', 'waterfall', 'radar', 'heatmap', 'treemap', 'gauge'])
function resolveSlideTransition(slide, motionProfile) {
  const explicit = String(slide?.transition ?? '').trim().toLowerCase()
  if (['fade', 'push', 'wipe', 'cover', 'cut', 'none'].includes(explicit)) return explicit
  if (motionProfile === 'subtle') return 'fade'
  if (motionProfile === 'keynote') {
    const l = String(slide?.layout ?? 'bullets')
    if (FRAMING_LAYOUTS.has(l) || l === 'statement' || l === 'quote') return 'fade'
    return WIPE_LAYOUTS.has(l) ? 'wipe' : 'push'
  }
  return 'fade'
}

function transitionXmlFor(motionProfile, slide) {
  const k = resolveSlideTransition(slide, motionProfile)
  if (k === 'none') return ''
  if (k === 'cut') return '<p:transition spd="fast"><p:cut/></p:transition>'
  if (k === 'push' || k === 'wipe' || k === 'cover') return `<p:transition spd="med"><p:${k} dir="l"/></p:transition>`
  return `<p:transition spd="${motionProfile === 'subtle' ? 'fast' : 'med'}"><p:fade/></p:transition>`
}

function buildSlideMotionXml(slide, index, shapesXml, motionProfile) {
  let motionXml = transitionXmlFor(motionProfile, slide)
  const bullets = Array.isArray(slide.bullets) ? slide.bullets : [], bodySpid = (index + 1) * 10 + 3
  if (slide.reveal === 'step' && slide.layout !== 'bullets') {
    const g = extractStepRevealGroups(shapesXml)
    if (g.length >= 2) motionXml += multiShapeTimingXml(g)
  } else if (slide.layout === 'bullets' && bullets.length >= 2) {
    if (shapesXml.includes('id="' + bodySpid + '"')) motionXml += bulletTimingXml(bodySpid, bullets.length)
    else {
      const rowMap = new Map()
      for (const box of parseShapeBoxes(shapesXml)) {
        const m = /^Bullet (?:Row|Math Label|Math Plate|Equation|Math Suffix)\s+(\d+)$/i.exec(box.name)
        if (!m) continue
        const n = Number(m[1]); if (!rowMap.has(n)) rowMap.set(n, []); rowMap.get(n).push(box.spid)
      }
      const splitGroups = [...rowMap.entries()].sort((a, b) => a[0] - b[0]).map(([, spids]) => spids)
      if (splitGroups.length >= 2) motionXml += multiShapeTimingXml(splitGroups)
    }
  }
  return motionXml
}

const slideRelXml = (hasNotes, idx, layoutIdx = 1, extraRels = []) =>
  `${XML_HDR}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${REL_BASE}slideLayout" Target="../slideLayouts/slideLayout${layoutIdx}.xml"/>${hasNotes ? `<Relationship Id="rId2" Type="${REL_BASE}notesSlide" Target="../notesSlides/notesSlide${idx}.xml"/>` : ''}${extraRels.join('')}</Relationships>`

function presentationXml(slideCount, hasNotesMaster, masterList = null) {
  const masters = masterList?.length ? masterList : [{ index: 1 }], mc = masters.length
  const mIds = masters.map((_, i) => `<p:sldMasterId id="${2147483648 + i}" r:id="rId${i + 1}"/>`).join('')
  const sIds = Array.from({ length: slideCount }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${mc + 1 + i}"/>`).join('')
  const nm = hasNotesMaster ? `<p:notesMasterIdLst><p:notesMasterId id="${masterList?.length ? 2147483660 : 2147483649}" r:id="rId${mc + slideCount + 1}"/></p:notesMasterIdLst>` : ''
  return `${XML_HDR}<p:presentation ${NS_PML}><p:sldMasterIdLst>${mIds}</p:sldMasterIdLst><p:sldIdLst>${sIds}</p:sldIdLst>${nm}<p:sldSz cx="${EMU_W}" cy="${EMU_H}" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`
}

function presentationRelXml(slideCount, hasNotesMaster, masterList = null) {
  const masters = masterList?.length ? masterList : [{ index: 1 }], mc = masters.length
  const mRels = masters.map((m, i) => `<Relationship Id="rId${i + 1}" Type="${REL_BASE}slideMaster" Target="slideMasters/slideMaster${m.index}.xml"/>`).join('')
  const sRels = Array.from({ length: slideCount }, (_, i) => `<Relationship Id="rId${mc + 1 + i}" Type="${REL_BASE}slide" Target="slides/slide${i + 1}.xml"/>`).join('')
  const nRel = hasNotesMaster ? `<Relationship Id="rId${mc + slideCount + 1}" Type="${REL_BASE}notesMaster" Target="notesMasters/notesMaster1.xml"/>` : ''
  return `${XML_HDR}<Relationships xmlns="${REL_NS}">${mRels}${sRels}${nRel}</Relationships>`
}

const notesMasterXml = () => `${XML_HDR}<p:notesMaster ${NS_PML}><p:cSld><p:spTree>${GRP_HDR}</p:spTree></p:cSld><p:clrMap ${CLR_MAP_ATTRS}/><p:notesStyle><a:lvl1pPr><a:defRPr sz="1200"/></a:lvl1pPr></p:notesStyle></p:notesMaster>`
const notesMasterRelXml = () => `${XML_HDR}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${REL_BASE}theme" Target="../theme/theme1.xml"/></Relationships>`
const notesSlideRelXml = (idx) => `${XML_HDR}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${REL_BASE}slide" Target="../slides/slide${idx}.xml"/><Relationship Id="rId2" Type="${REL_BASE}notesMaster" Target="../notesMasters/notesMaster1.xml"/></Relationships>`
const slideMasterRelXml = () => `${XML_HDR}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${REL_BASE}slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL_BASE}theme" Target="../theme/theme1.xml"/></Relationships>`
const slideLayoutXml = () => `${XML_HDR}<p:sldLayout ${NS_PML} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GRP_HDR}</p:spTree></p:cSld><p:clrMapOvr><a:overrideClrMapping ${CLR_MAP_ATTRS}/></p:clrMapOvr></p:sldLayout>`
const slideLayoutRelXml = () => `${XML_HDR}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${REL_BASE}slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`
const rootRelXml = () => `${XML_HDR}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${REL_BASE}officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL_BASE}extended-properties" Target="docProps/app.xml"/></Relationships>`
const coreXml = (title) => `${XML_HDR}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(title)}</dc:title><dc:creator>dsh-ppt</dc:creator><cp:lastModifiedBy>dsh-ppt</cp:lastModifiedBy></cp:coreProperties>`
const appXml = (sc, nc) => `${XML_HDR}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>dsh-ppt</Application><PresentationFormat>Widescreen</PresentationFormat><Slides>${sc}</Slides><Notes>${nc}</Notes><HiddenSlides>0</HiddenSlides></Properties>`

function notesSlideXml(notes, langId) {
  const lang = langId || 'zh-CN'
  const paras = String(notes ?? '').split('\n').filter((l) => l.trim()).map((l) => `<a:p><a:r><a:rPr lang="${lang}" sz="1200" dirty="0"/><a:t>${escapeXml(l)}</a:t></a:r></a:p>`).join('')
  return `${XML_HDR}<p:notes ${NS_PML}><p:cSld><p:spTree>${GRP_HDR}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:overrideClrMapping ${CLR_MAP_ATTRS}/></p:clrMapOvr></p:notes>`
}

function slideMasterXml(theme) {
  const lat = escapeXml(pptxFontName(theme.fonts.body)), ea = escapeXml(pptxEastAsianFont(theme.fonts.body)), fg = hex(theme.palette.fg)
  const levels = Array.from({ length: 9 }, (_, i) => `<a:lvl${i + 1}pPr marL="${342900 + i * 342900}" indent="-342900"><a:defRPr sz="${Math.max(1100, 2000 - i * 100)}"><a:solidFill><a:srgbClr val="${fg}"/></a:solidFill><a:latin typeface="${lat}"/><a:ea typeface="${ea}"/></a:defRPr></a:lvl${i + 1}pPr>`).join('')
  return `${XML_HDR}<p:sldMaster ${NS_PML}><p:cSld><p:spTree>${GRP_HDR}</p:spTree></p:cSld><p:clrMap ${CLR_MAP_ATTRS}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${levels}</p:titleStyle><p:bodyStyle>${levels}</p:bodyStyle><p:otherStyle>${levels}</p:otherStyle></p:txStyles></p:sldMaster>`
}

export function themeXml(theme) {
  const p = theme.palette, s = theme.tokens?.chartSeries ?? [p.accent, p.accent2, p.fg, p.muted, p.accent, p.accent2]
  const c = (n, v) => `<a:${n}><a:srgbClr val="${hex(v)}"/></a:${n}>`
  const phFill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  return `${XML_HDR}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="dsh-ppt ${escapeXml(theme.name?.en ?? theme.id ?? 'Theme')}"><a:themeElements><a:clrScheme name="dsh-ppt">${c('dk1', p.fg)}${c('lt1', p.bg)}${c('dk2', p.muted)}${c('lt2', p.panel)}${c('accent1', s[0] ?? p.accent)}${c('accent2', s[1] ?? p.accent2)}${c('accent3', s[2] ?? p.fg)}${c('accent4', s[3] ?? p.muted)}${c('accent5', s[4] ?? p.accent)}${c('accent6', s[5] ?? p.accent2)}${c('hlink', p.accent)}${c('folHlink', p.accent2)}</a:clrScheme><a:fontScheme name="dsh-ppt"><a:majorFont><a:latin typeface="${escapeXml(pptxFontName(theme.fonts.heading))}"/><a:ea typeface="${escapeXml(pptxEastAsianFont(theme.fonts.heading))}"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${escapeXml(pptxFontName(theme.fonts.body))}"/><a:ea typeface="${escapeXml(pptxEastAsianFont(theme.fonts.body))}"/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="dsh-ppt"><a:fillStyleLst>${phFill}${phFill}${phFill}</a:fillStyleLst><a:lnStyleLst><a:ln w="6350" cap="flat" cmpd="sng" algn="ctr">${phFill}<a:prstDash val="solid"/></a:ln><a:ln w="12700" cap="flat" cmpd="sng" algn="ctr">${phFill}<a:prstDash val="solid"/></a:ln><a:ln w="19050" cap="flat" cmpd="sng" algn="ctr">${phFill}<a:prstDash val="solid"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${phFill}${phFill}${phFill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
}

function contentTypesXml(slideCount, noteIndexes, extra = null) {
  const seenExts = new Set(['rels', 'xml'])
  let defaultExts = ''
  const addDefault = (ext, mime) => { const k = ext.toLowerCase(); if (!seenExts.has(k)) { seenExts.add(k); defaultExts += `<Default Extension="${k}" ContentType="${mime}"/>` } }
  if (extra?.defaultExtXml) {
    for (const m of extra.defaultExtXml.matchAll(/Extension="([^"]+)"[^>]*ContentType="([^"]+)"/g)) addDefault(m[1], m[2])
  }
  if (extra?.mediaExts) for (const [ext, mime] of extra.mediaExts) addDefault(ext, mime)
  const overrides = Array.from({ length: slideCount }, (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')
  const notesOv = noteIndexes.map((i) => `<Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`).join('')
  const notesMasterOv = noteIndexes.length ? '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>' : ''
  const masterOv = extra?.overridesXml || '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
  return `${XML_HDR}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${defaultExts}<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>${masterOv}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${notesMasterOv}${overrides}${notesOv}${extra?.chartOverridesXml || ''}</Types>`
}

function getCachedMediaEntry(assetId, asset, theme) {
  const isWebp = asset.mime === 'image/webp'
  const themeKey = isWebp ? `${theme?.tokens?.surface1 || theme?.palette?.panel || ''}|${theme?.palette?.accent || ''}|${theme?.tokens?.hairline || ''}` : ''
  const key = isWebp ? `webp:${assetId}:${asset.width}x${asset.height}:${themeKey}` : `raw:${assetSig({ [assetId]: asset }, assetId)}`
  let cached = lruGet(MEDIA_ENTRY_CACHE, key)
  if (!cached) {
    const bytes = isWebp ? buildWebpFallbackPng(asset.width, asset.height, theme) : Buffer.from(asset.data.slice(asset.data.indexOf(',') + 1), 'base64')
    const ext = isWebp || asset.mime === 'image/png' ? 'png' : 'jpg'
    const mime = ext === 'png' ? 'image/png' : 'image/jpeg'
    cached = { ext, mime, precompressed: { crc: crc32Buf(bytes), method: 0, payload: bytes, uncompLen: bytes.length } }
    lruSet(MEDIA_ENTRY_CACHE, key, cached, 128)
  }
  return cached
}

export function buildPptx(manifest, themeInput, languageInput, pptxOpts = {}) {
  const theme = themeInput?.id ? themeInput : resolveTheme(themeInput)
  const language = languageInput?.id ? languageInput : resolveLanguage(languageInput)
  const motion = manifest.motion !== false, slides = manifest.slides, assets = manifest.assets || {}
  const noteIndexSet = new Set(), noteIndexes = []
  slides.forEach((s, i) => { if (typeof s.notes === 'string' && s.notes.trim()) { noteIndexes.push(i); noteIndexSet.add(i) } })
  const hasNotesMaster = noteIndexes.length > 0, tm = manifest.brand?.templateMaster
  const nativeSupport = buildNativeMasterPptxSupport(tm, assets)
  const overlaySupport = !nativeSupport ? buildOverlayMasterPptxSupport(tm, assets) : null

  const mediaTargetByKey = new Map(), mediaZipEntries = [], mediaExts = new Map()
  let mediaSeq = 0, chartSeq = 0
  const chartZipEntries = []
  let chartOverridesXml = ''

  const registerMedia = (assetId, asset, slideTheme, dedup = false) => {
    const cached = getCachedMediaEntry(assetId, asset, slideTheme), isWebp = asset.mime === 'image/webp'
    const shouldDedup = dedup || assetId === manifest.brand?.logoAssetId
    const dedupKey = shouldDedup ? (isWebp ? `${assetId}:webp:${slideTheme.id}` : assetId) : ''
    let targetName = dedupKey ? mediaTargetByKey.get(dedupKey) : null
    if (!targetName) {
      targetName = `img_${++mediaSeq}.${cached.ext}`
      if (dedupKey) mediaTargetByKey.set(dedupKey, targetName)
      mediaZipEntries.push({ name: `ppt/media/${targetName}`, precompressed: cached.precompressed })
      mediaExts.set(cached.ext, cached.mime)
    }
    return targetName
  }

  const slideZipEntries = [], tSig = themeCacheSig(theme), bSig = brandCacheSig(manifest.brand)
  const chartPayloads = pptxOpts.chartPayloads || null
  const missingWaterfallSlides = []

  slides.forEach((slide, index) => {
    const hasNotes = noteIndexSet.has(index)
    const layoutIdx = nativeSupport ? nativeSupport.layoutIndexForSlide(slide) : 1
    const overlay = overlaySupport ? overlaySupport.compileSlideOverlay(slide, index) : null
    const tmSlide = resolveTemplateMasterForSlide(manifest, slide)
    const slideTheme = tmSlide ? adaptThemeForMasterSurface(theme, tmSlide.roleSpec) : theme
    const mapBox = (b) => (tmSlide ? mapBoxToSafeZone(b, tmSlide.safeInsets) : b)

    const extraRels = [...(overlay?.extraRels || [])]
    let rIdSeq = 100, spIdSeq = (index + 1) * 10000 + 100
    const allocRel = (type, target) => { const id = `rId${rIdSeq++}`; extraRels.push(`<Relationship Id="${id}" Type="${REL_BASE}${type}" Target="${target}"/>`); return id }
    const relByTarget = new Map()
    const allocImgRel = (targetName) => {
      let id = relByTarget.get(targetName)
      if (!id) { id = allocRel('image', `../media/${targetName}`); relByTarget.set(targetName, id) }
      return id
    }

    const beforePics = [], afterPics = [], picCacheKeyParts = []
    const queuePic = (assetId, box, fit, name, alt, focalPoint = 'center', sendToBack = false, dedup = false) => {
      const asset = assets[assetId]
      if (!asset?.data) return
      const targetName = registerMedia(assetId, asset, slideTheme, dedup), rId = allocImgRel(targetName), spId = spIdSeq++
      const xml = buildPicXml(spId, rId, name, alt, box, asset, fit, focalPoint)
      ;(sendToBack ? beforePics : afterPics).push(xml)
      picCacheKeyParts.push(`${spId}:${rId}:${name}:${alt || ''}:${box.x.toFixed(3)},${box.y.toFixed(3)},${box.w.toFixed(3)},${box.h.toFixed(3)}:${fit}:${focalPoint}:${sendToBack ? 1 : 0}:${asset.width}x${asset.height}:${asset.mime}`)
    }

    const boxes = deckMedia.MEDIA_LAYOUTS.has(slide.layout) ? deckMedia.mediaBoxes(slide.layout, slide.variant, slide, manifest) : deckMedia.mediaBoxes('image')
    if (Array.isArray(boxes.gallery) && Array.isArray(slide.images) && slide.images.length > 1) {
      boxes.gallery.forEach((gBox, gIdx) => {
        const img = slide.images[gIdx]
        if (img?.assetId) queuePic(img.assetId, mapBox(gBox), img.fit || 'cover', `Gallery image ${gIdx + 1}`, img.alt, img.focalPoint)
      })
    } else if (slide.image?.assetId) {
      let targetBox = boxes.image, targetFit = slide.image.fit
      const isFullBleed = slide.layout === 'image' && String(slide.variant || '').toLowerCase() === 'full-bleed'
      if (slide.layout === 'cover') { targetBox = { x: 6.65, y: 0, w: 6.6833, h: 7.5 }; targetFit = slide.image.fit || 'cover' }
      else if (slide.layout === 'mockup') {
        const chromeCfg = getChromeConfig(resolveChromeStyle(slideTheme, slide, manifest.brand), slideTheme)
        const bodyH = (typeof slide.takeaway === 'string' && slide.takeaway.trim() ? 6.08 : 6.72) - chromeCfg.bodyTopY
        targetBox = computeMockupGeometry(slide, chromeCfg.bodyTopY, bodyH).screenBox; targetFit = slide.image.fit || 'cover'
      }
      queuePic(slide.image.assetId, isFullBleed ? targetBox : mapBox(targetBox), targetFit, 'Slide image', slide.image.alt, slide.image.focalPoint, isFullBleed)
    }

    let chartFrameXml = '', chartCacheKey = ''
    const chartPayload = chartPayloads?.get(index)
    if (chartPayload) {
      const cNum = ++chartSeq, cRId = allocRel('chart', `../charts/chart${cNum}.xml`), cSpId = spIdSeq++
      chartFrameXml = buildChartFrameXml(cSpId, cRId, chartPayload.boxEmu)
      chartCacheKey = `${cSpId}:${cRId}:${chartPayload.boxEmu.x},${chartPayload.boxEmu.y},${chartPayload.boxEmu.w},${chartPayload.boxEmu.h}`
      chartZipEntries.push(
        chartPayload.precompChart ? { name: `ppt/charts/chart${cNum}.xml`, precompressed: chartPayload.precompChart } : { name: `ppt/charts/chart${cNum}.xml`, data: chartPayload.chartXml },
        { name: `ppt/charts/_rels/chart${cNum}.xml.rels`, data: `${XML_HDR}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${REL_BASE}package" Target="../embeddings/Microsoft_Excel_Worksheet${cNum}.xlsx"/></Relationships>` },
        chartPayload.precompXlsx ? { name: `ppt/embeddings/Microsoft_Excel_Worksheet${cNum}.xlsx`, precompressed: chartPayload.precompXlsx } : { name: `ppt/embeddings/Microsoft_Excel_Worksheet${cNum}.xlsx`, data: chartPayload.xlsxBytes, store: true },
      )
      chartOverridesXml += `<Override PartName="/ppt/charts/chart${cNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/ppt/embeddings/Microsoft_Excel_Worksheet${cNum}.xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>`
    }

    if (manifest.brand?.logoAssetId && !tmSlide?.yieldLogo) {
      queuePic(manifest.brand.logoAssetId, deckMedia.LOGO_BOX, 'contain', 'Brand logo', manifest.brand.name, 'center', false, true)
    }

    const { notes: _omitNotes, id: _omitId, ...slideNoNotes } = slide
    const footerSpId = spIdSeq++
    const slideKey = JSON.stringify([
      slideNoNotes, index, slides.length, language.attr, motion, manifest.motionProfile || '', manifest.taste || '', manifest.title || '',
      tSig, bSig, nativeSupport ? 'N' : overlaySupport ? 'O' : '',
      tmSlide ? [tmSlide.role, tmSlide.safeInsets, tmSlide.yieldChrome, tmSlide.yieldLogo, tmSlide.yieldFooter, tmSlide.yieldSlideNumber, tmSlide.roleSpec?.dark, tmSlide.roleSpec?.needsScrim] : 0,
      overlay ? [overlay.bgXml, overlay.backShapesXml] : 0,
      picCacheKeyParts, chartCacheKey, footerSpId,
    ])

    let cachedSlide = lruGet(PPTX_SLIDE_CACHE, slideKey)
    if (!cachedSlide) {
      const shapesXml = slideShapeList(slide, index, slides.length, theme, language.attr, manifest, tmSlide)
      const hasWaterfallBar = shapesXml.includes('Waterfall Bar 1')
      let footerXml = ''
      if (manifest.brand?.footer && !tmSlide?.yieldFooter && !FRAMING_LAYOUTS.has(slide.layout) && !shapesXml.includes('name="Beamer footer band"')) {
        const hasSource = shapesXml.includes('name="Footer source"') || shapesXml.includes('name="Source"')
        const fBox = mapBox(hasSource ? { x: deckMedia.FOOTER_BOX.x, y: 6.95, w: 4.55, h: 0.32 } : deckMedia.FOOTER_BOX)
        footerXml = buildBrandFooterXml(footerSpId, fBox, manifest.brand.footer, slideTheme, language.attr)
      }
      const motionXml = motion ? buildSlideMotionXml(slide, index, shapesXml, manifest.motionProfile) : ''
      const isNative = Boolean(nativeSupport), isOverlay = Boolean(overlaySupport)
      const bgXml = isNative ? '' : (isOverlay && overlay?.bgXml ? overlay.bgXml : `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(theme.palette.bg)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`)
      const backXml = isOverlay && overlay?.backShapesXml ? overlay.backShapesXml : ''
      const clrMapOvr = isNative ? '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>' : `<p:clrMapOvr><a:overrideClrMapping ${CLR_MAP_ATTRS}/></p:clrMapOvr>`
      const xml = `${XML_HDR}<p:sld ${NS_PML}><p:cSld>${bgXml}<p:spTree>${GRP_HDR}${backXml}${beforePics.join('')}${shapesXml}${afterPics.join('')}${chartFrameXml}${footerXml}</p:spTree></p:cSld>${clrMapOvr}${motionXml}</p:sld>`
      const buf = Buffer.from(xml, 'utf8')
      cachedSlide = { precompressed: { crc: crc32Buf(buf), method: 8, payload: deflateRawSync(buf, { level: 1 }), uncompLen: buf.length }, hasWaterfallBar }
      lruSet(PPTX_SLIDE_CACHE, slideKey, cachedSlide, 256)
    }
    if (slide.chart?.kind === 'waterfall' && !cachedSlide.hasWaterfallBar) missingWaterfallSlides.push(index)

    slideZipEntries.push(
      { name: `ppt/slides/slide${index + 1}.xml`, precompressed: cachedSlide.precompressed },
      { name: `ppt/slides/_rels/slide${index + 1}.xml.rels`, data: slideRelXml(hasNotes, index + 1, layoutIdx, extraRels) },
    )
    if (hasNotes) {
      slideZipEntries.push(
        { name: `ppt/notesSlides/notesSlide${index + 1}.xml`, data: notesSlideXml(slide.notes, language.attr) },
        { name: `ppt/notesSlides/_rels/notesSlide${index + 1}.xml.rels`, data: notesSlideRelXml(index + 1) },
      )
    }
  })

  if (pptxOpts.meta && typeof pptxOpts.meta === 'object') pptxOpts.meta.missingWaterfallSlides = missingWaterfallSlides

  const entries = [
    {
      name: '[Content_Types].xml',
      data: contentTypesXml(slides.length, noteIndexes, {
        defaultExtXml: nativeSupport?.defaultExtXml || overlaySupport?.defaultExtXml || '',
        overridesXml: nativeSupport?.overridesXml || '',
        mediaExts,
        chartOverridesXml,
      }),
    },
    { name: '_rels/.rels', data: rootRelXml() },
    { name: 'docProps/app.xml', data: appXml(slides.length, noteIndexes.length) },
    { name: 'docProps/core.xml', data: coreXml(manifest.title) },
    { name: 'ppt/presentation.xml', data: presentationXml(slides.length, hasNotesMaster, nativeSupport?.masterList || null) },
    { name: 'ppt/_rels/presentation.xml.rels', data: presentationRelXml(slides.length, hasNotesMaster, nativeSupport?.masterList || null) },
  ]
  if (nativeSupport) entries.push(...nativeSupport.extraEntries)
  else {
    entries.push(
      { name: 'ppt/slideMasters/slideMaster1.xml', data: slideMasterXml(theme) },
      { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: slideMasterRelXml() },
      { name: 'ppt/slideLayouts/slideLayout1.xml', data: slideLayoutXml() },
      { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: slideLayoutRelXml() },
      { name: 'ppt/theme/theme1.xml', data: themeXml(theme) },
    )
    if (overlaySupport?.extraEntries?.length) entries.push(...overlaySupport.extraEntries)
  }
  if (hasNotesMaster) {
    entries.push({ name: 'ppt/notesMasters/notesMaster1.xml', data: notesMasterXml() }, { name: 'ppt/notesMasters/_rels/notesMaster1.xml.rels', data: notesMasterRelXml() })
  }
  entries.push(...mediaZipEntries, ...chartZipEntries, ...slideZipEntries)
  return buildZip(entries)
}
