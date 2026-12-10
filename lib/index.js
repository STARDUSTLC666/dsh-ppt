import { registerUpdates } from '@stardustlc/dsh-updates';
import { resolvePptConfig } from './config.js';
import { registerSessionTools } from './activation.js';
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
    const definitions = buildPptTools(resolved).map((definition) => ({
        ...definition, async execute(args, exec) {
            const result = await definition.execute(args, exec);
            try {
                await workbench?.remember(result, args, exec);
            }
            catch (error) {
                warn('[dsh-ppt] 项目索引未更新：' + (error instanceof Error ? error.message : String(error)));
            }
            return result;
        },
    }));
    if (ctx.inject) {
        // An optional Agent service keeps the workbench usable on UI-only hosts.
        ctx.inject(['agents'], scope => { scope.effect(() => registerSessionTools(scope, definitions)); });
    }
    else if (ctx.agents && ctx.on) {
        disposers.push(registerSessionTools({ agents: ctx.agents, on: ctx.on.bind(ctx) }, definitions));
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
