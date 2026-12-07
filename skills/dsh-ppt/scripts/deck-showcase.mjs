/**
 * deck-showcase.mjs —— dsh-ppt 科技产品与工程展示版式引擎（mockup 设备样机 + code 语法高亮代码窗，零外部依赖）。
 */

import {
  escapeXml,
  escapeHtml,
  renderInlineHtml,
  resolveEffectiveItems,
  ooxmlSolidFill,
  computeBadgePillWidth,
  createOoxmlCtx,
} from './deck-chrome.mjs'
import { normalizeIconName, resolveSemanticIcon, renderIconBadgePptx, renderIconBadgeHtml } from './deck-icons.mjs'
import { resolveActiveTaste } from './deck-taste.mjs'

export const SHOWCASE_LAYOUTS = new Set(['mockup', 'code'])

const CODE_THEME = Object.freeze({
  bg: '#0F172A', chromeBg: '#1E293B', border: '#334155', gutter: '#64748B',
  plain: '#E2E8F0', keyword: '#C084FC', string: '#34D399', comment: '#64748B',
  number: '#FBBF24', func: '#38BDF8', type: '#F472B6', operator: '#94A3B8',
})

const KEYWORDS_BY_LANG = Object.freeze(
  Object.fromEntries(
    Object.entries({
      js: 'const let var function return async await export import from default if else for of in while switch case break new class extends try catch finally throw typeof interface type enum implements public private readonly as true false null undefined',
      py: 'def class return async await import from as if elif else for in while try except finally with yield lambda pass raise and or not is True False None self',
      sql: 'SELECT FROM WHERE JOIN LEFT RIGHT INNER ON GROUP BY ORDER HAVING LIMIT INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX AS AND OR NOT IN DISTINCT CASE WHEN THEN ELSE END WITH OVER PARTITION DESC ASC',
      sh: 'if then else fi for do done export echo cd npm npx pnpm node git curl docker kubectl python pip set local',
      go: 'package import func return type struct interface var const if else for range go defer chan select case make nil true false',
      rust: 'fn let mut pub struct enum impl trait use mod match if else for in while async await return Result Option Some None Ok Err true false',
    }).map(([k, v]) => [k, new Set(v.split(' '))]),
  ),
)

const LANG_MAP = [
  [/^(ts|tsx|typescript|js|jsx|javascript|mjs|cjs)$/, 'js'],
  [/^(py|python)$/, 'py'],
  [/^sql$/, 'sql'],
  [/^(sh|bash|zsh|shell|powershell|ps1)$/, 'sh'],
  [/^go(lang)?$/, 'go'],
  [/^(rs|rust)$/, 'rust'],
  [/^json$/, 'json'],
  [/^(yml|yaml)$/, 'yaml'],
]

function canonicalLang(raw) {
  const s = String(raw ?? '').trim().toLowerCase()
  for (const [re, lang] of LANG_MAP) if (re.test(s)) return lang
  return s || 'js'
}

export function tokenizeCodeLine(line, rawLang = 'ts') {
  const lang = canonicalLang(rawLang), kwSet = KEYWORDS_BY_LANG[lang] || KEYWORDS_BY_LANG.js
  const tokens = [], text = String(line ?? '')
  let i = 0
  const push = (kind, value) => {
    if (!value) return
    if (tokens.length > 0 && tokens[tokens.length - 1].kind === kind) tokens[tokens.length - 1].value += value
    else tokens.push({ kind, value })
  }
  while (i < text.length) {
    const ch = text[i], rest = text.slice(i)
    if (
      ((lang === 'py' || lang === 'sh' || lang === 'yaml') && ch === '#') ||
      (lang === 'sql' && rest.startsWith('--')) ||
      (lang !== 'py' && lang !== 'sql' && lang !== 'yaml' && rest.startsWith('//'))
    ) { push('comment', rest); break }
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1
      while (j < text.length) {
        if (text[j] === '\\') { j += 2; continue }
        if (text[j] === ch) { j += 1; break }
        j += 1
      }
      push(lang === 'json' && /^\s*:/.test(text.slice(j)) ? 'func' : 'string', text.slice(i, j))
      i = j; continue
    }
    const numMatch = /^(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b/.exec(rest)
    if (numMatch && (i === 0 || !/[A-Za-z0-9_$]/.test(text[i - 1]))) {
      push('number', numMatch[0]); i += numMatch[0].length; continue
    }
    const idMatch = /^[A-Za-z_$][\w$-]*/.exec(rest)
    if (idMatch) {
      const word = idMatch[0], after = text.slice(i + word.length)
      const kind = (lang === 'sql' ? kwSet.has(word.toUpperCase()) : kwSet.has(word)) ? 'keyword'
        : ((lang === 'yaml' && /^\s*:/.test(after)) || /^\s*\(/.test(after)) ? 'func'
        : /^[A-Z][A-Za-z0-9_]+$/.test(word) ? 'type' : 'plain'
      push(kind, word); i += word.length; continue
    }
    push(/[=<>!+\-*/%&|^~?:{}[\](),.;]/.test(ch) ? 'operator' : 'plain', ch)
    i += 1
  }
  return tokens.length > 0 ? tokens : [{ kind: 'plain', value: ' ' }]
}

export function extractCodeSource(slide) {
  if (typeof slide?.code === 'string' && slide.code.trim()) return slide.code.replace(/\r\n/g, '\n').trimEnd()
  if (typeof slide?.text === 'string' && slide.text.trim()) {
    const fenced = /^```[\w.+-]*\n([\s\S]*?)\n?```$/.exec(slide.text.trim())
    return (fenced ? fenced[1] : slide.text).replace(/\r\n/g, '\n').trimEnd()
  }
  return '// Add code snippet here'
}

export function computeMockupGeometry(slide, bodyTopY, bodyH) {
  const variant = String(slide?.variant || 'browser').trim().toLowerCase()
  const items = resolveEffectiveItems(slide)
  const hasSide = (variant === 'split' || variant === 'mobile') && items.length > 0
  const hasImage = Boolean(slide?.image?.assetId || slide?.image?.src)
  if (variant === 'mobile') {
    const phoneW = Math.min(3.35, bodyH * 0.56), phoneH = Math.min(bodyH - 0.08, 4.78)
    const phoneX = hasSide ? 1.12 : (13.3333 - phoneW) / 2, phoneY = bodyTopY + (bodyH - phoneH) / 2, pad = 0.14
    return {
      kind: 'mobile', frameBox: { x: phoneX, y: phoneY, w: phoneW, h: phoneH },
      screenBox: { x: +(phoneX + pad).toFixed(4), y: +(phoneY + 0.44).toFixed(4), w: +(phoneW - pad * 2).toFixed(4), h: +(phoneH - 0.62).toFixed(4) },
      sideBox: hasSide ? { x: 5.02, y: bodyTopY + 0.04, w: 7.68, h: bodyH - 0.08 } : null, hasImage,
    }
  }
  const isSplit = variant === 'split' || (hasSide && items.length > 0 && hasImage)
  const frameW = isSplit ? 7.65 : 11.45, frameH = Math.min(bodyH - 0.08, 4.82)
  const frameX = isSplit ? 0.62 : (13.3333 - frameW) / 2, frameY = bodyTopY + (bodyH - frameH) / 2, chromeH = 0.44
  return {
    kind: 'browser', frameBox: { x: frameX, y: frameY, w: frameW, h: frameH }, chromeH,
    screenBox: { x: +(frameX + 0.06).toFixed(4), y: +(frameY + chromeH + 0.02).toFixed(4), w: +(frameW - 0.12).toFixed(4), h: +(frameH - chromeH - 0.08).toFixed(4) },
    sideBox: isSplit ? { x: 8.58, y: frameY, w: 4.13, h: frameH } : null, hasImage,
  }
}

function measureCodeColumns(line) {
  let cols = 0
  for (const ch of String(line ?? '')) {
    const cp = ch.codePointAt(0) ?? 0
    cols += ((cp >= 0x2E80 && cp <= 0x9FFF) || (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0xFF00 && cp <= 0xFFEF) || (cp >= 0x3000 && cp <= 0x303F) || cp > 0x1F000) ? 1.9 : 1
  }
  return cols
}

function ooxmlCodeParagraph(lineNum, tokens, sizePt, lineHeightPt) {
  const sz = Math.round(sizePt * 100), spcPts = Math.round(lineHeightPt * 100)
  const run = (col, val, extra = '') =>
    `<a:r><a:rPr lang="en-US" sz="${sz}"${extra} dirty="0">${ooxmlSolidFill(col)}<a:latin typeface="Consolas"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t xml:space="preserve">${escapeXml(val)}</a:t></a:r>`
  const runs = [
    run(CODE_THEME.gutter, String(lineNum).padStart(2, ' ') + '  '),
    ...tokens.map((tok) => run(CODE_THEME[tok.kind] || CODE_THEME.plain, tok.value, (tok.kind === 'keyword' ? ' b="1"' : '') + (tok.kind === 'comment' ? ' i="1"' : ''))),
  ]
  return `<a:p><a:pPr algn="l"><a:lnSpc><a:spcPts val="${spcPts}"/></a:lnSpc></a:pPr>${runs.join('')}</a:p>`
}

function renderMacChromePptx(ox, prefix, box, chromeH, { bg, chromeBg, border, dotGap = 0.21, dotSize = 0.13 }) {
  const out = [
    ox.rect(`${prefix} Shell`, box, { radiusPx: 12, fill: bg, stroke: border, strokePt: 1.0, shadow: true }),
    ox.rect(`${prefix} Bar`, { x: box.x, y: box.y, w: box.w, h: chromeH }, { radiusPx: 10, fill: chromeBg }),
    ox.rect(`${prefix} Bar Mask`, { x: box.x, y: box.y + chromeH - 0.14, w: box.w, h: 0.14 }, { fill: chromeBg }),
    ox.line(`${prefix} Bar Rule`, { x: box.x, y: box.y + chromeH }, { x: box.x + box.w, y: box.y + chromeH }, { color: border, widthPt: 0.75 }),
  ]
  ;['#FF5F56', '#FFBD2E', '#27C93F'].forEach((fill, di) => {
    out.push(ox.ellipse(`${prefix} Dot ${di + 1}`, { x: box.x + 0.18 + di * dotGap, y: box.y + 0.155, w: dotSize, h: dotSize }, { fill }))
  })
  return out
}

function renderSideNotesPptx(ox, prefix, items, area, taste, { gap, iconSize, iconCenter, showTag, titlePt, bodyLh, padV, padR }) {
  const shown = items.slice(0, 4), tk = ox.tk
  const rowH = (area.h - gap * (shown.length - 1)) / shown.length
  const out = []
  shown.forEach((it, idx) => {
    const box = { x: area.x, y: area.y + idx * (rowH + gap), w: area.w, h: rowH }
    out.push(ox.card(`${prefix} Surface ${idx + 1}`, box, { fill: tk.surface1, focal: idx === 0, cardMaterial: taste.cardMaterial }))
    const iconName = normalizeIconName(it.icon) || (taste.iconMode === 'auto' ? resolveSemanticIcon(it, idx) : '')
    let tx = box.x + 0.18
    if (iconName) {
      const iy = iconCenter ? box.y + (box.h - iconSize) / 2 : box.y + 0.16
      out.push(renderIconBadgePptx(`${prefix} Icon ${idx + 1}`, { x: tx, y: iy, w: iconSize, h: iconSize }, iconName, ox.nextId, ox.theme, { style: taste.iconBadgeStyle }))
      tx += iconSize + (iconCenter ? 0.12 : 0.10)
    }
    const paras = []
    if (showTag && !iconName) paras.push([it.tag || String(idx + 1).padStart(2, '0'), { sz: 10, color: tk.accentText, bold: true, lang: 'en-US', heading: true, spc: 100, sa: 2 }])
    if (it.title) paras.push([it.title, { sz: titlePt, color: tk.inkPrimary, bold: true, heading: true, sa: it.text ? 3 : 0 }])
    if (it.text) paras.push([it.text, { sz: 12.5, color: tk.inkSecondary, lh: bodyLh }])
    out.push(ox.text(`${prefix} ${idx + 1}`, { x: tx, y: box.y + padV, w: box.x + box.w - tx - padR, h: box.h - padV * 2 }, paras))
  })
  return out
}

const getCodeItems = (slide) =>
  Array.isArray(slide.items) && slide.items.length > 0 ? slide.items
    : (Array.isArray(slide.bullets) && slide.bullets.length > 0 ? resolveEffectiveItems(slide) : [])

export function renderShowcaseSlideBodyPptx(slide, ctx) {
  const layout = slide.layout
  if (!SHOWCASE_LAYOUTS.has(layout)) return null
  const { theme, langAttr, chromeCfg, nextId, bodyTopY, bodyH, manifest = {} } = ctx
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg)
  const tk = theme.tokens, taste = resolveActiveTaste(manifest, slide), shapes = []

  if (layout === 'code') {
    const rawLines = extractCodeSource(slide).split('\n').slice(0, 22)
    const langTag = String(slide.language || 'typescript').trim()
    const fileLabel = String(slide.filename || slide.url || `snippet.${canonicalLang(langTag)}`).trim()
    const items = getCodeItems(slide)
    const hasSide = items.length > 0 && String(slide.variant || '').toLowerCase() !== 'full'
    const winW = hasSide ? 7.72 : 12.09, winH = Math.min(bodyH - 0.08, 4.82), winX = 0.62, winY = bodyTopY + (bodyH - winH) / 2, chromeH = 0.44

    shapes.push(...renderMacChromePptx(ox, 'Code Window', { x: winX, y: winY, w: winW, h: winH }, chromeH, { bg: CODE_THEME.bg, chromeBg: CODE_THEME.chromeBg, border: CODE_THEME.border }))
    shapes.push(ox.text('Code Filename', { x: winX + 0.92, y: winY + 0.06, w: winW - 2.35, h: 0.32 }, fileLabel, { sz: 11, color: '#CBD5E1', bold: true, lang: 'en-US', font: 'Consolas' }))
    const langPillW = computeBadgePillWidth(langTag.toUpperCase(), 9.5, 1.5, 0.72)
    shapes.push(ox.pill('Code Lang Pill', { x: winX + winW - langPillW - 0.14, y: winY + 0.09, w: langPillW, h: 0.26 }, langTag.toUpperCase(), {
      fill: tk.accentPrimary, fillAlpha: 0.25, stroke: tk.accentPrimary, strokeAlpha: 0.65, strokePt: 0.6,
      marginsIn: { l: 0.04, r: 0.04, t: 0.01, b: 0.01 }, sz: 9, color: '#E2E8F0', lang: 'en-US', font: 'Consolas', spc: 100,
    }))

    const maxLineCols = Math.max(24, ...rawLines.map((l) => measureCodeColumns(l) + 5))
    const availCodeW = winW - 0.44, availCodeH = winH - chromeH - 0.36
    const lineRatio = rawLines.length > 16 ? 1.34 : rawLines.length > 12 ? 1.40 : 1.44
    const codePt = Math.max(7.5, Math.min(13.0, +Math.min((availCodeH * 72) / ((Math.max(1, rawLines.length) + 0.45) * lineRatio), (availCodeW * 72) / (maxLineCols * 0.62)).toFixed(1)))
    const lineHeightPt = +(codePt * lineRatio).toFixed(2)
    shapes.push(ox.text('Code Content', { x: winX + 0.20, y: winY + chromeH + 0.18, w: availCodeW, h: availCodeH },
      rawLines.map((line, idx) => ooxmlCodeParagraph(idx + 1, tokenizeCodeLine(line, langTag), codePt, lineHeightPt)),
      { anchor: rawLines.length <= 10 ? 'ctr' : 't', marginsIn: { l: 0.04, r: 0.04, t: 0.02, b: 0.02 } }))

    if (hasSide) {
      const sideX = winX + winW + 0.28
      shapes.push(...renderSideNotesPptx(ox, 'Code Note', items, { x: sideX, y: winY, w: 12.71 - sideX, h: winH }, taste, {
        gap: 0.16, iconSize: 0.34, iconCenter: false, showTag: true, titlePt: 14, bodyLh: 1.32, padV: 0.10, padR: 0.14,
      }))
    }
    return shapes.join('')
  }

  // layout === 'mockup'
  const geom = computeMockupGeometry(slide, bodyTopY, bodyH), items = resolveEffectiveItems(slide)
  const urlText = String(slide.url || slide.filename || 'https://app.dsh-ppt.studio/workspace').trim()

  if (geom.kind === 'mobile') {
    const fb = geom.frameBox, sb = geom.screenBox, islandW = Math.min(1.05, fb.w * 0.34)
    shapes.push(
      ox.rect('Mobile Device Bezel', fb, { radiusPx: 28, fill: '#0F172A', stroke: theme.dark ? '#475569' : '#334155', strokePt: 2.0, shadow: true }),
      ox.rect('Mobile Screen Viewport', sb, { radiusPx: 18, fill: tk.canvas, stroke: tk.hairline, strokePt: 0.5 }),
      ox.rect('Dynamic Island', { x: fb.x + (fb.w - islandW) / 2, y: fb.y + 0.17, w: islandW, h: 0.16 }, { preset: 'roundRect', adj: 50000, fill: '#020617' }),
      ox.rect('Home Indicator', { x: fb.x + (fb.w - 0.96) / 2, y: fb.y + fb.h - 0.12, w: 0.96, h: 0.045 }, { preset: 'roundRect', adj: 50000, fill: '#64748B' }),
    )
    if (!geom.hasImage) {
      shapes.push(ox.text('Mobile App Header', { x: sb.x + 0.14, y: sb.y + 0.14, w: sb.w - 0.28, h: 0.42 }, slide.kicker || slide.url || 'Mobile App', {
        preset: 'roundRect', radiusPx: 8, fill: tk.accentPrimary, marginsIn: { l: 0.10, r: 0.10, t: 0.02, b: 0.02 },
        sz: 11, color: tk.inkOnAccent, bold: true, align: 'ctr', heading: true,
      }))
      const uiCards = items.slice(0, 3), cGap = 0.12, cH = (sb.h - 0.84 - cGap * Math.max(0, uiCards.length - 1)) / Math.max(1, uiCards.length)
      uiCards.forEach((it, ci) => {
        const paras = [
          ...(it.value ? [[it.value + (it.unit ? ' ' + it.unit : ''), { sz: 18, color: tk.accentText, bold: true, lang: 'en-US', heading: true, sa: 2 }]] : []),
          [it.title || it.text || '', { sz: 12, color: tk.inkPrimary, bold: true, heading: true }],
        ]
        shapes.push(ox.text(`Mobile Screen Card ${ci + 1}`, { x: sb.x + 0.14, y: sb.y + 0.68 + ci * (cH + cGap), w: sb.w - 0.28, h: cH }, paras, {
          preset: 'roundRect', radiusPx: 10, fill: ci === 0 ? tk.accentSoft : tk.surface1, stroke: ci === 0 ? tk.accentPrimary : tk.hairline, strokePt: 0.75,
          marginsIn: { l: 0.12, r: 0.12, t: 0.06, b: 0.06 },
        }))
      })
    }
  } else {
    const fb = geom.frameBox, sb = geom.screenBox, urlW = Math.min(fb.w - 2.1, 5.4)
    shapes.push(...renderMacChromePptx(ox, 'Browser', fb, geom.chromeH, { bg: tk.canvas, chromeBg: tk.surface2, border: tk.hairline, dotGap: 0.20, dotSize: 0.125 }))
    shapes.push(ox.pill('Browser Address Bar', { x: fb.x + (fb.w - urlW) / 2, y: fb.y + 0.08, w: urlW, h: 0.28 }, urlText, {
      fill: tk.canvas, stroke: tk.hairline, strokePt: 0.6, marginsIn: { l: 0.10, r: 0.10, t: 0.01, b: 0.01 },
      sz: 10, color: tk.inkMuted, bold: false, lang: 'en-US', font: 'Consolas',
    }))
    if (!geom.hasImage) {
      const navW = Math.min(1.65, sb.w * 0.21)
      shapes.push(ox.rect('Mockup Sidebar', { x: sb.x + 0.08, y: sb.y + 0.08, w: navW, h: sb.h - 0.16 }, { radiusPx: 8, fill: tk.surface1, stroke: tk.hairline, strokePt: 0.5 }))
      ;['Overview', 'Analytics', 'Workflows', 'Settings'].forEach((lbl, ni) => {
        shapes.push(ox.text(`Mockup Nav ${ni + 1}`, { x: sb.x + 0.18, y: sb.y + 0.26 + ni * 0.44, w: navW - 0.20, h: 0.34 }, lbl, {
          preset: 'roundRect', radiusPx: 6, txBox: false, fill: ni === 0 ? tk.accentSoft : '',
          marginsIn: { l: 0.08, r: 0.06, t: 0.02, b: 0.02 }, sz: 10.5, color: ni === 0 ? tk.accentText : tk.inkMuted, bold: ni === 0, lang: 'en-US',
        }))
      })
      const mainX = sb.x + navW + 0.22, mainW = sb.x + sb.w - mainX - 0.12
      const uiItems = geom.sideBox ? items.slice(0, 2) : items.slice(0, 4)
      const cols = Math.min(2, Math.max(1, uiItems.length)), rows = Math.ceil(Math.max(1, uiItems.length) / cols), cGap = 0.16
      const cW = (mainW - cGap * (cols - 1)) / cols, cH = (sb.h - 0.24 - cGap * (rows - 1)) / rows
      uiItems.forEach((it, idx) => {
        const paras = [
          ...(it.tag ? [[it.tag.toUpperCase(), { sz: 9.5, color: tk.accentText, bold: true, lang: 'en-US', spc: 100, sa: 3 }]] : []),
          ...(it.value ? [[it.value + (it.unit ? ' ' + it.unit : ''), { sz: 22, color: tk.accentText, bold: true, lang: 'en-US', heading: true, sa: 3 }]] : []),
          ...(it.title ? [[it.title, { sz: 13.5, color: tk.inkPrimary, bold: true, heading: true, sa: it.text ? 3 : 0 }]] : []),
          ...(it.text ? [[it.text, { sz: 11.5, color: tk.inkSecondary, lh: 1.32 }]] : []),
        ]
        shapes.push(ox.text(`Mockup UI Card ${idx + 1}`, { x: mainX + (idx % cols) * (cW + cGap), y: sb.y + 0.12 + Math.floor(idx / cols) * (cH + cGap), w: cW, h: cH }, paras, {
          preset: 'roundRect', radiusPx: 10, fill: idx === 0 ? tk.accentSoft : tk.surface1, stroke: idx === 0 ? tk.accentPrimary : tk.hairline, strokePt: 0.75,
          marginsIn: { l: 0.16, r: 0.16, t: 0.10, b: 0.10 },
        }))
      })
    }
  }

  if (geom.sideBox && items.length > 0) {
    shapes.push(...renderSideNotesPptx(ox, 'Mockup Feature', items, geom.sideBox, taste, {
      gap: 0.18, iconSize: 0.38, iconCenter: true, showTag: false, titlePt: 14.5, bodyLh: 1.35, padV: 0.08, padR: 0.16,
    }))
  }
  return shapes.join('')
}

function renderSideNotesHtml(items, taste, matClass, prefix, { iconSize, showTag }) {
  return items.slice(0, 4).map((it, idx) => {
    const iconName = normalizeIconName(it.icon) || (taste.iconMode === 'auto' ? resolveSemanticIcon(it, idx) : '')
    const badge = iconName
      ? renderIconBadgeHtml(iconName, { style: taste.iconBadgeStyle, size: iconSize })
      : (showTag ? `<span class="item-badge">${escapeHtml(it.tag || String(idx + 1).padStart(2, '0'))}</span>` : '')
    return `<div class="surface-card ${prefix}-note${idx === 0 ? ' is-focal' : ''}${matClass}" data-item-index="${idx}">${badge}<div class="${prefix}-note-copy">` +
      (it.title ? `<div class="card-title" data-item-field="title">${renderInlineHtml(it.title)}</div>` : '') +
      (it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : '') + `</div></div>`
  }).join('')
}

export function renderShowcaseSlideBodyHtml(slide, ctx = {}) {
  const layout = slide.layout
  if (!SHOWCASE_LAYOUTS.has(layout)) return null
  const { manifest = {} } = ctx, taste = resolveActiveTaste(manifest, slide)
  const matClass = taste.cardMaterial && taste.cardMaterial !== 'solid' ? ` mat-${taste.cardMaterial}` : ''

  if (layout === 'code') {
    const rawLines = extractCodeSource(slide).split('\n').slice(0, 22)
    const langTag = String(slide.language || 'typescript').trim()
    const fileLabel = String(slide.filename || slide.url || `snippet.${canonicalLang(langTag)}`).trim()
    const items = getCodeItems(slide), hasSide = items.length > 0 && String(slide.variant || '').toLowerCase() !== 'full'
    const linesHtml = rawLines.map((line, idx) =>
      `<div class="code-line"><span class="code-ln">${String(idx + 1).padStart(2, ' ')}</span><span class="code-src">` +
      tokenizeCodeLine(line, langTag).map((tk) => `<span class="tok-${tk.kind}">${escapeHtml(tk.value)}</span>`).join('') + `</span></div>`,
    ).join('')
    const maxLineCols = Math.max(24, ...rawLines.map((l) => measureCodeColumns(l) + 5))
    const htmlCodeFs = Math.min(
      rawLines.length > 16 ? 11.5 : rawLines.length > 13 ? 12.5 : rawLines.length > 10 ? 13.5 : 14.5,
      hasSide ? (maxLineCols > 64 ? 11.5 : maxLineCols > 52 ? 12.5 : 14.5) : (maxLineCols > 96 ? 11.5 : maxLineCols > 80 ? 12.5 : 14.5),
    )
    const htmlCodeLh = rawLines.length > 15 ? 1.34 : rawLines.length > 11 ? 1.40 : 1.48
    const winHtml = `<div class="code-window"><div class="code-chrome"><span class="win-dots"><i></i><i></i><i></i></span><span class="code-file">${escapeHtml(fileLabel)}</span><span class="code-lang">${escapeHtml(langTag.toUpperCase())}</span></div><pre class="code-body" style="--code-fs:${htmlCodeFs}px;--code-lh:${htmlCodeLh}"><code>${linesHtml}</code></pre></div>`
    if (!hasSide) return `<div class="code-stage">${winHtml}</div>`
    return `<div class="code-stage is-split">${winHtml}<div class="code-notes">${renderSideNotesHtml(items, taste, matClass, 'code', { iconSize: 17, showTag: true })}</div></div>`
  }

  const variant = String(slide.variant || 'browser').trim().toLowerCase(), items = resolveEffectiveItems(slide)
  const hasSide = (variant === 'split' || variant === 'mobile') && items.length > 0
  const urlText = String(slide.url || slide.filename || 'https://app.dsh-ppt.studio/workspace').trim()
  const rawAsset = slide.image?.assetId && manifest.assets?.[slide.image.assetId]
  const imgData = rawAsset
    ? (String(rawAsset.data || '').startsWith('data:') ? rawAsset.data : `data:${rawAsset.mime};base64,${rawAsset.data}`)
    : (typeof slide.image?.src === 'string' && slide.image.src.startsWith('data:image/') ? slide.image.src : '')
  const imgTag = imgData ? `<img class="mockup-img" src="${imgData}" alt="${escapeHtml(slide.image?.alt || slide.title || '')}"/>` : ''

  const deviceHtml = variant === 'mobile'
    ? `<div class="mockup-phone"><div class="phone-island" aria-hidden="true"></div><div class="phone-screen">` +
      (imgTag || `<div class="mobile-ui-head">${escapeHtml(slide.kicker || 'Mobile App')}</div>` + items.slice(0, 3).map((it, ci) =>
        `<div class="mobile-ui-card${ci === 0 ? ' is-accent' : ''}">${it.value ? `<div class="card-stat">${escapeHtml(it.value + (it.unit ? ' ' + it.unit : ''))}</div>` : ''}<div class="card-title">${renderInlineHtml(it.title || it.text || '')}</div></div>`).join('')) +
      `</div><div class="phone-home" aria-hidden="true"></div></div>`
    : `<div class="mockup-browser"><div class="browser-chrome"><span class="win-dots"><i></i><i></i><i></i></span><span class="browser-url">${escapeHtml(urlText)}</span></div><div class="browser-screen">` +
      (imgTag || `<div class="browser-ui-grid"><aside class="browser-ui-nav"><span class="is-on">Overview</span><span>Analytics</span><span>Workflows</span><span>Settings</span></aside><div class="browser-ui-cards">` +
        (hasSide ? items.slice(0, 2) : items.slice(0, 4)).map((it, idx) =>
          `<div class="browser-ui-card${idx === 0 ? ' is-accent' : ''}">${it.tag ? `<span class="kicker">${escapeHtml(it.tag)}</span>` : ''}${it.value ? `<div class="card-stat">${escapeHtml(it.value + (it.unit ? ' ' + it.unit : ''))}</div>` : ''}${it.title ? `<div class="card-title">${renderInlineHtml(it.title)}</div>` : ''}${it.text ? `<div class="card-body">${renderInlineHtml(it.text)}</div>` : ''}</div>`).join('') + `</div></div>`) +
      `</div></div>`

  if (!hasSide) return `<div class="mockup-stage">${deviceHtml}</div>`
  return `<div class="mockup-stage is-split is-${variant}">${deviceHtml}<div class="mockup-notes">${renderSideNotesHtml(items, taste, matClass, 'mockup', { iconSize: 18, showTag: false })}</div></div>`
}

export const SHOWCASE_CSS = `
.code-stage{display:grid;grid-template-columns:1fr;gap:clamp(16px,2vw,26px);width:100%;align-items:stretch;flex:1 1 auto;min-height:0}
.code-stage.is-split{grid-template-columns:1.68fr 1fr}
.code-window{background:#0F172A;border:1px solid #334155;border-radius:12px;overflow:hidden;box-shadow:0 18px 44px rgba(2,6,23,.24);display:flex;flex-direction:column;min-height:0;max-height:100%}
.code-chrome,.browser-chrome{display:flex;align-items:center;gap:12px;padding:10px 16px;background:#1E293B;border-bottom:1px solid #334155}
.browser-chrome{background:var(--surface2);border-bottom-color:var(--hairline)}
.win-dots{display:inline-flex;gap:6px;flex:0 0 auto}.win-dots i{width:11px;height:11px;border-radius:50%;display:block}
.win-dots i:nth-child(1){background:#FF5F56}.win-dots i:nth-child(2){background:#FFBD2E}.win-dots i:nth-child(3){background:#27C93F}
.code-file{font-family:Consolas,"SFMono-Regular",ui-monospace,monospace;font-size:13px;font-weight:600;color:#CBD5E1;margin-right:auto}
.code-lang{font-family:Consolas,monospace;font-size:11px;font-weight:700;letter-spacing:.08em;padding:2px 10px;border-radius:999px;background:rgba(56,189,248,.18);border:1px solid rgba(56,189,248,.45);color:#E2E8F0}
.code-body{margin:0;padding:14px 18px;overflow:auto;font-family:Consolas,"SFMono-Regular",ui-monospace,monospace;font-size:var(--code-fs,clamp(12px,1.08vw,15px));line-height:var(--code-lh,1.48);color:#E2E8F0;flex:1;min-height:0}
.code-line{display:flex;gap:14px;white-space:pre}.code-ln{color:#64748B;user-select:none;min-width:2ch;text-align:right}
.tok-keyword{color:#C084FC;font-weight:700}.tok-string{color:#34D399}.tok-comment{color:#64748B;font-style:italic}.tok-number{color:#FBBF24}.tok-func{color:#38BDF8}.tok-type{color:#F472B6}.tok-operator{color:#94A3B8}
.code-notes,.mockup-notes{display:flex;flex-direction:column;gap:12px;justify-content:space-between;min-height:0}
.code-note,.mockup-note{flex-direction:row;align-items:center;gap:12px;padding:14px 16px}
.mockup-stage{display:flex;justify-content:center;align-items:center;width:100%;gap:clamp(20px,2.8vw,38px)}
.mockup-stage.is-split{display:grid;grid-template-columns:1.65fr 1fr;align-items:stretch}
.mockup-stage.is-split.is-mobile{grid-template-columns:300px 1fr;align-items:center}
.mockup-browser{width:100%;background:var(--bg);border:1px solid var(--hairline);border-radius:12px;overflow:hidden;box-shadow:0 20px 48px rgba(15,23,42,.12);display:flex;flex-direction:column}
.browser-url{flex:1;max-width:440px;margin:0 auto;padding:4px 14px;border-radius:999px;background:var(--bg);border:1px solid var(--hairline);color:var(--muted);font-family:Consolas,monospace;font-size:12px;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.browser-screen{padding:16px;min-height:290px;display:flex;flex-direction:column;flex:1}
.browser-ui-grid{display:grid;grid-template-columns:140px 1fr;gap:14px;flex:1}
.browser-ui-nav{background:var(--surface1);border:1px solid var(--hairline);border-radius:8px;padding:12px 10px;display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--muted)}
.browser-ui-nav .is-on{background:var(--accent-soft);color:var(--accent-text);font-weight:700;padding:5px 8px;border-radius:6px}.browser-ui-nav span:not(.is-on){padding:5px 8px}
.browser-ui-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.browser-ui-card{background:var(--surface1);border:1px solid var(--hairline);border-radius:10px;padding:14px;display:flex;flex-direction:column;justify-content:center;gap:6px}
.browser-ui-card.is-accent,.mobile-ui-card.is-accent{background:var(--accent-soft);border-color:var(--accent)}
.mockup-phone{width:270px;background:#0F172A;border:3px solid #334155;border-radius:36px;padding:14px 12px 10px;box-shadow:0 24px 52px rgba(2,6,23,.28);display:flex;flex-direction:column;align-items:center;gap:8px;margin:0 auto}
.phone-island{width:84px;height:14px;border-radius:999px;background:#020617}
.phone-screen{width:100%;min-height:360px;background:var(--bg);border-radius:22px;padding:12px;display:flex;flex-direction:column;gap:10px;overflow:hidden}
.phone-home{width:88px;height:4px;border-radius:999px;background:#64748B;margin-top:2px}
.mobile-ui-head{background:var(--accent);color:var(--ink-on-accent);font-weight:700;font-size:12px;text-align:center;padding:8px 10px;border-radius:8px}
.mobile-ui-card{background:var(--surface1);border:1px solid var(--hairline);border-radius:10px;padding:10px 12px}
.mockup-img{width:100%;height:100%;object-fit:cover;border-radius:8px;display:block}
`
