/**
 * deck-office.mjs —— 零新增依赖的 .xlsx / .csv / .tsv / .docx / .pdf / .html 直接吞吐解析器与数据视觉画像引擎。
 * 复用 deck-utils.mjs 原生 node:zlib ZIP 读取、平衡标签扫描与光栅头校验，零外部新依赖。
 */

import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { inflateRawSync, inflateSync } from 'node:zlib'
import { promoteMarkdownSlides, inferThemeFromContent } from './deck-director.mjs'
import { buildHybridEnrichmentPlan, mergeHybridEvidence } from './deck-evidence.mjs'
import { loadWorkspaceBrandKit } from './deck-brand-kit.mjs'
import { sanitizeImportedTable } from './deck-import.mjs'
import {
  fail, abort, cleanStr, decodeXmlEntities as decodeXml,
  openZipArchive, parseRelationshipsMap, resolvePartRelativePath,
  findBalancedElements, stripXmlRanges, inspectRasterImageBytes,
} from './deck-utils.mjs'

const cleanLine = (v) => cleanStr(v)

const MAX_OFFICE_BYTES = 32 * 1024 * 1024
const MAX_ENTRY_BYTES = 32 * 1024 * 1024
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const require = createRequire(import.meta.url)

const csvParser = () => {
  try { return require('csv-parse/sync') }
  catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') fail('CSV/TSV 解析需安装技能目录依赖：npm install --ignore-scripts', 'CSV/TSV parsing requires skill dependencies: npm install --ignore-scripts')
    throw err
  }
}

const resolveZipTarget = (basePart, target) => (resolvePartRelativePath(basePart, target) || '').replace(/^\/+/, '')
const countCjk = (text) => (String(text ?? '').match(/[\u3400-\u9fff]/g) || []).length

function readOfficeInput(options = {}) {
  let bytes, sourceName = cleanLine(options.fileName || ''), resolvedPath = ''
  if (options.bytes !== undefined && options.bytes !== null) {
    if (typeof options.bytes === 'string') bytes = Buffer.from(options.bytes.replace(/^data:[^;]+;base64,/, '').trim(), 'base64')
    else if (Buffer.isBuffer(options.bytes) || options.bytes instanceof Uint8Array) bytes = Buffer.from(options.bytes)
    else fail('bytes 必须为 Buffer、Uint8Array 或 Base64 字符串')
    if (!sourceName) sourceName = options.format ? `upload.${options.format}` : 'upload.xlsx'
  } else {
    const rawPath = String(options.filePath ?? options.path ?? '').trim()
    if (!rawPath) fail('请提供有效的 .xlsx / .csv / .tsv / .docx / .pdf / .html 文件路径', 'Provide a valid .xlsx / .csv / .tsv / .docx / .pdf / .html filePath')
    resolvedPath = resolve(String(options.cwd ?? '.'), rawPath)
    let stat
    try { stat = lstatSync(resolvedPath) } catch { fail('找不到 Office 文件：' + resolvedPath, 'Office file not found: ' + resolvedPath) }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_OFFICE_BYTES) fail('Office 文件需为 32 MiB 内的普通文件：' + resolvedPath)
    bytes = readFileSync(resolvedPath)
    if (!sourceName) sourceName = basename(resolvedPath)
  }
  if (bytes.length === 0 || bytes.length > MAX_OFFICE_BYTES) fail('Office 文件为空或超过 32 MiB 限制')
  const rawFmt = (options.format || extname(sourceName).slice(1) || extname(resolvedPath).slice(1)).toLowerCase().trim()
  const format = rawFmt === 'htm' ? 'html' : rawFmt
  if (!['xlsx', 'csv', 'tsv', 'docx', 'pdf', 'html'].includes(format)) fail('仅支持导入 .xlsx、.csv、.tsv、.docx、.pdf 或 .html 文件，当前格式：' + (rawFmt || '未知'))
  const displayFileName = sourceName ? (extname(sourceName) ? sourceName : `${sourceName}.${rawFmt || format}`) : (basename(resolvedPath) || `office.${format}`)
  return { bytes, format, fileName: displayFileName, resolvedPath: resolvedPath || displayFileName }
}

// ---------------------------------------------------------------------------
// .xlsx Workbook Parser
// ---------------------------------------------------------------------------

const EXCEL_TEMPORAL_FORMATS = new Map([
  [14, 'date'], [15, 'date'], [16, 'date'], [17, 'date'],
  [18, 'time'], [19, 'time'], [20, 'time'], [21, 'time'], [22, 'datetime'],
  [45, 'time'], [46, 'duration'], [47, 'time'],
])

// SpreadsheetML allows namespace aliases and whitespace around '='. Decode
// attribute values only after tokenizing so quoted names cannot act as flags.
function xlsxAttrs(raw) {
  const attrs = Object.create(null)
  for (const m of raw.matchAll(/(?:^|\s)(?:[\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[m[1]] = decodeXml(m[2] ?? m[3])
  }
  return attrs
}

function worksheetTargets(xml) {
  const targets = new Map()
  for (const m of xml.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(?:[\w.-]+:)?Relationship\b([^>]*)>/g)) {
    const { Id, Target, TargetMode } = xlsxAttrs(m[1])
    if (Id && Target && !/^external$/i.test(TargetMode?.trim())) targets.set(Id, Target)
  }
  return targets
}

function colRefToIndex(ref) {
  const letters = /^([A-Za-z]+)/.exec(String(ref ?? ''))?.[1]
  if (!letters) return -1
  let idx = 0
  for (const ch of letters.toUpperCase()) idx = idx * 26 + (ch.charCodeAt(0) - 64)
  return idx - 1
}

function spreadsheetText(xml) {
  let text = ''
  const runs = xml.replace(/<((?:[\w.-]+:)?rPh)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g, '')
  for (const t of runs.matchAll(/<((?:[\w.-]+:)?t)\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/g)) {
    if (t[2]) text += decodeXml(t[2])
  }
  return text
}

function parseSharedStrings(xml) {
  if (!xml) return []
  const out = []
  for (const si of xml.matchAll(/<((?:[A-Za-z_][\w.-]*:)?si)\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/g)) {
    out.push(spreadsheetText(si[2] ?? ''))
  }
  return out
}

function parseDateStyles(stylesXml) {
  const dateStyles = new Map()
  if (!stylesXml) return dateStyles
  const formats = new Map(EXCEL_TEMPORAL_FORMATS)
  for (const m of stylesXml.matchAll(/<(?:[\w.-]+:)?numFmt\b((?:"[^"]*"|'[^']*'|[^"'<>])*)>/g)) {
    const { numFmtId, formatCode = '' } = xlsxAttrs(m[1])
    if (!/^\d+$/.test(numFmtId)) continue
    const mask = formatCode.replace(/"[^"]*"|[\\_*]./g, '').split(';')[0]
    const plain = mask.replace(/\[[^\]]*\]/g, '')
    const time = /[hs]/i.test(plain), date = /[yd]/i.test(plain) || (!time && /m/i.test(plain))
    if (/\[(?:h+|m+|s+)\]/i.test(mask)) formats.set(Number(numFmtId), 'duration')
    else if (date || time) formats.set(Number(numFmtId), date ? (time ? 'datetime' : 'date') : 'time')
  }
  const cellXfs = /<((?:[\w.-]+:)?cellXfs)\b[^>]*>([\s\S]*?)<\/\1>/.exec(stylesXml)?.[2] || ''
  let xfIdx = 0
  // Only the opening tag matters. A self-closing xf must not consume the next style.
  for (const m of cellXfs.matchAll(/<(?:[\w.-]+:)?xf\b([^>]*)>/g)) {
    const { numFmtId, applyNumberFormat } = xlsxAttrs(m[1])
    const kind = formats.get(Number(numFmtId))
    if (kind && !/^(?:0|false)$/i.test(applyNumberFormat)) dateStyles.set(xfIdx, kind)
    xfIdx += 1
  }
  return dateStyles
}

function excelTemporalValue(serial, kind, date1904) {
  if (!Number.isFinite(serial) || serial < 0 || serial >= 2958466) return null
  const ms = Math.round(serial * 86400000)
  const hours = Math.floor(ms / 3600000)
  const pad = n => String(n).padStart(2, '0')
  const clock = [kind === 'duration' ? hours : hours % 24, Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60].map(pad).join(':')
    + (ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : '')
  if (kind === 'time' || kind === 'duration') return clock
  const days = (kind === 'datetime' ? Math.floor(ms / 86400000) : Math.floor(serial)) + (date1904 ? 1462 : 0)
  if (days < 1 || days > 2958465) return null
  // Excel includes a fictitious leap day. Do not merge it with February 28.
  const date = days === 60 ? '1900-02-29'
    : new Date(Date.UTC(1899, 11, 31) + (days > 60 ? days - 1 : days) * 86400000).toISOString().slice(0, 10)
  return kind === 'datetime' ? date + ' ' + clock : date
}

function parseWorksheetRows(sheetXml, sharedStrings, dateStyles, date1904) {
  const rowList = []
  let maxCols = 0
  for (const rm of sheetXml.matchAll(/<((?:[A-Za-z_][\w.-]*:)?row)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const cells = []
    let seqCol = 0
    for (const cm of rm[2].matchAll(/<((?:[A-Za-z_][\w.-]*:)?c)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)) {
      const attrs = xlsxAttrs(cm[2]), body = cm[3] || ''
      const colIdx = colRefToIndex(attrs.r)
      const targetCol = colIdx >= 0 ? colIdx : seqCol
      seqCol = targetCol + 1
      const type = attrs.t || 'n', kind = dateStyles.get(Number(attrs.s ?? 0))
      let value = ''
      if (type === 'inlineStr') {
        value = spreadsheetText(body)
      } else {
        const vRaw = /<((?:[A-Za-z_][\w.-]*:)?v)\b[^>]*>([\s\S]*?)<\/\1>/.exec(body)?.[2]
        if (vRaw !== undefined) {
          const dec = decodeXml(vRaw).trim()
          if (type === 's') { const idx = Number.parseInt(dec, 10); value = Number.isInteger(idx) ? (sharedStrings[idx] ?? '') : '' }
          else if (type === 'b') value = dec === '1' || dec.toLowerCase() === 'true' ? 'TRUE' : 'FALSE'
          else if (type === 'str' || type === 'e') value = dec
          else value = type === 'n' && dec && kind ? (excelTemporalValue(Number(dec), kind, date1904) ?? dec) : dec
        }
      }
      // Preserve interior gaps, but do not pad every row to a formatting-only
      // cell at the far end of a worksheet. XFD is the last Excel column.
      if (targetCol >= 16384) fail('Excel 单元格列号超出 XFD', 'Excel column exceeds XFD')
      if (!value && targetCol >= cells.length) continue
      while (cells.length <= targetCol) cells.push('')
      cells[targetCol] = cleanLine(value)
    }
    if (cells.some((c) => c !== '')) { maxCols = Math.max(maxCols, cells.length); rowList.push(cells) }
  }
  return !rowList.length || !maxCols ? [] : rowList.map((r) => [...r.slice(0, maxCols), ...Array(Math.max(0, maxCols - r.length)).fill('')])
}

function parseXlsxArchive(bytes) {
  const zip = openZipArchive(bytes, { maxEntryBytes: MAX_ENTRY_BYTES })
  const workbookXml = zip.readText('xl/workbook.xml').replace(/<!--[\s\S]*?-->/g, '')
  const targets = worksheetTargets(zip.readText('xl/_rels/workbook.xml.rels'))
  const sharedStrings = parseSharedStrings(zip.readText('xl/sharedStrings.xml'))
  const dateStyles = parseDateStyles(zip.readText('xl/styles.xml'))

  const date1904 = /<(?:[\w.-]+:)?workbookPr\b[^>]*\bdate1904\s*=\s*["'](?:1|true)["']/i.test(workbookXml)
  const sheetSpecs = []
  let hasSheetList = false
  for (const m of workbookXml.matchAll(/<(?:[\w.-]+:)?sheet\b((?:"[^"]*"|'[^']*'|[^"'<>])*)>/g)) {
    hasSheetList = true
    const { state, id, name } = xlsxAttrs(m[1])
    if (/^(?:hidden|veryHidden)$/i.test(state?.trim())) continue
    const target = targets.get(id)
    const partPath = target ? resolveZipTarget('xl/workbook.xml', target) : ''
    if (partPath && zip.has(partPath)) sheetSpecs.push({ name: name || `Sheet ${sheetSpecs.length + 1}`, path: partPath })
  }
  // A workbook with only hidden sheets must not re-import them as visible tables.
  if (!hasSheetList) {
    zip.list('xl/worksheets/sheet').filter((p) => /\.xml$/i.test(p)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .forEach((p, i) => sheetSpecs.push({ name: `Sheet ${i + 1}`, path: p }))
  }
  if (sheetSpecs.length === 0) fail('Excel 工作簿中未找到有效工作表', 'No valid worksheets found in .xlsx workbook')

  const sheets = []
  for (const spec of sheetSpecs) {
    let rows = parseWorksheetRows(zip.readText(spec.path), sharedStrings, dateStyles, date1904), bannerTitle = ''
    if (rows.length >= 3 && rows[0].filter(Boolean).length === 1 && rows[1].filter(Boolean).length >= 2) {
      bannerTitle = rows[0].find(Boolean); rows = rows.slice(1)
    }
    if (rows.length >= 2) sheets.push({ name: spec.name, bannerTitle, rows })
  }
  if (sheets.length === 0) fail('Excel 工作簿中没有包含有效数据的表格工作表', 'No populated tables found in .xlsx workbook')
  return { sheets }
}

// ---------------------------------------------------------------------------
// .csv / .tsv Parser & Tabular Data-to-Visual Profiler
// ---------------------------------------------------------------------------

function parseDelimitedText(bytes, format) {
  const parsed = csvParser().parse(bytes.toString('utf8'), {
    bom: true, delimiter: format === 'tsv' ? '\t' : ',', skip_empty_lines: true,
    relax_column_count: true, trim: true, max_record_size: 200000,
  })
  const rows = parsed.map((r) => (Array.isArray(r) ? r.map(cleanLine) : [cleanLine(r)])).filter((r) => r.some(Boolean))
  if (rows.length < 2) fail('CSV/TSV 文件至少需要包含表头与一行数据', 'CSV/TSV requires at least a header row and one data row')
  const maxCols = Math.max(...rows.map((r) => r.length))
  return rows.map((r) => [...r.slice(0, maxCols), ...Array(Math.max(0, maxCols - r.length)).fill('')])
}

const SCALE_UNIT_MAP = [
  [/(?:亿元|亿美元|亿)$/, 1e8, '亿'], [/(?:万元|万美元|万)$/, 1e4, '万'], [/千$/, 1e3, '千'],
  [/[Bb]$/, 1e9, 'B'], [/[Mm]$/, 1e6, 'M'], [/[Kk]$/, 1e3, 'K'],
]

function parseCellNumber(raw) {
  const s = cleanLine(raw)
  const bad = { ok: false, num: NaN, isPercent: false, unit: '', scaleFactor: 1, scaleUnit: '', raw: s }
  if (!s) return bad
  let body = s, isAcctNeg = false, sign = 1
  const paren = /^\((.+)\)$/.exec(body)
  if (paren) { isAcctNeg = true; body = paren[1].trim() }
  const stripSign = () => {
    if (/^-\s*/.test(body)) { sign *= -1; body = body.replace(/^-\s*/, '') }
    else if (/^\+\s*/.test(body)) body = body.replace(/^\+\s*/, '')
  }
  stripSign()
  const currency = /^[¥$€£￥]/.exec(body)?.[0] || ''
  if (currency) { body = body.slice(currency.length).trim(); stripSign() }

  const isPercent = /[%％]$/.test(body)
  const unitMatch = /((?:亿元|亿美元|万元|万美元|美元|元|人|次|家|个|件|ms|天|小时|[万亿千百kKmMbB]+|s))$/.exec(body)
  let scaleFactor = 1, scaleUnit = ''
  if (!isPercent && unitMatch) {
    for (const [re, factor, label] of SCALE_UNIT_MAP) if (re.test(unitMatch[1])) { scaleFactor = factor; scaleUnit = label; break }
  }
  const unit = isPercent ? '%' : (unitMatch?.[1] || (currency === '￥' ? '¥' : currency))
  const cleaned = body.replace(/[%％]$/, '').replace(/(?:亿元|亿美元|万元|万美元|美元|元|[万亿千百kKmMbB]|人|次|家|个|件|ms|s|天|小时)$/i, '').replace(/,/g, '').trim()
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) return bad
  let num = Number(cleaned)
  if (!Number.isFinite(num)) return bad
  num = isAcctNeg ? -Math.abs(num) : num * sign
  return { ok: true, num, isPercent, unit, scaleFactor, scaleUnit, raw: s }
}

function formatNumCompact(num, unit = '') {
  if (!Number.isFinite(num)) return String(num)
  const str = Math.abs(num) >= 1000 ? Math.round(num).toLocaleString('en-US') : Number.isInteger(num) ? String(num) : Number(num.toFixed(2)).toString()
  if (unit === '%' && !str.endsWith('%')) return str + '%'
  if (['¥', '$', '€', '£'].includes(unit)) return num < 0 ? `-${unit}${str.replace(/^-/, '')}` : unit + str
  return unit ? `${str}${unit}` : str
}

function profileColumns(rows) {
  const headers = rows[0], data = rows.slice(1)
  return headers.map((header, colIdx) => {
    const vals = data.map((r) => r[colIdx] ?? '')
    const nonEmpty = vals.filter((v) => v !== '')
    let parsed = vals.map(parseCellNumber)
    const hits = parsed.filter((p) => p.ok)
    const isNumeric = nonEmpty.length > 0 && hits.length / nonEmpty.length >= 0.65
    const pctHits = hits.filter((p) => p.isPercent).length
    let unit = hits.find((p) => p.unit)?.unit || ''
    if (isNumeric && pctHits === 0) {
      const scales = new Map()
      for (const h of hits) if (!scales.has(h.scaleFactor)) scales.set(h.scaleFactor, h.scaleUnit)
      if (scales.size > 1) {
        const targetFactor = Math.max(...scales.keys())
        const targetUnit = scales.get(targetFactor) || unit
        parsed = parsed.map((p) => p.ok ? { ...p, num: Number(((p.num * p.scaleFactor) / targetFactor).toFixed(4)), scaleFactor: targetFactor, scaleUnit: targetUnit, unit: targetUnit || p.unit } : p)
        if (targetUnit) unit = targetUnit
      }
    }
    const headerIsPercent = isNumeric && /[%％]/.test(String(header || ''))
    return { index: colIdx, header: header || `Col ${colIdx + 1}`, values: vals, parsed, isNumeric, isPercentCol: isNumeric && pctHits >= Math.max(1, hits.length * 0.6), headerIsPercent, unit }
  })
}

const PERIOD_HEADER_RE = /^(?:Q[1-4](?:\s*\d{2,4})?|\d{2,4}Q[1-4]|M\d{1,2}|W\d{1,2}|[1-9]|1[0-2]月|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{4}[-/]\d{1,2})$/i
const GANTT_ACTIVE_RE = /^(?:1|x|✓|✔|●|true|yes|active|done|wip|进行中|已完成|计划)$/i

function buildSanitizedTableSlide(rows, { kicker, title, source, maxRows = 14, maxCols = 6 }) {
  const safe = sanitizeImportedTable(rows.slice(0, maxRows), { maxCols, maxCellChars: 60 })
  const notes = safe.overflowNotes.length ? safe.overflowNotes.map((n) => `[Full Table Data] ${n}`).join('\n') : undefined
  return { layout: 'table', tableStyle: 'consulting', kicker, title, rows: safe.rows, ...(notes ? { notes } : {}), ...(source ? { source } : {}) }
}

function isSankeySheet(headers, dataRows, cols) {
  if (cols.length < 3 || cols.length > 5 || dataRows.length < 2 || cols[0].isNumeric || cols[1].isNumeric || !cols[2].isNumeric) return false
  if (cols[2].parsed.filter((p) => p.ok && p.num > 0).length < Math.max(2, dataRows.length * 0.7)) return false
  if (/(?:source|from|origin|来源|起点|上游|流出方|一级)/i.test(headers[0] || '') && /(?:target|to|dest|destination|去向|终点|下游|流入方|二级)/i.test(headers[1] || '')) return true
  const srcSet = new Set(cols[0].values.filter(Boolean)), dstSet = new Set(cols[1].values.filter(Boolean))
  return [...srcSet].some((s) => dstSet.has(s)) || (srcSet.size < dataRows.length && cols.length === 3)
}

function parsePeriodIdx(val, colCount) {
  const s = cleanLine(val)
  const qm = /Q([1-4])/i.exec(s); if (qm) return Number(qm[1]) - 1
  const mm = /(?:^M|^第?)(\d{1,2})/i.exec(s); if (mm) return Math.max(0, Math.min(colCount - 1, Number(mm[1]) - 1))
  const n = Number(s)
  return Number.isFinite(n) ? Math.max(0, Math.min(colCount - 1, Math.round(n) - (n >= 1 ? 1 : 0))) : 0
}

function tryBuildGanttSlide(sheetName, headers, dataRows, cols, en) {
  if (dataRows.length < 2) return null
  const taskColIdx = Math.max(0, cols.findIndex((c) => !c.isNumeric))
  const src = en ? `Source: Sheet "${sheetName}"` : `数据来源：工作表「${sheetName}」`
  const startIdx = headers.findIndex((h) => /^(?:start|begin|from|开始|起始|启动)/i.test(h))
  const endIdx = headers.findIndex((h) => /^(?:end|finish|to|duration|span|结束|截止|周期|耗时|跨度|时长|工期)/i.test(h))
  if (startIdx >= 0 && endIdx >= 0 && startIdx !== endIdx) {
    const rawStarts = dataRows.map((r) => r[startIdx]), rawEnds = dataRows.map((r) => r[endIdx])
    const hasQ = [...rawStarts, ...rawEnds].some((v) => /Q[1-4]/i.test(v)) || /季度|quarter/i.test(`${headers[startIdx]} ${headers[endIdx]}`)
    const columns = hasQ ? ['Q1', 'Q2', 'Q3', 'Q4'] : ['M1', 'M2', 'M3', 'M4', 'M5', 'M6']
    const hasZeroStart = rawStarts.some((v) => Number(parseCellNumber(v).num) === 0)
    const isDur = /duration|span|耗时|周期|跨度|时长|工期/i.test(headers[endIdx])
    const items = dataRows.slice(0, 7).map((r, idx) => {
      const title = r[taskColIdx] || `Task ${idx + 1}`
      const rawN = Number(parseCellNumber(r[startIdx]).num)
      const st = hasQ && !/Q[1-4]/i.test(r[startIdx]) && Number.isFinite(rawN) && rawN >= 0 && rawN < columns.length && hasZeroStart
        ? Math.floor(rawN) : parsePeriodIdx(r[startIdx], columns.length)
      const span = isDur
        ? Math.max(1, Math.min(columns.length - st, Math.round(Number(parseCellNumber(r[endIdx]).num) || 1)))
        : Math.max(1, Math.min(columns.length - st, parsePeriodIdx(r[endIdx], columns.length) - st + 1))
      const isMile = /里程碑|milestone|上线|发布|launch/i.test(title)
      return {
        tag: `T${idx + 1}`, title, start: st, span: isMile && span <= 1 ? 0 : span,
        text: isDur ? `${columns[st]}–${columns[Math.min(columns.length - 1, st + span - 1)]}` : `${r[startIdx]} → ${r[endIdx]}`,
        ...(isMile ? { milestone: true, status: 'warning' } : idx === 0 ? { status: 'accent' } : {}),
      }
    })
    return {
      layout: 'gantt', variant: hasQ ? 'quarters' : 'months', kicker: sheetName, columns, items, source: src,
      title: en ? `${sheetName}: ${items.length}-workstream execution roadmap spans ${columns[0]}–${columns.at(-1)}` : `${sheetName}：${items.length} 项核心任务覆盖 ${columns[0]}–${columns.at(-1)} 交付节奏`,
      takeaway: en ? `Roadmap coordinates ${items.length} parallel tasks across ${columns.length} phases.` : `全周期统筹推进 ${items.length} 项关键任务，明确阶段里程碑与交付窗口。`,
    }
  }
  const periodCols = cols.filter((c, i) => i !== taskColIdx && PERIOD_HEADER_RE.test(c.header)).slice(0, 8)
  if (periodCols.length >= 3 && dataRows.reduce((cnt, r) => cnt + periodCols.filter((pc) => GANTT_ACTIVE_RE.test(cleanLine(r[pc.index]))).length, 0) >= dataRows.length) {
    const columns = periodCols.map((c) => c.header)
    const items = dataRows.slice(0, 7).map((r, idx) => {
      const flags = periodCols.map((pc) => GANTT_ACTIVE_RE.test(cleanLine(r[pc.index])))
      const first = flags.indexOf(true), last = flags.lastIndexOf(true)
      const start = first >= 0 ? first : idx % columns.length, span = first >= 0 ? Math.max(1, last - first + 1) : 1
      return { tag: `T${idx + 1}`, title: r[taskColIdx] || `Task ${idx + 1}`, text: `${columns[start]}–${columns[Math.min(columns.length - 1, start + span - 1)]}`, start, span, ...(idx === 0 ? { status: 'accent' } : {}) }
    })
    return {
      layout: 'gantt', variant: columns.every((c) => /^Q[1-4]/i.test(c)) ? 'quarters' : columns.every((c) => /^W\d/i.test(c)) ? 'weeks' : 'months',
      kicker: sheetName, columns, items, source: src,
      title: en ? `${sheetName}: Schedule spans ${columns[0]} through ${columns.at(-1)} across ${items.length} tasks` : `${sheetName}：${items.length} 项任务排期横跨 ${columns[0]} 至 ${columns.at(-1)}`,
    }
  }
  return null
}

function tryBuildMarimekkoSlide(sheetName, headers, dataRows, cols, en) {
  if (cols.length < 3 || dataRows.length < 2) return null
  const isTimeAxis = /(?:季度|月份|年份|日期|时间|周期|quarter|month|year|date|period|week)/i.test(String(headers[0] || ''))
    || dataRows.filter((r) => /^(?:(?:19|20)\d{2}(?:\s*Q[1-4]|[-/]\d{1,2})?|FY\d{2,4}|Q[1-4]|\d{1,2}月|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(String(r[0] || '').trim())).length >= Math.ceil(dataRows.length * 0.5)
  if (isTimeAxis) return null
  const src = en ? `Source: Sheet "${sheetName}"` : `数据来源：工作表「${sheetName}」`
  const sizeCol = cols[1], shareCols = cols.slice(2).filter((c) => c.isNumeric)
  const sharePct = shareCols.length >= 2 && shareCols.some((c) => c.isPercentCol || /份额|占比|share|pct|%/i.test(c.header))
  if (!cols[0].isNumeric && sizeCol.isNumeric && !sizeCol.isPercentCol && (sharePct || /规模|容量|体量|权重|总额|size|weight|tam|market|volume/i.test(sizeCol.header))) {
    const segRows = dataRows.slice(0, 6)
    const headerOut = [headers[0] || 'Segment', ...segRows.map((r, i) => `${r[0] || `Seg ${i + 1}`} (${r[1] || ''})`)]
    const compRows = shareCols.slice(0, 6).map((sc) => [
      sc.header.replace(/[%％()（）]/g, '').trim() || sc.header,
      ...segRows.map((_, rIdx) => { const p = sc.parsed[rIdx]; return p?.ok ? `${Number((p.isPercent ? p.num : p.num <= 1 ? p.num * 100 : p.num).toFixed(1))}%` : '0%' }),
    ])
    const totalSize = segRows.reduce((s, r) => s + (parseCellNumber(r[1]).num || 0), 0)
    const topSeg = segRows.reduce((b, r) => (parseCellNumber(r[1]).num > parseCellNumber(b[1]).num ? r : b), segRows[0])
    return {
      layout: 'marimekko', kicker: sheetName, rows: [headerOut, ...compRows], source: src,
      title: en ? `${sheetName}: ${topSeg[0]} leads ${formatNumCompact(totalSize, sizeCol.unit)} addressable landscape` : `${sheetName}：${topSeg[0]} 领跑 ${formatNumCompact(totalSize, sizeCol.unit)} 细分市场格局`,
      takeaway: en ? `Largest segment is ${topSeg[0]} (${topSeg[1]}); ${compRows.length} competitors mapped across ${segRows.length} segments.` : `最大细分赛道为「${topSeg[0]}」（${topSeg[1]}），覆盖 ${compRows.length} 家竞争方份额分布。`,
    }
  }
  const pctRows = dataRows.filter((r) => r.slice(1).some((c) => /[%％]/.test(c))).length
  if (pctRows >= 2 && (headers.slice(1).some((h) => /[（(]\s*\d/.test(h)) || /规模|容量|体量|权重|size|weight|tam/i.test(dataRows[0][0] || ''))) {
    return { layout: 'marimekko', kicker: sheetName, title: en ? `${sheetName}: Segment sizing & competitive share Marimekko` : `${sheetName}：细分市场规模与份额 Marimekko 格局`, rows: [headers, ...dataRows].slice(0, 8), source: src }
  }
  return null
}

function tryBuildWaterfallSlide(sheetName, headers, dataRows, cols, en) {
  if (cols.length < 2 || cols.length > 3 || dataRows.length < 3 || dataRows.length > 12 || cols[0].isNumeric || !cols[1].isNumeric) return null
  const cats = dataRows.map((r) => r[0] || ''), nums = cols[1].parsed.map((p) => (p.ok ? p.num : 0))
  const isEndTotal = /(?:期末|合计|总计|净额|最终|end|total|final|net|closing)/i.test(cats.at(-1) || '')
  const hasEnds = /(?:基线|期初|上期|起始|初始|base|start|begin|opening|q[1-4]\s*base)/i.test(cats[0] || '') || isEndTotal
  if (!hasEnds && !(nums.slice(1, -1).some((v) => v < 0) && nums.slice(1, -1).some((v) => v > 0))) return null

  const totalIndices = isEndTotal ? [0, cats.length - 1] : [0]
  const unit = cols[1].unit, startVal = nums[0], endVal = isEndTotal ? nums.at(-1) : nums.reduce((a, b) => a + b, 0)
  const mid = cats.slice(1, isEndTotal ? -1 : undefined).map((name, i) => ({ name, val: nums[i + 1] }))
  const topDriver = mid.reduce((b, c) => (c.val > b.val ? c : b), mid[0] || { name: '-', val: 0 })
  const topDrag = mid.reduce((b, c) => (c.val < b.val ? c : b), mid[0] || { name: '-', val: 0 })
  return {
    layout: 'chart-split', variant: 'chart-left', kicker: sheetName,
    title: en ? `${sheetName}: Net bridge moves from ${formatNumCompact(startVal, unit)} to ${formatNumCompact(endVal, unit)}` : `${sheetName}：核心指标由 ${formatNumCompact(startVal, unit)} 桥接至 ${formatNumCompact(endVal, unit)}`,
    chart: { kind: 'waterfall', categories: cats, series: [{ name: headers[1] || 'Bridge', values: nums }], totalIndices, unit, showValues: true },
    items: [
      { tag: en ? 'TOP DRIVER' : '最大正向拉动', title: topDriver.name, text: `${topDriver.val >= 0 ? '+' : ''}${formatNumCompact(topDriver.val, unit)}` },
      ...(topDrag.val < 0 ? [{ tag: en ? 'TOP DRAG' : '主要负向拖累', title: topDrag.name, text: formatNumCompact(topDrag.val, unit) }] : []),
      { tag: en ? 'NET CHANGE' : '净变动幅度', title: `${endVal >= startVal ? '+' : ''}${formatNumCompact(endVal - startVal, unit)}`, text: startVal !== 0 ? `${(((endVal - startVal) / Math.abs(startVal)) * 100).toFixed(1)}%` : '' },
    ],
    takeaway: en ? `Primary upside comes from ${topDriver.name} (${topDriver.val >= 0 ? '+' : ''}${formatNumCompact(topDriver.val, unit)}).` : `核心增量来自「${topDriver.name}」（${topDriver.val >= 0 ? '+' : ''}${formatNumCompact(topDriver.val, unit)}）。`,
    source: en ? `Source: Sheet "${sheetName}"` : `数据来源：工作表「${sheetName}」`,
  }
}

function buildNumericSheetSlides(sheet, en) {
  const { name: sheetName, bannerTitle, rows } = sheet
  const headers = rows[0], dataRows = rows.slice(1), cols = profileColumns(rows)
  const src = en ? `Source: Sheet "${sheetName}"` : `数据来源：工作表「${sheetName}」`

  if (isSankeySheet(headers, dataRows, cols)) {
    const unit = cols[2].unit
    const items = dataRows.slice(0, 12).map((r, i) => {
      const p = cols[2].parsed[i]
      return { tag: r[0], title: r[1], value: p.ok ? formatNumCompact(p.num, p.unit || unit) : cleanLine(r[2]), ...(r[3] ? { delta: r[3] } : {}) }
    })
    const targets = new Set(dataRows.map((r) => cleanLine(r[1])).filter(Boolean))
    const rootOut = dataRows.reduce((s, r, i) => (!targets.has(cleanLine(r[0])) && cols[2].parsed[i]?.ok ? s + cols[2].parsed[i].num : s), 0)
    const totalFlow = rootOut > 0 ? rootOut : cols[2].parsed.reduce((s, p) => s + (p.ok ? p.num : 0), 0)
    const maxRow = dataRows[cols[2].parsed.reduce((bi, p, i, a) => (p.ok && p.num > (a[bi]?.num ?? -Infinity) ? i : bi), 0)] || dataRows[0]
    return {
      slides: [{
        layout: 'sankey', kicker: sheetName, items, source: src,
        title: en ? `${sheetName}: ${maxRow[0]} → ${maxRow[1]} leads ${formatNumCompact(totalFlow, unit)} total flow` : `${sheetName}：「${maxRow[0]} → ${maxRow[1]}」主导 ${formatNumCompact(totalFlow, unit)} 核心流向`,
        takeaway: en ? `Top flow path is ${maxRow[0]} → ${maxRow[1]} (${maxRow[2]}).` : `最大流量路径为「${maxRow[0]} → ${maxRow[1]}」（${maxRow[2]}）。`,
      }],
      kpiSummary: { label: sheetName, value: formatNumCompact(totalFlow, unit), note: `${maxRow[0]} → ${maxRow[1]}` },
    }
  }

  const gantt = tryBuildGanttSlide(sheetName, headers, dataRows, cols, en)
  if (gantt) return { slides: [gantt], kpiSummary: { label: sheetName, value: String(gantt.items.length), unit: en ? 'tasks' : '项任务', note: gantt.columns.join('·') } }
  const mekko = tryBuildMarimekkoSlide(sheetName, headers, dataRows, cols, en)
  if (mekko) return { slides: [mekko], kpiSummary: null }
  const wf = tryBuildWaterfallSlide(sheetName, headers, dataRows, cols, en)
  if (wf) return { slides: [wf], kpiSummary: { label: sheetName, value: formatNumCompact(cols[1].parsed.at(-1)?.num ?? 0, cols[1].unit), note: wf.takeaway } }

  const catCol = cols.find((c) => !c.isNumeric) || cols[0]
  const numCols = cols.filter((c) => c.isNumeric && c.index !== catCol.index)
  if (numCols.length >= 1) {
    const chartRows = dataRows.slice(0, 12), categories = chartRows.map((r, i) => r[catCol.index] || `#${i + 1}`)
    const primary = numCols[0]
    const colVals = (nc) => chartRows.map((_, i) => (nc.parsed[i]?.ok ? nc.parsed[i].num : 0))
    let chartSpec, kpiDelta = ''

    if (numCols.length >= 2) {
      const [s0, s1] = numCols, v0 = colVals(s0), v1 = colVals(s1)
      const max0 = Math.max(1e-9, ...v0.map(Math.abs)), max1 = Math.max(1e-9, ...v1.map(Math.abs))
      const s0Pct = s0.isPercentCol || s0.headerIsPercent, s1Pct = s1.isPercentCol || s1.headerIsPercent
      if (Math.max(max0 / max1, max1 / max0) > 10 || s0Pct !== s1Pct) {
        const [maj, min, majV, minV] = s0Pct !== s1Pct
          ? (s0Pct ? [s1, s0, v1, v0] : [s0, s1, v0, v1])
          : (max0 >= max1 ? [s0, s1, v0, v1] : [s1, s0, v1, v0])
        chartSpec = {
          kind: 'combo', categories, unit: maj.unit, showValues: categories.length <= 8,
          series: [{ name: maj.header, values: majV, chartKind: 'column' }, { name: min.header, values: minV, chartKind: 'line', secondaryAxis: true }],
        }
        kpiDelta = `${min.header}: ${formatNumCompact(minV.at(-1), min.unit || (min.headerIsPercent ? '%' : ''))}`
      }
    }
    if (!chartSpec) {
      const used = numCols.slice(0, 3)
      const isTime = categories.length >= 4 && categories.every((c) => /^(?:20\d{2}|Q[1-4]|M\d{1,2}|\d{4}[-/]\d{1,2}|\d{1,2}月|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i.test(c))
      const kind = isTime ? 'line' : (categories.length > 7 || categories.some((c) => c.length > 10) ? 'bar' : 'column')
      chartSpec = { kind, categories, series: used.map((nc) => ({ name: nc.header, values: colVals(nc) })), ...(used.length === 1 ? { highlight: 'max' } : {}), unit: primary.unit, showValues: categories.length <= 8 && used.length <= 2 }
    }

    const mainSer = chartSpec.series[0], mainV = mainSer.values
    const maxIdx = mainV.reduce((bi, v, i, a) => (v > a[bi] ? i : bi), 0)
    const minIdx = mainV.reduce((bi, v, i, a) => (v < a[bi] ? i : bi), 0)
    const sum = mainV.reduce((a, b) => a + b, 0), avg = sum / Math.max(1, mainV.length)
    const growth = mainV.length >= 2 && mainV[0] !== 0 ? ((mainV.at(-1) - mainV[0]) / Math.abs(mainV[0])) * 100 : null
    if (!kpiDelta && growth !== null && Number.isFinite(growth)) kpiDelta = `${growth >= 0 ? '+' : ''}${growth.toFixed(1)}%`
    const pUnit = primary.unit || chartSpec.unit || '', titlePfx = bannerTitle || sheetName

    return {
      slides: [
        {
          layout: 'chart-split', variant: 'chart-left', kicker: sheetName, chart: chartSpec,
          title: en ? `${titlePfx}: ${categories[maxIdx]} peaks at ${formatNumCompact(mainV[maxIdx], pUnit)} (avg ${formatNumCompact(avg, pUnit)})` : `${titlePfx}：「${categories[maxIdx]}」以 ${formatNumCompact(mainV[maxIdx], pUnit)} 领跑（均值 ${formatNumCompact(avg, pUnit)}）`,
          items: [
            { tag: en ? 'PEAK' : '最高峰值', title: categories[maxIdx], text: `${mainSer.name}: **${formatNumCompact(mainV[maxIdx], pUnit)}**` },
            { tag: en ? 'LOWEST' : '最低谷值', title: categories[minIdx], text: `${mainSer.name}: ${formatNumCompact(mainV[minIdx], pUnit)}` },
            { tag: en ? 'AVERAGE' : '均值基准', title: formatNumCompact(avg, pUnit), text: growth !== null ? `${en ? 'Period change' : '首末变动'} ${growth >= 0 ? '+' : ''}${growth.toFixed(1)}%` : `${mainV.length} ${en ? 'items' : '项统计'}` },
          ],
          takeaway: en ? `${categories[maxIdx]} outperforms ${categories[minIdx]} by ${formatNumCompact(mainV[maxIdx] - mainV[minIdx], pUnit)}.` : `最高项「${categories[maxIdx]}」高出最低项「${categories[minIdx]}」达 ${formatNumCompact(mainV[maxIdx] - mainV[minIdx], pUnit)}。`,
          source: en ? `Source: Sheet "${sheetName}" (${dataRows.length} rows)` : `数据来源：工作表「${sheetName}」（共 ${dataRows.length} 行）`,
        },
        buildSanitizedTableSlide([headers, ...dataRows], {
          kicker: en ? `${sheetName} · Appendix` : `${sheetName} · 数据明细`,
          title: en ? `${sheetName}: Complete metric breakdown (${dataRows.length} records)` : `${sheetName}：完整结构化明细数据（共 ${dataRows.length} 条）`,
          source: src, maxRows: 15,
        }),
      ],
      kpiSummary: { label: `${sheetName} · ${mainSer.name}`, value: formatNumCompact(primary.isPercentCol ? avg : sum, pUnit), delta: kpiDelta, note: `${en ? 'Peak' : '峰值'}: ${categories[maxIdx]} (${formatNumCompact(mainV[maxIdx], pUnit)})` },
    }
  }

  return {
    slides: [buildSanitizedTableSlide([headers, ...dataRows], {
      kicker: sheetName, title: en ? `${sheetName}: Structured summary (${dataRows.length} entries)` : `${sheetName}：结构化台账总览（共 ${dataRows.length} 条）`, source: src, maxRows: 15,
    })],
    kpiSummary: null,
  }
}

function profileTabularWorkbook(sheets, fileName, en) {
  const baseTitle = cleanLine(fileName.replace(/\.[^.]+$/, '')) || (en ? 'Data Executive Report' : '数据洞察专项汇报')
  const totalRows = sheets.reduce((s, sh) => s + Math.max(0, sh.rows.length - 1), 0)
  const bodySlides = [], kpiItems = []
  for (const sheet of sheets) {
    const p = buildNumericSheetSlides(sheet, en)
    bodySlides.push(...p.slides)
    if (p.kpiSummary && kpiItems.length < 4) kpiItems.push(p.kpiSummary)
  }
  if (kpiItems.length < 2) {
    kpiItems.unshift(
      { label: en ? 'Sheets Analyzed' : '分析工作表数', value: String(sheets.length), unit: en ? 'sheets' : '张', note: sheets.map((s) => s.name).slice(0, 3).join(' · ') },
      { label: en ? 'Data Records' : '总计数据记录', value: String(totalRows), unit: en ? 'rows' : '行', note: fileName },
    )
  }
  const slides = [
    { layout: 'cover', kicker: en ? 'OFFICE DATA INTELLIGENCE' : 'Excel / CSV 智能数据战报', title: baseTitle, subtitle: en ? `${sheets.length} sheet(s) · ${totalRows} data records automatically profiled` : `自动解析 ${sheets.length} 张工作表 · 共 ${totalRows} 条业务数据记录` },
    {
      layout: 'kpi', variant: 'grid', kicker: en ? '01 · Executive Summary' : '01 · 核心指标总览',
      title: en ? `Key highlights across ${sheets.length} dataset(s) and ${totalRows} records` : `核心业务指标汇总（覆盖 ${sheets.length} 张表 / ${totalRows} 条记录）`,
      items: kpiItems.slice(0, 4).map((k) => ({ tag: k.label, title: k.label, value: k.value, ...(k.unit ? { unit: k.unit } : {}), ...(k.delta ? { delta: k.delta, status: k.delta.startsWith('-') ? 'negative' : 'positive' } : {}), ...(k.note ? { text: k.note } : {}) })),
      source: en ? `Source: ${fileName}` : `数据来源：${fileName}`,
    },
    ...bodySlides,
    {
      layout: 'closing', variant: 'cta-cards', kicker: en ? 'NEXT ACTIONS' : '下一步行动建议',
      title: en ? 'Review key anomalies and lock next-cycle targets' : '复核核心峰值异动，明确下阶段行动项',
      subtitle: en ? `Generated directly from ${fileName}` : `基于 ${fileName} 原始数据自动生成`,
      items: [
        { tag: '01', title: en ? 'Verify Peak Drivers' : '复盘峰值动因', text: en ? 'Replicate top-performing segment mechanics' : '提炼领跑分项成功经验并横向复制' },
        { tag: '02', title: en ? 'Address Bottlenecks' : '跟进短板整改', text: en ? 'Inspect trailing rows in appendix tables' : '结合明细附录排查落后项与风险点' },
      ],
    },
  ]
  return { title: baseTitle, language: en ? 'en' : 'zh', slides, _sheets: sheets, stats: { sourceFormat: extname(fileName).slice(1).toLowerCase() || 'xlsx', sheetCount: sheets.length, totalRows, slideCount: slides.length } }
}

// ---------------------------------------------------------------------------
// .docx Word Report Parser
// ---------------------------------------------------------------------------

const mimeFromMagic = (b) => (!b || b.length < 12 ? null : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null)

function extractParagraphRunsMarkdown(pXml) {
  const runs = []
  for (const tok of pXml.matchAll(/<m:oMathPara\b[^>]*>([\s\S]*?)<\/m:oMathPara>|<m:oMath\b[^>]*>([\s\S]*?)<\/m:oMath>|<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
    const mathInner = tok[1] ?? tok[2]
    if (mathInner !== undefined) {
      const f = [...mathInner.matchAll(/<m:t\b[^>]*>([\s\S]*?)<\/m:t>/g)].map((mt) => decodeXml(mt[1])).join('').trim()
      if (f) runs.push({ text: `$${f}$`, bold: false })
      continue
    }
    const rInner = tok[3] || ''
    const isBold = /<w:b\b(?![^>]*w:val=["'](?:0|false)["'])[^>]*\/?>/.test(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/.exec(rInner)?.[1] || '')
    let text = ''
    for (const t of rInner.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/?>|<w:br\b[^>]*\/?>/g)) {
      text += t[0].startsWith('<w:tab') ? ' ' : t[0].startsWith('<w:br') ? '\n' : decodeXml(t[1])
    }
    if (text) runs.push({ text, bold: isBold })
  }
  const merged = []
  for (const r of runs) {
    const last = merged.at(-1)
    if (last && last.bold === r.bold) last.text += r.text
    else merged.push({ ...r })
  }
  const plain = merged.map((r) => r.text).join('').replace(/[ \t]+/g, ' ').trim()
  if (!plain) return { plain: '', markdown: '', isAllBold: false }
  const hasBold = merged.some((r) => r.bold && r.text.trim()), hasNonBold = merged.some((r) => !r.bold && r.text.trim())
  if (!hasBold || !hasNonBold) return { plain, markdown: plain, isAllBold: hasBold && !hasNonBold }
  const md = merged.map((seg) => {
    if (!seg.bold) return seg.text
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(seg.text)
    return m && m[2] ? `${m[1]}**${m[2]}**${m[3]}` : seg.text
  }).join('').replace(/\*\*\s*\*\*/g, '').replace(/[ \t]+/g, ' ').trim()
  return { plain, markdown: md, isAllBold: false }
}

function parseDocxTable(tblInnerXml) {
  const rows = []
  for (const tr of findBalancedElements(tblInnerXml, 'w:tr')) {
    const row = []
    for (const tc of findBalancedElements(tr.innerXml, 'w:tc')) {
      const tcPr = /<w:tcPr\b[^>]*>([\s\S]*?)<\/w:tcPr>/.exec(tc.innerXml)?.[1] || ''
      const span = Math.max(1, Math.min(8, Number(/<w:gridSpan\b[^>]*w:val=["'](\d+)["']/.exec(tcPr)?.[1] || 1)))
      const own = stripXmlRanges(tc.innerXml, findBalancedElements(tc.innerXml, 'w:tbl'))
      const readPs = (xml) => [...xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].map((m) => extractParagraphRunsMarkdown(m[0]).markdown).filter(Boolean)
      let paras = readPs(own)
      if (paras.length === 0 && own !== tc.innerXml) paras = readPs(tc.innerXml)
      row.push(cleanLine(paras.join(' ')))
      for (let g = 1; g < span; g += 1) row.push('')
    }
    if (row.some(Boolean)) rows.push(row)
  }
  if (rows.length < 2) return null
  const maxCols = Math.min(8, Math.max(...rows.map((r) => r.length)))
  return rows.map((r) => [...r.slice(0, maxCols), ...Array(Math.max(0, maxCols - r.length)).fill('')])
}

function parseDocxArchive(bytes, fileName) {
  const zip = openZipArchive(bytes, { maxEntryBytes: MAX_ENTRY_BYTES })
  const docXml = zip.readText('word/document.xml')
  if (!docXml) fail('Word 文档缺失 word/document.xml', 'Invalid .docx: missing word/document.xml')

  const relsMap = parseRelationshipsMap(zip.readText('word/_rels/document.xml.rels'))
  const mediaDataUris = new Map()
  for (const [rid, rel] of relsMap.entries()) {
    const part = resolveZipTarget('word/document.xml', rel.target)
    if (!part) continue
    const imgBytes = zip.readBuffer(part)
    if (!imgBytes || imgBytes.length > MAX_IMAGE_BYTES) continue
    const info = inspectRasterImageBytes(imgBytes, { maxBytes: MAX_IMAGE_BYTES })
    const mime = (info && ['image/png', 'image/jpeg', 'image/webp'].includes(info.mime) ? info.mime : null) || mimeFromMagic(imgBytes)
    if (mime) mediaDataUris.set(rid, { dataUri: `data:${mime};base64,${imgBytes.toString('base64')}`, name: basename(part) })
  }

  const bodyXml = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/.exec(docXml)?.[1] || docXml
  const tblEls = findBalancedElements(bodyXml, 'w:tbl')
  const pEls = findBalancedElements(bodyXml, 'w:p').filter((p) => !p.selfClosing && !tblEls.some((t) => p.start >= t.start && p.end <= t.end))
  const blocks = [...tblEls.map((e) => ({ kind: 'tbl', start: e.start, el: e })), ...pEls.map((e) => ({ kind: 'p', start: e.start, el: e }))].sort((a, b) => a.start - b.start)

  let docTitle = '', docSubtitle = '', inMermaid = false, mermaidBuf = []
  const items = []
  for (const blk of blocks) {
    if (blk.kind === 'tbl') { const rows = parseDocxTable(blk.el.innerXml); if (rows) items.push({ kind: 'table', rows }); continue }
    const pXml = blk.el.outerXml
    const pStyle = /<w:pStyle\b[^>]*w:val=["']([^"']+)["']/.exec(pXml)?.[1] || ''
    const hasListNum = /<w:numPr\b/.test(pXml) || /List/i.test(pStyle)
    const { plain, markdown, isAllBold } = extractParagraphRunsMarkdown(pXml)
    const embedIds = [...pXml.matchAll(/(?:r:embed|r:id)=["']([^"']+)["']/g)].map((m) => mediaDataUris.get(m[1])).filter(Boolean)

    if (inMermaid) {
      if (/^```/.test(plain)) { const code = mermaidBuf.join('\n').trim(); if (code) items.push({ kind: 'mermaid', code }); inMermaid = false; mermaidBuf = [] }
      else if (plain) mermaidBuf.push(plain)
      continue
    }
    if (/^```mermaid\b/i.test(plain)) {
      const rest = plain.replace(/^```mermaid\b/i, '').trim()
      if (rest.endsWith('```')) { const code = rest.slice(0, -3).trim(); if (code) items.push({ kind: 'mermaid', code }) }
      else { inMermaid = true; mermaidBuf = rest ? [rest] : [] }
      continue
    }
    if (/^(?:Title|标题)$/i.test(pStyle) && plain) { if (!docTitle) docTitle = plain; continue }
    if (/^(?:Subtitle|副标题)$/i.test(pStyle) && plain) { if (!docSubtitle) docSubtitle = plain; continue }

    const isH1 = /^(?:Heading\s*1|1|标题\s*1)$/i.test(pStyle) || (/^[一二三四五六七八九十]+、\S+/.test(plain) && plain.length <= 42) || (/^第[一二三四五六七八九十\d]+[章节部分]\s*\S+/.test(plain) && plain.length <= 42)
    const isH2 = /^(?:Heading\s*[23]|[23]|标题\s*[23])$/i.test(pStyle) || (/^（[一二三四五六七八九十]+）\S+/.test(plain) && plain.length <= 44) || (/^\d+(?:\.\d+)?[.、]\s+\S+/.test(plain) && plain.length <= 44 && (isAllBold || !hasListNum))

    if (isH1 && plain) { if (!docTitle && items.length === 0) docTitle = plain; else items.push({ kind: 'h1', text: plain }) }
    else if (isH2 && plain) items.push({ kind: 'h2', text: plain })
    else if (plain) {
      const dispF = /^\$\$([\s\S]+)\$\$$/.exec(plain) || /^\$([^$]+)\$$/.exec(plain)
      if (dispF) items.push({ kind: 'formula', formula: dispF[1].trim() })
      else if (/^(?:flowchart|graph)\s+(?:TD|TB|LR|RL)\b|^sequenceDiagram\b/i.test(plain) && /(?:-->|-.->|->>|-->>)/.test(plain)) items.push({ kind: 'mermaid', code: plain })
      else items.push({ kind: 'para', plain, markdown, isBullet: hasListNum })
    }
    for (const img of embedIds) items.push({ kind: 'image', src: img.dataUri, alt: img.name })
  }
  if (inMermaid && mermaidBuf.length) items.push({ kind: 'mermaid', code: mermaidBuf.join('\n').trim() })

  const title = docTitle || cleanLine(fileName.replace(/\.[^.]+$/, '')) || 'Word Report'
  const en = countCjk([title, docSubtitle, ...items.map((it) => it.text || it.plain || '')].join(' ')) < 6

  const sections = []
  let cur = null
  const makeSec = (heading, level = 2) => ({ title: heading || title, level, bullets: [], tables: [], images: [], mermaids: [], formulas: [] })
  const ensure = () => (cur ||= makeSec(title))
  const flush = () => { if (cur && (cur.bullets.length || cur.tables.length || cur.images.length || cur.mermaids.length || cur.formulas.length || cur.title !== title)) sections.push(cur); cur = null }

  for (const it of items) {
    if (it.kind === 'h1' || it.kind === 'h2') { flush(); cur = makeSec(it.text, it.kind === 'h1' ? 1 : 2) }
    else if (it.kind === 'para') { ensure(); const f = /\$([^$\n]{2,120})\$/.exec(it.plain); if (f && !cur.formulas.length) cur.formulas.push(f[1].trim()); cur.bullets.push(it.markdown) }
    else if (it.kind === 'table') ensure().tables.push(it.rows)
    else if (it.kind === 'image') ensure().images.push({ src: it.src, alt: it.alt })
    else if (it.kind === 'mermaid') ensure().mermaids.push(it.code)
    else if (it.kind === 'formula') ensure().formulas.push(it.formula)
  }
  flush()

  const slides = [{ layout: 'cover', kicker: en ? 'WORD DOCUMENT BRIEF' : 'Word 报告智能成稿', title, subtitle: docSubtitle || (en ? `Synthesized from ${fileName}` : `由 ${fileName} 自动提炼并排版成稿`) }]
  if (sections.length >= 4) slides.push({ layout: 'agenda', variant: 'cards', kicker: en ? 'AGENDA' : '报告目录', title: en ? 'Report structure and key chapters' : '汇报核心章节与论证脉络', bullets: sections.slice(0, 6).map((s) => s.title) })

  sections.forEach((sec, idx) => {
    if (slides.length >= 19) return
    const kicker = `${String(idx + 1).padStart(2, '0')} · ${sec.title.slice(0, 18)}`
    if (sec.formulas.length > 0 && slides.length < 19) slides.push({ layout: 'callout', variant: 'formula', kicker, title: sec.title, formula: sec.formulas[0], bullets: sec.bullets.slice(0, 3) })
    for (const code of sec.mermaids) if (slides.length < 19) slides.push({ layout: 'mermaid', kicker, title: sec.title, mermaid: code })
    if (sec.images.length > 0 && slides.length < 19) {
      slides.push({ layout: 'image-right', variant: 'framed', kicker, title: sec.title, image: { src: sec.images[0].src, alt: sec.images[0].alt || sec.title, fit: 'contain' }, bullets: sec.bullets.slice(0, 4) })
    } else if (sec.bullets.length > 0 && sec.formulas.length === 0) {
      for (let i = 0; i < sec.bullets.length && slides.length < 19; i += 5) {
        slides.push({ layout: 'bullets', kicker, title: i === 0 ? sec.title : `${sec.title} (${Math.floor(i / 5) + 1})`, bullets: sec.bullets.slice(i, i + 5) })
      }
    }
    for (const tbl of sec.tables) if (slides.length < 19) slides.push(buildSanitizedTableSlide(tbl, { kicker, title: sec.title, maxRows: 8 }))
  })

  if (slides.length < 4 && sections.length === 0) slides.push({ layout: 'statement', kicker: '01', title, subtitle: docSubtitle || fileName })
  slides.push({
    layout: 'closing', variant: 'cta-cards', kicker: en ? 'NEXT STEPS' : '总结与后续行动',
    title: en ? 'Key conclusions and recommended next actions' : '核心结论确认与下一步推进计划',
    subtitle: en ? `Source document: ${fileName}` : `原始文档：${fileName}`,
    items: sections.slice(0, 3).map((s, i) => ({ tag: `0${i + 1}`, title: s.title, text: s.bullets[0] ? cleanLine(s.bullets[0].replace(/\*\*/g, '')).slice(0, 60) : '' })),
  })

  const promoted = promoteMarkdownSlides(slides, { explicitSmartLayout: true })
  return {
    title, language: en ? 'en' : 'zh', slides: promoted, _rawSections: sections, _embeddedMedia: [...mediaDataUris.values()],
    stats: { sourceFormat: 'docx', sectionCount: sections.length, tableCount: items.filter((i) => i.kind === 'table').length, imageCount: mediaDataUris.size, mermaidCount: items.filter((i) => i.kind === 'mermaid').length, slideCount: promoted.length },
  }
}

// ---------------------------------------------------------------------------
// Zero-dep Pure-Node .pdf Text & Section Extractor (FlateDecode + BT/ET + CMap)
// ---------------------------------------------------------------------------

function decodeUtf16BeBytes(bytes) {
  let out = ''
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1])
  return out
}

const PDF_ESC_MAP = { n: 0x0a, r: 0x0d, t: 0x09, b: 0x08, f: 0x0c }

function decodePdfLiteralString(raw) {
  const bytes = []
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1]
      if (PDF_ESC_MAP[next] !== undefined) { bytes.push(PDF_ESC_MAP[next]); i += 1 }
      else if (next === '\r' || next === '\n') { i += 1; if (next === '\r' && raw[i + 1] === '\n') i += 1 }
      else if (next >= '0' && next <= '7') {
        let oct = next
        if (raw[i + 2] >= '0' && raw[i + 2] <= '7') { oct += raw[i + 2]; if (raw[i + 3] >= '0' && raw[i + 3] <= '7') oct += raw[i + 3] }
        bytes.push(Number.parseInt(oct, 8) & 0xff); i += oct.length
      } else { bytes.push(next.charCodeAt(0) & 0xff); i += 1 }
    } else bytes.push(ch.charCodeAt(0) & 0xff)
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return decodeUtf16BeBytes(bytes.slice(2))
  const buf = Buffer.from(bytes), utf8 = buf.toString('utf8')
  return utf8.includes('\uFFFD') ? buf.toString('latin1') : utf8
}

function decodePdfHexString(hexRaw, cmap) {
  const cleanHex = String(hexRaw ?? '').replace(/[^0-9A-Fa-f]/g, '')
  if (!cleanHex) return ''
  const padded = cleanHex.length % 2 === 1 ? cleanHex + '0' : cleanHex
  const bytes = []
  for (let i = 0; i < padded.length; i += 2) bytes.push(Number.parseInt(padded.slice(i, i + 2), 16))
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return decodeUtf16BeBytes(bytes.slice(2))
  if (cmap && cmap.size > 0) {
    for (const step of padded.length % 4 === 0 ? [4, 2] : [2]) {
      let mapped = '', hits = 0
      for (let i = 0; i < padded.length; i += step) {
        const key = padded.slice(i, i + step).toUpperCase()
        if (cmap.has(key)) { mapped += cmap.get(key); hits += 1 }
      }
      if (hits > 0) return mapped
    }
  }
  if (bytes.length >= 2 && bytes.length % 2 === 0 && bytes.some((b, idx) => idx % 2 === 0 && b >= 0x4e && b <= 0x9f)) return decodeUtf16BeBytes(bytes)
  const buf = Buffer.from(bytes), utf8 = buf.toString('utf8')
  return utf8.includes('\uFFFD') ? buf.toString('latin1') : utf8
}

function parseToUnicodeCmap(text, cmap) {
  for (const m of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of m[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const dst = decodePdfHexString('FEFF' + p[2], null)
      if (dst) cmap.set(p[1].toUpperCase(), dst)
    }
  }
  for (const m of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const arr of m[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g)) {
      const st = Number.parseInt(arr[1], 16), en = Number.parseInt(arr[2], 16), w = arr[1].length
      const targets = [...arr[3].matchAll(/<([0-9A-Fa-f]+)>/g)].map((t) => decodePdfHexString('FEFF' + t[1], null))
      if (Number.isFinite(st) && Number.isFinite(en) && en >= st && en - st <= 512) {
        for (let i = 0; i <= en - st && i < targets.length; i += 1) if (targets[i]) cmap.set((st + i).toString(16).toUpperCase().padStart(w, '0'), targets[i])
      }
    }
    for (const rng of m[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const st = Number.parseInt(rng[1], 16), en = Number.parseInt(rng[2], 16), dst = Number.parseInt(rng[3], 16), w = rng[1].length
      if (Number.isFinite(st) && Number.isFinite(en) && en >= st && en - st <= 256) {
        for (let c = st; c <= en; c += 1) cmap.set(c.toString(16).toUpperCase().padStart(w, '0'), String.fromCodePoint(dst + (c - st)))
      }
    }
  }
}

function scanPdfBalancedParen(str, openIdx) {
  let depth = 1, i = openIdx + 1
  while (i < str.length && depth > 0) {
    if (str[i] === '\\') { i += 2; continue }
    if (str[i] === '(') depth += 1
    else if (str[i] === ')') depth -= 1
    i += 1
  }
  return { literal: str.slice(openIdx + 1, i - 1), nextIdx: i }
}

function extractLinesFromPdfContent(contentStr, cmapContext) {
  const lines = []
  let current = ''
  const defaultCmap = cmapContext instanceof Map ? cmapContext : (cmapContext?.defaultCmap || null)
  const resolveFontCmap = (fontName) => {
    if (!cmapContext || cmapContext instanceof Map) return defaultCmap
    if (fontName && cmapContext.byFontName?.has(fontName)) return cmapContext.byFontName.get(fontName)
    if (fontName && cmapContext.orderedCmaps?.length > 1) {
      const nm = /(\d+)$/.exec(fontName)
      const idx = nm ? Number(nm[1]) - 1 : -1
      if (idx >= 0 && idx < cmapContext.orderedCmaps.length) return cmapContext.orderedCmaps[idx]
    }
    return defaultCmap
  }
  let activeCmap = defaultCmap
  const flush = () => {
    const cleaned = current.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (cleaned.length >= 2) lines.push(cleaned)
    current = ''
  }

  const btBlocks = [...contentStr.matchAll(/BT\b([\s\S]*?)\bET\b/g)].map((m) => m[1])
  for (const block of btBlocks.length ? btBlocks : [contentStr]) {
    for (let i = 0; i < block.length;) {
      const ch = block[i]
      if (ch === '/') {
        const tf = /^\/([A-Za-z0-9._+-]+)\s+[-+]?\d*(?:\.\d+)?\s+Tf\b/.exec(block.slice(i, i + 48))
        if (tf) { activeCmap = resolveFontCmap(tf[1]); i += tf[0].length; continue }
        i += 1
      } else if (ch === '(') {
        const { literal, nextIdx } = scanPdfBalancedParen(block, i)
        const after = block.slice(nextIdx, nextIdx + 12)
        if (/^\s*(?:Tj|'|")/.test(after)) { current += decodePdfLiteralString(literal); if (/^\s*(?:'|")/.test(after)) flush() }
        i = nextIdx
      } else if (ch === '<' && block[i + 1] !== '<') {
        const end = block.indexOf('>', i + 1)
        if (end > i) {
          if (/^\s*(?:Tj|'|")/.test(block.slice(end + 1, end + 12))) current += decodePdfHexString(block.slice(i + 1, end), activeCmap)
          i = end + 1
        } else i += 1
      } else if (ch === '[') {
        let j = i + 1, chunk = ''
        while (j < block.length && block[j] !== ']') {
          if (block[j] === '(') { const r = scanPdfBalancedParen(block, j); chunk += decodePdfLiteralString(r.literal); j = r.nextIdx }
          else if (block[j] === '<' && block[j + 1] !== '<') {
            const hEnd = block.indexOf('>', j + 1)
            if (hEnd > j) { chunk += decodePdfHexString(block.slice(j + 1, hEnd), activeCmap); j = hEnd + 1 } else j += 1
          } else if (block[j] === '-' || (block[j] >= '0' && block[j] <= '9')) {
            const nm = /^-?\d+(?:\.\d+)?/.exec(block.slice(j))
            if (nm) { if (Number(nm[0]) <= -180 && chunk && !chunk.endsWith(' ')) chunk += ' '; j += nm[0].length } else j += 1
          } else j += 1
        }
        if (/^\s*TJ\b/.test(block.slice(j + 1, j + 10))) current += chunk
        i = j + 1
      } else if (ch === 'T' && '*dDm'.includes(block[i + 1] || '') && (i === 0 || /\s/.test(block[i - 1])) && (i + 2 >= block.length || /\s/.test(block[i + 2]))) {
        if (current.trim()) flush()
        i += 2
      } else i += 1
    }
    flush()
  }
  return lines
}

function isPdfEncrypted(nonStream) {
  const encRef = /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/
  return /trailer\s*<<[\s\S]*?\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(nonStream) ||
    /\/Type\s*\/XRef\b[\s\S]*?\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(nonStream) ||
    (/\/Filter\s*\/Standard\b[\s\S]*?\/O\s*[<(]/.test(nonStream) && encRef.test(nonStream))
}

export function extractPdfText(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  if (!buf.subarray(0, Math.min(1024, buf.length)).toString('latin1').includes('%PDF-')) fail('无效的 PDF 文件头（缺少 %PDF- 标识）', 'Invalid PDF header')
  const latin = buf.toString('latin1')
  const nonStream = latin.replace(/stream\r?\n[\s\S]*?endstream/g, 'stream endstream')
  if (isPdfEncrypted(nonStream)) fail('当前 PDF 已加密，暂不支持直接解析加密 PDF，请先解除密码保护后重试', 'Encrypted PDF is not supported')

  const titleLit = /\/Title\s*\(([^()]{1,240})\)/.exec(latin), titleHex = /\/Title\s*<([0-9A-Fa-f]{4,480})>/.exec(latin)
  const docTitle = titleLit ? cleanLine(decodePdfLiteralString(titleLit[1])) : titleHex ? cleanLine(decodePdfHexString(titleHex[1], null)) : ''

  const fontObjToUni = new Map(), fontNameToObj = new Map()
  for (const om of nonStream.matchAll(/(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g)) {
    const tu = /\/ToUnicode\s+(\d+)\s+\d+\s+R\b/.exec(om[2])
    if (tu) fontObjToUni.set(Number(om[1]), Number(tu[1]))
  }
  for (const fm of nonStream.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
    for (const ref of fm[1].matchAll(/\/([A-Za-z0-9._+-]+)\s+(\d+)\s+\d+\s+R\b/g)) if (!fontNameToObj.has(ref[1])) fontNameToObj.set(ref[1], Number(ref[2]))
  }

  const decodedStreams = [], defaultCmap = new Map(), cmapByObjId = new Map(), orderedCmaps = []
  const streamTok = Buffer.from('stream'), endTok = Buffer.from('endstream')
  for (let pos = 0; pos < buf.length;) {
    const sIdx = buf.indexOf(streamTok, pos)
    if (sIdx < 0) break
    if (sIdx > 0 && buf[sIdx - 1] === 0x64) { pos = sIdx + 6; continue }
    let dataStart = sIdx + 6
    if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) dataStart += 2
    else if (buf[dataStart] === 0x0a) dataStart += 1
    else { pos = sIdx + 6; continue }
    const eIdx = buf.indexOf(endTok, dataStart)
    if (eIdx < 0) break
    let dataEnd = eIdx
    while (dataEnd > dataStart && (buf[dataEnd - 1] === 0x0a || buf[dataEnd - 1] === 0x0d)) dataEnd -= 1

    const dictWin = buf.subarray(Math.max(0, sIdx - 420), sIdx).toString('latin1')
    const objMatches = [...dictWin.matchAll(/(\d+)\s+\d+\s+obj\b/g)]
    const streamObjId = objMatches.length ? Number(objMatches.at(-1)[1]) : -1
    if (!/\/Subtype\s*\/Image\b/.test(dictWin) && dataEnd > dataStart && dataEnd - dataStart <= MAX_ENTRY_BYTES) {
      let outBuf = buf.subarray(dataStart, dataEnd)
      if (/\/FlateDecode\b/.test(dictWin)) {
        try { outBuf = inflateSync(outBuf, { maxOutputLength: MAX_ENTRY_BYTES }) }
        catch { try { outBuf = inflateRawSync(outBuf, { maxOutputLength: MAX_ENTRY_BYTES }) } catch { outBuf = null } }
      }
      if (outBuf && outBuf.length > 0) {
        const textStr = outBuf.toString('latin1')
        if (textStr.includes('beginbfchar') || textStr.includes('beginbfrange')) {
          const single = new Map()
          parseToUnicodeCmap(textStr, single)
          if (single.size > 0) {
            orderedCmaps.push(single)
            if (streamObjId >= 0) cmapByObjId.set(streamObjId, single)
            for (const [k, v] of single) if (!defaultCmap.has(k)) defaultCmap.set(k, v)
          }
        } else if (textStr.includes('BT') || textStr.includes('Tj') || textStr.includes('TJ')) decodedStreams.push(textStr)
      }
    }
    pos = eIdx + 9
  }

  const byFontName = new Map()
  for (const [fName, fObjId] of fontNameToObj) {
    const uniId = fontObjToUni.get(fObjId)
    if (uniId !== undefined && cmapByObjId.has(uniId)) byFontName.set(fName, cmapByObjId.get(uniId))
  }
  const cmapContext = { defaultCmap, byFontName, orderedCmaps }
  const deduped = []
  for (const s of decodedStreams) {
    for (const line of extractLinesFromPdfContent(s, cmapContext)) {
      if (line && deduped.at(-1) !== line) deduped.push(line)
    }
  }
  return { title: docTitle, lines: deduped, streamCount: decodedStreams.length }
}

function isLikelyPdfHeading(line, prevBlankOrStart) {
  const s = cleanLine(line)
  if (s.length < 3 || s.length > 52 || /[。！？.!?；;]$/.test(s)) return false
  if (/^(?:[一二三四五六七八九十]+[、.．]|第[一二三四五六七八九十\d]+[章节部分]|\d+(?:\.\d+)?[\s、.．]|Chapter\s+\d+|Section\s+\d+|Part\s+\d+)/i.test(s)) return true
  return prevBlankOrStart && s.length <= 32 && !/[,，:：]/.test(s)
}

function parsePdfDocument(bytes, fileName, langHint) {
  const { title: metaTitle, lines } = extractPdfText(bytes)
  if (lines.length === 0) fail('未在 PDF 中检测到可提取文本（可能为纯扫描图片 PDF，请先 OCR 转换为文本或 Word/Markdown 后再导入）', 'No extractable text found in PDF (likely scanned image PDF)')
  const en = langHint ? langHint === 'en' : countCjk([metaTitle, ...lines.slice(0, 30)].join(' ')) < 4
  const fallbackTitle = cleanLine(fileName.replace(/\.[^.]+$/, '')) || (en ? 'PDF Presentation' : 'PDF 报告汇报')
  const firstLine = lines[0] || ''
  const title = (metaTitle && metaTitle.length >= 2 && metaTitle.length <= 80) ? metaTitle : (firstLine.length >= 4 && firstLine.length <= 56 && !/[。！？.!?]$/.test(firstLine) ? firstLine : fallbackTitle)
  const bodyLines = title === firstLine ? lines.slice(1) : lines

  const sections = []
  let current = null
  for (let i = 0; i < bodyLines.length; i += 1) {
    const line = bodyLines[i]
    if (isLikelyPdfHeading(line, i === 0 || (current && current.bullets.length >= 4))) {
      if (current && current.bullets.length > 0) sections.push(current)
      current = { title: line, bullets: [] }
    } else {
      current ||= { title: en ? 'Executive Highlights' : '核心要点提炼', bullets: [] }
      current.bullets.push(line)
      if (current.bullets.length >= 6 && i + 1 < bodyLines.length) { sections.push(current); current = null }
    }
  }
  if (current && current.bullets.length > 0) sections.push(current)

  const slides = [{ layout: 'cover', kicker: en ? 'PDF BRIEFING' : 'PDF 报告拆解', title, subtitle: en ? `Synthesized from ${fileName} (${sections.length} key sections)` : `自动提取自 ${fileName}（共提炼 ${sections.length} 组核心章节）` }]
  if (sections.length >= 3) {
    slides.push({ layout: 'agenda', kicker: en ? 'AGENDA' : '内容结构', title: en ? 'Report Structure & Key Findings' : '文档核心章节与脉络总览', items: sections.slice(0, 6).map((sec, i) => ({ tag: String(i + 1).padStart(2, '0'), title: sec.title.slice(0, 40), text: sec.bullets[0]?.slice(0, 56) || '' })) })
  }
  for (let i = 0; i < sections.length && slides.length < 18; i += 1) {
    slides.push({ layout: 'bullets', kicker: String(i + 1).padStart(2, '0'), title: sections[i].title, bullets: sections[i].bullets.slice(0, 5), source: fileName })
  }
  slides.push({
    layout: 'closing', variant: 'cta-cards', kicker: en ? 'SUMMARY' : '核心结论与行动',
    title: en ? 'Key conclusions and recommended next actions' : '核心结论复盘与下一步推进计划',
    subtitle: en ? `Source PDF: ${fileName}` : `原始 PDF 文档：${fileName}`,
    items: sections.slice(0, 3).map((s, i) => ({ tag: `0${i + 1}`, title: s.title.slice(0, 36), text: s.bullets[0]?.slice(0, 56) || '' })),
  })

  const promoted = promoteMarkdownSlides(slides, { explicitSmartLayout: true })
  return { title, language: en ? 'en' : 'zh', slides: promoted, _rawSections: sections, stats: { sourceFormat: 'pdf', lineCount: lines.length, sectionCount: sections.length, slideCount: promoted.length } }
}

// ---------------------------------------------------------------------------
// Zero-dep Pure-Node .html / .htm Report & Slide Deck Extractor (XSS/SSRF-safe)
// ---------------------------------------------------------------------------

const HTML_NAMED_ENTITIES = {
  nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rarr: '→', larr: '←', times: '×', plusmn: '±',
  copy: '©', reg: '®', trade: '™', yen: '¥', euro: '€', pound: '£', bull: '•', middot: '·',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', laquo: '«', raquo: '»',
}
const decodeHtml = (s) => decodeXml(String(s ?? '').replace(/&([a-zA-Z]+);/g, (m, k) => HTML_NAMED_ENTITIES[k] ?? m))
const htmlText = (frag) => cleanLine(decodeHtml(String(frag ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<\/(?:p|div|li|tr|h[1-6]|section|article)>/gi, ' ').replace(/<[^>]+>/g, '')))
const htmlInlineMd = (frag) => cleanLine(decodeHtml(
  String(frag ?? '')
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _t, inner) => { const t = cleanLine(inner.replace(/<[^>]+>/g, '')); return t ? `**${t}**` : '' })
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ''),
))
const htmlAttr = (openTag, name) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(openTag)
  return m ? decodeHtml(m[1] ?? m[2] ?? m[3] ?? '').trim() : ''
}

function topLevelHtmlElements(html, tag) {
  const all = findBalancedElements(html, tag)
  if (all.length <= 1) return all
  const out = []
  let lastEnd = -1
  for (const el of all) {
    if (el.start >= lastEnd) { out.push(el); lastEnd = el.end }
  }
  return out
}

function extractSafeHtmlImages(frag, baseDir, seenMap) {
  const imgs = []
  const re = /<img\b[^>]*>/gi
  let m
  while ((m = re.exec(frag)) !== null && imgs.length < 6) {
    const src = htmlAttr(m[0], 'src'), alt = cleanLine(htmlAttr(m[0], 'alt')).slice(0, 120)
    if (!src) continue
    if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(src)) {
      const b64 = src.split(',')[1] || ''
      const buf = Buffer.from(b64, 'base64')
      if (!buf.length || buf.length > MAX_IMAGE_BYTES) continue
      const info = inspectRasterImageBytes(buf)
      if (!info?.mime) continue
      const uri = `data:${info.mime};base64,${buf.toString('base64')}`
      if (!seenMap.has(uri)) seenMap.set(uri, { name: `html-img-${seenMap.size + 1}.${info.ext}`, dataUri: uri })
      imgs.push({ src: uri, alt })
      continue
    }
    if (!baseDir || /^(?:https?:|file:|javascript:|data:|\/\/|[a-zA-Z]:|\/|\\)/i.test(src)) continue
    const cleanRel = src.split(/[?#]/)[0].trim()
    if (!cleanRel || cleanRel.includes('..') || cleanRel.includes('\\')) continue
    const resolved = resolve(baseDir, cleanRel)
    const rootPrefix = baseDir.endsWith(sep) ? baseDir : baseDir + sep
    if (!resolved.startsWith(rootPrefix)) continue
    try {
      const st = lstatSync(resolved)
      if (!st.isFile() || st.isSymbolicLink() || st.size <= 0 || st.size > MAX_IMAGE_BYTES) continue
      const buf = readFileSync(resolved)
      const info = inspectRasterImageBytes(buf)
      if (!info?.mime) continue
      const uri = `data:${info.mime};base64,${buf.toString('base64')}`
      if (!seenMap.has(uri)) seenMap.set(uri, { name: basename(resolved), dataUri: uri })
      imgs.push({ src: uri, alt: alt || basename(resolved, extname(resolved)) })
    } catch { /* skip unreadable relative asset */ }
  }
  return imgs
}

function parseHtmlTable(tableXml) {
  const rows = []
  for (const tr of topLevelHtmlElements(tableXml, 'tr')) {
    const cells = []
    const cellRe = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi
    let cm
    while ((cm = cellRe.exec(tr.innerXml)) !== null) cells.push(htmlText(cm[2]))
    if (cells.some(Boolean)) rows.push(cells)
  }
  return sanitizeImportedTable(rows).rows
}

const KPI_VAL_RE = /^[¥$€£+\-≈~]?\d[\d.,]*(?:\s*(?:%|pp|亿|万|千万|亿元|万元|千|k|M|B|T|x|倍|ms|s|小时|天|周|月|个月|年|元|台|家|万台|k\$))?$/i

function extractHtmlKpiItems(blockHtml) {
  const candidates = [...topLevelHtmlElements(blockHtml, 'div'), ...topLevelHtmlElements(blockHtml, 'li'), ...topLevelHtmlElements(blockHtml, 'article')]
  const extractPair = (inner) => {
    const parts = []
    const childRe = /<(div|span|p|strong|b|h[3-6]|dt|dd)\b[^>]*>([\s\S]*?)<\/\1>/gi
    let cm
    while ((cm = childRe.exec(inner)) !== null && parts.length < 4) {
      if (/<(?:div|table|ul|ol|section)\b/i.test(cm[2])) continue
      const txt = htmlText(cm[2])
      if (txt) parts.push(txt)
    }
    if (parts.length < 2) return null
    const valIdx = parts.findIndex((p) => p.length <= 24 && KPI_VAL_RE.test(p))
    if (valIdx < 0) return null
    const value = parts[valIdx]
    const rest = parts.filter((_, idx) => idx !== valIdx)
    const labelRaw = rest[0] || ''
    const deltaMatch = /\(([+\-]\d[^)]{0,20})\)/.exec(labelRaw)
    const title = cleanLine(labelRaw.replace(/\([^)]*\)/, '')).slice(0, 32)
    const text = cleanLine([deltaMatch?.[1] || '', rest.slice(1).join(' · ')].filter(Boolean).join(' · ')).slice(0, 64)
    return title ? { value, title, ...(text ? { text } : {}) } : null
  }
  const items = []
  for (const c of candidates) {
    if (items.length >= 6) break
    const hasKpiHint = /\b(kpi|metric|stat|figure|highlight)\b/i.test(c.attrs || '')
    const pair = extractPair(c.innerXml)
    if (pair && (hasKpiHint || candidates.length >= 2)) items.push(pair)
  }
  return items.length >= 2 ? items.slice(0, 4) : []
}

function splitHtmlIntoBlocks(bodyHtml) {
  const secEls = topLevelHtmlElements(bodyHtml, 'section')
  if (secEls.length >= 2) {
    const flat = []
    for (const s of secEls) {
      const innerSecs = topLevelHtmlElements(s.innerXml, 'section')
      if (innerSecs.length >= 2) flat.push(...innerSecs.map((x) => x.innerXml))
      else flat.push(s.innerXml)
    }
    return flat
  }
  const slideDivs = topLevelHtmlElements(bodyHtml, 'div').filter((d) => /\b(slide|page|panel|section|card-group)\b|data-slide/i.test(d.attrs || ''))
  if (slideDivs.length >= 2) return slideDivs.map((d) => d.innerXml)
  const articles = topLevelHtmlElements(bodyHtml, 'article')
  if (articles.length >= 2) return articles.map((a) => a.innerXml)
  const headingSplit = bodyHtml.split(/(?=<h[123]\b[^>]*>)/i).map((x) => x.trim()).filter((x) => htmlText(x).length > 0)
  return headingSplit.length ? headingSplit : [bodyHtml]
}

export function parseHtmlDocument(bytes, fileName = 'document.html', langHint, baseDir) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  if (!buf.length || buf.includes(0)) fail('HTML 文件为空或包含非法二进制内容', 'HTML file is empty or contains invalid binary bytes')
  const rawHtml = buf.toString('utf8')
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(rawHtml)
  const metaTitle = titleMatch ? htmlText(titleMatch[1]) : ''

  const cleaned = rawHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|iframe|object|embed|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:iframe|object|embed|meta|link)\b[^>]*\/?>/gi, '')
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(cleaned)
  const bodyHtml = bodyMatch ? bodyMatch[1] : cleaned.replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, '')
  const plainAll = htmlText(bodyHtml)
  if (!plainAll) fail('HTML 文件中未检测到可提取的正文内容', 'No extractable text found in HTML document')

  const en = langHint ? langHint === 'en' : countCjk(`${metaTitle} ${plainAll.slice(0, 1200)}`) < 4
  const fallbackTitle = cleanLine(fileName.replace(/\.[^.]+$/, '')) || (en ? 'HTML Presentation' : 'HTML 文档汇报')
  const blocks = splitHtmlIntoBlocks(bodyHtml)
  const mediaMap = new Map(), rawSections = [], htmlSheets = [], slides = []
  let coverTitle = metaTitle || fallbackTitle, coverKicker = en ? 'HTML IMPORT' : 'HTML 文档智能转译', coverSubtitle = ''
  let kpiCount = 0, tableCount = 0

  blocks.forEach((blk, idx) => {
    const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(blk)
    const h2 = /<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(blk)
    const h3 = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(blk)
    const heading = htmlText((h1 || h2 || h3)?.[1] || '')
    const imgs = extractSafeHtmlImages(blk, baseDir, mediaMap)

    // Detect Hero / Cover block (first block with <h1> and no table/list/KPI grid)
    if (idx === 0 && h1 && !/<table\b|<ul\b|<ol\b/i.test(blk) && extractHtmlKpiItems(blk).length === 0) {
      const h1Text = htmlText(h1[1])
      if (h1Text) coverTitle = h1Text
      const ps = topLevelHtmlElements(blk, 'p').map((p) => htmlText(p.innerXml)).filter(Boolean)
      const beforeH1 = blk.slice(0, h1.index)
      const preP = topLevelHtmlElements(beforeH1, 'p').map((p) => htmlText(p.innerXml)).filter(Boolean)[0]
      if (preP && preP.length <= 60) coverKicker = preP
      const afterPs = ps.filter((p) => p !== preP)
      if (afterPs.length) coverSubtitle = afterPs[0].slice(0, 110)
      return
    }

    const tableEls = topLevelHtmlElements(blk, 'table')
    const tables = tableEls.map((t) => parseHtmlTable(t.outerXml)).filter((rows) => rows.length >= 2 && rows[0].length >= 2)
    const blkNoTables = stripXmlRanges(blk, tableEls)
    const pres = topLevelHtmlElements(blkNoTables, 'pre')
    const quotes = topLevelHtmlElements(blkNoTables, 'blockquote').map((q) => htmlText(q.innerXml)).filter(Boolean)
    const kpiItems = tables.length === 0 ? extractHtmlKpiItems(blkNoTables) : []

    const listItems = []
    for (const li of topLevelHtmlElements(blkNoTables, 'li')) {
      const md = htmlInlineMd(li.innerXml)
      if (md) listItems.push(md)
    }
    const blkNoLists = stripXmlRanges(blkNoTables, [...topLevelHtmlElements(blkNoTables, 'ul'), ...topLevelHtmlElements(blkNoTables, 'ol'), ...pres, ...topLevelHtmlElements(blkNoTables, 'blockquote')])
    const paras = kpiItems.length ? [] : topLevelHtmlElements(blkNoLists, 'p').map((p) => htmlInlineMd(p.innerXml)).filter(Boolean)
    const bullets = [...listItems, ...paras].filter((b) => b && b !== heading)

    const secTitle = heading || (kpiItems.length ? (en ? 'Key Performance Metrics' : '核心经营指标总览') : tables.length ? (en ? 'Data Breakdown & Trends' : '核心数据与趋势分析') : (en ? `Section ${idx + 1}` : `核心要点 ${idx + 1}`))
    rawSections.push({ title: secTitle, level: h1 ? 1 : 2, bullets, tables, images: imgs, mermaids: [], formulas: [] })
    const kicker = `${String(rawSections.length).padStart(2, '0')} · ${secTitle.slice(0, 18)}`

    if (kpiItems.length >= 2 && slides.length < 18) {
      kpiCount += kpiItems.length
      slides.push({ layout: 'kpi', kicker, title: secTitle, items: kpiItems, source: fileName })
    }
    for (const rows of tables) {
      if (slides.length >= 18) break
      tableCount += 1
      const cols = profileColumns(rows)
      if (rows.length >= 3 && cols.some((c) => c.isNumeric)) {
        const sheet = { name: secTitle.slice(0, 40), bannerTitle: '', rows }
        htmlSheets.push(sheet)
        const chartSlides = buildNumericSheetSlides(sheet, en).slides
        if (chartSlides.length) {
          slides.push({ ...chartSlides[0], kicker: secTitle.slice(0, 40), title: heading || chartSlides[0].title, source: fileName })
          continue
        }
      }
      slides.push(buildSanitizedTableSlide(rows, { kicker, title: secTitle, source: fileName, maxRows: 8 }))
    }
    for (const pre of pres) {
      if (slides.length >= 18) break
      const codeText = decodeHtml(pre.innerXml.replace(/<[^>]+>/g, '')).trim()
      const langM = /language-([a-z0-9_+-]+)/i.exec(pre.outerXml.slice(0, 200))
      if (codeText) slides.push({ layout: 'code', kicker, title: secTitle, code: codeText.slice(0, 2000), ...(langM ? { language: langM[1] } : {}), source: fileName })
    }
    if (quotes.length && slides.length < 18) {
      slides.push({ layout: 'quote', kicker, title: secTitle, text: quotes[0].slice(0, 260), source: fileName })
    }

    const structuredCards = listItems.length >= 2 && listItems.length <= 6
      ? listItems.map((it, ci) => {
          const m = /^\*\*([^*]{1,36})\*\*\s*[:：\-—]?\s*(.*)$/.exec(it)
          return m && m[2] ? { tag: `0${ci + 1}`, title: m[1].trim(), text: m[2].trim().slice(0, 96) } : null
        }).filter(Boolean)
      : []

    if (structuredCards.length >= Math.ceil(listItems.length * 0.6) && structuredCards.length >= 2 && slides.length < 18) {
      slides.push({ layout: 'cards', variant: 'pillars', kicker, title: secTitle, items: structuredCards, source: fileName })
    } else if (imgs.length && bullets.length && slides.length < 18) {
      slides.push({ layout: 'image-right', variant: 'framed', kicker, title: secTitle, image: { src: imgs[0].src, alt: imgs[0].alt || secTitle, fit: 'contain' }, bullets: bullets.slice(0, 4), source: fileName })
    } else if (bullets.length && slides.length < 18) {
      for (let i = 0; i < bullets.length && slides.length < 18; i += 5) {
        slides.push({ layout: 'bullets', kicker, title: i === 0 ? secTitle : `${secTitle} (${Math.floor(i / 5) + 1})`, bullets: bullets.slice(i, i + 5), source: fileName })
      }
    } else if (imgs.length && !tables.length && !kpiItems.length && slides.length < 18) {
      slides.push({ layout: 'image', variant: 'framed', kicker, title: secTitle, image: { src: imgs[0].src, alt: imgs[0].alt || secTitle, fit: 'contain' }, source: fileName })
    }
  })

  if (!slides.length) slides.push({ layout: 'bullets', kicker: '01', title: coverTitle, bullets: plainAll.split(/[。！？\n]+/).map(cleanLine).filter(Boolean).slice(0, 5), source: fileName })

  const deckSlides = [
    { layout: 'cover', kicker: coverKicker, title: coverTitle, subtitle: coverSubtitle || (en ? `Converted natively from ${fileName}` : `由 ${fileName} 原生解析并排版成稿`) },
    ...(rawSections.length >= 5 ? [{ layout: 'agenda', variant: 'cards', kicker: en ? 'AGENDA' : '内容结构', title: en ? 'Document structure and highlights' : '核心章节与内容脉络', bullets: rawSections.slice(0, 6).map((s) => s.title) }] : []),
    ...slides,
    {
      layout: 'closing', variant: 'cta-cards', kicker: en ? 'SUMMARY' : '总结与后续推进',
      title: en ? 'Key conclusions and recommended next actions' : '核心结论确认与下一步推进计划',
      subtitle: en ? `Source HTML: ${fileName}` : `原始 HTML 文档：${fileName}`,
      items: rawSections.slice(0, 3).map((s, i) => ({ tag: `0${i + 1}`, title: s.title.slice(0, 36), text: s.bullets[0] ? cleanLine(s.bullets[0].replace(/\*\*/g, '')).slice(0, 60) : '' })),
    },
  ]

  const promoted = promoteMarkdownSlides(deckSlides, { explicitSmartLayout: true })
  return {
    title: coverTitle, language: en ? 'en' : 'zh', slides: promoted, _rawSections: rawSections,
    ...(htmlSheets.length ? { _sheets: htmlSheets } : {}),
    _embeddedMedia: [...mediaMap.values()],
    stats: { sourceFormat: 'html', sectionCount: rawSections.length, tableCount, kpiCount, imageCount: mediaMap.size, slideCount: promoted.length },
  }
}

// ---------------------------------------------------------------------------
// Zero-dep Local Image Inspector & Natural-Language Instructions Parser
// ---------------------------------------------------------------------------

const PORTRAIT_HINT_RE = /(?:team|founder|ceo|cto|people|person|portrait|avatar|staff|speaker|headshot|团队|合影|人像|人物|头像|嘉宾|讲师|员工|领导)/i
const COVER_HINT_RE = /(?:cover|hero|banner|keynote|title|overview|封面|主图|全景|头图|开场)/i
const MOBILE_HINT_RE = /(?:mobile|phone|ios|android|app|wechat|miniapp|手机|移动端|小程序|竖屏)/i
const BROWSER_HINT_RE = /(?:ui|screen|screenshot|dashboard|web|browser|demo|console|admin|portal|界面|截图|看板|系统|后台|工作台|网页|演示)/i

export function inspectImageBytes(bytes, fileName = 'image.png') {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  const info = inspectRasterImageBytes(buf, { maxDim: 16000 })
  const width = info?.width || 0, height = info?.height || 0
  const aspectRatio = width > 0 && height > 0 ? Math.round((width / height) * 100) / 100 : 1
  const orientation = width > 0 && height > 0 ? (aspectRatio >= 1.15 ? 'landscape' : aspectRatio <= 0.85 ? 'portrait' : 'square') : 'unknown'
  const baseName = cleanLine(fileName.replace(/\.[^.]+$/, ''))
  const recommendedFocalPoint = orientation === 'portrait' || PORTRAIT_HINT_RE.test(baseName) ? 'top' : 'center'
  let recommendedRole = 'section', recommendedLayout = 'image-right'
  if (COVER_HINT_RE.test(baseName) && orientation !== 'portrait') { recommendedRole = 'cover'; recommendedLayout = 'cover' }
  else if (MOBILE_HINT_RE.test(baseName) || (orientation === 'portrait' && aspectRatio <= 0.68)) { recommendedRole = 'mockup-mobile'; recommendedLayout = 'mockup[mobile]' }
  else if (BROWSER_HINT_RE.test(baseName)) { recommendedRole = 'mockup-browser'; recommendedLayout = 'mockup[browser]' }
  return {
    fileName, label: baseName || fileName, mime: info?.mime || mimeFromMagic(buf) || 'image/png',
    sizeBytes: buf.length, width, height, aspectRatio, orientation, recommendedRole, recommendedLayout, recommendedFocalPoint,
  }
}

export function inspectLocalImage(filePath, cwd = '.') {
  const full = resolve(String(cwd || '.'), String(filePath || '').trim())
  const stat = lstatSync(full)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_IMAGE_BYTES) fail('图片需为 5 MiB 内的普通文件：' + full)
  return { path: full, ...inspectImageBytes(readFileSync(full), basename(full)) }
}

function parseUserInstructions(rawInstructions = '') {
  const text = cleanLine(rawInstructions)
  if (!text) return { raw: '', targetSlides: null, skipAgenda: false, focusTerms: [], coverHints: [], mockupHints: [] }
  const sm = /(?:约|大概|控制[在为]?|一共|总共|做|生成)?\s*(\d{1,2})\s*(?:页|张|slides?|pages?)/i.exec(text)
  const parsedCount = sm ? Number(sm[1]) : null
  const coverHints = [], mockupHints = []
  for (const m of text.matchAll(/([A-Za-z0-9_\u4e00-\u9fa5-]+\.(?:png|jpe?g|webp))\s*(?:放|做|当|作为|用于|in|as|on)?\s*(封面|cover|主图|hero|样机|mockup|手机|浏览器|截图)/gi)) {
    (/封面|cover|主图|hero/i.test(m[2]) ? coverHints : mockupHints).push(m[1].toLowerCase())
  }
  const focusTerms = text.replace(/[，。；：、,.!！?？()（）【】[\]「」"'`]/g, ' ').split(/\s+/).map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^(?:帮我|请把|生成|制作|一个|一份|按照|要求|控制|左右|不要|跳过|封面|目录|ppt|deck|slides?|pages?|with|from|the|and|for)$/i.test(t)).slice(0, 14)
  return { raw: text, targetSlides: Number.isInteger(parsedCount) && parsedCount >= 3 && parsedCount <= 40 ? parsedCount : null, skipAgenda: /不要目录|跳过目录|无需目录|no\s+agenda|skip\s+agenda/i.test(text), focusTerms, coverHints, mockupHints }
}

function filterSheetsByInclude(sheets, includeSheets) {
  if (!Array.isArray(includeSheets) || !includeSheets.length) return sheets
  const needles = includeSheets.map((s) => String(s ?? '').trim().toLowerCase()).filter(Boolean)
  if (!needles.length) return sheets
  const hit = sheets.filter((sh) => needles.some((n) => String(sh.name || '').toLowerCase().includes(n)))
  return hit.length ? hit : sheets
}

function applyMaxSlidesBudget(slides, maxSlides, focusTerms = []) {
  if (!Number.isInteger(maxSlides) || maxSlides < 3 || slides.length <= maxSlides) return slides
  const hasCover = slides[0]?.layout === 'cover', hasClosing = slides.at(-1)?.layout === 'closing'
  const middle = slides.slice(hasCover ? 1 : 0, hasClosing ? -1 : undefined)
  const keepBudget = Math.max(1, maxSlides - (hasCover ? 1 : 0) - (hasClosing ? 1 : 0))
  if (middle.length <= keepBudget) return slides
  const scored = middle.map((slide, origIdx) => {
    const hay = [slide.kicker, slide.title, slide.subtitle, slide.takeaway, ...(slide.bullets || [])].filter(Boolean).join(' ').toLowerCase()
    let score = slide.layout === 'kpi' ? 5 : ['chart-split', 'sankey', 'gantt', 'marimekko'].includes(slide.layout) ? 4 : ['mockup', 'image-right', 'image-left'].includes(slide.layout) ? 3.5 : slide.layout === 'agenda' ? -1.5 : 0
    if (slide.layout === 'table' && /附录|Appendix|明细/i.test(`${slide.kicker || ''} ${slide.title || ''}`)) score -= 2.5
    for (const term of focusTerms) if (hay.includes(term.toLowerCase())) score += 3
    return { slide, origIdx, score }
  })
  const chosen = [...scored].sort((a, b) => b.score - a.score || a.origIdx - b.origIdx).slice(0, keepBudget).sort((a, b) => a.origIdx - b.origIdx).map((x) => x.slide)
  return [...(hasCover ? [slides[0]] : []), ...chosen, ...(hasClosing ? [slides.at(-1)] : [])]
}

// ---------------------------------------------------------------------------
// Live Excel-to-dataModel Binder & Multi-Source Pack Ingestion
// ---------------------------------------------------------------------------

function buildAutoDataModelFromSheets(sheetEntries = []) {
  if (!Array.isArray(sheetEntries) || !sheetEntries.length) return null
  const sources = [], metrics = [], bindingsBySheet = new Map()
  for (let sIdx = 0; sIdx < sheetEntries.length && sources.length < 6; sIdx += 1) {
    const entry = sheetEntries[sIdx], rows = entry?.rows
    if (!Array.isArray(rows) || rows.length < 2) continue
    const headers = rows[0].slice(0, 12), dataRows = rows.slice(1, 30), cols = profileColumns([headers, ...dataRows])
    const numCols = cols.filter((c) => c.isNumeric)
    if (!numCols.length) continue
    const sourceId = `sheet${sources.length + 1}`
    sources.push({
      id: sourceId, name: cleanLine(entry.name || sourceId).slice(0, 100), kind: 'table',
      rows: [headers.map((h) => cleanLine(h) || 'Col'), ...dataRows.map((r) => headers.map((_, ci) => {
        const p = parseCellNumber(r[ci])
        return cols[ci]?.isNumeric && p.ok ? (p.isPercent ? `${p.num}%` : p.num) : cleanLine(r[ci] ?? '')
      }))],
    })
    const primary = numCols[0], colLetter = String.fromCharCode(65 + primary.index), catCol = cols.find((c) => !c.isNumeric) || cols[0]
    const boundCells = []
    for (let rIdx = 0; rIdx < dataRows.length && metrics.length < 48; rIdx += 1) {
      const p = primary.parsed[rIdx]
      if (!p?.ok) continue
      const metricId = `${sourceId}r${rIdx + 2}c${primary.index + 1}`, rowLabel = cleanLine(dataRows[rIdx][catCol.index] || `Row${rIdx + 1}`)
      metrics.push({
        id: metricId, label: `${entry.name} · ${rowLabel} (${primary.header})`.slice(0, 110), kind: 'source',
        source: { sourceId, cell: `${colLetter}${rIdx + 2}` },
        format: { style: primary.isPercentCol ? 'percent' : 'number', digits: primary.isPercentCol ? 1 : (Number.isInteger(p.num) ? 0 : 1), ...(!primary.isPercentCol && primary.unit ? { unit: primary.unit.slice(0, 20) } : {}) },
      })
      boundCells.push({ rowIndex: rIdx, metricId, value: p.num, label: rowLabel })
    }
    if (boundCells.length) bindingsBySheet.set(entry.name, { sourceId, primaryCol: primary, boundCells })
  }
  return sources.length && metrics.length ? { dataModel: { schemaVersion: 1, sources, metrics }, bindingsBySheet } : null
}

function bindSlidesWithAutoDataModel(slides, autoBound) {
  if (!autoBound?.bindingsBySheet?.size) return slides
  return slides.map((slide) => {
    if ((slide.layout === 'chart-split' || slide.layout === 'chart') && slide.chart?.series?.length && slide.chart.kind !== 'waterfall') {
      const binding = autoBound.bindingsBySheet.get(slide.kicker)
      if (binding && slide.chart.series[0]?.values?.length === binding.boundCells.length) {
        return { ...slide, chart: { ...slide.chart, series: slide.chart.series.map((ser, i) => (i === 0 ? { ...ser, values: binding.boundCells.map((bc) => `{{${bc.metricId}}}`) } : ser)) } }
      }
    }
    if (slide.layout === 'kpi' && slide.items?.length) {
      return {
        ...slide,
        items: slide.items.map((it) => {
          for (const [sheetName, binding] of autoBound.bindingsBySheet.entries()) {
            if (String(it.title || it.tag || '').includes(sheetName) && binding.boundCells.length) {
              const peak = binding.boundCells.reduce((b, c) => (c.value > b.value ? c : b), binding.boundCells[0])
              const { unit: _drop, ...rest } = it
              return { ...rest, value: `{{${peak.metricId}}}` }
            }
          }
          return it
        }),
      }
    }
    return slide
  })
}

const PACK_DOC_EXTS = new Set(['.docx', '.pdf', '.html', '.htm'])
const PACK_DATA_EXTS = new Set(['.xlsx', '.csv', '.tsv'])
const PACK_IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const isSupportedPackExt = (ext) => PACK_DOC_EXTS.has(ext) || PACK_DATA_EXTS.has(ext) || PACK_IMG_EXTS.has(ext)
const packPriority = (fp) => { const e = extname(fp).toLowerCase(); return PACK_DOC_EXTS.has(e) ? 0 : PACK_DATA_EXTS.has(e) ? 1 : PACK_IMG_EXTS.has(e) ? 2 : 9 }

function collectPackFiles(rawFilePaths, cwd, signal) {
  const out = []
  for (const fp of rawFilePaths) {
    abort(signal)
    const full = resolve(cwd, String(fp ?? '').trim())
    let st
    try { st = lstatSync(full) } catch { fail('找不到素材路径：' + full, 'Source path not found: ' + full) }
    if (st.isSymbolicLink()) continue
    if (st.isDirectory()) {
      for (const n of readdirSync(full).filter((x) => !x.startsWith('.')).sort()) {
        const child = join(full, n)
        try { const cst = lstatSync(child); if (cst.isFile() && !cst.isSymbolicLink() && isSupportedPackExt(extname(child).toLowerCase())) out.push(child) } catch { /* ignore */ }
      }
    } else if (st.isFile()) {
      if (isSupportedPackExt(extname(full).toLowerCase())) out.push(full)
      else fail('多源融合暂不支持该文件格式：' + basename(full))
    }
  }
  const unique = [...new Set(out)].sort((a, b) => packPriority(a) - packPriority(b) || basename(a).localeCompare(basename(b))).slice(0, 12)
  if (!unique.length) fail('目录中未找到可导入的素材文件（支持 .xlsx / .csv / .tsv / .docx / .pdf / .html / .png / .jpg / .webp）', 'No supported source files found')
  return unique
}

function resolvePhotoRole(meta, explicitRoles = {}, parsedInstr = null) {
  const fn = meta.fileName.toLowerCase(), stem = meta.label.toLowerCase()
  for (const [k, v] of Object.entries(explicitRoles || {})) {
    const kl = String(k).toLowerCase(), role = String(v || '').trim().toLowerCase()
    if ((kl === fn || kl === stem || fn.includes(kl)) && ['cover', 'mockup', 'mockup-mobile', 'mockup-browser', 'gallery', 'full-bleed', 'section'].includes(role)) return role
  }
  if (parsedInstr?.coverHints?.some((h) => h === fn || fn.includes(h))) return 'cover'
  if (parsedInstr?.mockupHints?.some((h) => h === fn || fn.includes(h))) return meta.orientation === 'portrait' ? 'mockup-mobile' : 'mockup-browser'
  return meta.recommendedRole
}

export async function inspectOfficePack(options = {}) {
  abort(options.signal)
  const cwd = resolve(String(options.cwd ?? '.'))
  const rawList = Array.isArray(options.filePaths) && options.filePaths.length ? options.filePaths : [options.filePath ?? options.path].filter(Boolean)
  if (!rawList.length) fail('inspectOfficePack 需提供 filePath 或 filePaths')

  const uniqueFiles = collectPackFiles(rawList, cwd, options.signal)
  const todayYm = new Date().toISOString().slice(0, 7)
  const sources = [], excelSheets = [], docSections = [], photos = [], localEvidence = []
  let cjkHits = 0, primaryTopic = cleanLine(options.title || '')

  for (let idx = 0; idx < uniqueFiles.length; idx += 1) {
    abort(options.signal)
    const file = uniqueFiles[idx], fname = basename(file), ext = extname(file).toLowerCase(), evId = `E${idx + 1}`
    sources.push({ fileName: fname, path: file, format: ext.slice(1), sizeBytes: lstatSync(file).size })

    if (PACK_IMG_EXTS.has(ext)) {
      const meta = inspectLocalImage(file, cwd)
      cjkHits += countCjk(meta.label)
      photos.push({ ...meta, evidenceId: evId })
      localEvidence.push({ id: evId, origin: 'local-file', claim: `本地视觉素材「${meta.label}」（${meta.width}×${meta.height}, ${meta.orientation}）`, source: fname, date: todayYm, confidence: 'verified' })
      continue
    }

    const single = await extractSingleOfficeFile({ ...options, filePath: file, filePaths: undefined })
    if (!primaryTopic && single.title) primaryTopic = single.title
    cjkHits += countCjk([single.title, ...(single.slides || []).slice(0, 4).map((s) => s.title || '')].join(' '))

    if (PACK_DATA_EXTS.has(ext)) {
      const rawSheets = single._sheets || []
      for (const sh of rawSheets) {
        const headers = sh.rows[0] || [], dataRows = sh.rows.slice(1), cols = profileColumns(sh.rows)
        const catCol = cols.find((c) => !c.isNumeric) || cols[0]
        const firstSlide = buildNumericSheetSlides(sh, options.lang === 'en').slides[0]
        const topMetrics = cols.filter((c) => c.isNumeric).slice(0, 3).map((nc) => {
          const vals = nc.parsed.filter((p) => p.ok).map((p) => p.num)
          const sum = vals.reduce((a, b) => a + b, 0), max = vals.length ? Math.max(...vals) : 0, min = vals.length ? Math.min(...vals) : 0
          const maxRowIdx = nc.parsed.findIndex((p) => p.ok && p.num === max)
          return { column: nc.header, unit: nc.unit, isPercent: nc.isPercentCol, sum: Number(sum.toFixed(2)), avg: Number((vals.length ? sum / vals.length : 0).toFixed(2)), min: Number(min.toFixed(2)), max: Number(max.toFixed(2)), peakCategory: maxRowIdx >= 0 ? (dataRows[maxRowIdx]?.[catCol.index] || '') : '' }
        })
        excelSheets.push({
          sourceFile: fname, evidenceId: evId, sheetName: sh.name, bannerTitle: sh.bannerTitle || '', rowCount: dataRows.length, colCount: headers.length, headers, topMetrics,
          recommendedLayout: firstSlide?.layout || 'table', recommendedChartKind: firstSlide?.chart?.kind || firstSlide?.layout || 'table',
          ...(firstSlide?.chart ? { chartSpec: firstSlide.chart } : {}), rowsPreview: sh.rows.slice(0, 6),
        })
      }
      localEvidence.push({ id: evId, origin: 'local-file', claim: `${fname} 数据工作簿（${rawSheets.length} 张表，${single.stats?.totalRows ?? 0} 条记录）`, source: fname, date: todayYm, confidence: 'verified' })
    } else {
      const rawSecs = single._rawSections || [], embeddedMedia = Array.isArray(single._embeddedMedia) ? single._embeddedMedia : []
      const cachedImgs = new Map()
      if (embeddedMedia.length) {
        try {
          const cacheDir = join(cwd, '.dsh-ppt', 'office-media-cache')
          mkdirSync(cacheDir, { recursive: true })
          embeddedMedia.forEach((em, mIdx) => {
            const b64 = String(em.dataUri || '').split(',')[1]
            if (!b64) return
            const buf = Buffer.from(b64, 'base64'), meta = inspectImageBytes(buf, em.name || `docx-img-${mIdx + 1}.png`)
            const outPath = join(cacheDir, `${basename(fname, extname(fname)).replace(/[^A-Za-z0-9_-]/g, '_')}-${mIdx + 1}-${basename(em.name || 'img.png').replace(/[^A-Za-z0-9._-]/g, '_')}`)
            writeFileSync(outPath, buf)
            cachedImgs.set(em.dataUri, { ...meta, path: outPath })
          })
        } catch { /* read-only cwd */ }
      }
      for (const sec of rawSecs.slice(0, 20)) {
        const secImages = (sec.images || []).map((im) => {
          const c = cachedImgs.get(im.src)
          return c ? { fileName: c.fileName, path: c.path, width: c.width, height: c.height, orientation: c.orientation, recommendedFocalPoint: c.recommendedFocalPoint } : { fileName: im.alt || 'embedded.png' }
        })
        docSections.push({
          sourceFile: fname, evidenceId: evId, heading: sec.title, level: sec.level || 2, bulletCount: sec.bullets?.length || 0,
          summaryBullets: (sec.bullets || []).slice(0, 4).map((b) => cleanLine(b).slice(0, 110)),
          tableCount: sec.tables?.length || 0, tableDims: (sec.tables || []).map((t) => `${t.length}x${t[0]?.length || 0}`),
          hasMermaid: (sec.mermaids?.length || 0) > 0, hasFormula: (sec.formulas?.length || 0) > 0,
          ...(secImages.length ? { embeddedImages: secImages } : {}),
        })
      }
      localEvidence.push({ id: evId, origin: 'local-file', claim: cleanLine(`${single.title}（${rawSecs.length} 组章节）`).slice(0, 120), source: fname, date: todayYm, confidence: 'verified' })
    }
  }

  const en = options.lang ? options.lang === 'en' : cjkHits < 4
  const topic = primaryTopic || (en ? 'Material Pack Presentation' : '多源素材汇报')
  const brandKit = loadWorkspaceBrandKit(cwd)
  const enrichmentPlan = buildHybridEnrichmentPlan({ topic, instructions: options.instructions || '', localAssets: { excelSheets, docSections, photos }, localEvidence, lang: en ? 'en' : 'zh', preferredSources: brandKit?.preferredSources, blockedDomains: brandKit?.blockedDomains })

  const mdLines = [
    `# ${en ? 'Material Pack Dossier' : '本地素材包精炼档案'}：${topic}`, '',
    `- **${en ? 'Files' : '文件清单'}**：${sources.map((s) => `${s.fileName} (${s.format})`).join(' · ')}`,
    ...(excelSheets.length ? ['', `## ${en ? 'Excel / Tabular Sheets' : '数据表画像'} (${excelSheets.length})`, ...excelSheets.map((sh) => `- **${sh.sheetName}** (${sh.rowCount}×${sh.colCount}, [${sh.evidenceId}]) → 推荐 \`${sh.recommendedLayout}\` / \`${sh.recommendedChartKind}\`；核心指标：${sh.topMetrics.map((m) => `${m.column} 峰值 ${m.peakCategory}=${m.max}${m.unit}`).join('，') || sh.headers.join('/')}`)] : []),
    ...(docSections.length ? ['', `## ${en ? 'Word / PDF Sections' : '文档核心章节'} (${docSections.length})`, ...docSections.slice(0, 12).map((d) => `- **${d.heading}** ([${d.evidenceId}], ${d.bulletCount} 条要点${d.tableCount ? `, ${d.tableCount} 表格` : ''}${d.embeddedImages?.length ? `, ${d.embeddedImages.length} 内嵌图` : ''})：${d.summaryBullets[0] || ''}`)] : []),
    ...(photos.length ? ['', `## ${en ? 'Photos & Visual Assets' : '本地图片与配图体检'} (${photos.length})`, ...photos.map((p) => `- **${p.fileName}** (${p.width}×${p.height} · ${p.orientation}, [${p.evidenceId}]) → 建议角色 \`${p.recommendedRole}\` / 版式 \`${p.recommendedLayout}\` / 焦点 \`focalPoint: "${p.recommendedFocalPoint}"\``)] : []),
    '', enrichmentPlan.planMarkdown,
  ]
  return { ok: true, inspectOnly: true, topic, language: en ? 'en' : 'zh', sources, excelSheets, docSections, photos, localEvidence, enrichmentPlan, dossierMarkdown: mdLines.join('\n') }
}

async function extractMultiSourcePack(rawFilePaths, options = {}) {
  const cwd = resolve(String(options.cwd ?? '.'))
  const uniqueFiles = collectPackFiles(rawFilePaths, cwd, options.signal)
  const parsedInstr = parseUserInstructions(options.instructions || '')
  const explicitPhotoRoles = options.photoRoles && typeof options.photoRoles === 'object' ? options.photoRoles : {}
  const todayYm = new Date().toISOString().slice(0, 7)
  const evidence = [], bodySlides = [], sourceSummaries = [], collectedSheets = [], pendingPhotos = []
  const counts = { docs: 0, tables: 0, images: 0 }
  let cjkHits = 0

  for (let idx = 0; idx < uniqueFiles.length; idx += 1) {
    abort(options.signal)
    const file = uniqueFiles[idx], fname = basename(file), ext = extname(file).toLowerCase(), evId = `E${idx + 1}`
    if (PACK_IMG_EXTS.has(ext)) {
      const st = lstatSync(file)
      if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_IMAGE_BYTES) continue
      const buf = readFileSync(file)
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
      const meta = { path: file, ...inspectImageBytes(buf, fname) }
      counts.images += 1; cjkHits += countCjk(meta.label)
      evidence.push({ id: evId, origin: 'local-file', claim: `视觉素材「${meta.label}」来自本地图片文件`, source: fname, date: todayYm, confidence: 'verified' })
      pendingPhotos.push({ ...meta, role: resolvePhotoRole(meta, explicitPhotoRoles, parsedInstr), dataUri: `data:${mime};base64,${buf.toString('base64')}`, evId })
      sourceSummaries.push({ file: fname, title: meta.label, evId })
      continue
    }
    const single = await extractSingleOfficeFile({ ...options, filePath: file, filePaths: undefined })
    if (PACK_DOC_EXTS.has(ext)) { counts.docs += 1; if (Array.isArray(single._sheets) && single._sheets.length) collectedSheets.push(...single._sheets) }
    else { counts.tables += 1; if (Array.isArray(single._sheets)) collectedSheets.push(...single._sheets) }

    const innerBody = (single.slides || []).filter((s) => !['cover', 'closing', 'agenda'].includes(s.layout))
    cjkHits += countCjk([single.title, ...innerBody.slice(0, 3).map((s) => s.title || '')].join(' '))
    const claim = cleanLine(`${single.title}${innerBody[0]?.title && innerBody[0].title !== single.title ? '：' + innerBody[0].title : ''}`).slice(0, 96)
    evidence.push({ id: evId, origin: 'local-file', claim: claim || `来自 ${fname} 的业务资料`, source: fname, date: todayYm, confidence: 'verified' })
    sourceSummaries.push({ file: fname, title: single.title || fname, evId })
    for (const s of innerBody) {
      if (bodySlides.length >= 26) break
      bodySlides.push({ ...s, source: s.source || fname, evidenceIds: [...new Set([...(Array.isArray(s.evidenceIds) ? s.evidenceIds : []), evId])] })
    }
  }

  const en = options.lang ? options.lang === 'en' : cjkHits < 4
  let coverPhoto = null
  const remainingGallery = []
  const framedSingle = (ph) => ({ layout: 'image', variant: 'framed', kicker: `VISUAL · ${ph.evId}`, title: ph.label, image: { src: ph.dataUri, alt: ph.label, fit: 'contain', caption: ph.fileName }, source: ph.fileName, evidenceIds: [ph.evId] })

  for (const ph of pendingPhotos) {
    if (ph.role === 'cover' && !coverPhoto) { coverPhoto = ph; continue }
    if (['mockup', 'mockup-mobile', 'mockup-browser'].includes(ph.role)) {
      bodySlides.push({
        layout: 'mockup', variant: ph.role === 'mockup-mobile' || (ph.role === 'mockup' && ph.orientation === 'portrait') ? 'mobile' : 'browser',
        kicker: `PRODUCT · ${ph.evId}`, title: en ? `${ph.label}: Live interface showcase` : `${ph.label}：核心产品界面展示`,
        image: { src: ph.dataUri, alt: ph.label, fit: 'cover', focalPoint: ph.recommendedFocalPoint },
        bullets: [en ? `Captured from ${ph.fileName} (${ph.width}×${ph.height})` : `原始界面素材：${ph.fileName}（${ph.width}×${ph.height}）`, en ? 'Embedded in crisp device frame with focal crop preserved' : '自动匹配设备画框与焦点裁切，确保界面清晰呈现'],
        source: ph.fileName, evidenceIds: [ph.evId],
      })
      continue
    }
    if (ph.role === 'full-bleed') {
      bodySlides.push({ layout: 'image', variant: 'full-bleed', kicker: `VISUAL · ${ph.evId}`, title: ph.label, image: { src: ph.dataUri, alt: ph.label, fit: 'cover', focalPoint: ph.recommendedFocalPoint }, source: ph.fileName, evidenceIds: [ph.evId] })
      continue
    }
    if (ph.role === 'gallery') { remainingGallery.push(ph); continue }
    const tokens = ph.label.toLowerCase().split(/[\s_-]+/).filter((t) => t.length >= 2)
    const matchIdx = tokens.length ? bodySlides.findIndex((s) => !s.image && !s.images && !s.chart && ['bullets', 'cards', 'callout'].includes(s.layout) && tokens.some((tk) => `${s.title || ''} ${s.kicker || ''}`.toLowerCase().includes(tk))) : -1
    if (matchIdx >= 0) {
      const target = bodySlides[matchIdx]
      const pairedBullets = target.bullets?.length ? target.bullets.slice(0, 4) : (target.items?.slice(0, 4).map((it) => `**${it.title || it.tag || ''}**：${it.text || ''}`) || [])
      bodySlides[matchIdx] = { ...target, layout: 'image-right', variant: 'framed', bullets: pairedBullets, items: undefined, image: { src: ph.dataUri, alt: ph.label, fit: 'cover', focalPoint: ph.recommendedFocalPoint }, evidenceIds: [...new Set([...(target.evidenceIds || []), ph.evId])] }
    } else remainingGallery.push(ph)
  }

  for (let g = 0; g < remainingGallery.length; g += 4) {
    const chunk = remainingGallery.slice(g, g + 4)
    bodySlides.push(chunk.length === 1 ? framedSingle(chunk[0]) : {
      layout: 'image', variant: 'gallery', kicker: en ? 'VISUAL GALLERY' : '现场与视觉图集',
      title: en ? `Visual Evidence Showcase (${chunk.length} Assets)` : `核心视觉实景图集（共 ${chunk.length} 组素材）`,
      images: chunk.map((ph) => ({ src: ph.dataUri, alt: ph.label, fit: 'cover', focalPoint: ph.recommendedFocalPoint, caption: ph.label })),
      source: chunk.map((ph) => ph.fileName).join(' · '), evidenceIds: chunk.map((ph) => ph.evId),
    })
  }

  const defaultTitle = cleanLine(options.title || '') || (options.filePath && lstatSync(resolve(cwd, String(options.filePath))).isDirectory() ? basename(resolve(cwd, String(options.filePath))) : (sourceSummaries[0]?.title || (en ? 'Multi-Source Executive Briefing' : '多源资料融合汇报')))
  const partsDesc = [
    counts.docs > 0 ? (en ? `${counts.docs} doc(s)` : `${counts.docs} 份文档/PDF`) : '',
    counts.tables > 0 ? (en ? `${counts.tables} table(s)` : `${counts.tables} 份数据表`) : '',
    counts.images > 0 ? (en ? `${counts.images} visual(s)` : `${counts.images} 张视觉素材`) : '',
  ].filter(Boolean)

  const mergedSlides = [
    {
      layout: 'cover', kicker: en ? 'MULTI-SOURCE BRIEFING' : '多源素材融合汇报', title: defaultTitle,
      subtitle: en ? `Synthesized from ${uniqueFiles.length} local files (${partsDesc.join(' · ')}) with [E1–E${evidence.length}] provenance` : `融合 ${uniqueFiles.length} 份本地资料（${partsDesc.join(' · ')}），全篇自动绑定 [E1–E${evidence.length}] 溯源台账`,
      ...(coverPhoto ? { image: { src: coverPhoto.dataUri, alt: coverPhoto.label, fit: 'cover', focalPoint: coverPhoto.recommendedFocalPoint }, evidenceIds: [coverPhoto.evId] } : {}),
    },
    ...(sourceSummaries.length >= 2 && !parsedInstr.skipAgenda ? [{ layout: 'agenda', kicker: en ? 'SOURCE PACK' : '资料目录', title: en ? 'Integrated Source Pack & Evidence Index' : '融合资料脉络与证据编号总览', items: sourceSummaries.slice(0, 6).map((it) => ({ tag: it.evId, title: it.title.slice(0, 38), text: it.file })) }] : []),
    ...bodySlides,
    { layout: 'closing', variant: 'cta-cards', kicker: en ? 'NEXT STEPS' : '结论与后续推进', title: en ? 'Consolidated Findings & Action Plan' : '跨资料结论汇总与下一步推进计划', subtitle: en ? `${uniqueFiles.length} verified local sources indexed` : `共溯源 ${uniqueFiles.length} 份本地原始资料`, items: sourceSummaries.slice(0, 3).map((s) => ({ tag: s.evId, title: s.title.slice(0, 36), text: s.file })) },
  ]
  const budgeted = applyMaxSlidesBudget(mergedSlides, Number.isInteger(options.maxSlides) ? options.maxSlides : parsedInstr.targetSlides, parsedInstr.focusTerms)
  return {
    ok: true, importedFrom: uniqueFiles.join(', '), importedFiles: uniqueFiles, title: defaultTitle, language: en ? 'en' : 'zh',
    slides: budgeted, evidence, _sheets: collectedSheets,
    stats: { sourceFormat: 'multi-source-pack', fileCount: uniqueFiles.length, docCount: counts.docs, tableCount: counts.tables, imageCount: counts.images, evidenceCount: evidence.length, slideCount: budgeted.length },
  }
}

async function extractSingleOfficeFile(options = {}) {
  abort(options.signal)
  const input = readOfficeInput(options)
  const parsedInstr = parseUserInstructions(options.instructions || '')
  const maxBudget = Number.isInteger(options.maxSlides) ? options.maxSlides : parsedInstr.targetSlides
  let parsed

  if (input.format === 'xlsx') {
    const sheets = filterSheetsByInclude(parseXlsxArchive(input.bytes).sheets, options.includeSheets)
    const en = options.lang ? options.lang === 'en' : countCjk(sheets.flatMap((s) => s.rows.slice(0, 5).flat()).join(' ')) < 4
    parsed = profileTabularWorkbook(sheets, input.fileName, en)
  } else if (input.format === 'csv' || input.format === 'tsv') {
    const rows = parseDelimitedText(input.bytes, input.format)
    const en = options.lang ? options.lang === 'en' : countCjk(rows.slice(0, 6).flat().join(' ')) < 4
    parsed = profileTabularWorkbook([{ name: cleanLine(input.fileName.replace(/\.[^.]+$/, '')) || (en ? 'Dataset' : '数据表'), bannerTitle: '', rows }], input.fileName, en)
  } else if (input.format === 'pdf') {
    parsed = parsePdfDocument(input.bytes, input.fileName, options.lang)
  } else if (input.format === 'html') {
    const baseDir = input.resolvedPath && input.resolvedPath !== input.fileName ? dirname(input.resolvedPath) : undefined
    parsed = parseHtmlDocument(input.bytes, input.fileName, options.lang, baseDir)
  } else {
    parsed = parseDocxArchive(input.bytes, input.fileName)
  }

  let slides = parsed.slides
  if (parsedInstr.skipAgenda && ['pdf', 'docx', 'html'].includes(input.format)) slides = slides.filter((s) => s.layout !== 'agenda')
  slides = applyMaxSlidesBudget(slides, maxBudget, parsedInstr.focusTerms)
  return { ok: true, importedFrom: input.resolvedPath, ...parsed, slides, stats: { ...parsed.stats, slideCount: slides.length } }
}

// ---------------------------------------------------------------------------
// Public API: extractOfficeSource & importOfficeDeck
// ---------------------------------------------------------------------------

export async function extractOfficeSource(options = {}) {
  abort(options.signal)
  if (options.inspectOnly === true) return inspectOfficePack(options)
  if (Array.isArray(options.filePaths) && options.filePaths.length > 0) return extractMultiSourcePack(options.filePaths, options)
  const rawPath = String(options.filePath ?? options.path ?? '').trim()
  if (rawPath && options.bytes === undefined) {
    const resolved = resolve(String(options.cwd ?? '.'), rawPath)
    try {
      const st = lstatSync(resolved)
      if (st.isDirectory() || (st.isFile() && PACK_IMG_EXTS.has(extname(resolved).toLowerCase()))) return extractMultiSourcePack([resolved], options)
    } catch { /* fall through to readOfficeInput error */ }
  }
  return extractSingleOfficeFile(options)
}

export async function importOfficeDeck(options = {}) {
  abort(options.signal)
  if (options.inspectOnly === true) return inspectOfficePack(options)
  const extracted = await extractOfficeSource(options)
  const { buildDeckAsync } = await import('./deck-advanced.mjs')

  const requestedTheme = typeof options.theme === 'string' && options.theme.trim() ? options.theme.trim() : 'auto'
  const persona = typeof options.persona === 'string' && options.persona.trim() ? options.persona.trim() : 'auto'
  const title = (typeof options.title === 'string' && options.title.trim()) || extracted.title
  const lang = options.lang || extracted.language || 'zh'
  const inferred = requestedTheme === 'auto' ? inferThemeFromContent({ title, slides: extracted.slides, persona }).theme : requestedTheme
  const baseFileName = options.fileName || (extracted.stats?.sourceFormat === 'multi-source-pack' ? title : cleanLine(basename(extracted.importedFrom || title).replace(/\.[^.]+$/, ''))) || title
  const brand = options.chromeStyle ? { ...(options.brand && typeof options.brand === 'object' ? options.brand : {}), chromeStyle: options.chromeStyle } : options.brand

  let finalSlides = extracted.slides, autoDataModel
  if (options.bindDataModel === true && Array.isArray(extracted._sheets) && extracted._sheets.length > 0) {
    const bound = buildAutoDataModelFromSheets(extracted._sheets)
    if (bound) { autoDataModel = bound.dataModel; finalSlides = bindSlidesWithAutoDataModel(finalSlides, bound) }
  }

  const localEv = Array.isArray(extracted.evidence) && extracted.evidence.length > 0 ? extracted.evidence
    : Array.isArray(options.evidence) && options.evidence.length > 0
      ? [{ id: 'E1', origin: 'local-file', claim: cleanLine(`${title} 本地原始资料`), source: basename(extracted.importedFrom || title), date: new Date().toISOString().slice(0, 7), confidence: 'verified' }] : []
  let mergedEvidence = localEv, hybridMergeInfo
  if (Array.isArray(options.evidence) && options.evidence.length > 0) {
    const kit = loadWorkspaceBrandKit(resolve(String(options.cwd ?? '.')))
    const merged = mergeHybridEvidence(localEv, options.evidence, { preferredSources: kit?.preferredSources, blockedDomains: kit?.blockedDomains })
    mergedEvidence = merged.evidence
    hybridMergeInfo = { localCount: merged.localCount, externalCount: merged.externalCount, remappedIds: merged.remappedIds }
    const extOnly = merged.evidence.filter((e) => e.origin === 'web-research')
    if (extOnly.length > 0) {
      const en = lang === 'en'
      const extSlide = {
        layout: 'cards', variant: 'pillars', kicker: en ? 'EXTERNAL BENCHMARKS' : '权威外部基准对标',
        title: en ? `Authoritative External Context Anchors ${extOnly.length} Key Benchmarks` : `外部权威基准校准核心判断（共引入 ${extOnly.length} 项权威外源）`,
        items: extOnly.slice(0, 4).map((e) => ({ tag: `${e.id}${e.tier ? ` · T${e.tier}` : ''}`, title: cleanLine(e.source).slice(0, 28), text: cleanLine(e.claim).slice(0, 72) + (e.claimType === 'forecast' ? (en ? ' (Forecast)' : '（预计）') : '') })),
        evidenceIds: extOnly.map((e) => e.id),
        takeaway: en ? 'Internal metrics are benchmarked against verified external Tier 1/2 sources; full provenance is recorded in the Evidence Appendix.' : '内部数据已与外部权威基准完成双轨对标，完整出处、年份与原文链接详见附录溯源清单。',
      }
      const closingIdx = finalSlides.findIndex((s) => s.layout === 'closing')
      finalSlides = closingIdx >= 0 ? [...finalSlides.slice(0, closingIdx), extSlide, ...finalSlides.slice(closingIdx)] : [...finalSlides, extSlide]
    }
  }

  const built = await buildDeckAsync({
    title, slides: finalSlides, theme: inferred, persona, lang, motion: options.motion, motionProfile: options.motionProfile, brand,
    ...(autoDataModel ? { dataModel: autoDataModel } : {}),
    ...(Array.isArray(mergedEvidence) && mergedEvidence.length > 0 ? { evidence: mergedEvidence, evidenceAppendix: options.evidenceAppendix !== false } : {}),
    outputDir: options.outputDir || options.outDir || '.', fileName: baseFileName, overwrite: options.overwrite === true,
    smartLayout: false, handout: options.handout === true, onePager: options.onePager === true,
    ...(Array.isArray(options.exports) && options.exports.length > 0 ? { exports: options.exports } : {}),
    ...(options.targetMinutes !== undefined ? { targetMinutes: options.targetMinutes } : {}),
    cwd: options.cwd, signal: options.signal,
  })
  return {
    ...built, importedFrom: extracted.importedFrom,
    ...(extracted.importedFiles ? { importedFiles: extracted.importedFiles } : {}),
    ...(autoDataModel ? { dataModelBound: true, boundMetricCount: autoDataModel.metrics.length } : {}),
    ...(hybridMergeInfo ? { hybridEvidence: hybridMergeInfo } : {}),
    officeStats: extracted.stats,
  }
}
