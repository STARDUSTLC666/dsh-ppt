import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { PptWorkbench } from '../lib/workbench.js'
import { listThemes, resolveTheme, buildPptx, renderHtml } from '../skills/dsh-ppt/scripts/deck-core.mjs'
import { coverArt, coverSvg, usePrintCover } from '../skills/dsh-ppt/scripts/deck-composition.mjs'
import { upgradeWeakDeck } from '../skills/dsh-ppt/scripts/deck-advanced.mjs'
import { extractPptxSlides } from '../skills/dsh-ppt/scripts/deck-import.mjs'

const theme = resolveTheme('editorial-forest')
const cover = { layout: 'cover', title: '交付时间与客户留存', subtitle: 'Q4 <Research> & review' }
const deck = slides => ({ title: cover.title, theme: theme.id, language: 'zh', slides, motion: false })
const metrics = { layout: 'bullets', title: '这次交付用了多少时间', bullets: [
  '**季度收入**：1.85 亿元（同比 +42%）', '**交付周期**：由 14 天压缩至 5 天', '**留存率**：118%',
] }
const source = [cover, metrics, { ...metrics, title: '其他团队的交付时间' }, { layout: 'closing', title: '感谢聆听' }]

test('the workbench, offline HTML and editable PPTX share in-bounds cover drawings for every theme', () => {
  const bundle = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  const themes = listThemes()
  assert.ok(themes.length >= 24)
  for (const { id } of themes) {
    const t = resolveTheme(id), svg = coverSvg(t), shapes = coverArt(t)
    const data = { ...deck([cover]), theme: id }
    assert.ok(bundle.includes(JSON.stringify(svg)), id)
    const html = renderHtml(data, t, 'zh')
    assert.ok(html.includes(svg), id)
    assert.ok(!html.includes('<Research>'), id)
    const xml = strFromU8(unzipSync(buildPptx(data, t, 'zh'))['ppt/slides/slide1.xml'])
    assert.match(xml, /交付时间与客户留存/)
    assert.doesNotMatch(xml, /<p:pic>|NaN|Infinity/)
    const ids = Array.from(xml.matchAll(/<p:cNvPr id="(\d+)"/g), m => m[1])
    assert.ok(ids.length > shapes.length, id)
    assert.equal(new Set(ids).size, ids.length, id)
    for (const s of shapes) {
      const coords = s.points || [[s.x, s.y], [s.x + s.w, s.y + s.h]]
      assert.ok(coords.every(([x, y]) => x >= 0 && x <= 1280 && y >= 0 && y <= 720), id)
      assert.ok(xml.includes(s.fill.slice(1).toUpperCase()), id)
    }
  }
})

test('print covers do not replace an image, pattern, explicit layout, corporate master or brand', () => {
  const ctx = { theme, manifest: {} }
  for (const key of ['image', 'coverPattern', 'background', 'chrome']) assert.equal(usePrintCover({ ...cover, [key]: 'custom' }, ctx), false)
  for (const key of ['brand', 'templateMaster']) assert.equal(usePrintCover(cover, { theme, manifest: { [key]: {} } }), false)
  assert.equal(usePrintCover(cover, { ...ctx, coverVariant: 'editorial-grid' }), false)
})

test('metrics keep deltas separate, use the destination of a transition, and alternate adjacent auto layouts', () => {
  const { slides } = upgradeWeakDeck(source)
  assert.deepEqual(slides.slice(1, 3).map(s => s.variant), ['spotlight', 'frameless'])
  assert.deepEqual(slides[1].items.map(item => item.value), ['1.85 亿元', '5 天', '118%'])
  assert.equal(slides[1].items[0].delta, '+42%')
  assert.equal(slides[3].variant, 'recap')
  assert.equal(slides[3].items[0].title, slides[1].title)
  assert.match(slides[3].items[0].text, /1.85 亿元/)
  assert.equal(metrics.layout, 'bullets')
  const en = upgradeWeakDeck([{ ...metrics, title: 'Delivery and revenue', bullets: [
    '**Lead time**: from 14 days to 5 days', '**Revenue**: $18.5M (+42% YoY)', '**Window**: 3 days – 7 days',
  ] }], { lang: 'en' }).slides[0]
  assert.deepEqual(en.items.map(item => item.value), ['5 days', '$18.5M', '3 days'])
  const custom = { layout: 'closing', title: '谢谢', subtitle: '请将意见发给产品团队' }
  assert.deepEqual(upgradeWeakDeck([cover, metrics, custom]).slides.at(-1), custom)
})

test('metric headlines show the new value for changes ending in 到 or 至', () => {
  const { slides } = upgradeWeakDeck([{ ...metrics, bullets: [
    '**交付时间**：从 14 天缩短到 5 天', '**订阅收入**：由 1.5 亿元增加到 3 亿元',
    '**续订率**：从 65% 上升至 85%', '**服务窗口**：3 天至 7 天',
  ] }])
  assert.deepEqual(slides[0].items.map(it => it.value), ['5 天', '3 亿元', '85%', '3 天'])
})

test('themed PPTX exports preserve metrics and lists without repeating the deck or chapter in the body', async () => {
  const { slides } = upgradeWeakDeck(source)
  const list = { layout: 'bullets', title: '本季度安排', bullets: ['确定试点地区', '评估交付周期'] }
  const withList = [slides[0], slides[1], slides[2], list, slides[3]]
  for (const { id } of listThemes()) {
    const bytes = buildPptx({ ...deck(withList), theme: id }, resolveTheme(id), 'zh')
    const { slides: restored } = await extractPptxSlides({ bytes })
    assert.deepEqual(restored.map(s => s.layout), withList.map(s => s.layout), id)
    assert.deepEqual(restored.map(s => s.variant), withList.map(s => s.variant), id)
    assert.deepEqual(restored[3].bullets, list.bullets, id)
    assert.equal(restored[1].items[1].value, '5 天', id)
  }
})

test('academic footers retain changed text, sources and takeaways', async () => {
  const { slides } = upgradeWeakDeck(source)
  slides[1].source = '数据来源：交付记录'
  slides[1].takeaway = '交付周期已缩短'
  const entries = unzipSync(buildPptx({ ...deck(slides), theme: 'academic' }, resolveTheme('academic'), 'zh'))
  const path = 'ppt/slides/slide3.xml'
  entries[path] = strToU8(strFromU8(entries[path]).replace(cover.title, '仅供内部阅读'))
  const { slides: restored } = await extractPptxSlides({ bytes: zipSync(entries) })
  assert.equal(restored[1].layout, 'kpi')
  assert.equal(restored[1].source, slides[1].source)
  assert.equal(restored[1].takeaway, slides[1].takeaway)
  assert.match(JSON.stringify(restored[2]), /仅供内部阅读/)
})

test('PowerPoint round trip keeps editable metric groups, recap, notes and layout without editorial folios', async () => {
  const { slides } = upgradeWeakDeck(source)
  slides[1].notes = '交付时间按工作日计算。'
  const bytes = buildPptx(deck(slides), theme, 'zh')
  const { slides: imported } = await extractPptxSlides({ bytes })
  assert.deepEqual(imported.map(s => s.layout), ['cover', 'kpi', 'kpi', 'closing'])
  assert.deepEqual(imported.map(s => s.variant), [undefined, 'spotlight', 'frameless', 'recap'])
  assert.equal(imported[1].notes, slides[1].notes)
  for (const i of [1, 2]) {
    const fields = ({ title, text, value, delta }) => ({ title, text, value, delta })
    assert.deepEqual(imported[i].items.map(fields), slides[i].items.map(fields))
  }
  assert.deepEqual(imported[3].items, slides[3].items)
  assert.doesNotMatch(JSON.stringify(imported), /共 04 页|02 \/ 04/)
})

test('presenter edits to text in a page-number or colophon box survive import instead of being discarded', async () => {
  const entries = unzipSync(buildPptx(deck(upgradeWeakDeck(source).slides), theme, 'zh'))
  const replace = (n, old, text) => {
    const path = `ppt/slides/slide${n}.xml`, original = strFromU8(entries[path])
    assert.ok(original.includes(old))
    entries[path] = strToU8(original.replace(old, text))
  }
  replace(1, '共 04 页', '仅供内部讨论')
  replace(2, '02 / 04', '口径变更见附录')
  const { slides } = await extractPptxSlides({ bytes: zipSync(entries) })
  assert.match(JSON.stringify(slides[0]), /仅供内部讨论/)
  assert.match(JSON.stringify(slides[1]), /口径变更见附录/)
  assert.match(JSON.stringify(slides[1]), /5 天/)
})

test('a title-only workbench draft supplies prompts, not fictional results', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ppt-draft-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const wb = new PptWorkbench({ catalogPath: join(dir, 'projects.jsonl') })
  for (const [lang, title, prompt] of [['zh', '小组汇报', '希望听众记住什么'], ['en', 'Team meeting', 'What should the audience remember']]) {
    const { project } = await wb.action({ operation: 'create', title, lang })
    assert.equal(project.slides[0].title, title)
    assert.ok(JSON.stringify(project.slides).includes(prompt))
    assert.doesNotMatch(JSON.stringify(project.slides), /98.5%|118%|2.4x/)
  }
})
