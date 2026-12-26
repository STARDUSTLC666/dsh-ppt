/**
 * deck-chrome.mjs —— dsh-ppt 的 16:9 几何与富文本基元、OOXML 基础图元/附着连接线构建器、
 * 组合式 createOoxmlCtx DSL，以及 6 套差异化母版骨架（Chrome Skeletons）双端同构渲染器。
 * 零外部运行时依赖，仅使用 Node 内置模块与同目录共享模块。
 */

import { pptxFontName, pptxEastAsianFont, resolveChromeStyle } from './deck-themes.mjs'
import {
  containsLatexMath,
  maskMathSpans,
  unmaskMathSpans,
  splitMathSegments,
  parseLatexMath,
  latexToMathMl,
  astToOmml,
  astToOoxmlInlineRuns,
  fitFormulaBoxIn,
} from './deck-math.mjs'
import { hex6 } from './deck-utils.mjs'

// ---------------------------------------------------------------------------
// 常量与坐标换算（16:9 画布：13.3333" × 7.5" = 12192000 × 6858000 EMU）
// ---------------------------------------------------------------------------

export const CANVAS_IN = Object.freeze({ w: 13.3333333333, h: 7.5 })
export const EMU_PER_IN = 914400
export const EMU_PER_PT = 12700
export const EMU_W = 12192000
export const EMU_H = 6858000
export const ZERO_MARGINS = Object.freeze({ l: 0, r: 0, t: 0, b: 0 })

export const inToEmu = (inches) => Math.round(inches * EMU_PER_IN)
export const ptToEmu = (pts) => Math.round(pts * EMU_PER_PT)
export const boxToEmu = (box) => ({ x: inToEmu(box.x), y: inToEmu(box.y), w: inToEmu(box.w), h: inToEmu(box.h) })

export function boxToCssPct(box) {
  return `left:${(box.x / CANVAS_IN.w * 100).toFixed(4)}%;top:${(box.y / CANVAS_IN.h * 100).toFixed(4)}%;width:${(box.w / CANVAS_IN.w * 100).toFixed(4)}%;height:${(box.h / CANVAS_IN.h * 100).toFixed(4)}%`
}

/** 计算 OOXML roundRect 的 adj 参数（0..50000），对非有限/非法输入始终返回有限安全值。 */
export function roundRectAdj(wIn, hIn, radiusPx = 8) {
  if (!Number.isFinite(wIn) || !Number.isFinite(hIn) || !Number.isFinite(radiusPx) || radiusPx <= 0) return 0
  const minSide = Math.max(0.05, Math.min(wIn, hIn))
  const raw = Math.round(((radiusPx / 96) / minSide) * 100000)
  return Number.isFinite(raw) ? Math.max(0, Math.min(50000, raw)) : 0
}

export function hexToRgbaSafeHex(fgHex, bgHex, alpha) {
  const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0
  const f = parseInt(hex6(fgHex), 16)
  const b = parseInt(hex6(bgHex), 16)
  const mix = (fc, bc) => Math.max(0, Math.min(255, Math.round(fc * a + bc * (1 - a)))).toString(16).padStart(2, '0')
  return '#' + mix((f >> 16) & 255, (b >> 16) & 255) + mix((f >> 8) & 255, (b >> 8) & 255) + mix(f & 255, b & 255)
}

// ---------------------------------------------------------------------------
// XML / HTML 转义（带纯文本快路径）与无损 XSS 加固内联富文本解析
// ---------------------------------------------------------------------------

const XML_FAST_RE = /[&<>"'\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/
const XML_ENT_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

export function escapeXml(value) {
  const s = String(value ?? '')
  if (!XML_FAST_RE.test(s)) return s
  return s
    .replace(/[\u000B\u000C]/g, '\n')
    .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[&<>"']/g, (ch) => XML_ENT_MAP[ch])
}

const HTML_FAST_RE = /[&<>"]/
const HTML_ENT_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

export function escapeHtml(value) {
  const s = String(value ?? '')
  return HTML_FAST_RE.test(s) ? s.replace(/[&<>"]/g, (ch) => HTML_ENT_MAP[ch]) : s
}

const HTML_TAG_STRIP_RE = /<!--[\s\S]*?-->|<\/?(?:a|abbr|address|animate|applet|article|aside|b|base|bdi|bdo|bgsound|blockquote|body|br|button|canvas|caption|cite|code|col|colgroup|data|dd|del|details|dfn|dialog|div|dl|dt|em|embed|fieldset|figcaption|figure|footer|foreignobject|form|frame|frameset|h[1-6]|head|header|hr|html|i|iframe|ilayer|img|input|ins|isindex|kbd|keygen|label|layer|legend|li|link|main|map|mark|marquee|math|menu|meta|meter|nav|noscript|object|ol|optgroup|option|output|p|param|picture|plaintext|portal|pre|progress|q|rp|rt|ruby|s|samp|script|section|select|set|small|source|span|strong|style|sub|summary|sup|svg|table|tbody|td|template|textarea|tfoot|th|thead|time|title|tr|track|u|ul|var|video|wbr|xml|xmp)(?=\s|\/|>)[^>]*>/gi
const EVENT_TAG_STRIP_RE = /<[a-zA-Z][\w:-]*[\s/][^>]*\bon[a-z]+\s*=[^>]*>/gi
const UNSAFE_PROTO_RE = /\b(?:javascript|vbscript)\s*:|\bdata\s*:\s*text\/html\b/gi

function stripUnsafeHtml(str) {
  let cur = String(str ?? '')
  for (let pass = 0; pass < 8; pass += 1) {
    const next = cur
      .replace(HTML_TAG_STRIP_RE, '')
      .replace(EVENT_TAG_STRIP_RE, '')
      .replace(UNSAFE_PROTO_RE, '')
    if (next === cur) break
    cur = next
  }
  return cur
}

function sanitizeMathStash(stash) {
  return stash.map((item) => (typeof item === 'string' && !item.startsWith('`') ? stripUnsafeHtml(item) : item))
}

const PLAIN_STRIP_FAST_RE = /[*_`[\]<>!$\\\n\r\t:]|  /
export function stripInlineMarkdown(value) {
  const s = String(value ?? '')
  if (!PLAIN_STRIP_FAST_RE.test(s)) return s.trim()
  const { masked, stash } = maskMathSpans(s)
  const stripped = stripUnsafeHtml(
    masked
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\*([^*\n]+)\*/g, '$1')
      .replace(/_([^_\n]+)_/g, '$1'),
  ).replace(/\s+/g, ' ').trim()
  return unmaskMathSpans(stripped, sanitizeMathStash(stash)).replace(/`([^`]*)`/g, '$1')
}

const PLAIN_RICH_FAST_RE = /[!\[<>_:$\\\n\r\t]|  /
export function cleanRichText(value) {
  const s = String(value ?? '')
  if (!PLAIN_RICH_FAST_RE.test(s)) return s.trim()
  const { masked, stash } = maskMathSpans(s)
  const cleaned = stripUnsafeHtml(
    masked
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/__([^_]+)__/g, '**$1**'),
  ).replace(/\s+/g, ' ').trim()
  return unmaskMathSpans(cleaned, sanitizeMathStash(stash))
}

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*?\*)/g

function parseMarkdownRunsOnly(text, options = {}) {
  if (text === '') return []
  const hasMarkup = /\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*?\*/.test(text)
  if (!hasMarkup) {
    if (options.autoLeadBold) {
      const m = /^([^:：]{2,12}[：:])\s*(.+)$/.exec(text)
      if (m && !/^https?:/i.test(text)) {
        return [
          { text: m[1], bold: true, lead: true },
          { text: (m[1].endsWith(':') ? ' ' : '') + m[2], secondary: true },
        ]
      }
    }
    return [{ text }]
  }
  const runs = []
  let last = 0
  for (const m of text.matchAll(INLINE_TOKEN_RE)) {
    const idx = m.index ?? 0
    if (idx > last) runs.push({ text: text.slice(last, idx) })
    const tok = m[0]
    if (tok.startsWith('**') && tok.endsWith('**')) runs.push({ text: tok.slice(2, -2), bold: true })
    else if (tok.startsWith('`') && tok.endsWith('`')) runs.push({ text: tok.slice(1, -1), code: true })
    else if (tok.startsWith('*') && tok.endsWith('*')) runs.push({ text: tok.slice(1, -1), italic: true })
    else runs.push({ text: tok })
    last = idx + tok.length
  }
  if (last < text.length) runs.push({ text: text.slice(last) })
  return runs.filter((r) => r.text !== '')
}

function splitBalancedBoldChunks(text) {
  const parts = text.split('**')
  return parts.length >= 3 && parts.length % 2 === 1 ? parts : null
}

export function parseInlineRuns(input, options = {}) {
  const text = String(input ?? '')
  if (text === '') return []
  if (!containsLatexMath(text)) return parseMarkdownRunsOnly(text, options)
  const out = []
  const chunks = splitBalancedBoldChunks(text)
  const emitSegs = (src, boldActive, allowLead) => {
    splitMathSegments(src).forEach((seg, sIdx) => {
      const items = seg.type === 'math'
        ? astToOoxmlInlineRuns(parseLatexMath(seg.latex))
        : parseMarkdownRunsOnly(seg.value, allowLead && sIdx === 0 && !boldActive ? options : {})
      out.push(...(boldActive ? items.map((r) => ({ ...r, bold: true })) : items))
    })
  }
  if (chunks) chunks.forEach((c, i) => { if (c) emitSegs(c, i % 2 === 1, i === 0) })
  else emitSegs(text, false, true)
  return out.filter((r) => r.text !== '')
}

function renderRunsToHtml(runs) {
  if (runs.length === 1 && !runs[0].bold && !runs[0].italic && !runs[0].code && !runs[0].secondary) {
    return escapeHtml(runs[0].text)
  }
  return runs.map((r) => {
    const e = escapeHtml(r.text)
    if (r.code) return '<code class="inline-code">' + e + '</code>'
    if (r.bold && r.lead) return '<strong class="lead-in">' + e + '</strong>'
    if (r.bold) return '<strong>' + e + '</strong>'
    if (r.italic) return '<em>' + e + '</em>'
    if (r.secondary) return '<span class="ink-sec">' + e + '</span>'
    return e
  }).join('')
}

export function renderInlineHtml(input, options = {}) {
  const text = String(input ?? '')
  if (!containsLatexMath(text)) return renderRunsToHtml(parseMarkdownRunsOnly(text, options))
  const renderSegs = (src, allowLead) => splitMathSegments(src).map((seg, sIdx) =>
    seg.type === 'math'
      ? latexToMathMl(seg.latex, { display: seg.display, className: seg.display ? 'deck-math is-block' : 'deck-math is-inline' })
      : renderRunsToHtml(parseMarkdownRunsOnly(seg.value, allowLead && sIdx === 0 ? options : {})),
  ).join('')
  const chunks = splitBalancedBoldChunks(text)
  if (!chunks) return renderSegs(text, true)
  return chunks.map((c, i) => (!c ? '' : i % 2 === 1 ? '<strong>' + renderSegs(c, false) + '</strong>' : renderSegs(c, i === 0))).join('')
}

// ---------------------------------------------------------------------------
// CJK + Latin 视觉宽度与确定性字号拟合算法 computeTextFit()
// ---------------------------------------------------------------------------

export function measureEmWidth(input, bold = false) {
  let total = 0
  for (const ch of stripInlineMarkdown(input)) {
    const code = ch.codePointAt(0) ?? 0
    if ((code >= 0x2E80 && code <= 0x9FFF) || (code >= 0xF900 && code <= 0xFAFF) ||
        (code >= 0xFF00 && code <= 0xFFEF) || (code >= 0x3000 && code <= 0x303F) || code > 0x1F000) total += 1.02
    else if (ch >= 'A' && ch <= 'Z') total += 0.66
    else if (ch >= '0' && ch <= '9') total += 0.58
    else if (' .,:;|!il'.includes(ch)) total += 0.32
    else total += 0.54
  }
  return bold ? total * 1.06 : total
}

const ROLE_DEFAULTS = {
  coverTitle: { maxPt: 44, minPt: 28, lineHeight: 1.16, spaceAfterPt: 8, bold: true },
  sectionTitle: { maxPt: 38, minPt: 24, lineHeight: 1.18, spaceAfterPt: 6, bold: true },
  slideTitle: { maxPt: 27, minPt: 20, lineHeight: 1.22, spaceAfterPt: 0, bold: true },
  statement: { maxPt: 34, minPt: 22, lineHeight: 1.26, spaceAfterPt: 8, bold: true },
  quote: { maxPt: 28, minPt: 18, lineHeight: 1.32, spaceAfterPt: 8, bold: true },
  body: { maxPt: 18, minPt: 13.5, lineHeight: 1.48, spaceAfterPt: 8, bold: false },
  cardTitle: { maxPt: 17.5, minPt: 14, lineHeight: 1.28, spaceAfterPt: 4, bold: true },
  cardBody: { maxPt: 15, minPt: 13.5, lineHeight: 1.44, spaceAfterPt: 5, bold: false },
  kpiValue: { maxPt: 46, minPt: 26, lineHeight: 1.06, spaceAfterPt: 2, bold: true },
  tableCell: { maxPt: 15, minPt: 11.5, lineHeight: 1.32, spaceAfterPt: 0, bold: false },
}

export function computeTextFit(linesInput, boxIn, role = 'body', overrides = {}) {
  const cfg = { ...(ROLE_DEFAULTS[role] ?? ROLE_DEFAULTS.body), ...overrides }
  const paragraphs = (Array.isArray(linesInput) ? linesInput : [linesInput]).map((l) => String(l ?? '')).filter((l) => l.trim() !== '')
  if (paragraphs.length === 0) return { fontPt: cfg.maxPt, lineHeight: cfg.lineHeight, lines: 0, fontScale: 100000, overflow: false }

  const innerWPt = Math.max(36, boxIn.w * 72 - (overrides.padXPt ?? 14) * 2)
  const innerHPt = Math.max(20, boxIn.h * 72 - (overrides.padYPt ?? 10) * 2)
  const emWidths = paragraphs.map((p) => measureEmWidth(p, cfg.bold))
  const hasCjk = paragraphs.some((p) => /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(p))

  const evalAt = (pt) => {
    const lines = emWidths.reduce((sum, em) => sum + Math.max(1, Math.ceil((em * pt) / innerWPt)), 0)
    const totalHPt = lines * pt * cfg.lineHeight * (hasCjk && lines >= 3 ? 1.07 : 1.0) + Math.max(0, paragraphs.length - 1) * cfg.spaceAfterPt
    return { lines, totalHPt }
  }

  for (let pt = cfg.maxPt; pt >= cfg.minPt - 1e-6; pt -= 0.5) {
    const roundedPt = Math.round(pt * 2) / 2
    const { lines, totalHPt } = evalAt(roundedPt)
    if (totalHPt <= innerHPt * 0.94) {
      return { fontPt: roundedPt, lineHeight: cfg.lineHeight, lines, fontScale: totalHPt / innerHPt > 0.88 ? 94000 : 100000, overflow: false }
    }
  }
  const floor = evalAt(cfg.minPt)
  return { fontPt: cfg.minPt, lineHeight: cfg.lineHeight, lines: floor.lines, fontScale: floor.totalHPt > innerHPt ? 90000 : 96000, overflow: floor.totalHPt > innerHPt * 1.05 }
}

// ---------------------------------------------------------------------------
// 结构化子项 items 规范化与从 bullets 自动投影
// ---------------------------------------------------------------------------

export const VALID_STATUS = new Set(['positive', 'negative', 'warning', 'neutral', 'accent'])
const EXTENDED_ITEM_LAYOUTS = new Set(['sankey', 'value-chain', 'marimekko', 'swot', 'quadrant', 'radar', 'dumbbell', 'heatmap'])

function parseBulletToItem(rawBullet, index, layout) {
  const clean = cleanRichText(rawBullet)
  const plain = stripInlineMarkdown(clean)
  const idxTag = String(index + 1).padStart(2, '0')

  if (layout === 'kpi') {
    const pipeParts = clean.split(/\s*[|｜]\s*/)
    if (pipeParts.length >= 2) {
      const second = pipeParts.slice(1).join(' · ')
      const ci = second.search(/[：:]/)
      const title = stripInlineMarkdown(ci > 0 ? second.slice(0, ci) : second)
      const text = ci > 0 ? cleanRichText(second.slice(ci + 1)) : ''
      const dm = /([+-]\d+(?:\.\d+)?\s*[%％]|YoY[^\s)）]*)/i.exec(text + ' ' + pipeParts.join(' '))
      return {
        value: stripInlineMarkdown(pipeParts[0]),
        title: title || ('指标 ' + (index + 1)),
        ...(text ? { text } : {}),
        ...(dm ? { delta: dm[1], status: dm[1].startsWith('-') ? 'negative' : 'positive' } : {}),
      }
    }
    const mm = /^((?:[¥$€]\s*)?[+-]?\d[\d,.]*\s*(?:[%％倍xX]|万|亿|元|万元|亿元|美元|万美元|亿美元|家|个|人|次|台|套|条|项|席|年|月|周|秒|ms|s|h|天|小时|分钟|k|M|B|\+)?)\s*[:：\-—]?\s*(.*)$/i.exec(plain)
    if (mm) {
      const rest = mm[2] || '', ci = rest.search(/[：:]/)
      return { value: mm[1].trim(), title: ci > 0 ? rest.slice(0, ci).trim() : (rest.trim() || ('指标 ' + (index + 1))), ...(ci > 0 ? { text: rest.slice(ci + 1).trim() } : {}) }
    }
    const im = /((?:[¥$€]\s*[+-]?\d[\d,.]*(?:\s*(?:[%％倍xX]|万|亿|元|万元|亿元|美元|万美元|亿美元|家|个|人|次|台|套|条|项|席|年|月|周|秒|ms|天|小时|分钟|k|M|B|\+))?|[+-]?\d[\d,.]*\s*(?:[%％倍xX]|万|亿|元|万元|亿元|美元|万美元|亿美元|家|个|人|次|台|套|条|项|席|年|月|周|秒|ms|天|小时|分钟|\+)))/.exec(plain)
    if (im) {
      const ci = plain.search(/[：:]/)
      return {
        value: im[1].trim(),
        title: ci > 0 ? plain.slice(0, ci).trim() : plain.replace(im[0], '').trim().slice(0, 18) || ('指标 ' + (index + 1)),
        text: ci > 0 ? plain.slice(ci + 1).trim() : plain,
      }
    }
  }

  if (layout === 'sankey') {
    const fm = /^(.+?)\s*(?:->|→|=>|──>|——>)\s*([^:：|｜]+?)(?:\s*[:：|｜]\s*(.+))?$/.exec(clean)
    if (fm) {
      const rest = stripInlineMarkdown(fm[3] ?? '')
      const st = /\[(positive|negative|warning|accent|neutral)\]/i.exec(rest)
      const cr = rest.replace(/\[(positive|negative|warning|accent|neutral)\]/gi, '').trim()
      const dm = /\(([+-][^)]+)\)/.exec(cr)
      const vm = /^([¥$€£]?\s*[+-]?\d[\d,.]*)\s*([^\s(（]*)/.exec(cr)
      return {
        tag: stripInlineMarkdown(fm[1]),
        title: stripInlineMarkdown(fm[2]),
        ...(vm ? { value: vm[1].replace(/\s+/g, ''), ...(vm[2] ? { unit: vm[2] } : {}) } : (cr ? { value: cr } : {})),
        ...(dm ? { delta: dm[1].trim() } : {}),
        ...(st ? { status: st[1].toLowerCase() } : {}),
      }
    }
  }

  if (layout === 'marimekko') {
    const mm = /^([^:：]+?)[：:]\s*(.+)$/.exec(clean)
    if (mm) {
      const rawHead = stripInlineMarkdown(mm[1])
      const sz = /^(.*?)\s*[（(]\s*([¥$€£]?\s*\d[\d,.]*)\s*([^)）]*)[)）]\s*$/.exec(rawHead)
      const segs = mm[2].split(/\s*[|｜;；,，]\s*/).map((s) => s.trim()).filter(Boolean)
      return {
        title: sz ? (sz[1].trim() || rawHead) : rawHead,
        ...(sz ? { value: sz[2].replace(/\s+/g, ''), ...(sz[3].trim() ? { unit: sz[3].trim() } : {}) } : {}),
        ...(segs.length > 0 ? { bullets: segs } : {}),
      }
    }
  }

  if (layout === 'comparison') {
    const am = /^(.+?)\s*(?:->|→|=>|──>|——>|vs\.?|VS)\s*(.+)$/.exec(clean)
    if (am) return { tag: idxTag, title: stripInlineMarkdown(am[1]), text: cleanRichText(am[2]) }
  }

  const bl = /^\*\*([^*]+)\*\*\s*[：:—\-]?\s*(.*)$/.exec(clean)
  if (bl) return { tag: idxTag, title: bl[1].trim(), ...(bl[2].trim() ? { text: bl[2].trim() } : {}) }
  const cs = /^([^:：]{1,18})[：:]\s*(.+)$/.exec(clean)
  if (cs && !/^https?$/i.test(cs[1])) return { tag: idxTag, title: stripInlineMarkdown(cs[1]), text: cs[2].trim() }
  if (layout === 'callout') return { tag: idxTag, title: '', text: clean }
  return { tag: idxTag, title: plain.length <= 20 ? plain : plain.slice(0, 16) + '…', ...(plain.length > 20 ? { text: clean } : {}) }
}

const optNum = (v, min = -Infinity) => {
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? Math.max(min, n) : undefined
}

export function normalizeSlideItems(rawItems, layout) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return undefined
  const maxItems = EXTENDED_ITEM_LAYOUTS.has(layout) ? 12 : 8
  const out = rawItems.slice(0, maxItems).map((entry, idx) => {
    if (typeof entry === 'string') return parseBulletToItem(entry, idx, layout)
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
    const strFields = {
      tag: stripInlineMarkdown(entry.tag ?? entry.badge ?? entry.step ?? entry.phase ?? entry.source ?? entry.from ?? ''),
      title: stripInlineMarkdown(entry.title ?? entry.label ?? entry.heading ?? entry.name ?? entry.target ?? entry.to ?? ''),
      text: cleanRichText(entry.text ?? entry.body ?? entry.description ?? entry.detail ?? ''),
      value: entry.value !== undefined && entry.value !== null ? stripInlineMarkdown(String(entry.value)) : '',
      unit: stripInlineMarkdown(entry.unit ?? ''),
      delta: stripInlineMarkdown(entry.delta ?? entry.change ?? ''),
      role: stripInlineMarkdown(entry.role ?? ''),
      conversion: stripInlineMarkdown(entry.conversion ?? ''),
      icon: stripInlineMarkdown(entry.icon ?? ''),
      avatar: stripInlineMarkdown(entry.avatar ?? ''),
    }
    const numFields = {
      start: optNum(entry.start, 0), span: optNum(entry.span, 0),
      x: optNum(entry.x), y: optNum(entry.y), size: optNum(entry.size, 1),
      before: optNum(entry.before), after: optNum(entry.after),
      actual: optNum(entry.actual), target: optNum(entry.target), max: optNum(entry.max),
    }
    const rawStatus = String(entry.status ?? entry.tone ?? '').trim().toLowerCase()
    const status = VALID_STATUS.has(rawStatus) ? rawStatus : undefined
    const bullets = Array.isArray(entry.bullets ?? entry.items)
      ? (entry.bullets ?? entry.items).map((b) => cleanRichText(String(b))).filter(Boolean).slice(0, 8)
      : undefined
    if (!strFields.title && !strFields.text && !strFields.value && numFields.x === undefined && numFields.before === undefined && numFields.actual === undefined && !bullets?.length) {
      return null
    }
    const res = {}
    for (const [k, v] of Object.entries(strFields)) if (v) res[k] = v
    for (const [k, v] of Object.entries(numFields)) if (v !== undefined) res[k] = v
    if (entry.milestone === true) res.milestone = true
    if (status) res.status = status
    if (bullets?.length) res.bullets = bullets
    return res
  }).filter(Boolean)
  return out.length > 0 ? out : undefined
}

export function resolveEffectiveItems(slide) {
  if (Array.isArray(slide.items) && slide.items.length > 0) return slide.items
  const maxItems = EXTENDED_ITEM_LAYOUTS.has(slide.layout) ? 12 : 8
  const bullets = Array.isArray(slide.bullets) ? slide.bullets : []
  if (bullets.length > 0) return bullets.slice(0, maxItems).map((b, i) => parseBulletToItem(b, i, slide.layout))
  if (slide.subtitle || slide.text) return [parseBulletToItem(slide.text || slide.subtitle, 0, slide.layout)]
  return []
}

export function statusPalette(status, tk) {
  if (status === 'positive') return { fg: tk.positive, bg: tk.surface2, bar: tk.positive }
  if (status === 'negative') return { fg: tk.negative, bg: tk.surface2, bar: tk.negative }
  if (status === 'warning') return { fg: tk.warning, bg: tk.surface2, bar: tk.warning }
  if (status === 'accent') return { fg: tk.accentText, bg: tk.accentSoft, bar: tk.accentPrimary }
  return { fg: tk.accentText, bg: tk.surface1, bar: tk.accentPrimary }
}

export function isNumericCell(cell) {
  return /^\s*[+-]?[$¥€£]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:[%％xX倍]|万|亿|元|万元|亿元|次|页|个|人|年|月|周|天|小时|分钟|ms|s)?\s*$/.test(stripInlineMarkdown(cell))
}

// ---------------------------------------------------------------------------
// OOXML 基础图元、附着连接线构建器与组合式 createOoxmlCtx DSL
// ---------------------------------------------------------------------------

export function ooxmlSolidFill(color, alphaFraction = 1) {
  const alphaXml = alphaFraction < 0.999
    ? '<a:alpha val="' + Math.round(Math.max(0, Math.min(1, alphaFraction)) * 100000) + '"/>'
    : ''
  return '<a:solidFill><a:srgbClr val="' + hex6(color) + '">' + alphaXml + '</a:srgbClr></a:solidFill>'
}

function buildGradStops(stops) {
  return stops.map((s) => {
    const pos = Math.round(Math.max(0, Math.min(1, s.offset)) * 100000)
    const alpha = s.alpha !== undefined && s.alpha < 0.999
      ? '<a:alpha val="' + Math.round(Math.max(0, Math.min(1, s.alpha)) * 100000) + '"/>'
      : ''
    return '<a:gs pos="' + pos + '"><a:srgbClr val="' + hex6(s.color) + '">' + alpha + '</a:srgbClr></a:gs>'
  }).join('')
}

export function ooxmlLinearGradientFill(stops, angleDeg = 135) {
  const ang = Math.round((((angleDeg % 360) + 360) % 360) * 60000)
  return '<a:gradFill rotWithShape="1"><a:gsLst>' + buildGradStops(stops) + '</a:gsLst><a:lin ang="' + ang + '" scaled="1"/></a:gradFill>'
}

export function ooxmlRadialGradientFill(stops, pathType = 'circle', fillToRect = { l: 50000, t: 50000, r: 50000, b: 50000 }) {
  const f = fillToRect || { l: 50000, t: 50000, r: 50000, b: 50000 }
  return '<a:gradFill rotWithShape="1"><a:gsLst>' + buildGradStops(stops) + '</a:gsLst><a:path path="' + escapeXml(pathType) +
    '"><a:fillToRect l="' + Math.round(f.l) + '" t="' + Math.round(f.t) + '" r="' + Math.round(f.r) + '" b="' + Math.round(f.b) + '"/></a:path></a:gradFill>'
}

export function ooxmlRichParagraph(textOrRuns, options = {}) {
  const {
    sizePt = 16, color = '#0F172A', secondaryColor = color, accentColor = color, codeHighlight = '',
    bold = false, italic = false, lang = 'zh-CN', align = 'l', bullet = false, bulletChar = '▪',
    bulletColor = '', font = 'Segoe UI', lineHeight = 1.35, spaceBeforePt = 0, spaceAfterPt = 0,
    spc = 0, autoLeadBold = false,
  } = options
  const latinFont = pptxFontName(font), eaFont = pptxEastAsianFont(font), sz = Math.round(sizePt * 100)
  const runs = Array.isArray(textOrRuns) ? textOrRuns : parseInlineRuns(String(textOrRuns ?? ''), { autoLeadBold })
  const pPr = '<a:pPr' + (bullet ? ' marL="247650" indent="-247650"' : '') + (align !== 'l' ? ' algn="' + align + '"' : '') + '>' +
    (lineHeight > 0 ? '<a:lnSpc><a:spcPct val="' + Math.round(lineHeight * 100000) + '"/></a:lnSpc>' : '') +
    (spaceBeforePt > 0 ? '<a:spcBef><a:spcPts val="' + Math.round(spaceBeforePt * 100) + '"/></a:spcBef>' : '') +
    (spaceAfterPt > 0 ? '<a:spcAft><a:spcPts val="' + Math.round(spaceAfterPt * 100) + '"/></a:spcAft>' : '') +
    (bullet
      ? (bulletColor ? '<a:buClr><a:srgbClr val="' + hex6(bulletColor) + '"/></a:buClr>' : '') +
        '<a:buSzPct val="85000"/><a:buFont typeface="' + escapeXml(latinFont) + '"/><a:buChar char="' + escapeXml(bulletChar) + '"/>'
      : '<a:buNone/>') + '</a:pPr>'
  if (runs.length === 0) return '<a:p>' + pPr + '<a:endParaRPr lang="' + lang + '" sz="' + sz + '" dirty="0"/></a:p>'

  const runsXml = runs.map((run) => {
    const runBold = Boolean(bold || run.bold), runItalic = Boolean(italic || run.italic)
    const runColor = run.accent ? accentColor : run.secondary ? secondaryColor : color
    const runSize = run.sizePt ? Math.round(run.sizePt * 100) : sz
    const effSpc = run.spcEm ? Math.round(spc + run.spcEm * (run.sizePt ?? sizePt) * 100) : spc
    const isMathNonCjk = Boolean(run.math && !/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(run.text))
    const runLatin = isMathNonCjk ? pptxFontName('Georgia, Liberation Serif, serif') : latinFont
    const hlXml = run.code && codeHighlight ? '<a:highlight><a:srgbClr val="' + hex6(codeHighlight) + '"/></a:highlight>' : ''
    return '<a:r><a:rPr lang="' + (isMathNonCjk ? 'en-US' : lang) + '" sz="' + runSize + '" b="' + (runBold ? 1 : 0) + '"' +
      (runItalic ? ' i="1"' : '') + (run.baseline ? ' baseline="' + Math.round(run.baseline) + '"' : '') +
      (effSpc !== 0 ? ' spc="' + Math.round(effSpc) + '"' : '') + ' dirty="0">' +
      ooxmlSolidFill(runColor) + hlXml +
      '<a:latin typeface="' + escapeXml(runLatin) + '"/><a:ea typeface="' + escapeXml(isMathNonCjk ? runLatin : eaFont) + '"/>' +
      '</a:rPr><a:t>' + escapeXml(run.text) + '</a:t></a:r>'
  }).join('')
  return '<a:p>' + pPr + runsXml + '</a:p>'
}

export function ooxmlShape(id, name, boxIn, options = {}) {
  const {
    preset = 'rect', adj, adjs, fill = '', fillAlpha = 1, gradientStops = null, gradientAngle = 135,
    radialGradientStops = null, radialFillToRect = null, stroke = '', strokeAlpha = 1, strokePt = 0.75,
    dash = '', shadow = false, txBox = false, anchor = 't', marginsIn = { l: 0.08, r: 0.08, t: 0.05, b: 0.05 },
    fontScale = 100000, autofit = true, rot = 0, vert = '', paragraphs = [],
  } = options
  const b = boxToEmu(boxIn)
  const avLst = adjs && typeof adjs === 'object'
    ? '<a:avLst>' + Object.entries(adjs).map(([k, v]) => '<a:gd name="' + escapeXml(k) + '" fmla="val ' + Math.round(v) + '"/>').join('') + '</a:avLst>'
    : adj !== undefined && preset === 'roundRect'
      ? '<a:avLst><a:gd name="adj" fmla="val ' + Math.round(adj) + '"/></a:avLst>'
      : '<a:avLst/>'
  const fillXml = radialGradientStops ? ooxmlRadialGradientFill(radialGradientStops, 'circle', radialFillToRect)
    : gradientStops ? ooxmlLinearGradientFill(gradientStops, gradientAngle)
    : fill ? ooxmlSolidFill(fill, fillAlpha) : '<a:noFill/>'
  const lnXml = stroke
    ? '<a:ln w="' + ptToEmu(strokePt) + '" cap="flat">' + ooxmlSolidFill(stroke, strokeAlpha) + (dash ? '<a:prstDash val="' + dash + '"/>' : '') + '</a:ln>'
    : '<a:ln><a:noFill/></a:ln>'
  const effectXml = shadow
    ? '<a:effectLst><a:outerShdw blurRad="152400" dist="38100" dir="5400000" algn="tl" rotWithShape="0"><a:srgbClr val="0F172A"><a:alpha val="9000"/></a:srgbClr></a:outerShdw></a:effectLst>'
    : ''
  const fitXml = autofit ? '<a:normAutofit' + (fontScale < 100000 ? ' fontScale="' + fontScale + '"' : '') + '/>' : '<a:noAutofit/>'
  return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + escapeXml(name) + '"/><p:cNvSpPr' + (txBox ? ' txBox="1"' : '') + '/><p:nvPr/></p:nvSpPr>' +
    '<p:spPr><a:xfrm' + (rot ? ' rot="' + Math.round(rot) + '"' : '') + '><a:off x="' + b.x + '" y="' + b.y + '"/><a:ext cx="' + b.w + '" cy="' + b.h + '"/></a:xfrm>' +
    '<a:prstGeom prst="' + preset + '">' + avLst + '</a:prstGeom>' + fillXml + lnXml + effectXml + '</p:spPr>' +
    '<p:txBody><a:bodyPr wrap="' + (vert ? 'none' : 'square') + '" rtlCol="0"' + (vert ? ' vert="' + escapeXml(vert) + '"' : '') +
    ' lIns="' + inToEmu(marginsIn.l ?? 0.08) + '" tIns="' + inToEmu(marginsIn.t ?? 0.05) + '" rIns="' + inToEmu(marginsIn.r ?? 0.08) + '" bIns="' + inToEmu(marginsIn.b ?? 0.05) +
    '" anchor="' + anchor + '">' + fitXml + '</a:bodyPr><a:lstStyle/>' + (paragraphs.length > 0 ? paragraphs.join('') : '<a:p/>') + '</p:txBody></p:sp>'
}

export function ooxmlCustGeomShape(id, name, boxIn, pathCommandsXml, options = {}) {
  const { pathW = 10000, pathH = 10000, fill = '', fillAlpha = 1, gradientStops = null, gradientAngle = 0, stroke = '', strokeAlpha = 1, strokePt = 0.75 } = options
  const b = boxToEmu(boxIn)
  const fillXml = gradientStops ? ooxmlLinearGradientFill(gradientStops, gradientAngle) : fill ? ooxmlSolidFill(fill, fillAlpha) : '<a:noFill/>'
  const lnXml = stroke ? '<a:ln w="' + ptToEmu(strokePt) + '" cap="flat">' + ooxmlSolidFill(stroke, strokeAlpha) + '</a:ln>' : '<a:ln><a:noFill/></a:ln>'
  return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + escapeXml(name) + '"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
    '<p:spPr><a:xfrm><a:off x="' + b.x + '" y="' + b.y + '"/><a:ext cx="' + Math.max(12700, b.w) + '" cy="' + Math.max(12700, b.h) + '"/></a:xfrm>' +
    '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="l" t="t" r="r" b="b"/><a:pathLst><a:path w="' + Math.round(pathW) + '" h="' + Math.round(pathH) + '">' +
    pathCommandsXml + '</a:path></a:pathLst></a:custGeom>' + fillXml + lnXml + '</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>'
}

export function ooxmlMathShape(id, name, boxIn, latex, options = {}) {
  const ast = parseLatexMath(latex)
  const fit = fitFormulaBoxIn(ast, boxIn, { padXIn: options.padXIn ?? 0.24, padYIn: options.padYIn ?? 0.10, emIn: options.emIn ?? 0.30, align: options.align ?? 'ctr' })
  const b = boxToEmu(fit)
  const ommlXml = astToOmml(ast, { wrapDrawingMl: true, sizePt: options.sizePt ?? 20, color: options.color ?? '#0F172A' })
  return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + escapeXml(name) + '"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>' +
    '<p:spPr><a:xfrm><a:off x="' + b.x + '" y="' + b.y + '"/><a:ext cx="' + b.w + '" cy="' + b.h + '"/></a:xfrm>' +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>' +
    '<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>' +
    '<a:p><a:pPr algn="' + (options.align === 'l' ? 'l' : 'ctr') + '"><a:buNone/></a:pPr>' + ommlXml + '</a:p></p:txBody></p:sp>'
}

export function renderMathCardPptx(namePrefix, boxIn, latex, nextIdFn, chromeCfg, theme, options = {}) {
  const tk = theme.tokens
  return [
    ooxmlShape(nextIdFn(), namePrefix + ' Surface', boxIn, {
      preset: chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect',
      adj: roundRectAdj(boxIn.w, boxIn.h, chromeCfg.cardRadiusPx),
      fill: theme.dark ? '#F8FAFC' : tk.surface2,
      stroke: chromeCfg.cardBorderless ? '' : tk.accentPrimary,
      strokePt: 1.0,
    }),
    ooxmlShape(nextIdFn(), namePrefix + ' Accent Rail', { x: boxIn.x, y: boxIn.y, w: 0.07, h: boxIn.h }, { preset: 'rect', fill: tk.accentPrimary }),
    ooxmlMathShape(nextIdFn(), namePrefix + ' Equation', boxIn, latex, {
      padXIn: 0.34, padYIn: 0.14, emIn: options.emIn ?? 0.30, sizePt: options.sizePt ?? 20, color: '#0F172A', align: options.align ?? 'ctr',
    }),
  ].join('')
}

export function ooxmlLine(id, name, fromIn, toIn, options = {}) {
  const { color = '#CBD5E1', widthPt = 1, dash = '', headArrow = false, tailArrow = false } = options
  const dx = toIn.x - fromIn.x, dy = toIn.y - fromIn.y
  return '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="' + id + '" name="' + escapeXml(name) + '"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>' +
    '<p:spPr><a:xfrm' + (dx < 0 ? ' flipH="1"' : '') + (dy < 0 ? ' flipV="1"' : '') + '><a:off x="' + inToEmu(Math.min(fromIn.x, toIn.x)) + '" y="' + inToEmu(Math.min(fromIn.y, toIn.y)) + '"/>' +
    '<a:ext cx="' + (Math.abs(dx) < 0.0005 ? 0 : Math.max(12700, inToEmu(Math.abs(dx)))) + '" cy="' + (Math.abs(dy) < 0.0005 ? 0 : inToEmu(Math.abs(dy))) + '"/></a:xfrm>' +
    '<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="' + ptToEmu(widthPt) + '" cap="rnd">' + ooxmlSolidFill(color) +
    (dash ? '<a:prstDash val="' + dash + '"/>' : '') +
    (headArrow ? '<a:headEnd type="triangle" w="med" len="med"/>' : '') +
    (tailArrow ? '<a:tailEnd type="triangle" w="med" len="med"/>' : '') + '</a:ln></p:spPr></p:cxnSp>'
}

export function ooxmlConnector(id, name, fromIn, toIn, options = {}) {
  const {
    preset = 'straightConnector1', orientation = 'horizontal', adj1 = 50000, stCxn = null, endCxn = null,
    color = '#64748B', widthPt = 1.35, dash = '', headArrow = false, tailArrow = true, headEndType = 'triangle', tailEndType = 'triangle',
  } = options
  const dx = toIn.x - fromIn.x, dy = toIn.y - fromIn.y
  let offX, offY, extCx, extCy, rotAttr = '', flipHAttr = '', flipVAttr = ''
  if (preset === 'bentConnector3' && orientation === 'vertical') {
    const cwIn = Math.abs(dy), chIn = Math.abs(dx)
    offX = Math.max(0, inToEmu((fromIn.x + toIn.x) / 2 - cwIn / 2))
    offY = Math.max(0, inToEmu((fromIn.y + toIn.y) / 2 - chIn / 2))
    extCx = cwIn < 0.0005 ? 0 : Math.max(12700, inToEmu(cwIn))
    extCy = chIn < 0.0005 ? 0 : Math.max(12700, inToEmu(chIn))
    rotAttr = ' rot="5400000"'
    if (dy < -0.0005) flipHAttr = ' flipH="1"'
    if (dx >= -0.0005) flipVAttr = ' flipV="1"'
  } else {
    offX = Math.max(0, inToEmu(Math.min(fromIn.x, toIn.x)))
    offY = Math.max(0, inToEmu(Math.min(fromIn.y, toIn.y)))
    extCx = Math.abs(dx) < 0.0005 ? 0 : Math.max(12700, inToEmu(Math.abs(dx)))
    extCy = Math.abs(dy) < 0.0005 ? 0 : Math.max(12700, inToEmu(Math.abs(dy)))
    if (dx < -0.0005) flipHAttr = ' flipH="1"'
    if (dy < -0.0005) flipVAttr = ' flipV="1"'
  }
  const cxnKids = (stCxn ? '<a:stCxn id="' + Math.trunc(stCxn.id) + '" idx="' + Math.trunc(stCxn.idx) + '"/>' : '') +
    (endCxn ? '<a:endCxn id="' + Math.trunc(endCxn.id) + '" idx="' + Math.trunc(endCxn.idx) + '"/>' : '')
  const avLst = preset === 'bentConnector3' && adj1 !== undefined && Math.round(adj1) !== 50000
    ? '<a:avLst><a:gd name="adj1" fmla="val ' + Math.max(10000, Math.min(90000, Math.round(adj1))) + '"/></a:avLst>'
    : '<a:avLst/>'
  return '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="' + id + '" name="' + escapeXml(name) + '"/>' +
    (cxnKids ? '<p:cNvCxnSpPr>' + cxnKids + '</p:cNvCxnSpPr>' : '<p:cNvCxnSpPr/>') + '<p:nvPr/></p:nvCxnSpPr>' +
    '<p:spPr><a:xfrm' + rotAttr + flipHAttr + flipVAttr + '><a:off x="' + offX + '" y="' + offY + '"/><a:ext cx="' + extCx + '" cy="' + extCy + '"/></a:xfrm>' +
    '<a:prstGeom prst="' + preset + '">' + avLst + '</a:prstGeom><a:ln w="' + ptToEmu(widthPt) + '" cap="rnd">' + ooxmlSolidFill(color) +
    (dash ? '<a:prstDash val="' + dash + '"/>' : '') +
    (headArrow ? '<a:headEnd type="' + escapeXml(headEndType) + '" w="med" len="med"/>' : '') +
    (tailArrow ? '<a:tailEnd type="' + escapeXml(tailEndType) + '" w="med" len="med"/>' : '') + '</a:ln></p:spPr></p:cxnSp>'
}

/**
 * 组合式 OOXML 渲染上下文 DSL：显著消除各版式/图谱/封面渲染器中 12-18 行的 ooxmlShape 重复样板。
 */
export function createOoxmlCtx(nextIdFn, theme, langAttr = 'zh-CN', chromeCfg = null) {
  const tk = theme.tokens
  const para = (text, o = {}) => ooxmlRichParagraph(text, {
    sizePt: o.sizePt ?? o.sz ?? 14,
    color: o.color ?? tk.inkPrimary,
    secondaryColor: o.secondaryColor,
    accentColor: o.accentColor,
    codeHighlight: o.codeHighlight,
    bold: o.bold ?? false,
    italic: o.italic ?? false,
    lang: o.lang ?? langAttr,
    align: o.align ?? 'l',
    bullet: o.bullet ?? false,
    bulletChar: o.bulletChar,
    bulletColor: o.bulletColor,
    font: o.font ?? (o.heading ? theme.fonts.heading : theme.fonts.body),
    lineHeight: o.lineHeight ?? o.lh ?? 1.35,
    spaceBeforePt: o.spaceBeforePt ?? o.sb ?? 0,
    spaceAfterPt: o.spaceAfterPt ?? o.sa ?? 0,
    spc: o.spc ?? 0,
    autoLeadBold: o.autoLeadBold ?? false,
  })
  const text = (name, box, content, o = {}, id = nextIdFn()) => {
    const paragraphs = Array.isArray(content)
      ? content.map((p) => (typeof p === 'string' && p.startsWith('<a:p') ? p : Array.isArray(p) ? para(p[0], { ...o, ...p[1] }) : para(p, o)))
      : [para(content, o)]
    return ooxmlShape(id, name, box, {
      preset: o.preset ?? 'rect',
      adj: o.adj ?? (o.radiusPx ? roundRectAdj(box.w, box.h, o.radiusPx) : undefined),
      adjs: o.adjs,
      fill: o.fill ?? '',
      fillAlpha: o.fillAlpha ?? 1,
      gradientStops: o.gradientStops ?? null,
      gradientAngle: o.gradientAngle ?? 135,
      radialGradientStops: o.radialGradientStops ?? null,
      radialFillToRect: o.radialFillToRect ?? null,
      stroke: o.stroke ?? '',
      strokeAlpha: o.strokeAlpha ?? 1,
      strokePt: o.strokePt ?? 0.75,
      dash: o.dash ?? '',
      shadow: o.shadow ?? false,
      txBox: o.txBox ?? (!o.fill && !o.stroke && !o.gradientStops),
      anchor: o.anchor ?? 'ctr',
      marginsIn: o.marginsIn ?? ZERO_MARGINS,
      fontScale: o.fontScale ?? 100000,
      autofit: o.autofit ?? true,
      rot: o.rot ?? 0,
      vert: o.vert ?? '',
      paragraphs,
    })
  }
  const fittedText = (name, box, str, role = 'slideTitle', o = {}, id = nextIdFn()) => {
    const fit = computeTextFit(str, box, role, o.fitOpts ?? {
      padXPt: 2, padYPt: 2,
      ...(o.maxPt !== undefined ? { maxPt: o.maxPt } : {}),
      ...(o.minPt !== undefined ? { minPt: o.minPt } : {}),
    })
    return text(name, box, str, { ...o, sizePt: fit.fontPt, lineHeight: o.lineHeight ?? fit.lineHeight, fontScale: fit.fontScale }, id)
  }
  const pill = (name, box, str, o = {}, id = nextIdFn()) => text(name, box, str, {
    preset: o.preset ?? 'roundRect',
    adj: o.adj ?? 50000,
    txBox: false,
    anchor: 'ctr',
    align: o.align ?? 'ctr',
    bold: o.bold ?? true,
    marginsIn: o.marginsIn ?? { l: 0.06, r: 0.06, t: 0.01, b: 0.01 },
    ...o,
  }, id)
  const rect = (name, box, o = {}, id = nextIdFn()) => ooxmlShape(id, name, box, {
    preset: o.preset ?? (o.radiusPx ? 'roundRect' : 'rect'),
    adj: o.adj ?? (o.radiusPx ? roundRectAdj(box.w, box.h, o.radiusPx) : undefined),
    ...o,
  })
  const ellipse = (name, box, o = {}, id = nextIdFn()) => rect(name, box, { ...o, preset: 'ellipse' }, id)
  const line = (name, from, to, o = {}, id = nextIdFn()) => ooxmlLine(id, name, from, to, o)
  const card = (name, box, o = {}) => renderSurfaceCardPptx(name, box, o, nextIdFn, chromeCfg, theme)
  return { tk, theme, langAttr, chromeCfg, nextId: nextIdFn, para, text, fittedText, pill, rect, ellipse, line, card }
}

// ---------------------------------------------------------------------------
// 6 套母版骨架（Chrome Skeletons）：配置、卡片表面、页眉、底栏结论条与页脚页码
// ---------------------------------------------------------------------------

const SOURCE_PREFIX_RE = /^(?:数据来源|来源|出处|测算口径|实验环境|统计口径|资料来源|Source|Sources|Note|Notes)\s*[:：]/i

export function formatSourceLine(rawSource, langOrAttr = 'zh') {
  const clean = String(rawSource ?? '').trim()
  if (!clean) return ''
  if (SOURCE_PREFIX_RE.test(clean)) return clean
  return (langOrAttr === 'en' || langOrAttr === 'en-US' ? 'Source: ' : '数据来源：') + clean
}

export function computeBadgePillWidth(text, sizePt = 11, maxW = 2.8, minW = 0.54) {
  const rawW = measureEmWidth(String(text ?? ''), true) * (sizePt / 72) * 1.24 + 0.38
  return Math.min(Math.max(minW, maxW), Math.max(minW, +rawW.toFixed(4)))
}

const CHROME_TABLE = {
  'consulting-classic': { cardRadiusPx: 0, cardBorderless: false, cardStrokePt: 0.75, cardTopBar: false, cardLeftBar: true, headerStyle: 'consulting-tracker', bodyTopY: 1.80, takeawayStyle: 'top-rule', folioPos: 'bottom-right', useDisplayNumeral: false },
  'keynote-spatial':    { cardRadiusPx: 21, cardBorderless: true, cardStrokePt: 0, cardTopBar: false, cardLeftBar: false, headerStyle: 'keynote-clean', bodyTopY: 1.76, takeawayStyle: 'caption', folioPos: 'bottom-right', useDisplayNumeral: false },
  'editorial-folio':    { cardBorderless: false, cardStrokePt: 0.6, cardTopBar: false, cardLeftBar: false, headerStyle: 'editorial-folio', bodyTopY: 1.80, takeawayStyle: 'editorial-rule', folioPos: 'top-right', useDisplayNumeral: true },
  'academic-minimal':   { cardRadiusPx: 8, cardBorderless: false, cardStrokePt: 0.75, cardTopBar: false, cardLeftBar: false, headerStyle: 'beamer-band', bodyTopY: 1.54, takeawayStyle: 'top-rule', folioPos: 'beamer-bar', useDisplayNumeral: false },
  'gov-ceremonial':     { cardRadiusPx: 8, cardBorderless: false, cardStrokePt: 0.75, cardTopBar: true, cardLeftBar: false, headerStyle: 'double-rule', bodyTopY: 1.82, takeawayStyle: 'pill', folioPos: 'bottom-right', useDisplayNumeral: false },
  'saas-bento':         { cardBorderless: false, cardStrokePt: 0.75, cardTopBar: true, cardLeftBar: false, headerStyle: 'standard', bodyTopY: 1.82, takeawayStyle: 'pill', folioPos: 'bottom-right', useDisplayNumeral: false },
}

export function getChromeConfig(chromeStyle, theme) {
  const raw = chromeStyle || resolveChromeStyle(theme)
  const chrome = CHROME_TABLE[raw] ? raw : 'saas-bento'
  const base = CHROME_TABLE[chrome]
  const cardRadiusPx = base.cardRadiusPx !== undefined
    ? base.cardRadiusPx
    : chrome === 'editorial-folio'
      ? (theme?.radiusPx === 0 ? 0 : Math.min(6, theme?.radiusPx ?? 4))
      : Math.max(10, theme?.radiusPx ?? 13)
  return { chrome, ...base, cardRadiusPx }
}

export function renderSurfaceCardPptx(name, box, opts, nextIdFn, chromeCfg, theme) {
  const tk = theme.tokens
  const {
    fill = tk.surface1, focal = false, stroke, accentBarColor = tk.accentPrimary, cardMaterial = 'solid',
    disableTopBar = false, paragraphs = [], anchor = 't', marginsIn = { l: 0.08, r: 0.08, t: 0.05, b: 0.05 },
    fontScale = 100000, txBox = false,
  } = opts
  const ox = createOoxmlCtx(nextIdFn, theme, 'zh-CN', chromeCfg)
  const textOverlay = () => (paragraphs.length > 0 ? [ooxmlShape(nextIdFn(), name, box, { txBox: true, anchor, marginsIn, fontScale, paragraphs })] : [])

  if (cardMaterial === 'frameless') {
    return [
      ox.line(name + ' top hairline', { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y }, { color: focal ? accentBarColor : tk.hairline, widthPt: focal ? 2.0 : 0.85 }),
      ox.line(name + ' bottom hairline', { x: box.x, y: box.y + box.h }, { x: box.x + box.w, y: box.y + box.h }, { color: tk.hairline, widthPt: 0.5 }),
      ...textOverlay(),
    ].join('')
  }
  if (cardMaterial === 'editorial-rule') {
    return [
      ox.line(name + ' editorial rule 1', { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y }, { color: focal ? accentBarColor : tk.inkPrimary, widthPt: focal ? 1.75 : 1.0 }),
      ox.line(name + ' editorial rule 2', { x: box.x, y: box.y + 0.045 }, { x: box.x + box.w, y: box.y + 0.045 }, { color: tk.hairline, widthPt: 0.5 }),
      ox.line(name + ' editorial bottom', { x: box.x, y: box.y + box.h }, { x: box.x + box.w, y: box.y + box.h }, { color: tk.hairline, widthPt: 0.5 }),
      ...textOverlay(),
    ].join('')
  }
  if (cardMaterial === 'glass') {
    const glassRadius = Math.max(12, chromeCfg.cardRadiusPx || 14)
    return [
      ooxmlShape(nextIdFn(), name, box, {
        preset: 'roundRect', adj: roundRectAdj(box.w, box.h, glassRadius),
        fill: theme.dark ? (focal ? tk.surface2 : tk.surface1) : tk.surface1,
        fillAlpha: theme.dark ? (focal ? 0.84 : 0.66) : 0.86,
        stroke: stroke !== undefined ? stroke : (focal ? accentBarColor : (theme.dark ? '#FFFFFF' : tk.hairline)),
        strokeAlpha: focal ? (theme.dark ? 0.65 : 0.85) : (theme.dark ? 0.16 : 0.72),
        strokePt: focal ? 1.0 : 0.75, shadow: theme.shadow, txBox, anchor, marginsIn, fontScale, paragraphs,
      }),
      ox.line(name + ' glass specular', { x: box.x + 0.16, y: box.y + 0.012 }, { x: box.x + box.w - 0.16, y: box.y + 0.012 }, {
        color: focal ? accentBarColor : (theme.dark ? '#FFFFFF' : accentBarColor), widthPt: focal ? 1.25 : 0.6,
      }),
    ].join('')
  }

  const radius = chromeCfg.cardRadiusPx
  const out = [
    ooxmlShape(nextIdFn(), name, box, {
      preset: radius > 0 ? 'roundRect' : 'rect', adj: roundRectAdj(box.w, box.h, radius),
      fill: chromeCfg.cardBorderless && focal && fill === tk.surface1 ? tk.surface2 : fill,
      stroke: stroke !== undefined ? stroke : (chromeCfg.cardBorderless ? '' : (focal ? tk.accentPrimary : tk.hairline)),
      strokePt: focal ? 1.0 : chromeCfg.cardStrokePt, shadow: theme.shadow && !chromeCfg.cardBorderless,
      txBox, anchor, marginsIn, fontScale, paragraphs,
    }),
  ]
  if (chromeCfg.cardTopBar && !disableTopBar) {
    const inset = radius > 0 ? Math.min(0.18, Math.max(0.11, (radius / 96) * 1.25)) : 0
    out.push(ox.rect(name + ' top bar', { x: box.x + inset, y: box.y + (radius > 0 ? 0.008 : 0), w: Math.max(0.2, box.w - inset * 2), h: 0.042 }, {
      preset: radius > 0 ? 'roundRect' : 'rect', adj: radius > 0 ? 50000 : undefined, fill: focal ? accentBarColor : tk.hairline,
    }))
  }
  if (chromeCfg.cardLeftBar) {
    const inset = radius > 0 ? Math.min(0.10, (radius / 96) * 0.9) : 0
    out.push(ox.rect(name + ' left stripe', { x: box.x + (inset > 0 ? 0.02 : 0), y: box.y + inset, w: 0.04, h: Math.max(0.2, box.h - inset * 2) }, {
      preset: inset > 0 ? 'roundRect' : 'rect', adj: inset > 0 ? 50000 : undefined, fill: focal ? accentBarColor : tk.accentPrimary,
    }))
  }
  return out.join('')
}

export function formatGovKicker(kicker) {
  const clean = String(kicker ?? '').trim()
  return !clean ? '' : /^【/.test(clean) ? clean : '【' + clean + '】'
}

function resolveTmYieldFlags(manifest, slide) {
  const tm = manifest?.brand?.templateMaster?.enabled === true ? manifest.brand.templateMaster : null
  const role = slide?.layout === 'cover' ? 'cover' : slide?.layout === 'section' ? 'section' : slide?.layout === 'closing' ? 'closing' : 'content'
  const spec = tm?.roles?.[role] || tm?.roles?.content || null
  return {
    tm,
    yieldChrome: Boolean(tm && tm.yieldChrome !== false),
    yieldFooter: Boolean(tm && (tm.yieldFooter || spec?.hasFooter)),
    yieldSlideNum: Boolean(tm && tm.mode === 'native-master' && tm.nativePackage?.layouts?.length && (tm.yieldSlideNumber || spec?.hasSlideNumber)),
  }
}

export function renderSlideChromePptx(slide, index, total, theme, langAttr, manifest = {}, nextIdFn) {
  const tk = theme.tokens
  const chromeCfg = getChromeConfig(resolveChromeStyle(theme, slide, manifest.brand), theme)
  const ox = createOoxmlCtx(nextIdFn, theme, langAttr, chromeCfg)
  const idBase = (index + 1) * 10
  const shapes = []
  const isFraming = slide.layout === 'cover' || slide.layout === 'closing'

  if (!isFraming && typeof slide.takeaway === 'string' && slide.takeaway.trim() !== '') {
    const barBox = { x: 0.62, y: 6.26, w: 12.09, h: 0.54 }
    const text = slide.takeaway.trim(), ts = chromeCfg.takeawayStyle
    if (ts === 'caption') {
      shapes.push(ox.text('Takeaway box', barBox, text, { sz: 13.5, color: tk.inkSecondary, secondaryColor: tk.inkMuted, accentColor: tk.accentText, align: 'ctr', lh: 1.2, marginsIn: { l: 0.4, r: 0.4, t: 0.02, b: 0.02 } }))
    } else if (ts === 'top-rule' || ts === 'editorial-rule') {
      const isEd = ts === 'editorial-rule'
      const prefix = isEd ? '**—**  ' : (langAttr === 'en-US' ? '**Key Takeaway:** ' : '**核心结论：**')
      shapes.push(ox.line('Takeaway rule', { x: 0.62, y: 6.22 }, { x: 12.71, y: 6.22 }, { color: isEd ? tk.hairline : tk.accentPrimary, widthPt: isEd ? 0.75 : 1.0 }))
      shapes.push(ox.text('Takeaway box', { x: 0.62, y: 6.28, w: 12.09, h: 0.50 }, prefix + text, { sz: 13.5, color: tk.inkPrimary, secondaryColor: tk.inkSecondary, accentColor: tk.accentText, lh: 1.22, marginsIn: { l: 0, r: 0, t: 0.02, b: 0.02 } }))
    } else {
      const tkInset = chromeCfg.cardRadiusPx > 0 ? 0.065 : 0
      shapes.push(ox.text('Takeaway box', barBox, '▸  ' + text, {
        preset: chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect', adj: roundRectAdj(barBox.w, barBox.h, Math.min(8, chromeCfg.cardRadiusPx)),
        fill: tk.accentSoft, stroke: tk.hairline, strokePt: 0.75, txBox: false,
        marginsIn: { l: 0.22, r: 0.16, t: 0.04, b: 0.04 }, sz: 13.5, bold: true, secondaryColor: tk.inkSecondary, accentColor: tk.accentText, lh: 1.2,
      }))
      shapes.push(ox.rect('Takeaway accent', { x: 0.62 + (tkInset > 0 ? 0.025 : 0), y: 6.26 + tkInset, w: 0.055, h: 0.54 - tkInset * 2 }, {
        preset: tkInset > 0 ? 'roundRect' : 'rect', adj: tkInset > 0 ? 50000 : undefined, fill: tk.accentPrimary,
      }))
    }
  }

  if (!isFraming) {
    const { yieldChrome, yieldFooter, yieldSlideNum } = resolveTmYieldFlags(manifest, slide)
    const folio = String(index + 1).padStart(2, '0') + ' / ' + String(total).padStart(2, '0')
    if (chromeCfg.folioPos === 'beamer-bar') {
      if (!yieldChrome) {
        shapes.push(ox.rect('Beamer footer band', { x: 0, y: 7.04, w: CANVAS_IN.w, h: 0.46 }, { fill: tk.surface1 }))
        shapes.push(ox.line('Beamer footer rule', { x: 0, y: 7.04 }, { x: CANVAS_IN.w, y: 7.04 }, { color: tk.hairline, widthPt: 0.5 }))
      }
      const leftText = slide.source ? formatSourceLine(slide.source, langAttr) : (yieldFooter ? '' : (manifest.brand?.footer || manifest.title || ''))
      if (leftText) shapes.push(ox.text(slide.source ? 'Footer source' : 'Beamer zone left', { x: 0.62, y: 7.10, w: 4.4, h: 0.32 }, leftText, { sz: 9.5, color: tk.inkMuted, lh: 1.15 }))
      const midText = !yieldChrome ? (slide.kicker || slide.title || '').trim() : ''
      if (midText) shapes.push(ox.text('Beamer zone chapter', { x: 5.1, y: 7.10, w: 3.13, h: 0.32 }, midText, { sz: 9.5, color: tk.inkSecondary, bold: true, align: 'ctr', lh: 1.15 }))
      if (!yieldSlideNum) shapes.push(ox.text('Page number', { x: 10.65, y: 7.10, w: 2.06, h: 0.32 }, folio, { sz: 9.5, color: tk.accentText, bold: true, align: 'r', lh: 1.15 }, idBase + 9))
    } else {
      if (slide.source) {
        const hasBF = Boolean(manifest.brand?.footer) && !yieldFooter
        shapes.push(ox.text('Footer source', hasBF ? { x: 5.4, y: 6.95, w: 5.0, h: 0.32 } : { x: 0.62, y: 6.95, w: 9.2, h: 0.32 }, formatSourceLine(slide.source, langAttr), { sz: 9.5, color: tk.inkMuted, align: hasBF ? 'r' : 'l', lh: 1.15 }))
      }
      if (!yieldSlideNum) {
        const topR = chromeCfg.folioPos === 'top-right'
        shapes.push(ox.text('Page number', topR ? { x: 10.65, y: 0.24, w: 2.06, h: 0.28 } : { x: 10.65, y: 6.95, w: 2.06, h: 0.32 }, folio, { sz: topR ? 10 : 9.5, color: tk.inkMuted, align: 'r', lh: 1.15 }, idBase + 9))
      }
    }

    const wmText = typeof manifest?.brand?.watermark === 'string' ? manifest.brand.watermark.trim() : ''
    if (wmText) {
      const hasLogo = Boolean(manifest?.brand?.logoAssetId)
      const wmW = computeBadgePillWidth(wmText.toUpperCase(), 8.5, 4.1, 1.3)
      const wmRight = chromeCfg.folioPos === 'top-right' ? (hasLogo ? 9.85 : 10.45) : (hasLogo ? 11.35 : 12.71)
      const wmY = chromeCfg.folioPos === 'top-right' ? 0.24 : (chromeCfg.folioPos === 'beamer-bar' ? 0.14 : 0.10)
      shapes.push(ox.pill('Brand watermark', { x: +(wmRight - wmW).toFixed(3), y: wmY, w: wmW, h: 0.23 }, wmText.toUpperCase(), {
        adj: 22000, fill: tk.surface1, stroke: tk.hairline, strokePt: 0.5, sz: 8.5, color: tk.inkMuted, lh: 1.05, spc: 110,
      }))
    }
  }
  return shapes.join('')
}

export function renderStandardHeaderPptx(slide, idBase, nextIdFn, theme, langAttr, chromeCfg, opts = {}) {
  const tk = theme.tokens
  const ox = createOoxmlCtx(nextIdFn, theme, langAttr, chromeCfg)
  const kicker = (slide.kicker ?? '').trim(), title = (slide.title ?? '').trim()
  const showK = kicker !== '' && kicker !== title
  const style = chromeCfg?.headerStyle || 'standard'
  const yieldBand = Boolean(opts?.yieldChrome)
  const shapes = []
  const emitTitle = (box, fitOpts = { padXPt: 2, padYPt: 2 }) => {
    if (title !== '') shapes.push(ox.fittedText('Title', box, title, 'slideTitle', { heading: true, bold: true, color: tk.inkPrimary, fitOpts }, idBase + 2))
  }
  const emitKicker = (box, textStr, extra = {}) => {
    if (showK) shapes.push(ox.text('Kicker', box, textStr, { sz: 10, color: tk.accentText, bold: true, lh: 1.1, ...extra }, idBase + 1))
  }

  if (style === 'beamer-band') {
    if (!yieldBand) shapes.push(ox.rect('Beamer header band', { x: 0, y: 0, w: CANVAS_IN.w, h: 1.28 }, { fill: tk.surface1 }))
    shapes.push(ox.line('Beamer header rule', { x: yieldBand ? 0.62 : 0, y: 1.28 }, { x: yieldBand ? 12.71 : CANVAS_IN.w, y: 1.28 }, { color: yieldBand ? tk.hairline : tk.accentPrimary, widthPt: yieldBand ? 0.75 : 1.5 }))
    emitKicker({ x: 0.62, y: 0.14, w: 12.09, h: 0.24 }, kicker.toUpperCase(), { spc: 140 })
    emitTitle({ x: 0.62, y: showK ? 0.40 : 0.24, w: 12.09, h: 0.78 }, { maxPt: 25, minPt: 20, padXPt: 2, padYPt: 2 })
  } else if (style === 'editorial-folio') {
    emitKicker({ x: 0.62, y: 0.24, w: 8.8, h: 0.28 }, kicker.toUpperCase(), { spc: 180 })
    shapes.push(ox.line('Editorial folio rule', { x: 0.62, y: 0.56 }, { x: 12.71, y: 0.56 }, { color: tk.hairline, widthPt: 0.5 }))
    emitTitle({ x: 0.62, y: 0.70, w: 12.09, h: 0.86 })
    shapes.push(ox.line('Header rule', { x: 0.62, y: 1.64 }, { x: 12.71, y: 1.64 }, { color: tk.hairline, widthPt: 0.5 }))
  } else if (style === 'keynote-clean') {
    if (showK) {
      const pw = computeBadgePillWidth(kicker.toUpperCase(), 10, 4.2, 1.05)
      shapes.push(ox.pill('Kicker', { x: 0.62, y: 0.38, w: pw, h: 0.30 }, kicker.toUpperCase(), { fill: tk.accentSoft, sz: 10, color: tk.accentText, lh: 1.1, spc: 100, marginsIn: { l: 0.08, r: 0.08, t: 0.02, b: 0.02 } }, idBase + 1))
    }
    emitTitle({ x: 0.62, y: showK ? 0.76 : 0.48, w: 12.09, h: 0.88 })
  } else if (style === 'consulting-tracker') {
    const tw = showK ? computeBadgePillWidth(kicker.toUpperCase(), 10, 3.6, 1.15) : 0
    if (showK) {
      shapes.push(ox.pill('Kicker', { x: 12.71 - tw, y: 0.44, w: tw, h: 0.32 }, kicker.toUpperCase(), { preset: 'rect', adj: undefined, fill: tk.accentSoft, stroke: tk.accentPrimary, strokePt: 0.75, sz: 10, color: tk.accentText, lh: 1.1, spc: 80, marginsIn: { l: 0.08, r: 0.08, t: 0.02, b: 0.02 } }, idBase + 1))
    }
    emitTitle({ x: 0.62, y: 0.44, w: tw > 0 ? 12.09 - tw - 0.30 : 12.09, h: 1.06 })
    shapes.push(ox.line('Header rule', { x: 0.62, y: 1.64 }, { x: 12.71, y: 1.64 }, { color: tk.hairline, widthPt: 0.75 }))
  } else if (style === 'double-rule') {
    emitKicker({ x: 0.62, y: 0.36, w: 11.4, h: 0.30 }, formatGovKicker(kicker), { sz: 11.5, spc: 80 })
    emitTitle({ x: 0.62, y: showK ? 0.68 : 0.48, w: 12.09, h: 0.84 })
    shapes.push(ox.line('Header rule', { x: 0.62, y: 1.60 }, { x: 12.71, y: 1.60 }, { color: tk.accentPrimary, widthPt: 1.5 }))
    shapes.push(ox.line('Header secondary rule', { x: 0.62, y: 1.67 }, { x: 12.71, y: 1.67 }, { color: tk.accentSecondary, widthPt: 0.5 }))
  } else {
    emitKicker({ x: 0.62, y: 0.42, w: 11.4, h: 0.28 }, kicker.toUpperCase(), { sz: 11, spc: 140 })
    emitTitle({ x: 0.62, y: showK ? 0.72 : 0.52, w: 12.09, h: 0.86 })
    shapes.push(ox.line('Header rule', { x: 0.62, y: 1.66 }, { x: 12.71, y: 1.66 }, { color: tk.hairline, widthPt: 0.75 }))
  }
  return shapes.join('')
}

export function renderSlideHeaderHtml(slide, chromeStyle, folioText, isFraming, fallbackKicker = '') {
  const title = slide.title || ''
  const k = (slide.kicker || fallbackKicker || '').trim()
  const showK = k !== '' && k !== title
  const h2 = title !== '' ? '<h2>' + renderInlineHtml(title) + '</h2>' : ''
  if (chromeStyle === 'editorial-folio') {
    return '<div class="editorial-folio-bar"><span class="kicker">' + (showK ? escapeHtml(k) : '') + '</span>' +
      (!isFraming ? '<span class="slide-folio">' + folioText + '</span>' : '') + '</div><header class="slide-header">' + h2 + '</header>'
  }
  if (chromeStyle === 'consulting-classic') {
    return '<header class="slide-header consulting-header">' + h2 + (showK ? '<span class="consulting-tracker kicker">' + escapeHtml(k) + '</span>' : '') + '</header>'
  }
  const cls = chromeStyle === 'academic-minimal' ? ' beamer-header-band' : chromeStyle === 'gov-ceremonial' ? ' gov-header' : ''
  const kHtml = showK
    ? '<div class="kicker' + (chromeStyle === 'gov-ceremonial' ? ' gov-ribbon' : '') + '">' + escapeHtml(chromeStyle === 'gov-ceremonial' ? formatGovKicker(k) : k) + '</div>'
    : ''
  return '<header class="slide-header' + cls + '">' + kHtml + h2 + '</header>'
}

export function renderSlideChromeHtml(slide, chromeStyle, folioText, langId, manifest = {}, isFraming = false) {
  const takeawayPrefix = chromeStyle === 'consulting-classic'
    ? '<strong class="takeaway-prefix">' + (langId === 'en' ? 'Key Takeaway:' : '核心结论：') + '</strong>'
    : '<span class="takeaway-arrow" aria-hidden="true">' + (chromeStyle === 'editorial-folio' ? '—' : '▸') + '</span>'
  const takeawayHtml = !isFraming && slide.takeaway
    ? '<div class="slide-takeaway">' + takeawayPrefix + '<span class="takeaway-text">' + renderInlineHtml(slide.takeaway) + '</span></div>'
    : ''
  if (isFraming) return takeawayHtml

  const { tm, yieldFooter } = resolveTmYieldFlags(manifest, slide)
  const sourceText = slide.source ? formatSourceLine(slide.source, langId) : ''
  const brandFooterText = !yieldFooter && typeof manifest.brand?.footer === 'string' ? manifest.brand.footer.trim() : ''
  const brandHtml = brandFooterText ? '<span class="brand-footer">' + escapeHtml(brandFooterText) + '</span>' : ''
  const srcHtml = sourceText ? '<span class="slide-source">' + escapeHtml(sourceText) + '</span>' : ''
  if (chromeStyle === 'academic-minimal') {
    const zLeft = sourceText || brandFooterText || (yieldFooter ? '' : (manifest.title || ''))
    const zMid = tm?.yieldChrome !== false && tm ? '' : (slide.kicker || slide.title || '').trim()
    return takeawayHtml + '<footer class="beamer-status-bar"><span class="slide-source beamer-zone-left">' + escapeHtml(zLeft) +
      '</span><span class="beamer-zone-mid">' + escapeHtml(zMid) + '</span><span class="slide-folio beamer-zone-right">' + folioText + '</span></footer>'
  }
  if (chromeStyle === 'editorial-folio') {
    return takeawayHtml + ((brandHtml || srcHtml) ? '<footer class="slide-footer-strip">' + brandHtml + srcHtml + '</footer>' : '')
  }
  return takeawayHtml + '<footer class="slide-footer-strip">' + brandHtml + srcHtml + '<span class="slide-folio">' + folioText + '</span></footer>'
}

export function resolveDoDontPolarity(twoSides) {
  const posRe = /^(?:do\b|✓|✔|推荐|建议|应该|正确|优|正面|最佳实践)/i
  const negRe = /^(?:don['’]?t\b|✗|✘|避免|禁止|错误|不要|误区|反面|痛点|旧)/i
  const t0 = stripInlineMarkdown(twoSides[0]?.title || '').trim()
  const t1 = stripInlineMarkdown(twoSides[1]?.title || '').trim()
  return Boolean(twoSides[0]?.status === 'positive' || twoSides[1]?.status === 'negative' || (posRe.test(t0) && !posRe.test(t1)) || (negRe.test(t1) && !negRe.test(t0)))
}

export function renderBullet2dMathRowPptx({ prefixText, suffixText, mathLatex, ry, rowH, bIdx, tk, theme, langAttr, chromeCfg, cardPreset, nextId }) {
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg)
  const shapes = [], totalRowW = 11.48, emIn = Math.min(0.26, rowH * 0.34)
  const hasPre = prefixText !== '', hasSuf = suffixText !== ''
  const preW = hasPre ? (hasSuf ? Math.min(3.9, Math.max(1.75, measureEmWidth(prefixText, true) * 0.21 + 0.42)) : Math.min(4.8, Math.max(2.2, measureEmWidth(prefixText, true) * 0.23 + 0.45))) : 0
  const sufEstW = hasSuf ? Math.min(4.2, Math.max(1.85, measureEmWidth(suffixText, false) * 0.19 + 0.32)) : 0
  const maxEqW = Math.max(2.2, totalRowW - (hasPre ? preW + 0.10 : 0) - (hasSuf ? sufEstW + 0.10 : 0))
  const fittedEq = fitFormulaBoxIn(parseLatexMath(mathLatex), { x: 0, y: ry, w: maxEqW, h: rowH }, { padXIn: 0.20, padYIn: 0.08, emIn, align: 'l' })
  const eqW = hasSuf ? Math.min(maxEqW, Math.max(1.85, fittedEq.w + 0.44)) : Math.max(2.4, totalRowW - (hasPre ? preW + 0.10 : 0))

  let cx = 0.94
  if (hasPre) {
    shapes.push(ox.text('Bullet Math Label ' + (bIdx + 1), { x: cx, y: ry, w: preW, h: rowH }, prefixText, {
      marginsIn: { l: 0.04, r: 0.06, t: 0.02, b: 0.02 }, sz: 14.5, secondaryColor: tk.inkSecondary, bullet: true, bulletColor: tk.accentPrimary, autoLeadBold: true,
    }))
    cx += preW + 0.10
  }
  const eqBox = { x: cx, y: ry, w: eqW, h: rowH }
  if (theme.dark) {
    const plateW = Math.min(eqBox.w, Math.max(1.75, fittedEq.w + 0.40))
    shapes.push(ox.rect('Bullet Math Plate ' + (bIdx + 1), { x: eqBox.x, y: ry + 0.04, w: plateW, h: rowH - 0.08 }, {
      preset: cardPreset, adj: roundRectAdj(plateW, rowH - 0.08, Math.min(8, chromeCfg.cardRadiusPx)), fill: '#F8FAFC', stroke: tk.accentPrimary, strokePt: 0.75,
    }))
  }
  shapes.push(ooxmlMathShape(nextId(), 'Bullet Equation ' + (bIdx + 1), eqBox, mathLatex, { emIn, sizePt: 18, align: 'l' }))
  if (hasSuf) {
    const sufX = eqBox.x + eqBox.w + 0.10
    shapes.push(ox.text('Bullet Math Suffix ' + (bIdx + 1), { x: sufX, y: ry, w: Math.max(1.6, 12.42 - sufX), h: rowH }, suffixText, {
      marginsIn: { l: 0.04, r: 0.04, t: 0.02, b: 0.02 }, sz: 14.5, secondaryColor: tk.inkSecondary, bullet: !hasPre, bulletColor: tk.accentPrimary,
    }))
  }
  return shapes
}

export const CHROME_CSS = `
.slide-takeaway{margin-top:auto;background:var(--accent-soft);border:1px solid var(--hairline);border-left:4px solid var(--accent);border-radius:calc(var(--radius) * .85);padding:10px 18px;display:flex;align-items:center;gap:10px;font-size:clamp(13px,1.25vw,17px);font-weight:600;color:var(--fg)}
.takeaway-arrow,.takeaway-prefix{color:var(--accent-text)}
.slide-footer-strip{display:flex;justify-content:space-between;align-items:center;gap:16px;font-size:12px;color:var(--muted);padding-top:4px;font-variant-numeric:tabular-nums;min-width:0}
.slide-footer-strip .brand-footer{position:static;left:auto;bottom:auto;max-width:44%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex-shrink:1;font-size:inherit;color:inherit}
.slide-footer-strip .slide-source{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.slide-footer-strip .brand-footer + .slide-source{margin-left:auto;text-align:right}
.slide-folio{margin-left:auto;white-space:nowrap;flex-shrink:0}
.slide-footer-strip .brand-footer + .slide-source + .slide-folio{margin-left:16px}
.slide[data-chrome="consulting-classic"] .consulting-header{display:flex;align-items:flex-start;justify-content:space-between;gap:20px}
.slide[data-chrome="consulting-classic"] .consulting-tracker{border:1px solid var(--accent);background:var(--accent-soft);padding:5px 14px;border-radius:0;margin:0;white-space:nowrap}
.slide[data-chrome="consulting-classic"] .surface-card,.slide[data-chrome="consulting-classic"] .bullets-list,.slide[data-chrome="consulting-classic"] .statement-card,.slide[data-chrome="consulting-classic"] .quote-card{border-radius:0;border-left:3.5px solid var(--accent)}
.slide[data-chrome="consulting-classic"] .slide-takeaway{background:transparent;border:0;border-top:1.5px solid var(--accent);border-radius:0;padding:10px 0 2px}
.slide[data-chrome="keynote-spatial"] .slide-header{border-bottom:0;padding-bottom:4px}
.slide[data-chrome="keynote-spatial"] .slide-header .kicker{display:inline-block;background:var(--accent-soft);padding:4px 14px;border-radius:99px;letter-spacing:.1em}
.slide[data-chrome="keynote-spatial"] .surface-card,.slide[data-chrome="keynote-spatial"] .bullets-list,.slide[data-chrome="keynote-spatial"] .statement-card,.slide[data-chrome="keynote-spatial"] .quote-card{border:0;border-radius:20px;box-shadow:none}
.slide[data-chrome="keynote-spatial"] .slide-takeaway{background:transparent;border:0;justify-content:center;text-align:center;color:var(--ink-secondary);font-weight:500}
.slide[data-chrome="editorial-folio"] .editorial-folio-bar{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--hairline);padding-bottom:8px;margin-bottom:-8px;font-size:12px;color:var(--muted)}
.slide[data-chrome="editorial-folio"] .editorial-folio-bar .kicker{margin-bottom:0}
.slide[data-chrome="editorial-folio"] .slide-header{border-bottom-width:1px}
.slide[data-chrome="editorial-folio"] .surface-card,.slide[data-chrome="editorial-folio"] .bullets-list,.slide[data-chrome="editorial-folio"] .statement-card,.slide[data-chrome="editorial-folio"] .quote-card{border-radius:0}
.slide[data-chrome="editorial-folio"] .slide-takeaway{background:transparent;border:0;border-top:1px solid var(--hairline);border-radius:0;padding:10px 0 2px}
.slide[data-chrome="saas-bento"] .surface-card{border-radius:13px}
.slide[data-chrome="saas-bento"] .surface-card.is-hero,.slide[data-chrome="saas-bento"] .surface-card.is-focal,.slide[data-chrome="saas-bento"] .surface-card.is-active{border-top:3px solid var(--accent)}
.slide[data-chrome="academic-minimal"]:not(.slide--cover):not(.slide--closing):not(.slide--section):not(.slide--image):not(.slide--image-left):not(.slide--image-right):not(.slide--chart):not(.slide--chart-split){padding-top:clamp(108px,13vw,148px);padding-bottom:clamp(46px,5.5vw,66px)}
.slide[data-chrome="academic-minimal"] .beamer-header-band{position:absolute;top:0;left:0;right:0;background:var(--surface1);border-bottom:2.5px solid var(--accent);padding:clamp(14px,1.8vw,22px) clamp(36px,5.4vw,88px)}
.slide[data-chrome="academic-minimal"] .beamer-status-bar{position:absolute;bottom:0;left:0;right:0;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;background:var(--surface1);border-top:1px solid var(--hairline);padding:8px clamp(36px,5.4vw,88px);font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.slide[data-chrome="academic-minimal"] .beamer-zone-mid{text-align:center;font-weight:600;color:var(--ink-secondary)}
.slide[data-chrome="academic-minimal"] .beamer-zone-right{text-align:right;color:var(--accent-text);font-weight:700}
.slide[data-chrome="academic-minimal"] .slide-takeaway{background:transparent;border:0;border-top:1px solid var(--accent);border-bottom:1px solid var(--hairline);border-radius:0;padding:8px 0}
.slide[data-chrome="gov-ceremonial"] .gov-header{border-bottom:2px solid var(--accent);box-shadow:0 4px 0 0 var(--bg),0 5.5px 0 0 var(--accent2);padding-bottom:12px;margin-bottom:4px}
.slide[data-chrome="gov-ceremonial"] .gov-ribbon{letter-spacing:.08em}
.brand-watermark{position:absolute;top:1.35%;right:4.65%;z-index:4;padding:2px 9px;border-radius:4px;border:1px solid var(--hairline);background:var(--surface1);color:var(--muted);font-size:clamp(9px,.82vw,11px);font-weight:700;letter-spacing:.11em;text-transform:uppercase;line-height:1.25;pointer-events:none;white-space:nowrap;opacity:.88}
.slide.has-brand-logo .brand-watermark{right:14.2%}
.slide[data-chrome="editorial-folio"] .brand-watermark{top:3.1%;right:14.8%}
.slide[data-chrome="editorial-folio"].has-brand-logo .brand-watermark{right:21.5%}
.matrix-stage{display:grid;grid-template-columns:1fr;gap:10px;width:100%;align-items:center}
.matrix-stage.has-y-axis{grid-template-columns:28px 1fr}
.matrix-core{display:flex;flex-direction:column;gap:8px;min-width:0}
.matrix-grid{position:relative;gap:22px}
.matrix-cross-h{position:absolute;left:-4px;right:-4px;top:50%;height:2px;background:var(--accent);opacity:.55;transform:translateY(-50%);pointer-events:none;z-index:2}
.matrix-cross-h::after{content:"";position:absolute;right:-2px;top:50%;transform:translateY(-50%);border-left:8px solid var(--accent);border-top:5px solid transparent;border-bottom:5px solid transparent}
.matrix-cross-v{position:absolute;top:-4px;bottom:-4px;left:50%;width:2px;background:var(--accent);opacity:.55;transform:translateX(-50%);pointer-events:none;z-index:2}
.matrix-cross-v::before{content:"";position:absolute;top:-2px;left:50%;transform:translateX(-50%);border-bottom:8px solid var(--accent);border-left:5px solid transparent;border-right:5px solid transparent}
.matrix-axis-label{font-size:12px;font-weight:700;color:var(--ink-secondary);letter-spacing:.04em;text-align:center}
.matrix-axis-label.is-y{writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap;align-self:center}
.slide[data-table-style="banded"] .deck-table th{background:var(--accent);color:var(--ink-on-accent,#FFF);border-top:0;border-bottom:0}
.slide[data-table-style="banded"] .deck-table tbody tr:nth-child(odd) td{background:var(--surface1)}
.slide[data-table-style="banded"] .deck-table tbody tr:nth-child(even) td{background:var(--surface2)}
`
