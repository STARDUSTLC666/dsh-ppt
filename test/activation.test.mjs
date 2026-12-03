import test from 'node:test'
import assert from 'node:assert/strict'
import { pptActivation } from '../lib/activation.js'
import { apply } from '../lib/index.js'

const def = pptActivation(new Set(['ppt_create', 'ppt_edit']))
const fold = events => events.reduce(def.apply, def.init())
const call = (name, args, id = '1') => ({ type: 'tool/call', data: { name, callId: id, arguments: JSON.stringify(args) } })
const result = (id = '1', isError = false) => ({ type: 'tool/result', data: { message: { toolCallId: id, isError } } })
const dispatch = (name, args, isError = false) => ({ type: 'tool/ptc-dispatch', data: { name, arguments: args, isError } })
const user = (kind, name) => ({ type: 'user/message', data: { source: { kind, name } } })
const load = call('skill', { name: 'dsh-ppt' })
const ordinary = { type: 'request/header', data: { header: { tools: [{ name: 'ppt_create' }] } } }

test('unrelated chats, old declarations and failed or mismatched loads stay inactive', () => {
  for (const events of [[ordinary], [user('skill-catalog', 'dsh-ppt')], [user('user', 'dsh-ppt')],
    [user('skill-invocation', 'office-pptx')], [call('skill', { name: 'other' }), result()],
    [load], [load, result('other')], [load, result('1', true), result()],
    [load, { type: 'step/end' }, result()], [call('ppt_other', {}), result()],
    [load, { type: 'step/start' }, call('skill', { name: 'other' }), result()],
    [{ type: 'tool/call', data: { name: 'skill', callId: '1', arguments: '{' } }, result()],
    [dispatch('skill', { name: 'other' })], [dispatch('skill', { name: 'dsh-ppt' }, true)]]) {
    assert.equal(fold(events).active, false, JSON.stringify(events))
  }
})

test('trusted slash, successful native and nested calls and previously used decks survive replay', () => {
  for (const events of [[user('skill-invocation', 'dsh-ppt')], [load, result()],
    [load, call('skill', { name: 'dsh-ppt' }, '2'), result('1', true), result('2')],
    [dispatch('skill', { name: 'dsh-ppt' })], [call('ppt_edit', {}), result()], [dispatch('ppt_create', {})]]) {
    assert.deepEqual(fold([...events, { type: 'turn/start' }, ordinary]), { active: true, pending: [] })
    assert.equal(fold([ordinary]).active, false)
  }
})

test('all 13 tool declarations share the per-session gate; only short bilingual discovery text is public', async () => {
  const options = [], active = {}, ordinary = {}
  let skill
  apply({ tools: { register(_tool, opts) { options.push(opts); return () => {} } },
    skills: { register(def) { skill = def; return () => {} } },
    sessionProjections: { async register() { return { stateOf: session => ({ active: session === active }) } } } })
  assert.equal(options.length, 13)
  assert.equal(new Set(options.map(o => o.when)).size, 1)
  assert.equal(await options[0].when({ agent: { session: ordinary } }), false)
  assert.equal(await options[0].when({ agent: { session: active } }), true)
  assert.ok(skill.description.length <= 120)
  assert.match(skill.description, /演示文稿/)
  assert.match(skill.description, /slides/)
  assert.match(skill.content, /ppt_from_office/)
})

test('a workbench-only host can mount PPT without the session service; model admission stays closed', async () => {
  const routes = [], options = []
  apply({ tools: { register(_tool, opts) { options.push(opts); return () => {} } },
    skills: { register() { return () => {} } },
    inject(deps, cb) { if (deps.length === 1 && deps[0] === 'connection') cb({ connection: { fetch: { register(route) { routes.push(route) } } } }) } })
  assert.equal(routes.length, 2)
  assert.equal(options.length, 13)
  assert.equal(await options[0].when({ agent: { session: {} } }), false)
})
