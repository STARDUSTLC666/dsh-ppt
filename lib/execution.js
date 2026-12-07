import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { runLatexImport } from './latex-import.js';
import { attachCitationsToDeck, exportRemotionBundle } from './ecosystem.js';
let enginePromise = null;
export function getEngine() {
    if (enginePromise === null) {
        const engineUrl = new URL('../skills/dsh-ppt/scripts/deck-advanced.mjs', import.meta.url);
        enginePromise = import(engineUrl.href)
            .then((module) => module)
            .catch((error) => { enginePromise = null; throw error; });
    }
    return enginePromise;
}
const asRecord = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {});
const optStr = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const optBool = (v) => (typeof v === 'boolean' ? v : undefined);
const optNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const optInt = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : undefined);
const optArr = (v) => (Array.isArray(v) ? v : undefined);
const optNonEmpty = (v) => (Array.isArray(v) && v.length > 0 ? v : undefined);
const cwdOf = (exec) => exec?.agent?.session.header.cwd ?? process.cwd();
const defined = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
function resolveImportTarget(rawProjectId, cwd) {
    const value = rawProjectId.trim();
    if (/^[0-9a-f]{64}$/.test(value)) {
        const catalogPath = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'plugins', 'dsh-ppt', 'projects.jsonl');
        if (existsSync(catalogPath)) {
            let matchedPath;
            for (const line of readFileSync(catalogPath, 'utf8').split('\n')) {
                try {
                    const row = JSON.parse(line);
                    if (row?.id === value)
                        matchedPath = row.removed === true ? undefined : (typeof row.path === 'string' && row.path.endsWith('.json') ? row.path : matchedPath);
                }
                catch { /* ignore malformed trailing line */ }
            }
            if (matchedPath)
                return { targetProjectDir: dirname(matchedPath), targetDeckPath: matchedPath };
        }
        throw new Error('dsh-ppt：未在工作台索引中找到该 projectId，请传入工程 .json 路径或目录');
    }
    const abs = resolve(cwd, value);
    return value.toLowerCase().endsWith('.json') ? { targetProjectDir: dirname(abs), targetDeckPath: abs } : { targetProjectDir: abs };
}
/** Build executors with a shared engine loader; resolve paths separately for each call. */
export function createPptExecutors(config, loadEngine = getEngine) {
    const ready = async (exec) => {
        exec?.signal?.throwIfAborted();
        const engine = await loadEngine();
        exec?.signal?.throwIfAborted();
        return { engine, cwd: cwdOf(exec) };
    };
    const passthrough = (pick) => async (rawArgs, exec) => {
        const { engine, cwd } = await ready(exec);
        return pick(engine)({ ...asRecord(rawArgs), cwd, signal: exec?.signal });
    };
    const outDir = (cwd, raw) => resolve(cwd, optStr(raw) ?? (config.outputDir || '.'));
    return {
        async themes(rawArgs, exec) {
            const args = asRecord(rawArgs);
            const lang = optStr(args.lang) ?? 'zh';
            const { engine, cwd } = await ready(exec);
            const themes = engine.listThemes(lang);
            const tasteRecipes = engine.listAllTasteRecipes?.(cwd);
            const preview = args.preview === true
                ? engine.buildThemePreview({ outputDir: outDir(cwd, args.outputDir), lang, overwrite: args.overwrite === true })
                : undefined;
            return { ok: true, themes, ...(tasteRecipes ? { tasteRecipes } : {}), ...(preview ? { preview } : {}) };
        },
        async create(rawArgs, exec) {
            exec?.signal?.throwIfAborted();
            const args = asRecord(rawArgs);
            if (!optStr(args.title))
                throw new Error('dsh-ppt：title 不能为空');
            const hasContent = Boolean(optStr(args.content)), hasSlides = Boolean(optNonEmpty(args.slides)), hasMerge = Boolean(optNonEmpty(args.mergeSources));
            if (!hasContent && !hasSlides && !args.template && !hasMerge)
                throw new Error('dsh-ppt：content 不能为空（或用 slides / template / mergeSources 传结构化幻灯片）');
            const { engine, cwd } = await ready(exec);
            const theme = optStr(args.theme) ?? ((args.taste || args.exemplar) ? undefined : (config.defaultTheme || (typeof engine.absorbPptx === 'function' ? 'auto' : undefined)));
            return (engine.buildDeckAsync ?? engine.buildDeck)({
                title: args.title.trim(),
                content: typeof args.content === 'string' ? args.content : '',
                slides: hasSlides ? args.slides : undefined,
                theme,
                persona: optStr(args.persona),
                referencePptx: optStr(args.referencePptx),
                cloneStructure: optBool(args.cloneStructure),
                smartLayout: optBool(args.smartLayout) ?? (args.taste && !args.theme && hasContent && !hasSlides ? true : undefined),
                lang: optStr(args.lang) ?? (config.defaultLang || undefined),
                motion: args.motion,
                outputDir: outDir(cwd, args.outputDir),
                fileName: optStr(args.fileName),
                overwrite: args.overwrite === true,
                maxSlides: config.maxSlides,
                template: args.template,
                brand: args.brand,
                dataModel: args.dataModel,
                cwd,
                signal: exec?.signal,
                ...defined({
                    mergeSources: hasMerge ? args.mergeSources : undefined,
                    taste: args.taste || undefined,
                    exemplar: optStr(args.exemplar),
                    alignOrder: optBool(args.alignOrder),
                    autoUpgrade: optBool(args.autoUpgrade) ?? (args.taste && !args.theme && !args.dataModel ? true : undefined),
                    useTemplateMaster: optBool(args.useTemplateMaster),
                    templateMasterMode: optStr(args.templateMasterMode),
                    motionProfile: optStr(args.motionProfile),
                    exports: optNonEmpty(args.exports),
                    targetMinutes: optNum(args.targetMinutes),
                    evidence: optArr(args.evidence),
                    evidenceAppendix: args.evidenceAppendix === true ? true : undefined,
                    useBrandKit: optBool(args.useBrandKit),
                }),
            });
        },
        async absorb(rawArgs, exec) {
            exec?.signal?.throwIfAborted();
            const args = asRecord(rawArgs);
            const explicitCorpusDir = optStr(args.corpusDir) ?? '', pptxPath = optStr(args.pptxPath) ?? '';
            if (!explicitCorpusDir && !pptxPath)
                throw new Error('dsh-ppt：pptxPath 不能为空（批量吸收目录也可直接传入目录路径或 corpusDir）');
            const { engine, cwd } = await ready(exec);
            let corpusDir = explicitCorpusDir;
            if (!corpusDir && pptxPath) {
                try {
                    const c = resolve(cwd, pptxPath);
                    if (existsSync(c) && statSync(c).isDirectory())
                        corpusDir = pptxPath;
                }
                catch { /* single-file absorb */ }
            }
            if (corpusDir) {
                if (typeof engine.ingestExemplarCorpus !== 'function')
                    throw new Error('dsh-ppt：当前引擎版本暂不支持批量吸收目录语料');
                return engine.ingestExemplarCorpus({ dirPath: corpusDir, cwd, ...defined({ limit: optNum(args.limit) }), signal: exec?.signal });
            }
            return engine.absorbPptx({
                pptxPath, extractLogo: args.extractLogo !== false, cwd, signal: exec?.signal,
                ...defined({
                    extractMaster: args.extractMaster === true ? true : undefined,
                    templateMasterMode: optStr(args.templateMasterMode),
                    saveTasteAs: optStr(args.saveTasteAs), tasteName: optStr(args.tasteName),
                    saveExemplarAs: optStr(args.saveExemplarAs), exemplarName: optStr(args.exemplarName),
                    saveBrandKit: args.saveBrandKit === true ? true : undefined,
                    brandKitName: optStr(args.brandKitName), watermark: optStr(args.watermark),
                    forbiddenTerms: optArr(args.forbiddenTerms), preferredSources: optArr(args.preferredSources), blockedDomains: optArr(args.blockedDomains),
                }),
            });
        },
        async templates(rawArgs, exec) {
            const args = asRecord(rawArgs);
            const { engine, cwd } = await ready(exec);
            const lang = optStr(args.lang) ?? (config.defaultLang || 'zh');
            const templates = engine.listTemplates(lang);
            const workspaceExemplars = engine.loadWorkspaceExemplars?.(cwd) ?? {};
            const exemplars = engine.listCuratedExemplars?.(workspaceExemplars);
            const exemplarId = optStr(args.exemplarId) ?? '', topic = optStr(args.topic) ?? '', persona = optStr(args.persona);
            const artDirector = engine.buildArtDirectorPrompt?.({ topic, persona: persona ?? 'auto', lang });
            const base = { ok: true, templates, ...(exemplars ? { exemplars } : {}), ...(artDirector ? { artDirector, directorPrompt: artDirector.directorPrompt } : {}) };
            if (topic && typeof engine.buildResearchPlan === 'function') {
                const kit = engine.loadWorkspaceBrandKit?.(cwd) ?? null;
                const researchPlan = engine.buildResearchPlan({
                    topic, persona, exemplarId: exemplarId || undefined, evidence: optArr(args.evidence), lang, workspaceExemplars,
                    ...defined({ preferredSources: optArr(kit?.preferredSources), blockedDomains: optArr(kit?.blockedDomains) }),
                });
                return {
                    ...base, researchPlan,
                    planMarkdown: typeof researchPlan.planMarkdown === 'string' ? researchPlan.planMarkdown : '',
                    ...(Array.isArray(researchPlan.fewShotSlides) ? { fewShotSlides: researchPlan.fewShotSlides } : {}),
                };
            }
            if (exemplarId && typeof engine.resolveExemplar === 'function') {
                const exemplar = engine.resolveExemplar(exemplarId, workspaceExemplars);
                if (!exemplar) {
                    const ids = (exemplars || []).map(item => item.id).join(', ');
                    throw new Error('dsh-ppt：未找到标杆范本 ' + exemplarId + (ids ? '（可用：' + ids + '）' : ''));
                }
                const promptGuide = engine.renderExemplarPromptGuide?.(exemplar, lang) ?? '';
                const fewShotSlides = engine.getExemplarFewShotSlides?.(exemplar.id, lang);
                return { ...base, exemplar, ...(fewShotSlides ? { fewShotSlides } : {}), promptGuide };
            }
            return base;
        },
        edit: passthrough(e => e.editDeck),
        undo: passthrough(e => e.undoDeck),
        check: passthrough(e => e.checkDeckAsync ?? e.checkDeck),
        render: passthrough(e => e.renderDeck),
        async data(rawArgs, exec) {
            const { engine, cwd } = await ready(exec), args = asRecord(rawArgs);
            const options = { ...args, cwd, signal: exec?.signal, allowFiles: true };
            if (args.action === 'preview')
                return engine.previewDeckData(options);
            if (args.action === 'apply')
                return engine.updateDeckData(options);
            throw new Error('dsh-ppt：action 需为 preview 或 apply / Use preview or apply');
        },
        async importPptx(rawArgs, exec) {
            exec?.signal?.throwIfAborted();
            const args = asRecord(rawArgs), pptxPath = optStr(args.pptxPath);
            if (!pptxPath)
                throw new Error('dsh-ppt：pptxPath 不能为空');
            const { engine, cwd } = await ready(exec);
            const resolvedOut = outDir(cwd, args.outputDir), projectId = optStr(args.projectId);
            const target = projectId ? resolveImportTarget(projectId, cwd) : undefined;
            return engine.importPptxDeck({
                pptxPath, cwd, outDir: resolvedOut, outputDir: resolvedOut,
                ...(target ? { targetProjectDir: target.targetProjectDir, ...(target.targetDeckPath ? { deckPath: target.targetDeckPath } : {}) } : {}),
                ...(projectId ? { projectId } : {}),
                theme: optStr(args.theme) ?? (config.defaultTheme || 'auto'),
                persona: optStr(args.persona) ?? 'auto',
                ...defined({ chromeStyle: optStr(args.chromeStyle) }),
                modernize: args.modernize !== false,
                preserveSourceTheme: args.preserveSourceTheme === true,
                signal: exec?.signal,
            });
        },
        async fromOffice(rawArgs, exec) {
            exec?.signal?.throwIfAborted();
            const args = asRecord(rawArgs), rawFilePath = optStr(args.filePath) ?? '';
            const rawFilePaths = Array.isArray(args.filePaths) ? args.filePaths.map(p => String(p ?? '').trim()).filter(Boolean) : [];
            if (!rawFilePath && rawFilePaths.length === 0)
                throw new Error('dsh-ppt：filePath 不能为空');
            if (/\.tex$/i.test(rawFilePath)) {
                const cwd = cwdOf(exec), filePath = resolve(cwd, rawFilePath), plan = asRecord(args.latexPlan);
                const maxSlides = args.maxSlides ?? config.maxSlides;
                if (typeof maxSlides !== 'number' || !Number.isInteger(maxSlides) || maxSlides < 1 || maxSlides > 120) {
                    throw new Error('TeX 页数预算须为 1–120 / Set maxSlides between 1 and 120');
                }
                if (rawFilePaths.some(f => resolve(cwd, f) !== filePath))
                    throw new Error('请传入主 .tex 文件，分章与配图会随引用读取 / Pass the main .tex file; referenced assets load from its project');
                const lang = optStr(args.lang) ?? (config.defaultLang || 'zh');
                const parsed = await runLatexImport({
                    filePath, inlineSource: plan.source, maxSlides, lang, instructions: args.instructions, inspectOnly: args.inspectOnly === true,
                    plan: { key: plan.key, pages: plan.pages, offset: plan.offset, limit: plan.limit },
                }, exec?.signal);
                if (parsed.kind === 'latex-inspection')
                    return parsed;
                const { engine } = await ready(exec);
                const result = await (engine.buildDeckAsync ?? engine.buildDeck)({
                    title: parsed.title, slides: parsed.slides, lang, maxSlides, cwd,
                    outputDir: outDir(cwd, args.outputDir),
                    fileName: args.fileName, theme: args.theme || config.defaultTheme || 'auto', persona: args.persona, chromeStyle: args.chromeStyle,
                    targetMinutes: args.targetMinutes, overwrite: args.overwrite === true, autoUpgrade: false, smartLayout: false, signal: exec?.signal,
                });
                return Object.assign(result, { latex: { mode: parsed.mode, warningCount: parsed.warningCount, warnings: parsed.warnings } });
            }
            if (args.latexPlan !== undefined || rawFilePaths.some(p => /\.tex$/i.test(p)))
                throw new Error('LaTeX 导入需要主 .tex 文件路径 / Set filePath to the main .tex file');
            const { engine, cwd } = await ready(exec);
            if (typeof engine.importOfficeDeck !== 'function')
                throw new Error('dsh-ppt：当前引擎版本暂不支持导入 Excel / Word / PDF 文档');
            const resolvedOut = outDir(cwd, args.outputDir);
            const mergedPaths = rawFilePaths.length > 0 ? [...new Set([rawFilePath, ...rawFilePaths].filter(Boolean))] : undefined;
            return engine.importOfficeDeck({
                filePath: rawFilePath, cwd, outDir: resolvedOut, outputDir: resolvedOut,
                theme: optStr(args.theme) ?? (config.defaultTheme || 'auto'),
                persona: optStr(args.persona) ?? 'auto',
                lang: optStr(args.lang) ?? (config.defaultLang || undefined),
                overwrite: args.overwrite === true,
                signal: exec?.signal,
                ...defined({
                    filePaths: mergedPaths,
                    inspectOnly: args.inspectOnly === true ? true : undefined,
                    instructions: optStr(args.instructions),
                    maxSlides: optInt(args.maxSlides),
                    includeSheets: optArr(args.includeSheets),
                    photoRoles: args.photoRoles && typeof args.photoRoles === 'object' && !Array.isArray(args.photoRoles) ? args.photoRoles : undefined,
                    bindDataModel: args.bindDataModel === true ? true : undefined,
                    evidence: optArr(args.evidence),
                    evidenceAppendix: args.evidenceAppendix === true ? true : undefined,
                    exports: optNonEmpty(args.exports),
                    motionProfile: optStr(args.motionProfile),
                    fileName: optStr(args.fileName),
                    chromeStyle: optStr(args.chromeStyle),
                    targetMinutes: optNum(args.targetMinutes),
                }),
            });
        },
        async cite(rawArgs, exec) {
            exec?.signal?.throwIfAborted();
            const args = asRecord(rawArgs), deckPath = optStr(args.deckPath);
            if (!deckPath)
                throw new Error('dsh-ppt：deckPath 不能为空');
            const { engine, cwd } = await ready(exec);
            const result = await attachCitationsToDeck({ ...args, deckPath, cwd, signal: exec?.signal, engine });
            return { ...result, ...(result.deck?.jsonPath ? { jsonPath: result.deck.jsonPath } : {}) };
        },
        async remotion(rawArgs, exec) {
            exec?.signal?.throwIfAborted();
            const args = asRecord(rawArgs), deckPath = optStr(args.deckPath);
            if (!deckPath)
                throw new Error('dsh-ppt：deckPath 不能为空');
            const { engine, cwd } = await ready(exec);
            return exportRemotionBundle({ ...args, deckPath, cwd, signal: exec?.signal, engine });
        },
    };
}
