/**
 * deck-infographics.mjs —— 视觉信息图与智能配图协作引擎（零外部依赖）：
 *   1. map（全球/中国战略点阵热力地图 + 右侧区域排行侧栏；P1-6 单一 <a:custGeom> 多路径点阵）
 *   2. isometric（2.5D 等轴测矢量信息图：统一 3D 棱柱引擎支持 stack 与 pillars）
 *   3. generateVisualBrief / normalizeImageBrief（主题自适应智能配图协作 Brief 与视觉蓝图占位卡）
 */

import { mixHex, bestContrastInk } from './deck-themes.mjs'
import {
  roundRectAdj,
  escapeHtml,
  stripInlineMarkdown,
  renderInlineHtml,
  resolveEffectiveItems,
  computeTextFit,
  ooxmlCustGeomShape,
  computeBadgePillWidth,
  createOoxmlCtx,
} from './deck-chrome.mjs'

export const INFOGRAPHIC_LAYOUTS = new Set(['map', 'isometric'])

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const parseNum = (raw, fallback = NaN) => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const m = /-?\d+(?:\.\d+)?/.exec(String(raw ?? '').replace(/[,，%％$¥€£\s]/g, '').replace(/[+＋]/g, ''))
  return m ? Number(m[0]) : fallback
}
const svgPts = (arr) => arr.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

function renderCustomPolyPptx(id, name, absPts, options = {}) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of absPts) {
    if (x < minX) minX = x; if (y < minY) minY = y
    if (x > maxX) maxX = x; if (y > maxY) maxY = y
  }
  const w = Math.max(0.02, maxX - minX), h = Math.max(0.02, maxY - minY), S = 10000
  const cmds = absPts.map(([x, y], i) => {
    const pt = `<a:pt x="${Math.round(clamp((x - minX) / w, 0, 1) * S)}" y="${Math.round(clamp((y - minY) / h, 0, 1) * S)}"/>`
    return i === 0 ? `<a:moveTo>${pt}</a:moveTo>` : `<a:lnTo>${pt}</a:lnTo>`
  }).join('') + '<a:close/>'
  return ooxmlCustGeomShape(id, name, { x: minX, y: minY, w, h }, cmds, { pathW: S, pathH: S, ...options })
}

// 统一 2.5D 等轴测棱柱几何（共享于 stack 分层堆叠与 pillars 立体柱碑的 PPTX & SVG 双端）
function isoPrismFaces(cx, topY, rx, ry, depth) {
  const bY = topY + depth
  const pTop = [cx, topY - ry], pRight = [cx + rx, topY], pBot = [cx, topY + ry], pLeft = [cx - rx, topY]
  const bLeft = [cx - rx, bY], bBot = [cx, bY + ry], bRight = [cx + rx, bY]
  return {
    left: [pLeft, pBot, bBot, bLeft],
    right: [pBot, pRight, bRight, bBot],
    top: [pTop, pRight, pBot, pLeft],
  }
}

function emitIsoPrismPptx(shapes, nextId, prefix, idx, cx, topY, rx, ry, depth, cols, sideStroke, sideAlpha, topAlpha) {
  const f = isoPrismFaces(cx, topY, rx, ry, depth)
  shapes.push(
    renderCustomPolyPptx(nextId(), `${prefix} Left ${idx + 1}`, f.left, { fill: cols.left, stroke: sideStroke, strokeAlpha: sideAlpha, strokePt: 0.5 }),
    renderCustomPolyPptx(nextId(), `${prefix} Right ${idx + 1}`, f.right, { fill: cols.right, stroke: sideStroke, strokeAlpha: sideAlpha, strokePt: 0.5 }),
    renderCustomPolyPptx(nextId(), `${prefix} Top ${idx + 1}`, f.top, { fill: cols.top, stroke: '#FFFFFF', strokeAlpha: topAlpha, strokePt: 0.75 }),
  )
}

function isoPrismSvg(cx, topY, rx, ry, depth, cols, sideOp = 0.35, topOp = 0.6) {
  const f = isoPrismFaces(cx, topY, rx, ry, depth)
  return `<polygon points="${svgPts(f.left)}" fill="${cols.left}" stroke="#FFFFFF" stroke-opacity="${sideOp}"/>` +
    `<polygon points="${svgPts(f.right)}" fill="${cols.right}" stroke="#FFFFFF" stroke-opacity="${sideOp}"/>` +
    `<polygon points="${svgPts(f.top)}" fill="${cols.top}" stroke="#FFFFFF" stroke-opacity="${topOp}"/>`
}

// ---------------------------------------------------------------------------
// 1. 战略点阵地图（World & China Economic Hub Dot-Matrix Maps）
// ---------------------------------------------------------------------------

const expandRuns = (rows) => rows.map((spec) => {
  const out = []
  for (const seg of spec.split(',')) {
    const [a, b] = seg.split('-').map(Number)
    for (let c = a; c <= (Number.isFinite(b) ? b : a); c += 1) out.push(c)
  }
  return out
})

const WORLD_DOTS = expandRuns([
  '11-13', '4-8,11-13,18-20,22-30', '3-10,16-31', '4-10,15-30', '5-10,15-29,31', '5-9,15-29,31',
  '6-8,15-29', '7-8,14-22,24-29', '8-9,14-20,24-25,27-28,30', '9-11,15-20,24,28-29',
  '9-12,16-20,28-31', '10-12,17-20,29-32', '10-12,17-19,21,28-32', '10-11,17-19,29-32', '10-11,18,30-31,33', '10,33',
]).flatMap((cols, r) => cols.map((c) => [c / 35, (r + 0.6) / 16.5]))

const CHINA_DOTS = expandRuns([
  '19-21', '17-22', '16-22', '4-6,14-21', '2-7,12-20', '1-19', '1-19', '2-20',
  '3-20', '3-21', '4-21', '6-20', '9-19', '10-18,20', '11-17,20', '13-14',
]).flatMap((cols, r) => cols.map((c) => [(c + 0.8) / 24.5, (r + 0.8) / 17]))

const WORLD_HUBS = [
  { re: /拉美|南美|巴西|墨西哥|latam|latin\s*america|south\s*america|brazil|mexico/i, x: 30, y: 68 },
  { re: /北美|北美洲|美国|加拿大|north\s*america|\busa?\b|\bcanada\b|\bna\b/i, x: 20, y: 31 },
  { re: /欧洲|欧盟|英法德|西欧|europe|\beu\b|\bemea\b|\buk\b|germany|france/i, x: 51, y: 25 },
  { re: /中国|大中华|大陆|华东|china|greater\s*china|\bcn\b/i, x: 78, y: 37 },
  { re: /亚太|亚洲|apac|asia/i, x: 80, y: 46 },
  { re: /日韩|日本|韩国|东亚|japan|korea|\bjp\b|\bkr\b/i, x: 89, y: 34 },
  { re: /东南亚|东盟|新加坡|asean|sea|southeast\s*asia|singapore/i, x: 81, y: 58 },
  { re: /印度|南亚|india|south\s*asia/i, x: 70, y: 47 },
  { re: /中东|非洲|中东非|沙特|阿联酋|middle\s*east|africa|\bmea\b|\bmena\b|dubai|uae/i, x: 56, y: 53 },
  { re: /大洋洲|澳洲|澳大利亚|澳新|australia|oceania|\banz\b|new\s*zealand/i, x: 87, y: 78 },
]

const CHINA_HUBS = [
  { re: /北京|京津冀|beijing/i, x: 70, y: 31 }, { re: /天津|河北|华北|tianjin|north\s*china/i, x: 73, y: 37 },
  { re: /上海|shanghai/i, x: 87, y: 56 }, { re: /苏州|suzhou/i, x: 84, y: 55 },
  { re: /南京|江苏|nanjing/i, x: 78, y: 51 }, { re: /杭州|浙江|hangzhou/i, x: 83, y: 63 },
  { re: /华东|长三角|east\s*china/i, x: 84, y: 57 }, { re: /深圳|shenzhen/i, x: 75, y: 83 },
  { re: /香港|澳门|港澳台|hong\s*kong/i, x: 82, y: 85 }, { re: /台湾|台北|taipei|taiwan/i, x: 87, y: 78 },
  { re: /广州|广东|粤港澳|大湾区|华南|福建|guangzhou|south\s*china|\bgba\b/i, x: 70, y: 80 },
  { re: /西南|成渝|成都|重庆|四川|云南|贵州|southwest|chengdu|chongqing/i, x: 46, y: 63 },
  { re: /华中|武汉|长沙|郑州|湖北|湖南|河南|central\s*china|wuhan|changsha/i, x: 64, y: 58 },
  { re: /东北|沈阳|大连|哈尔滨|长春|辽宁|吉林|黑龙江|northeast|shenyang|dalian/i, x: 82, y: 19 },
  { re: /西北|西安|陕西|新疆|甘肃|青海|northwest|xian|xi'an|xinjiang/i, x: 41, y: 45 },
]

function detectMapMode(slide, items) {
  const v = String(slide?.variant || '').trim().toLowerCase()
  if (v === 'china' || v === 'cn') return 'china'
  if (v === 'world' || v === 'global') return 'world'
  const pool = [slide?.title, slide?.subtitle, ...items.map((it) => `${it.title || ''} ${it.tag || ''}`)].join(' ')
  return CHINA_HUBS.filter((h) => h.re.test(pool)).length >= 2 && WORLD_HUBS.filter((h) => h.re.test(pool)).length <= 1 ? 'china' : 'world'
}

export function computeMapModel(slide, langEn = false) {
  let rawItems = resolveEffectiveItems(slide)
  if (!rawItems.length && Array.isArray(slide?.rows) && slide.rows.length >= 2) {
    rawItems = slide.rows.slice(1).map((r) => ({ title: stripInlineMarkdown(r[0] || ''), value: String(r[1] ?? '').trim(), delta: String(r[2] ?? '').trim(), text: stripInlineMarkdown(r[3] || '') })).filter((it) => it.title)
  }
  if (!rawItems.length) {
    rawItems = langEn
      ? [{ title: 'North America', value: '$48M', delta: '+28%', status: 'accent', text: 'Enterprise flagship region' },
         { title: 'APAC', value: '$36M', delta: '+44%', status: 'positive', text: 'Fastest YoY expansion' },
         { title: 'Europe', value: '$29M', delta: '+19%', status: 'neutral', text: 'DACH & UK compliance wins' },
         { title: 'MEA', value: '$14M', delta: '+32%', status: 'neutral', text: 'Sovereign cloud partnerships' },
         { title: 'LATAM', value: '$11M', delta: '+21%', status: 'neutral', text: 'Fintech channel rollout' }]
      : [{ title: '北美区', value: '$48M', delta: '+28%', status: 'accent', text: '企业级大客户主力市场' },
         { title: '亚太区', value: '$36M', delta: '+44%', status: 'positive', text: '增速最快的高潜增量引擎' },
         { title: '欧洲区', value: '$29M', delta: '+19%', status: 'neutral', text: '合规认证驱动稳健交付' },
         { title: '中东非', value: '$14M', delta: '+32%', status: 'neutral', text: '主权云标杆项目落地' },
         { title: '拉美区', value: '$11M', delta: '+21%', status: 'neutral', text: '金融科技渠道加速渗透' }]
  }
  const mode = detectMapMode(slide, rawItems), hubs = mode === 'china' ? CHINA_HUBS : WORLD_HUBS
  const fbCoords = mode === 'china' ? [[81, 58], [71, 80], [70, 35], [51, 63], [67, 60], [82, 20], [43, 46]] : [[21, 31], [79, 45], [51, 26], [56, 50], [31, 66], [87, 78]]
  const parsed = rawItems.slice(0, 7).map((it, idx) => {
    const label = stripInlineMarkdown(it.title || it.tag || `Region ${idx + 1}`), valStr = String(it.value ?? '').trim()
    const numVal = parseNum(valStr || it.text || it.delta, NaN)
    const hub = hubs.find((h) => h.re.test(`${label} ${it.tag || ''}`)), fb = fbCoords[idx % fbCoords.length]
    const ex = parseNum(it.x, NaN), ey = parseNum(it.y, NaN)
    return {
      title: label, tag: stripInlineMarkdown(it.tag || ''), value: valStr || (Number.isFinite(numVal) ? String(numVal) : ''),
      numericVal: Number.isFinite(numVal) ? Math.max(0, numVal) : (rawItems.length - idx) * 10,
      delta: stripInlineMarkdown(it.delta || ''), text: stripInlineMarkdown(it.text || ''), status: it.status || '',
      x: Number.isFinite(ex) ? clamp(ex, 6, 94) : (hub ? hub.x : fb[0]),
      y: Number.isFinite(ey) ? clamp(ey, 8, 90) : (hub ? hub.y : fb[1]), rawIndex: idx,
    }
  })
  const maxVal = Math.max(1, ...parsed.map((p) => p.numericVal)), totalVal = parsed.reduce((s, p) => s + Math.max(0, p.numericVal), 0) || 1
  const ranked = [...parsed].sort((a, b) => b.numericVal - a.numericVal)
  const focalItem = ranked.find((p) => p.status === 'accent') || ranked[0]
  const regions = ranked.map((p, i) => ({
    ...p, rank: i + 1, ratio: clamp(p.numericVal / maxVal, 0.14, 1),
    sharePct: Math.round((p.numericVal / totalVal) * 100), isFocal: p === focalItem,
    radiusNorm: 0.35 + 0.65 * Math.sqrt(clamp(p.numericVal / maxVal, 0.1, 1)),
  }))
  return { mode, dots: mode === 'china' ? CHINA_DOTS : WORLD_DOTS, regions, focal: regions.find((r) => r.isFocal) || regions[0] }
}

const resolveRegionColors = (regions, tk) => regions.map((r) =>
  r.isFocal || r.status === 'accent' ? tk.accentPrimary
    : r.status === 'positive' ? tk.positive
    : r.status === 'warning' ? tk.warning
    : r.status === 'negative' ? tk.negative
    : (tk.accentSecondary || mixHex(tk.accentPrimary, tk.inkMuted, 0.35))
)

function placeMapBadges(regions, mapBox) {
  const placed = []
  const hubs = regions.map((r) => ({ cx: mapBox.x + (r.x / 100) * mapBox.w, cy: mapBox.y + (r.y / 100) * mapBox.h, rad: (0.28 + 0.30 * r.radiusNorm) / 2 + 0.04 }))
  const hitsPlaced = (bx, by, bw, bh) => placed.some((p) => !(bx + bw + 0.06 < p.bx || bx > p.bx + p.bw + 0.06 || by + bh + 0.05 < p.by || by > p.by + p.bh + 0.05))
  const hitsHub = (bx, by, bw, bh) => hubs.some((h) => !(bx + bw + 0.02 < h.cx - h.rad || bx - 0.02 > h.cx + h.rad || by + bh + 0.02 < h.cy - h.rad || by - 0.02 > h.cy + h.rad))

  return regions.map((r, idx) => {
    const { cx, cy } = hubs[idx], labelText = r.value ? `${r.title} · ${r.value}` : r.title
    const bw = computeBadgePillWidth(labelText, 9.5, 2.05, 0.95), bh = 0.25
    const minBx = mapBox.x + 0.08, maxBx = mapBox.x + mapBox.w - bw - 0.08, minBy = mapBox.y + 0.08, maxBy = mapBox.y + mapBox.h - bh - 0.08
    const cands = [
      [cx - bw / 2, cy - 0.50], [cx - bw / 2, cy + 0.28], [cx + 0.32, cy - bh / 2], [cx - bw - 0.32, cy - bh / 2],
      [cx + 0.26, cy - 0.50], [cx - bw - 0.26, cy + 0.28], [cx - bw - 0.26, cy - 0.50], [cx + 0.26, cy + 0.28],
      [cx - bw / 2, cy - 0.84], [cx - bw / 2, cy + 0.62], [cx - bw - 0.62, cy - 0.34], [cx - bw - 0.62, cy + 0.16],
      [cx + 0.52, cy - 0.72], [cx + 0.52, cy + 0.48], [cx - bw - 0.52, cy - 0.72], [cx - bw - 0.52, cy + 0.48],
    ]
    let chosen = null, fb = null
    for (const [rx, ry] of cands) {
      const bx = clamp(rx, minBx, maxBx), by = clamp(ry, minBy, maxBy)
      if (!hitsPlaced(bx, by, bw, bh)) {
        if (!hitsHub(bx, by, bw, bh)) { chosen = { bx, by }; break }
        if (!fb) fb = { bx, by }
      }
    }
    if (!chosen) chosen = fb
    if (!chosen) {
      let best = null, bestD = Infinity
      for (let gy = minBy; gy <= maxBy; gy += 0.30) {
        for (let gx = minBx; gx <= maxBx; gx += 0.45) {
          if (hitsPlaced(gx, gy, bw, bh)) continue
          const d = Math.hypot(gx + bw / 2 - cx, gy + bh / 2 - cy) + (hitsHub(gx, gy, bw, bh) ? 1.5 : 0)
          if (d < bestD) { bestD = d; best = { bx: gx, by: gy } }
        }
      }
      chosen = best || { bx: clamp(cx - bw / 2, minBx, maxBx), by: clamp(cy - 0.50, minBy, maxBy) }
    }
    placed.push({ bx: chosen.bx, by: chosen.by, bw, bh })
    return { ...r, cx, cy, bx: chosen.bx, by: chosen.by, bw, bh, labelText, needsLeader: Math.hypot(chosen.bx + bw / 2 - cx, chosen.by + bh / 2 - cy) > 0.55 }
  })
}

function buildDotGridPathXml(dots, plotW, plotH, dotR) {
  const r = Math.max(1, Math.round(dotR * 1000))
  const parts = new Array(dots.length)
  for (let i = 0; i < dots.length; i += 1) {
    const cx = Math.round((dots[i][0] * plotW + dotR) * 1000)
    const cy = Math.round((dots[i][1] * plotH + dotR) * 1000)
    parts[i] = `<a:moveTo><a:pt x="${cx + r}" y="${cy}"/></a:moveTo><a:arcTo wR="${r}" hR="${r}" stAng="0" swAng="10800000"/><a:arcTo wR="${r}" hR="${r}" stAng="10800000" swAng="10800000"/><a:close/>`
  }
  return parts.join('')
}

function renderMapPptx(slide, ctx) {
  const { theme, langAttr, chromeCfg, nextId, bodyTopY, bodyH } = ctx
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg), tk = theme.tokens, langEn = langAttr === 'en-US'
  const model = computeMapModel(slide, langEn), colors = resolveRegionColors(model.regions, tk)
  const mapBox = { x: 0.62, y: bodyTopY + 0.06, w: 7.62, h: bodyH - 0.14 }
  const sideBox = { x: 8.48, y: bodyTopY + 0.06, w: 4.23, h: bodyH - 0.14 }
  const cardPreset = chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect'
  const modeTag = model.mode === 'china' ? (langEn ? 'CHINA REGIONAL HUBS' : '中国区域经济枢纽分布') : (langEn ? 'GLOBAL STRATEGIC FOOTPRINT' : '全球战略布局热力图')

  const padX = 0.34, padTop = 0.44, padBot = 0.28, plotW = mapBox.w - padX * 2, plotH = mapBox.h - padTop - padBot
  const dotSize = model.mode === 'china' ? 0.11 : 0.095, dotR = dotSize / 2
  const dotColor = theme.dark ? mixHex(tk.inkMuted, tk.surface2, 0.35) : mixHex(tk.hairline, tk.inkMuted, 0.32)
  const dotBox = { x: mapBox.x + padX - dotR, y: mapBox.y + padTop - dotR, w: plotW + dotSize, h: plotH + dotSize }

  const shapes = [
    ox.card('Map Canvas', mapBox, { fill: tk.surface1 }),
    ox.text('Map Mode Badge', { x: mapBox.x + 0.18, y: mapBox.y + 0.12, w: 2.8, h: 0.24 }, modeTag, { sz: 9, color: tk.inkMuted, bold: true, spc: 120 }),
    // P1-6: single <p:sp><a:custGeom> multi-path landmass dot grid replacing 250+ individual <p:sp> shapes
    ooxmlCustGeomShape(nextId(), 'Map Landmass Dots', dotBox, buildDotGridPathXml(model.dots, plotW, plotH, dotR), {
      pathW: Math.round(dotBox.w * 1000), pathH: Math.round(dotBox.h * 1000), fill: dotColor, fillAlpha: theme.dark ? 0.42 : 0.58,
    }),
  ]

  const placed = placeMapBadges(model.regions, { x: mapBox.x + padX, y: mapBox.y + padTop, w: plotW, h: plotH })
  const focalPlaced = placed.find((p) => p.isFocal) || placed[0]
  placed.forEach((p, i) => {
    if (p !== focalPlaced) shapes.push(ox.line(`Map Link ${i}`, { x: focalPlaced.cx, y: focalPlaced.cy }, { x: p.cx, y: p.cy }, { color: tk.accentPrimary, widthPt: 0.75, dash: 'dash' }))
  })
  placed.forEach((p, idx) => {
    const col = colors[idx], outerD = 0.28 + 0.30 * p.radiusNorm, innerD = 0.13 + 0.11 * p.radiusNorm
    shapes.push(
      ox.ellipse(`Map Halo ${idx + 1}`, { x: p.cx - outerD / 2, y: p.cy - outerD / 2, w: outerD, h: outerD }, { fill: col, fillAlpha: 0.22, stroke: col, strokeAlpha: 0.45, strokePt: 0.75 }),
      ox.ellipse(`Map Hub ${idx + 1}`, { x: p.cx - innerD / 2, y: p.cy - innerD / 2, w: innerD, h: innerD }, { fill: col, stroke: theme.dark ? tk.canvas : '#FFFFFF', strokePt: 1.25 }),
      ...(p.needsLeader ? [ox.line(`Map Leader ${idx + 1}`, { x: p.cx, y: p.cy }, { x: p.bx + p.bw / 2, y: p.by + p.bh / 2 }, { color: col, widthPt: 0.75 })] : []),
      ox.pill(`Map Tag ${idx + 1}`, { x: p.bx, y: p.by, w: p.bw, h: p.bh }, p.labelText, {
        fill: p.isFocal ? col : (theme.dark ? tk.surface2 : '#FFFFFF'), stroke: col, strokePt: p.isFocal ? 0 : 0.9,
        sz: 9.5, color: p.isFocal ? bestContrastInk(col) : tk.inkPrimary, marginsIn: { l: 0.05, r: 0.05, t: 0.01, b: 0.01 },
      }),
    )
  })

  const shown = model.regions.slice(0, 6), gap = 0.12
  const rowH = Math.min(0.86, (sideBox.h - gap * Math.max(0, shown.length - 1)) / Math.max(1, shown.length))
  const startY = sideBox.y + Math.max(0, (sideBox.h - (rowH * shown.length + gap * Math.max(0, shown.length - 1))) / 2)
  shown.forEach((r, idx) => {
    const col = colors[idx], ry = startY + idx * (rowH + gap), rBox = { x: sideBox.x, y: ry, w: sideBox.w, h: rowH }
    const barX = rBox.x + 0.14, barW = rBox.w - 0.28, showNote = rowH >= 0.72 && Boolean(r.text)
    const barY = ry + (showNote ? 0.38 : rowH - 0.18)
    shapes.push(
      ox.card(`Map Rank Card ${idx + 1}`, rBox, { fill: r.isFocal ? tk.accentSoft : tk.surface1, focal: r.isFocal }),
      ox.text(`Rank Num ${idx + 1}`, { x: barX, y: ry + 0.09, w: 0.34, h: 0.22 }, String(r.rank).padStart(2, '0'), { preset: cardPreset, adj: roundRectAdj(0.34, 0.22, 4), fill: r.isFocal ? col : tk.surface2, sz: 9.5, color: r.isFocal ? bestContrastInk(col) : tk.inkMuted, bold: true, align: 'ctr' }),
      ox.text(`Region Name ${idx + 1}`, { x: rBox.x + 0.54, y: ry + 0.07, w: 1.75, h: 0.26 }, r.title, { sz: 12.5, bold: true, heading: true }),
      ox.text(`Region Val ${idx + 1}`, { x: rBox.x + 2.28, y: ry + 0.07, w: rBox.w - 2.42, h: 0.26 }, [r.value, r.delta].filter(Boolean).join('  ') || `${r.sharePct}%`, { sz: 12, color: r.isFocal ? tk.accentText : col, bold: true, heading: true, align: 'r' }),
      ox.rect(`Bar Track ${idx + 1}`, { x: barX, y: barY, w: barW, h: 0.075 }, { preset: 'roundRect', adj: 50000, fill: tk.hairline, fillAlpha: 0.55 }),
      ox.rect(`Bar Fill ${idx + 1}`, { x: barX, y: barY, w: Math.max(0.18, barW * r.ratio), h: 0.075 }, { preset: 'roundRect', adj: 50000, fill: col }),
      ...(showNote ? [ox.text(`Region Note ${idx + 1}`, { x: barX, y: barY + 0.11, w: barW, h: Math.max(0.20, rowH - (barY - ry) - 0.16) }, r.text, { sz: 9.8, color: tk.inkSecondary })] : []),
    )
  })
  return shapes.join('')
}

function renderMapHtml(slide, ctx) {
  const { theme, langId } = ctx, tk = theme.tokens, langEn = langId === 'en'
  const model = computeMapModel(slide, langEn), colors = resolveRegionColors(model.regions, tk)
  const vw = 760, vh = 460, padX = 36, padTop = 44, padBot = 28, pw = vw - padX * 2, ph = vh - padTop - padBot
  const dotR = model.mode === 'china' ? 5.2 : 4.4
  const dotCol = theme.dark ? mixHex(tk.inkMuted, tk.surface2, 0.35) : mixHex(tk.hairline, tk.inkMuted, 0.32)
  const dotsSvg = model.dots.map(([nx, ny]) => `<circle cx="${(padX + nx * pw).toFixed(1)}" cy="${(padTop + ny * ph).toFixed(1)}" r="${dotR}" fill="${dotCol}" opacity="${theme.dark ? '0.45' : '0.6'}"/>`).join('')
  const fx = padX + (model.focal.x / 100) * pw, fy = padTop + (model.focal.y / 100) * ph
  const linksSvg = model.regions.filter((r) => r !== model.focal).map((r) =>
    `<line x1="${fx.toFixed(1)}" y1="${fy.toFixed(1)}" x2="${(padX + (r.x / 100) * pw).toFixed(1)}" y2="${(padTop + (r.y / 100) * ph).toFixed(1)}" stroke="${tk.accentPrimary}" stroke-width="1.3" stroke-dasharray="5 4" opacity="0.55"/>`
  ).join('')
  const placed = placeMapBadges(model.regions, { x: padX / 100, y: padTop / 100, w: pw / 100, h: ph / 100 })
  const circlesSvg = placed.map((r, i) => {
    const col = colors[i], rx = (r.cx * 100).toFixed(1), ry = (r.cy * 100).toFixed(1)
    return `<circle cx="${rx}" cy="${ry}" r="${(14 + 15 * r.radiusNorm).toFixed(1)}" fill="${col}" fill-opacity="0.22" stroke="${col}" stroke-opacity="0.48" stroke-width="1.4"/>` +
      `<circle cx="${rx}" cy="${ry}" r="${(6.5 + 5 * r.radiusNorm).toFixed(1)}" fill="${col}" stroke="${theme.dark ? tk.canvas : '#FFFFFF'}" stroke-width="2.2"/>`
  }).join('')
  const badgesSvg = placed.map((r, i) => {
    const col = colors[i], px = r.bx * 100, py = r.by * 100, pillW = r.bw * 100, pillH = Math.max(23, r.bh * 100)
    const fill = r.isFocal ? col : (theme.dark ? tk.surface2 : '#FFFFFF'), ink = r.isFocal ? bestContrastInk(col) : tk.inkPrimary
    return (r.needsLeader ? `<line x1="${(r.cx * 100).toFixed(1)}" y1="${(r.cy * 100).toFixed(1)}" x2="${(px + pillW / 2).toFixed(1)}" y2="${(py + pillH / 2).toFixed(1)}" stroke="${col}" stroke-opacity="0.55" stroke-width="1.1"/>` : '') +
      `<rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH.toFixed(1)}" rx="${(pillH / 2).toFixed(1)}" fill="${fill}" stroke="${col}" stroke-width="${r.isFocal ? 0 : 1.2}"/>` +
      `<text x="${(px + pillW / 2).toFixed(1)}" y="${(py + pillH * 0.67).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="${ink}">${escapeHtml(r.labelText)}</text>`
  }).join('')
  const modeTag = model.mode === 'china' ? (langEn ? 'CHINA REGIONAL HUBS' : '中国区域经济枢纽分布') : (langEn ? 'GLOBAL STRATEGIC FOOTPRINT' : '全球战略布局热力图')
  const rankCards = model.regions.slice(0, 6).map((r, i) => {
    const col = colors[i], valLine = [r.value, r.delta].filter(Boolean).join(' ')
    return `<div class="surface-card map-rank-card${r.isFocal ? ' is-focal' : ''}" data-item-index="${r.rawIndex}"><div class="map-rank-head"><span class="map-rank-num" style="${r.isFocal ? `background:${col};color:${bestContrastInk(col)}` : ''}">${String(r.rank).padStart(2, '0')}</span><strong class="map-rank-name" data-item-field="title">${escapeHtml(r.title)}</strong><span class="map-rank-val" style="color:${r.isFocal ? 'var(--accent-text)' : col}">${escapeHtml(valLine || `${r.sharePct}%`)}</span></div><div class="map-bar-track"><div class="map-bar-fill" style="width:${Math.round(r.ratio * 100)}%;background:${col}"></div></div>${r.text ? `<div class="map-rank-note" data-item-field="text">${renderInlineHtml(r.text)}</div>` : ''}</div>`
  }).join('')
  return `<div class="info-map-board"><div class="surface-card info-map-canvas"><div class="info-map-mode">${escapeHtml(modeTag)}</div><svg class="info-map-svg" viewBox="0 0 ${vw} ${vh}" role="img" aria-label="${escapeHtml(slide.title || modeTag)}">${dotsSvg}${linksSvg}${circlesSvg}${badgesSvg}</svg></div><div class="info-map-side">${rankCards}</div></div>`
}

// ---------------------------------------------------------------------------
// 2. 2.5D 等轴测矢量信息图（统一 3D 棱柱：stack & pillars）
// ---------------------------------------------------------------------------

export function computeIsometricModel(slide, langEn = false) {
  const variant = String(slide?.variant || '').trim().toLowerCase() === 'pillars' ? 'pillars' : 'stack'
  let raw = resolveEffectiveItems(slide)
  if (!raw.length && Array.isArray(slide?.rows) && slide.rows.length >= 2) {
    raw = slide.rows.slice(1).map((r) => ({ title: stripInlineMarkdown(r[0] || ''), value: String(r[1] ?? '').trim(), text: stripInlineMarkdown(r[2] || ''), delta: String(r[3] ?? '').trim() })).filter((it) => it.title)
  }
  if (!raw.length) {
    raw = variant === 'pillars'
      ? (langEn
        ? [{ tag: 'Phase 1', title: 'Core Engine', value: '42', unit: 'pts', delta: 'Baseline' }, { tag: 'Phase 2', title: 'Agent Layer', value: '68', unit: 'pts', delta: '+62%' }, { tag: 'Phase 3', title: 'Enterprise Scale', value: '94', unit: 'pts', delta: '+124%', status: 'accent' }]
        : [{ tag: '阶段一', title: '基础底座', value: '42', unit: '分', delta: '基线能力' }, { tag: '阶段二', title: '智能体协同', value: '68', unit: '分', delta: '+62%' }, { tag: '阶段三', title: '企业级规模化', value: '94', unit: '分', delta: '+124%', status: 'accent' }])
      : (langEn
        ? [{ tag: 'L4 · Experience', title: 'Multi-Modal Copilot UI', text: 'Zero-friction workspace & live preview' }, { tag: 'L3 · Orchestration', title: 'Deterministic Agent Runtime', text: 'Fact-checking, tool guardrails & self-repair' }, { tag: 'L2 · Knowledge', title: 'Unified Evidence & Vector Graph', text: 'Primary citations, lineage & enterprise memory' }, { tag: 'L1 · Infrastructure', title: 'High-Throughput Inference Mesh', text: 'Low-latency routing & multi-region resilience' }]
        : [{ tag: 'L4 · 体验层', title: '多端交互与实时预览工作台', text: '零门槛操控、在线精修与一键多格式交付' }, { tag: 'L3 · 编排层', title: '确定性 Agent 调度与门禁引擎', text: '任务拆解、SLOP 质量自检修复与事实溯源' }, { tag: 'L2 · 知识层', title: '企业证据账本与向量语义图谱', text: '一手出处绑定、口径一致性与领域范本沉淀' }, { tag: 'L1 · 底座层', title: '高吞吐推理与安全隔离算力网', text: '多模型路由、低延迟并发与合规审计隔离' }])
  }
  const maxC = variant === 'pillars' ? 4 : 5
  const items = raw.slice(0, maxC).map((it, idx) => {
    const valStr = String(it.value ?? '').trim()
    return {
      index: idx, tag: stripInlineMarkdown(it.tag || (variant === 'pillars' ? `0${idx + 1}` : `L${Math.min(maxC, raw.length) - idx}`)),
      title: stripInlineMarkdown(it.title || it.text || `Layer ${idx + 1}`),
      text: stripInlineMarkdown(it.text || (Array.isArray(it.bullets) ? it.bullets.join(' · ') : '')),
      value: valStr, unit: stripInlineMarkdown(it.unit || ''), delta: stripInlineMarkdown(it.delta || ''), status: it.status || '', numericVal: parseNum(valStr, NaN),
    }
  })
  const vals = items.map((it, idx) => (Number.isFinite(it.numericVal) ? Math.max(1, it.numericVal) : (idx + 1) * 28 + 20))
  const maxV = Math.max(1, ...vals)
  return { variant, hasExplicitNums: items.some((it) => Number.isFinite(it.numericVal)), items: items.map((it, idx) => ({ ...it, ratio: clamp(vals[idx] / maxV, 0.28, 1) })) }
}

function isoPrismColors(variant, items, tk, dark) {
  const n = items.length
  if (variant === 'pillars') {
    return items.map((it, idx) => {
      const isFocal = it.status === 'accent' || idx === n - 1
      const top = isFocal ? tk.accentPrimary : (idx === n - 2 ? (tk.accentSecondary || mixHex(tk.accentPrimary, tk.surface2, 0.3)) : mixHex(tk.accentPrimary, tk.surface2 || '#CBD5E1', dark ? 0.45 : 0.55))
      return { top, left: mixHex(top, '#020617', 0.18), right: mixHex(top, '#020617', 0.36), isFocal }
    })
  }
  const pal = [tk.accentPrimary, tk.accentSecondary || mixHex(tk.accentPrimary, '#0E7490', 0.45),
    mixHex(tk.accentPrimary, tk.surface2 || '#CBD5E1', dark ? 0.35 : 0.45),
    mixHex(tk.accentSecondary || tk.accentPrimary, tk.surface2 || '#CBD5E1', dark ? 0.52 : 0.62), dark ? '#334155' : '#94A3B8']
  return items.map((_, idx) => {
    const top = pal[idx % pal.length]
    return { top, left: mixHex(top, '#020617', 0.22), right: mixHex(top, '#020617', 0.40), isFocal: idx === 0 }
  })
}

function renderIsometricPptx(slide, model, ctx) {
  const { theme, langAttr, chromeCfg, nextId, bodyTopY, bodyH } = ctx
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg), tk = theme.tokens
  const items = model.items, n = items.length, colors = isoPrismColors(model.variant, items, tk, theme.dark), shapes = []

  if (model.variant === 'pillars') {
    const stageX = 0.62, stageW = 12.09, baseLineY = bodyTopY + bodyH * 0.69, maxBarH = Math.max(1.1, bodyH * 0.36)
    const colW = stageW / n, rx = Math.min(0.92, colW * 0.29), ry = rx * 0.42
    shapes.push(ox.line('Iso Pillars Ground', { x: stageX + 0.2, y: baseLineY + ry + 0.06 }, { x: stageX + stageW - 0.2, y: baseLineY + ry + 0.06 }, { color: tk.hairline, widthPt: 1.0 }))
    items.forEach((it, idx) => {
      const col = colors[idx], cx = stageX + (idx + 0.5) * colW, barH = Math.max(0.55, maxBarH * it.ratio), topY = baseLineY - barH
      shapes.push(renderCustomPolyPptx(nextId(), `Iso Pillar Shadow ${idx + 1}`,
        [[cx, baseLineY - ry * 0.7], [cx + rx * 1.15, baseLineY + 0.04], [cx, baseLineY + ry * 1.25], [cx - rx * 1.15, baseLineY + 0.04]],
        { fill: tk.inkPrimary, fillAlpha: theme.dark ? 0.24 : 0.08 }))
      emitIsoPrismPptx(shapes, nextId, 'Iso Pillar', idx, cx, topY, rx, ry, barH, col, '#FFFFFF', 0.3, 0.65)
      const valStr = it.value ? `${it.value}${it.unit ? ' ' + it.unit : ''}` : it.tag
      shapes.push(ox.text(`Iso Pillar Value ${idx + 1}`, { x: cx - colW * 0.44, y: topY - ry - 0.62, w: colW * 0.88, h: 0.38 }, valStr, { anchor: 'b', sz: 22, color: col.isFocal ? tk.accentText : tk.inkPrimary, bold: true, heading: true, align: 'ctr' }))
      if (it.delta) {
        const dw = computeBadgePillWidth(it.delta, 10, colW * 0.78, 0.72)
        shapes.push(ox.pill(`Iso Pillar Delta ${idx + 1}`, { x: cx - dw / 2, y: topY - ry - 0.90, w: dw, h: 0.24 }, it.delta, { fill: col.isFocal ? tk.accentSoft : tk.surface2, stroke: col.isFocal ? col.top : tk.hairline, strokePt: 0.75, sz: 9.5, color: col.isFocal ? tk.accentText : tk.inkSecondary, marginsIn: { l: 0.04, r: 0.04, t: 0, b: 0 } }))
      }
      const capY = baseLineY + ry + 0.18, capBox = { x: stageX + idx * colW + 0.12, y: capY, w: colW - 0.24, h: Math.max(0.85, bodyTopY + bodyH - capY - 0.06) }
      shapes.push(
        ox.card(`Iso Pillar Caption ${idx + 1}`, capBox, { fill: col.isFocal ? tk.accentSoft : tk.surface1, focal: col.isFocal }),
        ox.text(`Iso Pillar CapText ${idx + 1}`, { x: capBox.x + 0.10, y: capBox.y + 0.06, w: capBox.w - 0.20, h: capBox.h - 0.12 }, [
          [it.title, { sz: 13.5, bold: true, heading: true, align: 'ctr', sa: it.text ? 3 : 0 }],
          ...(it.text ? [[it.text, { sz: 11.5, color: tk.inkSecondary, align: 'ctr', lh: 1.25 }]] : []),
        ]),
      )
    })
    return shapes.join('')
  }

  // stack
  const cx = 4.10, rx = 2.28, ry = Math.min(0.56, (bodyH * 0.24) / Math.max(1, n * 0.35)), thickness = n >= 5 ? 0.22 : 0.27
  const stepY = n > 1 ? Math.max(0.65, bodyH - ry * 2 - thickness - 0.34) / (n - 1) : 0, topCy = bodyTopY + ry + 0.14
  const cardX = 7.12, cardW = 5.59, cardGap = 0.12, cardH = Math.min(1.06, (bodyH - 0.14 - cardGap * Math.max(0, n - 1)) / Math.max(1, n))
  const cardStartY = bodyTopY + Math.max(0.06, (bodyH - (cardH * n + cardGap * Math.max(0, n - 1))) / 2)
  const railInset = chromeCfg.cardRadiusPx > 0 ? Math.min(0.10, (chromeCfg.cardRadiusPx / 96) * 0.9) : 0

  for (let i = n - 1; i >= 0; i -= 1) {
    const it = items[i], col = colors[i], cy = topCy + i * stepY
    emitIsoPrismPptx(shapes, nextId, 'Iso Slab', i, cx, cy, rx, ry, thickness, col, theme.dark ? tk.canvas : '#FFFFFF', 0.35, 0.55)
    const slabLabel = it.tag || it.title.slice(0, 12)
    if (i === 0) shapes.push(ox.text('Iso Face Label 1', { x: cx - rx * 0.62, y: cy - 0.18, w: rx * 1.24, h: 0.36 }, slabLabel, { sz: 11.5, color: bestContrastInk(col.top), bold: true, heading: true, align: 'ctr' }))
    const shortTag = /^L\d+/i.test(slabLabel) ? slabLabel.split(/[·\s:：-]+/)[0] : `0${i + 1}`
    const pillW = Math.min(1.02, Math.max(0.56, computeBadgePillWidth(shortTag, 9.5, 1.02, 0.56)))
    const cardY = cardStartY + i * (cardH + cardGap), cBox = { x: cardX, y: cardY, w: cardW, h: cardH }, connStartX = cx + rx + 0.06
    const titleLine = it.value ? `${it.title}  ·  ${it.value}${it.unit ? ' ' + it.unit : ''}` : it.title
    shapes.push(
      ox.line(`Iso Left Tick ${i + 1}`, { x: 0.64 + pillW + 0.04, y: cy }, { x: cx - rx - 0.06, y: cy }, { color: col.top, widthPt: 0.9, dash: i === 0 ? '' : 'dash' }),
      ox.pill(`Iso Left Pill ${i + 1}`, { x: 0.64, y: cy - 0.13, w: pillW, h: 0.26 }, shortTag, { fill: col.top, sz: 9.5, color: bestContrastInk(col.top), heading: true, marginsIn: { l: 0.04, r: 0.04, t: 0, b: 0 } }),
      ox.line(`Iso Leader ${i + 1}`, { x: connStartX, y: cy }, { x: cardX - 0.08, y: cardY + cardH / 2 }, { color: col.top, widthPt: 1.1, dash: i === 0 ? '' : 'dash' }),
      ox.ellipse(`Iso Anchor ${i + 1}`, { x: connStartX - 0.05, y: cy - 0.05, w: 0.10, h: 0.10 }, { fill: col.top }),
      ox.card(`Iso Info Card ${i + 1}`, cBox, { fill: i === 0 ? tk.accentSoft : tk.surface1, focal: i === 0, disableTopBar: true }),
      ox.rect(`Iso Card Rail ${i + 1}`, { x: cBox.x + (railInset > 0 ? 0.025 : 0), y: cBox.y + railInset, w: 0.055, h: Math.max(0.2, cBox.h - railInset * 2) }, { preset: railInset > 0 ? 'roundRect' : 'rect', adj: railInset > 0 ? 50000 : undefined, fill: col.top }),
      ox.text(`Iso Card Text ${i + 1}`, { x: cBox.x + 0.18, y: cBox.y + 0.06, w: cBox.w - 0.28, h: cBox.h - 0.12 }, [
        [titleLine, { sz: n >= 5 ? 13 : 14, bold: true, heading: true, sa: it.text ? 2 : 0 }],
        ...(it.text ? [[it.text, { sz: n >= 5 ? 11.5 : 12.5, color: tk.inkSecondary, lh: 1.28 }]] : []),
      ], { marginsIn: { l: 0.02, r: 0.02, t: 0.01, b: 0.01 } }),
    )
  }
  return shapes.join('')
}

function renderIsometricHtml(slide, ctx) {
  const { theme, langId } = ctx, tk = theme.tokens, model = computeIsometricModel(slide, langId === 'en')
  const items = model.items, n = items.length, colors = isoPrismColors(model.variant, items, tk, theme.dark)
  if (model.variant === 'pillars') {
    const vw = 1040, vh = 320, colW = vw / n, baseY = 266, rx = Math.min(72, colW * 0.26), ry = rx * 0.42
    let svg = `<line x1="28" y1="${(baseY + ry + 6).toFixed(1)}" x2="${vw - 28}" y2="${(baseY + ry + 6).toFixed(1)}" stroke="${tk.hairline}" stroke-width="1.5"/>`
    items.forEach((it, idx) => {
      const col = colors[idx], cx = (idx + 0.5) * colW, bh = Math.max(46, 158 * it.ratio), topY = baseY - bh
      svg += isoPrismSvg(cx, topY, rx, ry, bh, col, 0.3, 0.6)
      const valStr = it.value ? `${it.value}${it.unit ? ' ' + it.unit : ''}` : it.tag
      svg += `<text x="${cx.toFixed(1)}" y="${(topY - ry - 14).toFixed(1)}" text-anchor="middle" font-size="24" font-weight="800" fill="${col.isFocal ? tk.accentText : tk.inkPrimary}">${escapeHtml(valStr)}</text>`
      if (it.delta) svg += `<text x="${cx.toFixed(1)}" y="${(topY - ry - 42).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="700" fill="${col.isFocal ? tk.accentText : tk.inkMuted}">${escapeHtml(it.delta)}</text>`
    })
    const caps = items.map((it, i) => `<div class="surface-card iso-pillar-cap${colors[i].isFocal ? ' is-focal' : ''}" data-item-index="${i}"><div class="card-title" data-item-field="title">${escapeHtml(it.title)}</div>${it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : ''}</div>`).join('')
    return `<div class="iso-pillars-wrap"><svg class="iso-pillars-svg" viewBox="0 0 ${vw} ${vh}" role="img" aria-label="${escapeHtml(slide.title || 'Isometric pillars')}">${svg}</svg><div class="layout-grid cols-${n} iso-pillars-caps">${caps}</div></div>`
  }
  const vw = 580, vh = 460, cx = 330, rx = 198, ry = Math.min(54, 118 / Math.max(1, n * 0.45)), thick = n >= 5 ? 20 : 25
  const stepY = n > 1 ? Math.max(80, vh - ry * 2 - thick - 46) / (n - 1) : 0, topCy = ry + 22
  let svg = ''
  for (let i = n - 1; i >= 0; i -= 1) {
    const it = items[i], col = colors[i], cy = topCy + i * stepY, slabLabel = it.tag || it.title.slice(0, 12)
    const shortTag = /^L\d+/i.test(slabLabel) ? slabLabel.split(/[·\s:：-]+/)[0] : `0${i + 1}`
    svg += isoPrismSvg(cx, cy, rx, ry, thick, col, 0.35, 0.6)
    if (i === 0) svg += `<text x="${cx}" y="${(cy + 5).toFixed(1)}" text-anchor="middle" font-size="14" font-weight="700" fill="${bestContrastInk(col.top)}">${escapeHtml(slabLabel)}</text>`
    svg += `<line x1="78" y1="${cy.toFixed(1)}" x2="${(cx - rx - 8).toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${col.top}" stroke-width="1.4" ${i === 0 ? '' : 'stroke-dasharray="4 3"'}/>` +
      `<rect x="14" y="${(cy - 13).toFixed(1)}" width="58" height="26" rx="13" fill="${col.top}"/>` +
      `<text x="43" y="${(cy + 4.5).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="800" fill="${bestContrastInk(col.top)}">${escapeHtml(shortTag)}</text>`
  }
  const cards = items.map((it, idx) => `<div class="surface-card iso-stack-card${idx === 0 ? ' is-focal' : ''}" style="border-left:5px solid ${colors[idx].top}" data-item-index="${idx}"><div class="card-title" data-item-field="title">${escapeHtml(it.value ? `${it.title} · ${it.value}${it.unit ? ' ' + it.unit : ''}` : it.title)}</div>${it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : ''}</div>`).join('')
  return `<div class="iso-stack-board"><div class="iso-stack-stage"><svg class="iso-stack-svg" viewBox="0 0 ${vw} ${vh}" role="img" aria-label="${escapeHtml(slide.title || 'Isometric stack')}">${svg}</svg></div><div class="iso-stack-cards">${cards}</div></div>`
}

export function renderInfographicSlideBodyPptx(slide, ctx) {
  if (!INFOGRAPHIC_LAYOUTS.has(slide?.layout)) return null
  return slide.layout === 'map' ? renderMapPptx(slide, ctx) : renderIsometricPptx(slide, computeIsometricModel(slide, ctx.langAttr === 'en-US'), ctx)
}

export function renderInfographicSlideBodyHtml(slide, ctx) {
  if (!INFOGRAPHIC_LAYOUTS.has(slide?.layout)) return null
  return slide.layout === 'map' ? renderMapHtml(slide, ctx) : renderIsometricHtml(slide, ctx)
}

// ---------------------------------------------------------------------------
// 3. 智能配图协作 Brief（Visual Brief Generator + Editorial Blueprint Slot）
// ---------------------------------------------------------------------------

export function normalizeImageBrief(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined
  if (typeof raw === 'string') { const prompt = raw.replace(/\s+/g, ' ').trim().slice(0, 400); return prompt ? { prompt } : undefined }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const pick = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
    const prompt = pick(raw.prompt ?? raw.description ?? raw.subject, 400), aspect = pick(raw.aspect ?? raw.recommendedAspect, 16)
    const mood = pick(raw.mood, 40), safeZone = pick(raw.safeZone ?? raw.compositionGuide, 180), style = pick(raw.style, 60)
    if (!prompt && !safeZone) return undefined
    return { ...(prompt ? { prompt } : {}), ...(aspect ? { aspect } : {}), ...(mood ? { mood } : {}), ...(safeZone ? { safeZone } : {}), ...(style ? { style } : {}) }
  }
  return undefined
}

export function generateVisualBrief(slide = {}, theme = null, lang = 'zh') {
  const langEn = String(lang || 'zh').toLowerCase() === 'en', layout = String(slide.layout || 'image-right').toLowerCase(), variant = String(slide.variant || '').toLowerCase()
  const title = stripInlineMarkdown(slide.title || slide.topic || 'Executive presentation visual')
  const tk = theme?.tokens || {}, dark = Boolean(theme?.dark)
  const accentPrimary = tk.accentPrimary || theme?.palette?.accent || '#0057B8'
  const accentSecondary = tk.accentSecondary || theme?.palette?.accent2 || '#0E7490'
  const canvas = tk.canvas || theme?.palette?.bg || (dark ? '#0B1020' : '#FFFFFF')

  let recommendedAspect = '4:3', safeZoneEn = 'Center primary subject cleanly with subtle editorial margin; avoid text overlays.', safeZoneZh = '主体居中并保留四周呼吸留白；画面内严禁生成任何文字或乱码标签。'
  if (layout === 'cover') {
    recommendedAspect = '8:9'
    safeZoneEn = 'Right-half hero photo split (8:9 vertical); anchor focal subject in right 70%, keep left border clean for seamless dark-panel seam; zero text in image.'
    safeZoneZh = '封面右侧半屏出血（8:9 竖幅）：主体锚定右侧 70%，左侧边缘保持简洁以便与深色排版区无缝衔接；严禁图内文字。'
  } else if (layout === 'image' && variant === 'full-bleed') {
    recommendedAspect = '16:9'
    safeZoneEn = '16:9 full-bleed hero; place main subject in upper 60%, keep bottom 32% low-detail/darker for protective title scrim; zero text in image.'
    safeZoneZh = '16:9 全屏出血主图：视觉主体置于上半 60%，底部 32% 保持简洁暗调以承接标题渐变压暗层；严禁图内文字。'
  } else if (layout === 'image-left' || layout === 'image-right') {
    recommendedAspect = variant === 'split-bleed' ? '5:6' : '4:3'
    safeZoneEn = `${recommendedAspect} split-frame visual; crisp focal subject aligned away from text column; zero embedded text.`
    safeZoneZh = `${recommendedAspect} 图文分栏配图：主体清晰聚焦、避免与文字栏边界争抢焦点；严禁图内文字。`
  }
  const moodLabel = dark ? 'sleek moody studio lighting, obsidian-depth shadows' : 'clean architectural daylight studio photography, airy editorial light'
  const explicit = typeof slide.imageBrief === 'string' ? slide.imageBrief.trim() : (slide.imageBrief?.prompt ? String(slide.imageBrief.prompt).trim() : '')
  const promptEn = explicit
    ? `${explicit}. Color harmony: ${accentPrimary} and ${accentSecondary} accents on ${dark ? 'dark' : 'light'} backdrop (${canvas}). ${moodLabel}. Ultra-clean composition, NO text, NO letters, NO watermarks.`
    : `Editorial conceptual photography / minimalist 3D studio render illustrating "${title}". Harmonized with accent palette ${accentPrimary} and ${accentSecondary} on a ${dark ? 'deep dark' : 'bright airy daylight'} background (${canvas}). ${moodLabel}, ultra-crisp geometry, NO text, NO typography, NO watermarks.`
  const promptZh = explicit
    ? `${explicit}。色调严格呼应主题主色 ${accentPrimary} 与辅色 ${accentSecondary}（画布底色 ${canvas}），${dark ? '暗夜高定棚拍光影' : '明亮现代建筑/杂志级自然棚拍'}，构图干净克制，图内零文字零水印。`
    : `围绕「${title}」的高级杂志感实拍或极简 3D 棚拍概念视觉图；主辅色调严格贴合 ${accentPrimary} / ${accentSecondary}（${dark ? '深邃暗底光影' : '明亮通透浅底自然光'}，底色 ${canvas}），留白克制，图内绝不出现任何文字或水印。`
  return { recommendedAspect, paletteHex: { accentPrimary, accentSecondary, canvas }, mood: dark ? 'dark-studio' : 'daylight-editorial', safeZone: langEn ? safeZoneEn : safeZoneZh, promptEn, promptZh }
}

const resolveBriefView = (slide, theme, langEn) => {
  const briefObj = normalizeImageBrief(slide.imageBrief) || {}, gen = generateVisualBrief(slide, theme, langEn ? 'en' : 'zh'), tk = theme.tokens
  return {
    aspect: briefObj.aspect || gen.recommendedAspect,
    promptText: briefObj.prompt || (langEn ? gen.promptEn : gen.promptZh),
    safeText: briefObj.safeZone || gen.safeZone,
    swatches: [tk.accentPrimary, tk.accentSecondary || tk.accentPrimary, tk.canvas || theme.palette.bg],
  }
}

export function renderImageBriefPlaceholderPptx(slide, boxIn, theme, langAttr, nextId) {
  const ox = createOoxmlCtx(nextId, theme, langAttr), tk = theme.tokens, langEn = langAttr === 'en-US'
  const { aspect, promptText, safeText, swatches } = resolveBriefView(slide, theme, langEn)
  const badgeText = langEn ? `VISUAL BRIEF · ${aspect}` : `智能配图槽位 · ${aspect}`
  const bw = computeBadgePillWidth(badgeText, 10, Math.min(3.4, boxIn.w - 0.5), 1.4)
  const textBox = { x: boxIn.x + 0.28, y: boxIn.y + 0.78, w: boxIn.w - 0.56, h: Math.max(0.8, boxIn.h - 1.56) }
  const fit = computeTextFit(promptText, textBox, 'cardBody', { maxPt: 14.5, minPt: 11.5 })
  return [
    ox.rect('Visual Brief Frame', boxIn, { preset: 'roundRect', adj: roundRectAdj(boxIn.w, boxIn.h, 12), fill: tk.surface2 || tk.surface1, stroke: tk.accentPrimary, strokePt: 1.25, dash: 'dash' }),
    ox.pill('Visual Brief Pill', { x: boxIn.x + 0.28, y: boxIn.y + 0.28, w: bw, h: 0.30 }, badgeText, { fill: tk.accentPrimary, sz: 10, color: bestContrastInk(tk.accentPrimary) }),
    ...swatches.map((c, si) => ox.ellipse(`Brief Swatch ${si + 1}`, { x: boxIn.x + boxIn.w - 0.28 - (3 - si) * 0.28, y: boxIn.y + 0.31, w: 0.22, h: 0.22 }, { fill: c, stroke: tk.hairline, strokePt: 0.75 })),
    ox.text('Visual Brief Prompt', textBox, [
      [langEn ? 'Suggested Image Prompt' : '建议生图 / 选图描述', { sz: 10.5, color: tk.accentText, bold: true, sa: 4 }],
      [promptText, { sz: fit.fontPt, lh: 1.38 }],
    ], { marginsIn: { l: 0.04, r: 0.04, t: 0.04, b: 0.04 } }),
    ox.text('Visual Brief SafeZone', { x: boxIn.x + 0.28, y: boxIn.y + boxIn.h - 0.62, w: boxIn.w - 0.56, h: 0.44 }, safeText, { anchor: 'b', sz: 10, color: tk.inkMuted, lh: 1.25 }),
  ].join('')
}

export function renderImageBriefPlaceholderHtml(slide, theme, langEn = false) {
  const { aspect, promptText, safeText, swatches } = resolveBriefView(slide, theme, langEn)
  return `<div class="visual-brief-card"><div class="visual-brief-top"><span class="visual-brief-pill">${escapeHtml(langEn ? `VISUAL BRIEF · ${aspect}` : `智能配图槽位 · ${aspect}`)}</span><span class="visual-brief-swatches">${swatches.map((c) => `<span class="brief-swatch" style="background:${c}" title="${c}"></span>`).join('')}</span></div><div class="visual-brief-label">${escapeHtml(langEn ? 'Suggested Image Prompt' : '建议生图 / 选图描述')}</div><p class="visual-brief-prompt">${escapeHtml(promptText)}</p><div class="visual-brief-safe">${escapeHtml(safeText)}</div></div>`
}

export const INFOGRAPHICS_CSS = `
.info-map-board{display:grid;grid-template-columns:1.78fr 1fr;gap:clamp(14px,1.6vw,22px);align-items:stretch;width:100%}
.info-map-canvas{position:relative;padding:12px 14px;display:flex;flex-direction:column;justify-content:center}
.info-map-mode{font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin-bottom:4px}
.info-map-svg{width:100%;height:auto;max-height:50vh;display:block}
.info-map-side{display:flex;flex-direction:column;justify-content:center;gap:7px;min-width:0}
.map-rank-card{padding:8px 12px;gap:4px}
.map-rank-head{display:flex;align-items:center;gap:8px}
.map-rank-num{display:inline-flex;align-items:center;justify-content:center;width:26px;height:20px;border-radius:4px;font-size:11px;font-weight:800;background:var(--surface2);color:var(--muted);flex-shrink:0}
.map-rank-name{font-size:14px;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1}
.map-rank-val{font-size:13.5px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap}
.map-bar-track{width:100%;height:6px;border-radius:99px;background:var(--hairline);overflow:hidden}
.map-bar-fill{height:100%;border-radius:99px}
.map-rank-note{font-size:12px;color:var(--ink-secondary);line-height:1.35}
.iso-stack-board{display:grid;grid-template-columns:1.08fr 1fr;gap:clamp(14px,1.8vw,24px);align-items:center;width:100%}
.iso-stack-stage{display:flex;align-items:center;justify-content:center}
.iso-stack-svg{width:100%;max-height:52vh;height:auto;display:block}
.iso-stack-cards{display:flex;flex-direction:column;gap:7px;min-width:0}
.iso-stack-card{padding:9px 14px;gap:3px}
.iso-pillars-wrap{display:flex;flex-direction:column;gap:14px;width:100%}
.iso-pillars-svg{width:100%;max-height:36vh;height:auto;display:block}
.iso-pillar-cap{text-align:center;padding:12px 14px;gap:4px}
.visual-brief-card{width:100%;height:100%;box-sizing:border-box;border:2px dashed var(--accent);border-radius:var(--radius);background:var(--surface2);padding:20px 22px;display:flex;flex-direction:column;justify-content:space-between;gap:10px}
.visual-brief-top{display:flex;align-items:center;justify-content:space-between;gap:10px}
.visual-brief-pill{display:inline-flex;padding:4px 12px;border-radius:99px;background:var(--accent);color:var(--ink-on-accent);font-size:11px;font-weight:800;letter-spacing:.08em}
.visual-brief-swatches{display:inline-flex;gap:6px}
.brief-swatch{width:16px;height:16px;border-radius:50%;border:1px solid var(--hairline);display:inline-block}
.visual-brief-label{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--accent-text)}
.visual-brief-prompt{margin:0;font-size:15px;line-height:1.45;color:var(--fg)}
.visual-brief-safe{font-size:12px;color:var(--muted);line-height:1.35;border-top:1px solid var(--hairline);padding-top:8px}
@media (max-width:900px){body:not(.is-scaled-stage):not(.overview) :is(.info-map-board,.iso-stack-board){grid-template-columns:1fr}}
`
