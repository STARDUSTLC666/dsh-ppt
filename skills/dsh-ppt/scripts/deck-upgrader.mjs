/**
 * deck-upgrader.mjs —— 弱模型兜底升维编译器（Auto-Upgrader v2）、标杆槽位重排器与零模型自检修复闭环（零外部依赖）。
 */

import { stripInlineMarkdown } from './deck-layouts.mjs'
import { containsLatexMath, splitMathSegments, parseLatexMath, has2dMathConstruct } from './deck-math.mjs'
import { relativeLuminance, hexToHsl, bestContrastInk } from './deck-themes.mjs'

export const WEAK_GENERIC_TITLE_RE = /^(?:(?:第?[一二三四五六七八九十\d]+[章节部分页、.\s·:-]*)|(?:(?:Part|Section|Step|Q[1-4]|FY\d{2,4}|20\d{2})\s*[\d.:·\-—\s]*))*(?:项目背景|研究背景|背景介绍|背景|现状分析|业务现状|现状与问题|存在问题|问题分析|痛点分析|数据分析|图表展示|相关内容|内容介绍|情况说明|数据概览|核心数据|财务情况|财务数据|经营数据|业绩情况|成本分析|市场分析|行业分析|用户分析|核心指标|关键指标|性能提升|效能提升|技术实现|技术方案|架构实现|架构设计|核心功能|核心功能介绍|产品介绍|产品规划|团队介绍|组织架构|商业模式|未来规划|下一步计划|项目排期|核心优势|核心亮点|主要成果|工作进展|工作汇报|工作总结|年度总结|季度总结|阶段总结|业务复盘|项目复盘|项目进展|阶段进展|竞品分析|竞品对比|解决方案|实施方案|改进措施|行动计划|工作计划|风险分析|总结|总结汇报|概述|目录页|关于我们|Overview|Introduction|Background|Current\s+State|Status|Progress|Metrics|Key\s+Metrics|Financials|Financial\s+Summary|Performance|Implementation|Architecture|Architecture\s+Overview|Product|Product\s+Overview|Team|Organization|Data\s+Analysis|Analysis|Market\s+Analysis|Comparison|Solution|Plan|Roadmap|Next\s+Steps|Risks?(?:\s*(?:&|and)\s*Mitigations?)?|Summary|Executive\s+Summary|Project\s+Update|Results|Highlights|Chart|Slide\s*\d+)$/i
export const BARE_CLOSING_RE = /^(?:(?:谢谢|谢谢观看|谢谢聆听|感谢(?:聆听|观看|大家|指导)?|敬请指正|Thank\s*You|Thanks|Q\s*&\s*A)(?:\s*[·•|/]\s*(?:谢谢|谢谢观看|谢谢聆听|感谢(?:聆听|观看|大家|指导)?|Thank\s*You|Thanks|Q\s*&\s*A))*)[!！.。?？\s]*$/i
export const GENERIC_CLOSING_SUBTITLE_RE = /^(?:讨论与问答|Discussion\s*&\s*Q\s*&\s*A|讨论与问答\s*[·•|/]\s*Q\s*&\s*A|Q\s*&\s*A)[!！.。?？\s]*$/i
const LOWER_IS_BETTER_RE = /耗时|时延|延迟|周期|成本|返工|缺陷|故障|错误|流失|投诉|报错|开销|预算|疼痛|障碍|并发症|复发|住院|latency|cost|time|cycle|rework|defect|error|churn|bug|delay|mttr|pain|disability|complication|mortality|failure|ticket|resolution/i
const DUMBBELL_UNIT_PAT = '(?:%|％|pp|bps?|ms|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|分|pts?|天|小时|分钟|h|m|s|x|倍|万元|亿元|万美元|亿美元|万|亿|元|例|k|M|B)'
const DUMBBELL_RE = new RegExp(`(?:从|由|from\\s+)?([$¥€£])?\\s*(-?\\d+(?:\\.\\d+)?)\\s*(${DUMBBELL_UNIT_PAT})?\\s*(?:提升至|提升到|增长至|增长到|跃升至|上涨至|提高到|升至|升到|降至|降到|压缩至|压缩到|缩短至|缩短到|减少至|减少到|优化至|优化到|变为|→|->|to)\\s*([$¥€£])?\\s*(-?\\d+(?:\\.\\d+)?)\\s*(${DUMBBELL_UNIT_PAT})?`, 'i')
const RADAR_TITLE_RE = /雷达|多维|能力评估|能力对比|综合评测|基准评测|权衡|radar|spider|benchmark|capability|trade-?off|multi-?axis/i
const HEATMAP_TITLE_RE = /热力|达成率|分布矩阵|覆盖率|完成度|矩阵|heatmap|heat\s*map|coverage|regional|fulfillment|sensitivity/i
const QUADRANT_TITLE_RE = /魔力象限|象限|竞争格局|波士顿|定位矩阵|市场定位|quadrant|positioning|bcg|competitive\s+landscape|magic\s+quadrant/i
const MOCKUP_TITLE_RE = /界面|原型|工作台演示|产品演示|端体验|交互体验|移动端|app\s*体验|ui\s*展示|mockup|prototype|web\s*studio|dashboard|product\s*demo|mobile\s*app|companion/i
const CODE_LINE_RE = /^\s*(?:export\s+|import\s+|const\s+|let\s+|var\s+|function\s+|async\s+function|class\s+|def\s+|fn\s+|pub\s+fn|package\s+|SELECT\s+|CREATE\s+|curl\s+|npm\s+|pnpm\s+|docker\s+|kubectl\s+|return\s+|\{|\})/
const DATA_BINDING_RE = /\{\{[^{}]+\}\}/
const KPI_VAL_RE = /(?:^|[^A-Za-z0-9_.])([$¥€£]\s*\d+(?:[.,]\d+)?\s*(?:k|K|M|B|T|万|亿|亿元|亿美元|万元)?|\d+(?:[.,]\d+)?\s*(?:%|％|pp|ms|s|x|X|倍|亿元|亿美元|万元|万|亿|元|k|K|M|B|T|days?|hours?|minutes?|weeks?|months?|天|小时|分钟|周|个月|月|家|项|个|\+))(?![A-Za-z0-9])/
const GENERIC_KICKER_RE = /^(?:要点|Key\s*point)(?:\s*\d+)?$/i

const measureWidth = (text) => [...stripInlineMarkdown(String(text ?? ''))].reduce((n, c) => n + (/[^\x00-\xff]/.test(c) ? 1 : 0.55), 0)
function slideHasDataBinding(slide) {
  if (!slide || typeof slide !== 'object') return false
  try { return DATA_BINDING_RE.test(JSON.stringify(slide)) } catch { return false }
}

function findMathSpans(str) {
  const spans = [], s = String(str ?? '')
  if (!s.includes('$') && !s.includes('\\[') && !s.includes('\\(')) return spans
  let cursor = 0
  for (const seg of splitMathSegments(s)) {
    if (seg.type === 'text') { cursor += seg.value.length; continue }
    const open = s.startsWith('$$', cursor) ? '$$' : s.startsWith('\\[', cursor) ? '\\[' : s.startsWith('\\(', cursor) ? '\\(' : (s[cursor] === '$' ? '$' : '')
    if (!open) continue
    let endIdx = -1
    if (open === '$') {
      for (let p = cursor + 1; p < s.length; p += 1) {
        if (s[p] === '\\') { p += 1; continue }
        if (s[p] === '$') { endIdx = p + 1; break }
      }
    } else {
      const close = open === '$$' ? '$$' : open === '\\[' ? '\\]' : '\\)'
      const idx = s.indexOf(close, cursor + open.length)
      if (idx >= 0) endIdx = idx + close.length
    }
    if (endIdx > cursor) { spans.push([cursor, endIdx]); cursor = endIdx }
  }
  return spans
}

const findContainingSpan = (pos, spans) => spans.find((sp) => pos > sp[0] && pos < sp[1]) || null
const bulletHas2dMath = (text) => {
  const raw = String(text ?? '')
  return containsLatexMath(raw) && splitMathSegments(raw).some((seg) => seg.type === 'math' && has2dMathConstruct(parseLatexMath(seg.latex)))
}
const slideHas2dMathBullets = (slide) => Array.isArray(slide?.bullets) && slide.bullets.some(bulletHas2dMath)

function truncateCleanly(text, maxWidth) {
  const s = String(text ?? '').trim()
  if (!s || measureWidth(s) <= maxWidth) return s
  const mathSpans = findMathSpans(s), chars = [...s], offsets = []
  let byteOff = 0
  for (const ch of chars) { offsets.push(byteOff); byteOff += ch.length }
  offsets.push(byteOff)
  let acc = 0, cutIdx = chars.length, lastBoundary = -1
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]
    acc += /[^\x00-\xff]/.test(ch) ? 1 : 0.55
    if (acc > maxWidth) { cutIdx = i; break }
    if (/[，,。；;、：:\s)）]/.test(ch) && acc >= maxWidth * 0.48 && !findContainingSpan(offsets[i], mathSpans)) lastBoundary = i
  }
  let chosen = lastBoundary > 0 ? chars.slice(0, lastBoundary).join('') : chars.slice(0, cutIdx).join('')
  const chosenSpan = findContainingSpan(chosen.length, mathSpans)
  if (chosenSpan) chosen = s.slice(0, chosenSpan[0])
  if (lastBoundary <= 0 && !chosenSpan && cutIdx < chars.length && /[A-Za-z0-9.]/.test(chars[cutIdx - 1] || '') && /[A-Za-z0-9.]/.test(chars[cutIdx] || '')) {
    chosen = chosen.replace(/[A-Za-z0-9.]+$/, '')
  }
  const remainderHead = s.slice(chosen.length, chosen.length + 12).trim()
  if (/\d\s*$/.test(chosen) && /^(?:[%％天小时分钟秒万亿元倍]|ms\b|days?\b|hours?\b|hrs?\b|mins?\b|wks?\b|weeks?\b|months?\b|pts?\b|至|到|→|->|to\b)/i.test(remainderHead)) {
    chosen = chosen.replace(/(?:(?:从|由|至|到|达|约|为|较|超过|低于|突破|from|to|at|by|of|vs\.?)\s*)?[-+]?[$¥€£]?\d+(?:[.,]\d+)?\s*$/i, '')
  }
  return chosen
    .replace(/[（(][^）)]*$/, '')
    .replace(/(?:从|由|至|到|达|约|为|较|比)\s*[-+]?[$¥€£]?\d+(?:[.,]\d+)?\s*$/, '')
    .replace(/\b(?:from|to|at|by|of|under|over|in|with)\s*[-+]?[$¥€£]?\d*(?:\.\d+)?\s*$/i, '')
    .replace(/(?:降至|升至|压缩至|缩短至|提升至|增长至|减少至|优化至|由|从|较|的)\s*$/, '')
    .replace(/[，,。；;、：:\-—\s]+$/, '').trim()
}

export function splitLead(raw) {
  const rawTrim = String(raw ?? '').trim(), clean = stripInlineMarkdown(rawTrim).trim(), rawSpans = findMathSpans(rawTrim)
  const boldMatch = /^\*\*([^*]{1,28})\*\*\s*[:：—–-]?\s*(.*)$/.exec(rawTrim)
  if (boldMatch) {
    const splitPos = rawTrim.length - boldMatch[2].length
    if (!findContainingSpan(splitPos, rawSpans) && !findContainingSpan(boldMatch[1].length + 2, rawSpans)) {
      return { title: boldMatch[1].trim(), text: stripInlineMarkdown(boldMatch[2]).trim() }
    }
  }
  const spans = findMathSpans(clean)
  const sep = /^([^:：—–]{2,26})[:：—–]\s*(.+)$/.exec(clean)
  if (sep && !findContainingSpan(sep[1].length, spans)) return { title: sep[1].trim(), text: sep[2].trim() }
  if (clean.length <= 26) return { title: clean, text: '' }
  const clause = /^([^，,；;。]{6,24})[，,；;]\s*(.+)$/.exec(clean)
  if (clause && !findContainingSpan(clause[1].length, spans)) return { title: clause[1].trim(), text: clause[2].trim() }
  const chars = [...clean], cutCp = Math.min(22, chars.length), cutOff = chars.slice(0, cutCp).join('').length
  const hitSpan = findContainingSpan(cutOff, spans)
  if (hitSpan) {
    const before = clean.slice(0, hitSpan[0]).trim(), after = clean.slice(hitSpan[1]).trim()
    if (before.length >= 6) return { title: before, text: clean.slice(hitSpan[0]).trim() }
    if (after.length > 0) return { title: clean.slice(0, hitSpan[1]).trim(), text: after }
    return { title: clean, text: '' }
  }
  let safeCp = cutCp
  while (safeCp > 10 && safeCp < chars.length && /[A-Za-z0-9.]/.test(chars[safeCp - 1]) && /[A-Za-z0-9.]/.test(chars[safeCp])) safeCp -= 1
  const safeOff = chars.slice(0, safeCp).join('').length, safeSpan = findContainingSpan(safeOff, spans)
  if (safeSpan) {
    const before = clean.slice(0, safeSpan[0]).trim()
    return before.length >= 6 ? { title: before, text: clean.slice(safeSpan[0]).trim() } : { title: clean, text: '' }
  }
  return { title: clean.slice(0, safeOff).trim(), text: clean.slice(safeOff).trim() }
}

const bulletsToItems = (arr, offset = 0, accentFirst = false) => arr.map((b, bi) => {
  const { title: t, text: d } = splitLead(b)
  return { tag: String(offset + bi + 1).padStart(2, '0'), title: t, ...(d ? { text: d } : {}), ...(accentFirst && bi === 0 ? { status: 'accent' } : {}) }
})

function parseDumbbellBullet(raw) {
  const plain = stripInlineMarkdown(String(raw ?? '')).trim(), m = DUMBBELL_RE.exec(plain)
  if (!m) return null
  const currency = m[4] || m[1] || '', before = Number(m[2]), after = Number(m[5])
  if (!Number.isFinite(before) || !Number.isFinite(after) || before === after) return null
  const rawUnit = (m[6] || m[3] || '').replace('％', '%')
  const currencyUnit = { $: ' USD', '¥': ' 元', '€': ' EUR', '£': ' GBP' }[currency] || ''
  const unit = rawUnit ? (currency && !/[$¥€£元]/.test(rawUnit) ? `${rawUnit} (${currency})` : rawUnit) : currencyUnit
  const lead = splitLead(raw).title
  const titleCandidate = lead && !DUMBBELL_RE.test(lead)
    ? lead
    : plain.slice(0, m.index).replace(/(?:reduced|cut|shortened|dropped|increased|grew|rose|improved|fell|from|从|由)?\s*[:：—–\-\s]*$/i, '').trim() || plain.slice(0, 22)
  const improved = LOWER_IS_BETTER_RE.test(plain) ? after < before : after > before
  return { title: titleCandidate.slice(0, 28), before, after, unit, status: improved ? 'positive' : 'negative' }
}

function parseRadarBullet(raw) {
  const leadSep = /^([^:：]{2,24})[:：]\s*(.+)$/.exec(stripInlineMarkdown(String(raw ?? '')).trim())
  if (!leadSep) return null
  const nums = [...leadSep[2].matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n) && n >= 0 && n <= 1000)
  return nums.length >= 2 ? { axis: leadSep[1].trim(), vals: nums.slice(0, 3) } : null
}

function parseQuadrantBullet(raw, idx) {
  const plain = stripInlineMarkdown(String(raw ?? '')).trim()
  const coord = /(?:x\s*[:=]\s*(\d+(?:\.\d+)?)\s*[,，;/\s]+y\s*[:=]\s*(\d+(?:\.\d+)?))|(?:\((\d+(?:\.\d+)?)\s*[,，]\s*(\d+(?:\.\d+)?)(?:\s*[,，]\s*(\d+(?:\.\d+)?))?\))/i.exec(plain)
  const cleanTitle = (splitLead(raw).title.replace(/\s*\(.*?\)\s*$/, '').replace(/\s*x\s*[:=].*$/i, '').trim() || `Item ${idx + 1}`).slice(0, 24)
  if (coord) {
    const x = Number(coord[1] ?? coord[3]), y = Number(coord[2] ?? coord[4]), size = Number(coord[5] ?? (idx === 0 ? 34 : 22))
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return { title: cleanTitle, x: Math.max(5, Math.min(95, x)), y: Math.max(5, Math.min(95, y)), size: Number.isFinite(size) ? Math.max(12, Math.min(48, size)) : 24, status: idx === 0 ? 'positive' : idx === 1 ? 'accent' : 'neutral' }
    }
  }
  if (/领航|领导|第一梯队|leader/i.test(plain)) return { title: cleanTitle, x: 82 - (idx % 2) * 8, y: 84 - (idx % 2) * 6, size: idx === 0 ? 34 : 26, status: 'positive' }
  if (/挑战|challenger/i.test(plain)) return { title: cleanTitle, x: 34 + (idx % 2) * 8, y: 74, size: 24, status: 'accent' }
  if (/远见|创新|visionar/i.test(plain)) return { title: cleanTitle, x: 76, y: 34 + (idx % 2) * 8, size: 22, status: 'warning' }
  if (/特定|利基|传统|落后|niche|legacy/i.test(plain)) return { title: cleanTitle, x: 26 + (idx % 2) * 10, y: 28 + (idx % 2) * 6, size: 20, status: 'neutral' }
  return null
}

// A generated recap must cite content already on the slides, not guess at
// owners, deadlines or the number of decisions made in a presentation.
function recap(slides, closing, langEn) {
  const seen = new Set(), cards = []
  for (const s of [...slides].reverse()) {
    if (!s || s === closing || ['cover', 'section', 'closing', 'agenda'].includes(s.layout)) continue
    const title = String(s.title || '').trim().replace(/(?:（续）|\s*\(Cont\.\))$/i, '')
    if (!title || seen.has(title)) continue
    seen.add(title)
    const metric = s.layout === 'kpi' && s.items?.[0]
    const detail = s.takeaway || (metric?.value && [metric.title, metric.value, metric.unit].filter(Boolean).join(' ')) || s.bullets?.[0] || ''
    const text = stripInlineMarkdown(String(detail)).trim()
    cards.unshift({ title: truncateCleanly(title, langEn ? 42 : 22), ...(text && text !== title ? { text: truncateCleanly(text, langEn ? 64 : 34) } : {}) })
    if (cards.length === 3) break
  }
  if (!cards.length) return false
  closing.title = langEn ? 'Key takeaways' : '要点回顾'
  closing.variant ||= 'recap'
  closing.subtitle = langEn ? 'Thank you' : '感谢聆听'
  closing.items = cards.map((card, i) => ({ ...card, tag: `0${i + 1}` }))
  return true
}

function parseKpiBullet(raw, idx) {
  const plain = stripInlineMarkdown(String(raw ?? '')).trim()
  const deltaMatch = /([+-]\d+(?:\.\d+)?(?:%|％|pp|x|倍)?(?:\s*(?:YoY|QoQ|MoM|同比|环比))?)/i.exec(plain)
  // Only promote the destination in an explicit transition. A comparison,
  // a parenthetical YoY delta or a numeric range is not a new measured value.
  const transition = /(?:由|从|\bfrom\s+)\s*[$¥€£]?\s*\d[^，。；,;\n]{0,26}?(?:(?:缩短|压缩|减少|降|降低|下降|增|增加|增长|升|上升|提升|提高)[至到]|\s+to\s+)(?=\s*[$¥€£\d])/i.exec(plain)
  const target = transition && KPI_VAL_RE.exec(plain.slice(transition.index + transition[0].length).trimStart())
  const valExec = target?.index === 0 ? target : KPI_VAL_RE.exec(plain)
  if (!valExec || !valExec[1] || !/\d/.test(valExec[1])) return null
  const value = valExec[1].trim(), delta = deltaMatch && deltaMatch[0].trim() !== value ? deltaMatch[0].trim() : ''
  const { title, text } = splitLead(raw)
  const cleanTitle = title && title !== value ? title : plain.replace(value, '').replace(delta, '').replace(/^[:：—–\-\s]+|[:：—–\-\s]+$/g, '').slice(0, 26) || `KPI ${idx + 1}`
  return { value, ...(delta ? { delta } : {}), title: cleanTitle, ...(text.trim() ? { text: text.trim() } : {}), status: delta.startsWith('-') && !LOWER_IS_BETTER_RE.test(plain) ? 'warning' : (idx === 0 ? 'accent' : 'positive') }
}

function extractEmbeddedCode(slide) {
  if (typeof slide.code === 'string' && slide.code.trim().length > 0) return { language: slide.language || 'typescript', code: slide.code.trimEnd() }
  const text = String(slide.text ?? '').trim(), fence = /```([a-zA-Z0-9_-]*)\s*\n([\s\S]+?)\n```/.exec(text)
  if (fence) return { language: fence[1] || 'typescript', code: fence[2].trimEnd() }
  const lines = text ? text.split(/\r?\n/) : (Array.isArray(slide.bullets) ? slide.bullets.map(stripInlineMarkdown) : [])
  if (lines.length >= 3 && lines.filter((l) => CODE_LINE_RE.test(l)).length / lines.length >= 0.6) {
    const joined = lines.join('\n')
    const lang = /\bdef\s+\w+\(/.test(joined) ? 'python' : /\bSELECT\s+/i.test(joined) ? 'sql' : /\bfn\s+\w+/.test(joined) ? 'rust' : /\bpackage\s+\w+/.test(joined) ? 'go' : /\b(?:curl|npm|pnpm|docker)\s+/.test(joined) ? 'bash' : 'typescript'
    return { language: lang, code: joined }
  }
  return null
}

function isNumericTable(rows) {
  if (!Array.isArray(rows) || rows.length < 4 || !Array.isArray(rows[0]) || rows[0].length < 3) return false
  let numericCells = 0, totalCells = 0
  for (let r = 1; r < rows.length; r += 1) {
    for (let c = 1; c < rows[r].length; c += 1) {
      totalCells += 1
      if (/^-?\d+(?:\.\d+)?$/.test(String(rows[r][c] ?? '').replace(/[,，%％$¥€£+\s]/g, ''))) numericCells += 1
    }
  }
  return totalCells > 0 && numericCells / totalCells >= 0.78
}

function parseTableMetricCell(raw) {
  const clean = stripInlineMarkdown(String(raw ?? '')).trim()
  const m = clean ? /^([$¥€£])?\s*([-+]?\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|％|pp|bps|ms|s|万元|亿元|万美元|亿美元|万|亿|元|k|K|M|B|T|倍|x|天|小时|分钟|次|例|人|家|项)?$/i.exec(clean) : null
  if (!m) return null
  const num = Number(m[2].replace(/,/g, ''))
  if (!Number.isFinite(num)) return null
  const suffix = (m[3] || '').replace('％', '%')
  return { num, unit: suffix || m[1] || '', raw: clean, isDeltaLike: /^[+-]/.test(m[2]) || ['%', 'pp', 'bps'].includes(suffix) }
}

function promoteNumericTableToChartSplit(slide, langEn) {
  const rows = slide?.rows
  if (!Array.isArray(rows) || rows.length < 4 || rows.length > 8) return false
  const header = Array.isArray(rows[0]) ? rows[0].map((c) => stripInlineMarkdown(String(c ?? '')).trim()) : []
  if (header.length < 2 || header.length > 3) return false
  if (/(?:评分|打分|能力|对比矩阵|附录|溯源|sources?|ledger|rubric|checklist|harvey|规格|参数|对比表)/i.test(`${slide.title || ''} ${slide.kicker || ''} ${header.join(' ')}`)) return false
  const dataRows = rows.slice(1).filter((r) => Array.isArray(r) && r.length >= 2)
  if (dataRows.length < 3) return false

  const categories = [], col1Parsed = [], col2Parsed = [], col2Raw = []
  for (const r of dataRows) {
    const cat = stripInlineMarkdown(String(r[0] ?? '')).trim(), p1 = parseTableMetricCell(r[1])
    if (!cat || !p1) return false
    categories.push(cat); col1Parsed.push(p1)
    if (header.length === 3) { col2Raw.push(stripInlineMarkdown(String(r[2] ?? '')).trim()); col2Parsed.push(parseTableMetricCell(r[2])) }
  }
  if (new Set(col1Parsed.map((p) => p.unit.toLowerCase())).size > 1) return false

  const headerUnitMatch = /[（(](?:单位[:：]?\s*)?([^)）]{1,10})[)）]/.exec(header[1] || '')
  const unit = col1Parsed[0].unit || (headerUnitMatch ? headerUnitMatch[1].trim() : ''), values1 = col1Parsed.map((p) => p.num)
  const hasCol2 = header.length === 3 && col2Raw.some(Boolean), col2AllNumeric = hasCol2 && col2Parsed.every(Boolean)
  const col2IsDeltaOrShare = hasCol2 && (/(?:同比|环比|增速|增长|变动|占比|份额|yoy|qoq|mom|delta|change|growth|share|%)/i.test(header[2] || '') || col2Parsed.some((p) => p && (p.isDeltaLike || p.unit === '%')))
  const canPlotCol2 = col2AllNumeric && !col2IsDeltaOrShare && new Set(col2Parsed.map((p) => p.unit.toLowerCase())).size <= 1 && col2Parsed[0].unit.toLowerCase() === col1Parsed[0].unit.toLowerCase()
  const isTimeSeries = categories.filter((c) => /(?:^Q[1-4]\b|20\d{2}|^\d{1,2}月$|^第?\d+周$|^FY\d{2,4}|^H[12]\b|^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b)/i.test(c)).length >= Math.ceil(categories.length * 0.6)
  const chartKind = isTimeSeries ? (categories.length >= 6 ? 'line' : 'column') : (Math.max(...categories.map(measureWidth)) > 7 ? 'bar' : 'column')
  const series = [{ name: header[1] || (langEn ? 'Value' : '数值'), values: values1 }, ...(canPlotCol2 ? [{ name: header[2] || (langEn ? 'Comparison' : '对照'), values: col2Parsed.map((p) => p.num) }] : [])]

  let maxIdx = 0, minIdx = 0
  for (let i = 1; i < values1.length; i += 1) { if (values1[i] > values1[maxIdx]) maxIdx = i; if (values1[i] < values1[minIdx]) minIdx = i }
  const items = []
  if (hasCol2 && !canPlotCol2) {
    const leadDelta = col2Raw[maxIdx] ? ` (${header[2] ? `${header[2]} ` : ''}${col2Raw[maxIdx]})` : ''
    items.push({ tag: langEn ? 'Leader' : '领跑项', title: `${categories[maxIdx]} ${col1Parsed[maxIdx].raw}`, text: leadDelta ? (langEn ? `Highest ${header[1] || 'value'}${leadDelta}` : `${header[1] || '核心指标'}居首${leadDelta}`) : (langEn ? `Leads across all ${categories.length} periods/segments` : `在 ${categories.length} 项对比中位列第一`), status: 'positive' })
    items.push({ tag: header[2] || (langEn ? 'Breakdown' : '明细对照'), title: langEn ? 'Other Segments & Deltas' : '其余各项实绩与变化', text: categories.map((cat, idx) => `${cat} ${col1Parsed[idx].raw}${col2Raw[idx] ? ` (${col2Raw[idx]})` : ''}`).filter((_, idx) => idx !== maxIdx).slice(0, 4).join(' · '), status: 'accent' })
    if (isTimeSeries && values1.length >= 2 && Math.abs(values1[0]) > 1e-6) {
      const pct = Math.round(((values1[values1.length - 1] - values1[0]) / Math.abs(values1[0])) * 100)
      items.push({ tag: langEn ? 'Trajectory' : '周期趋势', title: `${categories[0]} → ${categories[categories.length - 1]} (${pct >= 0 ? '+' : ''}${pct}%)`, text: langEn ? `Moved from ${col1Parsed[0].raw} to ${col1Parsed[col1Parsed.length - 1].raw}` : `由 ${col1Parsed[0].raw} 变化至 ${col1Parsed[col1Parsed.length - 1].raw}`, status: pct >= 0 ? 'positive' : 'warning' })
    }
  } else {
    items.push({ tag: langEn ? 'Peak' : '最高项', title: `${categories[maxIdx]} ${col1Parsed[maxIdx].raw}`, text: langEn ? `Leads ${header[1] || 'metric'} vs. ${categories[minIdx]} (${col1Parsed[minIdx].raw})` : `${header[1] || '指标'}位居首位，领先末项 ${categories[minIdx]}（${col1Parsed[minIdx].raw}）`, status: 'positive' })
    if (isTimeSeries && values1.length >= 2 && Math.abs(values1[0]) > 1e-6) {
      const pct = Math.round(((values1[values1.length - 1] - values1[0]) / Math.abs(values1[0])) * 100)
      items.push({ tag: langEn ? 'Trend' : '趋势变化', title: `${pct >= 0 ? '+' : ''}${pct}% (${categories[0]} → ${categories[categories.length - 1]})`, text: langEn ? `Progress from ${col1Parsed[0].raw} to ${col1Parsed[col1Parsed.length - 1].raw}` : `从 ${col1Parsed[0].raw} 推进至 ${col1Parsed[col1Parsed.length - 1].raw}`, status: pct >= 0 ? 'positive' : 'warning' })
    } else {
      items.push({ tag: langEn ? 'Baseline' : '末项对照', title: `${categories[minIdx]} ${col1Parsed[minIdx].raw}`, text: langEn ? `Lowest across ${categories.length} compared items` : `${categories.length} 项对比中的最低基线`, status: 'neutral' })
    }
  }
  slide.layout = 'chart-split'; slide.variant = 'chart-left'
  slide.chart = { kind: chartKind, categories, series, ...(unit ? { unit } : {}), ...(series.length === 1 && ['column', 'bar'].includes(chartKind) ? { highlight: 'max', spotlight: true } : {}), showValues: true }
  slide.items = items; delete slide.rows
  return true
}

function autoBoldBullet(raw) {
  const s = String(raw ?? '').trim()
  if (!s || /\*\*[^*]+\*\*/.test(s) || s.length < 18) return s
  const mathSpans = findMathSpans(s), sep = /^([^:：—–，,]{2,18})([:：—–])\s*(.+)$/.exec(s)
  if (sep && !findContainingSpan(sep[1].length, mathSpans)) return `**${sep[1].trim()}**：${sep[3].trim()}`
  const comma = /^([^，。；;]{4,14})，\s*(.{8,})$/.exec(s) || /^([^，。；;]{4,18}?)(?<!\d),(?!\d)\s+(.{8,})$/.exec(s)
  if (comma && s.length >= 24 && !findContainingSpan(comma[1].length, mathSpans)) {
    const lead = comma[1].trim()
    if (!/\d\s*$/.test(lead) && !/(?:达到|超过|高于|低于|压缩|缩短|降至|升至|增长|提升|减少|同比|环比)/.test(lead)) return `**${lead}**：${comma[2].trim()}`
  }
  return s
}

const formatCompactNumber = (v) => (!Number.isFinite(v) ? '' : Math.abs(v) >= 100 ? String(Math.round(v * 10) / 10) : String(Number(v.toFixed(1))))

function extractChartEvidence(chart, langEn) {
  if (!chart || !Array.isArray(chart.categories) || !Array.isArray(chart.series) || chart.series.length === 0) return null
  const primary = chart.series[0], vals = Array.isArray(primary?.values) ? primary.values.map(Number) : [], cats = chart.categories
  if (vals.length === 0 || vals.length !== cats.length || vals.some((n) => !Number.isFinite(n))) return null
  let maxIdx = 0, minIdx = 0
  for (let i = 1; i < vals.length; i += 1) { if (vals[i] > vals[maxIdx]) maxIdx = i; if (vals[i] < vals[minIdx]) minIdx = i }
  const unit = chart.unit ? String(chart.unit).replace(/[()（）]/g, '').trim() : '', unitSuffix = unit && unit.length <= 6 ? unit : ''
  const maxValStr = `${formatCompactNumber(vals[maxIdx])}${unitSuffix}`, maxCat = String(cats[maxIdx] ?? '').trim(), minCat = String(cats[minIdx] ?? '').trim()
  const first = vals[0], last = vals[vals.length - 1], firstCat = String(cats[0] ?? '').trim(), lastCat = String(cats[cats.length - 1] ?? '').trim()
  if (chart.kind === 'pie' || chart.kind === 'doughnut') {
    const sum = vals.reduce((a, b) => a + Math.max(0, b), 0), shareStr = `${sum > 0 ? Math.round((Math.max(0, vals[maxIdx]) / sum) * 100) : 0}%`
    const valNote = maxValStr && maxValStr !== shareStr ? `（${maxValStr}）` : '', valNoteEn = maxValStr && maxValStr !== shareStr ? ` (${maxValStr})` : ''
    return {
      headline: langEn ? `${maxCat} leads at ${shareStr}${valNoteEn}` : `${maxCat}占比居首达 ${shareStr}${valNote}`,
      takeaway: langEn ? `${maxCat} accounts for ${shareStr}${valNoteEn} of total, outpacing ${minCat} (${formatCompactNumber(vals[minIdx])}${unitSuffix}).` : `${maxCat}以 ${shareStr}${valNote} 位居第一，显著领先末项 ${minCat}（${formatCompactNumber(vals[minIdx])}${unitSuffix}）。`,
    }
  }
  if (vals.length >= 2 && Math.abs(first) > 1e-6 && last !== first && ['line', 'area', 'column', 'waterfall', 'combo'].includes(chart.kind || 'column')) {
    const pct = Math.round(((last - first) / Math.abs(first)) * 100), sign = pct >= 0 ? '+' : ''
    const peakZh = maxIdx === vals.length - 1 ? (pct > 0 ? '，创周期新高' : '') : `，峰值位于 ${maxCat}（${maxValStr}）`
    const peakEn = maxIdx === vals.length - 1 ? (pct > 0 ? ', reaching a period high' : '') : `; peak in ${maxCat} (${maxValStr})`
    return {
      headline: langEn ? `${lastCat} reached ${formatCompactNumber(last)}${unitSuffix} (${sign}${pct}% vs ${firstCat})` : `${lastCat} 达 ${formatCompactNumber(last)}${unitSuffix}（较 ${firstCat} ${sign}${pct}%）`,
      takeaway: langEn
        ? `${String(primary.name || '').trim() || 'Primary metric'} moved from ${formatCompactNumber(first)}${unitSuffix} (${firstCat}) to ${formatCompactNumber(last)}${unitSuffix} (${lastCat}, ${sign}${pct}%)${peakEn}.`
        : `${String(primary.name || '').trim() || '核心指标'}由 ${firstCat} 的 ${formatCompactNumber(first)}${unitSuffix} ${pct >= 0 ? '增长至' : '回落至'} ${lastCat} 的 ${formatCompactNumber(last)}${unitSuffix}（${sign}${pct}%）${peakZh}。`,
    }
  }
  return {
    headline: langEn ? `${maxCat} leads at ${maxValStr}` : `${maxCat}表现居首达 ${maxValStr}`,
    takeaway: langEn ? `${maxCat} leads at ${maxValStr}, while ${minCat} sits at ${formatCompactNumber(vals[minIdx])}${unitSuffix}.` : `${maxCat}以 ${maxValStr} 位居最高，${minCat} 为 ${formatCompactNumber(vals[minIdx])}${unitSuffix}。`,
  }
}

function extractTableEvidence(rows, langEn) {
  if (!Array.isArray(rows) || rows.length < 2) return null
  const header = rows[0].map((c) => stripInlineMarkdown(String(c ?? '')).trim())
  let bestRow = null, bestScore = -Infinity, bestCell = '', bestCol = ''
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r]
    if (!Array.isArray(row) || row.length < 2) continue
    const label = stripInlineMarkdown(String(row[0] ?? '')).trim()
    if (!label) continue
    const isBold = /\*\*/.test(String(row[0] ?? ''))
    for (let c = 1; c < row.length; c += 1) {
      const rawCell = stripInlineMarkdown(String(row[c] ?? '')).trim(), numMatch = /-?\d+(?:\.\d+)?/.exec(rawCell.replace(/,/g, ''))
      if (!numMatch) continue
      const score = (isBold ? 1e9 : 0) + (Number.isFinite(Number(numMatch[0])) ? Math.abs(Number(numMatch[0])) : 0)
      if (score > bestScore) { bestScore = score; bestRow = label; bestCell = rawCell; bestCol = header[c] || '' }
    }
  }
  return bestRow && bestCell ? { headline: langEn ? `${bestRow} stands out at ${bestCell}${bestCol ? ' (' + bestCol + ')' : ''}` : `${bestRow}${bestCol}达 ${bestCell}` } : null
}

export function synthesizeActionTitle(slide, langEn = false) {
  if (!slide || typeof slide !== 'object' || slideHasDataBinding(slide)) return null
  const rawTitle = String(slide.title ?? '').trim()
  if (!rawTitle || !WEAK_GENERIC_TITLE_RE.test(rawTitle)) return null
  const lay = slide.layout || 'bullets', cleanPrefix = rawTitle.replace(/^(?:第?[一二三四五六七八九十\d]+[章节部分页、.\s·:-]*)/, '').trim()
  const isSlideEn = langEn || (!/[\u3400-\u9fff]/.test(rawTitle) && !/[\u3400-\u9fff]/.test(String(slide.takeaway ?? '')))
  const maxTotalWidth = isSlideEn ? 32 : 31, sep = isSlideEn ? ': ' : '：'
  const compose = (claim) => {
    const cleanClaim = String(claim ?? '').replace(/[。.;；]+$/, '').trim()
    if (!cleanClaim || cleanClaim.toLowerCase() === rawTitle.toLowerCase() || BARE_CLOSING_RE.test(cleanClaim)) return null
    const merged = `${cleanPrefix || rawTitle}${sep}${cleanClaim}`, hasInnerColon = /[:：]/.test(cleanClaim)
    if (!hasInnerColon && measureWidth(merged) <= maxTotalWidth) return merged
    const trimmedClaim = truncateCleanly(cleanClaim, maxTotalWidth)
    if (!trimmedClaim) return null
    if (hasInnerColon && measureWidth(trimmedClaim) >= 8) return trimmedClaim
    const mergedShort = `${cleanPrefix || rawTitle}${sep}${truncateCleanly(cleanClaim, Math.max(10, maxTotalWidth - measureWidth(cleanPrefix || rawTitle) - 1.5))}`
    return measureWidth(mergedShort) <= maxTotalWidth && measureWidth(mergedShort) > measureWidth(cleanPrefix || rawTitle) + 4 ? mergedShort : trimmedClaim
  }

  const tk = stripInlineMarkdown(String(slide.takeaway ?? '')).trim()
  if (tk && tk.length >= 6 && /\d/.test(tk)) { const b = compose(tk); if (b) return b }
  if (lay === 'kpi' && Array.isArray(slide.items) && slide.items.length > 0) {
    const top = slide.items.slice(0, 2).map((it) => `${stripInlineMarkdown(it?.title || '').trim()}${it?.value ? (langEn ? ' ' : '达 ') + stripInlineMarkdown(it.value).trim() : ''}${it?.delta ? ` (${stripInlineMarkdown(it.delta).trim()})` : ''}`.trim()).filter(Boolean)
    if (top.length) { const joined = top.join(langEn ? ', ' : '，'), b = compose(measureWidth(joined) <= 24 ? joined : top[0]); if (b) return b }
  }
  if (lay === 'dumbbell' && Array.isArray(slide.items) && slide.items.length > 0) {
    const scored = slide.items.filter((it) => Number.isFinite(Number(it?.before)) && Number.isFinite(Number(it?.after))).sort((a, b) => Math.abs(Number(b.after) - Number(b.before)) / Math.max(1, Math.abs(Number(b.before))) - Math.abs(Number(a.after) - Number(a.before)) / Math.max(1, Math.abs(Number(a.before))))
    if (scored.length) { const best = scored[0], u = best.unit || '', b = compose(langEn ? `${best.title} moved from ${best.before}${u} to ${best.after}${u}` : `${best.title}由 ${best.before}${u} ${Number(best.after) < Number(best.before) ? '降至' : '升至'} ${best.after}${u}`); if (b) return b }
  }
  if ((lay === 'chart' || lay === 'chart-split') && slide.chart) { const ev = extractChartEvidence(slide.chart, langEn); if (ev?.headline) { const b = compose(ev.headline); if (b) return b } }
  if (lay === 'quadrant' && Array.isArray(slide.items) && slide.items.length > 0) {
    const leader = [...slide.items].sort((a, b) => ((Number(b.x) || 0) + (Number(b.y) || 0)) - ((Number(a.x) || 0) + (Number(a.y) || 0)))[0]
    if (leader?.title) { const b = compose(langEn ? `${leader.title} leads in top-right quadrant` : `${leader.title}位居右上领航象限`); if (b) return b }
  }
  if ((lay === 'table' || lay === 'heatmap' || lay === 'radar') && Array.isArray(slide.rows) && slide.rows.length >= 2) {
    const ev = extractTableEvidence(slide.rows, langEn); if (ev?.headline) { const b = compose(ev.headline); if (b) return b }
  }
  const candidates = [
    tk,
    ...(Array.isArray(slide.items) ? slide.items.map((it) => `${stripInlineMarkdown(it?.title || '')}${it?.value ? ' ' + it.value : ''}${it?.delta ? ' ' + it.delta : ''}${it?.text ? (langEn ? ': ' : '：') + stripInlineMarkdown(it.text) : ''}`.trim()) : []),
    ...(Array.isArray(slide.bullets) ? slide.bullets.map(stripInlineMarkdown) : []),
  ].filter(Boolean)
  const best = candidates.find((c) => /\d/.test(c) && c.length >= 6) || candidates[0]
  return best ? compose(best) : null
}

function synthesizeGroundedTakeaway(slide, langEn = false) {
  if (!slide || typeof slide !== 'object' || slideHasDataBinding(slide) || String(slide.takeaway ?? '').trim()) return null
  const lay = slide.layout || 'bullets'
  if ((lay === 'chart' || lay === 'chart-split') && slide.chart && !String(slide.chart.caption ?? '').trim()) return extractChartEvidence(slide.chart, langEn)?.takeaway || null
  if (lay === 'dumbbell' && Array.isArray(slide.items) && slide.items.length >= 2) {
    const pos = slide.items.filter((it) => it?.status === 'positive')
    if (pos.length) {
      const top = pos[0], u = top.unit || ''
      return langEn ? `${pos.length} of ${slide.items.length} tracked indicators improved, led by ${top.title} (${top.before}${u} → ${top.after}${u}).` : `${pos.length}/${slide.items.length} 项核心指标实现正向跃迁，其中${top.title}由 ${top.before}${u} 优化至 ${top.after}${u}。`
    }
  }
  return null
}

const KICKER_LABELS = {
  kpi: ['核心指标', 'KEY METRICS'], cards: ['核心洞察', 'CORE PILLARS'], comparison: ['方案对比', 'COMPARISON'], process: ['演进路径', 'EXECUTION'],
  gantt: ['实施路线', 'ROADMAP'], architecture: ['系统架构', 'ARCHITECTURE'], quadrant: ['竞争格局', 'POSITIONING'], radar: ['能力评估', 'BENCHMARK'],
  dumbbell: ['效能跃迁', 'IMPACT LEAP'], heatmap: ['分布矩阵', 'MATRIX'], code: ['工程实现', 'IMPLEMENTATION'], mockup: ['产品演示', 'PRODUCT DEMO'],
  mermaid: ['核心流程', 'WORKFLOW'], table: ['定量对比', 'DATA TABLE'], harvey: ['选型矩阵', 'CAPABILITY MATRIX'], marimekko: ['市场结构', 'MARKET MAP'],
  sankey: ['价值流向', 'FLOW ANALYSIS'], swot: ['综合研判', 'SWOT'], 'value-chain': ['价值链条', 'VALUE CHAIN'], tam: ['市场空间', 'MARKET SIZING'],
  org: ['组织保障', 'TEAM & ORG'], callout: ['关键结论', 'KEY TAKEAWAYS'], bullets: ['重点解析', 'HIGHLIGHTS'], chart: ['数据趋势', 'DATA TREND'],
  'chart-split': ['数据解读', 'DATA INSIGHT'], waterfall: ['盈利桥接', 'VALUE BRIDGE'], statement: ['核心判断', 'CORE THESIS'],
}
const synthesizeKicker = (slide, index, langEn) => `${String(index).padStart(2, '0')} · ${(KICKER_LABELS[slide.layout || 'bullets'] || ['核心要点', 'INSIGHTS'])[langEn ? 1 : 0]}`

function inferNarrativePhase(slide) {
  const lay = slide?.layout || 'bullets', text = `${String(slide?.role ?? '')} ${String(slide?.title ?? '')}`.toLowerCase()
  if (lay === 'cover') return -1
  if (lay === 'closing') return 99
  if (['agenda', 'statement', 'quote'].includes(lay) || /执行摘要|核心判断|目录|议程|exec-summary|thesis|agenda|overview/i.test(text)) return 0
  if (lay === 'kpi' || /核心指标|财务快照|营收|headline|kpi|metric|financial/i.test(text)) return 1
  if (['comparison', 'swot', 'tam'].includes(lay) || /痛点|问题|现状|瓶颈|挑战|风险|市场空间|pain|problem|challenge|bottleneck|tam/i.test(text)) return 2
  if (lay === 'gantt' || lay === 'org' || /排期|路线图|里程碑|实施计划|下一步|甘特|组织|团队|roadmap|milestone|gantt|timeline|schedule|next\s+phase/i.test(text)) return 5
  return ['chart', 'chart-split', 'waterfall', 'dumbbell', 'radar', 'quadrant', 'heatmap', 'table', 'harvey', 'marimekko', 'sankey'].includes(lay) ? 4 : 3
}

function buildExemplarPhaseRank(exemplar) {
  const baseOrder = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 }
  const exSlots = Array.isArray(exemplar?.slots) ? exemplar.slots.filter((s) => s && typeof s === 'object') : []
  if (!exSlots.length) return baseOrder
  const firstSeen = {}, rank = {}
  exSlots.forEach((sl, idx) => { const p = inferNarrativePhase(sl); if (p >= 0 && p <= 5 && firstSeen[p] === undefined) firstSeen[p] = idx })
  for (let p = 0; p <= 5; p += 1) rank[p] = firstSeen[p] !== undefined ? firstSeen[p] : (10 + p)
  return rank
}

export function resequenceSlidesToExemplar(slides, exemplar = null) {
  if (!Array.isArray(slides) || slides.length <= 3) return { slides: Array.isArray(slides) ? [...slides] : [], orderChanged: false, movedCount: 0 }
  const hasCover = slides[0]?.layout === 'cover', hasClosing = slides[slides.length - 1]?.layout === 'closing'
  const head = hasCover ? [slides[0]] : [], tail = hasClosing ? [slides[slides.length - 1]] : []
  const middle = slides.slice(hasCover ? 1 : 0, hasClosing ? slides.length - 1 : slides.length)
  if (middle.length <= 1) return { slides: [...slides], orderChanged: false, movedCount: 0 }

  const sectionIndices = middle.map((s, i) => (s?.layout === 'section' ? i : -1)).filter((i) => i >= 0)
  const phaseRank = buildExemplarPhaseRank(exemplar)
  const sortBlock = (block) => {
    if (block.length <= 1) return block
    const dec = block.map((slide, origIdx) => { const phase = inferNarrativePhase(slide); return { slide, origIdx, phase, slotPos: phaseRank[phase] ?? (10 + phase) } })
    dec.sort((a, b) => (a.slotPos - b.slotPos) || (a.origIdx - b.origIdx))
    for (let i = 1; i < dec.length - 1; i += 1) {
      const prevL = dec[i - 1].slide?.layout || 'bullets', curL = dec[i].slide?.layout || 'bullets', nextL = dec[i + 1].slide?.layout || 'bullets'
      if (curL === prevL && nextL !== curL && Math.abs(dec[i + 1].slotPos - dec[i].slotPos) <= 2) [dec[i], dec[i + 1]] = [dec[i + 1], dec[i]]
    }
    return dec.map((d) => d.slide)
  }

  let sortedMiddle
  if (sectionIndices.length >= 2) {
    sortedMiddle = []
    let cursor = 0
    for (const secIdx of sectionIndices) {
      if (secIdx > cursor) sortedMiddle.push(...sortBlock(middle.slice(cursor, secIdx)))
      sortedMiddle.push(middle[secIdx]); cursor = secIdx + 1
    }
    if (cursor < middle.length) sortedMiddle.push(...sortBlock(middle.slice(cursor)))
  } else sortedMiddle = sortBlock(middle)

  const reordered = [...head, ...sortedMiddle, ...tail]
  const movedCount = reordered.reduce((acc, s, i) => acc + (s !== slides[i] ? 1 : 0), 0)
  return { slides: reordered, orderChanged: movedCount > 0, movedCount }
}

const contrastRatioHex = (a, b) => {
  if (!/^#[0-9a-f]{6}$/i.test(String(a || '')) || !/^#[0-9a-f]{6}$/i.test(String(b || ''))) return 7
  const x = relativeLuminance(a), y = relativeLuminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

function splitOverflowTitle(slide, maxWidth, langEn) {
  const title = String(slide.title ?? '').trim()
  if (!title || measureWidth(title) <= maxWidth || slideHasDataBinding(slide)) return false
  const delimMatch = /^(.+?)\s*([：:]|——|—|;\s*|；)\s*(.+)$/.exec(title)
  let head = '', tail = ''
  if (delimMatch && measureWidth(delimMatch[1]) >= 4 && measureWidth(delimMatch[1]) <= maxWidth) { head = delimMatch[1].trim(); tail = delimMatch[3].trim() }
  else {
    head = truncateCleanly(title, maxWidth - 1)
    if (!head || head.length >= title.length) return false
    tail = title.slice(head.length).replace(/^[：:，,。；;、\-—\s]+/, '').trim()
  }
  if (!head || measureWidth(head) > maxWidth) return false
  slide.title = head
  if (tail) {
    if (!String(slide.subtitle ?? '').trim()) slide.subtitle = tail
    else if (!String(slide.takeaway ?? '').trim() && !['cover', 'closing', 'section'].includes(slide.layout)) slide.takeaway = tail
    else if (measureWidth(`${slide.subtitle} · ${tail}`) <= 68) slide.subtitle = `${String(slide.subtitle).trim()}${langEn ? ' — ' : ' · '}${tail}`
  }
  return true
}

function splitLongBulletStrings(bullets) {
  const out = []
  for (const raw of bullets) {
    const s = String(raw ?? '').trim()
    if (!s) continue
    if (measureWidth(s) <= 68) { out.push(s); continue }
    const parts = s.split(/(?<=[。；;！？!?])\s*|\.\s+(?=[A-Z0-9])/).map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2) out.push(...parts.map(autoBoldBullet))
    else {
      const commaParts = s.split(/[，,]\s*/).filter(Boolean)
      if (commaParts.length >= 2) {
        const mid = Math.ceil(commaParts.length / 2)
        out.push(autoBoldBullet(commaParts.slice(0, mid).join('，')), autoBoldBullet(commaParts.slice(mid).join('，')))
      } else out.push(s)
    }
  }
  return out
}

const makeSplitSlideCopy = (base, suffixTitle, overrides) => { const c = { ...base, ...overrides, title: suffixTitle }; delete c.id; return c }

export function selfRepairDeck(manifest, options = {}) {
  const checkFn = options.checkFn
  if (!manifest || !Array.isArray(manifest.slides) || typeof checkFn !== 'function') {
    return { manifest, report: { passes: 0, initialWarnings: 0, finalWarnings: 0, fixedCount: 0, repairs: [] } }
  }
  const maxPasses = Math.max(1, Math.min(3, Number(options.maxPasses) || 2))
  const maxSlides = Math.max(manifest.slides.length, Number(options.maxSlides) || 60)
  const langEn = String(options.lang || manifest.language || 'zh').toLowerCase() === 'en', allowSplit = options.allowSplit !== false
  const working = {
    ...manifest, ...(manifest.brand ? { brand: { ...manifest.brand } } : {}),
    slides: manifest.slides.map((s) => (s && typeof s === 'object' ? { ...s, ...(s.chart ? { chart: { ...s.chart } } : {}) } : s)),
  }
  let check = checkFn(working), passes = 0
  const initialWarnings = check.warningCount ?? 0, repairs = []

  for (let pass = 1; pass <= maxPasses; pass += 1) {
    if (!Array.isArray(check.issues) || check.issues.length === 0) break
    let changed = false
    const hasCode = (c) => check.issues.some((iss) => iss.code === c)

    if (hasCode('saturated-canvas') && working.brand?.backgroundColor) {
      const hsl = hexToHsl(working.brand.backgroundColor), lum = relativeLuminance(working.brand.backgroundColor)
      if (hsl.s > 0.38 && lum > 0.06 && lum < 0.80) {
        const oldBg = working.brand.backgroundColor; working.brand.backgroundColor = '#F8FAFC'
        if (!working.brand.textColor || contrastRatioHex('#F8FAFC', working.brand.textColor) < 4.5) working.brand.textColor = '#0F172A'
        repairs.push({ pass, slide: 1, code: 'saturated-canvas', action: 'sanitize-canvas', detail: `${oldBg} → #F8FAFC` }); changed = true
      }
    }
    if (hasCode('low-contrast') && working.brand) {
      const bg = working.brand.backgroundColor || '#FFFFFF', fg = working.brand.textColor || '#0F172A'
      if (contrastRatioHex(bg, fg) < 4.5) {
        const nextInk = bestContrastInk(bg, '#F8FAFC', '#0F172A')
        working.brand.textColor = nextInk
        repairs.push({ pass, slide: 1, code: 'low-contrast', action: 'fix-wcag-ink', detail: `${fg} → ${nextInk} on ${bg}` }); changed = true
      }
    }

    const issuesBySlide = new Map()
    for (const iss of check.issues) { const idx = Math.max(0, (iss.slide || 1) - 1); if (!issuesBySlide.has(idx)) issuesBySlide.set(idx, []); issuesBySlide.get(idx).push(iss) }
    const nextSlides = [], needsKickerSweep = hasCode('repetitive-kicker')
    let contentOrd = 0

    for (let i = 0; i < working.slides.length; i += 1) {
      const slide = working.slides[i]
      if (!slide || typeof slide !== 'object') { nextSlides.push(slide); continue }
      const lay = slide.layout || 'bullets', isFraming = ['cover', 'section', 'closing', 'agenda', 'quote'].includes(lay)
      if (!isFraming) contentOrd += 1
      const codes = new Set((issuesBySlide.get(i) || []).map((x) => x.code)), bound = slideHasDataBinding(slide)

      if (codes.has('weak-topic-title') && !bound) {
        const rescued = synthesizeActionTitle(slide, langEn)
        if (rescued && rescued !== slide.title) { repairs.push({ pass, slide: i + 1, code: 'weak-topic-title', action: 'synthesize-action-title', detail: `${slide.title} → ${rescued}` }); slide.title = rescued; changed = true }
      }
      if (needsKickerSweep && !isFraming && GENERIC_KICKER_RE.test(String(slide.kicker ?? '').trim())) {
        const nk = synthesizeKicker(slide, contentOrd, langEn); repairs.push({ pass, slide: i + 1, code: 'repetitive-kicker', action: 'repair-kicker', detail: `${slide.kicker} → ${nk}` }); slide.kicker = nk; changed = true
      }
      if (codes.has('title-overflow') && !bound && splitOverflowTitle(slide, ['cover', 'closing', 'statement', 'quote', 'section'].includes(lay) ? 39 : 33, langEn)) {
        repairs.push({ pass, slide: i + 1, code: 'title-overflow', action: 'split-title-to-subtitle', detail: slide.title }); changed = true
      }
      if (codes.has('chart-spaghetti') && slide.chart && ['pie', 'doughnut'].includes(slide.chart.kind)) {
        const prev = slide.chart.kind; slide.chart = { ...slide.chart, kind: 'bar', highlight: slide.chart.highlight ?? 'max', spotlight: true, showGrowthCallout: false }
        repairs.push({ pass, slide: i + 1, code: 'chart-spaghetti', action: 'promote-pie-to-bar', detail: `${prev} → bar` }); changed = true
      }
      if (codes.has('chart-density') && slide.chart && ['column', 'stacked-column'].includes(slide.chart.kind || 'column')) {
        const prev = slide.chart.kind || 'column', next = prev === 'stacked-column' ? 'stacked-bar' : 'bar'
        slide.chart = { ...slide.chart, kind: next }; repairs.push({ pass, slide: i + 1, code: 'chart-density', action: 'flip-to-horizontal-bar', detail: `${prev} → ${next}` }); changed = true
      }
      if (codes.has('chart-emphasis-missing') && slide.chart) {
        slide.chart = { ...slide.chart, highlight: 'max', spotlight: true }; repairs.push({ pass, slide: i + 1, code: 'chart-emphasis-missing', action: 'add-chart-spotlight', detail: 'highlight=max, spotlight=true' }); changed = true
      }
      if (codes.has('missing-chart-callout') && slide.chart && !bound) {
        const tk = synthesizeGroundedTakeaway(slide, langEn)
        if (tk) { slide.takeaway = tk; repairs.push({ pass, slide: i + 1, code: 'missing-chart-callout', action: 'synthesize-chart-takeaway', detail: tk.slice(0, 48) }); changed = true }
      }
      if (codes.has('bare-closing') && lay === 'closing' && !bound) {
        if (recap(working.slides, slide, langEn)) {
          repairs.push({ pass, slide: i + 1, code: 'bare-closing', action: 'rescue-closing-cta', detail: `closing[${slide.variant}]` }); changed = true
        }
      }
      if (codes.has('card-count-overflow') && Array.isArray(slide.items) && !bound) {
        if (lay === 'matrix' && slide.items.length !== 4) {
          slide.layout = 'cards'; slide.variant = slide.items.length <= 4 ? 'bento-hero' : 'frameless'
          repairs.push({ pass, slide: i + 1, code: 'card-count-overflow', action: 'matrix-to-cards', detail: `matrix(${slide.items.length}) → cards` }); changed = true
        } else if (allowSplit && nextSlides.length + (working.slides.length - i) < maxSlides && slide.items.length > (lay === 'kpi' ? 4 : 6)) {
          const mid = Math.ceil(slide.items.length / 2), partA = slide.items.slice(0, mid), partB = slide.items.slice(mid)
          let contTitle = `${slide.title}${langEn ? ' (Cont.)' : '（续）'}`
          if (lay === 'kpi' && partB[0]?.title && partB[0]?.value) {
            const prefix = String(slide.title ?? '').split(/[：:]/)[0].trim()
            const cand = langEn ? `${prefix} (Cont.): ${partB[0].title} ${partB[0].value}${partB[0].delta ? ' (' + partB[0].delta + ')' : ''}` : `${prefix}（续）：${partB[0].title}达 ${partB[0].value}${partB[0].delta ? ' (' + partB[0].delta + ')' : ''}`
            if (measureWidth(cand) <= 32) contTitle = cand
          }
          nextSlides.push({ ...slide, items: partA }, makeSplitSlideCopy(slide, contTitle, { items: partB, ...(lay === 'cards' ? { variant: partB.length <= 4 ? 'frameless' : 'pillars' } : {}) }))
          repairs.push({ pass, slide: i + 1, code: 'card-count-overflow', action: 'split-overflow-items', detail: `${lay}(${slide.items.length}) → ${partA.length}+${partB.length}` }); changed = true; continue
        }
      }
      if (codes.has('table-overload') && lay === 'table' && Array.isArray(slide.rows) && slide.rows.length > 9 && !bound && allowSplit) {
        const header = slide.rows[0], dataRows = slide.rows.slice(1), chunks = []
        for (let r = 0; r < dataRows.length; r += 8) chunks.push([header, ...dataRows.slice(r, r + 8)])
        if (chunks.length > 1 && nextSlides.length + chunks.length + (working.slides.length - i - 1) <= maxSlides) {
          chunks.forEach((cr, ci) => nextSlides.push(ci === 0 ? { ...slide, rows: cr } : makeSplitSlideCopy(slide, `${slide.title}${langEn ? ` (${ci + 1}/${chunks.length})` : `（续 ${ci + 1}/${chunks.length}）`}`, { rows: cr, notes: undefined })))
          repairs.push({ pass, slide: i + 1, code: 'table-overload', action: 'paginate-table', detail: `${slide.rows.length} rows → ${chunks.length} slides` }); changed = true; continue
        }
      }
      if ((codes.has('wall-of-text') || codes.has('dense-bullets') || codes.has('body-overflow')) && Array.isArray(slide.bullets) && slide.bullets.length > 0 && !slide.image && !slide.chart && !bound) {
        const has2dMath = slideHas2dMathBullets(slide), expanded = has2dMath ? slide.bullets : splitLongBulletStrings(slide.bullets)
        if (expanded.length >= 2 && allowSplit && nextSlides.length + (working.slides.length - i) < maxSlides) {
          const mid = Math.ceil(expanded.length / 2), partA = expanded.slice(0, mid), partB = expanded.slice(mid), codeKey = codes.has('wall-of-text') ? 'wall-of-text' : 'body-overflow'
          if (has2dMath) {
            nextSlides.push({ ...slide, bullets: partA }, makeSplitSlideCopy(slide, `${slide.title}${langEn ? ' (Cont.)' : '（续）'}`, { layout: 'bullets', bullets: partB }))
            repairs.push({ pass, slide: i + 1, code: codeKey, action: 'split-math-bullets', detail: `bullets(${slide.bullets.length}) → bullets(${partA.length})+bullets(${partB.length})` }); changed = true; continue
          }
          const slideA = { ...slide, layout: 'cards', variant: partA.length <= 4 ? 'bento-hero' : 'frameless', items: bulletsToItems(partA, 0, true) }
          const slideB = makeSplitSlideCopy(slide, `${slide.title}${langEn ? ' (Cont.)' : '（续）'}`, { layout: partB.length <= 4 ? 'callout' : 'cards', variant: partB.length <= 4 ? 'takeaways' : 'frameless', items: bulletsToItems(partB, mid, true) })
          delete slideA.bullets; delete slideB.bullets; nextSlides.push(slideA, slideB)
          repairs.push({ pass, slide: i + 1, code: codeKey, action: 'split-text-wall', detail: `bullets(${slide.bullets.length}) → cards(${partA.length})+${slideB.layout}(${partB.length})` }); changed = true; continue
        }
      } else if (codes.has('wall-of-text') && ['cards', 'kpi', 'process', 'comparison'].includes(lay) && Array.isArray(slide.items) && slide.items.length >= 4 && !bound && allowSplit && nextSlides.length + (working.slides.length - i) < maxSlides) {
        const mid = Math.ceil(slide.items.length / 2), partA = slide.items.slice(0, mid), partB = slide.items.slice(mid)
        nextSlides.push({ ...slide, items: partA }, makeSplitSlideCopy(slide, `${slide.title}${langEn ? ' (Cont.)' : '（续）'}`, { items: partB, ...(lay === 'cards' ? { variant: partB.length <= 4 ? 'frameless' : 'pillars' } : {}) }))
        repairs.push({ pass, slide: i + 1, code: 'wall-of-text', action: 'split-dense-items', detail: `${lay}(${slide.items.length}) → ${partA.length}+${partB.length}` }); changed = true; continue
      }
      nextSlides.push(slide)
    }

    if (hasCode('visual-card-monotony')) {
      let run = 0, altIdx = 0
      const alts = ['bento-hero', 'frameless', 'bento-hero']
      nextSlides.forEach((s, i) => {
        const lay = s?.layout || 'bullets', v = String(s?.variant || '').toLowerCase()
        if ((lay === 'cards' && (!v || v === 'pillars')) || (lay === 'kpi' && (!v || v === 'grid'))) {
          if (++run >= 2) {
            if (lay === 'kpi') s.variant = 'spotlight'
            else { const cnt = Array.isArray(s.items) ? s.items.length : 3, pick = alts[altIdx++ % alts.length]; s.variant = pick === 'bento-hero' && (cnt < 2 || cnt > 4) ? 'frameless' : pick }
            repairs.push({ pass, slide: i + 1, code: 'visual-card-monotony', action: 'vary-card-variant', detail: `${lay}[${s.variant}]` }); changed = true; run = 0
          }
        } else run = 0
      })
    }

    if (hasCode('layout-monotony')) {
      let bRun = 0, toggle = 0
      const canConv = (s) => Boolean(s && (s.layout || 'bullets') === 'bullets' && Array.isArray(s.bullets) && s.bullets.length >= 2 && s.bullets.length <= 6 && !s.image && !s.chart && !slideHasDataBinding(s) && !slideHas2dMathBullets(s))
      const conv = (s, idx) => {
        const nl = toggle++ % 2 === 0 ? 'cards' : 'callout', nv = nl === 'cards' ? (s.bullets.length <= 4 ? 'bento-hero' : 'frameless') : 'takeaways'
        s.layout = nl; s.variant = nv; s.items = bulletsToItems(s.bullets, 0, true); delete s.bullets
        repairs.push({ pass, slide: idx + 1, code: 'layout-monotony', action: 'break-bullet-monotony', detail: `bullets → ${nl}[${nv}]` }); changed = true
      }
      for (let i = 0; i < nextSlides.length; i += 1) {
        const s = nextSlides[i], lay = s?.layout || 'bullets'
        if (lay === 'bullets') {
          if (++bRun >= 2) {
            if (canConv(s)) { conv(s, i); bRun = 0 }
            else if (bRun >= 3) for (let j = i - 1; j >= Math.max(0, i - bRun + 1); j -= 1) if (canConv(nextSlides[j])) { conv(nextSlides[j], j); bRun = i - j; break }
          }
        } else if (!['section', 'agenda'].includes(lay)) bRun = 0
      }
    }

    working.slides = nextSlides; passes = pass
    if (!changed) break
    check = checkFn(working)
  }

  const finalWarnings = check.warningCount ?? 0
  return { manifest: working, report: { passes, initialWarnings, finalWarnings, fixedCount: Math.max(0, initialWarnings - finalWarnings), repairs } }
}

export function upgradeWeakDeck(rawSlides, options = {}) {
  if (!Array.isArray(rawSlides) || rawSlides.length === 0) return { slides: rawSlides || [], report: { applied: false, exemplarId: null, resequenced: false, upgrades: [] } }
  const exemplar = options.exemplar || null, persona = String(options.persona || exemplar?.persona || '').trim().toLowerCase()
  const langEn = String(options.lang || 'zh').toLowerCase() === 'en', allowSplit = options.allowSplit !== false, rescueTitles = options.rescueTitles !== false
  const upgrades = []
  let working = rawSlides.map((s) => (s && typeof s === 'object' ? { ...s } : s))

  // PASS 1: 语义自动升格 v2
  for (let i = 0; i < working.length; i += 1) {
    const slide = working[i]
    if (!slide || typeof slide !== 'object') continue
    const lay = slide.layout || 'bullets', title = String(slide.title ?? '').trim()
    const bullets = Array.isArray(slide.bullets) ? slide.bullets.filter((b) => String(b ?? '').trim() !== '') : []

    if (lay === 'table' && !slide.tableStyle && !slideHasDataBinding(slide)) {
      if (isNumericTable(slide.rows)) {
        if (RADAR_TITLE_RE.test(title) && slide.rows.length <= 9 && slide.rows[0].length <= 4) { slide.layout = 'radar'; upgrades.push({ slide: i + 1, action: 'promote-layout', from: 'table', to: 'radar', reason: 'multi-axis benchmark numeric table' }); continue }
        if (HEATMAP_TITLE_RE.test(title) && slide.rows.length >= 4 && slide.rows[0].length >= 4) { slide.layout = 'heatmap'; upgrades.push({ slide: i + 1, action: 'promote-layout', from: 'table', to: 'heatmap', reason: 'regional/matrix numeric table' }); continue }
      }
      if (promoteNumericTableToChartSplit(slide, langEn)) { upgrades.push({ slide: i + 1, action: 'promote-layout', from: 'table', to: `chart-split[${slide.chart.kind}]`, reason: 'compact numeric series table promoted to chart + insight cards' }); continue }
    }

    if (!(lay === 'bullets' && !slide.image && !slide.images && !slide.chart && !slide.mermaid && !slide.formula && !slideHas2dMathBullets(slide) && !(Array.isArray(slide.items) && slide.items.length > 0))) continue

    const code = extractEmbeddedCode(slide)
    if (code) {
      slide.layout = 'code'; slide.language = code.language; slide.code = code.code
      slide.filename = slide.filename || `snippet.${code.language === 'python' ? 'py' : code.language === 'typescript' ? 'ts' : code.language}`
      if (bullets.length > 0 && (slide.text || slide.code)) {
        slide.variant = 'split'; slide.items = bullets.slice(0, 3).map((b, idx) => { const { title: t, text: d } = splitLead(b); return { tag: String(idx + 1).padStart(2, '0'), title: t, ...(d ? { text: d } : {}), status: idx === 0 ? 'accent' : 'positive' } })
      } else slide.variant = 'full'
      delete slide.bullets; delete slide.text
      upgrades.push({ slide: i + 1, action: 'promote-layout', from: 'bullets', to: `code[${slide.variant}]`, reason: 'embedded code detected' }); continue
    }

    if (bullets.length >= 2 && bullets.length <= 7) {
      const parsed = [], left = []
      for (const b of bullets) { const it = parseDumbbellBullet(b); if (it) parsed.push(it); else left.push(stripInlineMarkdown(b).trim()) }
      if (parsed.length >= 2 && (left.length === 0 || (left.length === 1 && !slide.takeaway && parsed.length / bullets.length >= 0.65))) {
        slide.layout = 'dumbbell'; slide.items = parsed; if (left.length === 1 && !slide.takeaway) slide.takeaway = left[0]; delete slide.bullets
        upgrades.push({ slide: i + 1, action: 'promote-layout', from: 'bullets', to: 'dumbbell', reason: `${parsed.length} before→after numeric deltas` }); continue
      }
    }

    if (bullets.length >= 3 && bullets.length <= 8 && RADAR_TITLE_RE.test(title)) {
      const parsed = [], left = []
      for (const b of bullets) { const it = parseRadarBullet(b); if (it) parsed.push(it); else left.push(stripInlineMarkdown(b).trim()) }
      if (parsed.length >= 3 && (left.length === 0 || (left.length === 1 && !slide.takeaway))) {
        const sCount = Math.min(3, Math.min(...parsed.map((r) => r.vals.length)))
        slide.layout = 'radar'; slide.rows = [(langEn ? ['Dimension', 'Our Solution', 'Industry Avg', 'Baseline'] : ['评估维度', '本方案', '行业均值', '基线方案']).slice(0, sCount + 1), ...parsed.map((r) => [r.axis, ...r.vals.slice(0, sCount)])]
        if (left.length === 1 && !slide.takeaway) slide.takeaway = left[0]; delete slide.bullets
        upgrades.push({ slide: i + 1, action: 'promote-layout', from: 'bullets', to: 'radar', reason: `${parsed.length}-axis benchmark scores` }); continue
      }
    }

    if (bullets.length >= 3 && bullets.length <= 10 && QUADRANT_TITLE_RE.test(title)) {
      const parsed = [], left = []
      bullets.forEach((b, idx) => { const it = parseQuadrantBullet(b, idx); if (it) parsed.push(it); else left.push(stripInlineMarkdown(b).trim()) })
      if (parsed.length >= 3 && (left.length === 0 || (left.length === 1 && !slide.takeaway))) {
        slide.layout = 'quadrant'; slide.items = parsed; if (left.length === 1 && !slide.takeaway) slide.takeaway = left[0]; delete slide.bullets
        upgrades.push({ slide: i + 1, action: 'promote-layout', from: 'bullets', to: 'quadrant', reason: `${parsed.length} competitive positioning points` }); continue
      }
    }

    if (bullets.length >= 2 && bullets.length <= 4 && MOCKUP_TITLE_RE.test(title)) {
      const isMobile = /移动|手机|端|mobile|ios|android|phone|app/i.test(title) && !/桌面|网页|浏览器|web|browser|desktop/i.test(title)
      const urlHit = /(https?:\/\/[^\s)）]+)/i.exec(bullets.join(' ') + ' ' + String(slide.text || ''))
      slide.layout = 'mockup'; slide.variant = isMobile ? 'mobile' : 'browser'; if (urlHit) slide.url = urlHit[1]
      slide.items = bullets.map((b, idx) => { const kpi = parseKpiBullet(b, idx), { title: t, text: d } = splitLead(b); return { tag: String(idx + 1).padStart(2, '0'), ...(kpi?.value ? { value: kpi.value } : {}), ...(kpi?.delta ? { delta: kpi.delta } : {}), title: t, ...(d ? { text: d } : {}), status: idx === 0 ? 'accent' : 'positive' } })
      delete slide.bullets; upgrades.push({ slide: i + 1, action: 'promote-layout', from: 'bullets', to: `mockup[${slide.variant}]`, reason: 'product/UI showcase cues' }); continue
    }

    if (bullets.length >= 2 && bullets.length <= 4) {
      const kpis = bullets.map((b, idx) => parseKpiBullet(b, idx)).filter(Boolean)
      if (kpis.length === bullets.length && bullets.reduce((acc, b) => acc + stripInlineMarkdown(b).length, 0) / bullets.length <= 56) {
        slide.layout = 'kpi'
        const prev = working[i - 1]
        slide.variant = prev?.layout === 'kpi' && prev.variant === 'spotlight' ? 'frameless' : 'spotlight'
        slide.items = kpis; delete slide.bullets
        upgrades.push({ slide: i + 1, action: 'promote-layout', from: 'bullets', to: `kpi[${slide.variant}]`, reason: `${kpis.length} quantified KPI bullets` }); continue
      }
    }
  }

  // PASS 1.5: 标杆叙事弧线重排
  let resequenced = false
  if (options.alignOrder === true && working.length >= 4) {
    const seq = resequenceSlidesToExemplar(working, exemplar)
    if (seq.orderChanged) { working = seq.slides; resequenced = true; upgrades.push({ slide: 1, action: 'resequence-exemplar', from: 'raw-order', to: exemplar?.id || 'narrative-arc', reason: `re-aligned ${seq.movedCount} slides to exemplar narrative cadence` }) }
  }

  // PASS 2: Exemplar 语义槽位亲和投影（安全过滤 null/畸形槽位，防 B9/CAUGHT_BUG #6）
  if (exemplar && Array.isArray(exemplar.slots) && exemplar.slots.length > 0) {
    const exSlots = exemplar.slots.filter((s) => s && typeof s === 'object')
    const coverSlot = exSlots.find((s) => s.layout === 'cover'), closingSlot = exSlots.find((s) => s.layout === 'closing')
    const kpiSlot = exSlots.find((s) => s.layout === 'kpi'), tableSlot = exSlots.find((s) => s.layout === 'table' && s.tableStyle)
    const proseFallbacks = [
      ...exSlots.filter((s) => ['cards', 'comparison', 'process', 'callout'].includes(s.layout)).map((s) => ({ layout: s.layout, variant: s.variant || '' })),
      { layout: 'cards', variant: 'bento-hero' }, { layout: 'comparison', variant: 'issue-action' },
      { layout: 'cards', variant: 'frameless' }, { layout: 'process', variant: 'steps' }, { layout: 'callout', variant: 'takeaways' },
    ]
    let fallbackCursor = 0, prevVisualSig = ''
    working.forEach((slide, idx) => {
      if (!slide || typeof slide !== 'object') return
      if (slide.layout === 'cover' && coverSlot) {
        if (!slide.variant && coverSlot.variant) { slide.variant = coverSlot.variant; upgrades.push({ slide: idx + 1, action: 'exemplar-cover', from: 'cover', to: `cover[${coverSlot.variant}]`, reason: `exemplar ${exemplar.id}` }) }
        if (!slide.coverPattern && coverSlot.coverPattern) slide.coverPattern = coverSlot.coverPattern
      } else if (slide.layout === 'cover' && !slide.variant && !slide.coverPattern && !slide.image) {
        slide.coverPattern = persona === 'editorial' ? 'editorial-arcs' : (persona === 'tech-pitch' ? 'waves' : 'dots')
      } else if (slide.layout === 'closing' && closingSlot?.variant && !slide.variant) slide.variant = closingSlot.variant
      else if (slide.layout === 'kpi' && kpiSlot?.variant && !slide.variant) slide.variant = kpiSlot.variant
      else if (slide.layout === 'table' && tableSlot?.tableStyle && !slide.tableStyle) slide.tableStyle = tableSlot.tableStyle
      else if (slide.layout === 'bullets' && Array.isArray(slide.bullets) && slide.bullets.length >= 2 && slide.bullets.length <= 6 && !slide.image && !slide.chart && !slideHas2dMathBullets(slide)) {
        const aligned = exSlots.length ? exSlots[Math.min(idx, exSlots.length - 1)] : null
        let pick = aligned && ['cards', 'comparison', 'process', 'callout'].includes(aligned.layout)
          ? { layout: aligned.layout, variant: aligned.variant || '' }
          : { ...proseFallbacks[fallbackCursor++ % proseFallbacks.length] }
        if (pick.layout === 'cards' && pick.variant === 'bento-hero' && (slide.bullets.length < 2 || slide.bullets.length > 4)) pick = { layout: 'cards', variant: 'frameless' }
        if (`${pick.layout}:${pick.variant}` === prevVisualSig) {
          const alt = proseFallbacks.find((c) => `${c.layout}:${c.variant}` !== prevVisualSig && !(c.layout === 'cards' && c.variant === 'bento-hero' && (slide.bullets.length < 2 || slide.bullets.length > 4)))
          if (alt) pick = { ...alt }
        }
        slide.layout = pick.layout; if (pick.variant) slide.variant = pick.variant
        slide.items = bulletsToItems(slide.bullets, 0, true); delete slide.bullets
        upgrades.push({ slide: idx + 1, action: 'exemplar-slot', from: 'bullets', to: pick.variant ? `${pick.layout}[${pick.variant}]` : pick.layout, reason: `aligned to exemplar ${exemplar.id}` })
      }
      prevVisualSig = `${slide.layout || 'bullets'}:${slide.variant || ''}`
    })
  }

  // PASS 3: 反文字墙自动脱水、自动拆分与连续 bullets 破冰
  const finalSlides = []
  let bulletStreak = 0, diversityToggle = 0
  for (let i = 0; i < working.length; i += 1) {
    const slide = working[i]
    if (!slide || typeof slide !== 'object') { finalSlides.push(slide); continue }
    const lay = slide.layout || 'bullets'
    if (lay === 'bullets' && Array.isArray(slide.bullets) && slide.bullets.length > 0 && !slide.image && !slide.chart) {
      slide.bullets = slide.bullets.map(autoBoldBullet)
      if (allowSplit && slide.bullets.length > 6 && finalSlides.length < 100) {
        const mid = Math.ceil(slide.bullets.length / 2), partA = slide.bullets.slice(0, mid), partB = slide.bullets.slice(mid)
        if (slideHas2dMathBullets(slide)) {
          finalSlides.push({ ...slide, bullets: partA }, { ...slide, title: `${slide.title}${langEn ? ' (Cont.)' : '（续）'}`, bullets: partB })
          upgrades.push({ slide: i + 1, action: 'auto-split', from: `bullets(${slide.bullets.length})`, to: 'bullets+bullets', reason: 'split >6 bullet math slide while preserving native 2D OMML' }); bulletStreak = 0; continue
        }
        const slideA = { ...slide, layout: 'cards', variant: partA.length <= 4 ? 'bento-hero' : 'frameless', items: bulletsToItems(partA, 0) }
        const slideB = { ...slide, title: `${slide.title}${langEn ? ' (Cont.)' : '（续）'}`, layout: partB.length <= 4 ? 'callout' : 'cards', variant: partB.length <= 4 ? 'takeaways' : 'pillars', items: bulletsToItems(partB, mid) }
        delete slideA.bullets; delete slideB.bullets; finalSlides.push(slideA, slideB)
        upgrades.push({ slide: i + 1, action: 'auto-split', from: `bullets(${slide.bullets.length})`, to: `${slideA.layout}+${slideB.layout}`, reason: 'prevented >6 bullet text wall' }); bulletStreak = 0; continue
      }
      if (++bulletStreak >= 2 && slide.bullets.length >= 2 && slide.bullets.length <= 6 && !slideHas2dMathBullets(slide)) {
        const nl = diversityToggle++ % 2 === 0 ? 'cards' : 'callout', nv = nl === 'cards' ? (slide.bullets.length <= 4 ? 'bento-hero' : 'frameless') : 'takeaways'
        slide.layout = nl; slide.variant = nv; slide.items = bulletsToItems(slide.bullets, 0); delete slide.bullets; bulletStreak = 0
        upgrades.push({ slide: i + 1, action: 'break-bullet-streak', from: 'bullets', to: `${nl}[${nv}]`, reason: 'prevented consecutive bullet walls' })
      }
    } else if (!['section', 'agenda', 'cover'].includes(lay)) bulletStreak = 0
    finalSlides.push(slide)
  }

  // PASS 4: Action Title 救援 + Grounded Takeaway + Kicker + 空洞封底补全
  const genericKickers = finalSlides.filter((s) => GENERIC_KICKER_RE.test(String(s?.kicker ?? '').trim())).length
  const shouldRepairKickers = genericKickers >= 2 || (finalSlides.length >= 5 && finalSlides.filter((s) => !['cover', 'section', 'closing', 'agenda'].includes(s?.layout) && !s?.kicker).length >= 3)
  let contentOrd = 0
  for (let i = 0; i < finalSlides.length; i += 1) {
    const slide = finalSlides[i]
    if (!slide || typeof slide !== 'object') continue
    const lay = slide.layout || 'bullets', isFraming = ['cover', 'section', 'closing', 'agenda', 'quote'].includes(lay)
    if (!isFraming) {
      contentOrd += 1
      if (rescueTitles) { const r = synthesizeActionTitle(slide, langEn); if (r) { upgrades.push({ slide: i + 1, action: 'rescue-action-title', from: slide.title, to: r, reason: 'SLOP-01 weak topic label' }); slide.title = r } }
      const gtk = synthesizeGroundedTakeaway(slide, langEn)
      if (gtk) { slide.takeaway = gtk; upgrades.push({ slide: i + 1, action: 'synthesize-takeaway', from: '(empty)', to: gtk.slice(0, 48), reason: 'SLOP-10 grounded insight takeaway' }) }
      const curK = String(slide.kicker ?? '').trim()
      if (shouldRepairKickers && (!curK || GENERIC_KICKER_RE.test(curK))) { slide.kicker = synthesizeKicker(slide, contentOrd, langEn); upgrades.push({ slide: i + 1, action: 'repair-kicker', from: curK || '(empty)', to: slide.kicker, reason: 'SLOP-02 narrative breadcrumb' }) }
    }
    if (lay === 'closing' && BARE_CLOSING_RE.test(String(slide.title ?? '').trim())) {
      const coverTitle = String(finalSlides.find((s) => s?.layout === 'cover')?.title ?? '').trim(), subText = String(slide.subtitle ?? '').trim()
      const hasDetail = (Boolean(subText) && subText !== coverTitle && !GENERIC_CLOSING_SUBTITLE_RE.test(subText)) || (slide.bullets?.length > 0) || (slide.items?.length > 0)
      if (!hasDetail) {
        const origTitle = slide.title
        if (recap(finalSlides, slide, langEn)) {
          upgrades.push({ slide: i + 1, action: 'rescue-closing-cta', from: origTitle, to: `closing[${slide.variant}]`, reason: 'SLOP-09 bare thank-you slide' })
        }
      }
    }
  }

  return {
    slides: finalSlides,
    report: {
      applied: upgrades.length > 0 || Boolean(exemplar), exemplarId: exemplar?.id || null, resequenced, upgradeCount: upgrades.length,
      promotedCount: upgrades.filter((u) => u.action === 'promote-layout' || u.action === 'exemplar-slot').length,
      splitCount: upgrades.filter((u) => u.action === 'auto-split').length,
      brokenStreaks: upgrades.filter((u) => u.action === 'break-bullet-streak').length,
      rescuedTitles: upgrades.filter((u) => u.action === 'rescue-action-title').length, upgrades,
    },
  }
}
