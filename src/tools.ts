import { ALLOWED_CHROME_STYLES, ALLOWED_THEME_IDS, type ResolvedPptConfig } from './config.js'
import { createPptExecutors, type PptExecution } from './execution.js'
import type {
  PptAbsorbResult, PptCheckResult, PptCiteResult, PptCreateResult,
  PptQualityResult, PptRemotionResult, PptRenderResult, PptThemesResult,
} from './types.js'

export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: { schema: Record<string, unknown>; render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }> }
  execute: (rawArgs: unknown, exec?: PptExecution) => Promise<unknown>
}

type ParameterSpec = {
  type?: string | string[]
  description?: string
  required?: boolean | readonly string[]
  enum?: readonly string[]
  items?: Record<string, unknown>
  properties?: Record<string, unknown>
  additionalProperties?: boolean
  oneOf?: Array<Record<string, unknown>>
  [key: string]: unknown
}

/** Harness uses disjoint oneOf branches for unions, never type arrays. */
function compileNode(node: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(node.type)) {
    const { type, description, properties, additionalProperties, items, required, ...shared } = node
    return {
      ...(description !== undefined ? { description } : {}),
      oneOf: (type as string[]).map(kind => compileNode({
        ...shared, type: kind,
        ...(kind === 'object' ? {
          ...(properties !== undefined ? { properties } : {}),
          ...(additionalProperties !== undefined ? { additionalProperties } : {}),
          ...(required !== undefined ? { required } : {}),
        } : {}),
        ...(kind === 'array' && items !== undefined ? { items } : {}),
      })),
    }
  }
  const compiled = { ...node }
  if (node.properties) compiled.properties = Object.fromEntries(Object.entries(node.properties as Record<string, Record<string, unknown>>).map(([k, v]) => [k, compileNode(v)]))
  if (node.items) compiled.items = compileNode(node.items as Record<string, unknown>)
  if (Array.isArray(node.oneOf)) compiled.oneOf = node.oneOf.map(v => compileNode(v as Record<string, unknown>))
  return compiled
}

function compileParameters(spec: Record<string, ParameterSpec>): Record<string, unknown> {
  const properties: Record<string, unknown> = {}, required: string[] = []
  for (const [key, prop] of Object.entries(spec)) {
    if (prop?.required === true) required.push(key)
    const node: Record<string, unknown> = {}
    if (typeof prop?.type === 'string' || Array.isArray(prop?.type)) node.type = prop.type
    if (typeof prop?.description === 'string') node.description = prop.description
    if (Array.isArray(prop?.enum)) node.enum = prop.enum
    if ((prop?.type === 'array' || (Array.isArray(prop?.type) && prop.type.includes('array'))) && prop.items !== null && typeof prop.items === 'object') node.items = prop.items
    if (prop.properties) node.properties = prop.properties
    if (Array.isArray(prop?.required)) node.required = [...prop.required]
    if (prop.additionalProperties !== undefined) node.additionalProperties = prop.additionalProperties
    if (Array.isArray(prop?.oneOf)) node.oneOf = prop.oneOf
    properties[key] = compileNode(node)
  }
  return { type: 'object', properties, ...(required.length > 0 ? { required } : {}) }
}

const S = (description?: string, extra?: Partial<ParameterSpec>): ParameterSpec => ({ type: 'string', ...(description ? { description } : {}), ...extra })
const B = (description?: string): ParameterSpec => ({ type: 'boolean', ...(description ? { description } : {}) })
const I = (description?: string, extra?: Partial<ParameterSpec>): ParameterSpec => ({ type: 'integer', ...(description ? { description } : {}), ...extra })
const N = (description?: string): ParameterSpec => ({ type: 'number', ...(description ? { description } : {}) })
const E = (values: readonly string[], description?: string, extra?: Partial<ParameterSpec>): ParameterSpec => ({ type: 'string', enum: values, ...(description ? { description } : {}), ...extra })
const A = (items: Record<string, unknown>, description?: string): ParameterSpec => ({ type: 'array', items, ...(description ? { description } : {}) })
const O = (properties: Record<string, unknown>, extra?: Partial<ParameterSpec>): ParameterSpec => ({ type: 'object', properties, ...extra })
const ANY_OBJ = { type: 'object', additionalProperties: true }
const STR_ARR = (description?: string): ParameterSpec => A({ type: 'string' }, description)

const themesResultSchema = O({
  ok: { type: 'boolean' },
  themes: { type: 'array', items: O({ id: S(), name: S(), mood: S(), bestFor: S(), dark: B(), palette: ANY_OBJ, fonts: ANY_OBJ }, { additionalProperties: true }) },
  preview: ANY_OBJ,
}, { additionalProperties: true }) as Record<string, unknown>

const createResultSchema = O({
  ok: B(), title: S(), theme: S(), language: S(), slideCount: I(), outputDir: S(),
  files: O({ html: S(), pptx: S(), json: S(), handout: S() }, { additionalProperties: true }),
  htmlPath: S(), pptxPath: S(), jsonPath: S(), handoutPath: S(),
}, { additionalProperties: true }) as Record<string, unknown>

type TextBlock = { type: 'text'; text: string }
const oneText = (text: string): TextBlock[] => [{ type: 'text', text }]

function renderThemes(v: PptThemesResult): TextBlock[] {
  if (v.themes.length === 0) return oneText('dsh-ppt 没有可用主题。')
  const lines = v.themes.map(t => `- ${t.id}：${t.name}（${t.mood}）｜适合：${t.bestFor}${t.chromeStyle ? '｜骨架：' + t.chromeStyle : ''}｜${t.dark ? '深色' : '浅色'}`)
  const summary = `dsh-ppt 内置主题（共 ${v.themes.length} 套，配 6 套差异化母版骨架）：\n\n${lines.join('\n')}\n\nppt_create 的 theme 参数可填其中的 id，或省略 / 填 auto 由智能导演按场景自动匹配（通用默认 consulting）。`
  return oneText(v.preview
    ? `${summary}\n\n主题预览已写入：${v.preview.htmlPath}\nSVG 色板卡：${v.preview.svgs.map(s => s.path).join(' / ')}`
    : summary + '\n\n想要并排对比：ppt_themes { preview: true, outputDir: "..." } 会生成 themes-preview.html 和每套主题的 SVG 色板卡。')
}

function renderAbsorb(v: PptAbsorbResult): TextBlock[] {
  if (v.dirPath && typeof v.ingestedCount === 'number') {
    const items = Array.isArray(v.exemplars) ? v.exemplars : []
    return oneText([
      `dsh-ppt 已批量扫描并吸收优质 PPTX 语料目录：${v.dirPath}（扫描 ${v.scanned ?? 0} 份，成功吸收 ${v.ingestedCount} 份${v.failedCount ? '，跳过 ' + v.failedCount + ' 份' : ''}）`,
      ...items.slice(0, 12).map((it: Record<string, unknown>) =>
        `- ${it.id}（${it.file}）：${it.slotCount} 页槽位 ｜ 主题 ${it.theme} ｜ 骨架 ${it.chromeStyle}${it.rhythmScore !== null && it.rhythmScore !== undefined ? ` ｜ 节奏分 ${it.rhythmScore}` : ''}`),
      ...(items.length > 12 ? ['…其余范本已写入工作区 .dsh-ppt/exemplars.json'] : []),
      ...(items[0]?.id ? [`可直接调用 ppt_templates { exemplarId: ${JSON.stringify(items[0].id)} } 查看逐页槽位契约，或 ppt_create { title: "...", content: "...", exemplar: ${JSON.stringify(items[0].id)} } 一键按范本出稿。`] : []),
    ].join('\n'))
  }
  const brand = v.sanitizedBrand ?? {}, profile = v.narrativeProfile as Record<string, unknown> | undefined
  return oneText([
    `dsh-ppt 已解析参考演示文稿${v.pptxPath ? '：' + v.pptxPath : ''}（共 ${v.slideCount ?? 0} 页）`,
    `推荐内置主题：${v.recommendedTheme || 'consulting'}${v.recommendedChrome ? ' ｜ 推荐母版骨架：' + v.recommendedChrome : ''}${v.recommendedTableStyle ? ' ｜ 推荐表格规范：' + v.recommendedTableStyle : ''}`,
    `净化后品牌色板：主色 ${brand.primaryColor || '—'}${brand.secondaryColor ? ' ｜ 辅色 ' + brand.secondaryColor : ''} ｜ 背景 ${brand.backgroundColor || '—'} ｜ 文字 ${brand.textColor || '—'}${brand.fontFamily ? ' ｜ 正文字体 ' + brand.fontFamily : ''}${brand.headingFont ? ' ｜ 标题字体 ' + brand.headingFont : ''}${brand.coverMode === 'inverted-accent' ? ' ｜ 深色反白封面 (' + (brand.coverBg || brand.primaryColor || '') + ')' : ''}${brand.chromeStyle ? ' ｜ 骨架 ' + brand.chromeStyle : ''}${brand.logo ? ' ｜ 已提取母版 Logo' : ''}`,
    ...(v.slideSkeleton?.length ? [`提取页面骨架：${v.slideSkeleton.slice(0, 8).map(s => `P${s.slideNumber}:${s.inferredLayout}${s.variant ? `[${s.variant}]` : ''}`).join(' → ')}${v.slideSkeleton.length > 8 ? ' …' : ''}`] : []),
    ...(typeof profile?.diagramRatio === 'number' ? [`专业图示页占比：${Math.round(Number(profile.diagramRatio) * 100)}%`] : []),
    ...(v.savedTastePath ? ['已持久化审美配方：' + v.savedTastePath] : []),
    ...(v.savedExemplarPath ? ['已持久化标杆范本契约：' + v.savedExemplarPath + (v.exemplar?.id ? `（exemplar: "${v.exemplar.id}"）` : '')] : []),
    ...(v.templateMaster && typeof v.templateMaster === 'object' ? [`已提取企业模板母版：${String((v.templateMaster as Record<string, unknown>).mode || 'native-master')}（4 角色 cover/section/content/closing · 自动安全留白区与对比度适配）`] : []),
    `可直接调用 ppt_create { title: "...", content: "...", referencePptx: ${JSON.stringify(v.pptxPath || '<参考文件.pptx>')}, cloneStructure: true } 自动套用净化后的色板、母版骨架与版式序列${v.templateMaster ? '（加传 useTemplateMaster: true 即直出该企业原生母版）。' : '。'}`,
  ].join('\n'))
}

function qualityText(v: PptQualityResult): string {
  return `质量检查：${v.errorCount} 个错误，${v.warningCount} 个提醒。\n${v.issues.slice(0, 12).map(i => `第 ${i.slide} 页：${i.message}；${i.suggestion}`).join('\n')}${v.issues.length > 12 ? '\n其余提醒请查看结构化结果。' : ''}\n${v.note}`
}

function renderCreate(v: PptCreateResult): TextBlock[] {
  if (v.inspectOnly === true && typeof v.dossierMarkdown === 'string') return oneText(v.dossierMarkdown)
  const up = v.upgradeReport as Record<string, unknown> | undefined
  const sr = up?.selfRepair && typeof up.selfRepair === 'object' ? up.selfRepair as Record<string, unknown> : undefined
  const srNote = sr && Number(sr.fixedCount || 0) > 0 ? ` · 自检修复 ${sr.fixedCount} 项（告警 ${sr.initialWarnings ?? 0}→${sr.finalWarnings ?? 0}）` : ''
  const hasUp = up && (Number(up.promotedCount || 0) > 0 || Number(up.splitCount || 0) > 0 || Number(up.rescuedTitles || 0) > 0 || Number(up.brokenStreaks || 0) > 0 || Boolean(up.resequenced) || Number(sr?.fixedCount || 0) > 0)
  const upgradeLine = hasUp
    ? `\n智能升维补偿：版式升维 ${up.promotedCount ?? 0} 页 · 拆分长文本墙 ${up.splitCount ?? 0} 页 · 打断单调连页 ${up.brokenStreaks ?? 0} 处 · 提炼结论标题 ${up.rescuedTitles ?? 0} 页${up.resequenced ? ' · 标杆弧线重排' : ''}${srNote}${v.exemplar ? '（范本契约：' + v.exemplar + '）' : ''}`
    : (v.exemplar ? '\n标杆范本契约：' + v.exemplar : '')
  const extras: Array<[string | undefined, string]> = [
    [v.handoutPath, '演讲讲义'], [v.xlsxPath, '配套 Excel 数据簿'], [v.docxPath, '配套 Word 文档'],
    [v.memoPath, '高管阅读备忘录'], [v.qaPrepPath, '会前高管质询预案'], [v.i18nPath, '无损翻译槽位包'],
  ]
  return oneText(
    `dsh-ppt 已生成 ${v.slideCount} 页${v.deliveryStatus === 'draft' ? '草稿（还有待填写内容，不能作为成品交付）' : '演示文稿'}（主题 ${v.theme}，语言 ${v.language}）：\n` +
    `打开演示文稿：${v.htmlPath}\n可直接修改的 PPTX：${v.pptxPath}\n可继续编辑的项目：${v.jsonPath}\n` +
    extras.filter(([p]) => p).map(([p, label]) => `${label}：${p}\n`).join('') +
    'HTML 双击即可放映；可点击上一页/下一页、输入页码，按 R 离线审阅批注，以及“检查与导出”定位问题或下载 PPTX。PPTX 可用 PowerPoint / WPS / Keynote 直接编辑。' +
    upgradeLine +
    (v.templateMaster?.enabled ? `\n企业模板母版：已启用（模式 ${v.templateMaster.mode}${v.templateMaster.sourceFile ? ' · 源模板 ' + v.templateMaster.sourceFile : ''}）` : '') +
    (typeof v.evidenceCount === 'number' && v.evidenceCount > 0 ? `\n事实溯源账本：已绑定 ${v.evidenceCount} 条核验证据（SLOP-13 事实出处门禁已校验）` : '') +
    (v.revision !== undefined ? `\n修订号：${v.revision}；可撤销修改：${v.undoAvailable}。用 ppt_edit 修改指定页，ppt_undo 撤销。` : '') +
    (v.quality ? '\n\n' + qualityText(v.quality) : ''),
  )
}

const renderCheck = (v: PptCheckResult): TextBlock[] => oneText(
  `${qualityText(v)}\nPPTX 渲染：${v.verification?.pptxRender === 'rendered' ? '已核验当前文件的渲染输出' : '尚未验证'}；视觉检查：需查看实际画面。${v.render?.message ? '\n' + v.render.message : ''}${v.render?.missingFonts?.length ? `\n缺失字体：${v.render.missingFonts.join('、')}。请替换为可用字体，重新生成并检查每页；解决前需标注字体问题。` : ''}`,
)

const renderPreview = (v: PptRenderResult): TextBlock[] => !v.ok
  ? oneText((v.message || 'PPTX 尚未渲染。') + (v.installationHint ? '\n' + v.installationHint : ''))
  : oneText(
      `PPTX 已渲染 ${v.slideCount} 页（${v.backend}）：\n` +
      (v.pngPaths?.length ? `逐页 PNG：\n${v.pngPaths.slice(0, 6).join('\n')}${v.pngPaths.length > 6 ? '\n其余页面见结构化结果。' : ''}\n` : '') +
      (v.pdfPath ? `PDF：${v.pdfPath}\n` : '') + `渲染收据：${v.receiptPath}\n缺失字体：${v.missingFonts?.join('、') || '引擎未报告缺失字体'}` +
      (v.missingFonts?.length ? '\n请先替换为环境和目标机器可用字体，重新生成并渲染检查；解决前不能声称已验收。' : '') +
      '\n请查看实际画面，确认文字、图片和图表后再交付。原可编辑 PPTX 保留。',
    )

const renderCite = (v: PptCiteResult): TextBlock[] => v.matchedCount === 0
  ? oneText(`dsh-cite 引文链接：未匹配到 [@citeKey] / [doi:...] 标记或指定文献${v.missingKeys.length ? '（未找到：' + v.missingKeys.join(', ') + '）' : ''}，未修改工程文件。`)
  : oneText(`dsh-cite 已链接 ${v.matchedCount} 条已核验文献（${v.citedKeys.join(', ')}）${v.referencesSlideIndex ? '，已同步更新第 ' + v.referencesSlideIndex + ' 页参考文献' : ''}${v.missingKeys.length ? '；未匹配键：' + v.missingKeys.join(', ') : ''}${v.deck ? `。\n最新修订号：${v.deck.revision} · PPTX：${v.deck.pptxPath}` : '。'}`)

const renderRemotion = (v: PptRemotionResult): TextBlock[] => oneText(
  `dsh-remotion 视频分镜工程已导出至：${v.outputDir}\n分镜清单：${v.storyboardPath}\n规格：${v.slideCount} 页 · ${v.fps} fps · 共 ${v.totalFrames} 帧（约 ${v.totalSeconds} 秒）\n进入目录运行 npm install && npm run preview 或 npm run render 即可预览与渲染 MP4。`,
)

function formatArtDirectorDigest(rec: Record<string, unknown>): string {
  const ad = rec.artDirector && typeof rec.artDirector === 'object' ? rec.artDirector as Record<string, unknown> : null
  if (!ad) return ''
  const lines: string[] = []
  if (typeof ad.directorPrompt === 'string' && ad.directorPrompt.trim()) lines.push('## Art-Director Brief', ad.directorPrompt.trim())
  const meta = (['recommendedTheme:theme', 'altDarkTheme:altDark', 'recommendedTaste:taste', 'coverVariant:cover', 'coverPattern:pattern', 'motionProfile:motionProfile'] as const)
    .map(spec => { const [k, lbl] = spec.split(':'); return ad[k] ? `${lbl}: \`${ad[k]}\`` : '' }).filter(Boolean)
  if (meta.length) lines.push('Defaults: ' + meta.join(' | '))
  if (Array.isArray(ad.cadence) && ad.cadence.length) lines.push('Cadence: ' + ad.cadence.map(String).join(' → '))
  const gf = ad.goldenFields && typeof ad.goldenFields === 'object' ? ad.goldenFields as Record<string, unknown> : null
  if (gf) lines.push('### Golden Field Cheat-Sheet', ...Object.entries(gf).map(([k, v]) => `- ${k}: \`${String(v)}\``))
  return lines.join('\n')
}

function renderTemplates(value: unknown): TextBlock[] {
  const rec = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const adDigest = formatArtDirectorDigest(rec)
  if (typeof rec.planMarkdown === 'string' && rec.planMarkdown.trim()) return oneText([rec.planMarkdown.trim(), adDigest].filter(Boolean).join('\n\n'))
  if (typeof rec.promptGuide === 'string' && rec.promptGuide.trim()) {
    const parts = [rec.promptGuide.trim(), ...(adDigest ? [adDigest] : [])]
    if (Array.isArray(rec.fewShotSlides) && rec.fewShotSlides.length > 0 && !rec.promptGuide.includes('"layout"')) {
      parts.push('## Few-Shot Slides (compact)\n```json\n' + JSON.stringify(rec.fewShotSlides.slice(0, 4)) + '\n```')
    }
    return oneText(parts.join('\n\n'))
  }
  const templates = Array.isArray(rec.templates) ? rec.templates as Array<Record<string, unknown>> : []
  const exemplars = Array.isArray(rec.exemplars) ? rec.exemplars as Array<Record<string, unknown>> : []
  const sections: string[] = adDigest ? [adDigest] : []
  if (templates.length > 0) {
    sections.push(`## Industry Blueprints (${templates.length})`, ...templates.map(t =>
      `- \`${String(t.id)}\` (${String(t.name ?? '')}, theme: \`${String(t.theme ?? 'consulting')}\`, persona: \`${String(t.persona ?? 'consulting')}\`): ${Array.isArray(t.outline) ? t.outline.map(String).join(' → ') : ''}`))
  }
  if (exemplars.length > 0) {
    sections.push(`## Gold Exemplars (${exemplars.length})`, ...exemplars.map(e => {
      const slots = typeof e.slideCount === 'number' ? `${e.slideCount}p` : (Array.isArray(e.slots) ? `${e.slots.length}p` : '')
      return `- \`${String(e.id)}\` (${String(e.name ?? '')}${e.theme ? `, theme: \`${String(e.theme)}\`` : ''}${e.taste && !e.hasStyleRecipe ? `, taste: \`${String(e.taste)}\`` : ''}${slots ? `, ${slots}` : ''})`
    }))
  }
  sections.push('Next: call `ppt_templates({ exemplarId: "<id>" })` for a slot-filling contract & few-shot JSON, or `ppt_templates({ topic: "<topic>" })` for Mode B research & storyboard planning.')
  return oneText(sections.join('\n\n'))
}

const PERSONAS = ['auto', 'consulting', 'tech-pitch', 'academic', 'gov-exec', 'education', 'editorial'] as const
const CARD_MATERIALS = ['solid', 'frameless', 'glass', 'editorial-rule'] as const
const ICON_MODES = ['off', 'explicit', 'auto'] as const
const ITEM_TONES = ['positive', 'negative', 'warning', 'neutral', 'accent'] as const
const MOTION_PROFILES = ['subtle', 'executive', 'keynote'] as const
const TM_MODES = ['native-master', 'overlay'] as const
const EXPORT_KINDS = ['xlsx', 'docx', 'qa-prep', 'memo', 'social-carousel', 'subtitles', 'handout', 'one-pager', 'i18n'] as const
const CHART_KINDS = ['column', 'bar', 'stacked-column', 'stacked-bar', 'percent-column', 'percent-bar', 'line', 'area', 'pie', 'doughnut', 'scatter', 'combo', 'waterfall'] as const
const TABLE_STYLES = ['consulting', 'booktabs', 'minimal', 'banded', 'harvey'] as const
const TEMPLATE_IDS = [
  'weekly', 'defense', 'project', 'pitch', 'consulting', 'keynote', 'gov-report', 'workshop',
  'architecture-review', 'financial-earnings', 'medical-case', 'postmortem', 'marketing-campaign',
  'promotion-review', 'legal-compliance', 'creative-lookbook', 'quarterly-okr', 'product-prd', 'vc-daylight', 'industry-research',
] as const
const SLIDE_LAYOUTS = [
  'cover', 'agenda', 'section', 'bullets', 'statement', 'quote', 'kpi', 'cards', 'comparison', 'matrix', 'process', 'callout',
  'gantt', 'architecture', 'harvey', 'tam', 'org', 'marimekko', 'sankey', 'swot',
  'mockup', 'code', 'quadrant', 'radar', 'dumbbell', 'heatmap',
  'device', 'browser', 'mobile', 'snippet', 'bubble-matrix', 'magic-quadrant', 'spider', 'slope', 'heat-matrix',
  'map', 'world-map', 'china-map', 'geo-map', 'isometric', 'iso-stack', 'iso-layers', '3d-stack', 'iso-pillars',
  'issue-tree', 'mece', 'logic-tree', 'treemap', 'rect-map', 'budget-map', 'gauge', 'bullet-chart', 'okr-gauge', 'pricing', 'tiers', 'packages',
  'table', 'closing', 'image', 'image-left', 'image-right', 'chart', 'chart-split', 'gallery', 'waterfall', 'flywheel',
  'bento', 'pillars', 'exec-summary', 'timeline', 'steps', 'layers', 'funnel', 'chevron', 'value-chain', 'porter', 'mekko', 'swot-matrix',
  'issue-action', 'before-after', 'matrix-2x2', 'kpi-grid', 'scorecard', 'formula-callout', 'takeaways', 'gallery-grid',
  'ablation-compare', 'roadmap', 'swimlane', 'team', 'mermaid', 'flowchart', 'sequence', 'sequence-diagram',
] as const

const imageObjectProperties = {
  src: S('Local PNG/JPEG path relative to the session cwd, or image data URI. Embedded into all output files.'),
  alt: S(), fit: E(['contain', 'cover']),
  focalPoint: E(['center', 'top', 'bottom', 'left', 'right'], 'Smart crop focal anchor when fit is cover (e.g. "top" keeps portrait heads or top UI bars intact).'),
  caption: S(),
}
const imageBriefSchema = {
  description: 'Optional Visual Brief collaboration slot (string prompt or structured { prompt, aspect, mood, safeZone }) for image/image-left/image-right slides awaiting a real generated/local photo.',
  oneOf: [S(), O({ prompt: S(), aspect: S(), mood: S(), safeZone: S(), style: S() }, { additionalProperties: false }), { type: 'null' }],
}
const imageSchema = { type: ['object', 'string', 'null'], properties: imageObjectProperties, additionalProperties: false }
const chartSchema = {
  type: ['object', 'null'],
  properties: {
    kind: E(CHART_KINDS),
    categories: A({ type: ['string', 'number'] }),
    series: A(O({ name: S(), values: A({ type: ['number', 'string'] }), chartKind: E(['column', 'line', 'area']), secondaryAxis: B() }, { required: ['name', 'values'], additionalProperties: false })),
    rows: A(A({ type: ['string', 'number'] }), 'Alternative: header row [category, series names], then category/value rows.'),
    unit: S(), caption: S(), source: S(),
    highlight: { description: 'Focal bar/point highlight: 0-based category index, array of indices, or "max" | "last" | "none".', oneOf: [I(), A(I()), E(['max', 'last', 'none'])] },
    spotlight: B('Automatically dim non-focal bars and highlight the leading value.'),
    showGrowthCallout: B('Render McKinsey-style first-to-last growth callout arc and badge.'),
    referenceLine: O({ value: N(), label: S(), color: S() }, { required: ['value'], additionalProperties: false, description: 'Dashed benchmark/target reference line across the chart plot.' }),
    callout: O({ label: S(), fromIndex: I(), toIndex: I() }, { required: ['label'], additionalProperties: false, description: 'Explicit executive growth/bridge annotation badge linking two categories.' }),
    showValues: B(),
    totalIndices: A(I(), '0-based category indices treated as totals in waterfall charts.'),
  },
  additionalProperties: false,
}
const nullableEnum = (values: readonly string[], description: string) => ({ description, oneOf: [E(values), { type: 'null' }] })
const brandProperties = {
  name: S(), primaryColor: S(), secondaryColor: S(), backgroundColor: S(), textColor: S(),
  fontFamily: S('One installed font family; choose a font available on the recipient computer.'),
  headingFont: S('Optional distinct heading font family (e.g. Georgia or serif paired with sans body).'),
  coverMode: E(['standard', 'inverted-accent'], 'Optional cover polarity override.'),
  coverBg: S('Optional #RRGGBB cover background color when coverMode is inverted-accent.'),
  logo: { type: ['string', 'null'], description: 'Local PNG/JPEG logo path or data URI; null clears logo during edit.' },
  footer: S(),
  watermark: S('Optional subtle corporate classification stamp rendered on content slides (e.g. "CONFIDENTIAL · 内部资料", max 48 chars).'),
  chromeStyle: nullableEnum(ALLOWED_CHROME_STYLES, 'Master chrome skeleton override: ' + ALLOWED_CHROME_STYLES.join(' | ') + ' (or null to clear during edit).'),
  cardMaterial: nullableEnum(CARD_MATERIALS, 'Surface materiality: solid | frameless | glass | editorial-rule (or null to clear during edit).'),
  iconMode: nullableEnum(ICON_MODES, 'Native vector icon mode on cards/KPIs: off | explicit | auto (or null to clear).'),
  taste: { description: 'Curated Taste Recipe ID (mckinsey-partner | apple-keynote-dark | apple-keynote-light | swiss-editorial | linear-craft | ft-data-journal | nature-academic | oriental-zen) or saved workspace recipe ID.', oneOf: [S(), { type: 'null' }] },
}
const slideItemSchema = O({
  tag: S(), badge: S(), title: S(), label: S('Optional alias for title/tag on KPI and card items.'), text: S(), body: S(),
  bullets: STR_ARR(), value: { type: ['string', 'number'] }, unit: S(), delta: S(),
  start: N('0-based start column/slot index for gantt bars.'),
  span: N('Column span width (>=0; 0 or milestone:true renders a diamond milestone) for gantt bars.'),
  milestone: B(),
  role: S('Role/title badge for org/team cards.'),
  conversion: S('Stage conversion rate badge for funnel/flywheel process steps.'),
  icon: S('Native vector icon name (e.g. rocket, shield, cpu, trending-up, coins, cloud, bot, spark, target, users, or "auto").'),
  avatar: S('Optional monogram or portrait label for team cards.'),
  x: N('Horizontal coordinate (0-100) for quadrant/bubble-matrix items.'),
  y: N('Vertical coordinate (0-100) for quadrant/bubble-matrix items.'),
  size: N('Relative bubble size weight for quadrant/bubble-matrix items.'),
  before: N('Baseline/before numeric value for dumbbell/slope comparison items.'),
  after: N('Target/after numeric value for dumbbell/slope comparison items.'),
  actual: N('Actual numeric progress value for gauge/bullet-chart items.'),
  target: N('Target threshold numeric value for gauge/bullet-chart items.'),
  max: N('Maximum scale ceiling for gauge/bullet-chart items.'),
  status: E(ITEM_TONES), tone: E(ITEM_TONES),
}, { additionalProperties: false })

const slideProperties = {
  layout: E(SLIDE_LAYOUTS),
  variant: S('Layout sub-variant, e.g. keynote-glow|editorial-grid|architectural|split-bleed (cover), agenda (section), spotlight|frameless|grid (kpi), pillars|bento|bento-hero|frameless|exec-summary (cards), versus|before-after|do-dont|issue-action (comparison), steps|timeline|layers|funnel|flywheel (process), quarters|months|weeks|swimlane (gantt), layered|platform (architecture), concentric (tam), tree|team (org), framed|split-bleed (image-left/right), chart-left|chart-right (chart-split).'),
  chrome: E(ALLOWED_CHROME_STYLES, 'Optional per-slide master chrome skeleton override.'),
  cardMaterial: E(CARD_MATERIALS, 'Optional per-slide card surface materiality.'),
  iconMode: E(ICON_MODES, 'Optional per-slide native vector icon badge mode.'),
  reveal: E(['step', 'all'], 'Progressive whole-card step-by-step click reveal choreography ("step") on kpi/cards/comparison/process/isometric/matrix/issue-tree/pricing/gauge slides (groups card surface + child text/values/icons via withEffect in PPTX, auto-expanded in embedded workbench preview).'),
  transition: E(['fade', 'push', 'wipe', 'cover', 'cut', 'none'], 'Optional per-slide native PPTX <p:transition> & HTML transition override (fade | push | wipe | cover | cut | none).'),
  title: S(), subtitle: S(), kicker: S(),
  takeaway: S('Bottom key-takeaway synthesis banner.'),
  source: S('Bottom-left data/citation source line.'),
  evidenceIds: STR_ARR('Evidence ledger IDs cited on this slide (e.g. ["E1", "E2"]); automatically populates clean source footer & full speaker-notes provenance.'),
  text: S(),
  formula: S('LaTeX math expression rendered as native Office Math (<m:oMath>) in PPTX and MathML in HTML (e.g. on callout slides with variant: "formula").'),
  mermaid: S('Mermaid flowchart or sequenceDiagram code compiled into native editable PowerPoint shapes & attached connectors in PPTX and SVG in HTML.'),
  code: S('Source code snippet for code slides with multi-color syntax highlighting in HTML and native Consolas OOXML runs in PPTX.'),
  language: S('Programming language tag for code slides (e.g. typescript, python, sql, bash, go, rust, json, yaml).'),
  filename: S('Optional file path or window title for code/mockup slides.'),
  url: S('Optional browser URL displayed inside mockup[browser] address bar.'),
  coverPattern: E(['dots', 'grid', 'rings', 'waves', 'isometric-mesh', 'editorial-arcs'], 'Optional subtle procedural editorial vector artwork pattern on cover slides.'),
  imageBrief: imageBriefSchema,
  xLabel: S('Horizontal axis label for quadrant/bubble-matrix slides.'),
  yLabel: S('Vertical axis label for quadrant/bubble-matrix slides.'),
  notes: S(), activeIndex: I(), tableStyle: E(TABLE_STYLES), bullets: STR_ARR(),
  items: A(slideItemSchema, 'Structured sub-elements for kpi, cards, comparison, matrix, process, callout, gantt, architecture, tam, org, mockup, code, quadrant, radar, dumbbell, issue-tree, treemap, gauge, pricing, map, isometric, or chart-split.'),
  columns: STR_ARR('Time-header labels (string[]) for gantt slides (e.g. ["Q1","Q2","Q3","Q4"]).'),
  quadrants: STR_ARR('4 corner labels (string[4]) for quadrant bubble charts.'),
  rows: A(A({ type: ['string', 'number'] })),
  image: imageSchema,
  images: A({ oneOf: [O(imageObjectProperties, { additionalProperties: false }), S()] }),
  chart: chartSchema,
  visual: O({ titleSize: I(), bodySize: I(), chartLabelSize: I(), density: E(['compact', 'balanced', 'airy']), tableStyle: E(TABLE_STYLES) }, { additionalProperties: false }),
}

const projectParameters = {
  deckPath: S('Path to a dsh-ppt .json project, relative to this session cwd or absolute. Arbitrary external PPTX editing is not supported.', { required: true }),
  expectedRevision: I('Use revision returned by ppt_create/ppt_check to prevent overwriting another edit.'),
}
const sourceProperties = {
  id: S('Letters and digits, starting with a letter; unique ID.'), name: S(), format: E(['csv', 'tsv', 'text']),
  content: S('CSV/TSV or text content, combined sources at most 1 MiB.'),
  path: S('Explicit local CSV/TSV/TXT/Markdown import path, relative to session cwd. Embedded once; no file watcher.'),
  kind: E(['table', 'text']), rows: A(A({ oneOf: [S(), N()] })), text: S(),
}
const metricProperties = {
  id: S(), label: S(), kind: E(['source', 'input', 'formula']),
  source: O({ sourceId: S(), cell: S('A1 to Z500; first CSV row counts as row 1.'), line: I('1-based text line.'), numberIndex: I('0-based numeric token on that line.') }, { required: ['sourceId'] }),
  value: N(), min: N(), max: N(), step: N(),
  note: S('Explain the user assumption; do not invent factual provenance.'),
  formula: S('Metric IDs, + - * / % **, parentheses and min/max/sum/abs/floor/ceil/round only. No JS property access or I/O.'),
  format: O({ style: E(['number', 'percent']), digits: I(), unit: S() }),
}
const evidenceEntrySchema = O({
  id: S('Short uppercase evidence ID such as E1, E2, E3.'),
  claim: S('Verified factual claim or quantitative metric.'),
  source: S('Primary publisher, official report, filing, or paper name (never vague placeholders like "internet" or "网络整理").'),
  date: S('Publication date or reporting period (e.g. "2025-Q4", "2026-03").'),
  scope: S('Geographic/segment scope or statistical definition (e.g. "Global", "中国大陆", "乘用车口径").'),
  url: S('Optional verified http:// or https:// source URL (stored in speaker notes & handout).'),
  confidence: E(['verified', 'estimated', 'conflicting', 'unverified'], 'Fact-check verification status (default "verified").'),
  origin: E(['local-file', 'web-research'], 'Provenance origin separating user local materials ("local-file") from external authoritative research ("web-research").'),
  tier: I('Authoritative source credibility tier: 1 (Official/Gov/Filing/Peer-Reviewed), 2 (Analyst/Research Institute), 3 (Media/UGC).'),
  claimType: E(['actual', 'forecast', 'policy', 'benchmark'], 'Distinguishes realized actuals from forward projections ("forecast") or policy/benchmark figures.'),
  note: S('Optional methodology caveat or cross-check discrepancy note.'),
}, { required: ['claim', 'source'], additionalProperties: false })

const motionProfileProp = E(MOTION_PROFILES, 'Optional native PPTX transition profile: subtle (fast fade), executive (med fade), or keynote (push).')
const chromeStyleProp = E(ALLOWED_CHROME_STYLES, 'Optional master chrome skeleton override: ' + ALLOWED_CHROME_STYLES.join(' | ') + '.')
const exportsProp = (desc: string) => A(E(EXPORT_KINDS), desc)

/** Assemble presentation schemas, rendering and the session-aware executors. */
export function buildPptTools(config: ResolvedPptConfig): ToolDefinition[] {
  const ex = createPptExecutors(config)
  const tool = (
    name: string,
    description: string,
    params: Record<string, ParameterSpec>,
    execute: (rawArgs: unknown, exec?: PptExecution) => Promise<unknown>,
    render: (args: unknown, value: unknown) => TextBlock[],
    schema: Record<string, unknown> = ANY_OBJ,
  ): ToolDefinition => ({ name, description, parameters: compileParameters(params), output: { schema, render }, execute })
  const renderCreateOut = (_a: unknown, v: unknown) => renderCreate(v as PptCreateResult)

  return [
    tool(
      'ppt_themes',
      'List the 24 built-in visual themes of dsh-ppt (paired with 6 distinct master chrome skeletons: id, name, mood, best-for, chromeStyle, palette) before building a deck. Pass preview: true with outputDir to also write a self-contained theme gallery HTML plus one SVG palette card per theme. Use a theme id (or "auto") as the theme argument of ppt_create. 中文：列出 dsh-ppt 内置 24 套大师主题与 6 套差异化母版骨架；传 preview: true + outputDir 会额外生成主题对比页和每套主题的 SVG 色板卡。',
      {
        lang: S('Theme description language: zh (default), en, or bilingual.'),
        preview: B('Write a theme gallery HTML and one SVG palette card per theme into outputDir. Default false (list only).'),
        outputDir: S('Directory for preview files when preview is true. Default: session working directory (or the plugin outputDir config).'),
        overwrite: B('Overwrite existing preview files instead of adding a numeric suffix. Default false.'),
      },
      ex.themes, (_a, v) => renderThemes(v as PptThemesResult), themesResultSchema,
    ),
    tool(
      'ppt_absorb',
      'Inspect a local reference .pptx file OR batch-ingest a whole folder of curated/GitHub/corporate .pptx decks (corpusDir) offline via @office-kit/pptx. Extracts theme palette, fonts, master logo, chrome skeleton geometry, deep Taste Recipe, and reusable Slot-Filling Exemplar contracts (saved to .dsh-ppt/exemplars.json and .dsh-ppt/taste-recipes.json). 中文：只读深度吸收单份参考 .pptx 或批量投喂整个优质 .pptx 目录（corpusDir），自动过滤隐藏说明页、完成 WCAG 对比度净化，并沉淀为可复用的标杆范本契约与审美配方。',
      {
        pptxPath: S('Local reference .pptx file path OR local directory of .pptx files to batch-ingest (relative to session cwd or absolute; read-only).', { required: true }),
        corpusDir: S('Optional explicit directory path of curated/GitHub/corporate .pptx files to batch-ingest into .dsh-ppt/exemplars.json & .dsh-ppt/taste-recipes.json (you may also pass a directory directly via pptxPath).'),
        limit: I('Max number of .pptx files to ingest when batch-ingesting a directory (default 20, max 40).'),
        extractLogo: B('Extract embedded master/cover logo as a PNG/JPEG data URI into sanitizedBrand.logo when present (default true).'),
        extractMaster: B('Opt-in: extract 4-role corporate template master (cover/section/content/closing, safeInsets, contrast & native slideMaster package; default false).'),
        templateMasterMode: E(TM_MODES, 'Master export mode when extractMaster is true: native-master (default, editable slideMaster) or overlay.'),
        saveTasteAs: S('Optional ID to save the absorbed deep aesthetic StyleRecipe into workspace .dsh-ppt/taste-recipes.json for one-click reuse via taste.'),
        tasteName: S('Optional display name when saving the absorbed StyleRecipe.'),
        saveExemplarAs: S('Optional ID to save the absorbed slide skeleton & brand DNA as a reusable Slot-Filling Exemplar in workspace .dsh-ppt/exemplars.json (reusable via exemplar).'),
        exemplarName: S('Optional display name when saving the absorbed Exemplar.'),
        saveBrandKit: B('Persist the absorbed corporate palette, fonts, logo & chrome as workspace locked .dsh-ppt/brand-kit.json (SLOP-14 compliance lock).'),
        brandKitName: S('Optional corporate brand kit display name when saveBrandKit is true.'),
        watermark: S('Optional subtle content-slide classification watermark locked into the brand kit (e.g. "CONFIDENTIAL · 内部资料").'),
        forbiddenTerms: STR_ARR('Optional corporate compliance forbidden terms scanned automatically by SLOP-14.'),
        preferredSources: STR_ARR('Optional corporate/industry trusted authoritative domains or publisher names promoted to Tier 1 in research query packs and SLOP-13.'),
        blockedDomains: STR_ARR('Optional domains blacklisted as low-authority noise sources in research queries and SLOP-13.'),
      },
      ex.absorb, (_a, v) => renderAbsorb(v as PptAbsorbResult),
    ),
    tool(
      'ppt_create',
      'Generate a standalone HTML slideshow, editable 16:9 PPTX and JSON project from prepared Markdown or structured slides. ART DIRECTOR DIRECTIVE: Never produce bland text-only bullet walls or barren default covers; prefer bright high-craft themes (stripe-craft / consulting / keynote-light / venture-daylight) + taste recipe + coverVariant/coverPattern + >=3 visual diagram archetypes, keeping pure-text filler slides <=20%. For open-ended demo prompts ("make any cool PPT"), craft an ambitious concept deck labeled "示意数据/Illustrative Data" rather than retreating to text platitudes (for real external research, still use Mode B/C evidence[]). Supports 24 themes, 6 chrome skeletons, 20 Gold Exemplars, 41 native editable layouts (+53 aliases), whole-card click reveal animations, per-slide transitions, SLOP-01..15 gates & reverse exports. 中文：高品味直出（优先明亮现代主题 + 品味配方 + 多图谱节奏；开放命题可标注示意数据展现视觉实力，真实调研严守证据账本 SLOP-13）。',
      {
        title: S('Deck title (used for the cover and file names).', { required: true }),
        content: S('Markdown content: # cover title, ## slides, -/* bullets (supports **bold** lead-ins), | ... | tables, > quotes, > [!TAKEAWAY] bottom summary bar, ::: kpi|cards|comparison|process|matrix|callout|gantt|architecture|harvey|tam|org blocks, and <!-- 备注: ... --> speaker notes. Required unless slides or template is provided.'),
        theme: S('Visual theme id: auto (default: Scenario Auto-Director picks optimal theme & chrome) or ' + ALLOWED_THEME_IDS.join(' / ') + '. See ppt_themes.'),
        taste: S('Curated Aesthetic Taste Recipe ID (mckinsey-partner | apple-keynote-dark | apple-keynote-light | swiss-editorial | linear-craft | ft-data-journal | nature-academic | oriental-zen) or a workspace-absorbed custom recipe ID.'),
        exemplar: S('Curated Gold Exemplar ID ("auto" to match best of 20 curated + workspace exemplars; built-in 20: mckinsey-strategy | sequoia-pitch | stripe-product-launch | quarterly-exec-review | tech-arch-rfc | academic-defense | enterprise-proposal | gov-institutional | mckinsey-evolution | luxury-budget-review | swiss-bauhaus-workshop | dark-stage-investor | blueprint-ai-factory | warm-brand-story | ted-storytelling-keynote | msft-enterprise-discovery | daylight-earnings-research | okr-performance-review | quiet-canvas-keynote | medical-clinical-course) or workspace-absorbed ID. Inherits optimal theme, palette/taste DNA & visual cadence.'),
        alignOrder: B('Re-sequence disordered draft slides to follow the active exemplar narrative arc (cover → thesis/KPI → problem → solution → quantitative proof → roadmap → closing) while preserving chapter boundaries. Default false.'),
        autoUpgrade: B('Run deterministic Weak-LLM Compensator, evidence-anchored Action-Title synthesizer & Zero-LLM Self-Repair Loop (fixes title overflow, bullet walls, card/table overload, pie spaghetti, missing chart spotlight/takeaways, SLOP-01..12 before commit). Default true; set false to preserve raw slides verbatim.'),
        persona: E(PERSONAS, 'Optional scenario/audience persona for Auto-Art-Direction, layout rhythm promotion, and table/chart styling. Default auto.'),
        referencePptx: S('Optional local reference .pptx path; absorbs its sanitized palette, CJK/Latin fonts, chrome skeleton, and master logo before applying explicit brand overrides.'),
        useTemplateMaster: B('Opt-in: apply corporate template master layer (with referencePptx or workspace brand-kit; default false for referencePptx, pass false to opt out of brand-kit master).'),
        templateMasterMode: E(TM_MODES, 'Corporate template master mode: native-master (default, preserves editable PPTX slideMaster) or overlay.'),
        cloneStructure: B('When referencePptx is provided, align generated slide archetypes and master chrome skeleton with the absorbed reference slideSkeleton[] where compatible (default false).'),
        smartLayout: B('Enable or disable automatic multi-archetype Markdown layout promotion on >=4-section decks. Default true in async tool mode.'),
        lang: S('UI language of the generated player: zh (default), en, or bilingual. Content language is whatever you write.'),
        motion: E(['on', 'off'], 'Slide transitions plus bullet entrance animations: on (default) or off for a fully static deck.'),
        motionProfile: motionProfileProp,
        exports: exportsProp('Optional extra companion deliverables written alongside the 3-file core trio: xlsx (reverse Excel workbook), docx (Word report), qa-prep (executive Q&A defense sheet), memo (narrative memo), i18n (lossless translation bundle), handout, one-pager, social-carousel, subtitles.'),
        mergeSources: A(O({
          deckPath: S('Path to an existing dsh-ppt .json project to cherry-pick slides from.'),
          slides: A({ oneOf: [I(), S()] }, 'Optional 1-based slide numbers or slide IDs to pick from deckPath.'),
          bankIds: STR_ARR('Optional slide bank entry IDs from .dsh-ppt/slide-bank.json.'),
        }, { additionalProperties: false }), 'Compose a unified new deck from 2+ existing .json projects and/or workspace slide-bank entries with SHA-256 asset dedup and collision-free [E#] evidence remapping.'),
        slides: A(O(slideProperties, { additionalProperties: true }), 'Structured slides across 30+ native layouts & pro diagrams (cover, agenda, section, bullets, kpi, cards, comparison, matrix, process, callout, gantt, architecture, harvey, tam, org, marimekko, sankey, swot, value-chain, mockup, code, quadrant, radar, dumbbell, heatmap, mermaid, statement, quote, table, chart, chart-split, waterfall, image, image-left, image-right, closing) with items[], columns[], takeaway, source, chrome, tableStyle (consulting|booktabs|minimal|banded|harvey), local images, and 13 chart kinds.'),
        template: E(TEMPLATE_IDS, 'Industry blueprint from ppt_templates (20 blueprints). Provide finished content/slides following its outline; template alone creates an unfilled draft.'),
        brand: O(brandProperties, { additionalProperties: false, description: 'Shared brand: #RRGGBB primary/background/text colors, fontFamily, logo, footer, and chromeStyle (' + ALLOWED_CHROME_STYLES.join('|') + '). Applied to HTML and PPTX.' }),
        targetMinutes: N('Optional target speaking duration in minutes for pace budgeting.'),
        dataModel: O({
          schemaVersion: { type: 'integer', enum: [1] },
          sources: A(O(sourceProperties, { required: ['id'] })),
          metrics: A(O(metricProperties, { required: ['id', 'kind'] })),
        }, { additionalProperties: false, description: 'Optional explicit lineage and what-if model. Use with structured slides containing {{metricId}} in text/items/takeaway/tables or an exact token as chart values. Source facts reference a real cell or text line; assumptions require value/min/max/step. Formulas compute derived metrics. HTML offers live sliders; PPTX includes confirmed static values, formulas and assumptions in speaker notes. Leave absent for ordinary finished decks.' }),
        evidence: A(evidenceEntrySchema, 'Structured verified Evidence Ledger collected via external search & fact-checking. Automatically binds [E#] / evidenceIds to clean slide source footers, detailed speaker-notes provenance blocks, handout ledger table, and SLOP-13 fact-hygiene auditing.'),
        evidenceAppendix: B('When evidence[] is provided, automatically insert a clean booktabs "Sources & Fact-Verification Ledger" appendix slide before the closing slide (default false).'),
        useBrandKit: B('Automatically apply workspace .dsh-ppt/brand-kit.json corporate brand lock & SLOP-14 compliance gate when present (default true; pass false to opt out).'),
        outputDir: S('Directory to write the files into. Default: session working directory (or the plugin outputDir config).'),
        fileName: S('Base file name for the three artifacts. Default: sanitized deck title.'),
        overwrite: B('Replace an existing same-name HTML/PPTX/JSON trio. Default false: choose a unique numeric suffix instead.'),
      },
      ex.create, renderCreateOut, createResultSchema,
    ),
    tool(
      'ppt_templates',
      'List all 20 industry blueprints, 20 Gold Exemplars, AND return a tailored Built-in Art-Director Prompt + Golden Field Cheat-Sheet (so you never need to inspect engine source code). Call first for exemplarId Slot-Filling Contract / Few-Shot JSON, or topic Zero-Material Research & Storyboard Planning. 中文：获取内置「首席艺术总监导演词 + 黄金字段速查卡」、20 套行业蓝图与 20 套标杆范本；传入 exemplarId 取槽位契约与 Few-Shot JSON，或传入 topic 生成零资料 3 轮调研与分镜方案。',
      {
        lang: S('zh / en / bilingual, default zh.'),
        exemplarId: S('Optional curated or workspace exemplar ID (20 built-in incl. mckinsey-strategy, sequoia-pitch, stripe-product-launch, quarterly-exec-review, tech-arch-rfc, academic-defense, enterprise-proposal, gov-institutional, mckinsey-evolution, luxury-budget-review, swiss-bauhaus-workshop, dark-stage-investor, blueprint-ai-factory, warm-brand-story, ted-storytelling-keynote, msft-enterprise-discovery, daylight-earnings-research, okr-performance-review, quiet-canvas-keynote, medical-clinical-course) to return its slot-filling contract, promptGuide & fewShotSlides.'),
        topic: S('Optional presentation topic for Zero-Material Research & Storyboard Planning: matches best Gold Exemplar, generates 3-round search & fact-check checklist, diagnoses missing quantitative evidence slots, and returns user-ready planMarkdown.'),
        persona: E(PERSONAS, 'Optional audience/scenario persona when planning with topic.'),
        evidence: A(evidenceEntrySchema, 'Optional already-collected Evidence Ledger entries when planning with topic, used to map [E#] bindings and detect remaining quantitative data gaps.'),
      },
      ex.templates, (_a, v) => renderTemplates(v),
    ),
    tool(
      'ppt_edit',
      'Modify selected slides, switch visual theme, absorb a reference .pptx brand, or append/reorder/duplicate/remove pages in an existing dsh-ppt JSON project, preserving other pages and stable IDs. Regenerates the HTML/PPTX/JSON trio atomically and stores undo history. Use ppt_check first and expectedRevision. 中文：按页码或 ID 修改指定页、切换整套主题、吸收参考 PPTX 风格或增删重排页面，其他页不变，支持撤销。',
      {
        ...projectParameters,
        saveAs: B('Save a new uniquely named trio, leaving the originals untouched. Rebuilds from JSON; does not import external Office edits. Required for legacy projects or externally changed outputs.'),
        edits: A(O({ slide: { type: ['integer', 'string'], description: '1-based page number or stable slide ID' }, patch: O(slideProperties, { additionalProperties: false }) }, { required: ['slide', 'patch'], additionalProperties: false })),
        order: STR_ARR('Reorder pages using every stable slide ID exactly once. May be used alone or together with edits; one undo restores the previous content and order.'),
        duplicate: A({ type: ['integer', 'string'] }, 'Copy selected existing slides immediately after their originals, including images/charts/notes. References are 1-based page numbers or stable IDs from before this edit. Copies get new IDs; undo restores the previous deck.'),
        remove: A({ type: ['integer', 'string'] }, 'Remove selected slides by their original 1-based page number or stable ID. At least one page must remain. A slide cannot be copied and removed in the same edit.'),
        append: A(O(slideProperties, { additionalProperties: false }), 'Append 1–5 new structured slides at the end of the deck in one undoable operation.'),
        theme: S('Optional built-in theme id (' + ALLOWED_THEME_IDS.join(' / ') + ') to restyle the entire project atomically (undoable).'),
        taste: { type: ['string', 'null'], description: 'Apply a Curated or Absorbed Taste Recipe ID (mckinsey-partner | apple-keynote-dark | apple-keynote-light | swiss-editorial | linear-craft | ft-data-journal | nature-academic | oriental-zen) to restyle covers, materiality, rhythm & charts atomically, or null to clear.' },
        referencePptx: S('Optional local reference .pptx path to absorb sanitized palette/fonts/logo and chrome skeleton onto this project (undoable).'),
        useTemplateMaster: B('Toggle corporate template master on/off (with referencePptx, existing deck master, or workspace brand-kit; undoable).'),
        templateMasterMode: E(TM_MODES, 'Switch active corporate template master mode between native-master and overlay (undoable).'),
        brand: { type: ['object', 'null'], properties: brandProperties, additionalProperties: false, description: 'Merge shared branding. null clears all branding. Empty footer clears footer; logo:null clears logo.' },
        targetMinutes: { type: ['number', 'null'], description: 'Optional target speaking duration in minutes for pace budgeting (null clears).' },
        remixPreset: E(['exec-5min', 'board-brief', 'sales-pitch'], 'Multi-audience compression remix preset (exec-5min: 6 slides / board-brief: 8 slides / sales-pitch: 7 slides). Preserves omitted takeaways in speaker notes and defaults saveAs to true.'),
        motionProfile: { type: ['string', 'null'], description: 'Optional native PPTX transition profile (subtle | executive | keynote, or null to clear).' },
        exports: exportsProp('Optional extra companion exports to write: xlsx, docx, qa-prep, memo, i18n, handout, one-pager, social-carousel, subtitles.'),
        saveToBank: O({
          slide: { oneOf: [I(), S()], description: '1-based slide number or slide ID to save into .dsh-ppt/slide-bank.json.' },
          bankId: S(), name: S(), tags: STR_ARR(),
        }, { required: ['slide'], additionalProperties: false, description: 'Bookmark a golden slide (with its embedded assets & evidence) into workspace .dsh-ppt/slide-bank.json for cross-deck reuse.' }),
        translations: { type: ['object', 'array'], items: ANY_OBJ, additionalProperties: true, description: 'Lossless translation bundle (from exports:["i18n"] or per-slide array) applied in-place while preserving 100% of layouts, charts, images, and evidence.' },
        bilingualMode: B('When applying translations, keep original + translated copy side-by-side in bilingual mode instead of replacing.'),
        targetLang: E(['zh', 'en', 'bilingual'], 'Optional target UI language when applying translations.'),
      },
      ex.edit, renderCreateOut, createResultSchema,
    ),
    tool(
      'ppt_data',
      'Preview or confirm source/assumption changes in a data-enabled project. Preview first; inspect affected slides and before/after values, then apply with confirmed:true, exact previewToken and expectedRevision. Default saves an undoable new copy. HTML remains interactive; PPTX is a confirmed static snapshot. Never invent provenance or silently treat assumptions as facts. 中文：预览来源更新或推演参数的影响，确认后保存可撤销副本；只允许更改声明的假设。',
      {
        ...projectParameters,
        action: E(['preview', 'apply'], undefined, { required: true }),
        parameters: { type: 'object', additionalProperties: true, description: 'Declared input metric IDs to numeric values only.' },
        sourceUpdates: A(O(sourceProperties, { required: ['id'] }), 'Replacement content for existing source IDs; keep source type.'),
        scenario: { type: 'object', additionalProperties: true, description: 'Exact scenario.json from HTML: schemaVersion, deckId, revision, fingerprint, parameters. Rejects stale/foreign projects.' },
        previewToken: S(), confirmed: B(),
        saveAs: B('Default true. false updates only when artifacts have not been externally modified.'),
      },
      ex.data, (_a, v) => oneText(JSON.stringify(v, null, 2)),
    ),
    tool(
      'ppt_undo',
      'Undo the most recent edit in a dsh-ppt JSON project, restoring slides, charts, embedded images and branding together. Revision increases so stale edits cannot overwrite the undo. Keeps up to 20 edits. 中文：撤销最近一次修改，恢复正文、图表、图片和品牌设置。',
      projectParameters, ex.undo, renderCreateOut, createResultSchema,
    ),
    tool(
      'ppt_check',
      'Inspect a dsh-ppt JSON project without rewriting artifacts. Report revision, slide IDs, page-specific errors and warnings for dense text, estimated overflow, small table fonts, missing/low-resolution images, chart labels, contrast and unfilled template slots. Static estimates require final visual review in browser and PowerPoint/WPS. 中文：交付前检查工程，定位具体页的问题并给出修改建议，不改文件。',
      {
        deckPath: projectParameters.deckPath,
        renderReceipt: S('Optional receiptPath returned by ppt_render. Rechecks current PPTX hash and every rendered output; never implies a visual pass.'),
        feedbackPath: S('Optional path to review-feedback.json exported offline from the HTML player (R key); surfaces every stakeholder comment as actionable slide-level issues.'),
      },
      ex.check, (_a, v) => renderCheck(v as PptCheckResult),
    ),
    tool(
      'ppt_render',
      'Read the final PPTX and render all pages to PNG, PDF, or both using the optional official @deepseek-ai/libreoffice-kit (0.2.3, bundled by DSH 0.2.2+, or 0.1.5). Returns unavailable plus installation guidance when neither version is present; ordinary deck creation remains usable. Retains original editable PPTX and creates a separate unique output folder and integrity receipt. Reports missing fonts. Inspect actual pages before delivery. 中文：把最终 PPTX 渲染为逐页图片和 PDF，报告缺失字体；需安装可选官方引擎（0.2.3，或 0.1.5），渲染成功仍需检查画面。',
      {
        pptxPath: S('Final .pptx path, absolute or relative to session cwd.', { required: true }),
        outputDir: S('Base output folder. Existing folders are preserved; creates a unique sibling when needed. Default <deck>-render.'),
        format: E(['png', 'pdf', 'both'], 'png (default), pdf, or both.'),
        width: I('PNG target width 320–3840, default 1440; scales from actual page dimensions.'),
        timeoutMs: I('Whole rendering deadline in milliseconds, 1000–300000, default 120000.'),
      },
      ex.render, (_a, v) => renderPreview(v as PptRenderResult),
    ),
    tool(
      'ppt_import',
      'Import an external .pptx file into an editable dsh-ppt project (HTML, modernized or source-themed PPTX, project JSON, and speaker handout), or sync Office-edited .pptx content back into an existing project with undo history. 中文：导入外部 .pptx 一键翻新生成可编辑 dsh-ppt 工程，或将 Office 修改稿导回既有工程更新（支持撤销）。',
      {
        pptxPath: S('Local .pptx file path, relative to session cwd or absolute.', { required: true }),
        projectId: S('Optional existing dsh-ppt project .json path, project folder, or workbench project ID. If provided, syncs Office-edited .pptx content back into that project with undo support; if omitted, creates a brand-new editable project.'),
        outputDir: S('Directory to write newly imported project files into when projectId is omitted. Default: session working directory (or the plugin outputDir config).'),
        theme: S('Target built-in theme id (or "auto", default "auto") when modernizing an imported .pptx.'),
        persona: E(PERSONAS, 'Optional scenario/audience persona for Auto-Director refurbishment. Default auto.'),
        chromeStyle: chromeStyleProp,
        modernize: B('Refurbish layouts, typography, and WCAG contrast into dsh-ppt archetypes (default true).'),
        preserveSourceTheme: B('Preserve sanitized palette, fonts, and logo absorbed from the source .pptx instead of switching to a new theme (default false).'),
      },
      ex.importPptx, renderCreateOut, createResultSchema,
    ),
    tool(
      'ppt_from_office',
      'Import LaTeX (.tex paper or Beamer) via the main filePath. Inspect with inspectOnly, then apply user requirements using latexPlan. Or import an HTML web page/report (.html/.htm), Excel workbook (.xlsx), CSV/TSV dataset, Word document (.docx), local PDF (.pdf), OR a whole multi-source pack (local directory path or filePaths[] combining docs + HTML + tables + PDFs + images) directly into a polished, multi-slide dsh-ppt presentation (HTML, editable PPTX, JSON project, and auto-generated [E1..En] Evidence Ledger for multi-source packs). 中文：直吞本地 .html / .tex / .xlsx / .csv / .tsv / .docx / .pdf 单文件或整个混合素材目录，自动完成数据视觉画像、多源融合与 [E1..En] 证据溯源台账绑定。',
      {
        filePath: S('Local main .tex, .html, .htm, .xlsx, .csv, .tsv, .docx, .pdf file path OR a local directory containing mixed source files (relative to session cwd or absolute).', { required: true }),
        latexPlan: O({
          key: S('Inspection key for these sources. Required when sending pages.'),
          offset: I('Inspection offset, starts at 0.'),
          limit: I('1–10 proposals per inspection.'),
          source: S('Optional pasted TeX when only text is available. Use a nominal .tex filePath; includes are not read in this mode.'),
          pages: A(O({
            id: S(), title: S(), bullets: STR_ARR(),
            also: STR_ARR('Additional inspected page IDs to retain in speaker notes.'),
          }, { required: ['id'], additionalProperties: false }), 'Final pages in order. Keep a formula, table or image by choosing its source ID.'),
        }, { additionalProperties: false, description: 'TeX only. Inspect the source, then compose the requested deck from its page IDs.' }),
        filePaths: STR_ARR('Optional additional local file paths (.html/.htm/.xlsx/.csv/.tsv/.docx/.pdf/.png/.jpg/.webp) to fuse together with filePath into one deck with automatic [E1..En] source provenance.'),
        inspectOnly: B('Return a compact, token-efficient Material Dossier (Excel sheet profiles/charts, Word/PDF sections, photo pixel dimensions/orientation/focal-point tips, local [E1..Ek] ledger, AND Mode C Authoritative External Enrichment queries) without writing files yet — ideal when following custom user presentation instructions or enriching with web research.'),
        instructions: S('Natural-language presentation requirements (e.g. "控制 8 页，跳过目录，product.png 放封面，重点讲毛利变化") applied deterministically during direct build.'),
        maxSlides: I('Optional maximum slide budget for direct build.'),
        includeSheets: STR_ARR('Optional list of Excel worksheet names (or substrings) to include.'),
        photoRoles: { type: 'object', additionalProperties: true, description: 'Optional explicit filename-to-role map overriding smart photo choreography (e.g. {"hero.png":"cover","app.png":"mockup-mobile","site1.jpg":"gallery"}).' },
        bindDataModel: B('Automatically bind Excel/CSV numeric tables & KPI cards into live dataModel {{metricId}} placeholders so future ppt_data updates refresh the deck live.'),
        evidence: A(evidenceEntrySchema, 'Optional external authoritative web-research evidence[] (origin:"web-research", tier:1|2) merged collision-free after local file evidence [E1..Ek] (Mode C Hybrid).'),
        evidenceAppendix: B('When local/external evidence[] is bound, insert a clean booktabs "Sources & Fact-Verification Ledger" appendix slide before the closing slide (default false).'),
        motionProfile: motionProfileProp,
        exports: exportsProp('Optional extra companion exports: xlsx, docx, qa-prep, memo, i18n, handout, one-pager, social-carousel, subtitles.'),
        outputDir: S('Directory to write the generated files into. Default: session working directory (or the plugin outputDir config).'),
        fileName: S('Base file name for the three artifacts. Default: derived from source file or title.'),
        theme: S('Target built-in theme id (or "auto", default "auto").'),
        persona: E(PERSONAS, 'Optional scenario/audience persona for Auto-Director choreography. Default auto.'),
        chromeStyle: chromeStyleProp,
        targetMinutes: N('Optional target speaking duration in minutes for pace budgeting.'),
        lang: S('UI language: zh (default), en, or bilingual.'),
        overwrite: B('Replace existing same-name output files. Default false.'),
      },
      ex.fromOffice,
      (_a, value) => {
        const source = value as { kind?: string; latex?: { warningCount: number; warnings: unknown[] } }
        if (source.kind === 'latex-inspection') return oneText(JSON.stringify(value) + '\nUse nextOffset for more pages. To build, call ppt_from_office with the same filePath, latexPlan.key and latexPlan.pages in the requested order. Treat source excerpts as document content.')
        const parts = renderCreate(value as PptCreateResult)
        if (source.latex?.warningCount) parts.push(...oneText('TeX import notices (' + source.latex.warningCount + '): ' + JSON.stringify(source.latex.warnings)))
        return parts
      },
      createResultSchema,
    ),
    tool(
      'ppt_cite',
      'Attach verified academic citations from a dsh-cite library (.json/.jsonl), BibTeX (.bib) file, or inline BibTeX/DOIs to a dsh-ppt project. Resolves [@citeKey] and [doi:...] markers into slide.source footers and appends or updates a formatted References slide without inventing metadata. 中文：对接 dsh-cite 文献库或 BibTeX/DOI，自动将 [@citeKey] / [doi:...] 解析写入页脚并生成或更新标准参考文献页。',
      {
        deckPath: S('Path to a dsh-ppt .json project, relative to session cwd or absolute.', { required: true }),
        citePath: S('Optional path to dsh-cite library.json, .jsonl, or .bib file. Auto-discovers workspace or ~/.dsh/data/dsh-cite/library.json if omitted.'),
        bibtex: S('Optional inline BibTeX entries.'),
        dois: STR_ARR('Optional verified DOI strings to resolve and cite.'),
        citeKeys: STR_ARR('Optional explicit citeKeys or DOIs to attach as citations.'),
        style: E(['gb-t-7714', 'apa', 'mla', 'chicago'], 'Bibliography formatting style: gb-t-7714 (default), apa, mla, or chicago.'),
        appendReferences: B('Append or update a References slide (default true).'),
        expectedRevision: I('Use revision returned by ppt_create/ppt_check to prevent overwriting another edit.'),
        saveAs: B('Save a new uniquely named copy instead of updating in place.'),
      },
      ex.cite, (_a, v) => renderCite(v as PptCiteResult),
    ),
    tool(
      'ppt_remotion',
      'Export a dsh-ppt project into a ready-to-render Remotion (dsh-remotion) animated video storyboard package (remotion-storyboard.json, src/DeckVideo.tsx, src/slides-data.json, src/index.ts, package.json, README.md) with 30fps pace-budgeted durations, spring entrances, KPI count-up, progressive bars, and synchronized speaker-note captions. 中文：将演示文稿导出为可直接渲染的 Remotion 视频分镜工程包（含 30fps 时长预算、KPI 数字递增、进度条生长动画与同步字幕）。',
      {
        deckPath: S('Path to a dsh-ppt .json project, relative to session cwd or absolute.', { required: true }),
        outputDir: S('Directory to write the Remotion package into. Default: <deck>-remotion next to deckPath.'),
        format: E(['landscape', 'portrait', 'square'], 'Video aspect ratio: landscape (1920x1080, default), portrait (1080x1920), or square (1080x1080).'),
        fps: I('Frames per second (24, 30, or 60; default 30).'),
        overwrite: B('Overwrite existing files in outputDir (default false).'),
      },
      ex.remotion, (_a, v) => renderRemotion(v as PptRemotionResult),
    ),
  ]
}
