async function bounded(work, signal, msg = '模型请求已停止 / Model request stopped') {
    signal.throwIfAborted();
    let stop;
    const cancelled = new Promise((_, reject) => { stop = () => reject(new Error(msg)); signal.addEventListener('abort', stop, { once: true }); });
    try {
        return await Promise.race([work, cancelled]);
    }
    finally {
        signal.removeEventListener('abort', stop);
    }
}
export function nativeCoachingModel(llm) {
    return {
        async routes(signal) {
            const active = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15_000)]);
            const groups = await Promise.all(llm.listProviders().slice(0, 20).map(async (p) => {
                active.throwIfAborted();
                try {
                    const models = await bounded(llm.listModels(p.id), active);
                    return models.slice(0, 100)
                        .filter(m => !m.inputModalities || m.inputModalities.includes('text'))
                        .map(m => ({ provider: p.id, model: m.id, label: `${p.name || p.id} / ${m.name || m.id}` }));
                }
                catch {
                    active.throwIfAborted();
                    return [];
                }
            }));
            return groups.flat();
        },
        async generate(route, system, input, signal) {
            if (!llm.listProviders().some((p) => p.id === route.provider))
                throw new Error('所选模型服务已停用，请重新选择 / Model provider is unavailable');
            const active = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
            const stopMsg = '模型调用已停止 / Model call stopped';
            let stream;
            try {
                active.throwIfAborted();
                let reasoningEffort;
                if (typeof llm.resolveModelInfo === 'function') {
                    const info = await bounded(llm.resolveModelInfo(route.provider, route.model, active), active, stopMsg);
                    if (info?.reasoning?.efforts?.some((v) => v.id === 'off'))
                        reasoningEffort = 'off';
                }
                stream = llm.stream({ ...route, system, tools: [], maxTokens: 6000, signal: active, ...(reasoningEffort ? { reasoningEffort } : {}),
                    messages: [{ role: 'user', content: [{ type: 'text', text: input }] }] })[Symbol.asyncIterator]();
                const blocks = new Map();
                let stopped = false;
                for (;;) {
                    const part = await bounded(stream.next(), active, stopMsg);
                    if (part.done)
                        break;
                    const c = part.value;
                    if (c.type === 'tool-call-delta' || (c.type === 'block-end' && c.block?.type === 'tool-call'))
                        throw new Error('模型尝试调用工具 / Unexpected tool call');
                    if (c.type === 'text-delta')
                        blocks.set(c.index, (blocks.get(c.index) || '') + String(c.text || ''));
                    if (c.type === 'block-end' && c.block?.type === 'text')
                        blocks.set(c.index, String(c.block.text || ''));
                    if ([...blocks.values()].reduce((n, t) => n + t.length, 0) > 30_000)
                        throw new Error('模型输出过长 / Model output limit');
                    if (c.type === 'finish') {
                        if (c.reason?.kind !== 'stop')
                            throw new Error('模型输出未完整结束 / Incomplete model output');
                        stopped = true;
                        break;
                    }
                }
                const output = [...blocks].sort(([a], [b]) => a - b).map(([, t]) => t).join('');
                if (!stopped || !output.trim())
                    throw new Error('模型未返回完整文本 / No complete model response');
                return output;
            }
            finally {
                if (stream?.return)
                    void Promise.resolve(stream.return()).catch(() => { });
            }
        },
    };
}
