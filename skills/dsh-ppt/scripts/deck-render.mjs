// Standalone zero-local-import module (copied standalone in test/deck-render.test.mjs).
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

export const RENDERER_PACKAGE = '@deepseek-ai/libreoffice-kit'
export const RENDERER_VERSIONS = Object.freeze(['0.2.5', '0.2.4', '0.2.3', '0.1.5'])
export const RENDERER_VERSION = RENDERER_VERSIONS[0]
const isSupportedVersion = (v) => RENDERER_VERSIONS.includes(v)
// Only the supported 0.2.x wrappers implement resolveEnginePackage. A wrapper
// can ship a different native version (0.2.5 uses 0.2.4 on Windows).
const supportsEngineResolver = (v) => isSupportedVersion(v) && v.startsWith('0.2.')
const INPUT_LIMIT = 64 * 1024 * 1024, OUTPUT_LIMIT = 128 * 1024 * 1024, PAGE_LIMIT = 120, RECEIPT_LIMIT = 1024 * 1024
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const ASAR_SEGMENT = /\.asar(?=[\\/])/

const fail = (message, code = 'invalid-render') => { throw Object.assign(new Error(message), { code }) }
const abort = (signal) => { if (signal?.aborted) throw signal.reason }
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const integer = (v, fb, min, max, name) => { const r = v === undefined ? fb : v; if (!Number.isSafeInteger(r) || r < min || r > max) fail(`${name} 需为 ${min}–${max} 的整数`); return r }
const absolute = (p, name) => { if (typeof p !== 'string' || !isAbsolute(p)) fail(`${name} 需为绝对路径`); return resolve(p) }
const unavailable = (err) => ({ ok: false, status: 'unavailable', backend: 'libreoffice-kit', message: `PPTX 渲染引擎不可用：${err?.message ?? String(err)}`, installationHint: `在 dsh-ppt 所在项目或独立技能目录安装：npm install --ignore-scripts ${RENDERER_PACKAGE}@${RENDERER_VERSION}（${RENDERER_VERSIONS.join(' / ')} 均受支持）。Windows 还需与 Node 架构匹配的 Microsoft Visual C++ v14 运行库。` })
const missingDependency = (err) => ['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'unavailable'].includes(err?.code)

function readBounded(path, limit, name) {
  const info = lstatSync(path)
  if (!info.isFile()) fail(`${name} 需为普通文件`)
  if (info.size === 0 || info.size > limit) fail(`${name} 为空或超过 ${limit} 字节`, 'size-limit')
  const bytes = readFileSync(path)
  if (bytes.length !== info.size || bytes.length > limit) fail(`${name} 在读取时发生变化`, 'source-changed')
  return bytes
}

function classicExtra(bytes, offset, size) {
  for (const end = offset + size; offset < end;) {
    if (offset + 4 > end) fail('PPTX ZIP 扩展字段损坏', 'invalid-document')
    const id = bytes.readUInt16LE(offset), len = bytes.readUInt16LE(offset + 2)
    if (id === 1) fail('PPTX 渲染不支持 ZIP64，请用标准 PPTX 重新保存', 'invalid-document')
    if ((offset += 4 + len) > end) fail('PPTX ZIP 扩展字段越界', 'invalid-document')
  }
}

function presentationXml(bytes) {
  let end = -1
  for (let o = bytes.length - 22, min = Math.max(0, bytes.length - 65557); o >= min; o -= 1) {
    if (bytes.readUInt32LE(o) === 0x06054b50 && o + 22 + bytes.readUInt16LE(o + 20) === bytes.length) { end = o; break }
  }
  if (end < 0 || bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) fail('不支持的 PPTX ZIP 容器', 'invalid-document')
  const count = bytes.readUInt16LE(end + 10), length = bytes.readUInt32LE(end + 12), start = bytes.readUInt32LE(end + 16)
  if (count === 65535 || count > 20000 || start + length > end) fail('PPTX ZIP 目录无效或超过限制', 'invalid-document')
  let offset = start, presentation
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > start + length || bytes.readUInt32LE(offset) !== 0x02014b50) fail('PPTX ZIP 目录损坏', 'invalid-document')
    const flags = bytes.readUInt16LE(offset + 8), method = bytes.readUInt16LE(offset + 10)
    const comp = bytes.readUInt32LE(offset + 20), exp = bytes.readUInt32LE(offset + 24)
    const nLen = bytes.readUInt16LE(offset + 28), extra = bytes.readUInt16LE(offset + 30), comment = bytes.readUInt16LE(offset + 32)
    const next = offset + 46 + nLen + extra + comment
    if (next > start + length) fail('PPTX ZIP 文件名无效', 'invalid-document')
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nLen), local = bytes.readUInt32LE(offset + 42)
    if (comp === 0xffffffff || exp === 0xffffffff || local === 0xffffffff || local + 30 > start || bytes.readUInt32LE(local) !== 0x04034b50) fail('PPTX ZIP64 或文件偏移无效', 'invalid-document')
    classicExtra(bytes, offset + 46 + nLen, extra)
    const localExtra = local + 30 + bytes.readUInt16LE(local + 26), localExtraSize = bytes.readUInt16LE(local + 28)
    if (localExtra + localExtraSize + comp > start) fail('PPTX ZIP 文件越界', 'invalid-document')
    classicExtra(bytes, localExtra, localExtraSize)
    if (name === 'ppt/presentation.xml') {
      if (flags & 1 || exp > RECEIPT_LIMIT || comp > RECEIPT_LIMIT) fail('PPTX 页面信息加密或超过限制', 'invalid-document')
      const dataOff = localExtra + localExtraSize
      if (dataOff + comp > start) fail('PPTX 页面信息越界', 'invalid-document')
      const data = bytes.subarray(dataOff, dataOff + comp)
      const xml = method === 0 ? data : method === 8 ? inflateRawSync(data, { maxOutputLength: RECEIPT_LIMIT }) : fail('PPTX 压缩格式不支持', 'invalid-document')
      if (xml.length !== exp) fail('PPTX 页面信息长度不匹配', 'invalid-document')
      presentation = xml.toString('utf8')
    }
    offset = next
  }
  if (presentation === undefined) fail('PPTX 缺少 ppt/presentation.xml', 'invalid-document')
  return presentation
}

function slideCount(xml) {
  const list = /<(?:[\w.-]+:)?sldIdLst\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?sldIdLst\s*>/.exec(xml.replace(/<!--[\s\S]*?-->/g, ''))?.[1]
  return (list?.match(/<(?:[\w.-]+:)?sldId\b/g) ?? []).length
}

function validPng(bytes, { width, height }) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width > 8192 || height > 8192 || width * height > 16777216
    || bytes.length < 45 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)
    || bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR'
    || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height) return false
  // Walk chunk boundaries without allocating a decompressed bitmap. IDAT
  // chunks form one contiguous stream and IEND must terminate the file.
  let dataBytes = 0, zlibHeader = 0, inData = false, endedData = false
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset), type = bytes.toString('latin1', offset + 4, offset + 8)
    const payload = offset + 8
    offset += size + 12
    if (offset > bytes.length || type === 'IHDR') return false
    if (type === 'IEND') {
      // Two-byte zlib header, deflate block, four-byte Adler trailer. PNG
      // requires deflate with a window <= 32 KiB and no preset dictionary.
      return size === 0 && offset === bytes.length && dataBytes >= 8 &&
        (zlibHeader & 0x8f20) === 0x0800 && zlibHeader % 31 === 0
    }
    if (type === 'IDAT') {
      if (endedData) return false
      inData = true
      for (let j = 0; j < size && dataBytes + j < 2; j++) zlibHeader = zlibHeader * 256 + bytes[payload + j]
      dataBytes += size
    } else if (inData) endedData = true
  }
  return false
}

function geometry(bytes, width) {
  const xml = presentationXml(bytes), tag = xml.match(/<(?:[\w.-]+:)?sldSz\b[^>]*>/)?.[0]
  const cx = Number(tag?.match(/\bcx\s*=\s*["'](\d+)["']/)?.[1]), cy = Number(tag?.match(/\bcy\s*=\s*["'](\d+)["']/)?.[1])
  const count = slideCount(xml)
  if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cy) || cx <= 0 || cy <= 0 || !count || count > PAGE_LIMIT) fail('PPTX 页面尺寸或页数无效（最多120页）', 'invalid-document')
  const dpi = width * 914400 / cx
  if (dpi < 24 || dpi > 600 || width * cy / cx > 8192) fail('目标宽度超出此 PPTX 页面尺寸的渲染限制', 'size-limit')
  return { dpi, slideCount: count }
}

async function loadKitEntry(entry) {
  const kit = await import(pathToFileURL(entry).href)
  if (!supportsEngineResolver(kit.ENGINE_VERSION) || !process.versions.electron || !ASAR_SEGMENT.test(entry)) return kit
  const fromKit = createRequire(entry)
  return {
    ENGINE_VERSION: kit.ENGINE_VERSION,
    createConverter: (options) => kit.createConverter({
      ...options,
      resolveEnginePackage: (name) => {
        const manifest = fromKit.resolve(`${name}/package.json`)
        return name === `${RENDERER_PACKAGE}-wasm` ? manifest : manifest.replace(ASAR_SEGMENT, '.asar.unpacked')
      },
    }),
  }
}

async function loadRenderer() {
  const req = createRequire(import.meta.url)
  let fallback
  for (const dir of req.resolve.paths(RENDERER_PACKAGE) ?? []) {
    const cand = join(dir, RENDERER_PACKAGE, 'package.json')
    let manifest
    try { manifest = JSON.parse(readFileSync(cand, 'utf8')) } catch (e) { if (e.code === 'ENOENT') continue; throw e }
    if (manifest.name !== RENDERER_PACKAGE || typeof manifest.main !== 'string' || !isSupportedVersion(manifest.version)) continue
    const entry = req.resolve(join(dirname(cand), manifest.main))
    // Respect Node's search order among compatible 0.2.x installations.
    // Keep the existing 0.1.5 fallback even if nearer packages are unsupported.
    if (supportsEngineResolver(manifest.version)) return loadKitEntry(entry)
    fallback = fallback ?? entry
  }
  return loadKitEntry(fallback ?? req.resolve(RENDERER_PACKAGE))
}

function reserveDirectory(base) {
  mkdirSync(dirname(base), { recursive: true })
  for (let i = 0; i < 10000; i += 1) {
    const cand = i ? `${base}-${i}` : base
    try { mkdirSync(cand); return cand } catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  fail('渲染目录重名过多，请指定新的 outputDir')
}

function cleanupOwned(root, owned) {
  if (root && owned && dirname(resolve(owned)) === resolve(root) && (basename(owned).startsWith('.partial-') || basename(owned) === 'artifacts')) {
    rmSync(owned, { recursive: true, force: true })
  }
  if (root) { try { rmdirSync(root) } catch (e) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e } }
}

function relativeFile(root, path) {
  const v = relative(root, absolute(path, '引擎输出路径'))
  if (!v || v === '..' || v.startsWith(`..${sep}`) || isAbsolute(v)) fail('引擎输出路径不在本次目录内')
  return v.split(sep).join('/')
}

function fileRecord(root, path, budget) {
  const file = relativeFile(root, path), bytes = readBounded(path, OUTPUT_LIMIT, '渲染输出')
  if ((budget.bytes += bytes.length) > OUTPUT_LIMIT) fail('本次渲染输出超过128MiB', 'size-limit')
  return { record: { file, byteLength: bytes.length, sha256: sha256(bytes) }, bytes }
}

export async function renderDeck(options = {}, loadKit = loadRenderer) {
  abort(options.signal)
  const pptxPath = absolute(options.pptxPath, 'pptxPath')
  if (extname(pptxPath).toLowerCase() !== '.pptx') fail('pptxPath 需为 .pptx 文件')
  const format = options.format ?? 'png'
  if (!['png', 'pdf', 'both'].includes(format)) fail('format 需为 png / pdf / both')
  const width = integer(options.width, 1440, 320, 3840, 'width'), timeoutMs = integer(options.timeoutMs, 120000, 1000, 300000, 'timeoutMs')
  const base = options.outputDir === undefined ? join(dirname(pptxPath), `${basename(pptxPath, extname(pptxPath))}-render`) : absolute(options.outputDir, 'outputDir')
  let kit
  try { kit = await loadKit() } catch (e) { abort(options.signal); if (missingDependency(e)) return unavailable(e); throw e }
  abort(options.signal)
  if (!isSupportedVersion(kit.ENGINE_VERSION) || typeof kit.createConverter !== 'function') {
    return unavailable(new Error(`需要 ${RENDERER_PACKAGE}@${RENDERER_VERSIONS.join(' 或 ')}，当前模块版本为 ${String(kit.ENGINE_VERSION ?? '未知')}`))
  }
  const input = readBounded(pptxPath, INPUT_LIMIT, 'PPTX'), sourceSha256 = sha256(input), shape = geometry(input, width)
  let converter
  try { converter = await kit.createConverter({ timeoutMs, maxInputBytes: INPUT_LIMIT, maxOutputBytes: OUTPUT_LIMIT, maxArchiveEntries: 20000, maxUncompressedBytes: 512 * 1024 * 1024, fontMetadataCacheDirectory: false }) }
  catch (e) { abort(options.signal); if (missingDependency(e)) return unavailable(e); throw e }

  let root, staging, committed = false
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(Object.assign(new Error(`PPTX 渲染超过 ${timeoutMs}ms`), { code: 'timeout' })), timeoutMs)
  timer.unref()
  const opSig = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal
  try {
    abort(opSig)
    root = reserveDirectory(base); staging = join(root, `.partial-${randomUUID()}`); mkdirSync(staging)
    const snapshot = join(staging, 'source.pptx'); writeFileSync(snapshot, input, { flag: 'wx' })
    const destination = join(root, 'artifacts'), budget = { bytes: 0 }, fonts = []
    const receipt = {
      schemaVersion: 1, producer: 'dsh-ppt-render', status: 'rendered', visual: 'not-verified', createdAt: new Date().toISOString(),
      renderer: { package: RENDERER_PACKAGE, version: kit.ENGINE_VERSION, backend: converter.backend },
      source: { sha256: sourceSha256, byteLength: input.length }, format, slideCount: shape.slideCount, missingFonts: [], pngs: [],
    }
    if (!['native', 'wasm'].includes(converter.backend)) fail('引擎未返回有效 backend')
    if (format !== 'pdf') {
      const images = await converter.renderImages({ inputPath: snapshot, outputDir: join(staging, 'pages'), pages: 'all', dpi: shape.dpi, maxPages: PAGE_LIMIT, maxPixels: 16777216, maxDimension: 8192 }, opSig)
      abort(opSig)
      if (images.sourceSha256 !== sourceSha256 || !Number.isSafeInteger(images.pageCount) || images.pageCount < 1 || images.pageCount > PAGE_LIMIT || images.images?.length !== images.pageCount) fail('引擎未返回完整且匹配输入的逐页图片')
      if (images.pageCount !== shape.slideCount) fail('渲染引擎返回的图片页数与 PPTX 页数不匹配')
      fonts.push(images.missingFonts ?? [])
      const seen = new Set(), files = new Set()
      for (const item of images.images) {
        const { record, bytes } = fileRecord(staging, item.path, budget)
        if (!Number.isSafeInteger(item.page) || item.page < 1 || item.page > images.pageCount || seen.has(item.page)) fail('引擎返回重复或无效页码')
        seen.add(item.page)
        if (files.has(record.file)) fail('引擎为多个页面返回了同一图片路径')
        files.add(record.file)
        if (!validPng(bytes, item)) fail('引擎PNG格式或尺寸不匹配')
        receipt.pngs.push({ page: item.page, ...record, width: item.width, height: item.height })
      }
      receipt.pngs.sort((a, b) => a.page - b.page)
      const mPath = join(staging, 'pages', 'manifest.json')
      writeFileSync(mPath, JSON.stringify({ ...images, inputPath: pptxPath, images: images.images.map((it) => ({ ...it, path: join(destination, relativeFile(staging, it.path)) })) }, null, 2) + '\n')
      receipt.manifest = fileRecord(staging, mPath, budget).record
    }
    if (format !== 'png') {
      const pdfPath = join(staging, 'document.pdf'), exported = await converter.convert({ inputPath: snapshot, outputPath: pdfPath }, opSig)
      abort(opSig)
      const { record, bytes } = fileRecord(staging, pdfPath, budget)
      if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) fail('引擎未生成有效PDF')
      receipt.pdf = record; fonts.push(exported.missingFonts ?? [])
    }
    receipt.missingFonts = [...new Set(fonts.flat().filter((v) => typeof v === 'string'))].sort()
    abort(opSig); unlinkSync(snapshot)
    writeFileSync(join(staging, 'render-receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
    await converter.dispose(); converter = undefined
    abort(opSig)
    if (sha256(readBounded(pptxPath, INPUT_LIMIT, 'PPTX')) !== sourceSha256) fail('PPTX 在渲染期间已修改，请重新渲染', 'source-changed')
    if (existsSync(destination)) fail('本次渲染提交目录发生冲突')
    renameSync(staging, destination); staging = undefined; committed = true
    return resultFromReceipt(receipt, join(destination, 'render-receipt.json'))
  } finally {
    if (converter) { try { await converter.dispose() } catch {} }
    clearTimeout(timer)
    if (!committed) cleanupOwned(root, staging)
  }
}

const resultFromReceipt = (receipt, receiptPath) => {
  const root = dirname(receiptPath)
  return {
    ok: true, status: 'rendered', backend: receipt.renderer.backend, rendererVersion: receipt.renderer.version,
    slideCount: receipt.slideCount, sourceSha256: receipt.source.sha256, missingFonts: receipt.missingFonts,
    ...(receipt.pngs.length ? { pngPaths: receipt.pngs.map((img) => resolve(root, img.file)) } : {}),
    ...(receipt.pdf ? { pdfPath: resolve(root, receipt.pdf.file) } : {}), receiptPath, outputDir: dirname(root), visual: 'not-verified',
  }
}
const unverified = (message, reason) => ({ ok: false, status: 'not-verified', message, reason, visual: 'not-verified' })

function receiptFile(root, record) {
  if (!record || typeof record.file !== 'string' || isAbsolute(record.file) || record.file.includes('\\') || record.file.split('/').some((p) => !p || p === '.' || p === '..') || !/^[0-9a-f]{64}$/.test(record.sha256) || !Number.isSafeInteger(record.byteLength) || record.byteLength < 1 || record.byteLength > OUTPUT_LIMIT) fail('渲染收据文件记录无效')
  const p = resolve(root, record.file)
  relativeFile(root, p)
  const bytes = readBounded(p, OUTPUT_LIMIT, '渲染收据输出')
  if (bytes.length !== record.byteLength || sha256(bytes) !== record.sha256) fail('渲染输出内容已变化')
  return bytes
}

export function readRenderReceipt(pptxPath, receiptPath) {
  try {
    const inputPath = absolute(pptxPath, 'pptxPath'), path = absolute(receiptPath, 'receiptPath')
    const r = JSON.parse(readBounded(path, RECEIPT_LIMIT, '渲染收据').toString('utf8'))
    if (r.schemaVersion !== 1 || r.producer !== 'dsh-ppt-render' || r.status !== 'rendered' || r.renderer?.package !== RENDERER_PACKAGE || !isSupportedVersion(r.renderer?.version) || !['native', 'wasm'].includes(r.renderer?.backend) || !['png', 'pdf', 'both'].includes(r.format) || !Number.isSafeInteger(r.slideCount) || r.slideCount < 1 || r.slideCount > PAGE_LIMIT || !Array.isArray(r.pngs) || !Array.isArray(r.missingFonts) || r.missingFonts.some((n) => typeof n !== 'string') || !/^[0-9a-f]{64}$/.test(r.source?.sha256)) return unverified('收据格式或渲染版本不匹配', 'invalid-receipt')
    const input = readBounded(inputPath, INPUT_LIMIT, 'PPTX')
    if (input.length !== r.source.byteLength || sha256(input) !== r.source.sha256) return unverified('PPTX 与渲染时的内容不同', 'source-changed')
    if ((r.format !== 'pdf' && (r.pngs.length !== r.slideCount || !r.manifest)) || (r.format !== 'png' && !r.pdf) || (r.format === 'pdf' && r.pngs.length) || (r.format === 'png' && r.pdf)) return unverified('收据缺少完整渲染输出', 'incomplete-output')
    if (slideCount(presentationXml(input)) !== r.slideCount) return unverified('收据页数与原始 PPTX 不匹配', 'incomplete-output')
    const records = [...r.pngs, ...(r.pdf ? [r.pdf] : []), ...(r.manifest ? [r.manifest] : [])]
    if (records.reduce((s, rec) => s + (Number.isSafeInteger(rec?.byteLength) ? rec.byteLength : OUTPUT_LIMIT + 1), 0) > OUTPUT_LIMIT) return unverified('收据输出总量超过128MiB', 'invalid-receipt')
    if (new Set(records.map(rec => rec?.file)).size !== records.length) return unverified('收据中的输出文件路径重复', 'invalid-receipt')
    const pages = new Set()
    for (const img of r.pngs) {
      if (!Number.isSafeInteger(img.page) || img.page < 1 || img.page > r.slideCount || pages.has(img.page) || !Number.isSafeInteger(img.width) || !Number.isSafeInteger(img.height) || img.width < 1 || img.height < 1 || img.width * img.height > 16777216) return unverified('收据页码或图片尺寸无效', 'invalid-receipt')
      pages.add(img.page)
      if (!validPng(receiptFile(dirname(path), img), img)) return unverified('收据中的图片尺寸或格式不匹配', 'invalid-receipt')
    }
    r.pngs.sort((a, b) => a.page - b.page)
    if (r.pdf && receiptFile(dirname(path), r.pdf).toString('ascii', 0, 5) !== '%PDF-') return unverified('收据中的 PDF 格式不匹配', 'invalid-receipt')
    if (r.manifest) receiptFile(dirname(path), r.manifest)
    return resultFromReceipt(r, path)
  } catch (e) { return unverified(`收据验证失败：${e.message}`, 'invalid-or-changed-output') }
}
