// Shared geometry, media framing, and publication-grade chart compilers (SVG + OOXML + @office-kit/pptx).
import { resolveChromeStyle, relativeLuminance } from './deck-themes.mjs'
import { measureVisualWidth } from './deck-utils.mjs'
import {
  getChromeConfig,
  computeBadgePillWidth,
  roundRectAdj,
  formatSourceLine,
  formatGovKicker,
  renderStandardHeaderPptx,
  renderSlideChromePptx,
  createOoxmlCtx,
  boxToEmu,
  EMU_PER_IN,
} from './deck-chrome.mjs'
import { resolveActiveTaste } from './deck-taste.mjs'
import { renderImageBriefPlaceholderPptx, renderImageBriefPlaceholderHtml } from './deck-infographics.mjs'
import { resolveTemplateMasterForSlide, mapBoxToSafeZone, computeSafeZoneTransform } from './deck-template-master.mjs'

export const MEDIA_LAYOUTS = new Set(['image', 'image-left', 'image-right', 'chart', 'chart-split'])
export const CHART_KINDS = Object.freeze([
  'column', 'bar', 'stacked-column', 'stacked-bar', 'percent-column', 'percent-bar',
  'line', 'area', 'pie', 'doughnut', 'scatter', 'combo', 'waterfall',
])
export const CANVAS = { w: 13.3333333333, h: 7.5 }
export const LOGO_BOX = { x: 11.55, y: 0.18, w: 0.95, h: 0.42 }
export const FOOTER_BOX = { x: 0.65, y: 6.98, w: 9.2, h: 0.28 }

const FOCAL_POINTS = new Set(['center', 'top', 'bottom', 'left', 'right'])
const FOCAL_POS_MAP = { top: 'center top', bottom: 'center bottom', left: 'left center', right: 'right center' }
const esc = (v) => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const position = (b) => `left:${(b.x / CANVAS.w * 100).toFixed(4)}%;top:${(b.y / CANVAS.h * 100).toFixed(4)}%;width:${(b.w / CANVAS.w * 100).toFixed(4)}%;height:${(b.h / CANVAS.h * 100).toFixed(4)}%`
const focalPosCss = (fp) => (fp && FOCAL_POS_MAP[fp] ? `;object-position:${FOCAL_POS_MAP[fp]}` : '')

function hasChartAnnotationStrip(slide, manifest = {}) {
  const c = slide?.chart
  if (!c || c.kind === 'waterfall' || (slide.layout !== 'chart' && slide.layout !== 'chart-split')) return false
  if ((c.referenceLine && Number.isFinite(c.referenceLine.value)) || c.callout?.label) return true
  if ((c.showGrowthCallout || resolveActiveTaste(manifest, slide).chartGrowthCallout) && ['column', 'bar', 'line', 'area', 'combo'].includes(c.kind)) {
    const vals = c.series?.[0]?.values || []
    if (vals.length >= 2 && Math.abs(vals[0]) > 1e-9) return true
  }
  return false
}

export function mediaBoxes(layout, variantInput, slide = {}, manifest = {}) {
  const variant = String(variantInput ?? slide?.variant ?? '').trim().toLowerCase()
  const hasTakeaway = Boolean(slide?.takeaway && String(slide.takeaway).trim())
  const hasCaption = Boolean((slide?.image?.caption && String(slide.image.caption).trim()) || (slide?.chart?.caption && String(slide.chart.caption).trim()))
  const annotReserve = hasChartAnnotationStrip(slide, manifest) ? 0.36 : 0
  const bottomLimit = hasTakeaway ? (hasCaption ? 5.80 : 6.04) : 6.42
  const bodyTop = 1.68, bodyH = +(bottomLimit - bodyTop).toFixed(3)
  const title = { x: 0.65, y: 0.52, w: 12.03, h: 0.88 }
  const kicker = { x: 0.65, y: 0.28, w: 10.5, h: 0.24 }
  const takeaway = { x: 0.62, y: 6.26, w: 12.09, h: 0.54 }
  const capY = hasTakeaway ? 5.86 : 6.46

  if (layout === 'image' && variant === 'full-bleed') {
    return {
      kicker, title: { x: 0.65, y: hasTakeaway ? 4.95 : 5.35, w: 10.6, h: 1.02 },
      image: { x: 0, y: 0, w: CANVAS.w, h: CANVAS.h }, body: null,
      chart: { x: 0.65, y: bodyTop, w: 12.03, h: bodyH }, caption: { x: 0.65, y: hasTakeaway ? 5.98 : 6.52, w: 10.6, h: 0.26 }, takeaway,
    }
  }
  if ((layout === 'image-left' || layout === 'image-right') && variant === 'split-bleed') {
    const imgLeft = layout === 'image-left', colX = imgLeft ? 6.85 : 0.65
    return {
      kicker: { x: colX, y: 0.44, w: 5.8, h: 0.26 }, title: { x: colX, y: 0.76, w: 5.8, h: 1.05 },
      image: imgLeft ? { x: 0, y: 0, w: 6.25, h: CANVAS.h } : { x: 7.08, y: 0, w: 6.253, h: CANVAS.h },
      body: { x: colX, y: 2.02, w: 5.8, h: hasTakeaway ? (hasCaption ? 3.62 : 3.98) : 4.42 },
      chart: { x: 0.65, y: bodyTop, w: 12.03, h: bodyH }, caption: { x: colX, y: hasTakeaway ? 5.76 : 6.52, w: 5.8, h: 0.28 },
      takeaway: { x: colX, y: 6.14, w: 5.8, h: 0.54 },
    }
  }
  if (layout === 'chart-split') {
    const chartRight = variant === 'chart-right'
    const chartBox = { x: chartRight ? 5.32 : 0.65, y: +(bodyTop + annotReserve).toFixed(3), w: 7.36, h: +(bodyH - annotReserve).toFixed(3) }
    return {
      kicker, title, image: chartBox, body: { x: chartRight ? 0.65 : 8.33, y: bodyTop, w: 4.35, h: bodyH },
      chart: chartBox, caption: { x: chartBox.x, y: capY, w: chartBox.w, h: 0.30 }, takeaway,
    }
  }

  const left = { x: 0.65, y: bodyTop, w: 5.76, h: bodyH }, right = { x: 6.92, y: bodyTop, w: 5.76, h: bodyH }, full = { x: 0.65, y: bodyTop, w: 12.03, h: bodyH }
  const imageTarget = layout === 'image-left' ? left : layout === 'image-right' ? right : full
  const gCount = Array.isArray(slide?.images) && slide.images.length > 1 ? Math.min(4, slide.images.length) : 0
  const gallery = gCount > 1
    ? Array.from({ length: gCount }, (_, idx) => {
        const gap = 0.24, cellW = (full.w - gap * (gCount - 1)) / gCount
        return { x: +(full.x + idx * (cellW + gap)).toFixed(4), y: full.y, w: +cellW.toFixed(4), h: +(bodyH - 0.25).toFixed(4) }
      })
    : null
  return {
    kicker, title, image: { ...imageTarget, h: +(bodyH - 0.14).toFixed(3) }, gallery,
    body: layout === 'image-left' ? right : layout === 'image-right' ? left : null,
    chart: { ...full, y: +(full.y + annotReserve).toFixed(3), h: +(bodyH - 0.12 - annotReserve).toFixed(3) },
    caption: { x: imageTarget.x, y: capY, w: imageTarget.w, h: 0.30 }, takeaway,
  }
}

function numeric(value, page) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) {
    throw new Error(`dsh-ppt：第 ${page} 页图表有非数值数据：${String(value).slice(0, 40)}`)
  }
  const result = Number(value)
  if (!Number.isFinite(result)) throw new Error(`dsh-ppt：第 ${page} 页图表数值必须有限`)
  return result
}

function normalizeHighlight(hl, n) {
  if (hl === 'max' || hl === 'last' || hl === 'min') return hl
  if (typeof hl === 'number') return Number.isInteger(hl) && hl >= 0 && hl < n ? hl : undefined
  if (Array.isArray(hl)) {
    const valid = hl.filter((x) => Number.isInteger(x) && x >= 0 && x < n)
    return valid.length ? [...new Set(valid)] : undefined
  }
  return undefined
}

function resolveHighlightSet(vals, hl) {
  if (hl === undefined || hl === null || hl === 'none') return null
  if (typeof hl === 'number') return new Set([hl])
  if (Array.isArray(hl)) return new Set(hl)
  if (hl === 'last') return new Set([vals.length - 1])
  if (hl === 'max' || hl === 'min') {
    let best = 0
    for (let i = 1; i < vals.length; i++) if (hl === 'max' ? vals[i] > vals[best] : vals[i] < vals[best]) best = i
    return new Set([best])
  }
  return null
}

export function normalizeChart(input, page = 1) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error(`dsh-ppt：第 ${page} 页缺少 chart 对象`)
  let kind = String(input.kind ?? 'column').trim().toLowerCase()
  if (kind === 'percent-stacked') kind = 'percent-column'
  if (kind === 'donut') kind = 'doughnut'
  if (!CHART_KINDS.includes(kind)) throw new Error(`dsh-ppt：第 ${page} 页未知图表类型 ${kind}`)

  let categories = input.categories, series = input.series
  if (input.rows !== undefined) {
    const rows = input.rows
    if (!Array.isArray(rows) || rows.length < 2 || !Array.isArray(rows[0]) || rows[0].length < 2 || rows.some((r) => !Array.isArray(r) || r.length !== rows[0].length)) {
      throw new Error(`dsh-ppt：第 ${page} 页图表 rows 需包含表头、类别和数值列，各行列数一致`)
    }
    categories = rows.slice(1).map((r) => r[0])
    series = rows[0].slice(1).map((name, col) => ({ name, values: rows.slice(1).map((r) => r[col + 1]) }))
  }
  if (kind === 'scatter' && (!Array.isArray(categories) || !categories.length) && Array.isArray(series) && series[0]?.values?.length) {
    categories = series[0].values.map((_, idx) => String(series[0].xValues?.[idx] ?? idx + 1))
  }
  if (!Array.isArray(categories) || categories.length < 1 || categories.length > 24 || categories.some((c) => String(c ?? '').trim() === '')) {
    throw new Error(`dsh-ppt：第 ${page} 页图表需 1–24 个非空类别`)
  }
  if (!Array.isArray(series) || series.length < 1 || series.length > 6) {
    throw new Error(`dsh-ppt：第 ${page} 页图表需 1–6 个数据系列`)
  }
  if (kind === 'column' && input.keepVertical !== true && categories.some((c) => measureVisualWidth(c, 0.55) > 9.5)) kind = 'bar'

  const clean = series.map((s, i) => {
    if (!s || !Array.isArray(s.values) || s.values.length !== categories.length) {
      throw new Error(`dsh-ppt：第 ${page} 页图表第 ${i + 1} 个系列与类别数量不一致`)
    }
    const item = { name: String(s.name ?? `系列 ${i + 1}`).trim() || `系列 ${i + 1}`, values: s.values.map((v) => numeric(v, page)) }
    if (kind === 'scatter') {
      item.xValues = Array.isArray(s.xValues) && s.xValues.length === categories.length
        ? s.xValues.map((v) => numeric(v, page))
        : categories.map((cat, idx) => { const n = Number(String(cat).trim()); return Number.isFinite(n) ? n : idx + 1 })
    }
    if (kind === 'combo') {
      item.chartKind = s.chartKind && ['column', 'line', 'area', 'bar'].includes(s.chartKind) ? s.chartKind : (i === 0 ? 'column' : 'line')
      if (s.secondaryAxis === true && i > 0) item.secondaryAxis = true
    }
    return item
  })

  if ((kind === 'pie' || kind === 'doughnut') && (clean.length !== 1 || categories.length > 12 || clean[0].values.some((v) => v < 0) || clean[0].values.reduce((a, b) => a + b, 0) <= 0)) {
    throw new Error(`dsh-ppt：第 ${page} 页饼图只支持一个系列、最多 12 个类别，数值需非负且总和大于零`)
  }
  if (kind === 'waterfall' && clean.length !== 1) throw new Error(`dsh-ppt：第 ${page} 页瀑布图只支持单个数据系列`)

  const highlight = normalizeHighlight(input.highlight, categories.length)
  const totalIndices = Array.isArray(input.totalIndices) ? input.totalIndices.filter((n) => Number.isInteger(n) && n >= 0 && n < categories.length) : undefined
  const rawRef = input.referenceLine && typeof input.referenceLine === 'object' ? input.referenceLine : null
  const refVal = rawRef ? Number(rawRef.value) : NaN
  const referenceLine = Number.isFinite(refVal)
    ? { value: refVal, ...(rawRef.label ? { label: String(rawRef.label).trim() } : {}), ...(rawRef.color ? { color: String(rawRef.color).trim() } : {}) }
    : undefined
  const rawCallout = input.callout && typeof input.callout === 'object' ? input.callout : null
  const callout = rawCallout && String(rawCallout.label ?? '').trim()
    ? { label: String(rawCallout.label).trim(), ...(Number.isInteger(rawCallout.fromIndex) ? { fromIndex: rawCallout.fromIndex } : {}), ...(Number.isInteger(rawCallout.toIndex) ? { toIndex: rawCallout.toIndex } : {}) }
    : undefined

  return {
    kind, categories: categories.map((c) => String(c).trim()), series: clean,
    ...(highlight !== undefined ? { highlight } : {}),
    ...(typeof input.spotlight === 'boolean' ? { spotlight: input.spotlight } : {}),
    ...(typeof input.showGrowthCallout === 'boolean' ? { showGrowthCallout: input.showGrowthCallout } : {}),
    ...(referenceLine ? { referenceLine } : {}), ...(callout ? { callout } : {}),
    ...(typeof input.showValues === 'boolean' ? { showValues: input.showValues } : {}),
    ...(typeof input.showLegend === 'boolean' ? { showLegend: input.showLegend } : {}),
    ...(totalIndices?.length ? { totalIndices } : {}),
    ...(input.unit ? { unit: String(input.unit).trim() } : {}),
    ...(input.caption ? { caption: String(input.caption).trim() } : {}),
    ...(input.source ? { source: String(input.source).trim() } : {}),
  }
}

function normalizeSingleImage(raw, fallbackAlt, page, defaultFit = 'contain') {
  const image = typeof raw === 'string' ? { src: raw } : raw
  if (!image || typeof image !== 'object' || (!image.src && !image.assetId)) throw new Error(`dsh-ppt：第 ${page} 页缺少 image.src`)
  const fit = image.fit ?? defaultFit
  if (!['contain', 'cover'].includes(fit)) throw new Error(`dsh-ppt：第 ${page} 页 image.fit 仅支持 contain / cover`)
  const rawFocal = image.focalPoint !== undefined ? String(image.focalPoint).trim().toLowerCase() : ''
  if (rawFocal && !FOCAL_POINTS.has(rawFocal)) throw new Error(`dsh-ppt：第 ${page} 页 image.focalPoint 仅支持 center / top / bottom / left / right`)
  return {
    ...(image.src ? { src: String(image.src) } : {}), ...(image.assetId ? { assetId: String(image.assetId) } : {}),
    alt: String(image.alt ?? fallbackAlt ?? ''), fit,
    ...(rawFocal ? { focalPoint: rawFocal } : {}), ...(image.caption ? { caption: String(image.caption) } : {}),
  }
}

function normalizeItemsAlias(source) {
  const rawList = source.items ?? source.cards ?? source.metrics ?? source.steps ?? source.columns ?? source.quadrants
  if (!Array.isArray(rawList) || !rawList.length) return undefined
  return rawList.filter((it) => it && typeof it === 'object').slice(0, 8).map((it) => ({
    ...(it.tag || it.badge ? { tag: String(it.tag ?? it.badge).trim() } : {}),
    ...(it.title ? { title: String(it.title).trim() } : {}),
    ...(it.text || it.body ? { text: String(it.text ?? it.body).trim() } : {}),
    ...(it.value !== undefined && it.value !== null && String(it.value).trim() !== '' ? { value: String(it.value).trim() } : {}),
    ...(it.unit ? { unit: String(it.unit).trim() } : {}),
    ...(it.delta ? { delta: String(it.delta).trim() } : {}),
    ...(it.status || it.tone ? { status: String(it.status ?? it.tone).trim() } : {}),
    ...(Array.isArray(it.bullets) ? { bullets: it.bullets.map((b) => String(b).trim()).filter(Boolean) } : {}),
  }))
}

export function normalizeMediaSlide(source, normalized, index) {
  if (!MEDIA_LAYOUTS.has(normalized.layout)) return normalized
  const page = index + 1
  const variant = source.variant ? String(source.variant).trim() : undefined
  const takeaway = source.takeaway ? String(source.takeaway).trim() : undefined
  const slideSource = source.source ? String(source.source).trim() : undefined
  const items = normalized.items ?? normalizeItemsAlias(source)
  const extras = { ...(variant ? { variant } : {}), ...(takeaway ? { takeaway } : {}), ...(slideSource ? { source: slideSource } : {}), ...(items ? { items } : {}) }
  if (normalized.layout === 'chart' || normalized.layout === 'chart-split') {
    const chartInput = source.layout === 'waterfall' && source.chart ? { ...source.chart, kind: 'waterfall' } : source.chart
    return { ...normalized, ...extras, chart: normalizeChart(chartInput, page) }
  }
  const defaultFit = variant === 'split-bleed' || variant === 'full-bleed' || variant === 'gallery' ? 'cover' : 'contain'
  if (Array.isArray(source.images) && source.images.length > 0) {
    const images = source.images.slice(0, 4).map((img) => normalizeSingleImage(img, normalized.title, page, defaultFit))
    return { ...normalized, ...extras, variant: variant || (images.length > 1 ? 'gallery' : undefined), image: source.image ? normalizeSingleImage(source.image, normalized.title, page, defaultFit) : images[0], images }
  }
  if (!source.image && normalized.imageBrief) return { ...normalized, ...extras }
  return { ...normalized, ...extras, image: normalizeSingleImage(source.image, normalized.title, page, defaultFit) }
}

export function chartColors(theme) {
  if (Array.isArray(theme?.tokens?.chartSeries) && theme.tokens.chartSeries.length >= 6) return [...theme.tokens.chartSeries]
  return [theme?.palette?.accent || '#0057B8', theme?.palette?.accent2 || '#0E7490', '#0D7A4E', '#4F46E5', '#D97706', '#64748B']
}

function niceAxisScale(rawMin, rawMax, targetIntervals = 4) {
  const lo = rawMin < 0 ? rawMin * 1.08 : 0, hi = rawMax > 0 ? rawMax * 1.08 : (lo === 0 ? 1 : 0)
  const pick = (span) => {
    const rs = span / targetIntervals, mag = 10 ** Math.floor(Math.log10(Math.max(1e-9, rs))), res = rs / mag
    return ([1, 2, 2.5, 4, 5, 10].find((m) => m >= res - 1e-9) ?? 10) * mag
  }
  let step = pick(hi - lo || 1), min = lo < 0 ? Math.floor(lo / step) * step : 0, max = hi > 0 ? Math.ceil(hi / step) * step : 0
  if (max === min) max = min + step
  if (Math.round((max - min) / step) > 5) { step = pick((max - min) * 1.15); min = lo < 0 ? Math.floor(lo / step) * step : 0; max = hi > 0 ? Math.ceil(hi / step) * step : 0 }
  const count = Math.max(1, Math.round((max - min) / step))
  const tickValues = Array.from({ length: count + 1 }, (_, i) => { const v = min + i * step; return Math.abs(v) < 1e-12 ? 0 : Number(v.toFixed(8)) })
  return { min, max, span: max - min || 1, step, tickValues }
}

/**
 * Pure-math waterfall geometry solver shared between SVG and native OOXML shapes.
 * CE-06 hardened: dense bars never exceed slot width or overlap, and zero-height bars clamp strictly inside [top, bottom].
 */
export function computeWaterfallGeometry(chart, bounds = { left: 86, right: 1088, top: 34, bottom: 342 }) {
  const values = chart.series[0]?.values ?? [], categories = chart.categories ?? [], n = categories.length
  const explicitTotals = new Set(Array.isArray(chart.totalIndices) ? chart.totalIndices : [])
  if (explicitTotals.size === 0 && n >= 1) {
    explicitTotals.add(0)
    if (n >= 3) {
      const priorSum = values.slice(0, -1).reduce((a, b) => a + b, 0)
      if (Math.abs(priorSum) > 1e-9 && Math.abs(values[n - 1] - priorSum) <= Math.max(1e-6, Math.abs(priorSum) * 1e-4)) explicitTotals.add(n - 1)
    }
  }
  let running = 0
  const bars = values.map((val, idx) => {
    const isTotal = explicitTotals.has(idx), start = isTotal ? 0 : running, end = isTotal ? val : running + val
    running = end
    return { index: idx, category: categories[idx], value: val, start, end, isTotal, role: isTotal ? 'total' : val >= 0 ? 'positive' : 'negative' }
  })
  const allPoints = [0, ...bars.flatMap((b) => [b.start, b.end])]
  const { min, max, span, tickValues } = niceAxisScale(Math.min(...allPoints), Math.max(...allPoints), 4)
  const { left, right, top, bottom } = bounds
  const plotH = Math.max(0, bottom - top), minBarH = Math.min(2, plotH)
  const yOf = (v) => bottom - ((v - min) / span) * plotH
  const groupW = (right - left) / Math.max(1, n)
  const barW = Math.min(groupW * 0.82, Math.max(8, groupW * 0.58))

  const positioned = bars.map((b, idx) => {
    const x = left + idx * groupW + (groupW - barW) / 2
    const yTop = yOf(Math.max(b.start, b.end)), yBottom = yOf(Math.min(b.start, b.end))
    const h = Math.min(plotH, Math.max(minBarH, yBottom - yTop))
    const y = Math.max(top, Math.min(bottom - h, yTop))
    const formatted = (!b.isTotal && b.value > 0 ? '+' : '') + Number(b.value.toPrecision(6)).toLocaleString('en-US')
    return { ...b, x, w: barW, y, h, yEnd: yOf(b.end), label: formatted }
  })
  const connectors = positioned.slice(0, -1).map((b, i) => ({ x1: b.x + b.w, y1: b.yEnd, x2: positioned[i + 1].x, y2: b.yEnd }))
  const ticks = tickValues.map((v) => ({ value: v, y: yOf(v), label: Number(v.toFixed(6)).toLocaleString('en-US') }))
  return { min, max, span, zeroY: yOf(0), bars: positioned, connectors, ticks, bounds }
}

/**
 * Self-contained SVG chart renderer (safe to serialize via .toString() in deck-data-view.mjs — only references esc & chartColors).
 */
export function renderChartSvg(chart, theme) {
  const colors = chartColors(theme), tokens = theme?.tokens || {}
  const bg = tokens.canvas || theme?.palette?.bg || '#FFFFFF', fg = tokens.inkPrimary || theme?.palette?.fg || '#0F172A'
  const muted = tokens.inkMuted || theme?.palette?.muted || '#64748B'
  const gridColor = tokens.hairline || (theme?.dark ? '#263554' : '#D5DFEC'), axisColor = tokens.inkSecondary || muted
  const focalColor = tokens.chartFocal || colors[0], neutralColor = tokens.chartNeutral || (theme?.dark ? '#2B354D' : '#CBD5E1')
  const posColor = tokens.positive || (theme?.dark ? '#34D399' : '#0D7A4E'), negColor = tokens.negative || (theme?.dark ? '#F87171' : '#C81E1E')
  const width = 1120, height = 430, n = chart.categories.length
  const fmtNum = (v) => Number(Math.abs(v) < 1e-12 ? 0 : Number(Number(v).toPrecision(5))).toLocaleString('en-US')
  const niceBounds = (rMin, rMax) => {
    const lo = rMin < 0 ? rMin * 1.08 : 0, hi = rMax > 0 ? rMax * 1.08 : (lo === 0 ? 1 : 0)
    const pick = (sp) => { const rs = sp / 4, m = 10 ** Math.floor(Math.log10(Math.max(1e-9, rs))), r = rs / m; return ([1, 2, 2.5, 4, 5, 10].find((k) => k >= r - 1e-9) ?? 10) * m }
    let st = pick(hi - lo || 1), mn = lo < 0 ? Math.floor(lo / st) * st : 0, mx = hi > 0 ? Math.ceil(hi / st) * st : 0
    if (mx === mn) mx = mn + st
    if (Math.round((mx - mn) / st) > 5) { st = pick((mx - mn) * 1.15); mn = lo < 0 ? Math.floor(lo / st) * st : 0; mx = hi > 0 ? Math.ceil(hi / st) * st : 0 }
    const cnt = Math.max(1, Math.round((mx - mn) / st))
    return { min: mn, max: mx, span: mx - mn || 1, ticks: Array.from({ length: cnt + 1 }, (_, i) => Number((mn + i * st).toFixed(8))) }
  }
  const rect = (x, y, w, h, color, rx = 3) => `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0, w).toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" rx="${rx}" fill="${color}"/>`
  const text = (x, y, content, anchor = 'start', color = fg, size = 16, weight = 400) => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" fill="${color}" font-size="${size}" font-weight="${weight}">${esc(content)}</text>`
  const line = (x1, y1, x2, y2, color = gridColor, sw = 1, dash = '') => `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
  const resolveHl = (vals, hl) => {
    if (hl === undefined || hl === null || hl === 'none') return null
    if (typeof hl === 'number') return new Set([hl])
    if (Array.isArray(hl)) return new Set(hl)
    if (hl === 'last') return new Set([vals.length - 1])
    if (hl === 'max' || hl === 'min') { let b = 0; for (let i = 1; i < vals.length; i++) if (hl === 'max' ? vals[i] > vals[b] : vals[i] < vals[b]) b = i; return new Set([b]) }
    return null
  }

  let shapes = ''
  const kind = chart.kind || 'column'
  const showLegend = chart.showLegend === true || (chart.showLegend !== false && chart.series.length > 1 && !['pie', 'doughnut', 'waterfall'].includes(kind))
  const showDirectValues = chart.showValues === true || (chart.showValues !== false && n <= 8)

  if (kind === 'pie' || kind === 'doughnut') {
    const values = chart.series[0].values, sum = values.reduce((a, b) => a + b, 0)
    const cx = 330, cy = 212, r = 164, useDonut = kind === 'doughnut', innerR = useDonut ? r * 0.62 : (chart.holeSizePct ? r * (chart.holeSizePct / 100) : r * 0.56)
    let angle = -Math.PI / 2
    values.forEach((value, i) => {
      const col = colors[i % colors.length], sweep = (value / sum) * Math.PI * 2, next = angle + sweep
      if (value === sum) { shapes += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}"/>` + (useDonut ? `<circle cx="${cx}" cy="${cy}" r="${innerR}" fill="${bg}"/>` : '') }
      else if (value > 0) {
        const lg = sweep > Math.PI ? 1 : 0, x1 = cx + Math.cos(angle) * r, y1 = cy + Math.sin(angle) * r, x2 = cx + Math.cos(next) * r, y2 = cy + Math.sin(next) * r
        shapes += useDonut
          ? `<path d="M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${lg} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${(cx + Math.cos(next) * innerR).toFixed(2)} ${(cy + Math.sin(next) * innerR).toFixed(2)} A ${innerR} ${innerR} 0 ${lg} 0 ${(cx + Math.cos(angle) * innerR).toFixed(2)} ${(cy + Math.sin(angle) * innerR).toFixed(2)} Z" fill="${col}" stroke="${bg}" stroke-width="2"/>`
          : `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${lg} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${col}" stroke="${bg}" stroke-width="2"/>`
      }
      angle = next
      const rowY = 58 + i * 31
      shapes += rect(590, rowY - 13, 14, 14, col, 3) + text(616, rowY, chart.categories[i], 'start', fg, 16, i === 0 ? 600 : 400) + text(1080, rowY, `${fmtNum(value)} (${(value / sum * 100).toFixed(1)}%)`, 'end', muted, 15, 600)
    })
    if (useDonut) shapes += text(cx, cy - 4, fmtNum(sum), 'middle', fg, 28, 700) + text(cx, cy + 22, chart.unit || chart.series[0].name, 'middle', muted, 14, 500)
  } else if (kind === 'waterfall') {
    const vals = chart.series[0].values, explicit = new Set(Array.isArray(chart.totalIndices) ? chart.totalIndices : [])
    if (explicit.size === 0 && n >= 1) {
      explicit.add(0)
      if (n >= 3) { const prior = vals.slice(0, -1).reduce((a, b) => a + b, 0); if (Math.abs(prior) > 1e-9 && Math.abs(vals[n - 1] - prior) <= Math.max(1e-6, Math.abs(prior) * 1e-4)) explicit.add(n - 1) }
    }
    let running = 0
    const rawBars = vals.map((v, idx) => { const isTotal = explicit.has(idx), s = isTotal ? 0 : running, e = isTotal ? v : running + v; running = e; return { value: v, start: s, end: e, isTotal } })
    const pts = [0, ...rawBars.flatMap((b) => [b.start, b.end])], { min, span, ticks: wfTicks } = niceBounds(Math.min(...pts), Math.max(...pts))
    const left = 88, right = 1088, top = 32, bottom = 348, plotH = bottom - top, y = (v) => bottom - ((v - min) / span) * plotH
    for (const tv of wfTicks) shapes += line(left, y(tv), right, y(tv), gridColor, 1) + text(left - 12, y(tv) + 5, fmtNum(tv), 'end', muted, 14)
    const gw = (right - left) / Math.max(1, n), bw = Math.min(gw * 0.82, Math.max(10, gw * 0.56))
    const coords = rawBars.map((b, idx) => {
      const bx = left + idx * gw + (gw - bw) / 2, yt = y(Math.max(b.start, b.end)), yb = y(Math.min(b.start, b.end))
      const barH = Math.min(plotH, Math.max(2, yb - yt)), by = Math.max(top, Math.min(bottom - barH, yt))
      const col = b.isTotal ? focalColor : b.value >= 0 ? posColor : negColor
      shapes += rect(bx, by, bw, barH, col, 4)
      const isNeg = !(b.value >= 0 || b.isTotal)
      let ly = isNeg ? by + barH + 18 : by - 8, lCol = b.isTotal ? fg : col
      if (isNeg && ly > bottom - 4) { if (barH >= 24) { ly = by + barH / 2 + 5; lCol = '#FFFFFF' } else ly = by - 8 }
      shapes += text(bx + bw / 2, ly, (!b.isTotal && b.value > 0 ? '+' : '') + fmtNum(b.value), 'middle', lCol, 14, 700) + text(bx + bw / 2, bottom + 28, chart.categories[idx], 'middle', fg, 15)
      return { x: bx, w: bw, yEnd: y(b.end) }
    })
    for (let i = 0; i < coords.length - 1; i++) shapes += line(coords[i].x + coords[i].w, coords[i].yEnd, coords[i + 1].x, coords[i].yEnd, muted, 1.2, '4 3')
    shapes += line(left, y(0), right, y(0), axisColor, 1.5)
  } else if (kind === 'scatter') {
    const left = 88, right = 1088, top = showLegend ? 46 : 24, bottom = 346
    const allX = chart.series.flatMap((s) => s.xValues ?? s.values.map((_, i) => i + 1)), allY = chart.series.flatMap((s) => s.values)
    const minX = Math.min(...allX), spanX = Math.max(...allX) - minX || 1, minY = Math.min(0, ...allY), spanY = Math.max(...allY) - minY || 1
    const sx = (v) => left + ((v - minX) / spanX) * (right - left), sy = (v) => bottom - ((v - minY) / spanY) * (bottom - top)
    for (let t = 0; t <= 4; t++) {
      const vy = minY + (spanY * t) / 4, vx = minX + (spanX * t) / 4
      shapes += line(left, sy(vy), right, sy(vy), gridColor, 1) + text(left - 12, sy(vy) + 5, fmtNum(vy), 'end', muted, 14)
      shapes += line(sx(vx), top, sx(vx), bottom, gridColor, 0.75, '3 3') + text(sx(vx), bottom + 26, fmtNum(vx), 'middle', muted, 14)
    }
    shapes += line(left, bottom, right, bottom, axisColor, 1.4) + line(left, top, left, bottom, axisColor, 1.4)
    chart.series.forEach((s, si) => {
      const col = colors[si % colors.length], xs = s.xValues ?? s.values.map((_, i) => i + 1)
      s.values.forEach((vy, i) => {
        const px = sx(xs[i]), py = sy(vy)
        shapes += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="6.5" fill="${col}" fill-opacity="0.86" stroke="${bg}" stroke-width="1.5"/>`
        if (showDirectValues && chart.series.length === 1) shapes += text(px, py - 11, chart.categories[i] || fmtNum(vy), 'middle', muted, 13)
      })
    })
  } else {
    const isHoriz = kind === 'bar' || kind === 'stacked-bar' || kind === 'percent-bar'
    const isStacked = kind === 'stacked-column' || kind === 'stacked-bar', isPercent = kind === 'percent-column' || kind === 'percent-bar'
    const left = isHoriz ? 186 : 86, right = kind === 'combo' && chart.series.some((s) => s.secondaryAxis) ? 1028 : 1088, top = showLegend ? 50 : 28, bottom = 348
    const nb = isPercent ? { min: 0, max: 100, ticks: [0, 25, 50, 75, 100] }
      : isStacked ? niceBounds(Math.min(0, ...chart.categories.map((_, i) => chart.series.reduce((a, s) => a + Math.min(0, s.values[i]), 0))), Math.max(0, ...chart.categories.map((_, i) => chart.series.reduce((a, s) => a + Math.max(0, s.values[i]), 0))))
      : (() => { const ps = kind === 'combo' ? chart.series.filter((s) => !s.secondaryAxis) : chart.series, vs = (ps.length ? ps : chart.series).flatMap((s) => s.values); return niceBounds(Math.min(0, ...vs), Math.max(0, ...vs)) })()
    const { min, max, ticks } = nb, span = max - min || 1
    const y = (v) => bottom - ((v - min) / span) * (bottom - top), x = (v) => left + ((v - min) / span) * (right - left)
    for (const v of ticks) {
      const lbl = isPercent ? `${Math.round(v)}%` : fmtNum(v)
      shapes += isHoriz ? line(x(v), top, x(v), bottom, gridColor, 1) + text(x(v), bottom + 26, lbl, 'middle', muted, 14) : line(left, y(v), right, y(v), gridColor, 1) + text(left - 12, y(v) + 5, lbl, 'end', muted, 14)
    }
    chart.categories.forEach((cat, i) => {
      shapes += isHoriz ? text(left - 14, top + (i + 0.5) * (bottom - top) / n + 5, cat, 'end', fg, 15) : text(left + (i + 0.5) * (right - left) / n, bottom + 28, cat, 'middle', fg, 15)
    })
    const effHl = chart.highlight !== undefined ? chart.highlight : (chart.spotlight === true ? 'max' : undefined)
    const singleHl = chart.series.length === 1 && (kind === 'column' || kind === 'bar') ? resolveHl(chart.series[0].values, effHl) : null

    if (isStacked || isPercent) {
      chart.categories.forEach((_, i) => {
        const totalAbs = chart.series.reduce((a, s) => a + Math.max(0, s.values[i]), 0) || 1
        let posRun = 0, negRun = 0
        chart.series.forEach((s, si) => {
          const v = isPercent ? (Math.max(0, s.values[i]) / totalAbs) * 100 : s.values[i], st = v >= 0 ? posRun : negRun, en = st + v
          if (v >= 0) posRun = en; else negRun = en
          const col = colors[si % colors.length]
          if (isHoriz) { const g = (bottom - top) / n, h = Math.max(4, g * 0.62); shapes += rect(Math.min(x(st), x(en)), top + i * g + (g - h) / 2, Math.abs(x(en) - x(st)), h, col, 2) }
          else { const g = (right - left) / n, w = Math.max(6, g * 0.58); shapes += rect(left + i * g + (g - w) / 2, Math.min(y(st), y(en)), w, Math.abs(y(en) - y(st)), col, 2) }
        })
      })
    } else {
      const barSeries = chart.series.filter((s, si) => kind === 'combo' ? ((s.chartKind || (si === 0 ? 'column' : 'line')) === 'column' || s.chartKind === 'bar') : (kind === 'column' || kind === 'bar'))
      const lineSeries = chart.series.filter((s, si) => kind === 'combo' ? ['line', 'area'].includes(s.chartKind || (si === 0 ? 'column' : 'line')) : (kind === 'line' || kind === 'area'))
      const secSeries = chart.series.filter((s) => s.secondaryAxis), secVals = secSeries.flatMap((s) => s.values)
      const secNb = (() => {
        if (!secVals.length) return { min: 0, max: 1, span: 1, ticks: [0, 0.25, 0.5, 0.75, 1] }
        const sMin = Math.min(...secVals), sMax = Math.max(...secVals), sRng = sMax - sMin
        if (kind === 'combo' && sMin > 0 && sRng > 0 && sMin >= sMax * 0.5) {
          const lo = Math.max(0, sMin - sRng * 1.15), hi = sMax + sRng * 0.35
          const raw = (hi - lo) / 4, pow = 10 ** Math.floor(Math.log10(raw || 1)), r = raw / pow
          const step = (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * pow
          const bMin = Math.floor(lo / step) * step, bMax = Math.ceil(hi / step) * step
          const cnt = Math.max(1, Math.round((bMax - bMin) / step))
          return { min: bMin, max: bMax, span: bMax - bMin || 1, ticks: Array.from({ length: cnt + 1 }, (_, k) => Number((bMin + k * step).toFixed(8))) }
        }
        return niceBounds(Math.min(0, sMin), Math.max(0, sMax))
      })()
      const ySec = (v) => bottom - ((v - secNb.min) / secNb.span) * (bottom - top)
      if (secSeries.length) for (const sv of secNb.ticks) shapes += text(right + 10, ySec(sv) + 5, fmtNum(sv), 'start', colors[chart.series.indexOf(secSeries[0]) % colors.length], 13)

      const comboPointPlan = (kind === 'combo' && barSeries.length && lineSeries.length) ? chart.categories.map((_, i) => {
        const bv = barSeries[0].values[i] ?? 0, lv = lineSeries[0].values[i] ?? 0
        const bf = (bv - min) / span, lScale = lineSeries[0].secondaryAxis ? secNb : { min, span }
        const lf = (lv - lScale.min) / (lScale.span || 1)
        const bY = (p) => (p === 'inEnd' ? bf - 0.065 : p === 'inBase' ? Math.min(0.085, bf * 0.45) : p === 'ctr' ? bf * 0.5 : bv >= 0 ? bf + 0.07 : bf - 0.07)
        const lY = (p) => (p === 't' ? lf + 0.095 : lf - 0.095)
        const bDef = bv >= 0 && bf >= 0.16 ? 'inEnd' : 'outEnd'
        const cands = [[bDef, 't'], [bDef, 'b'], ...(bv >= 0 && bf >= 0.14 ? [['inBase', 't'], ['inBase', 'b'], ['ctr', 't'], ['ctr', 'b']] : [['outEnd', 't'], ['outEnd', 'b']])]
        let best = { barPos: bDef, linePos: 't', score: -1e9 }
        for (const [bp, lp] of cands) {
          const byf = bY(bp), lyf = lY(lp)
          const sep = Math.abs(lyf - byf), dotSep = Math.abs(lf - byf), inPlot = lyf >= 0.05 && lyf <= 0.96, edgeClear = !(bv >= 0 && Math.abs(bf - lyf) < 0.045)
          if (inPlot && sep >= 0.16 && dotSep >= 0.115 && edgeClear) { best = { barPos: bp, linePos: lp, lyf }; break }
          const sc = Math.min(sep, dotSep * 1.25) + (inPlot ? 0.5 : -0.5) + (edgeClear ? 0.05 : -0.05)
          if (sc > best.score) best = { barPos: bp, linePos: lp, lyf, score: sc }
        }
        const lyf = lY(best.linePos)
        return { barPos: best.barPos, linePos: best.linePos, lineInsideBar: bv >= 0 && lyf >= -0.02 && lyf <= bf + 0.05 }
      }) : null

      barSeries.forEach((series, bIdx) => {
        const origIdx = chart.series.indexOf(series)
        series.values.forEach((v, i) => {
          const isFocal = singleHl ? singleHl.has(i) : true, col = singleHl ? (isFocal ? focalColor : neutralColor) : colors[origIdx % colors.length]
          const mapY = series.secondaryAxis ? ySec : y
          if (isHoriz) {
            const g = (bottom - top) / n, h = (g * 0.66) / Math.max(1, barSeries.length), by = top + i * g + g * 0.17 + bIdx * h, bx = Math.min(x(0), x(v)), bw = Math.abs(x(v) - x(0))
            shapes += rect(bx, by, bw, Math.max(2, h - 2), col, 3)
            if (showDirectValues && barSeries.length <= 2) shapes += text(v >= 0 ? bx + bw + 8 : bx - 8, by + h / 2 + 4, fmtNum(v), v >= 0 ? 'start' : 'end', isFocal ? fg : muted, 14, isFocal && singleHl ? 700 : 500)
          } else {
            const g = (right - left) / n, w = (g * 0.62) / Math.max(1, barSeries.length), bx = left + i * g + g * 0.19 + bIdx * w, by = Math.min(mapY(0), mapY(v)), bh = Math.abs(mapY(v) - mapY(0))
            shapes += rect(bx, by, Math.max(3, w - 3), bh, col, 3)
            if (showDirectValues && barSeries.length <= 2) {
              const planPos = comboPointPlan && bIdx === 0 ? comboPointPlan[i].barPos : null
              if (kind === 'combo' && planPos && planPos !== 'outEnd' && bh >= 24 && v >= 0) {
                const safeY = planPos === 'inBase' ? by + bh - 10 : planPos === 'ctr' ? by + bh / 2 + 5 : by + 18
                const h6 = String(col || '#0057B8').replace('#', '')
                const lum = h6.length === 6 ? (0.2126 * ((parseInt(h6.slice(0, 2), 16) / 255) ** 2.2) + 0.7152 * ((parseInt(h6.slice(2, 4), 16) / 255) ** 2.2) + 0.0722 * ((parseInt(h6.slice(4, 6), 16) / 255) ** 2.2)) : 0
                shapes += text(bx + (w - 3) / 2, safeY, fmtNum(v), 'middle', lum > 0.22 ? '#0F172A' : '#FFFFFF', 13, 700)
              } else {
                shapes += text(bx + (w - 3) / 2, v >= 0 ? by - 8 : by + bh + 16, fmtNum(v), 'middle', isFocal ? fg : muted, 14, isFocal && singleHl ? 700 : 500)
              }
            }
          }
        })
      })
      lineSeries.forEach((series, lIdx) => {
        const col = colors[chart.series.indexOf(series) % colors.length], mapY = series.secondaryAxis ? ySec : y
        const pts = series.values.map((v, i) => [left + (i + 0.5) * (right - left) / n, mapY(v)])
        if ((kind === 'area' || series.chartKind === 'area') && pts.length >= 2) {
          shapes += `<path d="M ${pts[0][0].toFixed(1)} ${mapY(0).toFixed(1)} ${pts.map((p) => `L ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ')} L ${pts.at(-1)[0].toFixed(1)} ${mapY(0).toFixed(1)} Z" fill="${col}" fill-opacity="0.18"/>`
        }
        shapes += `<polyline points="${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}" fill="none" stroke="${col}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`
        pts.forEach(([px, py], i) => {
          shapes += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5" fill="${col}" stroke="${bg}" stroke-width="2"/>`
          if (showDirectValues && lineSeries.length === 1 && (barSeries.length === 0 || kind === 'combo')) {
            const ptPlan = comboPointPlan && lIdx === 0 ? comboPointPlan[i] : null
            const below = ptPlan?.linePos === 'b'
            const ly = below ? Math.min(bottom - 6, py + 21) : Math.max(top + 14, py - 12)
            const txt = fmtNum(series.values[i])
            if (ptPlan?.lineInsideBar) {
              const pw = Math.max(36, txt.length * 9.5 + 12)
              shapes += `<rect x="${(px - pw / 2).toFixed(1)}" y="${(ly - 14).toFixed(1)}" width="${pw.toFixed(1)}" height="19" rx="4" fill="${bg}" fill-opacity="0.94"/>`
            }
            shapes += text(px, ly, txt, 'middle', kind === 'combo' ? col : fg, 14, 700)
          }
        })
      })
    }

    if (chart.referenceLine && Number.isFinite(chart.referenceLine.value)) {
      const rv = chart.referenceLine.value, rCol = chart.referenceLine.color || tokens.accentSecondary || focalColor, rLbl = chart.referenceLine.label || `Target ${fmtNum(rv)}`
      if (rv >= min && rv <= max) {
        if (isHoriz) {
          const rx = x(rv)
          shapes += line(rx, top, rx, bottom, rCol, 1.8, '6 4') + rect(Math.min(right - 130, rx + 6), top + 4, Math.max(84, rLbl.length * 10 + 18), 22, bg, 11) + text(Math.min(right - 122, rx + 14), top + 19, rLbl, 'start', rCol, 12, 700)
        } else {
          const ry = y(rv), pw = Math.min(220, Math.max(82, rLbl.length * 11 + 22))
          shapes += line(left, ry, right, ry, rCol, 1.8, '6 4') + `<rect x="${(right - pw).toFixed(1)}" y="${(ry - 24).toFixed(1)}" width="${pw.toFixed(1)}" height="20" rx="10" fill="${bg}" stroke="${rCol}" stroke-width="1"/>` + text(right - pw / 2, ry - 10, rLbl, 'middle', rCol, 12, 700)
        }
      }
    }
    if (!isHoriz && !isStacked && !isPercent && n >= 2 && (chart.callout?.label || chart.showGrowthCallout)) {
      const vals = chart.series[0]?.values || []
      const fi = Number.isInteger(chart.callout?.fromIndex) ? Math.max(0, Math.min(n - 1, chart.callout.fromIndex)) : 0
      const ti = Number.isInteger(chart.callout?.toIndex) ? Math.max(0, Math.min(n - 1, chart.callout.toIndex)) : n - 1
      const v0 = vals[fi], v1 = vals[ti]
      let lbl = chart.callout?.label || ''
      if (!lbl && Number.isFinite(v0) && Number.isFinite(v1) && Math.abs(v0) > 1e-9 && fi !== ti) { const pct = ((v1 - v0) / Math.abs(v0)) * 100; lbl = (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%' }
      if (lbl && fi !== ti) {
        const x0 = left + (fi + 0.5) * (right - left) / n, x1 = left + (ti + 0.5) * (right - left) / n
        const y0 = Math.max(top + 24, y(v0) - 24), y1 = Math.max(top + 24, y(v1) - 24), yArc = Math.max(top + 4, Math.min(y0, y1) - 22)
        const midX = (x0 + x1) / 2, cCol = v1 >= v0 ? posColor : negColor, pw = Math.min(180, Math.max(76, lbl.length * 10 + 24))
        shapes += `<path d="M ${x0.toFixed(1)} ${y0.toFixed(1)} L ${x0.toFixed(1)} ${yArc.toFixed(1)} L ${x1.toFixed(1)} ${yArc.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)}" fill="none" stroke="${cCol}" stroke-width="1.8"/>`
        shapes += `<polygon points="${(x1 - 5).toFixed(1)},${(y1 - 7).toFixed(1)} ${(x1 + 5).toFixed(1)},${(y1 - 7).toFixed(1)} ${x1.toFixed(1)},${(y1 + 1).toFixed(1)}" fill="${cCol}"/>`
        shapes += `<rect x="${(midX - pw / 2).toFixed(1)}" y="${(yArc - 11).toFixed(1)}" width="${pw.toFixed(1)}" height="22" rx="11" fill="${bg}" stroke="${cCol}" stroke-width="1.2"/>` + text(midX, yArc + 4, lbl, 'middle', cCol, 12.5, 700)
      }
    }
    shapes += isHoriz ? line(x(0), top, x(0), bottom, axisColor, 1.5) : line(left, y(0), right, y(0), axisColor, 1.5)
  }

  if (showLegend) {
    const estW = (str, fs) => { let a = 0; for (const ch of String(str || '')) a += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? fs * 1.02 : fs * 0.58; return a }
    const maxRight = 1088 - (chart.unit ? estW(chart.unit, 14) + 24 : 0)
    const legFs = chart.series.reduce((s, x) => s + 42 + estW(x.name, 14.5), 0) > (maxRight - 86) ? 12.5 : 14.5
    let lx = 86
    chart.series.forEach((s, i) => {
      const rem = maxRight - lx - 22
      if (rem < 42) return
      let lbl = String(s.name || '')
      while (lbl.length > 3 && estW(lbl, legFs) > rem) lbl = lbl.slice(0, -2) + '…'
      shapes += rect(lx, 9, 12, 12, colors[i % colors.length], 3) + text(lx + 18, 20, lbl, 'start', fg, legFs, 600)
      lx += 40 + estW(lbl, legFs)
    })
  }
  if (chart.unit) shapes += text(1088, showLegend ? 20 : 18, `${chart.unit}`, 'end', muted, 14, 500)
  const table = '<table class="chart-data"><caption>' + esc(chart.caption || 'Chart data') + '</caption><thead><tr><th></th>' + chart.series.map((s) => `<th>${esc(s.name)}</th>`).join('') + '</tr></thead><tbody>' +
    chart.categories.map((c, i) => `<tr><th>${esc(c)}</th>${chart.series.map((s) => `<td>${s.values[i]}</td>`).join('')}</tr>`).join('') + '</tbody></table>'
  return `<svg class="native-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(chart.caption || kind + ' chart')}"><title>${esc(chart.caption || kind)}</title>${shapes}</svg>${table}`
}

function formatInlineHtml(rawText) {
  const str = String(rawText ?? '')
  if (!/[*`]/.test(str)) {
    const m = /^([^:：]{1,12})([:：]\s*)([\s\S]+)$/.exec(str)
    return m ? `<strong>${esc(m[1] + m[2])}</strong>${esc(m[3])}` : esc(str)
  }
  let out = '', last = 0
  for (const m of str.matchAll(/\*\*([^*]+)\*\*|\*([^*\n]+)\*|`([^`]+)`/g)) {
    out += esc(str.slice(last, m.index))
    out += m[1] !== undefined ? `<strong>${esc(m[1])}</strong>` : m[2] !== undefined ? `<em>${esc(m[2])}</em>` : `<code class="media-code">${esc(m[3])}</code>`
    last = m.index + m[0].length
  }
  return out + esc(str.slice(last))
}

function projectInsightCards(slide) {
  if (Array.isArray(slide.items) && slide.items.length > 0) return slide.items.slice(0, 4)
  if (Array.isArray(slide.bullets) && slide.bullets.length > 0) {
    return slide.bullets.slice(0, 4).map((b, idx) => {
      const cleaned = b.replace(/^\*\*([^*]+)\*\*\s*[:：—-]?\s*/, (_, lead) => `${lead}\u0000`)
      if (cleaned.includes('\u0000')) { const [title, text] = cleaned.split('\u0000'); return { tag: `0${idx + 1}`, title: title.trim(), text: text.trim() } }
      const colon = /^([^:：]{1,14})[:：]\s*(.+)$/.exec(b)
      return colon ? { tag: `0${idx + 1}`, title: colon[1].trim(), text: colon[2].trim() } : { tag: `0${idx + 1}`, text: b }
    })
  }
  return slide.subtitle ? [{ tag: 'INSIGHT', title: '', text: slide.subtitle }] : []
}

export function renderMediaHtml(slide, manifest, theme) {
  const rawBoxes = mediaBoxes(slide.layout, slide.variant, slide, manifest)
  const variant = String(slide.variant ?? '').trim().toLowerCase(), chromeStyle = resolveChromeStyle(theme, slide, manifest?.brand)
  const tmSlide = resolveTemplateMasterForSlide(manifest, slide), isBleed = variant === 'full-bleed' || variant === 'split-bleed'
  const mapIf = (b) => (b && tmSlide && !isBleed ? mapBoxToSafeZone(b, tmSlide.safeInsets) : b)
  const boxes = tmSlide && !isBleed
    ? { ...rawBoxes, kicker: mapIf(rawBoxes.kicker), title: mapIf(rawBoxes.title), image: mapIf(rawBoxes.image), body: mapIf(rawBoxes.body), chart: mapIf(rawBoxes.chart), caption: mapIf(rawBoxes.caption), takeaway: mapIf(rawBoxes.takeaway), gallery: Array.isArray(rawBoxes.gallery) ? rawBoxes.gallery.map(mapIf) : null }
    : rawBoxes

  const slidesArr = Array.isArray(manifest?.slides) ? manifest.slides : []
  const foundIdx = slidesArr.findIndex((s) => s === slide || (slide?.id && s?.id === slide.id))
  const folioText = String((foundIdx >= 0 ? foundIdx : 0) + 1).padStart(2, '0') + ' / ' + String(Math.max(1, slidesArr.length)).padStart(2, '0')
  const langEn = manifest?.language === 'en', tmSafeTr = tmSlide && !isBleed ? computeSafeZoneTransform(tmSlide.safeInsets) : null
  const tmOn = Boolean(tmSafeTr?.active), tmS = tmSafeTr?.safeInsets
  const pct = (v, dim) => (v / dim * 100).toFixed(2)
  const tmL = tmOn ? pct(tmS.left, CANVAS.w) : null, tmR = tmOn ? pct(tmS.right, CANVAS.w) : null
  const tmT = tmOn ? pct(tmS.top, CANVAS.h) : null, tmB = tmOn ? Math.max(2.3, (tmS.bottom / CANVAS.h * 100) + 0.6).toFixed(2) : null
  const showK = Boolean(slide.kicker && slide.kicker !== slide.title)

  let body = ''
  if (!isBleed && chromeStyle === 'academic-minimal') {
    body += `<div class="media-beamer-band"${tmOn ? ` style="position:absolute !important;top:${tmT}%;left:${tmL}%;right:${tmR}%;width:auto"` : ''}>` +
      (showK ? `<div class="kicker media-kicker-band">${esc(slide.kicker)}</div>` : '') + `<h2 class="media-title-band">${esc(slide.title)}</h2></div>`
  } else if (!isBleed && chromeStyle === 'editorial-folio') {
    body += `<div class="media-editorial-bar"${tmOn ? ` style="top:${tmT}%;left:${tmL}%;right:${tmR}%"` : ''}><span class="kicker media-kicker-inline">${showK ? esc(slide.kicker) : ''}</span><span class="slide-folio">${folioText}</span></div>` +
      `<h2 class="media-title media-title--editorial" style="${position(boxes.title)}">${esc(slide.title)}</h2>`
  } else if (!isBleed && chromeStyle === 'consulting-classic') {
    if (showK) body += `<div class="kicker media-consulting-tracker"${tmOn ? ` style="top:${tmT}%;right:${tmR}%"` : ''}>${esc(slide.kicker)}</div>`
    const maxW = tmOn ? Number((boxes.title.w * 0.78).toFixed(4)) : 9.4
    body += `<h2 class="media-title media-title--ruled" style="${position({ ...boxes.title, w: showK ? Math.min(boxes.title.w, maxW) : boxes.title.w })}">${esc(slide.title)}</h2>`
  } else if (!isBleed && chromeStyle === 'gov-ceremonial') {
    if (showK) body += `<div class="kicker media-kicker" style="${position(boxes.kicker)}">${esc(formatGovKicker(slide.kicker))}</div>`
    body += `<h2 class="media-title media-title--gov" style="${position(boxes.title)}">${esc(slide.title)}</h2>`
  } else if (variant === 'full-bleed') {
    body += `<div class="media-bleed-copy" style="${position(boxes.title)}"><h2 class="media-title media-title--bleed">${esc(slide.title)}</h2>${slide.subtitle ? `<p class="media-subtitle--bleed">${formatInlineHtml(slide.subtitle)}</p>` : ''}</div>`
  } else {
    if (showK) body += `<div class="${chromeStyle === 'keynote-spatial' ? 'kicker media-kicker media-kicker--pill' : 'kicker media-kicker'}" style="${position(boxes.kicker)}">${esc(slide.kicker)}</div>`
    body += `<h2 class="${chromeStyle === 'keynote-spatial' ? 'media-title' : 'media-title media-title--ruled'}" style="${position(boxes.title)}">${esc(slide.title)}</h2>`
  }

  if (slide.layout === 'chart' || slide.layout === 'chart-split') {
    const taste = resolveActiveTaste(manifest, slide)
    const chartWithTaste = {
      ...slide.chart,
      ...(slide.chart?.highlight === undefined && slide.chart?.spotlight === undefined && taste.chartSpotlight ? { spotlight: true } : {}),
      ...(slide.chart?.showGrowthCallout === undefined && !slide.chart?.callout && taste.chartGrowthCallout ? { showGrowthCallout: true } : {}),
    }
    body += `<div class="media-chart" style="${position(boxes.chart)}">${renderChartSvg(chartWithTaste, theme)}</div>`
    if (slide.layout === 'chart-split' && boxes.body) {
      body += `<div class="media-body media-insights" style="${position(boxes.body)}">` + projectInsightCards(slide).map((c, idx) =>
        `<div class="media-insight-card" data-item-index="${idx}">` +
        (c.value ? `<div class="media-insight-val" data-item-field="value">${esc(c.value)}${c.unit ? `<small>${esc(c.unit)}</small>` : ''}</div>` : (c.tag ? `<span class="media-insight-tag" data-item-field="tag">${esc(c.tag)}</span>` : '')) +
        (c.title ? `<strong class="media-insight-head" data-item-field="title">${formatInlineHtml(c.title)}</strong>` : '') +
        (c.text ? `<p class="media-insight-text" data-item-field="text">${formatInlineHtml(c.text)}</p>` : '') + `</div>`).join('') + `</div>`
    }
    if (slide.chart?.caption) body += `<div class="media-caption" style="${position(boxes.caption)}">${esc(slide.chart.caption)}</div>`
  } else {
    const isGallery = Array.isArray(boxes.gallery) && Array.isArray(slide.images) && slide.images.length > 1
    if (isGallery) {
      boxes.gallery.forEach((gBox, idx) => {
        const img = slide.images[idx], asset = manifest.assets?.[img?.assetId]
        body += `<figure class="media-image media-image--framed" style="${position(gBox)}"><img src="${esc(asset?.data ?? '')}" alt="${esc(img?.alt)}" style="object-fit:${img?.fit || 'cover'}${focalPosCss(img?.focalPoint)}"/>${img?.caption ? `<figcaption>${esc(img.caption)}</figcaption>` : ''}</figure>`
      })
    } else if (!slide.image && slide.imageBrief) {
      body += `<div class="media-image media-image--brief" style="${position(boxes.image)}">${renderImageBriefPlaceholderHtml(slide, theme, langEn)}</div>`
    } else {
      const img = slide.image, asset = manifest.assets?.[img?.assetId]
      body += `<figure class="media-image ${isBleed ? 'media-image--bleed' : 'media-image--framed'}" style="${position(boxes.image)}"><img src="${esc(asset?.data ?? '')}" alt="${esc(img?.alt)}" style="object-fit:${img?.fit || 'contain'}${focalPosCss(img?.focalPoint)}"/></figure>`
      if (variant === 'full-bleed') body += `<div class="media-bleed-scrim" aria-hidden="true"></div>`
    }
    if (boxes.body) {
      body += `<div class="media-body" style="${position(boxes.body)}">${slide.subtitle ? `<p class="media-lead">${formatInlineHtml(slide.subtitle)}</p>` : ''}${slide.bullets?.length ? `<ul class="media-list">${slide.bullets.map((b) => `<li>${formatInlineHtml(b)}</li>`).join('')}</ul>` : ''}</div>`
    }
    if (!isGallery && slide.image?.caption) body += `<div class="media-caption" style="${position(boxes.caption)}">${esc(slide.image.caption)}</div>`
  }

  if (slide.takeaway) {
    const prefix = chromeStyle === 'consulting-classic' || chromeStyle === 'academic-minimal' ? `<strong class="takeaway-prefix">${langEn ? 'Key Takeaway:' : '核心结论：'}</strong>` : ''
    body += `<div class="media-takeaway takeaway-bar" style="${position(boxes.takeaway)}"><span class="takeaway-arrow" aria-hidden="true">${chromeStyle === 'editorial-folio' ? '—' : '▸'}</span>${prefix}<span class="takeaway-text">${formatInlineHtml(slide.takeaway)}</span></div>`
  }
  const formattedSrc = formatSourceLine(slide.source || slide.chart?.source || '', langEn ? 'en' : 'zh')
  const brandFooter = !tmSlide?.yieldFooter && typeof manifest?.brand?.footer === 'string' ? manifest.brand.footer.trim() : ''
  if (chromeStyle === 'academic-minimal') {
    const zLeft = formattedSrc || brandFooter || (tmSlide?.yieldFooter ? '' : (manifest?.title || ''))
    const zMid = tmSlide?.yieldChrome ? '' : (slide.kicker || slide.title || '').trim()
    body += `<footer class="media-beamer-status"${tmOn ? ` style="left:${tmL}%;right:${tmR}%;bottom:${tmB}%;padding:0"` : ''}><span class="media-beamer-left">${esc(zLeft)}</span><span class="media-beamer-mid">${esc(zMid)}</span><span class="media-beamer-right">${folioText}</span></footer>`
  } else {
    const spans = (brandFooter ? `<span class="brand-footer">${esc(brandFooter)}</span>` : '') +
      (formattedSrc ? `<span class="media-source">${esc(formattedSrc)}</span>` : '') +
      (chromeStyle !== 'editorial-folio' ? `<span class="slide-folio">${folioText}</span>` : '')
    if (spans) body += `<footer class="media-footer-bar"${tmOn ? ` style="left:${tmL}%;right:${tmR}%;bottom:${tmB}%"` : ''}>${spans}</footer>`
  }
  return `<div class="media-canvas${variant === 'full-bleed' ? ' is-bleed' : ''}">${body}</div>`
}

export function computeComboLabelPlan(chart) {
  if (!chart || chart.kind !== 'combo' || !Array.isArray(chart.series) || !chart.series.length) return null
  const barSeries = chart.series.filter((s, si) => ((s.chartKind || (si === 0 ? 'column' : 'line')) === 'column' || s.chartKind === 'bar'))
  const lineSeries = chart.series.filter((s, si) => ['line', 'area'].includes(s.chartKind || (si === 0 ? 'column' : 'line')))
  const priSeries = chart.series.filter((s) => !s.secondaryAxis)
  const priVals = (priSeries.length ? priSeries : chart.series).flatMap((s) => s.values)
  const priScale = niceAxisScale(Math.min(0, ...priVals), Math.max(0, ...priVals), 4)
  const secSeries = chart.series.filter((s) => s.secondaryAxis)
  const secVals = secSeries.flatMap((s) => s.values)
  const secScale = (() => {
    if (!secVals.length) return null
    const sMin = Math.min(...secVals), sMax = Math.max(...secVals), sRng = sMax - sMin
    if (sMin > 0 && sRng > 0 && sMin >= sMax * 0.5) {
      const lo = Math.max(0, sMin - sRng * 1.15), hi = sMax + sRng * 0.35
      const raw = (hi - lo) / 4, pow = 10 ** Math.floor(Math.log10(raw || 1)), r = raw / pow
      const step = (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * pow
      const min = Math.floor(lo / step) * step, max = Math.ceil(hi / step) * step
      return { min, max, span: max - min || 1, step }
    }
    return niceAxisScale(Math.min(0, sMin), Math.max(0, sMax), 4)
  })()
  const n = chart.categories?.length || 0
  if (!barSeries.length || !lineSeries.length || !n) return { priScale, secScale, points: [] }
  const b0 = barSeries[0], l0 = lineSeries[0], lScale = l0.secondaryAxis && secScale ? secScale : priScale
  const points = Array.from({ length: n }, (_, i) => {
    const bv = b0.values[i] ?? 0, lv = l0.values[i] ?? 0
    const bf = (bv - priScale.min) / (priScale.span || 1), lf = (lv - lScale.min) / (lScale.span || 1)
    const bY = (p) => (p === 'inEnd' ? bf - 0.065 : p === 'inBase' ? Math.min(0.085, bf * 0.45) : p === 'ctr' ? bf * 0.5 : bv >= 0 ? bf + 0.07 : bf - 0.07)
    const lY = (p) => (p === 't' ? lf + 0.095 : lf - 0.095)
    const bDef = bv >= 0 && bf >= 0.16 ? 'inEnd' : 'outEnd'
    const cands = [[bDef, 't'], [bDef, 'b'], ...(bv >= 0 && bf >= 0.14 ? [['inBase', 't'], ['inBase', 'b'], ['ctr', 't'], ['ctr', 'b']] : [['outEnd', 't'], ['outEnd', 'b']])]
    let best = { barPos: bDef, linePos: 't', score: -1e9 }
    for (const [bp, lp] of cands) {
      const byf = bY(bp), lyf = lY(lp)
      const sep = Math.abs(lyf - byf), dotSep = Math.abs(lf - byf), inPlot = lyf >= 0.05 && lyf <= 0.96, edgeClear = !(bv >= 0 && Math.abs(bf - lyf) < 0.045)
      if (inPlot && sep >= 0.16 && dotSep >= 0.115 && edgeClear) { best = { barPos: bp, linePos: lp }; break }
      const sc = Math.min(sep, dotSep * 1.25) + (inPlot ? 0.5 : -0.5) + (edgeClear ? 0.05 : -0.05)
      if (sc > best.score) best = { barPos: bp, linePos: lp, score: sc }
    }
    const byf = bY(best.barPos), lyf = lY(best.linePos)
    return { index: i, barPos: best.barPos, linePos: best.linePos, barY: byf, lineY: lyf, barFrac: bf, lineFrac: lf, lineInsideBar: bv >= 0 && lyf >= -0.02 && lyf <= bf + 0.05 }
  })
  return { priScale, secScale, points }
}

export function buildOfficeKitChartSpec(chart, theme, visual = {}, font = 'Microsoft YaHei') {
  const colors = chartColors(theme), tokens = theme?.tokens || {}
  const bg = tokens.canvas || theme?.palette?.bg || '#FFFFFF', fg = tokens.inkPrimary || theme?.palette?.fg || '#0F172A'
  const muted = tokens.inkMuted || theme?.palette?.muted || '#64748B', hairline = tokens.hairline || (theme?.dark ? '#263554' : '#D5DFEC')
  const axisLine = tokens.inkSecondary || muted, focalColor = tokens.chartFocal || colors[0], neutralColor = tokens.chartNeutral || (theme?.dark ? '#2B354D' : '#CBD5E1')
  const sizePt = visual?.chartLabelSize ?? 14, labelStyle = { font, sizePt, color: fg }, axisLabelStyle = { font, sizePt: Math.max(11, sizePt - 2), color: muted }
  const kind = chart.kind, showDirectValues = chart.showValues === true || (chart.showValues !== false && chart.categories.length <= 8)
  const areaStyle = { chartAreaFill: bg, chartAreaStrokeColor: bg, plotAreaFill: bg }
  const pctLabelBase = { showPercent: true, showValue: false, showCategory: false, showSeriesName: false, numberFormat: '0.0%' }

  if (kind === 'pie' || kind === 'doughnut') {
    const sliceColors = chart.categories.map((_, j) => colors[j % colors.length])
    return {
      kind, categories: chart.categories, ...areaStyle, ...(kind === 'doughnut' ? { holeSizePct: 60 } : {}),
      series: [{
        name: chart.series[0].name, values: chart.series[0].values, color: colors[0], lineColor: bg, pointColors: sliceColors,
        ...(kind === 'doughnut' ? {
          dataLabels: { ...pctLabelBase, textStyle: { font, sizePt: Math.max(12, sizePt - 1), bold: true, color: '#FFFFFF' } },
          pointDataLabels: sliceColors.map((sc) => ({ ...pctLabelBase, textStyle: { font, sizePt: Math.max(12, sizePt - 1), bold: true, color: relativeLuminance(sc) > 0.44 ? '#0F172A' : '#FFFFFF' } })),
        } : {}),
      }],
      ...(kind === 'pie' ? { dataLabels: { ...pctLabelBase, position: 'outEnd', showLeaderLines: true, textStyle: { font, sizePt: Math.max(12, sizePt - 1), bold: true, color: fg } } } : {}),
      legend: { position: 'r', textStyle: labelStyle },
    }
  }
  if (kind === 'scatter') {
    return {
      kind: 'scatter', scatterStyle: 'marker', categories: chart.categories, ...areaStyle,
      series: chart.series.map((s, i) => ({ name: s.name, values: s.values, xValues: s.xValues ?? s.values.map((_, idx) => idx + 1), color: colors[i % colors.length], markerSymbol: 'circle', markerSizePt: 8, markerColor: colors[i % colors.length] })),
      valueAxisLabelStyle: axisLabelStyle, categoryAxisLabelStyle: axisLabelStyle,
      valueAxisMajorGridlines: true, valueAxisMajorGridlineColor: hairline, valueAxisMajorGridlineWidthEmu: 9525,
      categoryAxisMajorGridlines: true, categoryAxisMajorGridlineColor: hairline, categoryAxisMajorGridlineWidthEmu: 6350,
      valueAxisMajorTickMark: 'none', categoryAxisMajorTickMark: 'none',
      legend: { position: chart.series.length > 1 || chart.showLegend === true ? 't' : null, textStyle: labelStyle },
    }
  }

  const baseKind = ['stacked-column', 'percent-column', 'combo'].includes(kind) ? 'column' : ['stacked-bar', 'percent-bar'].includes(kind) ? 'bar' : kind
  const grouping = ['stacked-column', 'stacked-bar'].includes(kind) ? 'stacked' : ['percent-column', 'percent-bar'].includes(kind) ? 'percentStacked' : 'clustered'
  const effHl = chart.highlight !== undefined ? chart.highlight : (chart.spotlight === true ? 'max' : undefined)
  const highlightSet = chart.series.length === 1 && (kind === 'column' || kind === 'bar') ? resolveHighlightSet(chart.series[0].values, effHl) : null
  const hasSecondary = kind === 'combo' && chart.series.some((s) => s.secondaryAxis)
  const comboPlan = kind === 'combo' ? computeComboLabelPlan(chart) : null
  const valLabelBase = { showValue: true, showCategory: false, showSeriesName: false, showPercent: false }
  const firstBarIdx = kind === 'combo' ? chart.series.findIndex((s, si) => ((s.chartKind || (si === 0 ? 'column' : 'line')) === 'column' || s.chartKind === 'bar')) : -1
  const firstLineIdx = kind === 'combo' ? chart.series.findIndex((s, si) => ['line', 'area'].includes(s.chartKind || (si === 0 ? 'column' : 'line'))) : -1
  const seriesSpec = chart.series.map((s, i) => {
    const col = colors[i % colors.length], effKind = kind === 'combo' ? (s.chartKind || (i === 0 ? 'column' : 'line')) : baseKind, isLine = effKind === 'line' || effKind === 'area'
    const barInk = relativeLuminance(col) > 0.22 ? '#0F172A' : (tokens.inkOnAccent || '#FFFFFF')
    const lblSize = Math.max(11, sizePt - 2)
    let pointDataLabels
    if (kind === 'combo' && showDirectValues && comboPlan?.points?.length) {
      if (i === firstBarIdx && comboPlan.points.some((pt) => pt.barPos !== 'inEnd')) {
        pointDataLabels = comboPlan.points.map((pt) => (pt.barPos === 'inEnd' ? null : {
          ...valLabelBase, position: pt.barPos,
          textStyle: { font, sizePt: lblSize, bold: true, color: pt.barPos === 'outEnd' ? fg : barInk },
        }))
      } else if (i === firstLineIdx && comboPlan.points.some((pt) => pt.linePos !== 't' || pt.lineInsideBar)) {
        pointDataLabels = comboPlan.points.map((pt) => (pt.linePos === 't' && !pt.lineInsideBar ? null : {
          ...valLabelBase, position: pt.linePos,
          ...(pt.lineInsideBar ? { fillColor: bg } : {}),
          textStyle: { font, sizePt: lblSize, bold: true, color: col },
        }))
      }
    }
    return {
      name: s.name, values: s.values, color: highlightSet ? focalColor : col,
      ...(highlightSet ? { pointColors: s.values.map((_, idx) => (highlightSet.has(idx) ? focalColor : neutralColor)) } : {}),
      ...(kind === 'combo' ? { chartKind: effKind } : {}), ...(s.secondaryAxis ? { secondaryAxis: true } : {}),
      ...(isLine ? { lineWidthEmu: 31750, lineColor: col, markerSymbol: 'circle', markerSizePt: 6, markerColor: col } : {}),
      ...(effKind === 'area' ? { fillOpacity: 0.24 } : {}),
      ...(kind === 'combo' && showDirectValues ? { dataLabels: { ...valLabelBase, position: isLine ? 't' : 'inEnd', textStyle: { font, sizePt: lblSize, bold: true, color: isLine ? col : barInk } } } : {}),
      ...(pointDataLabels ? { pointDataLabels } : {}),
    }
  })
  const showLegend = chart.showLegend === true || (chart.showLegend !== false && chart.series.length > 1)
  return {
    kind: baseKind, categories: chart.categories, series: seriesSpec, ...areaStyle,
    ...(baseKind === 'column' || baseKind === 'bar' || baseKind === 'area' ? { grouping } : {}),
    ...(baseKind === 'column' || baseKind === 'bar' ? { gapWidthPct: 85 } : {}),
    ...(baseKind === 'line' ? { lineMarkers: true } : {}),
    categoryAxisLabelStyle: labelStyle, valueAxisLabelStyle: axisLabelStyle,
    valueAxisMinorTickMark: 'none', categoryAxisMinorTickMark: 'none', valueAxisMajorTickMark: 'none', categoryAxisMajorTickMark: 'none',
    valueAxisLineHidden: true, categoryAxisLineColor: axisLine, categoryAxisLineWidthEmu: 12700,
    valueAxisMajorGridlines: true, valueAxisMajorGridlineColor: hairline, valueAxisMajorGridlineWidthEmu: 9525,
    ...(grouping === 'percentStacked' ? { valueAxis: { min: 0, max: 1, numberFormat: '0%' } } : comboPlan?.priScale ? { valueAxis: { min: comboPlan.priScale.min, max: comboPlan.priScale.max } } : {}),
    ...(baseKind === 'bar' ? { categoryAxisOrientation: 'maxMin', valueAxisCrosses: 'max' } : {}),
    ...(kind !== 'combo' && showDirectValues && grouping === 'clustered' && chart.series.length <= 2
      ? { dataLabels: { ...valLabelBase, position: baseKind === 'bar' || baseKind === 'column' ? (grouping === 'clustered' ? 'outEnd' : 'ctr') : 't', textStyle: { font, sizePt: Math.max(11, sizePt - 2), bold: Boolean(highlightSet), color: fg } } }
      : {}),
    ...(chart.unit ? { valueAxisTitle: chart.unit, valueAxisTitleStyle: axisLabelStyle } : {}),
    ...(hasSecondary ? { secondaryValueAxis: { ...(comboPlan?.secScale ? { scaling: { min: comboPlan.secScale.min, max: comboPlan.secScale.max } } : {}), labelStyle: axisLabelStyle, majorGridlines: false, majorTickMark: 'none', minorTickMark: 'none' } } : {}),
    legend: { position: showLegend ? 't' : null, textStyle: labelStyle },
  }
}

/**
 * Native DrawingML shape compiler for media/chart slides (delegates header/chrome to deck-chrome.mjs).
 */
export function renderMediaPptxShapes(slide, index, theme, langId = 'zh-CN', fontHelpers = {}, total = 1, manifest = {}) {
  const p = theme?.palette || {}, t = theme?.tokens || {}
  const effTheme = {
    ...theme,
    fonts: { heading: fontHelpers.latinHeading || theme?.fonts?.heading || 'Segoe UI', body: fontHelpers.latinBody || theme?.fonts?.body || 'Segoe UI' },
    tokens: {
      canvas: t.canvas || p.bg || '#FFFFFF', inkPrimary: t.inkPrimary || p.fg || '#0F172A',
      inkSecondary: t.inkSecondary || p.muted || '#334155', inkMuted: t.inkMuted || p.muted || '#64748B',
      accentPrimary: t.accentPrimary || p.accent || '#0057B8', accentSecondary: t.accentSecondary || p.accent2 || t.accentPrimary || p.accent || '#0057B8',
      accentText: t.accentText || p.accent || t.accentPrimary || '#0057B8',
      accentSoft: t.accentSoft || t.surface1 || p.panel || (theme?.dark ? '#141B29' : '#F4F6F9'),
      surface1: t.surface1 || p.panel || (theme?.dark ? '#141B29' : '#F4F6F9'),
      surface2: t.surface2 || t.surface1 || p.panel || (theme?.dark ? '#1B2436' : '#EEF2F7'),
      hairline: t.hairline || (theme?.dark ? '#263554' : '#D5DFEC'),
      positive: t.positive || (theme?.dark ? '#34D399' : '#0D7A4E'), negative: t.negative || (theme?.dark ? '#F87171' : '#C81E1E'),
      chartFocal: t.chartFocal || p.accent || t.accentPrimary || '#0057B8',
      ...t,
    },
  }
  const tk = effTheme.tokens, chromeStyle = resolveChromeStyle(effTheme, slide, manifest?.brand), chromeCfg = getChromeConfig(chromeStyle, effTheme)
  const tmSlide = resolveTemplateMasterForSlide(manifest, slide), isEn = langId === 'en-US'
  const boxes = mediaBoxes(slide.layout, slide.variant, slide, manifest), variant = String(slide.variant ?? '').trim().toLowerCase()
  const isBleed = variant === 'full-bleed' || variant === 'split-bleed'
  const idBase = (index + 1) * 10
  let dynId = (index + 1) * 100 + 10
  const allocId = () => ++dynId
  const ox = createOoxmlCtx(allocId, effTheme, langId, chromeCfg)
  const shapes = []
  const cardPreset = chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect'
  const cardStroke = chromeCfg.cardBorderless ? '' : tk.hairline, cardStrokePt = chromeCfg.cardStrokePt || 0.75

  // 1. Header (non-bleed shares deck-chrome's 6 Chrome Skeletons; bleed uses custom framing)
  if (!isBleed) {
    shapes.push(renderStandardHeaderPptx(slide, idBase, allocId, effTheme, langId, chromeCfg, { yieldChrome: Boolean(tmSlide?.yieldChrome) }))
  } else {
    if (variant !== 'full-bleed' && slide.kicker && slide.kicker !== slide.title) {
      shapes.push(ox.text('Kicker', boxes.kicker, slide.kicker.toUpperCase(), { sz: 11, color: tk.accentText, bold: true, spc: 140 }, idBase + 1))
    }
    if (variant === 'full-bleed') {
      shapes.push(ox.rect('Title Scrim', { x: 0, y: 3.9, w: CANVAS.w, h: 3.6 }, {
        gradientStops: [{ offset: 0, color: '#060B16', alpha: 0 }, { offset: 0.48, color: '#060B16', alpha: 0.62 }, { offset: 1, color: '#060B16', alpha: 0.88 }],
        gradientAngle: 90,
      }))
    }
    const titleUnits = measureVisualWidth(slide.title, 0.55)
    const titlePt = slide.visual?.titleSize ?? (titleUnits > 26 ? 22 : titleUnits > 18 ? 25 : 28)
    const titleParas = [[slide.title || '', { sz: titlePt, color: variant === 'full-bleed' ? '#F8FAFC' : tk.inkPrimary, bold: true, heading: true, lh: 1.18 }]]
    if (variant === 'full-bleed' && slide.subtitle) titleParas.push([slide.subtitle, { sz: 15, color: '#E2E8F0', sb: 3.6, lh: 1.32 }])
    shapes.push(ox.text('Title', boxes.title, titleParas, { anchor: 'ctr' }, idBase + 2))
  }

  // 2. Framed matte behind non-bleed images (or editorial Visual Brief slot)
  if (['image', 'image-left', 'image-right'].includes(slide.layout) && !slide.image && slide.imageBrief) {
    shapes.push(renderImageBriefPlaceholderPptx(slide, boxes.image, effTheme, langId, allocId))
  } else if (['image', 'image-left', 'image-right'].includes(slide.layout) && !isBleed) {
    const matte = (name, b) => ox.rect(name, { x: b.x - 0.06, y: b.y - 0.06, w: b.w + 0.12, h: b.h + 0.12 }, {
      preset: cardPreset, adj: chromeCfg.cardRadiusPx > 0 ? (chromeStyle === 'keynote-spatial' ? 6000 : 3500) : undefined,
      fill: tk.surface1, stroke: cardStroke, strokePt: cardStrokePt,
    })
    if (Array.isArray(boxes.gallery) && Array.isArray(slide.images) && slide.images.length > 1) {
      boxes.gallery.forEach((gBox, gIdx) => {
        shapes.push(matte(`Gallery Frame ${gIdx + 1}`, gBox))
        if (slide.images[gIdx]?.caption) shapes.push(ox.text(`Gallery Caption ${gIdx + 1}`, { x: gBox.x, y: gBox.y + gBox.h + 0.08, w: gBox.w, h: 0.28 }, slide.images[gIdx].caption, { sz: 11.5, color: tk.inkMuted, align: 'ctr' }))
      })
    } else {
      shapes.push(matte('Image Matte', boxes.image))
    }
  }

  // 3. Body column for image-left / image-right
  if (boxes.body && (slide.layout === 'image-left' || slide.layout === 'image-right')) {
    const bullets = Array.isArray(slide.bullets) ? slide.bullets : [], bodyPt = slide.visual?.bodySize ?? (bullets.length > 4 ? 15 : 16.5), paras = []
    if (slide.subtitle) paras.push([slide.subtitle, { sz: bodyPt + 1.5, color: tk.inkSecondary, sa: bullets.length ? 9 : 0, lh: 1.4 }])
    bullets.forEach((b, idx) => paras.push([b, { sz: bodyPt, color: tk.inkPrimary, secondaryColor: tk.inkSecondary, bullet: true, bulletColor: tk.accentPrimary, sa: idx < bullets.length - 1 ? 5.5 : 0, lh: 1.42, autoLeadBold: true }]))
    if (paras.length) shapes.push(ox.text('Body', boxes.body, paras, { anchor: 'ctr', marginsIn: { l: 0.05, r: 0.05, t: 0.05, b: 0.05 } }))
  }

  // 4. Structured insight cards for chart-split
  if (slide.layout === 'chart-split' && boxes.body) {
    const cards = projectInsightCards(slide), gap = 0.16, cardH = (boxes.body.h - gap * (Math.max(1, cards.length) - 1)) / Math.max(1, cards.length)
    cards.forEach((card, idx) => {
      const box = { x: boxes.body.x, y: boxes.body.y + idx * (cardH + gap), w: boxes.body.w, h: cardH }, paras = []
      if (card.value) paras.push([card.value + (card.unit ? ` ${card.unit}` : ''), { sz: 22, color: tk.accentText, bold: true, sa: 1.8 }])
      else if (card.tag) paras.push([card.tag, { sz: 10, color: tk.accentText, bold: true, spc: 120, sa: 1.4 }])
      if (card.title) paras.push([card.title, { sz: 14.5, color: tk.inkPrimary, bold: true, sa: card.text ? 1.6 : 0 }])
      if (card.text) paras.push([card.text, { sz: 13.5, color: tk.inkSecondary, lh: 1.32, autoLeadBold: true }])
      shapes.push(ox.text(`Insight Card ${idx + 1}`, box, paras.length ? paras : [['', { sz: 13.5 }]], {
        preset: cardPreset, adj: chromeStyle === 'keynote-spatial' ? 6000 : (chromeCfg.cardRadiusPx > 0 ? roundRectAdj(box.w, box.h, chromeCfg.cardRadiusPx) : undefined),
        fill: tk.surface1, stroke: cardStroke, strokePt: cardStrokePt, txBox: false, marginsIn: { l: 0.14, r: 0.14, t: 0.083, b: 0.083 },
      }))
      if (chromeCfg.cardLeftBar) {
        const ins = chromeCfg.cardRadiusPx > 0 ? Math.min(0.10, (chromeCfg.cardRadiusPx / 96) * 0.9) : 0
        shapes.push(ox.rect(`Insight Stripe ${idx + 1}`, { x: box.x + (ins > 0 ? 0.02 : 0), y: box.y + ins, w: 0.04, h: Math.max(0.2, box.h - ins * 2) }, { preset: ins > 0 ? 'roundRect' : 'rect', adj: ins > 0 ? 50000 : undefined, fill: tk.accentPrimary }))
      } else if (chromeCfg.cardTopBar && idx === 0) {
        const ins = chromeCfg.cardRadiusPx > 0 ? Math.min(0.18, Math.max(0.11, (chromeCfg.cardRadiusPx / 96) * 1.25)) : 0
        shapes.push(ox.rect(`Insight Top ${idx + 1}`, { x: box.x + ins, y: box.y + (ins > 0 ? 0.008 : 0), w: Math.max(0.2, box.w - ins * 2), h: 0.042 }, { preset: ins > 0 ? 'roundRect' : 'rect', adj: ins > 0 ? 50000 : undefined, fill: tk.accentPrimary }))
      }
    })
  }

  // 5. Native editable OOXML vector Waterfall bridge chart
  if ((slide.layout === 'chart' || slide.layout === 'chart-split') && slide.chart?.kind === 'waterfall') {
    const cb = boxToEmu(boxes.chart), toIn = (v) => v / EMU_PER_IN
    const plotLeft = cb.x + Math.round(cb.w * 0.085), plotRight = cb.x + Math.round(cb.w * 0.975)
    const plotTop = cb.y + Math.round(cb.h * 0.11), plotBottom = cb.y + Math.round(cb.h * 0.83)
    const geom = computeWaterfallGeometry(slide.chart, { left: plotLeft, right: plotRight, top: plotTop, bottom: plotBottom })
    geom.ticks.forEach((tick, i) => {
      shapes.push(
        ox.line(`Waterfall Grid ${i}`, { x: toIn(plotLeft), y: toIn(tick.y) }, { x: toIn(plotRight), y: toIn(tick.y) }, { color: tk.hairline, widthPt: 0.75 }),
        ox.text(`Waterfall Tick ${i}`, { x: toIn(cb.x), y: toIn(tick.y - 95000), w: toIn(plotLeft - cb.x - 68000), h: toIn(190000) }, tick.label, { sz: 11, color: tk.inkMuted, align: 'r' }),
      )
    })
    geom.connectors.forEach((cn, i) => shapes.push(ox.line(`Waterfall Bridge ${i + 1}`, { x: toIn(cn.x1), y: toIn(cn.y1) }, { x: toIn(cn.x2), y: toIn(cn.y2) }, { color: tk.inkMuted, widthPt: 0.9, dash: 'dash' })))
    geom.bars.forEach((b, i) => {
      const col = b.role === 'total' ? tk.chartFocal : b.role === 'positive' ? tk.positive : tk.negative
      const bh = Math.min(plotBottom - plotTop, Math.max(25400, Math.round(b.h)))
      const by = Math.max(plotTop, Math.min(plotBottom - bh, Math.round(b.y)))
      shapes.push(ox.rect(`Waterfall Bar ${i + 1}`, { x: toIn(b.x), y: toIn(by), w: toIn(b.w), h: toIn(bh) }, { preset: cardPreset, adj: chromeCfg.cardRadiusPx > 0 ? 3500 : undefined, fill: col }))
      const isNeg = !(b.value >= 0 || b.isTotal)
      let labelY = isNeg ? Math.round(by + bh + 25000) : Math.round(by - 220000), labelColor = b.role === 'total' ? tk.inkPrimary : col
      if (isNeg && labelY + 185000 > plotBottom - 10000) { if (bh >= 230000) { labelY = Math.round(by + (bh - 205000) / 2); labelColor = '#FFFFFF' } else labelY = Math.round(by - 220000) }
      shapes.push(
        ox.text(`Waterfall Value ${i + 1}`, { x: toIn(b.x - 95000), y: toIn(labelY), w: toIn(b.w + 190000), h: toIn(205000) }, b.label, { sz: 11.5, color: labelColor, bold: true, align: 'ctr' }),
        ox.text(`Waterfall Category ${i + 1}`, { x: toIn(b.x - 110000), y: toIn(plotBottom + 42000), w: toIn(b.w + 220000), h: toIn(240000) }, b.category, { anchor: 't', sz: 12, color: tk.inkPrimary, align: 'ctr' }),
      )
    })
    shapes.push(ox.line('Waterfall Baseline', { x: toIn(plotLeft), y: toIn(geom.zeroY) }, { x: toIn(plotRight), y: toIn(geom.zeroY) }, { color: tk.inkSecondary, widthPt: 1.25 }))
    if (slide.chart.unit) shapes.push(ox.text('Waterfall Unit', { x: toIn(plotRight - 1400000), y: toIn(cb.y), w: toIn(1400000), h: toIn(200000) }, slide.chart.unit, { sz: 11, color: tk.inkMuted, align: 'r' }))
  }

  // 6. Native chart annotation pills (growth callout / reference line)
  if ((slide.layout === 'chart' || slide.layout === 'chart-split') && slide.chart && slide.chart.kind !== 'waterfall' && boxes.chart) {
    const taste = resolveActiveTaste(manifest, slide), c = slide.chart, badges = []
    if (c.callout?.label || c.showGrowthCallout || taste.chartGrowthCallout) {
      const vals = c.series?.[0]?.values || []
      const fi = Number.isInteger(c.callout?.fromIndex) ? Math.max(0, Math.min(vals.length - 1, c.callout.fromIndex)) : 0
      const ti = Number.isInteger(c.callout?.toIndex) ? Math.max(0, Math.min(vals.length - 1, c.callout.toIndex)) : vals.length - 1
      let gText = c.callout?.label || '', isPos = true
      if (vals.length >= 2 && fi !== ti) {
        const v0 = vals[fi], v1 = vals[ti]; isPos = v1 >= v0
        if (!gText && Math.abs(v0) > 1e-9 && ['column', 'bar', 'line', 'area', 'combo'].includes(c.kind)) {
          const pct = ((v1 - v0) / Math.abs(v0)) * 100
          gText = `${c.categories[fi]}→${c.categories[ti]}  ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`
        }
      }
      if (gText) badges.push({ text: gText, color: isPos ? tk.positive : tk.negative })
    }
    if (c.referenceLine && Number.isFinite(c.referenceLine.value)) {
      badges.push({ text: '┄ ' + (c.referenceLine.label || `${isEn ? 'Target' : '基准线'} ${c.referenceLine.value}`), color: c.referenceLine.color || tk.accentSecondary })
    }
    let curRight = boxes.chart.x + boxes.chart.w, badgeY = Math.max(1.66, boxes.chart.y - 0.35)
    badges.forEach((b, bi) => {
      const bw = computeBadgePillWidth(b.text, 10.5, 3.6, 1.15); curRight -= bw
      if (curRight >= boxes.chart.x + 0.4) {
        shapes.push(ox.pill('Chart Annotation ' + (bi + 1), { x: curRight, y: badgeY, w: bw, h: 0.28 }, b.text, { fill: tk.canvas, stroke: b.color, strokePt: 0.75, sz: 10.5, color: b.color }))
        curRight -= 0.12
      }
    })
  }

  // 7. Caption + Chrome (takeaway / footer / page number / watermark via deck-chrome.mjs)
  const isGalleryPptx = Array.isArray(boxes.gallery) && Array.isArray(slide.images) && slide.images.length > 1
  const caption = slide.chart?.caption || (!isGalleryPptx ? slide.image?.caption : '')
  if (caption) shapes.push(ox.text('Caption', boxes.caption, caption, { sz: 11.5, color: tk.inkMuted }))

  if (slide.takeaway) {
    const tb = boxes.takeaway, tkText = slide.takeaway.trim(), ts = chromeCfg.takeawayStyle
    if (ts === 'caption') shapes.push(ox.text('Takeaway', tb, tkText, { sz: 13.5, color: tk.inkSecondary, align: 'ctr', marginsIn: { l: 0.2, r: 0.2, t: 0.02, b: 0.02 } }))
    else if (ts === 'top-rule' || ts === 'editorial-rule') {
      const isEd = ts === 'editorial-rule'
      shapes.push(
        ox.rect('Takeaway accent', { x: tb.x, y: tb.y, w: tb.w, h: 0.02 }, { fill: isEd ? tk.hairline : tk.accentPrimary }),
        ox.text('Takeaway', { x: tb.x, y: tb.y + 0.05, w: tb.w, h: tb.h - 0.05 }, (isEd ? '**—**  ' : (isEn ? '**Key Takeaway:** ' : '**核心结论：**')) + tkText, { sz: 13.5, color: tk.inkPrimary }),
      )
    } else {
      shapes.push(
        ox.text('Takeaway', tb, '▸  ' + tkText, { preset: cardPreset, adj: chromeCfg.cardRadiusPx > 0 ? 4000 : undefined, fill: tk.accentSoft, stroke: tk.hairline, strokePt: 0.75, txBox: false, marginsIn: { l: 0.22, r: 0.16, t: 0.04, b: 0.04 }, sz: 13.5, bold: true }),
        ox.rect('Takeaway accent', { x: tb.x, y: tb.y, w: 0.06, h: tb.h }, { fill: tk.accentPrimary }),
      )
    }
  }
  const chromeSlide = { ...slide, source: slide.source || slide.chart?.source || '', takeaway: '' }
  const chromeManifest = slide.layout === 'image' && variant === 'full-bleed' && manifest?.brand?.watermark
    ? { ...manifest, brand: { ...manifest.brand, watermark: '' } }
    : manifest
  shapes.push(renderSlideChromePptx(chromeSlide, index, total, effTheme, langId, chromeManifest, allocId))
  return shapes.join('')
}

export const MEDIA_CSS = `
.slide--image,.slide--image-left,.slide--image-right,.slide--chart,.slide--chart-split{padding:0;align-items:center}
.slide--image .slide-inner,.slide--image-left .slide-inner,.slide--image-right .slide-inner,.slide--chart .slide-inner,.slide--chart-split .slide-inner{width:100%;display:flex;justify-content:center}
.media-canvas{position:relative;width:min(100vw,177.7778vh);height:min(100vh,56.25vw);container-type:inline-size}
.media-kicker,.media-title,.media-image,.media-body,.media-chart,.media-caption,.media-takeaway{position:absolute;margin:0;max-width:none;box-sizing:border-box}
.media-kicker{font-size:1.05cqw;line-height:1.2;margin:0}
.media-title{font-size:2.95cqw;font-weight:750;line-height:1.18;letter-spacing:-.015em;display:flex;align-items:center;overflow-wrap:anywhere}
.media-title--bleed{position:static;color:#F8FAFC;text-shadow:0 2px 14px rgba(0,0,0,.45);padding:0;z-index:3}
.media-bleed-copy{position:absolute;z-index:3;display:flex;flex-direction:column;justify-content:flex-end;gap:.5cqw;margin:0;box-sizing:border-box}
.media-subtitle--bleed{margin:0;font-size:1.52cqw;line-height:1.38;color:rgba(248,250,252,.86);text-shadow:0 1px 10px rgba(0,0,0,.48)}
.media-bleed-scrim{position:absolute;left:0;right:0;bottom:0;height:48%;background:linear-gradient(180deg,rgba(6,11,22,0) 0%,rgba(6,11,22,.62) 48%,rgba(6,11,22,.88) 100%);pointer-events:none;z-index:2}
.media-image--brief{overflow:visible;padding:0;border:0;background:transparent}.media-image{overflow:hidden}
.media-image--framed{border-radius:12px;background:var(--surface1,var(--panel));border:1px solid var(--hairline,color-mix(in srgb,var(--muted) 28%,transparent));padding:.45cqw}
.media-image--framed img{border-radius:8px}.media-image--bleed{border-radius:0}.media-image img{width:100%;height:100%;display:block}
.media-image figcaption{position:absolute;left:.8cqw;right:.8cqw;bottom:.7cqw;padding:.35cqw .7cqw;border-radius:6px;background:color-mix(in srgb,var(--bg) 84%,transparent);color:var(--fg);font-size:1.05cqw}
.media-body{display:flex;flex-direction:column;justify-content:center;gap:.9cqw;font-size:1.68cqw;line-height:1.5;overflow-wrap:anywhere}
.media-lead{margin:0;font-size:1.82cqw;line-height:1.45;color:var(--ink-secondary,var(--muted));border-left:3px solid var(--accent);padding-left:.85cqw}
.media-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:.68cqw}
.media-list li{position:relative;padding-left:1.5cqw;margin:0}.media-list li::before{content:"";position:absolute;left:0;top:.55em;width:.44em;height:.44em;border-radius:2px;background:var(--accent)}
.media-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.9em;padding:.08em .36em;border-radius:4px;background:var(--surface2,var(--panel))}
.media-insights{display:flex;flex-direction:column;justify-content:space-between;gap:.8cqw}
.media-insight-card{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:.25cqw;padding:.85cqw 1.1cqw;border-radius:10px;background:var(--surface1,var(--panel));border:1px solid var(--hairline,color-mix(in srgb,var(--muted) 28%,transparent))}
.media-insight-tag{font-size:.92cqw;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--accent-text,var(--accent))}
.media-insight-val{font-size:2.25cqw;font-weight:800;line-height:1.05;font-variant-numeric:tabular-nums;color:var(--accent-text,var(--accent))}
.media-insight-val small{font-size:.52em;font-weight:600;margin-left:.22em;color:var(--muted)}
.media-insight-head{font-size:1.36cqw;font-weight:700;line-height:1.25;color:var(--fg)}.media-insight-text{margin:0;font-size:1.22cqw;line-height:1.38;color:var(--ink-secondary,var(--muted))}
.media-caption{color:var(--muted);font-size:1.12cqw;line-height:1.3}
.media-takeaway{display:flex;align-items:center;gap:.65cqw;padding:.45cqw 1.15cqw;border-radius:var(--radius-sm,8px);background:var(--accent-soft,var(--surface1,var(--panel)));border:1px solid var(--hairline,color-mix(in srgb,var(--muted) 28%,transparent));border-left:5px solid var(--accent);font-size:1.28cqw;font-weight:700;color:var(--fg)}
.media-takeaway .takeaway-arrow{color:var(--accent-text,var(--accent));font-size:1.1em;line-height:1}
.media-source{position:absolute;left:4.65%;bottom:2.6%;max-width:65%;font-size:clamp(10px,.95cqw,13px);color:var(--muted)}
.media-footer-bar{position:absolute;left:4.875%;right:4.875%;bottom:2.3%;z-index:4;display:flex;align-items:center;gap:16px;font-size:clamp(10px,.95cqw,13px);color:var(--muted);font-variant-numeric:tabular-nums;min-width:0}
.media-footer-bar .brand-footer,.media-footer-bar .media-source{position:static;left:auto;bottom:auto;max-width:none;font-size:inherit;color:inherit;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.media-footer-bar .brand-footer{max-width:44%;flex-shrink:1}.media-footer-bar .brand-footer + .media-source{margin-left:auto;text-align:right}
.media-footer-bar .slide-folio{margin-left:auto;white-space:nowrap;flex-shrink:0}.media-footer-bar .brand-footer + .media-source + .slide-folio{margin-left:16px}
.media-canvas.is-bleed .media-footer-bar{color:rgba(248,250,252,.82)}
.native-chart{width:100%;height:100%;font-family:var(--font-body);font-variant-numeric:tabular-nums}
.chart-data{position:absolute;top:0;left:0;width:1px;height:1px;margin:0;padding:0;border:0;overflow:hidden;clip-path:inset(50%)}
.brand-logo{position:absolute;right:5.2%;top:2.2%;width:7.1%;height:5.4%;object-fit:contain;pointer-events:none;z-index:4}
.brand-footer{position:absolute;left:4.875%;bottom:2.8%;max-width:65%;font-size:clamp(10px,.95cqw,14px);color:var(--muted)}
body.printing .brand-footer,body.printing .media-source{display:block}
.media-title--ruled{border-bottom:1px solid var(--hairline);padding-bottom:.4cqw}.media-title--editorial{border-bottom:1px solid var(--hairline);padding-bottom:.3cqw}
.media-title--gov{border-bottom:2px solid var(--accent);box-shadow:0 4px 0 0 var(--bg),0 5.5px 0 0 var(--accent2);padding-bottom:.4cqw}
.media-kicker--pill{display:inline-flex;align-items:center;width:auto!important;height:auto!important;background:var(--accent-soft);padding:.28cqw 1cqw;border-radius:99px}
.media-consulting-tracker{position:absolute;right:4.875%;top:5.4%;background:var(--accent-soft);border:1px solid var(--accent);padding:.28cqw .9cqw;font-size:.92cqw;margin:0}
.media-editorial-bar{position:absolute;left:4.875%;right:4.875%;top:2.8%;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--hairline);padding-bottom:.35cqw;font-size:.95cqw;color:var(--muted)}
.media-kicker-inline{margin:0!important;font-size:.95cqw}
.media-beamer-band{position:absolute;left:0;right:0;top:0;min-height:17%;height:auto;background:var(--surface1,var(--panel));border-bottom:2.5px solid var(--accent);padding:1cqw 4.875%;display:flex;flex-direction:column;justify-content:center;gap:.25cqw;box-sizing:border-box;z-index:3}
.media-kicker-band{margin:0!important;font-size:.92cqw}.media-title-band{margin:0;font-size:2.45cqw;font-weight:750;line-height:1.15;color:var(--fg)}
.media-beamer-status{position:absolute;left:0;right:0;bottom:0;height:6%;background:var(--surface1,var(--panel));border-top:1px solid var(--hairline);padding:0 4.875%;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;font-size:.92cqw;color:var(--muted);font-variant-numeric:tabular-nums}
.media-beamer-mid{text-align:center;font-weight:600;color:var(--ink-secondary)}.media-beamer-right{text-align:right;font-weight:700;color:var(--accent-text)}
.slide[data-chrome="consulting-classic"] .media-image--framed,.slide[data-chrome="consulting-classic"] .media-insight-card{border-radius:0;border-left:3.5px solid var(--accent)}
.slide[data-chrome="consulting-classic"] .media-takeaway{background:transparent;border:0;border-top:1.5px solid var(--accent);border-radius:0;padding:.45cqw 0 0}
.slide[data-chrome="keynote-spatial"] .media-image--framed,.slide[data-chrome="keynote-spatial"] .media-insight-card{border:0;border-radius:18px}
.slide[data-chrome="keynote-spatial"] .media-takeaway{background:transparent;border:0;justify-content:center;text-align:center;color:var(--ink-secondary);font-weight:500}
.slide[data-chrome="editorial-folio"] .media-image--framed,.slide[data-chrome="editorial-folio"] .media-insight-card{border-radius:0}
.slide[data-chrome="editorial-folio"] .media-takeaway{background:transparent;border:0;border-top:1px solid var(--hairline);border-radius:0;padding:.45cqw 0 0}
.slide[data-chrome="academic-minimal"] .media-takeaway{background:transparent;border:0;border-top:1px solid var(--accent);border-bottom:1px solid var(--hairline);border-radius:0;padding:.35cqw 0}
.slide[data-chrome="academic-minimal"] .media-canvas .slide-folio{display:none}
`
