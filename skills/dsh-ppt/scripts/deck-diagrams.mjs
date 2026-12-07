/**
 * deck-diagrams.mjs —— 10 套咨询与工程图示编译器（零外部依赖）：
 * gantt / architecture / harvey / tam / org / marimekko / sankey / value-chain / swot / process。
 */

import { relativeLuminance, mixHex, ensureContrast, bestContrastInk } from './deck-themes.mjs'
import {
  CANVAS_IN,
  ZERO_MARGINS,
  roundRectAdj,
  escapeHtml,
  stripInlineMarkdown,
  renderInlineHtml,
  measureEmWidth,
  computeTextFit,
  resolveEffectiveItems,
  VALID_STATUS,
  statusPalette,
  isNumericCell,
  ooxmlCustGeomShape,
  computeBadgePillWidth,
  createOoxmlCtx,
} from './deck-chrome.mjs'

export const DIAGRAM_LAYOUTS = new Set(['gantt', 'architecture', 'harvey', 'tam', 'org', 'marimekko', 'sankey', 'value-chain', 'swot', 'process'])

// ---------------------------------------------------------------------------
// 1. Harvey Balls 评估矩阵
// ---------------------------------------------------------------------------

const HARVEY_MAP = {
  full: { kind: 'harvey', pct: 100, label: '100%' }, '100%': { kind: 'harvey', pct: 100, label: '100%' }, '●': { kind: 'harvey', pct: 100, label: '100%' },
  '75%': { kind: 'harvey', pct: 75, label: '75%' }, '◕': { kind: 'harvey', pct: 75, label: '75%' },
  '50%': { kind: 'harvey', pct: 50, label: '50%' }, half: { kind: 'harvey', pct: 50, label: '50%' }, '◑': { kind: 'harvey', pct: 50, label: '50%' },
  '25%': { kind: 'harvey', pct: 25, label: '25%' }, '◔': { kind: 'harvey', pct: 25, label: '25%' },
  '0%': { kind: 'harvey', pct: 0, label: '0%' }, none: { kind: 'harvey', pct: 0, label: '0%' }, '○': { kind: 'harvey', pct: 0, label: '0%' },
  yes: { kind: 'check', ok: true, label: '✓' }, '✓': { kind: 'check', ok: true, label: '✓' },
  no: { kind: 'check', ok: false, label: '✗' }, '✗': { kind: 'check', ok: false, label: '✗' },
}

export function parseHarveyValue(rawCell) {
  const clean = stripInlineMarkdown(String(rawCell ?? '')).trim()
  return HARVEY_MAP[clean] || HARVEY_MAP[clean.toLowerCase()] || null
}

function findHarveyOursCol(headerRow, cols) {
  const hit = headerRow.findIndex((h) => /ours|本方案|我们|dsh|推荐|self|\bour\b/i.test(stripInlineMarkdown(h)))
  return hit >= 0 ? hit : (cols >= 3 ? cols - 1 : -1)
}

function harveyRowsFrom(slide) {
  const items = resolveEffectiveItems(slide)
  return Array.isArray(slide.rows) && slide.rows.length
    ? slide.rows
    : items.length
      ? [['评估维度', '行业基线', '本方案 / Ours'], ...items.map((it) => [it.title || '', it.delta || '50%', it.value || 'full'])]
      : [['维度', '本方案 / Ours'], ['能力项', 'full']]
}

function renderHarveyBallPptx(parsed, cx, cy, sz, isOurs, ox) {
  const tk = ox.tk, box = { x: cx - sz / 2, y: cy - sz / 2, w: sz, h: sz }
  const fillCol = isOurs ? tk.accentPrimary : tk.inkPrimary
  if (parsed.kind === 'check') {
    return ox.text('Harvey Check', box, parsed.ok ? '✓' : '✗', {
      preset: 'ellipse', fill: parsed.ok ? (isOurs ? tk.accentPrimary : tk.positive) : tk.surface2,
      stroke: parsed.ok ? '' : tk.hairline, strokePt: 0.75, sz: 11.5, color: parsed.ok ? '#FFFFFF' : tk.inkMuted, bold: true, align: 'ctr', lh: 1.0,
    })
  }
  if (parsed.pct === 100) return ox.ellipse('Harvey 100', box, { fill: fillCol, stroke: fillCol, strokePt: 1.0 })
  const ring = ox.ellipse('Harvey Ring', box, { fill: isOurs ? tk.accentSoft : tk.canvas, stroke: parsed.pct === 0 ? (isOurs ? tk.accentPrimary : tk.inkMuted) : fillCol, strokePt: 1.25 })
  if (parsed.pct === 0) return ring
  const endAng = parsed.pct === 25 ? 21600000 : parsed.pct === 50 ? 5400000 : 10800000
  return ring + ox.rect('Harvey Slice', box, { preset: 'pie', adjs: { adj1: 16200000, adj2: endAng }, fill: fillCol })
}

export function renderHarveyMatrixPptx(slide, area, nextIdFn, chromeCfg, theme, langAttr) {
  const ox = createOoxmlCtx(nextIdFn, theme, langAttr, chromeCfg), tk = theme.tokens
  const safeRows = harveyRowsFrom(slide).slice(0, 9), cols = Math.max(2, ...safeRows.map((r) => r.length))
  const headerRow = Array.from({ length: cols }, (_, c) => String(safeRows[0]?.[c] ?? ''))
  const oursCol = findHarveyOursCol(headerRow, cols)
  const firstW = Math.min(4.6, Math.max(2.8, area.w * (cols <= 3 ? 0.44 : 0.34))), otherW = (area.w - firstW) / Math.max(1, cols - 1)
  const colXs = [], colWs = []
  for (let c = 0, cx = area.x; c < cols; c += 1) { const w = c === 0 ? firstW : otherW; colXs.push(cx); colWs.push(w); cx += w }
  const rowH = Math.min(0.62, Math.max(0.40, area.h / Math.max(1, safeRows.length)))
  const startY = area.y + Math.max(0, (area.h - rowH * safeRows.length) / 2)
  const cellPreset = chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect', shapes = []

  safeRows.forEach((row, ri) => {
    const isH = ri === 0, y = startY + ri * rowH
    for (let c = 0; c < cols; c += 1) {
      const cellText = String(row[c] ?? ''), isOurs = c === oursCol, x = colXs[c], w = colWs[c]
      const fill = isH ? (isOurs ? tk.accentPrimary : tk.surface2) : (isOurs ? tk.accentSoft : (ri % 2 === 0 ? tk.surface1 : tk.canvas))
      shapes.push(ox.rect(`Harvey Cell ${ri}-${c}`, { x, y, w, h: rowH }, { preset: isH && c === 0 ? cellPreset : 'rect', adj: 0, fill, stroke: isOurs ? tk.accentPrimary : tk.hairline, strokePt: isOurs ? 0.75 : 0.5 }))
      const parsed = !isH && c > 0 ? parseHarveyValue(cellText) : null
      shapes.push(parsed
        ? renderHarveyBallPptx(parsed, x + w / 2, y + rowH / 2, Math.min(0.28, rowH * 0.56), isOurs, ox)
        : ox.text(`Harvey Text ${ri}-${c}`, { x: x + 0.08, y: y + 0.03, w: w - 0.16, h: rowH - 0.06 }, cellText, {
            marginsIn: { l: 0.04, r: 0.04, t: 0.01, b: 0.01 }, sz: isH ? 13.5 : (cols >= 6 ? 12 : 13.5),
            color: isH && isOurs ? tk.inkOnAccent : (isOurs ? tk.accentText : tk.inkPrimary), bold: isH || isOurs, align: c === 0 ? 'l' : 'ctr', heading: isH, lh: 1.18,
          }))
    }
  })
  return shapes.join('')
}

export function renderHarveyTableHtml(slide) {
  const rows = harveyRowsFrom(slide), cols = Math.max(2, ...rows.map((r) => r.length))
  const head = Array.from({ length: cols }, (_, c) => String(rows[0]?.[c] ?? '')), oursCol = findHarveyOursCol(head, cols)
  const cellHtml = (txt, isH, ci) => {
    const isOurs = ci === oursCol
    if (!isH && ci > 0) {
      const p = parseHarveyValue(txt)
      if (p) {
        return `<td class="harvey-cell${isOurs ? ' is-ours' : ''}">${p.kind === 'check'
          ? `<span class="harvey-check ${p.ok ? 'is-yes' : 'is-no'}" aria-label="${escapeHtml(p.label)}">${escapeHtml(p.label)}</span>`
          : `<span class="harvey-ball harvey-${p.pct}" title="${escapeHtml(p.label)}" aria-label="${escapeHtml(p.label)}"></span>`}</td>`
      }
    }
    const tag = isH ? 'th' : 'td'
    return `<${tag}${isOurs ? ' class="is-ours"' : isNumericCell(txt) ? ' class="num"' : ''}>${renderInlineHtml(txt)}</${tag}>`
  }
  return `<table class="deck-table harvey-table"><thead><tr>${head.map((c, i) => cellHtml(c, true, i)).join('')}</tr></thead><tbody>${
    rows.slice(1).map((r) => `<tr>${Array.from({ length: cols }, (_, i) => cellHtml(String(r[i] ?? ''), false, i)).join('')}</tr>`).join('')
  }</tbody></table>`
}

function monogramLetters(name) {
  const clean = stripInlineMarkdown(String(name ?? '')).replace(/\s*(?:博士|教授|先生|女士|院士|院长|主任|总|Ph\.?D\.?|M\.?D\.?|MBA).*$/i, '').trim()
  if (!clean) return 'T'
  if (/[\u4E00-\u9FFF]/.test(clean)) return clean.replace(/\s+/g, '').slice(0, 1)
  const p = clean.split(/\s+/).filter(Boolean)
  return (p.length >= 2 ? p[0][0] + p[1][0] : clean.slice(0, 2)).toUpperCase()
}

// ---------------------------------------------------------------------------
// 2. Marimekko / Mekko 市场份额矩阵
// ---------------------------------------------------------------------------

function extractNumberAndUnit(raw) {
  const s = stripInlineMarkdown(String(raw ?? '')).trim()
  if (!s) return { num: 0, unit: '', prefixSym: '', label: '', cleanTitle: '' }
  const pm = /[（(]\s*([¥$€£]?\s*[+-]?\d[\d,.]*)\s*([^)）]*)[)）]/.exec(s)
  const dm = !pm && /([¥$€£]?\s*[+-]?\d[\d,.]*)\s*([%％万亿元美元BmkMKTb]*)/.exec(s)
  const m = pm || dm
  if (!m) return { num: 0, unit: '', prefixSym: '', label: '', cleanTitle: s }
  const num = parseFloat(m[1].replace(/[¥$€£,\s]/g, '')), pre = /^[¥$€£]/.exec(m[1].trim())?.[0] ?? '', suf = m[2].trim()
  const cleanTitle = pm ? s.replace(pm[0], '').trim() : (s.replace(dm[0], '').replace(/^[·:：\-—\s]+|[·:：\-—\s]+$/g, '').trim() || s)
  return { num: Number.isFinite(num) ? Math.abs(num) : 0, unit: suf || pre, prefixSym: pre, label: m[1].trim() + suf, cleanTitle }
}

const OURS_SERIES_RE = /本方案|我们|ours|dsh|推荐|自有|\bour\b|\bself\b/i

function finalizeMarimekko(parsedCols, seriesNames, valMatrix) {
  const totalRaw = parsedCols.reduce((s, c) => s + (c.weight > 0 ? c.weight : 0), 0)
  const effW = parsedCols.map((c) => (totalRaw > 0 ? (c.weight > 0 ? c.weight : totalRaw / parsedCols.length * 0.35) : 100 / parsedCols.length))
  const wSum = effW.reduce((a, b) => a + b, 0) || 1
  const domUnit = parsedCols.find((c) => c.unit && c.unit !== '%')?.unit ?? ''
  const domPrefix = parsedCols.find((c) => c.prefixSym)?.prefixSym ?? ''
  let cx = 0
  const columns = parsedCols.map((col, ci) => {
    const widthRatio = effW[ci] / wSum, xRatio = cx; cx += widthRatio
    const vals = valMatrix[ci], colSum = vals.reduce((a, b) => a + b, 0) || 1
    let cy = 0
    const segments = seriesNames.map((sName, si) => {
      const heightRatio = vals[si] / colSum, seg = { seriesName: sName, seriesIndex: si, rawVal: vals[si], heightRatio, sharePct: Math.round(heightRatio * 100), yRatio: cy, isOurs: OURS_SERIES_RE.test(sName) }
      cy += heightRatio; return seg
    })
    return { title: col.title, weight: effW[ci], sizeLabel: col.sizeLabel || `${Math.round(widthRatio * 100)}%`, widthRatio, xRatio, segments }
  })
  const seriesSummary = seriesNames.map((name, si) => ({
    name, index: si, isOurs: OURS_SERIES_RE.test(name),
    weightedPct: Math.round(columns.reduce((acc, col) => acc + col.widthRatio * (col.segments[si]?.heightRatio ?? 0), 0) * 100),
  }))
  const totalLabel = totalRaw > 0
    ? `${domPrefix}${Number.isInteger(totalRaw) ? totalRaw.toLocaleString('en-US') : totalRaw.toFixed(1)}${domUnit && domUnit !== domPrefix ? ' ' + domUnit : ''}`
    : '100%'
  return { columns, seriesSummary, totalLabel, hasExplicitWeights: totalRaw > 0 }
}

export function computeMarimekkoModel(slide, langOrAttr = 'zh') {
  const isEn = langOrAttr === 'en' || langOrAttr === 'en-US'
  const rawRows = Array.isArray(slide.rows) ? slide.rows.filter((r) => Array.isArray(r) && r.length >= 2) : []
  if (rawRows.length >= 2) {
    const headerRow = rawRows[0].map((c) => stripInlineMarkdown(c)), colCount = Math.min(7, headerRow.length - 1)
    const cols = Array.from({ length: colCount }, (_, i) => {
      const cell = headerRow[i + 1] ?? `S${i + 1}`, e = extractNumberAndUnit(cell)
      return { title: e.cleanTitle || cell, weight: e.num, unit: e.unit, prefixSym: e.prefixSym, sizeLabel: e.label }
    })
    let startRow = 1
    if (rawRows.length >= 3) {
      const r1Cells = rawRows[1].slice(1, colCount + 1).map((c) => String(c ?? '')), r1Nums = r1Cells.map(extractNumberAndUnit)
      if (/规模|容量|体量|权重|总额|size|weight|tam|market|volume/i.test(stripInlineMarkdown(rawRows[1][0] ?? ''))
        || (cols.every((h) => h.weight <= 0) && !r1Cells.some((c) => /[%％]/.test(c)) && r1Nums.reduce((s, x) => s + x.num, 0) > 105)) {
        startRow = 2
        r1Nums.forEach((n, i) => { if (n.num > 0) Object.assign(cols[i], { weight: n.num, unit: n.unit || cols[i].unit, prefixSym: n.prefixSym || cols[i].prefixSym, sizeLabel: n.label }) })
      }
    }
    const sRows = rawRows.slice(startRow, startRow + 6)
    const sNames = sRows.map((r, i) => stripInlineMarkdown(r[0] || (isEn ? `Segment ${i + 1}` : `竞争方 ${i + 1}`)))
    const valMatrix = cols.map((_, ci) => sRows.map((r) => Math.max(0, extractNumberAndUnit(r[ci + 1] ?? '0').num)))
    return finalizeMarimekko(cols, sNames, valMatrix)
  }
  const rawItems = resolveEffectiveItems(slide).slice(0, 7)
  const items = rawItems.length ? rawItems : [
    { title: isEn ? 'Enterprise' : '政企市场', value: '450', unit: isEn ? 'B' : '亿', bullets: [isEn ? 'Ours: 42%' : '本方案: 42%', isEn ? 'Peer B: 33%' : '厂商B: 33%', isEn ? 'Others: 25%' : '其他: 25%'] },
    { title: isEn ? 'Finance' : '金融信创', value: '320', unit: isEn ? 'B' : '亿', bullets: [isEn ? 'Ours: 36%' : '本方案: 36%', isEn ? 'Peer B: 39%' : '厂商B: 39%', isEn ? 'Others: 25%' : '其他: 25%'] },
  ]
  const seriesOrder = []
  const ensure = (name) => { const k = name.trim(); if (!seriesOrder.includes(k) && seriesOrder.length < 6) seriesOrder.push(k) }
  const parsedCols = items.map((it, idx) => {
    const vi = extractNumberAndUnit(it.value ? it.value + (it.unit || '') : (it.title || ''))
    const rawSegs = Array.isArray(it.bullets) && it.bullets.length ? it.bullets : (it.text ? it.text.split(/\s*[|｜;；]\s*/) : [])
    const segPairs = rawSegs.map((line, li) => {
      const cl = stripInlineMarkdown(line)
      const kv = /^([^:：]+?)[：:\s]\s*([+-]?\d+(?:\.\d+)?)\s*[%％]?/.exec(cl) || /^(.+?)\s+([+-]?\d+(?:\.\d+)?)\s*[%％]$/.exec(cl)
      if (kv) { ensure(kv[1]); return { name: kv[1].trim(), val: Math.max(0, parseFloat(kv[2]) || 0) } }
      const fn = extractNumberAndUnit(cl), sn = fn.cleanTitle || (isEn ? `Tier ${li + 1}` : `份额 ${li + 1}`)
      ensure(sn); return { name: sn, val: fn.num > 0 ? fn.num : 100 / Math.max(1, rawSegs.length) }
    })
    if (!segPairs.length) {
      const d1 = isEn ? 'Ours' : '本方案', d2 = isEn ? 'Others' : '其他厂商', pv = vi.num > 0 && vi.unit === '%' ? Math.min(100, vi.num) : 45
      ensure(d1); ensure(d2); segPairs.push({ name: d1, val: pv }, { name: d2, val: Math.max(0, 100 - pv) })
    }
    return {
      title: it.value ? (it.title || `S${idx + 1}`) : (vi.cleanTitle || it.title || `S${idx + 1}`),
      weight: vi.unit !== '%' && vi.num > 0 ? vi.num : 0, unit: it.unit || (vi.unit !== '%' ? vi.unit : ''), prefixSym: vi.prefixSym,
      sizeLabel: it.value ? it.value + (it.unit || '') : (vi.unit !== '%' ? vi.label : ''), segPairs,
    }
  })
  const valMatrix = parsedCols.map((col) => seriesOrder.map((sn) => col.segPairs.find((p) => p.name === sn)?.val ?? 0))
  return finalizeMarimekko(parsedCols, seriesOrder, valMatrix)
}

function mekkoPalette(theme, summary) {
  const tk = theme.tokens
  const base = [tk.accentPrimary, tk.accentSecondary, mixHex(tk.accentPrimary, theme.dark ? '#94A3B8' : '#475569', 0.48),
    mixHex(tk.accentSecondary, theme.dark ? '#334155' : '#CBD5E1', 0.45), theme.dark ? '#334155' : '#CBD5E1', theme.dark ? '#1E293B' : '#E2E8F0']
  return summary.map((s, i) => {
    const fill = s.isOurs ? tk.accentPrimary : base[(i + (summary[0]?.isOurs ? 0 : 1)) % base.length]
    return { fill, ink: relativeLuminance(fill) < 0.40 ? '#FFFFFF' : '#0F172A' }
  })
}

function renderMarimekkoPptx(slide, area, nextIdFn, chromeCfg, theme, langAttr) {
  const ox = createOoxmlCtx(nextIdFn, theme, langAttr, chromeCfg), tk = theme.tokens, isEn = langAttr === 'en-US'
  const model = computeMarimekkoModel(slide, langAttr), pal = mekkoPalette(theme, model.seriesSummary), shapes = []
  const legendW = 2.34, gapL = 0.26, plotX = area.x, plotW = area.w - legendW - gapL, headH = 0.58, axisH = 0.38
  const gridY = area.y + headH + 0.04, gridH = Math.max(2.2, area.h - headH - axisH - 0.08)

  model.columns.forEach((col, ci) => {
    const cx = plotX + col.xRatio * plotW, cw = Math.max(0.28, col.widthRatio * plotW), narrow = cw < 0.95
    const hPt = cw >= 1.65 ? 11.5 : cw >= 1.15 ? 10 : cw >= 0.95 ? 9 : cw >= 0.60 ? 8 : 7.5
    shapes.push(ox.text(`Mekko Col Header ${ci + 1}`, { x: narrow ? cx : cx + 0.02, y: area.y, w: narrow ? cw : Math.max(0.24, cw - 0.04), h: headH }, [
      [col.title, { sz: hPt, bold: true, heading: true, align: 'ctr', lh: 1.12, sa: 1 }],
      [col.sizeLabel, { sz: narrow ? 7.5 : Math.max(8.5, hPt - 1), color: tk.accentText, bold: true, align: 'ctr', lh: 1.08 }],
    ], { anchor: 'b', marginsIn: { l: narrow ? 0 : 0.02, r: narrow ? 0 : 0.02, t: 0, b: 0.03 } }))
    col.segments.forEach((seg, si) => {
      if (seg.heightRatio <= 0.002) return
      const sy = gridY + seg.yRatio * gridH, sh = Math.max(0.04, seg.heightRatio * gridH), p = pal[si] ?? { fill: tk.surface2, ink: tk.inkPrimary }
      const twoL = sh >= 0.50 && cw >= 1.22, pctOnly = !twoL && sh >= 0.25 && cw >= 0.72, pct = `${seg.sharePct}%`
      const paras = twoL
        ? [ox.para(seg.seriesName, { sz: cw >= 1.6 ? 11 : 10, color: p.ink, bold: true, align: 'ctr', lh: 1.1, sa: 1 }), ox.para(pct, { sz: cw >= 1.6 ? 12 : 10.5, color: p.ink, bold: true, heading: true, align: 'ctr', lh: 1.05 })]
        : pctOnly ? [ox.para(pct, { sz: 10, color: p.ink, bold: true, heading: true, align: 'ctr', lh: 1.0 })] : []
      shapes.push(ox.rect(`Mekko Cell ${ci + 1}-${si + 1}`, { x: cx, y: sy, w: cw, h: sh }, { fill: p.fill, stroke: tk.canvas, strokePt: 1.5, anchor: 'ctr', autofit: false, marginsIn: { l: 0.04, r: 0.04, t: 0.02, b: 0.02 }, paragraphs: paras }))
    })
  })

  const axisY = gridY + gridH + 0.08
  shapes.push(ox.line('Mekko Width Axis', { x: plotX, y: axisY }, { x: plotX + plotW, y: axisY }, { color: tk.inkMuted, widthPt: 1.0 }))
  ;[0, 25, 50, 75, 100].forEach((t) => {
    const tx = plotX + (t / 100) * plotW, lw = 0.68
    shapes.push(
      ox.line(`Mekko Tick ${t}`, { x: tx, y: axisY }, { x: tx, y: axisY + 0.06 }, { color: tk.inkMuted, widthPt: 0.75 }),
      ox.text(`Mekko Tick Label ${t}`, { x: t === 0 ? tx : t === 100 ? tx - lw : tx - lw / 2, y: axisY + 0.07, w: lw, h: 0.24 }, `${t}%`, { sz: 9.5, color: tk.inkMuted, align: t === 0 ? 'l' : t === 100 ? 'r' : 'ctr', lh: 1.0 }),
    )
  })

  const legX = plotX + plotW + gapL, stepY = Math.min(0.46, Math.max(1.0, gridH - 1.24) / Math.max(1, model.seriesSummary.length))
  shapes.push(
    ox.card('Mekko Legend Card', { x: legX, y: gridY, w: legendW, h: gridH }, { fill: tk.surface1, focal: false }),
    ox.text('Mekko Total Summary', { x: legX + 0.16, y: gridY + 0.14, w: legendW - 0.32, h: 0.78 }, [
      [isEn ? 'TOTAL MARKET' : '总市场规模', { sz: 9.5, color: tk.inkMuted, bold: true, spc: 90, sa: 2 }],
      [model.totalLabel, { sz: 20, color: tk.accentText, bold: true, heading: true, lh: 1.1 }],
    ], { anchor: 't' }),
    ox.line('Mekko Legend Rule', { x: legX + 0.16, y: gridY + 0.98 }, { x: legX + legendW - 0.16, y: gridY + 0.98 }, { color: tk.hairline, widthPt: 0.75 }),
    ...model.seriesSummary.flatMap((s, i) => {
      const iy = gridY + 1.12 + i * stepY
      return [
        ox.rect(`Mekko Swatch ${i + 1}`, { x: legX + 0.18, y: iy + 0.08, w: 0.18, h: 0.18 }, { fill: (pal[i] ?? { fill: tk.surface2 }).fill, stroke: tk.hairline, strokePt: 0.5 }),
        ox.text(`Mekko Series Label ${i + 1}`, { x: legX + 0.44, y: iy, w: legendW - 0.58, h: 0.34 }, `${s.name}  **${s.weightedPct}%**`, { sz: 11, color: s.isOurs ? tk.accentText : tk.inkPrimary, bold: s.isOurs, lh: 1.15 }),
      ]
    }),
  )
  return shapes.join('')
}

function renderMarimekkoHtml(slide, theme, langId) {
  const isEn = langId === 'en', model = computeMarimekkoModel(slide, langId), pal = mekkoPalette(theme, model.seriesSummary)
  const heads = model.columns.map((c) => `<div class="mekko-col-head" style="flex:${c.widthRatio.toFixed(5)} 0 0%"><strong class="mekko-col-title">${escapeHtml(c.title)}</strong><span class="mekko-col-size">${escapeHtml(c.sizeLabel)}</span></div>`).join('')
  const cols = model.columns.map((c, ci) => `<div class="mekko-col" data-col-index="${ci}" style="flex:${c.widthRatio.toFixed(5)} 0 0%">${c.segments.filter((s) => s.heightRatio > 0.002).map((s) => {
    const p = pal[s.seriesIndex] ?? { fill: theme.tokens.surface2, ink: theme.tokens.inkPrimary }
    const full = s.heightRatio >= 0.14 && c.widthRatio >= 0.14, pct = s.heightRatio >= 0.07 && c.widthRatio >= 0.08
    return `<div class="mekko-cell${s.isOurs ? ' is-ours' : ''}" style="flex:${s.heightRatio.toFixed(5)} 0 0%;background:${p.fill};color:${p.ink}">${full ? `<span class="mekko-seg-name">${escapeHtml(s.seriesName)}</span>` : ''}${full || pct ? `<strong class="mekko-seg-pct">${s.sharePct}%</strong>` : ''}</div>`
  }).join('')}</div>`).join('')
  const leg = model.seriesSummary.map((s, i) => `<li class="${s.isOurs ? 'is-ours' : ''}"><span class="mekko-swatch" style="background:${(pal[i] ?? { fill: theme.tokens.surface2 }).fill}"></span><span class="mekko-leg-name">${escapeHtml(s.name)}</span><strong class="mekko-leg-pct">${s.weightedPct}%</strong></li>`).join('')
  return `<div class="mekko-board"><div class="mekko-main"><div class="mekko-headers">${heads}</div><div class="mekko-columns">${cols}</div><div class="mekko-axis"><span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%</span></div></div><aside class="surface-card mekko-legend"><div class="mekko-total"><span class="kicker">${isEn ? 'TOTAL MARKET' : '总市场规模'}</span><strong>${escapeHtml(model.totalLabel)}</strong></div><ul class="mekko-legend-list">${leg}</ul></aside></div>`
}

// ---------------------------------------------------------------------------
// 3. Sankey 桑基流向图（CE-10 垂直密度自适应夹紧，12+ 源节点零底边溢出）
// ---------------------------------------------------------------------------

function classifySankeyTone(name, explicit) {
  if (explicit && VALID_STATUS.has(explicit)) return explicit
  const s = String(name ?? '')
  if (/成本|费用|支出|损耗|流失|税|折旧|研发投入|营销|管理费|cost|cogs|opex|expense|tax|loss|churn/i.test(s)) return 'negative'
  if (/净利润|营业利润|毛利润|毛利|净利|盈余|自由现金流|留存|profit|income|ebitda|margin|fcf/i.test(s)) return 'positive'
  return 'accent'
}

export function computeSankeyLayout(slide, areaBox = { x: 0.62, y: 1.88, w: 12.09, h: 4.50 }, langOrAttr = 'zh') {
  const isEn = langOrAttr === 'en' || langOrAttr === 'en-US', rawEdges = []
  const effItems = resolveEffectiveItems(slide)
  if (effItems.length && effItems.some((it) => it.tag && it.title && !/^\d+$/.test(it.tag))) {
    for (const it of effItems) {
      const src = (it.tag || '').trim(), dst = (it.title || '').trim()
      if (!src || !dst || src === dst) continue
      const p = extractNumberAndUnit((it.value ?? '') + (it.unit ?? '')), val = p.num > 0 ? p.num : 10, unit = it.unit || p.unit || ''
      const valueLabel = it.value ? it.value + (it.unit && !String(it.value).endsWith(it.unit) ? it.unit : '') : (p.label || String(val))
      rawEdges.push({ source: src, target: dst, value: val, unit, valueLabel, delta: it.delta || '', status: it.status })
    }
  } else if (Array.isArray(slide.rows) && slide.rows.length >= 2) {
    const startIdx = isNumericCell(slide.rows[0]?.[2] ?? '') ? 0 : 1
    for (const r of slide.rows.slice(startIdx)) {
      const src = stripInlineMarkdown(r[0] ?? ''), dst = stripInlineMarkdown(r[1] ?? '')
      if (!src || !dst || src === dst) continue
      const p = extractNumberAndUnit(r[2] ?? '10')
      rawEdges.push({ source: src, target: dst, value: p.num > 0 ? p.num : 10, unit: p.unit, valueLabel: p.label || stripInlineMarkdown(r[2] ?? ''), delta: stripInlineMarkdown(r[3] ?? ''), status: undefined })
    }
  }
  if (!rawEdges.length) {
    rawEdges.push(...(isEn
      ? [{ source: 'Total Revenue', target: 'Gross Profit', value: 68.5, unit: 'B', valueLabel: '$68.5B', status: 'positive' },
         { source: 'Total Revenue', target: 'Cost of Revenue', value: 31.5, unit: 'B', valueLabel: '$31.5B', status: 'negative' },
         { source: 'Gross Profit', target: 'Operating Income', value: 34.5, unit: 'B', valueLabel: '$34.5B', status: 'positive' },
         { source: 'Gross Profit', target: 'R&D', value: 22.0, unit: 'B', valueLabel: '$22.0B', status: 'negative' },
         { source: 'Gross Profit', target: 'SG&A', value: 12.0, unit: 'B', valueLabel: '$12.0B', status: 'negative' }]
      : [{ source: '总营收', target: '毛利润', value: 68.5, unit: '亿', valueLabel: '68.5亿', status: 'positive' },
         { source: '总营收', target: '营业成本', value: 31.5, unit: '亿', valueLabel: '31.5亿', status: 'negative' },
         { source: '毛利润', target: '营业利润', value: 34.5, unit: '亿', valueLabel: '34.5亿', status: 'positive' },
         { source: '毛利润', target: '研发投入', value: 22.0, unit: '亿', valueLabel: '22.0亿', status: 'negative' },
         { source: '毛利润', target: '营销及管理', value: 12.0, unit: '亿', valueLabel: '12.0亿', status: 'negative' }]))
  }

  const nodeMap = new Map()
  const getNode = (name) => nodeMap.get(name) ?? nodeMap.set(name, { name, inEdges: [], outEdges: [], inSum: 0, outSum: 0, layer: 0, tone: 'accent', unit: '', delta: '' }).get(name)
  const edges = rawEdges.map((e) => {
    const u = getNode(e.source), v = getNode(e.target), obj = { ...e, sourceNode: u, targetNode: v }
    u.outEdges.push(obj); v.inEdges.push(obj); u.outSum += e.value; v.inSum += e.value
    if (!v.unit && e.unit) v.unit = e.unit; if (!u.unit && e.unit) u.unit = e.unit
    if (e.delta && !v.delta) v.delta = e.delta; if (e.status) v.tone = e.status
    return obj
  })
  const nodes = [...nodeMap.values()]
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let changed = false
    for (const e of edges) {
      if (e.targetNode.layer <= e.sourceNode.layer && e.sourceNode.layer < 3) {
        const nl = Math.min(3, e.sourceNode.layer + 1)
        if (nl > e.targetNode.layer) { e.targetNode.layer = nl; changed = true }
      }
    }
    if (!changed) break
  }
  const layerCount = Math.max(1, ...nodes.map((n) => n.layer)) + 1
  for (const n of nodes) {
    n.val = Math.max(n.inSum, n.outSum, 0.01)
    n.tone = classifySankeyTone(n.name, n.inEdges[0]?.status)
    const fmt = Number.isInteger(n.val) ? String(n.val) : n.val.toFixed(1).replace(/\.0$/, '')
    n.displayValue = n.inEdges.length === 1 && !n.outEdges.length && n.inEdges[0].valueLabel ? n.inEdges[0].valueLabel : fmt + (n.unit || '')
  }

  const layers = Array.from({ length: layerCount }, (_, l) => nodes.filter((n) => n.layer === l))
  const leftLabelW = 2.02, rightLabelW = 2.62, topPad = 0.46, botPad = 0.14
  const plotX = areaBox.x + leftLabelW, plotW = Math.max(3.6, areaBox.w - leftLabelW - rightLabelW)
  const plotY = areaBox.y + topPad, plotH = Math.max(2.0, areaBox.h - topPad - botPad), barW = 0.24
  // CE-10: adaptive gap & min height so dense columns (e.g. 12+ Layer-0 nodes + takeaway) stay strictly inside [plotY, plotY + plotH]
  const colGapFor = (col) => (col.length > 1 ? Math.min(0.30, Math.max(0.04, (plotH * 0.34) / (col.length - 1))) : 0.30)
  const minHFor = (col, gap) => Math.min(0.16, Math.max(0.05, (plotH - Math.max(0, col.length - 1) * gap) / Math.max(1, col.length * 1.25)))

  let ky = Infinity
  for (const col of layers) {
    if (!col.length) continue
    const gap = colGapFor(col), avail = Math.max(0.6, plotH * 0.86 - Math.max(0, col.length - 1) * gap)
    ky = Math.min(ky, avail / Math.max(col.reduce((s, n) => s + n.val, 0), 1e-6))
  }
  if (!Number.isFinite(ky) || ky <= 0) ky = 0.03

  const toneRank = (n) => (n.outEdges.length > 0 ? 0 : n.tone === 'positive' ? 1 : n.tone === 'accent' ? 2 : 3)
  const fitColHeights = (col, xPos) => {
    const gap = colGapFor(col), minH = minHFor(col, gap)
    const rawHs = col.map((n) => Math.max(minH, n.val * ky)), rawSum = rawHs.reduce((a, b) => a + b, 0)
    const maxBarsH = Math.max(0.4, plotH - Math.max(0, col.length - 1) * gap), scale = rawSum > maxBarsH ? maxBarsH / rawSum : 1
    col.forEach((n, i) => { n.x = xPos; n.w = barW; n.h = Math.max(0.04, rawHs[i] * scale) })
    return gap
  }

  layers[0].sort((a, b) => toneRank(a) - toneRank(b) || b.val - a.val)
  const gap0 = fitColHeights(layers[0], plotX)
  const totalH0 = layers[0].reduce((s, n) => s + n.h, 0) + Math.max(0, layers[0].length - 1) * gap0
  let cy = plotY + Math.max(0, (plotH - totalH0) / 2)
  for (const n of layers[0]) { n.y = cy; cy += n.h + gap0 }

  const assignOut = (col) => {
    for (const u of col) {
      u.outEdges.sort((a, b) => toneRank(a.targetNode) - toneRank(b.targetNode) || a.targetNode.layer - b.targetNode.layer)
      const scale = u.h / Math.max(u.outEdges.reduce((s, e) => s + e.value, 0) || u.val, u.val)
      let py = u.y
      for (const e of u.outEdges) { const eh = Math.max(0.02, e.value * scale); e.sy0 = py; e.sy1 = py + eh; py += eh }
    }
  }
  assignOut(layers[0])

  for (let l = 1; l < layerCount; l += 1) {
    const col = layers[l], colX = plotX + (l / Math.max(1, layerCount - 1)) * (plotW - barW), gap = fitColHeights(col, colX)
    for (const n of col) {
      const wSum = n.inEdges.reduce((s, e) => s + e.value, 0)
      n.idealY = wSum > 0 ? n.inEdges.reduce((s, e) => s + ((e.sy0 + e.sy1) / 2) * e.value, 0) / wSum - n.h / 2 : plotY
    }
    col.sort((a, b) => a.idealY - b.idealY || toneRank(a) - toneRank(b))
    let cur = plotY
    for (const n of col) { n.y = Math.max(cur, n.idealY); cur = n.y + n.h + gap }
    let bot = plotY + plotH
    for (let i = col.length - 1; i >= 0; i -= 1) {
      const n = col[i]
      if (n.y + n.h > bot) n.y = Math.max(plotY, bot - n.h)
      bot = n.y - gap
    }
    assignOut(col)
  }

  for (const v of nodes) {
    v.inEdges.sort((a, b) => a.sourceNode.y - b.sourceNode.y)
    const scale = v.h / Math.max(v.inEdges.reduce((s, e) => s + e.value, 0) || v.val, v.val)
    let py = v.y
    for (const e of v.inEdges) { const eh = Math.max(0.02, e.value * scale); e.ty0 = py; e.ty1 = py + eh; py += eh }
  }
  return { nodes, edges, layers, layerCount, areaBox, plotX, plotW, plotY, plotH, leftLabelW, rightLabelW }
}

const sankeyNodeColor = (n, theme) => {
  const tk = theme.tokens
  return n.layer === 0 ? tk.accentPrimary : n.tone === 'positive' ? tk.positive : n.tone === 'negative' ? tk.negative : n.tone === 'warning' ? tk.warning : tk.accentSecondary
}

function renderSankeyPptx(slide, area, nextIdFn, chromeCfg, theme, langAttr) {
  const ox = createOoxmlCtx(nextIdFn, theme, langAttr, chromeCfg), tk = theme.tokens
  const model = computeSankeyLayout(slide, area, langAttr), shapes = []
  const denseL0 = (model.layers[0]?.length ?? 0) >= 7
  const clampY = (y, h) => Math.max(area.y, Math.min(area.y + area.h - h, y))

  model.edges.forEach((e, idx) => {
    const x0 = e.sourceNode.x + e.sourceNode.w, rw = Math.max(0.08, e.targetNode.x - x0)
    const ry = Math.min(e.sy0, e.ty0), rh = Math.max(0.04, Math.max(e.sy1, e.ty1) - ry), S = 10000
    const sy0 = Math.round(((e.sy0 - ry) / rh) * S), sy1 = Math.round(((e.sy1 - ry) / rh) * S)
    const ty0 = Math.round(((e.ty0 - ry) / rh) * S), ty1 = Math.round(((e.ty1 - ry) / rh) * S)
    const pathXml = `<a:moveTo><a:pt x="0" y="${sy0}"/></a:moveTo><a:cubicBezTo><a:pt x="4600" y="${sy0}"/><a:pt x="5400" y="${ty0}"/><a:pt x="${S}" y="${ty0}"/></a:cubicBezTo><a:lnTo><a:pt x="${S}" y="${ty1}"/></a:lnTo><a:cubicBezTo><a:pt x="5400" y="${ty1}"/><a:pt x="4600" y="${sy1}"/><a:pt x="0" y="${sy1}"/></a:cubicBezTo><a:close/>`
    shapes.push(ooxmlCustGeomShape(nextIdFn(), `Sankey Ribbon ${idx + 1}`, { x: x0, y: ry, w: rw, h: rh }, pathXml, { pathW: S, pathH: S, fill: sankeyNodeColor(e.targetNode, theme), fillAlpha: theme.dark ? 0.42 : 0.32 }))
  })

  model.nodes.forEach((n, idx) => {
    const barCol = sankeyNodeColor(n, theme), valCol = n.tone === 'positive' ? tk.positive : n.tone === 'negative' ? tk.negative : tk.accentText
    const valLine = n.displayValue + (n.delta ? ` (${n.delta})` : '')
    shapes.push(ox.rect(`Sankey Node ${idx + 1}`, { x: n.x, y: n.y, w: n.w, h: n.h }, { preset: chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect', adj: roundRectAdj(n.w, n.h, Math.min(4, chromeCfg.cardRadiusPx)), fill: barCol }))
    if (n.layer === 0) {
      const lh = denseL0 ? Math.min(0.28, Math.max(0.20, n.h + 0.08)) : 0.64
      const box = { x: area.x, y: clampY(n.y + n.h / 2 - lh / 2, lh), w: Math.max(1.2, n.x - area.x - 0.12), h: lh }
      const content = denseL0
        ? [[`${n.name}  **${valLine}**`, { sz: 9.5, color: tk.inkPrimary, accentColor: tk.accentText, align: 'r', lh: 1.05 }]]
        : [[n.name, { sz: 12.5, bold: true, heading: true, align: 'r', lh: 1.12, sa: 1 }], [valLine, { sz: 13.5, color: tk.accentText, bold: true, heading: true, align: 'r', lh: 1.08 }]]
      shapes.push(ox.text(`Sankey Label ${idx + 1}`, box, content, { marginsIn: { l: 0, r: 0.02, t: 0, b: 0 } }))
    } else if (!n.outEdges.length) {
      const lx = n.x + n.w + 0.12, maxW = model.layerCount >= 4 && n.layer < model.layerCount - 1 ? 2.02 : 2.6
      const denseLeaf = (model.layers[n.layer]?.length ?? 0) >= 7, lh = denseLeaf ? 0.28 : 0.56
      shapes.push(ox.text(`Sankey Label ${idx + 1}`, { x: lx, y: clampY(n.y + n.h / 2 - lh / 2, lh), w: Math.min(maxW, Math.max(1.3, area.x + area.w - lx)), h: lh }, `${n.name}  **${valLine}**`, {
        marginsIn: { l: 0.02, r: 0, t: 0, b: 0 }, sz: denseLeaf ? 9.5 : (model.layerCount >= 4 && n.layer < model.layerCount - 1 ? 10.5 : 11.5), accentColor: valCol, lh: 1.15,
      }))
    } else {
      const pt = model.layerCount >= 4 ? 10 : 11, pw = computeBadgePillWidth(`${n.name} · ${valLine}`, pt, model.layerCount >= 4 ? 2.22 : 2.8, 1.30)
      const box = { x: Math.max(area.x, Math.min(area.x + area.w - pw, n.x + n.w / 2 - pw / 2)), y: clampY(n.y - 0.40, 0.34), w: pw, h: 0.34 }
      shapes.push(ox.text(`Sankey Label ${idx + 1}`, box, `${n.name}  **${valLine}**`, {
        preset: chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect', adj: roundRectAdj(pw, 0.34, Math.min(8, chromeCfg.cardRadiusPx)),
        fill: tk.surface2, stroke: barCol, strokePt: 0.75, marginsIn: { l: 0.06, r: 0.06, t: 0.02, b: 0.02 }, sz: pt, bold: true, heading: true, align: 'ctr', lh: 1.05,
      }))
    }
  })
  return shapes.join('')
}

function renderSankeyHtml(slide, theme, langId) {
  const tk = theme.tokens, model = computeSankeyLayout(slide, { x: 0, y: 0, w: 12.0, h: 4.5 }, langId), S = 100
  const ribbons = model.edges.map((e) => {
    const x0 = (e.sourceNode.x + e.sourceNode.w) * S, x1 = e.targetNode.x * S, cx0 = x0 + (x1 - x0) * 0.46, cx1 = x0 + (x1 - x0) * 0.54
    const sy0 = (e.sy0 * S).toFixed(1), sy1 = (e.sy1 * S).toFixed(1), ty0 = (e.ty0 * S).toFixed(1), ty1 = (e.ty1 * S).toFixed(1)
    return `<path class="sankey-ribbon" d="M ${x0.toFixed(1)} ${sy0} C ${cx0.toFixed(1)} ${sy0}, ${cx1.toFixed(1)} ${ty0}, ${x1.toFixed(1)} ${ty0} L ${x1.toFixed(1)} ${ty1} C ${cx1.toFixed(1)} ${ty1}, ${cx0.toFixed(1)} ${sy1}, ${x0.toFixed(1)} ${sy1} Z" fill="${sankeyNodeColor(e.targetNode, theme)}" fill-opacity="${theme.dark ? '0.42' : '0.32'}"/>`
  }).join('')
  const nodes = model.nodes.map((n) => {
    const col = sankeyNodeColor(n, theme), rx = n.x * S, ry = n.y * S, rw = n.w * S, rh = n.h * S
    const valLine = n.displayValue + (n.delta ? ` (${n.delta})` : '')
    const lbl = n.layer === 0
      ? `<text x="${(rx - 12).toFixed(1)}" y="${(ry + rh / 2 - 7).toFixed(1)}" text-anchor="end" fill="${tk.inkPrimary}" font-size="15" font-weight="700">${escapeHtml(n.name)}</text><text x="${(rx - 12).toFixed(1)}" y="${(ry + rh / 2 + 14).toFixed(1)}" text-anchor="end" fill="${tk.accentText}" font-size="16" font-weight="800">${escapeHtml(valLine)}</text>`
      : !n.outEdges.length
        ? `<text x="${(rx + rw + 12).toFixed(1)}" y="${(ry + rh / 2 + 5).toFixed(1)}" text-anchor="start" fill="${tk.inkPrimary}" font-size="14" font-weight="600">${escapeHtml(n.name)} <tspan fill="${col}" font-weight="800">${escapeHtml(valLine)}</tspan></text>`
        : `<text x="${(rx + rw / 2).toFixed(1)}" y="${Math.max(20, ry - 12).toFixed(1)}" text-anchor="middle" fill="${tk.inkPrimary}" font-size="14" font-weight="700">${escapeHtml(`${n.name} · ${valLine}`)}</text>`
    return `<g class="sankey-node"><rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="3" fill="${col}"/>${lbl}</g>`
  }).join('')
  return `<div class="sankey-board"><svg class="sankey-svg" viewBox="0 0 1200 450" role="img" aria-label="${escapeHtml(slide.title || 'Sankey Flow')}">${ribbons}${nodes}</svg></div>`
}

// ---------------------------------------------------------------------------
// 4. Porter Value Chain 波特价值链
// ---------------------------------------------------------------------------

const SUPPORT_ACTIVITY_RE = /辅助|支撑|基础|治理|平台|人才|人力|采购|财务|法务|support|infra|hr|talent|procure|governance|admin/i

export function partitionValueChainItems(slide, langOrAttr = 'zh') {
  const isEn = langOrAttr === 'en' || langOrAttr === 'en-US', all = resolveEffectiveItems(slide)
  const taggedSup = all.filter((it) => SUPPORT_ACTIVITY_RE.test(String(it.tag || '')) || SUPPORT_ACTIVITY_RE.test(String(it.role || '')))
  const taggedPrim = all.filter((it) => !taggedSup.includes(it))
  let supportItems, primaryItems
  if (taggedSup.length >= 1 && taggedPrim.length >= 2) { supportItems = taggedSup.slice(0, 4); primaryItems = taggedPrim.slice(0, 5) }
  else if (all.length >= 6) { const k = Math.min(4, Math.max(2, all.length - 5)); supportItems = all.slice(0, k); primaryItems = all.slice(k, k + 5) }
  else if (Array.isArray(slide.columns) && slide.columns.length && all.length >= 2) {
    supportItems = slide.columns.slice(0, 3).map((col, i) => ({ tag: (isEn ? 'SUPPORT ' : '辅助 ') + (i + 1), title: col }))
    primaryItems = all.slice(0, 5)
  } else if (all.length >= 4) {
    primaryItems = all.slice(0, 5)
    supportItems = isEn
      ? [{ tag: 'SUPPORT', title: 'Firm Infrastructure & Governance', text: 'Unified strategy, compliance & financial control' }, { tag: 'SUPPORT', title: 'Technology R&D & Talent Enablement', text: 'Core platform engineering & organization capability' }]
      : [{ tag: '辅助活动', title: '企业基础设施与数字化治理', text: '统一战略管控、合规风控与业财一体底座' }, { tag: '辅助活动', title: '核心技术研发与组织人才支撑', text: '共性平台研发复用与复合型人才梯队赋能' }]
  } else {
    supportItems = all.length >= 3 ? all.slice(0, 1) : [{ tag: isEn ? 'SUPPORT' : '辅助活动', title: isEn ? 'Platform & Governance' : '平台与治理支撑' }]
    const rem = all.length >= 3 ? all.slice(1) : all
    primaryItems = rem.length ? rem : (isEn ? ['Inbound', 'Operations', 'Distribution', 'Service'] : ['供给接入', '核心交付', '渠道触达', '持续增值']).map((t, i) => ({ tag: `0${i + 1}`, title: t }))
  }
  const rawMargin = (slide.text?.trim().length <= 22 ? slide.text.trim() : '') || (slide.subtitle?.trim().length <= 22 ? slide.subtitle.trim() : '')
  return { supportItems, primaryItems, marginLabel: rawMargin || (isEn ? 'MARGIN' : '利润池\nMARGIN') }
}

function renderPorterValueChainPptx(slide, area, nextIdFn, chromeCfg, theme, langAttr) {
  const ox = createOoxmlCtx(nextIdFn, theme, langAttr, chromeCfg), tk = theme.tokens, isEn = langAttr === 'en-US'
  const { supportItems, primaryItems, marginLabel } = partitionValueChainItems(slide, langAttr)
  const cardPreset = chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect', shapes = []
  const marginW = 1.66, marginGap = 0.14, mainW = area.w - marginW - marginGap, mainX = area.x
  const nSup = Math.max(1, supportItems.length), supGap = 0.08, supZoneH = Math.min(1.88, Math.max(1.10, area.h * (nSup >= 3 ? 0.42 : 0.34)))
  const beamH = (supZoneH - supGap * (nSup - 1)) / nSup, railW = 0.92, beamX = mainX + railW + 0.10, beamW = mainW - railW - 0.10

  shapes.push(ox.text('Porter Support Rail', { x: mainX, y: area.y, w: railW, h: supZoneH },
    (isEn ? ['SUPPORT'] : ['辅助', '活动']).map((ln) => ox.para(ln, { sz: 11.5, color: tk.accentText, bold: true, heading: true, align: 'ctr', lh: 1.16 })),
    { preset: cardPreset, adj: roundRectAdj(railW, supZoneH, Math.min(6, chromeCfg.cardRadiusPx)), fill: tk.accentSoft, stroke: tk.accentPrimary, strokePt: 0.75, marginsIn: { l: 0.06, r: 0.06, t: 0.06, b: 0.06 } }))

  supportItems.forEach((sup, si) => {
    const by = area.y + si * (beamH + supGap), detail = [sup.text, ...(sup.bullets ?? [])].filter(Boolean).join(' · ')
    shapes.push(
      ox.text(`Porter Support Beam ${si + 1}`, { x: beamX, y: by, w: beamW, h: beamH }, `**${sup.title || ''}**${detail ? `  —  ${detail}` : ''}`, {
        preset: cardPreset, adj: roundRectAdj(beamW, beamH, Math.min(6, chromeCfg.cardRadiusPx)), fill: si % 2 === 0 ? tk.surface2 : tk.surface1,
        stroke: chromeCfg.cardBorderless ? '' : tk.hairline, strokePt: 0.75, marginsIn: { l: 0.18, r: 0.16, t: 0.03, b: 0.03 }, sz: nSup >= 3 ? 11.5 : 12.5, secondaryColor: tk.inkSecondary, lh: 1.18,
      }),
      ox.rect(`Porter Support Stripe ${si + 1}`, { x: beamX, y: by, w: 0.06, h: beamH }, { fill: tk.accentSecondary }),
    )
  })

  const primTopY = area.y + supZoneH + 0.16, primZoneH = Math.max(1.85, area.y + area.h - primTopY), nPrim = Math.max(1, primaryItems.length)
  const overlap = nPrim > 1 ? 0.07 : 0, chevW = (mainW + (nPrim - 1) * overlap) / nPrim, chevH = Math.min(0.84, primZoneH * 0.36)
  const detailGap = 0.12, colW = (mainW - detailGap * (nPrim - 1)) / nPrim, detailY = primTopY + chevH + 0.12, detailH = Math.max(0.95, area.y + area.h - detailY)

  primaryItems.forEach((it, idx) => {
    const isFirst = idx === 0, isLast = idx === nPrim - 1 && nPrim >= 3, cx = mainX + idx * (chevW - overlap)
    const fillHex = isFirst ? tk.accentPrimary : isLast ? tk.accentSecondary : tk.surface2
    const inkHex = isFirst ? tk.inkOnAccent : isLast ? (relativeLuminance(tk.accentSecondary) > 0.38 ? '#0F172A' : '#FFFFFF') : tk.inkPrimary
    const stageTag = it.tag && !SUPPORT_ACTIVITY_RE.test(it.tag) ? it.tag : String(idx + 1).padStart(2, '0'), titleStr = it.title || ''
    shapes.push(ox.text(`Porter Primary Chevron ${idx + 1}`, { x: cx, y: primTopY, w: chevW, h: chevH }, [
      ...(stageTag ? [[stageTag, { sz: 9, color: inkHex, bold: true, heading: true, align: 'ctr', lh: 1.05, sa: 1 }]] : []),
      [titleStr, { sz: titleStr.length >= 7 ? 11 : nPrim >= 5 ? 11.5 : 12.5, color: inkHex, bold: true, heading: true, align: 'ctr', lh: 1.12 }],
    ], { preset: isFirst ? 'homePlate' : 'chevron', adjs: { adj: 18000 }, fill: fillHex, stroke: tk.canvas, strokePt: 1.75, marginsIn: { l: isFirst ? 0.10 : 0.22, r: 0.18, t: 0.03, b: 0.03 } }))

    const cardBox = { x: mainX + idx * (colW + detailGap), y: detailY, w: colW, h: detailH }
    shapes.push(ox.card(`Porter Detail Surface ${idx + 1}`, cardBox, { fill: isFirst ? tk.accentSoft : tk.surface1, focal: isFirst }))
    const metric = it.conversion || it.delta || (it.value ? `${it.value}${it.unit ? ' ' + it.unit : ''}` : '')
    const lines = [...(metric ? [`**${metric}**`] : []), ...(it.text ? [it.text] : []), ...(Array.isArray(it.bullets) ? it.bullets : [])]
    if (lines.length) {
      const ib = { x: cardBox.x + 0.12, y: cardBox.y + 0.12, w: cardBox.w - 0.24, h: cardBox.h - 0.22 }
      const fit = computeTextFit(lines, ib, 'cardBody', { maxPt: 12.5, minPt: 11 })
      shapes.push(ox.text(`Porter Detail ${idx + 1}`, ib, lines.map((ln, li) => ox.para(ln, { sz: fit.fontPt, color: li === 0 && metric ? tk.accentText : tk.inkSecondary, lh: 1.3, sa: 3 })), { anchor: 't', fontScale: fit.fontScale }))
    }
  })

  shapes.push(ox.text('Porter Margin Wedge', { x: mainX + mainW + marginGap, y: area.y, w: marginW, h: area.h },
    String(marginLabel).split('\n').map((ln, li) => ox.para(ln, { sz: li === 0 ? 15.5 : 11.5, color: tk.inkOnAccent, bold: true, heading: true, align: 'ctr', lh: 1.2, sa: 2 })),
    { preset: 'homePlate', adjs: { adj: 28000 }, fill: tk.accentPrimary, stroke: tk.canvas, strokePt: 2.0, marginsIn: { l: 0.12, r: 0.26, t: 0.16, b: 0.16 } }))
  return shapes.join('')
}

function renderPorterValueChainHtml(slide, langId) {
  const isEn = langId === 'en', { supportItems, primaryItems, marginLabel } = partitionValueChainItems(slide, langId)
  const beams = supportItems.map((s) => {
    const d = [s.text, ...(s.bullets ?? [])].filter(Boolean).join(' · ')
    return `<div class="surface-card porter-beam"><strong>${renderInlineHtml(s.title || '')}</strong>${d ? `<span>${renderInlineHtml(d)}</span>` : ''}</div>`
  }).join('')
  const prims = primaryItems.map((it, idx) => {
    const isF = idx === 0, isL = idx === primaryItems.length - 1 && primaryItems.length >= 3
    const tag = it.tag && !SUPPORT_ACTIVITY_RE.test(it.tag) ? it.tag : String(idx + 1).padStart(2, '0')
    const metric = it.conversion || it.delta || (it.value ? `${it.value}${it.unit ? ' ' + it.unit : ''}` : '')
    const lines = [...(it.text ? [it.text] : []), ...(Array.isArray(it.bullets) ? it.bullets : [])]
    return `<li class="chevron-col" data-item-index="${idx}"><div class="chevron-arrow${isF ? ' is-first' : isL ? ' is-last' : ''}"><span class="chevron-tag">${escapeHtml(tag)}</span><span class="chevron-title">${renderInlineHtml(it.title || '')}</span></div><div class="surface-card chevron-detail${isF ? ' is-focal' : ''}">${metric ? `<span class="funnel-conversion-badge chevron-metric">${escapeHtml(metric)}</span>` : ''}${lines.length ? `<div class="card-body">${lines.map((l) => renderInlineHtml(l)).join('<br>')}</div>` : ''}</div></li>`
  }).join('')
  return `<div class="porter-board"><div class="porter-main"><div class="porter-support-zone"><div class="porter-support-rail">${isEn ? 'SUPPORT' : '辅助活动'}</div><div class="porter-support-beams">${beams}</div></div><ol class="layout-grid chevron-board porter-primary-zone cols-${Math.max(1, primaryItems.length)}">${prims}</ol></div><aside class="porter-margin-wedge"><span>${escapeHtml(marginLabel).replace(/\n/g, '<br>')}</span></aside></div>`
}

// ---------------------------------------------------------------------------
// 5. SWOT + TOWS 四象限战略合成
// ---------------------------------------------------------------------------

function formatSwotAnchorText(raw, isEn) {
  const cleaned = stripInlineMarkdown(String(raw ?? '')).trim()
  if (!cleaned) return isEn ? 'Strategic\nCore' : '破局核心'
  const lines = String(raw ?? '').split(/\n+/).map((l) => stripInlineMarkdown(l).trim()).filter(Boolean)
  if (lines.length >= 2) return lines.slice(0, 2).join('\n')
  const sep = cleaned.split(/\s*[·｜|／/—\-]\s*/).filter(Boolean)
  if (sep.length >= 2) return `${sep[0]}\n${sep.slice(1).join('·')}`
  if (/[\u4E00-\u9FFF]/.test(cleaned)) {
    const ws = cleaned.split(/\s+/).filter(Boolean)
    if (ws.length >= 2) return `${ws[0]}\n${ws.slice(1).join('')}`
    if (cleaned.length > 5) { const m = Math.ceil(cleaned.length / 2); return `${cleaned.slice(0, m)}\n${cleaned.slice(m)}` }
    return cleaned
  }
  const words = cleaned.split(/\s+/).filter(Boolean)
  if (cleaned.length > 10 && words.length >= 2) {
    let best = 1, diff = Infinity
    for (let i = 1; i < words.length; i += 1) {
      const d = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length)
      if (d < diff) { diff = d; best = i }
    }
    return `${words.slice(0, best).join(' ')}\n${words.slice(best).join(' ')}`
  }
  return cleaned
}

export function computeSwotModel(slide, langOrAttr = 'zh') {
  const isEn = langOrAttr === 'en' || langOrAttr === 'en-US', items = resolveEffectiveItems(slide)
  const qMeta = [
    { key: 'S', badge: 'S', header: isEn ? 'S · Core Strengths' : 'S · 核心优势', role: 'positive', match: /^(?:s\b|strength|优势|强项|长板)/i },
    { key: 'W', badge: 'W', header: isEn ? 'W · Key Weaknesses' : 'W · 关键短板', role: 'warning', match: /^(?:w\b|weakness|劣势|短板|不足|痛点)/i },
    { key: 'O', badge: 'O', header: isEn ? 'O · External Opportunities' : 'O · 外部机遇', role: 'accent', match: /^(?:o\b|opportunit|机遇|机会|红利)/i },
    { key: 'T', badge: 'T', header: isEn ? 'T · Potential Threats' : 'T · 潜在威胁', role: 'negative', match: /^(?:t\b|threat|威胁|风险|挑战)/i },
  ]
  const tMeta = [
    { key: 'SO', label: isEn ? 'SO · Growth Offense' : 'SO · 乘势增长', match: /^so\b/i },
    { key: 'WO', label: isEn ? 'WO · Capability Turnaround' : 'WO · 借势补短', match: /^wo\b/i },
    { key: 'ST', label: isEn ? 'ST · Moat Defense' : 'ST · 壁垒防御', match: /^st\b/i },
    { key: 'WT', label: isEn ? 'WT · Risk Containment' : 'WT · 风险收敛', match: /^wt\b/i },
  ]
  const towsMap = new Map(), pool = []
  for (const it of items) {
    const hit = tMeta.find((tm) => tm.match.test(`${it.tag || ''} ${it.title || ''}`.trim()))
    if (hit && !towsMap.has(hit.key)) towsMap.set(hit.key, it.text || (it.bullets ?? [])[0] || it.title || '')
    else pool.push(it)
  }
  const used = new Set()
  const quadrants = qMeta.map((qm) => {
    let idx = pool.findIndex((it, i) => !used.has(i) && (qm.match.test(it.tag || '') || qm.match.test(it.title || '')))
    if (idx < 0) idx = pool.findIndex((_, i) => !used.has(i))
    const hit = idx >= 0 ? (used.add(idx), pool[idx]) : null
    return { ...qm, title: hit?.title ? hit.title.replace(/^[SWOT]\s*[·:：\-—]\s*/i, '').trim() : '', text: hit?.text || '', bullets: hit?.bullets ?? [] }
  })
  const rawAnchor = (slide.text?.trim().length <= 24 ? slide.text.trim() : '') || (slide.subtitle?.trim().length <= 24 ? slide.subtitle.trim() : '')
  const anchorText = formatSwotAnchorText(rawAnchor, isEn)
  const sp = (q, zh, en) => {
    const c = q.title || stripInlineMarkdown(q.bullets[0] || q.text || '').split(/[：:，,；;]/)[0]
    return c ? (c.length <= 14 ? c : c.slice(0, 12) + '…') : (isEn ? en : zh)
  }
  const [sS, wS, oS, tS] = [sp(quadrants[0], '核心壁垒', 'core strength'), sp(quadrants[1], '关键短板', 'gap'), sp(quadrants[2], '市场窗口', 'market window'), sp(quadrants[3], '外部冲击', 'headwinds')]
  const defs = isEn
    ? [`Leverage ${sS} to capture ${oS}`, `Use ${oS} to close ${wS}`, `Reinforce ${sS} against ${tS}`, `Hedge ${wS} & ${tS}`]
    : [`以「${sS}」抢占「${oS}」`, `借「${oS}」补齐「${wS}」`, `凭「${sS}」抵御「${tS}」`, `收敛「${wS}」严防「${tS}」`]
  const strategies = tMeta.map((tm, i) => ({
    key: tm.key, label: tm.label,
    action: towsMap.get(tm.key) || (Array.isArray(slide.columns) && slide.columns[i] ? slide.columns[i].replace(/^(?:SO|WO|ST|WT)\s*[·:：\-—]\s*/i, '') : '') || defs[i],
  }))
  return { quadrants, anchorText, strategies }
}

function renderSwotPptx(slide, area, nextIdFn, chromeCfg, theme, langAttr) {
  const ox = createOoxmlCtx(nextIdFn, theme, langAttr, chromeCfg), tk = theme.tokens
  const model = computeSwotModel(slide, langAttr), cardPreset = chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect', shapes = []
  const stripH = 0.62, stripGap = 0.14, gridH = Math.max(2.6, area.h - stripH - stripGap), gapX = 0.24, gapY = 0.20
  const qW = (area.w - gapX) / 2, qH = (gridH - gapY) / 2, anchorW = 2.16, anchorH = 0.92, halfOv = Math.max(0.95, anchorW / 2 - gapX / 2 + 0.10)
  const roleCol = (r) => (r === 'positive' ? tk.positive : r === 'warning' ? tk.warning : r === 'negative' ? tk.negative : tk.accentPrimary)

  model.quadrants.forEach((q, idx) => {
    const col = idx % 2, row = Math.floor(idx / 2), qx = area.x + col * (qW + gapX), qy = area.y + row * (qH + gapY), tc = roleCol(q.role), headH = 0.40
    shapes.push(
      ox.rect(`SWOT Quadrant ${q.key}`, { x: qx, y: qy, w: qW, h: qH }, { preset: cardPreset, adj: roundRectAdj(qW, qH, chromeCfg.cardRadiusPx), fill: idx === 2 ? tk.accentSoft : tk.surface1, stroke: chromeCfg.cardBorderless ? '' : (idx === 0 || idx === 2 ? tc : tk.hairline), strokePt: idx === 0 || idx === 2 ? 1.0 : 0.75 }),
      ox.text(`SWOT Header ${q.key}`, { x: qx, y: qy, w: qW, h: headH }, q.header + (q.title && q.title !== q.header ? `  ·  ${q.title}` : ''), {
        fill: tc, marginsIn: { l: row === 1 && col === 1 ? halfOv : 0.18, r: row === 1 && col === 0 ? halfOv : 0.18, t: 0.02, b: 0.02 },
        sz: 12.5, color: relativeLuminance(tc) > 0.42 ? '#0F172A' : '#FFFFFF', bold: true, heading: true, lh: 1.1,
      }),
    )
    const lines = [...(q.text ? [q.text] : []), ...(q.bullets ?? [])]
    if (lines.length) {
      const clr = row === 0 && lines.length >= 4, lPad = clr && col === 1 ? halfOv : 0.18, rPad = clr && col === 0 ? halfOv : 0.22
      const cb = { x: qx + lPad, y: qy + headH + 0.08, w: Math.max(1.8, qW - lPad - rPad), h: Math.max(0.6, qH - headH - 0.14) }
      const fit = computeTextFit(lines, cb, 'cardBody', { maxPt: 13.5, minPt: 11.5 })
      const paras = [
        ...(q.text ? [ox.para(q.text, { sz: fit.fontPt, secondaryColor: tk.inkSecondary, lh: 1.32, sa: q.bullets?.length ? 4 : 0, autoLeadBold: true })] : []),
        ...(q.bullets ?? []).map((b) => ox.para(b, { sz: fit.fontPt, secondaryColor: tk.inkSecondary, bullet: true, bulletColor: tc, lh: 1.3, sa: 3, autoLeadBold: true })),
      ]
      shapes.push(ox.text(`SWOT Body ${q.key}`, cb, paras, { anchor: row === 0 ? 't' : 'ctr', fontScale: fit.fontScale }))
    }
  })

  const aLines = String(model.anchorText).split('\n').filter(Boolean), maxAL = Math.max(1, ...aLines.map((l) => l.length))
  shapes.push(ox.text('SWOT Strategic Anchor', { x: area.x + area.w / 2 - anchorW / 2, y: area.y + gridH / 2 - anchorH / 2, w: anchorW, h: anchorH },
    aLines.map((ln) => ox.para(ln, { sz: maxAL >= 7 ? 10.5 : 11.5, color: tk.inkOnAccent, bold: true, heading: true, align: 'ctr', lh: 1.15 })),
    { preset: 'octagon', adjs: { adj: 22000 }, fill: tk.accentPrimary, stroke: tk.canvas, strokePt: 2.5, shadow: true, marginsIn: { l: 0.14, r: 0.14, t: 0.06, b: 0.06 } }))

  const stripY = area.y + gridH + stripGap, stGap = 0.16, stW = (area.w - stGap * 3) / 4
  model.strategies.forEach((st, i) => shapes.push(ox.text(`SWOT Strategy ${st.key}`, { x: area.x + i * (stW + stGap), y: stripY, w: stW, h: stripH }, `**${st.key}** · ${st.action}`, {
    preset: cardPreset, adj: roundRectAdj(stW, stripH, Math.min(8, chromeCfg.cardRadiusPx)), fill: i === 0 ? tk.accentSoft : tk.surface2,
    stroke: i === 0 ? tk.accentPrimary : tk.hairline, strokePt: 0.75, marginsIn: { l: 0.12, r: 0.12, t: 0.04, b: 0.04 }, sz: 11, accentColor: tk.accentText, lh: 1.2,
  })))
  return shapes.join('')
}

function renderSwotHtml(slide, langId) {
  const m = computeSwotModel(slide, langId)
  return `<div class="swot-board"><div class="swot-cross">${m.quadrants.map((q, i) =>
    `<article class="surface-card swot-quad swot-${q.key.toLowerCase()} tone-${q.role}" data-item-index="${i}"><div class="swot-quad-head">${escapeHtml(q.header + (q.title && q.title !== q.header ? ` · ${q.title}` : ''))}</div><div class="swot-quad-body">${q.text ? `<p class="card-body">${renderInlineHtml(q.text, { autoLeadBold: true })}</p>` : ''}${q.bullets?.length ? `<ul class="card-bullets">${q.bullets.map((b) => `<li>${renderInlineHtml(b, { autoLeadBold: true })}</li>`).join('')}</ul>` : ''}</div></article>`
  ).join('')}<div class="swot-anchor"><span>${escapeHtml(m.anchorText).replace(/\n/g, '<br>')}</span></div></div><div class="layout-grid cols-4 swot-tows-strip">${
    m.strategies.map((st) => `<div class="surface-card swot-tows-pill"><span class="item-badge">${escapeHtml(st.key)}</span><span class="swot-tows-text">${renderInlineHtml(st.action)}</span></div>`).join('')
  }</div></div>`
}

// ---------------------------------------------------------------------------
// 6. 共享数据预处理：Gantt（CE-09 严苛校验） / Architecture / TAM
// ---------------------------------------------------------------------------

function resolveGanttSpec(slide, variant) {
  const defCols = variant === 'months' ? ['M1', 'M2', 'M3', 'M4', 'M5', 'M6'] : variant === 'weeks' ? ['W1', 'W2', 'W3', 'W4', 'W5', 'W6'] : ['Q1', 'Q2', 'Q3', 'Q4']
  const cols = Array.isArray(slide.columns) && slide.columns.length && slide.columns.every((c) => typeof c === 'string') ? slide.columns.slice(0, 8) : defCols
  const colCount = Math.max(2, cols.length), items = resolveEffectiveItems(slide).slice(0, 7)
  // CE-09: strictly guard NaN/Infinity and clamp start+span inside [0, colCount]
  const rows = items.map((it, idx) => {
    const rawSpan = it.span !== undefined && it.span !== null && it.span !== '' ? Number(it.span) : NaN
    const isPureMilestone = (Number.isFinite(rawSpan) && rawSpan === 0) || (Boolean(it.milestone) && (it.span === undefined || it.span === null || it.span === ''))
    const hasEndMilestone = !isPureMilestone && Boolean(it.milestone)
    const rawStart = it.start !== undefined && it.start !== null && it.start !== '' ? Number(it.start) : NaN
    const maxStart = isPureMilestone ? Math.max(0, colCount - 0.5) : Math.max(0, colCount - 0.35)
    const startSlot = Number.isFinite(rawStart) ? Math.max(0, Math.min(maxStart, rawStart)) : Math.min(colCount - 1, idx % colCount)
    const spanSlot = isPureMilestone ? 0 : Math.max(0.35, Math.min(colCount - startSlot, Number.isFinite(rawSpan) && rawSpan > 0 ? rawSpan : 1))
    return { it, idx, startSlot, spanSlot, isPureMilestone, hasEndMilestone }
  })
  return { cols, colCount, rows }
}

function splitArchItems(slide) {
  const all = resolveEffectiveItems(slide).slice(0, 6)
  const isSc = (it) => it.status === 'accent' || /^(?:sidecar|governance|security|observability|安全|治理|可观测|监控|合规|运维)$/i.test(String(it.tag || '').trim())
  const sc = all.filter(isSc), tiers = all.filter((it) => !isSc(it)), hasSc = sc.length >= 1 && tiers.length >= 2
  return { all, hasSidecar: hasSc, sidecarItems: hasSc ? sc : [], tierItems: hasSc ? tiers : all }
}

function resolveTamItems(slide) {
  const raw = resolveEffectiveItems(slide).slice(0, 3), defs = ['TAM', 'SAM', 'SOM']
  return Array.from({ length: Math.max(1, raw.length) }, (_, i) => ({ ...raw[i], tag: raw[i]?.tag || defs[i] || `T${i + 1}`, shortTag: String(raw[i]?.tag || defs[i] || `T${i + 1}`).split(/\s*[·:：\-—|]\s*/)[0].trim() || (defs[i] || `T${i + 1}`) }))
}

// ---------------------------------------------------------------------------
// 7. 统一 PPTX 分发（Gantt / Architecture / TAM / Org / Process + 5 高阶图示）
// ---------------------------------------------------------------------------

export function renderDiagramSlideBodyPptx(slide, ctx) {
  const { theme, langAttr, chromeCfg, nextId, bodyTopY, bodyBottomY, bodyH, cardPreset } = ctx
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg), tk = theme.tokens
  const layout = slide.layout || 'bullets', variant = slide.variant || '', title = slide.title || ''
  const area = { x: 0.62, y: bodyTopY + 0.04, w: 12.09, h: bodyH - 0.10 }

  if (layout === 'harvey') return renderHarveyMatrixPptx(slide, { x: 0.62, y: bodyTopY + 0.06, w: 12.09, h: bodyH - 0.14 }, nextId, chromeCfg, theme, langAttr)
  if (layout === 'marimekko') return renderMarimekkoPptx(slide, area, nextId, chromeCfg, theme, langAttr)
  if (layout === 'sankey') return renderSankeyPptx(slide, area, nextId, chromeCfg, theme, langAttr)
  if (layout === 'value-chain') return renderPorterValueChainPptx(slide, area, nextId, chromeCfg, theme, langAttr)
  if (layout === 'swot' || (layout === 'matrix' && variant === 'swot')) return renderSwotPptx(slide, area, nextId, chromeCfg, theme, langAttr)

  const shapes = []

  if (layout === 'gantt') {
    const { cols, colCount, rows } = resolveGanttSpec(slide, variant)
    const rowCount = Math.max(1, rows.length), labelW = 3.72, gridX = 0.62 + labelW + 0.14, gridW = 12.71 - gridX
    const headH = 0.44, rowGap = 0.08, rowH = Math.min(0.66, Math.max(0.42, (bodyH - headH - 0.14 - rowGap * (rowCount - 1)) / rowCount))
    const colW = gridW / colCount, totalH = headH + rowCount * rowH + Math.max(0, rowCount - 1) * rowGap
    const topY = bodyTopY + Math.max(0, (bodyH - totalH) / 2), gridBottomY = topY + totalH
    const cornerTxt = variant === 'swimlane' ? (langAttr === 'en-US' ? 'WORKSTREAM / TASK' : '泳道 / 任务项') : (langAttr === 'en-US' ? 'INITIATIVE / MILESTONE' : '任务里程碑')

    shapes.push(ox.text('Gantt Corner', { x: 0.62, y: topY, w: labelW, h: headH }, cornerTxt, {
      preset: cardPreset, adj: roundRectAdj(labelW, headH, Math.min(6, chromeCfg.cardRadiusPx)), fill: tk.surface2, stroke: tk.hairline, strokePt: 0.5, marginsIn: { l: 0.14, r: 0.08, t: 0.02, b: 0.02 }, sz: 11, color: tk.inkMuted, bold: true,
    }))
    cols.forEach((lbl, ci) => shapes.push(ox.text(`Gantt Col ${ci + 1}`, { x: gridX + ci * colW, y: topY, w: colW, h: headH }, lbl, {
      fill: ci % 2 === 0 ? tk.surface2 : tk.surface1, stroke: tk.hairline, strokePt: 0.5, marginsIn: { l: 0.04, r: 0.04, t: 0.02, b: 0.02 }, sz: 12, bold: true, heading: true, align: 'ctr',
    })))
    for (let c = 0; c <= colCount; c += 1) {
      shapes.push(ox.line(`Gantt Grid ${c}`, { x: gridX + c * colW, y: topY + headH }, { x: gridX + c * colW, y: gridBottomY }, { color: tk.hairline, widthPt: 0.5, dash: c === 0 || c === colCount ? '' : 'dot' }))
    }

    const secBar = relativeLuminance(tk.accentSecondary || tk.accentPrimary) > 0.45 ? mixHex(tk.accentSecondary || tk.accentPrimary, tk.inkPrimary, 0.28) : (tk.accentSecondary || tk.accentPrimary)
    const barPal = [tk.accentPrimary, secBar, mixHex(tk.accentPrimary, tk.inkMuted, 0.34), tk.accentPrimary]
    const tagFg = ensureContrast(tk.accentText, tk.accentSoft, 4.5)
    rows.forEach(({ it, idx, startSlot, spanSlot, isPureMilestone, hasEndMilestone }) => {
      const ry = topY + headH + 0.06 + idx * (rowH + rowGap)
      const barFill = it.status ? statusPalette(it.status, tk).bar : barPal[idx % barPal.length]
      shapes.push(
        ox.rect(`Gantt Track ${idx + 1}`, { x: gridX, y: ry, w: gridW, h: rowH }, { fill: idx % 2 === 0 ? tk.surface1 : tk.canvas, stroke: tk.hairline, strokePt: 0.25 }),
        ox.rect(`Gantt Task BG ${idx + 1}`, { x: 0.62, y: ry, w: labelW, h: rowH }, { preset: cardPreset, adj: roundRectAdj(labelW, rowH, Math.min(6, chromeCfg.cardRadiusPx)), fill: tk.surface1, stroke: chromeCfg.cardBorderless ? '' : tk.hairline, strokePt: 0.5 }),
      )
      if (it.tag) {
        const tagW = computeBadgePillWidth(it.tag, 9.5, 1.18, 0.52)
        shapes.push(
          ox.text(`Gantt Tag ${idx + 1}`, { x: 0.72, y: ry + (rowH - 0.28) / 2, w: tagW, h: 0.28 }, it.tag, { preset: cardPreset, adj: roundRectAdj(tagW, 0.28, Math.min(6, chromeCfg.cardRadiusPx)), fill: tk.accentSoft, stroke: tk.hairline, strokePt: 0.45, marginsIn: { l: 0.03, r: 0.03, t: 0.01, b: 0.01 }, sz: 9.5, color: tagFg, bold: true, align: 'ctr' }),
          ox.text(`Gantt ${idx + 1}`, { x: 0.72 + tagW + 0.10, y: ry + 0.02, w: labelW - tagW - 0.28, h: rowH - 0.04 }, it.title || it.text || '', { sz: 12.5, bold: true, lh: 1.15 }),
        )
      } else {
        shapes.push(ox.text(`Gantt ${idx + 1}`, { x: 0.76, y: ry + 0.02, w: labelW - 0.24, h: rowH - 0.04 }, it.title || it.text || '', { sz: 13, bold: true, lh: 1.15 }))
      }
      if (isPureMilestone) {
        const mSize = Math.min(0.32, rowH * 0.62)
        const mCenter = Math.max(gridX + mSize / 2 + 0.04, Math.min(gridX + gridW - mSize / 2 - 0.04, gridX + ((startSlot + 0.5) / colCount) * gridW))
        shapes.push(ox.rect(`Gantt Milestone ${idx + 1}`, { x: mCenter - mSize / 2, y: ry + (rowH - mSize) / 2, w: mSize, h: mSize }, { preset: 'diamond', fill: barFill, stroke: tk.canvas, strokePt: 1.0 }))
        const mLabel = it.value || it.delta || it.text || ''
        if (mLabel) {
          const onRight = mCenter + mSize / 2 + 1.35 <= gridX + gridW
          const rx = mCenter + mSize / 2 + 0.10
          const lblBox = onRight
            ? { x: rx, y: ry + 0.04, w: Math.max(0.6, gridX + gridW - rx - 0.04), h: rowH - 0.08 }
            : { x: Math.max(gridX + 0.06, mCenter - mSize / 2 - 2.08), y: ry + 0.04, w: Math.min(2.0, Math.max(0.6, mCenter - mSize / 2 - gridX - 0.14)), h: rowH - 0.08 }
          shapes.push(ox.text(`Gantt Milestone Label ${idx + 1}`, lblBox, mLabel, { sz: 11, color: tk.accentText, bold: true, align: onRight ? 'l' : 'r' }))
        }
      } else {
        const maxRight = gridX + gridW - 0.04
        const barX = Math.max(gridX + 0.04, Math.min(maxRight - 0.30, gridX + (startSlot / colCount) * gridW + 0.04))
        const barW = Math.max(0.30, Math.min(maxRight - barX, (spanSlot / colCount) * gridW - 0.08))
        const barH = Math.min(0.36, rowH * 0.64), barText = it.value || it.delta || ''
        shapes.push(ox.rect(`Gantt Bar ${idx + 1}`, { x: barX, y: ry + (rowH - barH) / 2, w: barW, h: barH }, {
          preset: cardPreset, adj: roundRectAdj(barW, barH, Math.min(8, chromeCfg.cardRadiusPx)), fill: barFill, anchor: 'ctr', marginsIn: { l: 0.08, r: 0.08, t: 0.01, b: 0.01 },
          paragraphs: barText ? [ox.para(barText, { sz: 11, color: bestContrastInk(barFill), bold: true, align: 'ctr' })] : [],
        }))
        if (hasEndMilestone) {
          const ms = Math.min(0.28, rowH * 0.56)
          const mx = Math.max(gridX + 0.02, Math.min(gridX + gridW - ms - 0.02, barX + barW - ms / 2))
          shapes.push(ox.rect(`Gantt Milestone ${idx + 1}`, { x: mx, y: ry + (rowH - ms) / 2, w: ms, h: ms }, { preset: 'diamond', fill: barFill, stroke: tk.canvas, strokePt: 1.5 }))
        }
      }
    })
    return shapes.join('')
  }

  if (layout === 'architecture') {
    const { hasSidecar, sidecarItems, tierItems } = splitArchItems(slide), nTiers = Math.max(1, tierItems.length)
    const sideW = hasSidecar ? 2.38 : 0, sideGap = hasSidecar ? 0.24 : 0, tierW = 12.09 - sideW - sideGap
    const arrowH = nTiers > 1 ? 0.34 : 0, tierH = Math.min(1.32, (bodyH - arrowH * Math.max(0, nTiers - 1)) / nTiers)
    const totalH = tierH * nTiers + arrowH * Math.max(0, nTiers - 1), startY = bodyTopY + Math.max(0, (bodyH - totalH) / 2)

    tierItems.forEach((it, idx) => {
      const ty = startY + idx * (tierH + arrowH), labelW = Math.min(2.65, tierW * 0.27)
      shapes.push(
        ox.card(`Architecture Tier ${idx + 1}`, { x: 0.62, y: ty, w: tierW, h: tierH }, { fill: idx === 0 ? tk.surface2 : tk.surface1, focal: idx === 0 }),
        ox.text(`Architecture ${idx + 1}`, { x: 0.78, y: ty + 0.08, w: labelW, h: tierH - 0.16 }, [
          ...(it.tag ? [[it.tag.toUpperCase(), { sz: 9.5, color: tk.accentText, bold: true, spc: 100, sa: 2 }]] : []),
          [it.title || '', { sz: 14.5, bold: true, heading: true, lh: 1.18 }],
        ], { marginsIn: { l: 0.04, r: 0.06, t: 0.02, b: 0.02 } }),
      )
      const mods = it.bullets?.length ? it.bullets : (it.text ? [it.text] : [])
      if (mods.length) {
        const modGap = 0.14, modsX = 0.62 + labelW + 0.22, modW = (tierW - labelW - 0.38 - modGap * (mods.length - 1)) / mods.length, modH = Math.max(0.46, tierH - 0.28)
        mods.forEach((mt, mi) => shapes.push(ox.text(`Arch Module ${idx + 1}-${mi + 1}`, { x: modsX + mi * (modW + modGap), y: ty + 0.14, w: modW, h: modH }, mt, {
          preset: cardPreset, adj: roundRectAdj(modW, modH, Math.min(8, chromeCfg.cardRadiusPx)), fill: tk.canvas, stroke: tk.hairline, strokePt: 0.75,
          marginsIn: { l: 0.08, r: 0.08, t: 0.04, b: 0.04 }, sz: mods.length >= 4 ? 12 : 13, secondaryColor: tk.inkSecondary, align: 'ctr', lh: 1.2, autoLeadBold: true,
        })))
      }
      if (idx < nTiers - 1) {
        const preset = variant === 'platform' ? 'upDownArrow' : 'downArrow'
        ;[0.36, 0.68].forEach((f, ai) => shapes.push(ox.rect(`Arch Arrow ${idx + 1}-${ai + 1}`, { x: 0.62 + tierW * f - 0.09, y: ty + tierH + 0.02, w: 0.18, h: arrowH - 0.04 }, { preset, fill: tk.accentPrimary })))
      }
    })
    if (hasSidecar) {
      const sx = 0.62 + tierW + sideGap, scGap = 0.16, scH = (totalH - scGap * (sidecarItems.length - 1)) / sidecarItems.length
      sidecarItems.forEach((sc, si) => {
        const sy = startY + si * (scH + scGap), scBox = { x: sx + 0.16, y: sy + 0.16, w: sideW - 0.32, h: scH - 0.32 }
        const fit = computeTextFit([sc.title || '', sc.text || '', ...(sc.bullets ?? [])].filter(Boolean), scBox, 'cardBody', { maxPt: 13.5, minPt: 11.5 })
        shapes.push(
          ox.card(`Arch Sidecar ${si + 1}`, { x: sx, y: sy, w: sideW, h: scH }, { fill: tk.accentSoft, focal: true }),
          ox.text(`Architecture Sidecar Text ${si + 1}`, scBox, [
            ...(sc.tag ? [ox.para(sc.tag.toUpperCase(), { sz: 9.5, color: tk.accentText, bold: true, spc: 100, sa: 4 })] : []),
            ...(sc.title ? [ox.para(sc.title, { sz: 14.5, bold: true, heading: true, sa: 6 })] : []),
            ...(sc.text ? [ox.para(sc.text, { sz: fit.fontPt, color: tk.inkSecondary, lh: 1.32, sa: 5 })] : []),
            ...(sc.bullets ?? []).map((b) => ox.para(b, { sz: fit.fontPt, secondaryColor: tk.inkSecondary, bullet: true, bulletColor: tk.accentPrimary, lh: 1.3, sa: 4, autoLeadBold: true })),
          ], { fontScale: fit.fontScale }),
        )
      })
    }
    return shapes.join('')
  }

  if (layout === 'tam') {
    const items = resolveTamItems(slide), maxD = Math.min(4.78, bodyH - 0.12), cx = 3.12, bottomY = bodyTopY + (bodyH + maxD) / 2
    const ratios = [1.0, 0.68, 0.39], fills = [tk.surface1, tk.accentSoft, tk.accentPrimary], strokes = [tk.hairline, tk.accentPrimary, tk.accentPrimary], ringYs = []
    items.forEach((it, idx) => {
      const d = maxD * (ratios[idx] ?? Math.max(0.28, 1 - idx * 0.28)), ry = bottomY - d, isIn = idx === items.length - 1
      const lblY = isIn ? ry + d / 2 - 0.30 : ry + 0.14, lblH = isIn ? 0.60 : 0.44, lblCy = lblY + lblH / 2
      ringYs.push(lblCy)
      const halfC = Math.sqrt(Math.max(0.04, (d / 2) ** 2 - (lblCy - (ry + d / 2)) ** 2)), lblW = Math.max(0.85, Math.min(d * 0.72, 2 * halfC - 0.24))
      const ringTxt = it.shortTag + (it.value ? (isIn ? '\n' : '  ') + it.value + (it.unit ? ' ' + it.unit : '') : '')
      shapes.push(
        ox.ellipse(`TAM Circle ${idx + 1}`, { x: cx - d / 2, y: ry, w: d, h: d }, { fill: fills[idx] ?? tk.surface2, stroke: strokes[idx] ?? tk.accentPrimary, strokePt: idx === 0 ? 1.25 : 1.5 }),
        ox.text(`TAM Label ${idx + 1}`, { x: cx - lblW / 2, y: lblY, w: lblW, h: lblH }, ringTxt, { sz: isIn ? 12.5 : 12, color: isIn ? tk.inkOnAccent : tk.accentText, bold: true, heading: true, align: 'ctr' }),
      )
    })
    const cardX = 6.26, cardW = 6.45, gap = 0.20, n = items.length, cardH = Math.min(1.52, (bodyH - gap * (n - 1)) / n)
    const startY = bodyTopY + Math.max(0, (bodyH - (cardH * n + gap * (n - 1))) / 2)
    items.forEach((it, idx) => {
      const cy = startY + idx * (cardH + gap), isIn = idx === n - 1, d = maxD * (ratios[idx] ?? 0.4), r = d / 2
      const dy = (ringYs[idx] ?? (bottomY - d + 0.3)) - (bottomY - r), startX = Math.min(cardX - 0.14, cx + Math.sqrt(Math.max(0, r * r - dy * dy)) * 0.72)
      const tagW = computeBadgePillWidth(it.tag, 10.5, 1.85, 0.72), metaW = Math.max(1.85, tagW)
      const bodyTxt = [it.text, ...(it.bullets ?? [])].filter(Boolean).join('；')
      const tLeft = it.value ? cardX + 0.22 + metaW + 0.16 : cardX + 0.22 + tagW + 0.18
      const tBox = { x: tLeft, y: cy + 0.16, w: cardX + cardW - tLeft - 0.18, h: cardH - 0.32 }
      const fit = computeTextFit([it.title || '', bodyTxt], tBox, 'cardBody', { maxPt: 14.5, minPt: 12.5 })
      shapes.push(
        ox.line(`TAM Connector ${idx + 1}`, { x: startX, y: cy + cardH / 2 }, { x: cardX, y: cy + cardH / 2 }, { color: isIn ? tk.accentPrimary : tk.hairline, widthPt: 1.0, dash: 'dot' }),
        ox.card(`TAM Card ${idx + 1}`, { x: cardX, y: cy, w: cardW, h: cardH }, { fill: isIn ? tk.accentSoft : tk.surface1, focal: isIn }),
        ox.text(`TAM Tag ${idx + 1}`, { x: cardX + 0.22, y: cy + 0.22, w: tagW, h: 0.32 }, it.tag, { preset: cardPreset, adj: roundRectAdj(tagW, 0.32, Math.min(6, chromeCfg.cardRadiusPx)), fill: isIn ? tk.accentPrimary : tk.surface2, marginsIn: { l: 0.04, r: 0.04, t: 0.01, b: 0.01 }, sz: 10.5, color: isIn ? tk.inkOnAccent : tk.accentText, bold: true, heading: true, align: 'ctr' }),
        ...(it.value ? [ox.text(`TAM Value ${idx + 1}`, { x: cardX + 0.22, y: cy + 0.62, w: metaW, h: cardH - 0.76 }, it.value + (it.unit ? ' ' + it.unit : ''), { sz: 20, color: tk.accentText, bold: true, heading: true })] : []),
        ox.text(`TAM ${idx + 1}`, tBox, [
          ...(it.title ? [ox.para(it.title, { sz: Math.min(16, fit.fontPt + 1.5), bold: true, heading: true, sa: bodyTxt ? 4 : 0 })] : []),
          ...(bodyTxt ? [ox.para(bodyTxt, { sz: fit.fontPt, color: tk.inkSecondary, lh: 1.32 })] : []),
        ], { fontScale: fit.fontScale }),
      )
    })
    return shapes.join('')
  }

  if (layout === 'org') {
    const items = resolveEffectiveItems(slide)
    if (variant === 'team') {
      const members = items.slice(0, 4), n = Math.max(1, members.length), gap = 0.28, cardW = (12.09 - gap * (n - 1)) / n
      const cardH = Math.min(4.35, bodyH - 0.16), cardY = bodyTopY + (bodyH - cardH) / 2
      members.forEach((it, idx) => {
        const cx = 0.62 + idx * (cardW + gap), avD = 0.78, avY = cardY + 0.26, role = it.role || it.tag || ''
        const innerY = avY + avD + (role ? 0.52 : 0.20), innerBox = { x: cx + 0.20, y: innerY, w: cardW - 0.40, h: Math.max(0.8, cardY + cardH - innerY - 0.16) }
        const fit = computeTextFit([it.title || '', it.text || '', ...(it.bullets ?? [])].filter(Boolean), innerBox, 'cardBody', { maxPt: 14.5, minPt: 12.5 })
        shapes.push(
          ox.card(`Team Card ${idx + 1}`, { x: cx, y: cardY, w: cardW, h: cardH }, { fill: tk.surface1, focal: idx === 0 }),
          ox.text(`Team Avatar ${idx + 1}`, { x: cx + (cardW - avD) / 2, y: avY, w: avD, h: avD }, monogramLetters(it.title || it.tag || 'T'), { preset: 'ellipse', fill: idx === 0 ? tk.accentPrimary : tk.surface2, stroke: tk.accentPrimary, strokePt: 1.25, sz: 18, color: idx === 0 ? tk.inkOnAccent : tk.accentText, bold: true, heading: true, align: 'ctr' }),
          ...(role ? [ox.pill(`Team Role ${idx + 1}`, { x: cx + (cardW - computeBadgePillWidth(role, 10.5, cardW - 0.36, 0.85)) / 2, y: avY + avD + 0.14, w: computeBadgePillWidth(role, 10.5, cardW - 0.36, 0.85), h: 0.28 }, role, { fill: tk.accentSoft, sz: 10.5, color: tk.accentText, marginsIn: { l: 0.04, r: 0.04, t: 0.01, b: 0.01 } })] : []),
          ox.text(`Team ${idx + 1}`, innerBox, [
            ...(it.title ? [ox.para(it.title, { sz: 16.5, bold: true, heading: true, align: 'ctr', sa: 6 })] : []),
            ...(it.text ? [ox.para(it.text, { sz: fit.fontPt, color: tk.inkSecondary, align: 'ctr', lh: 1.36, sa: 4 })] : []),
            ...(it.bullets ?? []).map((b) => ox.para(b, { sz: fit.fontPt, color: tk.inkSecondary, bullet: true, bulletColor: tk.accentPrimary, lh: 1.32, sa: 3 })),
          ], { anchor: 't', fontScale: fit.fontScale }),
        )
      })
    } else {
      const root = items[0] ?? { tag: 'CEO', title: title || '组织架构' }
      const rawCh = items.length > 1 ? items.slice(1, 6) : (root.bullets ?? []).slice(0, 5).map((b, i) => ({ tag: `DEPT ${i + 1}`, title: b }))
      const children = rawCh.length ? rawCh : [{ title: '核心业务单元' }], nCh = children.length
      const rootW = 4.4, rootH = 1.18, rootX = (CANVAS_IN.w - rootW) / 2, rootY = bodyTopY + 0.08
      const busY = rootY + rootH + 0.38, chY = busY + 0.36, chH = Math.max(1.85, bodyBottomY - chY - 0.10), gap = nCh >= 5 ? 0.18 : 0.26
      const chW = (12.09 - gap * (nCh - 1)) / nCh, chCxs = children.map((_, i) => 0.62 + i * (chW + gap) + chW / 2)
      shapes.push(
        ox.card('Org Root', { x: rootX, y: rootY, w: rootW, h: rootH }, { fill: tk.accentSoft, focal: true }),
        ox.text('Org 0', { x: rootX + 0.18, y: rootY + 0.10, w: rootW - 0.36, h: rootH - 0.20 }, [
          ...((root.role || root.tag) ? [[(root.role || root.tag).toUpperCase(), { sz: 10, color: tk.accentText, bold: true, align: 'ctr', spc: 120, sa: 2 }]] : []),
          [root.title || '', { sz: 16.5, bold: true, heading: true, align: 'ctr', sa: root.text ? 2 : 0 }],
          ...(root.text ? [[root.text, { sz: 12.5, color: tk.inkSecondary, align: 'ctr' }]] : []),
        ]),
        ox.line('Org Trunk', { x: CANVAS_IN.w / 2, y: rootY + rootH }, { x: CANVAS_IN.w / 2, y: busY }, { color: tk.accentPrimary, widthPt: 1.5 }),
        ...(chCxs.length >= 2 ? [ox.line('Org Bus', { x: chCxs[0], y: busY }, { x: chCxs[chCxs.length - 1], y: busY }, { color: tk.accentPrimary, widthPt: 1.5 })] : []),
      )
      children.forEach((ch, idx) => {
        const cx = 0.62 + idx * (chW + gap), role = ch.role || ch.tag || '', inTop = chY + (role ? 0.54 : 0.20)
        const inBox = { x: cx + 0.16, y: inTop, w: chW - 0.32, h: Math.max(0.8, chY + chH - inTop - 0.14) }
        const bLines = [ch.text || '', ...(ch.bullets ?? [])].filter(Boolean)
        const fit = computeTextFit([ch.title || '', ...bLines], inBox, 'cardBody', { maxPt: 14, minPt: 12 })
        shapes.push(
          ox.line(`Org Branch ${idx + 1}`, { x: chCxs[idx], y: busY }, { x: chCxs[idx], y: chY }, { color: tk.accentPrimary, widthPt: 1.25 }),
          ox.card(`Org Child ${idx + 1}`, { x: cx, y: chY, w: chW, h: chH }, { fill: tk.surface1, focal: false }),
          ...(role ? [ox.text(`Org Tag ${idx + 1}`, { x: cx + 0.16, y: chY + 0.16, w: computeBadgePillWidth(role, 10, chW - 0.28, 0.54), h: 0.28 }, role, { preset: cardPreset, adj: roundRectAdj(computeBadgePillWidth(role, 10, chW - 0.28, 0.54), 0.28, Math.min(6, chromeCfg.cardRadiusPx)), fill: tk.accentSoft, marginsIn: { l: 0.03, r: 0.03, t: 0.01, b: 0.01 }, sz: 10, color: tk.accentText, bold: true, align: 'ctr' })] : []),
          ox.text(`Org ${idx + 1}`, inBox, [
            ...(ch.title ? [ox.para(ch.title, { sz: Math.min(16, fit.fontPt + 1.5), bold: true, heading: true, sa: bLines.length ? 5 : 0 })] : []),
            ...(ch.text ? [ox.para(ch.text, { sz: fit.fontPt, color: tk.inkSecondary, lh: 1.32, sa: 4 })] : []),
            ...(ch.bullets ?? []).map((b) => ox.para(b, { sz: fit.fontPt, color: tk.inkSecondary, bullet: true, bulletColor: tk.accentPrimary, lh: 1.3, sa: 3 })),
          ], { anchor: 't', fontScale: fit.fontScale }),
        )
      })
    }
    return shapes.join('')
  }

  if (layout === 'process') {
    const items = resolveEffectiveItems(slide).slice(0, 6), n = Math.max(1, items.length)
    if (variant === 'flywheel') {
      const cx = CANVAS_IN.w / 2, cy = bodyTopY + bodyH / 2, hubD = Math.min(2.28, bodyH * 0.46), ringD = Math.min(4.25, bodyH * 0.86)
      const hubTxt = (slide.text?.trim().length <= 18 ? slide.text.trim() : '') || (slide.subtitle?.trim().length <= 18 ? slide.subtitle.trim() : '') || (langAttr === 'en-US' ? 'Growth\nFlywheel' : '增长飞轮')
      const cardW = 4.32, cardH = Math.min(1.88, (bodyH - 0.56) / 2)
      const corners = [
        { x: 0.62, y: bodyTopY + 0.08, w: cardW, h: cardH }, { x: 12.71 - cardW, y: bodyTopY + 0.08, w: cardW, h: cardH },
        { x: 12.71 - cardW, y: bodyBottomY - cardH - 0.08, w: cardW, h: cardH }, { x: 0.62, y: bodyBottomY - cardH - 0.08, w: cardW, h: cardH },
      ]
      shapes.push(
        ox.ellipse('Flywheel Orbit', { x: cx - ringD / 2, y: cy - ringD / 2, w: ringD, h: ringD }, { stroke: tk.hairline, strokePt: 1.5, dash: 'dash' }),
        ox.text('Flywheel Hub', { x: cx - hubD / 2, y: cy - hubD / 2, w: hubD, h: hubD }, hubTxt, { preset: 'ellipse', fill: tk.accentPrimary, stroke: tk.canvas, strokePt: 2.0, marginsIn: { l: 0.16, r: 0.16, t: 0.12, b: 0.12 }, sz: 15, color: tk.inkOnAccent, bold: true, heading: true, align: 'ctr', lh: 1.22 }),
      )
      items.slice(0, 4).forEach((it, idx) => {
        const box = corners[idx], tag = it.tag || String(idx + 1).padStart(2, '0'), tagW = computeBadgePillWidth(tag, 10.5, 1.5, 0.48)
        const badge = it.conversion || it.delta || '', bodyTxt = [it.text, ...(it.bullets ?? [])].filter(Boolean).join('；')
        const ib = { x: box.x + 0.18, y: box.y + 0.52, w: box.w - 0.36, h: box.h - 0.64 }, fit = computeTextFit([it.title || '', bodyTxt], ib, 'cardBody', { maxPt: 14.5, minPt: 12.5 })
        shapes.push(
          ox.card(`Flywheel Surface ${idx + 1}`, box, { fill: idx === 0 ? tk.accentSoft : tk.surface1, focal: idx === 0 }),
          ox.text(`Flywheel Tag ${idx + 1}`, { x: box.x + 0.18, y: box.y + 0.16, w: tagW, h: 0.28 }, tag, { preset: cardPreset, adj: roundRectAdj(tagW, 0.28, Math.min(6, chromeCfg.cardRadiusPx)), fill: tk.accentPrimary, marginsIn: { l: 0.03, r: 0.03, t: 0.01, b: 0.01 }, sz: 10.5, color: tk.inkOnAccent, bold: true, heading: true, align: 'ctr' }),
          ...(badge ? [ox.pill(`Flywheel Delta ${idx + 1}`, { x: box.x + box.w - computeBadgePillWidth(badge, 10, 1.4, 0.62) - 0.16, y: box.y + 0.16, w: computeBadgePillWidth(badge, 10, 1.4, 0.62), h: 0.28 }, badge, { fill: tk.surface2, stroke: tk.hairline, strokePt: 0.5, sz: 10, color: tk.accentText, marginsIn: { l: 0.03, r: 0.03, t: 0.01, b: 0.01 } })] : []),
          ox.text(`Flywheel ${idx + 1}`, ib, [
            ...(it.title ? [ox.para(it.title, { sz: Math.min(16, fit.fontPt + 1.5), bold: true, heading: true, sa: 4 })] : []),
            ...(bodyTxt ? [ox.para(bodyTxt, { sz: fit.fontPt, color: tk.inkSecondary, lh: 1.35 })] : []),
          ], { anchor: 't', fontScale: fit.fontScale }),
        )
      })
      shapes.push(
        ox.rect('Flywheel Arrow Top', { x: cx - 0.26, y: corners[0].y + cardH / 2 - 0.14, w: 0.52, h: 0.28 }, { preset: 'rightArrow', fill: tk.accentPrimary }),
        ox.rect('Flywheel Arrow Right', { x: corners[1].x + cardW / 2 - 0.14, y: cy - 0.22, w: 0.28, h: 0.44 }, { preset: 'downArrow', fill: tk.accentPrimary }),
        ox.rect('Flywheel Arrow Bottom', { x: cx - 0.26, y: corners[2].y + cardH / 2 - 0.14, w: 0.52, h: 0.28 }, { preset: 'leftArrow', fill: tk.accentPrimary }),
        ox.rect('Flywheel Arrow Left', { x: corners[0].x + cardW / 2 - 0.14, y: cy - 0.22, w: 0.28, h: 0.44 }, { preset: 'upArrow', fill: tk.accentPrimary }),
      )
    } else if (variant === 'chevron') {
      const ov = n > 1 ? 0.08 : 0, chevW = (12.09 + (n - 1) * ov) / n, chevY = bodyTopY + 0.08, chevH = 0.88
      const dGap = 0.16, colW = (12.09 - dGap * (n - 1)) / n, dY = chevY + chevH + 0.20, dH = Math.max(1.55, bodyBottomY - dY - 0.06)
      items.forEach((it, idx) => {
        const isF = idx === 0, isL = idx === n - 1 && n >= 3
        const fill = isF ? tk.accentPrimary : isL ? tk.accentSecondary : tk.surface2
        const ink = isF ? tk.inkOnAccent : isL ? (relativeLuminance(tk.accentSecondary) > 0.36 ? '#0F172A' : '#FFFFFF') : tk.inkPrimary
        const tag = it.tag || String(idx + 1).padStart(2, '0'), cardBox = { x: 0.62 + idx * (colW + dGap), y: dY, w: colW, h: dH }
        const conv = it.conversion || it.delta || (it.value ? `${it.value}${it.unit ? ' ' + it.unit : ''}` : '')
        const lines = [...(conv ? [`**${conv}**`] : []), ...(it.text ? [it.text] : []), ...(Array.isArray(it.bullets) ? it.bullets : [])]
        shapes.push(
          ox.text(`Chevron Stage ${idx + 1}`, { x: 0.62 + idx * (chevW - ov), y: chevY, w: chevW, h: chevH }, `${tag ? `${tag} · ` : ''}${it.title || ''}`, {
            preset: isF ? 'homePlate' : 'chevron', adjs: { adj: 20000 }, fill, stroke: tk.canvas, strokePt: 2.0, marginsIn: { l: isF ? 0.14 : 0.28, r: 0.24, t: 0.06, b: 0.06 }, sz: n >= 5 ? 13 : 14.5, color: ink, bold: true, heading: true, align: 'ctr', lh: 1.18,
          }),
          ox.card(`Chevron Detail Surface ${idx + 1}`, cardBox, { fill: isF ? tk.accentSoft : tk.surface1, focal: isF }),
        )
        if (lines.length) {
          const ib = { x: cardBox.x + 0.16, y: cardBox.y + 0.16, w: cardBox.w - 0.32, h: cardBox.h - 0.30 }, fit = computeTextFit(lines, ib, 'cardBody', { maxPt: 14, minPt: 12.5 })
          shapes.push(ox.text(`Chevron Detail ${idx + 1}`, ib, lines.map((ln, li) => ox.para(ln, { sz: fit.fontPt, color: li === 0 && conv ? tk.accentText : tk.inkSecondary, accentColor: tk.accentText, lh: 1.36, sa: 4 })), { anchor: 't', fontScale: fit.fontScale }))
        }
      })
    } else if (variant === 'layers' || variant === 'funnel') {
      const gapY = 0.14, rowH = Math.min(0.92, (bodyH - gapY * (n - 1)) / n), startY = bodyTopY + (bodyH - (rowH * n + gapY * (n - 1))) / 2
      const hasConv = variant === 'funnel' && items.some((it) => it.conversion || it.delta), maxW = hasConv ? 10.2 : 12.09
      items.forEach((it, idx) => {
        const shrink = variant === 'funnel' ? idx * ((maxW * 0.34) / Math.max(1, n - 1)) : 0, w = maxW - shrink, y = startY + idx * (rowH + gapY), isF = idx === 0
        const fVal = variant === 'funnel' && it.value ? `  ·  ${it.value}${it.unit ? ' ' + it.unit : ''}` : ''
        shapes.push(ox.text(`Layer ${idx + 1}`, { x: 0.62 + shrink / 2, y, w, h: rowH }, `${it.tag ? `${it.tag}  ·  ` : ''}${it.title || ''}${fVal}${it.text ? `  —  ${it.text}` : ''}`, {
          preset: cardPreset, adj: roundRectAdj(w, rowH, chromeCfg.cardRadiusPx), fill: isF ? tk.accentPrimary : (idx % 2 === 1 ? tk.surface2 : tk.surface1),
          stroke: chromeCfg.cardBorderless ? '' : (isF ? tk.accentPrimary : tk.hairline), strokePt: 0.75, marginsIn: { l: 0.24, r: 0.24, t: 0.06, b: 0.06 },
          sz: 15, color: isF ? tk.inkOnAccent : tk.inkPrimary, secondaryColor: isF ? tk.inkOnAccent : tk.inkSecondary, bold: isF, align: variant === 'funnel' ? 'ctr' : 'l', autoLeadBold: !isF,
        }))
        const cb = variant === 'funnel' ? (it.conversion || it.delta || '') : ''
        if (cb) shapes.push(ox.pill(`Funnel Conversion ${idx + 1}`, { x: 0.62 + maxW + 0.24, y: y + (rowH - 0.38) / 2, w: 12.71 - (0.62 + maxW + 0.24), h: 0.38 }, `↓ ${cb}`, { fill: tk.accentSoft, stroke: tk.accentPrimary, strokePt: 0.75, sz: 11.5, color: tk.accentText, marginsIn: { l: 0.06, r: 0.06, t: 0.02, b: 0.02 } }))
      })
    } else if (variant === 'timeline') {
      const spineY = bodyTopY + 0.72, gap = 0.20, stepW = (12.09 - gap * (n - 1)) / n
      shapes.push(ox.line('Timeline axis', { x: 0.85, y: spineY }, { x: 12.48, y: spineY }, { color: tk.accentPrimary, widthPt: 2.0 }))
      items.forEach((it, idx) => {
        const x = 0.62 + idx * (stepW + gap), cx = x + stepW / 2, cb = { x, y: spineY + 0.36, w: stepW, h: Math.max(1.8, bodyBottomY - (spineY + 0.42)) }
        const fit = computeTextFit([it.title || '', it.text || ''], cb, 'cardBody', { maxPt: 14.5, minPt: 13.5 })
        shapes.push(
          ox.ellipse(`Timeline Node ${idx + 1}`, { x: cx - 0.15, y: spineY - 0.15, w: 0.30, h: 0.30 }, { fill: idx === n - 1 ? tk.accentPrimary : tk.surface1, stroke: tk.accentPrimary, strokePt: 2.0 }),
          ox.text(`Timeline Tag ${idx + 1}`, { x, y: bodyTopY + 0.10, w: stepW, h: 0.38 }, it.tag || `0${idx + 1}`, { marginsIn: { l: 0.02, r: 0.02, t: 0, b: 0 }, sz: 13, color: tk.accentText, bold: true, heading: true, align: 'ctr' }),
          ox.text(`Step ${idx + 1}`, cb, [
            ...(it.title ? [ox.para(it.title, { sz: Math.min(16.5, fit.fontPt + 1.5), bold: true, heading: true, sa: 6 })] : []),
            ...(it.text ? [ox.para(it.text, { sz: fit.fontPt, color: tk.inkSecondary, lh: 1.4 })] : []),
          ], { preset: cardPreset, adj: roundRectAdj(cb.w, cb.h, chromeCfg.cardRadiusPx), fill: tk.surface1, stroke: chromeCfg.cardBorderless ? '' : tk.hairline, strokePt: 0.75, anchor: 't', marginsIn: { l: 0.16, r: 0.16, t: 0.16, b: 0.14 }, fontScale: fit.fontScale }),
        )
      })
    } else {
      const aGap = n <= 4 ? 0.36 : 0.24, cardW = (12.09 - aGap * (n - 1)) / n
      const maxU = Math.max(...items.map((it) => measureEmWidth(`${it.title || ''} ${it.text || ''}`)), 12)
      const cardH = Math.min(maxU <= 34 ? 2.58 : maxU <= 64 ? 3.05 : 3.55, bodyH - 0.24), cardY = bodyTopY + (bodyH - cardH) / 2
      items.forEach((it, idx) => {
        const x = 0.62 + idx * (cardW + aGap), tag = it.tag || String(idx + 1).padStart(2, '0')
        const ib = { x: x + 0.18, y: cardY + 0.66, w: cardW - 0.36, h: cardH - 0.84 }, fit = computeTextFit([it.title || '', it.text || ''], ib, 'cardBody', { maxPt: 15, minPt: 13.5 })
        shapes.push(
          ox.card(`Step Surface ${idx + 1}`, { x, y: cardY, w: cardW, h: cardH }, { fill: tk.surface1, focal: idx === n - 1 }),
          chromeCfg.useDisplayNumeral
            ? ox.text(`Step Number ${idx + 1}`, { x: x + 0.18, y: cardY + 0.14, w: cardW - 0.36, h: 0.42 }, tag, { sz: /^\d+$/.test(tag) ? 22 : 12, color: tk.accentText, bold: true, heading: true })
            : ox.text(`Step Number ${idx + 1}`, { x: x + 0.18, y: cardY + 0.18, w: computeBadgePillWidth(tag, 12, cardW - 0.36, 0.50), h: 0.36 }, tag, { preset: cardPreset, adj: roundRectAdj(computeBadgePillWidth(tag, 12, cardW - 0.36, 0.50), 0.36, Math.min(6, chromeCfg.cardRadiusPx)), fill: tk.accentPrimary, marginsIn: { l: 0.04, r: 0.04, t: 0.02, b: 0.02 }, sz: 12, color: tk.inkOnAccent, bold: true, heading: true, align: 'ctr' }),
          ox.text(`Step ${idx + 1}`, ib, [
            ...(it.title ? [ox.para(it.title, { sz: Math.min(17, fit.fontPt + 1.5), bold: true, heading: true, sa: 6 })] : []),
            ...(it.text ? [ox.para(it.text, { sz: fit.fontPt, color: tk.inkSecondary, lh: 1.42 })] : []),
          ], { anchor: 't', fontScale: fit.fontScale }),
          ...(idx < n - 1 ? [ox.rect(`Step Connector ${idx + 1}`, { x: x + cardW + aGap * 0.18, y: cardY + cardH / 2 - 0.12, w: aGap * 0.64, h: 0.24 }, { preset: 'rightArrow', fill: tk.accentPrimary })] : []),
        )
      })
    }
    return shapes.join('')
  }
  return null
}

// ---------------------------------------------------------------------------
// 8. 统一 HTML 分发
// ---------------------------------------------------------------------------

export function renderDiagramSlideBodyHtml(slide, ctx) {
  const { theme, langId, chromeStyle } = ctx, layout = slide.layout || 'bullets', variant = slide.variant || '', title = slide.title || ''
  if (layout === 'harvey') return renderHarveyTableHtml(slide)
  if (layout === 'marimekko') return renderMarimekkoHtml(slide, theme, langId)
  if (layout === 'sankey') return renderSankeyHtml(slide, theme, langId)
  if (layout === 'value-chain') return renderPorterValueChainHtml(slide, langId)
  if (layout === 'swot' || (layout === 'matrix' && variant === 'swot')) return renderSwotHtml(slide, langId)

  if (layout === 'gantt') {
    const { cols, colCount, rows } = resolveGanttSpec(slide, variant)
    const corner = variant === 'swimlane' ? (langId === 'en' ? 'WORKSTREAM / TASK' : '泳道 / 任务项') : (langId === 'en' ? 'INITIATIVE / MILESTONE' : '任务里程碑')
    return `<div class="gantt-board" style="--gantt-cols:${colCount}"><div class="gantt-head"><div class="gantt-corner">${escapeHtml(corner)}</div><div class="gantt-col-heads">${cols.map((c) => `<div class="gantt-col-head">${escapeHtml(c)}</div>`).join('')}</div></div><div class="gantt-rows">${
      rows.map(({ it, idx, startSlot, spanSlot, isPureMilestone, hasEndMilestone }) => {
        const lPct = ((startSlot / colCount) * 100).toFixed(2), wPct = ((spanSlot / colCount) * 100).toFixed(2)
        const mPct = Math.min(98, Math.max(2, ((startSlot + 0.5) / colCount) * 100)).toFixed(2), lbl = it.value || it.delta || ''
        return `<div class="gantt-row" data-item-index="${idx}"><div class="gantt-label surface-card">${it.tag ? `<span class="gantt-tag">${escapeHtml(it.tag)}</span>` : ''}<span class="gantt-task" data-item-field="title">${renderInlineHtml(it.title || it.text || '')}</span></div><div class="gantt-track">${
          isPureMilestone
            ? `<span class="gantt-milestone" style="left:${mPct}%"></span>${lbl || it.text ? `<span class="gantt-m-label" style="left:${mPct}%">${escapeHtml(lbl || it.text)}</span>` : ''}`
            : `<div class="gantt-bar tone-${escapeHtml(it.status || 'accent')}" style="left:${lPct}%;width:${wPct}%">${lbl ? `<span>${escapeHtml(lbl)}</span>` : ''}${hasEndMilestone ? '<span class="gantt-bar-milestone" aria-hidden="true"></span>' : ''}</div>`
        }</div></div>`
      }).join('')
    }</div></div>`
  }

  if (layout === 'architecture') {
    const { all, hasSidecar, sidecarItems, tierItems } = splitArchItems(slide), arrow = variant === 'platform' ? '↕' : '↓'
    return `<div class="arch-board${hasSidecar ? ' has-sidecar' : ''}"><div class="arch-tiers">${tierItems.map((it, idx) => {
      const mods = it.bullets?.length ? it.bullets : (it.text ? [it.text] : [])
      return `<div class="surface-card arch-tier${idx === 0 ? ' is-focal' : ''}" data-item-index="${all.indexOf(it)}"><div class="arch-tier-head">${it.tag ? `<span class="kicker arch-tag">${escapeHtml(it.tag)}</span>` : ''}<div class="card-title" data-item-field="title">${renderInlineHtml(it.title || '')}</div></div><div class="arch-modules cols-${Math.max(1, mods.length)}">${mods.map((m) => `<div class="arch-module">${renderInlineHtml(m, { autoLeadBold: true })}</div>`).join('')}</div></div>${idx < tierItems.length - 1 ? `<div class="arch-flow-arrows" aria-hidden="true"><span>${arrow}</span><span>${arrow}</span></div>` : ''}`
    }).join('')}</div>${hasSidecar ? `<aside class="arch-sidecar-col">${sidecarItems.map((sc) =>
      `<div class="surface-card arch-sidecar is-focal" data-item-index="${all.indexOf(sc)}">${sc.tag ? `<span class="kicker">${escapeHtml(sc.tag)}</span>` : ''}<div class="card-title" data-item-field="title">${renderInlineHtml(sc.title || '')}</div>${sc.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(sc.text)}</div>` : ''}${sc.bullets?.length ? `<ul class="card-bullets">${sc.bullets.map((b) => `<li>${renderInlineHtml(b, { autoLeadBold: true })}</li>`).join('')}</ul>` : ''}</div>`
    ).join('')}</aside>` : ''}</div>`
  }

  if (layout === 'tam') {
    const items = resolveTamItems(slide)
    return `<div class="tam-board"><div class="tam-circles">${items.map((it, i) =>
      `<div class="tam-circle tam-ring-${i}${i === items.length - 1 ? ' is-inner' : ''}"><span class="tam-ring-label">${escapeHtml(it.shortTag + (it.value ? ` · ${it.value}${it.unit ? ' ' + it.unit : ''}` : ''))}</span></div>`
    ).join('')}</div><div class="tam-cards">${items.map((it, i) => {
      const bt = [it.text, ...(it.bullets ?? [])].filter(Boolean).join('；')
      return `<div class="surface-card tam-card${i === items.length - 1 ? ' is-focal' : ''}" data-item-index="${i}"><div class="tam-card-meta"><span class="item-badge">${escapeHtml(it.tag)}</span>${it.value ? `<strong class="tam-card-val" data-item-field="value">${escapeHtml(it.value + (it.unit ? ' ' + it.unit : ''))}</strong>` : ''}</div><div class="tam-card-copy">${it.title ? `<div class="card-title" data-item-field="title">${renderInlineHtml(it.title)}</div>` : ''}${bt ? `<div class="card-body" data-item-field="text">${renderInlineHtml(bt)}</div>` : ''}</div></div>`
    }).join('')}</div></div>`
  }

  if (layout === 'org') {
    const items = resolveEffectiveItems(slide)
    if (variant === 'team') {
      const members = items.slice(0, 4)
      return `<div class="layout-grid team-grid cols-${Math.max(1, members.length)}">${members.map((it, i) =>
        `<article class="surface-card team-card${i === 0 ? ' is-focal' : ''}" data-item-index="${i}"><div class="team-avatar">${escapeHtml(monogramLetters(it.title || it.tag || 'T'))}</div>${(it.role || it.tag) ? `<span class="team-role">${escapeHtml(it.role || it.tag)}</span>` : ''}${it.title ? `<h3 class="card-title" data-item-field="title">${renderInlineHtml(it.title)}</h3>` : ''}${it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : ''}${it.bullets?.length ? `<ul class="card-bullets">${it.bullets.map((b) => `<li>${renderInlineHtml(b, { autoLeadBold: true })}</li>`).join('')}</ul>` : ''}</article>`
      ).join('')}</div>`
    }
    const root = items[0] ?? { tag: 'CEO', title: title || '组织架构' }
    const rawCh = items.length > 1 ? items.slice(1, 6) : (root.bullets ?? []).slice(0, 5).map((b, i) => ({ tag: `DEPT ${i + 1}`, title: b }))
    const children = rawCh.length ? rawCh : [{ title: '核心业务单元' }]
    return `<div class="org-tree"><div class="org-root-wrap"><div class="surface-card org-root is-focal" data-item-index="0">${(root.role || root.tag) ? `<span class="kicker">${escapeHtml(root.role || root.tag)}</span>` : ''}<div class="card-title" data-item-field="title">${renderInlineHtml(root.title || '')}</div>${root.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(root.text)}</div>` : ''}</div></div><div class="org-trunk" aria-hidden="true"></div><div class="org-children cols-${Math.max(1, children.length)}">${children.map((ch, i) =>
      `<div class="org-branch"><div class="surface-card org-child" data-item-index="${items.length > 1 ? i + 1 : i}">${(ch.role || ch.tag) ? `<span class="item-badge">${escapeHtml(ch.role || ch.tag)}</span>` : ''}<div class="card-title" data-item-field="title">${renderInlineHtml(ch.title || '')}</div>${ch.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(ch.text)}</div>` : ''}${ch.bullets?.length ? `<ul class="card-bullets">${ch.bullets.map((b) => `<li>${renderInlineHtml(b, { autoLeadBold: true })}</li>`).join('')}</ul>` : ''}</div></div>`
    ).join('')}</div></div>`
  }

  if (layout === 'process') {
    const items = resolveEffectiveItems(slide).slice(0, 6), badgeCls = chromeStyle === 'editorial-folio' ? 'item-badge is-editorial-num' : 'item-badge'
    if (variant === 'flywheel') {
      const hub = (slide.text?.trim().length <= 18 ? slide.text.trim() : '') || (slide.subtitle?.trim().length <= 18 ? slide.subtitle.trim() : '') || (langId === 'en' ? 'Growth Flywheel' : '增长飞轮')
      return `<div class="flywheel-stage"><div class="flywheel-hub">${escapeHtml(hub)}</div>${items.slice(0, 4).map((it, i) => {
        const bt = [it.text, ...(it.bullets ?? [])].filter(Boolean).join('；')
        return `<div class="surface-card flywheel-node node-${i}${i === 0 ? ' is-focal' : ''}" data-item-index="${i}"><div class="flywheel-node-top"><span class="${badgeCls}">${escapeHtml(it.tag || String(i + 1).padStart(2, '0'))}</span>${(it.conversion || it.delta) ? `<span class="funnel-conversion-badge">${escapeHtml(it.conversion || it.delta)}</span>` : ''}</div>${it.title ? `<div class="card-title" data-item-field="title">${renderInlineHtml(it.title)}</div>` : ''}${bt ? `<div class="card-body" data-item-field="text">${renderInlineHtml(bt)}</div>` : ''}</div>`
      }).join('')}</div>`
    }
    if (variant === 'chevron') {
      return `<ol class="layout-grid chevron-board cols-${Math.max(1, items.length)}">${items.map((it, i) => {
        const isF = i === 0, isL = i === items.length - 1 && items.length >= 3, conv = it.conversion || it.delta || (it.value ? `${it.value}${it.unit ? ' ' + it.unit : ''}` : '')
        const lines = [...(it.text ? [it.text] : []), ...(Array.isArray(it.bullets) ? it.bullets : [])]
        return `<li class="chevron-col" data-item-index="${i}"><div class="chevron-arrow${isF ? ' is-first' : isL ? ' is-last' : ''}"><span class="chevron-tag">${escapeHtml(it.tag || String(i + 1).padStart(2, '0'))}</span>${it.title ? `<span class="chevron-title" data-item-field="title">${renderInlineHtml(it.title)}</span>` : ''}</div><div class="surface-card chevron-detail${isF ? ' is-focal' : ''}">${conv ? `<span class="funnel-conversion-badge chevron-metric">${escapeHtml(conv)}</span>` : ''}${lines.length ? `<div class="card-body" data-item-field="text">${lines.map((l) => renderInlineHtml(l)).join('<br>')}</div>` : ''}</div></li>`
      }).join('')}</ol>`
    }
    const modeCls = variant === 'timeline' ? 'is-timeline' : variant === 'layers' ? 'is-layers' : variant === 'funnel' ? 'is-funnel' : 'is-steps'
    return `<ol class="layout-grid process-grid ${modeCls} cols-${Math.max(1, items.length)}">${items.map((it, i) => {
      const conv = variant === 'funnel' ? (it.conversion || it.delta || '') : '', vs = variant === 'funnel' && it.value ? ` · ${it.value}${it.unit ? ' ' + it.unit : ''}` : ''
      return `<li class="surface-card process-step" style="--step:${i};--total:${items.length}" data-item-index="${i}"><span class="${badgeCls}">${escapeHtml(it.tag || String(i + 1).padStart(2, '0'))}</span><div class="process-copy">${it.title ? `<div class="card-title" data-item-field="title">${renderInlineHtml(it.title)}${vs ? `<span class="funnel-val">${escapeHtml(vs)}</span>` : ''}</div>` : ''}${it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : ''}</div>${conv ? `<span class="funnel-conversion-badge">↓ ${escapeHtml(conv)}</span>` : ''}</li>`
    }).join('')}</ol>`
  }
  return null
}

export const DIAGRAMS_CSS = `
.process-grid.is-timeline{position:relative;padding-top:28px;align-items:stretch}
.process-grid.is-timeline::before{content:"";position:absolute;left:4%;right:4%;top:11px;height:3px;border-radius:99px;background:linear-gradient(90deg,var(--accent),var(--accent2))}
.process-grid.is-timeline .process-step{position:relative;overflow:visible}
.process-grid.is-timeline .process-step::before{content:"";position:absolute;left:50%;top:-23px;width:13px;height:13px;border-radius:50%;background:var(--accent);border:3px solid var(--bg);box-shadow:0 0 0 2px var(--accent);transform:translateX(-50%);z-index:2}
.process-grid.is-steps{gap:24px;align-items:stretch}
.process-grid.is-steps .process-step{position:relative;overflow:visible}
.process-grid.is-steps .process-step:not(:last-child)::after{content:"→";position:absolute;right:-20px;top:50%;transform:translateY(-50%);font-family:var(--font-heading);font-weight:800;font-size:18px;color:var(--accent-text);pointer-events:none;z-index:2}
.process-grid.is-layers,.process-grid.is-funnel{grid-template-columns:1fr;gap:10px}
.process-grid.is-layers .process-step,.process-grid.is-funnel .process-step{flex-direction:row;align-items:center;padding:12px 20px}
.process-grid.is-funnel .process-step{width:calc(100% - var(--step, 0) * 8%);margin:0 auto;justify-content:center}
.funnel-conversion-badge{margin-left:auto;padding:3px 10px;border-radius:99px;background:var(--accent-soft);border:1px solid var(--accent);color:var(--accent-text);font-size:12px;font-weight:700;white-space:nowrap}
.flywheel-stage{position:relative;display:grid;grid-template-columns:1fr 1fr;gap:clamp(22px,3vw,42px) clamp(120px,14vw,220px);align-items:center;padding:8px 0}
.flywheel-hub{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:clamp(130px,13vw,190px);height:clamp(130px,13vw,190px);border-radius:50%;background:var(--accent);color:var(--ink-on-accent);border:4px solid var(--bg);display:flex;align-items:center;justify-content:center;text-align:center;padding:14px;font-family:var(--font-heading);font-weight:800;font-size:clamp(14px,1.4vw,20px);z-index:2;box-shadow:0 12px 32px rgba(0,0,0,.14)}
.flywheel-node-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.chevron-board{gap:12px;align-items:stretch}
.chevron-col{display:flex;flex-direction:column;gap:12px;min-width:0;list-style:none}
.chevron-arrow{min-height:68px;padding:12px 24px 12px 28px;background:var(--surface2);color:var(--fg);font-family:var(--font-heading);font-weight:700;font-size:clamp(13px,1.2vw,16px);display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:3px;clip-path:polygon(0 0,calc(100% - 16px) 0,100% 50%,calc(100% - 16px) 100%,0 100%,16px 50%)}
.chevron-arrow.is-first{padding-left:16px;background:var(--accent);color:var(--ink-on-accent);clip-path:polygon(0 0,calc(100% - 16px) 0,100% 50%,calc(100% - 16px) 100%,0 100%)}
.chevron-arrow.is-last{background:var(--accent2);color:var(--ink-on-accent2,#FFF)}
.chevron-tag{font-size:11px;opacity:.86;letter-spacing:.06em}
.chevron-detail{flex:1;padding:14px 16px;gap:8px}
.chevron-metric{margin-left:0;align-self:flex-start}
/* 5 Pro Diagrams CSS */
.gantt-board{display:flex;flex-direction:column;gap:8px;width:100%}
.gantt-head,.gantt-row{display:grid;grid-template-columns:minmax(220px,31%) 1fr;gap:12px;align-items:center}
.gantt-corner{background:var(--surface2);border:1px solid var(--hairline);border-radius:calc(var(--radius) * .6);padding:8px 12px;font-size:12px;font-weight:700;color:var(--muted)}
.gantt-col-heads{display:grid;grid-template-columns:repeat(var(--gantt-cols,4),minmax(0,1fr));border:1px solid var(--hairline);overflow:hidden}
.gantt-col-head{background:var(--surface2);padding:8px 6px;text-align:center;font-weight:700;font-size:13px;border-right:1px solid var(--hairline)}
.gantt-col-head:last-child{border-right:0}
.gantt-rows{display:flex;flex-direction:column;gap:8px}
.gantt-label{flex-direction:row;align-items:center;gap:10px;padding:8px 12px}
.gantt-tag{background:var(--accent-soft);color:var(--accent-text);font-size:11px;font-weight:700;padding:2px 8px;border-radius:4px;white-space:nowrap}
.gantt-task{font-weight:600;font-size:14px}
.gantt-track{position:relative;height:38px;background:var(--surface1);border:1px solid var(--hairline);overflow:visible;background-image:repeating-linear-gradient(to right,transparent,transparent calc(100% / var(--gantt-cols,4) - 1px),var(--hairline) calc(100% / var(--gantt-cols,4) - 1px),var(--hairline) calc(100% / var(--gantt-cols,4)))}
.gantt-bar{position:absolute;top:6px;bottom:6px;border-radius:calc(var(--radius) * .6);background:var(--accent);color:var(--ink-on-accent,#FFF);font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center;padding:0 8px}
.gantt-bar.tone-positive{background:var(--positive);color:var(--ink-on-positive,#FFF)}.gantt-bar.tone-warning{background:var(--warning);color:var(--ink-on-warning,#0F172A)}.gantt-bar.tone-negative{background:var(--negative);color:var(--ink-on-negative,#FFF)}
.gantt-milestone{position:absolute;top:50%;width:16px;height:16px;background:var(--accent);border:2px solid var(--bg);transform:translate(-50%,-50%) rotate(45deg)}
.gantt-bar-milestone{position:absolute;right:-7px;top:50%;width:14px;height:14px;background:var(--accent);border:2px solid var(--bg);transform:translateY(-50%) rotate(45deg);z-index:2}
.gantt-m-label{position:absolute;top:50%;transform:translate(14px,-50%);font-size:12px;font-weight:700;color:var(--accent-text);white-space:nowrap}
.arch-board{display:grid;grid-template-columns:1fr;gap:16px;width:100%}
.arch-board.has-sidecar{grid-template-columns:1fr minmax(210px,22%)}
.arch-tiers{display:flex;flex-direction:column;gap:6px}
.arch-tier{display:grid;grid-template-columns:minmax(160px,24%) 1fr;align-items:center;gap:14px;padding:12px 16px}
.arch-tier-head .kicker{margin-bottom:2px;font-size:11px}
.arch-modules{display:grid;gap:10px}
.arch-module{background:var(--bg);border:1px solid var(--hairline);border-radius:calc(var(--radius) * .6);padding:8px 12px;text-align:center;font-size:14px}
.arch-flow-arrows{display:flex;justify-content:space-around;color:var(--accent-text);font-weight:800;font-size:18px;line-height:1}
.arch-sidecar-col{display:flex;flex-direction:column;gap:12px}
.arch-sidecar{height:100%;justify-content:center}
.harvey-table th.is-ours{background:var(--accent);color:var(--ink-on-accent);border-color:var(--accent)}
.harvey-table td.is-ours{background:var(--accent-soft);font-weight:700}
.harvey-cell{text-align:center}
.harvey-ball{display:inline-block;width:22px;height:22px;border-radius:50%;border:2px solid var(--fg);vertical-align:middle}
.harvey-table td.is-ours .harvey-ball{border-color:var(--accent)}
.harvey-100{background:var(--fg)}.harvey-table td.is-ours .harvey-100{background:var(--accent)}
.harvey-75{background:conic-gradient(var(--fg) 0 270deg,transparent 270deg 360deg)}.harvey-table td.is-ours .harvey-75{background:conic-gradient(var(--accent) 0 270deg,transparent 270deg 360deg)}
.harvey-50{background:conic-gradient(var(--fg) 0 180deg,transparent 180deg 360deg)}.harvey-table td.is-ours .harvey-50{background:conic-gradient(var(--accent) 0 180deg,transparent 180deg 360deg)}
.harvey-25{background:conic-gradient(var(--fg) 0 90deg,transparent 90deg 360deg)}.harvey-table td.is-ours .harvey-25{background:conic-gradient(var(--accent) 0 90deg,transparent 90deg 360deg)}
.harvey-0{background:transparent;border-color:var(--muted)}
.harvey-check{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;font-weight:800;font-size:13px}
.harvey-check.is-yes{background:var(--positive);color:var(--ink-on-positive,#FFF)}
.harvey-check.is-no{background:var(--surface2);color:var(--muted)}
.tam-board{display:grid;grid-template-columns:minmax(280px,43%) 1fr;gap:28px;align-items:center;width:100%}
.tam-circles{position:relative;width:100%;aspect-ratio:1/1;max-height:380px;margin:0 auto}
.tam-circle{position:absolute;left:50%;bottom:0;transform:translateX(-50%);border-radius:50%;border:2px solid var(--accent);display:flex;justify-content:center;padding-top:14px;background:var(--surface1)}
.tam-ring-0{width:94%;height:94%}.tam-ring-1{width:64%;height:64%;background:var(--accent-soft)}.tam-ring-2{width:37%;height:37%;background:var(--accent);color:var(--ink-on-accent);align-items:center;padding-top:0}
.tam-ring-label{font-family:var(--font-heading);font-weight:800;font-size:clamp(12px,1.15vw,15px);color:var(--accent-text);max-width:74%;text-align:center}
.tam-ring-2 .tam-ring-label{color:var(--ink-on-accent)}
.tam-cards{display:flex;flex-direction:column;gap:14px}
.tam-card{flex-direction:row;align-items:center;gap:16px;padding:14px 18px}
.tam-card-meta{display:flex;flex-direction:column;gap:4px;min-width:136px}
.tam-card-val{font-family:var(--font-heading);font-size:clamp(18px,1.8vw,26px);color:var(--accent-text)}
.funnel-val{color:var(--accent-text);font-weight:700}
.process-step:first-child .funnel-val{color:inherit}
.org-tree{display:flex;flex-direction:column;align-items:center;width:100%}
.org-root-wrap{display:flex;justify-content:center;width:100%}
.org-root{min-width:min(380px,60%);text-align:center;align-items:center}
.org-trunk{width:2px;height:24px;background:var(--accent)}
.org-children{display:grid;gap:16px;width:100%;border-top:2px solid var(--accent);padding-top:20px}
.org-branch{position:relative}
.org-branch::before{content:"";position:absolute;top:-20px;left:50%;width:2px;height:20px;background:var(--accent);transform:translateX(-50%)}
.org-child{height:100%}
.team-card{align-items:center;text-align:center}
.team-avatar{width:62px;height:62px;border-radius:50%;background:var(--accent);color:var(--ink-on-accent);display:flex;align-items:center;justify-content:center;font-family:var(--font-heading);font-weight:800;font-size:20px}
.team-role{display:inline-block;padding:3px 12px;border-radius:99px;background:var(--accent-soft);color:var(--accent-text);font-size:12px;font-weight:700}
.mekko-board{display:grid;grid-template-columns:1fr minmax(190px,21%);gap:20px;width:100%;min-height:360px;align-items:stretch}
.mekko-main{display:flex;flex-direction:column;gap:6px;min-width:0}
.mekko-headers{display:flex;width:100%;align-items:flex-end}
.mekko-col-head{display:flex;flex-direction:column;align-items:center;text-align:center;padding:0 4px;min-width:0;overflow:hidden}
.mekko-col-title{font-family:var(--font-heading);font-size:clamp(11px,1.05vw,14px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.mekko-col-size{font-size:11px;font-weight:700;color:var(--accent-text);font-variant-numeric:tabular-nums}
.mekko-columns{display:flex;width:100%;flex:1;min-height:290px;border:1px solid var(--hairline)}
.mekko-col{display:flex;flex-direction:column;min-width:0}
.mekko-cell{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;border:1.5px solid var(--bg);padding:2px 4px;overflow:hidden;font-variant-numeric:tabular-nums}
.mekko-seg-name{font-size:12px;font-weight:600;line-height:1.15;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mekko-seg-pct{font-family:var(--font-heading);font-size:13px;font-weight:800}
.mekko-axis{display:flex;justify-content:space-between;border-top:1.5px solid var(--muted);padding-top:4px;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
.mekko-legend{justify-content:flex-start;gap:14px}
.mekko-total{display:flex;flex-direction:column;gap:4px;padding-bottom:12px;border-bottom:1px solid var(--hairline)}
.mekko-total strong{font-family:var(--font-heading);font-size:clamp(22px,2.3vw,32px);color:var(--accent-text);font-variant-numeric:tabular-nums}
.mekko-legend-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.mekko-legend-list li{display:flex;align-items:center;gap:8px;font-size:13px}
.mekko-legend-list li.is-ours{color:var(--accent-text);font-weight:700}
.mekko-swatch{width:14px;height:14px;border-radius:3px;flex-shrink:0;border:1px solid var(--hairline)}
.mekko-leg-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mekko-leg-pct{font-variant-numeric:tabular-nums}
.sankey-board{width:100%;display:flex;align-items:center;justify-content:center}
.sankey-svg{width:100%;height:auto;max-height:430px;overflow:visible;font-family:var(--font-body)}
.porter-board{display:grid;grid-template-columns:1fr minmax(120px,13.5%);gap:12px;width:100%;align-items:stretch}
.porter-main{display:flex;flex-direction:column;gap:14px;min-width:0}
.porter-support-zone{display:grid;grid-template-columns:84px 1fr;gap:10px;align-items:stretch}
.porter-support-rail{background:var(--accent-soft);border:1px solid var(--accent);border-radius:calc(var(--radius) * .7);color:var(--accent-text);font-family:var(--font-heading);font-weight:800;font-size:13px;display:flex;align-items:center;justify-content:center;text-align:center;padding:8px}
.porter-support-beams{display:flex;flex-direction:column;gap:8px}
.porter-beam{flex-direction:row;align-items:center;gap:12px;padding:10px 16px;border-left:4px solid var(--accent2)}
.porter-beam strong{font-family:var(--font-heading);font-size:14px;white-space:nowrap}
.porter-beam span{font-size:13px;color:var(--ink-secondary);overflow:hidden;text-overflow:ellipsis}
.porter-margin-wedge{background:var(--accent);color:var(--ink-on-accent);font-family:var(--font-heading);font-weight:800;font-size:clamp(15px,1.5vw,21px);display:flex;align-items:center;justify-content:center;text-align:center;padding:16px 24px 16px 12px;clip-path:polygon(0 0,74% 0,100% 50%,74% 100%,0 100%,14% 50%)}
.swot-board{display:flex;flex-direction:column;gap:10px;width:100%}
.swot-cross{position:relative;display:grid;grid-template-columns:1fr 1fr;gap:14px;width:100%}
.swot-quad{padding:0;overflow:hidden;gap:0}
.swot-quad-head{padding:8px 16px;font-family:var(--font-heading);font-weight:800;font-size:14px;color:var(--ink-on-accent,#FFF);background:var(--accent)}
.swot-quad.tone-positive .swot-quad-head{background:var(--positive);color:var(--ink-on-positive,#FFF)}
.swot-quad.tone-warning .swot-quad-head{background:var(--warning);color:var(--ink-on-warning,#0F172A)}
.swot-quad.tone-negative .swot-quad-head{background:var(--negative);color:var(--ink-on-negative,#FFF)}
.swot-quad.swot-o .swot-quad-head{padding-right:108px}
.swot-quad.swot-t .swot-quad-head{padding-left:108px}
.swot-quad-body{padding:11px 16px;display:flex;flex-direction:column;gap:4px}
.swot-anchor{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:3;background:var(--accent);color:var(--ink-on-accent);border:4px solid var(--bg);border-radius:999px;padding:7px 18px;min-width:136px;font-family:var(--font-heading);font-weight:800;font-size:13px;line-height:1.25;text-align:center;box-shadow:0 10px 26px rgba(0,0,0,.16)}
.swot-tows-strip{gap:10px}
.swot-tows-pill{flex-direction:row;align-items:center;gap:10px;padding:8px 12px}
.swot-tows-pill .item-badge{white-space:nowrap;flex-shrink:0;min-width:34px;text-align:center}
.swot-tows-text{font-size:12.5px;color:var(--fg);font-weight:600;line-height:1.35}
`
