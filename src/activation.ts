import { z } from 'zod'
import { SKILL_NAMES } from './skill.js'

const stateSchema = z.object({ active: z.boolean(), pending: z.array(z.string()) })
type State = z.infer<typeof stateSchema>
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
    key: 'dshPptActivation', stateVersion: 1, stateSchema, init: () => inactive,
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

export interface PptSessionProjections {
  register(def: ReturnType<typeof pptActivation>): Promise<{ stateOf(session: object): State }>
}
