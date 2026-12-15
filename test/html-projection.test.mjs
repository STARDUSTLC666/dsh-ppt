import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { normalizeSlides, renderHtml } from '../skills/dsh-ppt/scripts/deck-core.mjs'

const html = renderHtml({
  title: 'Projection',
  slides: normalizeSlides([
    { layout: 'agenda', title: '议程', bullets: ['立项', '验收'] },
    { layout: 'gantt', title: '日程', columns: ['周一', '周二'], items: [{ title: '设计', start: 0, span: 1 }, { title: '交付', start: 1, span: 1 }] },
    { layout: 'table', title: '结果', rows: [['项目', '状态'], ['投影', '完成']] },
  ]),
}, 'data', 'zh')

// Run the same fitting code that is shipped in the offline HTML.
function projection(embedded = false) {
  const source = html.slice(html.indexOf('  function fitStage()'), html.indexOf('  const resetStepReveal'))
  const classes = new Set(), handlers = {}
  let scale
  const document = {
    body: { classList: {
      remove: key => classes.delete(key),
      contains: key => classes.has(key),
      toggle: (key, on) => on ? classes.add(key) : classes.delete(key),
    } },
    documentElement: { style: { setProperty(key, value) { if (key === '--stage-scale') scale = Number(value) } } },
  }
  const window = { addEventListener: (name, fn) => { handlers[name] = fn } }
  const fit = runInNewContext(source + '\nfitStage', { isEmbedded: embedded, document, window })
  return { classes, handlers, resize(width, height) {
    window.innerWidth = width
    window.innerHeight = height
    fit()
    return classes.has('is-scaled-stage') ? scale : null
  } }
}

test('large 16:10, 16:9 and ultrawide displays scale the full slide within both bounds', () => {
  const p = projection()
  for (const [width, height] of [[2560, 1600], [1920, 1080], [3440, 1440], [1440, 960]]) {
    const scale = p.resize(width, height)
    assert.equal(scale, Math.min(width / 1280, height / 720))
    assert.ok(1280 * scale <= width && 720 * scale <= height)
  }
  assert.equal(p.resize(1366, 768), null)
  assert.equal(p.resize(960, 540), 0.75)
  assert.equal(projection(true).resize(1280, 768), 1)
  assert.equal(projection(true).resize(200, 120), 200 / 1280)
})

test('print and overview exit scale mode, then restore the current display size', () => {
  const p = projection()
  assert.equal(p.resize(2560, 1600), 2)
  p.handlers.beforeprint()
  assert.ok(!p.classes.has('is-scaled-stage'))
  p.handlers.afterprint()
  assert.ok(p.classes.has('is-scaled-stage'))
  p.classes.add('overview')
  assert.equal(p.resize(1920, 1080), null)
  p.classes.delete('overview')
  assert.equal(p.resize(1920, 1080), 1.5)
})
