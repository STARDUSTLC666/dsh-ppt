import { registerUpdates } from '@stardustlc/dsh-updates'
import { resolvePptConfig } from './config.js'
import { registerSessionTools, type PptAgentRegistry } from './activation.js'
import { registerPptSkill, type SkillsService } from './skill.js'
import type { PptConfig } from './types.js'
import { buildPptTools, type ToolDefinition } from './tools.js'
import { PptWorkbench, installPptWorkbench } from './workbench.js'
import { nativeCoachingModel } from './coaching-model.js'
import { nativeVisualModel } from './visual-model.js'

export type { ToolDefinition } from './tools.js'
export type { PptExecution } from './execution.js'

export const inject = ['tools', 'skills']
export const name = 'dsh-ppt'
export type Config = PptConfig

export interface PptPluginContext {
  skills: SkillsService
  agents?: PptAgentRegistry
  logger?: { warn?(message: string): void }
  effect?(fn: () => () => void): unknown
  on?(event: string, listener: (...args: any[]) => void): () => void
  inject?(services: string[], callback: (ctx: any) => void): unknown
}

export function apply(ctx: PptPluginContext, config: Config = {}): void {
  registerUpdates(ctx, { name: 'dsh-ppt' })
  const resolved = resolvePptConfig(config)
  const warn = (message: string): void => { ctx.logger?.warn?.(message) }
  const disposers: Array<() => void> = []
  const workbench = typeof ctx.inject === 'function' ? new PptWorkbench() : undefined
  if (workbench) {
    installPptWorkbench(ctx, workbench)
    ctx.inject?.(['llm'], host => {
      workbench.coaching.setModel(nativeCoachingModel(host.llm))
      host.effect?.(() => () => workbench.coaching.setModel())
    })
    ctx.inject?.(['llm', 'attachments'], host => {
      workbench.visual.setModel(nativeVisualModel(host.llm, host.attachments))
      host.effect?.(() => () => workbench.visual.setModel())
    })
    disposers.push(() => { workbench.coaching.dispose(); workbench.visual.dispose() })
  }
  try { disposers.push(registerPptSkill(ctx)) } catch (error) {
    warn('[dsh-ppt] 技能加载失败：' + (error instanceof Error ? error.message : String(error)))
  }
  const definitions = buildPptTools(resolved).map((definition): ToolDefinition => ({
    ...definition, async execute(args, exec) {
      const result = await definition.execute(args, exec)
      try { await workbench?.remember(result, args, exec) } catch (error) { warn('[dsh-ppt] 项目索引未更新：' + (error instanceof Error ? error.message : String(error))) }
      return result
    },
  }))
  if (ctx.inject) {
    // An optional Agent service keeps the workbench usable on UI-only hosts.
    ctx.inject(['agents'], scope => { scope.effect(() => registerSessionTools(scope, definitions)) })
  } else if (ctx.agents && ctx.on) {
    disposers.push(registerSessionTools({ agents: ctx.agents, on: ctx.on.bind(ctx) }, definitions))
  }
  let cleaned = false
  const cleanup = (): void => {
    if (cleaned) return
    cleaned = true
    for (const dispose of disposers.splice(0).reverse()) dispose()
  }
  ctx.effect?.(() => cleanup)
  ctx.on?.('dispose', cleanup)
}

export { resolvePptConfig, PPT_OUTPUT_DIR_ENV, DEFAULT_MAX_SLIDES, clampInt } from './config.js'
export { bundledSkillsDir, parseSkillFile, registerPptSkill, SKILL_NAMES } from './skill.js'
export type {
  PptConfig, PptCreateArgs, PptCreateResult, PptLanguage, PptSlideLayout, PptSlideSpec, PptThemeId,
  PptThemeInfo, PptThemesResult, PptTemplateId, PptImageSpec, PptChartSpec, PptBrand, PptQualityIssue,
  PptQualityResult, PptVerification, PptRenderArgs, PptRenderResult, PptCheckResult, PptEditArgs,
  PptProjectArgs, PptDataModel, PptDataSource, PptDataMetric,
} from './types.js'
