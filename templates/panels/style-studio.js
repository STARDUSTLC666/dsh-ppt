// Style Studio, Slide Archetype Switcher, and Structured Content Editors.
// Uses only host/workbench CSS tokens (--w-*, --dsw-alias-*); palette swatches use inline style objects.

const PPT_CHROME_SKELETONS = Object.freeze([
  { id: 'consulting-classic', zh: '麦肯锡直角', en: 'Consulting Classic', descZh: '0px 直角卡片 + 左强调竖线 + 右上章节标', descEn: '0px sharp cards, left accent rule & section pill' },
  { id: 'keynote-spatial', zh: 'Apple 空间留白', en: 'Keynote Spatial', descZh: '无顶部分隔线 + 16pt 留白无边框浮卡', descEn: 'Divider-free airy canvas with 16pt borderless cards' },
  { id: 'editorial-folio', zh: '杂志社论书脊', en: 'Editorial Folio', descZh: '顶栏刊号 + 右上页码 + 衬线大序号', descEn: 'Top running folio, top-right page number & display numerals' },
  { id: 'saas-bento', zh: '黑曜石 Bento', en: 'SaaS Bento', descZh: '10pt 圆角描边网格 + 等宽标签', descEn: '10pt rounded hairline grid & monospace pills' },
  { id: 'academic-minimal', zh: '学术顶栏横幅', en: 'Academic Beamer', descZh: 'Beamer 通栏色带页眉 + 三段学术底栏', descEn: 'Full-width Beamer header band & 3-zone footer' },
  { id: 'gov-ceremonial', zh: '东方政务双线', en: 'Gov Ceremonial', descZh: '双线页眉 + 方括章节标签 + 对称卡片', descEn: 'Double-rule header, bracketed tag & symmetric cards' },
]);

function pptChromeLabel(id) {
  const found = PPT_CHROME_SKELETONS.find(item => item.id === id);
  return found ? (languageOf() === 'en' ? found.en : found.zh) : (id || '');
}

const PPT_LAYOUT_CATALOG = Object.freeze([
  { id: 'cover', zh: '封面', en: 'Cover', group: 'framing', variants: [['default', '标准', 'Standard'], ['keynote-glow', '发布会光晕', 'Keynote glow'], ['editorial-grid', '瑞士网格杂志', 'Editorial grid'], ['architectural', '建筑感非对称', 'Architectural'], ['split-bleed', '满版分屏', 'Split bleed'], ['monolith', '色块横幅', 'Monolith'], ['inverted', '深底反白', 'Inverted']] },
  { id: 'agenda', zh: '目录议程', en: 'Agenda', group: 'framing', variants: [['list', '列表目录', 'List'], ['cards', '卡片目录', 'Cards']] },
  { id: 'section', zh: '章节过渡', en: 'Section', group: 'framing', variants: [['agenda', '实时议程进度', 'Live agenda'], ['minimal', '极简章节', 'Minimal'], ['number-hero', '大数字序号', 'Number hero'], ['inverted', '深色反白', 'Inverted']] },
  { id: 'bullets', zh: '核心要点', en: 'Bullets', group: 'structured', quick: true, variants: [['clean', '清爽列表', 'Clean'], ['accent-rail', '强调竖线', 'Accent rail'], ['ruled', '分割细线', 'Ruled'], ['two-column', '双栏要点', 'Two-column']] },
  { id: 'cards', zh: 'Bento / 支柱卡', en: 'Cards & Bento', group: 'structured', quick: true, variants: [['pillars', '并列支柱卡', 'Pillars'], ['frameless', '无框通透列', 'Frameless'], ['bento-hero', '反白主卡 Bento', 'Bento hero'], ['bento', 'Bento 网格', 'Bento grid'], ['exec-summary', '结论+三支柱', 'Exec summary'], ['numbered', '编号卡片', 'Numbered']] },
  { id: 'kpi', zh: '大数字指标 KPI', en: 'KPI metrics', group: 'structured', quick: true, variants: [['spotlight', '主次聚光灯', 'Spotlight'], ['frameless', '无框大数字', 'Frameless'], ['grid', '指标矩阵', 'Grid'], ['hero-left', '主指标左置', 'Hero left'], ['banner', '通栏指标', 'Banner']] },
  { id: 'comparison', zh: '双栏 / 痛点对比', en: 'Comparison', group: 'structured', quick: true, variants: [['versus', 'A/B 对比', 'Versus'], ['before-after', '前后对比', 'Before / after'], ['do-dont', '推荐 vs 避免', 'Do / don’t'], ['issue-action', '痛点 → 举措', 'Issue → action']] },
  { id: 'process', zh: '流程 / 价值链 / 飞轮', en: 'Process & value chain', group: 'structured', quick: true, variants: [['steps', '推进步骤', 'Steps'], ['chevron', '价值链箭头', 'Value-chain chevrons'], ['timeline', '里程碑时间轴', 'Timeline'], ['layers', '架构分层', 'Layers'], ['funnel', '转化漏斗', 'Funnel'], ['flywheel', '增长飞轮', 'Flywheel']] },
  { id: 'matrix', zh: '2×2 四象限矩阵', en: '2×2 Matrix', group: 'structured', variants: [['2x2', '四象限坐标轴', '2×2 quadrant'], ['grid', '四宫格', 'Grid']] },
  { id: 'callout', zh: '结论清单 / 定理框', en: 'Callout & checklist', group: 'structured', variants: [['takeaways', '行动清单', 'Takeaways'], ['definition', '核心定义框', 'Definition'], ['formula', '公式定理框', 'Formula']] },
  { id: 'gantt', zh: '甘特图路线图', en: 'Gantt roadmap', group: 'data', variants: [['quarters', '按季度', 'Quarters'], ['months', '按月份', 'Months'], ['weeks', '按周次', 'Weeks'], ['swimlane', '泳道甘特', 'Swimlane']] },
  { id: 'architecture', zh: '分层系统架构图', en: 'Architecture diagram', group: 'structured', variants: [['layered', '分层架构', 'Layered'], ['platform', '平台中台', 'Platform']] },
  { id: 'harvey', zh: '哈维球竞品矩阵', en: 'Harvey-ball matrix', group: 'data', variants: [] },
  { id: 'tam', zh: 'TAM/SAM/SOM 同心圆', en: 'TAM/SAM/SOM', group: 'data', variants: [['concentric', '同心圆', 'Concentric']] },
  { id: 'org', zh: '组织架构 / 团队图谱', en: 'Org & team', group: 'structured', variants: [['tree', '汇报树状图', 'Org tree'], ['team', '核心团队卡', 'Team bios']] },
  { id: 'marimekko', zh: '不等宽市场图', en: 'Marimekko market map', group: 'data', variants: [] },
  { id: 'sankey', zh: '桑基流向图', en: 'Sankey flow diagram', group: 'data', variants: [] },
  { id: 'swot', zh: 'SWOT 十字矩阵', en: 'SWOT matrix', group: 'structured', variants: [] },
  { id: 'value-chain', zh: '波特价值链', en: 'Porter value chain', group: 'structured', variants: [] },
  { id: 'mermaid', zh: 'Mermaid 流程图/时序图', en: 'Mermaid Diagram', group: 'data', variants: [['flowchart', '流程图', 'Flowchart'], ['sequence', '时序图', 'Sequence']] },
  { id: 'mockup', zh: '设备原型 / 界面展示', en: 'Device mockup', group: 'media', variants: [['browser', '浏览器窗口', 'Browser window'], ['mobile', '移动端真机', 'Mobile device'], ['split', '双端协同对比', 'Desktop + mobile']] },
  { id: 'code', zh: '语法高亮代码展示', en: 'Code showcase', group: 'structured', variants: [['full', '全宽终端窗口', 'Full terminal'], ['split', '左代码右批注', 'Split annotations']] },
  { id: 'quadrant', zh: '魔力象限 / 战略气泡', en: 'Magic Quadrant', group: 'data', variants: [] },
  { id: 'radar', zh: '多维雷达图', en: 'Radar chart', group: 'data', variants: [] },
  { id: 'dumbbell', zh: '哑铃 / 前后跃迁图', en: 'Dumbbell slope', group: 'data', variants: [] },
  { id: 'heatmap', zh: '矩阵热力图', en: 'Heatmap matrix', group: 'data', variants: [] },
  { id: 'map', zh: '全球 / 中国点阵地图', en: 'World / China Map', group: 'data', variants: [['world', '全球地图', 'World map'], ['china', '中国版图', 'China map']] },
  { id: 'isometric', zh: '2.5D 等轴测立体图', en: '2.5D Isometric', group: 'structured', variants: [['stack', '立体分层堆叠', '3D layer stack'], ['pillars', '立体柱碑阶梯', '3D pillars']] },
  { id: 'issue-tree', zh: 'MECE 逻辑议题树', en: 'MECE Issue Tree', group: 'structured', variants: [] },
  { id: 'treemap', zh: '比例矩形树图', en: 'Proportional Treemap', group: 'data', variants: [] },
  { id: 'gauge', zh: 'OKR 达标仪 / 子弹图', en: 'OKR Bullet Gauge', group: 'data', variants: [] },
  { id: 'pricing', zh: '商业报价 / 方案矩阵', en: 'Pricing Tiers', group: 'structured', variants: [] },
  { id: 'table', zh: '表格 / 学术三线表', en: 'Table', group: 'data', quick: true, variants: [] },
  { id: 'chart', zh: '原生数据图表', en: 'Chart', group: 'data', variants: [] },
  { id: 'chart-split', zh: '图表 + 洞察分栏', en: 'Chart + insights', group: 'data', variants: [['chart-left', '左图右洞察', 'Chart left'], ['chart-right', '左洞察右图', 'Chart right']] },
  { id: 'statement', zh: '单句核心论断', en: 'Statement', group: 'framing', variants: [['rail', '侧栏强调', 'Rail'], ['editorial-asymmetric', '非对称社论', 'Asymmetric'], ['centered', '居中金句', 'Centered']] },
  { id: 'quote', zh: '引用金句', en: 'Quote', group: 'framing', variants: [['editorial', '经典引号', 'Editorial'], ['card', '卡片引用', 'Card']] },
  { id: 'image', zh: '整页大图 / 画廊', en: 'Full image', group: 'media', variants: [['framed', '画框留白', 'Framed'], ['full-bleed', '满版铺满', 'Full bleed'], ['gallery', '多图画廊', 'Gallery']] },
  { id: 'image-left', zh: '左图右文', en: 'Image left', group: 'media', variants: [['framed', '圆角画框', 'Framed'], ['split-bleed', '半屏满版', 'Split bleed']] },
  { id: 'image-right', zh: '左文右图', en: 'Image right', group: 'media', variants: [['framed', '圆角画框', 'Framed'], ['split-bleed', '半屏满版', 'Split bleed']] },
  { id: 'closing', zh: '结束与行动号召', en: 'Closing & CTA', group: 'framing', variants: [['standard', '标准致谢', 'Standard'], ['cta-cards', '行动卡片', 'CTA cards'], ['recap', '要点回顾', 'Recap'], ['inverted', '深色封底', 'Inverted']] },
]);

const PPT_ITEM_LAYOUTS = new Set(['cards', 'kpi', 'comparison', 'matrix', 'process', 'chart-split', 'gantt', 'architecture', 'tam', 'org', 'sankey', 'swot', 'value-chain', 'mockup', 'quadrant', 'dumbbell', 'map', 'isometric', 'issue-tree', 'treemap', 'gauge', 'pricing']);
const ITEM_NUM_KEYS = ['start', 'span', 'x', 'y', 'size', 'before', 'after', 'actual', 'target', 'max'];

function emptyItem(patch = {}) {
  return {
    tag: '', title: '', text: '', value: '', unit: '', delta: '', status: '', icon: '', avatar: '',
    start: '', span: '', milestone: false, role: '', conversion: '', x: '', y: '', size: '', before: '', after: '',
    actual: '', target: '', max: '', bullets: [], ...patch,
  };
}

function pptLayoutMeta(layout) {
  return PPT_LAYOUT_CATALOG.find(item => item.id === layout) || { id: layout || 'bullets', zh: layout || '要点', en: layout || 'Bullets', group: 'structured', variants: [] };
}

function pptLayoutLabel(layout) {
  const meta = pptLayoutMeta(layout);
  return languageOf() === 'en' ? meta.en : meta.zh;
}

function normalizeSlideItems(slide) {
  const raw = Array.isArray(slide?.items) ? slide.items : Array.isArray(slide?.cards) ? slide.cards : [];
  return raw.slice(0, 8).map(entry => {
    const out = emptyItem({
      tag: String(entry?.tag ?? entry?.badge ?? ''),
      title: String(entry?.title ?? ''),
      text: String(entry?.text ?? entry?.body ?? ''),
      value: entry?.value === undefined || entry?.value === null ? '' : String(entry.value),
      unit: String(entry?.unit ?? ''),
      delta: String(entry?.delta ?? ''),
      status: String(entry?.status ?? entry?.tone ?? ''),
      icon: String(entry?.icon ?? ''),
      avatar: String(entry?.avatar ?? ''),
      milestone: entry?.milestone === true,
      role: String(entry?.role ?? ''),
      conversion: String(entry?.conversion ?? ''),
      bullets: Array.isArray(entry?.bullets) ? entry.bullets.map(b => String(b)) : [],
    });
    for (const k of ITEM_NUM_KEYS) {
      if (typeof entry?.[k] === 'number' && Number.isFinite(entry[k])) out[k] = String(entry[k]);
    }
    return out;
  });
}

function serializeSlideRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return '';
  return rows.map(row => Array.isArray(row) ? row.map(c => String(c ?? '').replace(/\t|\r|\n/g, ' ')).join('\t') : '').join('\n');
}

function parseSlideRowsText(text) {
  const lines = String(text ?? '').split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim() !== '');
  if (!lines.length) return null;
  const useTab = lines.some(l => l.includes('\t'));
  const usePipe = !useTab && lines.every(l => l.includes('|'));
  const parsed = lines.map(l => useTab ? l.split('\t').map(c => c.trim())
    : usePipe ? l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
    : l.split(/\s*,\s*/).map(c => c.trim())
  ).filter(r => !(usePipe && r.every(c => /^:?-{2,}:?$/.test(c))));
  if (!parsed.length) return null;
  const cols = Math.max(1, Math.min(12, Math.max(...parsed.map(r => r.length))));
  return parsed.slice(0, 50).map(row => {
    const padded = row.slice(0, cols);
    while (padded.length < cols) padded.push('');
    return padded.map(c => (/^[+-]?\d+(?:\.\d+)?$/.test(c) && Number.isFinite(Number(c))) ? Number(c) : c.slice(0, 500));
  });
}

function itemsFromBulletsText(bulletsText, targetLayout) {
  const lines = String(bulletsText || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 6);
  return lines.map((line, index) => {
    const clean = line.replace(/^\*\*([^*]+)\*\*\s*[:：—-]\s*/, '$1：');
    if (targetLayout === 'kpi') {
      const m = /^([+-]?\d+(?:[.,]\d+)?[%％xX倍万亿kKmMbB+]?)\s*(.*)$/.exec(clean) || /^(.*?)\s*[:：]\s*([+-]?\d+(?:[.,]\d+)?[%％xX倍万亿kKmMbB+]?.*)$/.exec(clean);
      if (m) {
        const numFirst = /^[+-]?\d/.test(m[1]);
        return emptyItem({ value: (numFirst ? m[1] : m[2]).slice(0, 40), title: (numFirst ? m[2] : m[1]).trim() || ('KPI ' + (index + 1)), status: 'accent' });
      }
      return emptyItem({ value: String(index + 1), title: clean.slice(0, 60), status: 'neutral' });
    }
    const split = /^([^:：]{1,28})[:：]\s*(.+)$/.exec(clean);
    return emptyItem({ tag: String(index + 1).padStart(2, '0'), title: split ? split[1].trim() : clean.slice(0, 48), text: split ? split[2].trim() : '' });
  });
}

function bulletsFromItems(items) {
  if (!Array.isArray(items) || !items.length) return '';
  return items.map(it => {
    const head = [it.value, it.unit].filter(Boolean).join('');
    if (head && it.title) return head + ' ' + it.title + (it.text ? '：' + it.text : '');
    if (it.title && it.text) return '**' + it.title + '**：' + it.text;
    return it.title || it.text || head;
  }).filter(Boolean).join('\n');
}

const LAYOUT_SEED_ROWS = {
  harvey: en => en
    ? [['Capability', 'Ours', 'Vendor A', 'Vendor B'], ['Native editability', '●', '◑', '○'], ['Contrast guard', '●', '◕', '◑']]
    : [['能力维度', '本方案', '竞品 A', '竞品 B'], ['原生可编辑', '●', '◑', '○'], ['对比度净化', '●', '◕', '◑']],
  marimekko: en => en
    ? [['Player / Segment', 'Enterprise (45B)', 'Financial (32B)', 'Industrial (23B)'], ['Ours', '42%', '35%', '28%'], ['Vendor B', '33%', '40%', '32%'], ['Others', '25%', '25%', '40%']]
    : [['厂商 / 赛道', '华东政务 (450亿)', '金融信创 (320亿)', '工业制造 (230亿)'], ['本方案', '42%', '35%', '28%'], ['厂商 B', '33%', '40%', '32%'], ['其他', '25%', '25%', '40%']],
  radar: en => en
    ? [['Dimension', 'Our Platform', 'Industry Avg'], ['Editability', 96, 62], ['Visual Polish', 94, 68], ['Data Charts', 92, 58], ['Speed', 90, 74], ['Governance', 88, 65]]
    : [['评估维度', '本方案', '行业均值'], ['原生可编辑', 96, 62], ['视觉质感', 94, 68], ['咨询图表', 92, 58], ['生成效率', 90, 74], ['品牌合规', 88, 65]],
  heatmap: en => en
    ? [['Region / Qtr', 'Q1', 'Q2', 'Q3', 'Q4'], ['North America', 68, 76, 84, 94], ['Europe', 54, 62, 71, 82], ['APAC', 72, 81, 89, 97], ['LATAM', 38, 45, 58, 69]]
    : [['大区 / 季度', 'Q1', 'Q2', 'Q3', 'Q4'], ['华东区', 68, 76, 84, 94], ['华北区', 54, 62, 71, 82], ['华南区', 72, 81, 89, 97], ['西南区', 38, 45, 58, 69]],
};

const LAYOUT_SEED_ITEMS = {
  sankey: en => (en
    ? [['Total Revenue', 'Gross Profit', '68.5', 'B', 'positive'], ['Total Revenue', 'Cost of Revenue', '31.5', 'B', 'neutral'], ['Gross Profit', 'R&D Investment', '22.0', 'B', 'accent'], ['Gross Profit', 'Operating Income', '46.5', 'B', 'positive']]
    : [['总营收', '毛利润', '68.5', '亿', 'positive'], ['总营收', '营业成本', '31.5', '亿', 'neutral'], ['毛利润', '研发投入', '22.0', '亿', 'accent'], ['毛利润', '营业利润', '46.5', '亿', 'positive']]
  ).map(([tag, title, value, unit, status]) => emptyItem({ tag, title, value, unit, status })),
  swot: en => (en
    ? [['S · Strengths', 'Core capabilities', 'positive', ['HTML + native OOXML parity']], ['W · Weaknesses', 'Current gaps', 'warning', ['Initial template setup']], ['O · Opportunities', 'Market tailwinds', 'accent', ['Legacy deck refurbishment']], ['T · Threats', 'External risks', 'negative', ['Brand lock-in constraints']]]
    : [['S · 核心优势', '技术壁垒', 'positive', ['HTML 与原生 OOXML 双向同源']], ['W · 关键短板', '待补齐点', 'warning', ['复杂旧模板首次迁移微调']], ['O · 外部机遇', '增长空间', 'accent', ['存量 PPTX 一键翻新需求']], ['T · 潜在威胁', '外部挑战', 'negative', ['严格既有母版约束']]]
  ).map(([tag, title, status, bullets]) => emptyItem({ tag, title, status, bullets })),
  'value-chain': en => (en
    ? [['Support', 'Governance & Infrastructure', 'Unified metrics and compliance', 'neutral'], ['Support', 'R&D & Technology Platform', 'AI workflow & QA automation', 'accent'], ['Primary', 'Demand Intake', 'High-intent capture', 'neutral'], ['Primary', 'Core Delivery', 'Zero-rework build', 'accent'], ['Primary', 'Go-to-Market', 'Benchmark rollout', 'accent'], ['Primary', 'Retention', '118% net expansion', 'positive']]
    : [['辅助活动', '企业基础设施与敏捷治理', '统一口径与合规审计', 'neutral'], ['辅助活动', '技术研发与数字化中台', '智能编排与自动化门禁', 'accent'], ['基本活动', '需求洞察', '精准准入筛选', 'neutral'], ['基本活动', '标准交付', '同源构建提效', 'accent'], ['基本活动', '市场拓展', '标杆复制推广', 'accent'], ['基本活动', '运营复购', '118% 净留存', 'positive']]
  ).map(([tag, title, text, status]) => emptyItem({ tag, title, text, status })),
  mockup: en => (en
    ? [['LIVE', 'Monthly ARR', 'Enterprise tier', '$18.5M', '+42%', 'positive'], ['SLA', 'P99 Latency', 'Edge inference', '38ms', '-46%', 'accent'], ['QA', 'Auto-Audit', 'Zero overlap gate', '100%', 'Pass', 'positive']]
    : [['实时', '月度经常性收入', '企业版主力', '¥1.85亿', '+42%', 'positive'], ['SLA', 'P99 推理时延', '边缘节点加速', '38ms', '-46%', 'accent'], ['门禁', '视觉巡检通过率', '零溢出零遮挡', '100%', '达标', 'positive']]
  ).map(([tag, title, text, value, delta, status]) => emptyItem({ tag, title, text, value, delta, status })),
  quadrant: en => [
    [en ? 'Leader' : '领航者', en ? 'Our Platform' : '本平台方案', 'positive', '84', '86', '34'],
    [en ? 'Challenger' : '挑战者', en ? 'Vendor A' : '竞品 A', 'accent', '44', '74', '24'],
    [en ? 'Visionary' : '远见者', en ? 'Vendor B' : '竞品 B', 'warning', '76', '38', '20'],
    [en ? 'Niche' : '特定领域', en ? 'Legacy Tool' : '传统工具', 'neutral', '26', '32', '18'],
  ].map(([tag, title, status, x, y, size]) => emptyItem({ tag, title, status, x, y, size })),
  dumbbell: en => (en
    ? [['Latency', 'Deck Build Time (s)', 's', 'positive', '180', '24'], ['Quality', 'First-Pass QA Rate (%)', '%', 'positive', '58', '96'], ['Adoption', 'Weekly Active Teams (%)', '%', 'accent', '34', '82']]
    : [['提速', '单份成稿耗时 (分钟)', 'm', 'positive', '180', '24'], ['质量', '视觉巡检一次通过率 (%)', '%', 'positive', '58', '96'], ['渗透', '核心业务周活使用率 (%)', '%', 'accent', '34', '82']]
  ).map(([tag, title, unit, status, before, after]) => emptyItem({ tag, title, unit, status, before, after })),
  map: en => (en
    ? [['NA', 'North America', '$42M', '+28%', 'accent'], ['EU', 'Europe', '$29M', '+22%', 'positive'], ['APAC', 'Asia-Pacific', '$36M', '+41%', 'positive']]
    : [['华东', '华东大区', '¥4.2亿', '+34%', 'accent'], ['华南', '华南大区', '¥3.1亿', '+29%', 'positive'], ['华北', '华北大区', '¥2.4亿', '+18%', 'positive']]
  ).map(([tag, title, value, delta, status]) => emptyItem({ tag, title, value, delta, status })),
  isometric: en => (en
    ? [['L4', 'Agent Applications', 'Executive studio & interactive delivery', 'accent'], ['L3', 'Orchestration Engine', 'Layout compiler & SLOP compliance gates', 'positive'], ['L2', 'Evidence & Brand Lock', 'Verified provenance ledger & brand kit', 'neutral']]
    : [['L4', '业务应用与交互层', '工作台预览、双屏提词与社媒长图交付', 'accent'], ['L3', '智能编排与合规层', '版式编译器、审美升维与 SLOP-14 门禁', 'positive'], ['L2', '证据账本与品牌锁', '多源融合溯源与企业品牌宪章锁', 'neutral']]
  ).map(([tag, title, text, status]) => emptyItem({ tag, title, text, status })),
  'issue-tree': en => (en
    ? [['01', 'Revenue Mix', '+3.2 pts', 'accent', ['Expand enterprise tier adoption to 65%', 'Bundle annual governance add-ons']], ['02', 'Delivery Efficiency', '+1.8 pts', 'positive', ['Cut unit inference cost by 40%', 'Automate deployment & QA workflows']], ['03', 'Retention Leverage', '+1.0 pts', 'neutral', ['Drive net dollar retention above 118%', 'Reduce onboarding churn in first 90 days']]]
    : [['01', '增长结构优化', '+3.2 pct', 'accent', ['高毛利企业版收入占比提升至 65%', '推进年度合规与治理增值模块打包']], ['02', '交付成本压降', '+1.8 pct', 'positive', ['推理算力单元成本压缩 40%', '端到端自动化部署与视觉质检提效']], ['03', '存量留存复利', '+1.0 pct', 'neutral', ['核心客户净收入留存 NRR 突破 118%', '缩短首季上线交付周期降低流失']]]
  ).map(([tag, title, value, status, bullets]) => emptyItem({ tag, title, value, status, bullets })),
  treemap: en => (en
    ? [['CORE', 'Core Platform', '42', 'M', '+18%', 'accent'], ['AI', 'Cloud AI Runtime', '32', 'M', '+45%', 'positive'], ['DATA', 'Data & Governance', '15', 'M', '+22%', 'neutral'], ['SEC', 'Security & Audit', '11', 'M', '+15%', 'neutral']]
    : [['核心底座', '基础平台研发', '4200', '万', '+18%', 'accent'], ['智能引擎', '云智算与模型', '3200', '万', '+45%', 'positive'], ['数据治理', '证据链与数据中台', '1500', '万', '+22%', 'neutral'], ['安全合规', '安全审计与私有化', '1100', '万', '+15%', 'neutral']]
  ).map(([tag, title, value, unit, delta, status]) => emptyItem({ tag, title, value, unit, delta, status })),
  gauge: en => (en
    ? [['KR1', 'Annual ARR Attainment', 'Enterprise renewals ahead of plan', 'positive', '88', '80'], ['KR2', 'Gross Margin Level', 'Compute optimization underway', 'accent', '74', '75'], ['KR3', 'On-Time Delivery Rate', 'Automated CI/QA gates active', 'positive', '94', '90']]
    : [['KR1', '年度 ARR 营收达成', '大客户续约与增购超预期', 'positive', '88', '80'], ['KR2', '综合毛利率水平', '算力与推理成本持续优化', 'accent', '74', '75'], ['KR3', '按期交付达标率', '自动化质检门禁全面上线', 'positive', '94', '90']]
  ).map(([tag, title, text, status, actual, target]) => emptyItem({ tag, title, text, unit: '%', status, actual, target, max: '100' })),
  pricing: en => (en
    ? [['STARTER', 'Standard', 'Fast start for a single team', '$990', '/yr', '', ['✓ Up to 10 seats', '✓ Standard theme library', '✗ Private deployment']], ['RECOMMENDED', 'Enterprise Pro', 'Scale across business units', '$2,990', '/yr', 'accent', ['✓ Unlimited seats & Brand Lock', '✓ Bidirectional Office + Evidence Ledger', '✓ Dedicated customer success']], ['CUSTOM', 'Private Cloud', 'Isolated deployment for regulated orgs', 'Custom', '', '', ['✓ Air-gapped intranet runtime', '✓ SSO & full audit trail', '✓ 24/7 enterprise SLA']]]
    : [['标准版', 'Standard', '适合单团队快速启动', '¥9,800', '/年', '', ['✓ 10 席位协作', '✓ 标准大师主题库', '✗ 私有化部署']], ['推荐主推', 'Enterprise Pro', '适合中大型企业规模化赋能', '¥29,800', '/年', 'accent', ['✓ 无限席位与品牌宪章锁', '✓ Office 双向引擎 + 权威溯源', '✓ 专属客户成功顾问']], ['旗舰定制', 'Private Cloud', '金融政企专享隔离部署', '定制报价', '', '', ['✓ 全链路本地化/内网运行', '✓ SSO 单点登录与审计日志', '✓ 7×24 SLA 响应']]]
  ).map(([tag, title, text, value, unit, status, bullets]) => emptyItem({ tag, title, text, value, unit, status, bullets })),
};

function projectDraftToLayout(draft, nextLayout) {
  const next = { ...draft, layout: nextLayout };
  const en = languageOf() === 'en';
  const meta = pptLayoutMeta(nextLayout);
  const noItems = !Array.isArray(next.items) || !next.items.length;
  next.variant = meta.variants.length ? (meta.variants.some(([v]) => v === next.variant) ? next.variant : meta.variants[0][0]) : '';
  if (PPT_ITEM_LAYOUTS.has(nextLayout) && noItems && next.bullets?.trim()) {
    next.items = itemsFromBulletsText(next.bullets, nextLayout);
  } else if (nextLayout === 'bullets' && !next.bullets?.trim() && !noItems) {
    next.bullets = bulletsFromItems(next.items);
  } else if ((nextLayout === 'table' || nextLayout === 'harvey') && !next.rowsText?.trim()) {
    if (nextLayout === 'harvey') { next.rowsText = serializeSlideRows(LAYOUT_SEED_ROWS.harvey(en)); next.tableStyle = 'harvey'; }
    else if (!noItems) next.rowsText = serializeSlideRows([[en ? 'Item' : '项目', en ? 'Detail' : '说明'], ...next.items.map(it => [it.title || it.tag || '-', it.value ? (it.value + (it.unit || '')) : (it.text || '-')])]);
    else if (next.bullets?.trim()) next.rowsText = serializeSlideRows([[en ? '#' : '序号', en ? 'Point' : '内容'], ...next.bullets.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map((l, i) => [String(i + 1), l])]);
    if (!next.tableStyle) next.tableStyle = 'consulting';
  }
  if (nextLayout === 'gantt' && !next.columnsText?.trim()) next.columnsText = 'Q1, Q2, Q3, Q4';
  if ((nextLayout === 'marimekko' ? !next.rowsText?.trim() && noItems : ['radar', 'heatmap'].includes(nextLayout) && !next.rowsText?.trim())) {
    next.rowsText = serializeSlideRows(LAYOUT_SEED_ROWS[nextLayout](en));
  }
  if ((nextLayout === 'mermaid' || nextLayout === 'flowchart' || nextLayout === 'sequence') && !next.mermaid?.trim()) {
    next.mermaid = (nextLayout === 'sequence' || next.variant === 'sequence')
      ? (en ? 'sequenceDiagram\n  participant User\n  participant Studio\n  participant Engine\n  User->>Studio: Upload .xlsx / .docx\n  Studio->>Engine: Profile & choreograph\n  Engine-->>User: HTML + Native PPTX'
        : 'sequenceDiagram\n  participant 用户\n  participant 工作台\n  participant 引擎\n  用户->>工作台: 上传 .xlsx / .docx\n  工作台->>引擎: 智能剖析与编排\n  引擎-->>用户: HTML + 原生 PPTX')
      : (en ? 'flowchart LR\n  A([Inputs]) --> B{Auto-Director}\n  B -->|Data| C[Sankey & KPI]\n  B -->|Docs| D[41 Layouts]\n  C --> E[(HTML & PPTX)]\n  D --> E'
        : 'flowchart LR\n  A([多源输入]) --> B{智能导演}\n  B -->|数据表| C[桑基与指标]\n  B -->|文稿| D[41 种版式]\n  C --> E[(同源交付)]\n  D --> E');
  }
  if (nextLayout === 'code' && !next.code?.trim()) {
    next.language = next.language || 'typescript';
    next.filename = next.filename || 'src/pipeline.ts';
    next.code = 'export async function buildDeck(spec: DeckSpec) {\n  const plan = choreograph(spec);\n  const [html, pptx] = await Promise.all([\n    renderHtml(plan),\n    renderOoxml(plan),\n  ]);\n  return { html, pptx, quality: verify(plan) };\n}';
  }
  if (nextLayout === 'mockup' && !next.url?.trim()) next.url = 'https://studio.dsh-ppt.dev/workspace';
  if (nextLayout === 'quadrant') {
    if (!next.xLabel?.trim()) next.xLabel = en ? 'Completeness of Vision →' : '战略前瞻与产品完备度 →';
    if (!next.yLabel?.trim()) next.yLabel = en ? 'Ability to Execute →' : '工程执行与落地能力 →';
  }
  if (nextLayout === 'map' && noItems) next.variant = next.variant || (en ? 'world' : 'china');
  if (nextLayout === 'isometric' && noItems) next.variant = next.variant || 'stack';
  if (LAYOUT_SEED_ITEMS[nextLayout] && (!Array.isArray(next.items) || !next.items.length)) {
    next.items = LAYOUT_SEED_ITEMS[nextLayout](en);
  }
  return next;
}

function SlideArchetypeEditor({ slide, draft, hasImage = false, disabled, controlId, onChange }) {
  const L = (zh, en) => languageOf() === 'en' ? en : zh;
  const currentLayout = draft.layout || slide?.layout || 'bullets';
  const meta = pptLayoutMeta(currentLayout);
  const canQuickSwitch = !['chart', 'image', 'image-left', 'image-right'].includes(slide?.layout) || currentLayout === slide?.layout;
  const items = Array.isArray(draft.items) ? draft.items : [];
  const showItemsEditor = PPT_ITEM_LAYOUTS.has(currentLayout) || (currentLayout === 'code' && draft.variant === 'split') || items.length > 0;
  const showTableEditor = ['table', 'harvey', 'marimekko', 'heatmap', 'radar'].includes(currentLayout) || Boolean(draft.rowsText?.trim());
  const isSankey = currentLayout === 'sankey', isKpi = currentLayout === 'kpi';
  const showValueUnitRow = ['sankey', 'tam', 'map', 'mockup', 'issue-tree', 'treemap', 'pricing'].includes(currentLayout);
  const showDeltaField = ['map', 'mockup', 'treemap', 'dumbbell'].includes(currentLayout);

  const selField = (suffix, label, value, onVal, opts, emptyLabel) => h('div', null,
    h('label', { htmlFor: controlId + '-' + suffix }, label),
    h('select', { id: controlId + '-' + suffix, value, disabled, onChange: e => onVal(e.target.value) },
      emptyLabel !== undefined ? h('option', { value: '' }, emptyLabel) : null,
      opts.map(([v, zh, en]) => h('option', { key: v, value: v }, en !== undefined ? L(zh, en) : zh))));

  const itemInput = (idx, label, key, props = {}) => h('div', { key: key + '-' + idx },
    h('label', null, label),
    h('input', { value: items[idx][key] ?? '', disabled, ...props, onChange: e => updateItem(idx, key, e.target.value) }));

  function updateItem(idx, key, val) {
    const nextItems = items.map((entry, i) => {
      if (i !== idx) return entry;
      const updated = { ...entry, [key]: val };
      if (currentLayout === 'gantt' && key === 'span' && val !== '' && Number.isFinite(Number(val))) updated.milestone = Number(val) === 0;
      if (currentLayout === 'gantt' && key === 'milestone') {
        if (val === true) updated.span = '0';
        else if (String(updated.span ?? '') === '0') updated.span = '1';
      }
      return updated;
    });
    onChange({ ...draft, items: nextItems });
  }
  function addItem() {
    if (items.length >= 8) return;
    const valMap = { kpi: '95%', sankey: '20', tam: '$1B', map: '$12M', mockup: '99.9%', 'issue-tree': '+1.5 pts', treemap: '20', pricing: '¥19,800' };
    onChange({
      ...draft,
      items: [...items, emptyItem({
        tag: isKpi ? '' : isSankey ? L('来源节点', 'Source') : currentLayout === 'tam' ? ['TAM', 'SAM', 'SOM'][items.length] || 'SOM' : currentLayout === 'map' ? L('大区', 'REG') : String(items.length + 1).padStart(2, '0'),
        title: isSankey ? L('目标节点', 'Target') : L('卡片标题', 'Card title'),
        text: (isKpi || isSankey) ? '' : L('补充关键论据或举措', 'Supporting point or action'),
        value: valMap[currentLayout] || '',
        unit: currentLayout === 'gauge' ? '%' : currentLayout === 'pricing' ? L('/年', '/yr') : isSankey ? L('百万', 'M') : '',
        delta: ['map', 'mockup', 'treemap'].includes(currentLayout) ? '+15%' : '',
        status: (isKpi || isSankey) ? 'accent' : '',
        start: currentLayout === 'gantt' ? String(Math.min(items.length, 3)) : '',
        span: currentLayout === 'gantt' ? '1' : '',
        role: currentLayout === 'org' ? L('负责人', 'Lead') : '',
        x: currentLayout === 'quadrant' ? '60' : '', y: currentLayout === 'quadrant' ? '65' : '', size: currentLayout === 'quadrant' ? '22' : '',
        before: currentLayout === 'dumbbell' ? '40' : '', after: currentLayout === 'dumbbell' ? '80' : '',
        actual: currentLayout === 'gauge' ? '80' : '', target: currentLayout === 'gauge' ? '85' : '', max: currentLayout === 'gauge' ? '100' : '',
        bullets: currentLayout === 'issue-tree' ? [L('子假设 / 行动 1', 'Sub-driver / action 1')] : currentLayout === 'pricing' ? [L('✓ 核心权益项', '✓ Core feature')] : [],
      })],
    });
  }
  const removeItem = idx => onChange({ ...draft, items: items.filter((_, i) => i !== idx) });

  const coverPatterns = [['dots', '建筑点阵 (Dots)', 'Architectural dots'], ['grid', '细线坐标网 (Grid)', 'Micro blueprint grid'], ['rings', '同心圆环 (Rings)', 'Concentric rings'], ['waves', '流体拓扑波纹 (Waves)', 'Topographic waves'], ['isometric-mesh', '2.5D 菱形网格 (Iso Mesh)', 'Isometric mesh'], ['editorial-arcs', '极简社论弧线 (Editorial Arcs)', 'Editorial arcs']];
  const tableStyles = [['consulting', L('咨询报告表', 'Consulting')], ['booktabs', L('学术三线表', 'Academic 3-line')], ['minimal', L('极简细线', 'Minimal')], ['banded', L('斑马纹', 'Banded')], ['harvey', L('哈维球矩阵', 'Harvey balls')]];
  const harveySyms = [['●', L('● 满分', '● Full')], ['◕', L('◕ 较强', '◕ Strong')], ['◑', L('◑ 中等', '◑ Half')], ['◔', L('◔ 起步', '◔ Quarter')], ['○', L('○ 暂无', '○ None')]];
  const tones = [['', '默认表面', 'Default'], ['accent', '主色强调', 'Accent'], ['positive', '正向达成', 'Positive'], ['warning', '风险关注', 'Warning'], ['negative', '负向警示', 'Negative']];

  return h('div', { className: 'ppt-archetype-box' },
    h('div', { className: 'ppt-archetype-header' },
      h('label', { htmlFor: controlId + '-layout' }, L('页面版式（一键切换）', 'Slide archetype (1-click switch)')),
      h('select', { id: controlId + '-layout', value: currentLayout, disabled, onChange: e => onChange(projectDraftToLayout(draft, e.target.value)) },
        PPT_LAYOUT_CATALOG.map(row => {
          const needsChart = (row.id === 'chart' || row.id === 'chart-split') && !slide?.chart && currentLayout !== row.id;
          const needsImage = ['image', 'image-left', 'image-right'].includes(row.id) && !hasImage && !slide?.image && currentLayout !== row.id;
          const label = L(row.zh, row.en) + (needsChart ? L('（需图表数据）', ' (needs chart)') : needsImage ? L('（需先上传图片）', ' (needs image)') : '');
          return h('option', { key: row.id, value: row.id, disabled: needsChart || needsImage }, label);
        }))),
    canQuickSwitch ? h('div', { className: 'ppt-archetype-pills', role: 'group', 'aria-label': L('常用高质感版式', 'Recommended archetypes') },
      PPT_LAYOUT_CATALOG.filter(row => row.quick).map(row => h('button', {
        type: 'button', key: row.id, className: 'ppt-pill', 'aria-pressed': currentLayout === row.id ? 'true' : 'false', disabled,
        onClick: () => onChange(projectDraftToLayout(draft, row.id)),
      }, L(row.zh, row.en)))) : null,
    h('div', { className: 'ppt-archetype-subgrid' },
      meta.variants.length > 0 ? selField('variant', L('视觉变体', 'Visual variant'), draft.variant || '', v => onChange({ ...draft, variant: v }), meta.variants, L('主题推荐默认', 'Theme default')) : null,
      selField('density', L('排版疏密', 'Spacing density'), draft.density || '', v => onChange({ ...draft, density: v }), [['compact', '紧凑（信息量大）', 'Compact'], ['balanced', '标准均衡', 'Balanced'], ['airy', '舒展留白', 'Airy']], L('自动均衡', 'Auto balanced')),
      selField('chrome', L('单页母版骨架', 'Slide chrome skeleton'), draft.chrome || '', v => onChange({ ...draft, chrome: v }), PPT_CHROME_SKELETONS.map(sk => [sk.id, sk.zh, sk.en]), L('跟随整稿母版', 'Deck default')),
      currentLayout === 'cover' ? selField('cover-pattern', L('封面几何肌理', 'Cover geometric pattern'), draft.coverPattern || '', v => onChange({ ...draft, coverPattern: v }), coverPatterns, L('默认纯净底纹', 'Default clean')) : null),
    meta.variants.length > 1 ? h('div', { className: 'ppt-archetype-pills', role: 'group', 'aria-label': L('一键形态变形 (Layout Morph)', 'Layout Morph quick variants') },
      h('span', { className: 'w-muted', style: { fontSize: '11.5px', alignSelf: 'center', marginInlineEnd: '4px' } }, L('一键变形：', 'Morph:')),
      meta.variants.map(([v, zh, en]) => h('button', { type: 'button', key: v, className: 'ppt-pill', 'aria-pressed': (draft.variant || '') === v ? 'true' : 'false', disabled, onClick: () => onChange({ ...draft, variant: v }) }, L(zh, en)))) : null,
    currentLayout === 'gantt' ? h('div', { className: 'ppt-structured-section' },
      h('label', { htmlFor: controlId + '-columns' }, L('时间轴列头（逗号分隔，如 Q1, Q2, Q3, Q4）', 'Timeline columns (comma-separated, e.g. Q1, Q2, Q3, Q4)')),
      h('input', { id: controlId + '-columns', value: draft.columnsText || '', disabled, placeholder: 'Q1, Q2, Q3, Q4', onChange: e => onChange({ ...draft, columnsText: e.target.value }) })) : null,
    showTableEditor ? h('details', { className: 'ppt-structured-section', open: currentLayout === 'table' || currentLayout === 'harvey' },
      h('summary', null, currentLayout === 'harvey' ? L('哈维球矩阵数据（● ◕ ◑ ◔ ○）', 'Harvey-ball matrix data (● ◕ ◑ ◔ ○)') : L('表格样式与数据编辑', 'Table style & cell data')),
      h('label', { htmlFor: controlId + '-table-style' }, L('表格规范样式', 'Table style')),
      h('div', { className: 'ppt-archetype-pills', role: 'group', 'aria-label': L('表格样式', 'Table style') },
        tableStyles.map(([id, label]) => h('button', { type: 'button', key: id, className: 'ppt-pill', 'aria-pressed': (draft.tableStyle || (currentLayout === 'harvey' ? 'harvey' : 'consulting')) === id ? 'true' : 'false', disabled, onClick: () => onChange({ ...draft, tableStyle: id }) }, label))),
      h('label', { htmlFor: controlId + '-rows' }, L('表格单元格（每行一排，用 Tab、竖线 | 或逗号分隔，首行为表头）', 'Table cells (first line is header; separate columns with Tab, |, or comma)')),
      (currentLayout === 'harvey' || draft.tableStyle === 'harvey') ? h('div', { className: 'ppt-archetype-pills', role: 'group', 'aria-label': L('快捷插入哈维球符号', 'Quick insert Harvey symbols') },
        harveySyms.map(([sym, lbl]) => h('button', { type: 'button', key: sym, className: 'ppt-pill', disabled, onClick: () => { const base = String(draft.rowsText || ''); onChange({ ...draft, rowsText: base + (base && !base.endsWith('\t') && !base.endsWith('\n') ? '\t' : '') + sym }); } }, lbl))) : null,
      h('textarea', {
        id: controlId + '-rows', rows: 5, disabled, value: draft.rowsText || '',
        placeholder: currentLayout === 'harvey' ? L('能力项\t本方案\t竞品A\n原生可编辑\t●\t◑', 'Capability\tOurs\tVendor A\nNative edit\t●\t◑') : L('模块\t负责人\t进度\n核心架构\t平台组\t已完成', 'Stream\tOwner\tStatus\nCore\tPlatform\tDone'),
        onChange: e => onChange({ ...draft, rowsText: e.target.value }),
      })) : null,
    showItemsEditor ? h('details', { className: 'ppt-structured-section', open: PPT_ITEM_LAYOUTS.has(currentLayout) },
      h('summary', null, L('结构化卡片 / 指标项（', 'Structured cards / metrics (') + items.length + L('/8 项）', '/8)')),
      h('div', { className: 'tools' },
        h('button', { type: 'button', disabled: disabled || items.length >= 8, onClick: addItem }, L('+ 添加卡片项', '+ Add card item')),
        draft.bullets?.trim() ? h('button', { type: 'button', disabled, onClick: () => onChange({ ...draft, items: itemsFromBulletsText(draft.bullets, currentLayout) }) }, L('从要点文本自动生成卡片', 'Convert bullets to cards')) : null),
      items.map((entry, idx) => h('div', { key: idx, className: 'ppt-item-editor' },
        h('div', { className: 'ppt-item-head' },
          h('strong', null, '#' + (idx + 1)),
          h('button', { type: 'button', disabled, onClick: () => removeItem(idx) }, L('移除', 'Remove'))),
        h('div', { className: 'ppt-archetype-subgrid' },
          itemInput(idx, isKpi ? L('核心数值', 'Metric value') : isSankey ? L('来源节点 (Source)', 'Source node') : L('角标 / 序号', 'Badge / step'), isKpi ? 'value' : 'tag', { maxLength: 120, placeholder: isKpi ? '98.5%' : isSankey ? L('总营收', 'Total Revenue') : '01' }),
          isKpi ? itemInput(idx, L('涨跌 / 标签', 'Delta / note'), 'delta', { maxLength: 120, placeholder: '+12% YoY' })
            : h('div', null, h('label', null, L('状态强调', 'Semantic tone')),
                h('select', { value: entry.status || '', disabled, onChange: e => updateItem(idx, 'status', e.target.value) }, tones.map(([v, zh, en]) => h('option', { key: v, value: v }, L(zh, en)))))),
        isKpi ? h('div', { className: 'ppt-archetype-subgrid' },
          itemInput(idx, L('角标 (Tag)', 'Badge (Tag)'), 'tag', { maxLength: 120, placeholder: 'ARR' }),
          itemInput(idx, L('单位 (Unit)', 'Unit'), 'unit', { maxLength: 24, placeholder: L('亿 / 天 / %', 'B / days / %') })) : null,
        currentLayout === 'gantt' ? h('div', null,
          h('div', { className: 'ppt-archetype-subgrid' },
            itemInput(idx, L('起始列 (0-based)', 'Start slot (0-based)'), 'start', { type: 'number', min: 0, max: 52, step: 0.5, placeholder: '0' }),
            itemInput(idx, L('跨度列数 (0=里程碑)', 'Span (0=milestone)'), 'span', { type: 'number', min: 0, max: 52, step: 0.5, placeholder: '1' })),
          h(W.Checkbox, { checked: entry.milestone === true, disabled, onChange: next => updateItem(idx, 'milestone', next), label: L('里程碑节点 (Milestone)', 'Milestone diamond') })) : null,
        currentLayout === 'org' ? itemInput(idx, L('角色 / 职级标签', 'Role / title badge'), 'role', { maxLength: 120, placeholder: L('例如：技术负责人', 'e.g. VP Engineering') }) : null,
        currentLayout === 'process' ? itemInput(idx, L('阶段转化率 / 指标', 'Stage conversion / metric'), 'conversion', { maxLength: 120, placeholder: '42%' }) : null,
        currentLayout === 'quadrant' ? h('div', { className: 'ppt-archetype-subgrid' },
          itemInput(idx, L('横坐标 X (0-100)', 'X position (0-100)'), 'x', { type: 'number', min: 0, max: 100, step: 1, placeholder: '75' }),
          itemInput(idx, L('纵坐标 Y (0-100)', 'Y position (0-100)'), 'y', { type: 'number', min: 0, max: 100, step: 1, placeholder: '80' }),
          itemInput(idx, L('气泡大小', 'Bubble size'), 'size', { type: 'number', min: 4, max: 100, step: 1, placeholder: '24' })) : null,
        currentLayout === 'dumbbell' ? h('div', { className: 'ppt-archetype-subgrid' },
          itemInput(idx, L('优化前 (Before)', 'Before value'), 'before', { type: 'number', step: 'any', placeholder: '45' }),
          itemInput(idx, L('优化后 (After)', 'After value'), 'after', { type: 'number', step: 'any', placeholder: '88' }),
          itemInput(idx, L('单位', 'Unit'), 'unit', { maxLength: 24, placeholder: '%' }),
          itemInput(idx, L('变化标签 (Delta)', 'Delta label'), 'delta', { maxLength: 120, placeholder: '+46pp' })) : null,
        currentLayout === 'gauge' ? h('div', { className: 'ppt-archetype-subgrid' },
          itemInput(idx, L('当前实绩 (Actual)', 'Actual value'), 'actual', { type: 'number', step: 'any', placeholder: '88' }),
          itemInput(idx, L('目标阈值 (Target)', 'Target value'), 'target', { type: 'number', step: 'any', placeholder: '80' }),
          itemInput(idx, L('刻度上限 (Max)', 'Max scale'), 'max', { type: 'number', step: 'any', placeholder: '100' }),
          itemInput(idx, L('单位', 'Unit'), 'unit', { maxLength: 24, placeholder: '%' })) : null,
        showValueUnitRow ? h('div', { className: 'ppt-archetype-subgrid' },
          itemInput(idx, currentLayout === 'pricing' ? L('价格锚点', 'Price') : isSankey ? L('流量数值 (Value)', 'Flow value') : currentLayout === 'tam' ? L('市场规模 (Value)', 'Market size') : currentLayout === 'issue-tree' ? L('量化影响 (Value)', 'Impact value') : L('数值权重 (Value)', 'Numeric value'), 'value', { maxLength: 120, placeholder: currentLayout === 'pricing' ? '¥29,800' : isSankey ? '68.5' : currentLayout === 'tam' ? '$18B' : '42' }),
          itemInput(idx, L('单位', 'Unit'), 'unit', { maxLength: 24, placeholder: currentLayout === 'pricing' ? L('/年', '/yr') : isSankey ? L('百万 / 亿', 'M / B') : 'M' })) : null,
        (showDeltaField && currentLayout !== 'dumbbell') ? itemInput(idx, L('涨跌 / 变化标签 (Delta)', 'Delta / change badge'), 'delta', { maxLength: 120, placeholder: '+28%' }) : null,
        h('label', null, isSankey ? L('目标节点 (Target)', 'Target node') : L('卡片标题', 'Card title')),
        h('input', { value: entry.title, disabled, maxLength: 300, onChange: e => updateItem(idx, 'title', e.target.value) }),
        !isSankey ? h(React.Fragment, null,
          h('label', null, L('说明正文', 'Card description')),
          h('textarea', { rows: 2, value: entry.text, disabled, maxLength: 1500, onChange: e => updateItem(idx, 'text', e.target.value) })) : null,
        ['architecture', 'issue-tree', 'pricing', 'swot'].includes(currentLayout) || (Array.isArray(entry.bullets) && entry.bullets.length > 0) ? h('div', null,
          h('label', null, L('子模块 / 要点（每行一项）', 'Sub-modules / bullets (one per line)')),
          h('textarea', { rows: 2, value: Array.isArray(entry.bullets) ? entry.bullets.join('\n') : '', disabled, placeholder: L('模块 A\n模块 B', 'Module A\nModule B'), onChange: e => updateItem(idx, 'bullets', e.target.value.split(/\r?\n/)) })) : null))) : null);
}

const PPT_SAVED_BRANDS_KEY = 'dsh-ppt:saved-brands';
const PPT_FALLBACK_MASTER_PRESETS = Object.freeze([
  { id: 'mckinsey-board', zh: '麦肯锡董事会简报', en: 'McKinsey Board Brief', metaZh: '0px 直角卡片 · 结论先行 · 深海蓝主调', metaEn: '0px sharp cards · Action titles · Deep navy', theme: 'consulting', brand: { primaryColor: '#0057B8', secondaryColor: '#0E7490', backgroundColor: '#FFFFFF', textColor: '#0F172A', chromeStyle: 'consulting-classic' } },
  { id: 'bcg-growth', zh: 'BCG 增长与双碳战略', en: 'BCG Growth Strategy', metaZh: '翡翠绿主色 · 价值链五边形箭头 · 哈维球矩阵', metaEn: 'Emerald accent · Value-chain chevrons · Harvey matrix', theme: 'bcg-emerald', brand: { primaryColor: '#006B54', secondaryColor: '#0F4C81', backgroundColor: '#FFFFFF', textColor: '#0D1F18', chromeStyle: 'consulting-classic' } },
  { id: 'sequoia-memo', zh: '红杉 / YC 创投简报（明亮版）', en: 'Sequoia / YC Partner Deck', metaZh: '适合邮件与平板阅读 · TAM 同心圆 · 增长指标', metaEn: 'Screen-first daylight · TAM sizing · Traction KPIs', theme: 'venture-daylight', brand: { primaryColor: '#C2410C', secondaryColor: '#0F766E', backgroundColor: '#FFFFFF', textColor: '#111827', chromeStyle: 'keynote-spatial' } },
  { id: 'apple-cupertino', zh: 'Cupertino 旗舰产品发布', en: 'Cupertino Spatial Keynote', metaZh: '无顶部分隔线 · 16pt 呼吸感浮卡 · 大数字聚焦', metaEn: 'Divider-free canvas · 16pt airy Bento · Hero metrics', theme: 'keynote-light', brand: { primaryColor: '#0066CC', secondaryColor: '#5E5CE6', backgroundColor: '#FFFFFF', textColor: '#1D1D1F', chromeStyle: 'keynote-spatial' } },
  { id: 'stripe-product', zh: 'Stripe / Vercel 产研评审', en: 'Stripe / Vercel Product Craft', metaZh: '1px 精密 Bento 网格 · 系统分层架构 · 路线图', metaEn: '1px Bento grid · Layered architecture · Roadmap', theme: 'stripe-craft', brand: { primaryColor: '#4F46E5', secondaryColor: '#0284C7', backgroundColor: '#F8FAFC', textColor: '#0F172A', chromeStyle: 'saas-bento' } },
  { id: 'economist-macro', zh: '经济学人 / FT 宏观与财报', en: 'Economist & FT Briefing', metaZh: '暖纸底色 · 红标书脊 · 衬线标题 + 瀑布利润桥', metaEn: 'Warm paper · Editorial folio · Serif title & waterfall', theme: 'economist-brief', brand: { primaryColor: '#C8102E', secondaryColor: '#1D3557', backgroundColor: '#F9F8F5', textColor: '#141413', headingFont: 'Georgia', chromeStyle: 'editorial-folio' } },
  { id: 'nature-defense', zh: 'Nature / ETH 学术答辩', en: 'Nature & Beamer Defense', metaZh: 'Beamer 通栏页眉 · 无竖线学术三线表 · 严谨对比', metaEn: 'Beamer header band · Booktabs 3-line tables · Rigor', theme: 'academic', brand: { primaryColor: '#006980', secondaryColor: '#C8430E', backgroundColor: '#FFFFFF', textColor: '#111827', chromeStyle: 'academic-minimal' } },
  { id: 'imperial-gov', zh: '现代东方政务述职', en: 'Modern Institutional Briefing', metaZh: '深霁蓝庄重封面 + 宣纸浅底正文 · 双线页眉', metaEn: 'Inverted slate cover + warm paper body · Double rule', theme: 'exec-jilan', brand: { primaryColor: '#1A2B4C', secondaryColor: '#9E1B1E', chromeStyle: 'gov-ceremonial' } },
]);

const BRAND_FIELDS = ['name', 'primaryColor', 'secondaryColor', 'backgroundColor', 'textColor', 'fontFamily', 'headingFont', 'footer', 'watermark', 'chromeStyle'];
const BRAND_CLEARABLE_KEYS = ['primaryColor', 'secondaryColor', 'backgroundColor', 'textColor', 'fontFamily', 'headingFont'];
const brandDraftFrom = (brand, logo) => ({ ...Object.fromEntries(BRAND_FIELDS.map(k => [k, brand?.[k] || ''])), logo: logo || '' });

function readSavedBrands() {
  try { const p = JSON.parse(window.localStorage?.getItem(PPT_SAVED_BRANDS_KEY) || '[]'); return Array.isArray(p) ? p.slice(0, 12) : []; } catch { return []; }
}
function writeSavedBrands(list) {
  try { window.localStorage?.setItem(PPT_SAVED_BRANDS_KEY, JSON.stringify(list.slice(0, 12))); } catch {}
}

function StyleStudioPanel({ project, busy, blocked, onApplyTheme, onApplyBrand, onApplyAbsorbed, onSyncPptx, onError, onMessage }) {
  const L = (zh, en) => languageOf() === 'en' ? en : zh;
  const controlId = React.useId();
  const themes = Array.isArray(project?.themes) ? project.themes : [];
  const masterPresets = Array.isArray(project?.presets) && project.presets.length > 0
    ? project.presets
    : PPT_FALLBACK_MASTER_PRESETS.map(p => ({ id: p.id, name: L(p.zh, p.en), sourceStyle: L(p.metaZh, p.metaEn), theme: p.theme, brand: p.brand }));
  const tasteRecipes = Array.isArray(project?.tasteRecipes) ? project.tasteRecipes : [];
  const activeTasteId = typeof project?.taste === 'string' ? project.taste : (project?.taste?.id || project?.brand?.taste || '');
  const lightThemes = themes.filter(item => !item.dark), darkThemes = themes.filter(item => item.dark);
  const savedBrand = project?.brand || {};
  const savedLogoData = savedBrand.logo || (savedBrand.logoAssetId && project?.assets?.[savedBrand.logoAssetId]?.data) || '';
  const hasSavedLogo = Boolean(savedBrand.logo || savedBrand.logoAssetId);
  const activeThemeMeta = themes.find(item => item.id === project?.theme);
  const activeChromeStyle = savedBrand.chromeStyle || activeThemeMeta?.chromeStyle || '';
  const activeCardMaterial = savedBrand.cardMaterial || 'solid', activeIconMode = savedBrand.iconMode || 'explicit';
  const [brandDraft, setBrandDraft] = React.useState(() => brandDraftFrom(savedBrand, savedLogoData));
  const [absorbing, setAbsorbing] = React.useState(false), [absorbed, setAbsorbed] = React.useState(null), [absorbedName, setAbsorbedName] = React.useState('');
  const [extractMasterOpt, setExtractMasterOpt] = React.useState(false), [masterModeOpt, setMasterModeOpt] = React.useState('native-master');
  const [savingKit, setSavingKit] = React.useState(false), [savedVault, setSavedVault] = React.useState(() => readSavedBrands());
  const upload = React.useRef(null), panel = React.useRef(null);
  const activeTm = savedBrand.templateMaster && typeof savedBrand.templateMaster === 'object' ? savedBrand.templateMaster : null;

  React.useEffect(() => {
    const next = project?.brand || {};
    const controller = panel.current = new AbortController();
    setBrandDraft(brandDraftFrom(next, next.logo || (next.logoAssetId && project?.assets?.[next.logoAssetId]?.data) || ''));
    return () => { upload.current?.cancel(); controller.abort(); };
  }, [project?.id, project?.revision]);

  const disabled = busy || blocked || absorbing || savingKit;

  function readUpload(file, { valid, badMsg, readErr, clearErr, onStart, onLoad, onFail }) {
    if (!file || disabled) return;
    upload.current ??= createImageLoader();
    upload.current.cancel();
    if (!valid(file)) { onError(badMsg); return; }
    if (clearErr) onError('');
    onStart?.();
    upload.current.read(file, data => onLoad(data, file), () => { onFail?.(); onError(readErr); });
  }

  async function saveActiveBrandKit() {
    if (savingKit || busy || blocked) return;
    setSavingKit(true); onError('');
    const { signal } = panel.current;
    try {
      const res = await action({ operation: 'save-brand-kit', id: project.id, expectedRevision: project.revision, name: savedBrand.name || project.title || L('企业品牌宪章', 'Corporate Brand Kit') }, signal);
      if (!signal.aborted && res?.ok) onMessage(res.hasTemplateMaster ? L('已保存为工作区企业品牌宪章锁（含 4 角色企业母版），后续新建文稿可自动沿用。', 'Saved workspace Corporate Brand Kit (with 4-role template master) for future decks.') : L('已保存为工作区企业品牌宪章锁（.dsh-ppt/brand-kit.json）。', 'Saved workspace Corporate Brand Kit (.dsh-ppt/brand-kit.json).'));
    } catch (err) { if (!signal.aborted) onError(err.message || L('保存企业品牌宪章失败。', 'Could not save corporate brand kit.')); }
    finally { if (!signal.aborted) setSavingKit(false); }
  }

  function renderMasterRoleStrip(tm) {
    if (!tm?.roles) return null;
    const roleDefs = [['cover', L('封面', 'Cover')], ['section', L('章节', 'Section')], ['content', L('正文', 'Content')], ['closing', L('封底', 'Closing')]];
    return h('div', { className: 'ppt-master-role-grid', role: 'list', 'aria-label': L('4 角色企业母版预览', '4-role corporate master preview') },
      roleDefs.map(([key, label]) => {
        const spec = tm.roles[key] || tm.roles.content || {};
        return h('div', { key, role: 'listitem', className: 'ppt-master-role-chip', style: { backgroundColor: spec.bgColor || '#FFFFFF', color: spec.dark ? '#F8FAFC' : '#0F172A' } },
          h('strong', null, label),
          h('span', null, (spec.dark ? L('深底浅字', 'Dark') : L('浅底深字', 'Light')) + (spec.promotedFromSlide ? ' · ' + L('示例底图', 'Slide BG') : '')));
      }));
  }

  function saveCurrentAbsorbedToVault() {
    if (!absorbed) return;
    const entryBrand = { ...(absorbed.sanitizedBrand || {}), ...(!absorbed.sanitizedBrand?.chromeStyle && absorbed.recommendedChrome ? { chromeStyle: absorbed.recommendedChrome } : {}) };
    if (typeof entryBrand.logo === 'string' && entryBrand.logo.length > 260000) delete entryBrand.logo;
    const label = (absorbedName || entryBrand.name || L('企业模板风格', 'Corporate style')).replace(/\.pptx$/i, '').slice(0, 48);
    const nextList = [{ id: 'brand-' + Date.now(), label, theme: absorbed.recommendedTheme || project.theme || 'consulting', brand: entryBrand }, ...savedVault.filter(i => i.label !== label)].slice(0, 12);
    setSavedVault(nextList); writeSavedBrands(nextList);
    onMessage(L('已收藏到“我的品牌库”，后续任何演示文稿均可一键套用。', 'Saved to My Brand Library for 1-click reuse across future decks.'));
  }

  const removeVaultItem = id => { const nextList = savedVault.filter(i => i.id !== id); setSavedVault(nextList); writeSavedBrands(nextList); };

  function renderSwatches(palette) {
    if (!palette || typeof palette !== 'object') return null;
    const colors = [palette.bg, palette.panel, palette.accent, palette.accent2 || palette.fg].filter(c => typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c));
    return h('span', { className: 'ppt-swatch-row', 'aria-hidden': 'true' }, colors.map((hex, idx) => h('span', { key: idx, className: 'ppt-swatch-dot', style: { backgroundColor: hex } })));
  }

  function renderThemeCard(theme) {
    const active = project.theme === theme.id;
    return h('button', { type: 'button', key: theme.id, className: 'ppt-theme-card', 'data-dsh-card': '', 'aria-pressed': active ? 'true' : 'false', disabled, onClick: () => { if (!active) onApplyTheme(theme.id); } },
      h(PptSwatch, { id: theme.id }),
      h('div', { className: 'ppt-theme-card-top' }, renderSwatches(theme.palette), active ? h('span', { className: 'w-tag' }, L('当前使用', 'Active')) : null),
      h('strong', { className: 'ppt-theme-name' }, theme.name || theme.id),
      theme.mood ? h('span', { className: 'ppt-theme-meta' }, theme.mood) : null,
      theme.bestFor ? h('span', { className: 'ppt-theme-meta' }, L('适合：', 'Best for: ') + theme.bestFor) : null);
  }

  const handlePptxFile = file => readUpload(file, {
    valid: f => /\.pptx$/i.test(f.name) && f.size <= 24 * 1024 * 1024,
    badMsg: L('请选择 24 MiB 以内的 .pptx 参考文件。', 'Choose a reference .pptx file up to 24 MiB.'),
    readErr: L('无法读取该 PPTX 文件，请重试。', 'Could not read the PPTX file. Try again.'),
    clearErr: true, onStart: () => setAbsorbing(true), onFail: () => setAbsorbing(false),
    onLoad: async (data, f) => {
      const { signal } = panel.current;
      try {
        const cleanSlug = f.name.replace(/\.pptx$/i, '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'absorbed-deck';
        const response = await action({
          operation: 'absorb-upload', id: project.id, expectedRevision: project.revision, data, extractLogo: true, extractMaster: extractMasterOpt,
          ...(extractMasterOpt ? { templateMasterMode: masterModeOpt, sourceFile: f.name } : {}),
          saveExemplarAs: cleanSlug, exemplarName: f.name.replace(/\.pptx$/i, ''),
        }, signal);
        if (signal.aborted) return;
        setAbsorbed(response.absorbed); setAbsorbedName(f.name);
        onMessage(extractMasterOpt && response.absorbed?.templateMaster
          ? L('已提取企业固定模板母版（4 角色 + 原生 slideMaster + 安全留白区），点击下方“套用企业模板母版”即可生效。', 'Extracted 4-role Corporate Template Master (native slideMaster + safeInsets). Click Apply Corporate Template Master below.')
          : L('已解析参考 PPTX 配色、字体与对比度净化方案，并同步沉淀为可复用标杆范本（' + cleanSlug + '）。', 'Extracted palette, fonts & contrast-sanitized recipe, and saved as reusable Exemplar (' + cleanSlug + ').'));
      } catch (err) { if (!signal.aborted) onError(err.message || L('解析参考 PPTX 失败。', 'Could not extract style from this PPTX.')); }
      finally { if (!signal.aborted) setAbsorbing(false); }
    },
  });

  const handleLogoUpload = e => {
    const f = e.target.files?.[0]; e.target.value = '';
    readUpload(f, {
      valid: file => ['image/png', 'image/jpeg'].includes(file.type) && file.size <= 5 * 1024 * 1024,
      badMsg: L('Logo 请选择 5 MiB 以内的 PNG 或 JPEG 图片。', 'Choose a PNG or JPEG logo up to 5 MiB.'),
      readErr: L('无法读取图片，请重试。', 'Could not read the image. Try again.'),
      onLoad: data => { setBrandDraft(prev => ({ ...prev, logo: data })); onMessage(L('Logo 已载入，点击下方“应用品牌设置”生效。', 'Logo loaded. Click Apply brand below to save.')); },
    });
  };

  const handleSyncFile = file => onSyncPptx?.(file);

  function submitBrand() {
    const payload = { name: brandDraft.name.trim(), footer: brandDraft.footer.trim(), watermark: brandDraft.watermark.trim() };
    for (const k of BRAND_CLEARABLE_KEYS) {
      const v = brandDraft[k].trim();
      if (v) payload[k] = v; else if (savedBrand[k]) payload[k] = null;
    }
    if (brandDraft.chromeStyle) payload.chromeStyle = brandDraft.chromeStyle; else if (savedBrand.chromeStyle) payload.chromeStyle = null;
    if (brandDraft.logo) { if (brandDraft.logo !== savedLogoData) payload.logo = brandDraft.logo; } else if (hasSavedLogo) payload.logo = null;
    onApplyBrand(payload);
  }

  const pillGroup = (ariaLabel, activeVal, items, onPick) => h('div', { className: 'ppt-archetype-pills', role: 'group', 'aria-label': ariaLabel },
    items.map(([id, zh, en]) => h('button', { type: 'button', key: id, className: 'ppt-pill', 'aria-pressed': activeVal === id ? 'true' : 'false', disabled, onClick: () => onPick(id) }, L(zh, en))));

  const colorFields = [
    ['primaryColor', 'brand-primary', '主强调色 (#RRGGBB)', 'Primary (#RRGGBB)', '选择主强调色', 'Pick primary colour', '#0057B8'],
    ['secondaryColor', 'brand-secondary', '辅助色 (#RRGGBB)', 'Secondary (#RRGGBB)', '选择辅助色', 'Pick secondary colour', '#0E7490'],
    ['backgroundColor', 'brand-bg', '背景色 (#RRGGBB)', 'Background (#RRGGBB)', '选择背景色', 'Pick background colour', '#FFFFFF'],
    ['textColor', 'brand-fg', '正文色 (#RRGGBB)', 'Text (#RRGGBB)', '选择正文色', 'Pick text colour', '#0F172A'],
  ];
  const mergedAbsorbedBrand = absorbed ? { ...(absorbed.sanitizedBrand || {}), ...(!absorbed.sanitizedBrand?.chromeStyle && absorbed.recommendedChrome ? { chromeStyle: absorbed.recommendedChrome } : {}) } : null;

  return h('section', { className: 'card ppt-style-studio', 'data-dsh-card': '', 'aria-label': L('风格与母版工作室', 'Style & Master Studio') },
    h('style', null, PPT_STYLE_STUDIO_CSS),
    h('h3', null, L('风格与母版工作室', 'Style & Master Studio')),
    h('p', { className: 'muted' }, L('无需手调设计参数：可一键直吸名家范本、切换 24 套大师明暗主题，或拖拽企业参考 PPTX 提取配色、双字体、封面反白与母版骨架。所有更改同步更新 HTML 与可编辑 PPTX，且支持撤销。', 'Apply curated master deck DNA in one click, switch 24 themes, or drop a reference .pptx to absorb its palette, font pairing, cover polarity, and skeleton with undo.')),
    blocked ? h('p', { className: 'dirty' }, L('请先保存或取消“内容编辑 / 数据推演”中的未保存修改，再切换全稿风格。', 'Save or discard unsaved content or scenario edits before restyling the presentation.')) : null,

    tasteRecipes.length > 0 ? h('div', { className: 'ppt-theme-section' },
      h('div', { className: 'ppt-theme-card-top' },
        h('h4', null, L('大师审美配方（8 大流派一键换灵魂）', 'Aesthetic Taste Recipes (8 Design Schools)')),
        activeTasteId ? h('button', { type: 'button', className: 'ppt-pill', disabled, onClick: () => onApplyAbsorbed({ taste: null }) }, L('清除配方', 'Clear recipe')) : null),
      h('p', { className: 'muted' }, L('一键同步切换海报级封面构图、卡片材质（无框/玻璃/出版双线）、议程进度章节页、原生矢量图标与图表聚光灯标注。', 'Atomically applies poster covers, surface materiality (frameless/glass/editorial), live agenda chapters, native vector icons, and spotlight charts.')),
      h('div', { className: 'ppt-theme-grid', role: 'group', 'aria-label': L('大师审美配方', 'Aesthetic Taste Recipes') }, tasteRecipes.map(recipe => {
        const isCurrent = activeTasteId === recipe.id;
        return h('button', { type: 'button', key: recipe.id, className: 'ppt-theme-card', 'data-dsh-card': '', 'data-taste-id': recipe.id, 'aria-pressed': isCurrent ? 'true' : 'false', disabled, onClick: () => onApplyAbsorbed({ taste: recipe.id }) },
          h('div', { className: 'ppt-theme-card-top' },
            h('span', { className: 'ppt-swatch-row', 'aria-hidden': 'true' }, (Array.isArray(recipe.swatches) ? recipe.swatches : []).slice(0, 4).map((hex, si) => h('span', { key: si, className: 'ppt-swatch-dot', style: { backgroundColor: hex } }))),
            isCurrent ? h('span', { className: 'w-tag' }, L('已应用', 'Active')) : (!recipe.builtin ? h('span', { className: 'w-tag' }, L('已吸收', 'Absorbed')) : null)),
          h('strong', { className: 'ppt-theme-name', 'data-dsh-serif': '' }, L(recipe.name, recipe.enName || recipe.name)),
          h('span', { className: 'ppt-theme-meta' }, L(recipe.description, recipe.enDescription || recipe.description)));
      }))) : null,

    h('div', { className: 'ppt-theme-section' },
      h('h4', null, L('卡片材质与原生矢量图标', 'Surface Materiality & Native Vector Icons')),
      pillGroup(L('卡片材质', 'Card materiality'), activeCardMaterial, [['solid', '实心卡片', 'Solid cards'], ['frameless', '无框发丝线', 'Frameless'], ['glass', '玻璃拟态', 'Glass'], ['editorial-rule', '出版物双线', 'Editorial rule']], id => onApplyBrand({ cardMaterial: id })),
      pillGroup(L('矢量图标模式', 'Vector icon mode'), activeIconMode, [['auto', '自动语义图标', 'Auto semantic icons'], ['explicit', '仅显式图标', 'Explicit icons'], ['off', '关闭图标', 'Icons off']], id => onApplyBrand({ iconMode: id }))),

    savedVault.length > 0 ? h('div', { className: 'ppt-theme-section' },
      h('h4', null, L('我的已收藏企业品牌（一键复用）', 'My Saved Brand Presets')),
      h('div', { className: 'ppt-theme-grid' }, savedVault.map(item =>
        h('div', { key: item.id, className: 'ppt-theme-card', 'data-dsh-card': '' },
          h('div', { className: 'ppt-theme-card-top' },
            renderSwatches({ bg: item.brand?.backgroundColor, accent: item.brand?.primaryColor, accent2: item.brand?.secondaryColor, fg: item.brand?.textColor }),
            h('button', { type: 'button', className: 'ppt-pill', disabled, onClick: () => removeVaultItem(item.id) }, L('移除', 'Remove'))),
          h('strong', { className: 'ppt-theme-name' }, item.label),
          h('button', { type: 'button', className: 'ppt-pill', disabled, onClick: () => onApplyAbsorbed({ theme: item.theme, brand: item.brand }) }, L('套用此品牌', 'Apply brand')))))) : null,

    masterPresets.length > 0 ? h('div', { className: 'ppt-theme-section' },
      h('h4', null, L('名家范本一键直吸（免上传 .pptx）', 'World-Class Reference Deck Presets')),
      h('div', { className: 'ppt-theme-grid' }, masterPresets.map(preset => {
        const isCurrent = project.theme === preset.theme && (savedBrand.chromeStyle || activeChromeStyle) === (preset.brand?.chromeStyle || preset.chromeStyle);
        return h('button', { type: 'button', key: preset.id, className: 'ppt-theme-card', 'data-dsh-card': '', 'aria-pressed': isCurrent ? 'true' : 'false', disabled, onClick: () => onApplyAbsorbed({ theme: preset.theme, brand: preset.brand }) },
          h('div', { className: 'ppt-theme-card-top' },
            renderSwatches({ bg: preset.brand?.backgroundColor || '#FFFFFF', accent: preset.brand?.primaryColor, accent2: preset.brand?.secondaryColor, fg: preset.brand?.textColor || '#0F172A' }),
            isCurrent ? h('span', { className: 'w-tag' }, L('已匹配', 'Active')) : null),
          h('strong', { className: 'ppt-theme-name' }, preset.name),
          preset.sourceStyle ? h('span', { className: 'ppt-theme-meta' }, preset.sourceStyle) : null);
      }))) : null,

    lightThemes.length > 0 ? h('div', { className: 'ppt-theme-section' },
      h('h4', null, L('明亮投影与政务/咨询/学术推荐（', 'Projector-safe daylight themes (') + lightThemes.length + L(' 套）', ')')),
      h('div', { className: 'ppt-theme-grid' }, lightThemes.map(renderThemeCard))) : null,

    darkThemes.length > 0 ? h('div', { className: 'ppt-theme-section' },
      h('h4', null, L('沉浸舞台与科技路演深色主题（', 'Keynote & stage dark themes (') + darkThemes.length + L(' 套）', ')')),
      h('div', { className: 'ppt-theme-grid' }, darkThemes.map(renderThemeCard))) : null,

    h('div', { className: 'ppt-theme-section' },
      h('div', { className: 'ppt-theme-card-top' },
        h('h4', null, L('母版骨架（6 套结构规范）', 'Master Skeleton (6 Chrome Styles)')),
        savedBrand.chromeStyle ? h('button', { type: 'button', className: 'ppt-pill', disabled, onClick: () => onApplyBrand({ chromeStyle: null }) }, L('恢复主题默认', 'Theme default')) : null),
      h('p', { className: 'muted' }, L('改变页眉分割线、圆角几何、页码位置与卡片装饰结构，可独立于配色切换。', 'Switch header dividers, card corner geometry, folio placement, and card accents independently from colours.')),
      h('div', { className: 'ppt-theme-grid', role: 'group', 'aria-label': L('母版骨架', 'Master Skeleton') },
        PPT_CHROME_SKELETONS.map(sk => {
          const pressed = (savedBrand.chromeStyle || activeChromeStyle) === sk.id;
          return h('button', { type: 'button', key: sk.id, className: 'ppt-theme-card', 'data-dsh-card': '', 'data-chrome-style': sk.id, 'aria-pressed': pressed ? 'true' : 'false', disabled, onClick: () => onApplyBrand({ chromeStyle: sk.id }) },
            h('div', { className: 'ppt-theme-card-top' },
              h('strong', { className: 'ppt-theme-name', 'data-dsh-serif': '' }, L(sk.zh, sk.en)),
              pressed ? h('span', { className: 'w-tag' }, savedBrand.chromeStyle ? L('已指定', 'Override') : L('默认', 'Default')) : null),
            h('span', { className: 'ppt-theme-meta' }, L(sk.descZh, sk.descEn)));
        }))),

    activeTm ? h('div', { className: 'ppt-absorbed-card ppt-master-active-card', 'data-dsh-card': '', 'data-template-master-panel': 'active' },
      h('div', { className: 'ppt-theme-card-top' },
        h('strong', null, L('企业固定模板母版', 'Corporate Template Master') + ' · ' + (activeTm.sourceFile || 'template.pptx')),
        h('span', { className: 'w-tag' }, activeTm.enabled !== false ? (activeTm.mode === 'native-master' ? L('原生母版直出', 'Native slideMaster') : L('同构底图', 'Isomorphic Overlay')) : L('已暂停', 'Paused'))),
      renderMasterRoleStrip(activeTm),
      activeTm.safeInsets ? h('p', { className: 'muted' }, L('自动安全区 (in)：', 'Auto safeInsets (in): ') + `T ${activeTm.safeInsets.top} · R ${activeTm.safeInsets.right} · B ${activeTm.safeInsets.bottom} · L ${activeTm.safeInsets.left}` + (activeTm.yieldLogo ? L(' · 已避让重复 Logo', ' · Logo yield') : '') + (activeTm.yieldFooter ? L(' · 已避让重复页脚', ' · Footer yield') : '') + (activeTm.yieldSlideNumber ? L(' · 原生页码', ' · Native page#') : '')) : null,
      h('div', { className: 'ppt-archetype-pills', role: 'group', 'aria-label': L('企业模板母版控制', 'Corporate template master controls') },
        h('button', { type: 'button', className: 'ppt-pill', 'aria-pressed': activeTm.enabled !== false ? 'true' : 'false', disabled, onClick: () => onApplyAbsorbed({ useTemplateMaster: activeTm.enabled === false }) }, activeTm.enabled !== false ? L('母版开关：已开启（点击暂停）', 'Master: ON (click to pause)') : L('母版开关：已暂停（点击开启）', 'Master: OFF (click to enable)')),
        activeTm.nativePackage ? h('button', { type: 'button', className: 'ppt-pill', 'aria-pressed': activeTm.mode === 'native-master' ? 'true' : 'false', disabled, onClick: () => onApplyAbsorbed({ templateMasterMode: 'native-master', useTemplateMaster: true }) }, L('原生母版直出（PPT 可改母版）', 'Native slideMaster (Editable)')) : null,
        h('button', { type: 'button', className: 'ppt-pill', 'aria-pressed': activeTm.mode === 'overlay' ? 'true' : 'false', disabled, onClick: () => onApplyAbsorbed({ templateMasterMode: 'overlay', useTemplateMaster: true }) }, L('同构底图模式（轻量 1:1）', 'Isomorphic Overlay (Lightweight)'))),
      h('div', { className: 'tools' },
        h('button', { type: 'button', disabled, onClick: saveActiveBrandKit }, savingKit ? L('正在保存宪章…', 'Saving Brand Kit…') : L('保存为企业品牌宪章锁', 'Save to Brand Kit')),
        h('button', { type: 'button', disabled, onClick: () => onApplyBrand({ templateMaster: null }) }, L('移除企业母版', 'Remove master')))) : null,

    h('details', { className: 'ppt-structured-section', open: true },
      h('summary', null, L('吸收外部优质 PPTX 风格 / 套用企业固定模板母版', 'Absorb reference .pptx / Corporate Template Master')),
      h('p', { className: 'muted' }, L('上传公司模板或参考 .pptx（≤24 MiB）：默认仅提取净化色板、双字体与骨架；勾选下方开关后可直出公司 4 角色原生 slideMaster 母版，自动适配安全留白与深浅对比度，零冲突可随时开关。', 'Upload a corporate template .pptx (≤24 MiB). By default extracts sanitized palette/fonts only; opt in below to extract & apply the 4-role native slideMaster template with auto safeInsets & contrast adaptation.')),
      h('div', { className: 'ppt-master-opt-row' },
        h(W.Checkbox, { checked: extractMasterOpt, disabled, onChange: setExtractMasterOpt, label: L('同时提取公司固定模板母版（4 角色原生 slideMaster 直出，默认关闭）', 'Also extract 4-role Corporate Template Master (native slideMaster, default OFF)') }),
        extractMasterOpt ? pillGroup(L('企业母版模式', 'Template master mode'), masterModeOpt, [['native-master', '原生母版直出（推荐 · PowerPoint 母版视图可编辑）', 'Native slideMaster (Recommended · Editable in PowerPoint)'], ['overlay', '同构底图模式（轻量稳健 · 双端 1:1）', 'Isomorphic Overlay (Lightweight · 1:1 Parity)']], setMasterModeOpt) : null),
      h('div', { className: 'ppt-dropzone', onDragOver: e => e.preventDefault(), onDrop: e => { e.preventDefault(); if (!disabled) handlePptxFile(e.dataTransfer?.files?.[0]); } },
        h('label', { htmlFor: controlId + '-absorb-pptx' }, absorbing ? L('正在解析参考 PPTX…', 'Extracting reference PPTX style…') : L('拖拽 .pptx 到此处，或点击选择参考文件', 'Drop a .pptx here, or choose a reference file')),
        h('input', { id: controlId + '-absorb-pptx', type: 'file', accept: '.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation', disabled, onChange: e => { const f = e.target.files?.[0]; e.target.value = ''; handlePptxFile(f); } })),
      absorbed ? h('div', { className: 'ppt-absorbed-card', 'data-dsh-card': '' },
        h('strong', null, L('已提取风格方案：', 'Extracted style: ') + absorbedName + ' · ' + (absorbed.slideCount ?? 0) + L(' 页', ' slides')),
        absorbed.recommendedTheme ? h('p', { className: 'muted' }, L('匹配基底主题：', 'Recommended base theme: ') + absorbed.recommendedTheme + (absorbed.recommendedChrome ? ' · ' + L('推荐母版骨架：', 'Recommended skeleton: ') + pptChromeLabel(absorbed.recommendedChrome) + ' (' + absorbed.recommendedChrome + ')' : '')) : null,
        absorbed.extractedSkeleton ? h('p', { className: 'muted' }, L('骨架几何：', 'Extracted geometry: ') + (absorbed.extractedSkeleton.cornerStyle || 'rounded') + (absorbed.extractedSkeleton.hasTopBanner ? L(' · 顶部通栏横幅', ' · Top banner') : '') + (absorbed.extractedSkeleton.hasSideSpine ? L(' · 侧边装饰脊', ' · Side spine') : '') + (absorbed.sanitizedBrand?.coverMode === 'inverted-accent' ? L(' · 深色庄重封面+浅色正文', ' · Inverted cover + daylight body') : '') + (typeof absorbed.extractedSkeleton.masterShapeCount === 'number' ? ' · ' + absorbed.extractedSkeleton.masterShapeCount + L(' 个母版形状', ' master shapes') : '')) : null,
        Array.isArray(absorbed.slideSkeleton) && absorbed.slideSkeleton.length > 0 ? h('p', { className: 'muted' }, L('页面骨架序列：', 'Slide sequence: ') + absorbed.slideSkeleton.slice(0, 10).map(s => 'P' + s.slideNumber + ':' + s.inferredLayout + (s.variant ? '[' + s.variant + ']' : '')).join(' → ') + (absorbed.slideSkeleton.length > 10 ? ' …' : '')) : null,
        absorbed.narrativeProfile && typeof absorbed.narrativeProfile.diagramRatio === 'number' ? h('p', { className: 'muted' }, L('版式诊断：专业图示占比 ', 'Layout recipe: diagram ratio ') + Math.round(absorbed.narrativeProfile.diagramRatio * 100) + '%' + (absorbed.recommendedTableStyle ? ' · ' + L('推荐表格：', 'Table style: ') + absorbed.recommendedTableStyle : '') + (absorbed.styleRecipe && typeof absorbed.styleRecipe.whitespaceRatio === 'number' ? ' · ' + L('留白率 ', 'Whitespace ') + Math.round(absorbed.styleRecipe.whitespaceRatio * 100) + '% · ' + L('材质 ', 'Material ') + absorbed.styleRecipe.cardMaterial : '')) : null,
        absorbed.sanitizedBrand ? h('div', { className: 'ppt-swatch-row' }, [absorbed.sanitizedBrand.backgroundColor, absorbed.sanitizedBrand.primaryColor, absorbed.sanitizedBrand.secondaryColor, absorbed.sanitizedBrand.textColor].filter(Boolean).map((hex, i) => h('span', { key: i, className: 'ppt-swatch-chip' }, h('span', { className: 'ppt-swatch-dot', style: { backgroundColor: hex } }), h('code', null, hex)))) : null,
        (absorbed.sanitizedBrand?.fontFamily || absorbed.sanitizedBrand?.headingFont) ? h('p', { className: 'muted' }, L('安全字体映射：', 'Safe font pairing: ') + [absorbed.sanitizedBrand.headingFont ? L('标题 ', 'Heading ') + absorbed.sanitizedBrand.headingFont : '', absorbed.sanitizedBrand.fontFamily ? L('正文 ', 'Body ') + absorbed.sanitizedBrand.fontFamily : ''].filter(Boolean).join(' · ')) : null,
        Array.isArray(absorbed.warnings) && absorbed.warnings.length > 0 ? h('p', { className: 'muted' }, absorbed.warnings.join(' ')) : null,
        absorbed.sanitizedBrand?.logo ? h('img', { className: 'image-preview', src: absorbed.sanitizedBrand.logo, alt: L('提取的母版 Logo', 'Extracted master logo') }) : null,
        absorbed.templateMaster ? h('div', { className: 'ppt-master-preview-box' },
          h('strong', null, L('已提取 4 角色企业固定模板母版（', 'Extracted 4-role Corporate Master (') + (absorbed.templateMaster.mode === 'native-master' ? L('原生 slideMaster 直出', 'Native slideMaster') : L('同构底图', 'Overlay')) + '）'),
          renderMasterRoleStrip(absorbed.templateMaster),
          absorbed.templateMaster.safeInsets ? h('p', { className: 'muted' }, L('安全区 (in)：', 'Safe insets (in): ') + `T ${absorbed.templateMaster.safeInsets.top} · R ${absorbed.templateMaster.safeInsets.right} · B ${absorbed.templateMaster.safeInsets.bottom} · L ${absorbed.templateMaster.safeInsets.left}` + (absorbed.templateMaster.adaptedAspect ? L(' · 已适配 16:9', ' · Adapted to 16:9') : '')) : null) : null,
        h('div', { className: 'tools' },
          absorbed.templateMaster ? h('button', { type: 'button', className: 'primary', disabled, onClick: () => onApplyAbsorbed({ theme: absorbed.recommendedTheme || project.theme, brand: { ...mergedAbsorbedBrand, templateMaster: absorbed.templateMaster }, ...(absorbed.templateMasterAssets ? { templateMasterAssets: absorbed.templateMasterAssets } : {}) }) }, L('套用企业固定模板母版（HTML+PPTX 同步）', 'Apply Corporate Template Master (HTML + PPTX)')) : null,
          absorbed.styleRecipe ? h('button', { type: 'button', className: absorbed.templateMaster ? '' : 'primary', disabled, onClick: () => onApplyAbsorbed({ taste: absorbed.styleRecipe }) }, L('套用完整品味配方（含材质与节奏）', 'Apply full absorbed Taste Recipe')) : null,
          h('button', { type: 'button', className: absorbed.styleRecipe ? '' : 'primary', disabled, onClick: () => onApplyAbsorbed({ theme: absorbed.recommendedTheme || project.theme, brand: (absorbed.sanitizedBrand || absorbed.recommendedChrome) ? mergedAbsorbedBrand : null }) }, L('仅应用吸收的配色与字体', 'Apply palette & fonts only')),
          h('button', { type: 'button', disabled, onClick: saveCurrentAbsorbedToVault }, L('收藏到我的品牌库', 'Save to My Brand Library')),
          h('button', { type: 'button', disabled, onClick: () => { setAbsorbed(null); setAbsorbedName(''); } }, L('清除预览', 'Dismiss')))) : null),

    h('details', { className: 'ppt-structured-section', open: false },
      h('summary', null, L('导入 Office 修改稿（导回更新当前工程，支持撤销）', 'Sync Edited .pptx (Round-trip Office edits into project)')),
      h('p', { className: 'muted' }, L('在 PowerPoint / WPS 微调文字、表格、图表或演讲备注后，可直接将修改后的 .pptx（≤24 MiB）导回当前工程并重建 HTML 与工程快照；支持随时撤销，零数据丢失。', 'After polishing text, tables, charts, or speaker notes in PowerPoint / WPS, upload the edited .pptx (≤24 MiB) to sync changes back into this project as an undoable revision.')),
      h('div', { className: 'ppt-dropzone', onDragOver: e => e.preventDefault(), onDrop: e => { e.preventDefault(); if (!disabled) handleSyncFile(e.dataTransfer?.files?.[0]); } },
        h('label', { htmlFor: controlId + '-sync-pptx' }, L('导入 Office 修改稿', 'Sync Edited .pptx')),
        h('input', { id: controlId + '-sync-pptx', type: 'file', accept: '.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation', disabled, onChange: e => { const f = e.target.files?.[0]; e.target.value = ''; handleSyncFile(f); } }))),

    h('details', { className: 'ppt-structured-section', open: Boolean(project.brand) },
      h('summary', null, L('自定义品牌色、安全字体、Logo 与页脚', 'Custom brand colours, font, logo & footer')),
      h('div', { className: 'ppt-archetype-subgrid' },
        colorFields.map(([key, suffix, zh, en, ariaZh, ariaEn, fallback]) => h('div', { key },
          h('label', { htmlFor: controlId + '-' + suffix }, L(zh, en)),
          h('div', { className: 'ppt-color-pair' },
            h('input', { type: 'color', 'aria-label': L(ariaZh, ariaEn), value: /^#[0-9A-Fa-f]{6}$/.test(brandDraft[key]) ? brandDraft[key] : fallback, disabled, onChange: e => setBrandDraft({ ...brandDraft, [key]: e.target.value.toUpperCase() }) }),
            h('input', { id: controlId + '-' + suffix, value: brandDraft[key], disabled, placeholder: fallback, onChange: e => setBrandDraft({ ...brandDraft, [key]: e.target.value }) })))),
        [['fontFamily', 'brand-font', '正文安全字体', 'Body font family', 'Microsoft YaHei'], ['headingFont', 'brand-heading-font', '标题字体（可选衬线配对）', 'Heading font (optional)', 'Georgia']].map(([key, suffix, zh, en, ph]) => h('div', { key },
          h('label', { htmlFor: controlId + '-' + suffix }, L(zh, en)),
          h('input', { id: controlId + '-' + suffix, value: brandDraft[key], disabled, placeholder: ph, onChange: e => setBrandDraft({ ...brandDraft, [key]: e.target.value }) })))),
      h('label', { htmlFor: controlId + '-brand-chrome' }, L('母版骨架覆盖（chromeStyle）', 'Master skeleton override (chromeStyle)')),
      h('select', { id: controlId + '-brand-chrome', value: brandDraft.chromeStyle, disabled, onChange: e => setBrandDraft({ ...brandDraft, chromeStyle: e.target.value }) },
        h('option', { value: '' }, L('跟随主题默认', 'Theme default')),
        PPT_CHROME_SKELETONS.map(sk => h('option', { key: sk.id, value: sk.id }, L(sk.zh, sk.en)))),
      [['footer', 'brand-footer', '统一页脚文字', 'Shared footer', 100, L('例如：战略发展部 · 2026 Q4', 'e.g. Strategy Team · 2026')],
       ['watermark', 'brand-watermark', '企业保密水印（内容页右上角）', 'Confidential watermark (content slides)', 48, L('例如：CONFIDENTIAL · 内部资料', 'e.g. CONFIDENTIAL · INTERNAL')]].map(([key, suffix, zh, en, maxLength, placeholder]) => h(React.Fragment, { key },
        h('label', { htmlFor: controlId + '-' + suffix }, L(zh, en)),
        h('input', { id: controlId + '-' + suffix, value: brandDraft[key], disabled, maxLength, placeholder, onChange: e => setBrandDraft({ ...brandDraft, [key]: e.target.value }) }))),
      h('label', { htmlFor: controlId + '-brand-logo' }, L('上传品牌 Logo（PNG / JPEG）', 'Upload brand logo (PNG / JPEG)')),
      h('input', { id: controlId + '-brand-logo', type: 'file', accept: 'image/png,image/jpeg', disabled, onChange: handleLogoUpload }),
      brandDraft.logo ? h('div', { className: 'tools' },
        h('img', { className: 'image-preview', src: brandDraft.logo, alt: L('当前品牌 Logo', 'Current brand logo') }),
        h('button', { type: 'button', disabled, onClick: () => setBrandDraft({ ...brandDraft, logo: '' }) }, L('移除 Logo', 'Clear logo'))) : null,
      h('div', { className: 'tools' },
        h('button', { type: 'button', className: 'primary', disabled, onClick: submitBrand }, L('应用品牌设置', 'Apply brand')),
        project.brand ? h('button', { type: 'button', disabled, onClick: () => onApplyBrand(null) }, L('恢复默认主题无品牌状态', 'Clear custom brand')) : null)));
}

const PPT_STYLE_STUDIO_CSS = `
.ppt-workbench .ppt-archetype-box{border-bottom:1px solid var(--w-border);padding-bottom:16px;margin-bottom:16px}
.ppt-workbench .ppt-archetype-pills{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.ppt-workbench .ppt-pill{font-size:12px;padding:5px 10px;border-radius:999px;border:1px solid var(--w-border);background:var(--w-bg);color:var(--w-text);cursor:pointer}
.ppt-workbench .ppt-pill[aria-pressed=true]{background:var(--w-selected);border-color:var(--w-accent);color:var(--w-accent);font-weight:600}
.ppt-workbench .ppt-archetype-subgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 10px;margin-top:8px}
.ppt-workbench .ppt-structured-section{border-top:1px solid var(--w-border);margin-top:14px;padding-top:12px}
.ppt-workbench .ppt-item-editor{border:1px solid var(--w-border);border-radius:8px;padding:10px;margin-top:10px;background:var(--w-soft)}
.ppt-workbench .ppt-item-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px}
.ppt-workbench .ppt-theme-section{margin:16px 0}
.ppt-workbench .ppt-theme-section h4{font-size:13px;color:var(--w-muted);margin:0 0 10px;font-weight:600}
.ppt-workbench .ppt-theme-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.ppt-workbench .ppt-theme-card{display:flex;flex-direction:column;gap:5px;padding:10px;border-radius:10px;border:1px solid var(--w-border);background:var(--w-bg);text-align:start;cursor:pointer;min-width:0}
.ppt-workbench .ppt-theme-card:not(:disabled):hover{background:var(--w-soft)}
.ppt-workbench .ppt-theme-card[aria-pressed=true]{border-color:var(--w-accent);background:var(--w-selected)}
.ppt-workbench .ppt-theme-card-top{display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%}
.ppt-workbench .ppt-theme-name{font-size:13px;line-height:1.35;color:var(--w-text)}
.ppt-workbench .ppt-theme-meta{font-size:11px;line-height:1.4;color:var(--w-muted)}
.ppt-workbench .ppt-swatch-row{display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap}
.ppt-workbench .ppt-swatch-dot{width:14px;height:14px;border-radius:50%;border:1px solid var(--w-border);display:inline-block;flex-shrink:0}
.ppt-workbench .ppt-swatch-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 7px;border:1px solid var(--w-border);border-radius:999px;background:var(--w-bg);font-size:11px}
.ppt-workbench .ppt-dropzone{border:1px dashed var(--w-border);border-radius:10px;padding:12px;margin-top:8px;background:var(--w-soft)}
.ppt-workbench .ppt-absorbed-card{border:1px solid var(--w-border);border-radius:10px;padding:12px;margin-top:10px;background:var(--w-bg);display:flex;flex-direction:column;gap:8px}
.ppt-workbench .ppt-master-opt-row{display:flex;flex-direction:column;gap:6px;margin-top:8px}
.ppt-workbench .ppt-master-preview-box{display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--w-border);border-radius:8px;background:var(--w-soft)}
.ppt-workbench .ppt-master-role-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:6px}
.ppt-workbench .ppt-master-role-chip{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:6px;border:1px solid var(--w-border);font-size:11px;line-height:1.25}
.ppt-workbench .ppt-master-role-chip span{opacity:.82;font-size:10px}
.ppt-workbench .ppt-color-pair{display:grid;grid-template-columns:34px minmax(0,1fr);gap:6px;align-items:center}
.ppt-workbench.pptw .ppt-color-pair input[type=color]{width:34px;height:34px;padding:2px!important;border:1px solid var(--w-border);border-radius:8px;background:var(--w-bg);cursor:pointer}
@container dsh-workbench (max-width:760px){.ppt-workbench .ppt-theme-grid,.ppt-workbench .ppt-archetype-subgrid{grid-template-columns:1fr}}
`;
