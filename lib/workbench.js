/** Operator-only workbench. Paths come from successful tools, never browser input. */
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { getEngine } from './execution.js';
import { buildRemotionBundleFiles, computePaceBudgetFallback, renderOnePagerHtmlFallback } from './ecosystem.js';
import { bilingualQuality, englishWorkbenchMessage, splitBilingualMessage } from './workbench-language.js';
import { zipSync, strToU8 } from 'fflate';
import { PptCoaching } from './coaching.js';
import { PptVisual } from './visual.js';
import { movePathsToTrash } from './trash.js';
export const PPT_WORKBENCH_ROUTE = '/api/dsh-ppt/workbench';
export const PPT_DOWNLOAD_ROUTE = '/api/dsh-ppt/download';
const REQUEST_LIMIT = 36 * 1024 * 1024;
const ABSORB_PPTX_LIMIT = 24 * 1024 * 1024;
const FILE_LIMIT = 64 * 1024 * 1024;
const BUNDLE_LIMIT = 128 * 1024 * 1024;
const RECENT_PROJECT_LIMIT = 100;
const CATALOG_LIMIT = 8 * 1024 * 1024;
const UPLOAD_ONLY_ERR = '图片必须从面板上传，不能读取其他本地文件';
const BRAND_ERR = '品牌设置无效：请检查 #RRGGBB 颜色、安全字体名称、页脚长度或面板上传的 PNG/JPEG Logo';
const PPTX_UPLOAD_ERR = '请选择有效的参考 PPTX 文件（24 MiB 以内）';
const OFFICE_UPLOAD_ERR = '请选择 24 MiB 以内的 .xlsx、.csv、.tsv、.docx、.pdf 或 .html 文件';
const TM_MODE_ERR = '企业模板母版模式仅支持 native-master / overlay';
const CHROME_ERR = '母版骨架名称无效 / Invalid chrome skeleton style';
const ALLOWED_LAYOUTS = new Set([
    'cover', 'agenda', 'section', 'bullets', 'statement', 'quote', 'kpi', 'cards', 'comparison', 'matrix', 'process', 'callout',
    'gantt', 'architecture', 'harvey', 'tam', 'org', 'marimekko', 'sankey', 'swot',
    'mockup', 'code', 'quadrant', 'radar', 'dumbbell', 'heatmap', 'map', 'isometric', 'issue-tree', 'treemap', 'gauge', 'pricing',
    'table', 'closing', 'image', 'image-left', 'image-right', 'chart', 'chart-split', 'waterfall', 'gallery', 'flywheel',
    'chevron', 'value-chain', 'mermaid', 'flowchart', 'sequence',
]);
const ALLOWED_TABLE_STYLES = new Set(['consulting', 'booktabs', 'minimal', 'banded', 'harvey']);
const ALLOWED_DENSITIES = new Set(['compact', 'balanced', 'airy']);
const ALLOWED_ITEM_STATUS = new Set(['neutral', 'accent', 'positive', 'negative', 'warning']);
const ALLOWED_CHROME_STYLES = new Set(['consulting-classic', 'keynote-spatial', 'editorial-folio', 'saas-bento', 'academic-minimal', 'gov-ceremonial']);
const ALLOWED_CARD_MATERIALS = new Set(['solid', 'frameless', 'glass', 'editorial-rule']);
const ALLOWED_ICON_MODES = new Set(['off', 'explicit', 'auto']);
const ALLOWED_COVER_PATTERNS = new Set(['dots', 'grid', 'rings', 'waves', 'isometric-mesh', 'editorial-arcs']);
const ALLOWED_FOCAL_POINTS = new Set(['center', 'top', 'bottom', 'left', 'right']);
const ALLOWED_REMIX_PRESETS = new Set(['exec-5min', 'board-brief', 'sales-pitch']);
const ALLOWED_TEMPLATE_MASTER_MODES = new Set(['native-master', 'overlay']);
const ITEM_KEYS = new Set(['tag', 'badge', 'title', 'text', 'body', 'value', 'unit', 'delta', 'start', 'span', 'milestone', 'role', 'conversion', 'icon', 'avatar', 'x', 'y', 'size', 'before', 'after', 'actual', 'target', 'max', 'status', 'tone', 'bullets']);
const BRAND_KEYS = new Set(['name', 'primaryColor', 'secondaryColor', 'backgroundColor', 'textColor', 'fontFamily', 'headingFont', 'coverMode', 'coverBg', 'logo', 'footer', 'watermark', 'chromeStyle', 'cardMaterial', 'iconMode', 'taste', 'templateMaster']);
const VISUAL_KEYS = new Set(['titleSize', 'bodySize', 'chartLabelSize', 'density', 'tableStyle', 'chrome']);
const SIMPLE_DOWNLOAD_KINDS = new Set(['html', 'pptx', 'json', 'handout', 'onepager', 'social-carousel', 'subtitles', 'remotion', 'xlsx', 'docx', 'qa-prep']);
const ALL_DOWNLOAD_KINDS = new Set([...SIMPLE_DOWNLOAD_KINDS, 'bundle', 'share', 'notes', 'pdf', 'png-zip', 'coaching', 'data', 'visual']);
const DOWNLOAD_MIME = {
    notes: 'text/markdown; charset=utf-8', handout: 'text/markdown; charset=utf-8', coaching: 'text/markdown; charset=utf-8',
    data: 'text/markdown; charset=utf-8', visual: 'text/markdown; charset=utf-8', 'qa-prep': 'text/markdown; charset=utf-8',
    subtitles: 'text/plain; charset=utf-8', bundle: 'application/zip', share: 'application/zip', remotion: 'application/zip', 'png-zip': 'application/zip',
    pdf: 'application/pdf', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    html: 'text/html; charset=utf-8', onepager: 'text/html; charset=utf-8', 'social-carousel': 'text/html; charset=utf-8',
};
const DOWNLOAD_EXT = {
    bundle: 'zip', share: 'zip', remotion: 'zip', 'png-zip': 'zip',
    notes: 'md', handout: 'md', coaching: 'md', data: 'md', visual: 'md', 'qa-prep': 'md',
    onepager: 'html', 'social-carousel': 'html',
};
const digest = (value) => createHash('sha256').update(value).digest('hex');
const isMissingPath = (error) => { const c = error?.code; return c === 'ENOENT' || c === 'ENOTDIR'; };
const pathsFor = (path) => { const base = path.slice(0, -5); return { json: path, html: base + '.html', pptx: base + '.pptx' }; };
const forbidKeys = (obj, keys) => { if (keys.some(k => Object.hasOwn(obj, k)))
    throw new Error(UPLOAD_ONLY_ERR); };
const parseLang = (v) => (v === 'en' || v === 'bilingual' ? v : 'zh');
const parseOptEnum = (v, set, err) => {
    if (v === undefined || v === null || v === '')
        return undefined;
    if (typeof v !== 'string' || !set.has(v))
        throw new Error(err);
    return v;
};
const parseOptMinutes = (v) => {
    if (v === undefined || v === null || v === '')
        return undefined;
    const mins = Number(v);
    if (!Number.isFinite(mins) || mins < 1 || mins > 240)
        throw new Error('目标演讲时长需为 1–240 分钟的数字');
    return mins;
};
const cleanUploadName = (raw) => typeof raw === 'string' && raw.trim() ? basename(raw.trim().replace(/[\\/]+/g, '/')).slice(0, 120) : '';
class MissingProjectFile extends Error {
    constructor() { super('工程文件已移动或删除，已从当前列表隐藏。'); }
}
function projectId(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id))
        throw new Error('请选择已有项目');
    return id;
}
function checkOrdinaryFile(path) {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > FILE_LIMIT)
        throw new Error('文件不是普通文件或超过 64 MiB');
}
function ordinaryFile(path) {
    checkOrdinaryFile(path);
    return readFileSync(path);
}
function packageZipHtml(bytes, stripProjectLink) {
    let html = bytes.toString('utf8'), changed = false;
    if (stripProjectLink) {
        const marker = '<a id="download-project"', start = html.indexOf(marker);
        if (start >= 0) {
            const end = html.indexOf('</a>', start + marker.length);
            if (end < 0 || end - start > 4096 || html.indexOf(marker, end + 4) >= 0)
                throw new Error('HTML 工程下载入口异常，请保存副本后重试');
            html = html.slice(0, start) + html.slice(end + 4);
            changed = true;
        }
    }
    for (const [flag, anchorId, hashHref] of [
        ['hasSiblingHandout', 'download-handout', '#handout'],
        ['hasSiblingOnePager', 'download-onepager', '#onepager'],
        ['hasSiblingCarousel', 'download-carousel', '#carousel'],
        ['hasSiblingSubtitles', 'download-subtitles', '#subtitles'],
    ]) {
        const needle = `"${flag}":true`;
        if (html.includes(needle)) {
            html = html.replaceAll(needle, `"${flag}":false`).replace(new RegExp(`(<a\\s+id="${anchorId}"\\s+href=")([^"]*)("[^>]*>)`), `$1${hashHref}$3`);
            changed = true;
        }
    }
    return changed ? strToU8(html) : bytes;
}
function speakerNotes(manifest) {
    const label = (zh, en) => manifest.language === 'en' ? en : manifest.language === 'bilingual' ? `${zh} / ${en}` : zh;
    const heading = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
    const sections = manifest.slides.map((s, i) => `## ${i + 1}. ${heading(s.title) || label('第 ' + (i + 1) + ' 页', 'Slide ' + (i + 1))}\n\n${typeof s.notes === 'string' && s.notes.trim() ? s.notes : label('（本页未填写演讲备注。）', '(No speaker notes for this slide.)')}`);
    return `# ${heading(manifest.title)}\n\n${sections.join('\n\n---\n\n')}\n`;
}
function starterSlide(archetype, language) {
    const en = language === 'en';
    const L = (e, z) => (en ? e : z);
    const kind = typeof archetype === 'string' && ALLOWED_LAYOUTS.has(archetype) ? archetype : 'bullets';
    const builders = {
        kpi: () => ({
            layout: 'kpi', variant: 'grid', title: L('Key metrics show clear momentum', '核心指标呈现稳健增长态势'),
            items: [
                { value: '98.5%', title: L('Completion rate', '关键任务达成率'), delta: L('+4.2% QoQ', '环比 +4.2%'), status: 'positive' },
                { value: '2.4x', title: L('Efficiency gain', '协同交付效率'), delta: L('Verified', '阶段核验'), status: 'accent' },
                { value: '12', unit: L('wks', '周'), title: L('Lead cycle', '端到端交付周期'), delta: L('-30%', '缩短 30%'), status: 'positive' },
            ],
        }),
        cards: () => ({
            layout: 'cards', variant: 'pillars', title: L('Three strategic pillars drive execution', '三大核心支柱支撑目标落地'),
            items: [
                { tag: '01', title: L('Clear focus', '聚焦核心场景'), text: L('Concentrate resources on high-impact deliverables.', '围绕高频刚需场景集中投入，避免战线分散。') },
                { tag: '02', title: L('Standardized flow', '标准化工作流'), text: L('Unify templates, review gates, and handoff criteria.', '统一输入规范、质量门禁与跨团队交接标准。') },
                { tag: '03', title: L('Measurable loop', '量化闭环复盘'), text: L('Track leading indicators and iterate weekly.', '按周追踪先行指标，及时纠偏并沉淀经验。') },
            ],
        }),
        comparison: () => ({
            layout: 'comparison', variant: 'versus', title: L('Upgraded workflow removes manual bottlenecks', '新方案消除人工瓶颈并提升交付确定性'),
            items: [
                { tag: L('Before', '调整前'), title: L('Fragmented handoffs', '流程分散、口径不一'), text: L('Repeated manual formatting and late quality checks.', '依赖人工反复改版，交付前才发现遗漏。'), status: 'neutral' },
                { tag: L('After', '调整后'), title: L('Integrated delivery', '同源构建、闭环核验'), text: L('Synchronized outputs with traceable metrics and checks.', '多端产物一次同步生成，关键数字可追溯。'), status: 'positive' },
            ],
        }),
        matrix: () => ({
            layout: 'matrix', variant: '2x2', title: L('Prioritize high-impact, quick-win initiatives', '按价值与实施难度划分四象限优先级'),
            items: [
                { tag: 'Q1', title: L('Quick wins', '优先速赢项'), text: L('High impact, low complexity — ship first.', '高价值、低阻力，本阶段优先落地。'), status: 'positive' },
                { tag: 'Q2', title: L('Strategic bets', '战略攻坚项'), text: L('High impact, staged milestones required.', '高价值、长周期，分阶段里程碑推进。'), status: 'accent' },
                { tag: 'Q3', title: L('Routine upkeep', '常规维护项'), text: L('Automate and keep lightweight.', '保持自动化轻量运转，控制投入。'), status: 'neutral' },
                { tag: 'Q4', title: L('Defer / prune', '暂缓或精简'), text: L('Low return — avoid resource dilution.', '收益有限，避免分散核心团队精力。'), status: 'warning' },
            ],
        }),
        chevron: () => ({
            layout: 'process', variant: 'chevron', title: L('End-to-end value chain and stage conversion', '端到端业务价值链与阶段转化效能'),
            items: [
                { tag: '01', title: L('Discovery', '需求洞察'), text: L('Capture high-intent demand and scope.', '聚焦高频刚需痛点与准入标准。'), conversion: '100%' },
                { tag: '02', title: L('Build & Pilot', '敏捷验证'), text: L('Ship MVP benchmark with fast feedback.', '快速交付标杆样板并完成实测。'), conversion: '68%' },
                { tag: '03', title: L('Scale Rollout', '规模推广'), text: L('Standardize playbooks across teams.', '沉淀标准手册，多业务线铺开。'), conversion: '45%' },
                { tag: '04', title: L('Compounding', '复购续费'), text: L('Drive net retention and expansion.', '持续复盘成效，驱动高净留存。'), conversion: '118% NRR' },
            ],
        }),
        'value-chain': () => ({
            layout: 'value-chain', title: L('Porter value chain drives sustainable margin expansion', '波特价值链：辅助底座赋能基本活动持续扩大利润空间'),
            items: [
                { tag: L('Support', '辅助活动'), title: L('Firm Infrastructure & Governance', '企业基础设施与敏捷治理'), text: L('Unified metrics, compliance, and cross-org alignment.', '统一经营口径、合规风控与跨部门资源协同。') },
                { tag: L('Support', '辅助活动'), title: L('R&D & Technology Platform', '技术研发与数字化中台'), text: L('AI workflow engine, automated QA, and telemetry.', '智能编排引擎、自动化测试与全链路可观测。') },
                { tag: L('Primary', '基本活动'), title: L('Inbound Supply', '需求洞察与准入'), text: L('High-intent capture', '聚焦高价值需求'), status: 'neutral' },
                { tag: L('Primary', '基本活动'), title: L('Core Operations', '标准化交付'), text: L('Automated build', '同源构建零返工'), status: 'accent' },
                { tag: L('Primary', '基本活动'), title: L('Go-to-Market', '市场拓展与转化'), text: L('Benchmark rollout', '标杆样板规模复制'), status: 'accent' },
                { tag: L('Primary', '基本活动'), title: L('Service & Retention', '全周期运营复购'), text: L('118% net retention', '驱动高净留存增长'), status: 'positive' },
            ],
        }),
        marimekko: () => ({
            layout: 'marimekko', title: L('Market sizing & share across key verticals (Marimekko)', '细分赛道规模与竞争份额分布（不等宽市场图）'),
            rows: L([['Player / Segment', 'Enterprise (45B)', 'Financial (32B)', 'Industrial (23B)'], ['Ours', '42%', '35%', '28%'], ['Vendor B', '33%', '40%', '32%'], ['Others', '25%', '25%', '40%']], [['厂商 / 赛道', '华东政务 (450亿)', '金融信创 (320亿)', '工业制造 (230亿)'], ['本方案', '42%', '35%', '28%'], ['厂商 B', '33%', '40%', '32%'], ['其他', '25%', '25%', '40%']]),
        }),
        sankey: () => ({
            layout: 'sankey', title: L('Revenue-to-operating-income flow attribution (Sankey)', '总营收至营业利润全链路流向拆解（桑基图）'),
            items: [
                ['Total Revenue', '总营收', 'Gross Profit', '毛利润', '68.5', 'positive'],
                ['Total Revenue', '总营收', 'Cost of Revenue', '营业成本', '31.5', 'neutral'],
                ['Gross Profit', '毛利润', 'R&D Investment', '研发投入', '22.0', 'accent'],
                ['Gross Profit', '毛利润', 'Sales & Ops', '营销与管理', '12.0', 'warning'],
                ['Gross Profit', '毛利润', 'Operating Income', '营业利润', '34.5', 'positive'],
            ].map(([te, tz, le, lz, value, status]) => ({ tag: L(te, tz), title: L(le, lz), value, unit: L('B', '亿'), status })),
        }),
        swot: () => ({
            layout: 'swot', title: L('SWOT strategic matrix and positioning anchor', 'SWOT 战略矩阵与破局定位锚点'),
            items: [
                { tag: L('S · Strengths', 'S · 核心优势'), title: L('Core moat', '技术与交付壁垒'), bullets: L(['HTML & native OOXML parity', 'Zero-dep deterministic layout'], ['HTML 与原生 OOXML 双向同源', '零外部运行时依赖确定性排版']), status: 'positive' },
                { tag: L('W · Weaknesses', 'W · 关键短板'), title: L('Current gaps', '待补齐环节'), bullets: L(['Custom legacy templates need mapping', 'Optional render engine setup'], ['复杂存量模板首次梳理需微调', '高清渲染核验依赖可选引擎']), status: 'warning' },
                { tag: L('O · Opportunities', 'O · 外部机遇'), title: L('Market tailwinds', '行业增长空间'), bullets: L(['Enterprise slide automation demand', 'Legacy .pptx refurbishment market'], ['政企与咨询智能制图需求爆发', '老旧 PPTX 一键翻新刚需']), status: 'accent' },
                { tag: L('T · Threats', 'T · 潜在威胁'), title: L('External risks', '外部风险挑战'), bullets: L(['Strict brand compliance lock-in', 'Browser sandbox constraints'], ['客户既有母版规范约束多', '内网离线受限环境部署门槛']), status: 'negative' },
            ],
        }),
        process: () => ({
            layout: 'process', variant: 'steps', title: L('Four-stage execution roadmap', '分四阶段推进方案落地与验收'),
            items: [
                { tag: '01', title: L('Align scope', '明确边界'), text: L('Confirm goals, metrics, and constraints.', '对齐业务目标、考核口径与资源边界。') },
                { tag: '02', title: L('Pilot build', '样板试点'), text: L('Validate core workflow on one benchmark.', '跑通首个标杆样板，验证端到端闭环。') },
                { tag: '03', title: L('Scale rollout', '全面推广'), text: L('Expand coverage with standard playbooks.', '沉淀标准手册，向全业务线有序铺开。') },
                { tag: '04', title: L('Audit & refine', '复盘固化'), text: L('Review outcomes and lock best practices.', '核验量化成效，将最佳实践固化为制度。') },
            ],
        }),
        callout: () => ({
            layout: 'callout', variant: 'takeaways', title: L('Core takeaways and immediate actions', '核心结论与下一步行动清单'),
            text: L('Confirm owner assignments and milestone dates before the kick-off review.', '请在启动评审前确认各项任务负责人与关键时间节点。'),
            bullets: L(['Confirm baseline metrics and target thresholds', 'Assign milestone owners and weekly check-ins'], ['确认基线数据与阶段目标阈值', '明确各模块负责人与周度跟进机制']),
        }),
        table: () => ({
            layout: 'table', tableStyle: 'consulting', title: L('Milestone ownership and delivery schedule', '关键里程碑、负责人与交付节点一览'),
            rows: L([['Workstream', 'Owner', 'Target', 'Status'], ['Core architecture', 'Platform', 'Q2', 'On track'], ['Validation suite', 'QA', 'Q3', 'Planned']], [['工作模块', '负责人', '目标节点', '当前状态'], ['核心方案搭建', '研发组', 'Q2', '按计划推进'], ['全量验收交付', '质量组', 'Q3', '待启动']]),
        }),
        gantt: () => ({
            layout: 'gantt', variant: 'quarters', title: L('Quarterly execution roadmap and key milestones', '季度推进甘特图与关键里程碑节点'),
            columns: ['Q1', 'Q2', 'Q3', 'Q4'],
            items: [
                { tag: L('Foundation', '底座建设'), title: L('Core platform & schema', '核心架构与协议落地'), start: 0, span: 2, status: 'accent' },
                { tag: L('Rollout', '试点推广'), title: L('Pilot deployment & review', '标杆场景试点与验证'), start: 1, span: 2, status: 'positive' },
                { tag: L('Launch', '正式验收'), title: L('Production GA sign-off', '全量上线验收里程碑'), start: 3, span: 0, milestone: true, status: 'warning' },
            ],
        }),
        architecture: () => ({
            layout: 'architecture', variant: 'layered', title: L('Layered system architecture and governance backbone', '分层系统架构与跨层安全治理底座'),
            items: [
                { tag: L('Experience', '交互层'), title: L('Portal & Workbench', '多端工作台与交互入口'), bullets: L(['Web Studio', 'CLI & SDK'], ['可视化工作台', 'CLI 与插件接口']) },
                { tag: L('Orchestration', '编排层'), title: L('Workflow & Agent Engine', '智能编排与推理引擎'), bullets: L(['Task Router', 'Policy Guard'], ['任务路由', '规则门禁']) },
                { tag: L('Foundation', '底座层'), title: L('Storage & Audit Ledger', '同源存储与审计追踪'), bullets: L(['Atomic Store', 'Telemetry'], ['原子落盘', '全链路可观测']) },
                { tag: L('Cross-cutting', '横切保障'), title: L('Security & Compliance', '安全合规与权限隔离'), status: 'accent', bullets: L(['Zero Trust', 'Audit Trail'], ['最小权限', '审计留痕']) },
            ],
        }),
        harvey: () => ({
            layout: 'harvey', tableStyle: 'harvey', title: L('Capability matrix highlights full-stack differentiation', '核心能力哈维球评估矩阵凸显差异化优势'),
            rows: L([['Capability', 'Ours', 'Vendor A', 'Vendor B'], ['Native Editability', '●', '◑', '○'], ['Contrast Guardrails', '●', '◕', '◑'], ['Offline Delivery', '●', '○', '◑']], [['评估维度', '本方案', '竞品 A', '竞品 B'], ['原生可编辑输出', '●', '◑', '○'], ['自动对比度净化', '●', '◕', '◑'], ['离线安全交付', '●', '○', '◑']]),
        }),
        tam: () => ({
            layout: 'tam', variant: 'concentric', title: L('Addressable market sizing from TAM to near-term SOM', '目标市场空间拆解：从 TAM 到近期可触达 SOM'),
            items: [
                { tag: 'TAM', value: '$18B', title: L('Total Addressable Market', '潜在市场总规模'), text: L('Global enterprise workflow automation spend.', '全球企业级智能化办公与协作总支出。'), status: 'neutral' },
                { tag: 'SAM', value: '$4.2B', title: L('Serviceable Addressable Market', '可服务市场规模'), text: L('Regulated knowledge-worker teams.', '对数据合规与本地交付有强需求的中大型机构。'), status: 'accent' },
                { tag: 'SOM', value: '$380M', title: L('Serviceable Obtainable Market', '近期可获取市场'), text: L('3-year target across flagship verticals.', '未来三年重点行业标杆客户可实现营收空间。'), status: 'positive' },
            ],
        }),
        org: () => ({
            layout: 'org', variant: 'tree', title: L('Cross-functional governance and delivery organization', '跨职能组织架构与关键职责分工'),
            items: [
                { tag: 'LEAD', role: L('Program Sponsor', '项目总负责人'), title: L('Steering Lead', '统筹决策与资源协调'), text: L('Owns strategic alignment and quarterly gates.', '负责跨部门协同、里程碑拍板与预算保障。'), status: 'accent' },
                { tag: 'ENG', role: L('Platform Lead', '核心研发组'), title: L('Architecture & Build', '底层引擎与稳定性保障'), text: L('Delivers core runtime and automated checks.', '负责核心链路研发、性能与自动化测试。') },
                { tag: 'PROD', role: L('Product Lead', '产品与交付组'), title: L('Experience & Rollout', '场景打磨与试点落地'), text: L('Drives customer validation and playbook ops.', '负责客户需求闭环、标杆试点与交付培训。') },
                { tag: 'QA', role: L('Quality Lead', '质量与合规组'), title: L('Verification & Security', '验收门禁与安全审计'), text: L('Enforces release gates and audit readiness.', '负责质量门禁把关与合规审计留痕。') },
            ],
        }),
        statement: () => ({ layout: 'statement', title: L('Focus on measurable user outcomes over raw output volume.', '以可验证的实际成效衡量交付，而非堆砌表面工作量。'), subtitle: L('Core principle', '核心准则') }),
        quote: () => ({ layout: 'quote', title: L('Clarity comes from disciplined structure and honest evidence.', '清晰的结构与扎实的证据，是说服力的唯一来源。'), subtitle: L('Project note', '项目纪要') }),
        section: () => ({ layout: 'section', kicker: '01', title: L('Next Chapter', '新章节标题'), subtitle: L('Key focus of this section', '本章节核心议题说明') }),
        agenda: () => ({ layout: 'agenda', title: L('Agenda', '汇报目录'), bullets: L(['Context & objectives', 'Key findings & solution', 'Execution plan & next steps'], ['背景与核心目标', '关键发现与总体方案', '推进计划与下一步安排']) }),
        closing: () => ({ layout: 'closing', title: L('Thank You · Next Steps', '感谢聆听 · 下一步行动'), subtitle: L('Confirm pilot scope this week and review initial metrics next Friday.', '本周内确认试点范围，下周五同步首轮评估结果。') }),
        mermaid: () => ({
            layout: 'mermaid', variant: 'flowchart', title: L('End-to-end automated pipeline flow', '端到端自动化构建与流转架构'),
            mermaid: L('flowchart LR\n  A([Inputs]) --> B{Auto-Director}\n  B -->|Data| C[Sankey & KPI]\n  B -->|Docs| D[24+ Layouts]\n  C --> E[(HTML & PPTX)]\n  D --> E', 'flowchart LR\n  A([多源输入]) --> B{智能导演}\n  B -->|数据表| C[桑基与指标卡]\n  B -->|文稿| D[24+ 版式]\n  C --> E[(同源交付)]\n  D --> E'),
        }),
        sequence: () => ({
            layout: 'mermaid', variant: 'sequence', title: L('Agent & workbench synchronization sequence', '智能编排与工作台协同交互时序'),
            mermaid: L('sequenceDiagram\n  participant User\n  participant Studio\n  participant Engine\n  User->>Studio: Upload .xlsx / .docx\n  Studio->>Engine: Profile & choreograph\n  Engine-->>User: HTML + Native PPTX', 'sequenceDiagram\n  participant 用户\n  participant 工作台\n  participant 引擎\n  用户->>工作台: 上传 .xlsx / .docx\n  工作台->>引擎: 智能剖析与编排\n  引擎-->>用户: HTML + 原生 PPTX'),
        }),
        mockup: () => ({
            layout: 'mockup', variant: 'browser', title: L('Unified studio delivers live preview & native export', '一体化工作台实时联动预览与原生导出'),
            url: 'https://studio.dsh-ppt.dev/workspace',
            items: [
                { tag: 'LIVE', value: '60 fps', title: L('Zero-latency canvas', '实时同源预览'), text: L('Double-click any heading to edit inline.', '画布双击标题或要点即刻原地改字。') },
                { tag: 'NATIVE', value: '100%', title: L('Editable OOXML', '原生可编辑 PPTX'), text: L('Charts, Mermaid, math & 61 vector icons.', '图表、流程图、公式与 61 枚矢量图标原生可改。') },
            ],
        }),
        code: () => ({
            layout: 'code', language: 'typescript', filename: 'src/pipeline.ts', title: L('Declarative pipeline compiles slides deterministically', '声明式流水线一行生成高审美同源三件套'),
            code: "import { buildDeckAsync } from 'dsh-ppt/deck-advanced'\n\nexport async function shipExecutiveDeck(notes: string) {\n  return buildDeckAsync({\n    title: '2026 Annual Strategy Review',\n    taste: 'mckinsey-partner',\n    content: notes,\n    outputDir: './dist',\n  })\n}",
            items: [
                { tag: '01', icon: 'sparkles', title: L('Curated Taste Recipe', '大师品味配方驱动'), text: L('Orchestrates cover, materiality & chart spotlight.', '自动联动封面、材质、图标与图表聚光灯。') },
                { tag: '02', icon: 'shield', title: L('Zero-Dep Compiler', '零外部依赖确定性编译'), text: L('Validates OOXML schema before writing files.', '落盘前自动校验 OOXML 结构，确保零报错。') },
            ],
        }),
        quadrant: () => ({
            layout: 'quadrant', title: L('Competitive positioning leads on execution & vision', '竞品魔力象限：我们在执行力与产品前瞻性双双领跑'),
            xLabel: L('Completeness of Vision →', '产品前瞻性与生态完整度 →'), yLabel: L('Ability to Execute ↑', '工程交付与规模化执行力 ↑'),
            items: [
                { title: L('Our Platform', '本平台'), x: 84, y: 86, size: 80, status: 'accent' },
                { title: L('Vendor A', '竞品 A'), x: 64, y: 68, size: 58, status: 'neutral' },
                { title: L('Vendor B', '竞品 B'), x: 32, y: 74, size: 46, status: 'neutral' },
                { title: L('Vendor C', '竞品 C'), x: 74, y: 34, size: 40, status: 'neutral' },
                { title: L('Legacy Suite', '传统工具'), x: 24, y: 26, size: 50, status: 'negative' },
            ],
        }),
        radar: () => ({
            layout: 'radar', title: L('Six-dimension capability benchmark outperforms market average', '六维核心能力评估全面领先行业基线'),
            rows: L([['Dimension', 'Our Platform', 'Industry Avg'], ['Throughput', 94, 70], ['Latency', 91, 68], ['Reliability', 96, 76], ['Security', 92, 72], ['Efficiency', 88, 64], ['Ecosystem', 86, 74]], [['能力维度', '本平台', '行业均值'], ['推理吞吐', 94, 70], ['响应延迟', 91, 68], ['高可用性', 96, 76], ['安全合规', 92, 72], ['成本效率', 88, 64], ['生态兼容', 86, 74]]),
        }),
        dumbbell: () => ({
            layout: 'dumbbell', title: L('Automation upgrade delivers step-change gains across KPIs', '智能化升级驱动核心运营指标全面跃迁（Before → After）'),
            items: [
                { title: L('Automation Rate', '流程自动化率'), before: 38, after: 84, unit: '%', delta: '+46pp', status: 'positive' },
                { title: L('First-Pass Yield', '一次交付达标率'), before: 64, after: 93, unit: '%', delta: '+29pp', status: 'positive' },
                { title: L('Unit Cost Index', '单笔成本指数'), before: 92, after: 54, unit: '', delta: '-41%', status: 'accent' },
                { title: L('Team Adoption', '团队活跃渗透率'), before: 45, after: 89, unit: '%', delta: '+44pp', status: 'positive' },
            ],
        }),
        heatmap: () => ({
            layout: 'heatmap', title: L('Regional attainment heatmap highlights Q4 acceleration', '各大区季度目标达成率热力图凸显 Q4 全面冲刺'),
            rows: L([['Region \\ Qtr', 'Q1', 'Q2', 'Q3', 'Q4'], ['North America', 74, 82, 89, 96], ['Europe', 65, 72, 80, 88], ['APAC', 60, 76, 86, 94], ['LatAm', 44, 52, 61, 73]], [['区域 \\ 季度', 'Q1', 'Q2', 'Q3', 'Q4'], ['华东大区', 78, 84, 91, 97], ['华南大区', 68, 75, 83, 90], ['华北大区', 62, 69, 77, 85], ['海外新兴', 44, 56, 71, 88]]),
        }),
        map: () => ({
            layout: 'map', variant: L('world', 'china'), kicker: L('REGIONAL FOOTPRINT', '区域业务版图'),
            title: L('Global regional hubs drive balanced revenue expansion', '核心区域集群协同发力，华东与华南贡献主要增长'),
            items: L([{ tag: 'NA', title: 'North America', value: '$42M', delta: '+28%', status: 'accent' }, { tag: 'EU', title: 'Europe', value: '$29M', delta: '+22%', status: 'positive' }, { tag: 'APAC', title: 'Asia-Pacific', value: '$36M', delta: '+41%', status: 'positive' }, { tag: 'MEA', title: 'Middle East', value: '$12M', delta: '+54%', status: 'warning' }], [{ tag: '华东', title: '华东大区', value: '¥4.2亿', delta: '+34%', status: 'accent' }, { tag: '华南', title: '华南大区', value: '¥3.1亿', delta: '+29%', status: 'positive' }, { tag: '华北', title: '华北大区', value: '¥2.4亿', delta: '+18%', status: 'positive' }, { tag: '西南', title: '西南大区', value: '¥1.5亿', delta: '+46%', status: 'warning' }]),
        }),
        isometric: () => ({
            layout: 'isometric', variant: 'stack', kicker: L('PLATFORM STACK', '立体技术栈'),
            title: L('Four-layer 2.5D platform architecture unifies data to delivery', '四层 2.5D 立体架构打通从底层算力到智能应用的完整闭环'),
            items: [
                { tag: 'L4', title: L('Agent Applications', '业务应用与交互层'), text: L('Executive studio, automation & interactive delivery', '多端工作台、演讲提词台与社媒长图交付'), status: 'accent' },
                { tag: 'L3', title: L('Orchestration Engine', '智能编排与治理层'), text: L('Deterministic layout compiler & compliance gates', '确定性版式编译器、审美升维与 SLOP 合规门禁'), status: 'positive' },
                { tag: 'L2', title: L('Evidence & Knowledge Graph', '证据账本与知识层'), text: L('Verified provenance ledger & brand charter lock', '多源资料融合溯源与企业品牌宪章锁'), status: 'neutral' },
                { tag: 'L1', title: L('Zero-Dep Core Runtime', '零依赖核心引擎层'), text: L('Native OOXML, SVG & offline HTML bundler', '原生可编辑 OOXML、矢量图示与离线 HTML'), status: 'neutral' },
            ],
        }),
        'issue-tree': () => ({
            layout: 'issue-tree', kicker: L('ISSUE TREE', 'MECE 议题树'),
            title: L('Three mutually exclusive levers unlock 2026 operating margin target', '三大 MECE 核心杠杆拆解全年利润率提升路径'),
            text: L('How to lift operating margin by +6 pts in FY26?', '如何实现全年营业利润率提升 6 个百分点？'),
            items: [
                { tag: '01', title: L('Revenue Mix', '增长结构优化'), value: L('+3.2 pts', '+3.2 pct'), status: 'accent', bullets: L(['Expand enterprise tier adoption to 65%', 'Bundle annual governance add-ons'], ['高毛利企业版收入占比提升至 65%', '推进年度合规与治理增值模块打包']) },
                { tag: '02', title: L('Delivery Efficiency', '交付成本压降'), value: L('+1.8 pts', '+1.8 pct'), status: 'positive', bullets: L(['Cut unit inference cost by 40%', 'Automate deployment & QA workflows'], ['推理算力单元成本压缩 40%', '端到端自动化部署与视觉质检提效']) },
                { tag: '03', title: L('Retention Leverage', '存量留存复利'), value: L('+1.0 pts', '+1.0 pct'), status: 'neutral', bullets: L(['Drive net dollar retention above 118%', 'Reduce onboarding churn in first 90 days'], ['核心客户净收入留存 NRR 突破 118%', '缩短首季上线交付周期降低流失']) },
            ],
        }),
        treemap: () => ({
            layout: 'treemap', kicker: L('PROPORTIONAL ALLOCATION', '比例矩形树图'),
            title: L('Core platform and AI cloud account for 74% of FY26 budget', '核心底座与云智算合计占全年研发预算 74%'),
            items: L([{ tag: 'CORE', title: 'Core Platform', value: '42', unit: 'M', delta: '+18%' }, { tag: 'AI', title: 'Cloud AI Runtime', value: '32', unit: 'M', delta: '+45%' }, { tag: 'DATA', title: 'Data & Governance', value: '15', unit: 'M', delta: '+22%' }, { tag: 'SEC', title: 'Security & Audit', value: '11', unit: 'M', delta: '+15%' }], [{ tag: '核心底座', title: '基础平台研发', value: '4200', unit: '万', delta: '+18%' }, { tag: '智能引擎', title: '云智算与模型', value: '3200', unit: '万', delta: '+45%' }, { tag: '数据治理', title: '证据链与数据中台', value: '1500', unit: '万', delta: '+22%' }, { tag: '安全合规', title: '安全审计与私有化', value: '1100', unit: '万', delta: '+15%' }]),
        }),
        gauge: () => ({
            layout: 'gauge', kicker: L('OKR ATTAINMENT', 'OKR 达标仪'),
            title: L('Three of four flagship OKRs surpassed quarterly thresholds', '核心经营 OKR 整体达标，交付提效提前超额完成'),
            items: [
                { tag: 'KR1', title: L('Annual ARR Attainment', '年度 ARR 营收达成'), text: L('Enterprise renewals ahead of plan', '大客户续约与增购超预期'), actual: 88, target: 80, max: 100, unit: '%', status: 'positive' },
                { tag: 'KR2', title: L('Gross Margin Level', '综合毛利率水平'), text: L('Compute optimization underway', '算力与推理成本持续优化'), actual: 74, target: 75, max: 100, unit: '%', status: 'accent' },
                { tag: 'KR3', title: L('On-Time Delivery Rate', '按期交付达标率'), text: L('Automated CI/QA gates active', '自动化质检门禁全面上线'), actual: 94, target: 90, max: 100, unit: '%', status: 'positive' },
            ],
        }),
        pricing: () => ({
            layout: 'pricing', kicker: L('PACKAGING & TIERS', '商业报价与方案矩阵'),
            title: L('Three-tier commercial packaging aligns with team maturity', '三档商业方案矩阵精准覆盖团队成长全阶段'),
            items: [
                { tag: L('STARTER', '标准版'), title: 'Standard', value: L('$990', '¥9,800'), unit: L('/yr', '/年'), text: L('Fast start for a single team', '适合单团队快速启动'), bullets: L(['✓ Up to 10 seats', '✓ Standard theme library', '✗ Private deployment'], ['✓ 10 席位协作', '✓ 标准大师主题库', '✗ 私有化部署']) },
                { tag: L('RECOMMENDED', '推荐主推'), title: 'Enterprise Pro', value: L('$2,990', '¥29,800'), unit: L('/yr', '/年'), status: 'accent', text: L('Scale across business units', '适合中大型企业规模化赋能'), bullets: L(['✓ Unlimited seats & Brand Lock', '✓ Bidirectional Office + Evidence Ledger', '✓ Dedicated customer success'], ['✓ 无限席位与品牌宪章锁', '✓ Office 双向引擎 + 权威溯源', '✓ 专属客户成功顾问']) },
                { tag: L('CUSTOM', '旗舰定制'), title: 'Private Cloud', value: L('Custom', '定制报价'), unit: '', text: L('Isolated deployment for regulated orgs', '金融政企专享隔离部署'), bullets: L(['✓ Air-gapped intranet runtime', '✓ SSO & full audit trail', '✓ 24/7 enterprise SLA'], ['✓ 全链路本地化/内网运行', '✓ SSO 单点登录与审计日志', '✓ 7×24 SLA 响应']) },
            ],
        }),
    };
    builders.flowchart = builders.mermaid;
    return builders[kind]?.() ?? {
        layout: 'bullets', title: L('New slide key takeaway', '请填写本页核心结论句'),
        bullets: L(['First supporting point with concrete evidence', 'Second supporting point and next action'], ['第一条支撑论据（建议附具体事实或数字）', '第二条支撑论据与下一步动作']),
    };
}
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
function fail(status, message, code) {
    const bilingual = splitBilingualMessage(message);
    return json(status, { ok: false, message: bilingual ? bilingual.zh : message, messageEn: englishWorkbenchMessage(message), ...(code ? { code } : {}) });
}
// Check the serialized authority before URL normalization can discard empty
// userinfo, paths, query delimiters or fragments. Browsers serialize IDNs as ASCII.
const httpAuthority = /^(?:[a-z0-9._-]+|\[[a-f0-9:.]+\])(?::\d{1,5})?$/i;
function originVerdict(request) {
    const site = request.headers.get('sec-fetch-site'), origin = request.headers.get('origin'), desktop = origin === 'dsh-app://app';
    if (site && !['same-origin', 'none'].includes(site) && !desktop)
        return fail(403, '拒绝跨站操作');
    if (origin !== null && !desktop) {
        try {
            const authority = /^https?:\/\/(.+)$/i.exec(origin)?.[1];
            const hostHeader = request.headers.get('host');
            if (!authority || !httpAuthority.test(authority) || (hostHeader !== null && !httpAuthority.test(hostHeader))) {
                return fail(403, '无效来源');
            }
            const source = new URL(origin), target = new URL(request.url);
            // The DSH bridge and TLS terminators expose an HTTP URL internally.
            // Require the original Host for this exception. Never trust X-Forwarded-Host.
            const bridgedTls = target.protocol === 'http:' && source.protocol === 'https:' && hostHeader !== null;
            if (source.protocol !== target.protocol && !bridgedTls) {
                return fail(403, '拒绝跨源操作');
            }
            const expected = hostHeader ? new URL(`${source.protocol}//${hostHeader}`) : target;
            if (source.host !== expected.host) {
                return fail(403, '拒绝跨源操作');
            }
        }
        catch {
            return fail(403, '无效来源');
        }
    }
}
function computeRevisionDiff(manifest) {
    const history = Array.isArray(manifest?.history) ? manifest.history : [];
    if (!history.length)
        return null;
    const prev = history[history.length - 1];
    const prevSlides = Array.isArray(prev?.slides) ? prev.slides : [];
    const currSlides = Array.isArray(manifest?.slides) ? manifest.slides : [];
    const prevById = new Map(prevSlides.filter(s => s?.id).map((s, idx) => [s.id, { idx, slide: s }]));
    const currById = new Map(currSlides.filter(s => s?.id).map((s, idx) => [s.id, { idx, slide: s }]));
    const diffFields = ['layout', 'variant', 'title', 'subtitle', 'kicker', 'takeaway', 'source', 'notes', 'bullets', 'items', 'rows', 'chart', 'image', 'coverPattern', 'chrome'];
    const added = [];
    const modified = [];
    currSlides.forEach((s, idx) => {
        const prior = s?.id ? prevById.get(s.id) : undefined;
        if (!prior) {
            added.push({ slide: idx + 1, id: String(s?.id || ''), title: String(s?.title || ''), layout: String(s?.layout || '') });
            return;
        }
        const fields = diffFields.filter(k => JSON.stringify(prior.slide?.[k]) !== JSON.stringify(s?.[k]));
        if (fields.length)
            modified.push({ slide: idx + 1, id: String(s.id), title: String(s.title || ''), prevTitle: String(prior.slide?.title || ''), layout: String(s.layout || ''), prevLayout: String(prior.slide?.layout || ''), fields });
    });
    const removed = prevSlides.flatMap((s, idx) => s?.id && !currById.has(s.id) ? [{ prevSlide: idx + 1, id: String(s.id), title: String(s.title || ''), layout: String(s.layout || '') }] : []);
    const reordered = JSON.stringify(prevSlides.filter(s => s?.id && currById.has(s.id)).map(s => s.id)) !== JSON.stringify(currSlides.filter(s => s?.id && prevById.has(s.id)).map(s => s.id));
    return {
        fromRevision: Math.max(0, (manifest?.revision ?? 1) - 1), toRevision: manifest?.revision ?? 0,
        prevSlideCount: prevSlides.length, currSlideCount: currSlides.length, added, removed, modified, reordered,
        themeChanged: prev?.theme !== manifest?.theme ? { from: prev?.theme || '', to: manifest?.theme || '' } : null,
    };
}
async function withTempFile(dir, prefix, ext, bytes, fn) {
    mkdirSync(dir, { recursive: true });
    const tmpPath = join(dir, prefix + randomUUID() + ext);
    writeFileSync(tmpPath, bytes);
    try {
        return await fn(tmpPath);
    }
    finally {
        rmSync(tmpPath, { force: true });
    }
}
function decodeBase64Upload(raw, minLen, errMsg) {
    if (typeof raw !== 'string' || raw.length < minLen)
        throw new Error(errMsg);
    const clean = raw.replace(/^data:[^;,]+(?:;[^;,]+)*;base64,/, '').replace(/\s+/g, '');
    if (!clean || clean.length > 34_000_000 || clean.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean))
        throw new Error(errMsg);
    return Buffer.from(clean, 'base64');
}
export class PptWorkbench {
    catalogPath;
    coaching;
    visual;
    loadEngine;
    customTrashPath;
    renders = new Map();
    constructor(options = {}) {
        this.catalogPath = options.catalogPath ?? join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'plugins', 'dsh-ppt', 'projects.jsonl');
        this.loadEngine = options.loadEngine ?? getEngine;
        this.customTrashPath = options.trashPath;
        this.coaching = new PptCoaching(join(dirname(this.catalogPath), 'rehearsals'), options.coachingModel);
        this.visual = new PptVisual(join(dirname(this.catalogPath), 'visual-reviews'), options.visualModel);
    }
    decksDir() { const dir = join(dirname(this.catalogPath), 'workbench-decks'); mkdirSync(dir, { recursive: true }); return dir; }
    tombstones(entries) {
        if (!entries.length)
            return;
        this.appendCatalog(entries.map(({ id, path }) => ({ id, path, removed: true })));
        for (const entry of entries)
            this.renders.delete(entry.id);
    }
    collectProjectArtifacts(entry, verify = false) {
        const files = pathsFor(entry.path), targets = [];
        let jsonExists = false;
        try {
            const st = lstatSync(entry.path);
            if (st.isSymbolicLink() || !st.isFile())
                throw new Error('拒绝将符号链接移入回收站');
            if (realpathSync(entry.path) !== entry.path)
                throw new Error('项目位置已改变，请在对话中重新检查');
            jsonExists = true;
        }
        catch (error) {
            if (!isMissingPath(error))
                throw error;
        }
        if (!jsonExists)
            return { targets: [], existingNames: [], keptExtras: [], missing: true };
        // A path alone cannot distinguish an older listing from a replacement file.
        const jsonBytes = verify ? ordinaryFile(entry.path) : undefined;
        if (jsonBytes && entry.jsonSha256 && entry.jsonSha256 !== digest(jsonBytes)) {
            throw new Error('工程已被修改，请重新检查工程后再移入回收站 / Project changed. Review it again before moving files to the Recycle Bin.');
        }
        const source = jsonBytes ? JSON.parse(jsonBytes.toString('utf8')) : undefined;
        if (verify && (!source || source.schemaVersion !== 1 || typeof source.deckId !== 'string'
            || entry.deckId && source.deckId !== entry.deckId || entry.revision !== undefined && source.revision !== entry.revision)) {
            throw new Error('工程已被修改，请重新检查工程后再移入回收站 / Project changed. Review it again before moving files to the Recycle Bin.');
        }
        // Strict order: .pptx -> .html -> .json so if PPTX is locked, JSON remains recoverable.
        for (const candidate of [files.pptx, files.html, files.json]) {
            try {
                const st = lstatSync(candidate);
                if (st.isSymbolicLink())
                    throw new Error('拒绝将符号链接移入回收站');
                if (!st.isFile())
                    throw new Error('仅支持将普通文件或目录移入回收站');
                if (verify && candidate !== files.json) {
                    const kind = candidate === files.pptx ? 'pptx' : 'html';
                    if (source.artifacts?.[kind] !== digest(ordinaryFile(candidate))) {
                        throw new Error('成品已被修改或缺少校验记录，已保留工程。请检查后手动清理 / Output changed or cannot be verified. Review files before removing them manually.');
                    }
                }
                targets.push(candidate);
            }
            catch (error) {
                if (!isMissingPath(error))
                    throw error;
            }
        }
        const keptExtras = [];
        const handoutPath = entry.path.slice(0, -5) + '.handout.md';
        if (existsSync(handoutPath))
            keptExtras.push(basename(handoutPath));
        if (existsSync(join(dirname(entry.path), '.history')))
            keptExtras.push('.history/');
        return { targets, existingNames: targets.map(p => basename(p)), keptExtras, missing: false };
    }
    async trashTargets(targets, signal) {
        if (!targets.length)
            return [];
        if (this.customTrashPath) {
            const moved = [];
            for (const file of targets) {
                signal?.throwIfAborted();
                const outcome = await this.customTrashPath(file, signal);
                if (existsSync(file))
                    throw new Error('文件正被其他程序占用或无法移入系统回收站');
                if (!outcome || outcome.moved !== false)
                    moved.push(basename(file));
            }
            return moved;
        }
        return (await movePathsToTrash(targets, signal)).moved.map(p => basename(p));
    }
    async trashProjects(entries, signal) {
        if (!entries.length)
            return [];
        // Preflight the complete batch before moving files, including the index writes.
        const bytes = entries.reduce((n, { id, path }) => n + Buffer.byteLength(JSON.stringify({ id, path, removed: true })) + 1, 1);
        if (lstatSync(this.catalogPath).size + bytes > CATALOG_LIMIT)
            throw new Error('项目索引已满，请备份后整理 projects.jsonl');
        const locks = [], targets = [];
        try {
            for (const entry of entries) {
                if (locks.length)
                    await new Promise(done => setImmediate(done));
                signal?.throwIfAborted();
                try {
                    if (realpathSync(entry.path) !== entry.path)
                        throw new Error('项目位置已改变，请在对话中重新检查');
                }
                catch (error) {
                    if (isMissingPath(error))
                        continue;
                    throw error;
                }
                // Share the engine's commit lock through the asynchronous OS trash call.
                const lock = entry.path + '.dsh-ppt-lock';
                try {
                    writeFileSync(lock, '', { flag: 'wx', mode: 0o600 });
                }
                catch (error) {
                    if (error.code === 'EEXIST')
                        throw new Error('该工程正在被另一次修改，请稍后重试');
                    throw error;
                }
                locks.push(lock);
                targets.push(...this.collectProjectArtifacts(entry, true).targets);
            }
            let moved;
            try {
                moved = await this.trashTargets(targets, signal);
            }
            catch (error) {
                this.tombstones(entries.filter(entry => !existsSync(entry.path)));
                throw error;
            }
            if (entries.some(entry => existsSync(entry.path)))
                throw new Error('工程已被修改，请重新检查后再移入回收站');
            this.tombstones(entries);
            return moved;
        }
        finally {
            for (const lock of locks)
                rmSync(lock, { force: true });
        }
    }
    catalog() {
        const info = lstatSync(this.catalogPath, { throwIfNoEntry: false });
        if (!info)
            return [];
        if (!info.isFile())
            throw new Error('项目索引不是普通文件，已保留原文件 / The project catalog is not a regular file.');
        if (info.size > CATALOG_LIMIT)
            throw new Error('项目索引超过 8 MiB，请备份后整理 projects.jsonl');
        const rows = new Map();
        for (const line of readFileSync(this.catalogPath, 'utf8').split('\n')) {
            try {
                const row = JSON.parse(line);
                if (typeof row.path !== 'string' || !row.path.endsWith('.json') || row.id !== digest(row.path))
                    continue;
                if (row.removed === true) {
                    rows.delete(row.id);
                    continue;
                }
                if (typeof row.title === 'string' && typeof row.updatedAt === 'string') {
                    rows.delete(row.id);
                    rows.set(row.id, {
                        id: row.id, path: row.path, title: row.title, updatedAt: row.updatedAt,
                        ...(typeof row.deckId === 'string' ? { deckId: row.deckId } : {}),
                        ...(typeof row.jsonSha256 === 'string' ? { jsonSha256: row.jsonSha256 } : {}),
                        ...(typeof row.theme === 'string' ? { theme: row.theme } : {}),
                        ...(Number.isInteger(row.slideCount) ? { slideCount: row.slideCount } : {}),
                        ...(Number.isInteger(row.revision) ? { revision: row.revision } : {}),
                        ...(row.modelRoute && typeof row.modelRoute.provider === 'string' && typeof row.modelRoute.model === 'string'
                            ? { modelRoute: { provider: row.modelRoute.provider, model: row.modelRoute.model } } : {}),
                    });
                }
            }
            catch { /* keep older rows on truncated trailing line */ }
        }
        return [...rows.values()].reverse();
    }
    recentProjects() {
        const recent = [];
        for (const project of this.catalog()) {
            try {
                if (!lstatSync(project.path).isFile())
                    continue;
            }
            catch (error) {
                if (isMissingPath(error))
                    continue;
            }
            recent.push(project);
            if (recent.length === RECENT_PROJECT_LIMIT)
                break;
        }
        return recent;
    }
    /** Recording a completed tool never turns a successful generation into an error. */
    async remember(result, args, exec) {
        const file = result?.jsonPath ?? result?.deckPath;
        if (typeof file !== 'string')
            return;
        exec?.signal?.throwIfAborted();
        const path = realpathSync(resolve(exec?.agent?.session.header.cwd ?? process.cwd(), file));
        const engine = await this.loadEngine();
        exec?.signal?.throwIfAborted();
        const jsonSha256 = digest(ordinaryFile(path));
        const { manifest } = engine.readDeckProject({ deckPath: path });
        if (manifest.schemaVersion !== 1 || typeof manifest.deckId !== 'string' || manifest.slides.some((s) => typeof s.id !== 'string'))
            return;
        let route = exec?.agent?.session.requestContext?.();
        if (!route?.provider || !route?.model)
            route = exec?.agent?.session.requestHeader?.()?.config;
        const modelRoute = typeof route?.provider === 'string' && typeof route?.model === 'string'
            ? { provider: route.provider, model: route.model }
            : this.catalog().find(p => p.path === path)?.modelRoute;
        this.appendCatalog({
            id: digest(path), path, jsonSha256, title: manifest.title, updatedAt: new Date().toISOString(),
            ...(result.deckId === manifest.deckId ? { deckId: manifest.deckId } : {}),
            ...(typeof manifest.theme === 'string' ? { theme: manifest.theme } : {}),
            ...(Array.isArray(manifest.slides) ? { slideCount: manifest.slides.length } : {}),
            ...(Number.isInteger(manifest.revision) ? { revision: manifest.revision } : {}),
            ...(modelRoute ? { modelRoute } : {}),
        });
    }
    appendCatalog(row) {
        mkdirSync(dirname(this.catalogPath), { recursive: true });
        const existing = lstatSync(this.catalogPath, { throwIfNoEntry: false });
        if (existing && !existing.isFile())
            throw new Error('项目索引不是普通文件，已保留原文件 / The project catalog is not a regular file.');
        const fd = openSync(this.catalogPath, 'a+', 0o600);
        try {
            const info = fstatSync(fd), tail = Buffer.alloc(1);
            const prefix = info.size && readSync(fd, tail, 0, 1, info.size - 1) === 1 && tail[0] !== 10 ? '\n' : '';
            const line = prefix + (Array.isArray(row) ? row : [row]).map(item => JSON.stringify(item)).join('\n') + '\n';
            if (info.size + Buffer.byteLength(line) > CATALOG_LIMIT)
                throw new Error('项目索引已满，请备份后整理 projects.jsonl');
            appendFileSync(fd, line, { flush: true });
        }
        finally {
            closeSync(fd);
        }
    }
    async project(id, fingerprint = false) {
        const key = projectId(id), entry = this.catalog().find(row => row.id === key);
        if (!entry)
            throw new Error('项目不在本机索引中，请先在对话中创建或检查演示文稿');
        try {
            if (realpathSync(entry.path) !== entry.path)
                throw new Error('项目位置已改变，请在对话中重新检查');
            checkOrdinaryFile(entry.path);
        }
        catch (error) {
            if (isMissingPath(error))
                throw new MissingProjectFile();
            throw error;
        }
        const engine = await this.loadEngine();
        // A CLI edit can change the file before the catalog is refreshed. An open
        // editor must be tied to the actual JSON it loaded, not an older list row.
        const jsonSha256 = fingerprint ? digest(ordinaryFile(entry.path)) : undefined;
        const { manifest } = engine.readDeckProject({ deckPath: entry.path });
        if (entry.deckId && manifest.deckId !== entry.deckId)
            throw new Error('工程已被修改，请在对话中重新检查工程 / This path now contains a different project. Check it again in chat.');
        return { entry, engine, manifest, files: pathsFor(entry.path), jsonSha256 };
    }
    async view(id) {
        const { entry, engine, manifest, files, jsonSha256 } = await this.project(id, true);
        const check = bilingualQuality(engine.checkDeck({ deckPath: entry.path }));
        let html = '';
        try {
            html = ordinaryFile(files.html).toString('utf8');
        }
        catch { /* legacy JSON-only project */ }
        const render = this.renders.get(entry.id);
        let currentRender;
        if (render && render.revision === manifest.revision) {
            try {
                if (digest(ordinaryFile(files.pptx)) === render.sourceSha256)
                    currentRender = render;
            }
            catch { /* A missing output must not prevent recovery from JSON via Save a copy. */ }
        }
        if (render && !currentRender)
            this.renders.delete(entry.id);
        const langCode = manifest.language === 'en' ? 'en' : 'zh';
        const rawPace = engine.computePaceBudget?.(manifest, manifest.targetMinutes) ?? computePaceBudgetFallback(manifest, manifest.targetMinutes);
        const overrunSlides = Array.isArray(rawPace?.overrunSlides) ? rawPace.overrunSlides : (Array.isArray(rawPace?.overBudgetSlides) ? rawPace.overBudgetSlides : []);
        const paceBudget = {
            ...rawPace,
            slideCount: typeof rawPace?.slideCount === 'number' ? rawPace.slideCount : (Array.isArray(manifest.slides) ? manifest.slides.length : 0),
            overBudget: typeof rawPace?.overBudget === 'boolean' ? rawPace.overBudget : (rawPace?.status === 'over-budget' || overrunSlides.length > 0),
            overrunSlides,
            deltaMinutes: typeof rawPace?.deltaMinutes === 'number' ? rawPace.deltaMinutes : (typeof rawPace?.deltaSeconds === 'number' ? Math.round((rawPace.deltaSeconds / 60) * 10) / 10 : 0),
        };
        return {
            ok: true,
            project: {
                ...entry, jsonSha256, title: manifest.title, slideCount: manifest.slides.length, deckId: manifest.deckId, revision: manifest.revision, theme: manifest.theme ?? 'data',
                taste: manifest.taste ?? null, brand: manifest.brand ?? null, brandKit: manifest.brandKit ?? null,
                evidence: Array.isArray(manifest.evidence) ? manifest.evidence : [], revisionDiff: computeRevisionDiff(manifest),
                targetMinutes: manifest.targetMinutes ?? null, paceBudget,
                themes: engine.listThemes?.(langCode) ?? [], presets: engine.listMasterPresets?.(langCode) ?? [],
                tasteRecipes: engine.listAllTasteRecipes?.(dirname(entry.path)) ?? [], slides: manifest.slides,
                undoAvailable: manifest.history.length, quality: check, html, dataModel: manifest.dataModel ?? null,
                assets: Object.fromEntries(Object.entries(manifest.assets ?? {}).map(([k, v]) => [k, { data: v.data, mime: v.mime }])),
                render: currentRender ? { pageCount: currentRender.pngPaths.length, missingFonts: currentRender.missingFonts ?? [] } : null,
            },
        };
    }
    revision(body, manifest, path) {
        if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision !== manifest.revision
            || body.expectedDeckId !== undefined && body.expectedDeckId !== manifest.deckId
            || body.expectedJsonSha256 !== undefined && body.expectedJsonSha256 !== digest(ordinaryFile(path))) {
            throw new Error('项目已被修改，请重新打开后再编辑；当前输入保留');
        }
    }
    catalogSelection(body, batch = false) {
        const raw = batch ? body.ids : [body.id];
        if (!Array.isArray(raw) || !raw.length || raw.length > 100)
            throw new Error('请选择 1–100 个项目进行批量操作');
        const ids = new Set(raw.map(projectId));
        // Older clients only supplied ids. Once a snapshot is supplied, require
        // exactly one precondition per id and check the entire set before moving.
        const expected = new Map();
        if (!batch)
            expected.set(projectId(body.id), body);
        else if (body.expectedProjects !== undefined) {
            const rows = body.expectedProjects;
            const invalid = '项目版本信息不完整，请重新选择项目 / Select the projects again to refresh their versions.';
            if (!Array.isArray(rows) || rows.length !== ids.size)
                throw new Error(invalid);
            for (const row of rows) {
                if (!row || !ids.has(row.id) || expected.has(row.id)
                    || [row.expectedRevision, row.expectedDeckId, row.expectedJsonSha256, row.expectedUpdatedAt].every(value => value === undefined))
                    throw new Error(invalid);
                expected.set(row.id, row);
            }
        }
        const byId = new Map(this.catalog().map(row => [row.id, row]));
        const entries = [];
        for (const id of ids) {
            const entry = byId.get(id), snapshot = expected.get(id);
            if (!entry)
                continue; // Idempotent retry after a partially completed OS trash operation.
            if (snapshot && (snapshot.expectedRevision !== undefined && snapshot.expectedRevision !== entry.revision
                || snapshot.expectedDeckId !== undefined && snapshot.expectedDeckId !== entry.deckId
                || snapshot.expectedJsonSha256 !== undefined && snapshot.expectedJsonSha256 !== entry.jsonSha256
                || snapshot.expectedUpdatedAt !== undefined && snapshot.expectedUpdatedAt !== entry.updatedAt)) {
                throw new Error('项目已被修改，请刷新列表并重新确认 / The project has changed. Refresh the list and confirm again.');
            }
            entries.push(entry);
        }
        return entries;
    }
    themeId(value) {
        if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(value.trim()))
            throw new Error('主题名称无效');
        return value.trim();
    }
    themeOrAuto(value) {
        return typeof value === 'string' && value.trim() ? (value.trim() === 'auto' ? 'auto' : this.themeId(value)) : 'auto';
    }
    brandPatch(value) {
        if (value === null)
            return null;
        if (!value || typeof value !== 'object' || Array.isArray(value))
            throw new Error(BRAND_ERR);
        const out = {};
        for (const [key, item] of Object.entries(value)) {
            if (!BRAND_KEYS.has(key))
                throw new Error(BRAND_ERR);
            if (item === undefined)
                continue;
            if (['primaryColor', 'secondaryColor', 'backgroundColor', 'textColor', 'coverBg'].includes(key)) {
                if (item === '' || item === null)
                    out[key] = null;
                else if (typeof item === 'string' && /^#[0-9A-Fa-f]{6}$/.test(item.trim()))
                    out[key] = item.trim().toUpperCase();
                else
                    throw new Error(BRAND_ERR);
            }
            else if (key === 'fontFamily' || key === 'headingFont') {
                if (item === '' || item === null)
                    out[key] = null;
                else if (typeof item === 'string' && /^[\p{L}\p{N} _-]{1,80}$/u.test(item.trim()))
                    out[key] = item.trim();
                else
                    throw new Error(BRAND_ERR);
            }
            else if (key === 'coverMode') {
                if (item === '' || item === null)
                    out.coverMode = null;
                else if (item === 'standard' || item === 'inverted-accent')
                    out.coverMode = item;
                else
                    throw new Error(BRAND_ERR);
            }
            else if (key === 'name' || key === 'footer') {
                if (typeof item !== 'string' || item.length > (key === 'footer' ? 100 : 200) || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(item))
                    throw new Error(BRAND_ERR);
                out[key] = item;
            }
            else if (key === 'watermark') {
                if (item === null || item === '')
                    out.watermark = '';
                else if (typeof item === 'string' && item.trim().length <= 48 && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(item))
                    out.watermark = item.trim();
                else
                    throw new Error('保密水印最多 48 字符且不能包含控制字符');
            }
            else if (key === 'logo') {
                if (item === null)
                    out.logo = null;
                else if (typeof item === 'string' && item.length <= 7_000_000 && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(item))
                    out.logo = item;
                else
                    throw new Error(UPLOAD_ONLY_ERR);
            }
            else if (key === 'chromeStyle') {
                if (item === null)
                    out.chromeStyle = null;
                else if (typeof item === 'string' && ALLOWED_CHROME_STYLES.has(item))
                    out.chromeStyle = item;
                else
                    throw new Error(CHROME_ERR);
            }
            else if (key === 'cardMaterial') {
                out.cardMaterial = parseOptEnum(item, ALLOWED_CARD_MATERIALS, '卡片材质名称无效 / Invalid cardMaterial') ?? null;
            }
            else if (key === 'iconMode') {
                out.iconMode = parseOptEnum(item, ALLOWED_ICON_MODES, '图标模式无效 / Invalid iconMode') ?? null;
            }
            else if (key === 'taste') {
                if (item === null || item === '')
                    out.taste = null;
                else if (typeof item === 'string' && item.length <= 64)
                    out.taste = item.trim();
                else
                    throw new Error('品味配方 ID 无效');
            }
            else if (key === 'templateMaster') {
                if (item === null) {
                    out.templateMaster = null;
                    continue;
                }
                if (!item || typeof item !== 'object' || Array.isArray(item))
                    throw new Error('企业模板母版参数无效');
                const tm = item;
                forbidKeys(tm, ['pptxPath', 'path', 'filePath', 'outputDir']);
                if (tm.mode !== undefined && (typeof tm.mode !== 'string' || !ALLOWED_TEMPLATE_MASTER_MODES.has(tm.mode)))
                    throw new Error(TM_MODE_ERR);
                if (tm.enabled !== undefined && typeof tm.enabled !== 'boolean')
                    throw new Error('企业模板母版 enabled 必须为布尔值');
                out.templateMaster = { ...tm, ...(typeof tm.sourceFile === 'string' ? { sourceFile: cleanUploadName(tm.sourceFile) } : {}) };
            }
        }
        return out;
    }
    templateMasterAssetsPatch(value) {
        if (value === undefined || value === null)
            return undefined;
        if (typeof value !== 'object' || Array.isArray(value))
            throw new Error('企业模板母版资产格式无效');
        const out = {};
        for (const [id, rawAsset] of Object.entries(value)) {
            if (!/^img-[0-9a-f]{64}$/.test(id) || !rawAsset || typeof rawAsset !== 'object' || Array.isArray(rawAsset))
                throw new Error('企业模板母版资产格式无效');
            const a = rawAsset;
            if (typeof a.data !== 'string' || a.data.length > 7_000_000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(a.data))
                throw new Error(UPLOAD_ONLY_ERR);
            out[id] = { width: Number(a.width) || 0, height: Number(a.height) || 0, mime: typeof a.mime === 'string' ? a.mime : 'image/png', data: a.data };
        }
        return Object.keys(out).length ? out : undefined;
    }
    itemsPatch(value) {
        const err = '结构化卡片内容无效';
        if (!Array.isArray(value) || value.length > 8)
            throw new Error(err);
        return value.map(entry => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry))
                throw new Error(err);
            const raw = entry, clean = {};
            if (Object.keys(raw).some(k => !ITEM_KEYS.has(k)))
                throw new Error(err);
            const strSpecs = [
                ['tag', raw.tag ?? raw.badge, 120], ['title', raw.title, 300], ['text', raw.text ?? raw.body, 1500],
                ['unit', raw.unit, 120], ['delta', raw.delta, 120], ['role', raw.role, 120],
                ['conversion', raw.conversion, 120], ['icon', raw.icon, 48], ['avatar', raw.avatar, 64],
            ];
            for (const [k, v, cap] of strSpecs) {
                if (v !== undefined) {
                    if (typeof v !== 'string' || v.length > cap)
                        throw new Error(err);
                    if (v.trim())
                        clean[k] = v.trim();
                }
            }
            if (raw.value !== undefined) {
                if (!((typeof raw.value === 'string' && raw.value.length <= 120) || (typeof raw.value === 'number' && Number.isFinite(raw.value))))
                    throw new Error(err);
                if (String(raw.value).trim() !== '')
                    clean.value = String(raw.value).trim();
            }
            const status = raw.status ?? raw.tone;
            if (status !== undefined && status !== '') {
                if (typeof status !== 'string' || !ALLOWED_ITEM_STATUS.has(status))
                    throw new Error(err);
                clean.status = status;
            }
            if (raw.bullets !== undefined) {
                if (!Array.isArray(raw.bullets) || raw.bullets.length > 8 || raw.bullets.some(b => typeof b !== 'string' || b.length > 500))
                    throw new Error(err);
                const lines = raw.bullets.map(b => b.trim()).filter(Boolean);
                if (lines.length)
                    clean.bullets = lines;
            }
            for (const nk of ['x', 'y', 'size', 'before', 'after', 'actual', 'target', 'max']) {
                const nv = raw[nk];
                if (nv !== undefined && (typeof nv !== 'number' || !Number.isFinite(nv)))
                    throw new Error(err);
                if (typeof nv === 'number')
                    clean[nk] = nv;
            }
            for (const gk of ['start', 'span']) {
                const gv = raw[gk];
                if (gv !== undefined && (typeof gv !== 'number' || !Number.isFinite(gv) || gv < 0 || gv > 999))
                    throw new Error(err);
                if (typeof gv === 'number')
                    clean[gk] = gv;
            }
            if (raw.milestone !== undefined && typeof raw.milestone !== 'boolean')
                throw new Error(err);
            if (raw.milestone === true)
                clean.milestone = true;
            return clean;
        });
    }
    patch(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value))
            throw new Error('修改内容无效');
        const raw = value, result = {};
        if (Object.hasOwn(raw, 'items') && Object.hasOwn(raw, 'cards'))
            throw new Error('结构化卡片内容无效');
        const optEnumFields = {
            coverPattern: [ALLOWED_COVER_PATTERNS, '封面底纹名称无效'],
            chrome: [ALLOWED_CHROME_STYLES, CHROME_ERR],
            cardMaterial: [ALLOWED_CARD_MATERIALS, '卡片材质名称无效 / Invalid cardMaterial'],
            iconMode: [ALLOWED_ICON_MODES, '图标模式无效 / Invalid iconMode'],
            tableStyle: [ALLOWED_TABLE_STYLES, '表格样式无效'],
        };
        for (const [key, item] of Object.entries(raw)) {
            if (['title', 'subtitle', 'kicker', 'takeaway', 'source', 'text', 'formula', 'notes', 'language', 'filename', 'url', 'xLabel', 'yLabel'].includes(key)) {
                if (typeof item !== 'string' || item.length > 8000)
                    throw new Error('文字字段过长或无效');
                result[key] = item;
            }
            else if (key === 'code' || key === 'mermaid') {
                if (typeof item !== 'string' || item.length > 16000)
                    throw new Error(key === 'code' ? '代码片段无效或超过 16,000 字符' : 'Mermaid 代码无效或超过 16,000 字符');
                result[key] = item;
            }
            else if (optEnumFields[key]) {
                result[key] = parseOptEnum(item, optEnumFields[key][0], optEnumFields[key][1]);
            }
            else if (key === 'quadrants') {
                if (item === null) {
                    result.quadrants = undefined;
                    continue;
                }
                if (!Array.isArray(item) || item.length !== 4 || item.some(q => typeof q !== 'string' || q.length > 80))
                    throw new Error('象限名称需为 4 项字符串');
                result.quadrants = item;
            }
            else if (key === 'bullets') {
                if (!Array.isArray(item) || item.length > 50 || item.some(v => typeof v !== 'string' || v.length > 2000))
                    throw new Error('要点内容无效');
                result.bullets = item;
            }
            else if (key === 'layout') {
                if (typeof item !== 'string' || !ALLOWED_LAYOUTS.has(item))
                    throw new Error('版式名称无效');
                result.layout = item;
            }
            else if (key === 'variant') {
                if (item !== null && item !== '' && (typeof item !== 'string' || !/^[a-z0-9-]{1,40}$/.test(item)))
                    throw new Error('版式变体名称过长或无效');
                result.variant = item || undefined;
            }
            else if (key === 'items' || key === 'cards') {
                result.items = this.itemsPatch(item);
            }
            else if (key === 'rows') {
                if (!Array.isArray(item) || item.length < 1 || item.length > 50 || !Array.isArray(item[0]) || item[0].length < 1 || item[0].length > 12 ||
                    item.some(r => !Array.isArray(r) || r.length !== item[0].length || r.some(c => !((typeof c === 'string' && c.length <= 500) || (typeof c === 'number' && Number.isFinite(c)))))) {
                    throw new Error('表格内容需为 1–50 行、1–12 列的文字或有限数字，且每行格数一致');
                }
                result.rows = item;
            }
            else if (key === 'visual') {
                if (item === null) {
                    result.visual = undefined;
                    continue;
                }
                if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(k => !VISUAL_KEYS.has(k)))
                    throw new Error('排版设置无效或字号超出允许范围');
                const out = {}, ranges = { titleSize: [24, 60], bodySize: [14, 28], chartLabelSize: [12, 24] };
                for (const [vk, vv] of Object.entries(item)) {
                    if (vv === undefined)
                        continue;
                    if (ranges[vk]) {
                        if (typeof vv !== 'number' || !Number.isInteger(vv) || vv < ranges[vk][0] || vv > ranges[vk][1])
                            throw new Error('排版设置无效或字号超出允许范围');
                        out[vk] = vv;
                    }
                    else if (vk === 'density') {
                        if (typeof vv !== 'string' || !ALLOWED_DENSITIES.has(vv))
                            throw new Error('排版设置无效或字号超出允许范围');
                        out.density = vv;
                    }
                    else if (vk === 'tableStyle') {
                        if (typeof vv !== 'string' || !ALLOWED_TABLE_STYLES.has(vv))
                            throw new Error('表格样式无效');
                        out.tableStyle = vv;
                    }
                    else if (vk === 'chrome' && vv !== null) {
                        if (typeof vv !== 'string' || !ALLOWED_CHROME_STYLES.has(vv))
                            throw new Error(CHROME_ERR);
                        out.chrome = vv;
                    }
                }
                result.visual = out;
            }
            else if (key === 'columns') {
                if (item === null) {
                    result.columns = undefined;
                    continue;
                }
                if (!Array.isArray(item) || item.length < 1 || item.length > 52 || item.some(c => typeof c !== 'string' || c.length > 120))
                    throw new Error('甘特图列头无效');
                result.columns = item;
            }
            else if (key === 'evidenceIds') {
                if (item === null) {
                    result.evidenceIds = undefined;
                    continue;
                }
                if (!Array.isArray(item) || item.length > 16 || item.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,24}$/.test(id.trim())))
                    throw new Error('证据编号 evidenceIds 格式无效');
                result.evidenceIds = item.map(id => String(id).trim().toUpperCase());
            }
            else if (key === 'imageBrief') {
                if (item === null || item === '')
                    result.imageBrief = null;
                else if (typeof item === 'string' && item.length <= 1000)
                    result.imageBrief = item.trim();
                else if (item && typeof item === 'object' && !Array.isArray(item)) {
                    if (Object.keys(item).some(k => !['prompt', 'aspect', 'mood', 'safeZone', 'style'].includes(k)))
                        throw new Error('智能配图需求字段无效');
                    result.imageBrief = item;
                }
                else
                    throw new Error('智能配图需求格式无效');
            }
            else if (key === 'image') {
                if (item === null) {
                    result.image = null;
                    continue;
                }
                if (!item || typeof item !== 'object' || Array.isArray(item))
                    throw new Error('请选择 PNG 或 JPEG 图片');
                const img = item;
                if (Object.keys(img).some(k => !['src', 'assetId', 'alt', 'fit', 'focalPoint', 'caption'].includes(k)))
                    throw new Error(UPLOAD_ONLY_ERR);
                const okSrc = typeof img.src === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(img.src);
                const okAsset = img.src === undefined && typeof img.assetId === 'string' && /^img-[0-9a-f]{64}$/.test(img.assetId);
                if (!okSrc && !okAsset)
                    throw new Error(UPLOAD_ONLY_ERR);
                if (['alt', 'caption'].some(k => img[k] !== undefined && (typeof img[k] !== 'string' || img[k].length > 2000)) || (img.fit !== undefined && !['contain', 'cover'].includes(String(img.fit))))
                    throw new Error('图片说明或适应方式无效');
                if (img.focalPoint !== undefined && !ALLOWED_FOCAL_POINTS.has(String(img.focalPoint)))
                    throw new Error('图片裁切焦点仅支持 center / top / bottom / left / right');
                result.image = item;
            }
            else
                throw new Error('面板不支持修改此字段：' + key);
        }
        return result;
    }
    pptxBytes(raw) {
        const bytes = decodeBase64Upload(raw, 120, PPTX_UPLOAD_ERR);
        if (bytes.byteLength < 100 || bytes.byteLength > ABSORB_PPTX_LIMIT || bytes[0] !== 0x50 || bytes[1] !== 0x4b)
            throw new Error(PPTX_UPLOAD_ERR);
        return new Uint8Array(bytes);
    }
    officeBytes(raw, fileName) {
        const match = /\.(xlsx|csv|tsv|docx|pdf|html|htm)$/i.exec(typeof fileName === 'string' ? fileName.trim() : '');
        if (!match)
            throw new Error(OFFICE_UPLOAD_ERR);
        const ext = '.' + match[1].toLowerCase(), bytes = decodeBase64Upload(raw, 4, OFFICE_UPLOAD_ERR);
        if (!bytes.byteLength || bytes.byteLength > ABSORB_PPTX_LIMIT)
            throw new Error(OFFICE_UPLOAD_ERR);
        if ((ext === '.xlsx' || ext === '.docx') && (bytes.byteLength < 100 || bytes[0] !== 0x50 || bytes[1] !== 0x4b))
            throw new Error(OFFICE_UPLOAD_ERR);
        if (ext === '.pdf' && !bytes.subarray(0, Math.min(1024, bytes.byteLength)).toString('latin1').includes('%PDF-'))
            throw new Error('请选择有效的 PDF 文件');
        if ((ext === '.html' || ext === '.htm') && bytes.includes(0))
            throw new Error('请选择有效的 HTML 文件');
        return { bytes: new Uint8Array(bytes), ext };
    }
    flagshipDemoSlides(lang, includeMermaid) {
        const L = (e, z) => (lang === 'en' ? e : z);
        const slides = [
            {
                layout: 'cover', kicker: L('FLAGSHIP SHOWCASE · 1.0', '旗舰功能全景示例 · 1.0'),
                title: L('Enterprise AI Delivery & Financial Telemetry', '企业级智能交付平台：效能跃迁与经营全景'),
                subtitle: L('Native PPTX + Interactive HTML + Verified Data & Diagrams', '同源构建可编辑 PPTX · 交互放映 · 原生公式与专业图示'),
                notes: L('Welcome everyone. In the next eight minutes we will walk through our flagship delivery telemetry, system architecture, quarterly roadmap, and capital efficiency.', '各位领导同事好，接下来用八分钟为大家汇报本季度企业级智能交付平台的核心成效、系统架构、路线图与资金流向全景。'),
            },
            {
                layout: 'kpi', variant: 'grid', kicker: 'EXECUTIVE SUMMARY',
                title: L('Headline metrics surpassed annual targets ahead of schedule', '三大核心指标提前达成全年基准并实现正向复利'),
                items: [
                    { tag: 'ARR', value: '1.85', unit: L('B', '亿'), delta: L('+42% YoY', '同比 +42%'), title: L('Annual Recurring Revenue', '年度经常性收入'), status: 'positive' },
                    { tag: 'NRR', value: '118%', delta: L('+6 pts', '提升 6 pct'), title: L('Net Dollar Retention', '核心客户净收入留存'), status: 'accent' },
                    { tag: 'CYCLE', value: '5', unit: L('days', '天'), delta: L('-64% lead time', '交付周期缩短 64%'), title: L('End-to-End Delivery', '端到端平均交付周期'), status: 'positive' },
                ],
                takeaway: L('Platform standardization drove 42% revenue expansion while cutting deployment lead time by 64%.', '标准化工程底座驱动营收同比增长 42%，同时将客户上线周期从 14 天压缩至 5 天。'),
                source: L('Source: Q4 Audited Financial & Ops Ledger', '数据来源：Q4 经核验财务与交付运营台账'),
                notes: L('First, look at our headline KPIs: ARR reached 1.85 billion with 42 percent year-over-year growth and 118 percent net retention.', '首先看核心经营指标：年度经常性收入突破 1.85 亿，同比增长 42%，净收入留存达 118%。'),
            },
            {
                layout: 'architecture', variant: 'layered', kicker: 'SYSTEM ARCHITECTURE',
                title: L('Three-tier deterministic engine guarantees zero-drift multi-format output', '三层确定性构建架构保障多端同源交付零漂移'),
                items: [
                    { tag: L('Experience', '交互与工作台'), title: L('Studio & Presenter Console', '工作台预览与双屏提词台'), bullets: L(['Click-to-focus editing', 'Dual-screen P / Laser L'], ['点击画布直达编辑', 'P 键双屏提词 / L 激光笔']) },
                    { tag: L('Orchestration', '智能编排层'), title: L('Director, Mermaid & Office Bridge', '导演引擎 · Office 直吞 · 文献桥接'), bullets: L(['XLSX/DOCX profiling', 'dsh-cite & Remotion'], ['Excel/Word 自动成稿', 'dsh-cite 文献与视频分镜']) },
                    { tag: L('Foundation', '原生底层'), title: L('Dual-Target OOXML & HTML Compiler', 'OOXML 原生图形与离线 HTML 编译器'), bullets: L(['Native <m:oMath> & charts', 'WCAG >= 4.5:1 guard'], ['原生公式与可编辑图表', 'WCAG >= 4.5:1 对比度门禁']) },
                    { tag: L('Cross-cutting', '安全合规'), title: L('Zero-Exfiltration & Atomic Undo', '离线安全沙箱与 20 步原子撤销'), status: 'accent', bullets: L(['Zero external network', 'Revision-guarded store'], ['零外链纯净交付', '修订号防并发覆盖']) },
                ],
                notes: L('Our architecture separates experience, orchestration, and deterministic OOXML emission so edits stay synchronized across HTML and PowerPoint.', '系统采用交互层、编排层与原生编译器三层解耦设计，任何微调均可原子级同步至 HTML 与 PPTX。'),
            },
            {
                layout: 'gantt', variant: 'quarters', kicker: 'DELIVERY ROADMAP', columns: ['Q1', 'Q2', 'Q3', 'Q4'],
                title: L('Four-quarter rollout moves from core engine to full ecosystem', '全年四季度路线图：从底层双模引擎迈向全生态闭环'),
                items: [
                    { tag: L('Core', '核心底座'), title: L('Native charts & 24 curated themes', '原生可编辑图表与 24 套大师主题'), start: 0, span: 1.5, status: 'accent' },
                    { tag: L('Import', '文档翻新'), title: L('Round-trip .pptx & Excel/Word ingestion', 'PPTX 双向导回与 Excel/Word 直吞'), start: 1, span: 1.5, status: 'positive' },
                    { tag: L('Ecosystem', '生态协同'), title: L('dsh-cite bibliography & Remotion video pack', 'dsh-cite 学术文献与 Remotion 视频分镜'), start: 2, span: 1.5, status: 'accent' },
                    { tag: L('GA', '全量验收'), title: L('v1.0 Enterprise Flagship Release', 'v1.0 旗舰版全面验收发布'), start: 3, span: 0, milestone: true, status: 'warning' },
                ],
                notes: L('On the timeline, Q1 and Q2 established native charts and Office ingestion, while Q3 and Q4 completed ecosystem bridges.', '从推进节奏看，上半年夯实了原生图表与文档解析能力，下半年打通了文献与视频分镜全生态。'),
            },
            {
                layout: 'sankey', kicker: 'CAPITAL FLOW',
                title: L('Revenue-to-operating-income flow shows 34.5% operating leverage', '总营收至营业利润全链路流向拆解展现 34.5% 经营杠杆'),
                items: [
                    ['Total Revenue', '总营收', 'Gross Profit', '毛利润', '68.5', 'positive'],
                    ['Total Revenue', '总营收', 'Cost of Revenue', '交付成本', '31.5', 'neutral'],
                    ['Gross Profit', '毛利润', 'R&D Investment', '研发投入', '22.0', 'accent'],
                    ['Gross Profit', '毛利润', 'Sales & Ops', '市场与运营', '12.0', 'warning'],
                    ['Gross Profit', '毛利润', 'Operating Income', '营业利润', '34.5', 'positive'],
                ].map(([te, tz, le, lz, value, status]) => ({ tag: L(te, tz), title: L(le, lz), value, unit: L('M', '百万'), status })),
                takeaway: L('Strong gross margin (68.5%) funds sustained R&D while yielding 34.5% operating profit.', '68.5% 的高毛利空间支撑了 22% 的研发强度，并沉淀出 34.5% 的健康营业利润。'),
                notes: L('This Sankey diagram traces every dollar from top-line revenue through gross profit into R&D, operations, and operating income.', '这张桑基图清晰展示了从总营收扣除交付成本后，毛利润在研发、运营与营业利润之间的精确分配。'),
            },
            {
                layout: 'marimekko', kicker: 'MARKET LANDSCAPE',
                title: L('Segment sizing & share show leadership across high-value verticals', '细分市场规模与份额矩阵凸显高价值赛道领先身位'),
                rows: L([['Vendor / Segment', 'Enterprise (45B)', 'Financial (32B)', 'Industrial (23B)'], ['Flagship', '44%', '38%', '31%'], ['Vendor B', '32%', '36%', '34%'], ['Others', '24%', '26%', '35%']], [['厂商 / 赛道', '政企数字化 (450亿)', '金融信创 (320亿)', '工业智造 (230亿)'], ['本平台', '44%', '38%', '31%'], ['厂商 B', '32%', '36%', '34%'], ['其他', '24%', '26%', '35%']]),
                notes: L('Across the three major verticals sized proportionally by column width, we lead in both Enterprise and Financial sectors.', '不等宽市场图按各赛道体量比例切分列宽，我们在政企数字化与金融信创两大核心市场份额稳居第一。'),
            },
            {
                layout: 'callout', variant: 'formula', kicker: 'QUANTITATIVE OBJECTIVE',
                title: L('Regularized scoring objective balances accuracy and visual sparsity', '量化目标函数：以原生 Office 公式精确表达准确率与稀疏正则项'),
                formula: '\\mathcal{L}(\\theta) = \\frac{1}{N}\\sum_{i=1}^{N} \\left(y_i - \\hat{y}_i(\\theta)\\right)^2 + \\lambda \\|\\theta\\|_2^2',
                text: L('Compiled into native PowerPoint Office Math (OMML) equations and HTML MathML — directly editable in Word/PowerPoint equation tools.', '同时编译为 PowerPoint 原生 Office Math (OMML) 公式对象与 HTML MathML，在 Office 公式编辑器中可直接双击修改。'),
                notes: L('Notice the equation is rendered natively as Office Math rather than a static bitmap.', '页面中的公式为原生 Office Math 对象，而非静态截图，导出后可无损放大与二次编辑。'),
            },
        ];
        if (includeMermaid) {
            slides.push({
                layout: 'mermaid', variant: 'flowchart', kicker: 'NATIVE MERMAID FLOW',
                title: L('Mermaid diagram compiles into editable PowerPoint shapes & connectors', 'Mermaid 流程图直接编译为可拖拽连接的原生 PPT 矢量形状'),
                mermaid: L('flowchart LR\n  A([Raw Sources]) --> B{Auto-Director}\n  B -->|Excel / CSV| C[Charts & Sankey]\n  B -->|Markdown / DOCX| D[41 Canonical Layouts]\n  C --> E[(Editable PPTX)]\n  D --> E', 'flowchart LR\n  A([多源材料输入]) --> B{智能导演引擎}\n  B -->|Excel / CSV| C[桑基与原生图表]\n  B -->|Word / 大纲| D[41 种专业版式]\n  C --> E[(原生可编辑 PPTX)]\n  D --> E'),
                takeaway: L('Moving any node box in PowerPoint automatically keeps attached <p:cxnSp> connectors linked.', '在 PowerPoint 中拖动任意节点方框，相连的矢量连接线会自动跟随联动。'),
                notes: L('This flowchart is generated directly from Mermaid syntax into native PowerPoint shapes and attached connectors.', '该流程图由 Mermaid 语法直接编译为原生 PPT 形状与绑定连接器，非静态贴图。'),
            });
        }
        slides.push({
            layout: 'closing', kicker: 'NEXT STEPS',
            title: L('Ready to customize, export One-Pager, or render Video Storyboard', '即刻体验：编辑本页、导出高管一页纸或生成 Remotion 视频分镜'),
            subtitle: L('Try clicking any text on the canvas, switching themes in Style Studio, or pressing P in standalone HTML.', '点击左侧画布文字即可定位修改，也可前往“风格与母版”一键换肤，或点击“下载成品”导出多种交付物。'),
            notes: L('Thank you! Feel free to explore editing, Style Studio, One-Pager HTML, and Remotion video export.', '感谢体验旗舰示例工程！欢迎继续试用页面编辑、换肤、高管一页纸与 Remotion 视频导出。'),
        });
        return slides;
    }
    buildExportArtifact(kind, entry, manifest, files, engine, opts) {
        const stem = basename(entry.path, '.json');
        if (kind === 'xlsx') {
            if (typeof engine.renderDeckWorkbookXlsx !== 'function')
                throw new Error('当前引擎版本暂不支持 Excel 工作簿导出');
            return { name: stem + '.xlsx', bytes: new Uint8Array(engine.renderDeckWorkbookXlsx(manifest)) };
        }
        if (kind === 'docx') {
            if (typeof engine.renderDeckReportDocx !== 'function')
                throw new Error('当前引擎版本暂不支持 Word 文档导出');
            return { name: stem + '.docx', bytes: new Uint8Array(engine.renderDeckReportDocx(manifest, manifest.language)) };
        }
        if (kind === 'qa-prep') {
            if (typeof engine.renderQaPrepMarkdown !== 'function')
                throw new Error('当前引擎版本暂不支持会前质询预案导出');
            return { name: stem + '.qa-prep.md', bytes: strToU8(engine.renderQaPrepMarkdown(manifest, manifest.language)) };
        }
        if (kind === 'handout') {
            // The sibling .md can be an older export or a user-edited file. Render this revision in memory.
            const md = engine.renderHandoutMarkdown?.(manifest, manifest.language) ?? speakerNotes(manifest);
            return { name: stem + '.handout.md', bytes: strToU8(md) };
        }
        if (kind === 'onepager') {
            const html = engine.renderOnePagerHtml?.(manifest, manifest.language) ?? renderOnePagerHtmlFallback(manifest, manifest.language);
            return { name: stem + '-onepager.html', bytes: strToU8(html) };
        }
        if (kind === 'social-carousel') {
            if (typeof engine.renderSocialCarouselHtml !== 'function')
                throw new Error('当前引擎版本暂不支持社媒长图卡片导出');
            return { name: stem + '-carousel.html', bytes: strToU8(engine.renderSocialCarouselHtml(manifest, { ratio: opts.ratio === '1:1' ? '1:1' : '4:5', lang: manifest.language })) };
        }
        if (kind === 'subtitles') {
            const fmt = opts.format === 'vtt' ? 'vtt' : 'srt';
            const text = fmt === 'vtt' ? (engine.renderSubtitlesVtt?.(manifest, manifest.language) ?? '') : (engine.renderSubtitlesSrt?.(manifest, manifest.language) ?? '');
            if (!text)
                throw new Error('当前引擎版本暂不支持配音字幕导出');
            return { name: `${stem}.${fmt}`, bytes: strToU8(text) };
        }
        if (kind === 'remotion') {
            const palette = ((engine.resolveTheme?.(manifest.theme)?.palette) ?? {});
            const pace = engine.computePaceBudget?.(manifest, manifest.targetMinutes) ?? computePaceBudgetFallback(manifest, manifest.targetMinutes);
            const bundle = buildRemotionBundleFiles(manifest, { fps: 30, format: 'landscape', themeTokens: palette, paceBudget: pace });
            if (typeof engine.renderSubtitlesSrt === 'function')
                bundle.files['captions.srt'] = engine.renderSubtitlesSrt(manifest, manifest.language);
            if (typeof engine.renderSubtitlesVtt === 'function')
                bundle.files['captions.vtt'] = engine.renderSubtitlesVtt(manifest, manifest.language);
            return { name: stem + '-remotion.zip', bytes: zipSync(Object.fromEntries(Object.entries(bundle.files).map(([k, v]) => [k, strToU8(v)])), { level: 0 }) };
        }
        const path = files[kind];
        return { name: basename(path), bytes: ordinaryFile(path) };
    }
    async action(body, signal) {
        signal?.throwIfAborted();
        const op = body.operation;
        if (op === 'list')
            return { ok: true, projects: this.recentProjects() };
        if (op === 'inspect-project-files') {
            const [entry] = this.catalogSelection(body);
            if (!entry)
                return { ok: true, files: [], keptExtras: [], missing: true };
            const info = this.collectProjectArtifacts(entry);
            return { ok: true, files: info.existingNames, keptExtras: info.keptExtras, missing: info.missing };
        }
        if (op === 'remove-project') {
            const [entry] = this.catalogSelection(body);
            if (entry)
                this.tombstones([entry]);
            return { ok: true, projects: this.recentProjects() };
        }
        if (op === 'remove-projects') {
            const entries = this.catalogSelection(body, true);
            this.tombstones(entries);
            return { ok: true, removedCount: entries.length, projects: this.recentProjects() };
        }
        if (op === 'trash-project') {
            if (body.confirmed !== true)
                throw new Error('请确认后再将工程文件移入系统回收站');
            const [entry] = this.catalogSelection(body);
            if (!entry)
                return { ok: true, trashedFiles: [], projects: this.recentProjects() };
            const trashedFiles = await this.trashProjects([entry], signal);
            return { ok: true, trashedFiles, projects: this.recentProjects() };
        }
        if (op === 'trash-projects') {
            if (body.confirmed !== true)
                throw new Error('请确认后再将所选工程文件移入系统回收站');
            const entries = this.catalogSelection(body, true);
            const trashedFiles = await this.trashProjects(entries, signal);
            return { ok: true, trashedCount: entries.length, trashedFiles, projects: this.recentProjects() };
        }
        if (op === 'catalog-meta') {
            const engine = await this.loadEngine();
            signal?.throwIfAborted();
            const langCode = body.lang === 'en' ? 'en' : 'zh', storeDir = dirname(this.catalogPath);
            const workspaceExemplars = engine.loadWorkspaceExemplars?.(storeDir) ?? {};
            return {
                ok: true,
                themes: engine.listThemes?.(langCode) ?? [], presets: engine.listMasterPresets?.(langCode) ?? [],
                tasteRecipes: engine.listAllTasteRecipes?.(storeDir) ?? [],
                exemplars: engine.listCuratedExemplars?.(workspaceExemplars) ?? [],
                templates: engine.listTemplates?.(langCode) ?? [],
            };
        }
        if (op === 'create') {
            forbidKeys(body, ['referencePptx', 'pptxPath', 'path', 'outputDir']);
            const title = typeof body.title === 'string' ? body.title.trim() : '';
            if (!title || title.length > 200 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(title))
                throw new Error('请输入演示文稿标题（1–200 字符）');
            const content = typeof body.content === 'string' ? body.content : '';
            if (content.length > 200_000)
                throw new Error('大纲正文超过 200,000 字符上限，请精简后重试');
            const lang = parseLang(body.lang), theme = this.themeOrAuto(body.theme);
            const template = typeof body.template === 'string' && body.template.trim() ? body.template.trim() : undefined;
            let exemplar;
            if (body.exemplar !== undefined && body.exemplar !== null && body.exemplar !== '') {
                if (typeof body.exemplar !== 'string' || !/^[a-z0-9\u4e00-\u9fff-]{1,64}$/i.test(body.exemplar.trim()))
                    throw new Error('标杆范本 ID 无效');
                exemplar = body.exemplar.trim();
            }
            const brand = body.brand !== undefined ? this.brandPatch(body.brand) : undefined;
            const cloneStructure = body.cloneStructure === true;
            const templateMasterMode = parseOptEnum(body.templateMasterMode, ALLOWED_TEMPLATE_MASTER_MODES, TM_MODE_ERR);
            const engine = await this.loadEngine();
            signal?.throwIfAborted();
            const storeDir = dirname(this.catalogPath), decksDir = this.decksDir();
            let tmpRefPath, refSourceFile, skeletonSlides;
            try {
                if (body.referencePptxData !== undefined && body.referencePptxData !== null && body.referencePptxData !== '') {
                    if (typeof engine.absorbPptx !== 'function')
                        throw new Error('当前引擎版本暂不支持参考 PPTX 吸收');
                    const refBytes = this.pptxBytes(body.referencePptxData);
                    tmpRefPath = join(decksDir, '.absorb-' + randomUUID() + '.pptx');
                    const rawRefName = cleanUploadName(body.referenceFileName);
                    refSourceFile = rawRefName && !/^\.absorb-[0-9a-f-]+\.pptx$/i.test(rawRefName) ? rawRefName : 'corporate-template.pptx';
                    writeFileSync(tmpRefPath, refBytes);
                    if (cloneStructure && !content.trim() && !template) {
                        const absorbed = await engine.absorbPptx({ bytes: refBytes, extractLogo: true, signal });
                        const rawSeq = Array.isArray(absorbed?.slideSkeleton) ? absorbed.slideSkeleton.slice(0, 20) : [];
                        if (rawSeq.length) {
                            skeletonSlides = rawSeq.map((entry, idx) => {
                                const want = entry?.inferredLayout || 'bullets';
                                if (idx === 0 || want === 'cover')
                                    return { layout: 'cover', title, subtitle: lang === 'en' ? 'Cloned from reference deck structure' : '已吸收参考演示文稿视觉与骨架节奏' };
                                if (want === 'closing')
                                    return starterSlide('closing', lang);
                                if (['chart', 'chart-split', 'waterfall'].includes(want))
                                    return starterSlide('kpi', lang);
                                if (['image', 'image-left', 'image-right', 'gallery'].includes(want))
                                    return starterSlide('cards', lang);
                                const baseSlide = starterSlide(ALLOWED_LAYOUTS.has(want) ? want : 'cards', lang);
                                if (typeof entry?.variant === 'string' && /^[a-z0-9-]{1,40}$/.test(entry.variant))
                                    baseSlide.variant = entry.variant;
                                return baseSlide;
                            });
                        }
                    }
                }
                const fallbackContent = !content.trim() && !template && !skeletonSlides
                    ? (lang === 'en'
                        ? `# ${title}\n\n## Main message\n- What should the audience remember?\n- Why does this matter now?\n\n## Supporting evidence\n- Add a finding and its source.\n- Explain how it supports the message.\n\n## Next steps\n- Name the next action and its owner.\n- Add a target date or review point.`
                        : `# ${title}\n\n## 核心观点\n- 希望听众记住什么？\n- 为什么现在值得关注？\n\n## 事实与依据\n- 补充关键数据或案例，并注明来源。\n- 说明这些事实如何支持观点。\n\n## 下一步行动\n- 写下待办事项与负责人。\n- 补充目标日期或复盘节点。`)
                    : content;
                const created = await (engine.buildDeckAsync ?? engine.buildDeck)({
                    title, theme, lang, outputDir: decksDir, cwd: storeDir, signal,
                    ...(skeletonSlides ? { slides: skeletonSlides } : {}),
                    ...(fallbackContent ? { content: fallbackContent } : {}),
                    ...(template ? { template } : {}), ...(exemplar ? { exemplar } : {}),
                    ...(body.alignOrder === true ? { alignOrder: true } : {}),
                    ...(typeof body.autoUpgrade === 'boolean' ? { autoUpgrade: body.autoUpgrade } : {}),
                    ...(tmpRefPath ? { referencePptx: tmpRefPath, ...(refSourceFile ? { referenceSourceFile: refSourceFile } : {}), cloneStructure } : {}),
                    ...(typeof body.useTemplateMaster === 'boolean' ? { useTemplateMaster: body.useTemplateMaster } : {}),
                    ...(templateMasterMode ? { templateMasterMode } : {}), ...(brand ? { brand } : {}),
                });
                await this.remember(created, {});
                return { ...await this.view(digest(created.jsonPath)), created: true };
            }
            finally {
                if (tmpRefPath)
                    rmSync(tmpRefPath, { force: true });
            }
        }
        if (op === 'create-demo') {
            forbidKeys(body, ['referencePptx', 'pptxPath', 'path', 'outputDir', 'filePath']);
            const lang = parseLang(body.lang), theme = typeof body.theme === 'string' && body.theme.trim() ? this.themeId(body.theme) : 'consulting';
            const engine = await this.loadEngine();
            signal?.throwIfAborted();
            const decksDir = this.decksDir();
            const created = await (engine.buildDeckAsync ?? engine.buildDeck)({
                title: lang === 'en' ? 'DSH-PPT Flagship Showcase Deck' : 'DSH-PPT 旗舰能力全景示例',
                slides: this.flagshipDemoSlides(lang, existsSync(new URL('../skills/dsh-ppt/scripts/deck-mermaid.mjs', import.meta.url))),
                theme, lang, targetMinutes: 8, outputDir: decksDir, cwd: decksDir, signal,
            });
            await this.remember(created, {});
            return { ...await this.view(digest(created.jsonPath)), created: true, demo: true };
        }
        if (op === 'import-office') {
            forbidKeys(body, ['filePath', 'pptxPath', 'path', 'outputDir', 'targetProjectDir', 'referencePptx']);
            const { bytes, ext } = this.officeBytes(body.data, body.fileName);
            const engine = await this.loadEngine();
            signal?.throwIfAborted();
            if (typeof engine.importOfficeDeck !== 'function')
                throw new Error('当前引擎版本暂不支持导入 Excel / Word 文档');
            const theme = this.themeOrAuto(body.theme), lang = parseLang(body.lang);
            const chromeStyle = parseOptEnum(body.chromeStyle, ALLOWED_CHROME_STYLES, CHROME_ERR), targetMinutes = parseOptMinutes(body.targetMinutes);
            const decksDir = this.decksDir();
            const cleanBase = typeof body.fileName === 'string'
                ? basename(body.fileName.trim(), extname(body.fileName.trim())).replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80)
                : '';
            return withTempFile(decksDir, '.office-', ext, bytes, async (tmpOfficePath) => {
                const imported = await engine.importOfficeDeck({
                    filePath: tmpOfficePath, cwd: decksDir, outDir: decksDir, outputDir: decksDir, theme, lang, signal,
                    ...(cleanBase ? { fileName: cleanBase } : {}), ...(chromeStyle ? { chromeStyle } : {}),
                    ...(targetMinutes !== undefined ? { targetMinutes } : {}),
                });
                await this.remember(imported, {});
                return { ...await this.view(digest(imported.jsonPath)), imported: true, created: true };
            });
        }
        if (op === 'import-pptx') {
            forbidKeys(body, ['pptxPath', 'path', 'outputDir', 'targetProjectDir', 'referencePptx']);
            const bytes = this.pptxBytes(body.data), engine = await this.loadEngine();
            signal?.throwIfAborted();
            if (typeof engine.importPptxDeck !== 'function')
                throw new Error('当前引擎版本暂不支持导入 PPTX');
            const theme = this.themeOrAuto(body.theme), modernize = body.modernize !== false, preserveSourceTheme = body.preserveSourceTheme === true;
            const chromeStyle = parseOptEnum(body.chromeStyle, ALLOWED_CHROME_STYLES, CHROME_ERR);
            const shared = { bytes, theme, ...(chromeStyle ? { chromeStyle } : {}), modernize, preserveSourceTheme, signal };
            if (body.id !== undefined && body.id !== null && body.id !== '') {
                const { entry, manifest } = await this.project(body.id);
                this.revision(body, manifest, entry.path);
                const projectDir = dirname(entry.path);
                return withTempFile(projectDir, '.import-', '.pptx', bytes, async (pptxPath) => {
                    const synced = await engine.importPptxDeck({ ...shared, pptxPath, targetProjectDir: projectDir, deckPath: entry.path });
                    await this.remember(synced, {});
                    return { ...await this.view(digest(synced.jsonPath || entry.path)), imported: true, syncedProject: true };
                });
            }
            const decksDir = this.decksDir();
            return withTempFile(decksDir, '.import-', '.pptx', bytes, async (pptxPath) => {
                const imported = await engine.importPptxDeck({ ...shared, pptxPath, outDir: decksDir, outputDir: decksDir, cwd: decksDir });
                await this.remember(imported, {});
                return { ...await this.view(digest(imported.jsonPath)), imported: true, created: true };
            });
        }
        if (op === 'open')
            return this.view(body.id);
        const { entry, engine, manifest, files } = await this.project(body.id);
        signal?.throwIfAborted();
        const context = { id: entry.id, manifest, ...(manifest.dataModel ? { dataNotes: Object.fromEntries(manifest.slides.map((s) => [s.id, engine.dataNotes(manifest, s)])) } : {}) };
        const visualContext = { id: entry.id, path: entry.path, manifest, engine };
        if (op === 'visual-options')
            return { ok: true, ...await this.visual.options(signal) };
        if (op === 'visual-list')
            return { ok: true, runs: this.visual.list(visualContext) };
        if (op === 'visual-get')
            return { ok: true, run: this.visual.get(visualContext, body.runId) };
        if (op === 'visual-stop')
            return { ok: true, run: this.visual.stop(visualContext, body.runId) };
        if (op === 'visual-delete')
            return { ok: true, ...this.visual.remove(visualContext, body.runId) };
        if (op === 'visual-page')
            return this.visual.page(visualContext, body.runId, body.round, body.slideId);
        if (op === 'coach-options')
            return { ok: true, ...await this.coaching.options(signal) };
        if (op === 'coach-list')
            return { ok: true, runs: this.coaching.list(context) };
        if (op === 'coach-get')
            return { ok: true, run: this.coaching.get(context, body.runId) };
        if (op === 'coach-stop')
            return { ok: true, run: this.coaching.stop(context, body.runId) };
        if (op === 'coach-finish')
            return { ok: true, run: this.coaching.finish(context, body.runId) };
        if (op === 'coach-delete')
            return { ok: true, ...this.coaching.remove(context, body.runId) };
        if (op === 'absorb-upload') {
            if (body.expectedRevision !== undefined)
                this.revision(body, manifest, entry.path);
            forbidKeys(body, ['pptxPath', 'path']);
            if (typeof engine.absorbPptx !== 'function')
                throw new Error('当前引擎版本暂不支持参考 PPTX 吸收');
            const saveExemplarAs = typeof body.saveExemplarAs === 'string' && /^[a-z0-9\u4e00-\u9fff-]{1,64}$/i.test(body.saveExemplarAs.trim()) ? body.saveExemplarAs.trim() : undefined;
            const exemplarName = typeof body.exemplarName === 'string' && body.exemplarName.trim() ? body.exemplarName.trim().slice(0, 80) : undefined;
            const storeDir = dirname(this.catalogPath), sourceFile = cleanUploadName(body.sourceFile) || undefined;
            const templateMasterMode = parseOptEnum(body.templateMasterMode, ALLOWED_TEMPLATE_MASTER_MODES, TM_MODE_ERR);
            const absorbed = await engine.absorbPptx({
                bytes: this.pptxBytes(body.data), extractLogo: body.extractLogo !== false, signal,
                ...(body.extractMaster === true ? { extractMaster: true } : {}),
                ...(templateMasterMode ? { templateMasterMode } : {}), ...(sourceFile ? { sourceFile } : {}),
                ...(saveExemplarAs ? { saveExemplarAs, ...(exemplarName ? { exemplarName } : {}), cwd: storeDir } : {}),
                ...(body.saveBrandKit === true ? { saveBrandKit: true, cwd: storeDir } : {}),
            });
            return {
                ok: true,
                absorbed: {
                    slideCount: absorbed?.slideCount ?? 0, slideSize: absorbed?.slideSize ?? null,
                    extractedPalette: absorbed?.extractedPalette ?? null, extractedFonts: absorbed?.extractedFonts ?? null,
                    extractedSkeleton: absorbed?.extractedSkeleton ?? null, sanitizedBrand: absorbed?.sanitizedBrand ?? null,
                    sanitizedTokens: absorbed?.sanitizedTokens ?? null, recommendedTheme: absorbed?.recommendedTheme ?? null,
                    recommendedChrome: absorbed?.recommendedChrome ?? null, recommendedTableStyle: absorbed?.recommendedTableStyle ?? null,
                    narrativeProfile: absorbed?.narrativeProfile ?? null, styleRecipe: absorbed?.styleRecipe ?? null,
                    savedExemplarPath: absorbed?.savedExemplarPath ?? null, savedBrandKit: Boolean(absorbed?.savedBrandKitPath),
                    exemplar: absorbed?.exemplar ?? null, warnings: absorbed?.warnings ?? [],
                    slideSkeleton: absorbed?.slideSkeleton ?? null, layoutSummary: absorbed?.layoutSummary ?? null,
                    ...(absorbed?.templateMaster ? { templateMaster: absorbed.templateMaster } : {}),
                    ...(absorbed?.templateMasterAssets ? { templateMasterAssets: absorbed.templateMasterAssets } : {}),
                },
            };
        }
        if (op === 'save-brand-kit') {
            if (body.expectedRevision !== undefined)
                this.revision(body, manifest, entry.path);
            if (typeof engine.saveWorkspaceBrandKit !== 'function')
                throw new Error('当前引擎版本暂不支持保存企业品牌宪章');
            const activeBrand = manifest.brand && typeof manifest.brand === 'object' ? { ...manifest.brand } : {};
            const tm = activeBrand.templateMaster && typeof activeBrand.templateMaster === 'object' ? activeBrand.templateMaster : undefined;
            if (typeof activeBrand.logoAssetId === 'string' && !activeBrand.logo) {
                const logoData = manifest.assets?.[activeBrand.logoAssetId]?.data;
                if (typeof logoData === 'string' && /^data:image\/(png|jpeg);base64,/i.test(logoData))
                    activeBrand.logo = logoData;
            }
            delete activeBrand.logoAssetId;
            delete activeBrand.templateMaster;
            const tmAssets = {};
            if (tm && manifest.assets && typeof manifest.assets === 'object') {
                for (const [id, asset] of Object.entries(manifest.assets))
                    if (/^img-[0-9a-f]{64}$/.test(id) && asset && typeof asset === 'object')
                        tmAssets[id] = asset;
            }
            const kitName = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : (activeBrand.name || manifest.title || 'Corporate Brand Kit');
            const saved = engine.saveWorkspaceBrandKit(dirname(this.catalogPath), {
                name: kitName, enforce: body.enforce !== false, theme: manifest.theme, brand: activeBrand,
                ...(activeBrand.watermark ? { watermark: activeBrand.watermark } : {}),
                ...(tm ? { templateMaster: tm } : {}), ...(Object.keys(tmAssets).length ? { templateMasterAssets: tmAssets } : {}),
            });
            return { ok: true, savedBrandKit: true, name: saved.brandKit?.name ?? kitName, hasTemplateMaster: Boolean(saved.brandKit?.templateMaster) };
        }
        if (op === 'download') {
            if (body.expectedRevision !== undefined)
                this.revision(body, manifest, entry.path);
            const kind = String(body.kind);
            if (!SIMPLE_DOWNLOAD_KINDS.has(kind))
                throw new Error('不支持此文件类型');
            const { name, bytes } = this.buildExportArtifact(kind, entry, manifest, files, engine, { ratio: body.ratio, format: body.format });
            return { ok: true, name, data: Buffer.from(bytes).toString('base64') };
        }
        if (op === 'page') {
            const render = this.renders.get(entry.id);
            if (!render || render.revision !== manifest.revision || digest(ordinaryFile(files.pptx)) !== render.sourceSha256)
                throw new Error('请先渲染当前版本的 PPTX');
            if (!Number.isSafeInteger(body.page) || Number(body.page) < 1 || Number(body.page) > render.pngPaths.length)
                throw new Error('页码无效');
            const bytes = ordinaryFile(render.pngPaths[Number(body.page) - 1]);
            if (digest(bytes) !== render.pngHashes[Number(body.page) - 1])
                throw new Error('渲染图片已变化，请重新渲染当前 PPTX');
            return { ok: true, data: 'data:image/png;base64,' + bytes.toString('base64') };
        }
        this.revision(body, manifest, entry.path);
        if (op === 'visual-create')
            return { ok: true, run: await this.visual.create(visualContext, body, signal) };
        if (op === 'visual-step')
            return { ok: true, run: await this.visual.step(visualContext, body.runId, body, signal) };
        if (op === 'visual-adopt') {
            if (body.confirmed !== true)
                throw new Error('请确认采用修复副本 / Confirm adopting the repaired copy');
            const { path, render } = this.visual.adoption(visualContext, body.runId);
            await this.remember({ jsonPath: path }, {}, undefined);
            const copy = await this.project(digest(path));
            this.renders.set(copy.entry.id, { revision: copy.manifest.revision, sourceSha256: render.sourceSha256, pngPaths: render.pngPaths, pngHashes: render.pngPaths.map(p => digest(ordinaryFile(p))), missingFonts: render.missingFonts });
            return { ...await this.view(digest(path)), originalId: entry.id };
        }
        if (op === 'data-preview' || op === 'data-apply') {
            const args = { deckPath: entry.path, expectedRevision: body.expectedRevision, parameters: body.parameters, sourceUpdates: body.sourceUpdates, scenario: body.scenario, previewToken: body.previewToken, confirmed: body.confirmed, saveAs: body.saveAs !== false, allowFiles: false, signal };
            if (op === 'data-preview')
                return engine.previewDeckData(args);
            const result = await engine.updateDeckData(args);
            await this.remember(result, args);
            return { ...await this.view(digest(result.jsonPath)), originalId: entry.id };
        }
        if (op === 'coach-create')
            return { ok: true, run: await this.coaching.create(context, body, signal) };
        if (op === 'coach-step') {
            await this.coaching.step(context, body.runId, body, signal);
            return { ok: true, run: this.coaching.get({ id: entry.id, manifest: (await this.project(entry.id)).manifest }, body.runId) };
        }
        if (op === 'coach-apply') {
            if (body.confirmed !== true)
                throw new Error('请确认采纳所选建议 / Confirm selected suggestions');
            const { edits, append } = this.coaching.application(context, body.runId, body.selected, body.backup);
            const args = { deckPath: entry.path, expectedRevision: manifest.revision, signal, saveAs: true, preserveUndo: true, ...(edits.length ? { edits } : {}), ...(append.length ? { append } : {}) };
            const result = await engine.editDeck(args);
            await this.remember(result, args);
            return { ...await this.view(digest(result.jsonPath)), originalId: entry.id };
        }
        if (op === 'render') {
            const result = await engine.renderDeck({ pptxPath: files.pptx, format: 'png', signal });
            if (result.ok)
                this.renders.set(entry.id, { revision: manifest.revision, pngPaths: result.pngPaths ?? [], pngHashes: (result.pngPaths ?? []).map(p => digest(ordinaryFile(p))), missingFonts: result.missingFonts, sourceSha256: result.sourceSha256 });
            const view = await this.view(entry.id);
            if (result.ok && !view.project.render)
                throw new Error('项目已被修改，请重新渲染');
            return {
                ...result,
                ...(result.ok ? {} : { messageEn: englishWorkbenchMessage(result.message || 'PPTX rendering failed.'), installationHintEn: 'Use @deepseek-ai/libreoffice-kit 0.2.5, 0.2.4, 0.2.3 or 0.1.5. If missing, install it in this DSH profile and restart DSH.' }),
                project: view.project,
            };
        }
        if (op === 'edit') {
            if (body.slide !== undefined && (typeof body.slide !== 'string' || !manifest.slides.some((s) => s.id === body.slide)))
                throw new Error('页面不存在');
            forbidKeys(body, ['referencePptx']);
            const targetMinutesPatch = body.targetMinutes !== undefined ? { targetMinutes: body.targetMinutes === null || body.targetMinutes === '' ? null : parseOptMinutes(body.targetMinutes) } : {};
            let tastePatch = {};
            if (body.taste !== undefined) {
                if (body.taste === null || body.taste === '')
                    tastePatch = { taste: null };
                else if (typeof body.taste === 'string' && /^[a-z0-9\u4e00-\u9fff-]{1,64}$/i.test(body.taste.trim()))
                    tastePatch = { taste: body.taste.trim() };
                else if (body.taste && typeof body.taste === 'object' && !Array.isArray(body.taste))
                    tastePatch = { taste: body.taste };
                else
                    throw new Error('品味配方参数无效');
            }
            const templateMasterMode = parseOptEnum(body.templateMasterMode, ALLOWED_TEMPLATE_MASTER_MODES, TM_MODE_ERR);
            const tmAssets = this.templateMasterAssetsPatch(body.templateMasterAssets);
            const args = {
                deckPath: entry.path, expectedRevision: body.expectedRevision, signal, saveAs: body.saveAs === true,
                ...(body.slide === undefined ? {} : { edits: [{ slide: body.slide, patch: this.patch(body.patch) }] }),
                ...(body.order === undefined ? {} : { order: body.order }),
                ...(body.theme === undefined ? {} : { theme: this.themeId(body.theme) }),
                ...(body.brand === undefined ? {} : { brand: this.brandPatch(body.brand) }),
                ...(typeof body.useTemplateMaster === 'boolean' ? { useTemplateMaster: body.useTemplateMaster } : {}),
                ...(templateMasterMode ? { templateMasterMode } : {}), ...(tmAssets ? { templateMasterAssets: tmAssets } : {}),
                ...tastePatch, ...targetMinutesPatch,
            };
            const result = await engine.editDeck(args);
            await this.remember(result, args);
            return { ...await this.view(digest(result.jsonPath)), changed: result.changed };
        }
        if (op === 'append') {
            if (manifest.slides.length >= 120)
                throw new Error('页数已达 120 页上限，无法继续新增页面');
            const args = { deckPath: entry.path, expectedRevision: body.expectedRevision, signal, saveAs: body.saveAs === true, append: [starterSlide(body.archetype, manifest.language)] };
            const result = await engine.editDeck(args);
            await this.remember(result, args);
            const view = await this.view(digest(result.jsonPath));
            return { ...view, selected: view.project.slides.at(-1)?.id };
        }
        if (op === 'duplicate' || op === 'remove') {
            if (typeof body.slide !== 'string' || !manifest.slides.some((s) => s.id === body.slide))
                throw new Error('页面不存在');
            const args = { deckPath: entry.path, expectedRevision: body.expectedRevision, signal, [op]: [body.slide] };
            const result = await engine.editDeck(args);
            await this.remember(result, args);
            const view = await this.view(entry.id);
            const originalIndex = manifest.slides.findIndex((s) => s.id === body.slide);
            return { ...view, selected: view.project.slides[Math.min(originalIndex + (op === 'duplicate' ? 1 : 0), view.project.slides.length - 1)].id };
        }
        if (op === 'remix') {
            const preset = typeof body.preset === 'string' ? body.preset.trim().toLowerCase() : 'exec-5min';
            if (!ALLOWED_REMIX_PRESETS.has(preset))
                throw new Error('改编预设仅支持 exec-5min / board-brief / sales-pitch');
            const common = { deckPath: entry.path, expectedRevision: body.expectedRevision, saveAs: body.saveAs !== false, signal };
            const result = typeof engine.remixDeck === 'function'
                ? await engine.remixDeck({ ...common, preset })
                : await engine.editDeck({ ...common, remixPreset: preset });
            await this.remember(result, { remixPreset: preset });
            return { ...await this.view(digest(result.jsonPath)), originalId: entry.id, remixReport: result.remixReport ?? null };
        }
        if (op === 'undo') {
            const result = await engine.undoDeck({ deckPath: entry.path, expectedRevision: body.expectedRevision, signal });
            await this.remember(result, {});
            return this.view(entry.id);
        }
        throw new Error('不支持此操作');
    }
    async fetchDownload(request) {
        if (request.method !== 'GET')
            return fail(405, '请使用 GET');
        const denied = originVerdict(request);
        if (denied)
            return denied;
        try {
            const params = new URL(request.url).searchParams, kind = String(params.get('kind') ?? '');
            if (!ALL_DOWNLOAD_KINDS.has(kind))
                return fail(400, '不支持此文件类型');
            const expectedJson = params.get('jsonSha256'), expectedId = params.get('deckId');
            const { entry, manifest, files, engine } = await this.project(params.get('id'));
            if (String(manifest.revision) !== params.get('revision')
                || expectedId !== null && manifest.deckId !== expectedId
                || expectedJson !== null && digest(ordinaryFile(entry.path)) !== expectedJson)
                return fail(409, '项目已被修改，请重新打开后下载');
            request.signal.throwIfAborted();
            const stem = basename(entry.path, '.json');
            let name, bytes;
            if (SIMPLE_DOWNLOAD_KINDS.has(kind)) {
                ({ name, bytes } = this.buildExportArtifact(kind, entry, manifest, files, engine, { ratio: params.get('ratio'), format: params.get('format') }));
            }
            else if (kind === 'visual') {
                bytes = strToU8(this.visual.markdown({ id: entry.id, path: entry.path, manifest, engine }, params.get('run')));
                name = stem + '-visual-review.md';
            }
            else if (kind === 'data') {
                bytes = strToU8(engine.dataReport(manifest));
                name = stem + '-data-lineage.md';
            }
            else if (kind === 'coaching') {
                bytes = strToU8(this.coaching.markdown({ id: entry.id, manifest }, params.get('run')));
                name = stem + '-rehearsal.md';
            }
            else if (kind === 'notes') {
                bytes = strToU8(speakerNotes({ ...manifest, slides: manifest.slides.map((s) => ({ ...s, notes: engine.dataNotes(manifest, s) })) }));
                name = stem + '-speaker-notes.md';
            }
            else if (kind === 'pdf' || kind === 'png-zip') {
                if (!existsSync(files.pptx))
                    return fail(400, 'PPTX 文件不存在，请先保存一次再导出');
                const tmpOut = join(dirname(this.catalogPath), `.export-${randomUUID()}`);
                try {
                    const rendered = await engine.renderDeck({ pptxPath: files.pptx, outputDir: tmpOut, format: kind === 'pdf' ? 'pdf' : 'png', width: 1440, signal: request.signal });
                    if (!rendered.ok)
                        return fail(rendered.status === 'unavailable' ? 503 : 500, rendered.message || '导出失败：当前环境未安装 @deepseek-ai/libreoffice-kit 渲染引擎 / PDF/PNG export requires @deepseek-ai/libreoffice-kit');
                    if (kind === 'pdf') {
                        if (!rendered.pdfPath || !existsSync(rendered.pdfPath))
                            return fail(400, 'PDF 渲染产物缺失');
                        bytes = ordinaryFile(rendered.pdfPath);
                        name = stem + '.pdf';
                    }
                    else {
                        const pngList = Array.isArray(rendered.pngPaths) ? rendered.pngPaths : [];
                        if (!pngList.length)
                            return fail(400, 'PNG 渲染产物缺失');
                        const zipEntries = {};
                        let totalBytes = 0;
                        pngList.forEach((pPath, pi) => {
                            const buf = ordinaryFile(pPath);
                            totalBytes += buf.byteLength;
                            if (totalBytes > BUNDLE_LIMIT)
                                throw new Error('PNG 图包超过 128 MiB 上限');
                            zipEntries[`slide-${String(pi + 1).padStart(2, '0')}.png`] = buf;
                        });
                        bytes = zipSync(zipEntries, { level: 0 });
                        name = stem + '-slides-png.zip';
                    }
                }
                finally {
                    try {
                        rmSync(tmpOut, { recursive: true, force: true });
                    }
                    catch { /* ignore */ }
                }
            }
            else {
                const entries = {};
                let total = 0;
                const add = (entryName, content) => { total += content.byteLength; if (total > BUNDLE_LIMIT)
                    return false; entries[entryName] = content; return true; };
                for (const path of kind === 'share' ? [files.html, files.pptx] : Object.values(files)) {
                    if (!existsSync(path))
                        return fail(400, '成品文件不完整，请先保存一次再下载成品包');
                    const content = ordinaryFile(path);
                    if (!add(basename(path), path === files.html ? packageZipHtml(content, kind === 'share') : content))
                        return fail(413, '成品包超过 128 MiB，请分别下载文件');
                }
                if (kind === 'share') {
                    const notes = speakerNotes({ ...manifest, slides: manifest.slides.map((s) => ({ ...s, notes: engine.dataNotes(manifest, s) })) });
                    if (!add(stem + '-speaker-notes.md', strToU8(notes)))
                        return fail(413, '成品包超过 128 MiB，请分别下载文件');
                }
                const details = kind === 'share'
                    ? '演示文稿分享包 / Presentation share bundle\n\nPPTX: 在 PowerPoint / WPS 中打开。 / Open in PowerPoint or WPS.\nHTML: 解压后用浏览器离线放映。 / Extract and open in a browser for offline playback.\nMarkdown: 当前修订的逐页讲稿。 / Speaker notes for this revision.\n\n此包不含 JSON 工程或完整导入材料。HTML、PPTX 备注和讲稿保留已绑定的来源摘录及用户填写内容。\nThe project JSON and complete imported materials are not included. HTML, PPTX notes and speaker notes retain bound source excerpts and authored content.\n'
                    : '演示文稿工程包 / Presentation project bundle\n\nPPTX: 在 PowerPoint / WPS 中编辑。 / Edit in PowerPoint or WPS.\nHTML: 解压后用浏览器打开，支持离线放映。 / Extract and open in a browser for offline playback.\nJSON: 保留以便继续在 DSH 中编辑；其中可能包含完整导入材料。 / Keep for future DSH edits; this project may contain complete imported materials.\n';
                if (!add('README.txt', strToU8(details + '\n修订 / Revision: ' + manifest.revision + '\n')))
                    return fail(413, '成品包超过 128 MiB，请分别下载文件');
                bytes = zipSync(entries, { level: 0 });
                name = stem + (kind === 'share' ? '-share.zip' : '-delivery.zip');
            }
            request.signal.throwIfAborted();
            const latest = await this.project(entry.id);
            if (latest.manifest.revision !== manifest.revision
                || (entry.deckId || expectedId !== null) && latest.manifest.deckId !== manifest.deckId
                || expectedJson !== null && digest(ordinaryFile(entry.path)) !== expectedJson)
                return fail(409, '项目已被修改，请重新打开后下载');
            const fallbackExt = kind === 'subtitles' ? (params.get('format') === 'vtt' ? 'vtt' : 'srt') : (DOWNLOAD_EXT[kind] ?? kind);
            return new Response(new Uint8Array(bytes), { headers: {
                    'content-type': DOWNLOAD_MIME[kind] ?? 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
                    'content-disposition': `attachment; filename="presentation.${fallbackExt}"; filename*=UTF-8''${encodeURIComponent(name)}`,
                } });
        }
        catch (error) {
            if (error instanceof MissingProjectFile)
                return fail(404, error.message, 'project_missing');
            const message = error instanceof Error ? error.message : String(error);
            return fail(/已被修改/.test(message) ? 409 : 400, message);
        }
    }
    async fetch(request) {
        if (request.method !== 'POST')
            return fail(405, '请使用 POST');
        if (request.headers.get('x-dsh-ppt-action') !== '1' || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
            return fail(403, '请从演示文稿面板操作');
        const denied = originVerdict(request);
        if (denied)
            return denied;
        try {
            const reader = request.body?.getReader();
            if (!reader)
                return fail(400, '缺少请求内容');
            let size = 0;
            const chunks = [];
            try {
                for (;;) {
                    const { value, done } = await reader.read();
                    if (done)
                        break;
                    size += value.byteLength;
                    if (size > REQUEST_LIMIT) {
                        await reader.cancel();
                        return fail(413, '图片或请求超过 36 MiB，请压缩后重试');
                    }
                    chunks.push(value);
                }
            }
            finally {
                reader.releaseLock();
            }
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!body || typeof body !== 'object' || Array.isArray(body))
                return fail(400, '请求必须是对象');
            return json(200, await this.action(body, request.signal));
        }
        catch (error) {
            if (error instanceof MissingProjectFile)
                return fail(404, error.message, 'project_missing');
            const message = error instanceof Error ? error.message : String(error);
            return fail(/修订号冲突|已被修改|工程已被修改|正在被另一次|其他操作修改/.test(message) ? 409 : 400, message);
        }
    }
}
export function installPptWorkbench(ctx, workbench) {
    ctx.inject?.(['connection'], (host) => {
        host.connection?.fetch?.register({ path: PPT_WORKBENCH_ROUTE, methods: ['POST'], requestBody: 'buffered', fetch: (request) => workbench.fetch(request) });
        host.connection?.fetch?.register({ path: PPT_DOWNLOAD_ROUTE, methods: ['GET'], requestBody: 'buffered', fetch: (request) => workbench.fetchDownload(request) });
    });
}
