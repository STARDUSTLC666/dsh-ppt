class VisualCallError extends Error {
}
const ERR_AUTH = '视觉模型认证失败，请检查 DSH 中的凭据 / Vision model authentication failed; check the DSH credential';
const ERR_RATE = '视觉模型服务限流，未自动重试 / Vision model rate limited; no automatic retry';
const ERR_STOP = '视觉模型调用已停止 / Visual model call stopped';
async function abortable(work, signal) {
    signal.throwIfAborted();
    let stop;
    const aborted = new Promise((_, reject) => { stop = () => reject(new Error(ERR_STOP)); signal.addEventListener('abort', stop, { once: true }); });
    try {
        return await Promise.race([work, aborted]);
    }
    finally {
        signal.removeEventListener('abort', stop);
    }
}
export function nativeVisualModel(llm, attachments) {
    return {
        async routes(signal) {
            const active = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15_000)]);
            const groups = await Promise.all(llm.listProviders().slice(0, 20).map(async (p) => {
                try {
                    const models = await abortable(llm.listModels(p.id), active);
                    return models.slice(0, 100)
                        .filter(m => m.inputModalities?.includes('image') && m.inputModalities?.includes('text'))
                        .map(m => ({ provider: p.id, model: m.id, label: `${p.name || p.id} / ${m.name || m.id}` }));
                }
                catch {
                    active.throwIfAborted();
                    return [];
                }
            }));
            return groups.flat();
        },
        async inspect(route, system, input, images, signal) {
            if (!images.length || images.length > 2 || images.some(i => i.data.byteLength > 4 * 1024 * 1024))
                throw new Error('每次视觉检查需 1–2 张、每张不超过 4 MiB / Image request limit');
            if (!llm.listProviders().some((p) => p.id === route.provider))
                throw new Error('模型服务已停用 / Model provider is unavailable');
            const active = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
            let stream;
            try {
                const info = await abortable(llm.resolveModelInfo(route.provider, route.model, active), active);
                const prepared = await abortable(llm.prepareCall({ ...route, maxTokens: 6000,
                    ...(info?.reasoning?.efforts?.some((v) => v.id === 'off') ? { reasoningEffort: 'off' } : {}) }, active), active);
                if (!prepared.inputModalities?.includes('image') || !prepared.inputModalities?.includes('text'))
                    throw new VisualCallError('所选模型不能读取图片，请选择视觉模型 / Choose a model with image input');
                const refs = await abortable(attachments.saveImages(images.map(i => ({ data: i.data, mediaType: 'image/png', name: i.name }))), active);
                if (!Array.isArray(refs) || refs.length !== images.length)
                    throw new VisualCallError('图片存储未完成 / Image admission failed');
                active.throwIfAborted();
                stream = prepared.stream({ ...prepared.config, system, tools: [], signal: active,
                    messages: [{ role: 'user', content: [{ type: 'text', text: input }, ...refs.map(attachment => ({ type: 'image', attachment }))] }] })[Symbol.asyncIterator]();
                const blocks = new Map();
                let complete = false;
                for (;;) {
                    const part = await abortable(stream.next(), active);
                    if (part.done)
                        break;
                    const c = part.value;
                    if (c.type === 'tool-call-delta' || (c.type === 'block-end' && c.block?.type === 'tool-call'))
                        throw new VisualCallError('视觉检查不允许工具调用 / Unexpected tool call');
                    if (c.type === 'text-delta')
                        blocks.set(c.index, (blocks.get(c.index) || '') + String(c.text || ''));
                    if (c.type === 'block-end' && c.block?.type === 'text')
                        blocks.set(c.index, String(c.block.text || ''));
                    if ([...blocks.values()].reduce((n, t) => n + t.length, 0) > 30_000)
                        throw new VisualCallError('视觉结果过长 / Visual output limit');
                    if (c.type === 'finish') {
                        if (c.reason?.kind === 'max-tokens')
                            throw new VisualCallError('视觉模型达到输出上限，未采纳截断结果；请缩小检查范围或选择更快的模型 / Vision output limit reached; truncated results were not adopted. Review fewer slides or choose a faster model');
                        if (c.reason?.failure?.code === 'AUTH')
                            throw new VisualCallError(ERR_AUTH);
                        if (c.reason?.failure?.code === 'RATE_LIMIT')
                            throw new VisualCallError(ERR_RATE);
                        if (c.reason?.kind !== 'stop')
                            throw new VisualCallError('视觉模型未完整返回结果，未自动重试；请检查模型服务 / Vision model did not complete; no automatic retry. Check the model service');
                        complete = true;
                        break;
                    }
                }
                const output = [...blocks].sort(([a], [b]) => a - b).map(([, t]) => t).join('');
                if (!complete || !output.trim())
                    throw new VisualCallError('未收到完整视觉结果 / No complete visual result');
                return output;
            }
            catch (error) {
                if (active.aborted)
                    throw new VisualCallError(ERR_STOP);
                if (error instanceof VisualCallError)
                    throw error;
                const code = error?.failure?.code || error?.code;
                if (code === 'AUTH')
                    throw new VisualCallError(ERR_AUTH);
                if (code === 'RATE_LIMIT')
                    throw new VisualCallError(ERR_RATE);
                throw new VisualCallError('视觉模型请求失败，请检查模型、凭据与图片输入配置；未自动重试 / Vision model request failed; check model, credential and image input settings; no automatic retry');
            }
            finally {
                if (stream?.return)
                    void Promise.resolve(stream.return()).catch(() => { });
            }
        },
    };
}
