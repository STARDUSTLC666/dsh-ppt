/** One drawing in 1280 x 720 stage coordinates. The preview, HTML and
 * editable PowerPoint shapes all consume these same primitives. */
import { mixHex } from './deck-themes.mjs'
import { computeTextFit, createOoxmlCtx, escapeHtml, measureEmWidth, ooxmlCustGeomShape, renderInlineHtml } from './deck-chrome.mjs'

function ceremonial(theme) {
  return ['exec-jilan', 'exec-palace'].includes(theme.id) && theme.tokens.coverMode === 'inverted-accent'
}

export function coverArt(theme) {
  const { canvas: paper, inkPrimary: ink, accentPrimary: a, accentSecondary: b } = theme.tokens
  const art = []
  const rect = (x, y, w, h, fill) => art.push({ type: 'rect', x, y, w, h, fill })
  const disc = (cx, cy, r, fill) => art.push({ type: 'ellipse', x: cx - r, y: cy - r, w: r * 2, h: r * 2, fill })
  const poly = (points, fill) => art.push({ type: 'polygon', points, fill })
  const tint = (color, strength) => mixHex(paper, color, strength)
  if (ceremonial(theme)) {
    // Double rules and a layered landscape stay below a centre-aligned title.
    const field = theme.tokens.coverBg, gold = '#F1D59B'
    rect(0, 0, 1280, 720, field)
    rect(82, 68, 1116, 2, gold)
    rect(82, 75, 1116, 1, mixHex(gold, field, .4))
    disc(1005, 566, 43, gold)
    poly([[0, 532], [258, 621], [482, 577], [740, 643], [1040, 545], [1280, 598], [1280, 720], [0, 720]], mixHex(field, gold, .3))
    poly([[0, 578], [305, 648], [670, 589], [848, 633], [1280, 510], [1280, 720], [0, 720]], mixHex(field, '#100E16', .3))
    poly([[0, 653], [367, 601], [824, 692], [1280, 590], [1280, 720], [0, 720]], mixHex(field, '#100E16', .56))
    return art
  }
  // A small print registration mark anchors the type even without metadata.
  rect(84, 85, 54, 7, a)
  rect(143, 85, 12, 7, b)
  if (theme.id === 'soft' || theme.id === 'course-sage') {
    // Cut-paper still life. The overlap is opaque, including on dark canvases.
    disc(1007, 302, 217, tint(a, .34))
    disc(1107, 219, 91, a)
    disc(988, 469, 170, b)
    rect(818, 469, 340, 170, b)
    disc(1090, 503, 136, mixHex(b, ink, .56))
    rect(954, 503, 272, 136, mixHex(b, ink, .56))
  } else if (theme.id === 'luxury-noir' || theme.id === 'velvet') {
    // Foil arch. The same solids mask the lower arcs on both surfaces.
    for (let i = 0; i < 7; i++) {
      const r = 202 - 18 * i, color = tint(a, 1 - .098 * i)
      disc(1000, 304, r, color)
      disc(1000, 304, r - 3, paper)
      rect(1000 - r, 304, r * 2, 305, color)
      rect(1003 - r, 304, r * 2 - 6, 305, paper)
    }
    disc(1000, 346, 46, a)
    rect(999, 392, 2, 217, a)
    rect(766, 609, 468, 2, a)
  } else if (theme.chromeStyle === 'editorial-folio' || theme.id === 'financial-ft') {
    // A letterpress diptych with a reverse-colour sun and mountain silhouettes.
    rect(802, 84, 394, 552, a)
    disc(999, 290, 150, mixHex(a, paper, .32))
    art.at(-1).name = 'Cover Editorial Ring 1'
    disc(999, 290, 148, a)
    disc(999, 290, 126, tint(b, .28))
    poly([[802, 434], [1034, 262], [1196, 388], [1196, 636], [802, 636]], mixHex(a, paper, .32))
    poly([[802, 525], [1196, 329], [1196, 636], [802, 636]], mixHex(a, ink, .44))
    poly([[802, 398], [1196, 580], [1196, 636], [802, 636]], mixHex(a, '#090E12', .6))
    rect(84, 635, 649, 1, tint(ink, .45))
  } else if (theme.id === 'bold' || theme.id === 'venture-daylight') {
    // Two opposing folded ribbons for the high-contrast display typefaces.
    poly([[800, 144], [974, 144], [1228, 576], [1054, 576]], a)
    poly([[800, 576], [974, 576], [1228, 144], [1054, 144]], b)
    poly([[927, 360], [1014, 211], [1101, 360], [1014, 509]], mixHex(ink, b, .2))
  } else if (theme.chromeStyle === 'keynote-spatial' || theme.id === 'data') {
    // Offset nested circles, rather than a raster gradient or a chart.
    for (let i = 0; i < 16; i++) {
      const u = i / 15
      disc(1014 + 83 * u, 360 - 112 * u, 226 - 164 * u, mixHex(a, b, u))
    }
    disc(1097, 248, 50, paper)
  } else if (theme.chromeStyle === 'academic-minimal') {
    for (let i = 0; i < 11; i++) {
      disc(1010, 360, 222 - 18 * i, tint(a, .35 + .065 * i))
      disc(1010, 360, 220 - 18 * i, paper)
    }
    rect(774, 359, 472, 2, a)
    rect(1009, 124, 2, 472, a)
    disc(1130, 239, 23, b)
  } else if (theme.chromeStyle === 'saas-bento' || theme.id === 'obsidian-amber') {
    // Swiss rhythm: a folded wave, deliberately no quantitative axis.
    for (let i = 0; i < 13; i++) {
      const x = 786 + 35 * i, y = Math.round(210 + 126 * Math.sin(.42 * i))
      poly([[x, y], [x + 26, y - 20], [x + 26, y + 236], [x, y + 256]], i === 12 ? b : mixHex(a, ink, i / 16))
    }
  } else {
    // Architectural elevation, cropped at the right and bottom trims.
    poly([[791, 720], [791, 333], [1105, 101], [1105, 720]], tint(a, .15))
    poly([[866, 720], [866, 354], [1280, 48], [1280, 720]], tint(a, .45))
    poly([[946, 720], [946, 375], [1280, 128], [1280, 720]], a)
    poly([[946, 375], [1280, 564], [1280, 720], [946, 720]], mixHex(a, '#001128', .44))
    poly([[791, 720], [1280, 419], [1280, 720]], mixHex(a, b, .6))
    poly([[946, 625], [1280, 419], [1280, 720], [946, 720]], mixHex(a, '#001024', .68))
  }
  return art
}

export function coverSvg(theme) {
  const nodes = coverArt(theme).map(({ type, x, y, w, h, points, fill }) => {
    const color = escapeHtml(fill)
    if (type === 'polygon') return `<polygon points="${points.join(' ')}" fill="${color}"/>`
    if (type === 'ellipse') return `<circle cx="${x + w / 2}" cy="${y + h / 2}" r="${w / 2}" fill="${color}"/>`
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" aria-hidden="true" preserveAspectRatio="none">${nodes.join('')}</svg>`
}

const inches = (x, y, w, h) => ({ x: x / 96, y: y / 96, w: w / 96, h: h / 96 })
function shapeXml(shape, index, ox) {
  const { type, x, y, w, h, fill, points } = shape, name = shape.name || 'Cover print ' + (index + 1)
  if (!points) return ox[type](name, inches(x, y, w, h), { fill })
  // Tight local coordinates keep individual freeforms convenient to edit.
  const xs = points.map(p => p[0]), ys = points.map(p => p[1])
  const left = Math.min(...xs), top = Math.min(...ys)
  const pathW = Math.max(...xs) - left, pathH = Math.max(...ys) - top
  const path = points.map(([px, py], i) => {
    const op = i ? 'lnTo' : 'moveTo'
    return `<a:${op}><a:pt x="${px - left}" y="${py - top}"/></a:${op}>`
  }).join('') + '<a:close/>'
  return ooxmlCustGeomShape(ox.nextId(), name, inches(left, top, pathW, pathH), path, { pathW, pathH, fill })
}

export function usePrintCover(slide, { coverVariant, theme, manifest }) {
  return !coverVariant && !slide.coverPattern && !slide.image && !slide.background && !slide.chrome &&
    !manifest.brand && !manifest.templateMaster && theme?.tokens && (theme.tokens.coverMode !== 'inverted-accent' || ceremonial(theme))
}

// Keep the user's text intact. Suppress only the parser's placeholder kicker.
function coverType({ title, subtitle, kicker, metaText, theme, total, langId, langAttr }) {
  const t = theme.tokens, rows = []
  const centered = ceremonial(theme)
  const label = /^(开场|Opening|开场 · Opening)$/i.test(kicker) ? '' : kicker
  const add = (name, value, y, h, pt, color, bold = false) => {
    if (!value) return
    const isTitle = name === 'Title'
    const width = centered ? 1088 : 654
    const fit = computeTextFit(value, inches(0, y, width, h), isTitle ? 'coverTitle' : 'body', {
      maxPt: pt, minPt: 10, lineHeight: isTitle ? 1.18 : 1.35, padXPt: isTitle ? 8 : 4, padYPt: 4, bold,
    })
    const size = fit.fontPt * fit.fontScale / 100000
    // Avoid tearing apart phrases like 下一步. Narrow the box at a natural
    // conjunction, never insert a break into editable text or Markdown.
    const halves = !centered && isTitle && fit.lines === 2 && /^([^*`\n]{4,}?)([与及和暨][^*`\n]{3,})$/.exec(value)
    const balanced = halves && Math.max(measureEmWidth(halves[1]), measureEmWidth(halves[2]))
    const w = balanced ? Math.min(width, Math.round((balanced + .55) * size * 4 / 3)) : width
    rows.push({ name, value, x: centered ? 96 : 84, w, y, h, pt: size, color, bold, centered })
  }
  if (centered) {
    add('Kicker', label, 92, 48, 14, '#F1D59B', true)
    add('Title', title, 155, subtitle ? 192 : 260, 48, '#FFFAEF', true)
    add('Subtitle', subtitle, 364, 86, 20, '#FFFAEF')
    add('Cover meta', metaText, 456, 52, 12, '#FFFAEF')
    return rows
  }
  const em = measureEmWidth(title, true)
  const large = theme.chromeStyle === 'keynote-spatial' ? 62 : 53
  const pt = Math.min(large, Math.floor(480 / Math.max(em, 1)))
  const size = pt >= 40 ? pt : Math.min(large, Math.max(31, Math.floor(950 / em)))
  add('Kicker', label, 118, 48, 13, t.accentText, true)
  add('Title', title, subtitle ? 172 : 175, subtitle ? 252 : 340, size, t.inkPrimary, true)
  add('Subtitle', subtitle, 436, 116, 20, t.inkSecondary)
  if (!metaText && theme.chromeStyle === 'editorial-folio' && total > 1) {
    const count = String(total).padStart(2, '0')
    add('Cover Editorial Colophon', langId === 'en' || langAttr === 'en-US' ? `${count} SLIDES` : `共 ${count} 页`, 567, 50, 12, t.inkSecondary)
  } else add('Cover meta', metaText, 567, 50, 12, t.inkSecondary)
  return rows
}

export function printCoverPptx(ctx) {
  const ox = createOoxmlCtx(ctx.nextId, ctx.theme, ctx.langAttr)
  const parts = coverArt(ctx.theme).map((s, i) => shapeXml(s, i, ox))
  for (const { name, value, x, y, w, h, pt, color, bold, centered } of coverType(ctx)) {
    const id = { Title: 2, Subtitle: 3, Kicker: 4 }[name]
    parts.push(ox.text(name, inches(x, y, w, h), value, {
      sz: pt, lh: name === 'Title' ? 1.18 : 1.35, align: centered ? 'ctr' : 'l',
      color, bold, heading: name === 'Title', anchor: name === 'Subtitle' ? 't' : 'ctr',
    }, id ? ctx.idBase + id : undefined))
  }
  return parts.join('')
}

export function printCoverHtml(slide, ctx) {
  const rows = coverType({ ...ctx, metaText: [slide.text, slide.source].filter(Boolean).join('  ·  ') })
  const type = rows.map(({ name, value, x, y, w, h, pt, bold, color }) => {
    const tag = name === 'Title' ? 'h1' : 'div'
    const cls = { Title: 'print-title', Subtitle: 'subtitle', Kicker: 'kicker', 'Cover meta': 'print-meta', 'Cover Editorial Colophon': 'print-meta' }[name]
    const style = `left:${x / 12.8}%;width:${w / 12.8}%;top:${y / 7.2}%;height:${h / 7.2}%;font-size:${pt / 9.6}cqw;color:${color};font-weight:${bold ? 700 : 400}`
    return `<${tag} class="${cls}" style="${escapeHtml(style)}"><span>${renderInlineHtml(value)}</span></${tag}>`
  })
  return `<div class="cover-shell${ceremonial(ctx.theme) ? ' is-inverted' : ''} print-cover">${coverSvg(ctx.theme)}${type.join('')}</div>`
}

export const PRINT_COVER_CSS = `
.slide--cover .cover-shell.print-cover{position:absolute;inset:0;container-type:inline-size;display:block;overflow:hidden}
.slide--cover .print-cover.is-inverted{border-radius:0;box-shadow:none;padding:0}
.slide--cover .print-cover.is-inverted>:not(svg){justify-content:center;text-align:center}
.slide--cover .print-cover.is-inverted .print-title>span{text-wrap:balance}
.slide--cover .print-cover>svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.slide--cover .print-cover>:not(svg){position:absolute;display:flex;align-items:center;max-width:none;line-height:1.18;margin:0;padding:0;letter-spacing:normal;text-wrap:pretty;overflow-wrap:anywhere}
.slide--cover .print-cover>.subtitle{align-items:start;line-height:1.35;text-wrap:pretty}
`
