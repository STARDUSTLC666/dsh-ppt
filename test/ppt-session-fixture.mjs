// A session that explicitly loaded the bundled skill; never register on the global tools service.
export function activePptContext(ctx) {
  const agent = { ctx: { tools: ctx.tools }, session: { snapshotEvents: () => [
    { type: 'user/message', data: { source: { kind: 'skill-invocation', name: 'dsh-ppt' } } },
  ] } }
  return { ...ctx, agents: { list: () => [agent] }, on: ctx.on ?? (() => () => {}) }
}
