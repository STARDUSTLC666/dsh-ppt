/**
 * deck-layouts.mjs —— dsh-ppt 模块化版式总入口与核心基础版式渲染器（零外部运行时依赖）。
 */

import { relativeLuminance, resolveChromeStyle, mixHex, bestContrastInk } from './deck-themes.mjs'
import { normalizeIconName, resolveSemanticIcon, renderIconBadgePptx, renderIconBadgeHtml } from './deck-icons.mjs'
import { resolveActiveTaste } from './deck-taste.mjs'
import { resolveTemplateMasterForSlide } from './deck-template-master.mjs'
import {
  renderPosterCoverPptx, renderPosterCoverHtml, renderCoverPatternSvgHtml, renderEditorialCoverArtPptx,
  renderSectionAgendaPptx, renderSectionAgendaHtml, AESTHETIC_STUDIO_CSS,
} from './deck-covers.mjs'
import {
  containsLatexMath, looksLikeRawLatex, unwrapOuterMathDelimiters, splitMathSegments,
  parseLatexMath, latexToMathMl, has2dMathConstruct,
} from './deck-math.mjs'
import {
  CANVAS_IN, inToEmu, ptToEmu, roundRectAdj, hexToRgbaSafeHex, escapeXml, escapeHtml,
  stripInlineMarkdown, renderInlineHtml, measureEmWidth, computeTextFit, normalizeSlideItems,
  resolveEffectiveItems, statusPalette, isNumericCell, ooxmlSolidFill, ooxmlRichParagraph,
  ooxmlMathShape, renderMathCardPptx, computeBadgePillWidth, getChromeConfig,
  renderSlideChromePptx, renderStandardHeaderPptx, renderSlideHeaderHtml, renderSlideChromeHtml,
  resolveDoDontPolarity, renderBullet2dMathRowPptx, createOoxmlCtx, CHROME_CSS,
} from './deck-chrome.mjs'
import { DIAGRAM_LAYOUTS, renderHarveyMatrixPptx, renderHarveyTableHtml, renderDiagramSlideBodyPptx, renderDiagramSlideBodyHtml, DIAGRAMS_CSS } from './deck-diagrams.mjs'
import { renderMermaidPptx, renderMermaidHtml, MERMAID_CSS } from './deck-mermaid.mjs'
import { SHOWCASE_LAYOUTS, renderShowcaseSlideBodyPptx, renderShowcaseSlideBodyHtml, SHOWCASE_CSS } from './deck-showcase.mjs'
import { PRO_CHART_LAYOUTS, renderProChartSlideBodyPptx, renderProChartSlideBodyHtml, PRO_CHARTS_CSS } from './deck-charts-pro.mjs'
import { INFOGRAPHIC_LAYOUTS, renderInfographicSlideBodyPptx, renderInfographicSlideBodyHtml, INFOGRAPHICS_CSS } from './deck-infographics.mjs'
import { EXEC_CHART_LAYOUTS, renderExecChartSlideBodyPptx, renderExecChartSlideBodyHtml, EXEC_CHARTS_CSS } from './deck-charts-exec.mjs'

export {
  CANVAS_IN, EMU_PER_IN, EMU_PER_PT, EMU_W, EMU_H, inToEmu, ptToEmu, boxToEmu, boxToCssPct, roundRectAdj,
  escapeXml, escapeHtml, stripInlineMarkdown, cleanRichText, parseInlineRuns, renderInlineHtml,
  measureEmWidth, computeTextFit, normalizeSlideItems, resolveEffectiveItems,
  ooxmlSolidFill, ooxmlLinearGradientFill, ooxmlRichParagraph, ooxmlShape, ooxmlCustGeomShape, ooxmlMathShape,
  ooxmlLine, ooxmlConnector, formatSourceLine, computeBadgePillWidth, getChromeConfig, renderSlideChromePptx, CHROME_CSS,
} from './deck-chrome.mjs'
export { DIAGRAM_LAYOUTS, parseHarveyValue, computeMarimekkoModel, computeSankeyLayout, partitionValueChainItems, computeSwotModel, DIAGRAMS_CSS } from './deck-diagrams.mjs'
export {
  extractMermaidSource, detectMermaidMode, parseMermaidFlowchart, layoutMermaidFlowchart,
  parseMermaidSequence, layoutMermaidSequence, compileMermaidSlide, renderMermaidPptx, renderMermaidHtml, MERMAID_CSS,
} from './deck-mermaid.mjs'
export { POSTER_COVER_VARIANTS, resolveSectionAgendaChapters, AESTHETIC_STUDIO_CSS } from './deck-covers.mjs'
export { SHOWCASE_LAYOUTS, tokenizeCodeLine, extractCodeSource, computeMockupGeometry, SHOWCASE_CSS } from './deck-showcase.mjs'
export { PRO_CHART_LAYOUTS, computeQuadrantModel, computeRadarModel, computeDumbbellModel, computeHeatmapModel, PRO_CHARTS_CSS } from './deck-charts-pro.mjs'
export { INFOGRAPHIC_LAYOUTS, computeMapModel, computeIsometricModel, generateVisualBrief, normalizeImageBrief, INFOGRAPHICS_CSS } from './deck-infographics.mjs'
export { EXEC_CHART_LAYOUTS, computeIssueTreeModel, computeTreemapModel, computeGaugeModel, computePricingModel, EXEC_CHARTS_CSS } from './deck-charts-exec.mjs'

export const CORE_LAYOUTS = new Set([
  'cover', 'agenda', 'section', 'bullets', 'statement', 'quote', 'kpi', 'cards', 'comparison', 'matrix',
  'swot', 'process', 'value-chain', 'marimekko', 'sankey', 'mermaid', 'callout', 'gantt', 'architecture',
  'harvey', 'tam', 'org', 'mockup', 'code', 'quadrant', 'radar', 'dumbbell', 'heatmap', 'map', 'isometric',
  'issue-tree', 'treemap', 'gauge', 'pricing', 'table', 'closing',
])

export const LAYOUT_ALIASES = Object.freeze({
  device: { layout: 'mockup', variant: 'browser' }, browser: { layout: 'mockup', variant: 'browser' },
  mobile: { layout: 'mockup', variant: 'mobile' }, snippet: { layout: 'code', variant: 'editor' },
  'bubble-matrix': { layout: 'quadrant' }, 'magic-quadrant': { layout: 'quadrant' }, spider: { layout: 'radar' },
  slope: { layout: 'dumbbell' }, 'heat-matrix': { layout: 'heatmap' },
  'world-map': { layout: 'map', variant: 'world' }, 'china-map': { layout: 'map', variant: 'china' }, 'geo-map': { layout: 'map' },
  'iso-stack': { layout: 'isometric', variant: 'stack' }, 'iso-layers': { layout: 'isometric', variant: 'stack' },
  '3d-stack': { layout: 'isometric', variant: 'stack' }, 'iso-pillars': { layout: 'isometric', variant: 'pillars' },
  mece: { layout: 'issue-tree' }, 'logic-tree': { layout: 'issue-tree' }, 'rect-map': { layout: 'treemap' },
  'budget-map': { layout: 'treemap' }, 'bullet-chart': { layout: 'gauge' }, 'okr-gauge': { layout: 'gauge' },
  tiers: { layout: 'pricing' }, packages: { layout: 'pricing' }, 'kpi-grid': { layout: 'kpi', variant: 'grid' },
  scorecard: { layout: 'kpi', variant: 'grid' }, bento: { layout: 'cards', variant: 'bento' },
  pillars: { layout: 'cards', variant: 'pillars' }, 'exec-summary': { layout: 'cards', variant: 'exec-summary' },
  timeline: { layout: 'process', variant: 'timeline' }, steps: { layout: 'process', variant: 'steps' },
  layers: { layout: 'process', variant: 'layers' }, funnel: { layout: 'process', variant: 'funnel' },
  flywheel: { layout: 'process', variant: 'flywheel' }, chevron: { layout: 'process', variant: 'chevron' },
  porter: { layout: 'value-chain' }, mekko: { layout: 'marimekko' }, 'swot-matrix': { layout: 'swot' },
  flowchart: { layout: 'mermaid', variant: 'flowchart' }, sequence: { layout: 'mermaid', variant: 'sequence' },
  'sequence-diagram': { layout: 'mermaid', variant: 'sequence' }, 'issue-action': { layout: 'comparison', variant: 'issue-action' },
  'before-after': { layout: 'comparison', variant: 'before-after' }, 'matrix-2x2': { layout: 'matrix', variant: '2x2' },
  'formula-callout': { layout: 'callout', variant: 'formula' }, takeaways: { layout: 'callout', variant: 'takeaways' },
  roadmap: { layout: 'gantt', variant: 'quarters' }, swimlane: { layout: 'gantt', variant: 'swimlane' },
  team: { layout: 'org', variant: 'team' }, gallery: { layout: 'image', variant: 'gallery' },
  'gallery-grid': { layout: 'image', variant: 'gallery' }, 'ablation-compare': { layout: 'chart-split', variant: 'chart-right' },
  waterfall: { layout: 'chart', chartKind: 'waterfall' },
})

const splitTwoSides = (items) => (items.length <= 2 ? items : [
  { title: items[0]?.title || '方案 A', bullets: items.slice(0, Math.ceil(items.length / 2)).map((x) => [x.title, x.text].filter(Boolean).join('：')) },
  { title: items[Math.ceil(items.length / 2)]?.title || '方案 B', bullets: items.slice(Math.ceil(items.length / 2)).map((x) => [x.title, x.text].filter(Boolean).join('：')) },
])

function resolveCalloutFormula(slide, variant, heroText) {
  const explicitFormula = typeof slide.formula === 'string' ? slide.formula.trim() : ''
  const segs = splitMathSegments(heroText)
  const formulaSource = explicitFormula || (segs.length === 1 && segs[0].type === 'math' ? segs[0].latex : '') || (variant === 'formula' && looksLikeRawLatex(heroText) ? unwrapOuterMathDelimiters(heroText) : '')
  const hasDistinctCaption = explicitFormula !== '' && heroText !== '' && unwrapOuterMathDelimiters(heroText) !== unwrapOuterMathDelimiters(explicitFormula)
  const items = Array.isArray(slide.items) && slide.items.length > 0 ? slide.items : (normalizeSlideItems(slide.bullets, 'callout') ?? [])
  return { formulaSource, hasDistinctCaption, items }
}

/**
 * 原生可编辑 OOXML 表格（consulting / booktabs / minimal / banded）。
 */
export function ooxmlTable(id, name, boxIn, rows, theme, langAttr, tableStyleInput) {
  const tk = theme.tokens, style = tableStyleInput || theme.defaultTableStyle || 'consulting'
  const safeRows = Array.isArray(rows) && rows.length > 0 ? rows : [['']]
  const cols = Math.max(1, ...safeRows.map((r) => r.length)), fontSizePt = cols <= 5 ? 15 : cols === 6 ? 14 : 12.5
  const weights = Array.from({ length: cols }, (_, c) => Math.min(24, Math.max(4, Math.max(3, ...safeRows.map((r) => measureEmWidth(r[c] ?? '', true))) + 2)))
  const weightSum = weights.reduce((a, b) => a + b, 0) || cols, totalWEmu = inToEmu(boxIn.w)
  const colWidths = weights.map((w) => Math.floor((w / weightSum) * totalWEmu))
  colWidths[0] += totalWEmu - colWidths.reduce((a, b) => a + b, 0)
  const numericCols = Array.from({ length: cols }, (_, c) => {
    const bodyCells = safeRows.slice(1).map((r) => String(r[c] ?? '').trim()).filter(Boolean)
    return bodyCells.length > 0 && bodyCells.filter(isNumericCell).length / bodyCells.length >= 0.6
  })
  const rowCount = safeRows.length, rowHEmu = inToEmu(Math.min(0.56, Math.max(0.38, boxIn.h / Math.max(rowCount, 1))))
  const ln = (side, pt, hex) => hex && pt > 0 ? `<a:${side} w="${ptToEmu(pt)}" cap="flat" cmpd="sng" algn="ctr">${ooxmlSolidFill(hex)}<a:prstDash val="solid"/></a:${side}>` : `<a:${side}><a:noFill/></a:${side}>`
  const noSide = ln('lnL', 0, '') + ln('lnR', 0, '')

  const trsXml = safeRows.map((row, rIdx) => {
    const isH = rIdx === 0, isL = rIdx === rowCount - 1
    const [fillHex, textColor, tSpec, bSpec] = style === 'booktabs'
      ? ['', tk.inkPrimary, isH ? [1.5, tk.inkPrimary] : [0, ''], isH ? [0.75, tk.inkPrimary] : isL ? [1.5, tk.inkPrimary] : [0, '']]
      : style === 'minimal'
        ? ['', isH ? tk.accentText : tk.inkPrimary, [0, ''], isH ? [1.25, tk.accentPrimary] : [0.5, tk.hairline]]
        : style === 'banded'
          ? [isH ? tk.accentPrimary : (rIdx % 2 === 1 ? tk.surface1 : ''), isH ? tk.inkOnAccent : tk.inkPrimary, [0, ''], [0.5, tk.hairline]]
          : [isH ? tk.surface2 : (rIdx % 2 === 0 && rIdx > 0 ? tk.surface1 : ''), tk.inkPrimary, isH ? [1.25, tk.accentPrimary] : [0, ''], isH ? [1.25, tk.accentPrimary] : isL ? [1.0, tk.inkMuted] : [0.5, tk.hairline]]
    const cells = Array.from({ length: cols }, (_, cIdx) => {
      const cellText = String(row[cIdx] ?? '')
      const para = ooxmlRichParagraph(cellText, {
        sizePt: fontSizePt, color: textColor, secondaryColor: tk.inkSecondary, accentColor: tk.accentText, codeHighlight: tk.surface2,
        bold: isH, lang: langAttr, align: (numericCols[cIdx] || (!isH && isNumericCell(cellText))) ? 'r' : 'l', font: theme.fonts.body, lineHeight: 1.25,
      })
      return `<a:tc><a:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>${para}</a:txBody><a:tcPr marL="109728" marR="109728" marT="54864" marB="54864" anchor="ctr">${noSide}${ln('lnT', tSpec[0], tSpec[1])}${ln('lnB', bSpec[0], bSpec[1])}${fillHex ? ooxmlSolidFill(fillHex) : '<a:noFill/>'}</a:tcPr></a:tc>`
    }).join('')
    return `<a:tr h="${rowHEmu}">${cells}</a:tr>`
  }).join('')

  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${escapeXml(name)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${inToEmu(boxIn.x)}" y="${inToEmu(boxIn.y)}"/><a:ext cx="${totalWEmu}" cy="${Math.max(1, rowCount) * rowHEmu}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="${style === 'booktabs' || style === 'minimal' ? '0' : '1'}"/>` +
    `<a:tblGrid>${colWidths.map((w) => `<a:gridCol w="${w}"/>`).join('')}</a:tblGrid>${trsXml}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
}

function isShortList(slide, bullets, manifest) {
  return !manifest.brand && !manifest.templateMaster && !slide.variant && !slide.formula && !slide.image &&
    bullets.length >= 2 && bullets.length <= 3 && bullets.every(b => measureEmWidth(b) <= 32 && !containsLatexMath(b))
}

function isRecap(slide, items, manifest) {
  return !manifest.brand && !manifest.templateMaster && slide.variant === 'recap' &&
    items.length > 0 && items.length <= 3 && items.every(it => !it.tag || it.tag.length <= 3)
}

export function renderCoreSlidePptx(slide, index, total, theme, langAttr, manifest = {}) {
  const tk = theme.tokens, chromeStyle = resolveChromeStyle(theme, slide, manifest.brand), chromeCfg = getChromeConfig(chromeStyle, theme)
  const idBase = (index + 1) * 10
  let dynCounter = (index + 1) * 100 + 10
  const nextId = () => ++dynCounter
  const ox = createOoxmlCtx(nextId, theme, langAttr, chromeCfg)
  const layout = slide.layout || 'bullets', variant = slide.variant || ''
  const tmSlide = resolveTemplateMasterForSlide(manifest, slide), yieldChrome = Boolean(tmSlide?.yieldChrome)
  const taste = resolveActiveTaste(manifest, slide), cardMaterial = variant === 'frameless' ? 'frameless' : taste.cardMaterial
  const resolveItemIcon = (it, idx) => normalizeIconName(it?.icon) || ((it?.icon === 'auto' || taste.iconMode === 'auto') ? resolveSemanticIcon(it, idx) : '')
  const title = slide.title || '', subtitle = slide.subtitle || '', kicker = slide.kicker || '', bullets = Array.isArray(slide.bullets) ? slide.bullets : []
  const bodyBottomY = typeof slide.takeaway === 'string' && slide.takeaway.trim() !== '' ? 6.08 : 6.72
  const bodyTopY = chromeCfg.bodyTopY, bodyH = bodyBottomY - bodyTopY
  const cardPreset = chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect'
  const finish = (arr) => arr.join('') + renderSlideChromePptx(slide, index, total, theme, langAttr, manifest, nextId)
  const shapes = []

  if (layout === 'cover') {
    const coverVariant = variant || taste.recipe?.coverVariant || ''
    const metaText = [slide.text, slide.source, !tmSlide?.yieldFooter ? manifest.brand?.footer : ''].filter(Boolean).join('  ·  ')
    if (!yieldChrome) {
      const poster = renderPosterCoverPptx(slide, { coverVariant, title, subtitle, kicker, metaText, total, theme, langAttr, manifest, idBase, nextId })
      if (poster !== null) return poster
    }
    const inverted = !yieldChrome && (coverVariant === 'inverted' || (!coverVariant && tk.coverMode === 'inverted-accent'))
    const coverFill = inverted ? tk.coverBg : tk.canvas, coverDark = relativeLuminance(coverFill) < 0.36
    const fg = inverted ? (coverDark ? '#F8FAFC' : '#0F172A') : tk.inkPrimary
    const subColor = inverted ? (coverDark ? '#E2E8F0' : '#334155') : tk.inkSecondary
    const accentRule = inverted ? (theme.id === 'exec-jilan' || theme.id === 'exec-palace' ? '#D4AF37' : tk.accentSecondary) : tk.accentPrimary
    const lockupTop = 1.95
    if (inverted) shapes.push(ox.rect('Cover backdrop', { x: 0, y: 0, w: CANVAS_IN.w, h: CANVAS_IN.h }, { fill: coverFill }))
    else if (!yieldChrome && coverVariant === 'monolith') shapes.push(ox.rect('Cover monolith band', { x: 0, y: 0, w: 0.42, h: CANVAS_IN.h }, { fill: tk.accentPrimary }))
    else if (!yieldChrome) shapes.push(renderEditorialCoverArtPptx(theme, nextId, { coverPattern: slide.coverPattern, total, langAttr }))
    shapes.push(
      ox.rect('Accent bar', { x: 0.88, y: lockupTop, w: 0.09, h: subtitle !== '' ? 3.15 : 2.05 }, { fill: accentRule }, idBase + 1),
      ...(kicker !== '' ? [ox.text('Kicker', { x: 1.22, y: 1.42, w: 8.1, h: 0.36 }, kicker.toUpperCase(), { sz: 12, color: inverted ? accentRule : tk.accentText, bold: true, spc: 180 }, idBase + 4)] : []),
      ox.fittedText('Title', { x: 1.22, y: lockupTop, w: inverted ? 10.6 : 8.1, h: 1.95 }, title, 'coverTitle', { fitOpts: { padXPt: 2, padYPt: 4 }, color: fg, bold: true, heading: true }, idBase + 2),
      ...(subtitle !== '' ? [ox.fittedText('Subtitle', { x: 1.22, y: 4.05, w: inverted ? 9.8 : 7.9, h: 1.05 }, subtitle, 'body', { maxPt: 20, minPt: 14, anchor: 't', color: subColor, lh: 1.42 }, idBase + 3)] : []),
      ox.line('Cover footer rule', { x: 0.88, y: 6.48 }, { x: inverted ? 12.45 : 9.2, y: 6.48 }, { color: inverted ? hexToRgbaSafeHex(accentRule, coverFill, 0.45) : tk.hairline, widthPt: 0.75 }),
      ...(metaText ? [ox.text('Cover meta', { x: 0.88, y: 6.62, w: 8.3, h: 0.36 }, metaText, { sz: 11, color: subColor })] : []),
    )
    return shapes.join('')
  }

  if (layout === 'closing') {
    const inverted = !yieldChrome && (variant === 'inverted' || (!variant && tk.coverMode === 'inverted-accent'))
    const closeFill = inverted ? tk.coverBg : tk.canvas, closeDark = relativeLuminance(closeFill) < 0.36
    const fg = inverted ? (closeDark ? '#F8FAFC' : '#0F172A') : tk.inkPrimary
    const accent = inverted ? (theme.id === 'exec-jilan' || theme.id === 'exec-palace' ? '#D4AF37' : '#F8FAFC') : tk.accentText
    const items = resolveEffectiveItems(slide), hasCards = (variant === 'cta-cards' || variant === 'recap' || items.length >= 2) && (slide.items?.length || bullets.length >= 2)
    if (hasCards && isRecap(slide, items, manifest)) {
      shapes.push(ox.rect('Recap mark', { x: .86, y: .92, w: .62, h: .07 }, { fill: tk.accentPrimary }))
      shapes.push(ox.fittedText('Title', { x: .86, y: 1.4, w: 3.6, h: 3.7 }, title, 'coverTitle',
        { bold: true, color: fg, heading: true, maxPt: 48, minPt: 20, anchor: 't' }, idBase + 2))
      if (subtitle) shapes.push(ox.fittedText('Subtitle', { x: .86, y: 5.85, w: 3.6, h: .75 }, subtitle, 'body', { maxPt: 16, minPt: 11, color: tk.inkSecondary }, idBase + 3))
      const step = 5.65 / items.length
      items.forEach((it, i) => {
        const y = .92 + step * i
        shapes.push(ox.line('Recap rule', { x: 4.85, y }, { x: 12.48, y }, { color: i ? tk.hairline : tk.accentPrimary, widthPt: 1 }))
        shapes.push(ox.text('Recap index ' + (i + 1), { x: 4.85, y: y + .22, w: .73, h: .44 }, it.tag || `0${i + 1}`, { sz: 17, color: tk.accentText, bold: true }))
        shapes.push(ox.fittedText('CTA Card ' + (i + 1), { x: 5.7, y: y + .16, w: 6.78, h: .67 }, it.title || '', 'cardTitle',
          { maxPt: 20, minPt: 13, bold: true, color: fg }))
        if (it.text) shapes.push(ox.fittedText('Recap detail ' + (i + 1), { x: 5.7, y: y + .84, w: 6.78, h: step - .98 }, it.text, 'cardBody',
          { maxPt: 15, minPt: 12, color: tk.inkSecondary, anchor: 't' }))
      })
      return shapes.join('')
    }
    const titleY = hasCards ? 1.35 : 2.25
    shapes.push(
      ...(inverted ? [ox.rect('Closing backdrop', { x: 0, y: 0, w: CANVAS_IN.w, h: CANVAS_IN.h }, { fill: closeFill })] : !yieldChrome ? [ox.rect('Closing top bar', { x: 0, y: 0, w: CANVAS_IN.w, h: 0.08 }, { fill: tk.accentPrimary })] : []),
      ox.text('Title', { x: 1.0, y: titleY, w: 11.33, h: 1.45 }, title || (langAttr === 'en-US' ? 'Thank You' : '谢谢'), { sz: hasCards ? 40 : 48, color: fg, bold: true, align: 'ctr', heading: true, lh: 1.15 }, idBase + 2),
      ox.rect('Closing divider', { x: 5.92, y: titleY + 1.56, w: 1.5, h: 0.05 }, { fill: inverted ? accent : tk.accentPrimary }),
      ...(subtitle !== '' ? [ox.text('Subtitle', { x: 1.5, y: titleY + 1.78, w: 10.33, h: 0.78 }, subtitle, { sz: 19, color: accent, bold: true, align: 'ctr' }, idBase + 3)] : []),
    )
    if (hasCards) {
      const cols = Math.min(3, items.length), gap = 0.22, cardW = (11.88 - gap * (cols - 1)) / cols, startX = (CANVAS_IN.w - (cardW * cols + gap * (cols - 1))) / 2
      items.slice(0, cols).forEach((it, idx) => {
        const box = { x: startX + idx * (cardW + gap), y: 4.42, w: cardW, h: 1.54 }, tu = it.text ? measureEmWidth(it.text) : 0
        const bodyFit = it.text ? computeTextFit(it.text, { w: cardW - 0.24, h: 0.85 }, 'cardBody', { maxPt: cols >= 3 && tu > 15 && tu <= 21 ? 12.6 : 13.5, minPt: 12.0, padXPt: 2, padYPt: 2 }) : { fontPt: 13.5, fontScale: 100000 }
        shapes.push(ox.text('CTA Card ' + (idx + 1), box, [
          ...(it.title ? [[it.title, { sz: 15, color: fg, bold: true, align: 'ctr', heading: true, sa: 5 }]] : []),
          ...(it.text ? [[it.text, { sz: bodyFit.fontPt, color: inverted ? '#CBD5E1' : tk.inkSecondary, align: 'ctr', lh: 1.38 }]] : []),
        ], { preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, fill: inverted ? hexToRgbaSafeHex('#FFFFFF', closeFill, 0.1) : tk.surface1, stroke: inverted ? hexToRgbaSafeHex('#FFFFFF', closeFill, 0.22) : tk.hairline, strokePt: 0.75, txBox: false, marginsIn: { l: 0.12, r: 0.12, t: 0.12, b: 0.12 }, fontScale: bodyFit.fontScale }))
      })
    }
    return shapes.join('')
  }

  if (layout === 'section') {
    if ((variant || taste.recipe?.sectionVariant || '') === 'agenda') {
      const ag = renderSectionAgendaPptx(slide, { index, total, title, subtitle, kicker, theme, langAttr, manifest, chromeCfg, idBase, nextId, yieldChrome })
      if (ag !== null) return ag
    }
    const sectionNum = /^\d+$/.test(kicker.trim()) ? kicker.trim().padStart(2, '0') : kicker
    return finish([
      ...(!yieldChrome ? [ox.rect('Section side band', { x: 0, y: 0, w: 0.16, h: CANVAS_IN.h }, { fill: tk.accentPrimary })] : []),
      ...(sectionNum !== '' && sectionNum !== title ? [ox.text('Kicker', { x: 1.05, y: 1.85, w: 10.5, h: 0.75 }, sectionNum.toUpperCase(), { anchor: 'b', sz: /^\d+$/.test(sectionNum) ? 36 : 14, color: tk.accentText, bold: true, heading: true, spc: 140 }, idBase + 1)] : []),
      ox.rect('Accent bar', { x: 1.05, y: 2.74, w: 1.45, h: 0.07 }, { fill: tk.accentPrimary }),
      ox.fittedText('Title', { x: 1.05, y: 3.0, w: 10.8, h: 1.55 }, title, 'sectionTitle', { anchor: 't', color: tk.inkPrimary, bold: true, heading: true }, idBase + 2),
      ...(subtitle !== '' ? [ox.text('Subtitle', { x: 1.05, y: 4.68, w: 9.8, h: 0.9 }, subtitle, { anchor: 't', sz: 18, color: tk.inkSecondary }, idBase + 3)] : []),
    ])
  }

  if (layout === 'statement') {
    const stmtText = title || slide.text || '', estLines = Math.max(1, Math.min(4, Math.ceil(measureEmWidth(stmtText, true) / 20)))
    const cardH = Math.max(1.85, Math.min(3.10, estLines * 0.64 + 0.90)), totalH = (kicker ? 0.54 : 0) + cardH + (subtitle ? 0.92 : 0)
    let curY = Math.max(1.25, (6.55 - totalH) / 2)
    if (kicker !== '') { shapes.push(ox.text('Kicker', { x: 1.05, y: curY, w: 10.5, h: 0.34 }, kicker.toUpperCase(), { sz: 12, color: tk.accentText, bold: true, spc: 160 }, idBase + 1)); curY += 0.54 }
    const sInset = chromeCfg.cardRadiusPx > 0 ? 0.08 : 0
    return finish([
      ...shapes,
      ox.rect('Statement surface', { x: 0.88, y: curY, w: 11.57, h: cardH }, { preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, fill: tk.surface1, stroke: tk.hairline, strokePt: 0.75 }),
      ox.rect('Accent bar', { x: 0.88 + (sInset > 0 ? 0.03 : 0), y: curY + sInset, w: 0.09, h: cardH - sInset * 2 }, { preset: sInset > 0 ? 'roundRect' : 'rect', adj: sInset > 0 ? 50000 : undefined, fill: tk.accentPrimary }),
      ox.fittedText('Statement', { x: 1.34, y: curY + 0.22, w: 10.76, h: cardH - 0.44 }, stmtText, 'statement', { color: tk.inkPrimary, secondaryColor: tk.inkSecondary, accentColor: tk.accentText, bold: true, heading: true }, idBase + 2),
      ...(subtitle !== '' ? [ox.text('Subtitle', { x: 1.34, y: curY + cardH + 0.24, w: 10.5, h: 0.68 }, subtitle, { anchor: 't', sz: 16.5, color: tk.inkSecondary }, idBase + 3)] : []),
    ])
  }

  if (layout === 'quote') {
    const quoteText = title || slide.text || '', estLines = Math.max(1, Math.min(5, Math.ceil(measureEmWidth(quoteText, true) / 22)))
    const qTextH = Math.max(1.05, Math.min(2.25, estLines * 0.56 + 0.36)), cardH = Math.max(2.65, Math.min(4.25, qTextH + (subtitle ? 1.72 : 1.15)))
    const cardY = Math.max(1.22, (6.65 - cardH) / 2), qInset = chromeCfg.cardRadiusPx > 0 ? 0.08 : 0, ruleY = cardY + 0.86 + qTextH + 0.18
    return finish([
      ox.rect('Quote card', { x: 0.88, y: cardY, w: 11.57, h: cardH }, { preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, fill: tk.surface1, stroke: tk.hairline, strokePt: 0.75 }),
      ox.rect('Quote accent rail', { x: 0.88 + (qInset > 0 ? 0.03 : 0), y: cardY + qInset, w: 0.08, h: cardH - qInset * 2 }, { preset: qInset > 0 ? 'roundRect' : 'rect', adj: qInset > 0 ? 50000 : undefined, fill: tk.accentPrimary }),
      ox.text('Quote mark', { x: 1.28, y: cardY + 0.14, w: 1.3, h: 0.92 }, '\u201C', { anchor: 't', sz: 64, color: tk.accentPrimary, bold: true, heading: true, lh: 0.88 }, idBase + 1),
      ox.fittedText('Quote', { x: 1.38, y: cardY + 0.86, w: 10.5, h: qTextH }, quoteText, 'quote', { color: tk.inkPrimary, bold: true, heading: true }, idBase + 2),
      ...(subtitle !== '' ? [
        ox.line('Quote rule', { x: 1.38, y: ruleY }, { x: 2.85, y: ruleY }, { color: tk.accentPrimary, widthPt: 1.25 }),
        ox.text('Attribution', { x: 1.38, y: ruleY + 0.10, w: 9.8, h: 0.44 }, '\u2014\u2014 ' + subtitle, { sz: 14.5, color: tk.inkMuted, bold: true }, idBase + 3),
      ] : []),
    ])
  }

  // 所有常规内容版式共享 6 套母版骨架页眉
  shapes.push(renderStandardHeaderPptx(slide, idBase, nextId, theme, langAttr, chromeCfg, { yieldChrome }))

  if (layout === 'mermaid') return finish([...shapes, renderMermaidPptx(slide, { x: 0.62, y: bodyTopY + 0.04, w: 12.09, h: bodyH - 0.10 }, nextId, chromeCfg, theme, langAttr)])
  const subCtx = { theme, langAttr, chromeCfg, nextId, bodyTopY, bodyBottomY, bodyH, manifest, cardMaterial: taste.cardMaterial, cardPreset }
  for (const fn of [renderShowcaseSlideBodyPptx, renderProChartSlideBodyPptx, renderInfographicSlideBodyPptx, renderExecChartSlideBodyPptx, renderDiagramSlideBodyPptx]) {
    const out = fn(slide, subCtx)
    if (out !== null) return finish([...shapes, out])
  }

  if (layout === 'table') {
    const tStyle = slide.tableStyle || slide.visual?.tableStyle
    shapes.push(tStyle === 'harvey'
      ? renderHarveyMatrixPptx(slide, { x: 0.62, y: bodyTopY + 0.06, w: 12.09, h: bodyH - 0.14 }, nextId, chromeCfg, theme, langAttr)
      : ooxmlTable(idBase + 3, 'Table', { x: 0.62, y: bodyTopY + 0.08, w: 12.09, h: bodyH - 0.16 }, Array.isArray(slide.rows) ? slide.rows : [['']], theme, langAttr, tStyle))
    return finish(shapes)
  }

  if (layout === 'agenda') {
    const items = resolveEffectiveItems(slide), n = Math.max(1, items.length), twoCol = n > 4, cols = twoCol ? 2 : 1, rowsPerCol = Math.ceil(n / cols)
    const gapX = 0.34, gapY = 0.18, colW = (12.09 - gapX * (cols - 1)) / cols, rowH = Math.min(0.95, (bodyH - gapY * (rowsPerCol - 1)) / rowsPerCol)
    const startY = bodyTopY + Math.max(0, (bodyH - (rowH * rowsPerCol + gapY * (rowsPerCol - 1))) / 2)
    items.forEach((it, idx) => {
      const x = 0.62 + (twoCol ? Math.floor(idx / rowsPerCol) : 0) * (colW + gapX), y = startY + (twoCol ? idx % rowsPerCol : idx) * (rowH + gapY)
      const isActive = slide.activeIndex === idx + 1 || it.status === 'accent', badge = it.tag || String(idx + 1).padStart(2, '0')
      const badgeW = chromeCfg.useDisplayNumeral ? 0.74 : computeBadgePillWidth(badge, 13.5, Math.min(2.4, colW * 0.38), 0.58)
      shapes.push(
        ox.card('Agenda Card ' + (idx + 1), { x, y, w: colW, h: rowH }, { fill: isActive ? tk.accentSoft : tk.surface1, focal: isActive }),
        chromeCfg.useDisplayNumeral
          ? ox.text('Agenda Badge ' + (idx + 1), { x: x + 0.18, y: y + (rowH - 0.54) / 2, w: badgeW, h: 0.54 }, badge, { sz: 22, color: tk.accentText, bold: true, heading: true })
          : ox.text('Agenda Badge ' + (idx + 1), { x: x + 0.18, y: y + (rowH - 0.44) / 2, w: badgeW, h: 0.44 }, badge, {
              preset: cardPreset, radiusPx: Math.min(8, chromeCfg.cardRadiusPx), txBox: false, fill: isActive ? tk.accentPrimary : tk.surface2,
              marginsIn: { l: 0.04, r: 0.04, t: 0.02, b: 0.02 }, sz: 13.5, color: isActive ? tk.inkOnAccent : tk.accentText, bold: true, align: 'ctr', heading: true,
            }),
        ox.text('Card ' + (idx + 1), { x: x + 0.36 + badgeW, y: y + 0.08, w: Math.max(1.2, colW - badgeW - 0.54), h: rowH - 0.16 }, [
          [it.title || it.text || '', { sz: 16, color: tk.inkPrimary, bold: true, heading: true, sa: it.text && it.title ? 2 : 0 }],
          ...(it.text && it.title ? [[it.text, { sz: 13.5, color: tk.inkSecondary }]] : []),
        ]),
      )
    })
    return finish(shapes)
  }

  if (layout === 'kpi') {
    const items = resolveEffectiveItems(slide).slice(0, 4), kpiVariant = variant || taste.recipe?.kpiVariant || ''
    const n = Math.max(1, items.length), cardH = Math.min(3.38, bodyH - 0.28), cardY = bodyTopY + (bodyH - cardH) / 2
    if (kpiVariant === 'spotlight' && items.length >= 2) {
      const hero = items[0], sats = items.slice(1, 4), heroBox = { x: 0.62, y: cardY, w: 5.82, h: cardH }
      const heroIcon = resolveItemIcon(hero, 0), heroLabel = hero.value ? (hero.title || hero.tag || hero.label || '') : (hero.tag || hero.label || '')
      const heroVal = (hero.value || hero.title || '—') + (hero.unit ? ' ' + hero.unit : ''), heroSt = statusPalette(hero.status, tk)
      let labelX = heroBox.x + 0.30
      shapes.push(ox.card('KPI Hero Surface', heroBox, { fill: tk.surface2, focal: true, cardMaterial: cardMaterial === 'glass' ? 'glass' : (cardMaterial === 'solid' ? 'solid' : 'editorial-rule') }))
      if (heroIcon) { shapes.push(renderIconBadgePptx('KPI Hero Badge', { x: labelX, y: heroBox.y + 0.28, w: 0.44, h: 0.44 }, heroIcon, nextId, theme, { style: taste.iconBadgeStyle })); labelX += 0.56 }
      if (heroLabel) shapes.push(ox.text('KPI Hero Label', { x: labelX, y: heroBox.y + 0.30, w: heroBox.x + heroBox.w - labelX - 0.26, h: 0.40 }, heroLabel, { sz: 15, color: tk.inkSecondary, bold: true }))
      shapes.push(ox.fittedText('KPI Hero Value', { x: heroBox.x + 0.30, y: heroBox.y + 0.88, w: heroBox.w - 0.60, h: 1.38 }, heroVal, 'kpiValue', { maxPt: 60, minPt: 30, color: tk.accentText, bold: true, heading: true, lh: 1.02 }))
      if (hero.delta) shapes.push(ox.pill('KPI Hero Delta', { x: heroBox.x + 0.30, y: heroBox.y + 2.34, w: computeBadgePillWidth(hero.delta, 12.5, heroBox.w - 0.60, 1.25), h: 0.38 }, hero.delta, { fill: heroSt.bg, stroke: tk.accentPrimary, strokePt: 0.6, sz: 12.5, color: heroSt.fg }))
      if (hero.text) { const dy = heroBox.y + (hero.delta ? 2.84 : 2.40); shapes.push(ox.text('Card 1', { x: heroBox.x + 0.30, y: dy, w: heroBox.w - 0.60, h: Math.max(0.55, heroBox.y + heroBox.h - dy - 0.16) }, hero.text, { anchor: 't', sz: 14.5, color: tk.inkSecondary, lh: 1.4 })) }
      const rightX = 6.86, rightW = 5.85, satGap = 0.18, satH = (cardH - satGap * (sats.length - 1)) / sats.length
      sats.forEach((it, si) => {
        const sy = cardY + si * (satH + satGap), sIcon = resolveItemIcon(it, si + 1), st = statusPalette(it.status, tk)
        const valText = (it.value || it.title || '—') + (it.unit ? ' ' + it.unit : ''), lblText = it.value ? (it.title || it.tag || it.label || '') : (it.tag || it.label || '')
        const valW = Math.min(2.35, Math.max(1.55, rightW * 0.38)), valX = rightX + rightW - valW
        shapes.push(ox.line('KPI Sat Top ' + (si + 1), { x: rightX, y: sy }, { x: rightX + rightW, y: sy }, { color: si === 0 ? tk.accentPrimary : tk.hairline, widthPt: si === 0 ? 1.5 : 0.75 }))
        if (si === sats.length - 1) shapes.push(ox.line('KPI Sat Bot', { x: rightX, y: sy + satH }, { x: rightX + rightW, y: sy + satH }, { color: tk.hairline, widthPt: 0.6 }))
        let infoX = rightX + 0.04
        if (sIcon) { shapes.push(renderIconBadgePptx('KPI Sat Icon ' + (si + 1), { x: infoX, y: sy + (satH - 0.38) / 2, w: 0.38, h: 0.38 }, sIcon, nextId, theme, { style: taste.iconBadgeStyle })); infoX += 0.50 }
        shapes.push(
          ox.text('Card ' + (si + 2), { x: infoX, y: sy + 0.10, w: Math.max(1.8, valX - infoX - 0.16), h: satH - 0.18 }, [
            ...(lblText ? [[lblText, { sz: 14, color: tk.inkPrimary, bold: true, heading: true, sa: it.text ? 3 : 0 }]] : []),
            ...(it.text ? [[it.text, { sz: 12.5, color: tk.inkSecondary, lh: 1.3 }]] : []),
          ]),
          ox.text('KPI Sat Val ' + (si + 1), { x: valX, y: sy + 0.08, w: valW, h: satH - (it.delta ? 0.38 : 0.14) }, valText, { sz: sats.length >= 3 ? 26 : 32, color: tk.inkPrimary, bold: true, align: 'r', heading: true, lh: 1.05 }),
          ...(it.delta ? [ox.text('KPI Sat Delta ' + (si + 1), { x: valX, y: sy + satH - 0.34, w: valW, h: 0.28 }, it.delta, { sz: 11.5, color: st.fg, bold: true, align: 'r' })] : []),
        )
      })
      return finish(shapes)
    }
    const gap = 0.28, cardW = (12.09 - gap * (n - 1)) / n, effMat = kpiVariant === 'frameless' ? 'frameless' : cardMaterial
    const padX = effMat === 'frameless' || effMat === 'editorial-rule' ? 0.04 : 0.24
    items.forEach((it, idx) => {
      const x = 0.62 + idx * (cardW + gap), st = statusPalette(it.status, tk), iconName = resolveItemIcon(it, idx)
      const valText = (it.value || it.title || '—') + (it.unit ? ' ' + it.unit : ''), labelText = it.value ? (it.title || it.tag || it.label || '') : (it.tag || it.label || '')
      shapes.push(ox.card('KPI Surface ' + (idx + 1), { x, y: cardY, w: cardW, h: cardH }, { fill: tk.surface1, focal: idx === 0, cardMaterial: effMat }))
      let lblLeft = x + padX
      if (iconName) { shapes.push(renderIconBadgePptx('KPI Icon ' + (idx + 1), { x: lblLeft, y: cardY + 0.22, w: 0.38, h: 0.38 }, iconName, nextId, theme, { style: taste.iconBadgeStyle })); lblLeft += 0.48 }
      if (labelText) shapes.push(ox.text('KPI Label ' + (idx + 1), { x: lblLeft, y: cardY + 0.24, w: Math.max(0.8, x + cardW - padX - lblLeft), h: 0.38 }, labelText, { sz: 13.5, color: tk.inkMuted, bold: true }))
      shapes.push(ox.fittedText('KPI Value ' + (idx + 1), { x: x + padX, y: cardY + 0.72, w: cardW - padX * 2, h: 1.15 }, valText, 'kpiValue', {
        maxPt: effMat === 'frameless' ? (n >= 4 ? 42 : 52) : (n >= 4 ? 38 : 46), minPt: 24, color: idx === 0 ? tk.accentText : tk.inkPrimary, bold: true, heading: true, lh: 1.05,
      }))
      if (it.delta) shapes.push(ox.pill('KPI Delta ' + (idx + 1), { x: x + padX, y: cardY + 1.98, w: computeBadgePillWidth(it.delta, 12, cardW - padX * 2, 1.15), h: 0.36 }, it.delta, { fill: st.bg, stroke: chromeCfg.cardBorderless ? '' : tk.hairline, strokePt: 0.5, sz: 12, color: st.fg, marginsIn: { l: 0.05, r: 0.05, t: 0.02, b: 0.02 } }))
      if (it.text) {
        const dy = cardY + (it.delta ? 2.46 : 2.02)
        shapes.push(ox.fittedText('Card ' + (idx + 1), { x: x + padX, y: dy, w: cardW - padX * 2, h: Math.max(0.5, cardY + cardH - dy - 0.18) }, it.text, 'cardBody', { maxPt: 14.5, minPt: 13.5, anchor: 't', color: tk.inkSecondary, lh: 1.38 }))
      }
    })
    return finish(shapes)
  }

  if (layout === 'cards') {
    const items = resolveEffectiveItems(slide), cardsVariant = variant || taste.recipe?.cardsVariant || ''
    const isBentoHero = cardsVariant === 'bento-hero' && items.length >= 2 && items.length <= 4, isFrameless = cardsVariant === 'frameless'
    const effMat = isFrameless ? 'frameless' : cardMaterial, gap = isFrameless ? 0.34 : 0.24
    let topOffset = bodyTopY, availH = bodyH
    if (cardsVariant === 'exec-summary' && (subtitle || slide.text)) {
      shapes.push(ox.text('Exec thesis banner', { x: 0.62, y: bodyTopY, w: 12.09, h: 0.96 }, slide.text || subtitle, {
        preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, txBox: false, fill: tk.accentSoft, stroke: chromeCfg.cardBorderless ? '' : tk.accentPrimary, strokePt: 0.75,
        marginsIn: { l: 0.22, r: 0.22, t: 0.08, b: 0.08 }, sz: 15.5, color: tk.inkPrimary, bold: true, lh: 1.35,
      }))
      topOffset = bodyTopY + 1.18; availH = bodyBottomY - topOffset
    }
    const cardBoxes = isBentoHero
      ? (() => {
          const leftW = 12.09 * 0.43 - gap / 2, rightW = 12.09 - leftW - gap, rc = items.length - 1, rH = (availH - gap * (rc - 1)) / rc
          return [{ x: 0.62, y: topOffset, w: leftW, h: availH }, ...Array.from({ length: rc }, (_, ri) => ({ x: 0.62 + leftW + gap, y: topOffset + ri * (rH + gap), w: rightW, h: rH }))]
        })()
      : computeCardGridBoxes(Math.max(1, items.length), cardsVariant, { x: 0.62, y: topOffset, w: 12.09, h: availH }, gap)

    items.slice(0, cardBoxes.length).forEach((it, idx) => {
      const box = cardBoxes[idx], isInvHero = isBentoHero && idx === 0, isHero = (cardsVariant === 'bento' || isBentoHero) && idx === 0, iconName = resolveItemIcon(it, idx)
      if (isInvHero) {
        const heroA = tk.coverBg && relativeLuminance(tk.coverBg) < 0.18 ? tk.coverBg : (relativeLuminance(tk.accentPrimary) < 0.22 ? tk.accentPrimary : mixHex(tk.accentPrimary, '#0F172A', 0.42))
        const heroB = mixHex(heroA, tk.accentSecondary && relativeLuminance(tk.accentSecondary) < 0.28 ? tk.accentSecondary : '#0F172A', 0.34)
        shapes.push(ox.rect('Card Hero Surface', box, { preset: 'roundRect', radiusPx: Math.max(10, chromeCfg.cardRadiusPx), gradientStops: [{ offset: 0, color: heroA }, { offset: 1, color: heroB }], gradientAngle: 140, shadow: theme.shadow }))
      } else {
        shapes.push(ox.card('Card Surface ' + (idx + 1), box, { fill: isHero ? tk.surface2 : tk.surface1, focal: isHero || idx === 0, cardMaterial: effMat }))
        if (isFrameless && idx > 0 && box.y === cardBoxes[idx - 1].y) shapes.push(ox.line('Frameless Divider ' + idx, { x: box.x - gap / 2, y: box.y + 0.10 }, { x: box.x - gap / 2, y: box.y + box.h - 0.10 }, { color: tk.hairline, widthPt: 0.5 }))
      }
      const padX = !isInvHero && (effMat === 'frameless' || effMat === 'editorial-rule') ? 0.04 : 0.24
      const badge = it.tag || String(idx + 1).padStart(2, '0'), titleColor = isInvHero ? '#F8FAFC' : tk.inkPrimary, bodyColor = isInvHero ? '#E2E8F0' : tk.inkSecondary, statColor = isInvHero ? '#FDE68A' : tk.accentText
      let headerRowH = 0.42
      if (iconName) {
        shapes.push(renderIconBadgePptx('Card Icon ' + (idx + 1), { x: box.x + padX, y: box.y + 0.20, w: 0.40, h: 0.40 }, iconName, nextId, theme, { style: isInvHero ? 'ring' : taste.iconBadgeStyle, color: isInvHero ? '#FFFFFF' : tk.accentPrimary, stroke: isInvHero ? '#FFFFFF' : tk.accentPrimary }))
        if (it.tag) shapes.push(ox.text('Card Tag ' + (idx + 1), { x: box.x + padX + 0.50, y: box.y + 0.22, w: Math.max(0.8, box.w - padX * 2 - 0.50), h: 0.34 }, it.tag.toUpperCase(), { sz: 10.5, color: isInvHero ? '#CBD5E1' : tk.accentText, bold: true, spc: 120 }))
        headerRowH = 0.52
      } else if (chromeCfg.useDisplayNumeral || isFrameless) {
        const isNum = /^\d+$/.test(badge)
        shapes.push(ox.text('Card Badge ' + (idx + 1), { x: box.x + padX, y: box.y + 0.16, w: Math.min(2.8, box.w - padX * 2), h: 0.44 }, badge, { sz: isNum ? 24 : 12, color: isInvHero ? '#FDE68A' : tk.accentText, bold: true, heading: true, spc: isNum ? 0 : 120 }))
        headerRowH = 0.50
      } else {
        const bw = computeBadgePillWidth(badge, 11, box.w - padX * 2, 0.54)
        shapes.push(ox.text('Card Badge ' + (idx + 1), { x: box.x + padX, y: box.y + 0.20, w: bw, h: 0.30 }, badge, {
          preset: cardPreset, radiusPx: Math.min(6, chromeCfg.cardRadiusPx), txBox: false, fill: isInvHero ? '#FFFFFF' : (isHero ? tk.accentPrimary : tk.accentSoft), fillAlpha: isInvHero ? 0.16 : 1,
          marginsIn: { l: 0.04, r: 0.04, t: 0.01, b: 0.01 }, sz: 11, color: isInvHero ? '#FFFFFF' : (isHero ? tk.inkOnAccent : tk.accentText), bold: true, align: 'ctr',
        }))
      }
      const innerTop = box.y + 0.20 + headerRowH, innerBox = { x: box.x + padX, y: innerTop, w: box.w - padX * 2, h: Math.max(0.5, box.y + box.h - innerTop - 0.16) }
      const bodyLines = [...(it.text ? [it.text] : []), ...(it.bullets ?? [])]
      const fit = computeTextFit([it.title || '', ...bodyLines], innerBox, 'cardBody', { maxPt: isInvHero ? 16 : 15.5, minPt: 13.5, padXPt: 2, padYPt: 2 })
      shapes.push(ox.text('Card ' + (idx + 1), innerBox, [
        ...(it.title ? [[it.title, { sz: Math.min(isInvHero ? 21 : 18, fit.fontPt + (isInvHero ? 4 : 2)), color: titleColor, bold: true, heading: true, lh: 1.25, sa: bodyLines.length || it.value ? 6 : 0 }]] : []),
        ...(it.value ? [[it.value + (it.unit ? ' ' + it.unit : ''), { sz: isInvHero ? 30 : 24, color: statColor, bold: true, heading: true, sa: 4 }]] : []),
        ...(it.text ? [[it.text, { sz: fit.fontPt, color: bodyColor, accentColor: statColor, lh: 1.42, sa: it.bullets?.length ? 5 : 0 }]] : []),
        ...(it.bullets ?? []).map((b) => [b, { sz: fit.fontPt, color: bodyColor, accentColor: statColor, bullet: true, bulletColor: isInvHero ? '#FDE68A' : tk.accentPrimary, lh: 1.38, sa: 4, autoLeadBold: true }]),
      ], { anchor: 't', fontScale: fit.fontScale }))
    })
    return finish(shapes)
  }

  if (layout === 'comparison') {
    const items = resolveEffectiveItems(slide)
    if (variant === 'issue-action') {
      const pairs = items.slice(0, 4), rc = Math.max(1, pairs.length), gapY = 0.18, rowH = Math.min(1.12, (bodyH - gapY * (rc - 1)) / rc), startY = bodyTopY + (bodyH - (rowH * rc + gapY * (rc - 1))) / 2
      const boxM = { l: 0.22, r: 0.16, t: 0.08, b: 0.08 }
      pairs.forEach((it, idx) => {
        const y = startY + idx * (rowH + gapY)
        shapes.push(
          ox.text('Issue Card ' + (idx + 1), { x: 0.62, y, w: 5.56, h: rowH }, it.title || '', { preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, txBox: false, fill: tk.surface1, stroke: chromeCfg.cardBorderless ? '' : tk.hairline, strokePt: 0.75, marginsIn: boxM, sz: 15, bold: true }),
          ox.rect('Issue Bar ' + (idx + 1), { x: 0.62, y, w: 0.07, h: rowH }, { fill: tk.negative }),
          ox.rect('Bridge Arrow ' + (idx + 1), { x: 6.40, y: y + (rowH - 0.28) / 2, w: 0.52, h: 0.28 }, { preset: 'rightArrow', fill: tk.accentPrimary }),
          ox.text('Action Card ' + (idx + 1), { x: 7.15, y, w: 5.56, h: rowH }, it.text || (it.bullets ?? []).join('；') || '', { preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, txBox: false, fill: tk.accentSoft, stroke: chromeCfg.cardBorderless ? '' : tk.accentPrimary, strokePt: 0.75, marginsIn: boxM, sz: 15, secondaryColor: tk.inkSecondary, autoLeadBold: true }),
        )
      })
    } else {
      const twoSides = splitTwoSides(items), isDoDont = variant === 'do-dont', doFirst = isDoDont && resolveDoDontPolarity(twoSides)
      ;[0, 1].forEach((side) => {
        const it = twoSides[side] ?? { title: side === 0 ? '对照项' : '推荐项', text: '' }, x = 0.62 + side * 6.23, colW = 5.86
        const isPos = isDoDont ? (doFirst ? side === 0 : side === 1) : side === 1
        const headFill = isDoDont ? (isPos ? tk.positive : tk.negative) : (side === 0 ? tk.surface2 : tk.accentPrimary)
        const rawTitle = it.title || (side === 0 ? '现状 / 对照' : '方案 / 目标')
        const prefix = isDoDont && !/^[✓✔✗✘]\s*/.test(stripInlineMarkdown(rawTitle).trim()) ? (isPos ? '✓  ' : '✗  ') : ''
        const cBox = { x: x + 0.24, y: bodyTopY + 0.80, w: colW - 0.48, h: bodyH - 1.0 }
        const fit = computeTextFit([...(it.text ? [it.text] : []), ...(it.bullets ?? [])], cBox, 'cardBody', { maxPt: 16, minPt: 13.5 })
        shapes.push(
          ox.rect('Comparison Card ' + (side + 1), { x, y: bodyTopY, w: colW, h: bodyH }, { preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, fill: side === 1 && !isDoDont ? tk.accentSoft : tk.surface1, stroke: chromeCfg.cardBorderless ? '' : (isPos ? (isDoDont ? tk.positive : tk.accentPrimary) : tk.hairline), strokePt: isPos ? 1.0 : 0.75 }),
          ox.text('Comparison Header ' + (side + 1), { x, y: bodyTopY, w: colW, h: 0.62 }, prefix + rawTitle, { txBox: false, fill: headFill, marginsIn: { l: 0.24, r: 0.24, t: 0.04, b: 0.04 }, sz: 16.5, color: isDoDont || side === 1 ? bestContrastInk(headFill) : tk.inkPrimary, bold: true, heading: true }),
          ox.text('Comparison ' + (side + 1), cBox, [
            ...(it.text ? [[it.text, { sz: fit.fontPt, secondaryColor: tk.inkSecondary, lh: 1.44, sa: 6, autoLeadBold: true }]] : []),
            ...(it.bullets ?? []).map((b) => [b, { sz: fit.fontPt, secondaryColor: tk.inkSecondary, bullet: true, bulletColor: side === 1 ? tk.accentPrimary : tk.inkMuted, lh: 1.42, sa: 6, autoLeadBold: true }]),
          ], { anchor: 't', fontScale: fit.fontScale }),
        )
      })
    }
    return finish(shapes)
  }

  if (layout === 'matrix') {
    const items = resolveEffectiveItems(slide).slice(0, 4), plotX = 1.18, plotY = bodyTopY + 0.08, plotW = 11.45, plotH = bodyH - 0.36, gap = 0.28, qW = (plotW - gap) / 2, qH = (plotH - gap) / 2
    shapes.push(
      ox.line('Matrix X axis', { x: plotX - 0.16, y: plotY + plotH / 2 }, { x: plotX + plotW + 0.16, y: plotY + plotH / 2 }, { color: tk.inkMuted, widthPt: 1.25, tailArrow: true }),
      ox.line('Matrix Y axis', { x: plotX + plotW / 2, y: plotY + plotH + 0.14 }, { x: plotX + plotW / 2, y: plotY - 0.14 }, { color: tk.inkMuted, widthPt: 1.25, tailArrow: true }),
    )
    for (let idx = 0; idx < 4; idx++) {
      const it = items[idx] ?? { title: '象限 ' + (idx + 1), text: '' }, isTarget = idx === 1
      shapes.push(ox.text('Matrix Quadrant ' + (idx + 1), { x: plotX + (idx % 2) * (qW + gap), y: plotY + Math.floor(idx / 2) * (qH + gap), w: qW, h: qH }, [
        ...(it.tag ? [[it.tag.toUpperCase(), { sz: 10.5, color: isTarget ? tk.accentText : tk.inkMuted, bold: true, spc: 120, sa: 3 }]] : []),
        [it.title || '', { sz: 16, bold: true, heading: true, sa: 4 }],
        ...(it.text ? [[it.text, { sz: 13.5, color: tk.inkSecondary, lh: 1.38 }]] : []),
        ...(it.bullets ?? []).map((b) => [b, { sz: 13.5, color: tk.inkSecondary, bullet: true, bulletColor: tk.accentPrimary, sa: 2 }]),
      ], { preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, txBox: false, fill: isTarget ? tk.accentSoft : tk.surface1, stroke: chromeCfg.cardBorderless ? '' : (isTarget ? tk.accentPrimary : tk.hairline), strokePt: isTarget ? 1.25 : 0.75, marginsIn: { l: 0.22, r: 0.22, t: 0.14, b: 0.14 } }))
    }
    return finish(shapes)
  }

  if (layout === 'callout') {
    const heroText = slide.text || subtitle || '', { formulaSource, hasDistinctCaption, items } = resolveCalloutFormula(slide, variant, heroText)
    let cursorY = bodyTopY + 0.06
    if (formulaSource !== '') {
      const calloutH = items.length > 0 ? (hasDistinctCaption ? 1.54 : 1.76) : Math.min(3.10, bodyH - (hasDistinctCaption ? 0.68 : 0.16))
      shapes.push(renderMathCardPptx('Callout Formula', { x: 0.62, y: cursorY, w: 12.09, h: calloutH }, formulaSource, nextId, chromeCfg, theme, { emIn: items.length > 0 ? 0.28 : 0.34, sizePt: 20 }))
      cursorY += calloutH + 0.14
      if (hasDistinctCaption) { shapes.push(ox.text('Callout Formula Caption', { x: 0.62, y: cursorY, w: 12.09, h: 0.42 }, heroText, { marginsIn: { l: 0.12, r: 0.12, t: 0.02, b: 0.02 }, sz: 14.5, color: tk.inkSecondary, align: 'ctr' })); cursorY += 0.50 }
    } else if (heroText !== '') {
      const calloutH = items.length > 0 ? 1.55 : 2.85
      shapes.push(ox.text('Callout surface', { x: 0.62, y: cursorY, w: 12.09, h: calloutH }, heroText, {
        preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, txBox: false, fill: tk.surface2, stroke: chromeCfg.cardBorderless ? '' : tk.accentPrimary, strokePt: 1.0,
        marginsIn: { l: 0.32, r: 0.28, t: 0.16, b: 0.16 }, sz: variant === 'formula' ? 20 : 18, accentColor: tk.accentText, bold: true, align: variant === 'formula' ? 'ctr' : 'l', font: variant === 'formula' ? 'Georgia, Liberation Serif, serif' : theme.fonts.heading, lh: 1.38,
      }))
      cursorY += calloutH + 0.20
    }
    if (items.length > 0) {
      const listTop = Math.max(cursorY, bodyTopY + 0.08), listBox = { x: 0.62, y: listTop, w: 12.09, h: Math.max(1.0, bodyBottomY - listTop) }
      const normPart = (v) => { const s = String(v ?? '').trim(); return !s ? '' : (variant === 'formula' && looksLikeRawLatex(s) && !containsLatexMath(s) ? `$${s}$` : s) }
      const fit = computeTextFit(items.map((it, idx) => (it.tag || (idx + 1) + '.') + ' ' + [it.title, it.text].filter(Boolean).join('：')), listBox, 'body', { maxPt: 16.5, minPt: 13.5 })
      shapes.push(ox.text('Callout 1', listBox, items.map((it, idx) => {
        const tag = normPart(it.tag || String(idx + 1).padStart(2, '0')), tp = normPart(it.title || '')
        return ['**' + tag + (tp ? '  ' + tp : '') + '**' + (it.text ? (tp ? '：' : '  ') + it.text : ''), { sz: fit.fontPt, secondaryColor: tk.inkSecondary, lh: 1.44, sa: 8 }]
      }), { anchor: 't', marginsIn: { l: 0.08, r: 0.08, t: 0.04, b: 0.04 }, fontScale: fit.fontScale }))
    }
    return finish(shapes)
  }

  // 默认版式：bullets（保留 idBase + 3 Body 兼容逐条点击动画 spid）
  let bulletsAreaTopY = bodyTopY + 0.06
  if (typeof slide.formula === 'string' && slide.formula.trim() !== '') {
    shapes.push(renderMathCardPptx('Bullets Formula', { x: 0.62, y: bulletsAreaTopY, w: 12.09, h: 1.42 }, slide.formula.trim(), nextId, chromeCfg, theme, { emIn: 0.27, sizePt: 19 }))
    bulletsAreaTopY += 1.56
  }
  const surfaceBox = { x: 0.62, y: bulletsAreaTopY, w: 12.09, h: Math.max(1.4, bodyBottomY - bulletsAreaTopY - 0.06) }
  // One Body shape with one paragraph per bullet retains click sequencing.
  if (isShortList(slide, bullets, manifest)) {
    const fit = computeTextFit(bullets, surfaceBox, 'body', { maxPt: 24, minPt: 16, padYPt: 18, spaceAfterPt: 24 })
    const rows = bullets.map((b, i) => [b, { sz: fit.fontPt, lh: 1.32, sa: i + 1 < bullets.length ? 24 : 0,
      bullet: true, bulletChar: '–', bulletColor: tk.accentPrimary, accentColor: tk.accentText, autoLeadBold: true }])
    shapes.push(ox.text('Body', surfaceBox, rows, { anchor: 'ctr', fontScale: fit.fontScale }, idBase + 3))
    return finish(shapes)
  }
  shapes.push(ox.rect('Bullets container', surfaceBox, { preset: cardPreset, radiusPx: chromeCfg.cardRadiusPx, fill: tk.surface1, stroke: chromeCfg.cardBorderless ? '' : tk.hairline, strokePt: 0.75 }))
  if (chromeCfg.cardLeftBar || chromeCfg.chrome === 'saas-bento' || chromeCfg.chrome === 'gov-ceremonial') shapes.push(ox.rect('Bullets accent rail', { x: 0.62, y: bulletsAreaTopY, w: 0.07, h: surfaceBox.h }, { fill: tk.accentPrimary }))

  if (bullets.length > 0 && bullets.some((b) => splitMathSegments(b).some((s) => s.type === 'math' && (s.display || has2dMathConstruct(parseLatexMath(s.latex)))))) {
    const innerTop = bulletsAreaTopY + 0.16, rowGap = 0.10, nRows = Math.min(6, bullets.length), rowH = Math.max(0.52, (surfaceBox.h - 0.32 - rowGap * (nRows - 1)) / nRows)
    bullets.slice(0, nRows).forEach((b, bIdx) => {
      const ry = innerTop + bIdx * (rowH + rowGap), segs = splitMathSegments(b)
      const mi = segs.findIndex((s) => s.type === 'math' && (s.display || has2dMathConstruct(parseLatexMath(s.latex))))
      if (mi >= 0) {
        const pre = segs.slice(0, mi).map((s) => (s.type === 'text' ? s.value : '$' + s.latex + '$')).join('').trim()
        const suf = segs.slice(mi + 1).map((s) => (s.type === 'text' ? s.value : '$' + s.latex + '$')).join('').trim()
        if (!pre && !suf) {
          const eqBox = { x: 0.98, y: ry, w: 11.42, h: rowH }
          if (theme.dark) shapes.push(ox.rect('Bullet Math Plate ' + (bIdx + 1), eqBox, { preset: cardPreset, radiusPx: Math.min(6, chromeCfg.cardRadiusPx), fill: '#F8FAFC' }))
          shapes.push(ooxmlMathShape(nextId(), 'Bullet Equation ' + (bIdx + 1), eqBox, segs[mi].latex, { emIn: Math.min(0.28, rowH * 0.34), sizePt: 18, align: 'ctr' }))
        } else shapes.push(...renderBullet2dMathRowPptx({ prefixText: pre, suffixText: suf, mathLatex: segs[mi].latex, ry, rowH, bIdx, tk, theme, langAttr, chromeCfg, cardPreset, nextId }))
      } else {
        shapes.push(ox.text('Bullet Row ' + (bIdx + 1), { x: 0.94, y: ry, w: 11.46, h: rowH }, b, { marginsIn: { l: 0.04, r: 0.04, t: 0.02, b: 0.02 }, sz: 15.5, secondaryColor: tk.inkSecondary, bullet: true, bulletColor: tk.accentPrimary, autoLeadBold: true }))
      }
    })
    return finish(shapes)
  }

  const bodyBox = { x: 0.98, y: bulletsAreaTopY + 0.18, w: 11.42, h: surfaceBox.h - 0.36 }
  const bodyFit = computeTextFit(bullets.length > 0 ? bullets : [subtitle || slide.text || ''], bodyBox, 'body', { maxPt: bullets.length <= 4 ? 19 : 17.5, minPt: 13.5 })
  const bodyParas = bullets.length > 0
    ? bullets.map((b) => [b, { sz: bodyFit.fontPt, secondaryColor: tk.inkSecondary, accentColor: tk.accentText, codeHighlight: tk.surface2, bullet: true, bulletColor: tk.accentPrimary, lh: bodyFit.lineHeight, sa: bullets.length <= 4 ? 12 : 7, autoLeadBold: true }])
    : [[subtitle || slide.text || '', { sz: bodyFit.fontPt, secondaryColor: tk.inkSecondary, lh: bodyFit.lineHeight }]]
  shapes.push(ox.text('Body', bodyBox, bodyParas, { anchor: bullets.length > 0 && bullets.length <= 4 ? 'ctr' : 't', fontScale: bodyFit.fontScale }, idBase + 3))
  return finish(shapes)
}

function computeCardGridBoxes(count, variant, { x, y, w, h }, gap) {
  const n = Math.max(1, Math.min(6, count))
  if (variant === 'bento' && n === 3) {
    const lw = w * 0.43 - gap / 2, rw = w - lw - gap, hh = (h - gap) / 2
    return [{ x, y, w: lw, h }, { x: x + lw + gap, y, w: rw, h: hh }, { x: x + lw + gap, y: y + hh + gap, w: rw, h: hh }]
  }
  if (variant === 'bento' && n === 4) {
    const lw = w * 0.58 - gap / 2, rw = w - lw - gap, hh = (h - gap) / 2
    return [{ x, y, w: lw, h: hh }, { x: x + lw + gap, y, w: rw, h: hh }, { x, y: y + hh + gap, w: rw, h: hh }, { x: x + rw + gap, y: y + hh + gap, w: lw, h: hh }]
  }
  if (n <= 4 && variant !== 'bento') {
    const cw = (w - gap * (n - 1)) / n
    return Array.from({ length: n }, (_, i) => ({ x: x + i * (cw + gap), y, w: cw, h }))
  }
  const topCols = Math.ceil(n / 2), botCols = n - topCols, rowH = (h - gap) / 2
  const topW = (w - gap * (topCols - 1)) / topCols, botW = (w - gap * (Math.max(1, botCols) - 1)) / Math.max(1, botCols)
  return [
    ...Array.from({ length: topCols }, (_, i) => ({ x: x + i * (topW + gap), y, w: topW, h: rowH })),
    ...Array.from({ length: botCols }, (_, i) => ({ x: x + i * (botW + gap), y: y + rowH + gap, w: botW, h: rowH })),
  ]
}

export function renderCoreSlideHtml(slide, index, total, ui, langId, manifest = {}, theme) {
  const layout = slide.layout || 'bullets', variant = slide.variant || ''
  const tmSlide = resolveTemplateMasterForSlide(manifest, slide), yieldChrome = Boolean(tmSlide?.yieldChrome)
  const taste = resolveActiveTaste(manifest, slide), cardMaterial = variant === 'frameless' ? 'frameless' : taste.cardMaterial
  const matClass = cardMaterial && cardMaterial !== 'solid' ? ' mat-' + cardMaterial : ''
  const resolveItemIcon = (it, idx) => normalizeIconName(it?.icon) || ((it?.icon === 'auto' || taste.iconMode === 'auto') ? resolveSemanticIcon(it, idx) : '')
  const kicker = slide.kicker || (layout === 'cover' ? ui.coverKicker : ''), title = slide.title || '', subtitle = slide.subtitle || ''
  const bullets = Array.isArray(slide.bullets) ? slide.bullets : [], isFraming = layout === 'cover' || layout === 'closing'
  const coverVariant = layout === 'cover' ? (variant || taste.recipe?.coverVariant || '') : variant
  const inverted = !yieldChrome && isFraming && (coverVariant === 'inverted' || (!coverVariant && theme.tokens.coverMode === 'inverted-accent'))
  const chromeStyle = resolveChromeStyle(theme, slide, manifest.brand)
  const folioText = String(index + 1).padStart(2, '0') + ' / ' + String(total).padStart(2, '0')
  const renderHeader = (fb = '') => renderSlideHeaderHtml({ ...slide, kicker }, chromeStyle, folioText, isFraming, fb)
  const edBar = (k) => chromeStyle === 'editorial-folio' ? `<div class="editorial-folio-bar"><span class="kicker">${escapeHtml(k)}</span><span class="slide-folio">${folioText}</span></div>` : ''
  const bulletUl = (bs) => (bs?.length ? '<ul class="card-bullets">' + bs.map((b) => '<li>' + renderInlineHtml(b, { autoLeadBold: true }) + '</li>').join('') + '</ul>' : '')

  let inner = ''
  if (layout === 'cover') {
    const meta = [slide.text, slide.source, !manifest.brand?.footer && !tmSlide?.yieldFooter ? ui.generatedBy : ''].filter(Boolean)[0] || ''
    const posterHtml = yieldChrome ? null : renderPosterCoverHtml(slide, { coverVariant, title, subtitle, kicker, meta, total, langId, manifest, theme })
    if (posterHtml !== null) inner = posterHtml
    else {
      const pk = yieldChrome ? '' : String(slide?.coverPattern || '').trim().toLowerCase()
      inner = `<div class="cover-shell${inverted ? ' is-inverted' : ''}${['grid', 'dots', 'rings'].includes(pk) ? ' cover-pat-' + pk : ''}">${yieldChrome ? '' : renderCoverPatternSvgHtml(slide?.coverPattern, theme)}<div class="cover-lockup">` +
        (kicker ? `<div class="kicker">${escapeHtml(kicker)}</div>` : '') + `<h1>${renderInlineHtml(title)}</h1>${subtitle ? `<div class="subtitle">${renderInlineHtml(subtitle)}</div>` : ''}</div>${meta ? `<div class="meta">${escapeHtml(meta)}</div>` : ''}</div>`
    }
  } else if (layout === 'closing') {
    const items = resolveEffectiveItems(slide), showCta = (variant === 'cta-cards' || variant === 'recap' || items.length >= 2) && (slide.items?.length || bullets.length >= 2)
    if (showCta && isRecap(slide, items, manifest)) {
      inner = `<div class="print-recap"><div><h1>${renderInlineHtml(title)}</h1><div class="subtitle">${renderInlineHtml(subtitle)}</div></div><div>` + items.map((it, i) =>
        `<div class="recap-entry" data-item-index="${i}"><span>${escapeHtml(it.tag || `0${i + 1}`)}</span><div>` +
        `<div class="card-title" data-item-field="title">${renderInlineHtml(it.title || '')}</div>` +
        (it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : '') + '</div></div>').join('') + '</div></div>'
    } else inner = `<div class="closing-shell${inverted ? ' is-inverted' : ''}"><h1>${renderInlineHtml(title || ui.closingTitle)}</h1><div class="closing-rule"></div>` +
      (subtitle ? `<div class="subtitle">${renderInlineHtml(subtitle)}</div>` : '') +
      (showCta ? `<div class="layout-grid cols-${Math.min(3, items.length)} closing-cards">` + items.slice(0, 3).map((it) => `<div class="surface-card${matClass}"><div class="card-title">${renderInlineHtml(it.title || '')}</div>${it.text ? `<div class="card-body">${renderInlineHtml(it.text)}</div>` : ''}</div>`).join('') + '</div>' : '') +
      (!manifest.brand?.footer ? `<div class="meta">${escapeHtml(ui.generatedBy)}</div>` : '') + '</div>'
  } else if (layout === 'section') {
    const ag = (variant || taste.recipe?.sectionVariant || '') === 'agenda' ? renderSectionAgendaHtml(slide, { index, title, subtitle, kicker, langId, manifest }) : null
    inner = ag !== null ? ag : edBar(kicker || '') + (kicker && kicker !== title ? `<div class="kicker section-index">${escapeHtml(kicker)}</div>` : '') + `<div class="accent-line"></div><h2>${renderInlineHtml(title)}</h2>${subtitle ? `<div class="subtitle">${renderInlineHtml(subtitle)}</div>` : ''}`
  } else if (layout === 'statement') {
    inner = (chromeStyle === 'editorial-folio' ? edBar(kicker || '') : (kicker ? `<div class="kicker">${escapeHtml(kicker)}</div>` : '')) +
      `<div class="statement-card"><div class="statement-title">${renderInlineHtml(title || slide.text || '')}</div></div>${subtitle ? `<div class="subtitle">${renderInlineHtml(subtitle)}</div>` : ''}`
  } else if (layout === 'quote') {
    inner = (chromeStyle === 'editorial-folio' ? edBar(kicker || ui.quoteKicker) : (kicker ? `<div class="kicker">${escapeHtml(kicker || ui.quoteKicker)}</div>` : '')) +
      `<div class="quote-card"><div class="quote-mark" aria-hidden="true">\u201C</div><blockquote class="quote-text">${escapeHtml(title || slide.text || '')}</blockquote>${subtitle ? `<div class="quote-attr">\u2014\u2014 ${escapeHtml(subtitle)}</div>` : ''}</div>`
  } else if (layout === 'mermaid') {
    inner = renderHeader() + renderMermaidHtml(slide, index)
  } else {
    const subHtml = renderShowcaseSlideBodyHtml(slide, { theme, langId, manifest })
      ?? renderProChartSlideBodyHtml(slide, { theme, langId, manifest })
      ?? renderInfographicSlideBodyHtml(slide, { theme, langId, manifest })
      ?? renderExecChartSlideBodyHtml(slide, { theme, langId, manifest })
      ?? renderDiagramSlideBodyHtml(slide, { theme, langId, chromeStyle })
    if (subHtml !== null) {
      inner = renderHeader(layout === 'harvey' ? ui.tableKicker : '') + subHtml
    } else if (layout === 'table' && (slide.tableStyle || slide.visual?.tableStyle) === 'harvey') {
      inner = renderHeader(ui.tableKicker) + renderHarveyTableHtml(slide)
    } else if (layout === 'table') {
      const rows = Array.isArray(slide.rows) ? slide.rows : [], head = rows[0] ?? [], body = rows.slice(1)
      const numCols = Array.from({ length: Math.max(head.length, ...body.map((r) => r.length), 0) }, (_, c) => body.length > 0 && body.some((r) => String(r[c] ?? '').trim() !== '') && body.every((r) => !String(r[c] ?? '').trim() || isNumericCell(r[c])))
      const cell = (tag, v, c) => `<${tag}${numCols[c] || isNumericCell(v) ? ' class="num"' : ''}>${renderInlineHtml(v)}</${tag}>`
      inner = renderHeader(ui.tableKicker) + `<table class="deck-table"><thead><tr>${head.map((v, c) => cell('th', v, c)).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((v, c) => cell('td', v, c)).join('')}</tr>`).join('')}</tbody></table>`
    } else if (layout === 'agenda') {
      const items = resolveEffectiveItems(slide), bCls = chromeStyle === 'editorial-folio' ? 'item-badge is-editorial-num' : 'item-badge'
      inner = renderHeader() + `<ol class="layout-grid agenda-grid ${items.length > 4 ? 'cols-2' : 'cols-1'}">` + items.map((it, idx) =>
        `<li class="surface-card agenda-item${slide.activeIndex === idx + 1 || it.status === 'accent' ? ' is-active' : ''}" data-item-index="${idx}"><span class="${bCls}">${escapeHtml(it.tag || String(idx + 1).padStart(2, '0'))}</span>` +
        `<div class="agenda-copy"><div class="card-title" data-item-field="title">${renderInlineHtml(it.title || it.text || '')}</div>${it.text && it.title ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : ''}</div></li>`).join('') + '</ol>'
    } else if (layout === 'kpi') {
      const items = resolveEffectiveItems(slide).slice(0, 4), kv = variant || taste.recipe?.kpiVariant || '', effCls = kv === 'frameless' ? ' mat-frameless' : matClass
      const kpiHead = (it, idx, sz) => {
        const ic = resolveItemIcon(it, idx), lbl = it.value ? (it.title || it.tag || it.label || '') : (it.tag || it.label || '')
        const lblEl = lbl ? `<div class="kpi-label" data-item-field="title">${renderInlineHtml(lbl)}</div>` : ''
        return ic ? `<div class="kpi-head-row">${renderIconBadgeHtml(ic, { style: taste.iconBadgeStyle, size: sz })}${lblEl}</div>` : lblEl
      }
      const kpiCardHtml = (it, idx, cls, valCls, iconSz) =>
        `<div class="surface-card kpi-card${cls}${effCls}" data-item-index="${idx}">${kpiHead(it, idx, iconSz)}` +
        `<div class="kpi-value${valCls}"><span data-item-field="value">${escapeHtml(it.value || it.title || '—')}</span>${it.unit ? `<small class="kpi-unit" data-item-field="unit">${escapeHtml(it.unit)}</small>` : ''}</div>` +
        (it.delta ? `<span class="kpi-delta tone-${escapeHtml(it.status || 'positive')}" data-item-field="delta">${escapeHtml(it.delta)}</span>` : '') +
        (it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : '') + '</div>'
      const airy = !manifest.brand && !tmSlide && !slide.takeaway && items.length <= 3 &&
        items.every(it => measureEmWidth(it.text) <= 28 && measureEmWidth(it.title) < 16 && measureEmWidth(it.value) <= 9)
      const spacing = airy ? ' kpi-airy' : ''
      if (kv === 'spotlight' && items.length >= 2) {
        inner = renderHeader() + `<div class="kpi-spotlight${spacing}">` + kpiCardHtml(items[0], 0, ' kpi-hero is-focal', ' is-hero-val', 20) + '<div class="kpi-sat-stack">' +
          items.slice(1, 4).map((it, si) => {
            const ic = resolveItemIcon(it, si + 1), lbl = it.value ? (it.title || it.tag || it.label || '') : (it.tag || it.label || '')
            return `<div class="kpi-sat-row" data-item-index="${si + 1}">${ic ? renderIconBadgeHtml(ic, { style: taste.iconBadgeStyle, size: 18 }) : ''}<div class="kpi-sat-copy">` +
              (lbl ? `<div class="card-title" data-item-field="title">${renderInlineHtml(lbl)}</div>` : '') + (it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : '') +
              `</div><div class="kpi-sat-metric"><div class="kpi-sat-val"><span data-item-field="value">${escapeHtml(it.value || it.title || '—')}</span>${it.unit ? `<small class="kpi-unit" data-item-field="unit">${escapeHtml(it.unit)}</small>` : ''}</div>` +
              (it.delta ? `<span class="kpi-sat-delta tone-${escapeHtml(it.status || 'positive')}" data-item-field="delta">${escapeHtml(it.delta)}</span>` : '') + '</div></div>'
          }).join('') + '</div></div>'
      } else {
        inner = renderHeader() + `<div class="layout-grid kpi-grid cols-${Math.max(1, items.length)}${spacing}">${items.map((it, idx) => kpiCardHtml(it, idx, idx === 0 ? ' is-focal' : '', '', 18)).join('')}</div>`
      }
    } else if (layout === 'cards') {
      const items = resolveEffectiveItems(slide), cv = variant || taste.recipe?.cardsVariant || '', isBH = cv === 'bento-hero' && items.length >= 2 && items.length <= 4, isFL = cv === 'frameless'
      const effCls = isFL ? ' mat-frameless' : matClass, bCls = chromeStyle === 'editorial-folio' || isFL ? 'item-badge is-editorial-num' : 'item-badge'
      const gridCls = isBH ? 'bento-hero-grid bento-hero-' + items.length : cv === 'bento' ? 'bento-grid bento-' + Math.min(6, Math.max(2, items.length)) : 'cols-' + Math.min(4, Math.max(2, items.length <= 4 ? items.length : 3)) + (isFL ? ' is-frameless-grid' : '')
      inner = renderHeader() + (cv === 'exec-summary' && (slide.text || subtitle) ? `<div class="exec-thesis">${renderInlineHtml(slide.text || subtitle)}</div>` : '') +
        `<div class="layout-grid cards-grid ${gridCls}">` + items.slice(0, 6).map((it, idx) => {
          const inv = isBH && idx === 0, ic = resolveItemIcon(it, idx)
          const badge = ic ? `<div class="card-icon-row">${renderIconBadgeHtml(ic, { style: inv ? 'ring' : taste.iconBadgeStyle, size: 19 })}${it.tag ? `<span class="card-icon-tag">${escapeHtml(it.tag)}</span>` : ''}</div>` : `<span class="${bCls}">${escapeHtml(it.tag || String(idx + 1).padStart(2, '0'))}</span>`
          return `<article class="surface-card${inv ? ' is-inverted-hero' : ((cv === 'bento' && idx === 0) ? ' is-hero' : '') + effCls}" data-item-index="${idx}">${badge}` +
            (it.title ? `<h3 class="card-title" data-item-field="title">${renderInlineHtml(it.title)}</h3>` : '') +
            (it.value ? `<div class="card-stat" data-item-field="value">${escapeHtml(it.value + (it.unit ? ' ' + it.unit : ''))}</div>` : '') +
            (it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : '') + bulletUl(it.bullets) + '</article>'
        }).join('') + '</div>'
    } else if (layout === 'comparison') {
      const items = resolveEffectiveItems(slide)
      if (variant === 'issue-action') {
        inner = renderHeader() + '<div class="layout-grid issue-action-list">' + items.slice(0, 4).map((it, idx) =>
          `<div class="issue-action-row" data-item-index="${idx}"><div class="surface-card issue-box"><span class="card-title" data-item-field="title">${renderInlineHtml(it.title || '')}</span></div><span class="bridge-arrow" aria-hidden="true">→</span><div class="surface-card action-box"><span class="card-body" data-item-field="text">${renderInlineHtml(it.text || (it.bullets ?? []).join('；'), { autoLeadBold: true })}</span></div></div>`).join('') + '</div>'
      } else {
        const twoSides = splitTwoSides(items), isDD = variant === 'do-dont', doFirst = isDD && resolveDoDontPolarity(twoSides)
        inner = renderHeader() + '<div class="layout-grid cols-2 comparison-grid">' + [0, 1].map((side) => {
          const it = twoSides[side] ?? { title: side === 0 ? '对照项' : '推荐项' }, isPos = isDD ? (doFirst ? side === 0 : side === 1) : side === 1
          const pre = isDD && !/^[✓✔✗✘]\s*/.test(stripInlineMarkdown(it.title || '').trim()) ? (isPos ? '✓ ' : '✗ ') : ''
          return `<div class="surface-card comp-card side-${side}${isDD ? (isPos ? ' is-dodont is-pos' : ' is-dodont is-neg') : ''}" data-item-index="${side}"><div class="comp-head" data-item-field="title">${escapeHtml(pre)}${renderInlineHtml(it.title || '')}</div><div class="comp-body">${it.text ? `<p class="card-body" data-item-field="text">${renderInlineHtml(it.text, { autoLeadBold: true })}</p>` : ''}${bulletUl(it.bullets)}</div></div>`
        }).join('') + '</div>'
      }
    } else if (layout === 'matrix') {
      const items = resolveEffectiveItems(slide).slice(0, 4), xLbl = stripInlineMarkdown(slide.xLabel || ''), yLbl = stripInlineMarkdown(slide.yLabel || '')
      inner = renderHeader() + `<div class="matrix-stage${yLbl ? ' has-y-axis' : ''}">${yLbl ? `<div class="matrix-axis-label is-y">${escapeHtml(yLbl)}</div>` : ''}<div class="matrix-core"><div class="layout-grid cols-2 matrix-grid"><div class="matrix-cross-h" aria-hidden="true"></div><div class="matrix-cross-v" aria-hidden="true"></div>` +
        Array.from({ length: 4 }, (_, idx) => {
          const it = items[idx] ?? { title: '象限 ' + (idx + 1) }
          return `<div class="surface-card matrix-cell${idx === 1 || it.status === 'accent' ? ' is-target' : ''}" data-item-index="${idx}">${it.tag ? `<div class="kicker matrix-tag">${escapeHtml(it.tag)}</div>` : ''}<div class="card-title" data-item-field="title">${renderInlineHtml(it.title || '')}</div>${it.text ? `<div class="card-body" data-item-field="text">${renderInlineHtml(it.text)}</div>` : ''}${bulletUl(it.bullets)}</div>`
        }).join('') + `</div>${xLbl ? `<div class="matrix-axis-label is-x">${escapeHtml(xLbl)}</div>` : ''}</div></div>`
    } else if (layout === 'callout') {
      const heroText = slide.text || subtitle || '', { formulaSource, hasDistinctCaption, items } = resolveCalloutFormula(slide, variant, heroText)
      const renderBadge = (b) => variant === 'formula' && looksLikeRawLatex(b) && !containsLatexMath(b) ? latexToMathMl(b, { display: false, className: 'deck-math is-inline' }) : (containsLatexMath(b) ? renderInlineHtml(b) : escapeHtml(b))
      inner = renderHeader() +
        (formulaSource ? `<div class="callout-hero is-formula is-omath callout-formula formula-plate">${latexToMathMl(formulaSource, { display: true, className: 'deck-math is-block' })}</div>${hasDistinctCaption ? `<div class="formula-caption">${renderInlineHtml(heroText)}</div>` : ''}`
          : (heroText ? `<div class="callout-hero${variant === 'formula' ? ' is-formula callout-formula' : ''}">${renderInlineHtml(heroText)}</div>` : '')) +
        (items.length ? '<ul class="layout-grid callout-list">' + items.map((it, idx) =>
          `<li class="surface-card callout-row" data-item-index="${idx}"><span class="item-badge">${renderBadge(it.tag || String(idx + 1).padStart(2, '0'))}</span><div class="card-body">${it.title ? `<strong data-item-field="title">${renderInlineHtml(it.title)}</strong>` : ''}${it.text ? `${it.title ? ' ' : ''}<span data-item-field="text">${renderInlineHtml(it.text)}</span>` : ''}</div></li>`).join('') + '</ul>' : '')
    } else {
      // bullets 默认版式（严格保持 <li style="--i:0"> 兼容 test/features.test.mjs）
      const topFormula = typeof slide.formula === 'string' && slide.formula.trim() !== '' ? `<div class="callout-hero is-formula is-omath callout-formula formula-plate">${latexToMathMl(slide.formula.trim(), { display: true, className: 'deck-math is-block' })}</div>` : ''
      inner = renderHeader() + topFormula + (subtitle && !bullets.length ? `<div class="subtitle">${renderInlineHtml(subtitle)}</div>` : '') +
        (bullets.length ? `<ul class="bullets-list${variant === 'two-column' ? ' cols-2' : isShortList(slide, bullets, manifest) ? ' print-list' : ''}">${bullets.map((b, i) => `<li style="--i:${i}">${renderInlineHtml(b, { autoLeadBold: true })}</li>`).join('')}</ul>` : '')
    }
  }
  return inner + renderSlideChromeHtml(slide, chromeStyle, folioText, langId, manifest, isFraming)
}

const BASE_LAYOUT_CSS = `
.slide-inner{display:flex;flex-direction:column;justify-content:center;width:100%;max-width:1560px;margin:0 auto;height:100%;gap:clamp(12px,1.5vw,22px)}
.slide--cards .cards-grid.cols-3 .surface-card,.slide--cards .cards-grid.cols-4 .surface-card{padding:clamp(12px,1.35vw,18px);gap:6px}
.slide--cover .slide-inner,.slide--closing .slide-inner,.slide--section .slide-inner,.slide--statement .slide-inner,.slide--quote .slide-inner{justify-content:center}
.slide-header{border-bottom:1px solid var(--hairline);padding-bottom:clamp(12px,1.5vw,20px)}.slide-header .kicker{margin-bottom:8px}
.slide-header h2{font-size:clamp(22px,2.55vw,38px);max-width:100%;line-height:1.2;text-wrap:balance}
.cover-shell{display:flex;flex-direction:column;justify-content:center;gap:clamp(24px,3.5vw,44px);min-height:72%}
.cover-shell.is-inverted,.closing-shell.is-inverted{background:var(--cover-bg);color:#F8FAFC;padding:clamp(36px,5vw,76px);border-radius:calc(var(--radius) * 1.4);box-shadow:0 24px 60px rgba(0,0,0,.18)}
.cover-shell.is-inverted h1,.closing-shell.is-inverted h1{color:#F8FAFC}.cover-shell.is-inverted .subtitle,.closing-shell.is-inverted .subtitle{color:#E2E8F0}
.cover-shell.is-inverted .kicker{color:#FDE68A}.cover-shell.is-inverted .meta,.closing-shell.is-inverted .meta{color:#CBD5E1;border-top-color:rgba(255,255,255,.2)}
.cover-lockup{border-left:5px solid var(--accent);padding-left:clamp(20px,2.6vw,38px)}.cover-shell.is-inverted .cover-lockup{border-left-color:#D4AF37}
.cover-shell .meta{margin-top:auto;padding-top:16px;border-top:1px solid var(--hairline)}
.closing-shell{display:flex;flex-direction:column;align-items:center;text-align:center;gap:18px}.closing-rule{width:96px;height:4px;background:var(--accent);border-radius:2px}.closing-cards{width:100%;margin-top:14px;text-align:center}
.section-index{font-size:clamp(22px,3vw,44px);letter-spacing:.08em}
.statement-card,.quote-card{background:var(--surface1);border:1px solid var(--hairline);border-left:6px solid var(--accent);border-radius:var(--radius);padding:clamp(24px,3.6vw,52px)}
.statement-card .statement-title{border-left:0;padding-left:0}.inline-code{background:var(--surface2);border:1px solid var(--hairline);border-radius:5px;padding:.08em .38em;font-size:.9em}.ink-sec{color:var(--ink-secondary)}
.bullets-list{margin:0;padding:clamp(18px,2.4vw,34px) clamp(22px,2.8vw,40px);list-style:none;display:grid;gap:clamp(12px,1.5vw,20px);background:var(--surface1);border:1px solid var(--hairline);border-left:4px solid var(--accent);border-radius:var(--radius)}
.slide .bullets-list.print-list{background:none;border:none;box-shadow:none;padding:0;gap:1.1em;flex:1;align-content:center}
.slide .print-list li{padding:.35em 0 .35em 1.5em;font-size:clamp(21px,2.4vw,32px);line-height:1.4}
.slide .print-list li::before{height:3px;width:.9em;top:1.03em}
.print-recap{display:grid;grid-template-columns:31% 1fr;gap:4%;align-items:stretch;padding:2%}
.print-recap>div:first-child{display:flex;flex-direction:column}.slide .print-recap .subtitle{font-size:21px;margin-top:auto;margin-bottom:20px}.slide .print-recap h1{font-size:clamp(36px,5vw,64px);line-height:1.32;overflow-wrap:anywhere}
.print-recap h1:before{display:block;content:"";width:60px;height:7px;background:var(--accent);margin-bottom:44px}
.recap-entry{border-top:1px solid var(--hairline);display:grid;grid-template-columns:11% 1fr;padding:clamp(16px,2vw,28px) 0;min-height:145px}
.recap-entry:first-child{border-color:var(--accent)}.recap-entry>span{color:var(--accent-text,var(--accent));font-size:22px;font-weight:bold}
.recap-entry .card-title{font-size:clamp(21px,2.1vw,27px)}.recap-entry .card-body{margin-top:.66em;font-size:clamp(16px,1.6vw,20px)}
.bullets-list.cols-2{grid-template-columns:repeat(2,minmax(0,1fr));column-gap:32px}
.bullets-list li{position:relative;padding-left:clamp(22px,2vw,32px);font-size:clamp(17px,1.8vw,26px);line-height:1.48;max-width:100%}
.bullets-list li::before{content:"";position:absolute;left:0;top:.56em;width:.42em;height:.42em;background:var(--accent);border-radius:2px}
.layout-grid{display:grid;gap:clamp(14px,1.6vw,22px);margin:0;padding:0;list-style:none;width:100%}
.cols-1{grid-template-columns:1fr}.cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}.cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.cols-4{grid-template-columns:repeat(4,minmax(0,1fr))}.cols-5{grid-template-columns:repeat(5,minmax(0,1fr))}.cols-6{grid-template-columns:repeat(6,minmax(0,1fr))}
.surface-card{background:var(--surface1);border:1px solid var(--hairline);border-radius:var(--radius);padding:clamp(16px,2vw,28px);display:flex;flex-direction:column;gap:10px;min-width:0}
.surface-card.is-hero,.surface-card.is-focal,.surface-card.is-target,.surface-card.is-active{background:var(--accent-soft);border-color:var(--accent)}
.item-badge{display:inline-flex;align-items:center;justify-content:center;align-self:flex-start;min-width:34px;height:26px;padding:0 9px;border-radius:calc(var(--radius) * .6);background:var(--accent-soft);color:var(--accent-text);font-weight:700;font-size:13px;font-variant-numeric:tabular-nums}
.item-badge.is-editorial-num{background:transparent;padding:0;min-width:auto;height:auto;border-radius:0;font-family:var(--font-heading);font-size:clamp(22px,2.2vw,34px);font-weight:800;line-height:1}
.card-title{margin:0;font-family:var(--font-heading);font-size:clamp(17px,1.6vw,23px);font-weight:700;line-height:1.3;color:var(--fg)}
.card-stat{font-family:var(--font-heading);font-size:clamp(24px,2.6vw,38px);font-weight:800;color:var(--accent-text);font-variant-numeric:tabular-nums}
.card-body{margin:0;font-size:clamp(14px,1.35vw,19px);line-height:1.5;color:var(--ink-secondary)}
.card-bullets{margin:4px 0 0;padding-left:1.15em;display:grid;gap:6px;color:var(--ink-secondary);font-size:clamp(14px,1.3vw,18px);line-height:1.45}
.slide--kpi .kpi-airy{margin-block:auto;min-height:46%;align-self:center}
.slide--kpi .kpi-airy .kpi-card{justify-content:center;gap:18px}
.slide--kpi .kpi-airy .kpi-sat-row{flex:1;grid-template-columns:minmax(0,1fr) auto}
.slide--kpi .kpi-airy .kpi-sat-row:has(>.deck-icon-badge){grid-template-columns:auto minmax(0,1fr) auto}
.slide--kpi .kpi-airy .kpi-label{font-size:18px;color:var(--fg)}
.slide--kpi .kpi-airy .kpi-value{line-height:1.33}
.slide--kpi .kpi-airy .card-body{font-size:17px;line-height:1.48}
.kpi-card{justify-content:space-between}.kpi-label{font-size:clamp(13px,1.15vw,16px);font-weight:600;color:var(--muted)}
.kpi-value{font-family:var(--font-heading);font-size:clamp(34px,4.4vw,68px);font-weight:800;line-height:1.04;letter-spacing:-.025em;color:var(--fg);font-variant-numeric:tabular-nums}
.kpi-card.is-focal .kpi-value{color:var(--accent-text)}.kpi-unit{font-size:.42em;font-weight:600;color:var(--muted);margin-left:.22em}
.kpi-delta{display:inline-flex;align-self:flex-start;padding:3px 10px;border-radius:99px;font-size:13px;font-weight:700;background:var(--surface2);border:1px solid var(--hairline);font-variant-numeric:tabular-nums}
.kpi-delta.tone-positive{color:var(--positive)}.kpi-delta.tone-negative{color:var(--negative)}.kpi-delta.tone-warning{color:var(--warning)}.kpi-delta.tone-accent{color:var(--accent-text)}
.bento-grid.bento-3{grid-template-columns:5fr 7fr;grid-template-rows:repeat(2,minmax(0,1fr))}.bento-grid.bento-3 > :first-child{grid-row:1 / span 2}
.bento-grid.bento-4{grid-template-columns:repeat(12,minmax(0,1fr))}
.bento-grid.bento-4 > :nth-child(1),.bento-grid.bento-4 > :nth-child(4){grid-column:span 7}.bento-grid.bento-4 > :nth-child(2),.bento-grid.bento-4 > :nth-child(3){grid-column:span 5}
.bento-grid.bento-5,.bento-grid.bento-6{grid-template-columns:repeat(3,minmax(0,1fr))}
.exec-thesis{background:var(--accent-soft);border:1px solid var(--accent);border-radius:var(--radius);padding:14px 20px;font-weight:600;font-size:clamp(15px,1.45vw,21px);line-height:1.4}
.agenda-item{flex-direction:row;align-items:center;gap:16px;padding:14px 20px}.comp-card{padding:0;overflow:hidden}
.comp-head{padding:14px 22px;font-family:var(--font-heading);font-weight:700;font-size:clamp(16px,1.55vw,22px);background:var(--surface2);color:var(--fg)}
.comp-card.side-1 .comp-head{background:var(--accent);color:var(--ink-on-accent)}
.comp-card.is-dodont.is-neg .comp-head,.comp-card.is-dodont.side-0:not(.is-pos) .comp-head{background:var(--negative);color:var(--ink-on-negative,#FFF)}
.comp-card.is-dodont.is-pos .comp-head,.comp-card.is-dodont.side-1:not(.is-neg) .comp-head{background:var(--positive);color:var(--ink-on-positive,#FFF)}
.comp-body{padding:18px 22px;display:flex;flex-direction:column;gap:8px}.issue-action-row{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:14px}
.issue-box{border-left:4px solid var(--negative)}.action-box{background:var(--accent-soft);border-color:var(--accent)}.bridge-arrow{color:var(--accent-text);font-weight:800;font-size:22px}
.callout-hero{background:var(--surface2);border:1px solid var(--accent);border-left:5px solid var(--accent);border-radius:var(--radius);padding:20px 26px;font-size:clamp(17px,1.8vw,26px);font-weight:700;line-height:1.4}
.callout-hero.is-formula{font-family:Georgia,"Times New Roman",serif;text-align:center}.callout-row{flex-direction:row;align-items:center;padding:12px 18px}
.slide[data-table-style="booktabs"] .deck-table th{background:transparent;border-top:2px solid var(--fg);border-bottom:1px solid var(--fg)}
.slide[data-table-style="booktabs"] .deck-table td{background:transparent !important;border-bottom:0}
.slide[data-table-style="booktabs"] .deck-table tbody tr:last-child td{border-bottom:2px solid var(--fg)}
.slide[data-table-style="minimal"] .deck-table th{background:transparent;color:var(--accent-text);border-bottom:2px solid var(--accent)}
.slide[data-table-style="minimal"] .deck-table tbody tr:nth-child(even){background:transparent}
math.deck-math{font-family:"Cambria Math","Latin Modern Math",Georgia,serif}
math.deck-math.is-block{display:block;font-size:clamp(20px,2.2vw,32px);margin:4px auto;overflow-x:auto}
math.deck-math.is-inline{font-size:1.06em;vertical-align:middle}
.callout-hero.is-omath{padding:22px 30px;display:flex;align-items:center;justify-content:center}
.formula-caption{text-align:center;color:var(--ink-secondary);font-size:clamp(14px,1.35vw,18px);margin-top:-6px}
@media (max-width:900px){
  body:not(.is-scaled-stage) .cols-3,body:not(.is-scaled-stage) .cols-4,body:not(.is-scaled-stage) .cols-5,body:not(.is-scaled-stage) .cols-6,body:not(.is-scaled-stage) .bento-grid.bento-3,body:not(.is-scaled-stage) .bento-grid.bento-4,body:not(.is-scaled-stage) .bento-grid.bento-5,body:not(.is-scaled-stage) .bento-grid.bento-6,body:not(.is-scaled-stage) .bento-hero-grid,body:not(.is-scaled-stage) .kpi-spotlight,body:not(.is-scaled-stage) .section-agenda-shell,body:not(.is-scaled-stage) .cover-shell.is-architectural,body:not(.is-scaled-stage) .ed-main-grid,body:not(.is-scaled-stage) .ed-meta-strip,body:not(.is-scaled-stage) .tam-board,body:not(.is-scaled-stage) .arch-board.has-sidecar,body:not(.is-scaled-stage) .org-children,body:not(.is-scaled-stage) .flywheel-stage,body:not(.is-scaled-stage) .mekko-board,body:not(.is-scaled-stage) .porter-board,body:not(.is-scaled-stage) .swot-cross{grid-template-columns:1fr}
  body:not(.is-scaled-stage) .bento-grid.bento-3 > :first-child,body:not(.is-scaled-stage) .bento-grid.bento-4 > *,body:not(.is-scaled-stage) .bento-hero-grid > :first-child{grid-row:auto;grid-column:auto}
  body:not(.is-scaled-stage) .issue-action-row,body:not(.is-scaled-stage) .gantt-head,body:not(.is-scaled-stage) .gantt-row,body:not(.is-scaled-stage) .arch-tier,body:not(.is-scaled-stage) .porter-support-zone{grid-template-columns:1fr}
  body:not(.is-scaled-stage) .flywheel-hub,body:not(.is-scaled-stage) .swot-anchor{position:static;transform:none;margin:0 auto}
}
`

export const LAYOUT_CSS = `${BASE_LAYOUT_CSS}\n${AESTHETIC_STUDIO_CSS}\n${SHOWCASE_CSS}\n${PRO_CHARTS_CSS}\n${INFOGRAPHICS_CSS}\n${EXEC_CHARTS_CSS}\n${DIAGRAMS_CSS}\n${CHROME_CSS}\n${MERMAID_CSS}`

export function buildLayoutCss(slides = []) {
  const list = Array.isArray(slides) ? slides : [], used = new Set(list.map((s) => s?.layout || 'bullets'))
  return [
    BASE_LAYOUT_CSS, CHROME_CSS, AESTHETIC_STUDIO_CSS,
    [...SHOWCASE_LAYOUTS].some((l) => used.has(l)) ? SHOWCASE_CSS : '',
    [...PRO_CHART_LAYOUTS].some((l) => used.has(l)) ? PRO_CHARTS_CSS : '',
    [...INFOGRAPHIC_LAYOUTS].some((l) => used.has(l)) || list.some((s) => Boolean(s?.imageBrief)) ? INFOGRAPHICS_CSS : '',
    [...EXEC_CHART_LAYOUTS].some((l) => used.has(l)) ? EXEC_CHARTS_CSS : '',
    [...DIAGRAM_LAYOUTS].some((l) => used.has(l)) || list.some((s) => (s?.tableStyle || s?.visual?.tableStyle) === 'harvey') ? DIAGRAMS_CSS : '',
    used.has('mermaid') || list.some((s) => Boolean(s?.mermaid)) ? MERMAID_CSS : '',
  ].filter(Boolean).join('\n')
}
