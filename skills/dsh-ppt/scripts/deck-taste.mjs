/**
 * deck-taste.mjs —— dsh-ppt 大师审美配方系统（Curated Taste Recipes）与标杆 PPTX 品味学习库（零外部依赖）。
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { writeWorkspaceJson } from './deck-store.mjs'

export const CARD_MATERIALS = Object.freeze(['solid', 'frameless', 'glass', 'editorial-rule'])
export const COVER_VARIANTS = Object.freeze(['default', 'inverted', 'monolith', 'keynote-glow', 'editorial-grid', 'architectural', 'split-bleed'])
export const ICON_MODES = Object.freeze(['off', 'explicit', 'auto'])

const rec = (id, name, enName, school, description, enDescription, theme, chromeStyle, tableStyle, cardMaterial, coverVariant, kpiVariant, cardsVariant, iconMode, iconBadgeStyle, chartGrowthCallout, density, typeScaleRatio, swatches) => [
  id,
  Object.freeze({
    id, name, enName, school, description, enDescription, theme, chromeStyle, tableStyle, cardMaterial, coverVariant,
    sectionVariant: 'agenda', kpiVariant, cardsVariant, iconMode, iconBadgeStyle, chartSpotlight: true, chartGrowthCallout, density, typeScaleRatio, swatches,
  }),
]

export const CURATED_TASTE_RECIPES = Object.freeze(Object.fromEntries([
  rec('mckinsey-partner', '麦肯锡合伙人精修', 'McKinsey Partner', 'consulting',
    '高白度极克制版面、顶部细线无框指标、议程进度章节页、聚光灯单色图表与 CAGR 增长飞线',
    'Crisp executive daylight, frameless hairline metrics, live agenda chapters, spotlight charts & growth callouts',
    'consulting', 'consulting-classic', 'consulting', 'frameless', 'architectural', 'spotlight', 'frameless', 'explicit', 'ring', true, 'balanced', 1.75, ['#FFFFFF', '#003A70', '#0E7490', '#CBD5E1']),
  rec('apple-keynote-dark', 'Apple 发布会暗夜', 'Apple Keynote Dark', 'keynote',
    '深邃双色径向光晕封面、半透明玻璃拟态卡片、超大字号无框指标、非对称 Bento 主次排版与线性图标',
    'Luminous dark gradient glow cover, translucent glass cards, monumental frameless KPIs & asymmetric bento',
    'aurora-stage', 'keynote-spatial', 'minimal', 'glass', 'keynote-glow', 'frameless', 'bento-hero', 'auto', 'soft', true, 'airy', 2.35, ['#070B14', '#2DD4BF', '#818CF8', '#192338']),
  rec('apple-keynote-light', 'Apple 极简纯白', 'Apple Keynote Light', 'keynote',
    '高透气纯白画布、柔光氛围封面、超大视觉重心指标与非对称 Bento 视觉节奏',
    'Alabaster daylight canvas, soft aura cover, spotlight KPI hero & airy bento rhythm',
    'keynote-light', 'keynote-spatial', 'minimal', 'frameless', 'keynote-glow', 'spotlight', 'bento-hero', 'auto', 'soft', true, 'airy', 2.3, ['#FBFBFD', '#0071E3', '#1D1D1F', '#E5E7EB']),
  rec('swiss-editorial', '瑞士杂志 · Monocle', 'Swiss Editorial', 'editorial',
    '暖米纸张底色、0.5pt 瑞士网格发丝封面、大号衬线序数与双线出版物分栏',
    'Warm archival paper, 0.5pt Swiss hairline grid cover, monumental folio numerals & editorial rules',
    'economist-brief', 'editorial-folio', 'minimal', 'editorial-rule', 'editorial-grid', 'spotlight', 'frameless', 'explicit', 'bare', false, 'airy', 2.1, ['#F9F8F5', '#C8102E', '#141413', '#CFC8BA']),
  rec('linear-craft', 'Linear 玻璃工艺', 'Linear Craft', 'tech',
    '碳黑高质感暗底、电光紫/青双色微光、精细 1px 玻璃高光卡片、自动语义线性矢量图标',
    'Precision carbon dark canvas, indigo-cyan ambient glow, crisp hairline glass cards & semantic line icons',
    'linear-dark', 'saas-bento', 'minimal', 'glass', 'keynote-glow', 'spotlight', 'bento-hero', 'auto', 'ring', true, 'balanced', 2.0, ['#0B0D14', '#7C6DF0', '#22D3EE', '#1E2436']),
  rec('ft-data-journal', 'Financial Times 研报', 'FT Data Journal', 'finance',
    '经典三文鱼粉纸底、酒红+青黛双色数据叙事、瑞士报刊网格封面与聚光灯增长标注',
    'Iconic salmon paper backdrop, claret & teal financial storytelling, grid cover & spotlight growth charts',
    'financial-ft', 'editorial-folio', 'minimal', 'editorial-rule', 'editorial-grid', 'spotlight', 'frameless', 'explicit', 'bare', true, 'balanced', 1.85, ['#FFF1E5', '#990F3D', '#0D7680', '#1A1816']),
  rec('nature-academic', 'Nature / NeurIPS 学术', 'Nature Academic', 'academic',
    'Beamer 学术顶底导航条、标准三线表、高对比无干扰细线结构与章节进度条',
    'Beamer top-bottom running headers, booktabs three-line tables, clean hairline hierarchy & chapter tracker',
    'academic', 'academic-minimal', 'booktabs', 'editorial-rule', 'editorial-grid', 'frameless', 'frameless', 'explicit', 'bare', false, 'balanced', 1.65, ['#FFFFFF', '#0F5257', '#1E293B', '#E2E8F0']),
  rec('oriental-zen', '东方极简 · 宋韵', 'Oriental Zen', 'editorial',
    '宣纸暖白留白、朱砂印红与天青黛墨点缀、建筑感不对称封面与大留白无框章节',
    'Xuan paper whitespace, cinnabar & celadon accents, architectural asymmetric cover & serene frameless typography',
    'exec-palace', 'editorial-folio', 'minimal', 'frameless', 'architectural', 'spotlight', 'frameless', 'explicit', 'bare', false, 'airy', 2.05, ['#F9F6F0', '#9E2A2B', '#3D6B5E', '#1C1917']),
]))

export const TASTE_RECIPE_IDS = Object.freeze(Object.keys(CURATED_TASTE_RECIPES))
export const listCuratedTasteRecipes = () => TASTE_RECIPE_IDS.map((id) => ({ ...CURATED_TASTE_RECIPES[id] }))

export function resolveTasteRecipe(input, customRegistry = null) {
  if (!input) return null
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase()
    if (!key) return null
    if (CURATED_TASTE_RECIPES[key]) return { ...CURATED_TASTE_RECIPES[key] }
    if (customRegistry?.[key]) return sanitizeCustomTasteRecipe(customRegistry[key])
    return null
  }
  if (typeof input === 'object' && !Array.isArray(input)) {
    const base = CURATED_TASTE_RECIPES[input.extends] || CURATED_TASTE_RECIPES[input.id] || null
    return sanitizeCustomTasteRecipe(base ? { ...base, ...input } : input)
  }
  return null
}

const pickIn = (list, val, fb) => (list.includes(val) ? val : fb)

export function sanitizeCustomTasteRecipe(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    id: String(raw.id || 'absorbed-custom').trim().slice(0, 64),
    name: String(raw.name || raw.id || '自定义标杆品味').trim().slice(0, 80),
    enName: String(raw.enName || raw.name || raw.id || 'Custom Taste Recipe').trim().slice(0, 80),
    school: String(raw.school || 'custom').trim(),
    description: String(raw.description || '').trim(),
    enDescription: String(raw.enDescription || raw.description || '').trim(),
    ...(raw.theme ? { theme: String(raw.theme).trim() } : {}),
    ...(raw.chromeStyle ? { chromeStyle: String(raw.chromeStyle).trim() } : {}),
    ...(raw.tableStyle ? { tableStyle: String(raw.tableStyle).trim() } : {}),
    cardMaterial: pickIn(CARD_MATERIALS, raw.cardMaterial, 'solid'),
    coverVariant: pickIn(COVER_VARIANTS, raw.coverVariant, 'default'),
    sectionVariant: raw.sectionVariant === 'agenda' ? 'agenda' : 'default',
    kpiVariant: pickIn(['spotlight', 'frameless', 'grid'], raw.kpiVariant, 'grid'),
    cardsVariant: pickIn(['frameless', 'bento-hero', 'bento', 'pillars'], raw.cardsVariant, 'pillars'),
    iconMode: pickIn(ICON_MODES, raw.iconMode, 'explicit'),
    iconBadgeStyle: pickIn(['soft', 'ring', 'bare', 'solid'], raw.iconBadgeStyle, 'soft'),
    chartSpotlight: raw.chartSpotlight === true,
    chartGrowthCallout: raw.chartGrowthCallout === true,
    density: pickIn(['airy', 'balanced', 'compact'], raw.density, 'balanced'),
    typeScaleRatio: Number.isFinite(Number(raw.typeScaleRatio)) ? Number(Number(raw.typeScaleRatio).toFixed(2)) : 1.8,
    ...(Number.isFinite(Number(raw.whitespaceRatio)) ? { whitespaceRatio: Number(Number(raw.whitespaceRatio).toFixed(2)) } : {}),
    ...(Number.isFinite(Number(raw.rhythmScore)) ? { rhythmScore: Math.round(Number(raw.rhythmScore)) } : {}),
    ...(raw.brand && typeof raw.brand === 'object' ? { brand: { ...raw.brand } } : {}),
    ...(Array.isArray(raw.swatches) ? { swatches: raw.swatches.slice(0, 4).map(String) } : {}),
    ...(raw.sourceFile ? { sourceFile: String(raw.sourceFile) } : {}),
    ...(raw.absorbedAt ? { absorbedAt: String(raw.absorbedAt) } : {}),
  }
}

function readWorkspaceTasteRecipes(cwd, strict = false) {
  const storePath = resolve(cwd, '.dsh-ppt', 'taste-recipes.json')
  if (!existsSync(storePath)) return {}
  try {
    const parsed = JSON.parse(readFileSync(storePath, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid taste store')
    if (Object.hasOwn(parsed, 'recipes') && (!parsed.recipes || typeof parsed.recipes !== 'object' || Array.isArray(parsed.recipes))) throw new Error('Invalid taste recipes')
    const rawMap = parsed.recipes && typeof parsed.recipes === 'object' ? parsed.recipes : parsed
    const out = {}
    for (const [k, v] of Object.entries(rawMap)) {
      const clean = sanitizeCustomTasteRecipe({ id: k, ...v })
      if (clean) out[clean.id.toLowerCase()] = clean
    }
    return out
  } catch (error) {
    if (strict) throw new Error('dsh-ppt：品味配方库格式无效或无法读取，已保留原文件，请备份并修复后重试', { cause: error })
    return {}
  }
}

export const loadWorkspaceTasteRecipes = (cwd = process.cwd()) => readWorkspaceTasteRecipes(cwd)

export function saveWorkspaceTasteRecipe(recipe, cwd = process.cwd()) {
  const clean = sanitizeCustomTasteRecipe(recipe)
  if (!clean) throw new Error('dsh-ppt：无效的品味配方对象')
  const storePath = resolve(cwd, '.dsh-ppt', 'taste-recipes.json')
  const existing = readWorkspaceTasteRecipes(cwd, true)
  const key = clean.id.toLowerCase()
  existing[key] = { ...clean, absorbedAt: clean.absorbedAt || new Date().toISOString() }
  writeWorkspaceJson(storePath, { version: 1, recipes: existing })
  return { path: storePath, recipe: existing[key], totalSaved: Object.keys(existing).length }
}

export function resolveActiveTaste(manifest = {}, slide = null) {
  const recipe = resolveTasteRecipe(manifest?.taste ?? manifest?.brand?.tasteRecipe ?? manifest?.brand?.taste ?? null)
  const cardMaterial = pickIn(CARD_MATERIALS, slide?.cardMaterial || manifest?.brand?.cardMaterial || recipe?.cardMaterial, 'solid')
  const iconMode = pickIn(ICON_MODES, slide?.iconMode || manifest?.brand?.iconMode || recipe?.iconMode, 'explicit')
  const iconBadgeStyle = slide?.iconBadgeStyle || recipe?.iconBadgeStyle || (cardMaterial === 'frameless' ? 'bare' : cardMaterial === 'glass' ? 'ring' : 'soft')
  return {
    recipe, cardMaterial, iconMode, iconBadgeStyle,
    chartSpotlight: slide?.chart?.spotlight ?? recipe?.chartSpotlight ?? false,
    chartGrowthCallout: slide?.chart?.showGrowthCallout ?? recipe?.chartGrowthCallout ?? false,
  }
}

export function listAllTasteRecipes(cwd = process.cwd()) {
  return [
    ...listCuratedTasteRecipes().map((r) => ({ ...r, builtin: true })),
    ...Object.values(loadWorkspaceTasteRecipes(cwd)).map((r) => ({ ...r, builtin: false })),
  ]
}
