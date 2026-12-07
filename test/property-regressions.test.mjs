import test from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import * as officeKit from '@office-kit/pptx'

import {
  THEME_IDS,
  resolveTheme,
  deriveBrandedTheme,
  contrastRatio,
  relativeLuminance,
  bestContrastInk,
  ensureContrast,
  pptxFontName,
} from '../skills/dsh-ppt/scripts/deck-themes.mjs'
import {
  computeTextFit,
  measureEmWidth,
  cleanRichText,
  stripInlineMarkdown,
  normalizeSlideItems,
} from '../skills/dsh-ppt/scripts/deck-chrome.mjs'
import {
  buildDeck,
  buildPptx,
  renderHtml,
  parseMarkdownDeck,
  resolveLanguage,
  sanitizeFileName,
  buildZip,
} from '../skills/dsh-ppt/scripts/deck-core.mjs'
import {
  computeWaterfallGeometry,
  renderChartSvg,
} from '../skills/dsh-ppt/scripts/deck-media.mjs'
import {
  layoutMermaidFlowchart,
  renderMermaidHtml,
} from '../skills/dsh-ppt/scripts/deck-mermaid.mjs'
import { tokenizeCodeLine } from '../skills/dsh-ppt/scripts/deck-showcase.mjs'
import { computeMapModel } from '../skills/dsh-ppt/scripts/deck-infographics.mjs'
import { computeGaugeModel } from '../skills/dsh-ppt/scripts/deck-charts-exec.mjs'
import {
  splitLead,
  upgradeWeakDeck,
  selfRepairDeck,
  synthesizeActionTitle,
} from '../skills/dsh-ppt/scripts/deck-upgrader.mjs'
import {
  auditSlideAesthetics,
  promoteMarkdownSlides,
  inferThemeFromContent,
  buildArtDirectorPrompt,
} from '../skills/dsh-ppt/scripts/deck-director.mjs'
import {
  AUTHORITATIVE_DOMAINS,
  NOISE_DOMAINS,
  classifySourceAuthority,
  applyEvidenceLedgerToSlides,
  auditEvidenceAndSourcing,
} from '../skills/dsh-ppt/scripts/deck-evidence.mjs'
import {
  auditBrandCompliance,
  normalizeBrandKit,
} from '../skills/dsh-ppt/scripts/deck-brand-kit.mjs'
import {
  CURATED_EXEMPLARS,
  renderExemplarPromptGuide,
  saveWorkspaceExemplar,
  loadWorkspaceExemplars,
} from '../skills/dsh-ppt/scripts/deck-exemplars.mjs'
import {
  TASTE_RECIPE_IDS,
  saveWorkspaceTasteRecipe,
  loadWorkspaceTasteRecipes,
} from '../skills/dsh-ppt/scripts/deck-taste.mjs'
import {
  findBalancedElements,
  adaptThemeForMasterSurface,
  remapShapesXmlToSafeZone,
  renderMasterLayerHtml,
  safeInsetsHtmlPaddingStyle,
  validateNativePackageXml,
  buildOverlayMasterPptxSupport,
} from '../skills/dsh-ppt/scripts/deck-template-master.mjs'
import { absorbPptx } from '../skills/dsh-ppt/scripts/deck-absorb.mjs'
import { extractPptxSlides, sanitizeImportedTable } from '../skills/dsh-ppt/scripts/deck-import.mjs'
import { extractOfficeSource, extractPdfText } from '../skills/dsh-ppt/scripts/deck-office.mjs'
import { renderDeckWorkbookXlsx, renderDeckReportDocx } from '../skills/dsh-ppt/scripts/deck-export.mjs'
import {
  buildDeckAsync,
  editDeck,
  undoDeck,
  checkDeck,
  checkManifest,
  readDeckProject,
  importPptxDeck,
} from '../skills/dsh-ppt/scripts/deck-advanced.mjs'
import { PptWorkbench, PPT_WORKBENCH_ROUTE, PPT_DOWNLOAD_ROUTE } from '../lib/workbench.js'
import { splitBilingualMessage, englishWorkbenchMessage } from '../lib/workbench-language.js'
import { movePathToTrash, movePathsToTrash } from '../lib/trash.js'
import { createPptExecutors } from '../lib/execution.js'

// ============================================================================
// Zero-Dependency Deterministic Seeded PRNG + Automatic Shrinking Runner
// ============================================================================

const DEFAULT_BASE_SEED = Number.parseInt(process.env.PROP_SEED || '20261206', 10) || 20261206

function hashStringSeed(str, baseSeed = DEFAULT_BASE_SEED) {
  let h = (baseSeed ^ 0x811c9dc5) >>> 0
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

function createRng(seed) {
  let state = (seed >>> 0) || 1
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (min, max) => min + Math.floor(next() * (max - min + 1))
  const float = (min, max) => min + next() * (max - min)
  const bool = (p = 0.5) => next() < p
  const pick = (arr) => arr[int(0, arr.length - 1)]
  const shuffle = (arr) => {
    const copy = [...arr]
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(0, i)
      const tmp = copy[i]
      copy[i] = copy[j]
      copy[j] = tmp
    }
    return copy
  }
  const sample = (arr, k) => shuffle(arr).slice(0, Math.min(k, arr.length))
  const string = (alphabet, minLen, maxLen) => {
    const len = int(minLen, maxLen)
    let out = ''
    for (let i = 0; i < len; i += 1) out += alphabet[int(0, alphabet.length - 1)]
    return out
  }
  const hexColor = () =>
    '#' +
    int(0, 255).toString(16).padStart(2, '0') +
    int(0, 255).toString(16).padStart(2, '0') +
    int(0, 255).toString(16).padStart(2, '0')
  return { next, int, float, bool, pick, shuffle, sample, string, hexColor }
}

function* shrinkHexColor(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) return
  const up = hex.toUpperCase()
  const anchors = ['#000000', '#FFFFFF', '#808080', '#777777', '#949494', '#FF0000', '#00FF00', '#0000FF']
  for (const a of anchors) {
    if (a !== up) yield a
  }
  const r = parseInt(up.slice(1, 3), 16)
  const g = parseInt(up.slice(3, 5), 16)
  const b = parseInt(up.slice(5, 7), 16)
  const snap = (v) => Math.round(v / 16) * 16
  const snapped =
    '#' +
    Math.min(255, snap(r)).toString(16).padStart(2, '0') +
    Math.min(255, snap(g)).toString(16).padStart(2, '0') +
    Math.min(255, snap(b)).toString(16).padStart(2, '0')
  if (snapped.toUpperCase() !== up) yield snapped.toUpperCase()
  const gray = Math.round((r + g + b) / 3)
  const grayHex = '#' + gray.toString(16).padStart(2, '0').repeat(3)
  if (grayHex.toUpperCase() !== up) yield grayHex.toUpperCase()
}

function* shrinkStringPreserving(val, minLen = 1) {
  if (typeof val !== 'string' || val.length <= minLen) return
  const mid = Math.floor(val.length / 2)
  if (mid >= minLen) yield val.slice(0, mid)
  if (val.length - mid >= minLen) yield val.slice(mid)
  if (val.length - 1 >= minLen) {
    yield val.slice(0, -1)
    yield val.slice(1)
  }
}

function* noShrink() {}

function safeFormat(value, maxLen = 700) {
  try {
    const s = JSON.stringify(value)
    return s.length > maxLen ? s.slice(0, maxLen) + '…(truncated)' : s
  } catch {
    return String(value).slice(0, maxLen)
  }
}

function forAll(name, { runs = 80, seed, shrink = noShrink, maxShrinkSteps = 45 } = {}, gen, prop) {
  const baseSeed = seed ?? hashStringSeed(name)
  for (let i = 0; i < runs; i += 1) {
    const caseSeed = (baseSeed + Math.imul(i + 1, 2654435761)) >>> 0
    const rng = createRng(caseSeed)
    const input = gen(rng, i)
    try {
      prop(input, i)
    } catch (origErr) {
      let bestInput = input
      let bestErr = origErr
      let shrinkSteps = 0
      let improved = true
      while (improved && shrinkSteps < maxShrinkSteps) {
        improved = false
        for (const cand of shrink(bestInput)) {
          if (shrinkSteps >= maxShrinkSteps) break
          try {
            prop(cand, i)
          } catch (candErr) {
            bestInput = cand
            bestErr = candErr
            shrinkSteps += 1
            improved = true
            break
          }
        }
      }
      throw new assert.AssertionError({
        message:
          `[PROPERTY FAILED] ${name}\n` +
          `  baseSeed=${baseSeed} caseIndex=${i}/${runs} caseSeed=${caseSeed} shrinkSteps=${shrinkSteps}\n` +
          `  originalInput=${safeFormat(input)}\n` +
          `  minimalCounterexample=${safeFormat(bestInput)}\n` +
          `  error=${bestErr?.message || String(bestErr)}`,
        cause: bestErr,
      })
    }
  }
}

async function forAllAsync(name, { runs = 40, seed, shrink = noShrink, maxShrinkSteps = 20 } = {}, gen, prop) {
  const baseSeed = seed ?? hashStringSeed(name)
  for (let i = 0; i < runs; i += 1) {
    const caseSeed = (baseSeed + Math.imul(i + 1, 2654435761)) >>> 0
    const rng = createRng(caseSeed)
    const input = gen(rng, i)
    try {
      await prop(input, i)
    } catch (origErr) {
      let bestInput = input
      let bestErr = origErr
      let shrinkSteps = 0
      let improved = true
      while (improved && shrinkSteps < maxShrinkSteps) {
        improved = false
        for (const cand of shrink(bestInput)) {
          if (shrinkSteps >= maxShrinkSteps) break
          try {
            await prop(cand, i)
          } catch (candErr) {
            bestInput = cand
            bestErr = candErr
            shrinkSteps += 1
            improved = true
            break
          }
        }
      }
      throw new assert.AssertionError({
        message:
          `[PROPERTY FAILED] ${name}\n` +
          `  baseSeed=${baseSeed} caseIndex=${i}/${runs} caseSeed=${caseSeed} shrinkSteps=${shrinkSteps}\n` +
          `  originalInput=${safeFormat(input)}\n` +
          `  minimalCounterexample=${safeFormat(bestInput)}\n` +
          `  error=${bestErr?.message || String(bestErr)}`,
        cause: bestErr,
      })
    }
  }
}

// ============================================================================
// Shared Pure Fixtures & XML Helpers
// ============================================================================

function inTmp(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function inTmpAsync(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function makeTinyPng(w = 6, h = 6, rgb = [30, 58, 138]) {
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[n] = c >>> 0
  }
  const crc32 = (b) => {
    let c = 0xffffffff
    for (let i = 0; i < b.length; i += 1) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const t = Buffer.from(type, 'ascii')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc(h * (1 + w * 3))
  for (let y = 0; y < h; y += 1) {
    raw[y * (1 + w * 3)] = 0
    for (let x = 0; x < w; x += 1) {
      const o = y * (1 + w * 3) + 1 + x * 3
      raw[o] = rgb[0]
      raw[o + 1] = rgb[1]
      raw[o + 2] = rgb[2]
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const TINY_PNG = makeTinyPng(8, 8, [14, 116, 144])
const TINY_PNG_URI = 'data:image/png;base64,' + TINY_PNG.toString('base64')
const TINY_WEBP = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=', 'base64')
const TINY_SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#0E7490"/></svg>', 'utf8')

const NS_DECLS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const REL_OPEN = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'

function makeThemeXml(name, { accent1 = '0B4F8A', accent2 = 'D97706', dk1 = '0F172A', lt1 = 'FFFFFF' } = {}) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${name}">
  <a:themeElements>
    <a:clrScheme name="${name}">
      <a:dk1><a:srgbClr val="${dk1}"/></a:dk1>
      <a:lt1><a:srgbClr val="${lt1}"/></a:lt1>
      <a:dk2><a:srgbClr val="1E293B"/></a:dk2>
      <a:lt2><a:srgbClr val="F1F5F9"/></a:lt2>
      <a:accent1><a:srgbClr val="${accent1}"/></a:accent1>
      <a:accent2><a:srgbClr val="${accent2}"/></a:accent2>
      <a:accent3><a:srgbClr val="0D9488"/></a:accent3>
      <a:accent4><a:srgbClr val="7C3AED"/></a:accent4>
      <a:accent5><a:srgbClr val="DC2626"/></a:accent5>
      <a:accent6><a:srgbClr val="475569"/></a:accent6>
      <a:hlink><a:srgbClr val="${accent1}"/></a:hlink>
      <a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="${name}">
      <a:majorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="${name}">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="92000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:shade val="85000"/></a:schemeClr></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`
}

function parseSpBoxes(slideXml) {
  const shapes = []
  const re = /<p:sp\b[^>]*>[\s\S]*?<p:cNvPr\s+id="(\d+)"\s+name="([^"]*)"[\s\S]*?<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"\s*\/>\s*<a:ext\s+cx="(\d+)"\s+cy="(\d+)"\s*\/>[\s\S]*?<\/p:sp>/g
  for (const m of slideXml.matchAll(re)) {
    const texts = [...m[0].matchAll(/<a:t>([^<]*)<\/a:t>/g)]
      .map((t) => t[1].replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))
      .join('')
    const solidFill = /<p:spPr>[\s\S]*?<a:solidFill><a:srgbClr\s+val="([0-9A-Fa-f]{6})"/.exec(m[0])?.[1] || ''
    const runColor = /<a:rPr[^>]*>[\s\S]*?<a:solidFill><a:srgbClr\s+val="([0-9A-Fa-f]{6})"/.exec(m[0])?.[1] || ''
    shapes.push({
      id: m[1],
      name: m[2],
      x: Number(m[3]) / 914400,
      y: Number(m[4]) / 914400,
      w: Number(m[5]) / 914400,
      h: Number(m[6]) / 914400,
      text: texts,
      fill: solidFill ? '#' + solidFill.toUpperCase() : '',
      fg: runColor ? '#' + runColor.toUpperCase() : '',
    })
  }
  return shapes
}

const CJK_WORDS = ['智能体', '架构', '协同', '交付', '效率', '核心', '指标', '增长', '成本', '延迟', '集群', '调度', '策略', '治理', '安全', '验证', '模型', '算力', '吞吐', '系统']
const EN_WORDS = ['Agent', 'Mesh', 'Latency', 'Cluster', 'Margin', 'Growth', 'Router', 'Pipeline', 'Kernel', 'Memory', 'Cache', 'Verify', 'Budget', 'Design', 'Scale', 'Target', 'Metric', 'Rollout']

function genCjkPhrase(rng, minW, maxW) {
  const n = rng.int(minW, maxW)
  let out = ''
  for (let i = 0; i < n; i += 1) out += rng.pick(CJK_WORDS)
  return out
}

function genEnPhrase(rng, minW, maxW) {
  const n = rng.int(minW, maxW)
  const parts = []
  for (let i = 0; i < n; i += 1) parts.push(rng.pick(EN_WORDS))
  return parts.join(' ')
}

function assertEcmaSpPrOrder(xml, label) {
  const orderOf = (tag) => {
    if (tag === 'a:xfrm') return 1
    if (tag === 'a:custGeom' || tag === 'a:prstGeom') return 2
    if (['a:noFill', 'a:solidFill', 'a:gradFill', 'a:blipFill', 'a:pattFill', 'a:grpFill'].includes(tag)) return 3
    if (tag === 'a:ln') return 4
    if (tag === 'a:effectLst' || tag === 'a:effectDag') return 5
    if (tag === 'a:scene3d') return 6
    if (tag === 'a:sp3d') return 7
    if (tag === 'a:extLst') return 8
    return -1
  }
  for (const spPr of findBalancedElements(xml, 'p:spPr')) {
    if (spPr.selfClosing) continue
    let depth = 0
    let maxOrd = 0
    const tokenRe = /<(\/?)([a-zA-Z_][\w.-]*:[a-zA-Z_][\w.-]*)\b[^>]*?(\/?)>/g
    for (const m of spPr.innerXml.matchAll(tokenRe)) {
      const isClose = m[1] === '/'
      const tag = m[2]
      const isSelf = m[3] === '/'
      if (!isClose && depth === 0) {
        const ord = orderOf(tag)
        if (ord > 0) {
          assert.ok(ord >= maxOrd, `${label}: <p:spPr> out-of-order child <${tag}> after rank ${maxOrd}`)
          maxOrd = ord
        }
      }
      if (!isClose && !isSelf) depth += 1
      else if (isClose) depth = Math.max(0, depth - 1)
    }
  }
}

// ============================================================================
// TRACK A: Visual / Layout / Typography / Rendering Parity
// ============================================================================

test('A1 [v1.0.0/v1.0.5]: CJK/Western HTML removes ch-truncation traps, computeTextFit multi-line CJK safety, angle brackets & win32 PingFang mapping', () => {
  // 1. HTML CJK/Western parity across randomized themes, langs & titles
  forAll(
    'A1-html-no-ch-cap',
    { runs: 60 },
    (rng) => ({
      theme: rng.pick(THEME_IDS),
      lang: rng.bool() ? 'zh' : 'en',
      title: rng.bool() ? genCjkPhrase(rng, 4, 9) : genEnPhrase(rng, 3, 7),
      statement: rng.bool() ? genCjkPhrase(rng, 5, 11) : genEnPhrase(rng, 4, 8),
    }),
    ({ theme, lang, title, statement }) => {
      const html = renderHtml(
        {
          title,
          theme,
          language: lang,
          slides: [
            { layout: 'cover', variant: 'keynote-glow', title, subtitle: statement },
            { layout: 'statement', title: statement },
            { layout: 'bullets', title, bullets: [statement, title] },
          ],
        },
        resolveTheme(theme),
        resolveLanguage(lang),
      )
      assert.doesNotMatch(html, /max-width:\s*(?:22|24|26|28|34|52|64)ch\b/, 'Latin-only ch cap leaked into HTML')
      assert.match(html, /:is\(html:lang\(zh\),html:lang\(ja\),html:lang\(ko\)\)\s+\.slide-header h2/)
      assert.match(html, /line-break:strict/)
      assert.match(html, /text-wrap:balance/)
    },
  )

  // 2. computeTextFit monotonicity & multi-line CJK vertical safety without shrinking 1-line titles
  forAll(
    'A1-computeTextFit-cjk',
    { runs: 120 },
    (rng) => ({
      shortTitle: genCjkPhrase(rng, 4, 7),
      extraChunk: genCjkPhrase(rng, 6, 12),
      cardW: Number(rng.float(3.2, 5.4).toFixed(2)),
      cardH: Number(rng.float(1.2, 2.2).toFixed(2)),
      paraCount: rng.int(3, 5),
      paraLen: rng.int(6, 12),
    }),
    ({ shortTitle, extraChunk, cardW, cardH, paraCount, paraLen }) => {
      const fit1 = computeTextFit(shortTitle, { w: 12.09, h: 0.95 }, 'slideTitle')
      assert.ok(Number.isFinite(fit1.fontPt) && fit1.fontPt >= 20 && fit1.fontPt <= 27)
      if (fit1.lines === 1) {
        assert.equal(fit1.fontPt, 27, 'single-line CJK title must stay at 27pt')
      }
      const longer = shortTitle + extraChunk + extraChunk
      const fitLong = computeTextFit(longer, { w: 12.09, h: 0.95 }, 'slideTitle')
      assert.ok(fitLong.fontPt <= fit1.fontPt, `fontPt must be non-increasing: ${fitLong.fontPt} > ${fit1.fontPt}`)

      const cjkParas = Array.from({ length: paraCount }, () => '中文'.repeat(paraLen))
      const latinParas = Array.from({ length: paraCount }, () => 'WW'.repeat(paraLen))
      const cjkFit = computeTextFit(cjkParas, { w: cardW, h: cardH }, 'cardBody')
      const latinFit = computeTextFit(latinParas, { w: cardW, h: cardH }, 'cardBody')
      assert.ok(cjkFit.lines >= 3)
      assert.ok(Number.isFinite(cjkFit.fontPt) && cjkFit.fontPt >= 13.5 && cjkFit.fontPt <= 15)
      // Since CJK adds 1.07x vertical safety at >=3 lines and em width 1.02 vs 0.66, CJK fontPt <= Latin
      assert.ok(cjkFit.fontPt <= latinFit.fontPt + 1e-6)
    },
  )

  // 3. Angle bracket generics preserved while HTML tags stripped + win32 PingFang SC mapping
  forAll(
    'A1-angle-brackets-and-font',
    { runs: 80 },
    (rng) => ({
      generic: `${rng.pick(['Map', 'Promise', 'Record', 'Array'])}<${rng.pick(['K,V', 'T', 'string,number', 'Array<T>'])}>`,
      tag: rng.pick(['b', 'i', 'span', 'script', 'strong']),
      inner: genEnPhrase(rng, 1, 3),
    }),
    ({ generic, tag, inner }) => {
      const cleaned = cleanRichText(`Use ${generic} with <${tag}>${inner}</${tag}>`)
      assert.ok(cleaned.includes(generic), `generic ${generic} corrupted in "${cleaned}"`)
      assert.ok(!cleaned.includes(`<${tag}>`) && !cleaned.includes(`</${tag}>`))
      assert.ok(cleaned.includes(inner))

      const stripped = stripInlineMarkdown(`Type ${generic} and <${tag}>${inner}</${tag}>`)
      assert.ok(stripped.includes(generic), `generic ${generic} corrupted in stripInlineMarkdown`)
      assert.equal(pptxFontName('PingFang SC', 'win32'), 'Microsoft YaHei')
      assert.equal(pptxFontName('PingFang SC', 'darwin'), 'PingFang SC')
    },
  )
})

test('A2 [v1.0.0]: code slide <a:spcPts> zero-overflow across 1-22 mixed CJK/ASCII lines & lossless tokenization', () => {
  const LANGS = ['yaml', 'ts', 'py', 'sql', 'go', 'rust', 'sh', 'json']
  const theme = resolveTheme('stripe-craft')
  const langObj = resolveLanguage('zh')

  forAll(
    'A2-code-spcPts-zero-overflow',
    { runs: 70 },
    (rng) => {
      const lineCount = rng.int(1, 22)
      const codeLang = rng.pick(LANGS)
      const withSplit = rng.bool(0.35)
      const withTakeaway = rng.bool(0.6)
      const lines = Array.from({ length: lineCount }, (_, idx) => {
        const cjk = rng.bool(0.6) ? genCjkPhrase(rng, 2, 5) : ''
        const ascii = `step_${idx + 1}: "${genEnPhrase(rng, 1, 3)}" // ${cjk || 'ok'}`
        return rng.bool(0.5) ? `  ${ascii}` : `const v${idx} = ${rng.int(1, 999)} // ${cjk || 'val'}`
      })
      return { lineCount, codeLang, withSplit, withTakeaway, code: lines.join('\n') }
    },
    ({ lineCount, codeLang, withSplit, withTakeaway, code }) => {
      // Lossless tokenization property
      for (const line of code.split('\n')) {
        const toks = tokenizeCodeLine(line, codeLang)
        const joined = toks.map((t) => t.value).join('')
        if (line.length > 0) assert.equal(joined, line, 'tokenizeCodeLine must preserve exact characters')
      }

      const slide = {
        layout: 'code',
        title: `配置示例 ${lineCount} 行验证`,
        language: codeLang,
        filename: `pipeline.${codeLang}`,
        code,
        ...(withTakeaway ? { takeaway: '代码窗行距严格收敛在圆角框内部。' } : {}),
        ...(withSplit ? { items: [{ tag: '01', title: '特性', text: '零溢出' }, { tag: '02', title: '高亮', text: '原生多色' }] } : {}),
      }
      const manifest = { title: 'Code Prop', theme: 'stripe-craft', language: 'zh', motion: false, slides: [slide] }

      const pptxBuf = buildPptx(manifest, theme, langObj)
      const zip = unzipSync(new Uint8Array(pptxBuf))
      const xml = strFromU8(zip['ppt/slides/slide1.xml'])
      const contentMatch = xml.match(/name="Code Content"[\s\S]*?<a:off x="\d+" y="(\d+)"\/><a:ext cx="\d+" cy="(\d+)"[\s\S]*?<\/p:sp>/)
      assert.ok(contentMatch, 'Code Content shape must be emitted')
      const contentXml = contentMatch[0]
      const contentHPt = Number(contentMatch[2]) / 12700
      assert.doesNotMatch(contentXml, /<a:spcPct\b/, 'Code Content must NEVER use renderer-drifting <a:spcPct>')

      const spcMatches = [...contentXml.matchAll(/<a:spcPts val="(\d+)"\/>/g)]
      assert.equal(spcMatches.length, lineCount, `expected ${lineCount} <a:spcPts> paragraphs, got ${spcMatches.length}`)
      const lineHPt = Number(spcMatches[0][1]) / 100
      const totalCodeHPt = lineHPt * lineCount
      assert.ok(
        totalCodeHPt <= contentHPt + 0.01,
        `Code overflow: ${lineCount} lines * ${lineHPt}pt = ${totalCodeHPt.toFixed(2)}pt > box ${contentHPt.toFixed(2)}pt`,
      )

      const html = renderHtml(manifest, theme, langObj)
      assert.match(html, /--code-fs:\d+(?:\.\d+)?px;--code-lh:\d+(?:\.\d+)?/)
      assert.match(html, /\.code-window\{[^}]*min-height:0/)
    },
  )
})

test('A3 [v1.0.0/v1.0.1/v1.0.5]: Mermaid U-channel back-edge routing, PPTX node attachment, hexagon/parallelogram & custom fill contrast', () => {
  const LIGHT_FILLS = ['#FEF08A', '#E0F2FE', '#DCFCE7', '#FCE7F3', '#F1F5F9', '#FFFFFF', '#FDE68A']
  const DARK_FILLS = ['#0F172A', '#1E3A8A', '#7C2D12', '#14532D', '#4C1D95', '#111827']
  const theme = resolveTheme('stripe-craft')
  const langObj = resolveLanguage('en')

  forAll(
    'A3-mermaid-routing-shapes-contrast',
    { runs: 60 },
    (rng) => {
      const dir = rng.pick(['LR', 'RL', 'TD', 'BT'])
      const n = rng.int(4, 6)
      const backFrom = rng.int(2, n - 1)
      const backTo = rng.int(0, backFrom - 2)
      const lightFill = rng.pick(LIGHT_FILLS)
      const darkFill = rng.pick(DARK_FILLS)
      return { dir, n, backFrom, backTo, lightFill, darkFill }
    },
    ({ dir, n, backFrom, backTo, lightFill, darkFill }, idx) => {
      const ids = Array.from({ length: n }, (_, k) => String.fromCharCode(65 + k))
      const nodeDecls = ids.map((id, k) => {
        if (k === 0) return `${id}{{Hex${id}}}`
        if (k === 1) return `${id}[/Para${id}/]`
        if (k === 2) return `${id}([Pill${id}])`
        return `${id}[Node${id}]`
      })
      const chain = nodeDecls.join(' --> ')
      const src = [
        `flowchart ${dir}`,
        `  ${chain}`,
        `  ${ids[backFrom]} -->|Retry| ${ids[backTo]}`,
        `  style ${ids[0]} fill:${lightFill},stroke:#475569`,
        `  style ${ids[1]} fill:${darkFill},stroke:#94A3B8`,
      ].join('\n')

      const model = layoutMermaidFlowchart(src, { x: 0.62, y: 1.86, w: 12.09, h: 4.4 })
      const backEdge = model.edges.find((e) => e.from === ids[backFrom] && e.to === ids[backTo])
      assert.ok(backEdge, 'feedback back-edge must exist')
      assert.equal(backEdge.connectorPreset, 'routedPolyline')
      assert.equal(backEdge.waypoints?.length, 4, 'back-edge must route via 4 U-channel waypoints')

      // Check outer channel segment (wp[1] -> wp[2]) never crosses any intermediate node
      const p1 = backEdge.waypoints[1]
      const p2 = backEdge.waypoints[2]
      const horizontal = Math.abs(p1.y - p2.y) < 0.02
      for (const node of model.nodes) {
        if (node.id === backEdge.from || node.id === backEdge.to) continue
        if (horizontal) {
          const minX = Math.min(p1.x, p2.x)
          const maxX = Math.max(p1.x, p2.x)
          const overlapsX = node.x < maxX - 0.02 && node.x + node.w > minX + 0.02
          const hitsY = p1.y >= node.y - 0.02 && p1.y <= node.y + node.h + 0.02
          assert.ok(!(overlapsX && hitsY), `LR/RL back-edge crossed node ${node.id}`)
        } else {
          const minY = Math.min(p1.y, p2.y)
          const maxY = Math.max(p1.y, p2.y)
          const overlapsY = node.y < maxY - 0.02 && node.y + node.h > minY + 0.02
          const hitsX = p1.x >= node.x - 0.02 && p1.x <= node.x + node.w + 0.02
          assert.ok(!(overlapsY && hitsX), `TD/BT back-edge crossed node ${node.id}`)
        }
      }

      // HTML preserves hexagon & parallelogram geometry and accessible ink on custom light/dark fills
      const html = renderMermaidHtml({ layout: 'mermaid', mermaid: src }, idx)
      assert.match(html, /<polygon class="mm-node mm-shape-hexagon/)
      assert.match(html, /<polygon class="mm-node mm-shape-parallelogram/)
      const expectedLightInk = bestContrastInk(lightFill)
      const expectedDarkInk = bestContrastInk(darkFill)
      assert.ok(contrastRatio(lightFill, expectedLightInk) >= 4.5)
      assert.ok(contrastRatio(darkFill, expectedDarkInk) >= 4.5)
      assert.ok(html.includes(`style="fill:${expectedLightInk}"`), `light fill ${lightFill} must use ${expectedLightInk} text`)
      assert.ok(html.includes(`style="fill:${expectedDarkInk}"`), `dark fill ${darkFill} must use ${expectedDarkInk} text`)

      // PPTX routed connector node attachment (sample first 16 runs to stay super fast)
      if (idx < 16) {
        const pptxBuf = buildPptx(
          { title: 'Mermaid Anchors', theme: 'stripe-craft', language: 'en', motion: false, slides: [{ layout: 'mermaid', title: 'Flow', mermaid: src }] },
          theme,
          langObj,
        )
        const xml = strFromU8(unzipSync(new Uint8Array(pptxBuf))['ppt/slides/slide1.xml'])
        const fromId = new RegExp(`<p:cNvPr id="(\\d+)" name="Mermaid Node ${ids[backFrom]}"`).exec(xml)?.[1]
        const toId = new RegExp(`<p:cNvPr id="(\\d+)" name="Mermaid Node ${ids[backTo]}"`).exec(xml)?.[1]
        assert.ok(fromId && toId)
        const segRe = new RegExp(`name="Mermaid Edge ${ids[backFrom]}-&gt;${ids[backTo]} Seg [123]"\\/>([\\s\\S]*?)<\\/p:cxnSp>`, 'g')
        const segments = [...xml.matchAll(segRe)]
        assert.equal(segments.length, 3)
        assert.match(segments[0][1], new RegExp(`<a:stCxn id="${fromId}" idx="[0-3]"/>`))
        assert.doesNotMatch(segments[0][1], /<a:endCxn\b/)
        assert.doesNotMatch(segments[1][1], /<a:(?:stCxn|endCxn)\b/)
        assert.doesNotMatch(segments[2][1], /<a:stCxn\b/)
        assert.match(segments[2][1], new RegExp(`<a:endCxn id="${toId}" idx="[0-3]"/>`))
        assert.match(segments[2][1], /<a:tailEnd type="triangle"/)
      }
    },
  )
})

test('A4 [v0.37.0/#125-5]: kpi title || tag || label fallback across grid/spotlight in HTML & PPTX + 年 unit extraction', () => {
  const theme = resolveTheme('stripe-craft')
  const langObj = resolveLanguage('zh')

  forAll(
    'A4-kpi-label-fallback',
    { runs: 50 },
    (rng) => {
      const variant = rng.bool() ? 'grid' : 'spotlight'
      const count = rng.int(2, 4)
      const items = Array.from({ length: count }, (_, k) => {
        const keyField = rng.pick(['title', 'tag', 'label'])
        const token = `KPI_${k}_${rng.int(100, 999)}`
        return {
          expected: token,
          item: {
            [keyField]: token,
            value: String(rng.int(10, 999)),
            unit: rng.pick(['%', 'ms', 'x', '亿']),
            delta: `+${rng.int(1, 80)}%`,
            status: rng.pick(['positive', 'accent']),
          },
        }
      })
      const years = rng.int(1, 25)
      return { variant, items, years }
    },
    ({ variant, items, years }) => {
      const manifest = {
        title: 'KPI Fallback',
        theme: 'stripe-craft',
        language: 'zh',
        motion: false,
        slides: [{ layout: 'kpi', variant, title: '核心指标总览', items: items.map((x) => x.item) }],
      }
      const html = renderHtml(manifest, theme, langObj)
      const xml = strFromU8(unzipSync(new Uint8Array(buildPptx(manifest, theme, langObj)))['ppt/slides/slide1.xml'])
      for (const { expected } of items) {
        assert.ok(html.includes(expected), `HTML kpi[${variant}] missing ${expected}`)
        assert.ok(xml.includes(expected), `PPTX kpi[${variant}] missing ${expected}`)
      }
      const norm = normalizeSlideItems([`${years} 年：核心架构团队深耕`], 'kpi')
      assert.equal(norm[0].value, `${years} 年`)
    },
  )
})

test('A5 [v0.37.0/v1.0.5]: waterfall auto-total baseline grounding & near-zero negative bar label clearance', () => {
  const theme = resolveTheme('consulting')
  const langObj = resolveLanguage('zh')

  forAll(
    'A5-waterfall-baseline-and-clearance',
    { runs: 80 },
    (rng) => {
      const start = rng.int(200, 600)
      const d1 = -rng.int(Math.floor(start * 0.35), Math.floor(start * 0.48))
      const d2 = -rng.int(Math.floor(start * 0.25), Math.floor(start * 0.35))
      const remAfter2 = start + d1 + d2
      const finalTotal = rng.int(8, Math.max(10, Math.min(35, Math.floor(remAfter2 * 0.4))))
      const d3 = -(remAfter2 - finalTotal)
      const endLabel = rng.pick(['2026 EBITDA', 'NOVA', 'Final Latency', 'Net Result', 'Q4 Ending'])
      return { start, d1, d2, d3, finalTotal, endLabel }
    },
    ({ start, d1, d2, d3, finalTotal, endLabel }, idx) => {
      const chart = {
        kind: 'waterfall',
        unit: 'ms',
        categories: ['Start', 'Step1', 'Step2', 'NearZero', endLabel],
        series: [{ name: 'Bridge', values: [start, d1, d2, d3, finalTotal] }],
      }
      // 1. Auto-detects final running sum total bar even without explicit totalIndices
      const geom = computeWaterfallGeometry(chart)
      const last = geom.bars.at(-1)
      assert.equal(last.isTotal, true, `last bar "${endLabel}" must auto-detect as total`)
      assert.equal(last.start, 0, 'total bar must ground at baseline 0')
      assert.equal(last.end, finalTotal)
      assert.equal(last.label, String(finalTotal))

      // 2. HTML SVG: near-zero negative bar label clears X-axis (y < 344) and final total has no leading '+'
      const svg = renderChartSvg(chart, theme)
      assert.doesNotMatch(svg, new RegExp(`>\\+${finalTotal}<`))
      const negLabelEsc = String(d3).replace('-', '\\-')
      const m = new RegExp(`<text[^>]*y="([0-9.]+)"[^>]*>${negLabelEsc}<\\/text>`).exec(svg)
      assert.ok(m, `SVG missing near-zero negative label ${d3}`)
      assert.ok(Number(m[1]) < 344, `SVG label ${d3} at y=${m[1]} collided with X-axis`)

      // 3. PPTX near-zero negative bar label clearance (sample 16 runs)
      if (idx < 16) {
        const pptxBuf = buildPptx(
          {
            title: 'WF',
            theme: 'consulting',
            language: 'zh',
            motion: false,
            slides: [{ layout: 'chart', title: 'Bridge', chart: { ...chart, totalIndices: [0, 4] } }],
          },
          theme,
          langObj,
        )
        const xml = strFromU8(unzipSync(new Uint8Array(pptxBuf))['ppt/slides/slide1.xml'])
        const val4 = /name="Waterfall Value 4"[\s\S]*?<a:off x="\d+" y="(\d+)"/.exec(xml)
        const cat4 = /name="Waterfall Category 4"[\s\S]*?<a:off x="\d+" y="(\d+)"/.exec(xml)
        assert.ok(val4 && cat4)
        assert.ok(
          Number(val4[1]) + 185000 < Number(cat4[1]),
          `PPTX Waterfall Value 4 (${val4[1]}) collided with Category 4 (${cat4[1]})`,
        )
      }
    },
  )
})

test('A6 [v1.0.5]: China 7-hub map assigns distinct YRD/GBA coordinates & zero label collisions in HTML SVG and PPTX', () => {
  const HUB_POOL = ['上海', '杭州', '南京', '武汉', '深圳', '香港', '北京', '成都', '西安', '重庆', '沈阳', '广州']
  const theme = resolveTheme('exec-jilan')
  const langObj = resolveLanguage('zh')

  forAll(
    'A6-china-map-zero-collision',
    { runs: 50 },
    (rng) => {
      // Always include dense East/South clusters plus random extra hubs to total 7
      const core = ['上海', '杭州', '南京', '深圳', '香港']
      const extras = rng.sample(HUB_POOL.filter((c) => !core.includes(c)), 2)
      const cities = rng.shuffle([...core, ...extras])
      return cities.map((city, k) => ({
        title: city,
        value: `${rng.int(15, 98)} EFLOPS`,
        status: k === 0 ? 'accent' : 'neutral',
      }))
    },
    (items, idx) => {
      const slide = { layout: 'map', variant: 'china', title: '全国算力枢纽分布', items }
      const model = computeMapModel(slide, false)
      assert.equal(model.mode, 'china')
      assert.equal(model.regions.length, 7)

      // Dense YRD & GBA pairs must not collapse to identical coordinates
      const byName = new Map(model.regions.map((r) => [r.title, r]))
      for (const [a, b] of [['上海', '杭州'], ['上海', '南京'], ['杭州', '南京'], ['深圳', '香港']]) {
        const ra = byName.get(a)
        const rb = byName.get(b)
        const dist = Math.hypot(ra.x - rb.x, ra.y - rb.y)
        assert.ok(dist >= 1.5, `${a} & ${b} collapsed to (${ra.x},${ra.y}) vs (${rb.x},${rb.y})`)
      }

      const manifest = { title: 'Map', theme: 'exec-jilan', language: 'zh', motion: false, slides: [slide] }
      const html = renderHtml(manifest, theme, langObj)
      const svgRects = [...html.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="1\d\.\d"/g)]
        .map((m) => ({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }))
      assert.equal(svgRects.length, 7)
      for (let i = 0; i < svgRects.length; i += 1) {
        for (let j = i + 1; j < svgRects.length; j += 1) {
          const a = svgRects[i]
          const b = svgRects[j]
          const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
          const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
          assert.ok(ox <= 1 || oy <= 1, `HTML Map pills overlap: #${i} vs #${j} (${ox.toFixed(1)}x${oy.toFixed(1)})`)
        }
      }

      if (idx < 20) {
        const xml = strFromU8(unzipSync(new Uint8Array(buildPptx(manifest, theme, langObj)))['ppt/slides/slide1.xml'])
        const tags = parseSpBoxes(xml).filter((s) => s.name.startsWith('Map Tag '))
        assert.equal(tags.length, 7)
        for (let i = 0; i < tags.length; i += 1) {
          for (let j = i + 1; j < tags.length; j += 1) {
            const a = tags[i]
            const b = tags[j]
            const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
            const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
            assert.ok(ox <= 0.02 || oy <= 0.02, `PPTX Map tags overlap: ${a.text} vs ${b.text}`)
          }
        }
      }
    },
  )
})

test('A7a [v1.0.5/v1.1.0]: WCAG contrast >= 4.5:1 across all 24 built-in themes & dark comparison headers', () => {
  assert.equal(THEME_IDS.length, 24, 'expected 24 built-in themes')
  for (const id of THEME_IDS) {
    const t = resolveTheme(id)
    assert.ok(contrastRatio(t.palette.bg, t.palette.fg) >= 4.5, `${id} bg/fg < 4.5`)
    assert.ok(contrastRatio(t.palette.panel, t.palette.fg) >= 4.5, `${id} panel/fg < 4.5`)
    assert.ok(contrastRatio(t.palette.bg, t.palette.muted) >= 4.5, `${id} bg/muted < 4.5`)
    assert.ok(contrastRatio(t.tokens.surface1, t.tokens.inkPrimary) >= 4.5, `${id} surface1/inkPrimary < 4.5`)
    assert.ok(contrastRatio(t.tokens.surface1, t.tokens.inkSecondary) >= 4.5, `${id} surface1/inkSecondary < 4.5`)
    assert.ok(contrastRatio(t.tokens.surface1, t.tokens.inkMuted) >= 4.5, `${id} surface1/inkMuted < 4.5`)
    assert.ok(contrastRatio(t.tokens.surface1, t.tokens.accentText) >= 4.5, `${id} surface1/accentText < 4.5`)
    assert.ok(
      contrastRatio(t.palette.accent, t.tokens.inkOnAccent) >= 4.5,
      `${id} accent (${t.palette.accent}) / inkOnAccent (${t.tokens.inkOnAccent}) CR=${contrastRatio(t.palette.accent, t.tokens.inkOnAccent).toFixed(3)} < 4.5`,
    )
  }

  // Dark themes comparison[do-dont] & comparison[versus] headers >= 4.5:1
  const langEn = resolveLanguage('en')
  for (const id of THEME_IDS) {
    const t = resolveTheme(id)
    if (!t.dark) continue
    const pptxBuf = buildPptx(
      {
        title: 'Dark Comp',
        theme: id,
        language: 'en',
        motion: false,
        slides: [
          {
            layout: 'comparison',
            variant: 'do-dont',
            title: 'Guardrails',
            items: [{ title: 'DO', bullets: ['A'] }, { title: "DON'T", bullets: ['B'] }],
          },
          {
            layout: 'comparison',
            variant: 'versus',
            title: 'Versus',
            items: [{ title: 'Old', bullets: ['A'] }, { title: 'New', bullets: ['B'] }],
          },
        ],
      },
      t,
      langEn,
    )
    const zip = unzipSync(new Uint8Array(pptxBuf))
    for (const sName of ['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml']) {
      for (const box of parseSpBoxes(strFromU8(zip[sName])).filter((s) => s.name.startsWith('Comparison Header'))) {
        if (box.fill && box.fg) {
          assert.ok(
            contrastRatio(box.fill, box.fg) >= 4.5,
            `${id} ${sName} ${box.name} (${box.fill}/${box.fg}) CR=${contrastRatio(box.fill, box.fg).toFixed(2)} < 4.5`,
          )
        }
      }
    }
  }
})

test('A7b [v1.0.5/v1.1.0]: ensureContrast achieves WCAG >= 4.5:1 across arbitrary RGB pairs', () => {
  forAll(
    'A7b-ensureContrast-arbitrary-rgb',
    {
      runs: 180,
      *shrink({ fg, bg }) {
        for (const nb of shrinkHexColor(bg)) yield { fg, bg: nb }
        for (const nf of shrinkHexColor(fg)) yield { fg: nf, bg }
      },
    },
    (rng) => ({ fg: rng.hexColor(), bg: rng.hexColor() }),
    ({ fg, bg }) => {
      const ink = bestContrastInk(bg)
      const alt = ink === '#FFFFFF' ? '#0F172A' : '#FFFFFF'
      assert.ok(contrastRatio(bg, ink) >= contrastRatio(bg, alt) - 1e-9, 'bestContrastInk must choose higher contrast')
      const bwInk = bestContrastInk(bg, '#FFFFFF', '#000000')
      assert.ok(contrastRatio(bg, bwInk) >= 4.5, 'pure B/W contrast ink must always reach >= 4.5:1')

      const adj = ensureContrast(fg, bg, 4.5)
      const cr = contrastRatio(adj, bg)
      assert.ok(cr >= 4.49, `ensureContrast(${fg}, ${bg}, 4.5) returned ${adj} with CR=${cr.toFixed(3)} < 4.5`)
    },
  )
})

test('A7c [v1.0.5/v1.1.0]: deriveBrandedTheme WCAG >= 4.5:1 across arbitrary branded colors & dark/light cover polarities', () => {
  forAll(
    'A7c-deriveBrandedTheme-arbitrary',
    {
      runs: 140,
      *shrink(v) {
        for (const nb of shrinkHexColor(v.backgroundColor)) yield { ...v, backgroundColor: nb }
        for (const np of shrinkHexColor(v.primaryColor)) yield { ...v, primaryColor: np }
      },
    },
    (rng) => ({
      baseTheme: rng.pick(THEME_IDS),
      backgroundColor: rng.hexColor(),
      primaryColor: rng.hexColor(),
      secondaryColor: rng.hexColor(),
      coverMode: rng.pick(['standard', 'inverted-accent']),
      coverBg: rng.hexColor(),
    }),
    ({ baseTheme, backgroundColor, primaryColor, secondaryColor, coverMode, coverBg }) => {
      const derived = deriveBrandedTheme(baseTheme, { backgroundColor, primaryColor, secondaryColor, coverMode, coverBg })
      assert.equal(derived.dark, relativeLuminance(derived.palette.bg) < 0.42)
      assert.equal(derived.tokens.coverMode, coverMode)
      if (coverMode === 'inverted-accent') {
        assert.equal(derived.tokens.coverBg, coverBg.toUpperCase())
      } else {
        assert.equal(derived.tokens.coverBg, backgroundColor.toUpperCase())
      }
      assert.ok(
        contrastRatio(derived.palette.bg, derived.palette.fg) >= 4.5,
        `derived bg ${derived.palette.bg} / fg ${derived.palette.fg} CR=${contrastRatio(derived.palette.bg, derived.palette.fg).toFixed(3)} < 4.5`,
      )
      assert.ok(
        contrastRatio(derived.tokens.surface1, derived.tokens.inkMuted) >= 4.49,
        `derived surface1 ${derived.tokens.surface1} / inkMuted ${derived.tokens.inkMuted} CR=${contrastRatio(derived.tokens.surface1, derived.tokens.inkMuted).toFixed(3)} < 4.5`,
      )
      assert.ok(
        contrastRatio(derived.tokens.surface1, derived.tokens.accentText) >= 4.49,
        `derived surface1 ${derived.tokens.surface1} / accentText ${derived.tokens.accentText} CR=${contrastRatio(derived.tokens.surface1, derived.tokens.accentText).toFixed(3)} < 4.5`,
      )
    },
  )
})

test('A7d [v1.1.0]: adaptThemeForMasterSurface WCAG >= 4.5:1 across arbitrary dark/light/scrim corporate surfaces', () => {
  forAll(
    'A7d-adaptThemeForMasterSurface',
    {
      runs: 140,
      *shrink(v) {
        for (const nb of shrinkHexColor(v.bgColor)) yield { ...v, bgColor: nb }
      },
    },
    (rng) => ({
      baseTheme: rng.pick(THEME_IDS),
      bgColor: rng.hexColor(),
      dark: rng.bool(),
      needsScrim: rng.bool(),
    }),
    ({ baseTheme, bgColor, dark, needsScrim }) => {
      const adapted = adaptThemeForMasterSurface(resolveTheme(baseTheme), { dark, bgColor, needsScrim })
      const bg = adapted.tokens.canvas
      assert.equal(adapted.dark, dark)
      assert.ok(contrastRatio(bg, adapted.tokens.inkPrimary) >= 4.5, `master surface ${bg} / inkPrimary < 4.5`)
      assert.ok(contrastRatio(bg, adapted.tokens.inkSecondary) >= 4.5, `master surface ${bg} / inkSecondary < 4.5`)
      assert.ok(contrastRatio(bg, adapted.tokens.inkMuted) >= 4.5, `master surface ${bg} / inkMuted < 4.5`)
      assert.ok(contrastRatio(bg, adapted.tokens.accentText) >= 4.49, `master surface ${bg} / accentText < 4.5`)
    },
  )
})

test('A8 [v0.37.0/v1.0.5]: reveal="step" whole-card click-reveal grouping, 2D-math bullets timing & per-slide transitions', () => {
  const theme = resolveTheme('stripe-craft')
  const langObj = resolveLanguage('en')
  const TRANSITIONS = ['fade', 'push', 'wipe', 'cover', 'cut', 'none']

  forAll(
    'A8-step-reveal-and-transitions',
    { runs: 40 },
    (rng) => ({
      cardLayout: rng.pick(['kpi', 'cards', 'isometric']),
      cardCount: rng.int(2, 4),
      transition: rng.pick(TRANSITIONS),
      bulletCount: rng.int(2, 4),
    }),
    ({ cardLayout, cardCount, transition, bulletCount }) => {
      const items = Array.from({ length: cardCount }, (_, k) =>
        cardLayout === 'kpi'
          ? { title: `Metric ${k + 1}`, value: `${(k + 1) * 20}%`, delta: `+${k + 5}%`, text: `Gain ${k + 1}` }
          : { tag: `0${k + 1}`, title: `Pillar ${k + 1}`, text: `Detail ${k + 1}` },
      )
      const manifest = {
        title: 'Reveal & Transition',
        theme: 'stripe-craft',
        language: 'en',
        motion: true,
        slides: [
          {
            layout: cardLayout,
            ...(cardLayout === 'isometric' ? { variant: 'stack' } : {}),
            reveal: 'step',
            transition,
            title: 'Grouped Step Reveal',
            items,
          },
          {
            layout: 'bullets',
            title: 'Standard Bullets',
            bullets: Array.from({ length: bulletCount }, (_, k) => `Standard bullet ${k + 1}`),
          },
          {
            layout: 'bullets',
            title: '2D Math Bullets',
            bullets: [
              'Loss $\\frac{1}{N}\\sum_{i=1}^{N} L_i(\\theta)$ stays below 18ms suffix',
              'Bound $\\sqrt{\\sigma^2 + \\epsilon}$ holds globally suffix',
            ],
          },
        ],
      }
      const zip = unzipSync(new Uint8Array(buildPptx(manifest, theme, langObj)))
      const s1 = strFromU8(zip['ppt/slides/slide1.xml'])
      const s2 = strFromU8(zip['ppt/slides/slide2.xml'])
      const s3 = strFromU8(zip['ppt/slides/slide3.xml'])

      const clicks = (s1.match(/nodeType="clickEffect"/g) || []).length
      const withs = (s1.match(/nodeType="withEffect"/g) || []).length
      assert.equal(clicks, cardCount, `${cardLayout} with ${cardCount} cards must emit ${cardCount} clickEffect groups`)
      assert.ok(withs >= cardCount, `${cardLayout} must group child shapes via withEffect (got ${withs})`)

      if (transition === 'none') {
        assert.doesNotMatch(s1, /<p:transition\b/)
      } else {
        assert.match(s1, new RegExp(`<p:${transition}\\b`))
      }

      // Standard bullets emit pRg for each bullet
      for (let k = 0; k < bulletCount; k += 1) {
        assert.match(s2, new RegExp(`<p:txEl><p:pRg st="${k}" end="${k}"\\/><\\/p:txEl>`))
      }

      // 2D-math bullets preserve suffix text & emit <m:oMath + timing
      assert.match(s3, /stays below 18ms suffix/)
      assert.match(s3, /holds globally suffix/)
      assert.match(s3, /<m:oMath/)
      assert.match(s3, /<p:timing>[\s\S]*<p:bldLst>/)
    },
  )
})

test('A9 [v1.0.5]: brand logo SHA-256 deduplication across N slides & WebP safe PNG fallback in PPTX', async () => {
  await inTmpAsync('dsh-prop-dedup-', async (dir) => {
    const logoPath = join(dir, 'corp-logo.png')
    const webpPath = join(dir, 'hero.webp')
    writeFileSync(logoPath, TINY_PNG)
    writeFileSync(webpPath, TINY_WEBP)

    await forAllAsync(
      'A9-logo-dedup-and-webp',
      { runs: 7 },
      (rng) => ({
        bodyCount: rng.int(2, 6),
        includeWebp: rng.bool(0.7),
        theme: rng.pick(['consulting', 'stripe-craft', 'swiss', 'aurora-stage']),
      }),
      async ({ bodyCount, includeWebp, theme }, idx) => {
        const slides = [
          { layout: 'cover', title: `Dedup ${idx}`, subtitle: 'Sub' },
          ...Array.from({ length: bodyCount }, (_, k) => ({
            layout: 'bullets',
            title: `Point ${k + 1} delivers 20% gain`,
            bullets: [`Fact ${k + 1}`, `Detail ${k + 1}`],
          })),
          ...(includeWebp ? [{ layout: 'image-right', title: 'WebP Visual', image: webpPath, bullets: ['WebP ok'] }] : []),
          { layout: 'closing', title: 'Next Step', subtitle: 'Owner: PM' },
        ]
        const built = await buildDeckAsync({
          title: `Dedup ${idx}`,
          theme,
          outputDir: dir,
          fileName: `dedup-${idx}`,
          overwrite: true,
          smartLayout: false,
          autoUpgrade: false,
          selfRepair: false,
          brand: { name: 'Corp', logo: logoPath },
          slides,
        })
        const pptxBuf = readFileSync(built.pptxPath)
        const entries = unzipSync(new Uint8Array(pptxBuf))
        const media = Object.keys(entries).filter((k) => /^ppt\/media\//.test(k))
        assert.ok(!media.some((m) => m.endsWith('.webp')), 'PPTX must never contain raw .webp parts')
        const expectedMediaCount = includeWebp ? 2 : 1
        assert.equal(media.length, expectedMediaCount, `expected ${expectedMediaCount} deduplicated media parts, got ${media.join(', ')}`)
        if (includeWebp) {
          assert.ok(readFileSync(built.htmlPath, 'utf8').includes('data:image/webp;base64,'), 'HTML preserves original WebP')
        }
        const pres = await officeKit.loadPresentation(pptxBuf)
        assert.deepEqual(officeKit.validatePresentation(pres).filter((i) => i.severity === 'error'), [])
      },
    )
  })
})

test('A10 [v1.0.5/fixes]: EN gauge localization has zero CJK leakage & lang="en" PPTX never emits lang="zh-CN"', () => {
  const theme = resolveTheme('swiss')
  const langEn = resolveLanguage('en')

  forAll(
    'A10-en-gauge-and-lang-attr',
    { runs: 60 },
    (rng) => ({
      items: Array.from({ length: rng.int(1, 4) }, (_, k) => {
        const max = rng.int(100, 200)
        const target = rng.int(40, max)
        const actual = rng.int(10, max)
        return { title: `KR ${k + 1}`, actual, target, max, unit: rng.pick(['%', 'pts', 'ms']) }
      }),
    }),
    ({ items }, idx) => {
      const model = computeGaugeModel({ items }, true)
      for (const m of model) {
        assert.doesNotMatch(JSON.stringify(m), /[\u4e00-\u9fff]/, 'EN gauge model leaked Chinese characters')
        assert.match(m.delta, /of goal/i)
      }
      if (idx < 25) {
        const manifest = {
          title: 'EN Gauge Deck',
          theme: 'swiss',
          language: 'en',
          motion: false,
          slides: [
            { layout: 'cover', kicker: 'Q4', title: 'OKR Status', subtitle: 'English Only' },
            { layout: 'gauge', title: 'Target Attainment', items, notes: 'English speaker note' },
          ],
        }
        const zip = unzipSync(new Uint8Array(buildPptx(manifest, theme, langEn)))
        for (const [name, bytes] of Object.entries(zip)) {
          if (!/\.(xml|rels)$/.test(name)) continue
          const txt = strFromU8(bytes)
          assert.ok(!txt.includes('lang="zh-CN"'), `${name} emitted zh-CN for lang=en`)
          assert.doesNotMatch(txt, /目标|达标/, `${name} leaked Chinese gauge text`)
        }
      }
    },
  )
})

test('A11 [project-safety/fixes]: XML strips forbidden scalars while preserving Unicode & Markdown bullet pagination never drops items', () => {
  const FORBIDDEN_SCALARS = ['\u0000', '\u0007', '\u0008', '\u000B', '\u000C', '\u001B', '\uFFFE', '\uFFFF', '\uD800']
  const theme = resolveTheme('data')
  const langZh = resolveLanguage('zh')

  forAll(
    'A11-xml-scalar-sanitization',
    { runs: 60 },
    (rng) => {
      const bad1 = rng.pick(FORBIDDEN_SCALARS)
      const bad2 = rng.pick(FORBIDDEN_SCALARS)
      const word = genCjkPhrase(rng, 2, 4)
      return `${word} 🚀 A${bad1}B${bad2}C`
    },
    (text) => {
      const zip = unzipSync(
        new Uint8Array(
          buildPptx(
            { title: text, theme: 'data', language: 'zh', motion: false, slides: [{ layout: 'cover', title: text, notes: text }] },
            theme,
            langZh,
          ),
        ),
      )
      for (const [name, bytes] of Object.entries(zip)) {
        if (!/\.(xml|rels)$/.test(name)) continue
        assert.doesNotMatch(
          strFromU8(bytes),
          /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u,
          `${name} contains forbidden XML 1.0 scalar`,
        )
      }
    },
  )

  forAll(
    'A11-markdown-bullet-pagination-lossless',
    { runs: 60 },
    (rng) => {
      const count = rng.int(1, 18)
      const withHeading = rng.bool()
      const bullets = Array.from({ length: count }, (_, k) => `条目_${k + 1}_${rng.int(100, 999)}`)
      return { count, withHeading, bullets }
    },
    ({ withHeading, bullets }) => {
      const md = withHeading
        ? `# 主标题\n\n## 清单\n${bullets.map((b) => `- ${b}`).join('\n')}\n`
        : `前置引言句。\n\n${bullets.map((b) => `- ${b}`).join('\n')}\n`
      const deck = parseMarkdownDeck('主标题', md, 'zh')
      const kept = deck.slides.filter((s) => s.layout === 'bullets').flatMap((s) => s.bullets || [])
      for (const b of bullets) {
        assert.ok(kept.includes(b), `parseMarkdownDeck dropped bullet: ${b}`)
      }
      const closing = deck.slides.at(-1)
      if (closing?.layout === 'closing') {
        assert.equal(closing.subtitle, undefined, 'bare Markdown closing must not inject masked fake subtitle')
      }
    },
  )
})

// ============================================================================
// TRACK B: AI / Upgrader / Math / SLOP-01..15
// ============================================================================

test('B1 [v1.0.5]: numeric tokens (3,850 / % / currencies / units) preserved across upgradeWeakDeck, promoteMarkdownSlides & selfRepairDeck', () => {
  forAll(
    'B1-numeric-token-preservation',
    { runs: 100 },
    (rng) => {
      const thou = `${rng.int(1, 99)},${String(rng.int(100, 999))}`
      const dec = `${rng.int(1, 9)}.${rng.int(1, 9)}`
      const pct = `${rng.int(12, 98)}%`
      const usd = `$${rng.int(10, 95)}.${rng.int(1, 9)}M`
      const ms = `${rng.int(12, 85)}ms`
      const lang = rng.bool() ? 'zh' : 'en'
      return { thou, dec, pct, usd, ms, lang }
    },
    ({ thou, dec, pct, usd, ms, lang }) => {
      const rawSlides = [
        { layout: 'cover', title: lang === 'zh' ? '2026 年度经营复盘' : 'FY26 Operating Review' },
        {
          layout: 'bullets',
          title: lang === 'zh' ? '业绩情况' : 'Summary',
          bullets: [
            `全年合同额达到 ${thou} 万元，较去年同期显著增长并提前达成目标`,
            `新客交付周期从 ${dec} 天压缩至 4 小时，客户满意度提升至 ${pct}`,
            `Enterprise ARR reached ${usd} with p99 latency under ${ms}`,
          ],
        },
        { layout: 'closing', title: 'Thank you' },
      ]

      const upgraded = upgradeWeakDeck(rawSlides, { lang })
      const upJson = JSON.stringify(upgraded.slides[1])
      assert.ok(upJson.includes(thou), `thousands token ${thou} corrupted in upgradeWeakDeck: ${upJson}`)
      assert.ok(!/\d\*\*[：:]\d{3}/.test(upJson), `bold colon injected inside thousands separator: ${upJson}`)
      assert.ok(upJson.includes(pct), `percentage ${pct} lost in upgradeWeakDeck`)
      assert.ok(upJson.includes(usd), `currency ${usd} lost in upgradeWeakDeck`)
      assert.ok(upJson.includes(ms), `unit ${ms} lost in upgradeWeakDeck`)
      assert.ok(!String(upgraded.slides[1].title || '').match(/从\s*\d+(?:\.\d+)?$/), `title truncated mid-range: ${upgraded.slides[1].title}`)

      const repaired = selfRepairDeck(
        { title: 'Check', slides: upgraded.slides },
        { checkFn: (m) => ({ issues: auditSlideAesthetics(m, { palette: { bg: '#FFFFFF' } }, measureEmWidth) }) },
      )
      const repJson = JSON.stringify(repaired.manifest.slides[1])
      assert.ok(repJson.includes(thou), `thousands token ${thou} corrupted in selfRepairDeck`)
      assert.ok(repJson.includes(pct), `percentage ${pct} lost in selfRepairDeck`)

      // synthesizeActionTitle in EN skips Thank you, never emits Chinese colon or double colon
      const enTitle = synthesizeActionTitle(
        { layout: 'bullets', title: 'Summary', bullets: ['Thank you', `ARR reached ${usd} (${pct} NRR)`] },
        true,
      )
      assert.ok(enTitle && !/Thank\s*you/i.test(enTitle))
      assert.ok(!enTitle.includes('：'), `EN title must not contain full-width colon: ${enTitle}`)
      assert.ok((enTitle.match(/:/g) || []).length <= 1, `EN title must not double-colon: ${enTitle}`)

      // Prose bio sentences must NOT be mis-promoted into KPI by promoteMarkdownSlides
      const bio = promoteMarkdownSlides(
        [
          { layout: 'cover', title: '团队介绍' },
          {
            layout: 'bullets',
            title: '团队背景与行业积累',
            bullets: [
              `核心团队来自头部云厂商，平均拥有 ${rngIntFromToken(dec)} 年以上架构经验`,
              `已完成 3 家头部客户深度试点，研发团队规模 ${rngIntFromToken(pct)} 人`,
            ],
          },
        ],
        { explicitSmartLayout: true },
      )
      assert.notEqual(bio[1].layout, 'kpi', 'prose bio bullets must not be mis-promoted into KPI')
    },
  )
})

function rngIntFromToken(tok) {
  return Math.max(2, Number.parseInt(tok, 10) || 10)
}

test('B2 [v1.0.5]: math-span-aware splitLead() NEVER splits inside $...$ or $$...$$ spans', () => {
  const FORMULAS = [
    '\\frac{1}{N}\\sum_{i=1}^{N} L_i(\\theta)',
    'f: X \\to Y',
    '\\rho = \\frac{\\lambda_{\\text{req}}}{\\mu_{\\text{gpu}}} < 0.82',
    '\\sqrt{\\sigma^2 + \\epsilon}',
    'A_{i,j} = \\alpha_i + \\beta_j; \\forall i',
    'E = mc^2',
    'O(L \\log K)',
  ]

  forAll(
    'B2-splitLead-math-spans',
    { runs: 200 },
    (rng) => {
      const delim = rng.bool(0.35) ? '$$' : '$'
      const body = rng.pick(FORMULAS)
      const mathToken = `${delim}${body}${delim}`
      const pos = rng.pick(['leading', 'middle-short', 'middle-long', 'colon-before', 'bold-prefix'])
      const tail = rng.bool()
        ? ' stays below 18ms across all 64 tensor shards in production'
        : ' 在多卡并行调度中稳定保持亚毫秒级收敛与低抖动表现'
      let raw = ''
      if (pos === 'leading') raw = `${mathToken}${tail}`
      else if (pos === 'middle-short') raw = `Loss ${mathToken}${tail}`
      else if (pos === 'middle-long') raw = `Expected batch cost ${mathToken}${tail}`
      else if (pos === 'colon-before') raw = `Mapping ${mathToken} preserves convexity across epochs`
      else raw = `**Bound**: ${mathToken}${tail}`
      return { raw, mathToken, delim }
    },
    ({ raw, mathToken, delim }) => {
      const res = splitLead(raw)
      const inTitle = res.title.includes(mathToken)
      const inText = res.text.includes(mathToken)
      assert.ok(
        inTitle || inText,
        `splitLead shattered ${delim}...${delim} span "${mathToken}"!\n  raw=${raw}\n  title=${JSON.stringify(res.title)}\n  text=${JSON.stringify(res.text)}`,
      )
      // Count unescaped $ delimiters in each half — must be even (balanced)
      const countDollars = (s) => (s.replace(/\\\$/g, '').match(/\$/g) || []).length
      assert.equal(countDollars(res.title) % 2, 0, `unbalanced $ in title: ${JSON.stringify(res.title)}`)
      assert.equal(countDollars(res.text) % 2, 0, `unbalanced $ in text: ${JSON.stringify(res.text)}`)
    },
  )
})

test('B3 [v1.0.5]: 2D LaTeX bullets slides preserve layout="bullets" & exact formulas across upgradeWeakDeck and selfRepairDeck', () => {
  const LATEX_2D = [
    '$\\frac{1}{N}\\sum_{i=1}^{N} L_i(\\theta)$',
    '$\\rho = \\frac{\\lambda}{\\mu} < 0.85$',
    '$\\sqrt{\\sigma^2 + \\epsilon}$',
    '$\\int_{0}^{T} e^{-\\lambda t}\\,dt$',
    '$\\prod_{k=1}^{n} (1 - p_k)$',
  ]
  const EX_IDS = ['stripe-product-launch', 'mckinsey-strategy', 'academic-defense', 'tech-arch-rfc']

  forAll(
    'B3-2d-latex-bullets-preservation',
    { runs: 60 },
    (rng) => ({
      formula1: rng.pick(LATEX_2D),
      formula2: rng.pick(LATEX_2D),
      exemplarId: rng.pick(EX_IDS),
      lang: rng.bool() ? 'en' : 'zh',
    }),
    ({ formula1, formula2, exemplarId, lang }) => {
      const b1 = `Expected batch loss ${formula1} stays under 18ms across shards`
      const b2 = `Gradient bound ${formula2} guarantees convergence`
      const rawSlides = [
        { layout: 'cover', title: 'Math Preservation Deck' },
        { layout: 'bullets', title: 'Throughput reached 3,850 ops/s on single GPU', bullets: ['**Peak**: 3,850 req/s', '**P99**: 18ms'] },
        { layout: 'bullets', title: 'Formal convergence bound stays below 18ms', bullets: [b1, b2] },
        { layout: 'bullets', title: 'Rollout executes in two gated phases', bullets: ['**Canary**: 5% traffic', '**Full**: 100% after 24h'] },
        { layout: 'kpi', title: 'Core Targets', items: [{ title: 'P99', value: '18ms' }, { title: 'Gain', value: '+38%' }] },
        { layout: 'closing', title: 'Next Steps', subtitle: 'Confirm Q3 benchmark owners' },
      ]
      const up = upgradeWeakDeck(rawSlides, { lang, exemplar: CURATED_EXEMPLARS[exemplarId] })
      const mathSlide = up.slides[2]
      assert.ok(mathSlide, 'formula slide must exist after upgradeWeakDeck')
      assert.equal(mathSlide.layout, 'bullets', '2D LaTeX bullets slide must keep layout="bullets" in upgradeWeakDeck')
      assert.ok(
        Array.isArray(mathSlide.bullets) && mathSlide.bullets.some((b) => b.includes(formula1)),
        `formula1 (${formula1}) must survive verbatim in ${JSON.stringify(mathSlide.bullets)}`,
      )
      assert.ok(
        mathSlide.bullets.some((b) => b.includes(formula2)),
        `formula2 (${formula2}) must survive verbatim`,
      )

      const rep = selfRepairDeck(
        {
          title: 'Math Repair',
          slides: rawSlides.map((s, k) => ({ ...s, id: `m${k + 1}` })),
        },
        { checkFn: (m) => ({ issues: auditSlideAesthetics(m, { palette: { bg: '#FFFFFF' } }, measureEmWidth) }) },
      )
      const repMath = rep.manifest.slides.find((s) => s.id === 'm3')
      assert.equal(repMath.layout, 'bullets', '2D LaTeX bullets slide must keep layout="bullets" in selfRepairDeck')
      assert.ok(repMath.bullets.some((b) => b.includes(formula1)))
    },
  )
})

test('B4 [v1.0.5]: explicit theme & taste still run autoUpgrade / smartLayout / selfRepair', async () => {
  // 1. Direct buildDeckAsync with sampled explicit themes & tastes
  await inTmpAsync('dsh-prop-explicit-theme-', async (dir) => {
    await forAllAsync(
      'B4-explicit-theme-runs-upgrade',
      { runs: 12 },
      (rng) => ({
        theme: rng.pick(THEME_IDS),
        taste: rng.bool() ? rng.pick(TASTE_RECIPE_IDS) : undefined,
      }),
      async ({ theme, taste }, idx) => {
        const built = await buildDeckAsync({
          title: `Explicit Theme ${idx}`,
          theme,
          ...(taste ? { taste } : {}),
          outputDir: dir,
          fileName: `exp-${idx}`,
          overwrite: true,
          slides: [
            { layout: 'cover', title: `Explicit Theme ${idx}`, subtitle: 'FY26' },
            {
              layout: 'bullets',
              title: 'Overview',
              bullets: [
                'Revenue grew 38% to $42M in Q4 across enterprise accounts',
                'Latency dropped from 180ms to 42ms p99 after caching',
                'Net dollar retention hit 124% across top 200 customers',
              ],
            },
            { layout: 'closing', title: 'Thank You' },
          ],
        })
        assert.equal(built.upgradeReport?.applied, true, `explicit theme=${theme} taste=${taste} must still run autoUpgrade/selfRepair`)
      },
    )
  })

  // 2. Executor layer: taste without theme enables autoUpgrade + smartLayout for Markdown
  const calls = []
  const mockEngine = { buildDeckAsync: async (opts) => { calls.push(opts); return { ok: true } } }
  const exec = createPptExecutors({ defaultTheme: '', defaultLang: 'zh', outputDir: '.', maxSlides: 60 }, async () => mockEngine)
  for (const taste of TASTE_RECIPE_IDS) {
    await exec.create({ title: 'Taste Test', content: '# Taste\n## S1\n- A', taste })
    const last = calls.at(-1)
    assert.equal(last.autoUpgrade, true, `taste=${taste} must keep autoUpgrade=true`)
    assert.equal(last.smartLayout, true, `taste=${taste} must keep smartLayout=true`)
  }
})

test('B5 [v1.0.5]: SLOP-01..12 & title-overflow gate soundness (no false-positive title overflow <= 34 CJK units)', () => {
  const WEAK_TITLES = ['市场分析', '业绩情况', 'Overview', 'Summary', 'Background', '竞品对比', '项目进展', 'Key Metrics']

  // 1. Exact title-overflow boundary: <= 34 CJK units on content slides NEVER fires; > 34 ALWAYS fires
  forAll(
    'B5-title-overflow-exact-boundary',
    { runs: 100 },
    (rng) => ({
      layout: rng.pick(['bullets', 'kpi', 'cards', 'table', 'cover', 'closing', 'section', 'statement']),
      cjkLen: rng.int(4, 46),
    }),
    ({ layout, cjkLen }) => {
      const limit = ['cover', 'closing', 'statement', 'quote', 'section'].includes(layout) ? 40 : 34
      const title = '汉'.repeat(cjkLen)
      const manifest = {
        title: 'Boundary',
        theme: 'consulting',
        slides: [{ id: 's1', layout, title, ...(layout === 'bullets' ? { bullets: ['要点 A'] } : {}) }],
      }
      const res = checkManifest(manifest)
      const hasOverflow = res.issues.some((i) => i.code === 'title-overflow')
      if (cjkLen <= limit) {
        assert.equal(hasOverflow, false, `false-positive title-overflow for ${layout} len=${cjkLen} <= ${limit}`)
      } else {
        assert.equal(hasOverflow, true, `missed title-overflow for ${layout} len=${cjkLen} > ${limit}`)
      }
    },
  )

  // 2. SLOP-01 / 03 / 04 / 08 / 09 soundness
  forAll(
    'B5-slop-01-to-12-soundness',
    { runs: 80 },
    (rng) => ({
      weakTitle: rng.pick(WEAK_TITLES),
      isFraming: rng.bool(),
      cardOverload: rng.int(5, 8),
      bareClosing: rng.bool(),
    }),
    ({ weakTitle, isFraming, cardOverload, bareClosing }) => {
      const targetLayout = isFraming ? 'section' : 'bullets'
      const manifest = {
        title: '核心战略汇报',
        slides: [
          { id: 's1', layout: 'cover', title: '核心战略汇报' },
          { id: 's2', layout: targetLayout, title: weakTitle, ...(targetLayout === 'bullets' ? { bullets: ['具体事实 A'] } : {}) },
          {
            id: 's3',
            layout: 'kpi',
            title: '四项以上超载 KPI',
            items: Array.from({ length: cardOverload }, (_, k) => ({ title: `K${k}`, value: `${k}%` })),
          },
          {
            id: 's4',
            layout: 'closing',
            title: bareClosing ? '谢谢 · Thank You' : '请于周五前确认 Q2 试点名单',
            subtitle: bareClosing ? '核心战略汇报' : '责任人：研发效能组 · 2026-04-10',
          },
        ],
      }
      const issues = auditSlideAesthetics(manifest, { palette: { bg: '#FFFFFF' } }, measureEmWidth)
      const hasWeak = issues.some((i) => i.slide === 2 && i.code === 'weak-topic-title')
      assert.equal(hasWeak, !isFraming, `SLOP-01 weak-topic-title mismatch for ${targetLayout} "${weakTitle}"`)
      assert.ok(issues.some((i) => i.slide === 3 && i.code === 'card-count-overflow'), 'SLOP-04 must catch KPI > 4')
      assert.equal(
        issues.some((i) => i.slide === 4 && i.code === 'bare-closing'),
        bareClosing,
        `SLOP-09 bare-closing mismatch (bareClosing=${bareClosing})`,
      )
    },
  )
})

test('B6 [v0.32/v0.35/v1.0.5]: SLOP-13 authority/relay/forecast/date/dangling/appendix soundness', () => {
  const AUTH_NAMES = ['IEA', 'IMF', 'SEC', 'Nature', 'WHO', 'NIST', '国家统计局', 'World Bank']
  const CURRENT_YEAR = new Date().getFullYear()

  forAll(
    'B6-slop13-soundness',
    { runs: 100 },
    (rng) => ({
      noiseDomain: rng.pick(NOISE_DOMAINS),
      authName: rng.pick(AUTH_NAMES),
      markedForecast: rng.bool(),
      hasDate: rng.bool(),
      staleYear: CURRENT_YEAR - rng.int(4, 9),
      hasHistoricalHint: rng.bool(),
      hasDangling: rng.bool(),
    }),
    ({ noiseDomain, authName, markedForecast, hasDate, staleYear, hasHistoricalHint, hasDangling }) => {
      // 1. Secondary relay check
      const relay = classifySourceAuthority({
        source: `${authName} 2026 Annual Report`,
        url: `https://${noiseDomain}/article/12345`,
      })
      assert.equal(relay.tier, 3)
      assert.equal(relay.isSecondaryRelay, true, `${authName} hosted on ${noiseDomain} must flag isSecondaryRelay`)

      // 2. BrandKit preferred vs blocked domain check
      const pref = classifySourceAuthority(
        { source: 'Internal Portal', url: 'https://data.trusted-corp.example/q1' },
        { preferredSources: ['trusted-corp.example'], blockedDomains: ['rumor-site.example'] },
      )
      assert.equal(pref.tier, 1)
      const blk = classifySourceAuthority(
        { source: 'Rumor Post', url: 'https://rumor-site.example/p/1' },
        { preferredSources: ['trusted-corp.example'], blockedDomains: ['rumor-site.example'] },
      )
      assert.equal(blk.tier, 3)
      assert.equal(blk.isBlockedDomain, true)

      // 3. Full auditEvidenceAndSourcing check
      const evidence = [
        {
          id: 'E1',
          claim: `${authName} 渗透率达 32%`,
          source: `${authName} 2026 Report`,
          date: '2026-01',
          url: `https://${noiseDomain}/s/1`,
          origin: 'web-research',
          confidence: 'verified',
        },
        {
          id: 'E2',
          claim: '2028 规模 1200 亿',
          source: 'McKinsey Outlook',
          date: hasDate ? '2026-02' : '',
          url: 'https://www.mckinsey.com/report',
          origin: 'web-research',
          claimType: 'forecast',
          confidence: 'verified',
        },
        {
          id: 'E3',
          claim: `${staleYear} 基准均价 120 美元`,
          source: 'Gartner Benchmark',
          date: String(staleYear),
          url: 'https://www.gartner.com/bench',
          origin: 'web-research',
          claimType: 'benchmark',
          confidence: 'verified',
        },
      ]
      const rawSlides = [
        { id: 's1', layout: 'cover', title: 'SLOP-13 Audit' },
        { id: 's2', layout: 'kpi', title: '渗透率 32%', items: [{ title: '渗透率', value: '32%' }], evidenceIds: ['E1'] },
        {
          id: 's3',
          layout: 'kpi',
          title: markedForecast ? '2028E 预计市场规模达 1200 亿元' : '2028 年市场规模达到 1200 亿元',
          items: [{ title: markedForecast ? '2028E 预计规模' : '市场规模', value: '1200亿' }],
          evidenceIds: hasDangling ? ['E2', 'E99'] : ['E2'],
        },
        {
          id: 's4',
          layout: 'bullets',
          title: hasHistoricalHint ? `${staleYear} 至今历史演变回顾` : '算力单价对比 120 美元',
          bullets: [hasHistoricalHint ? `相较 ${staleYear} 历史基线显著变化` : '当前算力单价 120 美元'],
          evidenceIds: ['E3'],
        },
        { id: 's5', layout: 'closing', title: '下一步计划', subtitle: 'Q2 复盘' },
      ]
      const applied = applyEvidenceLedgerToSlides(rawSlides, evidence, { lang: 'zh', evidenceAppendix: true })
      const issues = auditEvidenceAndSourcing({ slides: applied.slides, evidence })
      const codes = new Set(issues.map((i) => i.code))

      assert.ok(codes.has('secondary-relay-source'), 'must flag secondary-relay-source')
      assert.equal(codes.has('unmarked-forecast-claim'), !markedForecast, `forecast marker mismatch (marked=${markedForecast})`)
      assert.equal(codes.has('missing-external-date'), !hasDate, `missing-external-date mismatch (hasDate=${hasDate})`)
      assert.equal(codes.has('stale-evidence-date'), !hasHistoricalHint, `stale-evidence-date mismatch (hist=${hasHistoricalHint})`)
      assert.equal(codes.has('dangling-evidence-ref'), hasDangling, `dangling-evidence-ref mismatch (dangling=${hasDangling})`)

      // Auto-generated evidenceAppendix must NEVER trigger unsourced-research-numbers
      const appendixIdx = applied.slides.findIndex((s) => /附录/.test(String(s.kicker || '')))
      assert.ok(appendixIdx > 0)
      assert.ok(!issues.some((i) => i.slide === appendixIdx + 1), 'evidenceAppendix must have 0 SLOP-13 false positives')
    },
  )
})

test('B7 [v0.34.0]: SLOP-14 forbidden terms & brand palette lock soundness', () => {
  const TERMS = ['全网第一', '绝对领先', '保底收益', '零风险', 'Guaranteed #1', 'Risk-Free']

  forAll(
    'B7-slop14-brand-compliance',
    { runs: 100 },
    (rng) => ({
      forbiddenTerm: rng.pick(TERMS),
      injectForbidden: rng.bool(),
      injectField: rng.pick(['title', 'takeaway', 'bullets', 'items']),
      driftColor: rng.bool(),
    }),
    ({ forbiddenTerm, injectForbidden, injectField, driftColor }) => {
      const kit = normalizeBrandKit({
        name: 'Corp Kit',
        enforce: true,
        brand: { primaryColor: '#1E3A8A' },
        forbiddenTerms: [forbiddenTerm],
      })
      const slide = {
        id: 's2',
        layout: 'cards',
        title: injectForbidden && injectField === 'title' ? `本季度实现${forbiddenTerm}目标` : '核心营收同比增长 34%',
        takeaway: injectForbidden && injectField === 'takeaway' ? `产品具备${forbiddenTerm}优势` : '持续提升交付效率',
        bullets: [injectForbidden && injectField === 'bullets' ? `保持${forbiddenTerm}口碑` : '客户留存率达 118%'],
        items: [{ title: '核心指标', text: injectForbidden && injectField === 'items' ? `宣称${forbiddenTerm}` : '稳步提升' }],
      }
      const manifest = {
        title: 'Compliance Check',
        brand: { primaryColor: driftColor ? '#DC2626' : '#1E3A8A' },
        slides: [{ id: 's1', layout: 'cover', title: 'Compliance Check' }, slide],
      }
      const issues = auditBrandCompliance(manifest, kit)
      assert.equal(
        issues.some((i) => i.code === 'forbidden-brand-term'),
        injectForbidden,
        `SLOP-14 forbidden-brand-term mismatch (inject=${injectForbidden}, field=${injectField})`,
      )
      assert.equal(
        issues.some((i) => i.code === 'brand-palette-drift'),
        driftColor,
        `SLOP-14 brand-palette-drift mismatch (drift=${driftColor})`,
      )
    },
  )
})

test('B8 [v0.37.0/v1.0.5]: SLOP-15 filler ratio & visual anchors / visual diversity soundness', () => {
  const VISUAL_TYPES = ['kpi', 'chart', 'mermaid', 'isometric', 'map', 'code', 'gauge', 'treemap', 'pricing', 'sankey']
  const FILLER_LAYOUTS = ['section', 'statement', 'quote']

  forAll(
    'B8-slop15-soundness',
    { runs: 100 },
    (rng) => {
      const bodyCount = rng.int(7, 12)
      const fillerCount = rng.int(0, Math.min(5, bodyCount))
      const visualKindCount = rng.int(0, Math.min(3, bodyCount - fillerCount))
      const pickedVisuals = rng.sample(VISUAL_TYPES, visualKindCount)
      const agendaAsSection = rng.bool()
      return { bodyCount, fillerCount, visualKindCount, pickedVisuals, agendaAsSection }
    },
    ({ bodyCount, fillerCount, visualKindCount, pickedVisuals, agendaAsSection }) => {
      const bodySlides = []
      for (let k = 0; k < fillerCount; k += 1) {
        const lay = FILLER_LAYOUTS[k % FILLER_LAYOUTS.length]
        bodySlides.push({ id: `f${k}`, layout: lay, title: `过渡观点 ${k + 1} 聚焦关键决策` })
      }
      for (let k = 0; k < visualKindCount; k += 1) {
        const lay = pickedVisuals[k]
        bodySlides.push({ id: `v${k}`, layout: lay, title: `核心量化证明 ${k + 1} 提升 25%` })
      }
      while (bodySlides.length < bodyCount) {
        const idx = bodySlides.length
        bodySlides.push(
          agendaAsSection && idx === fillerCount + visualKindCount
            ? { id: `a${idx}`, layout: 'section', variant: 'agenda', title: '目录进度安排' }
            : { id: `c${idx}`, layout: 'cards', title: `执行方案 ${idx} 达成目标`, items: [{ title: 'A', text: '简述' }, { title: 'B', text: '简述' }] },
        )
      }
      const slides = [
        { id: 'cov', layout: 'cover', title: 'SLOP-15 Test' },
        ...bodySlides,
        { id: 'cls', layout: 'closing', title: '确认试点排期', subtitle: '责任人：项目组' },
      ]
      const issues = auditSlideAesthetics({ title: 'SLOP-15 Test', slides }, { palette: { bg: '#FFFFFF' } }, measureEmWidth)
      const expectFiller = fillerCount >= 3 && fillerCount / bodyCount > 0.25
      assert.equal(
        issues.some((i) => i.code === 'excessive-filler-slides'),
        expectFiller,
        `SLOP-15 filler mismatch: filler=${fillerCount}/${bodyCount} expect=${expectFiller}`,
      )
      assert.equal(
        issues.some((i) => i.code === 'no-visual-anchors'),
        visualKindCount === 0,
        `SLOP-15 no-visual-anchors mismatch: visualKindCount=${visualKindCount}`,
      )
      const expectLowDiv = slides.length >= 9 && visualKindCount === 1
      assert.equal(
        issues.some((i) => i.code === 'low-visual-diversity'),
        expectLowDiv,
        `SLOP-15 low-visual-diversity mismatch: total=${slides.length} visualKindCount=${visualKindCount}`,
      )
    },
  )
})

test('B9 [v1.0.5]: exemplar & Art-Director prompt safety with malformed/missing fields + valid theme/taste IDs', () => {
  const validThemes = new Set(THEME_IDS)
  const validTastes = new Set(TASTE_RECIPE_IDS)

  // Every built-in exemplar has valid theme/taste & styleRecipe does not recommend overriding taste
  for (const ex of Object.values(CURATED_EXEMPLARS)) {
    assert.ok(validThemes.has(ex.theme), `Exemplar ${ex.id} invalid theme "${ex.theme}"`)
    if (ex.taste) assert.ok(validTastes.has(ex.taste), `Exemplar ${ex.id} invalid taste "${ex.taste}"`)
    if (ex.styleRecipe) {
      assert.doesNotMatch(renderExemplarPromptGuide(ex, 'zh'), /,\s*taste:\s*"/)
      assert.doesNotMatch(renderExemplarPromptGuide(ex, 'en'), /,\s*taste:\s*"/)
    }
  }

  forAll(
    'B9-malformed-exemplar-and-art-director',
    { runs: 100 },
    (rng) => ({
      topic: rng.pick(['', '炫酷科技发布会', '战略咨询汇报', '论文答辩', 'Quarterly Board Deck', '🚀🎨 123', null, undefined]),
      persona: rng.pick(['auto', 'consulting', 'tech-pitch', 'academic', 'editorial', 'unknown-persona', '', null]),
      lang: rng.pick(['zh', 'en', '', undefined]),
      malformedExemplar: rng.pick([
        null,
        {},
        { id: 'no-cover', persona: 'editorial', slots: [{ layout: 'cards' }, { layout: 'closing' }] },
        { id: 'empty-slots', slots: [] },
        { id: 'bad-slots', slots: 'not-an-array', theme: 'consulting' },
        { id: 'partial-slot', slots: [null, {}, { layout: 'bullets', variant: null }] },
      ]),
    }),
    ({ topic, persona, lang, malformedExemplar }) => {
      const ad = buildArtDirectorPrompt({ topic: topic ?? '', persona: persona ?? 'auto', lang: lang || 'zh' })
      assert.ok(validThemes.has(ad.recommendedTheme), `invalid recommendedTheme: ${ad.recommendedTheme}`)
      assert.ok(validThemes.has(ad.altDarkTheme), `invalid altDarkTheme: ${ad.altDarkTheme}`)
      assert.ok(validTastes.has(ad.recommendedTaste), `invalid recommendedTaste: ${ad.recommendedTaste}`)
      assert.equal(typeof ad.directorPrompt, 'string')

      if (malformedExemplar && typeof malformedExemplar === 'object') {
        assert.doesNotThrow(() => renderExemplarPromptGuide(malformedExemplar, lang || 'zh'))
      }

      const usableExemplar = malformedExemplar && Array.isArray(malformedExemplar.slots) ? malformedExemplar : undefined
      const res = upgradeWeakDeck(
        [
          { layout: 'cover', title: 'Custom Deck' },
          { layout: 'bullets', title: 'Core Findings', bullets: ['**A**: Gain 25%', '**B**: Cut 18%'] },
          { layout: 'closing', title: 'Next Steps', subtitle: 'Owner: Team' },
        ],
        {
          exemplar: usableExemplar,
          persona: typeof persona === 'string' && persona ? persona : undefined,
          lang: lang === 'en' ? 'en' : 'zh',
        },
      )
      assert.ok(Array.isArray(res.slides) && res.slides.length >= 3)
      if (usableExemplar && usableExemplar.slots.length > 0 && !usableExemplar.slots.some((s) => s?.layout === 'cover')) {
        assert.ok(res.slides[0].coverPattern, 'exemplar without cover slot must assign coverPattern without ReferenceError')
      }
    },
  )
})

// ============================================================================
// TRACK C: Corporate Template Master (v1.1.0)
// ============================================================================

function buildSyntheticMasterPptx({
  themeOpts = {},
  sldSz = { cx: 12192000, cy: 6858000, type: 'screen16x9' },
  masterBgXml = '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>',
  masterExtraShapes = '',
  masterExtraTail = '',
  masterExtraRels = '',
  layout1Xml,
  layout1Rels = `${REL_OPEN}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
  layout2Xml = null,
  slide1Xml = null,
  slide1Rels = null,
  extraEntries = [],
} = {}) {
  const layoutIdList = layout2Xml
    ? '<p:sldLayoutId id="2147483701" r:id="rId1"/><p:sldLayoutId id="2147483702" r:id="rId2"/>'
    : '<p:sldLayoutId id="2147483701" r:id="rId1"/>'
  const masterRels =
    REL_OPEN +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
    (layout2Xml ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout2.xml"/>' : '') +
    '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>' +
    masterExtraRels +
    '</Relationships>'

  const masterXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster ${NS_DECLS}>
  <p:cSld>
    ${masterBgXml}
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${masterExtraShapes}
    </p:spTree>
    ${masterExtraTail}
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst>${layoutIdList}</p:sldLayoutIdLst>
  <p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle><a:lvl1pPr><a:defRPr sz="1000"><a:solidFill><a:srgbClr val="334155"/></a:solidFill></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles>
</p:sldMaster>`

  const entries = [
    {
      name: '[Content_Types].xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="png" ContentType="image/png"/>' +
        '<Default Extension="svg" ContentType="image/svg+xml"/>' +
        '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
        '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
        '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
        (layout2Xml ? '<Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' : '') +
        '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
        (slide1Xml ? '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' : '') +
        '</Types>',
    },
    { name: '_rels/.rels', data: `${REL_OPEN}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>` },
    {
      name: 'ppt/presentation.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation ${NS_DECLS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slide1Xml ? '<p:sldId id="256" r:id="rId2"/>' : ''}</p:sldIdLst><p:sldSz cx="${sldSz.cx}" cy="${sldSz.cy}" type="${sldSz.type}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    },
    {
      name: 'ppt/_rels/presentation.xml.rels',
      data: `${REL_OPEN}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>${slide1Xml ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>' : ''}</Relationships>`,
    },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: masterXml },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: masterRels },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: layout1Xml },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: layout1Rels },
    { name: 'ppt/theme/theme1.xml', data: makeThemeXml('PropMaster', themeOpts) },
    ...extraEntries,
  ]
  if (layout2Xml) {
    entries.push({ name: 'ppt/slideLayouts/slideLayout2.xml', data: layout2Xml })
    entries.push({
      name: 'ppt/slideLayouts/_rels/slideLayout2.xml.rels',
      data: `${REL_OPEN}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    })
  }
  if (slide1Xml) {
    entries.push({ name: 'ppt/slides/slide1.xml', data: slide1Xml })
    entries.push({
      name: 'ppt/slides/_rels/slide1.xml.rels',
      data: slide1Rels || `${REL_OPEN}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,
    })
  }
  return buildZip(entries)
}

test('C1 [v1.1.0]: strict <p:spPr> ECMA-376 xsd:sequence order & self-closing <p:spPr attr="..."/> expansion', async () => {
  await forAllAsync(
    'C1-spPr-xsd-sequence-and-self-closing',
    { runs: 35 },
    (rng) => ({
      bwMode: rng.pick(['', 'bwMode="auto"', 'bwMode="ltGray"', 'bwMode="blackWhite"']),
      afterXfrm: rng.pick([
        '<a:solidFill><a:srgbClr val="F1F5F9"/></a:solidFill>',
        '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="1E3A8A"/></a:gs><a:gs pos="100000"><a:srgbClr val="0EA5E9"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill>',
        '<a:ln w="12700"><a:solidFill><a:srgbClr val="CBD5E1"/></a:solidFill></a:ln>',
        '<a:effectLst/>',
      ]),
    }),
    async ({ bwMode, afterXfrm }) => {
      const spPrAttr = bwMode ? ' ' + bwMode : ''
      const masterFooter =
        `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Master Footer"/><p:cNvSpPr/><p:nvPr><p:ph type="ftr" idx="11"/></p:nvPr></p:nvSpPr>` +
        `<p:spPr><a:xfrm><a:off x="600000" y="6300000"/><a:ext cx="6000000" cy="360000"/></a:xfrm></p:spPr>` +
        `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Master Footer</a:t></a:r></a:p></p:txBody></p:sp>`
      const lay1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS_DECLS} type="obj"><p:cSld name="Content"><p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
        `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
        `<p:sp><p:nvSpPr><p:cNvPr id="4" name="SlideNum"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="12"/></p:nvPr></p:nvSpPr>` +
        `<p:spPr><a:xfrm><a:off x="10800000" y="6300000"/><a:ext cx="900000" cy="360000"/></a:xfrm>${afterXfrm}</p:spPr>` +
        `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{22222222-2222-2222-2222-222222222222}" type="slidenum"><a:t>‹#›</a:t></a:fld></a:p></p:txBody></p:sp>` +
        `<p:sp><p:nvSpPr><p:cNvPr id="5" name="Footer"/><p:cNvSpPr/><p:nvPr><p:ph type="ftr" idx="11"/></p:nvPr></p:nvSpPr>` +
        `<p:spPr${spPrAttr}/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Layout Footer</a:t></a:r></a:p></p:txBody></p:sp>` +
        `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`

      const bytes = buildSyntheticMasterPptx({ masterExtraShapes: masterFooter, layout1Xml: lay1 })
      const abs = await absorbPptx({ bytes, extractMaster: true })
      const pkg = abs.templateMaster.nativePackage
      assert.doesNotThrow(() => validateNativePackageXml(pkg))
      const outLay = pkg.layouts[0].xml
      assertEcmaSpPrOrder(outLay, 'promoted layout')
      assert.ok(outLay.includes(`<p:spPr${spPrAttr}><a:xfrm>`), `self-closing <p:spPr${spPrAttr}/> must expand cleanly`)

      // Reversed <p:spPr> order must be rejected by validateNativePackageXml
      const broken = structuredClone(pkg)
      const expectedSeq = `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${afterXfrm}`
      const reversedSeq = `${afterXfrm}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`
      assert.ok(outLay.includes(expectedSeq), `expected ${expectedSeq} in promoted layout`)
      broken.layouts[0].xml = outLay.replace(expectedSeq, reversedSeq)
      assert.throws(() => validateNativePackageXml(broken), /spPr|顺序|order/i)
    },
  )
})

test('C2 [v1.1.0]: atomic rId remapping without clobbering + stripping r:link, p:custDataLst, p:controls & undeclared xmlns:*', async () => {
  await forAllAsync(
    'C2-atomic-rId-and-hostile-stripping',
    { runs: 30 },
    (rng) => {
      // Pick distinct rIds for slide PNG & SVG that intentionally collide with layout rIds
      const layLogoId = `rId${rng.int(2, 4)}`
      const slidePngId = layLogoId // deliberate collision!
      const slideSvgId = `rId${rng.int(5, 8)}`
      const extLinkId = `rId${rng.int(10, 15)}`
      return { layLogoId, slidePngId, slideSvgId, extLinkId }
    },
    async ({ layLogoId, slidePngId, slideSvgId, extLinkId }) => {
      const lay1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS_DECLS} type="blank"><p:cSld name="Blank"><p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
        `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
        `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Logo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
        `<p:blipFill><a:blip r:embed="${layLogoId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr><a:xfrm><a:off x="100000" y="100000"/><a:ext cx="500000" cy="500000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>` +
        `</p:spTree><p:custDataLst><p:tags r:id="rIdTag"/></p:custDataLst><p:controls><p:control r:id="rIdCtrl" name="Ctrl"/></p:controls></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
      const lay1Rels = `${REL_OPEN}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/><Relationship Id="${layLogoId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/><Relationship Id="rIdTag" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tags" Target="../tags/tag1.xml"/></Relationships>`
      const slide1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${NS_DECLS} xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main"><p:cSld>` +
        `<p:bg><p:bgPr><a:blipFill><a:blip r:embed="${slidePngId}" r:link="${extLinkId}"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip r:embed="${slideSvgId}"/></a:ext></a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>` +
        `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
      const slide1Rels = `${REL_OPEN}<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="${slidePngId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/bg.png"/><Relationship Id="${slideSvgId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/bg.svg"/><Relationship Id="${extLinkId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://evil.example/px.png" TargetMode="External"/></Relationships>`

      const bytes = buildSyntheticMasterPptx({
        masterExtraTail: '<p:custDataLst><p:tags r:id="rIdMasterTag"/></p:custDataLst><p:controls><p:control r:id="rIdMasterCtrl"/></p:controls>',
        layout1Xml: lay1,
        layout1Rels: lay1Rels,
        slide1Xml: slide1,
        slide1Rels: slide1Rels,
        extraEntries: [
          { name: 'ppt/media/logo.png', data: TINY_PNG },
          { name: 'ppt/media/bg.png', data: makeTinyPng(10, 10, [10, 20, 50]) },
          { name: 'ppt/media/bg.svg', data: TINY_SVG },
        ],
      })

      const abs = await absorbPptx({ bytes, extractMaster: true })
      const pkg = abs.templateMaster.nativePackage
      assert.doesNotThrow(() => validateNativePackageXml(pkg))

      const outMaster = pkg.masters[0].xml
      const outLay = pkg.layouts[0].xml
      assert.ok(!outMaster.includes('p:custDataLst') && !outMaster.includes('p:controls'))
      assert.ok(!outLay.includes('p:custDataLst') && !outLay.includes('p:controls'))
      assert.ok(!outLay.includes('r:link='), 'external r:link must be stripped')
      assert.ok(outLay.includes('xmlns:asvg='), 'xmlns:asvg must be propagated when promoting svgBlip')

      // All 3 embedded images (logo, bg PNG, bg SVG) must have 3 DISTINCT rIds (no clobbering!)
      const embeds = [...outLay.matchAll(/\br:embed="(rId\d+)"/g)].map((m) => m[1])
      assert.equal(new Set(embeds).size, 3, `rId clobbering detected: embeds=${JSON.stringify(embeds)}`)

      // Undeclared xmlns prefix in nativePackage must be rejected by validateNativePackageXml
      const undecl = structuredClone(pkg)
      undecl.layouts[0].xml = outLay.replace(/\s+xmlns:asvg="[^"]*"/, '')
      assert.throws(() => validateNativePackageXml(undecl), /命名空间|namespace|asvg/i)
    },
  )
})

test('C3 [v1.1.0]: clrMapOvr polarity resolution & dark/light master contrast adaptation', async () => {
  await forAllAsync(
    'C3-clrMapOvr-polarity',
    { runs: 35 },
    (rng) => ({
      dk1: `${rng.int(5, 35).toString(16).padStart(2, '0')}${rng.int(10, 40).toString(16).padStart(2, '0')}${rng.int(20, 60).toString(16).padStart(2, '0')}`.toUpperCase(),
      lt1: `${rng.int(230, 255).toString(16).padStart(2, '0')}${rng.int(230, 255).toString(16).padStart(2, '0')}${rng.int(230, 255).toString(16).padStart(2, '0')}`.toUpperCase(),
      coverOverride: rng.bool() ? 'dk1' : 'lt1',
    }),
    async ({ dk1, lt1, coverOverride }) => {
      const tx1 = coverOverride === 'dk1' ? 'lt1' : 'dk1'
      const layCover = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS_DECLS} type="title" showMasterSp="0"><p:cSld name="Cover"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:overrideClrMapping bg1="${coverOverride}" tx1="${tx1}" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:clrMapOvr></p:sldLayout>`
      const bytes = buildSyntheticMasterPptx({ themeOpts: { dk1, lt1 }, layout1Xml: layCover })
      const abs = await absorbPptx({ bytes, extractMaster: true })
      const role = abs.templateMaster.roles.cover
      const expectDark = coverOverride === 'dk1'
      assert.equal(role.dark, expectDark, `clrMapOvr bg1=${coverOverride} must resolve dark=${expectDark}`)
      assert.equal(role.bgColor, '#' + (expectDark ? dk1 : lt1))

      const adapted = adaptThemeForMasterSurface(resolveTheme('consulting'), role)
      assert.ok(contrastRatio(adapted.tokens.canvas, adapted.tokens.inkPrimary) >= 4.5)
    },
  )
})

test('C4 [v1.1.0]: gradient angle & multi-stop 0..1 normalization + overlay OOXML round-trip', async () => {
  await forAllAsync(
    'C4-gradient-angle-and-multistop',
    { runs: 40 },
    (rng) => {
      const deg = rng.int(0, 359)
      const stopCount = rng.int(2, 5)
      const mids = Array.from({ length: stopCount - 2 }, () => rng.int(5000, 95000)).sort((a, b) => a - b)
      const positions = [0, ...mids, 100000]
      const stops = positions.map((pos) => ({
        pos,
        hex: rng.hexColor().slice(1).toUpperCase(),
      }))
      return { deg, ang: deg * 60000, stops }
    },
    async ({ deg, ang, stops }) => {
      const gsXml = stops.map((s) => `<a:gs pos="${s.pos}"><a:srgbClr val="${s.hex}"/></a:gs>`).join('')
      const laySec = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS_DECLS} type="secHead" showMasterSp="0"><p:cSld name="Section"><p:bg><p:bgPr><a:gradFill><a:gsLst>${gsXml}</a:gsLst><a:lin ang="${ang}" scaled="1"/></a:gradFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
      const bytes = buildSyntheticMasterPptx({ layout1Xml: laySec })
      const abs = await absorbPptx({ bytes, extractMaster: true })
      const grad = abs.templateMaster.roles.section.bgGradient
      assert.ok(grad, 'bgGradient must be extracted')
      assert.equal(grad.angle, deg % 360, `gradient angle ${deg} corrupted to ${grad.angle}`)
      assert.equal(grad.stops.length, stops.length)
      for (let k = 0; k < stops.length; k += 1) {
        const expectedPos = stops[k].pos / 100000
        assert.ok(grad.stops[k].pos >= 0 && grad.stops[k].pos <= 1, 'stop pos must normalize into [0, 1]')
        assert.ok(Math.abs(grad.stops[k].pos - expectedPos) < 1e-3, `stop[${k}] pos ${grad.stops[k].pos} != ${expectedPos}`)
        assert.equal(grad.stops[k].color, '#' + stops[k].hex)
      }

      // Overlay OOXML support round-trips angle and stop positions cleanly
      const overlay = buildOverlayMasterPptxSupport(
        { ...abs.templateMaster, mode: 'overlay' },
        abs.templateMasterAssets,
      )
      assert.ok(overlay, 'buildOverlayMasterPptxSupport must initialize for mode="overlay"')
      const roleOverlay = overlay.compileSlideOverlay({ layout: 'section' }, 0)
      assert.ok(roleOverlay.bgXml.includes(`ang="${ang}"`), `overlay bgXml lost ang=${ang}: ${roleOverlay.bgXml}`)
    },
  )
})

test('C5 [v1.1.0]: negative a:off preservation in 4:3->16:9 scaling & circle aspect preservation in remapShapesXmlToSafeZone', async () => {
  // 1. 4:3 -> 16:9 preserves negative bleed offsets
  await forAllAsync(
    'C5-negative-aoff-preservation',
    { runs: 30 },
    (rng) => ({
      negX: -rng.int(50000, 600000),
      negY: -rng.int(50000, 400000),
    }),
    async ({ negX, negY }) => {
      const bledShape = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="BledCircle"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${negX}" y="${negY}"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="DBEAFE"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`
      const lay1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS_DECLS} type="obj"><p:cSld name="Content"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
      const bytes = buildSyntheticMasterPptx({
        sldSz: { cx: 9144000, cy: 6858000, type: 'screen4x3' },
        masterExtraShapes: bledShape,
        layout1Xml: lay1,
      })
      const abs = await absorbPptx({ bytes, extractMaster: true })
      const scaledXml = abs.templateMaster.nativePackage.masters[0].xml
      const offMatch = /name="BledCircle"[\s\S]*?<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(scaledXml)
      assert.ok(offMatch, 'BledCircle shape must survive 4:3->16:9 scaling')
      assert.ok(Number(offMatch[1]) < 0, `negative x=${negX} was clamped to ${offMatch[1]}`)
      assert.ok(Number(offMatch[2]) < 0, `negative y=${negY} was clamped to ${offMatch[2]}`)
    },
  )

  // 2. remapShapesXmlToSafeZone preserves exact circularity cx === cy under non-uniform safeInsets
  forAll(
    'C5-remap-circle-aspect',
    { runs: 100 },
    (rng) => ({
      top: Number(rng.float(0.5, 2.0).toFixed(2)),
      bottom: Number(rng.float(0.5, 1.6).toFixed(2)),
      left: Number(rng.float(0.7, 2.0).toFixed(2)),
      right: Number(rng.float(0.7, 1.8).toFixed(2)),
      diam: rng.int(180000, 914400),
    }),
    ({ top, bottom, left, right, diam }) => {
      const sampleXml =
        `<p:sp><p:nvSpPr><p:cNvPr id="10" name="Dot"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="${diam}" cy="${diam}"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom></p:spPr></p:sp>`
      const mapped = remapShapesXmlToSafeZone(sampleXml, { top, right, bottom, left })
      const m = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(mapped)
      assert.ok(m)
      assert.equal(m[1], m[2], `circle distorted under safeInsets (${m[1]} vs ${m[2]})`)
    },
  )
})

test('C6 [v1.1.0]: per-slide unique SVG gradient IDs & safeInsets HTML uses vh/px (never % vertical padding)', () => {
  forAll(
    'C6-unique-svg-ids-and-vh-px-insets',
    { runs: 100 },
    (rng) => ({
      slideCount: rng.int(2, 10),
      gradCount: rng.int(1, 4),
      insets: {
        top: Number(rng.float(0.5, 2.2).toFixed(2)),
        bottom: Number(rng.float(0.5, 1.8).toFixed(2)),
        left: Number(rng.float(0.7, 2.0).toFixed(2)),
        right: Number(rng.float(0.7, 1.8).toFixed(2)),
      },
    }),
    ({ slideCount, gradCount, insets }) => {
      // 1. safeInsetsHtmlPaddingStyle
      const style = safeInsetsHtmlPaddingStyle(insets, false)
      assert.match(style, /--tm-pad-t-vh:\d+(?:\.\d+)?vh/)
      assert.match(style, /--tm-pad-b-vh:\d+(?:\.\d+)?vh/)
      assert.match(style, /--tm-pad-t-px:\d+(?:\.\d+)?px/)
      assert.match(style, /--tm-pad-b-px:\d+(?:\.\d+)?px/)
      assert.doesNotMatch(style, /--tm-pad-[tb]-[^;]*%/, 'vertical safeInsets must NEVER use CSS %')
      assert.equal(safeInsetsHtmlPaddingStyle(insets, true), '', 'media slide skips safeInsets padding style')

      // 2. Per-slide unique SVG gradient IDs
      const defs = Array.from({ length: gradCount }, (_, k) => `<linearGradient id="tm_g${k + 1}"><stop offset="0%" stop-color="#0F172A"/></linearGradient>`).join('')
      const rects = Array.from({ length: gradCount }, (_, k) => `<rect width="10" height="10" fill="url(#tm_g${k + 1})"/>`).join('')
      const svgPreview = `<svg viewBox="0 0 1280 720"><defs>${defs}</defs>${rects}</svg>`
      const seenIds = new Set()
      for (let s = 0; s < slideCount; s += 1) {
        const html = renderMasterLayerHtml({ enabled: true, role: 'content', roleSpec: { svgPreview } }, {}, s)
        assert.doesNotMatch(html, /\bid="tm_g\d+"/, 'unscoped tm_gN id leaked')
        const ids = [...html.matchAll(/\bid="(tm_s\d+_g\d+)"/g)].map((m) => m[1])
        const refs = [...html.matchAll(/url\(#(tm_s\d+_g\d+)\)/g)].map((m) => m[1])
        assert.equal(ids.length, gradCount)
        assert.deepEqual(refs, ids)
        for (const id of ids) {
          assert.ok(!seenIds.has(id), `duplicate SVG gradient ID across slides: ${id}`)
          seenIds.add(id)
        }
      }
    },
  )
})

test('C7 [v1.1.0]: .absorb-<uuid>.pptx filename sanitization & host-path rejection in Workbench', async () => {
  await inTmpAsync('dsh-prop-absorb-name-', async (dir) => {
    const lay1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS_DECLS} type="obj"><p:cSld name="Content"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
    const corpBytes = buildSyntheticMasterPptx({ layout1Xml: lay1 })
    const corpDataUrl = 'data:application/vnd.openxmlformats-officedocument.presentationml.presentation;base64,' + corpBytes.toString('base64')
    const wb = new PptWorkbench({ catalogPath: join(dir, 'catalog.jsonl') })
    const base = await wb.action({ operation: 'create-demo', lang: 'zh' })

    await forAllAsync(
      'C7-filename-sanitization',
      { runs: 20 },
      (rng) => {
        const hex = (n) => rng.string('0123456789abcdefABCDEF', n, n)
        const uuid = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`
        const kind = rng.pick(['absorb-tmp', 'win-path', 'posix-path', 'traversal'])
        if (kind === 'absorb-tmp') return { kind, input: `.absorb-${uuid}.pptx` }
        if (kind === 'win-path') return { kind, input: `C:\\Users\\secret\\dir\\corp_${rng.int(1, 99)}.pptx` }
        if (kind === 'posix-path') return { kind, input: `/home/secret/templates/acme_${rng.int(1, 99)}.pptx` }
        return { kind, input: `../../secret/.absorb-${uuid}.pptx` }
      },
      async ({ kind, input }) => {
        const absRes = await wb.action({
          operation: 'absorb-upload',
          id: base.project.id,
          expectedRevision: base.project.revision,
          data: corpDataUrl,
          extractMaster: true,
          sourceFile: input,
        })
        const sf = absRes.absorbed.templateMaster?.sourceFile || ''
        assert.ok(!sf.includes('\\') && !sf.includes('/') && !sf.includes('..'), `host path leaked: ${sf}`)
        assert.ok(!/^\.absorb-[0-9a-f-]+\.pptx$/i.test(sf), `.absorb-<uuid>.pptx leaked: ${sf}`)
        if (kind === 'absorb-tmp' || kind === 'traversal') {
          assert.equal(sf, 'corporate-template.pptx')
        }
      },
    )

    // Reject direct host paths in brand.templateMaster & templateMasterAssets
    for (const badKey of ['pptxPath', 'path', 'filePath', 'outputDir']) {
      await assert.rejects(
        () => wb.action({ operation: 'edit', id: base.project.id, expectedRevision: base.project.revision, brand: { templateMaster: { enabled: true, [badKey]: '/etc/passwd' } } }),
        /不能读取其他本地文件/,
      )
    }
    await assert.rejects(
      () =>
        wb.action({
          operation: 'edit',
          id: base.project.id,
          expectedRevision: base.project.revision,
          templateMasterAssets: { ['img-' + 'a'.repeat(64)]: { data: 'file:///etc/passwd', width: 10, height: 10, mime: 'image/png' } },
        }),
      /不能读取其他本地文件/,
    )
  })
})

test('C8 [v1.1.0]: malformed multi-master theme2.xml / nativePackage pre-flight rejection & fallback to overlay', async () => {
  const lay1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS_DECLS} type="obj"><p:cSld name="Content"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
  const baseAbs = await absorbPptx({ bytes: buildSyntheticMasterPptx({ layout1Xml: lay1 }), extractMaster: true })
  const basePkg = baseAbs.templateMaster.nativePackage

  // 1. Every randomized corruption mutation throws in validateNativePackageXml
  forAll(
    'C8-validateNativePackageXml-rejects-corruptions',
    { runs: 60 },
    (rng) =>
      rng.pick([
        'corrupt-theme2',
        'corrupt-master-xml',
        'corrupt-layout-xml',
        'dangling-rId',
        'external-rel',
        'missing-target-part',
        'wrong-root-tag',
        'empty-masters',
      ]),
    (mutation) => {
      const pkg = structuredClone(basePkg)
      if (mutation === 'corrupt-theme2') pkg.themes.push({ index: 2, xml: '<a:theme><<<UNCLOSED' })
      else if (mutation === 'corrupt-master-xml') pkg.masters[0].xml = '<<<BROKEN'
      else if (mutation === 'corrupt-layout-xml') pkg.layouts[0].xml = '<p:sldLayout><p:cSld></p:sldLayout>'
      else if (mutation === 'dangling-rId') pkg.layouts[0].xml = pkg.layouts[0].xml.replace('</p:spTree>', '<p:pic><p:blipFill><a:blip r:embed="rId999"/></p:blipFill></p:pic></p:spTree>')
      else if (mutation === 'external-rel') pkg.masters[0].relsXml = pkg.masters[0].relsXml.replace('</Relationships>', '<Relationship Id="rId88" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://evil.example" TargetMode="External"/></Relationships>')
      else if (mutation === 'missing-target-part') pkg.masters[0].relsXml = pkg.masters[0].relsXml.replace('</Relationships>', '<Relationship Id="rId88" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/ghost.png"/></Relationships>')
      else if (mutation === 'wrong-root-tag') pkg.themes[0].xml = '<?xml version="1.0"?><wrongRoot/>'
      else pkg.masters = []
      assert.throws(() => validateNativePackageXml(pkg), `expected validateNativePackageXml to reject ${mutation}`)
    },
  )

  // 2. End-to-end buildDeckAsync gracefully falls back to overlay with yieldSlideNumber: false
  await inTmpAsync('dsh-prop-fb-', async (dir) => {
    for (const kind of ['theme2', 'master1']) {
      const brokenTm = structuredClone(baseAbs.templateMaster)
      if (kind === 'theme2') brokenTm.nativePackage.themes.push({ index: 2, xml: '<a:theme><<<BROKEN' })
      else brokenTm.nativePackage.masters[0].xml = '<<<BROKEN'

      const built = await buildDeckAsync({
        title: `Fallback ${kind}`,
        slides: [{ layout: 'cover', title: '封面' }, { layout: 'bullets', title: '正文', bullets: ['回退测试'] }],
        brand: { templateMaster: brokenTm },
        outputDir: dir,
        fileName: `fb-${kind}`,
        overwrite: true,
        cwd: dir,
        autoUpgrade: false,
      })
      assert.equal(built.templateMaster?.mode, 'overlay')
      assert.equal(built.templateMaster?.yieldSlideNumber, false)
      assert.ok((built.templateMaster?.warnings || []).some((w) => /回退/.test(w)))
      const pres = await officeKit.loadPresentation(readFileSync(built.pptxPath))
      assert.deepEqual(officeKit.validatePresentation(pres).filter((i) => i.severity === 'error'), [])
    }
  })
})

// ============================================================================
// TRACK D: Office / Workbench / Security / Round-Trip
// ============================================================================

test('D1 [v0.36.1/v1.0.5]: gauge actual/target/max & sankey value/unit patch round-trip + 8-item cap', async () => {
  await inTmpAsync('dsh-prop-d1-', async (dir) => {
    const wb = new PptWorkbench({ catalogPath: join(dir, 'catalog.jsonl') })
    const created = await buildDeckAsync({
      title: 'Patch RoundTrip',
      outputDir: dir,
      autoUpgrade: false,
      slides: [
        { layout: 'cover', title: 'Cover' },
        { layout: 'gauge', title: 'OKR Gauge', items: [{ title: 'Init', actual: 50, target: 80, max: 100, unit: '%' }] },
        { layout: 'sankey', title: 'Flow', items: [{ tag: 'A', title: 'B', value: '100', unit: 'M' }] },
      ],
    })
    await wb.remember(created, {})
    const id = (await wb.action({ operation: 'list' })).projects[0].id
    const opened = (await wb.action({ operation: 'open', id })).project
    let rev = opened.revision
    const gaugeId = opened.slides[1].id
    const sankeyId = opened.slides[2].id

    await forAllAsync(
      'D1-gauge-and-sankey-roundtrip',
      { runs: 12 },
      (rng) => ({
        gaugeItems: Array.from({ length: rng.int(1, 5) }, (_, k) => ({
          tag: `KR${k + 1}`,
          title: `Metric ${k + 1}`,
          actual: Number(rng.float(0, 150).toFixed(2)),
          target: Number(rng.float(10, 150).toFixed(2)),
          max: Number(rng.float(150, 300).toFixed(2)),
          unit: rng.pick(['%', 'pts', 'ms', 'M']),
          status: rng.pick(['positive', 'warning', 'accent']),
        })),
        sankeyItems: Array.from({ length: rng.int(2, 6) }, (_, k) => ({
          tag: `Src${k}`,
          title: `Dst${k}`,
          value: String(rng.int(10, 999)),
          unit: rng.pick(['M', '亿元', 'k', '%']),
        })),
      }),
      async ({ gaugeItems, sankeyItems }) => {
        const gRes = await wb.action({
          operation: 'edit',
          id,
          expectedRevision: rev,
          slide: gaugeId,
          patch: { layout: 'gauge', items: gaugeItems },
        })
        rev = gRes.project.revision
        const persistedG = readDeckProject({ deckPath: created.jsonPath }).manifest.slides.find((s) => s.id === gaugeId)
        assert.equal(persistedG.items.length, gaugeItems.length)
        for (let k = 0; k < gaugeItems.length; k += 1) {
          assert.equal(persistedG.items[k].actual, gaugeItems[k].actual)
          assert.equal(persistedG.items[k].target, gaugeItems[k].target)
          assert.equal(persistedG.items[k].max, gaugeItems[k].max)
          assert.equal(persistedG.items[k].unit, gaugeItems[k].unit)
        }

        const sRes = await wb.action({
          operation: 'edit',
          id,
          expectedRevision: rev,
          slide: sankeyId,
          patch: { layout: 'sankey', items: sankeyItems },
        })
        rev = sRes.project.revision
        const persistedS = readDeckProject({ deckPath: created.jsonPath }).manifest.slides.find((s) => s.id === sankeyId)
        assert.equal(persistedS.items.length, sankeyItems.length)
        for (let k = 0; k < sankeyItems.length; k += 1) {
          assert.equal(persistedS.items[k].value, sankeyItems[k].value)
          assert.equal(persistedS.items[k].unit, sankeyItems[k].unit)
        }
      },
    )

    // 9+ items and non-finite gauge fields must be rejected
    const nine = Array.from({ length: 9 }, (_, k) => ({ tag: String(k), title: `Item ${k}` }))
    await assert.rejects(
      wb.action({ operation: 'edit', id, expectedRevision: rev, slide: sankeyId, patch: { items: nine } }),
      /结构化卡片内容无效/,
    )
    for (const badVal of ['not-a-num', Number.NaN, Number.POSITIVE_INFINITY]) {
      await assert.rejects(
        wb.action({ operation: 'edit', id, expectedRevision: rev, slide: gaugeId, patch: { items: [{ title: 'Bad', actual: badVal }] } }),
        /结构化卡片内容无效/,
      )
    }
  })
})

test('D2 [v1.0.5/v1.1.0]: brand color / font / logo / chromeStyle null clearing without resurrection', async () => {
  await inTmpAsync('dsh-prop-d2-', async (dir) => {
    const wb = new PptWorkbench({ catalogPath: join(dir, 'catalog.jsonl') })
    const created = await buildDeckAsync({
      title: 'Brand Clear',
      outputDir: dir,
      autoUpgrade: false,
      slides: [{ layout: 'cover', title: 'Cover' }, { layout: 'bullets', title: 'Body', bullets: ['One'] }],
    })
    await wb.remember(created, {})
    const id = (await wb.action({ operation: 'list' })).projects[0].id
    let rev = (await wb.action({ operation: 'open', id })).project.revision
    const slide2Id = (await wb.action({ operation: 'open', id })).project.slides[1].id

    const CLEARABLE_FIELDS = [
      ['primaryColor', '#1E3A8A'],
      ['secondaryColor', '#D97706'],
      ['fontFamily', 'Microsoft YaHei'],
      ['headingFont', 'Calibri'],
      ['logo', TINY_PNG_URI],
      ['chromeStyle', 'academic-minimal'],
      ['footer', 'Corp Footer'],
    ]

    await forAllAsync(
      'D2-brand-null-clear-no-resurrection',
      { runs: 10 },
      (rng) => rng.sample(CLEARABLE_FIELDS, rng.int(2, CLEARABLE_FIELDS.length)),
      async (subset, idx) => {
        const setBrand = Object.fromEntries(subset)
        const r1 = await wb.action({ operation: 'edit', id, expectedRevision: rev, brand: setBrand })
        rev = r1.project.revision

        const clearBrand = Object.fromEntries(subset.map(([k]) => [k, k === 'footer' ? '' : null]))
        const r2 = await wb.action({ operation: 'edit', id, expectedRevision: rev, brand: clearBrand })
        rev = r2.project.revision

        // Unrelated edit must NEVER resurrect cleared brand fields
        const r3 = await wb.action({
          operation: 'edit',
          id,
          expectedRevision: rev,
          slide: slide2Id,
          patch: { title: `Unrelated edit ${idx}` },
        })
        rev = r3.project.revision

        const persistedBrand = readDeckProject({ deckPath: created.jsonPath }).manifest.brand || {}
        for (const [k] of subset) {
          if (k === 'logo') {
            assert.equal(persistedBrand.logo, undefined, 'brand.logo resurrected')
            assert.equal(persistedBrand.logoAssetId, undefined, 'brand.logoAssetId resurrected')
          } else {
            assert.equal(persistedBrand[k], undefined, `brand.${k} resurrected as ${JSON.stringify(persistedBrand[k])}`)
          }
        }
      },
    )
  })
})

test('D3 [v1.0.5/v1.1.0]: editDeck/undoDeck bijection, Mode B sync slide-ID preservation & nested grpSp / wide-table sanitization', async () => {
  await inTmpAsync('dsh-prop-d3-', async (dir) => {
    // 1. Undo bijection across random edit chains
    const base = await buildDeckAsync({
      title: 'Undo Bijection',
      theme: 'consulting',
      outputDir: join(dir, 'undo'),
      fileName: 'bijection',
      overwrite: true,
      autoUpgrade: false,
      smartLayout: false,
      slides: [
        { layout: 'cover', title: 'Original Cover', subtitle: 'Init' },
        { layout: 'bullets', title: 'Slide Two', bullets: ['Alpha', 'Beta'] },
        { layout: 'kpi', title: 'Slide Three', items: [{ title: 'NRR', value: '118%' }] },
      ],
    })
    const initialSnap = readDeckProject({ deckPath: base.jsonPath }).manifest.slides.map((s) => ({
      id: s.id,
      title: s.title,
      layout: s.layout,
      bullets: s.bullets,
      items: s.items,
    }))

    let rev = base.revision
    const rng = createRng(hashStringSeed('D3-undo-bijection'))
    const steps = 6
    for (let k = 0; k < steps; k += 1) {
      const ed = await editDeck({
        deckPath: base.jsonPath,
        expectedRevision: rev,
        edits: [{ slide: 2, patch: { title: `Mutated_${k}_${rng.int(10, 99)}`, bullets: [`B_${k}`] } }],
      })
      assert.equal(ed.revision, rev + 1, 'revision must increment monotonically on edit')
      rev = ed.revision
    }
    for (let k = 0; k < steps; k += 1) {
      const un = await undoDeck({ deckPath: base.jsonPath, expectedRevision: rev })
      assert.equal(un.revision, rev + 1, 'revision must increment monotonically on undo')
      rev = un.revision
    }
    const restoredSnap = readDeckProject({ deckPath: base.jsonPath }).manifest.slides.map((s) => ({
      id: s.id,
      title: s.title,
      layout: s.layout,
      bullets: s.bullets,
      items: s.items,
    }))
    assert.deepEqual(restoredSnap, initialSnap, 'N edits followed by N undos must restore exact initial slides')

    // 2. Mode B sync preserves slide IDs & metadata on arbitrary slide insertion position
    for (const insertPos of [1, 2, 3]) {
      const pDir = join(dir, `modeb-${insertPos}`)
      const proj = await buildDeckAsync({
        title: `ModeB ${insertPos}`,
        theme: 'consulting',
        outputDir: pDir,
        fileName: 'sync',
        overwrite: true,
        autoUpgrade: false,
        smartLayout: false,
        slides: [
          { layout: 'cover', title: 'Cover Page', subtitle: 'Sub' },
          { layout: 'table', title: 'Metrics Table', tableStyle: 'booktabs', rows: [['Dept', 'Val'], ['A', '10'], ['B', '20']] },
          { layout: 'kpi', title: 'Key KPIs', visual: { density: 'airy', titleSize: 38 }, items: [{ title: 'SLA', value: '99%' }] },
          { layout: 'statement', title: 'Closing Target', subtitle: 'Scale 2x' },
        ],
      })
      const before = readDeckProject({ deckPath: proj.jsonPath }).manifest
      const origIds = new Map(before.slides.map((s) => [s.title, s.id]))

      const pres = await officeKit.loadPresentation(readFileSync(proj.pptxPath))
      const added = officeKit.addBlankSlide(pres)
      officeKit.moveSlide(pres, added, insertPos)
      const sh = officeKit.addSlideTextBox(added, { text: `Inserted Slide At ${insertPos}`, x: 500000, y: 400000, w: 8000000, h: 700000 })
      officeKit.setShapeTextFormat(sh, { size: 30, bold: true })
      const editedPptx = join(pDir, 'edited.pptx')
      writeFileSync(editedPptx, await officeKit.savePresentation(pres))

      await importPptxDeck({ pptxPath: editedPptx, deckPath: proj.jsonPath })
      const after = readDeckProject({ deckPath: proj.jsonPath }).manifest
      assert.equal(after.slides.length, 5)
      const tbl = after.slides.find((s) => s.title === 'Metrics Table')
      const kpi = after.slides.find((s) => s.id === origIds.get('Key KPIs'))
      const stmt = after.slides.find((s) => s.title === 'Closing Target')
      const ins = after.slides.find((s) => s.title === `Inserted Slide At ${insertPos}`)
      assert.equal(tbl.id, origIds.get('Metrics Table'))
      assert.equal(tbl.tableStyle, 'booktabs')
      assert.equal(tbl.visual, undefined, 'Table must not steal KPI visual metadata')
      assert.ok(kpi, 'KPI slide must preserve its original slide ID across Mode B sync')
      assert.equal(stmt.id, origIds.get('Closing Target'))
      assert.ok(ins && ![...origIds.values()].includes(ins.id), 'Inserted slide must get fresh ID')
    }

    // 3. Nested <p:grpSp> zero duplication on extractPptxSlides
    const grpPres = officeKit.createPresentation()
    const gs1 = officeKit.addBlankSlide(grpPres)
    officeKit.setShapeTextFormat(officeKit.addSlideTextBox(gs1, { text: 'Cover', x: 500000, y: 1000000, w: 7000000, h: 700000 }), { size: 36, bold: true })
    const gs2 = officeKit.addBlankSlide(grpPres)
    officeKit.setShapeTextFormat(officeKit.addSlideTextBox(gs2, { text: 'Nested Group', x: 500000, y: 300000, w: 7000000, h: 600000 }), { size: 28, bold: true })
    const b1 = officeKit.addSlideTextBox(gs2, { text: 'Unique Alpha', x: 500000, y: 1400000, w: 2800000, h: 700000 })
    const b2 = officeKit.addSlideTextBox(gs2, { text: 'Unique Beta', x: 3800000, y: 1400000, w: 2800000, h: 700000 })
    const b3 = officeKit.addSlideTextBox(gs2, { text: 'Unique Gamma', x: 500000, y: 2400000, w: 2800000, h: 700000 })
    officeKit.groupShapes([officeKit.groupShapes([b1, b2]), b3])
    const grpPath = join(dir, 'grp.pptx')
    writeFileSync(grpPath, await officeKit.savePresentation(grpPres))
    const extGrp = await extractPptxSlides({ pptxPath: grpPath })
    assert.equal(extGrp.slides[1].bullets.length, 3)

    // 4. sanitizeImportedTable property across randomized wide & long tables
    forAll(
      'D3-sanitizeImportedTable',
      { runs: 80 },
      (rng) => {
        const cols = rng.int(1, 14)
        const rows = rng.int(2, 6)
        const maxCols = rng.int(2, 8)
        const maxCellChars = rng.int(20, 60)
        const table = Array.from({ length: rows }, (_, r) =>
          Array.from({ length: cols }, (_, c) => (r === 0 ? `C${c + 1}` : 'X'.repeat(rng.int(1, 110)))),
        )
        return { table, maxCols, maxCellChars, cols }
      },
      ({ table, maxCols, maxCellChars, cols }) => {
        const san = sanitizeImportedTable(table, { maxCols, maxCellChars })
        assert.ok(san.rows[0].length <= maxCols)
        assert.equal(san.droppedCols, Math.max(0, cols - maxCols))
        for (const row of san.rows) {
          for (const cell of row) {
            assert.ok([...cell].length <= maxCellChars, `cell exceeded maxCellChars (${[...cell].length} > ${maxCellChars})`)
          }
        }
      },
    )
  })
})

test('D4 [v0.35.0/v1.0.5]: reverse .docx <w:tblGrid> & .xlsx <c t="n"> numeric cells across randomized manifests', () => {
  forAll(
    'D4-reverse-docx-and-xlsx',
    { runs: 60 },
    (rng) => {
      const colCount = rng.int(2, 7)
      const rowCount = rng.int(2, 6)
      const num1 = Number(rng.float(-500, 5000).toFixed(2))
      const num2 = rng.int(1, 999)
      const special = rng.pick(['A & B <C>', '核心 "指标" > 0', 'Q1/Q2 [Test]*?:', "O'Reilly & Co"])
      const rows = [
        Array.from({ length: colCount }, (_, c) => (c === 0 ? 'Item' : `Col_${c}`)),
        ...Array.from({ length: rowCount - 1 }, (_, r) =>
          Array.from({ length: colCount }, (_, c) => (c === 0 ? `${special}_${r}` : String(rng.int(-100, 999)))),
        ),
      ]
      return { colCount, rowCount, num1, num2, special, rows, lang: rng.bool() ? 'en' : 'zh' }
    },
    ({ colCount, num1, num2, special, rows, lang }) => {
      const manifest = {
        title: `Export ${special}`,
        language: lang,
        slides: [
          { layout: 'cover', title: `Export ${special}`, subtitle: 'Sub', notes: `Cover note ${num2}` },
          { layout: 'table', title: `Table ${special}`, rows, notes: 'Table note' },
          {
            layout: 'chart',
            title: 'Chart Data',
            chart: { kind: 'column', categories: ['Q1', 'Q2'], series: [{ name: 'Metric', values: [num1, num2] }] },
          },
          {
            layout: 'gauge',
            title: 'OKR Gauge',
            items: [{ title: 'Goal', actual: num2, target: 100, max: 1000, unit: '%' }],
          },
          { layout: 'code', title: 'Code', language: 'ts', code: `const x = ${num2}; // ${special}` },
          { layout: 'mermaid', title: 'Flow', mermaid: 'flowchart LR\n  A[In] --> B[Out]' },
        ],
      }

      // 1. Reverse .docx
      const docxEntries = unzipSync(new Uint8Array(renderDeckReportDocx(manifest, lang)))
      const docXml = strFromU8(docxEntries['word/document.xml'])
      const stylesXml = strFromU8(docxEntries['word/styles.xml'])
      assert.ok(stylesXml.includes('w:default="1" w:styleId="Normal"'), '.docx missing Normal default style')
      assert.ok(docXml.includes(`const x = ${num2}`), '.docx dropped code slide')
      assert.ok(docXml.includes('flowchart LR'), '.docx dropped mermaid slide')
      assert.ok(docXml.includes(`Cover note ${num2}`), '.docx dropped speaker notes')

      const tables = findBalancedElements(docXml, 'w:tbl')
      assert.ok(tables.length >= 1, '.docx must emit <w:tbl>')
      for (const tbl of tables) {
        assert.ok(tbl.outerXml.includes('<w:tblW '), '<w:tbl> missing <w:tblW>')
        const grid = findBalancedElements(tbl.outerXml, 'w:tblGrid')[0]
        assert.ok(grid, '<w:tbl> missing required <w:tblGrid>')
        const gridCols = (grid.outerXml.match(/<w:gridCol\b/g) || []).length
        const firstRow = findBalancedElements(tbl.outerXml, 'w:tr')[0]
        const cellCount = findBalancedElements(firstRow.outerXml, 'w:tc').length
        assert.equal(gridCols, cellCount, `<w:tblGrid> gridCol count (${gridCols}) != cell count (${cellCount})`)
      }

      // 2. Reverse .xlsx
      const xlsxEntries = unzipSync(new Uint8Array(renderDeckWorkbookXlsx(manifest)))
      const wbXml = strFromU8(xlsxEntries['xl/workbook.xml'])
      const unescXml = (s) =>
        s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
      const sheetNames = [...wbXml.matchAll(/<sheet name="([^"]+)"/g)].map((m) => unescXml(m[1]))
      assert.ok(sheetNames.length >= 4)
      assert.equal(new Set(sheetNames.map((n) => n.toLowerCase())).size, sheetNames.length, 'duplicate xlsx sheet names')
      for (const name of sheetNames) {
        assert.ok(name.length <= 31, `xlsx sheet name > 31 chars: ${name}`)
        assert.doesNotMatch(name, /[\[\]:*?\/\\']/, `illegal char in xlsx sheet name: ${name}`)
      }
      // Chart sheet must encode finite numbers as true numeric cells <c r="..." t="n"><v>...</v></c>
      const chartSheetXml = strFromU8(xlsxEntries['xl/worksheets/sheet3.xml'])
      assert.ok(chartSheetXml.includes(`t="n"><v>${num1}</v></c>`), `numeric cell ${num1} not emitted with t="n"`)
      assert.ok(chartSheetXml.includes(`t="n"><v>${num2}</v></c>`), `numeric cell ${num2} not emitted with t="n"`)
    },
  )
})

test('D5 [v0.36.1]: offline HTML D hotkey conflict resolution with vs without dataModel', async () => {
  await inTmpAsync('dsh-prop-d5-', async (dir) => {
    await forAllAsync(
      'D5-hotkey-d-conflict-resolution',
      { runs: 16 },
      (rng) => ({
        withDataModel: rng.bool(),
        lang: rng.bool() ? 'zh' : 'en',
        baseVal: rng.int(50, 500),
      }),
      async ({ withDataModel, lang, baseVal }, idx) => {
        const built = await buildDeckAsync({
          title: `Hotkey ${idx}`,
          lang,
          outputDir: dir,
          fileName: `hk-${idx}`,
          overwrite: true,
          autoUpgrade: false,
          smartLayout: false,
          slides: [{ layout: 'cover', title: `Hotkey ${idx}`, subtitle: withDataModel ? 'Val {{rev}}' : 'Plain' }],
          ...(withDataModel
            ? {
                dataModel: {
                  sources: [{ id: 's', name: 's.csv', format: 'csv', content: `K,V\nA,${baseVal}` }],
                  metrics: [
                    { id: 'base', label: 'Base', kind: 'source', source: { sourceId: 's', cell: 'B2' } },
                    { id: 'rev', label: 'Rev', kind: 'formula', formula: 'base*1.2' },
                  ],
                },
              }
            : {}),
        })
        const html = readFileSync(built.htmlPath, 'utf8')
        assert.match(html, /if \(dataPanel && !drawActive && !event\.shiftKey\) return/)
        if (withDataModel) {
          assert.match(html, /Shift\+D/)
        } else {
          assert.doesNotMatch(html, /Shift\+D (?:标注|Draw)/)
        }
      },
    )
  })
})

test('D6a [robustness/security]: sanitizeFileName rejects Windows reserved names & path traversal segments', () => {
  const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
  const RESERVED_BASES = ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM9', 'LPT1', 'LPT9']

  forAll(
    'D6a-sanitizeFileName-security',
    { runs: 120, shrink: (s) => shrinkStringPreserving(s, 1) },
    (rng) => {
      const kind = rng.pick(['reserved', 'traversal', 'mixed'])
      if (kind === 'reserved') {
        const base = rng.pick(RESERVED_BASES)
        const cased = [...base].map((c) => (rng.bool() ? c.toLowerCase() : c.toUpperCase())).join('')
        const ext = rng.pick(['', '.pptx', '.html', '.tar.gz'])
        return cased + ext
      }
      if (kind === 'traversal') {
        return rng.pick(['..', '.', '../../etc/passwd', '..\\..\\Windows\\System32\\cmd', '../CON.pptx', '.../../../nul'])
      }
      return `../${rng.string('abc123/\\:*?"<>|', 4, 16)}`
    },
    (raw) => {
      const safe = sanitizeFileName(raw)
      assert.ok(safe.length > 0)
      assert.ok(!WINDOWS_RESERVED.test(safe), `reserved Windows name leaked: ${raw} -> ${safe}`)
      assert.ok(
        safe !== '.' && safe !== '..' && !safe.includes('/') && !safe.includes('\\') && !safe.includes('..'),
        `path traversal leaked: ${raw} -> ${safe}`,
      )
    },
  )
})

test('D6b [v0.36.1/v1.0.2/v1.0.3/v1.1.0]: symlink, UNC, cross-origin, stale-revision & external tamper rejection', async () => {
  // movePathsToTrash / movePathToTrash rejects relative paths, UNC paths & symlinks
  await inTmpAsync('dsh-prop-sec-', async (dir) => {
    for (let i = 0; i < 20; i += 1) {
      const rel = `rel_${i}/deck.json`
      await assert.rejects(() => movePathToTrash(rel), /绝对路径/)
      if (process.platform === 'win32') {
        await assert.rejects(() => movePathsToTrash([`\\\\server${i}\\share\\deck.pptx`]), /网络共享路径/)
      }
    }

    // Real symlink refusal
    const realFile = join(dir, 'target.txt')
    const linkFile = join(dir, 'symlink.txt')
    writeFileSync(realFile, 'secret')
    let symlinkCreated = false
    try {
      symlinkSync(realFile, linkFile)
      symlinkCreated = true
    } catch {
      // Fallback to directory junction on restricted Windows environments
      const subDir = join(dir, 'target-dir')
      const juncDir = join(dir, 'junc-dir')
      mkdirSync(subDir)
      symlinkSync(subDir, juncDir, 'junction')
      await assert.rejects(() => movePathToTrash(juncDir), /符号链接/)
    }
    if (symlinkCreated) {
      await assert.rejects(() => movePathToTrash(linkFile), /符号链接/)
      assert.equal(existsSync(realFile), true, 'symlink target must remain untouched')
    }

    // 3. Cross-origin, cross-site & stale-revision rejection on PptWorkbench
    const wb = new PptWorkbench({ catalogPath: join(dir, 'catalog.jsonl') })
    const created = await buildDeckAsync({
      title: 'Sec Deck',
      outputDir: join(dir, 'deck'),
      autoUpgrade: false,
      slides: [{ layout: 'cover', title: 'Cover' }, { layout: 'bullets', title: 'Body', bullets: ['A'] }],
    })
    await wb.remember(created, {})
    const id = (await wb.action({ operation: 'list' })).projects[0].id

    const BAD_ORIGINS = [
      'https://evil.example',
      'http://127.0.0.1:9999',
      'http://localhost:8182',
      'dsh-app://app.evil',
      'null',
      'javascript:alert(1)',
      'file://localhost',
    ]
    await forAllAsync(
      'D6-cross-origin-and-stale-rev',
      { runs: 35 },
      (rng) => ({
        badOrigin: rng.pick(BAD_ORIGINS),
        staleRev: rng.int(1, 500),
        kind: rng.pick(['pptx', 'html', 'json', 'xlsx', 'docx']),
      }),
      async ({ badOrigin, staleRev, kind }) => {
        // POST cross-origin rejected with 403
        const postRes = await wb.fetch(
          new Request('http://dsh.internal' + PPT_WORKBENCH_ROUTE, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-dsh-ppt-action': '1',
              origin: badOrigin,
              host: '127.0.0.1:8181',
            },
            body: JSON.stringify({ operation: 'list' }),
          }),
        )
        assert.equal(postRes.status, 403, `POST origin=${badOrigin} must be 403`)

        // GET download cross-origin rejected with 403
        const dlBadOrig = await wb.fetchDownload(
          new Request(`http://dsh.internal${PPT_DOWNLOAD_ROUTE}?id=${id}&kind=${kind}&revision=0`, {
            headers: { host: '127.0.0.1:8181', origin: badOrigin },
          }),
        )
        assert.equal(dlBadOrig.status, 403, `GET origin=${badOrigin} must be 403`)

        // Stale revision rejected with 409 on GET download & edit
        const dlStale = await wb.fetchDownload(
          new Request(`http://dsh.internal${PPT_DOWNLOAD_ROUTE}?id=${id}&kind=${kind}&revision=${staleRev}`, {
            headers: { host: '127.0.0.1:8181', 'sec-fetch-site': 'same-origin' },
          }),
        )
        assert.equal(dlStale.status, 409, `stale rev=${staleRev} download must be 409`)

        await assert.rejects(
          () => wb.action({ operation: 'edit', id, expectedRevision: staleRev, slide: 1, patch: { title: 'Stale' } }),
          /修订号|已被修改/,
        )
      },
    )

    // Legitimate desktop origin dsh-app://app is accepted even with cross-site sec-fetch-site
    const desktopOk = await wb.fetch(
      new Request('http://dsh.internal' + PPT_WORKBENCH_ROUTE, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-dsh-ppt-action': '1',
          origin: 'dsh-app://app',
          'sec-fetch-site': 'cross-site',
          host: '127.0.0.1:8181',
        },
        body: JSON.stringify({ operation: 'list' }),
      }),
    )
    assert.equal(desktopOk.status, 200)

    // External artifact tampering detected & blocks overwrite
    writeFileSync(created.htmlPath, '<p>tampered externally</p>')
    assert.equal(checkDeck({ deckPath: created.jsonPath }).issues.some((i) => i.code === 'artifact-conflict'), true)
    await assert.rejects(() => editDeck({ deckPath: created.jsonPath, edits: [{ slide: 1, patch: { title: 'X' } }] }), /外部修改/)
    assert.equal(readFileSync(created.htmlPath, 'utf8'), '<p>tampered externally</p>')
  })
})

test('D7 [v0.32.1]: malformed exemplars.json & taste-recipes.json non-destructive preservation', () => {
  inTmp('dsh-prop-d7-', (root) => {
    forAll(
      'D7-malformed-store-preservation',
      { runs: 40 },
      (rng) =>
        rng.pick([
          '{"broken":',
          '{"a": [1, 2,',
          '[unclosed',
          'not-json-' + rng.string('abcdef012345', 4, 12),
          '{"trailing": 1,}',
          '{',
        ]),
      (corruptPayload, idx) => {
        const ws = join(root, `ws-${idx}`)
        mkdirSync(join(ws, '.dsh-ppt'), { recursive: true })
        const exPath = join(ws, '.dsh-ppt', 'exemplars.json')
        const tastePath = join(ws, '.dsh-ppt', 'taste-recipes.json')
        writeFileSync(exPath, corruptPayload, 'utf8')
        writeFileSync(tastePath, corruptPayload, 'utf8')

        assert.deepEqual(loadWorkspaceExemplars(ws), {})
        assert.deepEqual(loadWorkspaceTasteRecipes(ws), {})
        assert.throws(() => saveWorkspaceExemplar(ws, { id: 'new-ex', name: 'New', slots: [{ layout: 'cover' }] }))
        assert.throws(() => saveWorkspaceTasteRecipe({ id: 'new-taste', name: 'New', cardMaterial: 'solid' }, ws))
        assert.equal(readFileSync(exPath, 'utf8'), corruptPayload, 'malformed exemplars.json must remain byte-identical')
        assert.equal(readFileSync(tastePath, 'utf8'), corruptPayload, 'malformed taste-recipes.json must remain byte-identical')
      },
    )
  })
})

test('D8 [v1.0.5]: " / " bilingual splitting never truncates slash-separated option lists & translates cleanly', () => {
  forAll(
    'D8-bilingual-split-soundness',
    { runs: 160 },
    (rng) => {
      const isOptionList = rng.bool()
      if (isOptionList) {
        const opts = rng.sample(['center', 'top', 'bottom', 'left', 'right', 'exec-5min', 'board-brief', 'sales-pitch', 'Excel', 'Word', 'PDF'], rng.int(2, 5))
        return { isOptionList: true, msg: `仅支持 ${opts.join(' / ')}` }
      }
      const zhSide = rng.bool()
        ? `母版参数仅支持 number / percent（共 ${rng.int(1, 9)} 项）`
        : `${genCjkPhrase(rng, 2, 5)}无效`
      const enSide = `${rng.pick(['Invalid', 'Unsupported', 'Missing', 'Use'])} ${genEnPhrase(rng, 2, 5).toLowerCase()}`
      return { isOptionList: false, msg: `${zhSide} / ${enSide}`, zhSide, enSide }
    },
    ({ isOptionList, msg, zhSide, enSide }) => {
      const split = splitBilingualMessage(msg)
      if (isOptionList) {
        assert.equal(split, null, `option list falsely split: "${msg}" -> ${JSON.stringify(split)}`)
      } else {
        assert.deepEqual(split, { zh: zhSide, en: enSide })
        const en = englishWorkbenchMessage(msg)
        assert.equal(en, enSide)
        assert.doesNotMatch(en, /[\u4e00-\u9fff]/)
      }
    },
  )
})

test('D9 [v1.0.5]: Office CSV accounting/mixed-unit numbers & PDF /Encrypt text false-positive vs real encrypted rejection', async () => {
  await inTmpAsync('dsh-prop-d9-', async (dir) => {
    // 1. Accounting negative currencies & mixed 亿/万 normalization
    await forAllAsync(
      'D9-csv-accounting-and-scale',
      { runs: 25 },
      (rng) => ({
        neg1: rng.int(100, 9000),
        neg2: rng.int(100, 9000),
        pos1: rng.int(100, 9000),
        yi1: Number(rng.float(1.1, 9.5).toFixed(1)),
        wan2: rng.int(1000, 9500),
      }),
      async ({ neg1, neg2, pos1, yi1, wan2 }, idx) => {
        const csvPath = join(dir, `fin-${idx}.csv`)
        writeFileSync(
          csvPath,
          `\uFEFFQuarter,Net Profit,Cash Flow\nQ1,"-$${neg1.toLocaleString('en-US')}","($${neg2.toLocaleString('en-US')})"\nQ2,"$${pos1.toLocaleString('en-US')}","-¥${neg1}"\nQ3,"$${pos1 + 100}","$${pos1}"\n`,
          'utf8',
        )
        const ext = await extractOfficeSource({ filePath: csvPath })
        const chartSlide = ext.slides.find((s) => s.chart)
        assert.ok(chartSlide)
        const np = chartSlide.chart.series.find((s) => s.name === 'Net Profit')
        const cf = chartSlide.chart.series.find((s) => s.name === 'Cash Flow')
        assert.equal(np.values[0], -neg1)
        assert.equal(cf.values[0], -neg2)
        assert.equal(cf.values[1], -neg1)

        const scaleCsv = join(dir, `scale-${idx}.csv`)
        writeFileSync(scaleCsv, `Quarter,GMV\nQ1,${yi1}亿\nQ2,${wan2}万\nQ3,${(yi1 + 0.5).toFixed(1)}亿\n`, 'utf8')
        const extScale = await extractOfficeSource({ filePath: scaleCsv })
        const sc = extScale.slides.find((s) => s.chart)
        assert.equal(sc.chart.unit, '亿')
        assert.ok(Math.abs(sc.chart.series[0].values[1] - wan2 / 10000) < 1e-4)
      },
    )

    // 2. PDF literal /Encrypt in plain stream vs real trailer /Encrypt
    forAll(
      'D9-pdf-encrypt-soundness',
      { runs: 60 },
      (rng) => ({
        word: genEnPhrase(rng, 2, 4),
        isActuallyEncrypted: rng.bool(),
      }),
      ({ word, isActuallyEncrypted }) => {
        if (isActuallyEncrypted) {
          const encPdf = Buffer.from(
            `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Size 2 /Encrypt 2 0 R >>\n%%EOF\n`,
          )
          assert.throws(() => extractPdfText(encPdf), /加密|Encrypted/i)
        } else {
          const stream = `BT /F1 14 Tf (${word} /Encrypt spec) Tj ET`
          const plainPdf = Buffer.from(
            `%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n2 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n%%EOF\n`,
          )
          const parsed = extractPdfText(plainPdf)
          assert.ok(parsed.lines.join(' ').includes('/Encrypt'))
          assert.ok(parsed.lines.join(' ').includes(word))
        }
      },
    )
  })
})
