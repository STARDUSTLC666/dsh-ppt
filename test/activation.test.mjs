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

test('native per-agent registration hides all 13 tools until the skill commits, even on one-argument hosts', async () => {
  const events = new Map(), registered = new Set(), released = new Set()
  const mk = (history = []) => {
    const tools = new Map()
    return { ctx: { tools: { register(tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } } },
      session: { snapshotEvents: () => history }, tools }
  }
  const first = mk(), second = mk(), resumed = mk([load, result()])
  let skill
  const context = { tools: { register() { assert.fail('global registration') } },
    agents: { list: () => [first, resumed] }, skills: { register(def) { skill = def; return () => {} } },
    on(name, fn) { events.set(name, fn); registered.add(name); return () => { events.delete(name); released.add(name) } } }
  apply(context)
  assert.equal(first.tools.size, 0)
  assert.equal(resumed.tools.size, 13)
  events.get('agent/created')({ agent: second })
  assert.equal(second.tools.size, 0)
  for (const event of [call('ppt_themes', {}), result(), load, result('1', true), load]) events.get('session/event')(first.session, event)
  assert.equal(first.tools.size, 0)
  events.get('session/event')(first.session, result())
  assert.equal(first.tools.size, 13)
  assert.ok(first.tools.has('ppt_themes'))
  assert.equal(second.tools.size, 0)
  assert.ok(skill.description.length <= 120)
  assert.match(skill.description, /演示文稿/)
  assert.match(skill.description, /slides/)
  events.get('agent/disposed')({ agent: first })
  assert.equal(first.tools.size, 0)
  events.get('dispose')()
  assert.equal(resumed.tools.size, 0)
  assert.ok(released.has('session/event'))
})

test('UI-only hosts can mount the workbench but publish no agent tools', () => {
  const routes = []
  apply({ tools: { register() { assert.fail('global registration') } },
    skills: { register() { return () => {} } },
    inject(deps, cb) { if (deps.length === 1 && deps[0] === 'connection') cb({ connection: { fetch: { register(route) { routes.push(route) } } } }) } })
  assert.equal(routes.length, 2)
})
