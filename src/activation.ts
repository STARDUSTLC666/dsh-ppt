import type { ToolDefinition } from './tools.js'
import { SKILL_NAMES } from './skill.js'

interface State { active: boolean; pending: string[] }
type SessionEvent =
  | { type: 'user/message'; data: { source: { kind: string; name?: string } } }
  | { type: 'tool/call'; data: { name: string; arguments: string; callId: string } }
  | { type: 'tool/result'; data: { message: { toolCallId: string; isError?: boolean } } }
  | { type: 'tool/ptc-dispatch'; data: { name: string; arguments: unknown; isError: boolean } }
  | { type: 'step/start' | 'step/end' }

function loadsPpt(args: unknown): boolean {
  return typeof args === 'object' && args !== null && 'name' in args && args.name === SKILL_NAMES[0]
}

/** Fold committed session events, not tool declarations (older releases advertised PPT to every chat). */
export function pptActivation(pptTools: ReadonlySet<string>) {
  const inactive: State = { active: false, pending: [] }
  const active: State = { active: true, pending: [] }
  return {
    init: () => inactive,
    apply(state: State, event: SessionEvent): State {
      if (state.active) return state
      switch (event.type) {
        case 'user/message': {
          const { source } = event.data
          return source.kind === 'skill-invocation' && source.name === SKILL_NAMES[0] ? active : state
        }
        case 'tool/call': {
          const { name, callId } = event.data
          // Actual PPT work from an older version also counts when resuming a deck.
          if (!pptTools.has(name)) {
            if (name !== 'skill') return state
            try { if (!loadsPpt(JSON.parse(event.data.arguments))) return state } catch { return state }
          }
          return { active: false, pending: [...state.pending, callId] }
        }
        case 'tool/result': {
          const { toolCallId, isError } = event.data.message
          if (!state.pending.includes(toolCallId)) return state
          return isError ? { active: false, pending: state.pending.filter(id => id !== toolCallId) } : active
        }
        case 'tool/ptc-dispatch': {
          const { name, arguments: args, isError } = event.data
          return isError === false && (pptTools.has(name) || (name === 'skill' && loadsPpt(args))) ? active : state
        }
        case 'step/start': case 'step/end': return state.pending.length ? inactive : state
        default: return state
      }
    },
  }
}

interface Session { snapshotEvents(): readonly SessionEvent[] }
interface Agent { session: Session; ctx: { tools: { register(tool: ToolDefinition): () => void } } }
export interface PptAgentRegistry { list(): Agent[] }
interface AgentScope {
  agents: PptAgentRegistry
  on(event: 'agent/created' | 'agent/disposed', fn: (event: { agent: Agent }) => void): () => void
  on(event: 'session/event', fn: (session: Session, event: SessionEvent) => void): () => void
}

/** Register in the owning agent only. No global declaration exists for a host to expose. */
export function registerSessionTools(scope: AgentScope, tools: ToolDefinition[]): () => void {
  // Prior successful PPT work can restore legacy decks, but cannot unlock a new live session.
  const replay = pptActivation(new Set(tools.map(tool => tool.name)))
  const current = pptActivation(new Set())
  interface Entry { agent: Agent; state: State; releases: Array<() => void> }
  const live = new Map<Session, Entry>()
  function mount(record: Entry) {
    if (!record.state.active || record.releases.length) return
    try {
      for (const tool of tools) record.releases.push(record.agent.ctx.tools.register(tool))
    } catch (error) {
      for (const release of record.releases.splice(0).reverse()) release()
      throw error
    }
  }
  function add({ agent }: { agent: Agent }) {
    if (live.has(agent.session)) return
    const state = agent.session.snapshotEvents().reduce(replay.apply, replay.init())
    const record = { agent, state, releases: [] }
    live.set(agent.session, record)
    mount(record)
  }
  function drop({ agent }: { agent: Agent }) {
    const record = live.get(agent.session)
    if (!record || record.agent !== agent) return
    live.delete(agent.session)
    for (const release of record.releases.splice(0).reverse()) release()
  }
  const listeners = [
    scope.on('agent/created', add), scope.on('agent/disposed', drop),
    scope.on('session/event', (session, event) => {
      const record = live.get(session)
      if (!record || record.state.active) return
      record.state = current.apply(record.state, event)
      mount(record)
    }),
  ]
  const dispose = () => {
    for (const off of listeners.splice(0).reverse()) off()
    for (const { agent } of live.values()) drop({ agent })
  }
  try { for (const agent of scope.agents.list()) add({ agent }) }
  catch (error) { dispose(); throw error }
  return dispose
}
