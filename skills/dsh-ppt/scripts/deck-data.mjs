/** Data provenance and explicit what-if assumptions. File imports occur only in tool calls. */
import { createRequire } from 'node:module'
import { readFileSync, lstatSync } from 'node:fs'
import { basename, resolve, extname } from 'node:path'
import { createHash } from 'node:crypto'
import { fail } from './deck-utils.mjs'
import { createDataMath } from './deck-data-math.mjs'

const math = createDataMath(), MAX_BYTES = 1024 * 1024, require = createRequire(import.meta.url)
function parser(name) {
  try { return require(name) } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') fail('数据绑定需安装技能目录的依赖：npm install --ignore-scripts', 'Data binding requires skill dependencies: npm install --ignore-scripts')
    throw err
  }
}
const FORBIDDEN_IDS = new Set(['constructor', 'prototype', 'eval', 'Function', 'Math', 'process', 'window', 'globalThis'])
const identifier = (v) => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9]{0,47}$/.test(v) && !FORBIDDEN_IDS.has(v)
const clone = (v) => structuredClone(v)
const digest = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const token = /\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g, EXACT_TOKEN_RE = /^\{\{([A-Za-z][A-Za-z0-9]*)\}\}$/, LATEX_ARG_PREFIX_RE = /(?:\\[A-Za-z]+|[_^]|\})$/
const fields = ['title', 'subtitle', 'kicker', 'text', 'takeaway', 'source', 'formula', 'bullets', 'items', 'columns', 'rows', 'notes', 'chart']
const itemAliases = ['cards', 'metrics', 'steps', 'columns', 'quadrants']
const ITEM_STR_FIELDS = ['tag', 'badge', 'step', 'phase', 'title', 'label', 'heading', 'name', 'text', 'body', 'description', 'detail', 'unit', 'delta', 'change', 'value', 'from', 'to']
const ITEM_NUM_FIELDS = ['before', 'after', 'x', 'y', 'size', 'start', 'span', 'actual', 'target', 'max']
const numericPattern = /[-+]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?[%％]?/g
const metricMapOf = (model) => new Map(model.metrics.map((m) => [m.id, m]))
const boundedString = (v, cap, label) => (typeof v === 'string' && v.length <= cap ? v : fail(label + '过长或无效', 'Invalid or oversized ' + label))

export const dataFingerprint = (model) => digest({ sources: model.sources, metrics: model.metrics.map(({ ast, dependencies, evidence, ...m }) => m) })

function sourceInput(input, cwd, allowFiles) {
  if (!input || !identifier(input.id)) fail('数据源 ID 请使用字母开头的字母和数字', 'Source IDs must use letters and digits')
  let { format, content } = input, name = input.name || input.id
  if ((format !== undefined && !['csv', 'tsv', 'text'].includes(format)) || (input.kind !== undefined && !['table', 'text'].includes(input.kind))) fail('来源格式需为 CSV、TSV 或文本', 'Source format must be CSV, TSV or text')
  if (input.path !== undefined) {
    if (!allowFiles || typeof input.path !== 'string') fail('网页请求不能读取任意文件', 'Browser requests cannot read arbitrary files')
    const p = resolve(cwd, input.path), stat = lstatSync(p)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) fail('源文件需为 1 MiB 内的普通文件', 'Source must be a regular file up to 1 MiB')
    const ext = extname(p).toLowerCase()
    format ||= ext === '.csv' ? 'csv' : ext === '.tsv' ? 'tsv' : ['.md', '.txt'].includes(ext) ? 'text' : ''
    if (!['csv', 'tsv', 'text'].includes(format)) fail('源文件支持 CSV、TSV、TXT 和 Markdown', 'Supported source files: CSV, TSV, TXT and Markdown')
    content = readFileSync(p, 'utf8'); name = input.name || basename(p)
  }
  boundedString(String(name), 120, '数据源名称')
  const source = (format === 'csv' || format === 'tsv')
    ? { id: input.id, name: String(name), kind: 'table', rows: parser('csv-parse/sync').parse(boundedString(content, MAX_BYTES, '源数据'), { bom: true, delimiter: format === 'tsv' ? '\t' : ',', skip_empty_lines: false, max_record_size: 100000 }) }
    : (input.kind === 'table' || input.rows !== undefined)
      ? { id: input.id, name: String(name), kind: 'table', rows: clone(input.rows) }
      : { id: input.id, name: String(name), kind: 'text', text: boundedString(content ?? input.text, MAX_BYTES, '材料') }
  if (source.kind === 'table') {
    const r = source.rows
    if (!Array.isArray(r) || !r.length || r.length > 500 || !Array.isArray(r[0]) || !r[0].length || r[0].length > 26 || r.some((row) => !Array.isArray(row) || row.length !== r[0].length || row.some((v) => !['string', 'number'].includes(typeof v) || (typeof v === 'number' && !Number.isFinite(v)) || String(v).length > 2000))) {
      fail('表格需 1–500 行、1–26 列，行宽一致，单元格最多 2000 字符', 'Table limits: 500 rows, 26 columns, equal row widths, 2000 characters per cell')
    }
  }
  source.sha256 = digest(source.kind === 'text' ? source.text : source.rows)
  return source
}

function numeric(value) {
  if (typeof value === 'number') return math.finite(value)
  const text = String(value).trim()
  if (!/^[-+]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?[%％]?$/.test(text)) fail('引用位置不是单个数值', 'The referenced location is not a single number')
  return math.finite(Number(text.replaceAll(',', '').replace(/[%％]$/, '')) / (/[%％]$/.test(text) ? 100 : 1))
}

function evidenceOf(ref, sources) {
  if (!ref || typeof ref !== 'object') fail('指标缺少来源', 'Metric source is missing')
  const source = sources.find((s) => s.id === ref.sourceId)
  if (!source) fail('找不到数据源：' + ref.sourceId, 'Unknown source: ' + ref.sourceId)
  if (source.kind === 'table') {
    const cell = /^([A-Z])([1-9]\d{0,2})$/.exec(String(ref.cell || '').toUpperCase())
    if (!cell) fail('单元格需使用 A1–Z500 地址', 'Use a cell address from A1 to Z500')
    const row = Number(cell[2]) - 1, col = cell[1].charCodeAt(0) - 65
    if (!source.rows[row] || col >= source.rows[row].length) fail('引用单元格超出数据源', 'Cell is outside the source table')
    const locator = cell[1] + cell[2]
    return { value: numeric(source.rows[row][col]), reference: { sourceId: source.id, cell: locator }, evidence: { sourceId: source.id, name: source.name, locator, excerpt: source.rows[row].map((c, i) => String.fromCharCode(65 + i) + ': ' + String(c)).join(' | ').slice(0, 1000), sha256: source.sha256 } }
  }
  const nIdx = ref.numberIndex ?? 0
  if (!Number.isInteger(ref.line) || ref.line < 1 || ref.line > 10000 || !Number.isInteger(nIdx) || nIdx < 0 || nIdx > 100) fail('请指定材料行号与该行数值序号（从 0 开始）', 'Specify a line and zero-based numberIndex')
  const line = source.text.split(/\r?\n/)[ref.line - 1]
  if (line === undefined || line.length > 8000) fail('材料行不存在或超过 8000 字符', 'Source line missing or longer than 8000 characters')
  const match = [...line.matchAll(numericPattern)][nIdx]
  if (!match) fail('该材料行没有指定的数值', 'Requested number not found on the source line')
  return { value: numeric(match[0]), reference: { sourceId: source.id, line: ref.line, numberIndex: nIdx }, evidence: { sourceId: source.id, name: source.name, locator: `L${ref.line} #${Number(nIdx) + 1}`, excerpt: line, sha256: source.sha256 } }
}

export function normalizeDataModel(input, { cwd = '.', allowFiles = false } = {}) {
  if (!input || (input.schemaVersion !== undefined && input.schemaVersion !== 1) || !Array.isArray(input.sources) || input.sources.length > 8 || !Array.isArray(input.metrics) || !input.metrics.length || input.metrics.length > 80) {
    fail('数据模型需包含最多 8 个来源和 1–80 个指标', 'Data model needs up to 8 sources and 1–80 metrics')
  }
  const sources = input.sources.map((s) => sourceInput(s, cwd, allowFiles)), seen = new Set()
  if (new Set(sources.map((s) => s.id)).size !== sources.length || Buffer.byteLength(JSON.stringify(sources)) > MAX_BYTES) fail('数据源重复或总量超过 1 MiB', 'Duplicate sources or combined data exceeds 1 MiB')
  const metrics = input.metrics.map((raw) => {
    if (!raw || !identifier(raw.id) || seen.has(raw.id) || !['source', 'input', 'formula'].includes(raw.kind)) fail('指标 ID 重复、无效或类型不受支持', 'Invalid, duplicate metric ID or unsupported kind')
    seen.add(raw.id)
    const fmt = raw.format || {}, style = fmt.style || 'number', digits = fmt.digits ?? 2
    if (!['number', 'percent'].includes(style) || !Number.isInteger(digits) || digits < 0 || digits > 6) fail('显示格式只支持 number / percent 和 0–6 位小数', 'Use number/percent and 0–6 decimal places')
    const m = { id: raw.id, label: boundedString(raw.label || raw.id, 120, '指标名称'), kind: raw.kind, format: { style, digits, ...(fmt.unit ? { unit: boundedString(fmt.unit, 24, '单位') } : {}) }, ...(raw.note ? { note: boundedString(raw.note, 1000, '假设说明') } : {}) }
    if (raw.kind === 'source') { const r = evidenceOf(raw.source, sources); Object.assign(m, { source: r.reference, value: r.value, evidence: r.evidence }) }
    else if (raw.kind === 'input') {
      if ([raw.value, raw.min, raw.max, raw.step].some((v) => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e15) || raw.min >= raw.max || raw.step <= 0 || (raw.max - raw.min) / raw.step > 100000) fail('假设需提供数值、最小值、最大值和正步长（最多 100000 步）', 'Assumptions need finite value/min/max/positive step, at most 100000 steps')
      Object.assign(m, { value: raw.value, min: raw.min, max: raw.max, step: raw.step }); math.inputValue(m, raw.value)
    } else {
      m.formula = boundedString(raw.formula, 512, '公式')
      const jsep = parser('jsep')
      try { m.ast = jsep(m.formula) } catch { fail('公式无法解析：' + raw.id, 'Formula cannot be parsed: ' + raw.id) }
    }
    return m
  })
  if (metrics.filter((m) => m.kind === 'input').length > 12) fail('每个工程最多 12 个可调假设', 'At most 12 adjustable assumptions')
  for (const m of metrics) if (m.ast) m.dependencies = math.inspect(m.ast, seen)
  return { schemaVersion: 1, sources, metrics, values: math.solve(metrics), fingerprint: dataFingerprint({ sources, metrics }) }
}

export function substituteData(value, model, numericValue = false) {
  if (typeof value !== 'string' || (!value.includes('{{') && !value.includes('}}'))) return value
  if (/\{\{|\}\}/.test(value.replace(token, ''))) fail('数据占位符需使用 {{指标ID}}', 'Use {{metricId}} for data placeholders')
  const match = EXACT_TOKEN_RE.exec(value)
  if (numericValue && match) { if (!Object.hasOwn(model.values, match[1])) fail('未知指标：' + match[1], 'Unknown metric: ' + match[1]); return model.values[match[1]] }
  if (numericValue && value.includes('{{')) fail('图表数值需为完整的 {{指标ID}}', 'Chart values require an exact {{metricId}}')
  const byId = metricMapOf(model)
  return value.replace(token, (_, id) => { const m = byId.get(id); if (!m) fail('未知指标：' + id, 'Unknown metric: ' + id); return math.format(model.values[id], m) })
}

function substituteFormula(value, model) {
  if (typeof value !== 'string' || !value.includes('{{')) return value
  const byId = metricMapOf(model)
  return value.replace(token, (full, id, offset) => {
    const m = byId.get(id)
    if (m) return math.format(model.values[id], m)
    if (LATEX_ARG_PREFIX_RE.test(value.slice(0, offset))) return full // Preserve LaTeX nested braces (\frac{{a}}{{b}}, \sqrt{{x}}, ^{{n}}, _{{i}})
    fail('未知指标：' + id, 'Unknown metric: ' + id)
  })
}

const chartTemplate = (chart) => (!chart || !chart.rows ? clone(chart) : { ...chart, rows: undefined, categories: chart.rows.slice(1).map((r) => r[0]), series: chart.rows[0].slice(1).map((name, c) => ({ name, values: chart.rows.slice(1).map((r) => r[c + 1]) })) })

function resolveItem(item, model) {
  if (typeof item === 'string') return substituteData(item, model)
  if (!item || typeof item !== 'object' || Array.isArray(item)) return item
  const copy = clone(item)
  for (const k of ITEM_STR_FIELDS) if (typeof copy[k] === 'string') copy[k] = substituteData(copy[k], model)
  for (const k of ITEM_NUM_FIELDS) if (typeof copy[k] === 'string' && copy[k].includes('{{')) copy[k] = substituteData(copy[k], model, EXACT_TOKEN_RE.test(copy[k]))
  if (Array.isArray(copy.bullets)) copy.bullets = copy.bullets.map((v) => (typeof v === 'string' ? substituteData(v, model) : v))
  if (Array.isArray(copy.items)) copy.items = copy.items.map((v) => resolveItem(v, model))
  return copy
}

function liftItemAliases(slide) {
  const copy = { ...slide }, preserveCols = copy.layout === 'gantt' || (Array.isArray(copy.columns) && copy.columns.every((c) => typeof c === 'string'))
  if (!copy.items) for (const a of itemAliases) if (!(a === 'columns' && preserveCols) && Array.isArray(copy[a])) { copy.items = copy[a]; break }
  for (const a of itemAliases) if (!(a === 'columns' && preserveCols)) delete copy[a]
  return copy
}

export function resolveTemplate(template, model) {
  const next = liftItemAliases(clone(template))
  for (const k of ['title', 'subtitle', 'kicker', 'text', 'takeaway', 'source', 'notes']) if (typeof next[k] === 'string') next[k] = substituteData(next[k], model)
  if (typeof next.formula === 'string') next.formula = substituteFormula(next.formula, model)
  if (Array.isArray(next.bullets)) next.bullets = next.bullets.map((v) => substituteData(v, model))
  if (Array.isArray(next.items)) next.items = next.items.map((v) => resolveItem(v, model))
  if (Array.isArray(next.columns)) next.columns = next.columns.map((v) => (typeof v === 'string' ? substituteData(v, model) : v))
  if (Array.isArray(next.rows)) next.rows = next.rows.map((r) => r.map((v) => substituteData(v, model)))
  if (next.chart) {
    next.chart = chartTemplate(next.chart)
    next.chart.categories = next.chart.categories?.map((v) => substituteData(v, model))
    next.chart.series = next.chart.series?.map((s) => ({ ...s, name: substituteData(s.name, model), values: s.values.map((v) => substituteData(v, model, true)) }))
    for (const k of ['unit', 'caption', 'source']) if (next.chart[k]) next.chart[k] = substituteData(next.chart[k], model)
  }
  return next
}

function hasBinding(value, key = '', knownIds = null) {
  if (typeof value === 'string') {
    if (!value.includes('{{')) return false
    if (key !== 'formula') return /\{\{[A-Za-z][A-Za-z0-9]*\}\}/.test(value)
    for (const m of value.matchAll(token)) if (knownIds ? knownIds.has(m[1]) : !LATEX_ARG_PREFIX_RE.test(value.slice(0, m.index))) return true
    return false
  }
  if (Array.isArray(value)) return value.some((v) => hasBinding(v, '', knownIds))
  return Boolean(value && typeof value === 'object' && Object.entries(value).some(([k, v]) => hasBinding(v, k, knownIds)))
}

export function prepareDataSlides(rawSlides, model, normalize, language = 'zh') {
  const knownIds = new Set(model.metrics.map((m) => m.id))
  return rawSlides.flatMap((raw) => {
    if (raw.dataTemplate && (typeof raw.dataTemplate !== 'object' || Array.isArray(raw.dataTemplate) || Object.keys(raw.dataTemplate).some((k) => !fields.includes(k)))) fail('数据模板只允许文本、表格和图表字段', 'Data templates only support text, table and chart fields')
    const original = liftItemAliases({ ...raw, ...raw.dataTemplate }); delete original.dataTemplate
    if (original.chart) original.chart = chartTemplate(original.chart)
    const resolved = resolveTemplate(original, model), actual = normalize([resolved], 120, language)
    const templates = normalize([{ ...original, ...(original.chart ? { chart: resolved.chart } : {}) }], 120, language)
    if (templates.length !== actual.length) fail('数据绑定改变了页数，请先将表格分页', 'Binding changes pagination; split the table first')
    return actual.map((slide, i) => {
      const cand = { ...templates[i], ...(original.chart ? { chart: original.chart } : {}) }, dataTemplate = {}
      for (const k of fields) if (hasBinding(cand[k], k, knownIds)) dataTemplate[k] = cand[k]
      return { ...slide, ...(Object.keys(dataTemplate).length ? { dataTemplate } : {}) }
    })
  })
}

export function refreshDataSlides(slides, model, normalize, language) {
  return slides.map((slide) => {
    const refreshed = prepareDataSlides([slide], model, normalize, language)
    if (refreshed.length !== 1) fail('更新后页数发生变化，请分拆该页', 'Data refresh must preserve slide count')
    return { ...refreshed[0], id: slide.id }
  })
}

export function validateDataSnapshot(manifest, normalize) {
  if (!manifest.dataModel) { if (manifest.slides.some((s) => s.dataTemplate)) fail('数据模板缺少模型', 'Data templates require a data model'); return }
  const model = normalizeDataModel(manifest.dataModel)
  if (JSON.stringify(model) !== JSON.stringify(manifest.dataModel)) fail('数据模型快照不一致，请从原始材料重新生成', 'Data snapshot is inconsistent; rebuild from source material')
  const refreshed = refreshDataSlides(manifest.slides, model, normalize, manifest.language)
  for (let i = 0; i < refreshed.length; i += 1) {
    for (const k of [...fields, 'dataTemplate']) if (JSON.stringify(refreshed[i][k]) !== JSON.stringify(manifest.slides[i][k])) fail('第 ' + (i + 1) + ' 页与数据绑定不一致', 'Slide ' + (i + 1) + ' differs from its data bindings')
  }
}

export function dataReferences(slide, knownIds = null) {
  const tpl = slide?.dataTemplate, refs = new Set()
  if (!tpl || typeof tpl !== 'object') return []
  const scan = (v, key = '') => {
    if (typeof v === 'string') {
      if (!v.includes('{{')) return
      for (const m of v.matchAll(token)) {
        if (key === 'formula' && LATEX_ARG_PREFIX_RE.test(v.slice(0, m.index)) && (!knownIds || !knownIds.has(m[1]))) continue
        refs.add(m[1])
      }
    } else if (Array.isArray(v)) v.forEach((x) => scan(x))
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k, val]) => scan(val, k))
  }
  scan(tpl)
  return [...refs]
}

export function dataDependencies(model, ids) {
  const found = new Set(), byId = metricMapOf(model)
  const visit = (id) => { if (found.has(id)) return; const m = byId.get(id); if (!m) fail('未知指标：' + id, 'Unknown metric: ' + id); found.add(id); m.dependencies?.forEach(visit) }
  ids.forEach(visit)
  return model.metrics.filter((m) => found.has(m.id))
}

export function dataNotes(manifest, slide) {
  if (!manifest.dataModel || !slide.dataTemplate) return slide.notes || ''
  const model = manifest.dataModel, en = manifest.language === 'en', knownIds = new Set(model.metrics.map((m) => m.id))
  const metrics = dataDependencies(model, dataReferences(slide, knownIds))
  return [
    slide.notes || '',
    en ? '--- Data and assumptions (confirmed static snapshot) ---' : '--- 数据、公式与假设（已确认的静态快照） ---',
    ...metrics.map((m) => `${m.label} [${m.id}] = ${math.format(model.values[m.id], m, manifest.language)}\n` +
      (m.kind === 'formula' ? '= ' + m.formula : m.kind === 'input' ? (en ? 'User assumption' : '用户假设') + (m.note ? ': ' + m.note : '') : `${m.evidence.name} · ${m.evidence.locator}\n${m.evidence.excerpt}\nSHA-256: ${m.evidence.sha256}`)),
  ].join('\n\n')
}

export function dataReport(manifest) {
  const en = manifest.language === 'en', lines = ['# ' + String(manifest.title).replace(/[\r\n]/g, ' '), en ? 'Data lineage and assumptions; source links are not factual verification.' : '数据溯源与假设；关联到原文不代表事实已被核验。']
  manifest.slides.forEach((s, i) => { if (s.dataTemplate) lines.push(`## ${i + 1}. ${s.title}`, dataNotes(manifest, s)) })
  return lines.join('\n\n') + '\n'
}

export function previewDataChange(manifest, options, normalize) {
  if (!manifest.dataModel) fail('工程尚未配置数据模型', 'This project has no data model')
  const raw = clone(manifest.dataModel), updates = options.sourceUpdates ?? [], parameters = options.parameters ?? {}
  if (!Array.isArray(updates) || updates.length > 8 || !parameters || typeof parameters !== 'object' || Array.isArray(parameters)) fail('数据更新格式无效', 'Invalid data update')
  const updated = new Set()
  for (const u of updates) {
    const i = raw.sources.findIndex((s) => s.id === u?.id)
    if (i < 0 || updated.has(u.id)) fail('来源不存在或重复', 'Unknown or duplicate source')
    updated.add(u.id)
    const next = sourceInput({ ...u, name: raw.sources[i].name }, options.cwd || '.', options.allowFiles === true)
    if (next.kind !== raw.sources[i].kind) fail('替换材料需保持表格或文本类型', 'Keep the same source type')
    raw.sources[i] = next
  }
  for (const [id, val] of Object.entries(parameters)) {
    const m = raw.metrics.find((x) => x.id === id)
    if (m?.kind !== 'input') fail('仅可更改明确声明的假设', 'Only declared assumptions can change')
    math.inputValue(m, val); m.value = val
  }
  const model = normalizeDataModel(raw), slides = refreshDataSlides(manifest.slides, model, normalize, manifest.language), oldById = metricMapOf(manifest.dataModel)
  const changes = model.metrics
    .filter((m) => model.values[m.id] !== manifest.dataModel.values[m.id] || JSON.stringify(m.evidence) !== JSON.stringify(oldById.get(m.id)?.evidence))
    .map((m) => ({ id: m.id, label: m.label, before: manifest.dataModel.values[m.id], after: model.values[m.id], beforeText: math.format(manifest.dataModel.values[m.id], m, manifest.language), afterText: math.format(model.values[m.id], m, manifest.language), kind: m.kind }))
  const changedIds = new Set(changes.map((m) => m.id)), knownIds = new Set(model.metrics.map((m) => m.id))
  const affectedSlides = slides.flatMap((slide, i) => {
    const deps = dataDependencies(model, dataReferences(slide, knownIds))
    if (JSON.stringify(slide) === JSON.stringify(manifest.slides[i]) && !deps.some((m) => changedIds.has(m.id))) return []
    return [{ id: slide.id, page: i + 1, title: slide.title, fields: fields.filter((k) => JSON.stringify(slide[k]) !== JSON.stringify(manifest.slides[i][k])).map((k) => ({ field: k, before: manifest.slides[i][k] ?? '', after: slide[k] ?? '' })), evidenceChanged: deps.some((m) => m.kind === 'source' && changedIds.has(m.id)) }]
  })
  const tok = digest({ state: digest(manifest), after: model.fingerprint, slides: slides.map((s) => ({ id: s.id, dataTemplate: s.dataTemplate })) })
  return { model, slides, preview: { token: tok, changes, affectedSlides, sourceChanges: [...updated], changed: model.fingerprint !== manifest.dataModel.fingerprint } }
}
