/** Bounded, tool-free calls through the official DSH llm service. */
export interface ModelRoute { provider: string; model: string }
export interface CoachingModel {
  routes(signal?: AbortSignal): Promise<Array<ModelRoute & { label: string }>>
  generate(route: ModelRoute, system: string, input: string, signal: AbortSignal): Promise<string>
}

async function bounded<T>(work: Promise<T>, signal: AbortSignal, msg = '模型请求已停止 / Model request stopped'): Promise<T> {
  signal.throwIfAborted()
  let stop!: () => void
  const cancelled = new Promise<never>((_, reject) => { stop = () => reject(new Error(msg)); signal.addEventListener('abort', stop, { once: true }) })
  try { return await Promise.race([work, cancelled]) } finally { signal.removeEventListener('abort', stop) }
}

export function nativeCoachingModel(llm: any): CoachingModel {
  return {
    async routes(signal) {
      const active = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15_000)])
      const groups = await Promise.all(llm.listProviders().slice(0, 20).map(async (p: any) => {
        active.throwIfAborted()
        try {
          const models: any[] = await bounded(llm.listModels(p.id), active)
          return models.slice(0, 100)
            .filter(m => !m.inputModalities || m.inputModalities.includes('text'))
            .map(m => ({ provider: p.id, model: m.id, label: `${p.name || p.id} / ${m.name || m.id}` }))
        } catch { active.throwIfAborted(); return [] }
      }))
      return groups.flat()
    },
    async generate(route, system, input, signal) {
      if (!llm.listProviders().some((p: any) => p.id === route.provider)) throw new Error('所选模型服务已停用，请重新选择 / Model provider is unavailable')
      const active = AbortSignal.any([signal, AbortSignal.timeout(120_000)])
      const stopMsg = '模型调用已停止 / Model call stopped'
      let stream: AsyncIterator<any> | undefined
      try {
        active.throwIfAborted()
        let reasoningEffort: string | undefined
        if (typeof llm.resolveModelInfo === 'function') {
          const info: any = await bounded(llm.resolveModelInfo(route.provider, route.model, active), active, stopMsg)
          if (info?.reasoning?.efforts?.some((v: any) => v.id === 'off')) reasoningEffort = 'off'
        }
        stream = llm.stream({ ...route, system, tools: [], maxTokens: 6000, signal: active, ...(reasoningEffort ? { reasoningEffort } : {}),
          messages: [{ role: 'user', content: [{ type: 'text', text: input }] }] })[Symbol.asyncIterator]()
        const blocks = new Map<number, string>()
        let stopped = false
        for (;;) {
          const part: any = await bounded(stream!.next(), active, stopMsg)
          if (part.done) break
          const c = part.value
          if (c.type === 'tool-call-delta' || (c.type === 'block-end' && c.block?.type === 'tool-call')) throw new Error('模型尝试调用工具 / Unexpected tool call')
          if (c.type === 'text-delta') blocks.set(c.index, (blocks.get(c.index) || '') + String(c.text || ''))
          if (c.type === 'block-end' && c.block?.type === 'text') blocks.set(c.index, String(c.block.text || ''))
          if ([...blocks.values()].reduce((n, t) => n + t.length, 0) > 30_000) throw new Error('模型输出过长 / Model output limit')
          if (c.type === 'finish') {
            if (c.reason?.kind !== 'stop') throw new Error('模型输出未完整结束 / Incomplete model output')
            stopped = true; break
          }
        }
        const output = [...blocks].sort(([a], [b]) => a - b).map(([, t]) => t).join('')
        if (!stopped || !output.trim()) throw new Error('模型未返回完整文本 / No complete model response')
        return output
      } finally { if (stream?.return) void Promise.resolve(stream.return()).catch(() => {}) }
    },
  }
}
