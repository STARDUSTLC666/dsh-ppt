/**
 * deck-absorb.mjs —— 外部参考 .pptx 母版、主题、字体、Logo 与骨架版式只读提取与审美净化器。
 * 仅使用 Node 内置模块 + 动态加载的 @office-kit/pptx，配色与字体经由 sanitizeAbsorbedTheme 统一净化。
 */

import { lstatSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, resolve } from 'node:path'
import { sanitizeAbsorbedTheme, normalizeHex, hexToHsl, relativeLuminance } from './deck-themes.mjs'
import { sanitizeCustomTasteRecipe, saveWorkspaceTasteRecipe } from './deck-taste.mjs'
import { extractExemplarFromAbsorbed, saveWorkspaceExemplar } from './deck-exemplars.mjs'
import { buildBrandKitFromAbsorbed, saveWorkspaceBrandKit } from './deck-brand-kit.mjs'
import { extractTemplateMasterFromPresentation } from './deck-template-master.mjs'
import {
  fail, abort, SCHEME_PROP_MAP, resolveColorModifiers, resolveXmlColorElement,
  getBoundsSafe, flattenShapes, safePartName, relsPathForPart, resolvePartRelativePath,
  parseRelationshipsMap, safeReadPartText, inspectRasterImageBytes,
} from './deck-utils.mjs'

export { resolveColorModifiers, resolveXmlColorElement }

const MAX_PPTX_BYTES = 64 * 1024 * 1024
const MAX_LOGO_BYTES = 2 * 1024 * 1024
const EMU_PER_INCH = 914400
const OFFICE_DEFAULT_ACCENTS = new Set(['#4F81BD', '#4472C4', '#156082', '#0F9ED5'])

/** 6 Chrome Style IDs matching deck-themes.mjs / deck-layouts.mjs */
export const CHROME_STYLE_IDS = Object.freeze([
  'consulting-classic', 'keynote-spatial', 'editorial-folio',
  'saas-bento', 'academic-minimal', 'gov-ceremonial',
])

const THEME_CHROME_GROUPS = [
  ['gov-ceremonial', new Set(['exec-palace', 'exec-jilan'])],
  ['academic-minimal', new Set(['academic', 'course-sage', 'medical-clean'])],
  ['keynote-spatial', new Set(['keynote-light', 'venture-daylight', 'aurora-stage', 'bold'])],
  ['editorial-folio', new Set(['editorial-forest', 'economist-brief', 'cartesian', 'velvet', 'luxury-noir'])],
  ['saas-bento', new Set(['linear-dark', 'stripe-craft', 'swiss', 'data', 'soft'])],
]
const DIAGRAM_LAYOUTS = new Set([
  'kpi', 'cards', 'comparison', 'matrix', 'process', 'gantt', 'architecture',
  'harvey', 'tam', 'org', 'chart', 'chart-split', 'waterfall', 'table',
])

// ---------------------------------------------------------------------------
// Background & Shape Fill Resolution
// ---------------------------------------------------------------------------

function lookupSchemeHex(slot, themeScheme, colorMap) {
  if (!slot || !themeScheme) return null
  const mapped = (colorMap && colorMap[slot]) || slot
  const candidate = themeScheme[SCHEME_PROP_MAP[mapped] || SCHEME_PROP_MAP[slot] || mapped]
  return candidate && /^#?[\da-f]{6}$/i.test(String(candidate)) ? (normalizeHex(candidate, '') || null) : null
}

function resolveBackgroundFromXml(xmlStr, themeScheme, colorMap) {
  if (!xmlStr || !xmlStr.includes('<p:bg')) return null
  const bgInner = /<p:bg\b[^>]*>([\s\S]*?)<\/p:bg>/.exec(xmlStr)?.[1]
  if (!bgInner) return null
  for (const re of [/<a:solidFill\b[^>]*>([\s\S]*?)<\/a:solidFill>/, /<p:bgRef\b[^>]*>([\s\S]*?)<\/p:bgRef>/, /<a:gs\b[^>]*>([\s\S]*?)<\/a:gs>/]) {
    const m = re.exec(bgInner)
    if (m) {
      const hex = resolveXmlColorElement(m[1], themeScheme, colorMap)
      if (hex) return hex
    }
  }
  return null
}

function resolveShapeFillSafe(lib, pres, shape, themeScheme, colorMap) {
  try {
    const hex = lib.getShapeFillColorResolved(pres, shape)
    if (hex && /^#[\da-f]{6}$/i.test(hex)) return hex.toUpperCase()
  } catch { /* fallback to XML */ }
  // P1-7: skip DOM-serializing getShapeXmlString when shape explicitly has no solidFill
  try {
    const kind = lib.getShapeFill?.(shape)?.kind
    if (kind === 'none' || kind === 'inherit' || kind === 'gradient' || kind === 'picture' || kind === 'pattern') return null
  } catch { /* fallback to XML */ }
  try {
    const xml = lib.getShapeXmlString?.(shape)
    if (xml && xml.includes('<a:solidFill')) {
      const spPr = /<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/.exec(xml)?.[1]
      const solid = spPr && /<a:solidFill\b[^>]*>([\s\S]*?)<\/a:solidFill>/.exec(spPr)
      if (solid) return resolveXmlColorElement(solid[1], themeScheme, colorMap)
    }
  } catch { /* ignore */ }
  return null
}

function resolveBackgroundHex(bg, pres, slideOrLayout, themeScheme, colorMap, getGradFn, getXmlFn) {
  if (bg && typeof bg === 'object') {
    let rawColor = null
    if (bg.kind === 'solid' && typeof bg.color === 'string') {
      rawColor = bg.color
    } else if (bg.kind === 'gradient' && typeof getGradFn === 'function') {
      try { rawColor = (slideOrLayout !== undefined ? getGradFn(pres, slideOrLayout) : null)?.stops?.[0]?.color ?? null }
      catch { try { rawColor = getGradFn(slideOrLayout)?.stops?.[0]?.color ?? null } catch { /* ignore */ } }
    }
    if (rawColor && typeof rawColor === 'string') {
      if (/^#?[\da-f]{6}$/i.test(rawColor.trim())) return normalizeHex(rawColor.trim(), '') || null
      if (rawColor.startsWith('scheme:') && themeScheme) {
        const resolved = lookupSchemeHex(rawColor.slice(7).trim(), themeScheme, colorMap)
        if (resolved) return resolved
      }
    }
  }
  const xmlStr = typeof getXmlFn === 'function' ? getXmlFn() : getXmlFn
  return xmlStr ? resolveBackgroundFromXml(xmlStr, themeScheme, colorMap) : null
}

function readSlideXmlFast(lib, pres, slide) {
  if (typeof slide?.xml === 'string' && slide.xml) return slide.xml
  // P1-7: prefer safeReadPartText over DOM-serializing getSlideXmlString
  const partXml = safeReadPartText(lib, pres, lib.getSlidePartName?.(slide))
  if (partXml) return partXml
  try { return String(lib.getSlideXmlString?.(slide) ?? '') } catch { return '' }
}

// ---------------------------------------------------------------------------
// Presentation Shape Cache (P1-7: dedupe getSlideMasterShapes & flattenShapes)
// ---------------------------------------------------------------------------

function createShapeCache(lib, pres) {
  const masterPartNames = (() => { try { return lib.getSlideMasterPartNames?.(pres) ?? [] } catch { return [] } })()
  const singleMasterKey = masterPartNames.length === 1 ? safePartName(masterPartNames[0]) : null
  const layoutMasterKeyCache = new Map()
  const masterRawCache = new Map()
  const masterFlatCache = new Map()
  const layoutFlatCache = new Map()
  const slideFlatCache = new Map()

  const masterKeyForLayout = (layout) => {
    if (!layout) return '__none__'
    if (singleMasterKey) return singleMasterKey
    if (layoutMasterKeyCache.has(layout)) return layoutMasterKeyCache.get(layout)
    let key = ''
    try {
      const lp = safePartName(lib.getSlideLayoutPartName?.(layout) || '')
      if (lp) {
        for (const rel of parseRelationshipsMap(safeReadPartText(lib, pres, relsPathForPart(lp))).values()) {
          if (/\/slideMaster$/i.test(rel.type)) { key = safePartName(resolvePartRelativePath(lp, rel.target)); break }
        }
      }
    } catch { /* ignore */ }
    key ||= '__default__'
    layoutMasterKeyCache.set(layout, key)
    return key
  }

  const getMasterRaw = (layout) => {
    if (!layout) return []
    const key = masterKeyForLayout(layout)
    if (masterRawCache.has(key)) return masterRawCache.get(key)
    let raw = []
    try { raw = lib.getSlideMasterShapes(pres, layout) ?? [] } catch { raw = [] }
    masterRawCache.set(key, raw)
    return raw
  }

  const getMasterFlat = (layout) => {
    if (!layout) return []
    const key = masterKeyForLayout(layout)
    if (masterFlatCache.has(key)) return masterFlatCache.get(key)
    const flat = flattenShapes(lib, getMasterRaw(layout))
    masterFlatCache.set(key, flat)
    return flat
  }

  const getLayoutFlat = (layout) => {
    if (!layout) return []
    if (layoutFlatCache.has(layout)) return layoutFlatCache.get(layout)
    let flat = []
    try { flat = flattenShapes(lib, lib.getSlideLayoutShapes(pres, layout) ?? []) } catch { flat = [] }
    layoutFlatCache.set(layout, flat)
    return flat
  }

  const getSlideFlat = (slide) => {
    if (!slide) return []
    if (slideFlatCache.has(slide)) return slideFlatCache.get(slide)
    let flat = []
    try { flat = flattenShapes(lib, lib.getSlideShapes(slide) ?? []) } catch { flat = [] }
    slideFlatCache.set(slide, flat)
    return flat
  }

  return { masterKeyForLayout, getMasterRaw, getMasterFlat, getLayoutFlat, getSlideFlat }
}

// ---------------------------------------------------------------------------
// Master Slide Skeleton & Chrome Style Inference
// ---------------------------------------------------------------------------

function classifyCornerFromShapes(lib, shapes, slideW) {
  let hasRounded = false, hasSoft = false
  for (const shape of shapes) {
    try {
      const bounds = getBoundsSafe(lib, shape)
      if (!bounds || bounds.w / slideW < 0.08) continue
      const preset = String(lib.getShapePreset?.(shape) ?? '').toLowerCase()
      const name = String(lib.getShapeName?.(shape) ?? '').toLowerCase()
      if (preset === 'roundrect' || preset === 'round2samerect' || preset === 'round1rect' || name.includes('round')) {
        let adjVal = 0
        try {
          const adjs = lib.getShapeAdjustValues?.(shape)
          if (adjs && typeof adjs.adj === 'number') adjVal = adjs.adj
          else if (Array.isArray(adjs)) { const it = adjs.find((a) => a?.name === 'adj'); if (it && typeof it.val === 'number') adjVal = it.val }
        } catch { /* ignore */ }
        if (adjVal >= 10000) hasSoft = true
        else hasRounded = true
      } else if (preset === 'ellipse' && bounds.w / slideW > 0.12) {
        hasSoft = true
      }
    } catch { /* ignore */ }
  }
  return hasSoft ? 'soft' : hasRounded ? 'rounded' : 'sharp'
}

function extractSkeletonFromShapes(lib, mRaw, mShapes, lShapes, sShapes, slideW, slideH) {
  const inspectShapes = [...mShapes, ...lShapes, ...(mShapes.length + lShapes.length === 0 ? sShapes : [])]
  let hasTopBanner = false, hasSideSpine = false, hasFooterRule = false, doubleHeaderLines = 0
  for (const shape of inspectShapes) {
    try {
      if (lib.hasShapeImage(shape)) continue
      const b = getBoundsSafe(lib, shape)
      if (!b) continue
      const relW = b.w / slideW, relH = b.h / slideH, relX = b.x / slideW, relY = b.y / slideH
      const name = String(lib.getShapeName?.(shape) ?? '').toLowerCase()
      if (relY <= 0.08 && relW >= 0.65 && relH <= 0.22) { hasTopBanner = true; if (relH <= 0.025) doubleHeaderLines += 1 }
      if ((relX <= 0.06 || relX >= 0.90) && relW <= 0.10 && relH >= 0.45) hasSideSpine = true
      if (relY >= 0.85 && relW >= 0.5 && relH <= 0.03) hasFooterRule = true
      if (name.includes('header') && relW >= 0.6) hasTopBanner = true
    } catch { /* ignore malformed shape */ }
  }
  return {
    cornerStyle: classifyCornerFromShapes(lib, [...mShapes, ...lShapes, ...sShapes], slideW),
    hasTopBanner, hasSideSpine,
    masterShapeCount: Array.isArray(mRaw) ? mRaw.length : mShapes.length,
    _hasFooterRule: hasFooterRule, _doubleHeaderLines: doubleHeaderLines,
  }
}

function inferChromeStyle(skeleton, palette, fonts, dark, recommendedTheme) {
  const fontText = [fonts.majorLatin, fonts.majorEastAsian, fonts.minorLatin, fonts.minorEastAsian].filter(Boolean).join(' ')
  const isSerif = /(?:times|georgia|garamond|cambria|palatino|宋体|SimSun|Songti|Source\s*Serif|Noto\s*Serif)/i.test(fontText)
  if (THEME_CHROME_GROUPS[0][1].has(recommendedTheme) || skeleton._doubleHeaderLines >= 2 || (palette.accent1 && /^#[89AB][0-9A-F]0{3}$/i.test(palette.accent1))) return 'gov-ceremonial'
  if (THEME_CHROME_GROUPS[1][1].has(recommendedTheme) || (isSerif && !dark && (skeleton.hasTopBanner || skeleton._hasFooterRule))) return 'academic-minimal'
  if (THEME_CHROME_GROUPS[2][1].has(recommendedTheme) || skeleton.cornerStyle === 'soft' || (!skeleton.hasTopBanner && !skeleton.hasSideSpine && !skeleton._hasFooterRule && skeleton.cornerStyle !== 'sharp' && !dark)) return 'keynote-spatial'
  if (skeleton.hasSideSpine || THEME_CHROME_GROUPS[3][1].has(recommendedTheme)) return 'editorial-folio'
  if (THEME_CHROME_GROUPS[4][1].has(recommendedTheme) || (skeleton.cornerStyle === 'rounded' && dark)) return 'saas-bento'
  return 'consulting-classic'
}

// ---------------------------------------------------------------------------
// Per-Slide Layout Classification (24-Archetype + Variant Recognition)
// ---------------------------------------------------------------------------

function inspectTableForHarveyAndStyle(lib, tables) {
  let hasHarvey = false, styleHint = null
  for (const tbl of tables ?? []) {
    try {
      const dims = lib.getTableDimensions?.(tbl)
      let harveyHits = 0
      for (let r = 0; r < Math.min(dims?.rows ?? 0, 15); r += 1) {
        for (let c = 0; c < Math.min(dims?.cols ?? 0, 10); c += 1) {
          try {
            const cell = lib.getTableCell?.(tbl, r, c)
            if (cell && /[●◕◑◔○]/.test(String(lib.getTableCellText?.(cell) ?? ''))) harveyHits += 1
          } catch { /* ignore */ }
        }
      }
      if (harveyHits >= 2) hasHarvey = true
    } catch { /* ignore */ }
    try {
      const flags = lib.getTableStyleFlags?.(tbl)
      if (flags && flags.bandRow === false && flags.bandCol === false && flags.firstRow === true) styleHint ||= 'booktabs'
      else if (flags?.bandRow === true) styleHint ||= 'banded'
    } catch { /* ignore */ }
  }
  return { hasHarvey, styleHint }
}

function analyzeSlideLayout(lib, pres, slide, slideIndex, totalSlides, slideW, slideH, cache) {
  const result = { slideNumber: slideIndex + 1, inferredLayout: 'bullets' }
  try {
    let isHidden = false
    try { if (lib.isSlideHidden?.(slide) === true) isHidden = true } catch { /* ignore */ }
    if (!isHidden && /<p:sld\b[^>]*\bshow=["']0["']/.test(readSlideXmlFast(lib, pres, slide))) isHidden = true
    if (isHidden) result.hidden = true

    const shapes = cache.getSlideFlat(slide)
    let layoutType = '', layoutName = ''
    try {
      const sLayout = lib.getSlideLayout(slide)
      if (sLayout) { layoutType = String(lib.getSlideLayoutType(sLayout) ?? '').toLowerCase(); layoutName = String(lib.getSlideLayoutName?.(sLayout) ?? '').toLowerCase() }
    } catch { /* ignore */ }

    let hasChart = false, isWaterfallChart = false, hasTable = false, slideTables = []
    try { if ((lib.getSlideCharts?.(slide) ?? []).length > 0) hasChart = true } catch { /* ignore */ }
    try { const t = lib.getSlideTables?.(slide); if (Array.isArray(t) && t.length > 0) { hasTable = true; slideTables = t } } catch { /* ignore */ }
    const tableMeta = hasTable ? inspectTableForHarveyAndStyle(lib, slideTables) : { hasHarvey: false, styleHint: null }

    let titleText = '', titleFound = false, imageCount = 0, hasLeftHalfImage = false, hasRightHalfImage = false
    let nonTitleTextShapes = 0, largeCardShapes = 0, numericKpiShapes = 0, harveyCells = tableMeta.hasHarvey
    let waterfallBars = 0, chevronShapes = 0, diamondShapes = 0, connectorShapes = 0, horizontalAxisLines = 0
    let roleBioHits = 0, quoteSignal = false, tamTextHits = 0
    const harveyDotCoords = [], ellipseCircles = [], cardRects = [], ganttBars = [], layerBands = [], shapeCenters = [], allBodyTexts = []

    for (const shape of shapes) {
      try {
        if (lib.isChartShape?.(shape)) {
          hasChart = true
          try { if (String(lib.getShapeChartKind?.(shape) ?? '').toLowerCase() === 'waterfall') isWaterfallChart = true } catch { /* ignore */ }
        }
        if (lib.isTableShape?.(shape)) hasTable = true
        const name = String(lib.getShapeName?.(shape) ?? '').toLowerCase()
        if (/^cover (?:print |pattern|editorial|architectural|top accent|vertical hairline|glow|backdrop|monolith|footer rule)/.test(name)) continue
        const phType = String(lib.getShapePlaceholderType?.(shape) ?? '').toLowerCase()
        const preset = String(lib.getShapePreset?.(shape) ?? '').toLowerCase()
        const kind = String(lib.getShapeKind?.(shape) ?? '').toLowerCase()
        const bounds = getBoundsSafe(lib, shape)
        const text = String(lib.getShapeText?.(shape) ?? '').trim()

        if (name.startsWith('waterfall bar') || name.startsWith('waterfall bridge')) waterfallBars += 1
        if (name.startsWith('harvey ')) harveyCells = true
        else if (bounds && (preset === 'pie' || preset === 'ellipse') && bounds.w / slideW >= 0.01 && bounds.w / slideW <= 0.045 && Math.abs(bounds.w - bounds.h) <= bounds.w * 0.18) {
          const rx = bounds.x / slideW, ry = bounds.y / slideH
          if (rx >= 0.18 && rx <= 0.92 && ry >= 0.20 && ry <= 0.88) harveyDotCoords.push({ x: rx, y: ry })
        }
        if (kind === 'connector' || preset.includes('connector') || preset === 'line') {
          if (bounds && bounds.y / slideH > 0.22 && bounds.y / slideH < 0.86 && !/rule|folio|divider|header|footer|takeaway/i.test(name)) {
            connectorShapes += 1
            if (bounds.w / slideW >= 0.52 && bounds.h / slideH <= 0.025) horizontalAxisLines += 1
          }
        }
        if (!hasChart && (name.includes('chart') || (name.includes('diagram') && !name.includes('arch')))) hasChart = true
        if (!hasTable && name.includes('table')) hasTable = true
        if (phType === 'title' || phType === 'ctrtitle' || name.startsWith('title') || name.includes('标题')) {
          titleFound = true
          if (!titleText && text) titleText = text.replace(/\s+/g, ' ').slice(0, 80)
          continue
        }
        if (lib.hasShapeImage(shape)) {
          if (bounds && bounds.w <= slideW * 0.16 && bounds.h <= slideH * 0.14 && (bounds.y <= slideH * 0.16 || bounds.y + bounds.h >= slideH * 0.84)) continue
          imageCount += 1
          if (bounds && bounds.w / slideW > 0.25 && bounds.h / slideH > 0.3) {
            if (bounds.x / slideW < 0.35) hasLeftHalfImage = true
            else hasRightHalfImage = true
          }
          continue
        }
        if (!bounds) { if (text) nonTitleTextShapes += 1; continue }

        const relW = bounds.w / slideW, relH = bounds.h / slideH, relX = bounds.x / slideW, relY = bounds.y / slideH
        if (relW >= 0.78 && relH >= 0.78 && relX <= 0.12 && relY <= 0.12) continue
        if (!titleFound && relY < 0.22 && relW > 0.45 && relH < 0.22 && text) {
          titleFound = true; titleText = text.replace(/\s+/g, ' ').slice(0, 80); continue
        }
        if (relY >= 0.88 || (relY <= 0.12 && relH <= 0.12) || /^(?:page number|footer|source|kicker|folio|beamer|header rule|takeaway)/i.test(name) || ['ftr', 'sldnum', 'dt'].includes(phType)) continue

        if (preset === 'chevron' || preset === 'homeplate' || preset === 'pentagon') chevronShapes += 1
        else if (preset === 'ellipse' && relW >= 0.12 && relH >= 0.16 && Math.abs(bounds.w - bounds.h) <= Math.max(bounds.w, bounds.h) * 0.45) {
          ellipseCircles.push({ cx: relX + relW / 2, cy: relY + relH / 2, r: (relW + relH) / 4 })
        } else if (preset === 'diamond' && relW <= 0.08 && relH <= 0.12) diamondShapes += 1

        if (text) {
          nonTitleTextShapes += 1
          allBodyTexts.push(text)
          const firstLine = text.split('\n')[0]?.trim() ?? ''
          if (/^[+-]?[$¥€£]?\s*\d[\d.,]*\s*[%％倍xX万亿千百kKmMbBtT+]*$/.test(firstLine)) numericKpiShapes += 1
          if (/[●◕◑◔○]/.test(text)) harveyCells = true
          if (/\b(?:TAM|SAM|SOM)\b/i.test(text)) tamTextHits += 1
          if (/\b(?:CEO|CTO|CFO|COO|CMO|VP|SVP|Director|Founder|Partner)\b|负责人|总监|合伙人|首席|院长|组长/.test(text)) roleBioHits += 1
          if (/^[“"「『][\s\S]{10,}[”"」』]?/.test(text) || /——\s*\S+/.test(text)) quoteSignal = true
        }

        if (!lib.isChartShape?.(shape) && !lib.isTableShape?.(shape)) {
          if (relW >= 0.52 && relH >= 0.065 && relH <= 0.22 && relY >= 0.16 && relY <= 0.86) layerBands.push({ x: relX, y: relY, w: relW, h: relH })
          if (relW >= 0.10 && relW <= 0.68 && relH >= 0.025 && relH <= 0.105 && relY >= 0.20 && relY <= 0.85 && relX >= 0.14) ganttBars.push({ x: relX, y: relY, w: relW, h: relH })
          if (relW > 0.16 && relW < 0.88 && relH > 0.14) {
            cardRects.push({ x: relX, y: relY, w: relW, h: relH, cx: relX + relW / 2, cy: relY + relH / 2 })
            if (relW > 0.18 && relW < 0.65 && relH > 0.18) { largeCardShapes += 1; shapeCenters.push({ x: relX + relW / 2, y: relY + relH / 2 }) }
          }
        }
      } catch { /* ignore shape */ }
    }

    const combinedSignal = `${titleText} ${layoutName} ${allBodyTexts.join(' ')}`.trim()
    const distinctGanttStarts = new Set(ganttBars.map((b) => Math.round(b.x * 20))).size
    const distinctLayerYs = new Set(layerBands.map((b) => Math.round(b.y * 20))).size
    const isFunnelBands = layerBands.length >= 3 && (() => {
      const sorted = [...layerBands].sort((a, b) => a.y - b.y)
      return sorted[0].w > sorted[sorted.length - 1].w * 1.18 && sorted.every((b, idx) => idx === 0 || b.w <= sorted[idx - 1].w * 1.03)
    })()
    const hasTopSummaryBanner = cardRects.some((r) => r.w >= 0.68 && r.h <= 0.26 && r.y <= 0.38)
    const lowerPillars = cardRects.filter((r) => r.w <= 0.42 && r.y >= 0.34)
    if (!harveyCells && harveyDotCoords.length >= 4 && new Set(harveyDotCoords.map((p) => Math.round(p.x * 16))).size >= 2 && new Set(harveyDotCoords.map((p) => Math.round(p.y * 12))).size >= 2) {
      harveyCells = true
    }
    const hasConcentricCircles = ellipseCircles.length >= 2 && ellipseCircles.some((a, ai) =>
      ellipseCircles.some((b, bi) => bi > ai && Math.hypot(a.cx - b.cx, a.cy - b.cy) <= 0.16 && Math.abs(a.r - b.r) >= 0.04))

    if (tableMeta.styleHint) result.tableStyle = tableMeta.styleHint
    const set = (layout, variant) => { result.inferredLayout = layout; if (variant) result.variant = variant }

    if (waterfallBars >= 3 || isWaterfallChart) set('waterfall')
    else if (harveyCells) set('harvey')
    else if (hasChart) set(nonTitleTextShapes >= 1 || largeCardShapes >= 1 ? 'chart-split' : 'chart')
    else if (hasTable) set('table')
    else if (ellipseCircles.length >= 2 && (tamTextHits >= 2 || /市场规模|市场空间|\bTAM\b|\bSAM\b|\bSOM\b/i.test(combinedSignal) || (ellipseCircles.length >= 3 && hasConcentricCircles))) set('tam', 'concentric')
    else if (chevronShapes >= 3) set('process', 'chevron')
    else if (ganttBars.length >= 3 && (distinctGanttStarts >= 2 || diamondShapes >= 1 || /\bQ[1-4]\b|\bW[1-9]\b|甘特|排期|路线图|里程碑|roadmap|gantt/i.test(combinedSignal)) && distinctLayerYs >= 2 && ganttBars.every((b) => b.w < 0.62)) {
      set('gantt', /\bM1\b|1月|月份|month/i.test(combinedSignal) ? 'months' : 'quarters')
    } else if (isFunnelBands) set('process', 'funnel')
    else if (layerBands.length >= 3 && distinctLayerYs >= 3 && (/架构|分层|中台|底座|平台层|应用层|接入层|architecture|layer|platform|stack|infra/i.test(combinedSignal) || layerBands.length >= 4)) set('architecture', 'layered')
    else if (largeCardShapes >= 3 && numericKpiShapes < 2 && (connectorShapes >= 2 || /组织架构|汇报线|治理架构|核心团队|管理团队|org\s*chart|leadership|team/i.test(titleText))) {
      const ys = shapeCenters.map((c) => c.y).sort((a, b) => a - b)
      set('org', (ys.length >= 3 && ys[1] - ys[0] >= 0.14) || (!roleBioHits && connectorShapes >= 2) ? 'tree' : 'team')
    } else if (imageCount >= 2) set('image', 'gallery')
    else if (imageCount === 1) set(hasLeftHalfImage ? 'image-left' : hasRightHalfImage ? 'image-right' : 'image')
    else if (slideIndex === 0 && (layoutType === 'title' || (titleFound && nonTitleTextShapes <= 2 && largeCardShapes <= 1) || (nonTitleTextShapes <= 1 && shapes.length <= 3))) set('cover')
    else if (slideIndex === totalSlides - 1 && totalSlides >= 3 && nonTitleTextShapes <= 1 && /谢谢|感谢|Q\s*&\s*A|Thank|Contact|Next/i.test(titleText)) set('closing')
    else if (slideIndex > 0 && slideIndex <= 2 && /^(?:目录|汇报目录|议程|大纲|章节导航|Agenda|Contents|Table\s+of\s+Contents|Outline)$/i.test(titleText.trim())) set('agenda', largeCardShapes >= 3 ? 'cards' : 'list')
    else if (slideIndex > 0 && (layoutType === 'sechdr' || (nonTitleTextShapes === 0 && shapes.length <= 2))) set('section')
    else if (quoteSignal && largeCardShapes <= 1 && nonTitleTextShapes <= 2) set('quote', 'editorial')
    else if (numericKpiShapes >= 2) set('kpi', 'grid')
    else if (hasTopSummaryBanner && lowerPillars.length >= 2 && lowerPillars.length <= 4) set('cards', 'exec-summary')
    else if (largeCardShapes === 4 && shapeCenters.length === 4) {
      const xs = shapeCenters.map((c) => c.x).sort((a, b) => a - b)
      const ys = shapeCenters.map((c) => c.y).sort((a, b) => a - b)
      const is2x2 = xs[2] - xs[1] > 0.15 && ys[2] - ys[1] > 0.15
      set(is2x2 ? 'matrix' : 'cards', is2x2 ? '2x2' : 'bento')
    } else if (largeCardShapes >= 3) {
      const ySpread = Math.max(...shapeCenters.map((c) => c.y)) - Math.min(...shapeCenters.map((c) => c.y))
      if (ySpread < 0.12) {
        const avgH = cardRects.reduce((s, r) => s + r.h, 0) / Math.max(1, cardRects.length)
        if (horizontalAxisLines >= 1 || /\bQ[1-4]\b|20\d{2}|阶段|里程碑|timeline|phase/i.test(combinedSignal)) set('process', horizontalAxisLines >= 1 ? 'timeline' : 'steps')
        else if (avgH >= 0.36) set('cards', 'pillars')
        else set('process', 'steps')
      } else set('cards', 'bento')
    } else if (largeCardShapes === 2) set('comparison', /问题|痛点|风险|整改|应对|issue|mitigation/i.test(combinedSignal) ? 'issue-action' : 'versus')
    else if (titleFound && nonTitleTextShapes === 0 && titleText.length >= 16) set('statement')
    if (titleText) result.titleSample = titleText
  } catch { /* ignore slide analysis error */ }
  return result
}

// ---------------------------------------------------------------------------
// Logo, Aspect & Slide Background Extraction
// ---------------------------------------------------------------------------

function aspectLabel(w, h) {
  if (!w || !h) return '16:9'
  const r = w / h
  return Math.abs(r - 16 / 9) < 0.04 ? '16:9' : Math.abs(r - 16 / 10) < 0.04 ? '16:10' : Math.abs(r - 4 / 3) < 0.04 ? '4:3' : r.toFixed(2) + ':1'
}

function detectFullBleedShapeBg(lib, pres, shapes, slideW, slideH, themeScheme, colorMap) {
  if (!Array.isArray(shapes) || !slideW || !slideH) return null
  for (const shape of shapes) {
    try {
      if (lib.hasShapeImage(shape)) continue
      const b = lib.getShapeBounds(shape)
      if (!b || b.w < slideW * 0.78 || b.h < slideH * 0.78 || b.x > slideW * 0.12 || b.y > slideH * 0.12) continue
      const fill = resolveShapeFillSafe(lib, pres, shape, themeScheme, colorMap)
      if (fill && /^#[\da-f]{6}$/i.test(fill)) return fill.toUpperCase()
    } catch { /* ignore */ }
  }
  return null
}

function extractCandidateLogo(lib, pres, slides, layouts, slideW, slideH, cache) {
  const pools = []
  const seenMasterKeys = new Set()
  // P1-7: dedupe getSlideMasterShapes by master part path (1x per distinct master instead of 7x)
  for (const layout of layouts.slice(0, 6)) {
    const mKey = cache.masterKeyForLayout(layout)
    if (!seenMasterKeys.has(mKey)) {
      seenMasterKeys.add(mKey)
      pools.push({ source: 'master', shapes: cache.getMasterFlat(layout) })
    }
    pools.push({ source: 'layout', shapes: cache.getLayoutFlat(layout) })
  }
  if (slides[1]) pools.push({ source: 'content-slide', shapes: cache.getSlideFlat(slides[1]) })
  if (slides[0]) pools.push({ source: 'cover-slide', shapes: cache.getSlideFlat(slides[0]) })

  const validCache = new Map()
  let best = null
  for (const pool of pools) {
    const originWeight = pool.source === 'master' ? 45 : pool.source === 'layout' ? 30 : pool.source === 'content-slide' ? 20 : 12
    for (const shape of pool.shapes ?? []) {
      try {
        if (!lib.hasShapeImage(shape)) continue
        const rawFmt = String(lib.getShapeImageFormat(shape) ?? '').toLowerCase()
        const fmt = rawFmt === 'jpg' ? 'jpeg' : rawFmt
        if (fmt !== 'png' && fmt !== 'jpeg') continue
        const bounds = getBoundsSafe(lib, shape)
        if (!bounds || bounds.w <= 0 || bounds.h <= 0) continue

        const nameText = [lib.getShapeName?.(shape), lib.getShapeDescription?.(shape), lib.getShapeAltTitle?.(shape)].filter(Boolean).join(' ')
        const namedLogo = /logo|brand|徽|标|院徽|校徽|台标/i.test(nameText)
        if (bounds.w > slideW * (namedLogo ? 0.45 : 0.28) || bounds.h > slideH * (namedLogo ? 0.35 : 0.20)) continue
        const nearCornerBand = bounds.y <= slideH * 0.24 || (bounds.y + bounds.h) >= slideH * 0.76
        if (!namedLogo && (pool.source === 'cover-slide' || pool.source === 'content-slide') && !nearCornerBand) continue

        const score = (namedLogo ? 100 : 0) + originWeight + (nearCornerBand ? 15 : 0)
        if (best && score <= best.score) continue

        const rawBytes = lib.getShapeImageBytes(shape)
        if (!rawBytes || rawBytes.byteLength < 24 || rawBytes.byteLength > MAX_LOGO_BYTES) continue
        const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes)
        // P1-7: dedupe raster inspection by byte hash before inflateSync
        const digest = `${fmt}:${createHash('sha256').update(buf).digest('hex')}`
        let isValid = validCache.get(digest)
        if (isValid === undefined) {
          const parsed = inspectRasterImageBytes(buf, { maxBytes: MAX_LOGO_BYTES, maxDim: 8000, verifyPngIdat: true, requireJpegEoi: true })
          isValid = Boolean(parsed && parsed.mime === `image/${fmt}`)
          validCache.set(digest, isValid)
        }
        if (!isValid) continue
        best = { score, source: pool.source, dataUri: `data:image/${fmt};base64,${buf.toString('base64')}` }
      } catch { /* ignore */ }
    }
  }
  return best ?? null
}

function resolveAnySlideBg(lib, pres, slide, widthEmu, heightEmu, rawTheme, fallbackColorMap, cache) {
  if (!slide) return null
  const sColorMap = (() => { try { return lib.getEffectiveColorMap(slide) } catch { return fallbackColorMap } })() ?? fallbackColorMap
  let bg = null
  try {
    bg = resolveBackgroundHex(lib.getSlideBackground(slide), pres, slide, rawTheme, sColorMap, lib.getSlideBackgroundGradientFill, () => readSlideXmlFast(lib, pres, slide))
  } catch { /* ignore */ }
  if (!bg) {
    try {
      const sLayout = lib.getSlideLayout(slide)
      if (sLayout) {
        bg = resolveBackgroundHex(
          lib.getSlideLayoutBackground(sLayout), pres, sLayout, rawTheme, sColorMap, lib.getSlideLayoutBackgroundGradientFill,
          () => safeReadPartText(lib, pres, lib.getSlideLayoutPartName?.(sLayout)),
        ) || detectFullBleedShapeBg(lib, pres, cache.getLayoutFlat(sLayout), widthEmu, heightEmu, rawTheme, sColorMap)
      }
    } catch { /* ignore */ }
  }
  return bg || detectFullBleedShapeBg(lib, pres, cache.getSlideFlat(slide), widthEmu, heightEmu, rawTheme, sColorMap)
}

/** 只读解析外部 .pptx 文件或字节流，提取并净化主题色板、中英文字体、母版 Logo、骨架特征与逐页版式分布。 */
export async function absorbPptx(options = {}) {
  abort(options.signal)
  const cwd = resolve(String(options.cwd ?? '.'))
  const extractLogo = options.extractLogo !== false

  let bytes, resolvedPath
  if (options.bytes instanceof Uint8Array) {
    bytes = options.bytes
    if (typeof options.pptxPath === 'string' && options.pptxPath.trim()) resolvedPath = resolve(cwd, options.pptxPath.trim())
  } else {
    if (typeof options.pptxPath !== 'string' || !options.pptxPath.trim()) fail('请提供参考 .pptx 文件路径 pptxPath', 'pptxPath is required')
    resolvedPath = resolve(cwd, options.pptxPath.trim())
    let stat
    try { stat = lstatSync(resolvedPath) } catch { fail('找不到参考 PPTX 文件：' + resolvedPath, 'Reference PPTX file not found: ' + resolvedPath) }
    if (!stat.isFile() || stat.isSymbolicLink()) fail('参考 PPTX 必须是普通文件（不支持目录或符号链接）', 'Reference PPTX must be a regular file')
    if (stat.size < 22 || stat.size > MAX_PPTX_BYTES) fail('参考 PPTX 文件大小需在 64 MiB 以内', 'Reference PPTX must be up to 64 MiB')
    bytes = readFileSync(resolvedPath)
  }
  if (!bytes || bytes.byteLength < 22 || bytes.byteLength > MAX_PPTX_BYTES || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    fail('文件不是有效的 .pptx 压缩包', 'Invalid .pptx archive')
  }

  abort(options.signal)
  let lib
  try { lib = await import('@office-kit/pptx') }
  catch (err) { fail('解析参考 PPTX 需要 @office-kit/pptx@0.21.0。独立技能请在技能目录运行 npm install --ignore-scripts。' + err.message) }
  abort(options.signal)

  let pres
  try { pres = await lib.loadPresentation(bytes) }
  catch (err) { fail('无法解析参考 PPTX 结构：' + err.message, 'Failed to parse PPTX: ' + err.message) }
  abort(options.signal)

  const slides = lib.getSlides(pres)
  const slideCount = slides.length
  const rawSize = lib.getSlideSize(pres)
  const widthEmu = rawSize?.width ?? 12192000, heightEmu = rawSize?.height ?? 6858000
  const slideSize = {
    width: Number((widthEmu / EMU_PER_INCH).toFixed(3)), height: Number((heightEmu / EMU_PER_INCH).toFixed(3)),
    widthEmu, heightEmu, aspect: aspectLabel(widthEmu, heightEmu),
  }

  const rawTheme = lib.getPresentationTheme(pres) ?? {}
  const rawFonts = lib.getPresentationFonts(pres) ?? {}
  const layouts = lib.getSlideLayouts(pres) ?? []
  const sampleSlide = slides[1] ?? slides[0] ?? null
  const colorMap = sampleSlide ? lib.getEffectiveColorMap(sampleSlide) : null
  const cache = createShapeCache(lib, pres)

  let sampleLayout = null
  if (sampleSlide) { try { sampleLayout = lib.getSlideLayout(sampleSlide) } catch { /* ignore */ } }
  const firstLayout = sampleLayout ?? layouts[0] ?? null
  let masterPartName = null
  if (sampleSlide) { try { masterPartName = lib.getSlideMasterPartName?.(sampleSlide) } catch { /* ignore */ } }
  if (!masterPartName) { try { masterPartName = lib.getSlideMasterPartNames?.(pres)?.[0] ?? null } catch { /* ignore */ } }
  const masterXml = safeReadPartText(lib, pres, masterPartName)

  let masterBg = null
  if (firstLayout) {
    try { masterBg = resolveBackgroundHex(lib.getSlideMasterBackground(pres, firstLayout), pres, firstLayout, rawTheme, colorMap, lib.getSlideMasterBackgroundGradientFill, masterXml) } catch { /* ignore */ }
    if (!masterBg) masterBg = detectFullBleedShapeBg(lib, pres, cache.getMasterRaw(firstLayout), widthEmu, heightEmu, rawTheme, colorMap)
  } else if (masterXml) {
    masterBg = resolveBackgroundFromXml(masterXml, rawTheme, colorMap)
  }

  const coverSlideBg = slides[0] ? resolveAnySlideBg(lib, pres, slides[0], widthEmu, heightEmu, rawTheme, colorMap, cache) : null
  let contentSlideBg = sampleSlide ? resolveAnySlideBg(lib, pres, sampleSlide, widthEmu, heightEmu, rawTheme, colorMap, cache) : null
  if (!contentSlideBg && coverSlideBg && slides.length === 1) contentSlideBg = coverSlideBg
  let bodyTextColor = null
  if (sampleSlide) { try { bodyTextColor = lib.resolveDeckBodyTextColor(sampleSlide) } catch { /* ignore */ } }

  // Scan shape fills across master + up to 8 slides for chromatic brand accents
  let shapeAccentCandidate = null, shapeSecondaryCandidate = null
  const rawAccent1 = rawTheme.accent1 ? normalizeHex(rawTheme.accent1, '') : ''
  const accent1IsWeakOrDefault = !rawAccent1 || OFFICE_DEFAULT_ACCENTS.has(rawAccent1) || hexToHsl(rawAccent1).s < 0.14
  {
    const colorCounts = new Map()
    const inspectPool = [...(firstLayout ? cache.getMasterFlat(firstLayout) : []), ...slides.slice(0, 8).flatMap((s) => cache.getSlideFlat(s))]
    const effectiveBg = (contentSlideBg ?? masterBg ?? '#FFFFFF').toUpperCase()
    for (const shape of inspectPool) {
      try {
        const b = getBoundsSafe(lib, shape)
        if (b && b.w >= widthEmu * 0.78 && b.h >= heightEmu * 0.78) continue
        const hex = resolveShapeFillSafe(lib, pres, shape, rawTheme, colorMap)
        if (!hex || !/^#[\da-f]{6}$/i.test(hex)) continue
        const norm = hex.toUpperCase()
        if (norm === '#FFFFFF' || norm === '#000000' || norm === effectiveBg || norm === coverSlideBg) continue
        const hsl = hexToHsl(norm)
        if (hsl.l > 0.90 || hsl.s < 0.10) continue
        colorCounts.set(norm, (colorCounts.get(norm) ?? 0) + 1)
      } catch { /* ignore */ }
    }
    const ranked = [...colorCounts.entries()].sort((a, b) => b[1] - a[1])
    if (accent1IsWeakOrDefault && ranked[0]) shapeAccentCandidate = ranked[0][0]
    const primaryRef = shapeAccentCandidate || rawAccent1
    if (primaryRef && ranked.length > 0) {
      const pH = hexToHsl(primaryRef).h
      const secHit = ranked.find(([hex]) => { const d = Math.abs(hexToHsl(hex).h - pH) % 360; return (d > 180 ? 360 - d : d) >= 26 })
      if (secHit) shapeSecondaryCandidate = secHit[0]
    }
  }

  const extractedPalette = {}
  for (const k of ['dark1', 'light1', 'dark2', 'light2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hyperlink', 'followedHyperlink']) {
    if (typeof rawTheme[k] === 'string' && rawTheme[k]) extractedPalette[k] = normalizeHex(rawTheme[k], rawTheme[k])
  }
  if (masterBg) extractedPalette.masterBg = masterBg
  if (coverSlideBg) extractedPalette.coverSlideBg = coverSlideBg
  if (contentSlideBg) extractedPalette.contentSlideBg = contentSlideBg
  if (bodyTextColor) extractedPalette.bodyTextColor = normalizeHex(bodyTextColor, bodyTextColor)

  const extractedFonts = {}
  for (const k of ['majorLatin', 'majorEastAsian', 'minorLatin', 'minorEastAsian']) {
    if (typeof rawFonts[k] === 'string' && rawFonts[k].trim()) extractedFonts[k] = rawFonts[k].trim()
  }

  const sanitized = sanitizeAbsorbedTheme({
    palette: extractedPalette, fonts: extractedFonts,
    masterBg: masterBg ?? undefined, coverSlideBg: coverSlideBg ?? undefined,
    contentSlideBg: contentSlideBg ?? masterBg ?? undefined, textColor: bodyTextColor ?? undefined,
    ...(shapeAccentCandidate ? { brandPrimary: shapeAccentCandidate } : {}),
    ...(shapeSecondaryCandidate ? { brandSecondary: shapeSecondaryCandidate } : {}),
  })

  const logoMatch = extractLogo ? extractCandidateLogo(lib, pres, slides, layouts, widthEmu, heightEmu, cache) : null
  const logoDataUri = logoMatch?.dataUri ?? null
  if (logoMatch?.source === 'cover-slide' && !sanitized.dark && coverSlideBg && relativeLuminance(coverSlideBg) < 0.25) {
    sanitized.warnings.push('母版 Logo 提取自深色封面页；若为反白透明图标，应用后建议核对浅色正文页右上角可见度。')
  }

  let coreTitle = ''
  try {
    const t = String(lib.getCoreProperties(pres)?.title || '').trim()
    if (t && !/^(?:PowerPoint\s*(?:Presentation|演示文稿)|Microsoft\s+PowerPoint(?:\s+Presentation)?|Presentation\s*\d*|Slide\s*Deck|Untitled(?:\s+Presentation)?|Default\s+Presentation|演示文稿\s*\d*|幻灯片\s*\d*|新建\s*Microsoft\s*PowerPoint\s*演示文稿|WPS\s*演示)$/i.test(t)) {
      coreTitle = t.slice(0, 100)
    }
  } catch { /* ignore */ }

  const sanitizedBrand = { ...sanitized.sanitizedBrand, ...(coreTitle ? { name: coreTitle } : {}), ...(logoDataUri ? { logo: logoDataUri } : {}) }
  const isDefaultFont = (f) =>
    /^(?:SimSun|NSimSun|宋体|新宋体|FangSong|仿宋|Impact|Comic Sans MS|Songti SC|PingFang SC|Hiragino Sans GB|STSong|STHeiti|STFangsong|STKaiti|Arial Unicode MS|Apple SD Gothic Neo|Pretendard|Menlo|SF Pro(?: Display| Text)?|Helvetica Neue|Playfair Display)$/i.test(f) ||
    (/^(?:Calibri|Calibri Light|Aptos|Aptos Display)$/i.test(f) && !extractedFonts.majorEastAsian && !extractedFonts.minorEastAsian)
  if (sanitizedBrand.fontFamily && isDefaultFont(sanitizedBrand.fontFamily)) delete sanitizedBrand.fontFamily
  if (sanitizedBrand.headingFont && isDefaultFont(sanitizedBrand.headingFont)) delete sanitizedBrand.headingFont

  const layoutTypes = {}
  for (const layout of layouts) {
    try { const t = lib.getSlideLayoutType(layout) || lib.getSlideLayoutName(layout) || 'custom'; layoutTypes[t] = (layoutTypes[t] ?? 0) + 1 } catch { /* ignore */ }
  }
  let chartCount = 0, tableCount = 0, mediaPartCount = 0
  try { chartCount = lib.getAllCharts(pres).length } catch { /* ignore */ }
  try { tableCount = lib.getAllTables(pres).length } catch { /* ignore */ }
  try { mediaPartCount = lib.getMediaParts(pres).length } catch { /* ignore */ }
  const layoutSummary = { layoutCount: layouts.length, slideCount, chartCount, tableCount, mediaPartCount, hasLogo: Boolean(logoDataUri), layoutTypes }

  const rawSkeleton = extractSkeletonFromShapes(
    lib, cache.getMasterRaw(firstLayout), cache.getMasterFlat(firstLayout), cache.getLayoutFlat(firstLayout),
    sampleSlide ? cache.getSlideFlat(sampleSlide) : [], widthEmu, heightEmu,
  )
  const recommendedChrome = inferChromeStyle(rawSkeleton, extractedPalette, extractedFonts, sanitized.dark, sanitized.recommendedTheme)
  const extractedSkeleton = { cornerStyle: rawSkeleton.cornerStyle, hasTopBanner: rawSkeleton.hasTopBanner, hasSideSpine: rawSkeleton.hasSideSpine, masterShapeCount: rawSkeleton.masterShapeCount }
  const slideSkeleton = slides.slice(0, 60).map((slide, idx) => analyzeSlideLayout(lib, pres, slide, idx, slides.length, widthEmu, heightEmu, cache))

  const archetypeCounts = {}
  let diagramSlideCount = 0, detectedTableStyle = null
  for (const entry of slideSkeleton) {
    const key = entry.variant ? `${entry.inferredLayout}:${entry.variant}` : entry.inferredLayout
    archetypeCounts[key] = (archetypeCounts[key] ?? 0) + 1
    if (DIAGRAM_LAYOUTS.has(entry.inferredLayout)) diagramSlideCount += 1
    if (!detectedTableStyle && entry.tableStyle) detectedTableStyle = entry.tableStyle
  }
  const recommendedTableStyle = detectedTableStyle || (recommendedChrome === 'academic-minimal' ? 'booktabs' : 'consulting')
  const narrativeProfile = {
    rhythmSummary: slideSkeleton.slice(0, 10).map((s) => `P${s.slideNumber}:${s.inferredLayout}${s.variant ? `[${s.variant}]` : ''}`).join(' → '),
    archetypeCounts, diagramRatio: slideCount > 0 ? Number((diagramSlideCount / slideCount).toFixed(2)) : 0,
    hasInvertedCover: sanitized.sanitizedTokens.coverMode === 'inverted-accent', recommendedTableStyle,
  }

  // Aesthetic DNA -> reusable StyleRecipe
  const canvasArea = Math.max(1, widthEmu * heightEmu)
  const wsSamples = [], bodyPts = []
  let filledBoxCount = 0, totalContentShapes = 0, maxTitlePt = 0
  for (const s of slides.slice(1, 9)) {
    try {
      let covered = 0
      for (const sh of cache.getSlideFlat(s)) {
        const b = getBoundsSafe(lib, sh)
        if (!b || b.w <= 0 || b.h <= 0 || (b.w >= widthEmu * 0.88 && b.h >= heightEmu * 0.88)) continue
        totalContentShapes += 1
        covered += Math.min(canvasArea * 0.45, b.w * b.h)
        if (resolveShapeFillSafe(lib, pres, sh, rawTheme, colorMap)) filledBoxCount += 1
        const xml = typeof sh?.xml === 'string' ? sh.xml : ''
        for (const m of xml.matchAll(/\bsz="(\d{3,4})"/g)) {
          const pt = Number(m[1]) / 100
          if (pt >= 22 && pt <= 72) maxTitlePt = Math.max(maxTitlePt, pt)
          else if (pt >= 10 && pt <= 20) bodyPts.push(pt)
        }
      }
      wsSamples.push(Math.max(0.18, Math.min(0.82, 1 - Math.min(0.82, covered / canvasArea))))
    } catch { /* ignore */ }
  }
  const whitespaceRatio = wsSamples.length > 0 ? Number((wsSamples.reduce((a, b) => a + b, 0) / wsSamples.length).toFixed(2)) : 0.48
  const density = whitespaceRatio >= 0.54 ? 'airy' : whitespaceRatio < 0.34 ? 'compact' : 'balanced'
  const filledRatio = totalContentShapes > 0 ? filledBoxCount / totalContentShapes : 0.4
  const inferredCardMaterial = sanitized.dark && rawSkeleton.cornerStyle !== 'sharp' ? 'glass'
    : recommendedChrome === 'editorial-folio' ? 'editorial-rule'
      : (filledRatio < 0.28 || whitespaceRatio >= 0.58) ? 'frameless' : 'solid'
  const medianBodyPt = bodyPts.length > 0 ? bodyPts.sort((a, b) => a - b)[Math.floor(bodyPts.length / 2)] : 15
  const typeScaleRatio = maxTitlePt > 0 ? Number(Math.max(1.4, Math.min(3.0, maxTitlePt / Math.max(11, medianBodyPt))).toFixed(2)) : (recommendedChrome === 'keynote-spatial' ? 2.2 : 1.8)
  const coverVariant = sanitized.dark ? 'keynote-glow' : recommendedChrome === 'editorial-folio' ? 'editorial-grid' : sanitized.sanitizedTokens.coverMode === 'inverted-accent' ? 'inverted' : 'architectural'
  const sectionCount = slideSkeleton.filter((s) => s.inferredLayout === 'section').length
  let transitions = 0
  for (let i = 1; i < slideSkeleton.length; i += 1) if (slideSkeleton[i].inferredLayout !== slideSkeleton[i - 1].inferredLayout) transitions += 1
  const rhythmScore = slideSkeleton.length > 1 ? Math.round((transitions / (slideSkeleton.length - 1)) * 100) : 85
  const baseId = String(options.saveTasteAs || coreTitle || (resolvedPath ? basename(resolvedPath, '.pptx') : 'absorbed-deck'))
    .toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'absorbed-taste'

  const styleRecipe = sanitizeCustomTasteRecipe({
    id: baseId, name: options.tasteName || coreTitle || (resolvedPath ? basename(resolvedPath, '.pptx') : '吸收的标杆品味'),
    enName: options.tasteName || coreTitle || baseId, school: recommendedChrome,
    description: `提取自标杆 PPTX（${slideCount} 页）：${recommendedChrome} 骨架 · ${inferredCardMaterial} 材质 · 留白率 ${Math.round(whitespaceRatio * 100)}%`,
    enDescription: `Absorbed benchmark (${slideCount} slides): ${recommendedChrome} chrome, ${inferredCardMaterial} cards, ${Math.round(whitespaceRatio * 100)}% whitespace`,
    theme: sanitized.recommendedTheme, chromeStyle: recommendedChrome, tableStyle: recommendedTableStyle, cardMaterial: inferredCardMaterial,
    coverVariant, sectionVariant: sectionCount >= 2 ? 'agenda' : 'default', kpiVariant: whitespaceRatio >= 0.46 ? 'spotlight' : 'grid',
    cardsVariant: inferredCardMaterial === 'frameless' ? 'frameless' : (sanitized.dark ? 'bento-hero' : 'pillars'),
    iconMode: recommendedChrome === 'keynote-spatial' || recommendedChrome === 'saas-bento' ? 'auto' : 'explicit',
    iconBadgeStyle: inferredCardMaterial === 'frameless' ? 'bare' : (inferredCardMaterial === 'glass' ? 'ring' : 'soft'),
    chartSpotlight: true, chartGrowthCallout: chartCount > 0, density, typeScaleRatio, whitespaceRatio, rhythmScore, brand: sanitizedBrand,
    swatches: [sanitized.sanitizedTokens.canvas, sanitized.sanitizedTokens.accentPrimary, sanitized.sanitizedTokens.accentSecondary, sanitized.sanitizedTokens.inkPrimary],
    ...(resolvedPath ? { sourceFile: basename(resolvedPath) } : {}),
  })

  const savedTastePath = typeof options.saveTasteAs === 'string' && options.saveTasteAs.trim() ? saveWorkspaceTasteRecipe(styleRecipe, cwd).path : undefined
  let extractedTemplateMaster = null, extractedTemplateMasterAssets = null
  const combinedWarnings = [...sanitized.warnings]
  if (options.extractMaster === true) {
    const tmOut = extractTemplateMasterFromPresentation(lib, pres, {
      templateMasterMode: options.templateMasterMode,
      sourceFile: resolvedPath ? basename(resolvedPath) : (options.sourceFile || 'corporate-template.pptx'),
    })
    extractedTemplateMaster = tmOut.templateMaster
    extractedTemplateMasterAssets = tmOut.templateMasterAssets
    if (Array.isArray(tmOut.warnings) && tmOut.warnings.length > 0) combinedWarnings.push(...tmOut.warnings)
  }

  const baseResult = {
    ok: true, ...(resolvedPath ? { pptxPath: resolvedPath, sourceFile: basename(resolvedPath) } : {}),
    slideCount, slideSize, extractedPalette, extractedFonts, sanitizedBrand,
    sanitizedTokens: sanitized.sanitizedTokens, recommendedTheme: sanitized.recommendedTheme,
    recommendedChrome, recommendedTableStyle, narrativeProfile, styleRecipe,
    ...(savedTastePath ? { savedTastePath } : {}), dark: sanitized.dark, warnings: combinedWarnings,
    layoutSummary, extractedSkeleton,
    slideSkeleton: slideSkeleton.map((e) => (e.titleSample && /\(hidden\)|模板说明|使用说明|template\s+instructions/i.test(e.titleSample) ? { ...e, hidden: true } : e)),
    ...(extractedTemplateMaster ? { templateMaster: extractedTemplateMaster } : {}),
    ...(extractedTemplateMasterAssets && Object.keys(extractedTemplateMasterAssets).length > 0 ? { templateMasterAssets: extractedTemplateMasterAssets } : {}),
  }

  let savedExemplarPath, exemplar, savedBrandKitPath, brandKit
  if (typeof options.saveExemplarAs === 'string' && options.saveExemplarAs.trim()) {
    const savedEx = saveWorkspaceExemplar(cwd, extractExemplarFromAbsorbed(baseResult, { id: options.saveExemplarAs.trim(), name: options.tasteName || options.exemplarName }))
    savedExemplarPath = savedEx.path; exemplar = savedEx.exemplar
  }
  if (options.saveBrandKit === true || (options.saveBrandKit && typeof options.saveBrandKit === 'object')) {
    const bk = typeof options.saveBrandKit === 'object' ? options.saveBrandKit : {}
    const savedBk = saveWorkspaceBrandKit(cwd, buildBrandKitFromAbsorbed(baseResult, {
      name: options.brandKitName || bk.name || options.tasteName, enforce: bk.enforce !== false,
      watermark: options.watermark || bk.watermark, footer: options.footer || bk.footer,
      forbiddenTerms: Array.isArray(options.forbiddenTerms) ? options.forbiddenTerms : bk.forbiddenTerms,
      preferredSources: Array.isArray(options.preferredSources) ? options.preferredSources : bk.preferredSources,
      blockedDomains: Array.isArray(options.blockedDomains) ? options.blockedDomains : bk.blockedDomains,
      mandatoryClosing: options.mandatoryClosing || bk.mandatoryClosing,
    }))
    savedBrandKitPath = savedBk.path; brandKit = savedBk.brandKit
  }

  return { ...baseResult, ...(savedExemplarPath ? { savedExemplarPath, exemplar } : {}), ...(savedBrandKitPath ? { savedBrandKitPath, brandKit } : {}) }
}
