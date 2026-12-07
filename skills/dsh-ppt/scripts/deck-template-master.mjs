/**
 * deck-template-master.mjs —— 企业固定模板母版层（Plan A 双端同构母版 + Plan B 原生 PPTX slideMaster 直出引擎）。
 *
 * 严格遵循零冲突与安全原则：
 *   1. 默认彻底关闭（opt-in：`brand.templateMaster.enabled === true` 才激活），绝不干扰既有默认建稿链路与 506 项回归测试；
 *   2. 零外部运行时依赖（仅使用 Node 内置模块 + 外部传入的 @office-kit/pptx 实例），技能目录独立复制到任意 Agent 环境均可运行；
 *   3. Plan A（overlay / HTML 同构层）：按 4 种页面角色（cover / section / content / closing）提取矢量+位图母版背景、自动计算安全留白区（safeInsets）、自动检测明暗极性适配文字对比度、自动避让冲突的内置封面装饰/重复 Logo/重复页脚；
 *   4. Plan B（native-master 直出增强版）：在 Plan A 基础上，将企业 .pptx 原生 slideMaster / slideLayout / theme 与去重媒体清洗移植到导出 .pptx，支持 PowerPoint 幻灯片母版视图二次编辑，并在异常母版校验失败时自动无感回退至 Plan A。
 */

import { createHash } from 'node:crypto'
import { basename, extname } from 'node:path'
import { inflateSync } from 'node:zlib'
import { normalizeHex, relativeLuminance, contrastRatio, mixHex, bestContrastInk, ensureContrast } from './deck-themes.mjs'
import { escapeXml, escapeHtml, CANVAS_IN, EMU_PER_IN, EMU_W, EMU_H } from './deck-chrome.mjs'
import {
  findBalancedElements, stripXmlRanges, getXmlAttr, decodeXmlEntities,
  safePartName, resolvePartRelativePath, relsPathForPart,
  parseRelationshipsXml, buildRelationshipsXml, inspectRasterImageBytes,
  SCHEME_PROP_MAP, resolveXmlColorElement, srgbToLinear,
} from './deck-utils.mjs'

export { findBalancedElements, stripXmlRanges }
export const TEMPLATE_MASTER_ROLES = Object.freeze(['cover', 'section', 'content', 'closing'])
export const TEMPLATE_MASTER_MODES = Object.freeze(['native-master', 'overlay'])

const MAX_SINGLE_MEDIA_BYTES = 5 * 1024 * 1024
const MAX_TOTAL_TEMPLATE_BYTES = 12 * 1024 * 1024
const DEFAULT_MARGINS_IN = Object.freeze({ top: 0.36, bottom: 0.45, left: 0.62, right: 0.62 })
const CONTENT_PH_TYPES = new Set(['', 'title', 'ctrtitle', 'subtitle', 'body', 'obj', 'pic', 'tbl', 'chart', 'dgm', 'media', 'clipart', 'half', 'qtr', 'objtx'])
const MEDIA_MIME_BY_EXT = Object.freeze({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  svg: 'image/svg+xml', gif: 'image/gif', emf: 'image/x-emf', wmf: 'image/x-wmf',
})
const RASTER_ASSET_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp'])
const SAFE_REL_TYPES = Object.freeze({
  SLIDE_MASTER: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster',
  SLIDE_LAYOUT: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout',
  THEME: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme',
  IMAGE: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
  NOTES_SLIDE: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide',
})
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const SRGB_LIN_LUT = Float64Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255))
const PNG_LUM_CACHE = new Map()
const PNG_LUM_REF_CACHE = new WeakMap()

// ---------------------------------------------------------------------------
// 单趟 XML 标签扫描辅助（#148 P1-8）
// ---------------------------------------------------------------------------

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

function scanTopLevelTags(xml, tagSet, prefixHint = '') {
  if (typeof xml !== 'string' || !xml) return []
  const out = [], len = xml.length
  const hasSpecial = xml.includes('<!--') || xml.includes('<![CDATA[')
  const seekPrefix = !hasSpecial && prefixHint ? prefixHint : '<'
  for (let i = 0; i < len;) {
    const lt = xml.indexOf(seekPrefix, i)
    if (lt < 0) break
    if (hasSpecial) {
      if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt + 4); i = e < 0 ? len : e + 3; continue }
      if (xml.startsWith('<![CDATA[', lt)) { const e = xml.indexOf(']]>', lt + 9); i = e < 0 ? len : e + 3; continue }
    }
    const ch1 = xml[lt + 1]
    if (ch1 === '/' || ch1 === '?' || ch1 === '!') { i = lt + 1; continue }
    let nameEnd = lt + 1
    while (nameEnd < len && !isTagBoundary(xml[nameEnd])) nameEnd += 1
    const tag = xml.slice(lt + 1, nameEnd)
    if (!tagSet.has(tag)) { i = nameEnd; continue }
    const firstGt = findTagClose(xml, nameEnd)
    if (firstGt < 0) break
    const rawOpen = xml.slice(lt, firstGt + 1), selfClosing = /\/\s*>$/.test(rawOpen)
    const attrs = xml.slice(nameEnd, selfClosing ? firstGt - 1 : firstGt).trim()
    if (selfClosing) { out.push({ tag, start: lt, end: firstGt + 1, outerXml: rawOpen, attrs, innerXml: '', selfClosing: true }); i = firstGt + 1; continue }
    const openP = '<' + tag, closeP = '</' + tag
    let depth = 1, cur = firstGt + 1, innerEnd = -1, matchedEnd = -1
    while (cur < len && depth > 0) {
      const nl = hasSpecial ? xml.indexOf('<', cur) : (() => {
        const no = xml.indexOf(openP, cur), nc = xml.indexOf(closeP, cur)
        return no < 0 ? nc : nc < 0 ? no : Math.min(no, nc)
      })()
      if (nl < 0) break
      if (hasSpecial) {
        if (xml.startsWith('<!--', nl)) { const e = xml.indexOf('-->', nl + 4); cur = e < 0 ? len : e + 3; continue }
        if (xml.startsWith('<![CDATA[', nl)) { const e = xml.indexOf(']]>', nl + 9); cur = e < 0 ? len : e + 3; continue }
      }
      if (xml.startsWith(openP, nl) && isTagBoundary(xml[nl + openP.length])) {
        const gt = findTagClose(xml, nl + openP.length)
        if (gt < 0) break
        if (!/\/\s*>$/.test(xml.slice(nl, gt + 1))) depth += 1
        cur = gt + 1
      } else if (xml.startsWith(closeP, nl) && isTagBoundary(xml[nl + closeP.length])) {
        const gt = findTagClose(xml, nl + closeP.length)
        if (gt < 0) break
        if (--depth === 0) { innerEnd = nl; matchedEnd = gt + 1; break }
        cur = gt + 1
      } else { cur = nl + 1 }
    }
    if (matchedEnd > 0) {
      out.push({ tag, start: lt, end: matchedEnd, outerXml: xml.slice(lt, matchedEnd), attrs, innerXml: xml.slice(firstGt + 1, innerEnd), selfClosing: false })
      i = matchedEnd
    } else { i = firstGt + 1 }
  }
  return out
}

// ---------------------------------------------------------------------------
// 纯 JS PNG 中心安全区明暗/方差采样器（提升滤波循环 + LUT + 记忆化）
// ---------------------------------------------------------------------------

/** 解码 8-bit PNG（支持 5 种滤波与调色板/Alpha）并采样中心内容安全区的平均亮度、代表色与方差。 */
export function samplePngCenterLuminance(pngBytes) {
  try {
    if (!pngBytes || pngBytes.byteLength < 45) return null
    const isObj = typeof pngBytes === 'object'
    if (isObj && PNG_LUM_REF_CACHE.has(pngBytes)) {
      const hit = PNG_LUM_REF_CACHE.get(pngBytes)
      return hit ? { ...hit } : null
    }
    const buf = Buffer.isBuffer(pngBytes) ? pngBytes : Buffer.from(pngBytes)
    if (buf.length < 45 || !buf.subarray(0, 8).equals(PNG_SIG) || buf.toString('ascii', 12, 16) !== 'IHDR') return null
    const shaKey = createHash('sha256').update(buf).digest('hex')
    if (PNG_LUM_CACHE.has(shaKey)) {
      const hit = PNG_LUM_CACHE.get(shaKey)
      if (isObj) PNG_LUM_REF_CACHE.set(pngBytes, hit)
      return hit ? { ...hit } : null
    }

    const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20)
    const bitDepth = buf[24], colorType = buf[25], interlace = buf[28]
    const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType]
    if (bitDepth !== 8 || interlace !== 0 || !bpp || width <= 0 || height <= 0 || width * height > 20_000_000) return null

    const idats = []
    let palette = null
    for (let off = 8; off + 12 <= buf.length;) {
      const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8)
      if (off + 12 + len > buf.length) break
      if (type === 'IDAT') idats.push(buf.subarray(off + 8, off + 8 + len))
      else if (type === 'PLTE') palette = buf.subarray(off + 8, off + 8 + len)
      else if (type === 'IEND') break
      off += 12 + len
    }
    if (!idats.length || (colorType === 3 && (!palette || palette.length < 3))) return null

    const stride = width * bpp, expectedLen = (stride + 1) * height
    if (expectedLen > 64 * 1024 * 1024) return null
    const raw = inflateSync(Buffer.concat(idats), { maxOutputLength: expectedLen + 65536 })
    if (raw.length < expectedLen) return null

    let prev = new Uint8Array(stride), curr = new Uint8Array(stride)
    const yStart = Math.floor(height * 0.18), yEnd = Math.max(yStart + 1, Math.floor(height * 0.82))
    const xStart = Math.floor(width * 0.14), xEnd = Math.max(xStart + 1, Math.floor(width * 0.86))
    const yStep = Math.max(1, Math.floor((yEnd - yStart) / 14)), xStep = Math.max(1, Math.floor((xEnd - xStart) / 18))
    const lums = []
    let sumR = 0, sumG = 0, sumB = 0, samples = 0

    for (let y = 0; y <= yEnd && y < height; y += 1) {
      const base = y * (stride + 1) + 1, filter = raw[base - 1]
      if (filter === 0) {
        curr.set(raw.subarray(base, base + stride))
      } else if (filter === 1) {
        for (let x = 0; x < bpp && x < stride; x += 1) curr[x] = raw[base + x]
        for (let x = bpp; x < stride; x += 1) curr[x] = (raw[base + x] + curr[x - bpp]) & 0xff
      } else if (filter === 2) {
        if (y === 0) curr.set(raw.subarray(base, base + stride))
        else for (let x = 0; x < stride; x += 1) curr[x] = (raw[base + x] + prev[x]) & 0xff
      } else if (filter === 3) {
        for (let x = 0; x < stride; x += 1) {
          const a = x >= bpp ? curr[x - bpp] : 0, b = y > 0 ? prev[x] : 0
          curr[x] = (raw[base + x] + ((a + b) >> 1)) & 0xff
        }
      } else if (filter === 4) {
        for (let x = 0; x < stride; x += 1) {
          const a = x >= bpp ? curr[x - bpp] : 0, b = y > 0 ? prev[x] : 0, c = x >= bpp && y > 0 ? prev[x - bpp] : 0
          const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
          curr[x] = (raw[base + x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff
        }
      } else { curr.set(raw.subarray(base, base + stride)) }

      if (y >= yStart && y <= yEnd && ((y - yStart) % yStep === 0)) {
        for (let px = xStart; px < xEnd; px += xStep) {
          const i = px * bpp
          let r = 255, g = 255, b = 255, alpha = 255
          if (colorType === 0) r = g = b = curr[i]
          else if (colorType === 2) { r = curr[i]; g = curr[i + 1]; b = curr[i + 2] }
          else if (colorType === 3) { const p = curr[i] * 3; if (p + 2 < palette.length) { r = palette[p]; g = palette[p + 1]; b = palette[p + 2] } }
          else if (colorType === 4) { r = g = b = curr[i]; alpha = curr[i + 1] }
          else if (colorType === 6) { r = curr[i]; g = curr[i + 1]; b = curr[i + 2]; alpha = curr[i + 3] }
          if (alpha < 255) {
            const a01 = alpha / 255, inv = 255 * (1 - a01)
            r = Math.round(r * a01 + inv); g = Math.round(g * a01 + inv); b = Math.round(b * a01 + inv)
          }
          lums.push(0.2126 * SRGB_LIN_LUT[r] + 0.7152 * SRGB_LIN_LUT[g] + 0.0722 * SRGB_LIN_LUT[b])
          sumR += r; sumG += g; sumB += b; samples += 1
        }
      }
      const tmp = prev; prev = curr; curr = tmp
    }
    if (!samples) return null
    const avgLuminance = lums.reduce((s, v) => s + v, 0) / samples
    const stdLuminance = Math.sqrt(lums.reduce((s, v) => s + (v - avgLuminance) ** 2, 0) / samples)
    const hex2 = (v) => Math.round(v / samples).toString(16).padStart(2, '0').toUpperCase()
    const result = {
      avgLuminance: Number(avgLuminance.toFixed(4)),
      stdLuminance: Number(stdLuminance.toFixed(4)),
      avgColor: '#' + hex2(sumR) + hex2(sumG) + hex2(sumB),
      dark: avgLuminance < 0.36,
      needsScrim: stdLuminance > 0.22,
    }
    if (PNG_LUM_CACHE.size >= 64) PNG_LUM_CACHE.delete(PNG_LUM_CACHE.keys().next().value)
    PNG_LUM_CACHE.set(shaKey, result)
    if (isObj) PNG_LUM_REF_CACHE.set(pngBytes, result)
    return { ...result }
  } catch { return null }
}

// ---------------------------------------------------------------------------
// Theme / ColorMap / Fill / Xfrm / 占位符解析器
// ---------------------------------------------------------------------------

const DEFAULT_COLOR_MAP = Object.freeze({
  bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2',
  accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6',
  hlink: 'hlink', folHlink: 'folHlink',
})

function parseColorMapFromXml(xml, fallbackMap = null) {
  const base = { ...(fallbackMap || DEFAULT_COLOR_MAP) }
  const m = xml && /<(?:p:clrMap|a:overrideClrMapping)\b([^>]*)\/?>/.exec(xml)
  if (!m) return base
  for (const key of Object.keys(base)) { const val = getXmlAttr(m[1], key); if (val) base[key] = val }
  return base
}

function parseThemeSchemeFromXml(themeXml) {
  const scheme = {
    dark1: '#000000', light1: '#FFFFFF', dark2: '#1F2937', light2: '#F3F4F6',
    accent1: '#1D4ED8', accent2: '#0EA5E9', accent3: '#10B981', accent4: '#F59E0B', accent5: '#8B5CF6', accent6: '#EF4444',
    hyperlink: '#1D4ED8', followedHyperlink: '#7C3AED',
  }
  if (!themeXml) return { scheme, bgFillStyles: [] }
  const clrSchemeEl = findBalancedElements(themeXml, 'a:clrScheme')[0]
  if (clrSchemeEl) {
    for (const [tag, prop] of [['dk1', 'dark1'], ['lt1', 'light1'], ['dk2', 'dark2'], ['lt2', 'light2'], ['accent1', 'accent1'], ['accent2', 'accent2'], ['accent3', 'accent3'], ['accent4', 'accent4'], ['accent5', 'accent5'], ['accent6', 'accent6'], ['hlink', 'hyperlink'], ['folHlink', 'followedHyperlink']]) {
      const el = findBalancedElements(clrSchemeEl.innerXml, 'a:' + tag)[0]
      const resolved = el && resolveXmlColorElement(el.innerXml, scheme, null)
      if (resolved) scheme[prop] = resolved
    }
  }
  const bgLst = findBalancedElements(themeXml, 'a:bgFillStyleLst')[0]
  const bgFillStyles = bgLst
    ? scanTopLevelTags(bgLst.innerXml, new Set(['a:solidFill', 'a:gradFill', 'a:blipFill', 'a:pattFill', 'a:noFill']), '<a:').map((e) => e.outerXml)
    : []
  return { scheme, bgFillStyles }
}

const parseColorAlpha = (xml) => {
  const m = xml && /<a:alpha\b[^>]*\bval=["'](\d+)["']/.exec(xml)
  return m ? Math.max(0, Math.min(1, Number(m[1]) / 100000)) : 1
}

const extractPreferredBlipRId = (xml) =>
  (xml && (/<a:blip\b[^>]*\br:embed=["']([^"']+)["']/.exec(xml)?.[1] || /<asvg:svgBlip\b[^>]*\br:embed=["']([^"']+)["']/.exec(xml)?.[1])) || ''

function parseFillFromXml(containerXml, themeScheme, colorMap, relsMap, bgFillStyles = []) {
  if (!containerXml) return null
  if (/<a:noFill\b[^>]*\/>/.test(containerXml)) return { type: 'none' }
  const bgRef = findBalancedElements(containerXml, 'p:bgRef')[0]
  if (bgRef) {
    const idx = Number(getXmlAttr(bgRef.attrs, 'idx') || '0')
    const phHex = resolveXmlColorElement(bgRef.innerXml, themeScheme, colorMap) || '#FFFFFF'
    if (idx >= 1001 && bgFillStyles[idx - 1001]) {
      const substituted = bgFillStyles[idx - 1001].replace(
        /<a:schemeClr\b[^>]*\bval=["']phClr["']([^>]*)(?:\/>|>([\s\S]*?)<\/a:schemeClr>)/g,
        (_, rest, inner) => inner !== undefined ? `<a:srgbClr val="${phHex.slice(1)}"${rest}>${inner}</a:srgbClr>` : `<a:srgbClr val="${phHex.slice(1)}"${rest}/>`,
      )
      const parsed = parseFillFromXml(substituted, themeScheme, colorMap, relsMap, [])
      if (parsed) return parsed
    }
    return { type: 'solid', color: phHex, alpha: parseColorAlpha(bgRef.innerXml) }
  }
  const blipFill = findBalancedElements(containerXml, 'a:blipFill')[0] || findBalancedElements(containerXml, 'p:blipFill')[0]
  if (blipFill) {
    const rId = extractPreferredBlipRId(blipFill.outerXml), partPath = rId ? relsMap.get(rId) : null
    if (partPath) {
      const sr = /<a:srcRect\b([^>]*)\/?>/.exec(blipFill.outerXml)
      const crop = sr ? { l: Number(getXmlAttr(sr[1], 'l') || 0) / 100000, r: Number(getXmlAttr(sr[1], 'r') || 0) / 100000, t: Number(getXmlAttr(sr[1], 't') || 0) / 100000, b: Number(getXmlAttr(sr[1], 'b') || 0) / 100000 } : null
      return { type: 'image', partPath, rId, crop }
    }
  }
  const gradFill = findBalancedElements(containerXml, 'a:gradFill')[0]
  if (gradFill) {
    const stops = []
    for (const gs of findBalancedElements(gradFill.innerXml, 'a:gs')) {
      const color = resolveXmlColorElement(gs.innerXml, themeScheme, colorMap)
      if (color) stops.push({ pos: Math.max(0, Math.min(100, Number(getXmlAttr(gs.attrs, 'pos') || '0') / 1000)), color, alpha: parseColorAlpha(gs.innerXml) })
    }
    if (stops.length >= 2) {
      const lin = /<a:lin\b([^>]*)\/?>/.exec(gradFill.innerXml)
      return { type: 'gradient', angleDeg: lin ? (Number(getXmlAttr(lin[1], 'ang') || '0') / 60000) % 360 : 0, stops }
    }
    if (stops.length === 1) return { type: 'solid', color: stops[0].color, alpha: stops[0].alpha }
  }
  const solidFill = findBalancedElements(containerXml, 'a:solidFill')[0]
  const color = solidFill && resolveXmlColorElement(solidFill.innerXml, themeScheme, colorMap)
  return color ? { type: 'solid', color, alpha: parseColorAlpha(solidFill.innerXml) } : null
}

function parseXfrmFromXml(xml) {
  const xfrm = findBalancedElements(xml, 'a:xfrm')[0] || findBalancedElements(xml, 'p:xfrm')[0]
  if (!xfrm) return null
  const off = /<a:off\b([^>]*)\/?>/.exec(xfrm.innerXml), ext = /<a:ext\b([^>]*)\/?>/.exec(xfrm.innerXml)
  if (!off || !ext) return null
  const x = Number(getXmlAttr(off[1], 'x')), y = Number(getXmlAttr(off[1], 'y'))
  const w = Number(getXmlAttr(ext[1], 'cx')), h = Number(getXmlAttr(ext[1], 'cy'))
  if (![x, y, w, h].every(Number.isFinite)) return null
  const chOff = /<a:chOff\b([^>]*)\/?>/.exec(xfrm.innerXml), chExt = /<a:chExt\b([^>]*)\/?>/.exec(xfrm.innerXml)
  return {
    x, y, w, h,
    rot: Number(getXmlAttr(xfrm.attrs, 'rot') || '0') / 60000,
    flipH: getXmlAttr(xfrm.attrs, 'flipH') === '1',
    flipV: getXmlAttr(xfrm.attrs, 'flipV') === '1',
    ch: chOff && chExt ? { x: Number(getXmlAttr(chOff[1], 'x')) || 0, y: Number(getXmlAttr(chOff[1], 'y')) || 0, w: Number(getXmlAttr(chExt[1], 'cx')) || w || 1, h: Number(getXmlAttr(chExt[1], 'cy')) || h || 1 } : null,
  }
}

const parsePlaceholderTag = (xml) => {
  const m = /<p:ph\b([^>]*)\/?>/.exec(xml)
  return m ? { type: getXmlAttr(m[1], 'type').toLowerCase(), idx: getXmlAttr(m[1], 'idx') } : null
}

function extractPlainTextFromShapeXml(shapeXml) {
  const txBody = findBalancedElements(shapeXml, 'p:txBody')[0]
  if (!txBody) return ''
  return findBalancedElements(txBody.innerXml, 'a:t').map((t) => decodeXmlEntities(t.innerXml).trim()).filter(Boolean).join(' ').trim()
}

const isPlaceholderPromptText = (text) => {
  const s = String(text || '').trim().toLowerCase()
  return !s || /^(?:click to (?:add|edit)|单击此处|点击(?:添加|编辑)|双击|标题|副标题|正文|页脚|footer|date|日期|<#>|‹#›|\d{1,3})$/i.test(s)
}
const hasDynamicSlideNumberField = (xml) => /<a:fld\b[^>]*\btype=["']slidenum["']/i.test(xml)

function shouldStripPlaceholderElement(shapeXml, isMaster = false) {
  const ph = parsePlaceholderTag(shapeXml)
  if (!ph) return false
  if (CONTENT_PH_TYPES.has(ph.type)) return true
  if (ph.type === 'sldnum') return isMaster || !hasDynamicSlideNumberField(shapeXml)
  if (ph.type === 'ftr' || ph.type === 'dt' || ph.type === 'hdr') return isMaster || isPlaceholderPromptText(extractPlainTextFromShapeXml(shapeXml))
  return true
}

// ---------------------------------------------------------------------------
// 4:3 等非 16:9 模板智能适配 16:9（保护角落 Logo 绝不拉伸变形，保留出血负坐标）
// ---------------------------------------------------------------------------

function scaleBoxTo16x9(box, srcW, srcH) {
  const sx = EMU_W / srcW, sy = EMU_H / srcH
  if (Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) return box
  const sU = Math.min(sx, sy)
  if (box.w >= srcW * 0.62) return { x: Math.round(box.x * sx), y: Math.round(box.y * sy), w: Math.round(box.w * sx), h: Math.round(box.h * sy) }
  const anchorX = (nw) => (box.x + box.w / 2 > srcW / 2 ? Math.round(EMU_W - (srcW - (box.x + box.w)) * sU - nw) : Math.round(box.x * sU))
  if (box.h >= srcH * 0.60 && box.w < srcW * 0.25) {
    const nw = Math.round(box.w * sU)
    return { x: anchorX(nw), y: Math.round(box.y * sy), w: nw, h: Math.round(box.h * sy) }
  }
  if (box.w <= srcW * 0.35 && box.h <= srcH * 0.30) {
    const nw = Math.round(box.w * sU), nh = Math.round(box.h * sU)
    const ny = box.y + box.h / 2 > srcH / 2 ? Math.round(EMU_H - (srcH - (box.y + box.h)) * sU - nh) : Math.round(box.y * sU)
    return { x: anchorX(nw), y: ny, w: nw, h: nh }
  }
  return { x: Math.round(box.x * sx), y: Math.round(box.y * sy), w: Math.round(box.w * sx), h: Math.round(box.h * sy) }
}

function replaceFirstXfrmInShapeXml(shapeXml, nextBox) {
  const xfrm = findBalancedElements(shapeXml, 'a:xfrm')[0] || findBalancedElements(shapeXml, 'p:xfrm')[0]
  if (!xfrm) return shapeXml
  const updated = xfrm.outerXml
    .replace(/<a:off\b[^>]*(?:\/>|>[\s\S]*?<\/a:off>)/, `<a:off x="${Math.round(nextBox.x)}" y="${Math.round(nextBox.y)}"/>`)
    .replace(/<a:ext\b[^>]*(?:\/>|>[\s\S]*?<\/a:ext>)/, `<a:ext cx="${Math.max(0, Math.round(nextBox.w))}" cy="${Math.max(0, Math.round(nextBox.h))}"/>`)
  return shapeXml.slice(0, xfrm.start) + updated + shapeXml.slice(xfrm.end)
}

const SCALE_TAGS = new Set(['p:sp', 'p:pic', 'p:cxnSp', 'p:graphicFrame', 'p:grpSp'])
function scaleSpTreeTo16x9(xml, srcW, srcH) {
  if (Math.abs(srcW - EMU_W) < 100000 && Math.abs(srcH - EMU_H) < 100000) return xml
  const spTree = findBalancedElements(xml, 'p:spTree')[0]
  if (!spTree) return xml
  const inner = spTree.innerXml
  let rebuilt = '', cursor = 0
  for (const item of scanTopLevelTags(inner, SCALE_TAGS, '<p:')) {
    rebuilt += inner.slice(cursor, item.start)
    const xfrm = parseXfrmFromXml(item.outerXml)
    rebuilt += xfrm ? replaceFirstXfrmInShapeXml(item.outerXml, scaleBoxTo16x9(xfrm, srcW, srcH)) : item.outerXml
    cursor = item.end
  }
  const openEnd = spTree.outerXml.indexOf('>') + 1
  return xml.slice(0, spTree.start) + spTree.outerXml.slice(0, openEnd) + rebuilt + inner.slice(cursor) + '</p:spTree>' + xml.slice(spTree.end)
}

// ---------------------------------------------------------------------------
// 扁平化解析 spTree 视觉元素（单趟扫描，用于 Plan A SVG 编译与碰撞探测）
// ---------------------------------------------------------------------------

const VISUAL_TAGS = new Set(['p:sp', 'p:pic', 'p:cxnSp', 'p:grpSp'])
const STRIP_TAGS = new Set(['p:sp', 'p:pic', 'p:graphicFrame', 'p:cxnSp', 'p:grpSp'])

function extractVisualNodesFromSpTree(xml, { themeScheme, colorMap, relsMap, srcW, srcH, isMaster = false, excludePlaceholders = true }) {
  const spTree = findBalancedElements(xml, 'p:spTree')[0]
  if (!spTree) return []
  const nodes = []
  const mapPt = (px, py, tr) => ({ x: tr.ox + (px - tr.chX) * tr.sx, y: tr.oy + (py - tr.chY) * tr.sy })

  const walk = (containerInner, tr, depth = 0) => {
    if (depth > 8) return
    for (const item of scanTopLevelTags(containerInner, VISUAL_TAGS, '<p:')) {
      if (item.tag === 'p:grpSp') {
        const grpSpPr = findBalancedElements(item.innerXml, 'p:grpSpPr')[0]
        const xfrm = grpSpPr ? parseXfrmFromXml(grpSpPr.outerXml) : null
        let childTr = tr
        if (xfrm?.ch?.w > 0 && xfrm.ch.h > 0) {
          const p0 = mapPt(xfrm.x, xfrm.y, tr)
          childTr = { ox: p0.x, oy: p0.y, chX: xfrm.ch.x, chY: xfrm.ch.y, sx: (xfrm.w * tr.sx) / xfrm.ch.w, sy: (xfrm.h * tr.sy) / xfrm.ch.h }
        }
        walk(item.innerXml, childTr, depth + 1)
        continue
      }
      if (excludePlaceholders && shouldStripPlaceholderElement(item.outerXml, isMaster)) continue
      const spPr = findBalancedElements(item.innerXml, 'p:spPr')[0]
      const xfrm = spPr ? parseXfrmFromXml(spPr.outerXml) : null
      if (!xfrm) continue
      const p0 = mapPt(xfrm.x, xfrm.y, tr)
      const rawBox = { x: Math.round(p0.x), y: Math.round(p0.y), w: Math.round(xfrm.w * tr.sx), h: Math.round(xfrm.h * tr.sy) }
      if (rawBox.w <= 0 && rawBox.h <= 0) continue
      const box = scaleBoxTo16x9(rawBox, srcW, srcH)
      const cNvPrM = /<p:cNvPr\b([^>]*)\/?>/.exec(item.innerXml)
      const name = cNvPrM ? getXmlAttr(cNvPrM[1], 'name') : ''
      const ph = parsePlaceholderTag(item.outerXml)

      if (item.tag === 'p:pic') {
        const bf = findBalancedElements(item.innerXml, 'p:blipFill')[0] || findBalancedElements(item.innerXml, 'a:blipFill')[0]
        const rId = bf ? extractPreferredBlipRId(bf.outerXml) : ''
        const partPath = rId ? relsMap.get(rId) : null
        if (partPath) nodes.push({ kind: 'image', name, ph, box, rot: xfrm.rot || 0, flipH: xfrm.flipH, flipV: xfrm.flipV, partPath, rId })
        continue
      }

      const spPrInner = spPr.innerXml
      const lnEl = findBalancedElements(spPrInner, 'a:ln')[0]
      const fill = parseFillFromXml(lnEl ? stripXmlRanges(spPrInner, [lnEl]) : spPrInner, themeScheme, colorMap, relsMap)
      let stroke = null
      if (lnEl && !/<a:noFill\b[^>]*\/>/.test(lnEl.innerXml)) {
        const lnFill = parseFillFromXml(lnEl.innerXml, themeScheme, colorMap, relsMap)
        if (lnFill?.type === 'solid') {
          stroke = { color: lnFill.color, alpha: lnFill.alpha ?? 1, widthPx: Math.max(0.75, (Number(getXmlAttr(lnEl.attrs, 'w') || '12700') / EMU_PER_IN) * 96) }
        }
      }
      if (item.tag === 'p:cxnSp') {
        if (stroke) nodes.push({ kind: 'line', name, box, flipH: xfrm.flipH, flipV: xfrm.flipV, stroke })
        continue
      }

      const preset = /<a:prstGeom\b[^>]*\bprst=["']([^"']+)["']/.exec(spPrInner)?.[1] || 'rect'
      const text = extractPlainTextFromShapeXml(item.outerXml)
      let textColor = null, textSizePt = 11, textAlign = 'l', textBold = false, lInsEmu = 0, rInsEmu = 0
      if (text) {
        const txBody = findBalancedElements(item.innerXml, 'p:txBody')[0]
        if (txBody) {
          const bpM = /<a:bodyPr\b([^>]*)/.exec(txBody.innerXml)
          if (bpM) {
            const li = Number(getXmlAttr(bpM[1], 'lIns') || '0'), ri = Number(getXmlAttr(bpM[1], 'rIns') || '0')
            if (Number.isFinite(li) && li > 0) lInsEmu = li
            if (Number.isFinite(ri) && ri > 0) rInsEmu = ri
          }
          const rPr = findBalancedElements(txBody.innerXml, 'a:rPr')[0] || findBalancedElements(txBody.innerXml, 'a:defRPr')[0]
          if (rPr) {
            const sz = Number(getXmlAttr(rPr.attrs, 'sz') || '0')
            if (sz >= 600 && sz <= 7200) textSizePt = sz / 100
            if (getXmlAttr(rPr.attrs, 'b') === '1') textBold = true
            const tc = parseFillFromXml(rPr.innerXml, themeScheme, colorMap, relsMap)
            if (tc?.type === 'solid') textColor = tc.color
          }
          const pPrM = /<a:pPr\b([^>]*)/.exec(txBody.innerXml)
          const algn = pPrM ? getXmlAttr(pPrM[1], 'algn') : ''
          if (algn) textAlign = algn
        }
      }
      const hasSlideNum = hasDynamicSlideNumberField(item.outerXml)
      if ((fill && fill.type !== 'none') || stroke || (text && !isPlaceholderPromptText(text)) || hasSlideNum) {
        nodes.push({
          kind: 'shape', name, ph, preset, box, rot: xfrm.rot || 0,
          fill: fill && fill.type !== 'none' ? fill : null, stroke,
          text: (!isPlaceholderPromptText(text) && !hasSlideNum) ? text : '',
          textColor, textSizePt, textAlign, textBold, lInsEmu, rInsEmu, hasSlideNum,
        })
      }
    }
  }
  walk(spTree.innerXml, { ox: 0, oy: 0, chX: 0, chY: 0, sx: 1, sy: 1 }, 0)
  return nodes
}

// ---------------------------------------------------------------------------
// Plan A: 1:1 CSP-Safe 16:9 SVG 母版编译器（带 {{asset:img-...}} 去重占位符）
// ---------------------------------------------------------------------------

const emuToSvgX = (emu) => Number(((emu / EMU_W) * 1280).toFixed(2))
const emuToSvgY = (emu) => Number(((emu / EMU_H) * 720).toFixed(2))

function compileRoleMasterSvg({ bgFill, nodes, mediaByPartPath, defaultBgColor = '#FFFFFF' }) {
  const defs = [], layers = [], usedAssetIds = new Set()
  let gradSeq = 0
  const resolveMediaHref = (partPath) => {
    const info = mediaByPartPath.get(partPath)
    if (!info) return ''
    if (info.assetId) { usedAssetIds.add(info.assetId); return `{{asset:${info.assetId}}}` }
    return info.dataUri && info.mime === 'image/svg+xml' ? info.dataUri : ''
  }
  const pushFillAttr = (fill) => {
    if (!fill || fill.type === 'none') return 'fill="none"'
    if (fill.type === 'solid') {
      const op = fill.alpha !== undefined && fill.alpha < 0.999 ? ` fill-opacity="${fill.alpha.toFixed(3)}"` : ''
      return `fill="${escapeXml(fill.color)}"${op}`
    }
    if (fill.type === 'gradient' && Array.isArray(fill.stops) && fill.stops.length >= 2) {
      const id = `tm_g${++gradSeq}`, rad = ((fill.angleDeg || 0) * Math.PI) / 180
      const x1 = (50 - Math.cos(rad) * 50).toFixed(1), y1 = (50 - Math.sin(rad) * 50).toFixed(1)
      const x2 = (50 + Math.cos(rad) * 50).toFixed(1), y2 = (50 + Math.sin(rad) * 50).toFixed(1)
      const stopsXml = fill.stops.map((st) =>
        `<stop offset="${st.pos.toFixed(1)}%" stop-color="${escapeXml(st.color)}"${st.alpha !== undefined && st.alpha < 0.999 ? ` stop-opacity="${st.alpha.toFixed(3)}"` : ''}/>`,
      ).join('')
      defs.push(`<linearGradient id="${id}" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">${stopsXml}</linearGradient>`)
      return `fill="url(#${id})"`
    }
    return `fill="${escapeXml(defaultBgColor)}"`
  }

  if (bgFill?.type === 'image') {
    const href = resolveMediaHref(bgFill.partPath)
    layers.push(`<rect x="0" y="0" width="1280" height="720" fill="${escapeXml(defaultBgColor)}"/>`)
    if (href) layers.push(`<image x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice" href="${escapeXml(href)}"/>`)
  } else if (bgFill?.type === 'solid' || bgFill?.type === 'gradient') {
    layers.push(`<rect x="0" y="0" width="1280" height="720" ${pushFillAttr(bgFill)}/>`)
  } else {
    layers.push(`<rect x="0" y="0" width="1280" height="720" fill="${escapeXml(defaultBgColor)}"/>`)
  }

  for (const node of nodes.slice(0, 120)) {
    const x = emuToSvgX(node.box.x), y = emuToSvgY(node.box.y), w = emuToSvgX(node.box.w), h = emuToSvgY(node.box.h)
    const rotAttr = node.rot && Math.abs(node.rot) > 0.2 ? ` transform="rotate(${node.rot.toFixed(1)} ${(x + w / 2).toFixed(1)} ${(y + h / 2).toFixed(1)})"` : ''
    if (node.kind === 'image') {
      const href = resolveMediaHref(node.partPath)
      if (href && w > 0 && h > 0) layers.push(`<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="${w >= 1080 && h >= 600 ? 'xMidYMid slice' : 'xMidYMid meet'}" href="${escapeXml(href)}"${rotAttr}/>`)
      continue
    }
    if (node.kind === 'line' && node.stroke) {
      const x1 = node.flipH ? x + w : x, y1 = node.flipV ? y + h : y, x2 = node.flipH ? x : x + w, y2 = node.flipV ? y : y + h
      layers.push(`<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${escapeXml(node.stroke.color)}" stroke-width="${node.stroke.widthPx.toFixed(2)}"${node.stroke.alpha < 0.999 ? ` stroke-opacity="${node.stroke.alpha.toFixed(3)}"` : ''}/>`)
      continue
    }
    if (node.kind === 'shape') {
      const strokeAttr = node.stroke ? ` stroke="${escapeXml(node.stroke.color)}" stroke-width="${node.stroke.widthPx.toFixed(2)}"${node.stroke.alpha < 0.999 ? ` stroke-opacity="${node.stroke.alpha.toFixed(3)}"` : ''}` : ''
      if (node.fill?.type === 'image') {
        const href = resolveMediaHref(node.fill.partPath)
        if (href && w > 0 && h > 0) layers.push(`<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" href="${escapeXml(href)}"${rotAttr}/>`)
      } else if (node.fill || node.stroke) {
        const fillAttr = pushFillAttr(node.fill)
        if (node.preset === 'ellipse' || node.preset === 'oval') {
          layers.push(`<ellipse cx="${(x + w / 2).toFixed(2)}" cy="${(y + h / 2).toFixed(2)}" rx="${(w / 2).toFixed(2)}" ry="${(h / 2).toFixed(2)}" ${fillAttr}${strokeAttr}${rotAttr}/>`)
        } else if (node.preset === 'triangle' || node.preset === 'rtTriangle') {
          const pts = node.preset === 'rtTriangle' ? `${x},${y} ${x},${y + h} ${x + w},${y + h}` : `${(x + w / 2).toFixed(2)},${y} ${x + w},${y + h} ${x},${y + h}`
          layers.push(`<polygon points="${pts}" ${fillAttr}${strokeAttr}${rotAttr}/>`)
        } else if (node.preset === 'line') {
          layers.push(`<line x1="${x}" y1="${y}" x2="${(x + w).toFixed(2)}" y2="${(y + h).toFixed(2)}"${strokeAttr}/>`)
        } else {
          const rx = node.preset === 'roundRect' ? Math.min(18, Math.min(w, h) * 0.16).toFixed(1) : '0'
          layers.push(`<rect x="${x}" y="${y}" width="${Math.max(0.5, w)}" height="${Math.max(0.5, h)}"${rx !== '0' ? ` rx="${rx}"` : ''} ${fillAttr}${strokeAttr}${rotAttr}/>`)
        }
      }
      if (node.text && w > 12 && h > 8) {
        const fontPx = Math.max(9, Math.min(36, Math.round((node.textSizePt || 11) * (96 / 72))))
        const anchor = node.textAlign === 'ctr' ? 'middle' : node.textAlign === 'r' ? 'end' : 'start'
        const lPad = node.lInsEmu > 0 ? Math.min(w * 0.4, emuToSvgX(node.lInsEmu)) : 8
        const rPad = node.rInsEmu > 0 ? Math.min(w * 0.4, emuToSvgX(node.rInsEmu)) : 8
        const tx = anchor === 'middle' ? x + w / 2 : anchor === 'end' ? x + w - rPad : x + lPad
        const tColor = node.textColor || (relativeLuminance(defaultBgColor) < 0.36 ? '#E2E8F0' : '#475569')
        layers.push(`<text x="${tx.toFixed(1)}" y="${(y + h / 2 + fontPx * 0.35).toFixed(1)}" text-anchor="${anchor}" fill="${escapeXml(tColor)}" font-size="${fontPx}"${node.textBold ? ' font-weight="700"' : ''} font-family="system-ui,-apple-system,sans-serif" opacity="0.92">${escapeXml(node.text.slice(0, 120))}</text>`)
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" preserveAspectRatio="none" class="corp-master-svg" aria-hidden="true">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${layers.join('')}</svg>`
  return { svgPreview: sanitizeMasterSvg(svg), svgAssetIds: [...usedAssetIds] }
}

const SVG_DANGEROUS_BLOCKS_RE = /<(script|foreignObject|iframe|object|embed|applet|base|meta|link|form|animate|set)\b[\s\S]*?<\/\1\s*>/gi
const SVG_DANGEROUS_TAGS_RE = /<\/?(?:script|foreignObject|iframe|object|embed|applet|base|meta|link|form|animate|set)\b[^>]*>/gi
const SVG_EVENT_ATTR_RE = /([\s/]+)on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s/>]+)/gi
const SVG_URI_ATTR_RE = /([\s/]+)(?:xlink:)?(?:href|src|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/gi
const SVG_STYLE_BLOCK_RE = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi
const SVG_INLINE_STYLE_RE = /([\s/]+)style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi

function decodeHtmlEntitiesForSecurity(str) {
  return decodeXmlEntities(String(str ?? ''))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;|&newline;/gi, '')
    .replace(/[\x00-\x20\u007f]+/g, '')
}

function isSafeSvgHref(rawVal) {
  const norm = decodeHtmlEntitiesForSecurity(rawVal)
  if (!norm) return true
  if (norm.startsWith('#')) return /^#[a-zA-Z0-9_.:-]+$/.test(norm)
  if (/^\{\{asset:img-[a-f0-9]{64}\}\}$/.test(norm)) return true
  return /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(norm)
}

function sanitizeSvgCssText(css) {
  return String(css ?? '')
    .replace(/@import\b[^;{}]*(?:;|$)/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/behavior\s*:[^;{}]*(?:;|$)/gi, '')
    .replace(/-moz-binding\s*:[^;{}]*(?:;|$)/gi, '')
    .replace(/url\s*\(\s*(['"]?)([\s\S]*?)\1\s*\)/gi, (full, _q, target) => {
      const cleaned = decodeHtmlEntitiesForSecurity(target)
      return /^#[a-zA-Z0-9_.:-]+$/.test(cleaned) ? full : 'none'
    })
}

export function sanitizeMasterSvg(svg) {
  if (typeof svg !== 'string' || !svg.trim()) return ''
  let s = svg.trim()
  // Fixed-point strict CSP/XSS sanitization (CE-20): eliminates nested tags, slash-prefixed handlers,
  // spaced closing tags, entity-obfuscated URIs, external CSS @import/url(), unclosed dangerous tags, and // protocol-relative URLs.
  for (let pass = 0; pass < 8; pass += 1) {
    const next = s
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<!(?:DOCTYPE|ENTITY)\b[^>]*>/gi, '')
      .replace(SVG_DANGEROUS_BLOCKS_RE, '')
      .replace(SVG_DANGEROUS_TAGS_RE, '')
      .replace(SVG_EVENT_ATTR_RE, '')
      .replace(SVG_URI_ATTR_RE, (full, _sep, dVal, sVal, uVal) => {
        const val = dVal ?? sVal ?? uVal ?? ''
        return isSafeSvgHref(val) ? full : ''
      })
      .replace(SVG_STYLE_BLOCK_RE, (_, css) => {
        const cleanCss = sanitizeSvgCssText(css).trim()
        return cleanCss ? `<style>${cleanCss}</style>` : ''
      })
      .replace(SVG_INLINE_STYLE_RE, (full, sep, dVal, sVal) => {
        const cleanCss = sanitizeSvgCssText(dVal ?? sVal ?? '').trim()
        return cleanCss ? `${sep}style="${escapeXml(cleanCss)}"` : ''
      })
      .trim()
    if (next === s) break
    s = next
  }
  return (/^<svg\b/i.test(s) && /<\/svg\s*>$/i.test(s)) ? s : ''
}

export function hydrateMasterSvg(svgPreview, assets = {}) {
  if (!svgPreview || typeof svgPreview !== 'string') return ''
  return svgPreview.replace(/\{\{asset:(img-[a-f0-9]{64})\}\}/g, (_, assetId) => {
    const data = assets?.[assetId]?.data
    return typeof data === 'string' && /^data:image\/(png|jpeg|webp);base64,/i.test(data) ? escapeXml(data) : ''
  })
}

// ---------------------------------------------------------------------------
// 角色识别、安全留白区（safeInsets）、Logo/页脚/页码碰撞自动避让探测
// ---------------------------------------------------------------------------

function scoreLayoutForRole(role, layoutMeta) {
  const type = String(layoutMeta.type || '').toLowerCase(), name = String(layoutMeta.name || '').toLowerCase()
  let score = 0
  if (role === 'cover') {
    if (type === 'title') score += 100
    if (/cover|title\s*slide|封面|首页|主视觉|片头|开场/.test(name)) score += 90
    if (type === 'sechead' || /section|章节|过渡|目录|closing|封底|谢谢|致谢/.test(name)) score -= 60
  } else if (role === 'section') {
    if (type === 'sechead') score += 100
    if (/section|divider|chapter|transition|agenda|章节|过渡|转场|目录|分节/.test(name)) score += 90
    if (type === 'title' || /cover|封面|closing|封底|谢谢|致谢/.test(name)) score -= 50
  } else if (role === 'closing') {
    if (/closing|thank|end\s*slide|back\s*cover|q&a|封底|致谢|结束|谢谢|尾页|感谢/.test(name)) score += 110
    if (type === 'title') score += 15
    if (type === 'sechead' || /section|章节/.test(name)) score -= 20
  } else {
    if (type === 'obj' || type === 'tx' || type === 'titleonly') score += 90
    if (type === 'twoobj' || type === 'objtx' || type === 'txandobj') score += 70
    if (type === 'blank') score += 55
    if (/content|body|正文|内容|通用|标准|默认|blank|空白/.test(name)) score += 80
    if (type === 'title' || type === 'sechead' || /cover|封面|closing|封底|谢谢|致谢|section|章节/.test(name)) score -= 70
  }
  return score
}

function detectSafeInsetsFromLayoutAndNodes(layoutXml, masterXml, nodes, srcW, srcH) {
  const insets = { ...DEFAULT_MARGINS_IN }
  const collectPhs = (xml) => {
    const out = []
    if (!xml) return out
    for (const sp of findBalancedElements(xml, 'p:sp')) {
      const ph = parsePlaceholderTag(sp.outerXml)
      if (!ph) continue
      const spPr = findBalancedElements(sp.innerXml, 'p:spPr')[0]
      out.push({ type: ph.type, idx: ph.idx, xfrm: spPr ? parseXfrmFromXml(spPr.outerXml) : null })
    }
    return out
  }
  const masterPhs = collectPhs(masterXml)
  const resolvedPhs = collectPhs(layoutXml).map((lp) => {
    if (lp.xfrm) return lp
    const inh = masterPhs.find((mp) => (lp.type && mp.type === lp.type) || (lp.idx && mp.idx === lp.idx))
    return inh?.xfrm ? { ...lp, xfrm: inh.xfrm } : lp
  })
  const bodyPh = resolvedPhs.find((p) => ['body', 'obj', ''].includes(p.type) && p.xfrm && p.xfrm.w > srcW * 0.45 && p.xfrm.h > srcH * 0.30)
  const titlePh = resolvedPhs.find((p) => p.type === 'title' && p.xfrm && p.xfrm.w > srcW * 0.35)
  if (titlePh) {
    const topIn = scaleBoxTo16x9(titlePh.xfrm, srcW, srcH).y / EMU_PER_IN
    if (topIn > insets.top && topIn <= 1.85) insets.top = topIn
  }
  if (bodyPh) {
    const sb = scaleBoxTo16x9(bodyPh.xfrm, srcW, srcH)
    const leftIn = sb.x / EMU_PER_IN, rightIn = (EMU_W - (sb.x + sb.w)) / EMU_PER_IN, bottomIn = (EMU_H - (sb.y + sb.h)) / EMU_PER_IN
    if (leftIn > insets.left && leftIn <= 2.15) insets.left = leftIn
    if (rightIn > insets.right && rightIn <= 2.15) insets.right = rightIn
    if (bottomIn > insets.bottom && bottomIn <= 1.35) insets.bottom = bottomIn
    if (!titlePh) { const topIn = sb.y / EMU_PER_IN; if (topIn > insets.top && topIn <= 1.85) insets.top = topIn }
  }
  for (const node of nodes) {
    if (!node.box) continue
    const xIn = node.box.x / EMU_PER_IN, yIn = node.box.y / EMU_PER_IN, wIn = node.box.w / EMU_PER_IN, hIn = node.box.h / EMU_PER_IN
    if (wIn >= CANVAS_IN.w * 0.85 && hIn >= CANVAS_IN.h * 0.85) continue
    if (!(node.kind === 'image' || node.fill || (node.kind === 'shape' && node.text))) continue
    if (yIn <= 0.18 && wIn >= CANVAS_IN.w * 0.55 && hIn >= 0.20 && hIn <= 1.65) insets.top = Math.max(insets.top, yIn + hIn + 0.14)
    if (yIn + hIn >= CANVAS_IN.h - 0.18 && wIn >= CANVAS_IN.w * 0.50 && hIn >= 0.18 && hIn <= 1.20) insets.bottom = Math.max(insets.bottom, (CANVAS_IN.h - yIn) + 0.12)
    if (xIn <= 0.18 && hIn >= CANVAS_IN.h * 0.55 && wIn >= 0.25 && wIn <= 2.10) insets.left = Math.max(insets.left, xIn + wIn + 0.18)
    if (xIn + wIn >= CANVAS_IN.w - 0.18 && hIn >= CANVAS_IN.h * 0.55 && wIn >= 0.25 && wIn <= 2.10) insets.right = Math.max(insets.right, (CANVAS_IN.w - xIn) + 0.18)
  }
  return {
    top: Number(Math.min(1.85, Math.max(DEFAULT_MARGINS_IN.top, insets.top)).toFixed(3)),
    right: Number(Math.min(2.20, Math.max(DEFAULT_MARGINS_IN.right, insets.right)).toFixed(3)),
    bottom: Number(Math.min(1.35, Math.max(DEFAULT_MARGINS_IN.bottom, insets.bottom)).toFixed(3)),
    left: Number(Math.min(2.20, Math.max(DEFAULT_MARGINS_IN.left, insets.left)).toFixed(3)),
  }
}

function detectMasterChromePresence(nodes) {
  let hasLogo = false, hasFooter = false, hasSlideNumber = false
  for (const node of nodes) {
    if (!node.box) continue
    const xIn = node.box.x / EMU_PER_IN, yIn = node.box.y / EMU_PER_IN, wIn = node.box.w / EMU_PER_IN, hIn = node.box.h / EMU_PER_IN
    const isFull = wIn >= CANVAS_IN.w * 0.85 && hIn >= CANVAS_IN.h * 0.85
    if (node.kind === 'image' && !isFull && (yIn <= 1.2 || yIn + hIn >= CANVAS_IN.h - 1.2) && (xIn <= 2.4 || xIn + wIn >= CANVAS_IN.w - 2.4) && wIn <= 3.6 && hIn <= 1.6) hasLogo = true
    if (node.hasSlideNum || node.ph?.type === 'sldnum') hasSlideNumber = true
    if (node.kind === 'shape' && !isFull && yIn >= CANVAS_IN.h - 0.95 && hIn <= 0.95 && (node.text || node.ph?.type === 'ftr')) hasFooter = true
  }
  return { hasLogo, hasFooter, hasSlideNumber }
}

// ---------------------------------------------------------------------------
// Plan B: 原生 OOXML slideMaster / slideLayout / theme 清洗与安全关系重映射
// ---------------------------------------------------------------------------

const convertDefRPrToRPr = (xml) => (xml ? xml.replace(/^<a:defRPr\b/, '<a:rPr').replace(/<\/a:defRPr>$/, '</a:rPr>') : '')

function extractOtherStyleRPr(masterXml) {
  const os = masterXml && findBalancedElements(masterXml, 'p:otherStyle')[0]
  const lvl1 = os && findBalancedElements(os.innerXml, 'a:lvl1pPr')[0]
  const defRPr = lvl1 && findBalancedElements(lvl1.innerXml, 'a:defRPr')[0]
  return defRPr ? convertDefRPrToRPr(defRPr.outerXml) : ''
}

function extractMasterPlaceholderMetadata(masterXml) {
  const xfrmByType = new Map(), rPrByType = new Map(), pPrAlgnByType = new Map(), inheritableShapes = { ftr: '', sldnum: '' }
  const mTree = masterXml && findBalancedElements(masterXml, 'p:spTree')[0]
  if (!mTree) return { xfrmByType, rPrByType, pPrAlgnByType, inheritableShapes }
  for (const sp of findBalancedElements(mTree.innerXml, 'p:sp')) {
    const ph = parsePlaceholderTag(sp.outerXml)
    if (!ph?.type) continue
    const spPr = findBalancedElements(sp.innerXml, 'p:spPr')[0]
    const xfrm = spPr && findBalancedElements(spPr.innerXml, 'a:xfrm')[0]
    if (xfrm && !xfrmByType.has(ph.type)) xfrmByType.set(ph.type, xfrm.outerXml)
    const txBody = findBalancedElements(sp.innerXml, 'p:txBody')[0]
    if (txBody) {
      if (!rPrByType.has(ph.type)) {
        const rPr = findBalancedElements(txBody.innerXml, 'a:rPr')[0]
        const defRPr = !rPr ? findBalancedElements(txBody.innerXml, 'a:defRPr')[0] : null
        if (rPr) rPrByType.set(ph.type, rPr.outerXml)
        else if (defRPr) rPrByType.set(ph.type, convertDefRPrToRPr(defRPr.outerXml))
      }
      if (!pPrAlgnByType.has(ph.type)) {
        const algn = /<a:pPr\b([^>]*)/.exec(txBody.innerXml)?.[1]
        const v = algn ? getXmlAttr(algn, 'algn') : ''
        if (v) pPrAlgnByType.set(ph.type, v)
      }
    }
    if (ph.type === 'ftr' && !inheritableShapes.ftr && !isPlaceholderPromptText(extractPlainTextFromShapeXml(sp.outerXml))) inheritableShapes.ftr = sp.outerXml
    else if (ph.type === 'sldnum' && !inheritableShapes.sldnum && hasDynamicSlideNumberField(sp.outerXml)) inheritableShapes.sldnum = sp.outerXml
  }
  return { xfrmByType, rPrByType, pPrAlgnByType, inheritableShapes }
}

function ensurePromotedShapeSpPr(shapeXml, fallbackXfrmXml) {
  const spPr = findBalancedElements(shapeXml, 'p:spPr')[0]
  if (!spPr) {
    return fallbackXfrmXml ? shapeXml.replace(/<\/p:nvSpPr>/, `</p:nvSpPr><p:spPr>${fallbackXfrmXml}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>`) : shapeXml
  }
  const attrsPart = spPr.attrs ? ' ' + spPr.attrs : ''
  if (spPr.selfClosing) {
    return fallbackXfrmXml ? shapeXml.slice(0, spPr.start) + `<p:spPr${attrsPart}>${fallbackXfrmXml}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` + shapeXml.slice(spPr.end) : shapeXml
  }
  let inner = (!/<a:xfrm\b/.test(spPr.innerXml) && fallbackXfrmXml) ? fallbackXfrmXml + spPr.innerXml : spPr.innerXml
  const xfrmEl = findBalancedElements(inner, 'a:xfrm')[0]
  if (xfrmEl && !/<a:prstGeom\b/.test(inner) && !/<a:custGeom\b/.test(inner)) {
    inner = inner.slice(0, xfrmEl.end) + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' + inner.slice(xfrmEl.end)
  }
  return shapeXml.slice(0, spPr.start) + `<p:spPr${attrsPart}>${inner}</p:spPr>` + shapeXml.slice(spPr.end)
}

function promotePlaceholderShapeXml(shapeXml, { phType, masterMeta, otherStyleRPr }) {
  let promoted = ensurePromotedShapeSpPr(
    shapeXml.replace(/<p:ph\b[^>]*\/>/g, '').replace(/<p:ph\b[^>]*>[\s\S]*?<\/p:ph>/g, ''),
    masterMeta?.xfrmByType?.get(phType) || '',
  )
  const fallbackRPr = masterMeta?.rPrByType?.get(phType) || otherStyleRPr || ''
  const fallbackAlgn = masterMeta?.pPrAlgnByType?.get(phType) || ''
  const txBody = (fallbackRPr || fallbackAlgn) && findBalancedElements(promoted, 'p:txBody')[0]
  if (txBody) {
    let txInner = txBody.innerXml
    if (fallbackAlgn && !/<a:pPr\b/.test(txInner)) txInner = txInner.replace(/<a:p\b([^>]*)>/, `<a:p$1><a:pPr algn="${escapeXml(fallbackAlgn)}"/>`)
    if (fallbackRPr) {
      for (const runTag of ['a:fld', 'a:r']) {
        const runs = findBalancedElements(txInner, runTag)
        if (!runs.length) continue
        let rebuilt = '', cur = 0
        for (const run of runs) {
          rebuilt += txInner.slice(cur, run.start) + (!/<a:rPr\b/.test(run.innerXml) && /<a:t\b/.test(run.innerXml) ? run.outerXml.replace(/<a:t\b/, `${fallbackRPr}<a:t`) : run.outerXml)
          cur = run.end
        }
        txInner = rebuilt + txInner.slice(cur)
      }
    }
    if (txInner !== txBody.innerXml) {
      promoted = promoted.slice(0, txBody.start) + txBody.outerXml.slice(0, txBody.outerXml.indexOf('>') + 1) + txInner + '</p:txBody>' + promoted.slice(txBody.end)
    }
  }
  return promoted
}

function allocateNextShapeId(xml) {
  let maxId = 100
  for (const m of xml.matchAll(/<p:cNvPr\b[^>]*\bid=["'](\d+)["']/g)) { const n = Number(m[1]); if (n > maxId) maxId = n }
  return maxId + 1
}

function sanitizePartRelsAndXml(xml, rawRelsXml, partPath, {
  packagePartSet, registerMedia, masterIndexBySrcPath, themeIndexBySrcPath,
  isMaster = false, isLayout = false, stripPlaceholders = true, masterXml = '', layoutType = '', showMasterSp = true, srcW = EMU_W, srcH = EMU_H,
}) {
  const keptRels = [], keptRIdSet = new Set()
  for (const rel of parseRelationshipsXml(rawRelsXml)) {
    if (rel.targetMode?.toLowerCase() === 'external') continue
    const resolved = resolvePartRelativePath(partPath, rel.target)
    if (!resolved || !packagePartSet.has(resolved)) continue
    if (rel.type === SAFE_REL_TYPES.SLIDE_LAYOUT && isMaster) continue
    if (rel.type === SAFE_REL_TYPES.SLIDE_MASTER && isLayout) {
      const mIdx = masterIndexBySrcPath.get(resolved)
      if (mIdx) { keptRels.push({ ...rel, target: `../slideMasters/slideMaster${mIdx}.xml` }); keptRIdSet.add(rel.id) }
    } else if (rel.type === SAFE_REL_TYPES.THEME) {
      const tIdx = themeIndexBySrcPath.get(resolved)
      if (tIdx) { keptRels.push({ ...rel, target: `../theme/theme${tIdx}.xml` }); keptRIdSet.add(rel.id) }
    } else if (rel.type === SAFE_REL_TYPES.IMAGE) {
      const reg = registerMedia(resolved)
      if (reg) { keptRels.push({ ...rel, target: `../media/${reg.targetName}` }); keptRIdSet.add(rel.id) }
    }
  }

  let cleanXml = xml
  const masterMeta = isLayout && masterXml ? extractMasterPlaceholderMetadata(masterXml) : null
  const otherStyleRPr = isLayout && masterXml ? extractOtherStyleRPr(masterXml) : ''
  let layoutHasKeptFtr = false, layoutHasKeptSldNum = false, layoutDeclaredSldNumStub = false

  if (stripPlaceholders && (isMaster || isLayout)) {
    const spTree = findBalancedElements(cleanXml, 'p:spTree')[0]
    if (spTree) {
      const stripInContainer = (containerXml) => {
        let out = '', cur = 0, changed = false
        for (const el of scanTopLevelTags(containerXml, STRIP_TAGS, '<p:')) {
          out += containerXml.slice(cur, el.start)
          cur = el.end
          if (el.tag === 'p:grpSp') {
            const innerCleaned = stripInContainer(el.innerXml)
            if (innerCleaned !== el.innerXml) {
              changed = true
              out += el.outerXml.slice(0, el.outerXml.indexOf('>') + 1) + innerCleaned + '</p:grpSp>'
            } else out += el.outerXml
            continue
          }
          let broken = false
          if (el.tag === 'p:graphicFrame') {
            broken = [...el.outerXml.matchAll(/\br:(?:embed|link|id)=["']([^"']+)["']/g)].some((m) => !keptRIdSet.has(m[1]))
          } else {
            for (const bm of el.outerXml.matchAll(/<a:blip\b([^>]*)/g)) {
              const emb = getXmlAttr(bm[1], 'r:embed'), lnk = getXmlAttr(bm[1], 'r:link')
              if ((emb && !keptRIdSet.has(emb)) || (!emb && lnk && !keptRIdSet.has(lnk))) { broken = true; break }
            }
          }
          const ph = el.tag === 'p:sp' ? parsePlaceholderTag(el.outerXml) : null
          if (isLayout && ph?.type === 'sldnum' && !hasDynamicSlideNumberField(el.outerXml)) layoutDeclaredSldNumStub = true
          if (broken || shouldStripPlaceholderElement(el.outerXml, isMaster)) { changed = true; continue }
          if (isLayout && el.tag === 'p:sp' && ph) {
            if (ph.type === 'ftr') layoutHasKeptFtr = true
            if (ph.type === 'sldnum') layoutHasKeptSldNum = true
            const promoted = promotePlaceholderShapeXml(el.outerXml, { phType: ph.type, masterMeta, otherStyleRPr })
            if (promoted !== el.outerXml) changed = true
            out += promoted
          } else out += el.outerXml
        }
        return changed ? out + containerXml.slice(cur) : containerXml
      }
      let cleanedInner = stripInContainer(spTree.innerXml)
      if (isLayout && showMasterSp && masterMeta) {
        const inherited = []
        let nextSpId = allocateNextShapeId(cleanXml)
        if (!layoutHasKeptFtr && masterMeta.inheritableShapes.ftr) {
          inherited.push(promotePlaceholderShapeXml(masterMeta.inheritableShapes.ftr, { phType: 'ftr', masterMeta, otherStyleRPr }).replace(/(<p:cNvPr\b[^>]*\bid=["'])\d+(["'])/, `$1${nextSpId++}$2`))
        }
        if (!layoutHasKeptSldNum && (layoutType.toLowerCase() !== 'title' || layoutDeclaredSldNumStub) && masterMeta.inheritableShapes.sldnum) {
          inherited.push(promotePlaceholderShapeXml(masterMeta.inheritableShapes.sldnum, { phType: 'sldnum', masterMeta, otherStyleRPr }).replace(/(<p:cNvPr\b[^>]*\bid=["'])\d+(["'])/, `$1${nextSpId++}$2`))
        }
        if (inherited.length) cleanedInner += inherited.join('')
      }
      cleanXml = cleanXml.slice(0, spTree.start) + spTree.outerXml.slice(0, spTree.outerXml.indexOf('>') + 1) + cleanedInner + '</p:spTree>' + cleanXml.slice(spTree.end)
    }
  }

  if (isMaster || isLayout) {
    for (const tag of ['p:timing', 'p:transition', 'p:hf', 'p:custDataLst', 'p:controls']) {
      const els = findBalancedElements(cleanXml, tag)
      if (els.length) cleanXml = stripXmlRanges(cleanXml, els)
    }
  }
  for (const extTag of ['a:ext', 'p:ext']) {
    const badExts = findBalancedElements(cleanXml, extTag).filter((el) => [...el.outerXml.matchAll(/\br:(?:embed|link|id)=["']([^"']+)["']/g)].some((m) => !keptRIdSet.has(m[1])))
    if (badExts.length) cleanXml = stripXmlRanges(cleanXml, badExts)
  }
  const bgEl = findBalancedElements(cleanXml, 'p:bg')[0]
  if (bgEl) {
    for (const bm of bgEl.outerXml.matchAll(/<a:blip\b([^>]*)/g)) {
      const emb = getXmlAttr(bm[1], 'r:embed'), lnk = getXmlAttr(bm[1], 'r:link')
      if ((emb && !keptRIdSet.has(emb)) || (!emb && lnk && !keptRIdSet.has(lnk))) { cleanXml = stripXmlRanges(cleanXml, [bgEl]); break }
    }
  }
  cleanXml = cleanXml
    .replace(/\s+r:link=(["'])([^"']+)\1/g, (full, _q, rid) => (keptRIdSet.has(rid) ? full : ''))
    .replace(/<a:(hlinkClick|hlinkHover)\b([^>]*)(?:\/>|>([\s\S]*?)<\/a:\1>)/g, (full, _t, attrs) => { const rid = getXmlAttr(attrs, 'r:id'); return !rid || keptRIdSet.has(rid) ? full : '' })
    .replace(/<p:(oleObj|control)\b([^>]*)(?:\/>|>([\s\S]*?)<\/p:\1>)/g, (full, _t, attrs) => { const rid = getXmlAttr(attrs, 'r:id'); return !rid || keptRIdSet.has(rid) ? full : '' })
    .replace(/<a:extLst>\s*<\/a:extLst>/g, '')

  if (isMaster || isLayout) cleanXml = scaleSpTreeTo16x9(cleanXml, srcW, srcH)
  if (isLayout && !/\bpreserve=["']1["']/.test(cleanXml.slice(0, 400))) cleanXml = cleanXml.replace(/<p:sldLayout\b/, '<p:sldLayout preserve="1"')
  return { xml: cleanXml, keptRels, keptRIdSet }
}

function allocateNextRId(usedRIds) {
  let n = 1
  while (usedRIds.has(`rId${n}`)) n += 1
  const id = `rId${n}`
  usedRIds.add(id)
  return id
}

function ensureMissingXmlNamespacesOnRoot(targetXml, sourceXml, fragmentXml, rootTag) {
  if (!fragmentXml || !sourceXml) return targetXml
  const srcOpen = new RegExp(`<${rootTag === 'p:sldLayout' ? 'p:sld' : rootTag}\\b([^>]*)>`).exec(sourceXml)
  const tgtOpen = new RegExp(`<${rootTag}\\b([^>]*)>`).exec(targetXml)
  if (!srcOpen || !tgtOpen) return targetXml
  const usedPrefixes = new Set([...fragmentXml.matchAll(/<\/?([a-zA-Z_][\w.-]*):/g)].map((m) => m[1]))
  const missing = []
  for (const prefix of usedPrefixes) {
    if (['a', 'p', 'r', 'xml'].includes(prefix) || new RegExp(`\\bxmlns:${prefix}=`).test(tgtOpen[1])) continue
    const uri = getXmlAttr(srcOpen[1], `xmlns:${prefix}`)
    if (uri) missing.push(` xmlns:${prefix}="${escapeXml(uri)}"`)
  }
  return missing.length ? targetXml.replace(new RegExp(`(<${rootTag}\\b)`), `$1${missing.join('')}`) : targetXml
}

function injectOrReplaceBgXml(layoutXml, bgXml) {
  const existing = findBalancedElements(layoutXml, 'p:bg')[0]
  if (existing) return layoutXml.slice(0, existing.start) + bgXml + layoutXml.slice(existing.end)
  const cSldIdx = layoutXml.indexOf('<p:cSld')
  const cSldGt = cSldIdx >= 0 ? findTagClose(layoutXml, cSldIdx) : -1
  return cSldGt >= 0 ? layoutXml.slice(0, cSldGt + 1) + bgXml + layoutXml.slice(cSldGt + 1) : layoutXml
}

function promoteSlideBackgroundIntoLayout({ layoutXml, layoutRels, slideXml, slideRelsMap, registerMedia, srcW, srcH }) {
  if (!slideXml) return { xml: layoutXml, rels: layoutRels, promoted: false }
  const usedRIds = new Set(layoutRels.map((r) => r.id)), nextRels = [...layoutRels]

  const slideBg = findBalancedElements(slideXml, 'p:bg')[0]
  if (slideBg) {
    let bgXml = slideBg.outerXml.replace(/\s+r:link=(["'])[^"']*\1/g, '')
    const badExts = findBalancedElements(bgXml, 'a:ext').filter((extEl) =>
      [...extEl.outerXml.matchAll(/\br:embed=["']([^"']+)["']/g)].some((m) => { const p = slideRelsMap.get(m[1]); return !p || !registerMedia(p) }),
    )
    if (badExts.length) bgXml = stripXmlRanges(bgXml, badExts).replace(/<a:extLst>\s*<\/a:extLst>/g, '')
    let ok = true
    const ridMap = new Map()
    for (const m of bgXml.matchAll(/\br:embed=["']([^"']+)["']/g)) {
      const oldRid = m[1]
      if (ridMap.has(oldRid)) continue
      const reg = slideRelsMap.get(oldRid) ? registerMedia(slideRelsMap.get(oldRid)) : null
      if (!reg) { ok = false; break }
      const newRid = allocateNextRId(usedRIds)
      nextRels.push({ id: newRid, type: SAFE_REL_TYPES.IMAGE, target: `../media/${reg.targetName}` })
      ridMap.set(oldRid, newRid)
    }
    if (ok) {
      if (ridMap.size) bgXml = bgXml.replace(/\br:embed=(["'])([^"']+)\1/g, (f, _q, id) => (ridMap.has(id) ? `r:embed="${ridMap.get(id)}"` : f))
      return { xml: injectOrReplaceBgXml(ensureMissingXmlNamespacesOnRoot(layoutXml, slideXml, bgXml, 'p:sldLayout'), bgXml), rels: nextRels, promoted: true }
    }
  }

  const spTree = findBalancedElements(slideXml, 'p:spTree')[0]
  if (spTree) {
    for (const pic of findBalancedElements(spTree.innerXml, 'p:pic')) {
      const xfrm = parseXfrmFromXml(findBalancedElements(pic.innerXml, 'p:spPr')[0]?.outerXml || '')
      if (!xfrm || xfrm.w < srcW * 0.85 || xfrm.h < srcH * 0.85) continue
      const mediaPath = slideRelsMap.get(extractPreferredBlipRId(pic.outerXml))
      const reg = mediaPath ? registerMedia(mediaPath) : null
      if (!reg) continue
      const newRid = allocateNextRId(usedRIds)
      nextRels.push({ id: newRid, type: SAFE_REL_TYPES.IMAGE, target: `../media/${reg.targetName}` })
      const bgXml = `<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${newRid}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`
      return { xml: injectOrReplaceBgXml(layoutXml, bgXml), rels: nextRels, promoted: true }
    }
  }
  return { xml: layoutXml, rels: layoutRels, promoted: false }
}

// ---------------------------------------------------------------------------
// 核心入口：从已加载的 @office-kit/pptx Presentation 提取 Plan A + Plan B 企业模板母版
// ---------------------------------------------------------------------------

/**
 * 从企业参考 `.pptx` 提取 4 角色母版（Plan A 同构视觉层 + Plan B 原生 OOXML slideMaster 移植包）。
 * 仅使用传入的 `@office-kit/pptx` 实例和 Node 内置模块，零外部依赖。
 */
export function extractTemplateMasterFromPresentation(lib, pres, options = {}) {
  const warnings = []
  const mode = options.templateMasterMode === 'overlay' ? 'overlay' : 'native-master'
  const rawSourceBase = options.sourceFile ? basename(String(options.sourceFile).replace(/[\\/]+/g, '/')).slice(0, 120) : ''
  const sourceFile = (rawSourceBase && !/^\.absorb-[0-9a-f-]+\.pptx$/i.test(rawSourceBase)) ? rawSourceBase : 'corporate-template.pptx'

  const partList = (lib.listPackageParts?.(pres) ?? [])
    .map((p) => {
      const raw = typeof p === 'string' ? p : (p && typeof p === 'object' ? (p.name || p.partName || '') : '')
      return raw ? '/' + String(raw).replace(/^\/+/, '') : ''
    })
    .filter(Boolean)
  const packagePartSet = new Set(partList)
  const readText = (partPath) => {
    const norm = '/' + String(partPath || '').replace(/^\/+/, '')
    if (!packagePartSet.has(norm)) return ''
    try {
      const bytes = lib.readPackagePart(pres, norm)
      return bytes ? Buffer.from(bytes).toString('utf8') : ''
    } catch {
      return ''
    }
  }
  const readBytes = (partPath) => {
    const norm = '/' + String(partPath || '').replace(/^\/+/, '')
    if (!packagePartSet.has(norm)) return null
    try {
      const bytes = lib.readPackagePart(pres, norm)
      return bytes ? Buffer.from(bytes) : null
    } catch {
      return null
    }
  }

  // 1. Source slide dimensions
  let srcW = EMU_W
  let srcH = EMU_H
  try {
    const sz = lib.getSlideSize?.(pres)
    if (sz?.widthEmu > 0 && sz?.heightEmu > 0) {
      srcW = sz.widthEmu
      srcH = sz.heightEmu
    }
  } catch { /* fallback to presentation.xml */ }
  const presXml = readText('/ppt/presentation.xml')
  if (srcW === EMU_W && presXml) {
    const szM = /<p:sldSz\b([^>]*)\/?>/.exec(presXml)
    if (szM) {
      const cx = Number(getXmlAttr(szM[1], 'cx'))
      const cy = Number(getXmlAttr(szM[1], 'cy'))
      if (cx > 0 && cy > 0) { srcW = cx; srcH = cy }
    }
  }
  const adaptedAspect = Math.abs(srcW - EMU_W) > 100000 || Math.abs(srcH - EMU_H) > 100000
  if (adaptedAspect) {
    warnings.push(`企业模板原始画幅为 ${(srcW / EMU_PER_IN).toFixed(2)}"×${(srcH / EMU_PER_IN).toFixed(2)}"，已等比保护角落 Logo 并智能适配至 16:9 宽屏画布`)
  }

  // 2. Discover all slideMasters, themes, and slideLayouts
  const masterParts = partList
    .filter((p) => /^\/ppt\/slideMasters\/slideMaster\d+\.xml$/i.test(p))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const layoutParts = partList
    .filter((p) => /^\/ppt\/slideLayouts\/slideLayout\d+\.xml$/i.test(p))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

  if (masterParts.length === 0 || layoutParts.length === 0) {
    throw new Error('dsh-ppt：企业参考 .pptx 缺少有效的 slideMaster 或 slideLayout，无法提取模板母版')
  }

  // Parse each master + its theme + colorMap
  const masterInfoByPath = new Map()
  const themeParsedByPath = new Map()
  for (const mPath of masterParts) {
    const mXml = readText(mPath)
    const mRelsXml = readText(relsPathForPart(mPath))
    const mRels = parseRelationshipsXml(mRelsXml)
    const mRelsMap = new Map()
    let themePath = ''
    for (const r of mRels) {
      if (r.targetMode?.toLowerCase() === 'external') continue
      const target = resolvePartRelativePath(mPath, r.target)
      if (!target || !packagePartSet.has(target)) continue
      mRelsMap.set(r.id, target)
      if (r.type === SAFE_REL_TYPES.THEME && !themePath) themePath = target
    }
    if (!themePath && packagePartSet.has('/ppt/theme/theme1.xml')) themePath = '/ppt/theme/theme1.xml'
    let themeData = themeParsedByPath.get(themePath)
    if (!themeData) {
      const tXml = themePath ? readText(themePath) : ''
      themeData = { xml: tXml, relsXml: themePath ? readText(relsPathForPart(themePath)) : '', ...parseThemeSchemeFromXml(tXml) }
      if (themePath) themeParsedByPath.set(themePath, themeData)
    }
    const colorMap = parseColorMapFromXml(mXml)
    masterInfoByPath.set(mPath, {
      partPath: mPath,
      xml: mXml,
      relsXml: mRelsXml,
      relsMap: mRelsMap,
      themePath,
      themeData,
      colorMap,
    })
  }

  // Parse each slideLayout
  const layoutInfos = []
  const layoutInfoByPath = new Map()
  for (const lPath of layoutParts) {
    const lXml = readText(lPath)
    const lRelsXml = readText(relsPathForPart(lPath))
    const lRels = parseRelationshipsXml(lRelsXml)
    const lRelsMap = new Map()
    let masterPath = ''
    for (const r of lRels) {
      if (r.targetMode?.toLowerCase() === 'external') continue
      const target = resolvePartRelativePath(lPath, r.target)
      if (!target || !packagePartSet.has(target)) continue
      lRelsMap.set(r.id, target)
      if (r.type === SAFE_REL_TYPES.SLIDE_MASTER && !masterPath) masterPath = target
    }
    if (!masterPath) masterPath = masterParts[0]
    const openMatch = /<p:sldLayout\b([^>]*)>/.exec(lXml)
    const cSldMatch = /<p:cSld\b([^>]*)>/.exec(lXml)
    const type = openMatch ? getXmlAttr(openMatch[1], 'type') : ''
    const showMasterSp = openMatch ? getXmlAttr(openMatch[1], 'showMasterSp') !== '0' : true
    const name = cSldMatch ? getXmlAttr(cSldMatch[1], 'name') : basename(lPath, '.xml')
    const masterInfo = masterInfoByPath.get(masterPath) || masterInfoByPath.get(masterParts[0])
    const colorMap = parseColorMapFromXml(lXml, masterInfo?.colorMap)
    const info = {
      partPath: lPath,
      xml: lXml,
      relsXml: lRelsXml,
      relsMap: lRelsMap,
      masterPath: masterInfo.partPath,
      masterInfo,
      type,
      name: name || basename(lPath, '.xml'),
      showMasterSp,
      colorMap,
    }
    layoutInfos.push(info)
    layoutInfoByPath.set(lPath, info)
  }

  // 3. Inspect non-hidden sample slides (if present) for accurate role mapping + slide-level bg promotion
  const presRels = parseRelationshipsXml(readText('/ppt/_rels/presentation.xml.rels'))
  const presRelMap = new Map()
  for (const r of presRels) {
    const target = resolvePartRelativePath('/ppt/presentation.xml', r.target)
    if (target && packagePartSet.has(target)) presRelMap.set(r.id, target)
  }
  const orderedSlideParts = []
  for (const m of presXml.matchAll(/<p:sldId\b[^>]*\br:id=["']([^"']+)["'][^>]*\/?>/g)) {
    const p = presRelMap.get(m[1])
    if (p) orderedSlideParts.push(p)
  }
  if (orderedSlideParts.length === 0) {
    orderedSlideParts.push(...partList
      .filter((p) => /^\/ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
  }

  const sampleSlides = []
  for (let i = 0; i < orderedSlideParts.length; i += 1) {
    const sPath = orderedSlideParts[i]
    const sXml = readText(sPath)
    if (!sXml) continue
    const sOpen = /<p:sld\b([^>]*)>/.exec(sXml)
    const isHidden = sOpen ? getXmlAttr(sOpen[1], 'show') === '0' : false
    if (isHidden) continue
    const sRels = parseRelationshipsXml(readText(relsPathForPart(sPath)))
    const sRelsMap = new Map()
    let layoutPath = ''
    for (const r of sRels) {
      if (r.targetMode?.toLowerCase() === 'external') continue
      const target = resolvePartRelativePath(sPath, r.target)
      if (!target || !packagePartSet.has(target)) continue
      sRelsMap.set(r.id, target)
      if (r.type === SAFE_REL_TYPES.SLIDE_LAYOUT && !layoutPath) layoutPath = target
    }
    const layoutInfo = layoutInfoByPath.get(layoutPath) || layoutInfos[0]
    const hasOwnBg = Boolean(findBalancedElements(sXml, 'p:bg')[0])
    let hasFullBleedPic = false
    const spTree = findBalancedElements(sXml, 'p:spTree')[0]
    if (spTree) {
      for (const pic of findBalancedElements(spTree.innerXml, 'p:pic')) {
        const spPr = findBalancedElements(pic.innerXml, 'p:spPr')[0]
        const xfrm = spPr ? parseXfrmFromXml(spPr.outerXml) : null
        if (xfrm && xfrm.w >= srcW * 0.85 && xfrm.h >= srcH * 0.85) {
          hasFullBleedPic = true
          break
        }
      }
    }
    const textSample = extractPlainTextFromShapeXml(sXml).slice(0, 120)
    // Sample dominant text color luminance on sample slide for dark-photo cover fallback polarity
    const textColors = []
    for (const sp of findBalancedElements(sXml, 'p:sp').slice(0, 8)) {
      const tx = findBalancedElements(sp.innerXml, 'p:txBody')[0]
      if (!tx) continue
      const rPr = findBalancedElements(tx.innerXml, 'a:rPr')[0]
      const tc = rPr ? parseFillFromXml(rPr.innerXml, layoutInfo.masterInfo.themeData.scheme, layoutInfo.colorMap, sRelsMap) : null
      if (tc?.type === 'solid') textColors.push(tc.color)
    }
    const lightTextRatio = textColors.length > 0
      ? textColors.filter((c) => relativeLuminance(c) > 0.65).length / textColors.length
      : null

    sampleSlides.push({
      index: i,
      partPath: sPath,
      xml: sXml,
      relsMap: sRelsMap,
      layoutInfo,
      hasOwnBg,
      hasFullBleedPic,
      showMasterSp: sOpen ? getXmlAttr(sOpen[1], 'showMasterSp') !== '0' : true,
      textSample,
      lightTextRatio,
    })
  }

  // 4. Select best (layoutInfo, sampleSlide?) for each of the 4 roles
  const pickBestLayoutForRole = (role) => {
    let best = layoutInfos[0]
    let bestScore = -Infinity
    for (const l of layoutInfos) {
      const sc = scoreLayoutForRole(role, l)
      if (sc > bestScore) { bestScore = sc; best = l }
    }
    return { layout: best, score: bestScore }
  }

  const roleSelection = {}
  // Cover
  if (sampleSlides.length > 0) {
    const first = sampleSlides[0]
    const bestLay = pickBestLayoutForRole('cover')
    const useFirstSlide = first.hasOwnBg || first.hasFullBleedPic || scoreLayoutForRole('cover', first.layoutInfo) >= 0 || bestLay.score <= 0
    roleSelection.cover = useFirstSlide
      ? { layout: first.layoutInfo, sampleSlide: first }
      : { layout: bestLay.layout, sampleSlide: null }
  } else {
    roleSelection.cover = { layout: pickBestLayoutForRole('cover').layout, sampleSlide: null }
  }

  // Closing
  const bestClosingLay = pickBestLayoutForRole('closing')
  if (sampleSlides.length >= 2) {
    const last = sampleSlides[sampleSlides.length - 1]
    const lastLooksClosing = /thank|谢谢|感谢|结束|q\s*&\s*a|contact|联系|封底/i.test(last.textSample) ||
      scoreLayoutForRole('closing', last.layoutInfo) >= 50 ||
      last.hasOwnBg || last.hasFullBleedPic ||
      last.layoutInfo.partPath !== sampleSlides[Math.min(1, sampleSlides.length - 1)].layoutInfo.partPath
    if (bestClosingLay.score >= 80 && !last.hasOwnBg && !last.hasFullBleedPic) {
      roleSelection.closing = { layout: bestClosingLay.layout, sampleSlide: null }
    } else if (lastLooksClosing) {
      roleSelection.closing = { layout: last.layoutInfo, sampleSlide: last }
    } else {
      roleSelection.closing = { layout: roleSelection.cover.layout, sampleSlide: roleSelection.cover.sampleSlide }
    }
  } else {
    roleSelection.closing = bestClosingLay.score >= 60
      ? { layout: bestClosingLay.layout, sampleSlide: null }
      : { layout: roleSelection.cover.layout, sampleSlide: null }
  }

  // Section
  const bestSectionLay = pickBestLayoutForRole('section')
  const middleSlides = sampleSlides.slice(1, Math.max(1, sampleSlides.length - 1))
  const sectionSample = middleSlides.find((s) =>
    scoreLayoutForRole('section', s.layoutInfo) >= 50 ||
    /^(?:0?\d|part\s*\d|chapter\s*\d|第[一二三四五六七八九十\d]+[章部节])/i.test(s.textSample),
  ) || null
  if (sectionSample) {
    roleSelection.section = { layout: sectionSample.layoutInfo, sampleSlide: sectionSample }
  } else if (bestSectionLay.score >= 50) {
    roleSelection.section = { layout: bestSectionLay.layout, sampleSlide: null }
  } else {
    roleSelection.section = { layout: roleSelection.cover.layout, sampleSlide: null }
  }

  // Content
  const bestContentLay = pickBestLayoutForRole('content')
  const contentCandidates = middleSlides.filter((s) => s !== sectionSample)
  if (contentCandidates.length > 0) {
    const counts = new Map()
    for (const s of contentCandidates) {
      counts.set(s.layoutInfo.partPath, (counts.get(s.layoutInfo.partPath) || 0) + 1)
    }
    const topSlide = contentCandidates.slice().sort((a, b) =>
      (counts.get(b.layoutInfo.partPath) - counts.get(a.layoutInfo.partPath)) ||
      (scoreLayoutForRole('content', b.layoutInfo) - scoreLayoutForRole('content', a.layoutInfo)),
    )[0]
    roleSelection.content = { layout: topSlide.layoutInfo, sampleSlide: topSlide }
  } else if (sampleSlides.length === 2 && sampleSlides[1] !== roleSelection.closing.sampleSlide) {
    roleSelection.content = { layout: sampleSlides[1].layoutInfo, sampleSlide: sampleSlides[1] }
  } else {
    roleSelection.content = { layout: bestContentLay.layout, sampleSlide: null }
  }

  // 5. Deduplicated media registry (raster -> assets map; svg/emf/wmf/gif -> nativePackage.media.dataBase64)
  const templateMasterAssets = {}
  const mediaBySha = new Map()
  const mediaByPartPath = new Map()
  const nativeMediaList = []
  let mediaSeq = 0
  let totalMediaBytes = 0

  const registerMedia = (partPath) => {
    const norm = '/' + String(partPath || '').replace(/^\/+/, '')
    if (mediaByPartPath.has(norm)) return mediaByPartPath.get(norm)
    const bytes = readBytes(norm)
    if (!bytes || bytes.length === 0) return null
    if (bytes.length > MAX_SINGLE_MEDIA_BYTES) {
      warnings.push(`跳过超过 5 MiB 的母版媒体：${basename(norm)}`)
      return null
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    if (mediaBySha.has(sha256)) {
      const existing = mediaBySha.get(sha256)
      mediaByPartPath.set(norm, existing)
      return existing
    }
    if (totalMediaBytes + bytes.length > MAX_TOTAL_TEMPLATE_BYTES) {
      warnings.push(`企业母版媒体总量超过 12 MiB 上限，已跳过后续大图：${basename(norm)}`)
      return null
    }

    const rasterInfo = inspectRasterImageBytes(bytes)
    let ext = extname(norm).replace(/^\./, '').toLowerCase()
    if (rasterInfo) ext = rasterInfo.ext
    if (!MEDIA_MIME_BY_EXT[ext]) return null
    const mime = rasterInfo ? rasterInfo.mime : MEDIA_MIME_BY_EXT[ext]

    mediaSeq += 1
    totalMediaBytes += bytes.length
    const targetName = `corp_m_${mediaSeq}.${ext}`
    let entry
    if (rasterInfo && RASTER_ASSET_EXTS.has(ext)) {
      const assetId = 'img-' + sha256
      const dataUri = `data:${mime};base64,${bytes.toString('base64')}`
      templateMasterAssets[assetId] = {
        width: rasterInfo.width,
        height: rasterInfo.height,
        mime,
        data: dataUri,
      }
      entry = {
        targetName,
        ext,
        mime,
        assetId,
        sha256,
        bytes,
        dataUri,
        width: rasterInfo.width,
        height: rasterInfo.height,
      }
    } else {
      const b64 = bytes.toString('base64')
      entry = {
        targetName,
        ext,
        mime,
        dataBase64: b64,
        sha256,
        bytes,
        dataUri: mime === 'image/svg+xml' ? `data:image/svg+xml;base64,${b64}` : '',
      }
    }
    mediaBySha.set(sha256, entry)
    mediaByPartPath.set(norm, entry)
    nativeMediaList.push({
      targetName: entry.targetName,
      ext: entry.ext,
      mime: entry.mime,
      ...(entry.assetId ? { assetId: entry.assetId } : { dataBase64: entry.dataBase64 }),
      sha256: entry.sha256,
    })
    return entry
  }

  // 6. Collect distinct masters & themes referenced by the 4 role selections
  const masterIndexBySrcPath = new Map()
  const usedMasters = []
  const themeIndexBySrcPath = new Map()
  const usedThemes = []

  for (const role of TEMPLATE_MASTER_ROLES) {
    const mInfo = roleSelection[role].layout.masterInfo
    if (!masterIndexBySrcPath.has(mInfo.partPath)) {
      const mIdx = usedMasters.length + 1
      masterIndexBySrcPath.set(mInfo.partPath, mIdx)
      usedMasters.push({ index: mIdx, info: mInfo })
      if (mInfo.themePath && !themeIndexBySrcPath.has(mInfo.themePath)) {
        const tIdx = usedThemes.length + 1
        themeIndexBySrcPath.set(mInfo.themePath, tIdx)
        usedThemes.push({ index: tIdx, path: mInfo.themePath, data: mInfo.themeData })
      }
    }
  }

  // Sanitize themes
  const nativeThemes = usedThemes.map((t) => {
    const res = sanitizePartRelsAndXml(t.data.xml, t.data.relsXml, t.path, {
      packagePartSet,
      registerMedia,
      masterIndexBySrcPath,
      themeIndexBySrcPath,
      stripPlaceholders: false,
      srcW,
      srcH,
    })
    return {
      index: t.index,
      xml: res.xml,
      ...(res.keptRels.length > 0 ? { relsXml: buildRelationshipsXml(res.keptRels) } : {}),
    }
  })

  // Sanitize masters (rels & sldLayoutIdLst will be finalized after layouts are registered)
  const sanitizedMasters = usedMasters.map((m) => {
    const res = sanitizePartRelsAndXml(m.info.xml, m.info.relsXml, m.info.partPath, {
      packagePartSet,
      registerMedia,
      masterIndexBySrcPath,
      themeIndexBySrcPath,
      isMaster: true,
      stripPlaceholders: true,
      srcW,
      srcH,
    })
    // Ensure theme relationship exists
    const tIdx = themeIndexBySrcPath.get(m.info.themePath) || 1
    if (!res.keptRels.some((r) => r.type === SAFE_REL_TYPES.THEME)) {
      const used = new Set(res.keptRels.map((r) => r.id))
      res.keptRels.push({
        id: allocateNextRId(used),
        type: SAFE_REL_TYPES.THEME,
        target: `../theme/theme${tIdx}.xml`,
      })
    }
    return {
      index: m.index,
      name: basename(m.info.partPath, '.xml'),
      info: m.info,
      xml: res.xml,
      rels: res.keptRels,
      layoutEntries: [],
    }
  })
  const masterEntryByIndex = new Map(sanitizedMasters.map((m) => [m.index, m]))

  // 7. Build 4 role layouts (with slide-level background promotion when needed) + Plan A SVG + polarity + safeInsets
  const nativeLayouts = []
  const roleLayoutIndex = {}
  const roles = {}
  const layoutKeyToIndex = new Map()

  for (const role of TEMPLATE_MASTER_ROLES) {
    const sel = roleSelection[role]
    const lInfo = sel.layout
    const mInfo = lInfo.masterInfo
    const masterIndex = masterIndexBySrcPath.get(mInfo.partPath) || 1
    const sampleSlide = sel.sampleSlide
    const wantsSlidePromo = Boolean(sampleSlide && (sampleSlide.hasOwnBg || sampleSlide.hasFullBleedPic))
    const dedupKey = wantsSlidePromo
      ? `${lInfo.partPath}#slide:${sampleSlide.partPath}`
      : lInfo.partPath

    const showMasterSp = lInfo.showMasterSp && (!wantsSlidePromo || sampleSlide?.showMasterSp !== false)
    let layoutIndex = layoutKeyToIndex.get(dedupKey)
    let promotedFromSlide = false
    if (!layoutIndex) {
      const sanitizedLay = sanitizePartRelsAndXml(lInfo.xml, lInfo.relsXml, lInfo.partPath, {
        packagePartSet,
        registerMedia,
        masterIndexBySrcPath,
        themeIndexBySrcPath,
        isLayout: true,
        stripPlaceholders: true,
        masterXml: mInfo.xml,
        layoutType: lInfo.type || '',
        showMasterSp,
        srcW,
        srcH,
      })
      let layXml = sanitizedLay.xml
      let layRels = sanitizedLay.keptRels

      // Guarantee slideMaster rel exists
      if (!layRels.some((r) => r.type === SAFE_REL_TYPES.SLIDE_MASTER)) {
        const used = new Set(layRels.map((r) => r.id))
        layRels.push({
          id: allocateNextRId(used),
          type: SAFE_REL_TYPES.SLIDE_MASTER,
          target: `../slideMasters/slideMaster${masterIndex}.xml`,
        })
      }

      // Promote slide-level bg / full-bleed pic into this role layout if present
      if (wantsSlidePromo) {
        const promoted = promoteSlideBackgroundIntoLayout({
          layoutXml: layXml,
          layoutRels: layRels,
          slideXml: sampleSlide.xml,
          slidePartPath: sampleSlide.partPath,
          slideRelsMap: sampleSlide.relsMap,
          registerMedia,
          srcW,
          srcH,
        })
        layXml = promoted.xml
        layRels = promoted.rels
        promotedFromSlide = promoted.promoted
        if (promotedFromSlide && !sampleSlide.showMasterSp && !/\bshowMasterSp=/.test(layXml.slice(0, 400))) {
          layXml = layXml.replace(/<p:sldLayout\b/, '<p:sldLayout showMasterSp="0"')
        }
      }

      layoutIndex = nativeLayouts.length + 1
      layoutKeyToIndex.set(dedupKey, layoutIndex)
      nativeLayouts.push({
        index: layoutIndex,
        masterIndex,
        role,
        name: lInfo.name,
        type: lInfo.type || 'blank',
        xml: layXml,
        relsXml: buildRelationshipsXml(layRels),
      })
      masterEntryByIndex.get(masterIndex).layoutEntries.push(layoutIndex)
    } else {
      promotedFromSlide = wantsSlidePromo
    }
    roleLayoutIndex[role] = layoutIndex

    // Visual compilation for Plan A (HTML 1:1 SVG + overlay mode + luminance + safeInsets)
    // Respect layout <p:clrMapOvr> (e.g. bg1="dk1" dark cover overriding master's bgRef bg1) when resolving master bg & master shapes!
    const effectiveColorMap = lInfo.colorMap || mInfo.colorMap
    const masterBg = parseFillFromXml(
      findBalancedElements(mInfo.xml, 'p:bg')[0]?.outerXml || '',
      mInfo.themeData.scheme,
      effectiveColorMap,
      mInfo.relsMap,
      mInfo.themeData.bgFillStyles,
    )
    const layoutBg = parseFillFromXml(
      findBalancedElements(lInfo.xml, 'p:bg')[0]?.outerXml || '',
      mInfo.themeData.scheme,
      effectiveColorMap,
      lInfo.relsMap,
      mInfo.themeData.bgFillStyles,
    )
    let slideBg = null
    if (wantsSlidePromo && sampleSlide?.xml) {
      const slideColorMap = parseColorMapFromXml(sampleSlide.xml, effectiveColorMap)
      slideBg = parseFillFromXml(
        findBalancedElements(sampleSlide.xml, 'p:bg')[0]?.outerXml || '',
        mInfo.themeData.scheme,
        slideColorMap,
        sampleSlide.relsMap,
        mInfo.themeData.bgFillStyles,
      )
      if (!slideBg && sampleSlide.hasFullBleedPic) {
        const sTree = findBalancedElements(sampleSlide.xml, 'p:spTree')[0]
        if (sTree) {
          for (const pic of findBalancedElements(sTree.innerXml, 'p:pic')) {
            const spPr = findBalancedElements(pic.innerXml, 'p:spPr')[0]
            const xfrm = spPr ? parseXfrmFromXml(spPr.outerXml) : null
            if (xfrm && xfrm.w >= srcW * 0.85 && xfrm.h >= srcH * 0.85) {
              const rId = extractPreferredBlipRId(pic.outerXml)
              const partPath = rId ? sampleSlide.relsMap.get(rId) : null
              if (partPath) { slideBg = { type: 'image', partPath, rId }; break }
            }
          }
        }
      }
    }
    const effectiveBg = slideBg || layoutBg || masterBg

    // Ensure background media is registered even when mode is overlay
    if (effectiveBg?.type === 'image' && effectiveBg.partPath) {
      registerMedia(effectiveBg.partPath)
    }

    const masterNodes = showMasterSp
      ? extractVisualNodesFromSpTree(mInfo.xml, {
          themeScheme: mInfo.themeData.scheme,
          colorMap: effectiveColorMap,
          relsMap: mInfo.relsMap,
          srcW,
          srcH,
          isMaster: true,
        })
      : []
    const layoutNodes = extractVisualNodesFromSpTree(lInfo.xml, {
      themeScheme: mInfo.themeData.scheme,
      colorMap: effectiveColorMap,
      relsMap: lInfo.relsMap,
      srcW,
      srcH,
      isMaster: false,
    })
    // Include master-level real company footer / dynamic slide number placeholders inherited by this layout
    const inheritedChromeNodes = []
    if (showMasterSp) {
      const mMeta = extractMasterPlaceholderMetadata(mInfo.xml)
      const hasLayFtr = layoutNodes.some((n) => n.ph?.type === 'ftr' && n.text)
      const hasLaySldNum = layoutNodes.some((n) => n.hasSlideNum || n.ph?.type === 'sldnum')
      const layHasSldNumStub = /<p:ph\b[^>]*\btype=["']sldNum["']/i.test(lInfo.xml)
      const inheritedSpChunks = []
      if (!hasLayFtr && mMeta.inheritableShapes.ftr) inheritedSpChunks.push(mMeta.inheritableShapes.ftr)
      if (!hasLaySldNum && ((lInfo.type || '').toLowerCase() !== 'title' || layHasSldNumStub) && mMeta.inheritableShapes.sldnum) {
        inheritedSpChunks.push(mMeta.inheritableShapes.sldnum)
      }
      if (inheritedSpChunks.length > 0) {
        const syntheticXml = `<p:spTree>${inheritedSpChunks.join('')}</p:spTree>`
        inheritedChromeNodes.push(
          ...extractVisualNodesFromSpTree(syntheticXml, {
            themeScheme: mInfo.themeData.scheme,
            colorMap: effectiveColorMap,
            relsMap: mInfo.relsMap,
            srcW,
            srcH,
            isMaster: false,
            excludePlaceholders: false,
          }),
        )
      }
    }
    const combinedNodes = [...masterNodes, ...layoutNodes, ...inheritedChromeNodes]
    for (const n of combinedNodes) {
      if (n.kind === 'image' && n.partPath) registerMedia(n.partPath)
      else if (n.fill?.type === 'image' && n.fill.partPath) registerMedia(n.fill.partPath)
    }

    // Determine full-bleed bgAssetId + representative color + luminance polarity
    let bgAssetId
    let bgSample = null
    if (effectiveBg?.type === 'image') {
      const m = mediaByPartPath.get(effectiveBg.partPath)
      if (m?.assetId) bgAssetId = m.assetId
      if (m?.mime === 'image/png' && m.bytes) bgSample = samplePngCenterLuminance(m.bytes)
    } else {
      // Check for full-bleed image node in master/layout
      const fullImgNode = [...combinedNodes].reverse().find((n) =>
        n.kind === 'image' && n.box.w >= EMU_W * 0.85 && n.box.h >= EMU_H * 0.85,
      )
      if (fullImgNode) {
        const m = mediaByPartPath.get(fullImgNode.partPath)
        if (m?.assetId) bgAssetId = m.assetId
        if (m?.mime === 'image/png' && m.bytes) bgSample = samplePngCenterLuminance(m.bytes)
      }
    }

    let bgColor = bgSample?.avgColor || ''
    if (!bgColor && effectiveBg?.type === 'solid') bgColor = effectiveBg.color
    if (!bgColor && effectiveBg?.type === 'gradient' && effectiveBg.stops?.length) {
      bgColor = effectiveBg.stops[Math.floor(effectiveBg.stops.length / 2)].color
    }
    if (!bgColor) {
      // Check full-bleed solid/gradient shape in layout/master
      const fullShape = [...combinedNodes].reverse().find((n) =>
        n.kind === 'shape' && n.fill && n.box.w >= EMU_W * 0.85 && n.box.h >= EMU_H * 0.85,
      )
      if (fullShape?.fill?.type === 'solid') bgColor = fullShape.fill.color
      else if (fullShape?.fill?.type === 'gradient' && fullShape.fill.stops?.length) bgColor = fullShape.fill.stops[0].color
    }
    if (!bgColor) {
      const bg1Mapped = effectiveColorMap?.bg1 || 'lt1'
      const bg1Prop = SCHEME_PROP_MAP[bg1Mapped] || 'light1'
      const schemeBg1 = mInfo.themeData.scheme[bg1Prop] || mInfo.themeData.scheme.light1
      bgColor = normalizeHex(schemeBg1, '#FFFFFF')
    }

    let avgLuminance = bgSample ? bgSample.avgLuminance : Number(relativeLuminance(bgColor).toFixed(4))
    let dark = bgSample ? bgSample.dark : avgLuminance < 0.36
    let needsScrim = Boolean(bgSample?.needsScrim)

    // Non-PNG full-bleed photo fallback: use sample slide's text polarity when pixel sampling unavailable
    if (!bgSample && bgAssetId && sampleSlide?.lightTextRatio !== null && sampleSlide?.lightTextRatio !== undefined) {
      if (sampleSlide.lightTextRatio >= 0.6) {
        dark = true
        avgLuminance = 0.08
        bgColor = '#0F172A'
      } else if (sampleSlide.lightTextRatio <= 0.3) {
        dark = false
        avgLuminance = 0.92
        bgColor = '#FFFFFF'
      }
    }

    const compiled = compileRoleMasterSvg({
      bgFill: effectiveBg,
      nodes: combinedNodes,
      mediaByPartPath,
      defaultBgColor: bgColor,
    })

    const roleSafeInsets = detectSafeInsetsFromLayoutAndNodes(lInfo.xml, mInfo.xml, combinedNodes, srcW, srcH)
    const chromePresence = detectMasterChromePresence(combinedNodes)

    const normalizeGradientObj = (grad) => {
      if (!grad || !Array.isArray(grad.stops) || grad.stops.length < 2) return null
      const rawAng = Number.isFinite(grad.angleDeg) ? grad.angleDeg : (Number.isFinite(grad.angle) ? grad.angle : 0)
      return {
        angle: Number(rawAng.toFixed(2)),
        stops: grad.stops.slice(0, 6).map((st) => {
          const rawPos = Number(st.pos)
          const normPos = Number.isFinite(rawPos) ? Math.max(0, Math.min(1, rawPos > 1 ? rawPos / 100 : rawPos)) : 0
          return {
            pos: Number(normPos.toFixed(4)),
            color: normalizeHex(st.color, bgColor),
            ...(st.alpha !== undefined && st.alpha < 0.999 ? { alpha: st.alpha } : {}),
          }
        }),
      }
    }

    // Extract lightweight vector overlay shapes (solid/gradient shapes, lines, images) for Plan A PPTX overlay parity
    const overlayShapes = combinedNodes
      .filter((n) => {
        const isFullCanvasImg = n.kind === 'image' && n.box.w >= EMU_W * 0.85 && n.box.h >= EMU_H * 0.85
        if (isFullCanvasImg) return false
        // Plan A renders its own Page number shape; omit bare sldNum placeholder boxes with no static text
        if (n.hasSlideNum && !n.text) return false
        return true
      })
      .slice(0, 36)
      .map((n) => {
        if (n.kind === 'image') {
          const m = mediaByPartPath.get(n.partPath)
          if (!m?.assetId) return null
          return {
            kind: 'image',
            box: n.box,
            assetId: m.assetId,
            name: n.name || 'Master Graphic',
            ...(n.rot && Math.abs(n.rot) > 0.2 ? { rot: Number(n.rot.toFixed(2)) } : {}),
          }
        }
        if (n.kind === 'line' && n.stroke) {
          return { kind: 'line', box: n.box, flipH: n.flipH, flipV: n.flipV, stroke: n.stroke }
        }
        if (n.kind === 'shape' && (n.fill?.type === 'solid' || n.fill?.type === 'gradient' || n.stroke || n.text)) {
          const shapeGrad = n.fill?.type === 'gradient' ? normalizeGradientObj(n.fill) : null
          return {
            kind: 'shape',
            preset: n.preset || 'rect',
            box: n.box,
            ...(n.rot && Math.abs(n.rot) > 0.2 ? { rot: Number(n.rot.toFixed(2)) } : {}),
            fill: n.fill?.type === 'solid' ? { color: n.fill.color, alpha: n.fill.alpha ?? 1 } : null,
            ...(shapeGrad ? { fillGradient: shapeGrad } : {}),
            stroke: n.stroke || null,
            ...(n.text ? {
              text: n.text.slice(0, 120),
              textColor: n.textColor,
              textSizePt: n.textSizePt,
              textAlign: n.textAlign,
              ...(n.textBold ? { textBold: true } : {}),
              ...(n.lInsEmu > 0 ? { lInsEmu: n.lInsEmu } : {}),
              ...(n.rInsEmu > 0 ? { rInsEmu: n.rInsEmu } : {}),
            } : {}),
          }
        }
        return null
      })
      .filter(Boolean)

    const bgGradient = effectiveBg?.type === 'gradient' ? (normalizeGradientObj(effectiveBg) || undefined) : undefined

    roles[role] = {
      role,
      layoutName: lInfo.name,
      layoutIndex,
      bgColor,
      ...(bgGradient ? { bgGradient } : {}),
      dark,
      avgLuminance,
      needsScrim,
      ...(bgAssetId ? { bgAssetId } : {}),
      svgPreview: compiled.svgPreview,
      ...(compiled.svgAssetIds.length > 0 ? { svgAssetIds: compiled.svgAssetIds } : {}),
      safeInsets: roleSafeInsets,
      hasLogo: chromePresence.hasLogo,
      hasFooter: chromePresence.hasFooter,
      hasSlideNumber: chromePresence.hasSlideNumber,
      ...(promotedFromSlide ? { promotedFromSlide: true } : {}),
      ...(overlayShapes.length > 0 ? { overlayShapes } : {}),
    }
  }

  // 8. Finalize each slideMaster's <p:sldLayoutIdLst> and rels with strictly disjoint IDs & ECMA-376 CT_SlideMaster order
  let nextLayoutIdNum = 2147483700
  const finalNativeMasters = sanitizedMasters.map((m) => {
    const usedRIds = new Set(m.rels.map((r) => r.id))
    const layoutIdEntries = []
    for (const layIdx of m.layoutEntries) {
      const rId = allocateNextRId(usedRIds)
      m.rels.push({
        id: rId,
        type: SAFE_REL_TYPES.SLIDE_LAYOUT,
        target: `../slideLayouts/slideLayout${layIdx}.xml`,
      })
      layoutIdEntries.push(`<p:sldLayoutId id="${nextLayoutIdNum++}" r:id="${rId}"/>`)
    }
    const listXml = `<p:sldLayoutIdLst>${layoutIdEntries.join('')}</p:sldLayoutIdLst>`
    let masterXml = m.xml
    const existingList = findBalancedElements(masterXml, 'p:sldLayoutIdLst')[0]
    if (existingList) {
      masterXml = masterXml.slice(0, existingList.start) + listXml + masterXml.slice(existingList.end)
    } else {
      // CT_SlideMaster sequence: cSld -> clrMap -> sldLayoutIdLst -> transition -> timing -> hf -> txStyles -> extLst
      const clrMapEl = findBalancedElements(masterXml, 'p:clrMap')[0]
      if (clrMapEl) {
        masterXml = masterXml.slice(0, clrMapEl.end) + listXml + masterXml.slice(clrMapEl.end)
      } else {
        const anchor = findBalancedElements(masterXml, 'p:txStyles')[0] || findBalancedElements(masterXml, 'p:extLst')[0]
        if (anchor) {
          masterXml = masterXml.slice(0, anchor.start) + listXml + masterXml.slice(anchor.start)
        } else {
          masterXml = masterXml.replace(/<\/p:sldMaster>/, listXml + '</p:sldMaster>')
        }
      }
    }
    return {
      index: m.index,
      name: m.name,
      xml: masterXml,
      relsXml: buildRelationshipsXml(m.rels),
    }
  })

  const contentRole = roles.content
  const yieldLogo = Boolean(contentRole.hasLogo || roles.cover.hasLogo)
  const yieldFooter = Boolean(contentRole.hasFooter)
  const yieldSlideNumber = Boolean(contentRole.hasSlideNumber)

  const templateMaster = {
    enabled: true,
    mode,
    sourceFile,
    sourceSlideSize: {
      widthIn: Number((srcW / EMU_PER_IN).toFixed(2)),
      heightIn: Number((srcH / EMU_PER_IN).toFixed(2)),
      aspectRatio: Number((srcW / Math.max(1, srcH)).toFixed(3)),
    },
    adaptedAspect,
    safeInsets: { ...contentRole.safeInsets },
    yieldChrome: true,
    yieldLogo,
    yieldFooter,
    yieldSlideNumber,
    roles,
    nativePackage: {
      masters: finalNativeMasters,
      layouts: nativeLayouts,
      themes: nativeThemes,
      media: nativeMediaList,
      roleLayoutIndex,
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  }

  return {
    templateMaster,
    templateMasterAssets,
    warnings,
  }
}

// ---------------------------------------------------------------------------
// 规范化、校验与资产引用收集（防止 undo / save 丢失母版资产，拦截非法路径）
// ---------------------------------------------------------------------------

function clampInset(v, minVal, maxVal, fallback) {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Number(Math.max(minVal, Math.min(maxVal, n)).toFixed(3))
}

function normalizeSafeInsets(raw, fallback = DEFAULT_MARGINS_IN) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    top: clampInset(src.top, 0.20, 1.85, fallback.top),
    right: clampInset(src.right, 0.30, 2.20, fallback.right),
    bottom: clampInset(src.bottom, 0.25, 1.35, fallback.bottom),
    left: clampInset(src.left, 0.30, 2.20, fallback.left),
  }
}

export function normalizeTemplateMaster(raw, assets = null) {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('dsh-ppt：brand.templateMaster 必须是对象')
  }
  const enabled = raw.enabled !== false
  const rawMode = String(raw.mode || 'native-master').trim().toLowerCase()
  const mode = TEMPLATE_MASTER_MODES.includes(rawMode) ? rawMode : 'native-master'
  const rawNormSource = basename(String(raw.sourceFile || 'corporate-template.pptx').replace(/[\\/]+/g, '/')).slice(0, 120)
  const sourceFile = (rawNormSource && !/^\.absorb-[0-9a-f-]+\.pptx$/i.test(rawNormSource)) ? rawNormSource : 'corporate-template.pptx'
  const safeInsets = normalizeSafeInsets(raw.safeInsets)

  const rawRoles = raw.roles && typeof raw.roles === 'object' ? raw.roles : {}
  const roles = {}
  for (const role of TEMPLATE_MASTER_ROLES) {
    const r = rawRoles[role] && typeof rawRoles[role] === 'object' ? rawRoles[role] : (rawRoles.content || {})
    const bgColor = normalizeHex(r.bgColor, '#FFFFFF')
    const avgLuminance = Number.isFinite(Number(r.avgLuminance))
      ? Number(Math.max(0, Math.min(1, Number(r.avgLuminance))).toFixed(4))
      : Number(relativeLuminance(bgColor).toFixed(4))
    const dark = typeof r.dark === 'boolean' ? r.dark : avgLuminance < 0.36
    const bgAssetId = typeof r.bgAssetId === 'string' && /^img-[a-f0-9]{64}$/.test(r.bgAssetId)
      ? r.bgAssetId
      : undefined
    if (bgAssetId && assets && !assets[bgAssetId]) {
      throw new Error(`dsh-ppt：企业母版角色 ${role} 引用的背景资产不存在：${bgAssetId}`)
    }
    const svgPreview = typeof r.svgPreview === 'string' ? sanitizeMasterSvg(r.svgPreview) : ''
    const svgAssetIds = Array.isArray(r.svgAssetIds)
      ? [...new Set(r.svgAssetIds.filter((id) => typeof id === 'string' && /^img-[a-f0-9]{64}$/.test(id)))]
      : []
    if (assets) {
      for (const id of svgAssetIds) {
        if (!assets[id]) throw new Error(`dsh-ppt：企业母版角色 ${role} 引用的图形资产不存在：${id}`)
      }
    }
    const overlayShapes = Array.isArray(r.overlayShapes)
      ? r.overlayShapes.filter((sh) => sh && typeof sh === 'object' && sh.box && (!sh.assetId || !assets || Boolean(assets[sh.assetId]))).slice(0, 40)
      : []
    const bgGradient = (r.bgGradient && typeof r.bgGradient === 'object' && Array.isArray(r.bgGradient.stops) && r.bgGradient.stops.length >= 2)
      ? {
          angle: Number.isFinite(Number(r.bgGradient.angle)) ? Number(r.bgGradient.angle) : 0,
          stops: r.bgGradient.stops.slice(0, 6).map((st) => {
            const rawPos = Number(st?.pos)
            const normPos = Number.isFinite(rawPos)
              ? Math.max(0, Math.min(1, rawPos > 1 && rawPos <= 100 ? rawPos / 100 : rawPos))
              : 0
            return {
              pos: Number(normPos.toFixed(4)),
              color: normalizeHex(st?.color, bgColor),
              ...(Number.isFinite(Number(st?.alpha)) && Number(st.alpha) < 0.999 ? { alpha: Math.max(0, Math.min(1, Number(st.alpha))) } : {}),
            }
          }),
        }
      : undefined
    roles[role] = {
      role,
      layoutName: String(r.layoutName || role).slice(0, 80),
      layoutIndex: Number.isInteger(r.layoutIndex) && r.layoutIndex >= 1 ? r.layoutIndex : 1,
      bgColor,
      ...(bgGradient ? { bgGradient } : {}),
      dark,
      avgLuminance,
      needsScrim: Boolean(r.needsScrim),
      ...(bgAssetId ? { bgAssetId } : {}),
      ...(svgPreview ? { svgPreview } : {}),
      ...(svgAssetIds.length > 0 ? { svgAssetIds } : {}),
      safeInsets: normalizeSafeInsets(r.safeInsets, safeInsets),
      hasLogo: Boolean(r.hasLogo),
      hasFooter: Boolean(r.hasFooter),
      hasSlideNumber: Boolean(r.hasSlideNumber),
      ...(r.promotedFromSlide ? { promotedFromSlide: true } : {}),
      ...(overlayShapes.length > 0 ? { overlayShapes } : {}),
    }
  }

  let nativePackage
  if (raw.nativePackage && typeof raw.nativePackage === 'object' && !Array.isArray(raw.nativePackage)) {
    const np = raw.nativePackage
    const masters = Array.isArray(np.masters)
      ? np.masters
          .filter((m) => m && typeof m.xml === 'string' && typeof m.relsXml === 'string' && Number.isInteger(m.index) && m.index >= 1)
          .slice(0, 8)
          .map((m) => ({ index: m.index, name: String(m.name || `slideMaster${m.index}`).slice(0, 64), xml: m.xml, relsXml: m.relsXml }))
      : []
    const layouts = Array.isArray(np.layouts)
      ? np.layouts
          .filter((l) => l && typeof l.xml === 'string' && typeof l.relsXml === 'string' && Number.isInteger(l.index) && l.index >= 1)
          .slice(0, 16)
          .map((l) => ({
            index: l.index,
            masterIndex: Number.isInteger(l.masterIndex) && l.masterIndex >= 1 ? l.masterIndex : 1,
            role: TEMPLATE_MASTER_ROLES.includes(l.role) ? l.role : 'content',
            name: String(l.name || `slideLayout${l.index}`).slice(0, 80),
            type: String(l.type || 'blank').slice(0, 32),
            xml: l.xml,
            relsXml: l.relsXml,
          }))
      : []
    const themes = Array.isArray(np.themes)
      ? np.themes
          .filter((t) => t && typeof t.xml === 'string' && Number.isInteger(t.index) && t.index >= 1)
          .slice(0, 8)
          .map((t) => ({ index: t.index, xml: t.xml, ...(typeof t.relsXml === 'string' ? { relsXml: t.relsXml } : {}) }))
      : []
    const media = Array.isArray(np.media)
      ? np.media
          .filter((m) => m && typeof m.targetName === 'string' && /^[a-z0-9_.-]+$/i.test(m.targetName) && (m.assetId || m.dataBase64))
          .slice(0, 64)
          .map((m) => {
            if (m.assetId && assets && !assets[m.assetId]) {
              throw new Error(`dsh-ppt：企业母版原生媒体资产不存在：${m.assetId}`)
            }
            return {
              targetName: m.targetName,
              ext: String(m.ext || extname(m.targetName).slice(1)).toLowerCase(),
              mime: String(m.mime || MEDIA_MIME_BY_EXT[String(m.ext || '').toLowerCase()] || 'application/octet-stream'),
              ...(m.assetId ? { assetId: m.assetId } : { dataBase64: String(m.dataBase64) }),
              sha256: String(m.sha256 || ''),
            }
          })
      : []
    const rli = np.roleLayoutIndex && typeof np.roleLayoutIndex === 'object' ? np.roleLayoutIndex : {}
    if (masters.length > 0 && layouts.length > 0 && themes.length > 0) {
      nativePackage = {
        masters,
        layouts,
        themes,
        media,
        roleLayoutIndex: {
          cover: Number.isInteger(rli.cover) ? rli.cover : layouts[0].index,
          section: Number.isInteger(rli.section) ? rli.section : layouts[0].index,
          content: Number.isInteger(rli.content) ? rli.content : layouts[0].index,
          closing: Number.isInteger(rli.closing) ? rli.closing : layouts[0].index,
        },
      }
    }
  }

  return {
    enabled,
    mode: mode === 'native-master' && !nativePackage ? 'overlay' : mode,
    sourceFile,
    ...(raw.sourceSlideSize && typeof raw.sourceSlideSize === 'object' ? {
      sourceSlideSize: {
        widthIn: Number(raw.sourceSlideSize.widthIn) || 13.33,
        heightIn: Number(raw.sourceSlideSize.heightIn) || 7.5,
        aspectRatio: Number(raw.sourceSlideSize.aspectRatio) || 1.778,
      },
    } : {}),
    adaptedAspect: Boolean(raw.adaptedAspect),
    safeInsets,
    yieldChrome: raw.yieldChrome !== false,
    yieldLogo: Boolean(raw.yieldLogo),
    yieldFooter: Boolean(raw.yieldFooter),
    yieldSlideNumber: Boolean(raw.yieldSlideNumber),
    roles,
    ...(nativePackage ? { nativePackage } : {}),
    ...(Array.isArray(raw.warnings) && raw.warnings.length > 0 ? { warnings: raw.warnings.map((w) => String(w).slice(0, 240)).slice(0, 12) } : {}),
  }
}

export function collectTemplateMasterAssetIds(templateMaster, targetSet = new Set()) {
  if (!templateMaster || typeof templateMaster !== 'object') return targetSet
  if (templateMaster.roles && typeof templateMaster.roles === 'object') {
    for (const role of TEMPLATE_MASTER_ROLES) {
      const r = templateMaster.roles[role]
      if (!r || typeof r !== 'object') continue
      if (r.bgAssetId) targetSet.add(r.bgAssetId)
      if (Array.isArray(r.svgAssetIds)) {
        for (const id of r.svgAssetIds) if (id) targetSet.add(id)
      }
      if (Array.isArray(r.overlayShapes)) {
        for (const sh of r.overlayShapes) if (sh?.assetId) targetSet.add(sh.assetId)
      }
    }
  }
  if (Array.isArray(templateMaster.nativePackage?.media)) {
    for (const m of templateMaster.nativePackage.media) {
      if (m?.assetId) targetSet.add(m.assetId)
    }
  }
  return targetSet
}

// ---------------------------------------------------------------------------
// 单页母版解析、角色极性对比度适配 & 安全留白区全局坐标重映射
// ---------------------------------------------------------------------------

export function mapSlideLayoutToMasterRole(layout) {
  const lay = String(layout || 'bullets').toLowerCase()
  if (lay === 'cover') return 'cover'
  if (lay === 'section') return 'section'
  if (lay === 'closing') return 'closing'
  return 'content'
}

/**
 * 解析当前页面是否处于企业模板母版激活状态及其角色配置、冲突避让标记与安全留白区。
 * 未开启时返回 `null`（零开销、零影响）。
 */
export function resolveTemplateMasterForSlide(manifest, slide) {
  const tm = manifest?.brand?.templateMaster
  if (!tm || tm.enabled !== true) return null
  const role = mapSlideLayoutToMasterRole(slide?.layout)
  const roleSpec = tm.roles?.[role] || tm.roles?.content || null
  if (!roleSpec) return null
  const isNative = tm.mode === 'native-master' && Boolean(tm.nativePackage?.layouts?.length)
  return {
    enabled: true,
    mode: isNative ? 'native-master' : 'overlay',
    isNative,
    role,
    roleSpec,
    safeInsets: roleSpec.safeInsets || tm.safeInsets || DEFAULT_MARGINS_IN,
    yieldChrome: tm.yieldChrome !== false,
    yieldLogo: Boolean(tm.yieldLogo || roleSpec.hasLogo),
    yieldFooter: Boolean(tm.yieldFooter || roleSpec.hasFooter),
    yieldSlideNumber: Boolean(isNative && roleSpec.hasSlideNumber),
  }
}

function ensureAccessibleAccent(accentHex, bgHex, isDarkBg) {
  const base = normalizeHex(accentHex, isDarkBg ? '#60A5FA' : '#1D4ED8')
  if (contrastRatio(base, bgHex) >= 4.5) return base
  const target = isDarkBg ? '#F8FAFC' : '#0F172A'
  for (let w = 0.15; w <= 0.85; w += 0.1) {
    const candidate = mixHex(base, target, w)
    if (contrastRatio(candidate, bgHex) >= 4.5) return candidate
  }
  return target
}

/**
 * 根据企业模板当前角色母版的明暗极性，自动推导本页的高对比度安全主题 tokens（如深色封面配浅字、浅色内容页配深字）。
 */
export function adaptThemeForMasterSurface(baseTheme, roleSpec) {
  if (!baseTheme || !roleSpec) return baseTheme
  const rawBg = normalizeHex(roleSpec.bgColor, baseTheme.tokens?.canvas || '#FFFFFF')
  const isDark = Boolean(roleSpec.dark)
  // When needsScrim is active, all slide text sits atop the frosted reading scrim (light #F8FAFC / dark #0A1120),
  // NOT on raw mid-gray average photo pixels. Similarly guard mid-tone boundary backgrounds against ensureContrast polarity inversion.
  const bg = roleSpec.needsScrim
    ? (isDark ? '#0A1120' : '#F8FAFC')
    : (!isDark && relativeLuminance(rawBg) < 0.45)
      ? '#F8FAFC'
      : (isDark && relativeLuminance(rawBg) > 0.16)
        ? '#0F172A'
        : rawBg
  const baseTk = baseTheme.tokens || {}
  const baseCanvas = normalizeHex(baseTk.canvas || baseTheme.palette?.bg, '#FFFFFF')
  const baseAccent = normalizeHex(baseTk.accentPrimary || baseTheme.palette?.accent, '#1D4ED8')
  const baseAccent2 = normalizeHex(baseTk.accentSecondary || baseTheme.palette?.accent2, baseAccent)
  const needsPolarityFlip = isDark !== Boolean(baseTheme.dark)
  const existingPrimaryCR = contrastRatio(baseTk.inkPrimary || baseTheme.palette?.fg || '#0F172A', bg)
  const existingSecondaryCR = contrastRatio(baseTk.inkSecondary || baseTk.inkPrimary || '#334155', bg)
  const existingMutedCR = contrastRatio(baseTk.inkMuted || baseTheme.palette?.muted || '#64748B', bg)
  const sameSurface = Math.abs(relativeLuminance(baseCanvas) - relativeLuminance(bg)) < 0.04 &&
    baseCanvas.toUpperCase() === bg.toUpperCase()

  if (
    !needsPolarityFlip &&
    !roleSpec.needsScrim &&
    sameSurface &&
    existingPrimaryCR >= 10.5 &&
    existingSecondaryCR >= 6.5 &&
    existingMutedCR >= 4.6
  ) {
    const accentText = ensureAccessibleAccent(baseTk.accentText || baseAccent, bg, isDark)
    return {
      ...baseTheme,
      dark: isDark,
      palette: { ...baseTheme.palette, bg },
      tokens: {
        ...baseTk,
        canvas: bg,
        accentText,
      },
    }
  }

  const inkPrimary = isDark ? '#F8FAFC' : '#0F172A'
  const inkSecondary = ensureContrast(isDark ? '#CBD5E1' : '#334155', bg, 6.5, 0.25)
  const inkMuted = ensureContrast(isDark ? '#94A3B8' : '#475569', bg, 4.8, 0.25)
  const surface1 = isDark
    ? mixHex(bg, '#FFFFFF', roleSpec.needsScrim ? 0.14 : 0.09)
    : (roleSpec.needsScrim ? '#FFFFFF' : mixHex(bg, '#0F172A', 0.035))
  const surface2 = isDark
    ? mixHex(bg, '#FFFFFF', roleSpec.needsScrim ? 0.21 : 0.15)
    : mixHex(bg, '#0F172A', 0.075)
  const hairline = isDark ? mixHex(bg, '#FFFFFF', 0.24) : mixHex(bg, '#0F172A', 0.16)
  const accentPrimary = ensureContrast(baseAccent, bg, 3.6, 0.82)
  const accentSecondary = ensureContrast(baseAccent2, bg, 3.2, 0.82)
  const accentText = ensureAccessibleAccent(baseAccent, bg, isDark)
  const accent2Text = ensureAccessibleAccent(baseAccent2, bg, isDark)
  const accentSoft = isDark ? mixHex(bg, accentPrimary, 0.25) : mixHex(bg, accentPrimary, 0.10)
  const inkOnAccent = bestContrastInk(accentPrimary)
  const positive = ensureContrast(isDark ? '#34D399' : '#047857', surface2, 4.6, 0.82)
  const negative = ensureContrast(isDark ? '#F87171' : '#B91C1C', surface2, 4.6, 0.82)
  const warning = ensureContrast(isDark ? '#FBBF24' : '#B45309', surface2, 4.6, 0.82)
  const chartNeutral = isDark ? mixHex(bg, '#FFFFFF', 0.28) : mixHex(bg, '#0F172A', 0.22)
  const baseSeries = Array.isArray(baseTk.chartSeries) && baseTk.chartSeries.length > 0
    ? baseTk.chartSeries
    : [accentPrimary, accentSecondary, positive, '#7C3AED', warning, '#64748B']
  const chartSeries = baseSeries.map((c) => ensureContrast(c, bg, 3.0, 0.82))

  return {
    ...baseTheme,
    dark: isDark,
    palette: {
      ...baseTheme.palette,
      bg,
      panel: surface1,
      fg: inkPrimary,
      muted: inkMuted,
      accent: accentPrimary,
      accent2: accentSecondary,
    },
    tokens: {
      ...baseTk,
      canvas: bg,
      surface1,
      surface2,
      hairline,
      inkPrimary,
      inkSecondary,
      inkMuted,
      inkOnAccent,
      inkOnAccent2: bestContrastInk(accentSecondary),
      inkOnPositive: bestContrastInk(positive),
      inkOnNegative: bestContrastInk(negative),
      inkOnWarning: bestContrastInk(warning),
      accentPrimary,
      accentSecondary,
      accentText,
      accent2Text,
      accentSoft,
      positive,
      negative,
      warning,
      chartFocal: accentPrimary,
      chartNeutral,
      chartSeries,
      coverMode: 'standard',
      coverBg: bg,
    },
  }
}

export function roleThemeCssVarsInline(roleTheme, roleSpec) {
  if (!roleTheme?.tokens) return ''
  const tk = roleTheme.tokens
  const vars = [
    `--bg:${tk.canvas}`,
    `--panel:${tk.surface1}`,
    `--fg:${tk.inkPrimary}`,
    `--muted:${tk.inkMuted}`,
    `--ink-secondary:${tk.inkSecondary}`,
    `--surface1:${tk.surface1}`,
    `--surface2:${tk.surface2}`,
    `--hairline:${tk.hairline}`,
    `--accent:${tk.accentPrimary}`,
    `--accent2:${tk.accentSecondary || tk.accentPrimary}`,
    `--accent-text:${tk.accentText}`,
    `--accent-soft:${tk.accentSoft}`,
    `--ink-on-accent:${tk.inkOnAccent || '#FFFFFF'}`,
    `--ink-on-accent2:${tk.inkOnAccent2 || '#FFFFFF'}`,
    `--ink-on-positive:${tk.inkOnPositive || '#FFFFFF'}`,
    `--ink-on-negative:${tk.inkOnNegative || '#FFFFFF'}`,
    `--ink-on-warning:${tk.inkOnWarning || '#0F172A'}`,
    `--positive:${tk.positive}`,
    `--negative:${tk.negative}`,
    `--warning:${tk.warning}`,
    `--cover-bg:${tk.canvas}`,
  ]
  if (roleSpec?.needsScrim) {
    const s = normalizeSafeInsets(roleSpec.safeInsets)
    const padX = 0.16
    const padY = 0.16
    const tPct = Math.max(0, ((s.top - padY) / CANVAS_IN.h) * 100).toFixed(2)
    const bPct = Math.max(0, ((s.bottom - padY) / CANVAS_IN.h) * 100).toFixed(2)
    const lPct = Math.max(0, ((s.left - padX) / CANVAS_IN.w) * 100).toFixed(2)
    const rPct = Math.max(0, ((s.right - padX) / CANVAS_IN.w) * 100).toFixed(2)
    vars.push(
      `--tm-scrim:${roleSpec.dark ? 'rgba(6,11,22,0.78)' : 'rgba(255,255,255,0.88)'}`,
      `--tm-scrim-t:${tPct}%`,
      `--tm-scrim-r:${rPct}%`,
      `--tm-scrim-b:${bPct}%`,
      `--tm-scrim-l:${lPct}%`,
    )
  }
  return vars.join(';')
}

/**
 * 计算全局 safeInsets 仿射映射变换。当企业模板边距与 dsh-ppt 默认边距无冲突时返回 `active: false`（零变换）。
 */
export function computeSafeZoneTransform(safeInsets) {
  const s = normalizeSafeInsets(safeInsets)
  const extraTop = Math.max(0, s.top - DEFAULT_MARGINS_IN.top)
  const extraBottom = Math.max(0, s.bottom - DEFAULT_MARGINS_IN.bottom)
  const extraLeft = Math.max(0, s.left - DEFAULT_MARGINS_IN.left)
  const extraRight = Math.max(0, s.right - DEFAULT_MARGINS_IN.right)

  if (extraTop < 1e-6 && extraBottom < 1e-6 && extraLeft < 1e-6 && extraRight < 1e-6) {
    return { active: false, scaleX: 1, scaleY: 1, minScale: 1, safeInsets: s }
  }

  const srcLeft = DEFAULT_MARGINS_IN.left
  const srcTop = DEFAULT_MARGINS_IN.top
  const srcW = CANVAS_IN.w - DEFAULT_MARGINS_IN.left - DEFAULT_MARGINS_IN.right
  const srcH = CANVAS_IN.h - DEFAULT_MARGINS_IN.top - DEFAULT_MARGINS_IN.bottom

  const dstLeft = s.left
  const dstTop = s.top
  const dstW = Math.max(6.0, CANVAS_IN.w - s.left - s.right)
  const dstH = Math.max(3.6, CANVAS_IN.h - s.top - s.bottom)

  const scaleX = dstW / srcW
  const scaleY = dstH / srcH
  return {
    active: true,
    srcLeft,
    srcTop,
    dstLeft,
    dstTop,
    scaleX,
    scaleY,
    minScale: Math.min(scaleX, scaleY),
    safeInsets: s,
  }
}

export function mapBoxToSafeZone(boxIn, safeInsets) {
  if (!boxIn) return boxIn
  const tr = computeSafeZoneTransform(safeInsets)
  const isFullBleed = boxIn.x <= 0.05 && boxIn.y <= 0.05 && boxIn.w >= CANVAS_IN.w - 0.1 && boxIn.h >= CANVAS_IN.h - 0.1
  if (isFullBleed) return boxIn

  const s = tr.safeInsets
  const minDim = 0.05
  const boundLeft = tr.active ? s.left : 0
  const boundTop = tr.active ? s.top : 0
  const boundRight = tr.active ? CANVAS_IN.w - s.right : CANVAS_IN.w
  const boundBottom = tr.active ? CANVAS_IN.h - s.bottom : CANVAS_IN.h

  const inX = Number.isFinite(boxIn.x) ? boxIn.x : boundLeft
  const inY = Number.isFinite(boxIn.y) ? boxIn.y : boundTop
  const inW = Number.isFinite(boxIn.w) && boxIn.w > 0 ? boxIn.w : minDim
  const inH = Number.isFinite(boxIn.h) && boxIn.h > 0 ? boxIn.h : minDim

  const rawX = tr.active ? tr.dstLeft + (inX - tr.srcLeft) * tr.scaleX : inX
  const rawY = tr.active ? tr.dstTop + (inY - tr.srcTop) * tr.scaleY : inY
  const rawW = tr.active ? Math.max(minDim, inW * tr.scaleX) : inW
  const rawH = tr.active ? Math.max(minDim, inH * tr.scaleY) : inH

  const x = Math.max(boundLeft, Math.min(boundRight - minDim, rawX))
  const y = Math.max(boundTop, Math.min(boundBottom - minDim, rawY))
  const w = Math.max(minDim, Math.min(boundRight - x, rawX + rawW - x))
  const h = Math.max(minDim, Math.min(boundBottom - y, rawY + rawH - y))

  const rx = Number(x.toFixed(4))
  const ry = Number(y.toFixed(4))
  const rw = Math.max(0.01, Math.floor(Math.min(w, boundRight - rx) * 10000) / 10000)
  const rh = Math.max(0.01, Math.floor(Math.min(h, boundBottom - ry) * 10000) / 10000)
  return { x: rx, y: ry, w: rw, h: rh }
}

/**
 * 将单页所有 DrawingML 形状（`<p:sp>` / `<p:cxnSp>` / `<p:graphicFrame>`）线性映射到企业模板的 `safeInsets` 安全区内，
 * 保持正圆/图标等比不畸变，并在压缩比 < 0.92 时微调字号避免文本框溢出。
 */
export function remapShapesXmlToSafeZone(shapesXml, safeInsets) {
  const tr = computeSafeZoneTransform(safeInsets)
  if (!tr.active || !shapesXml) return shapesXml

  const srcLeftEmu = tr.srcLeft * EMU_PER_IN
  const srcTopEmu = tr.srcTop * EMU_PER_IN
  const dstLeftEmu = tr.dstLeft * EMU_PER_IN
  const dstTopEmu = tr.dstTop * EMU_PER_IN

  const mapEmuX = (x) => Math.round(dstLeftEmu + (x - srcLeftEmu) * tr.scaleX)
  const mapEmuY = (y) => Math.round(dstTopEmu + (y - srcTopEmu) * tr.scaleY)

  const tags = ['p:sp', 'p:cxnSp', 'p:graphicFrame']
  const elements = []
  for (const tag of tags) {
    for (const el of findBalancedElements(shapesXml, tag)) {
      elements.push({ ...el, tag })
    }
  }
  elements.sort((a, b) => a.start - b.start)

  const fontScaleFactor = tr.minScale < 0.92 ? Math.max(0.84, tr.minScale) : 1

  let out = ''
  let cursor = 0
  for (const el of elements) {
    if (el.start < cursor) continue
    out += shapesXml.slice(cursor, el.start)
    let chunk = el.outerXml

    const xfrmTag = el.tag === 'p:graphicFrame' ? 'p:xfrm' : 'a:xfrm'
    const xfrm = findBalancedElements(chunk, xfrmTag)[0]
    if (xfrm) {
      const off = /<a:off\b([^>]*)\/?>/.exec(xfrm.innerXml)
      const ext = /<a:ext\b([^>]*)\/?>/.exec(xfrm.innerXml)
      if (off && ext) {
        const x = Number(getXmlAttr(off[1], 'x'))
        const y = Number(getXmlAttr(off[1], 'y'))
        const w = Number(getXmlAttr(ext[1], 'cx'))
        const h = Number(getXmlAttr(ext[1], 'cy'))
        const isFullBleed = x <= 50000 && y <= 50000 && w >= EMU_W - 100000 && h >= EMU_H - 100000
        if (!isFullBleed && [x, y, w, h].every(Number.isFinite)) {
          const isCircleOrSquare =
            (/<a:prstGeom\b[^>]*\bprst=["'](?:ellipse|oval)["']/.test(chunk) ||
              (w > 0 && h > 0 && Math.abs(w - h) / Math.max(w, h) < 0.05 && w < 2.2 * EMU_PER_IN))
          let nx
          let ny
          let nw
          let nh
          if (isCircleOrSquare) {
            const cx = mapEmuX(x + w / 2)
            const cy = mapEmuY(y + h / 2)
            nw = Math.max(0, Math.round(w * tr.minScale))
            nh = Math.max(0, Math.round(h * tr.minScale))
            nx = Math.round(cx - nw / 2)
            ny = Math.round(cy - nh / 2)
          } else {
            nx = mapEmuX(x)
            ny = mapEmuY(y)
            nw = Math.max(0, Math.round(w * tr.scaleX))
            nh = Math.max(0, Math.round(h * tr.scaleY))
          }
          let updatedXfrm = xfrm.outerXml
          updatedXfrm = updatedXfrm.replace(/<a:off\b[^>]*\/>/, `<a:off x="${Math.max(0, nx)}" y="${Math.max(0, ny)}"/>`)
          updatedXfrm = updatedXfrm.replace(/<a:ext\b[^>]*\/>/, `<a:ext cx="${nw}" cy="${nh}"/>`)
          chunk = chunk.slice(0, xfrm.start) + updatedXfrm + chunk.slice(xfrm.end)
        }
      }
    }

    // Scale <a:gridCol w="..."/> inside native tables proportionally
    if (el.tag === 'p:graphicFrame' && Math.abs(tr.scaleX - 1) > 0.01) {
      chunk = chunk.replace(/<a:gridCol\b([^>]*)\bw=["'](\d+)["']([^>]*)\/>/g, (_, a, wStr, b) =>
        `<a:gridCol${a}w="${Math.max(100000, Math.round(Number(wStr) * tr.scaleX))}"${b}/>`,
      )
    }

    // Gentle font scaling when corporate safe zone substantially narrows usable area
    if (fontScaleFactor < 0.999) {
      chunk = chunk.replace(/(<a:rPr\b[^>]*\bsz=["'])(\d+)(["'])/g, (_, pre, szStr, post) => {
        const cur = Number(szStr)
        const next = Math.max(950, Math.round((cur * fontScaleFactor) / 50) * 50)
        return pre + next + post
      })
    }

    out += chunk
    cursor = el.end
  }
  out += shapesXml.slice(cursor)
  return out
}

// ---------------------------------------------------------------------------
// HTML 同构母版层渲染器 & CSS
// ---------------------------------------------------------------------------

export function renderMasterLayerHtml(tmSlide, assets = {}, slideIndex = 0) {
  if (!tmSlide?.enabled || !tmSlide.roleSpec) return ''
  const role = tmSlide.roleSpec
  let inner = ''
  if (role.svgPreview) {
    // Scope SVG gradient IDs per slide so hidden (display:none) sibling slides never shadow active url(#...) paint servers in Chrome/Safari
    const prefix = `tm_s${Number.isInteger(slideIndex) ? slideIndex : 0}_`
    inner = hydrateMasterSvg(role.svgPreview, assets)
      .replace(/\bid="tm_(g\d+)"/g, `id="${prefix}$1"`)
      .replace(/url\(#tm_(g\d+)\)/g, `url(#${prefix}$1)`)
  } else if (role.bgAssetId && assets?.[role.bgAssetId]?.data) {
    inner = `<img class="corp-master-bg" src="${escapeHtml(assets[role.bgAssetId].data)}" alt=""/>`
  } else {
    inner = `<div class="corp-master-solid" style="background:${escapeHtml(role.bgColor || '#FFFFFF')}"></div>`
  }
  const scrim = role.needsScrim ? '<div class="corp-master-scrim" aria-hidden="true"></div>' : ''
  return `<div class="corp-master-layer" data-master-role="${escapeHtml(tmSlide.role)}" aria-hidden="true">${inner}${scrim}</div>`
}

export function safeInsetsHtmlPaddingStyle(safeInsets, isMediaSlide = false) {
  const tr = computeSafeZoneTransform(safeInsets)
  if (!tr.active) return ''
  const s = tr.safeInsets
  if (isMediaSlide) return ''
  // CSS % padding-top/bottom resolves against containing WIDTH (1.78x oversized on 16:9!).
  // Use vh for full-viewport slides and exact 1280x720 px for is-scaled-stage / overview modes.
  const topVh = (s.top / CANVAS_IN.h * 100).toFixed(2)
  const bottomVh = (s.bottom / CANVAS_IN.h * 100).toFixed(2)
  const leftPct = (s.left / CANVAS_IN.w * 100).toFixed(2)
  const rightPct = (s.right / CANVAS_IN.w * 100).toFixed(2)
  const topPx = (s.top / CANVAS_IN.h * 720).toFixed(1)
  const bottomPx = (s.bottom / CANVAS_IN.h * 720).toFixed(1)
  const leftPx = (s.left / CANVAS_IN.w * 1280).toFixed(1)
  const rightPx = (s.right / CANVAS_IN.w * 1280).toFixed(1)
  return `--tm-pad-t-vh:${topVh}vh;--tm-pad-r-pct:${rightPct}%;--tm-pad-b-vh:${bottomVh}vh;--tm-pad-l-pct:${leftPct}%;--tm-pad-t-px:${topPx}px;--tm-pad-r-px:${rightPx}px;--tm-pad-b-px:${bottomPx}px;--tm-pad-l-px:${leftPx}px`
}

export const TEMPLATE_MASTER_CSS = `
.slide.has-template-master{background:transparent !important;color:var(--fg)}
.slide.has-template-master::before{display:none !important}
.slide.has-template-master > .slide-inner{position:relative;z-index:2;color:var(--fg)}
.slide.has-template-master.has-tm-insets{padding:var(--tm-pad-t-vh) var(--tm-pad-r-pct) var(--tm-pad-b-vh) var(--tm-pad-l-pct)}
body.is-scaled-stage:not(.overview) .slide.has-template-master.has-tm-insets,
body.overview .slide.has-template-master.has-tm-insets{padding:var(--tm-pad-t-px) var(--tm-pad-r-px) var(--tm-pad-b-px) var(--tm-pad-l-px)}
.corp-master-layer{position:absolute;inset:0;z-index:0;pointer-events:none;overflow:hidden}
.corp-master-svg,.corp-master-bg,.corp-master-solid{width:100%;height:100%;display:block;object-fit:cover}
.corp-master-scrim{position:absolute;top:var(--tm-scrim-t,8%);right:var(--tm-scrim-r,4%);bottom:var(--tm-scrim-b,8%);left:var(--tm-scrim-l,4%);border-radius:14px;background:var(--tm-scrim,rgba(255,255,255,.84));pointer-events:none}
.slide.has-template-master.tm-yield-chrome .cover-shell.is-inverted,
.slide.has-template-master.tm-yield-chrome .closing-shell.is-inverted{background:transparent !important;color:var(--fg)}
.slide.has-template-master.tm-yield-chrome .cover-shell::before,
.slide.has-template-master.tm-yield-chrome .cover-shell::after,
.slide.has-template-master.tm-yield-chrome .poster-cover-glow,
.slide.has-template-master.tm-yield-chrome .poster-cover-grid,
.slide.has-template-master.tm-yield-chrome .poster-cover-arch-panel,
.slide.has-template-master.tm-yield-chrome .cover-pattern-svg{display:none !important}
.slide.has-template-master.tm-yield-chrome[data-chrome="academic-minimal"] .beamer-header-band,
.slide.has-template-master.tm-yield-chrome[data-chrome="academic-minimal"] .media-beamer-band{position:static !important;background:transparent !important;border-bottom:1px solid var(--hairline) !important;padding:0 0 10px 0 !important}
.slide.has-template-master.tm-yield-chrome[data-chrome="academic-minimal"] .beamer-status-bar,
.slide.has-template-master.tm-yield-chrome[data-chrome="academic-minimal"] .media-beamer-status{background:transparent !important;border-top-color:var(--hairline) !important}
.slide.has-template-master.tm-yield-chrome[data-chrome="academic-minimal"]:not(.has-tm-insets):not(.slide--cover):not(.slide--closing):not(.slide--section){padding-top:clamp(30px,4.6vw,68px);padding-bottom:clamp(30px,4.6vw,68px)}
.slide.has-template-master.tm-yield-chrome .slide-takeaway{backdrop-filter:blur(4px)}
`

// ---------------------------------------------------------------------------
// PPTX 装配支持：Plan B 原生母版包 + Plan A Overlay 去重底图与矢量图形
// ---------------------------------------------------------------------------

function dataUriToBuffer(dataUri) {
  if (typeof dataUri !== 'string') return null
  const idx = dataUri.indexOf(',')
  if (idx < 0) return null
  return Buffer.from(dataUri.slice(idx + 1), 'base64')
}

/**
 * 为 `deck-core.mjs` 的 `buildPptx()` 构造 Plan B 原生母版 ZIP 部件表、ContentTypes 扩展及角色布局路由。
 */
export function buildNativeMasterPptxSupport(templateMaster, assets = {}) {
  const np = templateMaster?.nativePackage
  if (!templateMaster?.enabled || templateMaster.mode !== 'native-master' || !np?.masters?.length || !np?.layouts?.length) {
    return null
  }

  const extraEntries = []
  const mediaExts = new Set()
  const masterOverrides = []
  const layoutOverrides = []
  const themeOverrides = []

  // Media parts (deduplicated once in ppt/media/corp_m_*)
  for (const m of np.media || []) {
    let bytes = null
    if (m.assetId && assets?.[m.assetId]?.data) {
      bytes = dataUriToBuffer(assets[m.assetId].data)
    } else if (m.dataBase64) {
      bytes = Buffer.from(m.dataBase64, 'base64')
    }
    if (!bytes) continue
    extraEntries.push({ name: `ppt/media/${m.targetName}`, data: bytes })
    const ext = String(m.ext || extname(m.targetName).slice(1)).toLowerCase()
    if (ext) mediaExts.add(ext)
  }

  // Themes
  for (const t of np.themes || []) {
    extraEntries.push({ name: `ppt/theme/theme${t.index}.xml`, data: t.xml })
    if (t.relsXml) extraEntries.push({ name: `ppt/theme/_rels/theme${t.index}.xml.rels`, data: t.relsXml })
    themeOverrides.push(`<Override PartName="/ppt/theme/theme${t.index}.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`)
  }

  // Masters
  const masterList = np.masters.map((m) => {
    extraEntries.push({ name: `ppt/slideMasters/slideMaster${m.index}.xml`, data: m.xml })
    extraEntries.push({ name: `ppt/slideMasters/_rels/slideMaster${m.index}.xml.rels`, data: m.relsXml })
    masterOverrides.push(`<Override PartName="/ppt/slideMasters/slideMaster${m.index}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>`)
    return { index: m.index }
  })

  // Layouts
  for (const l of np.layouts) {
    extraEntries.push({ name: `ppt/slideLayouts/slideLayout${l.index}.xml`, data: l.xml })
    extraEntries.push({ name: `ppt/slideLayouts/_rels/slideLayout${l.index}.xml.rels`, data: l.relsXml })
    layoutOverrides.push(`<Override PartName="/ppt/slideLayouts/slideLayout${l.index}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>`)
  }

  const defaultExtXml = [...mediaExts]
    .filter((ext) => MEDIA_MIME_BY_EXT[ext])
    .map((ext) => `<Default Extension="${ext}" ContentType="${MEDIA_MIME_BY_EXT[ext]}"/>`)
    .join('')

  const layoutIndexForSlide = (slide) => {
    const role = mapSlideLayoutToMasterRole(slide?.layout)
    return np.roleLayoutIndex?.[role] || np.layouts[0].index
  }

  return {
    extraEntries,
    masterList,
    defaultExtXml,
    overridesXml: masterOverrides.join('') + layoutOverrides.join('') + themeOverrides.join(''),
    layoutIndexForSlide,
  }
}

/**
 * 为 `deck-core.mjs` 的 `buildPptx()` 构造 Plan A (`overlay`) 共享去重底图与矢量母版图形支持。
 */
export function buildOverlayMasterPptxSupport(templateMaster, assets = {}) {
  if (!templateMaster?.enabled || templateMaster.mode !== 'overlay') return null
  const mediaEntries = []
  const mediaExts = new Set()
  const targetByAssetId = new Map()
  let seq = 0

  const ensureAssetMedia = (assetId) => {
    if (!assetId) return null
    if (targetByAssetId.has(assetId)) return targetByAssetId.get(assetId)
    const asset = assets?.[assetId]
    if (!asset?.data) return null
    const bytes = dataUriToBuffer(asset.data)
    if (!bytes) return null
    const ext = asset.mime === 'image/jpeg' ? 'jpg' : asset.mime === 'image/webp' ? 'webp' : 'png'
    seq += 1
    const targetName = `corp_ov_${seq}.${ext}`
    mediaEntries.push({ name: `ppt/media/${targetName}`, data: bytes })
    mediaExts.add(ext)
    targetByAssetId.set(assetId, targetName)
    return targetName
  }

  for (const role of TEMPLATE_MASTER_ROLES) {
    const r = templateMaster.roles?.[role]
    if (!r) continue
    if (r.bgAssetId) ensureAssetMedia(r.bgAssetId)
    for (const sh of r.overlayShapes || []) {
      if (sh?.kind === 'image' && sh.assetId) ensureAssetMedia(sh.assetId)
    }
  }

  const defaultExtXml = [...mediaExts]
    .filter((ext) => MEDIA_MIME_BY_EXT[ext])
    .map((ext) => `<Default Extension="${ext}" ContentType="${MEDIA_MIME_BY_EXT[ext]}"/>`)
    .join('')

  const compileSlideOverlay = (slide, slideIndex) => {
    const role = mapSlideLayoutToMasterRole(slide?.layout)
    const r = templateMaster.roles?.[role] || templateMaster.roles?.content
    if (!r) return { bgXml: '', backShapesXml: '', extraRels: [] }

    const extraRels = []
    let rIdCounter = 10
    const allocRel = (targetName) => {
      const id = `rId${rIdCounter++}`
      extraRels.push(`<Relationship Id="${id}" Type="${SAFE_REL_TYPES.IMAGE}" Target="../media/${targetName}"/>`)
      return id
    }

    const renderGradFillXml = (grad, fallbackColor) => {
      const ang = Math.round(((Number(grad.angle) || 0) % 360 + 360) % 360 * 60000)
      const gsXml = grad.stops
        .map((st) => {
          const rawPos = Number(st.pos)
          const normPos = Number.isFinite(rawPos) ? Math.max(0, Math.min(1, rawPos > 1 && rawPos <= 100 ? rawPos / 100 : rawPos)) : 0
          const pos = Math.round(normPos * 100000)
          const hex6 = escapeXml(normalizeHex(st.color, fallbackColor || '#FFFFFF').slice(1))
          const alphaTag = st.alpha !== undefined && st.alpha < 0.999 ? `<a:alpha val="${Math.round(st.alpha * 100000)}"/>` : ''
          return `<a:gs pos="${pos}"><a:srgbClr val="${hex6}">${alphaTag}</a:srgbClr></a:gs>`
        })
        .join('')
      return `<a:gradFill><a:gsLst>${gsXml}</a:gsLst><a:lin ang="${ang}" scaled="1"/></a:gradFill>`
    }

    let bgXml = ''
    const bgTarget = r.bgAssetId ? targetByAssetId.get(r.bgAssetId) : null
    if (bgTarget) {
      const bgRId = allocRel(bgTarget)
      bgXml = `<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${bgRId}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`
    } else if (r.bgGradient && Array.isArray(r.bgGradient.stops) && r.bgGradient.stops.length >= 2) {
      bgXml = `<p:bg><p:bgPr>${renderGradFillXml(r.bgGradient, r.bgColor)}<a:effectLst/></p:bgPr></p:bg>`
    } else {
      const hex6 = normalizeHex(r.bgColor, '#FFFFFF').slice(1)
      bgXml = `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex6}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`
    }

    const backShapes = []
    let spId = (slideIndex + 1) * 1000 + 500
    for (const sh of r.overlayShapes || []) {
      const b = sh.box
      if (!b) continue
      const rotAttr = Number.isFinite(sh.rot) && Math.abs(sh.rot) > 0.2
        ? ` rot="${Math.round(((sh.rot % 360) + 360) % 360 * 60000)}"`
        : ''
      if (sh.kind === 'image' && sh.assetId) {
        const tgt = targetByAssetId.get(sh.assetId)
        if (!tgt) continue
        const rId = allocRel(tgt)
        backShapes.push(
          `<p:pic><p:nvPicPr><p:cNvPr id="${spId++}" name="${escapeXml(sh.name || 'Corporate Master Graphic')}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
          `<p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
          `<p:spPr><a:xfrm${rotAttr}><a:off x="${Math.round(b.x)}" y="${Math.round(b.y)}"/><a:ext cx="${Math.max(1, Math.round(b.w))}" cy="${Math.max(1, Math.round(b.h))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
        )
      } else if (sh.kind === 'line' && sh.stroke) {
        const wEmu = Math.max(6350, Math.round((sh.stroke.widthPx || 1) * 9525))
        const flipH = sh.flipH ? ' flipH="1"' : ''
        const flipV = sh.flipV ? ' flipV="1"' : ''
        backShapes.push(
          `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${spId++}" name="Corporate Master Line"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
          `<p:spPr><a:xfrm${flipH}${flipV}><a:off x="${Math.round(b.x)}" y="${Math.round(b.y)}"/><a:ext cx="${Math.max(0, Math.round(b.w))}" cy="${Math.max(0, Math.round(b.h))}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
          `<a:ln w="${wEmu}"><a:solidFill><a:srgbClr val="${escapeXml(normalizeHex(sh.stroke.color, '#94A3B8').slice(1))}"/></a:solidFill></a:ln></p:spPr></p:cxnSp>`,
        )
      } else if (sh.kind === 'shape') {
        const prst = ['rect', 'roundRect', 'ellipse', 'triangle', 'rtTriangle'].includes(sh.preset) ? sh.preset : 'rect'
        const fillXml = (sh.fillGradient && Array.isArray(sh.fillGradient.stops) && sh.fillGradient.stops.length >= 2)
          ? renderGradFillXml(sh.fillGradient, r.bgColor)
          : sh.fill?.color
            ? `<a:solidFill><a:srgbClr val="${escapeXml(normalizeHex(sh.fill.color, '#FFFFFF').slice(1))}">` +
              (sh.fill.alpha !== undefined && sh.fill.alpha < 0.999 ? `<a:alpha val="${Math.round(sh.fill.alpha * 100000)}"/>` : '') +
              `</a:srgbClr></a:solidFill>`
            : '<a:noFill/>'
        const lnXml = sh.stroke?.color
          ? `<a:ln w="${Math.max(6350, Math.round((sh.stroke.widthPx || 1) * 9525))}"><a:solidFill><a:srgbClr val="${escapeXml(normalizeHex(sh.stroke.color, '#CBD5E1').slice(1))}"/></a:solidFill></a:ln>`
          : '<a:ln><a:noFill/></a:ln>'
        const boldAttr = sh.textBold ? ' b="1"' : ''
        const lInsAttr = Number.isFinite(sh.lInsEmu) && sh.lInsEmu > 0 ? ` lIns="${Math.round(sh.lInsEmu)}"` : ''
        const rInsAttr = Number.isFinite(sh.rInsEmu) && sh.rInsEmu > 0 ? ` rIns="${Math.round(sh.rInsEmu)}"` : ''
        const paraXml = sh.text
          ? `<a:p><a:pPr algn="${['l', 'ctr', 'r'].includes(sh.textAlign) ? sh.textAlign : 'l'}"/><a:r><a:rPr lang="zh-CN" sz="${Math.round((sh.textSizePt || 10) * 100)}"${boldAttr} dirty="0"><a:solidFill><a:srgbClr val="${escapeXml(normalizeHex(sh.textColor, r.dark ? '#E2E8F0' : '#475569').slice(1))}"/></a:solidFill></a:rPr><a:t>${escapeXml(sh.text)}</a:t></a:r></a:p>`
          : '<a:p/>'
        backShapes.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${spId++}" name="Corporate Master Shape"/><p:cNvSpPr${sh.text && !sh.fill && !sh.fillGradient ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr>` +
          `<p:spPr><a:xfrm${rotAttr}><a:off x="${Math.round(b.x)}" y="${Math.round(b.y)}"/><a:ext cx="${Math.max(1, Math.round(b.w))}" cy="${Math.max(1, Math.round(b.h))}"/></a:xfrm><a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>${fillXml}${lnXml}</p:spPr>` +
          `<p:txBody><a:bodyPr anchor="ctr"${lInsAttr}${rInsAttr}/><a:lstStyle/>${paraXml}</p:txBody></p:sp>`,
        )
      }
    }

    return {
      bgXml,
      backShapesXml: backShapes.join(''),
      extraRels,
    }
  }

  return {
    extraEntries: mediaEntries,
    defaultExtXml,
    compileSlideOverlay,
  }
}

/**
 * 为高方差忙乱照片底图（`needsScrim: true`）在安全区内生成一层柔和的半透明护眼阅读衬底（PPTX 与 HTML 双端同构）。
 */
export function buildPptxScrimShapeXml(safeInsets, isDark, shapeId = 980) {
  const s = normalizeSafeInsets(safeInsets)
  const padX = 0.16
  const padY = 0.16
  const x = Math.max(0, Math.round((s.left - padX) * EMU_PER_IN))
  const y = Math.max(0, Math.round((s.top - padY) * EMU_PER_IN))
  const w = Math.max(EMU_PER_IN * 4, Math.min(EMU_W - x, Math.round((CANVAS_IN.w - s.left - s.right + padX * 2) * EMU_PER_IN)))
  const h = Math.max(EMU_PER_IN * 2.5, Math.min(EMU_H - y, Math.round((CANVAS_IN.h - s.top - s.bottom + padY * 2) * EMU_PER_IN)))
  const fillHex = isDark ? '060B16' : 'FFFFFF'
  const alphaVal = isDark ? 82000 : 88000
  const borderHex = isDark ? 'FFFFFF' : '0F172A'
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId}" name="Corporate Master Reading Scrim"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>` +
    `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 2800"/></a:avLst></a:prstGeom>` +
    `<a:solidFill><a:srgbClr val="${fillHex}"><a:alpha val="${alphaVal}"/></a:srgbClr></a:solidFill>` +
    `<a:ln w="9525"><a:solidFill><a:srgbClr val="${borderHex}"><a:alpha val="12000"/></a:srgbClr></a:solidFill></a:ln></p:spPr>` +
    `<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`
  )
}

// ---------------------------------------------------------------------------
// 严格 OOXML 预检校验器（覆盖所有 theme/master/layout/.rels 良构性、命名空间、关系完整性与 spPr 序列）
// ---------------------------------------------------------------------------

function assertStrictWellFormedXml(xml, label, expectedRoot = '') {
  if (typeof xml !== 'string' || !xml.trim()) {
    throw new Error(`${label} 为空`)
  }
  const len = xml.length
  const stack = []
  const nsStack = [new Set(['xml', 'xmlns'])]
  let rootName = ''
  let rootClosed = false
  let i = 0

  const hasPrefix = (prefix) => {
    for (let k = nsStack.length - 1; k >= 0; k -= 1) {
      if (nsStack[k].has(prefix)) return true
    }
    return false
  }

  while (i < len) {
    const lt = xml.indexOf('<', i)
    if (lt < 0) {
      if (stack.length === 0 && !rootClosed) throw new Error(`${label} 缺少 XML 根元素`)
      const trailing = xml.slice(i).trim()
      if (stack.length === 0 && trailing) throw new Error(`${label} 根元素后存在非法文本`)
      break
    }
    const between = xml.slice(i, lt)
    if (stack.length === 0 && between.trim()) {
      throw new Error(`${label} 根元素外存在非法文本`)
    }
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      if (end < 0) throw new Error(`${label} 注释未闭合`)
      i = end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      if (end < 0) throw new Error(`${label} CDATA 未闭合`)
      i = end + 3
      continue
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2)
      if (end < 0) throw new Error(`${label} 处理指令未闭合`)
      i = end + 2
      continue
    }
    if (/^<!(?:DOCTYPE|ENTITY)\b/i.test(xml.slice(lt, lt + 16))) {
      throw new Error(`${label} 禁止包含 DOCTYPE/ENTITY 声明（安全拦截 XXE/DTD 向量）`)
    }

    const gt = findTagClose(xml, lt + 1)
    if (gt < 0) throw new Error(`${label} 标签未闭合`)
    const token = xml.slice(lt + 1, gt)
    if (!token || token.includes('<')) throw new Error(`${label} 含有畸形标签语法`)

    if (token[0] === '/') {
      const closeName = token.slice(1).trim()
      if (stack.length === 0 || stack[stack.length - 1] !== closeName) {
        throw new Error(`${label} 闭合标签不匹配：</${closeName}>`)
      }
      stack.pop()
      nsStack.pop()
      if (stack.length === 0) rootClosed = true
      i = gt + 1
      continue
    }

    if (rootClosed) throw new Error(`${label} 存在多个根元素`)
    const selfClosing = /\/\s*$/.test(token)
    const body = selfClosing ? token.replace(/\/\s*$/, '').trim() : token.trim()
    const nameMatch = /^([a-zA-Z_][\w.-]*(?::[a-zA-Z_][\w.-]*)?)(?:\s+([\s\S]*))?$/.exec(body)
    if (!nameMatch) throw new Error(`${label} 元素名非法：<${body.slice(0, 32)}>`)
    const tagName = nameMatch[1]
    const rawAttrs = nameMatch[2] || ''
    if (!rootName) rootName = tagName

    // Parse attributes quote-safely so quoted values containing ":" or "=" never confuse prefix checks
    const localNs = new Set()
    const prefixedAttrNames = []
    const attrRe = /([a-zA-Z_][\w.-]*(?::[a-zA-Z_][\w.-]*)?)\s*=\s*(?:"[^"]*"|'[^']*')/g
    for (const am of rawAttrs.matchAll(attrRe)) {
      const aName = am[1]
      if (aName.startsWith('xmlns:')) {
        localNs.add(aName.slice(6))
      } else if (aName.includes(':')) {
        prefixedAttrNames.push(aName)
      }
    }
    nsStack.push(localNs)

    const colonIdx = tagName.indexOf(':')
    if (colonIdx > 0) {
      const prefix = tagName.slice(0, colonIdx)
      if (!hasPrefix(prefix)) {
        throw new Error(`${label} 使用了未声明的 XML 命名空间前缀：${prefix}（标签 <${tagName}>）`)
      }
    }
    for (const aName of prefixedAttrNames) {
      const attrPrefix = aName.slice(0, aName.indexOf(':'))
      if (!hasPrefix(attrPrefix)) {
        throw new Error(`${label} 使用了未声明的属性命名空间前缀：${aName}`)
      }
    }

    if (selfClosing) {
      nsStack.pop()
      if (stack.length === 0) rootClosed = true
    } else {
      stack.push(tagName)
    }
    i = gt + 1
  }

  if (stack.length > 0 || !rootClosed) {
    throw new Error(`${label} 标签未完全闭合（残留：${stack[stack.length - 1] || 'root'}）`)
  }
  if (expectedRoot && rootName !== expectedRoot) {
    throw new Error(`${label} 根元素期望 <${expectedRoot}>，实际为 <${rootName}>`)
  }
}

function assertValidSpPrChildOrder(xml, label) {
  const rankOf = (tag) => {
    if (tag === 'a:xfrm') return 1
    if (tag === 'a:prstGeom' || tag === 'a:custGeom') return 2
    if (['a:noFill', 'a:solidFill', 'a:gradFill', 'a:blipFill', 'a:pattFill', 'a:grpFill'].includes(tag)) return 3
    if (tag === 'a:ln') return 4
    if (tag === 'a:effectLst' || tag === 'a:effectDag') return 5
    if (tag === 'a:scene3d') return 6
    if (tag === 'a:sp3d') return 7
    if (tag === 'a:extLst') return 8
    return 0
  }
  for (const spPr of findBalancedElements(xml, 'p:spPr')) {
    if (spPr.selfClosing || !spPr.innerXml) continue
    let maxRank = 0
    let cur = 0
    const inner = spPr.innerXml
    while (cur < inner.length) {
      const lt = inner.indexOf('<', cur)
      if (lt < 0) break
      if (inner.startsWith('<!--', lt)) {
        const end = inner.indexOf('-->', lt + 4)
        cur = end < 0 ? inner.length : end + 3
        continue
      }
      const m = /^<([a-zA-Z_][\w.-]*:[a-zA-Z_][\w.-]*)/.exec(inner.slice(lt))
      if (!m) { cur = lt + 1; continue }
      const childTag = m[1]
      const el = findBalancedElements(inner.slice(lt), childTag)[0]
      const rank = rankOf(childTag)
      if (rank > 0) {
        if (rank < maxRank) {
          throw new Error(`${label} 的 <p:spPr> 子元素顺序违反 OOXML xsd:sequence（<${childTag}> 出现过晚）`)
        }
        maxRank = rank
      }
      cur = el ? lt + el.end : lt + 1
    }
  }
}

/**
 * 在导出 Plan B 原生母版 PPTX 前执行严格 OOXML 完整性校验：
 * 覆盖全部 slideMaster / slideLayout / theme（含多母版 theme2+）及其 .rels 的 XML 良构性、
 * 命名空间声明、零悬空 rId/目标部件检查与 <p:spPr> 子元素顺序检查。
 * 若校验抛出异常，`exportPptx` 将自动无感回退至 Plan A (`overlay`)。
 */
export function validateNativePackageXml(nativePackage) {
  if (!nativePackage || typeof nativePackage !== 'object') {
    throw new Error('原生母版包为空')
  }
  const { masters = [], layouts = [], themes = [], media = [] } = nativePackage
  if (!masters.length || !layouts.length || !themes.length) {
    throw new Error('原生母版包缺少 master/layout/theme 部件')
  }

  const availableParts = new Set()
  for (const m of masters) availableParts.add(`/ppt/slideMasters/slideMaster${m.index}.xml`)
  for (const l of layouts) availableParts.add(`/ppt/slideLayouts/slideLayout${l.index}.xml`)
  for (const t of themes) availableParts.add(`/ppt/theme/theme${t.index}.xml`)
  for (const f of media) availableParts.add(`/ppt/media/${f.targetName}`)

  const checkPartAndRels = (partPath, xml, relsXml, expectedRoot, checkDanglingRIds) => {
    assertStrictWellFormedXml(xml, partPath, expectedRoot)
    const relIds = new Set()
    if (relsXml) {
      assertStrictWellFormedXml(relsXml, relsPathForPart(partPath), 'Relationships')
      for (const rel of parseRelationshipsXml(relsXml)) {
        if (rel.targetMode && rel.targetMode.toLowerCase() === 'external') {
          throw new Error(`${partPath} 的关系包含未清洗的外部目标：${rel.id}`)
        }
        const resolved = resolvePartRelativePath(partPath, rel.target)
        if (!resolved || !availableParts.has(resolved)) {
          throw new Error(`${partPath} 的关系 ${rel.id} 指向缺失部件：${rel.target}`)
        }
        relIds.add(rel.id)
      }
    }
    if (checkDanglingRIds) {
      const xmlNoText = stripXmlRanges(xml, findBalancedElements(xml, 'a:t'))
      for (const m of xmlNoText.matchAll(/\br:(?:id|embed|link)=["']([^"']+)["']/g)) {
        if (m[1] && !relIds.has(m[1])) {
          throw new Error(`${partPath} 存在悬空关系引用：${m[1]}`)
        }
      }
      assertValidSpPrChildOrder(xml, partPath)
    }
  }

  for (const t of themes) {
    checkPartAndRels(`/ppt/theme/theme${t.index}.xml`, t.xml, t.relsXml || '', 'a:theme', false)
  }
  for (const m of masters) {
    checkPartAndRels(`/ppt/slideMasters/slideMaster${m.index}.xml`, m.xml, m.relsXml, 'p:sldMaster', true)
  }
  for (const l of layouts) {
    checkPartAndRels(`/ppt/slideLayouts/slideLayout${l.index}.xml`, l.xml, l.relsXml, 'p:sldLayout', true)
  }
}
