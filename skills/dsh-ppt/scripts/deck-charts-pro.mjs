/**
 * deck-charts-pro.mjs —— 四大商业分析与咨询矢量图表引擎（零外部依赖）：
 *   1. quadrant（魔力象限 / BCG 气泡矩阵）
 *   2. radar（多维能力雷达图）
 *   3. dumbbell（麦肯锡哑铃对比图 / Before→After）
 *   4. heatmap（热力图矩阵）
 */

import { relativeLuminance, mixHex } from './deck-themes.mjs'
import {
  roundRectAdj,
  escapeHtml,
  stripInlineMarkdown,
  ooxmlCustGeomShape,
  computeBadgePillWidth,
  createOoxmlCtx,
} from './deck-chrome.mjs'

export const PRO_CHART_LAYOUTS = new Set(['quadrant', 'radar', 'dumbbell', 'heatmap'])

const parseNum = (raw, fallback = NaN) => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const m = /-?\d+(?:\.\d+)?/.exec(String(raw ?? '').replace(/[,，%％$¥€£\s]/g, '').replace(/[+＋]/g, ''))
  return m ? Number(m[0]) : fallback
}

const fmtNum = (v, unit = '') => {
  if (!Number.isFinite(v)) return '—'
  const r = Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1)
  return unit ? r + unit : r
}

const polyCmds = (pts) =>
  pts.map((p, i) => (i === 0 ? `<a:moveTo><a:pt x="${Math.round(p.x)}" y="${Math.round(p.y)}"/></a:moveTo>` : `<a:lnTo><a:pt x="${Math.round(p.x)}" y="${Math.round(p.y)}"/></a:lnTo>`)).join('') + '<a:close/>'

// ---------------------------------------------------------------------------
// 1. 数据模型解析（Quadrant / Radar / Dumbbell / Heatmap）
// ---------------------------------------------------------------------------

export function computeQuadrantModel(slide, langEn = false) {
  let pts = []
  if (Array.isArray(slide.items) && slide.items.length) {
    pts = slide.items.map((it, i) => {
      const x = parseNum(it.x ?? it.start, NaN), y = parseNum(it.y ?? it.value, NaN), sz = parseNum(it.size ?? it.span, 36)
      return Number.isFinite(x) && Number.isFinite(y)
        ? { title: stripInlineMarkdown(it.title || it.tag || `Item ${i + 1}`), tag: stripInlineMarkdown(it.tag || ''), x, y, size: Number.isFinite(sz) ? Math.max(8, sz) : 36, status: it.status || (i === 0 ? 'accent' : 'neutral') }
        : null
    }).filter(Boolean)
  } else if (Array.isArray(slide.rows) && slide.rows.length >= 2) {
    pts = slide.rows.slice(1).map((r, i) => {
      const x = parseNum(r[1], NaN), y = parseNum(r[2], NaN), sz = parseNum(r[3], 36)
      return Number.isFinite(x) && Number.isFinite(y)
        ? { title: stripInlineMarkdown(r[0] || `Item ${i + 1}`), tag: '', x, y, size: Number.isFinite(sz) ? Math.max(8, sz) : 36, status: i === 0 ? 'accent' : 'neutral' }
        : null
    }).filter(Boolean)
  }
  if (!pts.length) pts = [
    { title: langEn ? 'Our Platform' : '本平台', x: 82, y: 84, size: 78, status: 'accent' },
    { title: langEn ? 'Vendor A' : '竞品 A', x: 66, y: 68, size: 58, status: 'neutral' },
    { title: langEn ? 'Vendor B' : '竞品 B', x: 34, y: 74, size: 46, status: 'neutral' },
    { title: langEn ? 'Vendor C' : '竞品 C', x: 72, y: 36, size: 40, status: 'neutral' },
    { title: langEn ? 'Legacy Tool' : '传统方案', x: 26, y: 28, size: 52, status: 'negative' },
  ]
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), sizes = pts.map((p) => p.size)
  const xMin = Math.min(0, ...xs), xMax = Math.max(100, ...xs), yMin = Math.min(0, ...ys), yMax = Math.max(100, ...ys)
  const sMin = Math.min(...sizes), sMax = Math.max(...sizes)
  return {
    points: pts.slice(0, 12).map((p) => ({
      ...p,
      nx: Math.max(0.06, Math.min(0.94, (p.x - xMin) / Math.max(1e-6, xMax - xMin))),
      ny: Math.max(0.08, Math.min(0.92, (p.y - yMin) / Math.max(1e-6, yMax - yMin))),
      ns: sMax === sMin ? 0.55 : (p.size - sMin) / Math.max(1e-6, sMax - sMin),
    })),
    quadrants: Array.isArray(slide.quadrants) && slide.quadrants.length === 4
      ? slide.quadrants.map((q) => stripInlineMarkdown(q))
      : (langEn ? ['Challengers', 'Leaders', 'Niche Players', 'Visionaries'] : ['挑战者', '领导者', '特定领域', '远见者']),
    xLabel: stripInlineMarkdown(slide.xLabel || (langEn ? 'Completeness of Vision →' : '战略前瞻性与产品完整度 →')),
    yLabel: stripInlineMarkdown(slide.yLabel || (langEn ? 'Ability to Execute ↑' : '工程交付与规模化执行力 ↑')),
  }
}

export function computeRadarModel(slide, langEn = false) {
  let axes = [], series = []
  if (Array.isArray(slide.rows) && slide.rows.length >= 4 && Array.isArray(slide.rows[0]) && slide.rows[0].length >= 2) {
    const sNames = slide.rows[0].slice(1, 4).map((h, i) => stripInlineMarkdown(h || `Series ${i + 1}`))
    const body = slide.rows.slice(1, 9)
    axes = body.map((r, i) => stripInlineMarkdown(r[0] || `Axis ${i + 1}`))
    series = sNames.map((name, si) => ({ name, values: body.map((r) => Math.max(0, parseNum(r[si + 1], 0))) }))
  } else if (slide.chart && Array.isArray(slide.chart.categories) && Array.isArray(slide.chart.series) && slide.chart.categories.length >= 3) {
    axes = slide.chart.categories.slice(0, 8).map((c) => stripInlineMarkdown(c))
    series = slide.chart.series.slice(0, 3).map((s, si) => ({ name: stripInlineMarkdown(s.name || `Series ${si + 1}`), values: axes.map((_, ai) => Math.max(0, parseNum(s.values?.[ai], 0))) }))
  } else if (Array.isArray(slide.items) && slide.items.length >= 3) {
    const list = slide.items.slice(0, 8)
    axes = list.map((it, i) => stripInlineMarkdown(it.title || it.tag || `Axis ${i + 1}`))
    series = [{ name: langEn ? 'Target' : '核心方案', values: list.map((it) => Math.max(0, parseNum(it.after ?? it.value, 75))) }]
    if (list.some((it) => Number.isFinite(parseNum(it.before, NaN)))) {
      series.push({ name: langEn ? 'Baseline' : '行业基线', values: list.map((it) => Math.max(0, parseNum(it.before, 50))) })
    }
  } else {
    axes = langEn ? ['Throughput', 'Latency', 'Reliability', 'Security', 'Cost Efficiency', 'Ecosystem'] : ['推理吞吐', '响应延迟', '高可用性', '安全合规', '成本效率', '生态兼容']
    series = [
      { name: langEn ? 'Our Platform' : '本平台', values: [94, 91, 96, 92, 88, 86] },
      { name: langEn ? 'Industry Avg' : '行业均值', values: [70, 68, 76, 72, 64, 74] },
    ]
  }
  const rawMax = Math.max(10, ...series.flatMap((s) => s.values))
  const maxVal = rawMax <= 5 ? 5 : rawMax <= 10 ? 10 : rawMax <= 100 ? 100 : Math.ceil(rawMax / 10) * 10
  return { axes, series, maxVal }
}

export function computeDumbbellModel(slide, langEn = false) {
  let rows = []
  let beforeLabel = langEn ? 'Before' : '优化前', afterLabel = langEn ? 'After' : '优化后'
  if (Array.isArray(slide.items) && slide.items.length) {
    rows = slide.items.slice(0, 7).map((it, i) => {
      const b = parseNum(it.before ?? it.start, NaN), a = parseNum(it.after ?? it.value, NaN)
      if (!Number.isFinite(b) || !Number.isFinite(a)) return null
      const diff = a - b, unit = stripInlineMarkdown(it.unit || '')
      return {
        title: stripInlineMarkdown(it.title || it.tag || `Metric ${i + 1}`), before: b, after: a, unit,
        delta: stripInlineMarkdown(it.delta || `${diff >= 0 ? '+' : ''}${fmtNum(diff, unit)}`),
        status: it.status || (diff >= 0 ? 'positive' : 'negative'),
      }
    }).filter(Boolean)
  } else if (Array.isArray(slide.rows) && slide.rows.length >= 2) {
    if (slide.rows[0]?.[1]) beforeLabel = stripInlineMarkdown(slide.rows[0][1])
    if (slide.rows[0]?.[2]) afterLabel = stripInlineMarkdown(slide.rows[0][2])
    rows = slide.rows.slice(1, 8).map((r, i) => {
      const b = parseNum(r[1], NaN), a = parseNum(r[2], NaN)
      if (!Number.isFinite(b) || !Number.isFinite(a)) return null
      const unit = /(%|pp|ms|s|x|×|亿|万)/.exec(String(r[2] ?? r[1] ?? ''))?.[1] || '', diff = a - b
      return {
        title: stripInlineMarkdown(r[0] || `Metric ${i + 1}`), before: b, after: a, unit,
        delta: r[3] ? stripInlineMarkdown(r[3]) : `${diff >= 0 ? '+' : ''}${fmtNum(diff, unit)}`,
        status: diff >= 0 ? 'positive' : 'negative',
      }
    }).filter(Boolean)
  }
  if (!rows.length) rows = [
    { title: langEn ? 'Automation Rate' : '核心流程自动化率', before: 38, after: 84, unit: '%', delta: '+46pp', status: 'positive' },
    { title: langEn ? 'First-Pass Yield' : '一次交付达标率', before: 64, after: 93, unit: '%', delta: '+29pp', status: 'positive' },
    { title: langEn ? 'Unit Cost Index' : '单笔处理成本指数', before: 92, after: 54, unit: '', delta: '-41%', status: 'accent' },
    { title: langEn ? 'User Adoption' : '活跃部门渗透率', before: 45, after: 89, unit: '%', delta: '+44pp', status: 'positive' },
  ]
  const allVals = rows.flatMap((r) => [r.before, r.after])
  const lo = Math.min(...allVals), hi = Math.max(...allVals)
  // CE-12 guard: relative scale floor prevents IEEE-754 ULP collapse when |lo| ≈ |hi| >= 1e16
  const scaleFloor = Math.max(1, Math.abs(lo) * 1e-6, Math.abs(hi) * 1e-6)
  const rawSpan = Math.max(scaleFloor, hi - lo)
  const paddedLo = lo >= 0 ? Math.max(0, lo - rawSpan * 0.12) : lo - rawSpan * 0.12
  const paddedHi = hi + rawSpan * 0.10
  const roughStep = Math.max(1e-6, (paddedHi - paddedLo) / 4)
  const mag = 10 ** Math.floor(Math.log10(roughStep)), norm = roughStep / mag
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag
  let minVal = Math.floor(paddedLo / step) * step
  if (lo >= 0 && minVal < 0) minVal = 0
  let maxVal = Math.ceil(paddedHi / step) * step
  if (hi <= 100 && lo >= 0 && hi > 50 && maxVal > 100 && maxVal <= 160) { minVal = 0; maxVal = 100 }
  if (!(maxVal > minVal)) maxVal = minVal + scaleFloor
  const span = maxVal - minVal, is0To100 = maxVal === 100 && minVal === 0
  const count = step > 0 ? Math.round(span / (is0To100 ? 25 : step)) : 0
  const finalStep = is0To100 ? 25 : (count >= 3 && count <= 6 ? step : span / 4)
  const ticks = []
  if (Number.isFinite(finalStep) && finalStep > 0 && minVal + finalStep > minVal) {
    for (let v = minVal, iter = 0; v <= maxVal + finalStep * 0.01 && iter < 20; v += finalStep, iter += 1) {
      ticks.push(Math.abs(v) < 1e-9 ? 0 : +v.toFixed(2))
      if (v + finalStep === v) break
    }
  }
  if (ticks.length < 2) {
    ticks.length = 0
    for (let i = 0; i <= 4; i += 1) {
      const v = minVal + span * (i / 4)
      ticks.push(Math.abs(v) < 1e-9 ? 0 : +v.toFixed(2))
    }
  }
  return { rows, minVal, maxVal: Math.max(minVal + 5, maxVal), ticks, beforeLabel, afterLabel }
}

export function computeHeatmapModel(slide, langEn = false) {
  const rawRows = Array.isArray(slide.rows) && slide.rows.length >= 2 ? slide.rows : (langEn
    ? [['Region \\ Quarter', 'Q1', 'Q2', 'Q3', 'Q4'], ['North America', 72, 81, 88, 95], ['Europe', 64, 70, 79, 86], ['APAC', 58, 74, 85, 93], ['LatAm', 41, 49, 57, 68]]
    : [['区域 \\ 季度', 'Q1', 'Q2', 'Q3', 'Q4'], ['华东大区', 78, 84, 91, 97], ['华南大区', 68, 75, 83, 90], ['华北大区', 62, 69, 77, 85], ['海外新兴', 44, 56, 71, 88]])
  const corner = stripInlineMarkdown(rawRows[0]?.[0] || '')
  const colHeaders = rawRows[0].slice(1, 9).map((c) => stripInlineMarkdown(c))
  const rowLabels = rawRows.slice(1, 8).map((r) => stripInlineMarkdown(r[0] || ''))
  const matrix = rawRows.slice(1, 8).map((r) => colHeaders.map((_, ci) => {
    const raw = stripInlineMarkdown(r[ci + 1] ?? ''), num = parseNum(raw, NaN)
    return { raw: raw || (Number.isFinite(num) ? fmtNum(num) : '—'), num }
  }))
  const nums = matrix.flat().map((c) => c.num).filter(Number.isFinite)
  const minVal = nums.length ? Math.min(...nums) : 0, maxVal = nums.length ? Math.max(...nums) : 100
  return { corner, colHeaders, rowLabels, matrix, minVal, maxVal, diverging: minVal < 0 && maxVal > 0 }
}

function heatCellColor(num, model, tk) {
  if (!Number.isFinite(num)) return tk.surface1
  if (model.diverging) {
    const t = Math.max(-1, Math.min(1, num / Math.max(Math.abs(model.minVal), Math.abs(model.maxVal), 1e-6)))
    return mixHex(tk.surface1, t >= 0 ? tk.positive : tk.negative, 0.14 + Math.abs(t) * 0.82)
  }
  const t = model.maxVal === model.minVal ? 0.5 : (num - model.minVal) / (model.maxVal - model.minVal)
  return mixHex(tk.surface1, tk.accentPrimary, 0.08 + Math.max(0, Math.min(1, t)) * 0.86)
}

const bubbleColor = (p, idx, tk) =>
  p.status === 'positive' ? tk.positive : p.status === 'negative' ? tk.negative : p.status === 'accent' ? tk.accentPrimary : (tk.chartSeries?.[idx % tk.chartSeries.length] || tk.accentSecondary)

// ---------------------------------------------------------------------------
// 2. PPTX 原生 DrawingML 渲染器
// ---------------------------------------------------------------------------

export function renderProChartSlideBodyPptx(slide, ctx) {
  const layout = slide.layout
  if (!PRO_CHART_LAYOUTS.has(layout)) return null
  const { theme, langAttr, chromeCfg, nextId, bodyTopY, bodyH } = ctx
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg), tk = theme.tokens, langEn = langAttr === 'en-US'
  const shapes = []

  if (layout === 'quadrant') {
    const model = computeQuadrantModel(slide, langEn)
    const plotX = 1.24, plotY = bodyTopY + 0.08, plotW = 11.35, plotH = Math.max(2.6, bodyH - 0.56)
    const midX = plotX + plotW / 2, midY = plotY + plotH / 2
    shapes.push(
      ox.rect('Quadrant Frame', { x: plotX, y: plotY, w: plotW, h: plotH }, { preset: 'roundRect', adj: roundRectAdj(plotW, plotH, Math.min(8, chromeCfg.cardRadiusPx)), fill: tk.surface1, stroke: tk.hairline, strokePt: 0.9 }),
      ox.rect('Quadrant Leader Zone', { x: midX, y: plotY, w: plotW / 2, h: plotH / 2 }, { fill: tk.accentSoft, fillAlpha: theme.dark ? 0.35 : 0.62 }),
      ox.line('Quadrant Mid V', { x: midX, y: plotY }, { x: midX, y: plotY + plotH }, { color: tk.hairline, widthPt: 1.0, dash: 'dash' }),
      ox.line('Quadrant Mid H', { x: plotX, y: midY }, { x: plotX + plotW, y: midY }, { color: tk.hairline, widthPt: 1.0, dash: 'dash' }),
    )
    const corners = [
      [plotX + 0.14, plotY + 0.10, 'l', false], [plotX + plotW - 2.34, plotY + 0.10, 'r', true],
      [plotX + 0.14, plotY + plotH - 0.36, 'l', false], [plotX + plotW - 2.34, plotY + plotH - 0.36, 'r', false],
    ]
    model.quadrants.forEach((ql, qi) => {
      const [x, y, align, accent] = corners[qi]
      shapes.push(ox.text(`Quadrant Corner ${qi + 1}`, { x, y, w: 2.2, h: 0.28 }, ql.toUpperCase(), { sz: 10.5, color: accent ? tk.accentText : tk.inkMuted, bold: true, heading: true, align, spc: 100 }))
    })
    const padX = 0.72, padY = 0.68, innerW = Math.max(2.0, plotW - padX * 2), innerH = Math.max(1.4, plotH - padY * 2)
    model.points.forEach((p, idx) => {
      const cx = plotX + padX + p.nx * innerW, cy = plotY + padY + (1 - p.ny) * innerH, r = 0.17 + p.ns * 0.21
      const isFocal = idx === 0 || p.status === 'accent'
      shapes.push(ox.ellipse(`Quadrant Bubble ${idx + 1}`, { x: cx - r, y: cy - r, w: r * 2, h: r * 2 }, { fill: bubbleColor(p, idx, tk), fillAlpha: isFocal ? 0.90 : 0.76, stroke: tk.canvas, strokePt: isFocal ? 2.0 : 1.25 }))
      const lblW = Math.min(2.35, Math.max(1.15, computeBadgePillWidth(p.title, 11.5, 2.4, 1.0)))
      const lblY = cy - r - 0.30 < plotY + 0.38 ? Math.min(plotY + plotH - 0.34, cy + r + 0.05) : cy - r - 0.29
      const lblX = Math.max(plotX + 0.10, Math.min(plotX + plotW - lblW - 0.10, cx - lblW / 2))
      shapes.push(ox.text(`Quadrant Label ${idx + 1}`, { x: lblX, y: lblY, w: lblW, h: 0.26 }, p.title, { sz: isFocal ? 12 : 11, color: idx === 0 ? tk.inkPrimary : (isFocal ? tk.accentText : tk.inkPrimary), bold: isFocal, heading: true, align: 'ctr' }))
    })
    shapes.push(
      ox.text('Quadrant X Axis', { x: plotX, y: plotY + plotH + 0.08, w: plotW, h: 0.30 }, model.xLabel, { sz: 11.5, color: tk.inkSecondary, bold: true, align: 'ctr' }),
      ox.text('Quadrant Y Axis', { x: 0.62, y: plotY, w: 0.44, h: plotH }, model.yLabel, { vert: 'vert270', sz: 11, color: tk.inkSecondary, bold: true, align: 'ctr' }),
    )
    return shapes.join('')
  }

  if (layout === 'radar') {
    const model = computeRadarModel(slide, langEn), n = model.axes.length
    const legendY = bodyTopY + 0.02, cx = 6.6667, cy = bodyTopY + 0.54 + (bodyH - 0.64) / 2, maxR = Math.min(1.94, (bodyH - 1.52) / 2)
    const seriesCols = [tk.accentPrimary, tk.accentSecondary, tk.positive], legW = 2.25
    let lx = cx - (model.series.length * legW) / 2
    model.series.forEach((s, si) => {
      shapes.push(
        ox.ellipse(`Radar Legend Swatch ${si + 1}`, { x: lx, y: legendY + 0.08, w: 0.16, h: 0.16 }, { fill: seriesCols[si % seriesCols.length] }),
        ox.text(`Radar Legend Label ${si + 1}`, { x: lx + 0.22, y: legendY, w: legW - 0.26, h: 0.30 }, s.name, { sz: 12, color: tk.inkPrimary, bold: si === 0 }),
      )
      lx += legW
    })
    const polar = (i, f) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return { x: cx + Math.cos(a) * maxR * f, y: cy + Math.sin(a) * maxR * f, cos: Math.cos(a) } }
    const gridBox = { x: cx - maxR, y: cy - maxR, w: maxR * 2, h: maxR * 2 }, SCALE = 10000
    const rel = (pt) => ({ x: ((pt.x - gridBox.x) / gridBox.w) * SCALE, y: ((pt.y - gridBox.y) / gridBox.h) * SCALE })
    ;[1.0, 0.75, 0.5, 0.25].forEach((f, gi) => {
      shapes.push(ooxmlCustGeomShape(nextId(), `Radar Ring ${gi + 1}`, gridBox, polyCmds(Array.from({ length: n }, (_, i) => rel(polar(i, f)))), {
        pathW: SCALE, pathH: SCALE, fill: gi === 0 ? tk.surface1 : '', fillAlpha: gi === 0 ? 0.52 : 1, stroke: tk.hairline, strokePt: gi === 0 ? 1.0 : 0.75,
      }))
    })
    for (let i = 0; i < n; i += 1) {
      const tip = polar(i, 1.0), lp = polar(i, 1.18), align = lp.cos > 0.22 ? 'l' : lp.cos < -0.22 ? 'r' : 'ctr', lw = 2.05
      const lxPos = align === 'l' ? lp.x - 0.04 : align === 'r' ? lp.x - lw + 0.04 : lp.x - lw / 2
      shapes.push(
        ox.line(`Radar Spoke ${i + 1}`, { x: cx, y: cy }, { x: tip.x, y: tip.y }, { color: tk.hairline, widthPt: 0.65 }),
        ox.text(`Radar Axis ${i + 1}`, { x: lxPos, y: lp.y - 0.16, w: lw, h: 0.34 }, model.axes[i], { sz: 12.5, color: tk.inkPrimary, bold: true, heading: true, align }),
      )
    }
    ;[0.5, 0.75, 1.0].forEach((f, ri) => {
      const rp = polar(0, f)
      shapes.push(ox.text(`Radar Tick ${ri + 1}`, { x: rp.x + 0.06, y: rp.y - 0.11, w: 0.44, h: 0.20 }, fmtNum(model.maxVal * f), { sz: 8.5, color: tk.inkMuted, lang: 'en-US' }))
    })
    ;[...model.series].map((s, si) => ({ s, si })).reverse().forEach(({ s, si }) => {
      const col = seriesCols[si % seriesCols.length]
      const pts = s.values.map((v, i) => polar(i, Math.max(0.05, Math.min(1, v / model.maxVal))))
      shapes.push(ooxmlCustGeomShape(nextId(), `Radar Series ${si + 1}`, gridBox, polyCmds(pts.map(rel)), {
        pathW: SCALE, pathH: SCALE, fill: col, fillAlpha: si === 0 ? 0.24 : 0.13, stroke: col, strokePt: si === 0 ? 2.4 : 1.5,
      }))
      pts.forEach((pt, pi) => shapes.push(ox.ellipse(`Radar Dot ${si + 1}-${pi + 1}`, { x: pt.x - 0.065, y: pt.y - 0.065, w: 0.13, h: 0.13 }, { fill: col, stroke: tk.canvas, strokePt: 1.15 })))
    })
    return shapes.join('')
  }

  if (layout === 'dumbbell') {
    const model = computeDumbbellModel(slide, langEn)
    const labelW = 2.75, deltaW = 1.36, trackX = 0.62 + labelW + 0.24, trackW = 12.09 - labelW - deltaW - 0.82
    const legendY = bodyTopY + 0.02, areaTop = bodyTopY + 0.42, areaH = Math.max(2.2, bodyH - 0.84), rowH = areaH / model.rows.length
    shapes.push(
      ox.ellipse('Dumbbell Leg Dot B', { x: trackX, y: legendY + 0.06, w: 0.16, h: 0.16 }, { fill: tk.canvas, stroke: tk.inkMuted, strokePt: 1.6 }),
      ox.text('Dumbbell Leg Txt B', { x: trackX + 0.22, y: legendY, w: 1.45, h: 0.28 }, model.beforeLabel, { sz: 11.5, color: tk.inkMuted, bold: true }),
      ox.ellipse('Dumbbell Leg Dot A', { x: trackX + 1.80, y: legendY + 0.06, w: 0.16, h: 0.16 }, { fill: tk.accentPrimary }),
      ox.text('Dumbbell Leg Txt A', { x: trackX + 2.02, y: legendY, w: 1.65, h: 0.28 }, model.afterLabel, { sz: 11.5, color: tk.accentText, bold: true }),
    )
    const mapX = (v) => trackX + ((v - model.minVal) / Math.max(1e-6, model.maxVal - model.minVal)) * trackW
    const tickVals = model.ticks?.length >= 2 ? model.ticks : [0, 0.25, 0.5, 0.75, 1].map((f) => model.minVal + f * (model.maxVal - model.minVal))
    tickVals.forEach((tv, ti) => {
      const gx = mapX(tv)
      shapes.push(
        ox.line(`Dumbbell Grid ${ti}`, { x: gx, y: areaTop }, { x: gx, y: areaTop + areaH }, { color: tk.hairline, widthPt: 0.6, dash: ti === 0 ? 'solid' : 'dash' }),
        ox.text(`Dumbbell Tick ${ti}`, { x: gx - 0.45, y: areaTop + areaH + 0.06, w: 0.90, h: 0.26 }, fmtNum(tv), { sz: 10.5, color: tk.inkMuted, lang: 'en-US', align: 'ctr' }),
      )
    })
    const placeVal = (px, w, cy, leftSide) => {
      if (leftSide && px - trackX < w + 0.14) return { x: Math.max(trackX, px - 0.10), y: cy - 0.39, w, h: 0.26, align: 'l' }
      if (!leftSide && trackX + trackW - px < w + 0.14) return { x: Math.min(trackX + trackW - w, px - w + 0.12), y: cy - 0.39, w, h: 0.26, align: 'r' }
      return { x: leftSide ? px - w - 0.16 : px + 0.18, y: cy - 0.15, w, h: 0.30, align: leftSide ? 'r' : 'l' }
    }
    model.rows.forEach((r, idx) => {
      const cy = areaTop + (idx + 0.5) * rowH, bx = mapX(r.before), ax = mapX(r.after)
      const col = r.status === 'negative' ? tk.negative : r.status === 'positive' ? tk.positive : tk.accentPrimary
      const dotR = 0.115, bLeft = bx <= ax, bTxt = fmtNum(r.before, r.unit), aTxt = fmtNum(r.after, r.unit)
      const bBox = placeVal(bx, Math.max(0.68, Math.min(1.15, bTxt.length * 0.13 + 0.16)), cy, bLeft)
      const aBox = placeVal(ax, Math.max(0.70, Math.min(1.15, aTxt.length * 0.13 + 0.18)), cy, !bLeft)
      shapes.push(
        ox.text(`Dumbbell Label ${idx + 1}`, { x: 0.62, y: cy - 0.24, w: labelW, h: 0.48 }, r.title, { sz: 13.5, bold: true, heading: true, align: 'r' }),
        ox.line(`Dumbbell Track ${idx + 1}`, { x: trackX, y: cy }, { x: trackX + trackW, y: cy }, { color: tk.hairline, widthPt: 0.75 }),
        ox.rect(`Dumbbell Bridge ${idx + 1}`, { x: Math.min(bx, ax), y: cy - 0.045, w: Math.max(0.06, Math.abs(ax - bx)), h: 0.09 }, { preset: 'roundRect', adj: 50000, fill: col, fillAlpha: 0.85 }),
        ox.ellipse(`Dumbbell Before ${idx + 1}`, { x: bx - dotR, y: cy - dotR, w: dotR * 2, h: dotR * 2 }, { fill: tk.canvas, stroke: tk.inkMuted, strokePt: 2.0 }),
        ox.ellipse(`Dumbbell After ${idx + 1}`, { x: ax - dotR - 0.015, y: cy - dotR - 0.015, w: (dotR + 0.015) * 2, h: (dotR + 0.015) * 2 }, { fill: col, stroke: tk.canvas, strokePt: 1.25 }),
        ox.text(`Dumbbell Val B ${idx + 1}`, bBox, bTxt, { sz: 11, color: tk.inkMuted, bold: true, lang: 'en-US', align: bBox.align }),
        ox.text(`Dumbbell Val A ${idx + 1}`, aBox, aTxt, { sz: 11.5, color: col, bold: true, heading: true, lang: 'en-US', align: aBox.align }),
        ox.pill(`Dumbbell Delta ${idx + 1}`, { x: 12.71 - deltaW, y: cy - 0.17, w: deltaW, h: 0.34 }, r.delta, { fill: tk.surface1, stroke: col, strokePt: 0.8, sz: 11.5, color: col, heading: true, lang: 'en-US', marginsIn: { l: 0.04, r: 0.04, t: 0.01, b: 0.01 } }),
      )
    })
    return shapes.join('')
  }

  // heatmap
  const model = computeHeatmapModel(slide, langEn), cols = model.colHeaders.length, rows = model.rowLabels.length
  const rowLabelW = Math.min(2.45, Math.max(1.65, 12.09 * 0.18)), headH = 0.44, legendH = 0.36, gap = 0.06
  const gridX = 0.62 + rowLabelW + 0.12, gridW = 12.09 - rowLabelW - 0.12, gridY = bodyTopY + legendH + headH + 0.06, gridH = Math.max(2.1, bodyH - legendH - headH - 0.12)
  const cellW = (gridW - gap * (cols - 1)) / Math.max(1, cols), cellH = (gridH - gap * (rows - 1)) / Math.max(1, rows)
  const rampW = 2.6, rampX = 12.71 - rampW, rampY = bodyTopY + 0.04, segW = (rampW - 0.78) / 6
  shapes.push(ox.text('Heatmap Scale Low', { x: rampX - 0.82, y: rampY, w: 0.74, h: 0.24 }, fmtNum(model.minVal), { sz: 10, color: tk.inkMuted, lang: 'en-US', align: 'r' }))
  for (let si = 0; si < 6; si += 1) {
    shapes.push(ox.rect(`Heatmap Legend ${si + 1}`, { x: rampX + si * segW, y: rampY + 0.04, w: segW - 0.02, h: 0.16 }, { fill: heatCellColor(model.minVal + (si / 5) * (model.maxVal - model.minVal), model, tk) }))
  }
  shapes.push(ox.text('Heatmap Scale High', { x: rampX + rampW - 0.72, y: rampY, w: 0.72, h: 0.24 }, fmtNum(model.maxVal), { sz: 10, bold: true, lang: 'en-US' }))
  if (model.corner) shapes.push(ox.text('Heatmap Corner', { x: 0.62, y: bodyTopY + legendH, w: rowLabelW, h: headH }, model.corner, { sz: 11.5, color: tk.inkMuted, bold: true, align: 'r', marginsIn: { l: 0, r: 0.06, t: 0, b: 0 } }))
  model.colHeaders.forEach((ch, ci) => shapes.push(ox.text(`Heatmap Col ${ci + 1}`, { x: gridX + ci * (cellW + gap), y: bodyTopY + legendH, w: cellW, h: headH }, ch, { sz: 13, bold: true, heading: true, align: 'ctr' })))
  model.matrix.forEach((rowCells, ri) => {
    const ry = gridY + ri * (cellH + gap)
    shapes.push(ox.text(`Heatmap Row ${ri + 1}`, { x: 0.62, y: ry, w: rowLabelW, h: cellH }, model.rowLabels[ri], { sz: 13, bold: true, heading: true, align: 'r', marginsIn: { l: 0, r: 0.06, t: 0, b: 0 } }))
    rowCells.forEach((cell, ci) => {
      const bg = heatCellColor(cell.num, model, tk), darkBg = relativeLuminance(bg) < 0.36
      const isPeak = Number.isFinite(cell.num) && cell.num === model.maxVal
      shapes.push(ox.text(`Heatmap Cell ${ri + 1}-${ci + 1}`, { x: gridX + ci * (cellW + gap), y: ry, w: cellW, h: cellH }, cell.raw, {
        preset: 'roundRect', adj: roundRectAdj(cellW, cellH, Math.min(8, Math.max(4, chromeCfg.cardRadiusPx))),
        fill: bg, stroke: isPeak ? mixHex(tk.accentPrimary, '#000000', 0.24) : '', strokePt: isPeak ? 1.5 : 0,
        marginsIn: { l: 0.04, r: 0.04, t: 0.02, b: 0.02 }, sz: cols >= 7 ? 12.5 : 14.5, color: darkBg ? '#FFFFFF' : '#0F172A', bold: isPeak || darkBg, heading: true, lang: 'en-US', align: 'ctr',
      }))
    })
  })
  return shapes.join('')
}

// ---------------------------------------------------------------------------
// 3. HTML SVG 双端同构渲染器
// ---------------------------------------------------------------------------

export function renderProChartSlideBodyHtml(slide, ctx = {}) {
  const layout = slide.layout
  if (!PRO_CHART_LAYOUTS.has(layout)) return null
  const { theme, langId } = ctx, tk = theme.tokens, langEn = langId === 'en'

  if (layout === 'quadrant') {
    const model = computeQuadrantModel(slide, langEn)
    const W = 960, H = 430, px = 86, py = 18, pw = W - 110, ph = H - 62, mx = px + pw / 2, my = py + ph / 2
    const bubbles = model.points.map((p, idx) => {
      const cx = px + 56 + p.nx * (pw - 112), cy = py + 50 + (1 - p.ny) * (ph - 100), r = 14 + p.ns * 18
      const isFocal = idx === 0 || p.status === 'accent', ly = cy - r - 20 < py + 30 ? Math.min(py + ph - 12, cy + r + 17) : cy - r - 9
      return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${bubbleColor(p, idx, tk)}" fill-opacity="${isFocal ? 0.90 : 0.76}" stroke="${tk.canvas}" stroke-width="${isFocal ? 2.5 : 1.5}"/>` +
        `<text x="${cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="${isFocal ? 13 : 12}" font-weight="${isFocal ? 700 : 600}" fill="${idx === 0 ? tk.inkPrimary : (isFocal ? tk.accentText : tk.inkPrimary)}">${escapeHtml(p.title)}</text>`
    }).join('')
    const qCoords = [[px + 14, py + 22, '', tk.inkMuted], [px + pw - 14, py + 22, ' text-anchor="end"', tk.accentText], [px + 14, py + ph - 12, '', tk.inkMuted], [px + pw - 14, py + ph - 12, ' text-anchor="end"', tk.inkMuted]]
    const qLabels = model.quadrants.map((q, i) => `<text x="${qCoords[i][0]}" y="${qCoords[i][1]}"${qCoords[i][2]} font-size="11" font-weight="700" letter-spacing="1" fill="${qCoords[i][3]}">${escapeHtml(q.toUpperCase())}</text>`).join('')
    return `<div class="pro-chart-wrap"><svg class="pro-chart-svg quadrant-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(slide.title || 'Quadrant chart')}"><rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="10" fill="${tk.surface1}" stroke="${tk.hairline}" stroke-width="1.2"/><rect x="${mx}" y="${py}" width="${pw / 2}" height="${ph / 2}" fill="${tk.accentSoft}" fill-opacity="${theme.dark ? 0.35 : 0.65}"/><line x1="${mx}" y1="${py}" x2="${mx}" y2="${py + ph}" stroke="${tk.hairline}" stroke-width="1.2" stroke-dasharray="5 4"/><line x1="${px}" y1="${my}" x2="${px + pw}" y2="${my}" stroke="${tk.hairline}" stroke-width="1.2" stroke-dasharray="5 4"/>${qLabels}${bubbles}<text x="${mx}" y="${H - 12}" text-anchor="middle" font-size="12.5" font-weight="700" fill="${tk.inkSecondary}">${escapeHtml(model.xLabel)}</text><text x="26" y="${my}" text-anchor="middle" font-size="12" font-weight="700" fill="${tk.inkSecondary}" transform="rotate(-90 26 ${my})">${escapeHtml(model.yLabel)}</text></svg></div>`
  }

  if (layout === 'radar') {
    const model = computeRadarModel(slide, langEn), n = model.axes.length
    const W = 880, H = 430, cx = W / 2, cy = H / 2 + 16, maxR = 152, cols = [tk.accentPrimary, tk.accentSecondary, tk.positive]
    const pt = (i, f) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return { x: cx + Math.cos(a) * maxR * f, y: cy + Math.sin(a) * maxR * f, cos: Math.cos(a) } }
    const rings = [1, 0.75, 0.5, 0.25].map((f, gi) => `<polygon points="${Array.from({ length: n }, (_, i) => pt(i, f)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="${gi === 0 ? tk.surface1 : 'none'}" fill-opacity="0.45" stroke="${tk.hairline}" stroke-width="${gi === 0 ? 1.3 : 0.9}"/>`).join('')
    const spokes = model.axes.map((ax, i) => {
      const tip = pt(i, 1), lbl = pt(i, 1.18), anchor = lbl.cos > 0.2 ? 'start' : lbl.cos < -0.2 ? 'end' : 'middle'
      return `<line x1="${cx}" y1="${cy}" x2="${tip.x.toFixed(1)}" y2="${tip.y.toFixed(1)}" stroke="${tk.hairline}" stroke-width="0.9"/><text x="${lbl.x.toFixed(1)}" y="${(lbl.y + 4).toFixed(1)}" text-anchor="${anchor}" font-size="13" font-weight="700" fill="${tk.inkPrimary}">${escapeHtml(ax)}</text>`
    }).join('')
    const polys = model.series.map((s, si) => {
      const col = cols[si % cols.length], pts = s.values.map((v, i) => pt(i, Math.max(0.05, Math.min(1, v / model.maxVal))))
      return `<polygon points="${pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="${col}" fill-opacity="${si === 0 ? 0.24 : 0.14}" stroke="${col}" stroke-width="${si === 0 ? 2.6 : 1.8}"/>${pts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="${col}" stroke="${tk.canvas}" stroke-width="1.5"/>`).join('')}`
    }).join('')
    const legend = model.series.map((s, si) => `<span class="pro-leg-item"><i style="background:${cols[si % cols.length]}"></i>${escapeHtml(s.name)}</span>`).join('')
    return `<div class="pro-chart-wrap"><div class="pro-leg-bar">${legend}</div><svg class="pro-chart-svg radar-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(slide.title || 'Radar chart')}">${rings}${spokes}${polys}</svg></div>`
  }

  if (layout === 'dumbbell') {
    const model = computeDumbbellModel(slide, langEn)
    const W = 960, H = Math.max(290, model.rows.length * 64 + 68), lx = 215, rx = W - 125, tw = rx - lx, top = 26, rowH = (H - 64) / model.rows.length
    const mapX = (v) => lx + ((v - model.minVal) / Math.max(1e-6, model.maxVal - model.minVal)) * tw
    const tickVals = model.ticks?.length >= 2 ? model.ticks : [0, 0.25, 0.5, 0.75, 1].map((f) => model.minVal + f * (model.maxVal - model.minVal))
    const grids = tickVals.map((val, ti) => {
      const gx = mapX(val)
      return `<line x1="${gx.toFixed(1)}" y1="${top}" x2="${gx.toFixed(1)}" y2="${H - 36}" stroke="${tk.hairline}" stroke-dasharray="${ti === 0 ? '' : '4 4'}"/><text x="${gx.toFixed(1)}" y="${H - 14}" text-anchor="middle" font-size="11.5" fill="${tk.inkMuted}">${escapeHtml(fmtNum(val))}</text>`
    }).join('')
    const svgLbl = (px, cy, leftSide) => {
      if (leftSide && px - lx < 68) return [Math.max(lx, px - 4), cy - 15, 'start']
      if (!leftSide && rx - px < 68) return [Math.min(rx, px + 4), cy - 15, 'end']
      return [leftSide ? px - 14 : px + 14, cy + 4, leftSide ? 'end' : 'start']
    }
    const rowsSvg = model.rows.map((r, idx) => {
      const cy = top + (idx + 0.5) * rowH, bx = mapX(r.before), ax = mapX(r.after)
      const col = r.status === 'negative' ? tk.negative : r.status === 'positive' ? tk.positive : tk.accentPrimary
      const bLeft = bx <= ax, [bX, bY, bAn] = svgLbl(bx, cy, bLeft), [aX, aY, aAn] = svgLbl(ax, cy, !bLeft)
      return `<text x="${lx - 18}" y="${(cy + 5).toFixed(1)}" text-anchor="end" font-size="14" font-weight="700" fill="${tk.inkPrimary}">${escapeHtml(r.title)}</text>` +
        `<line x1="${lx}" y1="${cy.toFixed(1)}" x2="${rx}" y2="${cy.toFixed(1)}" stroke="${tk.hairline}" stroke-width="1"/>` +
        `<line x1="${bx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${ax.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${col}" stroke-width="6" stroke-linecap="round" stroke-opacity="0.85"/>` +
        `<circle cx="${bx.toFixed(1)}" cy="${cy.toFixed(1)}" r="8" fill="${tk.canvas}" stroke="${tk.inkMuted}" stroke-width="2.5"/>` +
        `<circle cx="${ax.toFixed(1)}" cy="${cy.toFixed(1)}" r="9" fill="${col}" stroke="${tk.canvas}" stroke-width="2"/>` +
        `<text x="${bX.toFixed(1)}" y="${bY.toFixed(1)}" text-anchor="${bAn}" font-size="12" font-weight="700" fill="${tk.inkMuted}">${escapeHtml(fmtNum(r.before, r.unit))}</text>` +
        `<text x="${aX.toFixed(1)}" y="${aY.toFixed(1)}" text-anchor="${aAn}" font-size="12.5" font-weight="800" fill="${col}">${escapeHtml(fmtNum(r.after, r.unit))}</text>` +
        `<rect x="${rx + 18}" y="${(cy - 13).toFixed(1)}" width="94" height="26" rx="13" fill="${tk.surface1}" stroke="${col}" stroke-width="1.2"/>` +
        `<text x="${rx + 65}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="${col}">${escapeHtml(r.delta)}</text>`
    }).join('')
    return `<div class="pro-chart-wrap"><div class="pro-leg-bar"><span class="pro-leg-item"><i class="is-hollow" style="border-color:${tk.inkMuted}"></i>${escapeHtml(model.beforeLabel)}</span><span class="pro-leg-item"><i style="background:${tk.accentPrimary}"></i>${escapeHtml(model.afterLabel)}</span></div><svg class="pro-chart-svg dumbbell-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(slide.title || 'Dumbbell chart')}">${grids}${rowsSvg}</svg></div>`
  }

  // heatmap
  const model = computeHeatmapModel(slide, langEn)
  const rampStops = Array.from({ length: 6 }, (_, si) => `<i style="background:${heatCellColor(model.minVal + (si / 5) * (model.maxVal - model.minVal), model, tk)}"></i>`).join('')
  const headHtml = `<div class="hm-corner">${escapeHtml(model.corner)}</div>` + model.colHeaders.map((c) => `<div class="hm-col">${escapeHtml(c)}</div>`).join('')
  const rowsHtml = model.matrix.map((rowCells, ri) =>
    `<div class="hm-row-lbl">${escapeHtml(model.rowLabels[ri])}</div>` + rowCells.map((cell) => {
      const bg = heatCellColor(cell.num, model, tk), fg = relativeLuminance(bg) < 0.36 ? '#FFFFFF' : '#0F172A'
      return `<div class="hm-cell${Number.isFinite(cell.num) && cell.num === model.maxVal ? ' is-peak' : ''}" style="background:${bg};color:${fg}">${escapeHtml(cell.raw)}</div>`
    }).join('')
  ).join('')
  return `<div class="pro-chart-wrap"><div class="hm-legend"><span>${escapeHtml(fmtNum(model.minVal))}</span><span class="hm-ramp">${rampStops}</span><strong>${escapeHtml(fmtNum(model.maxVal))}</strong></div><div class="hm-grid" style="grid-template-columns:minmax(110px,1.25fr) repeat(${model.colHeaders.length},minmax(0,1fr))">${headHtml}${rowsHtml}</div></div>`
}

export const PRO_CHARTS_CSS = `
/* Phase 7 Pinnacle Analyst Charts: Quadrant, Radar, Dumbbell & Heatmap */
.pro-chart-wrap{display:flex;flex-direction:column;gap:10px;width:100%;align-items:center}
.pro-chart-svg{width:100%;max-height:460px;height:auto;display:block}
.pro-leg-bar{display:flex;gap:18px;align-items:center;justify-content:center;font-size:13px;font-weight:600;color:var(--ink-secondary)}
.pro-leg-item{display:inline-flex;align-items:center;gap:7px}
.pro-leg-item i{width:11px;height:11px;border-radius:50%;display:inline-block}
.pro-leg-item i.is-hollow{background:var(--bg);border:2.2px solid var(--muted)}
.hm-legend{display:flex;align-items:center;gap:8px;align-self:flex-end;font-size:12px;color:var(--muted)}
.hm-legend strong{color:var(--fg)}
.hm-ramp{display:inline-flex;gap:2px}
.hm-ramp i{width:22px;height:12px;border-radius:2px;display:block}
.hm-grid{display:grid;gap:6px;width:100%;align-items:stretch}
.hm-corner,.hm-col,.hm-row-lbl{display:flex;align-items:center;font-family:var(--font-heading);font-weight:700;font-size:clamp(12px,1.2vw,15px);color:var(--fg)}
.hm-corner,.hm-row-lbl{justify-content:flex-end;padding-right:10px}
.hm-corner{color:var(--muted);font-size:12px}
.hm-col{justify-content:center;padding:6px 4px}
.hm-cell{display:flex;align-items:center;justify-content:center;min-height:clamp(42px,5.2vw,66px);border-radius:calc(var(--radius) * .6);font-family:var(--font-heading);font-weight:700;font-size:clamp(14px,1.4vw,18px);font-variant-numeric:tabular-nums}
.hm-cell.is-peak{outline:2px solid var(--fg);outline-offset:-2px}
`
