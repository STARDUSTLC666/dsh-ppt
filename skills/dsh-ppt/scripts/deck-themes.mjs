/**
 * deck-themes.mjs —— dsh-ppt 24 套大师视觉主题、语义设计 Token、6 套母版骨架、
 * WCAG 对比度求解器、外源 PPTX 主题净化器与跨平台零缺字字体映射系统（零外部依赖）。
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve as resolvePath, join as joinPath } from 'node:path'
import { srgbToLinear, rgbToHsl01, hslToRgb01 } from './deck-utils.mjs'

// ---------------------------------------------------------------------------
// 色彩空间、WCAG 对比度与确定性净化数学工具
// ---------------------------------------------------------------------------

const WCAG_MID_LUM = 0.1791287847 // sqrt(1.05 * 0.05) - 0.05
const clampByte = (v) => { const n = Number(v); return Number.isNaN(n) ? 0 : Math.max(0, Math.min(255, Math.round(n))) }
const clampUnit = (v, fb = 0) => { const n = Number(v); return Number.isNaN(n) ? fb : Math.max(0, Math.min(1, n)) }

export function normalizeHex(input, fallback = '#000000') {
  const raw = String(input ?? '').trim().replace(/^#/, '')
  if (/^[\da-fA-F]{3}$/.test(raw)) return '#' + (raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]).toUpperCase()
  if (/^[\da-fA-F]{6}$/.test(raw)) return '#' + raw.toUpperCase()
  if (/^[\da-fA-F]{8}$/.test(raw)) return '#' + raw.slice(0, 6).toUpperCase()
  return String(fallback ?? '#000000').toUpperCase()
}

export function hexToRgb(hex) {
  const num = Number.parseInt(normalizeHex(hex).slice(1), 16)
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 }
}

export function rgbToHex(r, g, b) {
  return '#' + [clampByte(r), clampByte(g), clampByte(b)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()
}

export function hexToRgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex)
  return `rgba(${r},${g},${b},${alpha})`
}

export function rgbToHsl(r, g, b) {
  const [h, s, l] = rgbToHsl01(clampByte(r) / 255, clampByte(g) / 255, clampByte(b) / 255)
  return { h: h * 360, s, l }
}

export function hslToRgb(h, s, l) {
  const hNum = Number(h)
  const hn = Number.isFinite(hNum) ? (((hNum % 360) + 360) % 360) / 360 : 0
  const [r, g, b] = hslToRgb01(hn, clampUnit(s, 0), clampUnit(l, 0))
  return { r: clampByte(r * 255), g: clampByte(g * 255), b: clampByte(b * 255) }
}

export function hexToHsl(hex) { const { r, g, b } = hexToRgb(hex); return rgbToHsl(r, g, b) }
export function hslToHex(h, s, l) { const { r, g, b } = hslToRgb(h, s, l); return rgbToHex(r, g, b) }

export function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex)
  return 0.2126 * srgbToLinear(r / 255) + 0.7152 * srgbToLinear(g / 255) + 0.0722 * srgbToLinear(b / 255)
}

export function contrastRatio(hexA, hexB) {
  const la = relativeLuminance(hexA), lb = relativeLuminance(hexB)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

export function bestContrastInk(bgHex, lightInk = '#FFFFFF', darkInk = '#0F172A') {
  const bg = normalizeHex(bgHex, '#FFFFFF')
  const crL = contrastRatio(bg, lightInk), crD = contrastRatio(bg, darkInk)
  const best = crL >= crD ? lightInk : darkInk, bestCr = Math.max(crL, crD)
  if (bestCr >= 4.5) return best
  const crW = contrastRatio(bg, '#FFFFFF'), crB = contrastRatio(bg, '#000000')
  const fallback = crW >= crB ? '#FFFFFF' : '#000000'
  return Math.max(crW, crB) > bestCr ? fallback : best
}

export function mixHex(hexA, hexB, weightB = 0.5) {
  const t = clampUnit(weightB, 0.5), a = hexToRgb(hexA), b = hexToRgb(hexB)
  return rgbToHex(a.r * (1 - t) + b.r * t, a.g * (1 - t) + b.g * t, a.b * (1 - t) + b.b * t)
}

const adjustLightness = (hex, deltaL) => { const { h, s, l } = hexToHsl(hex); return hslToHex(h, s, clampUnit(l + deltaL, l)) }
const clampHslColor = (hex, { minL = 0, maxL = 1, maxS = 1 } = {}) => { const { h, s, l } = hexToHsl(hex); return hslToHex(h, Math.min(s, maxS), Math.max(minL, Math.min(maxL, l))) }

/** 16 步二分法对比度求解器：钳制过饱和荧光色并沿更高对比方向求解 WCAG 目标对比度。 */
export function ensureContrast(hex, bgHex, minCR = 4.5, maxSaturation = 0.82) {
  const bg = normalizeHex(bgHex, '#FFFFFF'), start = normalizeHex(hex, '#0057B8')
  const hsl = hexToHsl(start)
  const cappedS = Math.min(hsl.s, clampUnit(maxSaturation, 0.82))
  const cappedHex = hslToHex(hsl.h, cappedS, hsl.l)
  if (contrastRatio(cappedHex, bg) >= minCR) return cappedHex
  const goDarker = relativeLuminance(bg) >= WCAG_MID_LUM
  const extreme = goDarker ? '#000000' : '#FFFFFF'
  if (contrastRatio(extreme, bg) < minCR) return extreme
  let low = goDarker ? 0 : hsl.l, high = goDarker ? hsl.l : 1, best = extreme
  for (let step = 0; step < 16; step += 1) {
    const mid = (low + high) / 2, candidate = hslToHex(hsl.h, cappedS, mid)
    if (contrastRatio(candidate, bg) >= minCR) { best = candidate; if (goDarker) low = mid; else high = mid }
    else if (goDarker) high = mid; else low = mid
  }
  return best
}

const colorDistance = (hexA, hexB) => { const a = hexToRgb(hexA), b = hexToRgb(hexB); return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b) }
const hueDelta = (hexA, hexB) => { const d = Math.abs(hexToHsl(hexA).h - hexToHsl(hexB).h) % 360; return d > 180 ? 360 - d : d }

// ---------------------------------------------------------------------------
// 跨平台安全字体栈、CSS/HTML 注入净化与零缺字 PPTX 字体解析
// ---------------------------------------------------------------------------

const SANS_STACK = '"Inter", "Segoe UI", "Helvetica Neue", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
const GEOMETRIC_SANS_STACK = '"Avenir Next", "Segoe UI", "Helvetica Neue", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
const DISPLAY_SANS_STACK = '"Segoe UI", "Helvetica Neue", "Arial Black", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
const SERIF_HEADING_STACK = 'Georgia, "Times New Roman", "Songti SC", "Noto Serif CJK SC", "Microsoft YaHei", serif'

const BITMAP_SERIF_FONT_RE = /^(?:SimSun|NSimSun|宋体|新宋体|FangSong|仿宋)$/i
const NOVELTY_FONT_RE = /^(?:Impact|Comic Sans MS|Papyrus)$/i
const INJECT_FONT_RE = /[<>{};\r\n]/

function sanitizeFontToken(raw) {
  const trimmed = String(raw ?? '').trim().replace(/^["']+|["']+$/g, '').trim()
  if (!trimmed || INJECT_FONT_RE.test(trimmed) || /^\+mn-|^\+mj-/i.test(trimmed)) return ''
  const clean = trimmed.replace(/[<>;"'\r\n{}()\\`]/g, '').replace(/\s+/g, ' ').trim()
  if (!clean || clean.length > 80 || /\b(?:javascript|expression|url)\b/i.test(clean)) return ''
  return clean
}

function splitFontNames(value) {
  return String(value ?? '').split(',').map((n) => n.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
}

export function pptxFontName(value, platform = process.platform) {
  const names = splitFontNames(value)
  if (names.length === 1 && !['serif', 'sans-serif', 'system-ui', 'monospace'].includes(names[0].toLowerCase())) {
    const s = names[0]
    if (BITMAP_SERIF_FONT_RE.test(s)) return platform === 'win32' ? 'Microsoft YaHei' : platform === 'darwin' ? 'Songti SC' : 'Noto Serif CJK SC'
    if (NOVELTY_FONT_RE.test(s) || /^(?:微软雅黑|黑体)$/i.test(s)) return platform === 'win32' ? 'Microsoft YaHei' : platform === 'darwin' ? 'PingFang SC' : 'Noto Sans CJK SC'
    if (platform === 'win32' && /^(?:Songti SC|PingFang SC|Heiti SC|Kaiti SC)$/i.test(s)) return 'Microsoft YaHei'
    if (platform === 'linux' && /^(Microsoft YaHei|PingFang SC|Songti SC|Segoe UI|Helvetica Neue|Avenir Next)$/i.test(s)) return /Songti|Serif/i.test(s) ? 'Liberation Serif' : 'Liberation Sans'
    return s
  }
  const available = platform === 'win32'
    ? ['Segoe UI', 'Georgia', 'Arial', 'Arial Black', 'Calibri', 'Times New Roman', 'Microsoft YaHei']
    : platform === 'darwin'
      ? ['Helvetica Neue', 'Avenir Next', 'Georgia', 'Arial', 'Times New Roman', 'PingFang SC', 'Songti SC']
      : ['Liberation Sans', 'Liberation Serif', 'Noto Sans', 'Noto Sans CJK SC', 'Noto Serif CJK SC']
  const hit = names.find((n) => available.includes(n))
  if (hit) return hit
  if (names.some((n) => /serif|Georgia|Times/i.test(n) && !/sans-serif/i.test(n))) return platform === 'linux' ? 'Liberation Serif' : 'Georgia'
  return platform === 'win32' ? 'Segoe UI' : platform === 'darwin' ? 'Helvetica Neue' : 'Liberation Sans'
}

export function pptxEastAsianFont(value, platform = process.platform) {
  const names = splitFontNames(value)
  if (names.length === 1) {
    const s = names[0]
    if (BITMAP_SERIF_FONT_RE.test(s)) return platform === 'win32' ? 'Microsoft YaHei' : platform === 'darwin' ? 'Songti SC' : 'Noto Serif CJK SC'
    if (NOVELTY_FONT_RE.test(s) || /^(?:微软雅黑|黑体)$/i.test(s)) return platform === 'win32' ? 'Microsoft YaHei' : platform === 'darwin' ? 'PingFang SC' : 'Noto Sans CJK SC'
    if (platform === 'win32' && /^(Microsoft YaHei|SimHei|KaiTi)$/i.test(s)) return s
    if (platform === 'darwin' && /^(PingFang SC|Songti SC|Heiti SC|Kaiti SC)$/i.test(s)) return s
    if (platform === 'linux' && /^Noto (Sans|Serif) CJK SC$/i.test(s)) return s
  }
  const font = pptxFontName(value, platform)
  const isSerif = /Georgia|Times New Roman|Cambria|Liberation Serif|Songti|Noto Serif/i.test(font) || names.some((n) => /^serif$/i.test(n))
  if (platform === 'win32') return 'Microsoft YaHei'
  if (platform === 'darwin') return isSerif ? 'Songti SC' : 'PingFang SC'
  return isSerif ? 'Noto Serif CJK SC' : 'Noto Sans CJK SC'
}

// ---------------------------------------------------------------------------
// 6 套母版骨架（Chrome Skeleton）与 24 套内置大师主题定义
// ---------------------------------------------------------------------------

export const CHROME_STYLES = Object.freeze(['consulting-classic', 'keynote-spatial', 'editorial-folio', 'saas-bento', 'academic-minimal', 'gov-ceremonial'])
const CHROME_STYLE_SET = new Set(CHROME_STYLES)

export function resolveChromeStyle(theme, slide = null, brand = null) {
  for (const cand of [slide?.chrome, brand?.chromeStyle, theme?.chromeStyle]) {
    if (typeof cand === 'string' && CHROME_STYLE_SET.has(cand.trim())) return cand.trim()
  }
  return 'consulting-classic'
}

function buildSemanticTokens(p, dark, freeze = false) {
  const wrap = freeze ? Object.freeze : (x) => x
  const positive = normalizeHex(p.positive ?? ensureContrast(dark ? '#34D399' : '#0D7A4E', p.surface1, 4.5))
  const negative = normalizeHex(p.negative ?? ensureContrast(dark ? '#F87171' : '#C81E1E', p.surface1, 4.5))
  const warning = normalizeHex(p.warning ?? ensureContrast(dark ? '#FBBF24' : '#B45309', p.surface1, 4.5))
  const coverMode = p.coverMode ?? 'standard'
  const coverBg = normalizeHex(p.coverBg ?? (coverMode === 'inverted-accent' ? p.accentPrimary : p.canvas))
  return wrap({
    canvas: p.canvas, surface1: p.surface1, surface2: p.surface2, hairline: p.hairline,
    inkPrimary: p.inkPrimary, inkSecondary: p.inkSecondary, inkMuted: p.inkMuted,
    inkOnAccent: normalizeHex(p.inkOnAccent ?? bestContrastInk(p.accentPrimary)),
    inkOnAccent2: normalizeHex(p.inkOnAccent2 ?? bestContrastInk(p.accentSecondary)),
    inkOnPositive: normalizeHex(p.inkOnPositive ?? bestContrastInk(positive)),
    inkOnNegative: normalizeHex(p.inkOnNegative ?? bestContrastInk(negative)),
    inkOnWarning: normalizeHex(p.inkOnWarning ?? bestContrastInk(warning)),
    accentPrimary: p.accentPrimary, accentText: p.accentText, accentSecondary: p.accentSecondary, accent2Text: p.accent2Text,
    accentSoft: normalizeHex(p.accentSoft ?? mixHex(p.canvas, p.accentPrimary, dark ? 0.18 : 0.10)),
    positive, negative, warning,
    chartFocal: normalizeHex(p.chartFocal ?? p.accentPrimary),
    chartNeutral: normalizeHex(p.chartNeutral ?? (dark ? '#2B354D' : '#CBD5E1')),
    chartSeries: wrap((p.chartSeries ?? [p.accentPrimary, p.accentSecondary, '#0E7490', '#4F46E5', '#0D7A4E', '#64748B']).map((c) => normalizeHex(c))),
    coverMode, coverBg,
  })
}

const FONT_PRESETS = {
  sans: { heading: SANS_STACK, body: SANS_STACK },
  serif: { heading: SERIF_HEADING_STACK, body: SANS_STACK },
  geo: { heading: GEOMETRIC_SANS_STACK, body: GEOMETRIC_SANS_STACK },
  geoSans: { heading: GEOMETRIC_SANS_STACK, body: SANS_STACK },
  display: { heading: DISPLAY_SANS_STACK, body: SANS_STACK },
}

function makeTheme(id, [nz, ne], [mz, me], [bz, be], persona, dark, radiusPx, chromeStyle, palArr, tokArr, fontKey = 'sans', extra = {}) {
  const [bg, panel, fg, muted, accent, accent2] = palArr
  const [surface2, hairline, inkSecondary, accentText, accent2Text, chartNeutral, chartSeries] = tokArr
  const palette = { bg: normalizeHex(bg), panel: normalizeHex(panel), fg: normalizeHex(fg), muted: normalizeHex(muted), accent: normalizeHex(accent), accent2: normalizeHex(accent2) }
  const canvas = normalizeHex(extra.canvas ?? palette.bg)
  const surface1 = normalizeHex(extra.surface1 ?? palette.panel)
  const inkPrimary = normalizeHex(extra.inkPrimary ?? palette.fg)
  const tokens = buildSemanticTokens({
    canvas, surface1,
    surface2: normalizeHex(surface2 ?? (dark ? mixHex(surface1, '#FFFFFF', 0.06) : mixHex(surface1, '#0F172A', 0.05))),
    hairline: normalizeHex(hairline ?? (dark ? mixHex(canvas, '#FFFFFF', 0.16) : mixHex(canvas, '#0F172A', 0.14))),
    inkPrimary,
    inkSecondary: ensureContrast(inkSecondary ?? mixHex(inkPrimary, surface1, 0.24), surface1, 7.0),
    inkMuted: ensureContrast(extra.inkMuted ?? palette.muted, surface1, 4.6),
    accentPrimary: palette.accent,
    accentText: ensureContrast(accentText ?? palette.accent, surface1, 4.6),
    accentSecondary: palette.accent2,
    accent2Text: ensureContrast(accent2Text ?? palette.accent2, surface1, 4.6),
    positive: extra.positive, chartNeutral, chartSeries, coverMode: extra.coverMode, coverBg: extra.coverBg,
  }, Boolean(dark), true)
  return Object.freeze({
    id, name: Object.freeze({ zh: nz, en: ne }), mood: Object.freeze({ zh: mz, en: me }), bestFor: Object.freeze({ zh: bz, en: be }),
    persona: persona ?? 'consulting', dark: Boolean(dark), radiusPx, shadow: Boolean(extra.shadow ?? false),
    defaultTableStyle: extra.tableStyle ?? 'consulting', chromeStyle,
    palette: Object.freeze(palette), tokens, fonts: Object.freeze(FONT_PRESETS[fontKey]),
  })
}

const THEME_SPECS = [
  // 0..4: Legacy 5 themes (exact order & exact palette hexes preserved for zero regression)
  ['swiss', ['瑞士脉冲', 'Swiss Pulse'], ['精准、理性、数据', 'Precise, rational, data-driven'], ['SaaS、数据、开发者工具', 'SaaS, data, developer tools'], 'tech-pitch', 1, 8, 'saas-bento', ['#10151B', '#161D26', '#F5F7FA', '#8E9AAA', '#2F6BFF', '#FFB300'], ['#1E2835', '#293646', '#C2CCD8', '#6B9BFF', '#FFC233', '#2A3748', ['#2F6BFF', '#FFB300', '#22D3EE', '#34D399', '#F87171', '#94A3B8']]],
  ['velvet', ['天鹅绒标准', 'Velvet Standard'], ['高级、克制、可信', 'Premium, restrained, trustworthy'], ['高管汇报、品牌、融资路演', 'Executive decks, brand, investor pitches'], 'editorial', 1, 8, 'editorial-folio', ['#111316', '#1A1D22', '#F4EFE6', '#A79F91', '#C9A84C', '#3D4A63'], ['#23272F', '#2F3540', '#CEC6B8', '#D6B862', '#8FA5C7', '#323842', ['#C9A84C', '#6C82A6', '#C87D65', '#6D9B87', '#9B8EC4', '#8A847C']], 'serif'],
  ['data', ['数据漂移', 'Data Drift'], ['未来、沉浸、前沿', 'Futuristic, immersive, cutting-edge'], ['AI、数据、研究、技术发布', 'AI, data, research, tech launches'], 'tech-pitch', 1, 10, 'saas-bento', ['#070B14', '#0D1424', '#E8F1FF', '#7E8BA8', '#7C3AED', '#06B6D4'], ['#152038', '#233252', '#B5C5E0', '#A78BFA', '#22D3EE', '#253453', ['#7C3AED', '#06B6D4', '#60A5FA', '#34D399', '#F472B6', '#818CF8']], 'sans', { inkMuted: '#8896B5' }],
  ['soft', ['柔和信号', 'Soft Signal'], ['温暖、亲近、人本', 'Warm, intimate, human'], ['品牌故事、培训、个人分享', 'Brand stories, training, personal talks'], 'education', 0, 12, 'saas-bento', ['#FFF8EC', '#FFF2DE', '#3B2F2A', '#7E6F68', '#E58A2F', '#8FAF8C'], ['#EFE2CE', '#DED0BC', '#54453E', '#B35309', '#3E6644', '#D8CBB8', ['#C86419', '#4D7358', '#2B5B84', '#9A3B26', '#7A5C3E', '#7D746D']], 'geo', { shadow: true, surface1: '#F7EEDF', inkMuted: '#6E5E57' }],
  ['bold', ['极繁大字', 'Maximalist Type'], ['大声、动能、发布', 'Loud, kinetic, launch'], ['产品发布、活动、品牌大事件', 'Product launches, events, brand moments'], 'tech-pitch', 1, 6, 'keynote-spatial', ['#0D0D0D', '#181818', '#FFFFFF', '#B8B8B8', '#E63946', '#FFD60A'], ['#222226', '#303036', '#D4D4D8', '#FF6B76', '#FFD60A', '#32323A', ['#E63946', '#FFD60A', '#38BDF8', '#34D399', '#A855F7', '#71717A']], 'display', { inkMuted: '#A1A1AA' }],
  // 5..13: 9 High-Taste Daylight & Persona Signature Themes
  ['consulting', ['蔚蓝战略', 'Strategy Navy'], ['权威、清晰、高管决策', 'Authoritative, crisp, executive strategy'], ['管理咨询、商业分析、经营汇报、项目复盘', 'Consulting, business reviews, strategy decks'], 'consulting', 0, 8, 'consulting-classic', ['#FFFFFF', '#F4F6F9', '#0F172A', '#5B6B82', '#0057B8', '#0E7490'], ['#E9EEF5', '#D5DFEC', '#334155', '#004C9E', '#0C637B', '#CBD5E1', ['#0057B8', '#0E7490', '#1E293B', '#4F46E5', '#0D7A4E', '#64748B']]],
  ['cobalt-cream', ['钴蓝简报', 'Blue Professional'], ['理性纸感、现代简报、零阴影', 'Warm paper, crisp cobalt, zero-shadow precision'], ['产品方案、B2B提案、研究简报、技术方案', 'B2B proposals, product briefs, research memos'], 'consulting', 0, 8, 'consulting-classic', ['#FDFAE7', '#F3F1E8', '#111111', '#5C5B55', '#1E2BFA', '#0F6E56'], ['#E8E6DC', '#D0D0EC', '#363632', '#1A25D9', '#0D5E49', '#CFCBC0', ['#1E2BFA', '#0F6E56', '#1E293B', '#B45309', '#9A3B26', '#64748B']]],
  ['exec-jilan', ['霁蓝政务', 'Imperial Slate'], ['庄重、稳健、现代东方政务', 'Dignified, composed, modern institutional'], ['政企汇报、年度总结、述职报告、专项规划', 'Institutional reports, annual reviews, executive briefings'], 'gov-exec', 0, 6, 'gov-ceremonial', ['#F7F6F2', '#EFECE6', '#16243E', '#5F6C80', '#1A2B4C', '#9E1B1E'], ['#E5E0D5', '#D4CEC3', '#3A4963', '#1A2B4C', '#9E1B1E', '#C8C3B8', ['#1A2B4C', '#9E1B1E', '#2B5B84', '#8C6508', '#3D6B5E', '#7A869A']], 'sans', { coverMode: 'inverted-accent', coverBg: '#1A2B4C' }],
  ['exec-palace', ['故宫丹宸', 'Palace Vermilion'], ['典雅庄严、丹红金线、宣纸浅底', 'Ceremonial vermilion cover with warm rice-paper body'], ['党建述职、重大表彰、文化工程、庆典汇报', 'Keynote ceremonies, cultural & institutional milestones'], 'gov-exec', 0, 6, 'gov-ceremonial', ['#F9F6F1', '#F1ECE3', '#231916', '#6E5D56', '#9E1B1E', '#8A6826'], ['#E7DFD3', '#D8CEBE', '#4A3B36', '#8E171A', '#75571E', '#CFC6BA', ['#9E1B1E', '#2C4A63', '#8A6826', '#4E6E5D', '#5C4B51', '#8C7B70']], 'serif', { coverMode: 'inverted-accent', coverBg: '#9E1B1E' }],
  ['academic', ['清澄学术', 'ETH & Nature'], ['严谨、清澈、出版级学术规范', 'Rigorous, high-clarity, publication-grade'], ['论文答辩、开题报告、学术会议、科研组会', 'Thesis defense, academic talks, research seminars'], 'academic', 0, 6, 'academic-minimal', ['#FFFFFF', '#F5F7FA', '#111827', '#596577', '#006980', '#C8430E'], ['#EBF0F5', '#CBD5E1', '#374151', '#005A6E', '#B23A0B', '#CBD5E1', ['#006980', '#C8430E', '#1E3A8A', '#2E7D32', '#6D28D9', '#52525B']], 'sans', { tableStyle: 'booktabs' }],
  ['editorial-forest', ['森系社论', 'Editorial Forest'], ['人文杂志、纸白留白、松木青铜质感', 'Kinfolk editorial, crisp ivory paper, pine & cedar calm'], ['品牌提案、文化策展、ESG报告、深度叙事', 'Brand strategy, ESG reports, cultural curation'], 'editorial', 0, 6, 'editorial-folio', ['#FAF8F3', '#FFFFFF', '#181B18', '#5C6158', '#1E4631', '#8B5E3C'], ['#F2EFE6', '#DDD7C9', '#3C413B', '#1A3D2B', '#754C2E', '#CBC4B4', ['#1E4631', '#8B5E3C', '#2D4A5E', '#52735D', '#A37B54', '#7A756B']], 'serif', { positive: '#2A6B47' }],
  ['cartesian', ['暖石极简', 'Cartesian Stone'], ['建筑网格、0圆角锋利线条、克制优雅', 'Architectural hairline grid, zero-radius minimalism'], ['设计提案、建筑作品集、高端零售、战略宣言', 'Design portfolios, architecture, luxury & manifesto decks'], 'editorial', 0, 0, 'editorial-folio', ['#F5F1EB', '#EAE4DB', '#1A1A1A', '#635E57', '#734B2F', '#2F4F4F'], ['#DFD7CB', '#B8B0A4', '#403D39', '#664128', '#284545', '#C9C1B6', ['#734B2F', '#2F4F4F', '#8C6239', '#4A5D73', '#5E5063', '#7D776D']], 'serif', { tableStyle: 'minimal' }],
  ['course-sage', ['知行讲义', 'Workshop Sage'], ['清晰易读、护眼低眩光、循序渐进', 'Low-glare clarity, structured learning progression'], ['教学课件、企业内训、工作坊、科普分享', 'Courseware, corporate training, workshops, tutorials'], 'education', 0, 10, 'academic-minimal', ['#FAFBF9', '#F0F4F1', '#182420', '#5A6F67', '#0F6E56', '#B45309'], ['#E3EBE6', '#C8D6CE', '#384B44', '#0C5C47', '#9A4607', '#CBD8D1', ['#0F6E56', '#B45309', '#1D4ED8', '#7C3AED', '#BE123C', '#576B63']], 'geo'],
  ['linear-dark', ['黑曜石路演', 'Obsidian Keynote'], ['1px微描边层级、Apple/Linear式科技质感', 'Keynote dark elevation, crisp 1px hairlines'], ['科技发布会、AI产品路演、融资Deck、开发者大会', 'Product keynotes, AI launches, VC pitch decks'], 'tech-pitch', 1, 12, 'saas-bento', ['#090B10', '#11151F', '#F3F6FC', '#8A96AC', '#5E81F4', '#38BDF8'], ['#181E2C', '#232B3E', '#B8C2D4', '#7C9BFF', '#38BDF8', '#2B354D', ['#5E81F4', '#38BDF8', '#A78BFA', '#34D399', '#FBBF24', '#64748B']]],
  // 14..17: 4 Signature World-Class Themes
  ['keynote-light', ['苹果极简白', 'Keynote Spatial Light'], ['Apple空间留白、无框空气感、极致纯净', 'Apple spatial whitespace, borderless purity, airy clarity'], ['旗舰产品发布、设计哲学演讲、高管主题演讲', 'Flagship launches, design keynotes, executive talks'], 'tech-pitch', 0, 16, 'keynote-spatial', ['#FFFFFF', '#F5F5F7', '#1D1D1F', '#6E6E73', '#0066CC', '#5E5CE6'], ['#EAEAEF', '#D2D2D7', '#424245', '#0055B3', '#4947C2', '#D2D2D7', ['#0066CC', '#5E5CE6', '#0F766E', '#D97706', '#DC2626', '#6E6E73']], 'geoSans'],
  ['financial-ft', ['金融时报粉', 'FT Salmon Financial'], ['财经权威纸感、锋利直角、深海蓝与酒红双色', 'FT salmon paper authority, sharp corners, deep teal & claret'], ['季度财报、投行路演、宏观研究、CFO经营复盘', 'Earnings decks, investment banking, macro research, CFO reviews'], 'consulting', 0, 0, 'consulting-classic', ['#FFF1E5', '#F6E3D2', '#1A1817', '#5F544C', '#0D3D56', '#990F3D'], ['#ECD3BE', '#D8BFA9', '#3E3834', '#0D3D56', '#990F3D', '#D2BAA5', ['#0D3D56', '#990F3D', '#0F766E', '#B45309', '#4F46E5', '#6B5E54']], 'serif'],
  ['medical-clean', ['循证医学蓝绿', 'Clinical Evidence Teal'], ['高洁净临床严谨感、蓝绿理性配色、三线表规范', 'Clinical precision, antiseptic clarity, publication-grade rigor'], ['医学病例汇报、临床试验、生物医药路演、科研进展', 'Clinical cases, biomedical trials, healthcare research'], 'academic', 0, 8, 'academic-minimal', ['#F8FAFC', '#EEF5F7', '#0F172A', '#526478', '#0F766E', '#0284C7'], ['#E1ECEF', '#CBD8DE', '#334155', '#0D665F', '#0369A1', '#CBD5E1', ['#0F766E', '#0284C7', '#1E3A8A', '#B45309', '#BE123C', '#64748B']], 'sans', { tableStyle: 'booktabs' }],
  ['luxury-noir', ['黑金典藏', 'Luxury Noir Gold'], ['黑金杂志书脊、衬线排印、高奢品牌与白皮书', 'Noir gold editorial folio, serif authority, luxury lookbook'], ['高奢品牌画册、创意作品集、年度白皮书、高端峰会', 'Luxury lookbooks, creative portfolios, flagship annual books'], 'editorial', 1, 0, 'editorial-folio', ['#0B0B0D', '#151519', '#F5F2EB', '#A09A8E', '#D4AF37', '#8FA3BF'], ['#1F1F26', '#2D2C33', '#D2CCC0', '#E0BE4C', '#9EB3CF', '#2C2C34', ['#D4AF37', '#8FA3BF', '#C87D65', '#6D9B87', '#B695C0', '#8A847C']], 'serif', { tableStyle: 'minimal' }],
  // 18..23: 6 Absorbed World-Class Benchmark Themes
  ['bcg-emerald', ['翡翠战略', 'Emerald Strategy'], ['顶级绿金咨询、增长转型、锋利高管矩阵', 'BCG-grade emerald authority, growth & sustainability'], ['增长战略、业务转型、ESG双碳、OKR季度复盘', 'Growth strategy, ESG transformation, quarterly OKR reviews'], 'consulting', 0, 4, 'consulting-classic', ['#FFFFFF', '#F1F7F4', '#0D1F18', '#4A6157', '#006B54', '#0F4C81'], ['#E3EFE9', '#C8DDD3', '#2C4239', '#005A46', '#0D416E', '#C9D8D0', ['#006B54', '#0F4C81', '#1F2937', '#0D9488', '#B45309', '#64748B']]],
  ['economist-brief', ['社论红标', 'Economist Briefing'], ['经济学人红标书脊、智库级图表、衬线洞察', 'Economist red-tab folio, think-tank rigor, editorial serif'], ['行业研究、宏观洞察、智库白皮书、并购尽调', 'Macro briefings, industry research, think-tank & M&A memos'], 'consulting', 0, 0, 'editorial-folio', ['#F9F8F5', '#F0EDE6', '#141413', '#57534B', '#C8102E', '#1D3557'], ['#E5E0D6', '#CFC8BA', '#383631', '#A60D25', '#1D3557', '#CCC5B7', ['#C8102E', '#1D3557', '#0F766E', '#6D4C3D', '#3B5998', '#6B665E']], 'serif', { tableStyle: 'booktabs' }],
  ['venture-daylight', ['硅谷创投白', 'Venture Daylight'], ['红杉/YC日间阅读风、清爽高锐度、数据抓手', 'Sequoia/YC partner-memo clarity, crisp daylight pitch'], ['创投BP（邮件/iPad阅读版）、商业计划书、新业务立项', 'Daylight investor decks, partner memos, venture proposals'], 'tech-pitch', 0, 12, 'keynote-spatial', ['#FFFFFF', '#F6F7F9', '#111827', '#525B66', '#C2410C', '#0F766E'], ['#ECEEF2', '#D8DEE4', '#374151', '#9A3412', '#0D655E', '#CBD5E1', ['#C2410C', '#0F766E', '#1E3A8A', '#7C3AED', '#B45309', '#64748B']], 'geoSans'],
  ['stripe-craft', ['极光产研', 'Product Indigo'], ['Stripe/Vercel工程美学、1px精密Bento、清透靛蓝', 'Stripe/Vercel product craft, crisp 1px Bento hairlines'], ['PRD产品评审、SaaS方案、开发者平台、AI工程复盘', 'Product reviews, SaaS roadmaps, developer platforms, AI eng'], 'tech-pitch', 0, 10, 'saas-bento', ['#F8FAFC', '#EFF3F9', '#0F172A', '#4E5D73', '#4F46E5', '#0284C7'], ['#E2E9F3', '#CBD5E1', '#334155', '#3730A3', '#0369A1', '#CBD5E1', ['#4F46E5', '#0284C7', '#0D9488', '#7C3AED', '#D97706', '#64748B']]],
  ['aurora-stage', ['极光发布会', 'Aurora Keynote'], ['深海极光青紫、无框空间悬浮、算力与硬件大秀', 'Deep midnight aurora teal & indigo, spatial keynote stage'], ['AI基础设施发布、大模型演进、芯片/硬件主题演讲', 'AI infra keynotes, foundation model launches, hardware talks'], 'tech-pitch', 1, 16, 'keynote-spatial', ['#070B14', '#101726', '#F1F5F9', '#94A3B8', '#2DD4BF', '#818CF8'], ['#192338', '#26344E', '#CBD5E1', '#2DD4BF', '#A5B4FC', '#293856', ['#2DD4BF', '#818CF8', '#38BDF8', '#F472B6', '#FBBF24', '#64748B']], 'geoSans'],
  ['obsidian-amber', ['黑曜终端', 'Terminal Amber'], ['彭博终端琥珀金、0px锋利栅格、高密风控与量化', 'Bloomberg-inspired carbon & amber, sharp analytical grid'], ['量化金融、网络安全态势、SRE作战室、实时监控复盘', 'Quant finance, security operations, SRE war-room, telemetry'], 'consulting', 1, 0, 'consulting-classic', ['#0C0D10', '#151820', '#F3F4F6', '#9CA3AF', '#F59E0B', '#38BDF8'], ['#1F2430', '#2E3545', '#D1D5DB', '#FBBF24', '#38BDF8', '#2A303E', ['#F59E0B', '#38BDF8', '#34D399', '#F87171', '#A78BFA', '#6B7280']]],
]

export const THEMES = Object.fromEntries(THEME_SPECS.map((s) => [s[0], makeTheme(...s)]))

const mkPreset = (id, zh, en, sz, se, theme, chromeStyle, brand, rhythm) => ({ id, name: { zh, en }, sourceStyle: { zh: sz, en: se }, theme, chromeStyle, brand: { ...brand, chromeStyle }, rhythm })
export const CURATED_MASTER_PRESETS = Object.freeze([
  mkPreset('mckinsey-board', '麦肯锡董事会简报', 'McKinsey Board Brief', '0px 直角卡片 · 结论先行 · 深海蓝主调', '0px sharp cards · Action titles · Deep navy', 'consulting', 'consulting-classic', { primaryColor: '#0057B8', secondaryColor: '#0E7490', backgroundColor: '#FFFFFF', textColor: '#0F172A' }, ['cover', 'cards', 'kpi', 'waterfall', 'matrix', 'gantt', 'closing']),
  mkPreset('bcg-growth', 'BCG 增长与双碳战略', 'BCG Growth & Sustainability', '翡翠绿主色 · 价值链五边形箭头 · 哈维球矩阵', 'Emerald accent · Value-chain chevrons · Harvey matrix', 'bcg-emerald', 'consulting-classic', { primaryColor: '#006B54', secondaryColor: '#0F4C81', backgroundColor: '#FFFFFF', textColor: '#0D1F18' }, ['cover', 'kpi', 'process', 'harvey', 'gantt', 'closing']),
  mkPreset('sequoia-memo', '红杉 / YC 创投融资简报（明亮版）', 'Sequoia / YC Partner Deck', '适合邮件与平板阅读 · TAM 同心圆 · 增长指标', 'Screen-first daylight · TAM sizing · Traction KPIs', 'venture-daylight', 'keynote-spatial', { primaryColor: '#C2410C', secondaryColor: '#0F766E', backgroundColor: '#FFFFFF', textColor: '#111827' }, ['cover', 'comparison', 'kpi', 'tam', 'harvey', 'org', 'closing']),
  mkPreset('apple-cupertino', 'Cupertino 旗舰产品发布', 'Cupertino Spatial Keynote', '无顶部分隔线 · 16pt 呼吸感浮卡 · 大数字聚焦', 'Divider-free canvas · 16pt airy Bento · Hero metrics', 'keynote-light', 'keynote-spatial', { primaryColor: '#0066CC', secondaryColor: '#5E5CE6', backgroundColor: '#FFFFFF', textColor: '#1D1D1F' }, ['cover', 'statement', 'cards', 'kpi', 'architecture', 'closing']),
  mkPreset('stripe-product', 'Stripe / Vercel 产研方案评审', 'Stripe / Vercel Product Craft', '1px 精密 Bento 网格 · 系统分层架构 · 路线图', '1px Bento grid · Layered architecture · Roadmap', 'stripe-craft', 'saas-bento', { primaryColor: '#4F46E5', secondaryColor: '#0284C7', backgroundColor: '#F8FAFC', textColor: '#0F172A' }, ['cover', 'comparison', 'architecture', 'cards', 'gantt', 'closing']),
  mkPreset('economist-macro', '经济学人 / FT 宏观与财报洞察', 'Economist & FT Macro Briefing', '暖纸底色 · 红标书脊 · 衬线标题 + 瀑布利润桥', 'Warm paper · Editorial folio · Serif title & waterfall', 'economist-brief', 'editorial-folio', { primaryColor: '#C8102E', secondaryColor: '#1D3557', backgroundColor: '#F9F8F5', textColor: '#141413', headingFont: 'Georgia' }, ['cover', 'statement', 'waterfall', 'chart-split', 'table', 'closing']),
  mkPreset('nature-defense', 'Nature / ETH 学术答辩与临床研究', 'Nature & Beamer Academic Defense', 'Beamer 通栏页眉 · 无竖线学术三线表 · 严谨对比', 'Beamer header band · Booktabs 3-line tables · Rigor', 'academic', 'academic-minimal', { primaryColor: '#006980', secondaryColor: '#C8430E', backgroundColor: '#FFFFFF', textColor: '#111827' }, ['cover', 'cards', 'process', 'table', 'kpi', 'closing']),
  mkPreset('imperial-gov', '现代东方政务述职与规划', 'Modern Institutional Briefing', '深霁蓝庄重封面 + 宣纸浅底正文 · 双线页眉', 'Inverted slate cover + warm paper body · Double rule', 'exec-jilan', 'gov-ceremonial', { primaryColor: '#1A2B4C', secondaryColor: '#9E1B1E' }, ['cover', 'kpi', 'cards', 'comparison', 'org', 'gantt', 'closing']),
])

export function listMasterPresets(lang = 'zh') {
  const k = lang === 'en' ? 'en' : 'zh'
  return CURATED_MASTER_PRESETS.map((p) => ({ id: p.id, name: p.name[k], sourceStyle: p.sourceStyle[k], theme: p.theme, chromeStyle: p.chromeStyle, brand: { ...p.brand }, rhythm: [...p.rhythm] }))
}

export const THEME_IDS = Object.keys(THEMES)
export const DEFAULT_THEME = 'data'
export const SMART_DEFAULT_THEME = 'consulting'

export function resolveTheme(input) {
  if (input && typeof input === 'object' && input.palette && input.tokens) return input
  const raw = String(input ?? DEFAULT_THEME).trim().toLowerCase()
  const id = raw === '' ? DEFAULT_THEME : raw === 'auto' ? SMART_DEFAULT_THEME : raw
  const theme = THEMES[id]
  if (!theme) throw new Error(`dsh-ppt：未知主题 "${id}"，可选：${THEME_IDS.join(' / ')}（默认 ${DEFAULT_THEME}）`)
  return theme
}

export function listThemes(lang = 'zh') {
  const k = lang === 'en' ? 'en' : 'zh'
  return THEME_IDS.map((id) => {
    const t = THEMES[id]
    return { id, name: t.name[k], mood: t.mood[k], bestFor: t.bestFor[k], persona: t.persona, dark: t.dark, radiusPx: t.radiusPx, defaultTableStyle: t.defaultTableStyle, chromeStyle: t.chromeStyle, palette: { ...t.palette }, tokens: { ...t.tokens, chartSeries: [...t.tokens.chartSeries] }, fonts: { ...t.fonts } }
  })
}

// ---------------------------------------------------------------------------
// 外源 PPTX 主题净化器 sanitizeAbsorbedTheme() 与品牌色派生器 deriveBrandedTheme()
// ---------------------------------------------------------------------------

const OKABE_ITO_FALLBACKS = ['#0057B8', '#C8430E', '#0F6E56', '#7C3AED', '#B45309', '#475569']

function deriveSurfaceTriplet(canvas, accent, dark, lightWeights) {
  const [s1W, s1D, s2W, s2D, hW] = lightWeights
  return {
    surface1: dark ? mixHex(canvas, '#FFFFFF', s1W) : adjustLightness(mixHex(canvas, accent, s1D[0]), s1D[1]),
    surface2: dark ? mixHex(canvas, '#FFFFFF', s2W) : adjustLightness(mixHex(canvas, accent, s2D[0]), s2D[1]),
    hairline: dark ? mixHex(canvas, '#FFFFFF', 0.16) : mixHex(canvas, '#0F172A', hW),
  }
}

export function sanitizeAbsorbedTheme(raw = {}) {
  const warnings = [], srcPalette = raw.palette ?? raw.theme ?? raw, srcFonts = raw.fonts ?? raw
  const rawBg = normalizeHex(raw.contentSlideBg ?? raw.backgroundColor ?? raw.masterBg ?? srcPalette.bg ?? srcPalette.light1 ?? '#FFFFFF', '#FFFFFF')
  const bgHsl = hexToHsl(rawBg), bgLum = relativeLuminance(rawBg)

  let dark = false, canvas = rawBg, coverMode = 'standard', coverBg = rawBg
  if (bgHsl.s > 0.35 && bgLum > 0.06 && bgLum < 0.78) {
    coverMode = 'inverted-accent'
    coverBg = hslToHex(bgHsl.h, Math.min(bgHsl.s, 0.76), Math.max(0.14, Math.min(0.22, bgHsl.l * 0.42)))
    canvas = mixHex('#FFFFFF', rawBg, 0.03)
    warnings.push(`检测到高饱和背景色 ${rawBg}，已自动设为庄重深色封面 + 护眼浅色正文画布。`)
  } else if (bgLum >= 0.42) {
    canvas = clampHslColor(rawBg, { minL: 0.88, maxL: 1.0, maxS: 0.18 })
    if (raw.coverSlideBg) {
      const rawCover = normalizeHex(raw.coverSlideBg, '')
      if (rawCover && relativeLuminance(rawCover) < 0.30) { coverMode = 'inverted-accent'; coverBg = clampHslColor(rawCover, { minL: 0.06, maxL: 0.25, maxS: 0.78 }) }
    }
  } else {
    dark = true
    canvas = clampHslColor(rawBg, { minL: 0.008, maxL: 0.055, maxS: 0.35 })
    if (bgLum > 0.08) warnings.push(`检测到中灰低对比背景色 ${rawBg}，已提纯为深邃暗色画布 ${canvas}。`)
  }

  const accentCands = [raw.brandPrimary, raw.primaryColor, coverMode === 'inverted-accent' ? coverBg : null, srcPalette.accent, srcPalette.accent1, srcPalette.accent2, srcPalette.accent3, srcPalette.dark2]
    .filter(Boolean).map((c) => normalizeHex(c, '')).filter((c) => c.length === 7)
  const accentSeed = clampHslColor(accentCands.find((c) => hexToHsl(c).s >= 0.12 && colorDistance(c, canvas) > 36) ?? accentCands[0] ?? (dark ? '#5E81F4' : '#0057B8'), { maxS: 0.84, minL: 0.12, maxL: 0.82 })
  const { surface1, surface2, hairline } = deriveSurfaceTriplet(canvas, accentSeed, dark, [0.055, [0.04, -0.03], 0.105, [0.08, -0.065], 0.14])

  const rawFg = normalizeHex(raw.textColor ?? srcPalette.fg ?? srcPalette.dark1 ?? (dark ? '#F5F7FA' : '#0F172A'), dark ? '#F5F7FA' : '#0F172A')
  const inkPrimary = ensureContrast(rawFg, surface1, 10.0)
  if (contrastRatio(rawFg, surface1) < 4.5) warnings.push(`原文字颜色 ${rawFg} 对比度不足，已自动增强至 ${inkPrimary}。`)
  const inkSecondary = ensureContrast(mixHex(inkPrimary, surface1, 0.25), surface1, 7.0)
  const inkMuted = ensureContrast(mixHex(inkPrimary, surface1, 0.46), surface1, 4.6)

  const accentPrimary = ensureContrast(accentSeed, canvas, 3.2, 0.82)
  const accentText = ensureContrast(accentPrimary, surface1, 4.6, 0.82)
  const secPool = [raw.brandSecondary, raw.secondaryColor, srcPalette.accent2, srcPalette.accent3, srcPalette.accent4, srcPalette.accent5, srcPalette.accent6]
    .filter(Boolean).map((c) => normalizeHex(c, '')).filter((c) => c.length === 7 && hueDelta(c, accentPrimary) >= 24 && colorDistance(c, canvas) > 32)
  const rawSec = secPool[0] ?? hslToHex((hexToHsl(accentPrimary).h + 36) % 360, Math.max(0.45, hexToHsl(accentPrimary).s * 0.85), dark ? 0.62 : 0.38)
  const accentSecondary = ensureContrast(rawSec, canvas, 3.2, 0.80)
  const accent2Text = ensureContrast(accentSecondary, surface1, 4.6, 0.80)

  const chartSeries = []
  for (const cand of [accentPrimary, accentSecondary, ...[srcPalette.accent3, srcPalette.accent4, srcPalette.accent5, srcPalette.accent6].filter(Boolean).map((c) => normalizeHex(c)), ...OKABE_ITO_FALLBACKS]) {
    if (chartSeries.length >= 6) break
    const adj = ensureContrast(cand, canvas, 3.0, 0.80)
    if (chartSeries.every((e) => colorDistance(e, adj) >= 34)) chartSeries.push(adj)
  }
  while (chartSeries.length < 6) chartSeries.push(ensureContrast(OKABE_ITO_FALLBACKS[chartSeries.length % OKABE_ITO_FALLBACKS.length], canvas, 3.0))

  const warnedFonts = new Set()
  const sanitizeExtractedFont = (rawFont) => {
    const clean = sanitizeFontToken(rawFont)
    if (!clean) return ''
    if (BITMAP_SERIF_FONT_RE.test(clean) || NOVELTY_FONT_RE.test(clean)) {
      if (!warnedFonts.has(clean)) { warnedFonts.add(clean); warnings.push(`检测到低可读点阵或装饰字体 ${clean}，已自动升级为矢量抗锯齿字体。`) }
      return pptxEastAsianFont(clean)
    }
    return /^微软雅黑$/i.test(clean) ? pptxEastAsianFont(clean) : clean
  }
  const isSafeSingleFont = (f) => Boolean(f && /^[\p{L}\p{N} _-]+$/u.test(f) && f.length <= 80 && !/^\+mn-|^\+mj-/i.test(f))
  const majorLatin = sanitizeExtractedFont(srcFonts.majorLatin), majorEA = sanitizeExtractedFont(srcFonts.majorEastAsian)
  const minorLatin = sanitizeExtractedFont(srcFonts.minorLatin), minorEA = sanitizeExtractedFont(srcFonts.minorEastAsian)
  const headingStack = [majorLatin, majorEA, SANS_STACK].filter(Boolean).join(', ')
  const bodyStack = [minorLatin || majorLatin, minorEA || majorEA, SANS_STACK].filter(Boolean).join(', ')
  const safeBrandFont = [minorEA, majorEA, minorLatin, majorLatin].find(isSafeSingleFont)
  const safeHeadingCand = [majorEA, majorLatin].find(isSafeSingleFont)
  const safeHeadingFont = safeHeadingCand && safeHeadingCand !== safeBrandFont ? safeHeadingCand : ''

  let recommendedTheme = dark ? 'linear-dark' : 'consulting', bestScore = Infinity
  for (const id of THEME_IDS) {
    const c = THEMES[id]
    if (c.dark !== dark) continue
    const score = coverMode === 'inverted-accent' && c.tokens.coverMode === 'inverted-accent'
      ? hueDelta(coverBg, c.tokens.coverBg)
      : hueDelta(accentPrimary, c.palette.accent) + colorDistance(canvas, c.palette.bg) * 0.25
    if (score < bestScore) { bestScore = score; recommendedTheme = id }
  }

  const tokens = buildSemanticTokens({
    canvas, surface1, surface2, hairline, inkPrimary, inkSecondary, inkMuted,
    accentPrimary, accentText, accentSecondary, accent2Text,
    chartNeutral: mixHex(canvas, inkPrimary, dark ? 0.24 : 0.18), chartSeries, coverMode,
    coverBg: coverMode === 'inverted-accent' ? coverBg : canvas,
  }, dark)
  const palette = { bg: canvas, panel: surface1, fg: inkPrimary, muted: inkMuted, accent: accentPrimary, accent2: accentSecondary }
  const sanitizedBrand = {
    primaryColor: accentPrimary, secondaryColor: accentSecondary, backgroundColor: canvas, textColor: inkPrimary,
    ...(safeBrandFont ? { fontFamily: safeBrandFont } : {}), ...(safeHeadingFont ? { headingFont: safeHeadingFont } : {}),
    ...(coverMode === 'inverted-accent' ? { coverMode: 'inverted-accent', coverBg } : {}),
  }
  return { dark, tokens, palette, fonts: { heading: headingStack, body: bodyStack }, sanitizedBrand, sanitizedTokens: tokens, recommendedTheme, warnings }
}

export function deriveBrandedTheme(themeOrId, brand) {
  const base = resolveTheme(themeOrId)
  const cloned = { ...base, palette: { ...base.palette }, tokens: { ...base.tokens, chartSeries: [...base.tokens.chartSeries] }, fonts: { ...base.fonts } }
  if (!brand || typeof brand !== 'object') return cloned

  if (brand.backgroundColor || brand.textColor || brand.primaryColor || brand.secondaryColor || brand.coverMode || brand.coverBg) {
    const nextBg = brand.backgroundColor ? normalizeHex(brand.backgroundColor, base.palette.bg) : base.palette.bg
    const nextDark = relativeLuminance(nextBg) < 0.42
    const rawAccent = brand.primaryColor ? normalizeHex(brand.primaryColor, base.palette.accent) : base.palette.accent
    const nextAccent = contrastRatio(rawAccent, nextBg) >= 3.0 ? rawAccent : ensureContrast(rawAccent, nextBg, 3.0, 0.85)
    const defaultFg = bestContrastInk(nextBg, '#F5F7FA', '#0F172A')
    let nextFg
    if (brand.textColor) {
      nextFg = normalizeHex(brand.textColor, defaultFg)
    } else {
      const cand = nextDark === base.dark ? base.palette.fg : defaultFg
      nextFg = contrastRatio(cand, nextBg) >= 4.5 ? cand : defaultFg
    }
    const { surface1, surface2, hairline } = deriveSurfaceTriplet(nextBg, nextAccent, nextDark, [0.06, [0.035, -0.028], 0.11, [0.07, -0.06], 0.13])
    const safeInk = contrastRatio(nextFg, surface1) >= 4.5 ? nextFg : bestContrastInk(surface1, '#F5F7FA', '#0F172A')
    const inkSecondary = ensureContrast(mixHex(safeInk, surface1, 0.25), surface1, 7.0)
    const inkMuted = ensureContrast(mixHex(safeInk, surface1, 0.46), surface1, 4.6)
    const accentText = ensureContrast(nextAccent, surface1, 4.6)
    const rawSec = brand.secondaryColor ? normalizeHex(brand.secondaryColor, base.palette.accent2) : base.palette.accent2
    const nextAccent2 = ensureContrast(rawSec, nextBg, 3.0)
    const accent2Text = ensureContrast(nextAccent2, surface1, 4.6)
    const seedTail = brand.secondaryColor
      ? [nextAccent2, ...base.tokens.chartSeries.slice(1).filter((c) => colorDistance(c, nextAccent2) >= 28)]
      : base.tokens.chartSeries.slice(1)
    const chartSeries = [nextAccent, ...seedTail.slice(0, 5).map((c) => ensureContrast(c, nextBg, 2.8))]
    while (chartSeries.length < 6) chartSeries.push(ensureContrast(OKABE_ITO_FALLBACKS[chartSeries.length % OKABE_ITO_FALLBACKS.length], nextBg, 2.8))

    const coverMode = brand.coverMode === 'inverted-accent' ? 'inverted-accent' : brand.coverMode === 'standard' ? 'standard' : (brand.backgroundColor ? 'standard' : cloned.tokens.coverMode)
    const coverBg = coverMode === 'inverted-accent'
      ? (brand.coverBg ? normalizeHex(brand.coverBg, nextAccent) : (cloned.tokens.coverMode === 'inverted-accent' ? cloned.tokens.coverBg : nextAccent))
      : nextBg

    cloned.dark = nextDark
    cloned.shadow = !nextDark && base.shadow
    cloned.palette = { bg: nextBg, panel: surface1, fg: nextFg, muted: inkMuted, accent: nextAccent, accent2: nextAccent2 }
    cloned.tokens = {
      ...cloned.tokens,
      ...buildSemanticTokens({
        canvas: nextBg, surface1, surface2, hairline, inkPrimary: nextFg, inkSecondary, inkMuted,
        accentPrimary: nextAccent, accentText, accentSecondary: nextAccent2, accent2Text,
        chartNeutral: mixHex(nextBg, safeInk, nextDark ? 0.24 : 0.18), chartSeries, coverMode, coverBg,
      }, nextDark),
    }
  }

  if (brand.chromeStyle && CHROME_STYLE_SET.has(String(brand.chromeStyle).trim())) cloned.chromeStyle = String(brand.chromeStyle).trim()

  const normalizeBrandFontStack = (raw, fallbackStack) => {
    const parts = String(raw ?? '').split(',').map(sanitizeFontToken).filter(Boolean)
    if (parts.length === 0) return fallbackStack
    if (parts.length === 1 && (BITMAP_SERIF_FONT_RE.test(parts[0]) || NOVELTY_FONT_RE.test(parts[0]) || /^微软雅黑$/i.test(parts[0]))) {
      return `${pptxEastAsianFont(parts[0])}, ${SANS_STACK}`
    }
    return parts.join(', ')
  }
  if (brand.fontFamily) {
    const cleanBody = normalizeBrandFontStack(brand.fontFamily, cloned.fonts.body)
    cloned.fonts = { heading: cleanBody, body: cleanBody }
  }
  if (brand.headingFont) cloned.fonts = { ...cloned.fonts, heading: normalizeBrandFontStack(brand.headingFont, cloned.fonts.heading) }
  return cloned
}

// ---------------------------------------------------------------------------
// 主题预览 SVG 色板卡与对比页生成
// ---------------------------------------------------------------------------

const xmlEsc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const htmlEsc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const previewLabels = (lang) => lang === 'en'
  ? { title: 'dsh-ppt theme gallery', hint: 'Pick a theme id for ppt_create (or pass auto)', usage: 'theme', dark: 'dark', light: 'light', palette: 'Palette' }
  : { title: 'dsh-ppt 主题预览', hint: '把 id 填给 ppt_create 的 theme 参数（默认推荐 auto 智能匹配）', usage: 'theme', dark: '深色', light: '浅色', palette: '色板' }

export function renderThemeSvg(input, lang = 'zh', version = '0.0.0') {
  const theme = typeof input === 'string' ? resolveTheme(input) : input
  const k = lang === 'en' ? 'en' : 'zh', p = theme.palette, tk = theme.tokens, L = previewLabels(k)
  const font = xmlEsc(theme.fonts.heading.replace(/"/g, "'")), bodyFont = xmlEsc(theme.fonts.body.replace(/"/g, "'"))
  const rx = Math.max(0, Math.min(16, theme.radiusPx ?? 10)), rx2 = Math.max(0, rx - 2)
  const swatches = ['bg', 'panel', 'fg', 'muted', 'accent', 'accent2'].map((key, i) => {
    const y = 96 + i * 62
    return `<rect x="632" y="${y}" width="44" height="44" rx="10" fill="${p[key]}" stroke="${tk.hairline}"/>` +
      `<text x="692" y="${y + 20}" fill="${p.fg}" font-family="${bodyFont}" font-size="14" font-weight="600">${xmlEsc(key)}</text>` +
      `<text x="692" y="${y + 38}" fill="${p.muted}" font-family="${bodyFont}" font-size="13">${xmlEsc(String(p[key]).toUpperCase())}</text>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540" role="img" aria-label="${xmlEsc(theme.id + ' ' + theme.name[k])}">` +
    `<rect width="960" height="540" fill="${p.bg}"/><rect x="0" y="0" width="960" height="6" fill="${p.accent}"/><rect x="0" y="534" width="960" height="4" fill="${p.accent2}"/>` +
    `<rect x="36" y="40" width="560" height="360" rx="${rx}" fill="${p.panel}" stroke="${tk.hairline}"/>` +
    `<text x="64" y="92" fill="${tk.accentText}" font-family="${bodyFont}" font-size="13" font-weight="700" letter-spacing="2.5">${xmlEsc(theme.mood[k].toUpperCase())}</text>` +
    `<text x="64" y="156" fill="${p.fg}" font-family="${font}" font-size="40" font-weight="800">${xmlEsc('Aa ' + theme.name[k])}</text>` +
    `<rect x="64" y="196" width="164" height="74" rx="${rx2}" fill="${tk.surface2}" stroke="${tk.hairline}"/>` +
    `<text x="80" y="232" fill="${tk.accentText}" font-family="${font}" font-size="24" font-weight="800">+38.4%</text>` +
    `<text x="80" y="254" fill="${p.muted}" font-family="${bodyFont}" font-size="12">Core KPI · YoY</text>` +
    `<rect x="244" y="196" width="320" height="74" rx="${rx2}" fill="${tk.surface2}" stroke="${tk.hairline}"/>` +
    `<rect x="262" y="214" width="210" height="10" rx="4" fill="${hexToRgba(p.fg, 0.78)}"/><rect x="262" y="238" width="165" height="10" rx="4" fill="${hexToRgba(p.fg, 0.45)}"/>` +
    `<rect x="64" y="298" width="500" height="36" rx="${rx2}" fill="${p.accent}"/>` +
    `<text x="80" y="321" fill="${tk.inkOnAccent}" font-family="${bodyFont}" font-size="14" font-weight="700">dsh-ppt · ${xmlEsc(theme.persona)}</text>` +
    `<text x="548" y="321" fill="${tk.inkOnAccent}" font-family="${bodyFont}" font-size="14" font-weight="700" text-anchor="end">100%</text>` +
    `<rect x="64" y="352" width="500" height="1" fill="${tk.hairline}"/>` +
    `<text x="64" y="380" fill="${p.muted}" font-family="${bodyFont}" font-size="13">${xmlEsc(`${theme.id} · ${theme.dark ? L.dark : L.light} · v${version}`)}</text>` +
    `<text x="632" y="76" fill="${p.muted}" font-family="${bodyFont}" font-size="13" font-weight="700" letter-spacing="2">${xmlEsc(L.palette.toUpperCase())}</text>${swatches}` +
    `<text x="632" y="508" fill="${p.muted}" font-family="${bodyFont}" font-size="12">${xmlEsc(theme.bestFor[k]).slice(0, 44)}</text></svg>`
}

export function renderThemePreviewHtml(lang = 'zh', version = '0.0.0') {
  const k = lang === 'en' ? 'en' : 'zh', L = previewLabels(k)
  const cards = THEME_IDS.map((id) => {
    const t = THEMES[id]
    const chips = Object.keys(t.palette).map((key) => `<span class="chip"><i style="background:${t.palette[key]}"></i>${htmlEsc(String(t.palette[key]).toUpperCase())}</span>`).join('')
    return `<figure class="card" id="theme-${htmlEsc(id)}">${renderThemeSvg(t, k, version)}<figcaption><div class="row"><strong>${htmlEsc(id)}</strong><span class="badge">${htmlEsc(t.name[k])} · ${t.dark ? L.dark : L.light}</span></div><p class="muted">${htmlEsc(t.mood[k])} · ${htmlEsc(t.bestFor[k])}</p><p class="chips">${chips}</p><p class="usage">${htmlEsc(L.usage)}: <code>${htmlEsc(id)}</code></p></figcaption></figure>`
  }).join('')
  return `<!DOCTYPE html><html lang="${k === 'en' ? 'en-US' : 'zh-CN'}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${htmlEsc(L.title)}</title><style>body{margin:0;background:#F8FAFC;color:#0F172A;font-family:"Inter","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;padding:32px}h1{font-size:28px;margin:0 0 6px;letter-spacing:-.02em}p.sub{color:#475569;margin:0 0 26px;font-size:14px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:22px}.card{margin:0;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;overflow:hidden;box-shadow:0 4px 16px rgba(15,23,42,.04)}.card svg{display:block;width:100%;height:auto;border-bottom:1px solid #E2E8F0}figcaption{padding:14px 16px 16px}.row{display:flex;align-items:center;gap:10px;font-size:16px}.badge{color:#475569;font-size:13px}.muted{color:#475569;font-size:13px;margin:6px 0 10px;line-height:1.5}.chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}.chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#334155;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:99px;padding:3px 9px}.chip i{width:10px;height:10px;border-radius:3px;display:inline-block;border:1px solid rgba(0,0,0,.12)}.usage{margin:0;font-size:13px;color:#334155}code{background:#F1F5F9;border:1px solid #CBD5E1;border-radius:6px;padding:1px 6px}@media (prefers-reduced-motion: reduce){*{transition:none!important;animation:none!important}}</style></head><body><h1>${htmlEsc(L.title)}</h1><p class="sub">${htmlEsc(L.hint)} · dsh-ppt v${htmlEsc(version)}</p><div class="grid">${cards}</div></body></html>`
}

export function buildThemePreviewFileSet(options = {}, resolveLanguageFn, version = '0.0.0') {
  const langInput = typeof options.lang === 'string' && options.lang.trim() !== '' ? options.lang.trim() : 'zh'
  const language = resolveLanguageFn ? resolveLanguageFn(langInput) : { id: langInput === 'en' ? 'en' : 'zh' }
  const outputDir = resolvePath(String(options.outputDir ?? '.'))
  mkdirSync(outputDir, { recursive: true })
  const overwrite = options.overwrite === true
  const pickPath = (base, ext) => {
    const first = resolvePath(joinPath(outputDir, base + ext))
    if (overwrite || !existsSync(first)) return first
    for (let i = 1; i < 1000; i += 1) { const c = resolvePath(joinPath(outputDir, `${base}-${i}${ext}`)); if (!existsSync(c)) return c }
    throw new Error('dsh-ppt：找不到可用的预览文件名（同名前缀超过 999 个），请允许 overwrite。')
  }
  const htmlPath = pickPath('themes-preview', '.html')
  writeFileSync(htmlPath, renderThemePreviewHtml(language.id, version), 'utf8')
  const svgs = THEME_IDS.map((id) => { const svgPath = pickPath('theme-' + id, '.svg'); writeFileSync(svgPath, renderThemeSvg(id, language.id, version), 'utf8'); return { id, path: svgPath } })
  return { ok: true, outputDir, htmlPath, svgs, themeCount: THEME_IDS.length, language: language.id }
}

export const buildThemePreview = (options = {}, resolveLanguageFn, version = '0.0.0') => buildThemePreviewFileSet(options, resolveLanguageFn, version)
