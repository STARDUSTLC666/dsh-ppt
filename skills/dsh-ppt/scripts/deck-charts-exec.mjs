/**
 * deck-charts-exec.mjs —— 4 套高管咨询级原生矢量图谱渲染器（零新增依赖）：
 *   1. `issue-tree`（MECE 逻辑议题树）
 *   2. `treemap`（Squarified Treemap 比例矩形树图）
 *   3. `gauge`（Stephen Few 水平子弹图 / OKR 达标仪）
 *   4. `pricing`（Good / Better / Best 商业报价矩阵）
 */

import { mixHex, bestContrastInk } from './deck-themes.mjs'
import {
  ZERO_MARGINS,
  escapeHtml,
  stripInlineMarkdown,
  renderInlineHtml,
  computeTextFit,
  resolveEffectiveItems,
  createOoxmlCtx,
} from './deck-chrome.mjs'

export const EXEC_CHART_LAYOUTS = new Set(['issue-tree', 'treemap', 'gauge', 'pricing'])

const parseNum = (raw, fallback = 0) => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const m = /[+-]?(?:\d+\.?\d*|\.\d+)/.exec(String(raw ?? '').replace(/,/g, ''))
  const n = m ? Number(m[0]) : NaN
  return Number.isFinite(n) ? n : fallback
}

const extractUnit = (raw) => {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  return /(%|％|亿元|亿美元|万元|美元|元|万|亿|k|K|M|B|GWh|GW|ms|s|家|人|天|小时|\/月|\/年|\/mo|\/yr)$/.exec(s)?.[1]
    || /^[¥$€£]/.exec(s)?.[0] || ''
}

const fmtCompact = (num, unit = '') => {
  if (!Number.isFinite(num)) return '0'
  const str = Math.abs(num) >= 1000
    ? Math.round(num).toLocaleString('en-US')
    : (Number.isInteger(num) ? String(num) : String(Number(num.toFixed(1))))
  if ('¥$€£'.includes(unit) && unit) return unit + str
  if (unit === '%' || unit === '％') return str + '%'
  return unit ? str + unit : str
}

// ---------------------------------------------------------------------------
// 1. issue-tree (MECE Logic Tree)
// ---------------------------------------------------------------------------

export function computeIssueTreeModel(slide) {
  const items = resolveEffectiveItems(slide).slice(0, 4)
  const rootLabel = stripInlineMarkdown(slide.text || slide.subtitle || slide.title || 'Core Strategic Question').slice(0, 56)
  const rootTag = stripInlineMarkdown(slide.kicker || 'ROOT ISSUE').slice(0, 22)
  const src = items.length > 0 ? items : [
    { tag: '01', title: '增长引擎', bullets: ['拓展高价值行业客户', '提升现有客户净留存 NRR'] },
    { tag: '02', title: '成本优化', bullets: ['推理算力单元成本压缩 40%', '自动化交付缩短实施周期'] },
    { tag: '03', title: '组织保障', bullets: ['建立标杆案例复用机制', '季度 OKR 与激励强绑定'] },
  ]
  const branches = src.map((it, idx) => {
    let leaves = Array.isArray(it.bullets) && it.bullets.length
      ? it.bullets.slice(0, 3).map((b) => stripInlineMarkdown(b).trim()).filter(Boolean)
      : (typeof it.text === 'string' && it.text.trim()
        ? it.text.split(/[；;|\n]/).map((s) => stripInlineMarkdown(s).trim()).filter(Boolean).slice(0, 3)
        : [])
    if (!leaves.length) leaves = [stripInlineMarkdown(it.delta || it.value || it.title || `Sub-driver ${idx + 1}`)]
    return {
      tag: stripInlineMarkdown(it.tag || String(idx + 1).padStart(2, '0')).slice(0, 12),
      title: stripInlineMarkdown(it.title || `Branch ${idx + 1}`).slice(0, 36),
      metric: stripInlineMarkdown([it.value, it.unit, it.delta].filter(Boolean).join(' ')).slice(0, 20),
      status: it.status || (idx === 0 ? 'accent' : ''),
      leaves,
    }
  })
  return { rootTag, rootLabel, branches }
}

function renderIssueTreePptx(slide, ctx) {
  const { theme, langAttr, chromeCfg, nextId, bodyTopY, bodyH, cardMaterial = 'solid' } = ctx
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg), tk = theme.tokens
  const model = computeIssueTreeModel(slide), branches = model.branches
  const totalLeaves = branches.reduce((s, b) => s + Math.max(1, b.leaves.length), 0)
  const rootX = 0.62, rootW = 2.48, rootH = Math.min(2.1, Math.max(1.35, bodyH * 0.36))
  const rootY = bodyTopY + (bodyH - rootH) / 2
  const branchX = 3.66, branchW = 2.98, leafX = 7.20, leafW = 5.51
  const g1Mid = (rootX + rootW + branchX) / 2, g2Mid = (branchX + branchW + leafX) / 2
  const lineCol = mixHex(tk.accentText || theme.palette.accent, tk.hairline || '#CBD5E1', 0.45)
  const rootFill = theme.palette.accent, rootInk = bestContrastInk(rootFill)
  const rootFit = computeTextFit(model.rootLabel, { w: rootW - 0.24, h: rootH - 0.56 }, 'cardTitle', { maxPt: 17, minPt: 13.5 })

  const out = [ox.text('IssueTree Root', { x: rootX, y: rootY, w: rootW, h: rootH }, [
    [model.rootTag, { sz: 10, bold: true, color: mixHex(rootInk, rootFill, 0.22), sa: 4 }],
    [model.rootLabel, { sz: rootFit.fontPt, bold: true, heading: true, color: rootInk, lh: 1.24 }],
  ], { preset: 'roundRect', adj: 8000, fill: rootFill, stroke: rootFill, strokePt: 1, marginsIn: { l: 0.16, r: 0.16, t: 0.14, b: 0.14 } })]

  const branchGap = 0.18, usableH = bodyH - branchGap * Math.max(0, branches.length - 1)
  let curY = bodyTopY
  const brCenters = []
  branches.forEach((br, bi) => {
    const bandH = usableH * (Math.max(1, br.leaves.length) / Math.max(1, totalLeaves))
    const brH = Math.min(bandH - 0.04, Math.max(0.88, bandH * 0.72)), brY = curY + (bandH - brH) / 2, brMid = brY + brH / 2
    brCenters.push(brMid)
    const brFit = computeTextFit(br.title, { w: branchW - 0.28, h: brH - 0.36 }, 'cardTitle', { maxPt: 15, minPt: 12.5 })
    out.push(ox.card(`IssueTree Branch ${bi + 1}`, { x: branchX, y: brY, w: branchW, h: brH }, {
      focal: bi === 0 || br.status === 'accent', cardMaterial, anchor: 'ctr', marginsIn: { l: 0.18, r: 0.14, t: 0.08, b: 0.08 },
      paragraphs: [
        ox.para(br.metric ? `${br.tag} · ${br.metric}` : br.tag, { sz: 9.5, bold: true, color: tk.accentText, sa: 2 }),
        ox.para(br.title, { sz: brFit.fontPt, bold: true, heading: true, color: tk.inkPrimary, lh: 1.2 }),
      ],
    }))

    const leafGap = 0.09, lc = br.leaves.length
    const leafH = Math.max(0.42, (bandH - leafGap * Math.max(0, lc - 1)) / Math.max(1, lc))
    const lfCenters = []
    br.leaves.forEach((lt, li) => {
      const ly = curY + li * (leafH + leafGap), lm = ly + leafH / 2
      lfCenters.push(lm)
      const lfFit = computeTextFit(lt, { w: leafW - 0.3, h: leafH - 0.08 }, 'cardBody', { maxPt: 13.5, minPt: 11.5 })
      out.push(ox.text(`IssueTree Leaf ${bi + 1}-${li + 1}`, { x: leafX, y: ly, w: leafW, h: leafH }, lt, {
        preset: 'roundRect', adj: 11000, fill: tk.surface1, stroke: tk.hairline, strokePt: 0.85,
        marginsIn: { l: 0.16, r: 0.14, t: 0.05, b: 0.05 }, sz: lfFit.fontPt, color: tk.inkPrimary, secondaryColor: tk.inkSecondary, lh: 1.18, autoLeadBold: true,
      }))
      out.push(ox.line(`IssueTree LConn ${bi + 1}-${li + 1}`, { x: g2Mid, y: lm }, { x: leafX, y: lm }, { color: lineCol, widthPt: 1.25 }))
    })
    out.push(ox.line(`IssueTree BOut ${bi + 1}`, { x: branchX + branchW, y: brMid }, { x: g2Mid, y: brMid }, { color: lineCol, widthPt: 1.25 }))
    if (lfCenters.length >= 2) out.push(ox.line(`IssueTree BSpine ${bi + 1}`, { x: g2Mid, y: lfCenters[0] }, { x: g2Mid, y: lfCenters[lfCenters.length - 1] }, { color: lineCol, widthPt: 1.25 }))
    out.push(ox.line(`IssueTree RBranch ${bi + 1}`, { x: g1Mid, y: brMid }, { x: branchX, y: brMid }, { color: lineCol, widthPt: 1.5 }))
    curY += bandH + branchGap
  })
  const rootMid = rootY + rootH / 2
  out.push(ox.line('IssueTree ROut', { x: rootX + rootW, y: rootMid }, { x: g1Mid, y: rootMid }, { color: lineCol, widthPt: 1.5 }))
  if (brCenters.length >= 2) out.push(ox.line('IssueTree RSpine', { x: g1Mid, y: brCenters[0] }, { x: g1Mid, y: brCenters[brCenters.length - 1] }, { color: lineCol, widthPt: 1.5 }))
  return out.join('')
}

function renderIssueTreeHtml(slide) {
  const m = computeIssueTreeModel(slide)
  return `<div class="itree-board"><div class="itree-root"><span class="itree-root-tag">${escapeHtml(m.rootTag)}</span><div class="itree-root-title">${renderInlineHtml(m.rootLabel)}</div></div><div class="itree-branches">${
    m.branches.map((br, i) =>
      `<div class="itree-row" data-item-index="${i}"><div class="surface-card itree-branch${i === 0 || br.status === 'accent' ? ' is-focal' : ''}"><span class="itree-tag">${escapeHtml(br.metric ? `${br.tag} · ${br.metric}` : br.tag)}</span><div class="itree-branch-title">${renderInlineHtml(br.title)}</div></div><div class="itree-leaves">${
        br.leaves.map((lf) => `<div class="itree-leaf">${renderInlineHtml(lf, { autoLeadBold: true })}</div>`).join('')
      }</div></div>`
    ).join('')
  }</div></div>`
}

// ---------------------------------------------------------------------------
// 2. treemap (Squarified Proportional Area Treemap — CE-07 & CE-08 hardened)
// ---------------------------------------------------------------------------

function squarifyLayout(entries, rect) {
  const results = []
  let rem = [...entries]
  let { x, y, w, h } = rect
  let remArea = rem.reduce((a, r) => a + r.area, 0)
  const worst = (row, side) => {
    if (!row.length || side <= 0) return Infinity
    let s = 0, maxA = 0, minA = Infinity
    for (const r of row) { s += r.area; if (r.area > maxA) maxA = r.area; if (r.area < minA) minA = r.area }
    if (s <= 0) return Infinity
    const s2 = s * s, w2 = side * side
    return Math.max((w2 * maxA) / s2, s2 / (w2 * Math.max(1e-12, minA)))
  }
  const partitionStrip = (row, start, span, rowArea) => {
    let cur = start, leftSpan = span, leftArea = rowArea
    return row.map((item, ri) => {
      const k = row.length - 1 - ri
      if (k === 0) return { item, pos: cur, size: leftSpan }
      const f = leftArea > 0 ? item.area / leftArea : 1 / (k + 1)
      const minUnit = Math.min(leftSpan * 1e-4, leftSpan / ((k + 1) * 4))
      const sz = Math.max(minUnit, Math.min(leftSpan - minUnit * k, leftSpan * f))
      const res = { item, pos: cur, size: sz }
      cur += sz; leftSpan -= sz; leftArea = Math.max(0, leftArea - item.area)
      return res
    })
  }
  while (rem.length > 0 && w > 0 && h > 0) {
    const shortSide = Math.min(w, h), row = [rem[0]]
    let idx = 1
    while (idx < rem.length && worst([...row, rem[idx]], shortSide) <= worst(row, shortSide)) row.push(rem[idx++])
    rem = rem.slice(row.length)
    const rowArea = row.reduce((a, r) => a + r.area, 0)
    const frac = rem.length === 0 ? 1 : (remArea > 0 ? rowArea / remArea : row.length / (row.length + rem.length))
    remArea = Math.max(0, remArea - rowArea)
    if (w >= h) {
      const minRes = rem.length ? Math.min(w * 0.25, 1e-4 * rem.length) : 0
      const colW = rem.length ? Math.max(Math.min(w * 0.25, 1e-4), Math.min(w - minRes, w * frac)) : w
      for (const s of partitionStrip(row, y, h, rowArea)) results.push({ ...s.item, x, y: s.pos, w: colW, h: s.size })
      x += colW; w = Math.max(0, rect.x + rect.w - x)
    } else {
      const minRes = rem.length ? Math.min(h * 0.25, 1e-4 * rem.length) : 0
      const rowH = rem.length ? Math.max(Math.min(h * 0.25, 1e-4), Math.min(h - minRes, h * frac)) : h
      for (const s of partitionStrip(row, x, w, rowArea)) results.push({ ...s.item, x: s.pos, y, w: s.size, h: rowH })
      y += rowH; h = Math.max(0, rect.y + rect.h - y)
    }
  }
  return results
}

export function computeTreemapModel(slide, box = { x: 0.62, y: 1.78, w: 12.09, h: 4.35 }) {
  let raw = []
  if (Array.isArray(slide.items) && slide.items.length) {
    raw = slide.items.map((it, i) => {
      const num = Math.max(0.01, parseNum(it.value ?? it.size ?? it.weight ?? it.text, 10))
      const unit = it.unit || extractUnit(it.value)
      return {
        label: stripInlineMarkdown(it.title || it.tag || `Item ${i + 1}`).slice(0, 32),
        tag: stripInlineMarkdown(it.tag || '').slice(0, 18), value: num, unit,
        displayValue: it.value !== undefined && it.value !== '' ? `${stripInlineMarkdown(String(it.value))}${it.unit && !String(it.value).includes(it.unit) ? it.unit : ''}` : fmtCompact(num, unit),
        delta: stripInlineMarkdown(it.delta || ''),
      }
    })
  } else if (Array.isArray(slide.rows) && slide.rows.length >= 2) {
    raw = slide.rows.slice(1).map((r, i) => {
      const num = Math.max(0.01, parseNum(r[1], 10)), unit = extractUnit(r[1])
      return { label: stripInlineMarkdown(r[0] || `Segment ${i + 1}`).slice(0, 32), tag: stripInlineMarkdown(r[2] || '').slice(0, 18), value: num, unit, displayValue: stripInlineMarkdown(r[1] || fmtCompact(num, unit)), delta: '' }
    })
  } else {
    raw = resolveEffectiveItems(slide).map((it, i) => {
      const num = Math.max(1, parseNum(it.value || it.text || it.title, 25 - i * 4))
      return { label: stripInlineMarkdown(it.title || `Segment ${i + 1}`).slice(0, 32), tag: stripInlineMarkdown(it.tag || '').slice(0, 18), value: num, unit: '', displayValue: fmtCompact(num), delta: '' }
    })
  }
  raw = raw.filter((e) => e.value > 0).sort((a, b) => b.value - a.value).slice(0, 12)
  if (!raw.length) raw = [
    { label: 'Core Platform', tag: 'CORE', value: 45, unit: '%', displayValue: '45%', delta: '' },
    { label: 'Cloud AI', tag: 'GROWTH', value: 30, unit: '%', displayValue: '30%', delta: '' },
    { label: 'Services', tag: 'OPS', value: 25, unit: '%', displayValue: '25%', delta: '' },
  ]
  const total = raw.reduce((s, e) => s + e.value, 0), totalArea = box.w * box.h
  const scaled = raw.map((e, i) => ({
    ...e, rank: i,
    sharePct: Math.round((e.value / Math.max(1e-9, total)) * 1000) / 10,
    area: (e.value / Math.max(1e-9, total)) * totalArea,
  }))
  return { total, rects: squarifyLayout(scaled, box), box }
}

function treemapPalette(theme) {
  const p = theme.palette, tk = theme.tokens
  const b = Array.isArray(tk.chartSeries) && tk.chartSeries.length >= 4
    ? tk.chartSeries
    : [p.accent, p.accent2, mixHex(p.accent, p.fg, 0.3), mixHex(p.accent2, p.fg, 0.25), tk.positive || '#0D7A4E', tk.warning || '#B45309']
  return [b[0] || p.accent, b[1] || p.accent2, mixHex(b[0] || p.accent, p.bg, 0.22), mixHex(b[1] || p.accent2, p.bg, 0.22),
    b[2] || mixHex(p.accent, p.fg, 0.35), b[3] || mixHex(p.accent2, p.fg, 0.35), mixHex(p.accent, p.panel, 0.38), mixHex(p.accent2, p.panel, 0.38)]
}

function renderTreemapPptx(slide, ctx) {
  const { theme, langAttr, nextId, bodyTopY, bodyH } = ctx
  const ox = createOoxmlCtx(nextId, theme, langAttr)
  const box = { x: 0.62, y: bodyTopY, w: 12.09, h: bodyH }
  const model = computeTreemapModel(slide, box), fills = treemapPalette(theme), gap = 0.045
  return model.rects.map((tile, idx) => {
    const fill = fills[idx % fills.length], ink = bestContrastInk(fill), subInk = mixHex(ink, fill, 0.18)
    const gx = Math.min(gap, tile.w * 0.2), gy = Math.min(gap, tile.h * 0.2)
    const tx = tile.x + gx / 2, ty = tile.y + gy / 2
    const tw = Math.max(1e-4, tile.w - gx), th = Math.max(1e-4, tile.h - gy)
    const isLarge = tw >= 2.2 && th >= 1.3, isMed = tw >= 1.4 && th >= 0.85, isTiny = tw < 0.45 || th < 0.35
    const paras = isLarge
      ? [
          ...(tile.tag && tile.tag !== tile.label ? [[tile.tag, { sz: 9.5, bold: true, color: subInk, sa: 3 }]] : []),
          [tile.label, { sz: 15, bold: true, heading: true, color: ink, sa: 4 }],
          [`${tile.displayValue}  (${tile.sharePct}%)`, { sz: 18, bold: true, heading: true, color: ink }],
        ]
      : isMed
        ? [[tile.label, { sz: 12.5, bold: true, heading: true, color: ink, sa: 2 }], [`${tile.displayValue} · ${tile.sharePct}%`, { sz: 12, bold: true, color: subInk }]]
        : [[isTiny ? tile.label : `${tile.label} ${tile.sharePct}%`, { sz: isTiny ? 8 : 10, bold: true, color: ink }]]
    return ox.text(`Treemap Tile ${idx + 1}`, { x: tx, y: ty, w: tw, h: th }, paras, {
      preset: 'roundRect', adj: tw < 0.2 || th < 0.2 ? 0 : 4500, fill, stroke: theme.palette.bg, strokePt: isTiny ? 0.75 : 1.5,
      anchor: isLarge ? 't' : 'ctr', marginsIn: isTiny ? ZERO_MARGINS : { l: 0.14, r: 0.12, t: 0.12, b: 0.1 },
    })
  }).join('')
}

function renderTreemapHtml(slide, theme) {
  const vw = 1000, vh = 400, pad = 4
  const model = computeTreemapModel(slide, { x: 0, y: 0, w: vw, h: vh }), fills = treemapPalette(theme)
  const clipPrefix = 'tm-' + Math.abs(String(slide.id || slide.title || 't').split('').reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0)).toString(36)
  const estPx = (s, fs) => [...String(s || '')].reduce((a, ch) => a + (/[\u2E80-\u9FFF\uF900-\uFAFF]/.test(ch) ? fs * 1.02 : fs * 0.58), 0)
  const fitText = (s, maxW, fs) => {
    let out = String(s || '')
    if (estPx(out, fs) <= maxW) return out
    while (out.length > 2 && estPx(out + '…', fs) > maxW) out = out.slice(0, -1)
    return out.length >= 2 ? out + '…' : ''
  }
  const defs = []
  const rectsSvg = model.rects.map((t, idx) => {
    const fill = fills[idx % fills.length], ink = bestContrastInk(fill)
    const gx = Math.min(pad, t.w * 0.2), gy = Math.min(pad, t.h * 0.2)
    const x = t.x + gx / 2, y = t.y + gy / 2, w = Math.max(0.5, t.w - gx), h = Math.max(0.5, t.h - gy)
    const clipId = `${clipPrefix}-${idx}`, rx = Math.min(8, w / 3, h / 3)
    defs.push(`<clipPath id="${clipId}"><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx.toFixed(1)}"/></clipPath>`)
    let labels = ''
    if (w >= 190 && h >= 105) {
      labels = `<text x="${(x + 14).toFixed(1)}" y="${(y + 28).toFixed(1)}" fill="${ink}" font-size="16" font-weight="700">${escapeHtml(fitText(t.label, w - 24, 16))}</text>` +
        `<text x="${(x + 14).toFixed(1)}" y="${(y + 58).toFixed(1)}" fill="${ink}" font-size="22" font-weight="800">${escapeHtml(fitText(`${t.displayValue} (${t.sharePct}%)`, w - 24, 22))}</text>`
    } else if (w >= 115 && h >= 64) {
      labels = `<text x="${(x + 10).toFixed(1)}" y="${(y + 24).toFixed(1)}" fill="${ink}" font-size="13.5" font-weight="700">${escapeHtml(fitText(t.label, w - 18, 13.5))}</text>` +
        `<text x="${(x + 10).toFixed(1)}" y="${(y + 46).toFixed(1)}" fill="${ink}" opacity="0.9" font-size="13" font-weight="600">${escapeHtml(fitText(`${t.displayValue} · ${t.sharePct}%`, w - 18, 13))}</text>`
    } else if (w >= 46 && h >= 24) {
      const compact = fitText(`${t.label} ${t.sharePct}%`, w - 14, 11) || fitText(`${t.sharePct}%`, w - 10, 10.5)
      if (compact) labels = `<text x="${(x + 7).toFixed(1)}" y="${(y + h / 2 + 4).toFixed(1)}" fill="${ink}" font-size="11" font-weight="700">${escapeHtml(compact)}</text>`
    }
    return `<g data-item-index="${idx}"><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx.toFixed(1)}" fill="${fill}"/>${labels ? `<g clip-path="url(#${clipId})">${labels}</g>` : ''}</g>`
  }).join('')
  return `<div class="treemap-wrap"><svg class="treemap-svg" viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeHtml(stripInlineMarkdown(slide.title || 'Treemap'))}"><defs>${defs.join('')}</defs>${rectsSvg}</svg></div>`
}

// ---------------------------------------------------------------------------
// 3. gauge (Stephen Few Horizontal Bullet / OKR Attainment Dashboard)
// ---------------------------------------------------------------------------

export function computeGaugeModel(slide, langEn = false) {
  const items = resolveEffectiveItems(slide).slice(0, 5)
  const list = items.length ? items : (langEn
    ? [{ title: 'Annual ARR Attainment', value: 86, target: 80, max: 100, unit: '%', text: 'Enterprise renewals ahead of plan' },
       { title: 'Gross Margin', value: 74, target: 75, max: 100, unit: '%', text: 'Inference optimization underway' },
       { title: 'On-Time Delivery Rate', value: 92, target: 90, max: 100, unit: '%', text: 'Automated deployment live' }]
    : [{ title: '年度 ARR 营收达成', value: 86, target: 80, max: 100, unit: '%', text: '大客户续约超预期' },
       { title: '毛利率水平', value: 74, target: 75, max: 100, unit: '%', text: '算力优化持续推进' },
       { title: '交付周期达标率', value: 92, target: 90, max: 100, unit: '%', text: '全自动化部署落地' }])
  return list.map((it, idx) => {
    const actual = Math.max(0, parseNum(it.actual ?? it.value ?? it.after, 75))
    const rawTgt = it.target ?? it.before
    const target = rawTgt !== undefined && rawTgt !== '' ? Math.max(0.01, parseNum(rawTgt, actual)) : Math.max(actual, 100)
    const max = it.max !== undefined && it.max !== '' ? Math.max(actual, target, parseNum(it.max, 100)) : Math.max(100, Math.ceil(Math.max(actual, target) * 1.15))
    const unit = it.unit || extractUnit(it.value ?? it.actual) || (max === 100 ? '%' : '')
    const attainmentPct = Math.round((actual / Math.max(1e-9, target)) * 100)
    const status = it.status || (attainmentPct >= 100 ? 'positive' : attainmentPct >= 85 ? 'accent' : attainmentPct >= 70 ? 'warning' : 'negative')
    return {
      index: idx, tag: stripInlineMarkdown(it.tag || `KR${idx + 1}`).slice(0, 14),
      title: stripInlineMarkdown(it.title || `Metric ${idx + 1}`).slice(0, 34),
      subtitle: stripInlineMarkdown(it.text || '').slice(0, 46),
      actual, target, max, unit,
      actualRatio: Math.min(1, actual / Math.max(1e-9, max)),
      targetRatio: Math.min(1, target / Math.max(1e-9, max)),
      attainmentPct, displayActual: fmtCompact(actual, unit), displayTarget: fmtCompact(target, unit),
      delta: stripInlineMarkdown(it.delta || (langEn ? `${attainmentPct}% of goal` : `${attainmentPct}% 达标`)),
      status,
    }
  })
}

const gaugeStatusColor = (status, theme) => {
  const tk = theme.tokens
  return status === 'positive' ? (tk.positive || '#0D7A4E') : status === 'warning' ? (tk.warning || '#B45309') : status === 'negative' ? (tk.negative || '#C81E1E') : theme.palette.accent
}

function renderGaugePptx(slide, ctx) {
  const { theme, langAttr, chromeCfg, nextId, bodyTopY, bodyH, cardMaterial = 'solid' } = ctx
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg), tk = theme.tokens, langEn = langAttr === 'en-US'
  const rows = computeGaugeModel(slide, langEn), count = rows.length, gap = 0.16
  const rowH = Math.min(1.04, (bodyH - gap * Math.max(0, count - 1)) / Math.max(1, count))
  const startY = bodyTopY + Math.max(0, (bodyH - (rowH * count + gap * Math.max(0, count - 1))) / 2)
  const leftX = 0.62, leftW = 3.22, trackX = 4.04, trackW = 6.68, rightX = 10.90, rightW = 1.81
  const [b1, b2, b3] = [0.58, 0.74, 0.87].map((t) => mixHex(tk.inkMuted || '#64748B', theme.palette.bg, t))

  return rows.map((r, idx) => {
    const ry = startY + idx * (rowH + gap), barCol = gaugeStatusColor(r.status, theme)
    const trH = Math.min(0.40, rowH * 0.42), trY = ry + (rowH - trH) / 2 - 0.04
    const actH = trH * 0.48, tgtX = trackX + trackW * r.targetRatio - 0.025
    return [
      ox.card(`Gauge Row ${idx + 1}`, { x: leftX, y: ry, w: 12.09, h: rowH }, { focal: false, cardMaterial, paragraphs: [] }),
      ox.text(`Gauge Label ${idx + 1}`, { x: leftX + 0.16, y: ry + 0.06, w: leftW - 0.18, h: rowH - 0.12 }, [
        [r.title, { sz: 13.5, bold: true, heading: true, color: tk.inkPrimary, sa: 2 }],
        ...(r.subtitle ? [[r.subtitle, { sz: 10.5, color: tk.inkMuted }]] : []),
      ]),
      ox.rect(`Gauge Band3 ${idx + 1}`, { x: trackX, y: trY, w: trackW, h: trH }, { fill: b3 }),
      ox.rect(`Gauge Band2 ${idx + 1}`, { x: trackX, y: trY, w: trackW * 0.85, h: trH }, { fill: b2 }),
      ox.rect(`Gauge Band1 ${idx + 1}`, { x: trackX, y: trY, w: trackW * 0.6, h: trH }, { fill: b1 }),
      ox.rect(`Gauge Track Frame ${idx + 1}`, { x: trackX, y: trY, w: trackW, h: trH }, { stroke: tk.hairline, strokePt: 0.6 }),
      ox.rect(`Gauge Actual ${idx + 1}`, { x: trackX, y: trY + (trH - actH) / 2, w: Math.max(0.12, trackW * r.actualRatio), h: actH }, { preset: 'roundRect', adj: 22000, fill: barCol }),
      ox.rect(`Gauge Target ${idx + 1}`, { x: tgtX, y: trY - 0.06, w: 0.05, h: trH + 0.12 }, { fill: tk.inkPrimary }),
      ox.text(`Gauge TgtLabel ${idx + 1}`, { x: Math.max(trackX, Math.min(trackX + trackW - 1.25, tgtX - 0.55)), y: trY + trH + 0.03, w: 1.25, h: 0.2 }, `${langEn ? 'Target ' : '目标 '}${r.displayTarget}`, { sz: 8.5, color: tk.inkMuted, align: 'ctr', anchor: 't' }),
      ox.text(`Gauge Value ${idx + 1}`, { x: rightX, y: ry + 0.06, w: rightW - 0.14, h: rowH - 0.12 }, [
        [r.displayActual, { sz: 18, bold: true, heading: true, color: barCol, align: 'r', sa: 2 }],
        [r.delta, { sz: 10, bold: true, color: tk.inkSecondary, align: 'r' }],
      ]),
    ].join('')
  }).join('')
}

function renderGaugeHtml(slide, langEn = false) {
  const rows = computeGaugeModel(slide, langEn), pre = langEn ? 'Target ' : '目标 '
  return `<div class="gauge-board">${rows.map((r) => {
    const tp = r.targetRatio * 100
    return `<div class="surface-card gauge-row" data-item-index="${r.index}"><div class="gauge-label"><div class="card-title">${renderInlineHtml(r.title)}</div>${
      r.subtitle ? `<div class="gauge-sub">${renderInlineHtml(r.subtitle)}</div>` : ''
    }</div><div class="gauge-track-wrap"><div class="gauge-track"><div class="gauge-band b1" style="width:60%"></div><div class="gauge-band b2" style="width:85%"></div><div class="gauge-actual tone-${escapeHtml(r.status)}" style="width:${(r.actualRatio * 100).toFixed(1)}%"></div><div class="gauge-target" style="left:${tp.toFixed(1)}%" title="Target ${escapeHtml(r.displayTarget)}"></div></div><span class="gauge-tgt-lbl" style="left:${Math.max(6, Math.min(93, tp)).toFixed(1)}%">${pre}${escapeHtml(r.displayTarget)}</span></div><div class="gauge-readout"><strong class="tone-${escapeHtml(r.status)}">${escapeHtml(r.displayActual)}</strong><span>${escapeHtml(r.delta)}</span></div></div>`
  }).join('')}</div>`
}

// ---------------------------------------------------------------------------
// 4. pricing (Good / Better / Best Executive Pricing & Package Matrix)
// ---------------------------------------------------------------------------

export function computePricingModel(slide) {
  const items = resolveEffectiveItems(slide).slice(0, 4)
  const list = items.length >= 2 ? items : [
    { tag: '标准版', title: 'Standard', value: '¥9,800', unit: '/年', text: '适合单团队快速启动', bullets: ['✓ 10 席位协作', '✓ 标准模板库', '✗ 私有化部署'] },
    { tag: '推荐主推', title: 'Enterprise Pro', value: '¥29,800', unit: '/年', status: 'accent', text: '适合中大型企业规模化赋能', bullets: ['✓ 无限席位与品牌宪章锁', '✓ Office 双向引擎 + 权威溯源', '✓ 专属客户成功顾问'] },
    { tag: '旗舰定制', title: 'Private Cloud', value: '定制报价', unit: '', text: '金融政企专享隔离部署', bullets: ['✓ 全链路本地化/内网运行', '✓ SSO 单点登录与审计日志', '✓ 7×24 SLA 响应'] },
  ]
  const recRe = /推荐|主推|首选|recommend|popular|best/i
  const hasRec = list.some((it) => it.status === 'accent' || recRe.test(String(it.tag || '')))
  return list.map((it, idx) => {
    const recommended = hasRec ? (it.status === 'accent' || recRe.test(String(it.tag || ''))) : (list.length === 3 && idx === 1)
    const rawB = Array.isArray(it.bullets) && it.bullets.length ? it.bullets : (typeof it.text === 'string' && it.text.includes('；') ? it.text.split(/[；;]/) : [])
    const features = rawB.slice(0, 5).map((b) => {
      const clean = stripInlineMarkdown(b).trim()
      return { label: clean.replace(/^[✓✔✗✘×•\-]\s*/, ''), included: !/^[✗✘×\-]\s*/.test(clean) }
    })
    return {
      index: idx, recommended, features,
      tag: stripInlineMarkdown(it.tag || (recommended ? 'RECOMMENDED' : `TIER 0${idx + 1}`)).slice(0, 22),
      title: stripInlineMarkdown(it.title || `Plan ${idx + 1}`).slice(0, 28),
      price: stripInlineMarkdown(it.value !== undefined && it.value !== '' ? String(it.value) : '—').slice(0, 20),
      unit: stripInlineMarkdown(it.unit || '').slice(0, 14),
      subtitle: stripInlineMarkdown(it.text && !it.text.includes('；') ? it.text : '').slice(0, 56),
    }
  })
}

function renderPricingPptx(slide, ctx) {
  const { theme, langAttr, chromeCfg, nextId, bodyTopY, bodyH, cardMaterial = 'solid' } = ctx
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg), tk = theme.tokens
  const tiers = computePricingModel(slide), cols = tiers.length, gap = 0.24
  const cardW = (12.09 - gap * Math.max(0, cols - 1)) / Math.max(1, cols)
  return tiers.map((tier, idx) => {
    const cx = 0.62 + idx * (cardW + gap), cy = bodyTopY + (tier.recommended ? 0 : 0.12), ch = bodyH - (tier.recommended ? 0 : 0.12)
    const badgeFill = tier.recommended ? theme.palette.accent : tk.surface2
    const priceRuns = [{ text: tier.price, bold: true }, ...(tier.unit ? [{ text: (tier.unit.startsWith('/') ? '' : ' ') + tier.unit, bold: false, sizePt: 13.5, secondary: true }] : [])]
    const divY = cy + 2.16
    const out = [
      ox.card(`Pricing Card ${idx + 1}`, { x: cx, y: cy, w: cardW, h: ch }, { focal: tier.recommended, cardMaterial, paragraphs: [] }),
      ...(tier.recommended ? [ox.rect(`Pricing Accent Top ${idx + 1}`, { x: cx, y: cy, w: cardW, h: 0.08 }, { fill: theme.palette.accent })] : []),
      ox.pill(`Pricing Tag ${idx + 1}`, { x: cx + 0.22, y: cy + 0.24, w: Math.min(cardW - 0.44, 1.85), h: 0.3 }, tier.tag, {
        adj: 40000, fill: badgeFill, sz: 9.5, color: tier.recommended ? bestContrastInk(badgeFill) : tk.accentText, marginsIn: { l: 0.08, r: 0.08, t: 0.02, b: 0.02 },
      }),
      ox.text(`Pricing Head ${idx + 1}`, { x: cx + 0.22, y: cy + 0.64, w: cardW - 0.44, h: 1.44 }, [
        ox.para(tier.title, { sz: 17, bold: true, heading: true, color: tk.inkPrimary, sa: 4 }),
        ox.para(priceRuns, { sz: 25, bold: false, heading: true, color: tier.recommended ? theme.palette.accent : tk.inkPrimary, secondaryColor: tk.inkMuted, sa: 4 }),
        ...(tier.subtitle ? [ox.para(tier.subtitle, { sz: 11, color: tk.inkSecondary })] : []),
      ], { anchor: 't' }),
      ox.line(`Pricing Rule ${idx + 1}`, { x: cx + 0.22, y: divY }, { x: cx + cardW - 0.22, y: divY }, { color: tk.hairline, widthPt: 1 }),
    ]
    if (tier.features.length) {
      out.push(ox.text(`Pricing Features ${idx + 1}`, { x: cx + 0.22, y: divY + 0.16, w: cardW - 0.44, h: Math.max(0.8, cy + ch - divY - 0.28) },
        tier.features.map((f) => ox.para(f.label, {
          sz: 12, color: f.included ? tk.inkPrimary : tk.inkMuted, bullet: true, bulletChar: f.included ? '✓' : '×',
          bulletColor: f.included ? (tk.positive || '#0D7A4E') : tk.inkMuted, sa: 6, lh: 1.25,
        })), { anchor: 't' }))
    }
    return out.join('')
  }).join('')
}

function renderPricingHtml(slide) {
  const tiers = computePricingModel(slide)
  return `<div class="layout-grid pricing-grid cols-${tiers.length}">${tiers.map((t) =>
    `<article class="surface-card pricing-card${t.recommended ? ' is-recommended is-focal' : ''}" data-item-index="${t.index}"><span class="pricing-badge">${escapeHtml(t.tag)}</span><h3 class="card-title">${renderInlineHtml(t.title)}</h3><div class="pricing-anchor"><span class="pricing-val">${escapeHtml(t.price)}</span>${t.unit ? `<small class="pricing-unit">${escapeHtml(t.unit)}</small>` : ''}</div>${t.subtitle ? `<div class="card-body">${renderInlineHtml(t.subtitle)}</div>` : ''}<div class="pricing-rule"></div><ul class="pricing-features">${
      t.features.map((f) => `<li class="${f.included ? 'is-inc' : 'is-exc'}"><span>${f.included ? '✓' : '✗'}</span>${renderInlineHtml(f.label)}</li>`).join('')
    }</ul></article>`
  ).join('')}</div>`
}

// ---------------------------------------------------------------------------
// Dispatch Entrypoints & CSS
// ---------------------------------------------------------------------------

export function renderExecChartSlideBodyPptx(slide, ctx) {
  if (slide.layout === 'issue-tree') return renderIssueTreePptx(slide, ctx)
  if (slide.layout === 'treemap') return renderTreemapPptx(slide, ctx)
  if (slide.layout === 'gauge') return renderGaugePptx(slide, ctx)
  if (slide.layout === 'pricing') return renderPricingPptx(slide, ctx)
  return null
}

export function renderExecChartSlideBodyHtml(slide, ctx) {
  if (slide.layout === 'issue-tree') return renderIssueTreeHtml(slide)
  if (slide.layout === 'treemap') return renderTreemapHtml(slide, ctx?.theme)
  if (slide.layout === 'gauge') return renderGaugeHtml(slide, ctx?.langId === 'en')
  if (slide.layout === 'pricing') return renderPricingHtml(slide)
  return null
}

export const EXEC_CHARTS_CSS = `
.itree-board{display:grid;grid-template-columns:22% 1fr;gap:clamp(18px,2.2vw,30px);align-items:center;width:100%}
.itree-root{background:var(--accent);color:var(--ink-on-accent);border-radius:var(--radius);padding:clamp(18px,2.2vw,28px);display:flex;flex-direction:column;gap:8px;box-shadow:0 10px 26px rgba(0,0,0,.14)}
.itree-root-tag{font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;opacity:.85}
.itree-root-title{font-family:var(--font-heading);font-size:clamp(17px,1.7vw,24px);font-weight:800;line-height:1.25}
.itree-branches{display:flex;flex-direction:column;gap:clamp(10px,1.3vw,16px)}
.itree-row{display:grid;grid-template-columns:34% 1fr;gap:clamp(14px,1.8vw,24px);align-items:center}
.itree-branch{padding:clamp(12px,1.4vw,18px);border-left:4px solid var(--accent);position:relative}
.itree-tag{font-size:11px;font-weight:700;color:var(--accent-text);letter-spacing:.08em}
.itree-branch-title{font-family:var(--font-heading);font-size:clamp(15px,1.45vw,20px);font-weight:700;color:var(--fg)}
.itree-leaves{display:flex;flex-direction:column;gap:8px}
.itree-leaf{background:var(--surface1);border:1px solid var(--hairline);border-radius:calc(var(--radius) * .8);padding:9px 14px;font-size:clamp(13px,1.2vw,17px);line-height:1.35;color:var(--fg)}
.treemap-wrap{width:100%;display:flex;align-items:center;justify-content:center}
.treemap-svg{width:100%;max-height:58vh;display:block}
.gauge-board{display:flex;flex-direction:column;gap:clamp(10px,1.3vw,16px);width:100%}
.gauge-row{display:grid;grid-template-columns:27% 1fr 16%;gap:clamp(12px,1.6vw,22px);align-items:center;padding:clamp(12px,1.5vw,20px)}
.gauge-sub{font-size:clamp(12px,1.05vw,14px);color:var(--muted);margin-top:2px}
.gauge-track-wrap{position:relative;padding:8px 0 18px}
.gauge-track{position:relative;height:26px;border-radius:6px;background:color-mix(in srgb,var(--hairline) 32%,var(--bg));overflow:visible;border:1px solid var(--hairline)}
.gauge-band{position:absolute;top:0;bottom:0;left:0;border-radius:5px 0 0 5px}
.gauge-band.b1{background:color-mix(in srgb,var(--hairline) 75%,var(--bg))}
.gauge-band.b2{background:color-mix(in srgb,var(--hairline) 48%,var(--bg))}
.gauge-actual{position:absolute;top:6px;bottom:6px;left:0;border-radius:3px;background:var(--accent);z-index:2}
.gauge-actual.tone-positive{background:var(--positive)}.gauge-actual.tone-warning{background:var(--warning)}.gauge-actual.tone-negative{background:var(--negative)}
.gauge-target{position:absolute;top:-3px;bottom:-3px;width:3.5px;background:var(--fg);transform:translateX(-50%);z-index:3;border-radius:2px}
.gauge-tgt-lbl{position:absolute;bottom:0;transform:translateX(-50%);font-size:11px;color:var(--muted);white-space:nowrap}
.gauge-readout{text-align:right;display:flex;flex-direction:column;gap:2px}
.gauge-readout strong{font-family:var(--font-heading);font-size:clamp(20px,2vw,28px);font-weight:800;font-variant-numeric:tabular-nums}
.gauge-readout strong.tone-positive{color:var(--positive)}.gauge-readout strong.tone-warning{color:var(--warning)}.gauge-readout strong.tone-negative{color:var(--negative)}.gauge-readout strong.tone-accent{color:var(--accent-text)}
.gauge-readout span{font-size:12px;font-weight:600;color:var(--muted)}
.pricing-grid{align-items:stretch}
.pricing-card{padding:clamp(18px,2.1vw,28px);gap:10px;position:relative}
.pricing-card.is-recommended{border:2px solid var(--accent);box-shadow:0 14px 32px rgba(0,0,0,.1);transform:translateY(-4px)}
.pricing-badge{display:inline-flex;align-self:flex-start;padding:3px 11px;border-radius:99px;font-size:11px;font-weight:700;background:var(--surface2);color:var(--accent-text);letter-spacing:.06em}
.pricing-card.is-recommended .pricing-badge{background:var(--accent);color:var(--ink-on-accent)}
.pricing-anchor{display:flex;align-items:baseline;gap:6px;margin:4px 0}
.pricing-val{font-family:var(--font-heading);font-size:clamp(26px,3vw,42px);font-weight:800;color:var(--fg);font-variant-numeric:tabular-nums}
.pricing-card.is-recommended .pricing-val{color:var(--accent-text)}
.pricing-unit{font-size:14px;color:var(--muted);font-weight:600}
.pricing-rule{height:1px;background:var(--hairline);margin:4px 0}
.pricing-features{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;font-size:clamp(13px,1.25vw,17px);line-height:1.4}
.pricing-features li{display:flex;gap:8px;align-items:flex-start}
.pricing-features li.is-inc span{color:var(--positive);font-weight:800}
.pricing-features li.is-exc{color:var(--muted);text-decoration:line-through;opacity:.72}
.pricing-features li.is-exc span{color:var(--muted);font-weight:700}
@media (max-width:900px){body:not(.is-scaled-stage):not(.overview) :is(.itree-board,.itree-row,.gauge-row){grid-template-columns:1fr}}
`
