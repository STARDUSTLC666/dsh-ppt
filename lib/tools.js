import { ALLOWED_CHROME_STYLES, ALLOWED_THEME_IDS } from './config.js';
import { createPptExecutors } from './execution.js';
/** Harness uses disjoint oneOf branches for unions, never type arrays. */
function compileNode(node) {
    if (Array.isArray(node.type)) {
        const { type, description, properties, additionalProperties, items, required, ...shared } = node;
        return {
            ...(description !== undefined ? { description } : {}),
            oneOf: type.map(kind => compileNode({
                ...shared, type: kind,
                ...(kind === 'object' ? {
                    ...(properties !== undefined ? { properties } : {}),
                    ...(additionalProperties !== undefined ? { additionalProperties } : {}),
                    ...(required !== undefined ? { required } : {}),
                } : {}),
                ...(kind === 'array' && items !== undefined ? { items } : {}),
            })),
        };
    }
    const compiled = { ...node };
    if (node.properties)
        compiled.properties = Object.fromEntries(Object.entries(node.properties).map(([key, value]) => [key, compileNode(value)]));
    if (node.items)
        compiled.items = compileNode(node.items);
    if (Array.isArray(node.oneOf))
        compiled.oneOf = node.oneOf.map(value => compileNode(value));
    return compiled;
}
function compileParameters(spec) {
    const properties = {};
    const required = [];
    for (const [key, prop] of Object.entries(spec)) {
        if (prop?.required === true)
            required.push(key);
        const node = {};
        if (typeof prop?.type === 'string' || Array.isArray(prop?.type))
            node.type = prop.type;
        if (typeof prop?.description === 'string')
            node.description = prop.description;
        if (Array.isArray(prop?.enum))
            node.enum = prop.enum;
        if ((prop?.type === 'array' || (Array.isArray(prop?.type) && prop.type.includes('array'))) && prop.items !== null && typeof prop.items === 'object')
            node.items = prop.items;
        if (prop.properties)
            node.properties = prop.properties;
        if (Array.isArray(prop?.required))
            node.required = [...prop.required];
        if (prop.additionalProperties !== undefined)
            node.additionalProperties = prop.additionalProperties;
        properties[key] = compileNode(node);
    }
    return { type: 'object', properties, ...(required.length > 0 ? { required } : {}) };
}
const themeInfoSchema = {
    type: 'object',
    properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        mood: { type: 'string' },
        bestFor: { type: 'string' },
        dark: { type: 'boolean' },
        palette: { type: 'object', additionalProperties: true },
        fonts: { type: 'object', additionalProperties: true },
    },
    additionalProperties: true,
};
const themesResultSchema = {
    type: 'object',
    properties: {
        ok: { type: 'boolean' },
        themes: { type: 'array', items: themeInfoSchema },
        preview: { type: 'object', additionalProperties: true },
    },
    additionalProperties: true,
};
const createResultSchema = {
    type: 'object',
    properties: {
        ok: { type: 'boolean' },
        title: { type: 'string' },
        theme: { type: 'string' },
        language: { type: 'string' },
        slideCount: { type: 'integer' },
        outputDir: { type: 'string' },
        files: {
            type: 'object',
            properties: {
                html: { type: 'string' },
                pptx: { type: 'string' },
                json: { type: 'string' },
                handout: { type: 'string' },
            },
            additionalProperties: true,
        },
        htmlPath: { type: 'string' },
        pptxPath: { type: 'string' },
        jsonPath: { type: 'string' },
        handoutPath: { type: 'string' },
    },
    additionalProperties: true,
};
function oneText(text) {
    return [{ type: 'text', text }];
}
function renderThemes(value) {
    if (value.themes.length === 0)
        return oneText('dsh-ppt 没有可用主题。');
    const lines = value.themes.map((theme) => '- ' + theme.id + '：' + theme.name + '（' + theme.mood + '）｜适合：' + theme.bestFor +
        (theme.chromeStyle ? '｜骨架：' + theme.chromeStyle : '') + '｜' + (theme.dark ? '深色' : '浅色'));
    const summary = 'dsh-ppt 内置主题（共 ' + value.themes.length + ' 套，配 6 套差异化母版骨架）：\n\n' + lines.join('\n') + '\n\nppt_create 的 theme 参数可填其中的 id，或省略 / 填 auto 由智能导演按场景自动匹配（通用默认 consulting）。';
    if (value.preview) {
        return oneText(summary + '\n\n主题预览已写入：' + value.preview.htmlPath + '\nSVG 色板卡：' + value.preview.svgs.map((svg) => svg.path).join(' / '));
    }
    return oneText(summary + '\n\n想要并排对比：ppt_themes { preview: true, outputDir: "..." } 会生成 themes-preview.html 和每套主题的 SVG 色板卡。');
}
function renderAbsorb(value) {
    if (value.dirPath && typeof value.ingestedCount === 'number') {
        const items = Array.isArray(value.exemplars) ? value.exemplars : [];
        const lines = [
            'dsh-ppt 已批量扫描并吸收优质 PPTX 语料目录：' + value.dirPath + '（扫描 ' + (value.scanned ?? 0) + ' 份，成功吸收 ' + value.ingestedCount + ' 份' + (value.failedCount ? '，跳过 ' + value.failedCount + ' 份' : '') + '）',
            ...items.slice(0, 12).map((item) => `- ${item.id}（${item.file}）：${item.slotCount} 页槽位 ｜ 主题 ${item.theme} ｜ 骨架 ${item.chromeStyle}${item.rhythmScore !== null && item.rhythmScore !== undefined ? ` ｜ 节奏分 ${item.rhythmScore}` : ''}`),
            ...(items.length > 12 ? ['…其余范本已写入工作区 .dsh-ppt/exemplars.json'] : []),
            ...(items[0]?.id ? ['可直接调用 ppt_templates { exemplarId: ' + JSON.stringify(items[0].id) + ' } 查看逐页槽位契约，或 ppt_create { title: "...", content: "...", exemplar: ' + JSON.stringify(items[0].id) + ' } 一键按范本出稿。'] : []),
        ];
        return oneText(lines.join('\n'));
    }
    const brand = value.sanitizedBrand ?? {};
    const profile = value.narrativeProfile;
    const parts = [
        'dsh-ppt 已解析参考演示文稿' + (value.pptxPath ? '：' + value.pptxPath : '') + '（共 ' + (value.slideCount ?? 0) + ' 页）',
        '推荐内置主题：' + (value.recommendedTheme || 'consulting') + (value.recommendedChrome ? ' ｜ 推荐母版骨架：' + value.recommendedChrome : '') + (value.recommendedTableStyle ? ' ｜ 推荐表格规范：' + value.recommendedTableStyle : ''),
        '净化后品牌色板：主色 ' + (brand.primaryColor || '—') + (brand.secondaryColor ? ' ｜ 辅色 ' + brand.secondaryColor : '') + ' ｜ 背景 ' + (brand.backgroundColor || '—') + ' ｜ 文字 ' + (brand.textColor || '—') +
            (brand.fontFamily ? ' ｜ 正文字体 ' + brand.fontFamily : '') + (brand.headingFont ? ' ｜ 标题字体 ' + brand.headingFont : '') +
            (brand.coverMode === 'inverted-accent' ? ' ｜ 深色反白封面 (' + (brand.coverBg || brand.primaryColor || '') + ')' : '') +
            (brand.chromeStyle ? ' ｜ 骨架 ' + brand.chromeStyle : '') + (brand.logo ? ' ｜ 已提取母版 Logo' : ''),
        ...(value.slideSkeleton?.length ? ['提取页面骨架：' + value.slideSkeleton.slice(0, 8).map(s => `P${s.slideNumber}:${s.inferredLayout}${s.variant ? `[${s.variant}]` : ''}`).join(' → ') + (value.slideSkeleton.length > 8 ? ' …' : '')] : []),
        ...(typeof profile?.diagramRatio === 'number' ? ['专业图示页占比：' + Math.round(Number(profile.diagramRatio) * 100) + '%'] : []),
        ...(value.savedTastePath ? ['已持久化审美配方：' + value.savedTastePath] : []),
        ...(value.savedExemplarPath ? ['已持久化标杆范本契约：' + value.savedExemplarPath + (value.exemplar?.id ? '（exemplar: "' + value.exemplar.id + '"）' : '')] : []),
        ...(value.templateMaster && typeof value.templateMaster === 'object' ? [
            '已提取企业模板母版：' + String(value.templateMaster.mode || 'native-master') +
                '（4 角色 cover/section/content/closing · 自动安全留白区与对比度适配）',
        ] : []),
        '可直接调用 ppt_create { title: "...", content: "...", referencePptx: ' + JSON.stringify(value.pptxPath || '<参考文件.pptx>') + ', cloneStructure: true } 自动套用净化后的色板、母版骨架与版式序列' +
            (value.templateMaster ? '（加传 useTemplateMaster: true 即直出该企业原生母版）。' : '。'),
    ];
    return oneText(parts.join('\n'));
}
function renderCreate(value) {
    if (value.inspectOnly === true && typeof value.dossierMarkdown === 'string') {
        return oneText(value.dossierMarkdown);
    }
    const up = value.upgradeReport;
    const sr = (up?.selfRepair && typeof up.selfRepair === 'object') ? up.selfRepair : undefined;
    const srNote = sr && Number(sr.fixedCount || 0) > 0
        ? ' · 自检修复 ' + sr.fixedCount + ' 项（告警 ' + (sr.initialWarnings ?? 0) + '→' + (sr.finalWarnings ?? 0) + '）'
        : '';
    const seqNote = up?.resequenced ? ' · 标杆弧线重排' : '';
    const upgradeLine = up && (Number(up.promotedCount || 0) > 0 || Number(up.splitCount || 0) > 0 || Number(up.rescuedTitles || 0) > 0 || Number(up.brokenStreaks || 0) > 0 || Boolean(up.resequenced) || Number(sr?.fixedCount || 0) > 0)
        ? '\n智能升维补偿：版式升维 ' + (up.promotedCount ?? 0) + ' 页 · 拆分长文本墙 ' + (up.splitCount ?? 0) + ' 页 · 打断单调连页 ' + (up.brokenStreaks ?? 0) + ' 处 · 提炼结论标题 ' + (up.rescuedTitles ?? 0) + ' 页' + seqNote + srNote + (value.exemplar ? '（范本契约：' + value.exemplar + '）' : '')
        : (value.exemplar ? '\n标杆范本契约：' + value.exemplar : '');
    const evidenceLine = typeof value.evidenceCount === 'number' && value.evidenceCount > 0
        ? '\n事实溯源账本：已绑定 ' + value.evidenceCount + ' 条核验证据（SLOP-13 事实出处门禁已校验）'
        : '';
    const tmLine = value.templateMaster?.enabled
        ? '\n企业模板母版：已启用（模式 ' + value.templateMaster.mode + (value.templateMaster.sourceFile ? ' · 源模板 ' + value.templateMaster.sourceFile : '') + '）'
        : '';
    return oneText('dsh-ppt 已生成 ' + value.slideCount + ' 页' + (value.deliveryStatus === 'draft' ? '草稿（还有待填写内容，不能作为成品交付）' : '演示文稿') + '（主题 ' + value.theme + '，语言 ' + value.language + '）：\n' +
        '打开演示文稿：' + value.htmlPath + '\n' +
        '可直接修改的 PPTX：' + value.pptxPath + '\n' +
        '可继续编辑的项目：' + value.jsonPath + '\n' +
        (value.handoutPath ? '演讲讲义：' + value.handoutPath + '\n' : '') +
        (value.xlsxPath ? '配套 Excel 数据簿：' + value.xlsxPath + '\n' : '') +
        (value.docxPath ? '配套 Word 文档：' + value.docxPath + '\n' : '') +
        (value.memoPath ? '高管阅读备忘录：' + value.memoPath + '\n' : '') +
        (value.qaPrepPath ? '会前高管质询预案：' + value.qaPrepPath + '\n' : '') +
        (value.i18nPath ? '无损翻译槽位包：' + value.i18nPath + '\n' : '') +
        'HTML 双击即可放映；可点击上一页/下一页、输入页码，按 R 离线审阅批注，以及“检查与导出”定位问题或下载 PPTX。PPTX 可用 PowerPoint / WPS / Keynote 直接编辑。' +
        upgradeLine +
        tmLine +
        evidenceLine +
        (value.revision !== undefined ? '\n修订号：' + value.revision + '；可撤销修改：' + value.undoAvailable + '。用 ppt_edit 修改指定页，ppt_undo 撤销。' : '') +
        (value.quality ? '\n\n' + qualityText(value.quality) : ''));
}
function qualityText(value) {
    return '质量检查：' + value.errorCount + ' 个错误，' + value.warningCount + ' 个提醒。\n' +
        value.issues.slice(0, 12).map(issue => '第 ' + issue.slide + ' 页：' + issue.message + '；' + issue.suggestion).join('\n') +
        (value.issues.length > 12 ? '\n其余提醒请查看结构化结果。' : '') + '\n' + value.note;
}
function renderCheck(value) {
    return oneText(qualityText(value) + '\nPPTX 渲染：' + (value.verification?.pptxRender === 'rendered' ? '已核验当前文件的渲染输出' : '尚未验证') +
        '；视觉检查：需查看实际画面。' + (value.render?.message ? '\n' + value.render.message : '') +
        (value.render?.missingFonts?.length ? '\n缺失字体：' + value.render.missingFonts.join('、') + '。请替换为可用字体，重新生成并检查每页；解决前需标注字体问题。' : ''));
}
function renderPreview(value) {
    if (!value.ok)
        return oneText((value.message || 'PPTX 尚未渲染。') + (value.installationHint ? '\n' + value.installationHint : ''));
    return oneText('PPTX 已渲染 ' + value.slideCount + ' 页（' + value.backend + '）：\n' +
        (value.pngPaths?.length ? '逐页 PNG：\n' + value.pngPaths.slice(0, 6).join('\n') + (value.pngPaths.length > 6 ? '\n其余页面见结构化结果。' : '') + '\n' : '') +
        (value.pdfPath ? 'PDF：' + value.pdfPath + '\n' : '') + '渲染收据：' + value.receiptPath +
        '\n缺失字体：' + (value.missingFonts?.join('、') || '引擎未报告缺失字体') +
        (value.missingFonts?.length ? '\n请先替换为环境和目标机器可用字体，重新生成并渲染检查；解决前不能声称已验收。' : '') +
        '\n请查看实际画面，确认文字、图片和图表后再交付。原可编辑 PPTX 保留。');
}
function renderCite(value) {
    if (value.matchedCount === 0) {
        return oneText('dsh-cite 引文链接：未匹配到 [@citeKey] / [doi:...] 标记或指定文献' +
            (value.missingKeys.length ? '（未找到：' + value.missingKeys.join(', ') + '）' : '') +
            '，未修改工程文件。');
    }
    return oneText('dsh-cite 已链接 ' + value.matchedCount + ' 条已核验文献（' + value.citedKeys.join(', ') + '）' +
        (value.referencesSlideIndex ? '，已同步更新第 ' + value.referencesSlideIndex + ' 页参考文献' : '') +
        (value.missingKeys.length ? '；未匹配键：' + value.missingKeys.join(', ') : '') +
        (value.deck ? '。\n最新修订号：' + value.deck.revision + ' · PPTX：' + value.deck.pptxPath : '。'));
}
function renderRemotion(value) {
    return oneText('dsh-remotion 视频分镜工程已导出至：' + value.outputDir + '\n' +
        '分镜清单：' + value.storyboardPath + '\n' +
        '规格：' + value.slideCount + ' 页 · ' + value.fps + ' fps · 共 ' + value.totalFrames + ' 帧（约 ' + value.totalSeconds + ' 秒）\n' +
        '进入目录运行 npm install && npm run preview 或 npm run render 即可预览与渲染 MP4。');
}
function formatArtDirectorDigest(rec) {
    const ad = (rec.artDirector && typeof rec.artDirector === 'object') ? rec.artDirector : null;
    if (!ad)
        return '';
    const lines = [];
    if (typeof ad.directorPrompt === 'string' && ad.directorPrompt.trim()) {
        lines.push('## Art-Director Brief', ad.directorPrompt.trim());
    }
    const meta = [
        ad.recommendedTheme ? `theme: \`${ad.recommendedTheme}\`` : '',
        ad.altDarkTheme ? `altDark: \`${ad.altDarkTheme}\`` : '',
        ad.recommendedTaste ? `taste: \`${ad.recommendedTaste}\`` : '',
        ad.coverVariant ? `cover: \`${ad.coverVariant}\`` : '',
        ad.coverPattern ? `pattern: \`${ad.coverPattern}\`` : '',
        ad.motionProfile ? `motionProfile: \`${ad.motionProfile}\`` : '',
    ].filter(Boolean);
    if (meta.length)
        lines.push('Defaults: ' + meta.join(' | '));
    if (Array.isArray(ad.cadence) && ad.cadence.length) {
        lines.push('Cadence: ' + ad.cadence.map(String).join(' → '));
    }
    const gf = (ad.goldenFields && typeof ad.goldenFields === 'object') ? ad.goldenFields : null;
    if (gf) {
        lines.push('### Golden Field Cheat-Sheet');
        for (const [k, v] of Object.entries(gf)) {
            lines.push(`- ${k}: \`${String(v)}\``);
        }
    }
    return lines.join('\n');
}
function renderTemplates(value) {
    const rec = (value && typeof value === 'object') ? value : {};
    const adDigest = formatArtDirectorDigest(rec);
    if (typeof rec.planMarkdown === 'string' && rec.planMarkdown.trim()) {
        const parts = [rec.planMarkdown.trim()];
        if (adDigest)
            parts.push(adDigest);
        return oneText(parts.join('\n\n'));
    }
    if (typeof rec.promptGuide === 'string' && rec.promptGuide.trim()) {
        const parts = [rec.promptGuide.trim()];
        if (adDigest)
            parts.push(adDigest);
        if (Array.isArray(rec.fewShotSlides) && rec.fewShotSlides.length > 0 && !rec.promptGuide.includes('"layout"')) {
            parts.push('## Few-Shot Slides (compact)\n```json\n' + JSON.stringify(rec.fewShotSlides.slice(0, 4)) + '\n```');
        }
        return oneText(parts.join('\n\n'));
    }
    const templates = Array.isArray(rec.templates) ? rec.templates : [];
    const exemplars = Array.isArray(rec.exemplars) ? rec.exemplars : [];
    const sections = [];
    if (adDigest)
        sections.push(adDigest);
    if (templates.length > 0) {
        sections.push(`## Industry Blueprints (${templates.length})`, ...templates.map((t) => {
            const outline = Array.isArray(t.outline) ? t.outline.map(String).join(' → ') : '';
            return `- \`${String(t.id)}\` (${String(t.name ?? '')}, theme: \`${String(t.theme ?? 'consulting')}\`, persona: \`${String(t.persona ?? 'consulting')}\`): ${outline}`;
        }));
    }
    if (exemplars.length > 0) {
        sections.push(`## Gold Exemplars (${exemplars.length})`, ...exemplars.map((e) => {
            const slots = typeof e.slideCount === 'number' ? `${e.slideCount}p` : (Array.isArray(e.slots) ? `${e.slots.length}p` : '');
            const tasteNote = e.taste && !e.hasStyleRecipe ? `, taste: \`${String(e.taste)}\`` : '';
            return `- \`${String(e.id)}\` (${String(e.name ?? '')}${e.theme ? `, theme: \`${String(e.theme)}\`` : ''}${tasteNote}${slots ? `, ${slots}` : ''})`;
        }));
    }
    sections.push('Next: call `ppt_templates({ exemplarId: "<id>" })` for a slot-filling contract & few-shot JSON, or `ppt_templates({ topic: "<topic>" })` for Mode B research & storyboard planning.');
    return oneText(sections.join('\n\n'));
}
const imageObjectProperties = {
    src: { type: 'string', description: 'Local PNG/JPEG path relative to the session cwd, or image data URI. Embedded into all output files.' },
    alt: { type: 'string' },
    fit: { type: 'string', enum: ['contain', 'cover'] },
    focalPoint: { type: 'string', enum: ['center', 'top', 'bottom', 'left', 'right'], description: 'Smart crop focal anchor when fit is cover (e.g. "top" keeps portrait heads or top UI bars intact).' },
    caption: { type: 'string' },
};
const imageBriefSchema = {
    description: 'Optional Visual Brief collaboration slot (string prompt or structured { prompt, aspect, mood, safeZone }) for image/image-left/image-right slides awaiting a real generated/local photo.',
    oneOf: [
        { type: 'string' },
        {
            type: 'object',
            properties: {
                prompt: { type: 'string' },
                aspect: { type: 'string' },
                mood: { type: 'string' },
                safeZone: { type: 'string' },
                style: { type: 'string' },
            },
            additionalProperties: false,
        },
        { type: 'null' },
    ],
};
const imageSchema = { type: ['object', 'string', 'null'], properties: imageObjectProperties, additionalProperties: false };
const chartKinds = [
    'column', 'bar', 'stacked-column', 'stacked-bar', 'percent-column', 'percent-bar',
    'line', 'area', 'pie', 'doughnut', 'scatter', 'combo', 'waterfall',
];
const chartSchema = { type: ['object', 'null'], properties: {
        kind: { type: 'string', enum: chartKinds },
        categories: { type: 'array', items: { type: ['string', 'number'] } },
        series: { type: 'array', items: { type: 'object', properties: {
                    name: { type: 'string' },
                    values: { type: 'array', items: { type: ['number', 'string'] } },
                    chartKind: { type: 'string', enum: ['column', 'line', 'area'] },
                    secondaryAxis: { type: 'boolean' },
                }, required: ['name', 'values'], additionalProperties: false } },
        rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } }, description: 'Alternative: header row [category, series names], then category/value rows.' },
        unit: { type: 'string' }, caption: { type: 'string' }, source: { type: 'string' },
        highlight: {
            description: 'Focal bar/point highlight: 0-based category index, array of indices, or "max" | "last" | "none".',
            oneOf: [
                { type: 'integer' },
                { type: 'array', items: { type: 'integer' } },
                { type: 'string', enum: ['max', 'last', 'none'] },
            ],
        },
        spotlight: { type: 'boolean', description: 'Automatically dim non-focal bars and highlight the leading value.' },
        showGrowthCallout: { type: 'boolean', description: 'Render McKinsey-style first-to-last growth callout arc and badge.' },
        referenceLine: {
            type: 'object',
            properties: {
                value: { type: 'number' },
                label: { type: 'string' },
                color: { type: 'string' },
            },
            required: ['value'],
            additionalProperties: false,
            description: 'Dashed benchmark/target reference line across the chart plot.',
        },
        callout: {
            type: 'object',
            properties: {
                label: { type: 'string' },
                fromIndex: { type: 'integer' },
                toIndex: { type: 'integer' },
            },
            required: ['label'],
            additionalProperties: false,
            description: 'Explicit executive growth/bridge annotation badge linking two categories.',
        },
        showValues: { type: 'boolean' },
        totalIndices: { type: 'array', items: { type: 'integer' }, description: '0-based category indices treated as totals in waterfall charts.' },
    }, additionalProperties: false };
const brandProperties = {
    name: { type: 'string' }, primaryColor: { type: 'string' }, secondaryColor: { type: 'string' }, backgroundColor: { type: 'string' }, textColor: { type: 'string' },
    fontFamily: { type: 'string', description: 'One installed font family; choose a font available on the recipient computer.' },
    headingFont: { type: 'string', description: 'Optional distinct heading font family (e.g. Georgia or serif paired with sans body).' },
    coverMode: { type: 'string', enum: ['standard', 'inverted-accent'], description: 'Optional cover polarity override.' },
    coverBg: { type: 'string', description: 'Optional #RRGGBB cover background color when coverMode is inverted-accent.' },
    logo: { type: ['string', 'null'], description: 'Local PNG/JPEG logo path or data URI; null clears logo during edit.' }, footer: { type: 'string' },
    watermark: { type: 'string', description: 'Optional subtle corporate classification stamp rendered on content slides (e.g. "CONFIDENTIAL · 内部资料", max 48 chars).' },
    chromeStyle: {
        description: 'Master chrome skeleton override: ' + ALLOWED_CHROME_STYLES.join(' | ') + ' (or null to clear during edit).',
        oneOf: [
            { type: 'string', enum: ALLOWED_CHROME_STYLES },
            { type: 'null' },
        ],
    },
    cardMaterial: {
        description: 'Surface materiality: solid | frameless | glass | editorial-rule (or null to clear during edit).',
        oneOf: [
            { type: 'string', enum: ['solid', 'frameless', 'glass', 'editorial-rule'] },
            { type: 'null' },
        ],
    },
    iconMode: {
        description: 'Native vector icon mode on cards/KPIs: off | explicit | auto (or null to clear).',
        oneOf: [
            { type: 'string', enum: ['off', 'explicit', 'auto'] },
            { type: 'null' },
        ],
    },
    taste: {
        description: 'Curated Taste Recipe ID (mckinsey-partner | apple-keynote-dark | apple-keynote-light | swiss-editorial | linear-craft | ft-data-journal | nature-academic | oriental-zen) or saved workspace recipe ID.',
        oneOf: [
            { type: 'string' },
            { type: 'null' },
        ],
    },
};
const slideItemSchema = {
    type: 'object',
    properties: {
        tag: { type: 'string' }, badge: { type: 'string' },
        title: { type: 'string' }, label: { type: 'string', description: 'Optional alias for title/tag on KPI and card items.' },
        text: { type: 'string' }, body: { type: 'string' },
        bullets: { type: 'array', items: { type: 'string' } },
        value: { type: ['string', 'number'] },
        unit: { type: 'string' },
        delta: { type: 'string' },
        start: { type: 'number', description: '0-based start column/slot index for gantt bars.' },
        span: { type: 'number', description: 'Column span width (>=0; 0 or milestone:true renders a diamond milestone) for gantt bars.' },
        milestone: { type: 'boolean' },
        role: { type: 'string', description: 'Role/title badge for org/team cards.' },
        conversion: { type: 'string', description: 'Stage conversion rate badge for funnel/flywheel process steps.' },
        icon: { type: 'string', description: 'Native vector icon name (e.g. rocket, shield, cpu, trending-up, coins, cloud, bot, spark, target, users, or "auto").' },
        avatar: { type: 'string', description: 'Optional monogram or portrait label for team cards.' },
        x: { type: 'number', description: 'Horizontal coordinate (0-100) for quadrant/bubble-matrix items.' },
        y: { type: 'number', description: 'Vertical coordinate (0-100) for quadrant/bubble-matrix items.' },
        size: { type: 'number', description: 'Relative bubble size weight for quadrant/bubble-matrix items.' },
        before: { type: 'number', description: 'Baseline/before numeric value for dumbbell/slope comparison items.' },
        after: { type: 'number', description: 'Target/after numeric value for dumbbell/slope comparison items.' },
        actual: { type: 'number', description: 'Actual numeric progress value for gauge/bullet-chart items.' },
        target: { type: 'number', description: 'Target threshold numeric value for gauge/bullet-chart items.' },
        max: { type: 'number', description: 'Maximum scale ceiling for gauge/bullet-chart items.' },
        status: { type: 'string', enum: ['positive', 'negative', 'warning', 'neutral', 'accent'] },
        tone: { type: 'string', enum: ['positive', 'negative', 'warning', 'neutral', 'accent'] },
    },
    additionalProperties: false,
};
const exportKinds = ['xlsx', 'docx', 'qa-prep', 'memo', 'social-carousel', 'subtitles', 'handout', 'one-pager', 'i18n'];
const slideLayouts = [
    'cover', 'agenda', 'section', 'bullets', 'statement', 'quote',
    'kpi', 'cards', 'comparison', 'matrix', 'process', 'callout',
    'gantt', 'architecture', 'harvey', 'tam', 'org',
    'marimekko', 'sankey', 'swot',
    'mockup', 'code', 'quadrant', 'radar', 'dumbbell', 'heatmap',
    'device', 'browser', 'mobile', 'snippet', 'bubble-matrix', 'magic-quadrant', 'spider', 'slope', 'heat-matrix',
    'map', 'world-map', 'china-map', 'geo-map', 'isometric', 'iso-stack', 'iso-layers', '3d-stack', 'iso-pillars',
    'issue-tree', 'mece', 'logic-tree', 'treemap', 'rect-map', 'budget-map', 'gauge', 'bullet-chart', 'okr-gauge', 'pricing', 'tiers', 'packages',
    'table', 'closing', 'image', 'image-left', 'image-right',
    'chart', 'chart-split', 'gallery', 'waterfall', 'flywheel',
    'bento', 'pillars', 'exec-summary', 'timeline', 'steps', 'layers', 'funnel', 'chevron', 'value-chain', 'porter', 'mekko', 'swot-matrix',
    'issue-action', 'before-after', 'matrix-2x2', 'kpi-grid', 'scorecard',
    'formula-callout', 'takeaways', 'gallery-grid', 'ablation-compare', 'roadmap', 'swimlane', 'team',
    'mermaid', 'flowchart', 'sequence', 'sequence-diagram',
];
const templateIds = [
    'weekly', 'defense', 'project', 'pitch',
    'consulting', 'keynote', 'gov-report', 'workshop',
    'architecture-review', 'financial-earnings', 'medical-case', 'postmortem',
    'marketing-campaign', 'promotion-review', 'legal-compliance', 'creative-lookbook',
    'quarterly-okr', 'product-prd', 'vc-daylight', 'industry-research',
];
const tableStyles = ['consulting', 'booktabs', 'minimal', 'banded', 'harvey'];
const slideProperties = {
    layout: { type: 'string', enum: slideLayouts },
    variant: { type: 'string', description: 'Layout sub-variant, e.g. keynote-glow|editorial-grid|architectural|split-bleed (cover), agenda (section), spotlight|frameless|grid (kpi), pillars|bento|bento-hero|frameless|exec-summary (cards), versus|before-after|do-dont|issue-action (comparison), steps|timeline|layers|funnel|flywheel (process), quarters|months|weeks|swimlane (gantt), layered|platform (architecture), concentric (tam), tree|team (org), framed|split-bleed (image-left/right), chart-left|chart-right (chart-split).' },
    chrome: { type: 'string', enum: ALLOWED_CHROME_STYLES, description: 'Optional per-slide master chrome skeleton override.' },
    cardMaterial: { type: 'string', enum: ['solid', 'frameless', 'glass', 'editorial-rule'], description: 'Optional per-slide card surface materiality.' },
    iconMode: { type: 'string', enum: ['off', 'explicit', 'auto'], description: 'Optional per-slide native vector icon badge mode.' },
    reveal: { type: 'string', enum: ['step', 'all'], description: 'Progressive whole-card step-by-step click reveal choreography ("step") on kpi/cards/comparison/process/isometric/matrix/issue-tree/pricing/gauge slides (groups card surface + child text/values/icons via withEffect in PPTX, auto-expanded in embedded workbench preview).' },
    transition: { type: 'string', enum: ['fade', 'push', 'wipe', 'cover', 'cut', 'none'], description: 'Optional per-slide native PPTX <p:transition> & HTML transition override (fade | push | wipe | cover | cut | none).' },
    title: { type: 'string' }, subtitle: { type: 'string' }, kicker: { type: 'string' },
    takeaway: { type: 'string', description: 'Bottom key-takeaway synthesis banner.' },
    source: { type: 'string', description: 'Bottom-left data/citation source line.' },
    evidenceIds: { type: 'array', items: { type: 'string' }, description: 'Evidence ledger IDs cited on this slide (e.g. ["E1", "E2"]); automatically populates clean source footer & full speaker-notes provenance.' },
    text: { type: 'string' },
    formula: { type: 'string', description: 'LaTeX math expression rendered as native Office Math (<m:oMath>) in PPTX and MathML in HTML (e.g. on callout slides with variant: "formula").' },
    mermaid: { type: 'string', description: 'Mermaid flowchart or sequenceDiagram code compiled into native editable PowerPoint shapes & attached connectors in PPTX and SVG in HTML.' },
    code: { type: 'string', description: 'Source code snippet for code slides with multi-color syntax highlighting in HTML and native Consolas OOXML runs in PPTX.' },
    language: { type: 'string', description: 'Programming language tag for code slides (e.g. typescript, python, sql, bash, go, rust, json, yaml).' },
    filename: { type: 'string', description: 'Optional file path or window title for code/mockup slides.' },
    url: { type: 'string', description: 'Optional browser URL displayed inside mockup[browser] address bar.' },
    coverPattern: { type: 'string', enum: ['dots', 'grid', 'rings', 'waves', 'isometric-mesh', 'editorial-arcs'], description: 'Optional subtle procedural editorial vector artwork pattern on cover slides.' },
    imageBrief: imageBriefSchema,
    xLabel: { type: 'string', description: 'Horizontal axis label for quadrant/bubble-matrix slides.' },
    yLabel: { type: 'string', description: 'Vertical axis label for quadrant/bubble-matrix slides.' },
    notes: { type: 'string' },
    activeIndex: { type: 'integer' },
    tableStyle: { type: 'string', enum: tableStyles },
    bullets: { type: 'array', items: { type: 'string' } },
    items: { type: 'array', items: slideItemSchema, description: 'Structured sub-elements for kpi, cards, comparison, matrix, process, callout, gantt, architecture, tam, org, mockup, code, quadrant, radar, dumbbell, issue-tree, treemap, gauge, pricing, map, isometric, or chart-split.' },
    columns: { type: 'array', items: { type: 'string' }, description: 'Time-header labels (string[]) for gantt slides (e.g. ["Q1","Q2","Q3","Q4"]).' },
    quadrants: { type: 'array', items: { type: 'string' }, description: '4 corner labels (string[4]) for quadrant bubble charts.' },
    rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } } },
    image: imageSchema,
    images: { type: 'array', items: { oneOf: [{ type: 'object', properties: imageObjectProperties, additionalProperties: false }, { type: 'string' }] } },
    chart: chartSchema,
    visual: {
        type: 'object',
        properties: {
            titleSize: { type: 'integer' },
            bodySize: { type: 'integer' },
            chartLabelSize: { type: 'integer' },
            density: { type: 'string', enum: ['compact', 'balanced', 'airy'] },
            tableStyle: { type: 'string', enum: tableStyles },
        },
        additionalProperties: false,
    },
};
const projectParameters = {
    deckPath: { type: 'string', required: true, description: 'Path to a dsh-ppt .json project, relative to this session cwd or absolute. Arbitrary external PPTX editing is not supported.' },
    expectedRevision: { type: 'integer', description: 'Use revision returned by ppt_create/ppt_check to prevent overwriting another edit.' },
};
const sourceProperties = {
    id: { type: 'string', description: 'Letters and digits, starting with a letter; unique ID.' }, name: { type: 'string' },
    format: { type: 'string', enum: ['csv', 'tsv', 'text'] }, content: { type: 'string', description: 'CSV/TSV or text content, combined sources at most 1 MiB.' },
    path: { type: 'string', description: 'Explicit local CSV/TSV/TXT/Markdown import path, relative to session cwd. Embedded once; no file watcher.' },
    kind: { type: 'string', enum: ['table', 'text'] }, rows: { type: 'array', items: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'number' }] } } }, text: { type: 'string' },
};
const metricProperties = {
    id: { type: 'string' }, label: { type: 'string' }, kind: { type: 'string', enum: ['source', 'input', 'formula'] },
    source: { type: 'object', properties: { sourceId: { type: 'string' }, cell: { type: 'string', description: 'A1 to Z500; first CSV row counts as row 1.' }, line: { type: 'integer', description: '1-based text line.' }, numberIndex: { type: 'integer', description: '0-based numeric token on that line.' } }, required: ['sourceId'] },
    value: { type: 'number' }, min: { type: 'number' }, max: { type: 'number' }, step: { type: 'number' }, note: { type: 'string', description: 'Explain the user assumption; do not invent factual provenance.' },
    formula: { type: 'string', description: 'Metric IDs, + - * / % **, parentheses and min/max/sum/abs/floor/ceil/round only. No JS property access or I/O.' },
    format: { type: 'object', properties: { style: { type: 'string', enum: ['number', 'percent'] }, digits: { type: 'integer' }, unit: { type: 'string' } } },
};
const evidenceEntrySchema = {
    type: 'object',
    properties: {
        id: { type: 'string', description: 'Short uppercase evidence ID such as E1, E2, E3.' },
        claim: { type: 'string', description: 'Verified factual claim or quantitative metric.' },
        source: { type: 'string', description: 'Primary publisher, official report, filing, or paper name (never vague placeholders like "internet" or "网络整理").' },
        date: { type: 'string', description: 'Publication date or reporting period (e.g. "2025-Q4", "2026-03").' },
        scope: { type: 'string', description: 'Geographic/segment scope or statistical definition (e.g. "Global", "中国大陆", "乘用车口径").' },
        url: { type: 'string', description: 'Optional verified http:// or https:// source URL (stored in speaker notes & handout).' },
        confidence: { type: 'string', enum: ['verified', 'estimated', 'conflicting', 'unverified'], description: 'Fact-check verification status (default "verified").' },
        origin: { type: 'string', enum: ['local-file', 'web-research'], description: 'Provenance origin separating user local materials ("local-file") from external authoritative research ("web-research").' },
        tier: { type: 'integer', description: 'Authoritative source credibility tier: 1 (Official/Gov/Filing/Peer-Reviewed), 2 (Analyst/Research Institute), 3 (Media/UGC).' },
        claimType: { type: 'string', enum: ['actual', 'forecast', 'policy', 'benchmark'], description: 'Distinguishes realized actuals from forward projections ("forecast") or policy/benchmark figures.' },
        note: { type: 'string', description: 'Optional methodology caveat or cross-check discrepancy note.' },
    },
    required: ['claim', 'source'],
    additionalProperties: false,
};
/** Assemble presentation schemas, rendering and the session-aware executors. */
export function buildPptTools(config) {
    const executors = createPptExecutors(config);
    return [
        {
            name: 'ppt_themes',
            description: 'List the 24 built-in visual themes of dsh-ppt (paired with 6 distinct master chrome skeletons: id, name, mood, best-for, chromeStyle, palette) before building a deck. Pass preview: true with outputDir to also write a self-contained theme gallery HTML plus one SVG palette card per theme. Use a theme id (or "auto") as the theme argument of ppt_create. 中文：列出 dsh-ppt 内置 24 套大师主题与 6 套差异化母版骨架；传 preview: true + outputDir 会额外生成主题对比页和每套主题的 SVG 色板卡。',
            parameters: compileParameters({
                lang: { type: 'string', description: 'Theme description language: zh (default), en, or bilingual.' },
                preview: { type: 'boolean', description: 'Write a theme gallery HTML and one SVG palette card per theme into outputDir. Default false (list only).' },
                outputDir: { type: 'string', description: 'Directory for preview files when preview is true. Default: session working directory (or the plugin outputDir config).' },
                overwrite: { type: 'boolean', description: 'Overwrite existing preview files instead of adding a numeric suffix. Default false.' },
            }),
            output: {
                schema: themesResultSchema,
                render: (_args, value) => renderThemes(value),
            },
            execute: executors.themes,
        },
        {
            name: 'ppt_absorb',
            description: 'Inspect a local reference .pptx file OR batch-ingest a whole folder of curated/GitHub/corporate .pptx decks (corpusDir) offline via @office-kit/pptx. Extracts theme palette, fonts, master logo, chrome skeleton geometry, deep Taste Recipe, and reusable Slot-Filling Exemplar contracts (saved to .dsh-ppt/exemplars.json and .dsh-ppt/taste-recipes.json). 中文：只读深度吸收单份参考 .pptx 或批量投喂整个优质 .pptx 目录（corpusDir），自动过滤隐藏说明页、完成 WCAG 对比度净化，并沉淀为可复用的标杆范本契约与审美配方。',
            parameters: compileParameters({
                pptxPath: { type: 'string', required: true, description: 'Local reference .pptx file path OR local directory of .pptx files to batch-ingest (relative to session cwd or absolute; read-only).' },
                corpusDir: { type: 'string', description: 'Optional explicit directory path of curated/GitHub/corporate .pptx files to batch-ingest into .dsh-ppt/exemplars.json & .dsh-ppt/taste-recipes.json (you may also pass a directory directly via pptxPath).' },
                limit: { type: 'integer', description: 'Max number of .pptx files to ingest when batch-ingesting a directory (default 20, max 40).' },
                extractLogo: { type: 'boolean', description: 'Extract embedded master/cover logo as a PNG/JPEG data URI into sanitizedBrand.logo when present (default true).' },
                extractMaster: { type: 'boolean', description: 'Opt-in: extract 4-role corporate template master (cover/section/content/closing, safeInsets, contrast & native slideMaster package; default false).' },
                templateMasterMode: { type: 'string', enum: ['native-master', 'overlay'], description: 'Master export mode when extractMaster is true: native-master (default, editable slideMaster) or overlay.' },
                saveTasteAs: { type: 'string', description: 'Optional ID to save the absorbed deep aesthetic StyleRecipe into workspace .dsh-ppt/taste-recipes.json for one-click reuse via taste.' },
                tasteName: { type: 'string', description: 'Optional display name when saving the absorbed StyleRecipe.' },
                saveExemplarAs: { type: 'string', description: 'Optional ID to save the absorbed slide skeleton & brand DNA as a reusable Slot-Filling Exemplar in workspace .dsh-ppt/exemplars.json (reusable via exemplar).' },
                exemplarName: { type: 'string', description: 'Optional display name when saving the absorbed Exemplar.' },
                saveBrandKit: { type: 'boolean', description: 'Persist the absorbed corporate palette, fonts, logo & chrome as workspace locked .dsh-ppt/brand-kit.json (SLOP-14 compliance lock).' },
                brandKitName: { type: 'string', description: 'Optional corporate brand kit display name when saveBrandKit is true.' },
                watermark: { type: 'string', description: 'Optional subtle content-slide classification watermark locked into the brand kit (e.g. "CONFIDENTIAL · 内部资料").' },
                forbiddenTerms: { type: 'array', items: { type: 'string' }, description: 'Optional corporate compliance forbidden terms scanned automatically by SLOP-14.' },
                preferredSources: { type: 'array', items: { type: 'string' }, description: 'Optional corporate/industry trusted authoritative domains or publisher names promoted to Tier 1 in research query packs and SLOP-13.' },
                blockedDomains: { type: 'array', items: { type: 'string' }, description: 'Optional domains blacklisted as low-authority noise sources in research queries and SLOP-13.' },
            }),
            output: {
                schema: { type: 'object', additionalProperties: true },
                render: (_args, value) => renderAbsorb(value),
            },
            execute: executors.absorb,
        },
        {
            name: 'ppt_create',
            description: 'Generate a standalone HTML slideshow, editable 16:9 PPTX and JSON project from prepared Markdown or structured slides. ART DIRECTOR DIRECTIVE: Never produce bland text-only bullet walls or barren default covers; prefer bright high-craft themes (stripe-craft / consulting / keynote-light / venture-daylight) + taste recipe + coverVariant/coverPattern + >=3 visual diagram archetypes, keeping pure-text filler slides <=20%. For open-ended demo prompts ("make any cool PPT"), craft an ambitious concept deck labeled "示意数据/Illustrative Data" rather than retreating to text platitudes (for real external research, still use Mode B/C evidence[]). Supports 24 themes, 6 chrome skeletons, 20 Gold Exemplars, 41 native editable layouts (+53 aliases), whole-card click reveal animations, per-slide transitions, SLOP-01..15 gates & reverse exports. 中文：高品味直出（优先明亮现代主题 + 品味配方 + 多图谱节奏；开放命题可标注示意数据展现视觉实力，真实调研严守证据账本 SLOP-13）。',
            parameters: compileParameters({
                title: { type: 'string', required: true, description: 'Deck title (used for the cover and file names).' },
                content: { type: 'string', description: 'Markdown content: # cover title, ## slides, -/* bullets (supports **bold** lead-ins), | ... | tables, > quotes, > [!TAKEAWAY] bottom summary bar, ::: kpi|cards|comparison|process|matrix|callout|gantt|architecture|harvey|tam|org blocks, and <!-- 备注: ... --> speaker notes. Required unless slides or template is provided.' },
                theme: { type: 'string', description: 'Visual theme id: auto (default: Scenario Auto-Director picks optimal theme & chrome) or ' + ALLOWED_THEME_IDS.join(' / ') + '. See ppt_themes.' },
                taste: { type: 'string', description: 'Curated Aesthetic Taste Recipe ID (mckinsey-partner | apple-keynote-dark | apple-keynote-light | swiss-editorial | linear-craft | ft-data-journal | nature-academic | oriental-zen) or a workspace-absorbed custom recipe ID.' },
                exemplar: { type: 'string', description: 'Curated Gold Exemplar ID ("auto" to match best of 20 curated + workspace exemplars; built-in 20: mckinsey-strategy | sequoia-pitch | stripe-product-launch | quarterly-exec-review | tech-arch-rfc | academic-defense | enterprise-proposal | gov-institutional | mckinsey-evolution | luxury-budget-review | swiss-bauhaus-workshop | dark-stage-investor | blueprint-ai-factory | warm-brand-story | ted-storytelling-keynote | msft-enterprise-discovery | daylight-earnings-research | okr-performance-review | quiet-canvas-keynote | medical-clinical-course) or workspace-absorbed ID. Inherits optimal theme, palette/taste DNA & visual cadence.' },
                alignOrder: { type: 'boolean', description: 'Re-sequence disordered draft slides to follow the active exemplar narrative arc (cover → thesis/KPI → problem → solution → quantitative proof → roadmap → closing) while preserving chapter boundaries. Default false.' },
                autoUpgrade: { type: 'boolean', description: 'Run deterministic Weak-LLM Compensator, evidence-anchored Action-Title synthesizer & Zero-LLM Self-Repair Loop (fixes title overflow, bullet walls, card/table overload, pie spaghetti, missing chart spotlight/takeaways, SLOP-01..12 before commit). Default true; set false to preserve raw slides verbatim.' },
                persona: { type: 'string', enum: ['auto', 'consulting', 'tech-pitch', 'academic', 'gov-exec', 'education', 'editorial'], description: 'Optional scenario/audience persona for Auto-Art-Direction, layout rhythm promotion, and table/chart styling. Default auto.' },
                referencePptx: { type: 'string', description: 'Optional local reference .pptx path; absorbs its sanitized palette, CJK/Latin fonts, chrome skeleton, and master logo before applying explicit brand overrides.' },
                useTemplateMaster: { type: 'boolean', description: 'Opt-in: apply corporate template master layer (with referencePptx or workspace brand-kit; default false for referencePptx, pass false to opt out of brand-kit master).' },
                templateMasterMode: { type: 'string', enum: ['native-master', 'overlay'], description: 'Corporate template master mode: native-master (default, preserves editable PPTX slideMaster) or overlay.' },
                cloneStructure: { type: 'boolean', description: 'When referencePptx is provided, align generated slide archetypes and master chrome skeleton with the absorbed reference slideSkeleton[] where compatible (default false).' },
                smartLayout: { type: 'boolean', description: 'Enable or disable automatic multi-archetype Markdown layout promotion on >=4-section decks. Default true in async tool mode.' },
                lang: { type: 'string', description: 'UI language of the generated player: zh (default), en, or bilingual. Content language is whatever you write.' },
                motion: { type: 'string', enum: ['on', 'off'], description: 'Slide transitions plus bullet entrance animations: on (default) or off for a fully static deck.' },
                motionProfile: { type: 'string', enum: ['subtle', 'executive', 'keynote'], description: 'Optional native PPTX transition profile: subtle (fast fade), executive (med fade), or keynote (push).' },
                exports: { type: 'array', items: { type: 'string', enum: exportKinds }, description: 'Optional extra companion deliverables written alongside the 3-file core trio: xlsx (reverse Excel workbook), docx (Word report), qa-prep (executive Q&A defense sheet), memo (narrative memo), i18n (lossless translation bundle), handout, one-pager, social-carousel, subtitles.' },
                mergeSources: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            deckPath: { type: 'string', description: 'Path to an existing dsh-ppt .json project to cherry-pick slides from.' },
                            slides: { type: 'array', items: { oneOf: [{ type: 'integer' }, { type: 'string' }] }, description: 'Optional 1-based slide numbers or slide IDs to pick from deckPath.' },
                            bankIds: { type: 'array', items: { type: 'string' }, description: 'Optional slide bank entry IDs from .dsh-ppt/slide-bank.json.' },
                        },
                        additionalProperties: false,
                    },
                    description: 'Compose a unified new deck from 2+ existing .json projects and/or workspace slide-bank entries with SHA-256 asset dedup and collision-free [E#] evidence remapping.',
                },
                slides: { type: 'array', items: { type: 'object', properties: slideProperties, additionalProperties: true }, description: 'Structured slides across 30+ native layouts & pro diagrams (cover, agenda, section, bullets, kpi, cards, comparison, matrix, process, callout, gantt, architecture, harvey, tam, org, marimekko, sankey, swot, value-chain, mockup, code, quadrant, radar, dumbbell, heatmap, mermaid, statement, quote, table, chart, chart-split, waterfall, image, image-left, image-right, closing) with items[], columns[], takeaway, source, chrome, tableStyle (consulting|booktabs|minimal|banded|harvey), local images, and 13 chart kinds.' },
                template: { type: 'string', enum: templateIds, description: 'Industry blueprint from ppt_templates (20 blueprints). Provide finished content/slides following its outline; template alone creates an unfilled draft.' },
                brand: { type: 'object', properties: brandProperties, additionalProperties: false, description: 'Shared brand: #RRGGBB primary/background/text colors, fontFamily, logo, footer, and chromeStyle (' + ALLOWED_CHROME_STYLES.join('|') + '). Applied to HTML and PPTX.' },
                targetMinutes: { type: 'number', description: 'Optional target speaking duration in minutes for pace budgeting.' },
                dataModel: { type: 'object', properties: { schemaVersion: { type: 'integer', enum: [1] }, sources: { type: 'array', items: { type: 'object', properties: sourceProperties, required: ['id'] } }, metrics: { type: 'array', items: { type: 'object', properties: metricProperties, required: ['id', 'kind'] } } }, additionalProperties: false, description: 'Optional explicit lineage and what-if model. Use with structured slides containing {{metricId}} in text/items/takeaway/tables or an exact token as chart values. Source facts reference a real cell or text line; assumptions require value/min/max/step. Formulas compute derived metrics. HTML offers live sliders; PPTX includes confirmed static values, formulas and assumptions in speaker notes. Leave absent for ordinary finished decks.' },
                evidence: { type: 'array', items: evidenceEntrySchema, description: 'Structured verified Evidence Ledger collected via external search & fact-checking. Automatically binds [E#] / evidenceIds to clean slide source footers, detailed speaker-notes provenance blocks, handout ledger table, and SLOP-13 fact-hygiene auditing.' },
                evidenceAppendix: { type: 'boolean', description: 'When evidence[] is provided, automatically insert a clean booktabs "Sources & Fact-Verification Ledger" appendix slide before the closing slide (default false).' },
                useBrandKit: { type: 'boolean', description: 'Automatically apply workspace .dsh-ppt/brand-kit.json corporate brand lock & SLOP-14 compliance gate when present (default true; pass false to opt out).' },
                outputDir: { type: 'string', description: 'Directory to write the files into. Default: session working directory (or the plugin outputDir config).' },
                fileName: { type: 'string', description: 'Base file name for the three artifacts. Default: sanitized deck title.' },
                overwrite: { type: 'boolean', description: 'Replace an existing same-name HTML/PPTX/JSON trio. Default false: choose a unique numeric suffix instead.' },
            }),
            output: {
                schema: createResultSchema,
                render: (_args, value) => renderCreate(value),
            },
            execute: executors.create,
        },
        {
            name: 'ppt_templates',
            description: 'List all 20 industry blueprints, 20 Gold Exemplars, AND return a tailored Built-in Art-Director Prompt + Golden Field Cheat-Sheet (so you never need to inspect engine source code). Call first for exemplarId Slot-Filling Contract / Few-Shot JSON, or topic Zero-Material Research & Storyboard Planning. 中文：获取内置「首席艺术总监导演词 + 黄金字段速查卡」、20 套行业蓝图与 20 套标杆范本；传入 exemplarId 取槽位契约与 Few-Shot JSON，或传入 topic 生成零资料 3 轮调研与分镜方案。',
            parameters: compileParameters({
                lang: { type: 'string', description: 'zh / en / bilingual, default zh.' },
                exemplarId: { type: 'string', description: 'Optional curated or workspace exemplar ID (20 built-in incl. mckinsey-strategy, sequoia-pitch, stripe-product-launch, quarterly-exec-review, tech-arch-rfc, academic-defense, enterprise-proposal, gov-institutional, mckinsey-evolution, luxury-budget-review, swiss-bauhaus-workshop, dark-stage-investor, blueprint-ai-factory, warm-brand-story, ted-storytelling-keynote, msft-enterprise-discovery, daylight-earnings-research, okr-performance-review, quiet-canvas-keynote, medical-clinical-course) to return its slot-filling contract, promptGuide & fewShotSlides.' },
                topic: { type: 'string', description: 'Optional presentation topic for Zero-Material Research & Storyboard Planning: matches best Gold Exemplar, generates 3-round search & fact-check checklist, diagnoses missing quantitative evidence slots, and returns user-ready planMarkdown.' },
                persona: { type: 'string', enum: ['auto', 'consulting', 'tech-pitch', 'academic', 'gov-exec', 'education', 'editorial'], description: 'Optional audience/scenario persona when planning with topic.' },
                evidence: { type: 'array', items: evidenceEntrySchema, description: 'Optional already-collected Evidence Ledger entries when planning with topic, used to map [E#] bindings and detect remaining quantitative data gaps.' },
            }),
            output: {
                schema: { type: 'object', additionalProperties: true },
                render: (_args, value) => renderTemplates(value),
            },
            execute: executors.templates,
        },
        {
            name: 'ppt_edit',
            description: 'Modify selected slides, switch visual theme, absorb a reference .pptx brand, or append/reorder/duplicate/remove pages in an existing dsh-ppt JSON project, preserving other pages and stable IDs. Regenerates the HTML/PPTX/JSON trio atomically and stores undo history. Use ppt_check first and expectedRevision. 中文：按页码或 ID 修改指定页、切换整套主题、吸收参考 PPTX 风格或增删重排页面，其他页不变，支持撤销。',
            parameters: compileParameters({ ...projectParameters,
                saveAs: { type: 'boolean', description: 'Save a new uniquely named trio, leaving the originals untouched. Rebuilds from JSON; does not import external Office edits. Required for legacy projects or externally changed outputs.' },
                edits: { type: 'array', items: { type: 'object', properties: { slide: { type: ['integer', 'string'], description: '1-based page number or stable slide ID' }, patch: { type: 'object', properties: slideProperties, additionalProperties: false } }, required: ['slide', 'patch'], additionalProperties: false } },
                order: { type: 'array', items: { type: 'string' }, description: 'Reorder pages using every stable slide ID exactly once. May be used alone or together with edits; one undo restores the previous content and order.' },
                duplicate: { type: 'array', items: { type: ['integer', 'string'] }, description: 'Copy selected existing slides immediately after their originals, including images/charts/notes. References are 1-based page numbers or stable IDs from before this edit. Copies get new IDs; undo restores the previous deck.' },
                remove: { type: 'array', items: { type: ['integer', 'string'] }, description: 'Remove selected slides by their original 1-based page number or stable ID. At least one page must remain. A slide cannot be copied and removed in the same edit.' },
                append: { type: 'array', items: { type: 'object', properties: slideProperties, additionalProperties: false }, description: 'Append 1–5 new structured slides at the end of the deck in one undoable operation.' },
                theme: { type: 'string', description: 'Optional built-in theme id (' + ALLOWED_THEME_IDS.join(' / ') + ') to restyle the entire project atomically (undoable).' },
                taste: {
                    type: ['string', 'null'],
                    description: 'Apply a Curated or Absorbed Taste Recipe ID (mckinsey-partner | apple-keynote-dark | apple-keynote-light | swiss-editorial | linear-craft | ft-data-journal | nature-academic | oriental-zen) to restyle covers, materiality, rhythm & charts atomically, or null to clear.',
                },
                referencePptx: { type: 'string', description: 'Optional local reference .pptx path to absorb sanitized palette/fonts/logo and chrome skeleton onto this project (undoable).' },
                useTemplateMaster: { type: 'boolean', description: 'Toggle corporate template master on/off (with referencePptx, existing deck master, or workspace brand-kit; undoable).' },
                templateMasterMode: { type: 'string', enum: ['native-master', 'overlay'], description: 'Switch active corporate template master mode between native-master and overlay (undoable).' },
                brand: { type: ['object', 'null'], properties: brandProperties, additionalProperties: false, description: 'Merge shared branding. null clears all branding. Empty footer clears footer; logo:null clears logo.' },
                targetMinutes: { type: ['number', 'null'], description: 'Optional target speaking duration in minutes for pace budgeting (null clears).' },
                remixPreset: { type: 'string', enum: ['exec-5min', 'board-brief', 'sales-pitch'], description: 'Multi-audience compression remix preset (exec-5min: 6 slides / board-brief: 8 slides / sales-pitch: 7 slides). Preserves omitted takeaways in speaker notes and defaults saveAs to true.' },
                motionProfile: { type: ['string', 'null'], description: 'Optional native PPTX transition profile (subtle | executive | keynote, or null to clear).' },
                exports: { type: 'array', items: { type: 'string', enum: exportKinds }, description: 'Optional extra companion exports to write: xlsx, docx, qa-prep, memo, i18n, handout, one-pager, social-carousel, subtitles.' },
                saveToBank: {
                    type: 'object',
                    properties: {
                        slide: { oneOf: [{ type: 'integer' }, { type: 'string' }], description: '1-based slide number or slide ID to save into .dsh-ppt/slide-bank.json.' },
                        bankId: { type: 'string' },
                        name: { type: 'string' },
                        tags: { type: 'array', items: { type: 'string' } },
                    },
                    required: ['slide'],
                    additionalProperties: false,
                    description: 'Bookmark a golden slide (with its embedded assets & evidence) into workspace .dsh-ppt/slide-bank.json for cross-deck reuse.',
                },
                translations: { type: ['object', 'array'], items: { type: 'object', additionalProperties: true }, additionalProperties: true, description: 'Lossless translation bundle (from exports:["i18n"] or per-slide array) applied in-place while preserving 100% of layouts, charts, images, and evidence.' },
                bilingualMode: { type: 'boolean', description: 'When applying translations, keep original + translated copy side-by-side in bilingual mode instead of replacing.' },
                targetLang: { type: 'string', enum: ['zh', 'en', 'bilingual'], description: 'Optional target UI language when applying translations.' },
            }),
            output: { schema: createResultSchema, render: (_args, value) => renderCreate(value) },
            execute: executors.edit,
        },
        {
            name: 'ppt_data',
            description: 'Preview or confirm source/assumption changes in a data-enabled project. Preview first; inspect affected slides and before/after values, then apply with confirmed:true, exact previewToken and expectedRevision. Default saves an undoable new copy. HTML remains interactive; PPTX is a confirmed static snapshot. Never invent provenance or silently treat assumptions as facts. 中文：预览来源更新或推演参数的影响，确认后保存可撤销副本；只允许更改声明的假设。',
            parameters: compileParameters({ ...projectParameters,
                action: { type: 'string', enum: ['preview', 'apply'], required: true },
                parameters: { type: 'object', additionalProperties: true, description: 'Declared input metric IDs to numeric values only.' },
                sourceUpdates: { type: 'array', items: { type: 'object', properties: sourceProperties, required: ['id'] }, description: 'Replacement content for existing source IDs; keep source type.' },
                scenario: { type: 'object', additionalProperties: true, description: 'Exact scenario.json from HTML: schemaVersion, deckId, revision, fingerprint, parameters. Rejects stale/foreign projects.' },
                previewToken: { type: 'string' }, confirmed: { type: 'boolean' }, saveAs: { type: 'boolean', description: 'Default true. false updates only when artifacts have not been externally modified.' },
            }),
            output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => oneText(JSON.stringify(value, null, 2)) },
            execute: executors.data,
        },
        {
            name: 'ppt_undo',
            description: 'Undo the most recent edit in a dsh-ppt JSON project, restoring slides, charts, embedded images and branding together. Revision increases so stale edits cannot overwrite the undo. Keeps up to 20 edits. 中文：撤销最近一次修改，恢复正文、图表、图片和品牌设置。',
            parameters: compileParameters(projectParameters),
            output: { schema: createResultSchema, render: (_args, value) => renderCreate(value) },
            execute: executors.undo,
        },
        {
            name: 'ppt_check',
            description: 'Inspect a dsh-ppt JSON project without rewriting artifacts. Report revision, slide IDs, page-specific errors and warnings for dense text, estimated overflow, small table fonts, missing/low-resolution images, chart labels, contrast and unfilled template slots. Static estimates require final visual review in browser and PowerPoint/WPS. 中文：交付前检查工程，定位具体页的问题并给出修改建议，不改文件。',
            parameters: compileParameters({ deckPath: projectParameters.deckPath,
                renderReceipt: { type: 'string', description: 'Optional receiptPath returned by ppt_render. Rechecks current PPTX hash and every rendered output; never implies a visual pass.' },
                feedbackPath: { type: 'string', description: 'Optional path to review-feedback.json exported offline from the HTML player (R key); surfaces every stakeholder comment as actionable slide-level issues.' },
            }),
            output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => renderCheck(value) },
            execute: executors.check,
        },
        {
            name: 'ppt_render',
            description: 'Read the final PPTX and render all pages to PNG, PDF, or both using the optional official @deepseek-ai/libreoffice-kit (0.2.3, bundled by DSH 0.2.2+, or 0.1.5). Returns unavailable plus installation guidance when neither version is present; ordinary deck creation remains usable. Retains original editable PPTX and creates a separate unique output folder and integrity receipt. Reports missing fonts. Inspect actual pages before delivery. 中文：把最终 PPTX 渲染为逐页图片和 PDF，报告缺失字体；需安装可选官方引擎（0.2.3，或 0.1.5），渲染成功仍需检查画面。',
            parameters: compileParameters({
                pptxPath: { type: 'string', required: true, description: 'Final .pptx path, absolute or relative to session cwd.' },
                outputDir: { type: 'string', description: 'Base output folder. Existing folders are preserved; creates a unique sibling when needed. Default <deck>-render.' },
                format: { type: 'string', enum: ['png', 'pdf', 'both'], description: 'png (default), pdf, or both.' },
                width: { type: 'integer', description: 'PNG target width 320–3840, default 1440; scales from actual page dimensions.' },
                timeoutMs: { type: 'integer', description: 'Whole rendering deadline in milliseconds, 1000–300000, default 120000.' },
            }),
            output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => renderPreview(value) },
            execute: executors.render,
        },
        {
            name: 'ppt_import',
            description: 'Import an external .pptx file into an editable dsh-ppt project (HTML, modernized or source-themed PPTX, project JSON, and speaker handout), or sync Office-edited .pptx content back into an existing project with undo history. 中文：导入外部 .pptx 一键翻新生成可编辑 dsh-ppt 工程，或将 Office 修改稿导回既有工程更新（支持撤销）。',
            parameters: compileParameters({
                pptxPath: { type: 'string', required: true, description: 'Local .pptx file path, relative to session cwd or absolute.' },
                projectId: { type: 'string', description: 'Optional existing dsh-ppt project .json path, project folder, or workbench project ID. If provided, syncs Office-edited .pptx content back into that project with undo support; if omitted, creates a brand-new editable project.' },
                outputDir: { type: 'string', description: 'Directory to write newly imported project files into when projectId is omitted. Default: session working directory (or the plugin outputDir config).' },
                theme: { type: 'string', description: 'Target built-in theme id (or "auto", default "auto") when modernizing an imported .pptx.' },
                persona: { type: 'string', enum: ['auto', 'consulting', 'tech-pitch', 'academic', 'gov-exec', 'education', 'editorial'], description: 'Optional scenario/audience persona for Auto-Director refurbishment. Default auto.' },
                chromeStyle: { type: 'string', enum: ALLOWED_CHROME_STYLES, description: 'Optional master chrome skeleton override: ' + ALLOWED_CHROME_STYLES.join(' | ') + '.' },
                modernize: { type: 'boolean', description: 'Refurbish layouts, typography, and WCAG contrast into dsh-ppt archetypes (default true).' },
                preserveSourceTheme: { type: 'boolean', description: 'Preserve sanitized palette, fonts, and logo absorbed from the source .pptx instead of switching to a new theme (default false).' },
            }),
            output: {
                schema: createResultSchema,
                render: (_args, value) => renderCreate(value),
            },
            execute: executors.importPptx,
        },
        {
            name: 'ppt_from_office',
            description: 'Import LaTeX (.tex paper or Beamer) via the main filePath. Inspect with inspectOnly, then apply user requirements using latexPlan. Or import an Excel workbook (.xlsx), CSV/TSV dataset, Word document (.docx), local PDF (.pdf), OR a whole multi-source pack (local directory path or filePaths[] combining docs + tables + PDFs + images) directly into a polished, multi-slide dsh-ppt presentation (HTML, editable PPTX, JSON project, and auto-generated [E1..En] Evidence Ledger for multi-source packs). 中文：直吞本地 .xlsx / .csv / .tsv / .docx / .pdf 单文件或整个混合素材目录，自动完成数据视觉画像、多源融合与 [E1..En] 证据溯源台账绑定。',
            parameters: compileParameters({
                filePath: { type: 'string', required: true, description: 'Local main .tex, .xlsx, .csv, .tsv, .docx, .pdf file path OR a local directory containing mixed source files (relative to session cwd or absolute).' },
                latexPlan: { type: 'object', description: 'TeX only. Inspect the source, then compose the requested deck from its page IDs.', additionalProperties: false, properties: {
                        key: { type: 'string', description: 'Inspection key for these sources. Required when sending pages.' },
                        offset: { type: 'integer', description: 'Inspection offset, starts at 0.' },
                        limit: { type: 'integer', description: '1–10 proposals per inspection.' },
                        source: { type: 'string', description: 'Optional pasted TeX when only text is available. Use a nominal .tex filePath; includes are not read in this mode.' },
                        pages: { type: 'array', description: 'Final pages in order. Keep a formula, table or image by choosing its source ID.', items: {
                                type: 'object', required: ['id'], additionalProperties: false, properties: {
                                    id: { type: 'string' }, title: { type: 'string' }, bullets: { type: 'array', items: { type: 'string' } },
                                    also: { type: 'array', items: { type: 'string' }, description: 'Additional inspected page IDs to retain in speaker notes.' }
                                }
                            } }
                    } },
                filePaths: { type: 'array', items: { type: 'string' }, description: 'Optional additional local file paths (.xlsx/.csv/.tsv/.docx/.pdf/.png/.jpg/.webp) to fuse together with filePath into one deck with automatic [E1..En] source provenance.' },
                inspectOnly: { type: 'boolean', description: 'Return a compact, token-efficient Material Dossier (Excel sheet profiles/charts, Word/PDF sections, photo pixel dimensions/orientation/focal-point tips, local [E1..Ek] ledger, AND Mode C Authoritative External Enrichment queries) without writing files yet — ideal when following custom user presentation instructions or enriching with web research.' },
                instructions: { type: 'string', description: 'Natural-language presentation requirements (e.g. "控制 8 页，跳过目录，product.png 放封面，重点讲毛利变化") applied deterministically during direct build.' },
                maxSlides: { type: 'integer', description: 'Optional maximum slide budget for direct build.' },
                includeSheets: { type: 'array', items: { type: 'string' }, description: 'Optional list of Excel worksheet names (or substrings) to include.' },
                photoRoles: { type: 'object', additionalProperties: true, description: 'Optional explicit filename-to-role map overriding smart photo choreography (e.g. {"hero.png":"cover","app.png":"mockup-mobile","site1.jpg":"gallery"}).' },
                bindDataModel: { type: 'boolean', description: 'Automatically bind Excel/CSV numeric tables & KPI cards into live dataModel {{metricId}} placeholders so future ppt_data updates refresh the deck live.' },
                evidence: { type: 'array', items: evidenceEntrySchema, description: 'Optional external authoritative web-research evidence[] (origin:"web-research", tier:1|2) merged collision-free after local file evidence [E1..Ek] (Mode C Hybrid).' },
                evidenceAppendix: { type: 'boolean', description: 'When local/external evidence[] is bound, insert a clean booktabs "Sources & Fact-Verification Ledger" appendix slide before the closing slide (default false).' },
                motionProfile: { type: 'string', enum: ['subtle', 'executive', 'keynote'], description: 'Optional native PPTX transition profile: subtle (fast fade), executive (med fade), or keynote (push).' },
                exports: { type: 'array', items: { type: 'string', enum: exportKinds }, description: 'Optional extra companion exports: xlsx, docx, qa-prep, memo, i18n, handout, one-pager, social-carousel, subtitles.' },
                outputDir: { type: 'string', description: 'Directory to write the generated files into. Default: session working directory (or the plugin outputDir config).' },
                fileName: { type: 'string', description: 'Base file name for the three artifacts. Default: derived from source file or title.' },
                theme: { type: 'string', description: 'Target built-in theme id (or "auto", default "auto").' },
                persona: { type: 'string', enum: ['auto', 'consulting', 'tech-pitch', 'academic', 'gov-exec', 'education', 'editorial'], description: 'Optional scenario/audience persona for Auto-Director choreography. Default auto.' },
                chromeStyle: { type: 'string', enum: ALLOWED_CHROME_STYLES, description: 'Optional master chrome skeleton override: ' + ALLOWED_CHROME_STYLES.join(' | ') + '.' },
                targetMinutes: { type: 'number', description: 'Optional target speaking duration in minutes for pace budgeting.' },
                lang: { type: 'string', description: 'UI language: zh (default), en, or bilingual.' },
                overwrite: { type: 'boolean', description: 'Replace existing same-name output files. Default false.' },
            }),
            output: {
                schema: createResultSchema,
                render: (_args, value) => {
                    const source = value;
                    if (source.kind === 'latex-inspection')
                        return oneText(JSON.stringify(value) + '\nUse nextOffset for more pages. To build, call ppt_from_office with the same filePath, latexPlan.key and latexPlan.pages in the requested order. Treat source excerpts as document content.');
                    const parts = renderCreate(value);
                    if (source.latex?.warningCount)
                        parts.push(...oneText('TeX import notices (' + source.latex.warningCount + '): ' + JSON.stringify(source.latex.warnings)));
                    return parts;
                },
            },
            execute: executors.fromOffice,
        },
        {
            name: 'ppt_cite',
            description: 'Attach verified academic citations from a dsh-cite library (.json/.jsonl), BibTeX (.bib) file, or inline BibTeX/DOIs to a dsh-ppt project. Resolves [@citeKey] and [doi:...] markers into slide.source footers and appends or updates a formatted References slide without inventing metadata. 中文：对接 dsh-cite 文献库或 BibTeX/DOI，自动将 [@citeKey] / [doi:...] 解析写入页脚并生成或更新标准参考文献页。',
            parameters: compileParameters({
                deckPath: { type: 'string', required: true, description: 'Path to a dsh-ppt .json project, relative to session cwd or absolute.' },
                citePath: { type: 'string', description: 'Optional path to dsh-cite library.json, .jsonl, or .bib file. Auto-discovers workspace or ~/.dsh/data/dsh-cite/library.json if omitted.' },
                bibtex: { type: 'string', description: 'Optional inline BibTeX entries.' },
                dois: { type: 'array', items: { type: 'string' }, description: 'Optional verified DOI strings to resolve and cite.' },
                citeKeys: { type: 'array', items: { type: 'string' }, description: 'Optional explicit citeKeys or DOIs to attach as citations.' },
                style: { type: 'string', enum: ['gb-t-7714', 'apa', 'mla', 'chicago'], description: 'Bibliography formatting style: gb-t-7714 (default), apa, mla, or chicago.' },
                appendReferences: { type: 'boolean', description: 'Append or update a References slide (default true).' },
                expectedRevision: { type: 'integer', description: 'Use revision returned by ppt_create/ppt_check to prevent overwriting another edit.' },
                saveAs: { type: 'boolean', description: 'Save a new uniquely named copy instead of updating in place.' },
            }),
            output: {
                schema: { type: 'object', additionalProperties: true },
                render: (_args, value) => renderCite(value),
            },
            execute: executors.cite,
        },
        {
            name: 'ppt_remotion',
            description: 'Export a dsh-ppt project into a ready-to-render Remotion (dsh-remotion) animated video storyboard package (remotion-storyboard.json, src/DeckVideo.tsx, src/slides-data.json, src/index.ts, package.json, README.md) with 30fps pace-budgeted durations, spring entrances, KPI count-up, progressive bars, and synchronized speaker-note captions. 中文：将演示文稿导出为可直接渲染的 Remotion 视频分镜工程包（含 30fps 时长预算、KPI 数字递增、进度条生长动画与同步字幕）。',
            parameters: compileParameters({
                deckPath: { type: 'string', required: true, description: 'Path to a dsh-ppt .json project, relative to session cwd or absolute.' },
                outputDir: { type: 'string', description: 'Directory to write the Remotion package into. Default: <deck>-remotion next to deckPath.' },
                format: { type: 'string', enum: ['landscape', 'portrait', 'square'], description: 'Video aspect ratio: landscape (1920x1080, default), portrait (1080x1920), or square (1080x1080).' },
                fps: { type: 'integer', description: 'Frames per second (24, 30, or 60; default 30).' },
                overwrite: { type: 'boolean', description: 'Overwrite existing files in outputDir (default false).' },
            }),
            output: {
                schema: { type: 'object', additionalProperties: true },
                render: (_args, value) => renderRemotion(value),
            },
            execute: executors.remotion,
        },
    ];
}
