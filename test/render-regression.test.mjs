import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { unzipSync, strFromU8 } from 'fflate'
import { buildDeck, computeGaugeModel, normalizeSlideItems } from '../skills/dsh-ppt/scripts/deck-core.mjs'
import { buildZip } from '../skills/dsh-ppt/scripts/deck-utils.mjs'
import { computePaceBudget, renderDelivery, renderHandoutMarkdown, renderOnePagerHtml, renderSubtitlesSrt, renderSubtitlesVtt } from '../skills/dsh-ppt/scripts/deck-delivery.mjs'
import { renderDeckMemoMarkdown, renderDeckReportDocx, renderDeckWorkbookXlsx, renderQaPrepMarkdown } from '../skills/dsh-ppt/scripts/deck-export.mjs'
import { extractOfficeSource } from '../skills/dsh-ppt/scripts/deck-office.mjs'
import { renderDeck, readRenderReceipt, RENDERER_VERSION } from '../skills/dsh-ppt/scripts/deck-render.mjs'

test('handout, memo, Word and presenter cues retain all bullet text, names and measures', () => {
  const bullets = ['First complete point', 'Second complete point', 'Third complete point']
  const nested = ['Unique inner point', 'Separate detail']
  const deck = { title: 'Summary', language: 'en', slides: [
    { layout: 'bullets', title: 'Intro', bullets },
    { layout: 'cards', title: 'Metrics', items: [{ tag: 'P95', title: 'Queue delay', value: 123, unit: 'ms', text: 'Steady state', bullets: nested }] },
  ] }
  const handout = renderHandoutMarkdown(deck)
  assert.match(handout, /P95 · Queue delay/)
  assert.match(handout, /P95 — Queue delay — 123ms — Steady state/)
  assert.match(renderDelivery(deck).script, /P95 — Queue delay — 123ms — Steady state/)
  const memo = renderDeckMemoMarkdown(deck)
  const doc = strFromU8(unzipSync(renderDeckReportDocx(deck))['word/document.xml'])
  for (const bullet of [...bullets, ...nested]) {
    for (const output of [memo, doc]) assert.equal(output.split(bullet).length - 1, 1, bullet)
    assert.ok(handout.includes(bullet))
  }
  assert.match(doc, /123ms/)
})

function gaugeDeck() {
  const items = normalizeSlideItems([
    { title: 'A', actual: 0, target: 46, max: 51, unit: 'kg' },
    { title: 'B', actual: 19, value: 8, target: 13, unit: 'm' },
    { title: 'C', after: 4, before: 5, unit: 'min' },
  ], 'gauge')
  return { language: 'en', slides: [{ layout: 'gauge', title: 'Progress', items }] }
}

test('gauge exports and speaker cues match chart actuals, targets and units', () => {
  const deck = gaugeDeck()
  const model = computeGaugeModel(deck.slides[0], true)
  assert.deepEqual(model.map(m => [m.actual, m.target]), [[0, 46], [19, 13], [4, 5]])
  const doc = strFromU8(unzipSync(renderDeckReportDocx(deck))['word/document.xml'])
  const cues = renderDelivery(deck).script.match(/"slideCues":\["([^"]*)"/)[1]
  const metrics = renderHandoutMarkdown(deck).split('### Speaker Script')[0]
  for (const output of [doc, renderDeckMemoMarkdown(deck), metrics, renderOnePagerHtml(deck), cues, renderSubtitlesSrt(deck)]) {
    for (const { actual, target, unit } of model) {
      assert.ok(output.includes(actual + unit), 'missing actual ' + actual + unit)
      assert.ok(output.includes('Target ' + target + unit), 'missing target ' + target + unit)
    }
    assert.doesNotMatch(output, /\b8m\b/)
  }
  assert.match(renderDeckMemoMarkdown(deck, 'zh'), /目标 46kg/)
})

test('Excel gauge cells keep actual, target and maximum numeric and distinct', () => {
  const xml = strFromU8(unzipSync(renderDeckWorkbookXlsx(gaugeDeck()))['xl/worksheets/sheet2.xml'])
  for (const [cell, v] of Object.entries({ B2: 0, C2: 46, D2: 51, B3: 19, C3: 13, B4: 4, C4: 5 })) {
    assert.ok(xml.includes(`<c r="${cell}" t="n"><v>${v}</v></c>`), cell)
  }
})

test('one-pager statement pillar presents a standalone takeaway exactly once', () => {
  const html = renderOnePagerHtml({ slides: [{ layout: 'statement', title: 'Cost', takeaway: 'Reduce latency' }] })
  const pillar = html.match(/<section class="op-pillars">([\s\S]+?)<\/section>/)[1]
  assert.match(pillar, /class="op-takeaway"/)
  assert.equal(pillar.split('Reduce latency').length - 1, 1)
})

test('caption and pace retain ordinary bracketed prose before an exact evidence marker', () => {
  const notes = 'Point.\n[Evidence-based practice] hello.\nDone.\n[Evidence Provenance]\nPrivate reference'
  const deck = { language: 'en', slides: [{ title: 'Study', notes }] }
  assert.equal(computePaceBudget(deck).slides[0].latinWords, 6)
  for (const text of [renderSubtitlesSrt(deck), renderSubtitlesVtt(deck)]) {
    assert.match(text, /\[Evidence-based practice\] hello\./)
    assert.match(text, /Done\./)
    assert.doesNotMatch(text, /Private reference/)
  }
})

test('QA prep preserves zero KPIs and does not infer verification from missing evidence', () => {
  const deck = { title: 'Tests', language: 'en', slides: [{ layout: 'kpi', items: [{ title: 'Timeouts', value: 0 }] }] }
  const qa = renderQaPrepMarkdown(deck)
  assert.match(qa, /Timeouts = 0/)
  assert.match(qa, /No evidence is indexed/)
  deck.evidence = [{ id: 'E1', claim: 'To check', source: 'Draft report' }]
  assert.match(renderQaPrepMarkdown(deck), /Status: unverified/)
  assert.match(strFromU8(unzipSync(renderDeckReportDocx(deck))['word/document.xml']), />unverified</)
})

test('Excel export preserves leading zeros and high-precision identifiers, keeping measures numeric', () => {
  const deck = { slides: [{ layout: 'table', rows: [['Code', 'ID', 'Number'], ['00102', '123456789123456789', '2.75']] }] }
  const workbook = unzipSync(renderDeckWorkbookXlsx(deck))
  assert.match(strFromU8(workbook['xl/styles.xml']), /<cellStyle name="Normal" xfId="0" builtinId="0"/)
  const xml = strFromU8(workbook['xl/worksheets/sheet2.xml'])
  assert.match(xml, /<t>00102<\/t>/)
  assert.match(xml, /<t>123456789123456789<\/t>/)
  assert.match(xml, /t="n"><v>2\.75<\/v>/)
})

function workbook(state = 'visible') {
  return buildZip([
    { name: 'xl/workbook.xml', data: '<workbook><workbookPr date1904="true"/><sheets><sheet name="Records" r:id="rId1" state="' + state + '"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/sharedStrings.xml', data: '<sst><si/><si><t>Customer</t></si><si><t>Date</t></si><si><t>Chen</t></si></sst>' },
    { name: 'xl/styles.xml', data: '<styleSheet><cellXfs count="1"><xf numFmtId="14"/></cellXfs></styleSheet>' },
    { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData>' +
      '<row><c t="s"><v>1</v></c><c t="s"><v>2</v></c><c r="Z1" s="0"/></row>' +
      '<row><c t="s"><v>3</v></c><c s="0"><v>0</v></c></row>' +
      '<row><c t="s"><v>3</v></c><c s="0"><v>44561</v></c></row></sheetData></worksheet>' },
  ])
}

test('Excel ingestion honors 1904 dates, empty string slots and formatting-only trailing cells', async () => {
  const deck = await extractOfficeSource({ bytes: workbook(), fileName: 'dates.xlsx', lang: 'en' })
  assert.deepEqual(deck._sheets[0].rows, [['Customer', 'Date'], ['Chen', '1904-01-01'], ['Chen', '2026-01-01']])
})

test('Excel ingestion does not fall back to hidden worksheets', async () => {
  for (const state of ['hidden', 'veryHidden']) {
    await assert.rejects(extractOfficeSource({ bytes: workbook(state), fileName: 'hidden.xlsx' }), /No valid worksheets/)
  }
})

test('captions retain late sentences, decimals and Unicode, without overlapping the next slide', () => {
  const deck = { language: 'en', slides: [
    { title: 'A', notes: 'Version 3.14. Two. Three. Four. Five. Six. Seven. Eight.' },
    { title: 'B', notes: 'a'.repeat(67) + '🚀finish' },
  ] }
  const pace = { slides: [{ seconds: 6 }, { seconds: 7 }] }
  for (const output of [renderSubtitlesSrt(deck, undefined, { pace }), renderSubtitlesVtt(deck, undefined, { pace })]) {
    assert.match(output, /Version 3\.14\./)
    assert.match(output, /Eight\./)
    assert.match(output, /🚀/)
    assert.equal(output.isWellFormed(), true)
    let previous = 0
    for (const [, from, to] of output.matchAll(/00:00:(\d\d[.,]\d{3}) --> 00:00:(\d\d[.,]\d{3})/g)) {
      assert.equal(Number(from.replace(',', '.')), previous)
      previous = Number(to.replace(',', '.'))
      assert.ok(previous > Number(from.replace(',', '.')))
    }
    assert.equal(previous, 13)
  }
})

test('automatically appended evidence and condensed backups are not spoken or timed', () => {
  const deck = { slides: [
    { title: 'Fallback', notes: '[Evidence Provenance]\n' + 'reference '.repeat(500) },
    { title: 'Speech', notes: 'A spoken sentence.\n[压缩归档 · 测试]\n' + '参考'.repeat(500) },
  ] }
  const pace = computePaceBudget(deck)
  assert.equal(pace.slides[0].source, 'copy')
  assert.equal(pace.slides[1].cjkChars, 0)
  assert.doesNotMatch(renderSubtitlesSrt(deck), /reference|参考/)
})

function renderFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-render-coverage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { pptxPath } = buildDeck({ title: 'Coverage', outputDir: dir, slides: [
    { layout: 'cover', title: 'First' }, { layout: 'closing', title: 'Second' },
  ] })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1cAAAAASUVORK5CYII=', 'base64')
  const options = { pptxPath, outputDir: join(dir, 'render') }
  const run = (paths = ['a.png', 'b.png'], bytes = png) => renderDeck(options, async () => ({
    ENGINE_VERSION: RENDERER_VERSION,
    createConverter: async () => ({
      backend: 'native', dispose: async () => {},
      async renderImages({ inputPath, outputDir }) {
        mkdirSync(outputDir)
        const images = paths.map((name, i) => {
          const path = join(outputDir, name)
          writeFileSync(path, bytes)
          return { page: i + 1, path, width: 1, height: 1 }
        })
        return { sourceSha256: createHash('sha256').update(readFileSync(inputPath)).digest('hex'), pageCount: images.length, images }
      },
    }),
  }))
  return { options, run, png }
}

test('incomplete page counts, repeated files and truncated PNGs never publish a successful render', async t => {
  const { options, run, png } = renderFixture(t)
  await assert.rejects(run(['only.png']), /页数/)
  await assert.rejects(run(['same.png', 'same.png']), /同一图片路径/)
  await assert.rejects(run(undefined, png.subarray(0, 24)), /PNG/)
  assert.equal(existsSync(options.outputDir), false)
})

test('receipts are checked against source pages, image dimensions and unique files', async t => {
  const { options, run } = renderFixture(t)
  const { receiptPath, pngPaths } = await run()
  const original = JSON.parse(readFileSync(receiptPath))
  function check(patch) {
    const receipt = structuredClone(original)
    patch(receipt)
    writeFileSync(receiptPath, JSON.stringify(receipt))
    return readRenderReceipt(options.pptxPath, receiptPath)
  }
  assert.equal(check(r => { r.pngs[0].width++ }).ok, false)
  assert.equal(check(r => { r.slideCount = 1; r.pngs.pop() }).ok, false)
  assert.equal(check(r => { r.pngs[1].file = r.pngs[0].file }).ok, false)
  assert.deepEqual(check(r => r.pngs.reverse()).pngPaths, pngPaths)
})

// Exercise the actual offline runtime and the script it writes into the
// presenter popup. Both message transports are available in the fixture.
function offlineDeck(extra = {}) {
  const slides = Array.from({ length: 20 }, (_, i) => ({ title: 'Reference 19, slide ' + (i + 1), layout: 'bullets' }))
  const { script } = renderDelivery({ title: 'Offline', language: 'en', slides })
  function element() {
    const listeners = {}
    return {
      dataset: {}, style: { setProperty() {} }, hidden: true, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener(key, handler) { (listeners[key] ??= []).push(handler) },
      fire(key, event = {}) { for (const handler of listeners[key] ?? []) handler({ preventDefault() {}, ...event }) },
      querySelectorAll: () => [], querySelector: () => null, getContext: () => null,
      showModal() { this.open = true }, close() { this.open = false }, setAttribute() {},
    }
  }
  function surface() {
    const nodes = new Map()
    const get = id => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id) }
    const document = { ...element(), getElementById: get, body: element(), documentElement: element() }
    const window = { ...element(), document }
    return { get, window, document, setTimeout() {}, clearTimeout() {}, getComputedStyle: () => ({ getPropertyValue: () => '' }) }
  }
  const viewer = surface(), popup = surface(), messages = []
  const record = message => messages.push(message)
  class BroadcastChannel { postMessage(message) { record(message) } }
  let html = ''
  popup.window.opener = { postMessage: record }
  Object.assign(popup.document, { open() {}, write(v) { html = v }, close() {} })
  viewer.window.open = () => popup.window
  const pages = []
  runInNewContext(script, {
    ...viewer, ...extra, BroadcastChannel, go: n => pages.push(n), setOverview() {}, index: 0, total: slides.length,
  })
  return {
    pages, messages, viewer, popup,
    open() {
      viewer.window.__dshTogglePresenter()
      runInNewContext(html.match(/<script>([\s\S]+?)<\/script>/)[1], { ...popup, BroadcastChannel })
    },
  }
}

test('presenter sends one navigation command when opener and BroadcastChannel are both available', () => {
  const { open, popup, messages } = offlineDeck()
  open()
  popup.get('next').fire('click')
  assert.equal(messages.filter(m => m.kind === 'go' && m.delta === 1).length, 1)
})

test('offline search prioritizes exact slide numbers over incidental matches and ignores IME confirmation', () => {
  const { viewer, pages } = offlineDeck()
  const input = viewer.get('dsh-jump-input')
  for (const value of ['19', 'P19', 'P019']) {
    input.value = value
    input.fire('input')
    input.fire('keydown', { key: 'Enter', isComposing: true })
    input.fire('keydown', { key: 'Enter' })
  }
  assert.deepEqual(pages, [18, 18, 18])
})

test('Q&A counts elapsed time even when callbacks are delayed, with pause and reset', () => {
  let clock = 0, tick
  const { viewer } = offlineDeck({
    performance: { now: () => clock }, setInterval(fn) { tick = fn; return 1 }, clearInterval() { tick = null },
  })
  const toggle = viewer.get('dsh-qa-toggle'), readout = viewer.get('dsh-qa-readout')
  toggle.fire('click')
  clock = 62000
  tick()
  assert.equal(readout.textContent, '01:58')
  toggle.fire('click')
  clock += 100000
  toggle.fire('click')
  clock += 2000
  tick()
  assert.equal(readout.textContent, '01:56')
  viewer.get('dsh-qa-reset').fire('click')
  assert.equal(readout.textContent, '03:00')
  assert.equal(tick, null)
})

test('WebVTT captions encode literal angle brackets and arrow separators', () => {
  const deck = { slides: [{ title: 'Math', notes: 'x < y & y --> z' }] }
  assert.match(renderSubtitlesVtt(deck), /x &lt; y &amp; y --&gt; z/)
})

test('presenter retries initialization after a slow document and retires the closed window', () => {
  let fallback
  const { viewer, popup, open, pages } = offlineDeck({ setTimeout(fn, ms) { if (ms === 120) fallback = fn } })
  const sent = []
  popup.window.postMessage = message => sent.push(message)
  popup.window.close = () => { popup.window.closed = true }
  open()
  fallback()
  assert.equal(sent[0].__dshPpt, 'init')
  sent.length = 0 // The listener was not yet installed.
  const emit = data => viewer.window.fire('message', { source: popup.window, data })
  emit({ __dshPpt: 'ready' })
  assert.deepEqual(sent.map(m => m.__dshPpt), ['init', 'state'])
  viewer.window.__dshTogglePresenter()
  assert.equal(popup.window.closed, true)
  emit({ __dshPpt: 'cmd', kind: 'go', delta: 1 })
  assert.deepEqual(pages, [])
})

test('math runs use the native serif fallback without changing the theme of ordinary text', async () => {
  const { ooxmlRichParagraph } = await import('../skills/dsh-ppt/scripts/deck-chrome.mjs')
  const xml = ooxmlRichParagraph([{ text: 'Hello' }, { math: true, text: 'x²' }], { font: 'Custom Font' })
  assert.match(xml, /<a:latin typeface="Custom Font"/)
  assert.ok(xml.includes('<a:latin typeface="' + (['darwin','win32'].includes(process.platform) ? 'Georgia' : 'Liberation Serif') + '"'))
})
