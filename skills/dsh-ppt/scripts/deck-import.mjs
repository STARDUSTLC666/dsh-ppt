/**
 * deck-import.mjs —— 外部 .pptx 全量内容提取与版式映射器（100% @office-kit/pptx + Node 内置模块，零外部依赖）。
 *
 * 提取每页标题/副标题/要点（保留粗体引导词）、表格、原生图表、嵌入位图与演讲者备注，
 * 并映射为最契合的 dsh-ppt 原生版式原型。
 */

import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { stripInlineMarkdown } from './deck-chrome.mjs'
import {
  fail, abort, decodeXmlEntities, safePartName, resolvePartRelativePath, relsPathForPart,
  safeReadPartText, parseRelationshipsMap, getBoundsSafe, flattenShapes, inspectRasterImageBytes,
} from './deck-utils.mjs'

const MAX_PPTX_BYTES = 64 * 1024 * 1024
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const SUPPORTED_CHART_KINDS = new Set([
  'column', 'bar', 'line', 'area', 'pie', 'doughnut',
  'stacked-column', 'stacked-bar', 'percent-column', 'percent-bar',
  'radar', 'scatter', 'waterfall', 'combo',
])
const KPI_NUM_RE = /(?:[$¥€£]|\b\d+(?:[.,]\d+)?\s*(?:[%％倍xX万亿千百kKmMbBtT]+|亿元|亿美元|万元|美元|元|家|个|人|次|天|小时|ms|pp|bps)?)/
const PURE_METRIC_RE = /^[-+~≈<>]?\s*(?:[$¥€£]\s*)?\d[\d,.\s]*(?:[%％倍xX万亿千百kKmMbBtT]+|亿元|亿美元|万元|美元|元|家|个|人|次|天|小时|ms|s|pp|bps)?$/i
const RASTER_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp'])

/** Sanitize imported table rows so they never crash paginateTable (>8 cols or >60-char cells). */
export function sanitizeImportedTable(rows, { maxCols = 8, maxCellChars = 60 } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return { rows: [], overflowNotes: [], truncatedCells: 0, droppedCols: 0 }
  const rawMaxCols = Math.max(1, ...rows.map((r) => (Array.isArray(r) ? r.length : 1)))
  const keepCols = Math.max(1, Math.min(maxCols, rawMaxCols))
  const droppedCols = Math.max(0, rawMaxCols - keepCols)
  const overflowNotes = []
  let truncatedCells = 0

  const truncateCell = (raw) => {
    const str = String(raw ?? '').replace(/\s+/g, ' ').trim()
    const plain = stripInlineMarkdown(str)
    const chars = [...plain]
    if (chars.length <= maxCellChars) return str
    truncatedCells += 1
    if (overflowNotes.length < 12) overflowNotes.push(plain)
    return chars.slice(0, Math.max(1, maxCellChars - 1)).join('').trimEnd() + '…'
  }

  if (droppedCols > 0) {
    const hdr = Array.isArray(rows[0]) ? rows[0] : [rows[0]]
    const dropped = hdr.slice(keepCols).map((c, i) => String(c ?? '').trim() || `Col ${keepCols + i + 1}`)
    overflowNotes.push(`Omitted extra table columns (${droppedCols}): ${dropped.join(', ')}`)
  }
  const sanitized = rows.map((row) => {
    const arr = Array.isArray(row) ? row : [row]
    return Array.from({ length: keepCols }, (_, c) => truncateCell(arr[c] ?? ''))
  })
  return { rows: sanitized, overflowNotes, truncatedCells, droppedCols }
}

const extractXmlTextTokens = (xml) => {
  let out = ''
  for (const m of String(xml ?? '').matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)) out += decodeXmlEntities(m[1])
  return out
}

function formatRunsToMarkdown(runs) {
  if (!runs.length) return { plain: '', markdown: '', maxSizePt: 0, hasBoldLead: false }
  const merged = []
  let maxSizePt = 0
  for (const r of runs) {
    if (r.sizePt && r.sizePt > maxSizePt) maxSizePt = r.sizePt
    if (!r.text) continue
    const last = merged[merged.length - 1]
    if (last && last.bold === Boolean(r.bold)) last.text += r.text
    else merged.push({ text: r.text, bold: Boolean(r.bold) })
  }
  const plain = merged.map((r) => r.text).join('').replace(/\s+/g, ' ').trim()
  if (!plain) return { plain: '', markdown: '', maxSizePt, hasBoldLead: false }
  if (!merged.some((r) => r.bold && r.text.trim()) || !merged.some((r) => !r.bold && r.text.trim())) {
    return { plain, markdown: plain, maxSizePt, hasBoldLead: false }
  }
  let md = ''
  let hasBoldLead = false
  merged.forEach((seg, idx) => {
    if (!seg.bold) { md += seg.text; return }
    const [, pre = '', core = '', post = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(seg.text) || []
    if (!core) { md += seg.text; return }
    if (idx === 0) hasBoldLead = true
    md += `${pre}**${core}**${post}`
  })
  return { plain, markdown: md.replace(/\*\*\s*\*\*/g, '').replace(/[ \t]+/g, ' ').trim(), maxSizePt, hasBoldLead }
}

function extractParagraphsFromTxBody(txBodyXml) {
  if (!txBodyXml || !txBodyXml.includes('<a:p')) return []
  const paragraphs = []
  for (const pm of txBodyXml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
    const pInner = pm[1]
    const runs = []
    let pDefaultBold = false, pDefaultSize = 0, pLevel = 0
    const pPrM = /<a:pPr\b([^>]*?)(?:\/>|>([\s\S]*?)<\/a:pPr>)/.exec(pInner)
    if (pPrM) {
      const lvlM = /\blvl=["'](\d+)["']/.exec(pPrM[1] || '')
      if (lvlM) pLevel = Math.max(0, Math.min(3, Number(lvlM[1]) || 0))
      const defRPr = pPrM[2] ? /<a:defRPr\b([^>]*)>/.exec(pPrM[2]) : null
      if (defRPr) {
        if (/\bb=["']?(?:1|true)["']?/i.test(defRPr[1])) pDefaultBold = true
        const szM = /\bsz=["'](\d+)["']/.exec(defRPr[1])
        if (szM) pDefaultSize = Number(szM[1]) / 100
      }
    }
    for (const tm of pInner.matchAll(/<a:r\b[^>]*>([\s\S]*?)<\/a:r>|<a:fld\b([^>]*)>([\s\S]*?)<\/a:fld>|<a:br\b[^>]*\/?>/g)) {
      if (tm[0].startsWith('<a:br')) { runs.push({ text: ' ', bold: false, sizePt: pDefaultSize }); continue }
      if (tm[0].startsWith('<a:fld')) {
        if (/\btype=["']slidenum["']/i.test(tm[2] || '')) continue
        const text = extractXmlTextTokens(tm[3])
        if (text) runs.push({ text, bold: pDefaultBold, sizePt: pDefaultSize })
        continue
      }
      const rInner = tm[1] || ''
      const rPr = /<a:rPr\b([^>]*?)(?:\/>|>)/.exec(rInner)?.[1] || ''
      const isBold = /\bb=["']?(?:1|true)["']?/i.test(rPr) ? true : /\bb=["']?(?:0|false)["']?/i.test(rPr) ? false : pDefaultBold
      const szM = /\bsz=["'](\d+)["']/.exec(rPr)
      const text = extractXmlTextTokens(rInner)
      if (text) runs.push({ text, bold: isBold, sizePt: szM ? Number(szM[1]) / 100 : pDefaultSize })
    }
    const formatted = formatRunsToMarkdown(runs)
    if (formatted.plain) paragraphs.push({ ...formatted, level: pLevel })
  }
  return paragraphs
}

function extractParagraphsFromShape(lib, shape) {
  // P1-7: fast-path check getShapeText / getShapeParagraphCount before DOM-serializing getShapeXmlString
  let rawText
  try { rawText = lib.getShapeText?.(shape) } catch { rawText = undefined }
  if (typeof rawText === 'string' && !rawText.trim()) return []
  try { if (lib.getShapeParagraphCount?.(shape) === 0) return [] } catch { /* ignore */ }

  try {
    const xml = lib.getShapeXmlString?.(shape)
    if (xml) {
      const txBody = /<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>|<a:txBody\b[^>]*>([\s\S]*?)<\/a:txBody>/.exec(xml)
      const inner = txBody?.[1] || txBody?.[2] || ''
      if (inner) {
        const paras = extractParagraphsFromTxBody(inner)
        if (paras.length > 0) return paras
      }
    }
  } catch { /* fallback to run API */ }

  const out = []
  try {
    const pCount = lib.getShapeParagraphCount?.(shape) ?? 0
    for (let p = 0; p < pCount; p += 1) {
      const rCount = lib.getShapeRunCount?.(shape, p) ?? 0
      const runs = []
      let pLevel = 0
      try { pLevel = Math.max(0, Math.min(3, Number(lib.getParagraphLevel?.(shape, p) || 0))) } catch { pLevel = 0 }
      for (let r = 0; r < rCount; r += 1) {
        const text = lib.getShapeRunText?.(shape, p, r) ?? ''
        const fmt = lib.getShapeRunFormat?.(shape, p, r) ?? {}
        runs.push({ text, bold: Boolean(fmt.bold), sizePt: Number(fmt.size || 0) })
      }
      const formatted = formatRunsToMarkdown(runs)
      if (formatted.plain) out.push({ ...formatted, level: pLevel })
    }
  } catch { /* ignore */ }
  if (out.length === 0 && typeof rawText === 'string' && rawText.trim()) {
    for (const line of rawText.trim().split(/\r?\n/)) {
      const t = line.trim()
      if (t) out.push({ plain: t, markdown: t, maxSizePt: 0, hasBoldLead: false, level: 0 })
    }
  }
  return out
}

function getBoundsNorm(lib, shape, slideW, slideH) {
  const b = getBoundsSafe(lib, shape)
  if (!b || !Number.isFinite(b.w) || !Number.isFinite(b.h)) return { x: 0, y: 0, w: 0, h: 0 }
  return { x: (b.x ?? 0) / slideW, y: (b.y ?? 0) / slideH, w: (b.w ?? 0) / slideW, h: (b.h ?? 0) / slideH }
}

// ---------------------------------------------------------------------------
// Notes, Tables, Charts & Images Extraction
// ---------------------------------------------------------------------------

function extractSlideNotes(lib, pres, slide, slidePartName, slideRels, slideNumber = 0) {
  for (const rel of slideRels.values()) {
    if (!/\/notesSlide$/i.test(rel.type)) continue
    const notesXml = safeReadPartText(lib, pres, resolvePartRelativePath(slidePartName, rel.target))
    if (!notesXml) continue
    const lines = []
    for (const sm of notesXml.matchAll(/<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g)) {
      const ph = /<p:ph\b([^>]*)\/?>/.exec(sm[1])
      const phType = ph ? (/\btype=["']([^"']+)["']/.exec(ph[1])?.[1] || '') : ''
      if (['sldImg', 'sldNum', 'hdr', 'ftr', 'dt'].includes(phType)) continue
      const txBody = /<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/.exec(sm[1])?.[1] || ''
      for (const p of extractParagraphsFromTxBody(txBody)) if (p.plain) lines.push(p.plain)
    }
    if (lines.length > 1 && slideNumber > 0 && lines[lines.length - 1].trim() === String(slideNumber)) lines.pop()
    const cleaned = lines.join('\n').trim()
    if (cleaned) return cleaned
  }
  try {
    const fb = String(lib.getSlideNotes?.(slide) ?? '').trim()
    if (!fb) return ''
    return fb.split(/\r?\n/).map((l) => l.trim()).filter((l, i, a) => l && !(i === a.length - 1 && /^\d{1,3}$/.test(l))).join('\n').trim()
  } catch { return '' }
}

function extractTablesFromXml(slideXml) {
  if (!slideXml || !slideXml.includes('<a:tbl')) return []
  const tables = []
  for (const tm of slideXml.matchAll(/<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/g)) {
    const rows = []
    for (const tr of tm[1].matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)) {
      const row = []
      for (const tc of tr[1].matchAll(/<a:tc\b([^>]*)(?:\/>|>([\s\S]*?)<\/a:tc>)/g)) {
        const attrs = tc[1] || ''
        if (/\bhMerge=["'](?:1|true)["']/i.test(attrs)) continue
        const txBody = /<a:txBody\b[^>]*>([\s\S]*?)<\/a:txBody>/.exec(tc[2] || '')?.[1] || ''
        row.push(extractParagraphsFromTxBody(txBody).map((p) => p.plain).join(' ').trim())
        const span = Number(/\bgridSpan=["'](\d+)["']/.exec(attrs)?.[1] || 1)
        for (let k = 1; k < span; k += 1) row.push('')
      }
      if (row.length > 0) rows.push(row)
    }
    if (rows.length > 0) {
      const maxCols = Math.max(...rows.map((r) => r.length))
      const rect = rows.map((r) => (r.length < maxCols ? [...r, ...Array(maxCols - r.length).fill('')] : r))
      if (rect.length >= 2 && maxCols >= 1) tables.push(rect)
    }
  }
  return tables
}

function extractSlideTablesNormalized(lib, slide, slideXml) {
  const out = []
  try {
    for (const tbl of lib.getSlideTables?.(slide) ?? []) {
      const sz = lib.getTableSize?.(tbl) || lib.getTableDimensions?.(tbl)
      const rCnt = sz?.rows || 0, cCnt = sz?.cols || 0
      if (rCnt > 0 && cCnt > 0) {
        const rows = Array.from({ length: rCnt }, (_, r) => Array.from({ length: cCnt }, (_, c) => {
          try { const cell = lib.getTableCell?.(tbl, r, c); return cell ? String(lib.getTableCellText?.(cell) ?? '').replace(/\s+/g, ' ').trim() : '' }
          catch { return '' }
        }))
        if (rows.length >= 2) out.push(rows)
      }
    }
  } catch { /* fallback to XML */ }
  return out.length > 0 ? out : extractTablesFromXml(slideXml)
}

function extractPointCache(blockXml, asNumber = false) {
  if (!blockXml) return []
  const pts = []
  for (const m of blockXml.matchAll(/<c:pt\b[^>]*\bidx=["'](\d+)["'][^>]*>[\s\S]*?<c:v>([\s\S]*?)<\/c:v>[\s\S]*?<\/c:pt>/g)) {
    pts.push({ idx: Number(m[1]), raw: decodeXmlEntities(m[2]).trim() })
  }
  if (pts.length === 0) {
    const vals = [...blockXml.matchAll(/<c:v>([\s\S]*?)<\/c:v>/g)].map((vm) => decodeXmlEntities(vm[1]).trim())
    return asNumber ? vals.map((raw) => (Number.isFinite(Number(raw)) ? Number(raw) : 0)) : vals
  }
  pts.sort((a, b) => a.idx - b.idx)
  const arr = Array(pts[pts.length - 1].idx + 1).fill(asNumber ? 0 : '')
  for (const p of pts) {
    if (asNumber) { const n = Number(p.raw.replace(/,/g, '')); arr[p.idx] = Number.isFinite(n) ? n : 0 }
    else arr[p.idx] = p.raw
  }
  return arr
}

function resolvePlotTagKind(tag, inner) {
  if (tag === 'barChart' || tag === 'bar3DChart') {
    const horiz = (/<c:barDir\b[^>]*\bval=["']([^"']+)["']/.exec(inner)?.[1] || 'col') === 'bar'
    const grp = /<c:grouping\b[^>]*\bval=["']([^"']+)["']/.exec(inner)?.[1] || 'clustered'
    if (grp === 'percentStacked') return horiz ? 'percent-bar' : 'percent-column'
    if (grp === 'stacked') return horiz ? 'stacked-bar' : 'stacked-column'
    return horiz ? 'bar' : 'column'
  }
  if (tag === 'lineChart' || tag === 'line3DChart') return 'line'
  if (tag === 'areaChart' || tag === 'area3DChart') return 'area'
  if (tag === 'doughnutChart') return 'doughnut'
  if (tag === 'pieChart' || tag === 'pie3DChart') return 'pie'
  return tag === 'radarChart' ? 'radar' : tag === 'scatterChart' ? 'scatter' : 'column'
}

function parseChartXml(chartXml) {
  if (!chartXml || !/<c:chartSpace\b/.test(chartXml)) return null
  const caption = extractXmlTextTokens(/<c:title\b[^>]*>([\s\S]*?)<\/c:title>/.exec(chartXml)?.[1]).replace(/\s+/g, ' ').trim()
  const plotAreaXml = /<c:plotArea\b[^>]*>([\s\S]*?)<\/c:plotArea>/.exec(chartXml)?.[1] || chartXml
  const plotBlocks = []
  for (const pm of plotAreaXml.matchAll(/<c:(barChart|bar3DChart|lineChart|line3DChart|areaChart|area3DChart|pieChart|pie3DChart|doughnutChart|radarChart|scatterChart)\b[^>]*>([\s\S]*?)<\/c:\1>/g)) {
    const axIds = [...pm[2].matchAll(/<c:axId\b[^>]*\bval=["']([^"']+)["']/g)].map((m) => m[1])
    plotBlocks.push({ tag: pm[1], kind: resolvePlotTagKind(pm[1], pm[2]), inner: pm[2], axIds })
  }
  if (plotBlocks.length === 0) plotBlocks.push({ tag: 'unknown', kind: 'column', inner: chartXml, axIds: [] })
  const isCombo = plotBlocks.length >= 2 && new Set(plotBlocks.map((b) => b.kind)).size >= 2
  const primaryAxIds = new Set(plotBlocks[0].axIds)
  let kind = isCombo ? 'combo' : plotBlocks[0].kind
  let categories = []
  const series = []
  let serIndex = 0

  for (let bIdx = 0; bIdx < plotBlocks.length; bIdx += 1) {
    const blk = plotBlocks[bIdx]
    const subKind = ['column', 'bar', 'line', 'area'].includes(blk.kind) ? blk.kind : blk.kind.includes('bar') ? 'bar' : 'column'
    const hasSecondary = bIdx > 0 && ((blk.axIds.length > 0 && blk.axIds.some((id) => !primaryAxIds.has(id))) || (subKind === 'line' && plotBlocks[0].kind !== 'line'))
    for (const sm of blk.inner.matchAll(/<c:ser\b[^>]*>([\s\S]*?)<\/c:ser>/g)) {
      if (series.length >= 6) break
      serIndex += 1
      const sXml = sm[1]
      const txBlock = /<c:tx\b[^>]*>([\s\S]*?)<\/c:tx>/.exec(sXml)?.[1] || ''
      const name = decodeXmlEntities(/<c:v>([\s\S]*?)<\/c:v>/.exec(txBlock)?.[1] || '').trim() || `Series ${serIndex}`
      const catBlock = /<c:(?:cat|xVal)\b[^>]*>([\s\S]*?)<\/c:(?:cat|xVal)>/.exec(sXml)?.[1] || ''
      if (categories.length === 0 && catBlock) categories = extractPointCache(catBlock, false).map((v, i) => String(v || i + 1))
      const valBlock = /<c:(?:val|yVal)\b[^>]*>([\s\S]*?)<\/c:(?:val|yVal)>/.exec(sXml)?.[1] || ''
      const values = extractPointCache(valBlock, true)
      if (values.length > 0) {
        series.push({ name, values, ...(isCombo ? { chartKind: subKind, ...(hasSecondary ? { secondaryAxis: true } : {}) } : {}) })
      }
    }
  }
  if (series.length === 0) return null
  if (isCombo && series.length < 2) kind = plotBlocks[0].kind
  const maxLen = Math.max(categories.length, ...series.map((s) => s.values.length))
  if (maxLen === 0) return null
  while (categories.length < maxLen) categories.push(String(categories.length + 1))
  return {
    kind: SUPPORTED_CHART_KINDS.has(kind) ? kind : 'column',
    categories,
    series: series.map((s, idx) => ({
      name: s.name,
      values: categories.map((_, ci) => (Number.isFinite(s.values[ci]) ? s.values[ci] : 0)),
      ...(kind === 'combo' && s.chartKind ? { chartKind: s.chartKind } : {}),
      ...(kind === 'combo' && s.secondaryAxis && idx > 0 ? { secondaryAxis: true } : {}),
    })),
    ...(caption ? { caption } : {}),
  }
}

function extractSlideChartsNormalized(lib, pres, slide, slidePartName, slideRels, slideW, slideH) {
  const out = []
  for (const rel of slideRels.values()) {
    if (!/\/chart$/i.test(rel.type)) continue
    const parsed = parseChartXml(safeReadPartText(lib, pres, resolvePartRelativePath(slidePartName, rel.target)))
    if (parsed) out.push({ chart: parsed, bounds: null })
  }
  try {
    (lib.getSlideCharts?.(slide) ?? []).forEach((entry, idx) => {
      const bounds = entry.shape ? getBoundsNorm(lib, entry.shape, slideW, slideH) : null
      if (out[idx]) { out[idx].bounds = bounds; return }
      if (entry.spec && Array.isArray(entry.spec.series) && entry.spec.series.length > 0) {
        const rawKind = String(entry.spec.kind || 'column')
        const cats = Array.isArray(entry.spec.categories) && entry.spec.categories.length > 0
          ? entry.spec.categories.map(String)
          : entry.spec.series[0].values.map((_, i) => String(i + 1))
        out.push({
          chart: {
            kind: SUPPORTED_CHART_KINDS.has(rawKind) ? rawKind : 'column',
            categories: cats,
            series: entry.spec.series.map((s, si) => ({
              name: String(s.name || `Series ${si + 1}`),
              values: cats.map((_, ci) => { const v = Number(s.values?.[ci]); return Number.isFinite(v) ? v : 0 }),
            })),
            ...(entry.spec.title ? { caption: String(entry.spec.title) } : {}),
          },
          bounds,
        })
      }
    })
  } catch { /* ignore */ }
  return out
}

function extractSlideImages(lib, pres, slideShapes, slideIndex, slidePartName, slideRels, slideW, slideH, assetOutDir, extractedAssets, ctx) {
  const seenHashes = new Set()
  const items = []

  // P1-7: hash & dedupe BEFORE inflateSync inside inspectRasterImageBytes
  const pushRawImage = (rawBytes, bounds, alt) => {
    if (!rawBytes || rawBytes.byteLength < 24 || rawBytes.byteLength > MAX_IMAGE_BYTES) return
    const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes)
    const digest = createHash('sha256').update(buf).digest('hex')
    if (seenHashes.has(digest)) return
    let info
    if (ctx.imageInfoCache.has(digest)) {
      info = ctx.imageInfoCache.get(digest)
    } else {
      const parsed = inspectRasterImageBytes(buf, { maxBytes: MAX_IMAGE_BYTES, verifyPngIdat: true, requireJpegEoi: true })
      info = parsed && RASTER_MIMES.has(parsed.mime) && parsed.width >= 8 && parsed.height >= 8 ? parsed : null
      ctx.imageInfoCache.set(digest, info)
    }
    if (!info) return
    seenHashes.add(digest)
    const imgNum = items.length + 1
    let src, writtenPath
    if (assetOutDir) {
      mkdirSync(assetOutDir, { recursive: true })
      writtenPath = resolve(assetOutDir, `imported-s${slideIndex + 1}-${imgNum}.${info.ext}`)
      writeFileSync(writtenPath, info.bytes)
      src = writtenPath
    } else {
      src = `data:${info.mime};base64,${info.bytes.toString('base64')}`
    }
    items.push({ src, alt: String(alt || '').trim() || `Slide ${slideIndex + 1} image ${imgNum}`, fit: 'contain', bounds, width: info.width, height: info.height })
    extractedAssets.push({ slide: slideIndex + 1, ...(writtenPath ? { path: writtenPath } : {}), mime: info.mime, width: info.width, height: info.height })
  }

  for (const shape of slideShapes) {
    try {
      if (!lib.hasShapeImage?.(shape)) continue
      const rawBytes = lib.getShapeImageBytes?.(shape)
      if (!rawBytes) continue
      pushRawImage(rawBytes, getBoundsNorm(lib, shape, slideW, slideH), lib.getShapeDescription?.(shape) || lib.getShapeAltTitle?.(shape) || lib.getShapeName?.(shape))
    } catch { /* ignore unreadable shape image */ }
  }

  if (items.length === 0) {
    try {
      for (const rel of slideRels.values()) {
        if (!/\/image$/i.test(rel.type)) continue
        if (!ctx.mediaByName) {
          ctx.mediaByName = new Map()
          for (const mp of lib.getMediaParts?.(pres) ?? []) {
            if (mp?.partName && mp?.bytes) ctx.mediaByName.set(safePartName(mp.partName), mp.bytes)
          }
        }
        const targetPart = safePartName(resolvePartRelativePath(slidePartName, rel.target))
        let rawBytes = ctx.mediaByName.get(targetPart)
        if (!rawBytes) { try { rawBytes = lib.readPackagePart?.(pres, targetPart) } catch { rawBytes = null } }
        pushRawImage(rawBytes, { x: 0.5, y: 0.2, w: 0.4, h: 0.5 }, '')
      }
    } catch { /* ignore */ }
  }
  return items
}

// ---------------------------------------------------------------------------
// Text Shapes & Archetype Inference
// ---------------------------------------------------------------------------

function extractTextShapes(lib, slideShapes, slideW, slideH, deckTitle) {
  const textShapes = []
  for (const shape of slideShapes) {
    try {
      if (lib.isTableShape?.(shape) || lib.isChartShape?.(shape) || lib.hasShapeImage?.(shape) || lib.isShapeHidden?.(shape)) continue
    } catch { /* ignore */ }
    let phType = '', shapeName = ''
    try { phType = String(lib.getShapePlaceholderType?.(shape) || '').toLowerCase() } catch { /* ignore */ }
    try { shapeName = String(lib.getShapeName?.(shape) || '').trim() } catch { /* ignore */ }
    if (['sldnum', 'dt', 'ftr', 'hdr'].includes(phType) || /^(?:slide\s*number|brand\s*footer)$/i.test(shapeName)) continue

    const paragraphs = extractParagraphsFromShape(lib, shape)
    if (paragraphs.length === 0) continue
    const bounds = getBoundsNorm(lib, shape, slideW, slideH)
    const plainJoined = paragraphs.map((p) => p.plain).join(' ').trim()
    // Editorial folios sit above, not below, the headline. Do not discard
    // user text just because someone renamed its shape to "Page number".
    if (shapeName === 'Page number' && /^\d{1,3}\s*\/\s*\d{1,3}$/.test(plainJoined)) continue
    if (shapeName === 'Cover Editorial Colophon' && /^(?:共\s*\d+\s*页|\d+\s+SLIDES|(?:EDITION|图谱篇幅)\s*·\s*\d+\s*(?:SLIDES|页))$/i.test(plainJoined)) continue
    if (bounds.y > 0.86 && plainJoined.length <= 16 && /^(?:\d{1,3}(?:\s*\/\s*\d{1,3})?|page\s*\d+|第\s*\d+\s*页)$/i.test(plainJoined)) continue
    textShapes.push({ phType, shapeName, bounds, paragraphs, plainJoined, maxSizePt: Math.max(...paragraphs.map((p) => p.maxSizePt || 0), 0) })
  }
  // Beamer repeats the deck and chapter titles in the bottom band. Only
  // drop those exact duplicates. A source or a presenter's edit is content.
  const headings = new Set(textShapes.filter(s => s.shapeName === 'Title' || s.shapeName === 'Kicker').map(s => s.plainJoined))
  return textShapes.filter(({ bounds, shapeName, plainJoined }) => {
    if (bounds.y < .9) return true
    if (shapeName === 'Beamer zone left') return plainJoined !== deckTitle
    if (shapeName === 'Beamer zone chapter') return !headings.has(plainJoined)
    return true
  })
}

function shapeToCardItem(shapeObj) {
  const paras = shapeObj.paragraphs
  if (paras.length === 0) return null
  if (paras.length === 1) {
    const p = paras[0]
    const boldColon = /^\*\*([^*]+)\*\*\s*[:：—-]?\s*([\s\S]*)$/.exec(p.markdown)
    if (boldColon) return { title: boldColon[1].trim(), text: boldColon[2].trim(), markdown: p.markdown }
    const colon = /^([^:：]{1,20})[:：]\s*([\s\S]+)$/.exec(p.plain)
    if (colon) return { title: colon[1].trim(), text: colon[2].trim(), markdown: `**${colon[1].trim()}**：${colon[2].trim()}` }
    return { title: p.plain, text: '', markdown: p.markdown }
  }
  const heading = paras[0].plain
  const rest = paras.slice(1).map((p) => p.markdown)
  const restPlain = paras.slice(1).map((p) => p.plain).join(' ').trim()
  return { title: heading, text: restPlain, bullets: rest.length > 1 ? rest : undefined, markdown: restPlain ? `**${heading}**：${restPlain}` : paras[0].markdown }
}

function detectKpiItem(card) {
  const combined = `${card.title} ${card.text || ''}`.trim()
  const m = /([-+]?(?:[$¥€£]\s*)?\d+(?:,\d{3})*(?:\.\d+)?\s*(?:[%％倍xX万亿千百kKmMbBtT]+|亿元|亿美元|万元|美元|元|家|个|人|次|天|小时|ms|pp|bps)?)/.exec(combined)
  if (!m) return null
  const value = m[1].replace(/\s+/g, '')
  const label = combined.replace(m[0], '').replace(/^[:：—\-\s]+|[:：—\-\s]+$/g, '').trim()
  return { title: label || card.title, value, ...(card.text && card.text !== value ? { text: card.text } : {}) }
}

// DSH exports use a stable selection-pane name for each editable text box.
// Consume a group only if *all* non-empty boxes are accounted for. Extra,
// renamed or duplicated shapes must go through the general importer instead.
function readNamedLayout(raw) {
  if (raw.tables.length || raw.images.length || raw.charts.length) return null
  const boxes = new Map(raw.textShapes.map(shape => [shape.shapeName, shape]))
  if (boxes.size !== raw.textShapes.length || !boxes.has('Title')) return null
  const take = name => {
    const shape = boxes.get(name)
    boxes.delete(name)
    return shape?.plainJoined || ''
  }
  const title = take('Title'), kicker = take('Kicker'), notes = raw.notes
  const base = { title, ...(kicker && { kicker }), ...(notes && { notes }), ...(raw.hidden && { hidden: true }) }
  if (boxes.has('Recap index 1')) {
    const subtitle = take('Subtitle'), items = []
    for (let i = 1; i <= 3 && boxes.has('Recap index ' + i); i++) {
      const tag = take('Recap index ' + i), label = take('CTA Card ' + i), text = take('Recap detail ' + i)
      if (!label) return null
      items.push({ tag, title: label, ...(text && { text }) })
    }
    return boxes.size ? null : { ...base, layout: 'closing', variant: 'recap', subtitle, items }
  }
  const hero = boxes.has('KPI Hero Value')
  if (!hero && !boxes.has('KPI Value 1')) return null
  const source = take('Footer source')
  const caption = take('Takeaway box')
  if (source) base.source = source
  if (caption) base.takeaway = caption.replace(/^(?:核心结论：|Key Takeaway:|[—▸])\s*/i, '') || caption
  const items = []
  for (let i = 1; i <= 4; i++) {
    const prefix = hero ? (i === 1 ? 'KPI Hero' : 'KPI Sat') : 'KPI'
    const suffix = hero ? (i === 1 ? '' : ' ' + (i - 1)) : ' ' + i
    const satellite = hero && i > 1
    const value = take(prefix + (satellite ? ' Val' : ' Value') + suffix)
    if (!value) break
    const delta = take(prefix + ' Delta' + suffix)
    const paragraphs = boxes.get('Card ' + i)?.paragraphs || []
    const label = satellite ? paragraphs[0]?.plain : take(prefix + ' Label' + suffix)
    if (!label) return null
    boxes.delete('Card ' + i)
    const text = paragraphs.slice(satellite ? 1 : 0).map(p => p.markdown).join(' ')
    items.push({ title: label, value, ...(text && { text }), ...(delta && { delta }) })
  }
  return boxes.size || !items.length ? null : { ...base, layout: 'kpi', variant: hero ? 'spotlight' : raw.framelessKpi ? 'frameless' : 'grid', items }
}

function classifyAndBuildSlide(raw, slideIndex, totalSlides) {
  const named = readNamedLayout(raw)
  if (named) return named
  const { textShapes, tables, charts, images, notes } = raw
  // 1) Pick Title shape (CAUGHT_BUG #7: never let oversized KPI metric numerals like 46pt '99%' steal the top title)
  let titleShape = textShapes.find((s) => s.phType === 'ctrtitle' || s.phType === 'title') || null
  if (!titleShape && textShapes.length > 0) {
    const topAll = textShapes.filter((s) => s.bounds.y <= 0.45)
    const nonMetric = topAll.filter((s) => !PURE_METRIC_RE.test(s.plainJoined))
    const pool = nonMetric.length > 0 ? nonMetric : topAll
    const titleScore = (s) =>
      (/^(?:(?:slide|cover|section|closing|statement)\s+)?title$/i.test(s.shapeName) && s.bounds.y <= 0.35 ? 2 : 0) +
      (slideIndex > 0 && s.bounds.y <= 0.22 && s.maxSizePt >= 16 ? 1 : 0)
    const ranked = [...pool].sort((a, b) => (titleScore(b) - titleScore(a)) || (b.maxSizePt - a.maxSizePt) || (a.bounds.y - b.bounds.y))
    titleShape = ranked[0] || textShapes[0]
  }

  // 2) Pick Kicker above title
  const kickerShape = titleShape ? (textShapes.find((s) =>
    s !== titleShape && s.bounds.y + s.bounds.h <= titleShape.bounds.y + 0.04 &&
    s.plainJoined.length <= 42 && (s.maxSizePt === 0 || titleShape.maxSizePt === 0 || s.maxSizePt < titleShape.maxSizePt),
  ) || null) : null

  // 3) Pick Subtitle shape
  let subtitleShape = textShapes.find((s) => s !== titleShape && s !== kickerShape && s.phType === 'subtitle') || null
  if (!subtitleShape && titleShape) {
    const titleStr = titleShape.paragraphs.map((p) => p.plain).join(' ').trim()
    const isFraming = tables.length === 0 && charts.length === 0 && images.length === 0
    const isCoverOrEnd = isFraming && (slideIndex === 0 || (slideIndex === totalSlides - 1 && totalSlides >= 3 && /谢谢|感谢|Q\s*&\s*A|Thank|Contact|Next\s*Step/i.test(titleStr)))
    if (isCoverOrEnd) {
      subtitleShape = textShapes.find((s) => s !== titleShape && s !== kickerShape && s.bounds.y >= titleShape.bounds.y && !s.paragraphs.some((p) => p.hasBoldLead) && (slideIndex === 0 ? s.paragraphs.length <= 2 : s.paragraphs.length === 1)) || null
    } else {
      const rem = textShapes.filter((s) => s !== titleShape && s !== kickerShape).length
      subtitleShape = textShapes.find((s) =>
        s !== titleShape && s !== kickerShape && s.paragraphs.length === 1 && s.bounds.w >= 0.45 && s.bounds.h <= 0.14 &&
        s.bounds.y >= titleShape.bounds.y && s.bounds.y <= titleShape.bounds.y + Math.max(0.16, titleShape.bounds.h + 0.06) &&
        s.plainJoined.length <= 90 && !s.paragraphs.some((p) => p.hasBoldLead) && (rem > 1 || isFraming),
      ) || null
    }
  }

  const used = new Set([titleShape, kickerShape, subtitleShape].filter(Boolean))
  const bodyShapes = textShapes.filter((s) => !used.has(s)).sort((a, b) => (Math.abs(a.bounds.y - b.bounds.y) < 0.08 ? a.bounds.x - b.bounds.x : a.bounds.y - b.bounds.y))
  const title = titleShape ? titleShape.paragraphs.map((p) => p.plain).join(' ').trim() : `Slide ${slideIndex + 1}`
  const kicker = kickerShape ? kickerShape.plainJoined : undefined
  const subtitle = subtitleShape ? subtitleShape.paragraphs.map((p) => p.plain).join(' ').trim() : undefined

  const bullets = []
  for (const s of bodyShapes) {
    if (bodyShapes.length >= 2 && s.paragraphs.length >= 2 && s.paragraphs[0].plain.length <= 36) {
      const card = shapeToCardItem(s)
      if (card) bullets.push(card.markdown)
    } else {
      for (const p of s.paragraphs) {
        const lvl = Number(p.level || 0)
        bullets.push(lvl > 0 ? `${'↳ '.repeat(Math.min(2, lvl))}${p.markdown}` : p.markdown)
      }
    }
  }

  const base = { title, ...(kicker ? { kicker } : {}), ...(subtitle ? { subtitle } : {}), ...(notes ? { notes } : {}), ...(raw.hidden ? { hidden: true } : {}) }

  if (tables.length > 0) {
    const safeTbl = sanitizeImportedTable(tables[0], { maxCols: 8, maxCellChars: 60 })
    const mergedNotes = [base.notes, ...safeTbl.overflowNotes.map((n) => `[Full Table Data] ${n}`)].filter(Boolean).join('\n')
    return { ...base, ...(mergedNotes ? { notes: mergedNotes } : {}), layout: 'table', rows: safeTbl.rows, ...(bullets.length > 0 ? { takeaway: bullets[0] } : {}) }
  }
  if (charts.length > 0) {
    const primary = charts[0]
    const hasSplit = bullets.length >= 1 || (primary.bounds?.w > 0 && primary.bounds.w < 0.68 && bodyShapes.length > 0)
    return hasSplit && bullets.length > 0
      ? { ...base, layout: 'chart-split', chart: primary.chart, bullets: bullets.slice(0, 5) }
      : { ...base, layout: 'chart', chart: primary.chart, ...(bullets.length > 0 ? { takeaway: bullets[0] } : {}) }
  }
  if (images.length >= 2) {
    return { ...base, layout: 'gallery', images: images.slice(0, 4).map(({ src, alt, fit }) => ({ src, alt, fit })), ...(bullets.length > 0 ? { bullets: bullets.slice(0, 4) } : {}) }
  }
  if (images.length === 1) {
    const img = images[0]
    const center = (img.bounds?.x ?? 0.5) + (img.bounds?.w ?? 0.4) / 2
    return { ...base, layout: center < 0.5 ? 'image-left' : 'image-right', image: { src: img.src, alt: img.alt, fit: img.fit }, ...(bullets.length > 0 ? { bullets: bullets.slice(0, 5) } : {}) }
  }
  if (slideIndex === 0 && (titleShape?.phType === 'ctrtitle' || (bodyShapes.length <= 1 && bullets.length <= 2))) {
    const extra = bullets.join(' · ')
    return { ...base, layout: 'cover', ...(extra && { [base.subtitle ? 'text' : 'subtitle']: extra }) }
  }
  if (slideIndex === totalSlides - 1 && totalSlides >= 3 && ((bodyShapes.length <= 1 && bullets.length <= 2) || /谢谢|感谢|Q\s*&\s*A|Thank|Contact|Next\s*Step/i.test(title))) {
    return { ...base, layout: 'closing', ...(bullets.length > 0 ? { bullets } : {}) }
  }
  if (slideIndex > 0 && (titleShape?.phType === 'sechdr' || (bodyShapes.length === 0 && bullets.length === 0))) {
    return { ...base, layout: 'section' }
  }
  if (bodyShapes.length >= 2 && bodyShapes.length <= 6) {
    const cards = bodyShapes.map(shapeToCardItem).filter(Boolean)
    const kpiCands = cards.map(detectKpiItem)
    if (cards.length >= 2 && cards.length <= 4 && kpiCands.filter(Boolean).length >= Math.ceil(cards.length * 0.6)) {
      return { ...base, layout: 'kpi', variant: 'grid', items: kpiCands.map((k, i) => k || { title: cards[i].title, value: cards[i].text || cards[i].title }), bullets }
    }
    const cardItems = cards.map((c) => ({ title: c.title, ...(c.text ? { text: c.text } : {}), ...(c.bullets ? { bullets: c.bullets } : {}) }))
    if (cards.length === 2 && Math.abs(bodyShapes[0].bounds.x - bodyShapes[1].bounds.x) > 0.18) {
      return { ...base, layout: 'comparison', variant: /问题|痛点|风险|issue|risk/i.test(title) ? 'issue-action' : 'versus', items: cardItems, bullets }
    }
    if (cards.length >= 3 && cards.length <= 6) {
      return { ...base, layout: 'cards', variant: cards.length === 4 ? 'bento' : 'pillars', items: cardItems, bullets }
    }
  }
  if (bullets.length >= 2 && bullets.length <= 4) {
    const kpis = bullets.map((b) => {
      const plain = b.replace(/\*\*/g, '')
      const colon = /^([^:：]{1,22})[:：]\s*([\s\S]+)$/.exec(plain)
      const num = KPI_NUM_RE.exec(colon ? colon[2] : plain)
      if (!num || !/\d/.test(num[0])) return null
      return { title: colon ? colon[1].trim() : plain.replace(num[0], '').trim() || plain, value: num[0].trim(), ...(colon && colon[2].trim() !== num[0].trim() ? { text: colon[2].trim() } : {}) }
    })
    if (kpis.every(Boolean)) return { ...base, layout: 'kpi', variant: 'grid', items: kpis, bullets }
  }
  return { ...base, layout: 'bullets', ...(bullets.length > 0 ? { bullets } : {}) }
}

/** Extract full structured slide content from an external .pptx file or Buffer. */
export async function extractPptxSlides(options = {}) {
  abort(options.signal)
  const cwd = resolve(String(options.cwd ?? '.'))
  const assetOutDir = options.assetOutDir ? resolve(cwd, String(options.assetOutDir)) : null
  let bytes
  if (options.bytes instanceof Uint8Array) {
    bytes = options.bytes
  } else {
    if (typeof options.pptxPath !== 'string' || !options.pptxPath.trim()) fail('请提供要导入的 .pptx 文件路径 pptxPath', 'pptxPath is required')
    const resolvedPath = resolve(cwd, options.pptxPath.trim())
    let stat
    try { stat = lstatSync(resolvedPath) } catch { fail('找不到要导入的 PPTX 文件：' + resolvedPath, 'PPTX file not found: ' + resolvedPath) }
    if (!stat.isFile() || stat.isSymbolicLink()) fail('导入的 PPTX 必须是普通文件（不支持目录或符号链接）', 'PPTX must be a regular file')
    if (stat.size < 22 || stat.size > MAX_PPTX_BYTES) fail('导入的 PPTX 文件大小需在 64 MiB 以内', 'PPTX must be up to 64 MiB')
    bytes = readFileSync(resolvedPath)
  }
  if (!bytes || bytes.byteLength < 22 || bytes.byteLength > MAX_PPTX_BYTES || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    fail('文件不是有效的 .pptx 压缩包', 'Invalid .pptx archive')
  }

  abort(options.signal)
  let lib
  try { lib = await import('@office-kit/pptx') }
  catch (err) { fail('导入解析 PPTX 需要 @office-kit/pptx@0.21.0。独立技能请在技能目录运行 npm install --ignore-scripts。' + err.message) }
  abort(options.signal)

  let pres
  try { pres = await lib.loadPresentation(bytes) }
  catch (err) { fail('无法解析 PPTX 结构：' + err.message, 'Failed to parse PPTX: ' + err.message) }
  abort(options.signal)

  const rawSlides = lib.getSlides(pres) ?? []
  if (rawSlides.length === 0) fail('PPTX 文件中没有任何幻灯片页面', 'PPTX contains no slides')

  const rawSize = lib.getSlideSize(pres)
  let coreTitle = ''
  try { coreTitle = String(lib.getCoreProperties?.(pres)?.title || '').trim() } catch { /* ignore */ }
  const slideW = rawSize?.width ?? 12192000, slideH = rawSize?.height ?? 6858000
  const extractedAssets = []
  const ctx = { imageInfoCache: new Map(), mediaByName: null }
  let chartCount = 0, tableCount = 0, notesCount = 0

  const rawContents = rawSlides.map((slide, idx) => {
    abort(options.signal)
    const slidePartName = safePartName(lib.getSlidePartName?.(slide) || `/ppt/slides/slide${idx + 1}.xml`)
    // P1-7: prefer safeReadPartText over DOM-serializing getSlideXmlString
    const slideXml = safeReadPartText(lib, pres, slidePartName) || (() => { try { return lib.getSlideXmlString?.(slide) || '' } catch { return '' } })()
    const slideRels = parseRelationshipsMap(safeReadPartText(lib, pres, relsPathForPart(slidePartName)))
    const slideShapes = flattenShapes(lib, lib.getSlideShapes(slide))

    const textShapes = extractTextShapes(lib, slideShapes, slideW, slideH, coreTitle)
    const tables = extractSlideTablesNormalized(lib, slide, slideXml)
    const charts = extractSlideChartsNormalized(lib, pres, slide, slidePartName, slideRels, slideW, slideH)
    const images = extractSlideImages(lib, pres, slideShapes, idx, slidePartName, slideRels, slideW, slideH, assetOutDir, extractedAssets, ctx)
    const notes = extractSlideNotes(lib, pres, slide, slidePartName, slideRels, idx + 1)
    let hidden = false
    try { if (lib.isSlideHidden?.(slide) === true) hidden = true } catch { /* ignore */ }
    if (!hidden && /<p:sld\b[^>]*\bshow=["']0["']/.test(slideXml)) hidden = true

    chartCount += charts.length; tableCount += tables.length; if (notes) notesCount += 1
    const framelessKpi = /<p:cNvPr\b[^>]*\bname=["']KPI Surface 1 top hairline["']/.test(slideXml)
    return { textShapes, tables, charts, images, notes, hidden, framelessKpi }
  })

  const slides = rawContents.map((raw, idx) => classifyAndBuildSlide(raw, idx, rawContents.length))
  const firstTitle = String(slides[0]?.title || '').trim()
  const title = (firstTitle && firstTitle !== 'Slide 1' ? firstTitle : coreTitle) || 'Imported Presentation'

  return {
    ok: true, title,
    slideSize: { width: Number((slideW / 914400).toFixed(3)), height: Number((slideH / 914400).toFixed(3)), widthEmu: slideW, heightEmu: slideH },
    slides, extractedAssets,
    stats: { slideCount: slides.length, chartCount, tableCount, imageCount: extractedAssets.length, notesCount },
  }
}
