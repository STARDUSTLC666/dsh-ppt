import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { PptWorkbench, PPT_DOWNLOAD_ROUTE, PPT_WORKBENCH_ROUTE } from '../lib/workbench.js'
import * as engine from '../skills/dsh-ppt/scripts/deck-advanced.mjs'
import { writeWorkspaceJson } from '../skills/dsh-ppt/scripts/deck-store.mjs'
import { movePathsToTrash } from '../lib/trash.js'

async function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ppt-integrity-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const targets = []
  const wb = new PptWorkbench({
    catalogPath: join(dir, 'projects.jsonl'),
    trashPath: async path => { targets.push(path); rmSync(path); return { moved: true } },
    ...options,
  })
  async function create(title = '季度报告') {
    const deck = await engine.buildDeckAsync({ title, outputDir: dir, handout: true,
      slides: [{ layout: 'cover', title, notes: 'First draft' }, { layout: 'closing', title: '总结' }] })
    await wb.remember(deck, {})
    const [entry] = (await wb.action({ operation: 'list' })).projects
    return { ...deck, id: entry.id, lock: entry.path + '.dsh-ppt-lock' }
  }
  const deck = await create()
  const trash = (args = {}) => wb.action({ operation: 'trash-project', confirmed: true, id: deck.id, ...args })
  return { dir, wb, targets, create, deck, trash }
}

test('both handout download routes use current notes after edits and undo without overwriting an older file', async t => {
  const { wb, deck } = await fixture(t)
  const old = readFileSync(deck.handoutPath)
  const { id } = deck
  await wb.action({ operation: 'edit', id, expectedRevision: 0, slide: deck.slides[0].id, patch: { notes: 'Final revised notes' } })
  const post = await wb.action({ operation: 'download', id, kind: 'handout' })
  const get = await wb.fetchDownload(new Request('http://dsh.local' + PPT_DOWNLOAD_ROUTE + '?kind=handout&id=' + id + '&revision=1'))
  const text = await get.text()
  assert.match(text, /Final revised notes/)
  assert.equal(Buffer.from(post.data, 'base64').toString('utf8'), text)
  await wb.action({ operation: 'undo', id, expectedRevision: 1 })
  const restored = await wb.action({ operation: 'download', id, kind: 'handout' })
  assert.match(Buffer.from(restored.data, 'base64').toString('utf8'), /First draft/)
  assert.deepEqual(readFileSync(deck.handoutPath), old)
})

test('a cached render cannot prevent reopening the project after losing its PPTX', async t => {
  const { wb, deck, dir } = await fixture(t, { loadEngine: async () => ({ ...engine, renderDeck: async () => {
    const page = join(dir, '1.png')
    writeFileSync(page, 'page')
    return { ok: true, pngPaths: [page], sourceSha256: createHash('sha256').update(readFileSync(deck.pptxPath)).digest('hex') }
  } }) })
  const { id } = deck
  assert.ok((await wb.action({ operation: 'render', id, expectedRevision: 0 })).project.render)
  rmSync(deck.pptxPath)
  const reopened = await wb.action({ operation: 'open', id })
  assert.equal(reopened.project.render, null)
  assert.equal(reopened.project.slides.length, 2)
  const copy = await wb.action({ operation: 'append', id, expectedRevision: 0, saveAs: true })
  assert.notEqual(copy.project.id, id)
  assert.equal(copy.project.slides.length, 3)
})

test('stale deletion revision returns 409 without touching any artifact', async t => {
  const { wb, deck, targets } = await fixture(t)
  const reply = await wb.fetch(new Request('http://dsh.local' + PPT_WORKBENCH_ROUTE, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-dsh-ppt-action': '1' },
    body: JSON.stringify({ operation: 'trash-project', id: deck.id, confirmed: true, expectedRevision: 12 }),
  }))
  assert.equal(reply.status, 409)
  assert.deepEqual(targets, [])
})

test('a same-name replacement with the same revision cannot be edited or trashed as the old deck', async t => {
  const { wb, deck, trash, targets } = await fixture(t)
  const replacement = JSON.parse(readFileSync(deck.jsonPath, 'utf8'))
  replacement.deckId = randomUUID()
  writeFileSync(deck.jsonPath, JSON.stringify(replacement))
  const reopened = new PptWorkbench({ catalogPath: wb.catalogPath })
  await assert.rejects(reopened.action({ operation: 'append', id: deck.id, expectedRevision: 0 }), /修改/)
  await assert.rejects(trash(), /修改/)
  assert.deepEqual(targets, [])
})

test('batch trash preflights all outputs before moving a single file', async t => {
  const { wb, deck, create, targets } = await fixture(t)
  const other = await create('外部编辑')
  writeFileSync(other.pptxPath, 'User revision in Office')
  await assert.rejects(wb.action({ operation: 'trash-projects', ids: [deck.id, other.id], confirmed: true }), /修改/)
  assert.deepEqual(targets, [])
  assert.equal(readFileSync(other.pptxPath, 'utf8'), 'User revision in Office')
  assert.ok(!existsSync(deck.lock) && !existsSync(other.lock))
})

test('batch trash releases its own locks and leaves a concurrent engine lock intact', async t => {
  const { wb, deck, create, targets } = await fixture(t)
  const other = await create('另一个项目')
  writeFileSync(other.lock, 'active')
  await assert.rejects(wb.action({ operation: 'trash-projects', ids: [deck.id, other.id], confirmed: true }), /正在被另一次/)
  assert.deepEqual(targets, [])
  assert.equal(existsSync(deck.lock), false)
  assert.equal(readFileSync(other.lock, 'utf8'), 'active')
})

test('a second worker cannot trash the same deck while deletion is in flight', async t => {
  const entered = Promise.withResolvers(), resume = Promise.withResolvers()
  const { wb, deck, trash } = await fixture(t, { trashPath: async path => {
    entered.resolve()
    await resume.promise
    rmSync(path, { force: true })
  } })
  const second = new PptWorkbench({ catalogPath: wb.catalogPath, trashPath: async () => { throw Error('second worker reached files') } })
  const pending = trash()
  await entered.promise
  try {
    await assert.rejects(second.action({ operation: 'trash-project', id: deck.id, confirmed: true }), /正在被另一次/)
  } finally { resume.resolve(); await pending }
  assert.equal(existsSync(deck.lock), false)
})

test('a failed move without an exception preserves the JSON and catalog entry', async t => {
  const { wb, deck, trash } = await fixture(t, { trashPath: async () => ({ moved: false }) })
  await assert.rejects(trash(), /回收站/)
  assert.equal(existsSync(deck.jsonPath), true)
  assert.equal(existsSync(deck.lock), false)
  assert.equal((await wb.action({ operation: 'list' })).projects[0].id, deck.id)
})

test('a nearly full catalog never causes deletion before a tombstone can be recorded', async t => {
  const { wb, targets, trash } = await fixture(t)
  const current = readFileSync(wb.catalogPath)
  writeFileSync(wb.catalogPath, Buffer.concat([current, Buffer.alloc(8 * 1024 * 1024 - current.length - 1, 32)]))
  await assert.rejects(trash(), /索引/)
  assert.deepEqual(targets, [])
})

test('metadata serialization cannot replace a concurrently updated file', t => {
  const root = mkdtempSync(join(tmpdir(), 'ppt-meta-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'recipes.json')
  writeWorkspaceJson(file, { version: 1 })
  const item = { toJSON() { writeWorkspaceJson(file, { version: 2 }); return { version: 3 } } }
  assert.throws(() => writeWorkspaceJson(file, item), /修改/)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 2 })
  assert.deepEqual(readdirSync(root), [basename(file)])
})

test('a manually modified JSON with unchanged ID and revision cannot be silently trashed', async t => {
  const { deck, trash, targets } = await fixture(t)
  const manual = JSON.parse(readFileSync(deck.jsonPath, 'utf8'))
  manual.title = '外部手动修改'
  writeFileSync(deck.jsonPath, JSON.stringify(manual))
  await assert.rejects(trash(), /修改/)
  assert.deepEqual(targets, [])
})

test('POST download honors a supplied revision even if the filename is unchanged', async t => {
  const { wb, deck } = await fixture(t)
  const args = { operation: 'download', id: deck.id, kind: 'pptx' }
  await assert.rejects(wb.action({ ...args, expectedRevision: 2 }), /已被修改/)
  assert.equal((await wb.action({ ...args, expectedRevision: 0 })).ok, true)
})

test('an unrepresentable workspace document cannot overwrite the last good copy', t => {
  const root = mkdtempSync(join(tmpdir(), 'ppt-meta-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'recipes.json')
  writeWorkspaceJson(file, { recipes: {} })
  assert.throws(() => writeWorkspaceJson(file, undefined), /JSON/)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { recipes: {} })
})

if (process.platform === 'linux') {
  test('native trash failure does not move a changed file through the fallback', async t => {
    const root = mkdtempSync(join(tmpdir(), 'ppt-local-trash-'))
    const oldPath = process.env.PATH, oldData = process.env.XDG_DATA_HOME
    t.after(() => {
      process.env.PATH = oldPath
      if (oldData === undefined) delete process.env.XDG_DATA_HOME
      else process.env.XDG_DATA_HOME = oldData
      rmSync(root, { recursive: true, force: true })
    })
    process.env.PATH = root
    process.env.XDG_DATA_HOME = root
    const file = join(root, 'report.json')
    writeFileSync(file, 'old')
    writeFileSync(join(root, 'gio'), '#!/bin/sh\nprintf "new revision" > "$3"\nexit 1\n', { mode: 0o700 })
    await assert.rejects(movePathsToTrash([file]), /修改/)
    assert.equal(readFileSync(file, 'utf8'), 'new revision')
  })
}

test('batch list removal fails as a unit when only the first tombstone would fit', async t => {
  const { wb, create, deck } = await fixture(t)
  const second = await create('保留项目')
  const current = readFileSync(wb.catalogPath)
  const [a] = (await wb.action({ operation: 'list' })).projects
  const room = Buffer.byteLength(JSON.stringify({ id: a.id, path: a.path, removed: true })) + 5
  writeFileSync(wb.catalogPath, Buffer.concat([current, Buffer.alloc(8 * 1024 * 1024 - current.length - room, 32)]))
  await assert.rejects(wb.action({ operation: 'remove-projects', ids: [second.id, deck.id] }), /索引/)
  assert.equal((await wb.action({ operation: 'list' })).projects.length, 2)
})

const versionOf = ({ id, revision, deckId, jsonSha256 }) => ({
  id, expectedRevision: revision, expectedDeckId: deckId, expectedJsonSha256: jsonSha256,
})
const post = (wb, body) => wb.fetch(new Request('http://dsh.local' + PPT_WORKBENCH_ROUTE, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-dsh-ppt-action': '1' },
  body: JSON.stringify(body),
}))

test('changing a cataloged project during the confirmation cannot trash or hide the replacement', async t => {
  const { wb, deck, targets } = await fixture(t)
  const [row] = (await wb.action({ operation: 'list' })).projects
  const snapshot = versionOf(row)
  const inspect = { operation: 'inspect-project-files', ...snapshot }
  assert.equal((await post(wb, inspect)).status, 200)
  const replacement = JSON.parse(readFileSync(deck.jsonPath))
  replacement.title = '修订号相同但内容已更改'
  writeFileSync(deck.jsonPath, JSON.stringify(replacement))
  await wb.remember(deck, {})
  for (const operation of ['trash-project', 'remove-project', 'inspect-project-files']) {
    assert.equal((await post(wb, { operation, confirmed: true, ...snapshot })).status, 409)
  }
  assert.deepEqual(targets, [])
  const [fresh] = (await wb.action({ operation: 'list' })).projects
  assert.equal(fresh.revision, row.revision)
  assert.equal(fresh.deckId, row.deckId)
  assert.notEqual(fresh.jsonSha256, row.jsonSha256)
  assert.equal((await post(wb, { operation: 'trash-project', confirmed: true, ...versionOf(fresh) })).status, 200)
  assert.equal(targets.length, 3)
})

test('batch confirmations check every project before moving or hiding any file', async t => {
  const { wb, deck, create, targets } = await fixture(t)
  await create('第二份')
  const rows = (await wb.action({ operation: 'list' })).projects
  const ids = rows.map(r => r.id), expectedProjects = rows.map(versionOf)
  assert.equal(ids.at(-1), deck.id)
  await wb.action({ operation: 'append', id: deck.id, expectedRevision: 0 })
  for (const operation of ['trash-projects', 'remove-projects']) {
    assert.equal((await post(wb, { operation, confirmed: true, ids, expectedProjects })).status, 409)
  }
  assert.deepEqual(targets, [])
  const refreshed = (await wb.action({ operation: 'list' })).projects.map(versionOf)
  assert.equal(refreshed.length, 2)
  const result = await wb.action({ operation: 'trash-projects', confirmed: true, ids, expectedProjects: refreshed })
  assert.equal(result.trashedCount, 2)
  assert.equal(targets.length, 6)
})

test('malformed batch versions cannot silently opt a subset out of conflict checks', async t => {
  const { wb, create, targets } = await fixture(t)
  await create('第二份')
  const rows = (await wb.action({ operation: 'list' })).projects
  const ids = rows.map(r => r.id), [a, b] = rows.map(versionOf)
  for (const expectedProjects of [null, [], [a], [a, a], [a, { id: b.id }], [a, { ...b, id: 'wrong' }]]) {
    const reply = await post(wb, { operation: 'trash-projects', confirmed: true, ids, expectedProjects })
    assert.equal(reply.status, 400)
  }
  assert.deepEqual(targets, [])
  const legacy = await wb.action({ operation: 'trash-projects', confirmed: true, ids })
  assert.equal(legacy.trashedCount, 2)
})

test('a new deck reusing the old path and revision rejects stale edits, imports and downloads', async t => {
  const { wb, deck } = await fixture(t)
  const { id } = deck
  const { project } = await wb.action({ operation: 'open', id })
  const replacement = JSON.parse(readFileSync(deck.jsonPath))
  replacement.deckId = randomUUID()
  writeFileSync(deck.jsonPath, JSON.stringify(replacement))
  await wb.remember({ ...deck, deckId: replacement.deckId }, {})
  for (const identity of [{ expectedJsonSha256: project.jsonSha256 }, { expectedDeckId: project.deckId }]) {
    const args = { id, expectedRevision: 0, ...identity }
    for (const operation of ['append', 'import-pptx', 'download']) {
      const reply = await post(wb, { operation, ...args, kind: 'pptx', data: readFileSync(deck.pptxPath).toString('base64') })
      assert.equal(reply.status, 409)
    }
  }
  const url = 'http://dsh.local' + PPT_DOWNLOAD_ROUTE + '?kind=pptx&id=' + id + '&revision=0'
  assert.equal((await wb.fetchDownload(new Request(url + '&jsonSha256=' + project.jsonSha256))).status, 409)
  assert.equal((await wb.fetchDownload(new Request(url + '&deckId=' + project.deckId))).status, 409)
  assert.equal(JSON.parse(readFileSync(deck.jsonPath)).revision, 0)
})

test('a reopened project uses the current file fingerprint after a CLI edit outside the workbench', async t => {
  const { wb, deck } = await fixture(t)
  await engine.editDeck({ deckPath: deck.jsonPath, expectedRevision: 0, edits: [{ slide: 1, patch: { title: '新版本' } }] })
  const { project } = await wb.action({ operation: 'open', id: deck.id })
  assert.equal(project.jsonSha256, createHash('sha256').update(readFileSync(deck.jsonPath)).digest('hex'))
  const url = 'http://dsh.local' + PPT_DOWNLOAD_ROUTE + '?kind=pptx&id=' + deck.id + '&revision=1&jsonSha256=' + project.jsonSha256
  assert.equal((await wb.fetchDownload(new Request(url))).status, 200)
  const next = await wb.action({ operation: 'append', ...versionOf(project) })
  assert.equal(next.project.revision, 2)
})
