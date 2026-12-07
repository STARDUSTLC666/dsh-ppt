#! /usr/bin/env node
/** build-deck.mjs —— dsh-ppt 跨 harness 裸 CLI。 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listThemes, THEME_IDS, DEFAULT_THEME } from './deck-themes.mjs'
import { CHROME_STYLE_IDS } from './deck-absorb.mjs'
import {
  buildDeckAsync, listTemplates, editDeck, remixDeck, undoDeck, checkDeckAsync, renderDeck, absorbPptx,
  importPptxDeck, importOfficeDeck, listAllTasteRecipes, listCuratedExemplars, loadWorkspaceExemplars,
  ingestExemplarCorpus, buildResearchPlan, saveWorkspaceBrandKit, loadWorkspaceBrandKit, listSlideBank, mergeDecks,
} from './deck-advanced.mjs'

const HELP = `dsh-ppt —— 一句话 / 一篇文档 → HTML 放映 + PPTX 导出
用法：node build-deck.mjs --title <标题> --content <Markdown 或文件路径> [选项]
核心选项：
  --title / --content <text|@path|@-> / --slides <json> / --template <id> / --persona <id>
  --theme <auto|${THEME_IDS.join('|')}>（缺省 ${DEFAULT_THEME}）  --chrome <${CHROME_STYLE_IDS.join('|')}>
  --taste <id> / --exemplar <id|auto> / --plan <topic> / --evidence <json> / --evidence-appendix
  --reference-pptx <path> / --use-template-master / --no-template-master / --template-master-mode <native-master|overlay>
  --absorb <pptx> [--extract-master] [--save-taste <id>] [--save-exemplar <id>] [--save-brand-kit [json]]
  --import-pptx <pptx> [--preserve-theme] [--no-modernize] / --sync-pptx <pptx> [--target-project <dir>]
  --from-office <path> [--inspect-only] [--instructions <text>] [--bind-data]
  --edit <deck.json> [--edits <json>] [--save-to-bank <slide>] [--translate <json>] [--bilingual] / --undo <deck.json>
  --check <deck.json> [--render-receipt <path>] [--feedback <path>] / --render <pptx> [--format png|pdf|both] [--width n] [--timeout ms]
  --remix <deck.json> [--preset exec-5min|board-brief|sales-pitch] / --merge <json> / --ingest-exemplars <dir>
  --export <xlsx,docx,qa-prep,memo,i18n,handout,one-pager,social-carousel,subtitles>
  --handout / --one-pager / --social-carousel [4:5|1:1] / --subtitles [srt|vtt] / --target-minutes <n>
  --brand <json> / --data-model <json> / --lang <zh|en|bilingual> / --motion <on|off> / --motion-profile <subtle|executive|keynote>
  --smart-layout / --no-smart-layout / --clone-structure / --align-order / --no-auto-upgrade / --no-self-repair / --no-brand-kit
  --out <dir> / --file <name> / --overwrite / --revision <n>
  --list-themes / --list-templates / --list-tastes / --list-exemplars / --list-bank / --help`

const FLAG_SPEC = {
  '--help': ['help', 'const', true], '-h': ['help', 'const', true],
  '--list-themes': ['listThemes', 'const', true], '--list-templates': ['listTemplates', 'const', true],
  '--list-tastes': ['listTastes', 'const', true], '--list-exemplars': ['listExemplars', 'const', true],
  '--list-bank': ['listBank', 'const', true], '--align-order': ['alignOrder', 'const', true],
  '--no-auto-upgrade': ['autoUpgrade', 'const', false], '--no-self-repair': ['selfRepair', 'const', false],
  '--overwrite': ['overwrite', 'const', true], '--smart-layout': ['smartLayout', 'const', true],
  '--no-smart-layout': ['smartLayout', 'const', false], '--clone-structure': ['cloneStructure', 'const', true],
  '--use-template-master': ['useTemplateMaster', 'const', true], '--no-template-master': ['useTemplateMaster', 'const', false],
  '--extract-master': ['extractMaster', 'const', true], '--evidence-appendix': ['evidenceAppendix', 'const', true],
  '--inspect-only': ['inspectOnly', 'const', true], '--bind-data': ['bindData', 'const', true],
  '--bilingual': ['bilingual', 'const', true], '--preserve-theme': ['preserveTheme', 'const', true],
  '--no-modernize': ['modernize', 'const', false], '--no-brand-kit': ['useBrandKit', 'const', false],
  '--handout': ['handout', 'const', true], '--one-pager': ['onePager', 'const', true],
  '--exemplar': ['exemplar', 'str'], '--plan': ['plan', 'str'], '--ingest-exemplars': ['ingestExemplars', 'str'],
  '--save-exemplar': ['saveExemplar', 'str'], '--chrome': ['chrome', 'str'], '--taste': ['taste', 'str'],
  '--save-taste': ['saveTaste', 'str'], '--title': ['title', 'str'], '--content': ['content', 'str'],
  '--template': ['template', 'str'], '--persona': ['persona', 'str'], '--reference-pptx': ['referencePptx', 'str'],
  '--template-master-mode': ['templateMasterMode', 'str'], '--absorb': ['absorb', 'str'],
  '--import-pptx': ['importPptx', 'str'], '--from-office': ['fromOffice', 'str'], '--instructions': ['instructions', 'str'],
  '--save-to-bank': ['saveToBank', 'str'], '--feedback': ['feedback', 'str'], '--motion-profile': ['motionProfile', 'str'],
  '--sync-pptx': ['syncPptx', 'str'], '--target-project': ['targetProject', 'str'], '--remix': ['remix', 'str'],
  '--preset': ['preset', 'str'], '--edit': ['edit', 'str'], '--undo': ['undo', 'str'], '--check': ['check', 'str'],
  '--render': ['render', 'str'], '--format': ['format', 'str'], '--render-receipt': ['renderReceipt', 'str'],
  '--theme': ['theme', 'str'], '--lang': ['lang', 'str'], '--motion': ['motion', 'str'], '--file': ['file', 'str'],
  '--target-minutes': ['targetMinutes', 'num'], '--width': ['width', 'num'], '--timeout': ['timeoutMs', 'num'], '--revision': ['revision', 'num'],
  '--slides': ['slides', 'json'], '--evidence': ['evidence', 'json'], '--merge': ['merge', 'json'],
  '--translate': ['translate', 'json'], '--brand': ['brand', 'json'], '--data-model': ['dataModel', 'json'], '--edits': ['edits', 'json'],
}

const readJson = (v) => JSON.parse(v.startsWith('@') ? readFileSync(resolvePath(v.slice(1)), 'utf8') : v)

export function parseArgv(argv) {
  const args = { content: '', slides: null, lang: 'zh', theme: undefined, motion: undefined, out: '.', file: '', title: '', overwrite: false }
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const raw = String(argv[i]), eq = raw.indexOf('='), key = eq >= 0 ? raw.slice(0, eq) : raw, inline = eq >= 0 ? raw.slice(eq + 1) : null
    const nextValue = () => {
      if (inline !== null) return inline
      if (i + 1 >= argv.length) throw new Error('dsh-ppt CLI：' + key + ' 需要一个值')
      return String(argv[++i])
    }
    const spec = FLAG_SPEC[key]
    if (spec) {
      const [prop, kind, val] = spec
      args[prop] = kind === 'const' ? val : kind === 'str' ? nextValue() : kind === 'num' ? Number(nextValue()) : readJson(nextValue())
    } else if (key === '--out') { args.out = nextValue(); args.explicitOut = true }
    else if (key === '--export') args.exports = nextValue().split(',').map((s) => s.trim()).filter(Boolean)
    else if (key === '--save-brand-kit') { const p = inline ?? argv[i + 1]; args.saveBrandKit = p !== undefined && !String(p).startsWith('--') ? nextValue() : true }
    else if (key === '--social-carousel') { const p = inline ?? argv[i + 1]; args.socialCarousel = p === '4:5' || p === '1:1' ? nextValue() : '4:5' }
    else if (key === '--subtitles') { const p = inline ?? argv[i + 1]; args.subtitles = p === 'srt' || p === 'vtt' ? nextValue() : 'srt' }
    else positional.push(raw)
  }
  args.positional = positional
  return args
}

async function readStdin(stream) {
  let text = ''
  stream.setEncoding('utf8')
  for await (const chunk of stream) text += chunk
  return text
}

const defined = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined))

export async function main(argv = process.argv.slice(2), io = {}) {
  const log = io.log ?? ((m) => console.log(m)), jlog = (v) => (log(JSON.stringify(v, null, 2)), 0)
  const args = parseArgv(argv), cwd = process.cwd()

  if (args.help) { log(HELP.trim()); return 0 }
  if (args.listThemes) { listThemes('zh').forEach((t) => log('- ' + t.id.padEnd(18) + t.name + '｜' + t.mood + '｜适合：' + t.bestFor)); return 0 }
  if (args.listTemplates) return jlog({ templates: listTemplates(args.lang) })
  if (args.listTastes) return jlog({ tasteRecipes: listAllTasteRecipes(cwd) })
  if (args.listExemplars) return jlog({ exemplars: listCuratedExemplars(loadWorkspaceExemplars(cwd)) })
  if (args.listBank) return jlog(listSlideBank(cwd))
  if (args.plan) {
    const kit = loadWorkspaceBrandKit(cwd)
    return jlog(buildResearchPlan({ topic: args.plan, persona: args.persona, exemplarId: args.exemplar, evidence: args.evidence, lang: args.lang, workspaceExemplars: loadWorkspaceExemplars(cwd), preferredSources: kit?.preferredSources, blockedDomains: kit?.blockedDomains }))
  }
  if (args.merge) {
    return jlog(await mergeDecks({ sources: Array.isArray(args.merge) ? args.merge : args.merge.sources, title: args.title || undefined, theme: args.theme, lang: args.lang, motion: args.motion, motionProfile: args.motionProfile, outputDir: resolvePath(args.out || '.'), fileName: args.file || undefined, overwrite: args.overwrite === true, exports: args.exports, cwd }))
  }
  if (args.ingestExemplars) return jlog(await ingestExemplarCorpus({ dirPath: args.ingestExemplars, cwd }))
  if (args.saveBrandKit && !args.absorb) return jlog(saveWorkspaceBrandKit(cwd, typeof args.saveBrandKit === 'string' ? readJson(args.saveBrandKit) : {}))
  if (args.remix) return jlog(await remixDeck({ deckPath: args.remix, preset: args.preset || 'exec-5min', expectedRevision: args.revision }))

  if ([args.edit && !args.syncPptx ? args.edit : null, args.undo, args.check, args.render, args.absorb, args.importPptx, args.syncPptx, args.fromOffice].filter(Boolean).length > 1) {
    throw new Error('dsh-ppt CLI：--edit / --undo / --check / --render / --absorb / --import-pptx / --sync-pptx / --from-office 只能选择一项')
  }
  if (args.renderReceipt !== undefined && !args.check) throw new Error('dsh-ppt CLI：--render-receipt 需配合 --check')
  if (!args.render && [args.format, args.width, args.timeoutMs].some((v) => v !== undefined)) throw new Error('dsh-ppt CLI：--format / --width / --timeout 需配合 --render')

  const outDir = resolvePath(args.out || '.')
  if (args.fromOffice) {
    return jlog(await importOfficeDeck(defined({
      filePath: args.fromOffice, outDir, outputDir: outDir, title: args.title || undefined, fileName: args.file || undefined,
      theme: args.theme, persona: args.persona, chromeStyle: args.chrome, lang: args.lang, motion: args.motion, motionProfile: args.motionProfile,
      inspectOnly: args.inspectOnly || undefined, instructions: args.instructions, bindDataModel: args.bindData || undefined,
      evidence: args.evidence, exports: args.exports, targetMinutes: args.targetMinutes, overwrite: args.overwrite === true, handout: args.handout === true, onePager: args.onePager === true,
    })))
  }
  if (args.importPptx || args.syncPptx) {
    return jlog(await importPptxDeck(defined({
      pptxPath: args.importPptx || args.syncPptx, outDir, outputDir: outDir,
      deckPath: args.syncPptx && args.edit ? args.edit : undefined,
      targetProjectDir: args.syncPptx ? (args.targetProject || (!args.edit ? outDir : undefined)) : undefined,
      title: args.title || undefined, fileName: args.file || undefined, theme: args.theme, persona: args.persona, chromeStyle: args.chrome,
      lang: args.lang, motion: args.motion, modernize: args.modernize !== false, preserveSourceTheme: args.preserveTheme === true, overwrite: args.overwrite === true, handout: args.handout === true,
    })))
  }
  if (args.absorb) {
    const saveBk = args.saveBrandKit === true || args.saveBrandKit === 'true' ? true : typeof args.saveBrandKit === 'string' ? readJson(args.saveBrandKit) : undefined
    return jlog(await absorbPptx(defined({ pptxPath: args.absorb, extractMaster: args.extractMaster || undefined, templateMasterMode: args.templateMasterMode, saveTasteAs: args.saveTaste, saveExemplarAs: args.saveExemplar, saveBrandKit: saveBk })))
  }
  if (args.check) {
    const report = await checkDeckAsync(defined({ deckPath: args.check, renderReceipt: args.renderReceipt, feedbackPath: args.feedback }))
    log(JSON.stringify(report, null, 2))
    return report.ok && (args.renderReceipt === undefined || report.render?.status === 'rendered') ? 0 : 1
  }
  if (args.render) {
    const rendered = await (io.renderDeck ?? renderDeck)(defined({ pptxPath: args.render, outputDir: args.explicitOut ? args.out : undefined, format: args.format, width: args.width, timeoutMs: args.timeoutMs }))
    log(JSON.stringify(rendered, null, 2))
    return rendered.ok ? 0 : 1
  }
  const effectiveBrand = args.chrome ? { ...(args.brand && typeof args.brand === 'object' ? args.brand : {}), chromeStyle: args.chrome } : args.brand
  if (args.edit || args.undo) {
    const bankSlideRef = args.saveToBank !== undefined ? (/^\d+$/.test(String(args.saveToBank)) ? Number(args.saveToBank) : String(args.saveToBank)) : undefined
    const res = args.edit
      ? await editDeck(defined({
          deckPath: args.edit, edits: args.edits, theme: args.theme, taste: args.taste, referencePptx: args.referencePptx,
          useTemplateMaster: typeof args.useTemplateMaster === 'boolean' ? args.useTemplateMaster : undefined, templateMasterMode: args.templateMasterMode,
          brand: effectiveBrand, motionProfile: args.motionProfile, saveToBank: bankSlideRef !== undefined ? { slide: bankSlideRef } : undefined,
          translations: args.translate, bilingualMode: args.translate !== undefined ? args.bilingual === true : undefined,
          exports: args.exports, targetMinutes: args.targetMinutes, expectedRevision: args.revision,
        }))
      : await undoDeck({ deckPath: args.undo, expectedRevision: args.revision })
    return jlog(res)
  }

  let content = String(args.content ?? '')
  if (content === '@-') content = await readStdin(io.stdin ?? process.stdin)
  else if (content.startsWith('@')) content = readFileSync(resolvePath(content.slice(1)), 'utf8')
  else if (content.trim() && existsSync(resolvePath(content.trim()))) content = readFileSync(resolvePath(content.trim()), 'utf8')
  else if (!content.trim() && args.slides === null && !args.template) throw new Error('dsh-ppt CLI：--content 不能为空（或用 --slides 传结构化幻灯片）')

  const result = await buildDeckAsync(defined({
    title: args.title, content, slides: args.slides, theme: args.theme, taste: args.taste, exemplar: args.exemplar,
    alignOrder: args.alignOrder || undefined, autoUpgrade: args.autoUpgrade, selfRepair: args.selfRepair,
    persona: args.persona, referencePptx: args.referencePptx, useTemplateMaster: typeof args.useTemplateMaster === 'boolean' ? args.useTemplateMaster : undefined,
    templateMasterMode: args.templateMasterMode, cloneStructure: args.cloneStructure, smartLayout: args.smartLayout,
    lang: args.lang, motion: args.motion, motionProfile: args.motionProfile, exports: args.exports,
    outputDir: outDir, fileName: args.file, overwrite: args.overwrite, template: args.template,
    brand: effectiveBrand, dataModel: args.dataModel, evidence: args.evidence, evidenceAppendix: args.evidenceAppendix || undefined,
    useBrandKit: args.useBrandKit === false ? false : undefined, handout: args.handout || undefined, onePager: args.onePager || undefined,
    socialCarousel: args.socialCarousel, subtitles: args.subtitles, targetMinutes: args.targetMinutes,
  }))
  log('dsh-ppt 已生成 ' + result.slideCount + ' 页演示文稿：')
  log('  HTML 放映：' + result.htmlPath)
  log('  PPTX 导出：' + result.pptxPath)
  log('  Manifest ：' + result.jsonPath)
  if (result.handoutPath) log('  讲义 Handout：' + result.handoutPath)
  if (result.onePagerPath) log('  高管一页纸：' + result.onePagerPath)
  if (result.carouselPath) log('  社媒长图卡片：' + result.carouselPath)
  if (result.subtitlesPath) log('  配音字幕：' + result.subtitlesPath)
  if (result.deliveryStatus === 'draft') log('  草稿：还有待填写内容，不可作为成品交付。')
  log('  质量检查：' + result.quality.errorCount + ' 个错误 / ' + result.quality.warningCount + ' 个提醒；修订号 ' + result.revision)
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => { process.exitCode = code ?? 0 }).catch((err) => {
    console.error('[dsh-ppt] ' + (err instanceof Error ? err.message : String(err)))
    process.exitCode = 1
  })
}
