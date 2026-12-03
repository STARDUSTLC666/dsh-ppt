import { type PptSessionProjections } from './activation.js';
import { type SkillsService } from './skill.js';
import type { PptConfig } from './types.js';
import { type ToolDefinition } from './tools.js';
export type { ToolDefinition } from './tools.js';
export type { PptExecution } from './execution.js';
export declare const inject: string[];
export declare const name = "dsh-ppt";
export type Config = PptConfig;
export interface PptPluginContext {
    tools: {
        register(definition: ToolDefinition, options: {
            when: (context: {
                agent: {
                    session: object;
                };
            }) => Promise<boolean>;
        }): () => void;
    };
    skills: SkillsService;
    sessionProjections?: PptSessionProjections;
    logger?: {
        warn?(message: string): void;
    };
    effect?(fn: () => () => void): unknown;
    on?(event: string, listener: () => void): () => void;
    inject?(services: string[], callback: (ctx: any) => void): unknown;
}
export declare function apply(ctx: PptPluginContext, config?: Config): void;
export { resolvePptConfig, PPT_OUTPUT_DIR_ENV, DEFAULT_MAX_SLIDES, clampInt } from './config.js';
export { bundledSkillsDir, parseSkillFile, registerPptSkill, SKILL_NAMES } from './skill.js';
export type { PptConfig, PptCreateArgs, PptCreateResult, PptLanguage, PptSlideLayout, PptSlideSpec, PptThemeId, PptThemeInfo, PptThemesResult, PptTemplateId, PptImageSpec, PptChartSpec, PptBrand, PptQualityIssue, PptQualityResult, PptVerification, PptRenderArgs, PptRenderResult, PptCheckResult, PptEditArgs, PptProjectArgs, PptDataModel, PptDataSource, PptDataMetric, } from './types.js';
