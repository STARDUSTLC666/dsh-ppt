/**
 * deck-utils.mjs —— dsh-ppt 零外部依赖共享底层工具库（仅使用 Node 内置模块）。
 * 统一 ZIP 读写（Node 24 原生 C++ zlib.crc32 + 媒体 STORE + XML L1）、光栅图像头校验、
 * OOXML 关系/路径/快速平衡标签扫描、DrawingML 颜色修饰解析与形状展平。
 */

import { posix } from 'node:path'
import { crc32 as nativeCrc32, deflateRawSync, inflateRawSync, inflateSync } from 'node:zlib'

// ---------------------------------------------------------------------------
// 通用断言、文本清洗与视觉宽度
// ---------------------------------------------------------------------------

export const fail = (zh, en) => { throw new Error('dsh-ppt：' + zh + (en ? ' / ' + en : '')) }
export const abort = (signal) => { signal?.throwIfAborted() }
export const cleanStr = (value, maxLen = 0) => {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim()
  return maxLen > 0 ? s.slice(0, maxLen) : s
}
export function measureVisualWidth(plainText) {
  let w = 0
  for (const ch of String(plainText ?? '')) w += /[^\x00-\xff]/.test(ch) ? 1 : 0.55
  return w
}

// ---------------------------------------------------------------------------
// 严格 6 位 Hex 规范化 & ISO/IEC 29500 DrawingML 颜色修饰解析器
// ---------------------------------------------------------------------------

export function normalizeHex6(color, fallback = '000000') {
  const s = String(color ?? '').trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase()
  if (/^[0-9a-fA-F]{3}$/.test(s)) return (s[0] + s[0] + s[1] + s[1] + s[2] + s[2]).toUpperCase()
  if (/^[0-9a-fA-F]{8}$/.test(s)) return s.slice(0, 6).toUpperCase()
  const fb = String(fallback ?? '000000').trim().replace(/^#/, '')
  return /^[0-9a-fA-F]{6}$/.test(fb) ? fb.toUpperCase() : '000000'
}
export const hex6 = normalizeHex6
export const clamp01 = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0)
export const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
export const linearToSrgb = (c) => { const v = clamp01(c); return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055 }

export function rgbToHsl01(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}

export function hslToRgb01(h, s, l) {
  if (s === 0) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q
  const hue = (t) => {
    const u = ((t % 1) + 1) % 1
    return u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p
  }
  return [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)]
}

export const SCHEME_PROP_MAP = Object.freeze({
  dk1: 'dark1', lt1: 'light1', dk2: 'dark2', lt2: 'light2', bg1: 'light1', tx1: 'dark1', bg2: 'light2', tx2: 'dark2',
  dark1: 'dark1', light1: 'light1', dark2: 'dark2', light2: 'light2',
  accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6',
  hlink: 'hyperlink', folHlink: 'followedHyperlink', hyperlink: 'hyperlink', followedHyperlink: 'followedHyperlink', phClr: 'accent1',
})

export const PRESET_COLOR_HEX = Object.freeze({
  black: '#000000', white: '#FFFFFF', navy: '#000080', darkblue: '#00008B', midnightblue: '#191970', royalblue: '#4169E1',
  teal: '#008080', darkgreen: '#006400', seagreen: '#2E8B57', darkred: '#8B0000', crimson: '#DC143C', firebrick: '#B22222',
  gold: '#FFD700', orange: '#FFA500', darkslategray: '#2F4F4F', slategray: '#708090', gray: '#808080', lightgray: '#D3D3D3',
})

function strictHexOrNull(raw) {
  const s = String(raw ?? '').trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{6}$/.test(s)) return '#' + s.toUpperCase()
  if (/^[0-9a-fA-F]{3}$/.test(s)) return '#' + (s[0] + s[0] + s[1] + s[1] + s[2] + s[2]).toUpperCase()
  return null
}

export function resolveColorModifiers(baseHex, mods) {
  const norm = strictHexOrNull(baseHex)
  if (!norm) return baseHex
  const steps = Array.isArray(mods) ? mods : mods && typeof mods === 'object' ? Object.entries(mods).map(([kind, val]) => ({ kind, val })) : []
  if (steps.length === 0) return norm
  let rgb = [1, 3, 5].map((i) => parseInt(norm.slice(i, i + 2), 16) / 255)
  for (const step of steps) {
    if (!step || typeof step.val !== 'number' || !Number.isFinite(step.val)) continue
    const ratio = step.val / 100000
    if (step.kind === 'tint') rgb = rgb.map((c) => linearToSrgb(srgbToLinear(c) * ratio + (1 - ratio)))
    else if (step.kind === 'shade') rgb = rgb.map((c) => linearToSrgb(srgbToLinear(c) * ratio))
    else if (step.kind === 'lumMod' || step.kind === 'lumOff') {
      const [h, s, l] = rgbToHsl01(...rgb)
      rgb = hslToRgb01(h, s, clamp01(step.kind === 'lumMod' ? l * ratio : l + ratio))
    } else if (step.kind === 'satMod' || step.kind === 'satOff') {
      const [h, s, l] = rgbToHsl01(...rgb)
      rgb = hslToRgb01(h, clamp01(step.kind === 'satMod' ? s * ratio : s + ratio), l)
    } else if (step.kind === 'hueMod' || step.kind === 'hueOff') {
      const [h, s, l] = rgbToHsl01(...rgb)
      rgb = hslToRgb01((((step.kind === 'hueMod' ? h * ratio : h + step.val / 21600000) % 1) + 1) % 1, s, l)
    }
  }
  return '#' + rgb.map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0').toUpperCase()).join('')
}

export function parseXmlModifiers(innerXml) {
  if (!innerXml) return []
  const mods = []
  for (const m of innerXml.matchAll(/<a:(lumMod|lumOff|tint|shade|satMod|satOff|hueMod|hueOff)\b[^>]*\bval=["'](-?\d+)["'][^>]*\/?>/g)) {
    mods.push({ kind: m[1], val: Number(m[2]) })
  }
  return mods
}

export function resolveXmlColorElement(xmlFragment, themeScheme, colorMap) {
  if (!xmlFragment || typeof xmlFragment !== 'string') return null
  const m = /<a:(srgbClr|schemeClr|sysClr|prstClr)\b([^>]*)(?:\/>|>([\s\S]*?)<\/a:\1>)/.exec(xmlFragment)
  if (!m) return null
  const [, tag, attrs, inner] = m
  const val = getXmlAttr(attrs, 'val').trim()
  let baseHex = null
  if (tag === 'srgbClr') baseHex = strictHexOrNull(val)
  else if (tag === 'sysClr') baseHex = strictHexOrNull(getXmlAttr(attrs, 'lastClr').trim()) || (/windowtext|buttontext|menutext/i.test(val) ? '#000000' : /window|highlighttext/i.test(val) ? '#FFFFFF' : null)
  else if (tag === 'prstClr') baseHex = PRESET_COLOR_HEX[val.toLowerCase()] ?? null
  else if (val && themeScheme) {
    const mapped = (colorMap && colorMap[val]) || val
    baseHex = strictHexOrNull(themeScheme[SCHEME_PROP_MAP[mapped] || SCHEME_PROP_MAP[val] || mapped])
  }
  if (!baseHex) return null
  const mods = parseXmlModifiers(inner)
  return mods.length ? resolveColorModifiers(baseHex, mods) : baseHex
}

// ---------------------------------------------------------------------------
// 高性能零依赖 ZIP 读写（Node 24 原生 C++ zlib.crc32 + 媒体 STORE + XML L1）
// ---------------------------------------------------------------------------

export const crc32Buf = (buf) => nativeCrc32(Buffer.isBuffer(buf) ? buf : Buffer.from(buf)) >>> 0
const STORE_MEDIA_RE = /\.(?:png|jpe?g|webp|gif|mp4|zip)$/i

export function buildZip(entries, options = {}) {
  const level = options.level ?? 1
  const chunks = [], central = []
  let offset = 0, centralSize = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8'), nLen = name.length
    let crc, method, payload, uLen
    if (entry.precompressed) {
      ({ crc, method, payload, uncompLen: uLen } = entry.precompressed)
    } else {
      const data = Buffer.isBuffer(entry.data) ? entry.data : entry.data instanceof Uint8Array
        ? Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength)
        : Buffer.from(String(entry.data), 'utf8')
      uLen = data.length; crc = crc32Buf(data)
      const useStore = entry.store === true || (entry.store !== false && STORE_MEDIA_RE.test(entry.name))
      method = useStore ? 0 : 8
      payload = useStore ? data : deflateRawSync(data, { level })
    }
    const cLen = payload.length
    const lh = Buffer.allocUnsafe(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8)
    lh.writeUInt32LE(0x00210000, 10); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(cLen, 18); lh.writeUInt32LE(uLen, 22)
    lh.writeUInt16LE(nLen, 26); lh.writeUInt16LE(0, 28)
    chunks.push(lh, name, payload)
    const ch = Buffer.allocUnsafe(46)
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8)
    ch.writeUInt16LE(method, 10); ch.writeUInt32LE(0x00210000, 12); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(cLen, 20)
    ch.writeUInt32LE(uLen, 24); ch.writeUInt16LE(nLen, 28); ch.writeUInt32LE(0, 30); ch.writeUInt32LE(0, 34); ch.writeUInt32LE(0, 38)
    ch.writeUInt32LE(offset, 42)
    central.push(ch, name)
    offset += 30 + nLen + cLen
    centralSize += 46 + nLen
  }
  const end = Buffer.allocUnsafe(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(0, 4); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(0, 20)
  chunks.push(...central, end)
  return Buffer.concat(chunks)
}

export function openZipArchive(bytes, options = {}) {
  const maxEntryBytes = options.maxEntryBytes ?? 32 * 1024 * 1024
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b) fail('无效的 Office 压缩包文件头（非标准 ZIP）', 'Invalid Office ZIP archive header')
  let eocd = -1
  for (let i = buf.length - 22, min = Math.max(0, buf.length - 65557); i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) fail('Office 文件 ZIP 中央目录缺失或已损坏', 'Missing ZIP End of Central Directory')
  const total = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12), cdOff = buf.readUInt32LE(eocd + 16)
  if (cdOff + cdSize > buf.length) fail('Office 文件 ZIP 中央目录越界', 'ZIP Central Directory out of bounds')
  const entries = new Map(), lowerMap = new Map()
  for (let i = 0, pos = cdOff; i < total && pos + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break
    const nLen = buf.readUInt16LE(pos + 28), eLen = buf.readUInt16LE(pos + 30), cLen = buf.readUInt16LE(pos + 32)
    const uncompSize = buf.readUInt32LE(pos + 24)
    const name = buf.toString('utf8', pos + 46, pos + 46 + nLen).replace(/\\/g, '/').replace(/^\/+/, '')
    if (!name.includes('..') && uncompSize <= maxEntryBytes) {
      const meta = { name, method: buf.readUInt16LE(pos + 10), compSize: buf.readUInt32LE(pos + 20), uncompSize, localOffset: buf.readUInt32LE(pos + 42) }
      entries.set(name, meta); lowerMap.set(name.toLowerCase(), meta)
    }
    pos += 46 + nLen + eLen + cLen
  }
  const getMeta = (n) => { const k = String(n ?? '').replace(/\\/g, '/').replace(/^\/+/, ''); return entries.get(k) || lowerMap.get(k.toLowerCase()) || null }
  const readBuffer = (name) => {
    const m = getMeta(name)
    if (!m) return null
    const lh = m.localOffset
    if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) fail('Office ZIP 本地文件头损坏：' + m.name, 'Corrupt ZIP local header: ' + m.name)
    const start = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28), end = start + m.compSize
    if (end > buf.length) fail('Office ZIP 条目数据截断：' + m.name, 'Truncated ZIP entry: ' + m.name)
    const slice = buf.subarray(start, end)
    if (m.method === 0) return Buffer.from(slice)
    if (m.method === 8) {
      try { return inflateRawSync(slice, { maxOutputLength: maxEntryBytes }) }
      catch (err) { fail('Office ZIP 解压失败（' + m.name + '）：' + err.message) }
    }
    fail('不支持的 Office ZIP 压缩方式：' + m.method)
  }
  return {
    has: (name) => Boolean(getMeta(name)),
    list: (prefix = '') => { const p = String(prefix).replace(/^\/+/, '').toLowerCase(); return [...entries.keys()].filter((k) => !p || k.toLowerCase().startsWith(p)) },
    readBuffer,
    readText: (name) => { const b = readBuffer(name); return b ? b.toString('utf8') : '' },
  }
}

// ---------------------------------------------------------------------------
// 统一光栅图像头校验（PNG / JPEG / GIF / WebP）
// ---------------------------------------------------------------------------

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const JPEG_EOI = Buffer.from([0xff, 0xd9])

export function inspectRasterImageBytes(bytes, options = {}) {
  const { maxBytes = 0, maxDim = 16000, verifyPngIdat = false, requireJpegEoi = false } = options
  if (!bytes || bytes.byteLength < 12 || (maxBytes > 0 && bytes.byteLength > maxBytes)) return null
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  const validDim = (w, h) => w > 0 && h > 0 && w <= maxDim && h <= maxDim

  if (buf.length >= 33 && buf.subarray(0, 8).equals(PNG_SIG)) {
    if (buf.toString('ascii', 12, 16) !== 'IHDR') return null
    const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20)
    if (!validDim(width, height)) return null
    if (verifyPngIdat) {
      if (buf.length < 45) return null
      let off = 8, ended = false
      const idats = []
      while (off + 12 <= buf.length) {
        const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8)
        if (off + len + 12 > buf.length) return null
        if (type === 'IDAT') idats.push(buf.subarray(off + 8, off + 8 + len))
        if (type === 'IEND') { ended = true; break }
        off += len + 12
      }
      if (!ended || idats.length === 0) return null
      try { inflateSync(Buffer.concat(idats), { maxOutputLength: 128 * 1024 * 1024 }) } catch { return null }
    }
    return { width, height, mime: 'image/png', ext: 'png', bytes: buf }
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2, width = 0, height = 0
    while (off + 4 < buf.length && buf[off] === 0xff) {
      while (off < buf.length && buf[off] === 0xff) off += 1
      if (off >= buf.length) break
      const mk = buf[off++]
      if (mk === 0xd9 || mk === 0xda) break
      if (mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7)) continue
      if (off + 2 > buf.length) return null
      const len = buf.readUInt16BE(off)
      if (len < 2 || off + len > buf.length) return null
      if ((mk === 0xc0 || mk === 0xc1 || mk === 0xc2) && len >= 7) {
        height = buf.readUInt16BE(off + 3); width = buf.readUInt16BE(off + 5)
        if (!requireJpegEoi) break
      }
      off += len
    }
    if (!validDim(width, height) || (requireJpegEoi && !buf.subarray(-2).equals(JPEG_EOI))) return null
    return { width, height, mime: 'image/jpeg', ext: 'jpg', bytes: buf }
  }
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16)
    const [width, height] = chunk === 'VP8 '
      ? [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff]
      : chunk === 'VP8L'
        ? [(buf.readUInt32LE(21) & 0x3fff) + 1, ((buf.readUInt32LE(21) >> 14) & 0x3fff) + 1]
        : chunk === 'VP8X'
          ? [1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)), 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))]
          : [0, 0]
    return validDim(width, height) ? { width, height, mime: 'image/webp', ext: 'webp', bytes: buf } : null
  }
  if (buf.length >= 10 && (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')) {
    const width = buf.readUInt16LE(6), height = buf.readUInt16LE(8)
    return validDim(width, height) ? { width, height, mime: 'image/gif', ext: 'gif', bytes: buf } : null
  }
  return null
}

// ---------------------------------------------------------------------------
// OOXML XML 实体解码、属性正则缓存、快速平衡标签扫描与包关系辅助
// ---------------------------------------------------------------------------

export function decodeXmlEntities(str) {
  const s = String(str ?? '')
  if (!s.includes('&')) return s
  const cp = (n) => (Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '')
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => cp(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => cp(Number.parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

const XML_ATTR_RE_CACHE = new Map()
export function getXmlAttr(attrs, name) {
  if (!attrs || !name) return ''
  let re = XML_ATTR_RE_CACHE.get(name)
  if (!re) {
    re = new RegExp(`(?:^|\\s)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=["']([^"']*)["']`)
    XML_ATTR_RE_CACHE.set(name, re)
  }
  const m = re.exec(attrs)
  return m ? m[1] : ''
}

function findTagClose(xml, startIdx) {
  for (let i = startIdx, q = ''; i < xml.length; i += 1) {
    const ch = xml[i]
    if (q) { if (ch === q) q = '' }
    else if (ch === '"' || ch === "'") q = ch
    else if (ch === '>') return i
  }
  return -1
}

const isTagBoundary = (ch) => ch === undefined || ch === '>' || ch === '/' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'

export function findBalancedElements(xml, tagName) {
  if (typeof xml !== 'string' || !xml || !tagName) return []
  const openPrefix = '<' + tagName
  if (!xml.includes(openPrefix)) return []
  const closePrefix = '</' + tagName
  const hasSpecial = xml.includes('<!--') || xml.includes('<![CDATA[')
  const skipSpecial = (idx) => {
    if (xml.startsWith('<!--', idx)) { const e = xml.indexOf('-->', idx + 4); return e < 0 ? xml.length : e + 3 }
    if (xml.startsWith('<![CDATA[', idx)) { const e = xml.indexOf(']]>', idx + 9); return e < 0 ? xml.length : e + 3 }
    return -1
  }
  const out = [], len = xml.length
  for (let i = 0; i < len;) {
    const lt = hasSpecial ? xml.indexOf('<', i) : xml.indexOf(openPrefix, i)
    if (lt < 0) break
    if (hasSpecial) { const sk = skipSpecial(lt); if (sk >= 0) { i = sk; continue } }
    if (!xml.startsWith(openPrefix, lt) || !isTagBoundary(xml[lt + openPrefix.length])) { i = lt + 1; continue }
    const firstGt = findTagClose(xml, lt + openPrefix.length)
    if (firstGt < 0) break
    const rawOpen = xml.slice(lt, firstGt + 1), selfClosing = /\/\s*>$/.test(rawOpen)
    const attrs = xml.slice(lt + openPrefix.length, selfClosing ? firstGt - 1 : firstGt).trim()
    if (selfClosing) {
      out.push({ start: lt, end: firstGt + 1, outerXml: rawOpen, attrs, innerXml: '', selfClosing: true })
      i = firstGt + 1; continue
    }
    let depth = 1, cur = firstGt + 1, matchedEnd = -1, innerEnd = -1
    while (cur < len && depth > 0) {
      let nextLt
      if (hasSpecial) {
        nextLt = xml.indexOf('<', cur)
      } else {
        const no = xml.indexOf(openPrefix, cur), nc = xml.indexOf(closePrefix, cur)
        nextLt = no < 0 ? nc : nc < 0 ? no : Math.min(no, nc)
      }
      if (nextLt < 0) break
      if (hasSpecial) { const sk = skipSpecial(nextLt); if (sk >= 0) { cur = sk; continue } }
      if (xml.startsWith(openPrefix, nextLt) && isTagBoundary(xml[nextLt + openPrefix.length])) {
        const gt = findTagClose(xml, nextLt + openPrefix.length)
        if (gt < 0) break
        if (!/\/\s*>$/.test(xml.slice(nextLt, gt + 1))) depth += 1
        cur = gt + 1
      } else if (xml.startsWith(closePrefix, nextLt) && isTagBoundary(xml[nextLt + closePrefix.length])) {
        const gt = findTagClose(xml, nextLt + closePrefix.length)
        if (gt < 0) break
        if (--depth === 0) { innerEnd = nextLt; matchedEnd = gt + 1; break }
        cur = gt + 1
      } else { cur = nextLt + 1 }
    }
    if (matchedEnd > 0) {
      out.push({ start: lt, end: matchedEnd, outerXml: xml.slice(lt, matchedEnd), attrs, innerXml: xml.slice(firstGt + 1, innerEnd), selfClosing: false })
      i = matchedEnd
    } else { i = firstGt + 1 }
  }
  return out
}

export function stripXmlRanges(xml, ranges) {
  if (!ranges || ranges.length === 0) return xml
  let out = '', cursor = 0
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.start < cursor) continue
    out += xml.slice(cursor, r.start); cursor = r.end
  }
  return out + xml.slice(cursor)
}

export const safePartName = (name) => { const s = String(name ?? '').replace(/\\/g, '/').trim(); return !s ? '' : s.startsWith('/') ? s : '/' + s }
export const relsPathForPart = (partName) => { const p = safePartName(partName), idx = p.lastIndexOf('/'); return `${p.slice(0, idx)}/_rels/${p.slice(idx + 1)}.rels` }
export function resolvePartRelativePath(basePartPath, target) {
  const clean = String(target ?? '').replace(/\\/g, '/').trim()
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null
  return clean.startsWith('/') ? posix.normalize(clean) : posix.normalize(posix.join(posix.dirname(safePartName(basePartPath)), clean))
}

export function parseRelationshipsXml(xml) {
  if (!xml || typeof xml !== 'string') return []
  const rels = []
  for (const m of xml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = getXmlAttr(m[1], 'Id'), target = getXmlAttr(m[1], 'Target')
    if (id && target) rels.push({ id, type: getXmlAttr(m[1], 'Type'), target, targetMode: getXmlAttr(m[1], 'TargetMode') })
  }
  return rels
}

export function parseRelationshipsMap(xml) {
  const map = new Map()
  for (const r of parseRelationshipsXml(xml)) if (r.targetMode.toLowerCase() !== 'external') map.set(r.id, r)
  return map
}

const escAttr = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
export const buildRelationshipsXml = (rels) =>
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  rels.map((r) => `<Relationship Id="${escAttr(r.id)}" Type="${escAttr(r.type)}" Target="${escAttr(r.target)}"${r.targetMode ? ` TargetMode="${escAttr(r.targetMode)}"` : ''}/>`).join('') +
  '</Relationships>'

export function safeReadPartText(lib, pres, partName) {
  if (!partName) return ''
  const norm = safePartName(partName)
  for (const cand of [norm, norm.replace(/^\//, '')]) {
    try { const raw = lib.readPackagePart?.(pres, cand); if (raw && raw.byteLength > 0) return Buffer.from(raw).toString('utf8') } catch { /* missing */ }
  }
  return ''
}

// ---------------------------------------------------------------------------
// 统一 @office-kit/pptx 形状边界、去重键与递归展平
// ---------------------------------------------------------------------------

export function getBoundsSafe(lib, shape) {
  try { const r = lib.getShapeBoundsResolved?.(shape); if (r && Number.isFinite(r.w) && Number.isFinite(r.h)) return r } catch { /* fallback */ }
  try { return lib.getShapeBounds(shape) } catch { return null }
}

export function shapeDedupKey(lib, shape) {
  try { const id = lib.getShapeId?.(shape); if (id !== undefined && id !== null && String(id).trim() !== '') return `id:${String(id).trim()}` } catch { /* ignore */ }
  try { const xml = lib.getShapeXmlString?.(shape); const m = typeof xml === 'string' && /<p:cNvPr\b[^>]*\bid=["']([^"']+)["']/.exec(xml); if (m?.[1]) return `id:${m[1]}` } catch { /* ignore */ }
  return shape
}

export function flattenShapes(lib, shapes, depth = 0, seen = new Set()) {
  if (!Array.isArray(shapes) || depth > 8) return []
  const out = []
  for (const shape of shapes) {
    if (!shape) continue
    const key = shapeDedupKey(lib, shape)
    if (seen.has(key)) continue
    seen.add(key)
    let isGroup = false, children = null
    try { if (String(lib.getShapeKind?.(shape) ?? '').toLowerCase() === 'group') isGroup = true } catch { /* ignore */ }
    try { children = lib.getGroupChildren?.(shape) } catch { /* ignore */ }
    if (Array.isArray(children) && children.length > 0) out.push(...flattenShapes(lib, children, depth + 1, seen))
    else if (!isGroup) out.push(shape)
  }
  return out
}
