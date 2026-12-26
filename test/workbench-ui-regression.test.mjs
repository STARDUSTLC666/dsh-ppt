import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  .replace('__internals: { draftFor,', '__internals: { Workbench, draftFor,')
const settle = () => new Promise(resolve => setImmediate(resolve))
const find = (node, test) => {
  if (!node || !node.props) return
  if (test(node)) return node
  for (const child of node.children) {
    const result = find(child, test)
    if (result) return result
  }
}
const named = (tree, name) => find(tree, n => n.type?.name === name)
const button = (tree, label) => find(tree, n => n.children.includes(label) && n.props.onClick)
const title = tree => find(tree, n => n.props.id === 'fixture-title')
const file = { name: 'edited.pptx', size: 120 }

// Exercise the shipped component with a small hook renderer. Delayed responses
// purposely ignore aborts, as a browser may already have parsed the response.
async function fixture(t, { open = true } = {}) {
  const calls = [], pending = new Map(), readers = [], listeners = new Map(), slots = [], effects = []
  const events = {
    addEventListener(name, fn) { listeners.set(name, fn) },
    removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name) },
  }
  const document = { ...events, baseURI: 'https://local.test/dsh/', body: {} }
  const rows = [
    { id: 'deck', title: 'A', revision: 2, deckId: 'a', jsonSha256: 'first-version' },
    { id: 'second', title: 'B', revision: 0, deckId: 'b', jsonSha256: 'second-version' },
  ]
  const project = {
    ...rows[0], slides: [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two' }],
    html: '<html><head></head><body></body></html>', revision: 2, render: {}, quality: { errorCount: 0, warningCount: 0 },
  }
  let cursor, plugin
  const messages = [], frame = { postMessage: m => messages.push(m) }
  const react = {
    Fragment: 'fragment', useId: () => 'fixture',
    createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat(Infinity) } },
    cloneElement(node) { return node },
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
      return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }]
    },
    useRef(initial) { return slots[cursor++] ??= { current: initial } },
    useMemo: fn => fn(),
    useEffect(fn, deps) {
      const i = cursor++
      if (!slots[i] || !deps || deps.some((v, n) => !Object.is(slots[i].deps?.[n], v))) {
        effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() } })
      }
    },
  }
  react.useLayoutEffect = react.useEffect
  class FileReader {
    constructor() { readers.push(this) }
    readAsDataURL() { this.readyState = 1 }
    finish(value = 'data:;base64,AA==') { this.readyState = 2; this.result = value; this.onload?.() }
    abort() { this.aborted = true; this.onabort?.() }
  }
  runInNewContext(source, {
    window: { ...events, document, __ModuleLoader__: { load({ factory }) { plugin = factory(() => react) } } },
    document, AbortController, URL, FileReader, crypto: { randomUUID: () => 'fixture-nonce' },
    async fetch(_, init) {
      const body = JSON.parse(init.body), op = body.operation
      calls.push({ ...body, signal: init.signal })
      const wait = pending.get(op)
      pending.delete(op)
      const data = wait ? await wait : op === 'list' ? { projects: rows }
        : op === 'inspect-project-files' ? { files: ['new-file.pptx'] }
          : op === 'page' ? { data: 'new raster' } : { project }
      return { ok: !data.status, status: data.status ?? 200, json: async () => data }
    },
  })
  function render() {
    cursor = 0
    const tree = plugin.__internals.Workbench()
    const preview = find(tree, n => n.type === 'iframe')
    if (preview) preview.props.ref.current = { contentWindow: frame }
    for (const fn of effects.splice(0)) fn()
    return tree
  }
  const unmount = () => { for (const slot of slots.splice(0)) slot?.cleanup?.() }
  t.after(unmount)
  function mountStyle() {
    const node = named(render(), 'StyleStudioPanel')
    const offset = cursor
    const notices = []
    return { notices, render() {
      cursor = offset
      const tree = node.type({ ...node.props, onMessage: v => notices.push(v), onError: e => { if (e) notices.push(e) } })
      for (const fn of effects.splice(0)) fn()
      return tree
    } }
  }
  const row = index => named(render(), 'ProjectLibrary').props.renderItem(rows[index])
  render()
  await settle()
  if (open) await row(0).props.onClick()
  return { render, row, project, calls, readers, unmount, messages, mountStyle,
    count: name => calls.filter(c => c.operation === name).length,
    hold(name) { const d = Promise.withResolvers(); pending.set(name, d.promise); return d },
    focus() { listeners.get('focus')() },
    key(event) { listeners.get('keydown')({ target: document.body, preventDefault() {}, ...event }) },
    message(data) { listeners.get('message')({ source: frame, data: { ...data, nonce: 'fixture-nonce' } }) },
  }
}

test('discarding edits while moving to another slide clears its dirty state', async t => {
  const f = await fixture(t)
  title(f.render()).props.onChange({ target: { value: 'unsaved' } })
  named(f.render(), 'PptPages').props.onChoose(f.project.slides[1])
  button(f.render(), '放弃修改并继续').props.onClick()
  const tree = f.render()
  assert.equal(title(tree).props.value, 'Two')
  assert.equal(named(tree, 'PptPages').props.dirty, false)
  assert.equal(f.count('edit'), 0)
})

test('duplicate clicks in one render issue one revision-checked save', async t => {
  const f = await fixture(t)
  title(f.render()).props.onChange({ target: { value: 'edit' } })
  const save = button(f.render(), '保存此页').props.onClick
  await Promise.all([save(), save()])
  assert.equal(f.count('edit'), 1)
  assert.equal(f.calls.at(-1).patch.title, 'edit')
})

test('save failure offers recovery without dropping the local text', async t => {
  const f = await fixture(t)
  title(f.render()).props.onChange({ target: { value: 'local text' } })
  const pending = f.hold('edit')
  const saving = button(f.render(), '保存此页').props.onClick()
  pending.resolve({ status: 500, message: 'offline' })
  await saving
  const tree = f.render()
  const recovery = button(tree, '重试') || button(tree, '载入最新版本，保留我的输入')
  await recovery.props.onClick()
  assert.equal(title(f.render()).props.value, 'local text')
  assert.equal(named(f.render(), 'PptPages').props.dirty, true)
  assert.equal(f.count('edit'), 1)
})

test('Ctrl+Shift+S requests a copy and never overwrites the original', async t => {
  const f = await fixture(t)
  title(f.render()).props.onChange({ target: { value: 'copy' } })
  f.render()
  f.key({ key: 'S', ctrlKey: true, shiftKey: true })
  await settle()
  assert.equal(f.calls.at(-1).saveAs, true)
})

test('late preview for the previous page cannot replace the current raster', async t => {
  const f = await fixture(t)
  const first = f.hold('page')
  button(f.render(), '最终 PPTX 预览').props.onClick()
  named(f.render(), 'PptPages').props.onChoose(f.project.slides[1])
  f.render()
  await settle()
  first.resolve({ data: 'stale raster' })
  await settle()
  const image = find(f.render(), n => n.props.className === 'render-page')
  assert.equal(image.props.src, 'new raster')
  assert.equal(f.count('page'), 2)
})

test('the Office import owns the busy state from file selection and aborts on unmount', async t => {
  const f = await fixture(t)
  const input = find(f.render().props.actions, n => n.props.accept?.startsWith('.pptx'))
  const task = input.props.onChange({ target: { files: [file] } })
  assert.equal(title(f.render()).props.disabled, true)
  f.unmount()
  f.readers[0].finish()
  await task
  await settle()
  assert.equal(f.readers[0].aborted, true)
  assert.equal(f.count('import-pptx'), 0)
})

test('Office reader failure unlocks the editor, then a retry imports the chosen file once', async t => {
  const f = await fixture(t)
  const style = f.mountStyle()
  const sync = () => find(style.render(), n => n.props.id === 'fixture-sync-pptx').props.onChange({ target: { files: [file] } })
  sync()
  assert.equal(title(f.render()).props.disabled, true)
  f.readers[0].onerror()
  await settle()
  assert.equal(title(f.render()).props.disabled, false)
  assert.equal(f.count('import-pptx'), 0)
  sync()
  f.readers[1].finish()
  await settle()
  const imported = f.calls.filter(c => c.operation === 'import-pptx')
  assert.equal(imported.length, 1)
  assert.equal(imported[0].expectedRevision, 2)
  assert.equal(imported[0].data, 'data:;base64,AA==')
})

test('file inspection is bound to the selected project and stale replies cannot rename the listed files', async t => {
  const f = await fixture(t, { open: false })
  const pending = f.hold('inspect-project-files')
  button(f.row(0).props.actions, '移除').props.onClick()
  const first = f.calls.at(-1)
  const dialog = f.render()
  assert.ok(button(dialog, '移入系统回收站').props.disabled)
  button(dialog, '取消').props.onClick()
  await button(f.row(1).props.actions, '移除').props.onClick()
  pending.resolve({ files: ['stale.pptx'] })
  await settle()
  const tree = f.render()
  assert.equal(first.signal.aborted, true)
  assert.ok(find(tree, n => n.children.includes('new-file.pptx')))
  assert.equal(find(tree, n => n.children.includes('stale.pptx')), undefined)
  assert.equal(button(tree, '移入系统回收站').props.disabled, false)
})

test('failed file inspection disables trash and offers a retry without mutating the catalog', async t => {
  const f = await fixture(t, { open: false })
  const pending = f.hold('inspect-project-files')
  const checking = button(f.row(0).props.actions, '移除').props.onClick()
  pending.resolve({ status: 500, message: 'not ready' })
  await checking
  await settle()
  const tree = f.render()
  assert.equal(button(tree, '移入系统回收站').props.disabled, true)
  await button(tree, '重试').props.onClick()
  assert.equal(button(f.render(), '移入系统回收站').props.disabled, false)
  assert.equal(f.count('inspect-project-files'), 2)
  assert.equal(f.count('trash-project'), 0)
})

test('two field edits batched in a single render keep both values', async t => {
  const f = await fixture(t)
  const tree = f.render()
  title(tree).props.onChange({ target: { value: 'new title' } })
  find(tree, n => n.props.id === 'fixture-notes').props.onChange({ target: { value: 'new notes' } })
  await button(f.render(), '保存此页').props.onClick()
  assert.deepEqual(f.calls.at(-1).patch, { title: 'new title', notes: 'new notes' })
})

test('inline save conflict preserves typed text in the inspector and restores the saved preview', async t => {
  const f = await fixture(t)
  f.render()
  const pending = f.hold('edit')
  f.message({ type: 'dsh-ppt-inline-edit', field: 'title', value: 'inline changes', sourcePage: 1 })
  pending.resolve({ status: 409, message: 'changed' })
  await settle()
  const tree = f.render()
  assert.equal(title(tree).props.value, 'inline changes')
  assert.equal(named(tree, 'PptPages').props.dirty, true)
  assert.ok(f.messages.some(m => m.type === 'dsh-ppt-inline-revert'))
  assert.ok(button(tree, '载入最新版本，保留我的输入'))
})

test('a delayed blur cannot apply the previous slide title to the newly selected slide', async t => {
  const f = await fixture(t)
  named(f.render(), 'PptPages').props.onChoose(f.project.slides[1])
  f.render()
  f.message({ type: 'dsh-ppt-inline-edit', field: 'title', value: 'old slide text', sourcePage: 1 })
  await settle()
  assert.equal(f.count('edit'), 0)
  const tree = f.render()
  assert.equal(title(tree).props.value, 'Two')
  assert.ok(find(tree, n => n.children.some(c => typeof c === 'string' && c.endsWith('old slide text'))))
})

test('replacing a brand logo ignores stale reads and disposing the panel cancels the last read', async t => {
  const f = await fixture(t)
  const style = f.mountStyle()
  const upload = () => find(style.render(), n => n.props.id === 'fixture-brand-logo').props.onChange({
    target: { files: [{ type: 'image/png', size: 64 }] },
  })
  upload()
  upload()
  f.readers[1].finish('fresh')
  f.readers[0].finish('stale')
  assert.equal(style.notices.length, 1)
  assert.ok(find(style.render(), n => n.type === 'img' && n.props.src === 'fresh'))
  upload()
  f.unmount()
  f.readers[2].finish('late')
  assert.equal(f.readers[2].aborted, true)
  assert.equal(style.notices.length, 1)
})

test('closing the style panel aborts reference extraction and suppresses its late message', async t => {
  const f = await fixture(t)
  const style = f.mountStyle()
  const extract = f.hold('absorb-upload')
  find(style.render(), n => n.props.id === 'fixture-absorb-pptx').props.onChange({ target: { files: [file] } })
  f.readers[0].finish()
  assert.equal(f.count('absorb-upload'), 1)
  f.unmount()
  extract.resolve({ absorbed: {} })
  await settle()
  assert.equal(f.calls.at(-1).signal?.aborted, true)
  assert.deepEqual(style.notices, [])
})

test('trash sends the version inspected and a conflict requires a new confirmation', async t => {
  const f = await fixture(t, { open: false })
  await button(f.row(0).props.actions, '移除').props.onClick()
  const inspected = f.calls.at(-1)
  const reply = f.hold('trash-project')
  const moving = button(f.render(), '移入系统回收站').props.onClick()
  const request = f.calls.at(-1)
  reply.resolve({ status: 409, message: 'changed since confirmation' })
  await moving
  await settle()
  for (const body of [inspected, request]) {
    assert.equal(body.id, 'deck')
    assert.equal(body.expectedDeckId, 'a')
    assert.equal(body.expectedRevision, 2)
    assert.equal(body.expectedJsonSha256, 'first-version')
  }
  assert.equal(button(f.render(), '移入系统回收站'), undefined)
  assert.equal(f.count('list'), 2)
  assert.equal(f.count('remove-project'), 0)
})

test('a late list refresh cannot switch a batch confirmation to the new project at the same path', async t => {
  const f = await fixture(t, { open: false })
  button(f.render(), '批量整理').props.onClick()
  button(f.render(), '全选 (2)').props.onClick()
  const late = f.hold('list')
  f.focus()
  button(f.render(), '批量移入回收站').props.onClick()
  f.render()
  late.resolve({ projects: [
    { id: 'deck', title: 'Replacement', revision: 2, deckId: 'c', jsonSha256: 'replacement' },
    { id: 'second', title: 'Updated', revision: 1, deckId: 'b', jsonSha256: 'third-version' },
  ] })
  await settle()
  const reply = f.hold('trash-projects')
  const moving = button(f.render(), '确认批量移入回收站').props.onClick()
  const request = f.calls.at(-1)
  reply.resolve({ status: 409, message: 'review again' })
  await moving
  await settle()
  assert.deepEqual(request.ids, ['deck', 'second'])
  assert.deepEqual(request.expectedProjects, [
    { id: 'deck', expectedDeckId: 'a', expectedRevision: 2, expectedJsonSha256: 'first-version' },
    { id: 'second', expectedDeckId: 'b', expectedRevision: 0, expectedJsonSha256: 'second-version' },
  ])
  assert.equal(button(f.render(), '确认批量移入回收站'), undefined)
  assert.equal(f.count('trash-projects'), 1)
})

test('save targets the opened bytes and conflict recovery cannot merge into an unrelated deck', async t => {
  const f = await fixture(t)
  title(f.render()).props.onChange({ target: { value: 'local changes' } })
  const fail = f.hold('edit')
  const save = button(f.render(), '保存此页').props.onClick()
  fail.resolve({ status: 409, message: 'changed' })
  await save
  assert.equal(f.calls.at(-1).expectedJsonSha256, 'first-version')
  const next = f.hold('open')
  const recover = button(f.render(), '载入最新版本，保留我的输入').props.onClick()
  next.resolve({ project: { ...f.project, deckId: 'unrelated' } })
  await recover
  assert.equal(title(f.render()).props.value, 'local changes')
  assert.ok(find(f.render(), n => n.children.some(c => typeof c === 'string' && c.includes('另一份工程'))))
})
