import { registerUpdates } from '@stardustlc/dsh-updates';
import { resolvePptConfig } from './config.js';
import { pptActivation } from './activation.js';
import { registerPptSkill } from './skill.js';
import { buildPptTools } from './tools.js';
import { PptWorkbench, installPptWorkbench } from './workbench.js';
import { nativeCoachingModel } from './coaching-model.js';
import { nativeVisualModel } from './visual-model.js';
export const inject = ['tools', 'skills'];
export const name = 'dsh-ppt';
export function apply(ctx, config = {}) {
    registerUpdates(ctx, { name: 'dsh-ppt' });
    const resolved = resolvePptConfig(config);
    const warn = (message) => { ctx.logger?.warn?.(message); };
    const disposers = [];
    const workbench = typeof ctx.inject === 'function' ? new PptWorkbench() : undefined;
    if (workbench) {
        installPptWorkbench(ctx, workbench);
        ctx.inject?.(['llm'], host => {
            workbench.coaching.setModel(nativeCoachingModel(host.llm));
            host.effect?.(() => () => workbench.coaching.setModel());
        });
        ctx.inject?.(['llm', 'attachments'], host => {
            workbench.visual.setModel(nativeVisualModel(host.llm, host.attachments));
            host.effect?.(() => () => workbench.visual.setModel());
        });
        disposers.push(() => { workbench.coaching.dispose(); workbench.visual.dispose(); });
    }
    try {
        disposers.push(registerPptSkill(ctx));
    }
    catch (error) {
        warn('[dsh-ppt] 技能加载失败：' + (error instanceof Error ? error.message : String(error)));
    }
    const definitions = buildPptTools(resolved);
    const projection = pptActivation(new Set(definitions.map(tool => tool.name)));
    let activation;
    if (ctx.inject) {
        // A workbench-only host need not mount the Agent session services.
        ctx.inject(['sessionProjections'], scope => {
            const ready = scope.sessionProjections.register(projection);
            activation = ready;
            scope.effect?.(() => () => { if (activation === ready)
                activation = undefined; });
            return ready.then(() => { });
        });
    }
    else {
        activation = ctx.sessionProjections?.register(projection);
    }
    const when = async ({ agent }) => (await activation)?.stateOf(agent.session).active === true;
    for (const definition of definitions) {
        const execute = definition.execute;
        disposers.push(ctx.tools.register({ ...definition, async execute(args, exec) {
                const result = await execute(args, exec);
                try {
                    await workbench?.remember(result, args, exec);
                }
                catch (error) {
                    warn('[dsh-ppt] 项目索引未更新：' + (error instanceof Error ? error.message : String(error)));
                }
                return result;
            } }, { when }));
    }
    let cleaned = false;
    const cleanup = () => {
        if (cleaned)
            return;
        cleaned = true;
        for (const dispose of disposers.splice(0).reverse())
            dispose();
    };
    ctx.effect?.(() => cleanup);
    ctx.on?.('dispose', cleanup);
}
export { resolvePptConfig, PPT_OUTPUT_DIR_ENV, DEFAULT_MAX_SLIDES, clampInt } from './config.js';
export { bundledSkillsDir, parseSkillFile, registerPptSkill, SKILL_NAMES } from './skill.js';
