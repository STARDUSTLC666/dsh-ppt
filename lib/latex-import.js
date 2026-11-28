import { Worker } from 'node:worker_threads';
/** A slow or malformed TeX source must not block the Harness event loop. */
export function runLatexImport(request, signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('../skills/dsh-ppt/scripts/deck-latex.mjs', import.meta.url), {
            workerData: { kind: 'dsh-ppt-latex', request },
            execArgv: [],
            resourceLimits: { maxOldGenerationSizeMb: 192 },
        });
        let settled = false;
        function finish(value, error) {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            void worker.terminate();
            if (value)
                resolve(value);
            else
                reject(error ?? new Error('LaTeX 解析中断 / LaTeX parsing was interrupted'));
        }
        const abort = () => finish(undefined, new Error('已取消导入 / Import cancelled'));
        const timer = setTimeout(() => finish(undefined, new Error('解析超时，请拆分文稿 / Parsing timed out; split the source')), 15000);
        signal?.addEventListener('abort', abort, { once: true });
        worker.once('message', msg => finish(msg.value, msg.error ? new Error(msg.error) : undefined));
        worker.once('error', error => finish(undefined, error));
        worker.once('exit', () => finish());
    });
}
