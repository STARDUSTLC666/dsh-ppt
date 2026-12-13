function pptText(zh, en) { return languageOf() === 'en' ? en : zh; }

const PPT_CREATE_INIT = Object.freeze({
  title: '', template: '', exemplar: '', alignOrder: false, theme: 'auto', content: '',
  refFile: null, cloneStructure: true, useTemplateMaster: false, templateMasterMode: 'native-master',
  importFile: null, officeFile: null, targetMinutes: '', preserveSourceTheme: false,
});

function PptCreateDialog({ open, busy, initialMode = 'create', error = '', onClearError, onClose, onCreate, onCreateDemo, onImport, onImportOffice, onError }) {
  const fieldId = React.useId();
  const [meta, setMeta] = React.useState({ themes: [], templates: [], exemplars: [] });
  const [dialogMode, setDialogMode] = React.useState(initialMode);
  const [form, setForm] = React.useState(PPT_CREATE_INIT);
  const [submitting, setSubmitting] = React.useState(false);
  const [fileReading, setFileReading] = React.useState(false);
  const readerRef = React.useRef(null);
  const patch = (k, v) => setForm(prev => ({ ...prev, [k]: v }));

  function cancelPendingRead() {
    const active = readerRef.current;
    readerRef.current = null;
    if (active && active.readyState === 1) { try { active.abort(); } catch {} }
    setFileReading(false);
  }

  function readFileDataUrl(file, onLoaded, errMsg) {
    cancelPendingRead();
    onClearError?.();
    const reader = new FileReader();
    readerRef.current = reader;
    setFileReading(true);
    const done = fn => { if (readerRef.current !== reader) return; readerRef.current = null; setFileReading(false); fn?.(); };
    reader.onload = () => done(() => onLoaded(String(reader.result || '')));
    reader.onerror = () => done(() => onError?.(errMsg));
    reader.onabort = () => { if (readerRef.current === reader) { readerRef.current = null; setFileReading(false); } };
    try { reader.readAsDataURL(file); } catch { readerRef.current = null; setFileReading(false); onError?.(errMsg); }
  }

  React.useEffect(() => {
    if (!open) { cancelPendingRead(); setForm(PPT_CREATE_INIT); return; }
    setDialogMode(initialMode || 'create');
    let cancelled = false;
    const controller = new AbortController();
    action({ operation: 'catalog-meta', lang: languageOf() }, controller.signal).then(res => {
      if (!cancelled && res?.ok) {
        setMeta({
          themes: Array.isArray(res.themes) ? res.themes : [],
          templates: Array.isArray(res.templates) ? res.templates : [],
          exemplars: Array.isArray(res.exemplars) ? res.exemplars : [],
        });
      }
    }).catch(e => { if (!cancelled) onError?.(e.message); });
    return () => { cancelled = true; controller.abort(); };
  }, [open, initialMode]);

  React.useEffect(() => () => cancelPendingRead(), []);

  if (!open) return null;
  const disabled = busy || submitting || fileReading;
  const switchDialogMode = next => { cancelPendingRead(); onClearError?.(); setDialogMode(next); };

  function fillSampleOutline() {
    const sample = languageOf() === 'en'
      ? "# Q4 results and next quarter’s priorities\n\n## Revenue grew as delivery times fell\n- **Subscription revenue**: $18.5M (+42% YoY)\n- **Net revenue retention**: Existing accounts reached 118%\n- **Delivery time**: Cut from 14 days to 5 days\n\n## Trials, delivery and expansion\n- **Conversion**: 64% of trial teams became paying customers\n- **Rework**: A shared checklist cut rework by 50%\n- **Expansion**: 38% of customers bought another module\n\n## Two priorities for next quarter\n- **Slow onboarding**: Release a guided import next week\n- **Handoff delays**: Name one delivery lead per project"
      : "# Q4 经营回顾与下季计划\n\n## 收入增长，交付时间缩短\n- **季度订阅收入**：1.85 亿元（同比 +42%）\n- **净收入留存率**：老客户续费和增购后达到 118%\n- **平均交付周期**：由 14 天压缩至 5 天\n\n## 试用、交付与客户增购\n- **试用转化率**：64% 的试用团队购买了正式版\n- **返工减少**：统一交付清单后，返工次数减少 50%\n- **增购比例**：38% 的老客户增购了新模块\n\n## 下季度先解决两个问题\n- **新用户上手慢**：下周发布导入向导，减少手动录入\n- **跨组交接耗时**：每个项目指定一名交付负责人";
    const firstBreak = sample.indexOf('\n');
    const sampleTitle = form.title.trim() || sample.slice(2, firstBreak);
    const sampleContent = '# ' + sampleTitle + sample.slice(firstBreak);
    setForm(prev => ({ ...prev, title: sampleTitle, content: sampleContent }));
  }

  function pickFile(file, { key, re, bad, err }) {
    if (!file || disabled) return;
    patch(key, null);
    if (!re.test(file.name) || file.size > 24 * 1024 * 1024) { onError?.(bad); return; }
    readFileDataUrl(file, data => patch(key, { name: file.name, data }), err);
  }

  async function runSubmit(fn) { setSubmitting(true); try { await fn(); } finally { setSubmitting(false); } }

  const submitOffice = () => form.officeFile?.data && onImportOffice && runSubmit(() => {
    const mins = form.targetMinutes.trim() ? Number(form.targetMinutes.trim()) : undefined;
    return onImportOffice({ fileName: form.officeFile.name, data: form.officeFile.data, theme: form.theme || 'auto', lang: languageOf(), ...(mins && Number.isFinite(mins) && mins >= 1 ? { targetMinutes: mins } : {}) });
  });

  const submitImport = () => form.importFile?.data && onImport && runSubmit(() =>
    onImport({ data: form.importFile.data, modernize: true, preserveSourceTheme: form.preserveSourceTheme, theme: form.preserveSourceTheme ? 'auto' : (form.theme || 'auto') }));

  const submitCreate = () => runSubmit(() => {
    const effectiveTitle = form.title.trim() || (form.template ? (meta.templates.find(tp => tp.id === form.template)?.name || form.template) : pptText('新建演示文稿', 'New Presentation'));
    return onCreate({
      title: effectiveTitle, theme: form.theme || 'auto', lang: languageOf(),
      ...(form.template ? { template: form.template } : {}),
      ...(form.exemplar ? { exemplar: form.exemplar } : {}),
      ...(form.exemplar && form.alignOrder ? { alignOrder: true } : {}),
      ...(form.content.trim() ? { content: form.content } : {}),
      ...(form.refFile?.data ? { referencePptxData: form.refFile.data, ...(form.refFile.name ? { referenceFileName: form.refFile.name } : {}), cloneStructure: form.cloneStructure, ...(form.useTemplateMaster ? { useTemplateMaster: true, templateMasterMode: form.templateMasterMode } : {}) } : {}),
    });
  });

  const renderFileBox = ({ suffix, label, accept, file, onPick, onClear, clearLabel, extra }) => h('div', {
    className: 'ppt-create-refbox',
    onDragOver: e => e.preventDefault(),
    onDrop: e => { e.preventDefault(); onPick(e.dataTransfer?.files?.[0]); },
  },
    h('label', { htmlFor: fieldId + '-' + suffix, className: 'ppt-file-picker' },
      h(W.Icon, { name: file ? 'file' : 'upload', size: 20 }),
      h('span', { 'aria-live': 'polite' }, file?.name || pptText('拖入文件，或点击选择', 'Drop a file or click to browse')),
      h('small', null, file ? pptText('点击更换文件', 'Click to replace') : label),
      h('input', { id: fieldId + '-' + suffix, type: 'file', accept, disabled, onChange: e => { const f = e.target.files?.[0]; e.target.value = ''; onPick(f); } })),
    file ? h('div', { className: 'ppt-create-refmeta' },
      h(W.Button, { size: 'sm', variant: 'ghost', icon: 'close', disabled, onClick: onClear }, clearLabel),
      extra || null) : null);

  const pptxAccept = '.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const modeTabs = [
    ['create', pptText('写大纲', 'Outline'), true, 'edit'],
    ['office', pptText('导入资料', 'Import'), Boolean(onImportOffice), 'file'],
    ['import', pptText('翻新 PPTX', 'Restyle'), Boolean(onImport), 'slides'],
  ];
  const isOffice = dialogMode === 'office', isImport = dialogMode === 'import';
  const needsFile = isOffice ? !form.officeFile?.data : isImport && !form.importFile?.data;
  const footer = h(React.Fragment, null,
    error ? h(W.Status, { tone: 'error' }, error) : null,
    h('div', { className: 'ppt-submit-row' },
      h(W.Button, { disabled, onClick: onClose }, pptText('取消', 'Cancel')),
      h(W.Button, { variant: 'primary', icon: isOffice || isImport ? 'upload' : 'plus', disabled: disabled || needsFile,
        onClick: isOffice ? submitOffice : isImport ? submitImport : submitCreate },
        submitting ? pptText('正在生成…', 'Generating…') : isOffice ? pptText('导入并生成', 'Import file')
          : isImport ? pptText('翻新演示文稿', 'Restyle PPTX') : pptText('生成演示文稿', 'Create presentation'))));
  const picker = h(PptThemePicker, { themes: meta.themes, value: form.theme, change: id => patch('theme', id), disabled });
  return h(W.Dialog, { className: 'pptw ppt-dialog ppt-create', title: pptText('新建演示文稿', 'New presentation'),
    closeLabel: pptText('关闭', 'Close'), busy: disabled, onClose, footer },
    h('div', { className: 'ppt-create-wizard' },
      h('div', { className: 'ppt-entry-modes', role: 'group', 'aria-label': pptText('创建方式', 'Creation mode') },
        modeTabs.filter(([, , show]) => show).map(([id, label, , icon]) => h('button', {
          key: id, type: 'button', 'aria-pressed': dialogMode === id, disabled, 'data-ppt-entry': id,
          onClick: () => switchDialogMode(id),
        }, h(W.Icon, { name: icon, size: 15 }), label))),
      fileReading ? h(W.Status, null, pptText('正在读取所选文件…', 'Reading selected file…')) : null,
      dialogMode === 'office' ? h(React.Fragment, null,
        h('small', null, pptText('按文档章节拆页，或把表格中的数据做成图表。', 'Turn document sections into slides or spreadsheet data into charts.')),
        renderFileBox({
          suffix: 'office-file', accept: '.xlsx,.csv,.tsv,.docx,.pdf,.html,.htm', file: form.officeFile,
          label: 'XLSX · CSV · TSV · DOCX · PDF · HTML  (≤24 MiB)',
          onPick: f => pickFile(f, { key: 'officeFile', re: /\.(xlsx|csv|tsv|docx|pdf|html|htm)$/i, bad: pptText('请选择 24 MiB 以内的 .html、.xlsx、.csv、.tsv、.docx 或 .pdf 文件。', 'Choose an .html, .xlsx, .csv, .tsv, .docx, or .pdf file up to 24 MiB.'), err: pptText('无法读取文档，请重试。', 'Could not read the document.') }),
          onClear: () => patch('officeFile', null), clearLabel: pptText('移除文件', 'Clear'),
        }),
        h('div', null,
          h('label', { htmlFor: fieldId + '-office-mins' }, pptText('目标演讲时长（分钟，可选）', 'Target duration (min, optional)')),
          h(W.Input, { id: fieldId + '-office-mins', type: 'number', min: 1, max: 240, value: form.targetMinutes, disabled, placeholder: '10', onChange: e => patch('targetMinutes', e.target.value) })),
        picker)
      : dialogMode === 'import' ? h(React.Fragment, null,
        h('small', null, pptText('提取文字、表格、图表、图片和备注，生成可编辑的新项目与讲义。', 'Extract text, tables, charts, images and notes into a new project with a handout.')),
        renderFileBox({
          suffix: 'import-file', accept: pptxAccept, file: form.importFile,
          label: 'PowerPoint · PPTX  (≤24 MiB)',
          onPick: f => pickFile(f, { key: 'importFile', re: /\.pptx$/i, bad: pptText('请选择 24 MiB 以内的 .pptx 文件。', 'Choose a .pptx file up to 24 MiB.'), err: pptText('无法读取 PPTX 文件，请重试。', 'Could not read the PPTX file.') }),
          onClear: () => patch('importFile', null), clearLabel: pptText('移除文件', 'Clear'),
        }),
        h('div', null,
          h('label', { htmlFor: fieldId + '-import-mode' }, pptText('配色方式', 'Colors')),
          h('select', { id: fieldId + '-import-mode', value: form.preserveSourceTheme ? 'preserve' : 'modernize', disabled, onChange: e => patch('preserveSourceTheme', e.target.value === 'preserve') },
            h('option', { value: 'modernize' }, pptText('使用新主题', 'Use a new theme')),
            h('option', { value: 'preserve' }, pptText('保留原稿配色', 'Keep original colors')))),
        !form.preserveSourceTheme ? picker : null)
      : h(React.Fragment, null,
        h('label', { htmlFor: fieldId + '-title' }, pptText('演示文稿标题', 'Presentation title')),
        h(W.Input, { id: fieldId + '-title', value: form.title, disabled, maxLength: 200, placeholder: pptText('例如：季度业务复盘', 'e.g. Q4 Engineering Review & Roadmap'), onChange: e => patch('title', e.target.value) }),
        h('div', { className: 'ppt-create-head-row' },
          h('label', { htmlFor: fieldId + '-content' }, pptText('大纲或材料（选填）', 'Outline or notes (optional)')),
          !form.content.trim() ? h('button', { type: 'button', className: 'ppt-text-button', disabled, onClick: fillSampleOutline }, pptText('＋ 填入示例', '+ Sample')) : null),
        h('textarea', {
          id: fieldId + '-content', rows: 4, disabled, maxLength: 200000, value: form.content,
          placeholder: pptText('粘贴已有材料，或直接写要点…\n\n## 本季进展\n- 关键成果和数据', 'Paste your notes here…\n\n## Progress\n- Results and metrics'),
          onChange: e => patch('content', e.target.value),
        }),
        h('small', null, pptText('支持 Markdown，用 ## 开始新的一页。', 'Use ## to start a new slide in Markdown.')),
        picker,
        h('details', null,
          h('summary', null, pptText('行业蓝图与范本', 'Blueprint and exemplar'), h('small', null, form.template || form.exemplar || pptText('自动选择', 'Automatic'))),
          h('div', { className: 'ppt-create-grid' },
            h('div', null,
              h('label', { htmlFor: fieldId + '-exemplar' }, pptText('参考范本', 'Gold Exemplar Contract (20 curated + absorbed)')),
              h('select', { id: fieldId + '-exemplar', value: form.exemplar, disabled, onChange: e => patch('exemplar', e.target.value) },
                h('option', { value: '' }, pptText('按内容自动排版', 'Use the outline')),
                h('option', { value: 'auto' }, pptText('自动匹配范本', 'Match an exemplar')),
                meta.exemplars.map(ex => h('option', { key: ex.id, value: ex.id }, (languageOf() === 'en' ? (ex.enName || ex.name) : ex.name) + (ex.source === 'workspace' ? pptText(' · 已吸收', ' · Absorbed') : ex.source === 'github-curated' ? pptText(' · 开源蒸馏', ' · OSS') : '') + ' (' + (ex.slideCount || 0) + pptText('页)', 'p)')))),
              form.exemplar ? h(W.Checkbox, { checked: form.alignOrder, disabled, onChange: next => patch('alignOrder', next), label: pptText('按范本调整页面顺序', 'Follow the original slide order') }) : null),
            h('div', null,
              h('label', { htmlFor: fieldId + '-tpl' }, pptText('行业蓝图', 'Scenario blueprint')),
              h('select', { id: fieldId + '-tpl', value: form.template, disabled, onChange: e => patch('template', e.target.value) },
                h('option', { value: '' }, pptText('使用自己的大纲', 'Use my outline')),
                meta.templates.map(tp => h('option', { key: tp.id, value: tp.id }, tp.name + ' (' + tp.id + ')')))))),
        h('details', null,
          h('summary', null, pptText('使用参考 PPTX', 'Use reference PPTX'), h('small', null, form.refFile?.name || pptText('配色和版式', 'Colors and layout'))),
          renderFileBox({
            suffix: 'ref', accept: pptxAccept, file: form.refFile,
            label: pptText('参考 PPTX · 提取配色和版式（≤24 MiB）', 'PPTX for colors and layouts (≤24 MiB)'),
            onPick: f => pickFile(f, { key: 'refFile', re: /\.pptx$/i, bad: pptText('请选择 24 MiB 以内的 .pptx 参考文件。', 'Choose a reference .pptx file up to 24 MiB.'), err: pptText('无法读取参考 PPTX，请重试。', 'Could not read the reference PPTX.') }),
            onClear: () => patch('refFile', null), clearLabel: pptText('移除参考文件', 'Clear'),
            extra: h(React.Fragment, null,
              h(W.Checkbox, { checked: form.cloneStructure, disabled, onChange: next => patch('cloneStructure', next), label: pptText('沿用参考文件的版式顺序', 'Follow the original layout sequence') }),
              h(W.Checkbox, { checked: form.useTemplateMaster, disabled, onChange: next => patch('useTemplateMaster', next), label: pptText('保留并套用公司原模板母版', 'Apply Corporate Template Master') }),
              form.useTemplateMaster ? h('select', { 'aria-label': pptText('企业模板母版模式', 'Template master mode'), value: form.templateMasterMode, disabled, onChange: e => patch('templateMasterMode', e.target.value) },
                h('option', { value: 'native-master' }, pptText('原生母版，可在 PowerPoint 中编辑', 'Native master (editable in PowerPoint)')),
                h('option', { value: 'overlay' }, pptText('作为背景使用', 'Use as background'))) : null),
          })),
        onCreateDemo ? h(W.Button, { variant: 'ghost', icon: 'slides', disabled, onClick: () => runSubmit(onCreateDemo) }, pptText('先体验完整示例', 'Try the full sample deck')) : null)));
}

function pptSlideAddOptions() {
  return [
    ['cards', 'Bento / 支柱卡片页', 'Bento / pillar cards'], ['kpi', '大数字指标 KPI 页', 'KPI metrics'],
    ['mockup', '设备原型 / 产品界面页', 'Device mockup showcase'], ['code', '语法高亮代码展示页', 'Syntax-highlighted code'],
    ['quadrant', '魔力象限 / 战略气泡图', 'Magic Quadrant matrix'], ['radar', '多维能力雷达图', 'Multi-series radar chart'],
    ['dumbbell', '哑铃 / 前后跃迁对比图', 'Dumbbell slope chart'], ['heatmap', '矩阵热力图', 'Matrix heatmap'],
    ['map', '全球 / 中国点阵地图', 'World / China vector map'], ['isometric', '2.5D 等轴测立体架构/柱碑', '2.5D Isometric stack / pillars'],
    ['issue-tree', 'MECE 逻辑议题树', 'MECE issue tree'], ['treemap', '比例矩形树图 (Treemap)', 'Proportional treemap'],
    ['gauge', 'OKR 达标仪 / 子弹图', 'OKR bullet gauge'], ['pricing', '商业报价 / 方案矩阵', 'Pricing tiers matrix'],
    ['comparison', '双栏 / 痛点对比页', 'Two-column comparison'], ['process', '流程 / 时间轴页', 'Process / timeline'],
    ['chevron', '价值链五边形箭头页', 'Value-chain chevrons'], ['value-chain', '波特价值链', 'Porter value chain'],
    ['marimekko', '不等宽市场图', 'Marimekko market map'], ['sankey', '桑基流向图', 'Sankey flow diagram'],
    ['swot', 'SWOT 十字矩阵', 'SWOT matrix'], ['matrix', '2×2 四象限矩阵页', '2×2 Matrix'],
    ['gantt', '甘特图路线图页', 'Gantt roadmap'], ['architecture', '分层系统架构图页', 'Architecture diagram'],
    ['harvey', '哈维球竞品矩阵页', 'Harvey-ball matrix'], ['tam', 'TAM/SAM/SOM 同心圆页', 'TAM/SAM/SOM concentric'],
    ['org', '组织架构 / 团队图谱页', 'Org chart / team'], ['mermaid', 'Mermaid 流程图 / 时序图', 'Mermaid flowchart / sequence'],
    ['table', '咨询表 / 学术三线表', 'Table / 3-line booktabs'], ['callout', '核心结论与行动清单', 'Key takeaways & callout'],
    ['bullets', '精炼要点列表页', 'Concise bullets'], ['statement', '单句核心观点页', 'Statement breather'],
    ['section', '章节过渡页', 'Section divider'], ['agenda', '汇报目录页', 'Agenda'],
    ['closing', '结束与行动号召页', 'Closing & CTA'],
  ].map(([id, zh, en]) => [id, pptText(zh, en)]);
}

function slideIssueDot(issues, row, index) {
  const slideIssues = issues.filter(item => item.slide === index + 1 || (item.slideId && item.slideId === row.id));
  const severity = slideIssues.some(item => item.severity === 'error') ? 'error' : slideIssues.length ? 'warning' : '';
  return severity ? h('span', {
    className: 'ppt-page-dot', 'data-severity': severity,
    title: slideIssues.map(it => languageOf() === 'en' ? (it.messageEn || it.message) : it.message).join(' · '),
    'aria-label': severity === 'error' ? pptText('有待修复错误', 'Has error') : pptText('有排版提醒', 'Has warning'),
  }) : null;
}

function slideDragProps(index, canDrag, blocked, dragIdx, setDragIdx, overIdx, setOverIdx, onReorderSlide) {
  return {
    draggable: canDrag,
    'data-dragging': dragIdx === index ? 'true' : undefined,
    'data-drag-over': overIdx === index && dragIdx >= 0 && dragIdx !== index ? 'true' : undefined,
    onDragStart: e => {
      if (!canDrag) { e.preventDefault(); return; }
      setDragIdx(index);
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(index)); } catch {}
    },
    onDragOver: e => {
      if (!canDrag || dragIdx < 0) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'move'; } catch {}
      if (overIdx !== index) setOverIdx(index);
    },
    onDragLeave: () => { if (overIdx === index) setOverIdx(-1); },
    onDrop: e => {
      e.preventDefault();
      const from = dragIdx; setDragIdx(-1); setOverIdx(-1);
      if (from >= 0 && from !== index && !blocked) onReorderSlide?.(from, index);
    },
    onDragEnd: () => { setDragIdx(-1); setOverIdx(-1); },
  };
}

function PptLightbox({ project, selected, busy, imagePending, dirty, dataDirty, onOpenSlide, onMoveSlide, onReorderSlide, onDuplicateSlide, canDeleteSlide, onDeleteSlide, onAppend, onSaveDirty, onReturnStudio }) {
  const lightboxId = React.useId();
  const [archetype, setArchetype] = React.useState('cards'), [dragIdx, setDragIdx] = React.useState(-1), [overIdx, setOverIdx] = React.useState(-1);
  const blocked = busy || dirty || imagePending || dataDirty || project.slides.length >= 120;
  const issues = project.quality?.issues || [], newOptions = pptSlideAddOptions();

  function renderFilmPreview(row) {
    const items = Array.isArray(row.items) ? row.items : Array.isArray(row.cards) ? row.cards : [];
    const bullets = Array.isArray(row.bullets) ? row.bullets : [];
    const imgData = row.image?.assetId && project.assets?.[row.image.assetId]?.data;
    const tm = project.brand?.templateMaster?.enabled === true ? project.brand.templateMaster : null;
    const roleKey = ['cover', 'section', 'closing'].includes(row.layout) ? row.layout : 'content';
    const roleSpec = tm?.roles?.[roleKey] || tm?.roles?.content || null;
    const roleBgData = roleSpec?.bgAssetId && project.assets?.[roleSpec.bgAssetId]?.data;
    const roleGradCss = (!roleBgData && roleSpec?.bgGradient?.stops?.length >= 2)
      ? `linear-gradient(${Math.round((Number(roleSpec.bgGradient.angle) || 0) + 90)}deg, ${roleSpec.bgGradient.stops.map(st => `${st.color} ${Math.round((Number(st.pos) > 1 ? Number(st.pos) : Number(st.pos) * 100))}%`).join(', ')})`
      : '';
    const tokens = !roleSpec && !project.brand && project.themes?.find(th => th.id === project.theme)?.tokens;
    const filmStyle = roleSpec ? {
      backgroundColor: roleSpec.bgColor || undefined,
      color: roleSpec.dark ? '#F8FAFC' : '#0F172A',
      '--w-text': roleSpec.dark ? '#F8FAFC' : '#0F172A',
      '--w-muted': roleSpec.dark ? '#CBD5E1' : '#475569',
      '--w-accent': roleSpec.dark ? '#93C5FD' : '#1D4ED8',
      '--w-border': roleSpec.dark ? 'rgba(248,250,252,0.22)' : 'rgba(15,23,42,0.14)',
      '--w-bg': roleSpec.dark ? 'rgba(15,23,42,0.55)' : 'rgba(255,255,255,0.78)',
      ...(roleBgData ? { backgroundImage: `url(${roleBgData})`, backgroundSize: 'cover', backgroundPosition: 'center' } : (roleGradCss ? { backgroundImage: roleGradCss } : {})),
    } : tokens ? {
      background: tokens.canvas, color: tokens.inkPrimary, '--w-text': tokens.inkPrimary, '--w-muted': tokens.inkSecondary,
      '--w-border': tokens.hairline, '--w-bg': tokens.surface1, '--w-accent': tokens.accentText,
    } : undefined;
    const mermaidPreview = row.mermaid ? (String(row.mermaid).split('\n').map(l => l.trim()).find(l => l && !/^(flowchart|graph|sequenceDiagram|stateDiagram|classDiagram|erDiagram|gantt|mindmap)\b/i.test(l)) || String(row.mermaid).split('\n')[0] || 'mermaid') : '';
    if (row.layout === 'cover' && !row.variant && !row.coverPattern && !row.image && !row.chrome && !row.background && !project.taste && tokens && Object.hasOwn(PPT_PRINTS, project.theme)) {
      return h(PptSwatch, { id: project.theme, title: row.title });
    }
    return h('div', { className: 'ppt-film-inner', 'data-layout': row.layout || 'bullets', 'data-themed': tokens ? 'true' : undefined, 'data-variant': tokens && items.length === 3 ? row.variant : undefined, 'data-has-master': roleSpec ? 'true' : undefined, style: filmStyle },
      h('div', { className: 'ppt-film-head' },
        row.kicker && row.kicker !== row.title ? h('span', { className: 'ppt-film-kicker' }, row.kicker) : null,
        h('div', { className: 'ppt-film-title', 'data-dsh-serif': '' }, row.title || t('未命名页')),
        row.subtitle ? h('p', { className: 'ppt-film-sub' }, row.subtitle) : null),
      h('div', { className: 'ppt-film-body' },
        imgData ? h('div', { className: 'ppt-film-media' }, h('img', { src: imgData, alt: row.image?.alt || row.title || '' })) : null,
        items.length > 0 ? h('div', { className: 'ppt-film-grid' }, items.slice(0, 4).map((item, idx) => h('div', { key: idx, className: 'ppt-film-chip' }, item.value !== undefined && item.value !== '' ? h('strong', null, String(item.value) + (item.unit || '')) : null, h('span', null, item.title || item.tag || item.text || ''))))
        : bullets.length > 0 ? h('ul', { className: 'ppt-film-bullets' }, bullets.slice(0, 3).map((b, idx) => h('li', { key: idx }, String(b).replace(/\*\*/g, ''))))
        : Array.isArray(row.rows) && row.rows.length > 0 ? h('div', { className: 'ppt-film-table' }, row.rows.slice(0, 3).map((r, rIdx) => h('div', { key: rIdx, className: 'ppt-film-table-row' }, (Array.isArray(r) ? r : []).slice(0, 3).map((cell, cIdx) => h('span', { key: cIdx }, String(cell ?? ''))))))
        : row.text ? h('p', { className: 'ppt-film-text' }, row.text)
        : (row.formula || row.code || mermaidPreview) ? h('code', { className: 'ppt-film-formula' }, row.formula || (row.code ? String(row.code).split('\n')[0] || '' : mermaidPreview)) : null),
      row.takeaway ? h('div', { className: 'ppt-film-takeaway' }, row.takeaway) : null);
  }

  return h('section', { className: 'ppt-lightbox-table', 'data-ppt-lightbox': 'true', 'data-tour': 'ppt-lightbox', 'aria-label': pptText('实体胶片灯箱总览', 'Physical Slide Lightbox') },
    dirty ? h('div', { className: 'ppt-lightbox-dirty-bar', role: 'status' },
      h('span', null, pptText('有未保存的单页修改。保存后可调整页面顺序、复制、新增或删除页面。', 'Save your slide edits to reorder, duplicate, add, or delete slides.')),
      h('div', { className: 'w-toolbar' },
        onSaveDirty ? h(W.Button, { size: 'sm', variant: 'primary', icon: 'check', disabled: busy || imagePending || dataDirty, onClick: onSaveDirty }, pptText('立即保存', 'Save now')) : null,
        onReturnStudio ? h(W.Button, { size: 'sm', variant: 'ghost', disabled: busy, onClick: onReturnStudio }, pptText('返回单页精修', 'Return to Slide Studio')) : null)) : null,
    h('div', { className: 'ppt-lightbox-grid' },
      project.slides.map((row, index) => {
        const active = row.id === selected, canDrag = !blocked && Boolean(onReorderSlide) && project.slides.length > 1;
        return h('article', { key: row.id, className: 'ppt-lightbox-slide', 'data-dsh-card': '', 'data-active': active ? 'true' : 'false', ...slideDragProps(index, canDrag, blocked, dragIdx, setDragIdx, overIdx, setOverIdx, onReorderSlide) },
          h('div', { className: 'ppt-lightbox-mount-top' },
            h('span', { className: 'ppt-lightbox-stamp' }, 'SLIDE ' + String(index + 1).padStart(2, '0')),
            h('span', { className: 'w-tag ppt-lightbox-layout' }, typeof pptLayoutLabel === 'function' ? pptLayoutLabel(row.layout) : (row.layout || 'bullets')),
            slideIssueDot(issues, row, index)),
          h('button', { type: 'button', className: 'ppt-lightbox-film', 'data-lightbox-slide': row.id, disabled: busy || imagePending, 'aria-label': pptText('精修第 ' + (index + 1) + ' 页：', 'Edit slide ' + (index + 1) + ': ') + (row.title || t('未命名页')), onClick: () => onOpenSlide(row) }, renderFilmPreview(row)),
          h('div', { className: 'ppt-lightbox-mount-bottom', 'data-window-drag-exclude': '' },
            h('div', { className: 'ppt-lightbox-move-group' },
              h('button', { type: 'button', className: 'ppt-lightbox-mini-btn', disabled: blocked || index === 0, title: pptText('左移一页', 'Move slide left'), 'aria-label': pptText('左移第 ' + (index + 1) + ' 页', 'Move slide ' + (index + 1) + ' left'), onClick: () => onMoveSlide(index, -1) }, '←'),
              h('button', { type: 'button', className: 'ppt-lightbox-mini-btn', disabled: blocked || index === project.slides.length - 1, title: pptText('右移一页', 'Move slide right'), 'aria-label': pptText('右移第 ' + (index + 1) + ' 页', 'Move slide ' + (index + 1) + ' right'), onClick: () => onMoveSlide(index, 1) }, '→'),
              h('button', { type: 'button', className: 'ppt-lightbox-mini-btn', disabled: blocked, title: t('复制本页'), 'aria-label': t('复制本页') + ' ' + (index + 1), onClick: () => onDuplicateSlide(row.id) }, pptText('复制', 'Dup')),
              h('button', { type: 'button', className: 'ppt-lightbox-mini-btn', 'aria-label': pptText('删除第 ' + (index + 1) + ' 页', 'Delete slide ' + (index + 1)), title: project.slides.length === 1 ? pptText('至少保留一页', 'Keep at least one slide') : t('删除本页'), disabled: !canDeleteSlide, onClick: () => onDeleteSlide(row.id) }, h(W.Icon, { name: 'trash', size: 14 }))),
            h('button', { type: 'button', className: 'ppt-lightbox-focus-btn', disabled: busy || imagePending, onClick: () => onOpenSlide(row) }, pptText('精修 →', 'Edit →'))));
      }),
      onAppend ? h('div', { className: 'ppt-lightbox-add-card', 'data-dsh-card': '' },
        h('div', { className: 'ppt-lightbox-mount-top' }, h('span', { className: 'ppt-lightbox-stamp' }, 'NEW SLIDE'), h('span', { className: 'w-tag' }, '+16:9')),
        h('div', { className: 'ppt-lightbox-add-body' },
          h('label', { htmlFor: lightboxId + '-archetype' }, pptText('选择新增胶片版式', 'New transparency archetype')),
          h('select', { id: lightboxId + '-archetype', value: archetype, disabled: blocked, onChange: e => setArchetype(e.target.value) }, newOptions.map(([id, label]) => h('option', { key: id, value: id }, label))),
          h(W.Button, { variant: 'primary', icon: 'plus', disabled: blocked, onClick: () => onAppend(archetype) }, pptText('插入空白胶片', 'Insert slide')))) : null));
}

function PptPages({ project, selected, busy, imagePending, onChoose, onMoveSlide, onReorderSlide, onDuplicate, onAppend, dirty, dataDirty }) {
  const railId = React.useId();
  const [newOpen, setNewOpen] = React.useState(false), [archetype, setArchetype] = React.useState('cards');
  const [dragIdx, setDragIdx] = React.useState(-1), [overIdx, setOverIdx] = React.useState(-1);
  const blocked = busy || dirty || imagePending || dataDirty || project.slides.length >= 120;
  const issues = project.quality?.issues || [], newOptions = pptSlideAddOptions();
  return h('aside', { className: 'ppt-page-rail', 'aria-label': pptText('幻灯片目录', 'Slide outline') },
    h('h3', { 'data-dsh-serif': '' }, pptText('幻灯片', 'Slides')),
    h('div', { className: 'ppt-page-buttons' }, project.slides.map((row, index) => {
      const active = row.id === selected, canDrag = !blocked && Boolean(onReorderSlide) && project.slides.length > 1;
      return h('div', {
        key: row.id, className: 'ppt-slide-row dsh-row', 'data-dsh-row': '', 'data-active': active ? 'true' : 'false', 'data-selected': active ? 'true' : 'false',
        title: canDrag ? pptText('拖拽可调整页面顺序', 'Drag to reorder slides') : undefined,
        ...slideDragProps(index, canDrag, blocked, dragIdx, setDragIdx, overIdx, setOverIdx, onReorderSlide),
      },
        h('button', { type: 'button', className: 'ppt-slide-card', 'data-dsh-card': '', 'aria-current': active ? 'true' : undefined, disabled: busy || imagePending, onClick: () => onChoose(row) },
          h('span', { className: 'dsh-pixel-cursor', 'aria-hidden': 'true' }, '▶'),
          h('span', { className: 'ppt-page-number' }, String(index + 1).padStart(2, '0')),
          h('span', { className: 'ppt-page-body' },
            h('span', { className: 'ppt-page-title-line' },
              h('span', { className: 'ppt-page-label', 'data-dsh-serif': '' }, row.title || t('未命名页')),
              slideIssueDot(issues, row, index)),
            h('span', { className: 'w-tag ppt-page-layout-tag' }, typeof pptLayoutLabel === 'function' ? pptLayoutLabel(row.layout) : (row.layout || 'bullets')))),
        onMoveSlide ? h('div', { className: 'dsh-row-actions ppt-slide-actions', 'data-window-drag-exclude': '' },
          h(W.IconButton, { icon: 'up', label: t('上移'), disabled: blocked || index === 0, onClick: () => onMoveSlide(index, -1) }),
          h(W.IconButton, { icon: 'down', label: t('下移'), disabled: blocked || index === project.slides.length - 1, onClick: () => onMoveSlide(index, 1) })) : null);
    })),
    h('div', { className: 'ppt-rail-actions' },
      newOpen && onAppend ? h('div', { className: 'ppt-add-slide-box', 'data-dsh-card': '' },
        h('label', { htmlFor: railId + '-archetype' }, pptText('选择新增页面版式', 'Choose new slide archetype')),
        h('select', { id: railId + '-archetype', value: archetype, disabled: blocked, onChange: e => setArchetype(e.target.value) }, newOptions.map(([id, label]) => h('option', { key: id, value: id }, label))),
        h('div', { className: 'w-toolbar' },
          h(W.Button, { variant: 'primary', icon: 'plus', disabled: blocked, onClick: () => { setNewOpen(false); onAppend(archetype); } }, pptText('确认新增', 'Add slide')),
          h(W.Button, { variant: 'ghost', icon: 'close', disabled: busy, onClick: () => setNewOpen(false) }, pptText('收起', 'Cancel'))))
      : onAppend ? h(W.Button, { icon: 'plus', className: 'ppt-add-slide', disabled: blocked, onClick: () => setNewOpen(true) }, pptText('新建页面', 'New slide')) : null,
      h(W.Button, { icon: 'copy', className: 'ppt-duplicate', disabled: blocked, onClick: onDuplicate }, t('复制本页'))));
}

const PPT_WORKBENCH_CSS = `
.ppt-workbench.pptw{--fg:var(--w-text);--fg-muted:var(--w-muted);--bg:var(--w-canvas);--bg-surface:var(--w-bg);--border:var(--w-border);max-width:none;margin:0}
.ppt-workbench .ppt-loading-skeleton{display:flex;flex-direction:column;gap:12px;max-width:900px;padding:18px 0}.ppt-workbench .ppt-header-meta{font-variant-numeric:tabular-nums;font-weight:600}.ppt-workbench .ppt-editor{--ppt-rail-width:204px;--ppt-inspector:360px;display:flex;align-items:stretch;flex:1 1 auto;min-height:480px;min-width:0}.ppt-workbench .ppt-editor[hidden]{display:none!important}
.ppt-workbench .ppt-page-rail{flex:none;width:var(--ppt-rail-width,204px);padding:14px 10px 14px 0;min-width:0;display:flex;flex-direction:column;gap:12px}.ppt-workbench .ppt-page-rail h3{margin:0;font-size:14px;color:var(--w-muted);font-weight:600}.ppt-workbench .ppt-page-buttons{display:flex;flex-direction:column;gap:6px;max-height:calc(100dvh - 280px);overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;min-width:0;padding:2px}
.ppt-workbench .ppt-slide-row{display:flex;align-items:stretch;gap:4px;border-block-end:0;border-inline-start:0;padding:0;min-width:0;position:relative}.ppt-workbench .ppt-slide-row[draggable=true]{cursor:grab}.ppt-workbench .ppt-slide-row[data-dragging=true]{opacity:.45}.ppt-workbench .ppt-slide-row[data-drag-over=true]{box-shadow:0 -2px 0 0 var(--w-accent);border-radius:var(--dsw-radius-sm,8px)}
.ppt-workbench .ppt-slide-card{flex:1 1 auto;width:100%;border:var(--dsh-control-border-width,1px) solid transparent;border-inline-start:3px solid transparent;border-radius:var(--dsw-radius-sm,8px);padding:9px 10px;display:flex;align-items:flex-start;gap:8px;background:var(--dsw-alias-settings-card-fill,var(--w-canvas));min-width:0;font-size:13px;line-height:1.4;text-align:start;overflow-wrap:break-word;word-break:normal;cursor:pointer}.ppt-workbench .ppt-slide-card:hover:not(:disabled){background:var(--dsh-surface-spotlight,var(--w-bg));border-color:var(--w-border)}.ppt-workbench .ppt-slide-card[aria-current=true]{border-color:var(--w-border);border-inline-start-color:var(--w-accent);background:var(--w-selected);color:var(--w-text);font-weight:550}
.ppt-workbench .ppt-slide-actions{position:absolute;inset-inline-end:4px;bottom:4px;top:auto;z-index:2;padding:2px;gap:2px;border-radius:var(--dsw-radius-xs,6px);background:var(--dsw-alias-bg-overlay,var(--w-canvas));border:var(--dsh-control-border-width,1px) solid var(--w-border);box-shadow:0 2px 6px rgba(15,23,42,0.1);opacity:0;pointer-events:none;transition:opacity 120ms ease}.ppt-workbench .ppt-slide-row:hover .ppt-slide-actions,.ppt-workbench .ppt-slide-row:focus-within .ppt-slide-actions{opacity:1;pointer-events:auto}.ppt-workbench .ppt-slide-actions .w-icon-button{width:22px;min-width:22px;min-height:22px;padding:0}
.ppt-workbench .ppt-page-number{font-variant-numeric:tabular-nums;color:var(--w-muted);font-size:11.5px;font-weight:600;flex-shrink:0;padding-top:1px}.ppt-workbench .ppt-slide-card[aria-current=true] .ppt-page-number{color:var(--w-accent)}.ppt-workbench .ppt-page-body{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}.ppt-workbench .ppt-page-title-line{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}.ppt-workbench .ppt-page-layout-tag{align-self:flex-start;font-size:11px;padding:0 6px}.ppt-workbench .ppt-page-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0;background:var(--dsw-alias-state-warn-primary)}.ppt-workbench .ppt-page-dot[data-severity=error]{background:var(--dsw-alias-state-error-primary)}
.ppt-workbench .ppt-rail-actions{margin-top:auto;display:flex;flex-direction:column;gap:8px}.ppt-workbench .ppt-rail-actions .w-button{width:100%;justify-content:flex-start;font-size:13px}.ppt-workbench .ppt-add-slide-box{border:var(--dsh-control-border-width,1px) solid var(--w-border);border-radius:var(--dsw-radius-sm,8px);padding:10px;background:var(--dsw-alias-settings-card-fill,var(--w-canvas));display:flex;flex-direction:column;gap:8px}.ppt-workbench .ppt-add-slide-box label{font-size:12px;color:var(--w-muted);margin:0;display:grid;gap:6px}.ppt-workbench .ppt-duplicate{font-size:13px}
.ppt-workbench .ppt-canvas-region{flex:1 1 auto;display:flex;flex-direction:column;gap:14px;padding:16px 18px;margin:8px 0;border-radius:var(--dsw-radius-md,10px);background:var(--w-bg);min-width:0}.ppt-workbench .ppt-preview-tools{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.ppt-workbench .ppt-preview-tools .w-button{font-size:12.5px;min-height:30px;padding:5px 10px}.ppt-workbench .ppt-preview-tools [aria-pressed=true]{background:var(--w-selected);border-color:var(--w-accent);color:var(--w-accent);font-weight:600}.ppt-workbench .ppt-preview-tools .w-icon-button{margin-inline-start:auto}
.ppt-workbench .preview{width:100%;aspect-ratio:16/9;border:var(--dsh-control-border-width,1px) solid var(--w-border);border-radius:var(--dsw-radius-md,10px);background:var(--w-soft,#f0f4fa);box-shadow:var(--dsw-elevation-panel,0 6px 20px rgba(15,23,42,0.06));overflow:clip;min-height:0;margin:0;position:relative;display:flex;align-items:center;justify-content:center}.ppt-workbench .preview>.ppt-fullscreen-exit{display:none}.ppt-workbench .preview:fullscreen>.ppt-fullscreen-exit{display:inline-flex;position:absolute;inset:16px 16px auto auto;z-index:10;background:var(--w-primary);color:var(--w-on-primary);border:1px solid var(--w-border)}.ppt-workbench .preview:fullscreen{width:100dvw;height:100dvh;aspect-ratio:auto;border:0;border-radius:0;margin:0;background:var(--dsw-alias-bg-document-preview,#1f232b);box-shadow:none}.ppt-workbench .preview:fullscreen iframe{background:var(--dsw-alias-bg-document-preview,#1f232b)}.ppt-workbench .preview .render-page{width:100%;height:100%;object-fit:contain}
.ppt-workbench .ppt-split-preview,.ppt-workbench .ppt-canvas-visual-diff{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;min-width:0}.ppt-workbench .ppt-split-pane{display:flex;flex-direction:column;gap:6px;min-width:0}.ppt-workbench .ppt-split-pane figcaption{font-size:12px;font-weight:600;color:var(--w-muted)}.ppt-workbench .ppt-canvas-diff-card{border:var(--dsh-control-border-width,1px) solid var(--w-border);border-radius:var(--dsw-radius-md,10px);padding:14px;background:var(--dsw-alias-settings-card-fill,var(--w-canvas));display:flex;flex-direction:column;gap:10px}.ppt-workbench .ppt-canvas-diff-head{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.ppt-workbench .ppt-issue-list{display:flex;flex-direction:column;gap:6px;margin-top:8px}.ppt-workbench .ppt-issue-row{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:8px 10px;border:var(--dsh-control-border-width,1px) solid var(--w-border);border-radius:var(--dsw-radius-sm,8px);background:var(--w-bg)}.ppt-workbench .ppt-issue-row p{margin:0;font-size:12.5px;line-height:1.55}.ppt-workbench .ppt-issue-jump{flex-shrink:0;font-size:12px;min-height:28px;padding:3px 9px}.ppt-workbench .ppt-preview-help{font-size:12px;color:var(--w-muted);line-height:1.65}.ppt-workbench .ppt-preview-help+details{background:var(--dsw-alias-settings-card-fill,var(--w-canvas));border:var(--dsh-control-border-width,1px) solid var(--w-border);border-radius:var(--dsw-radius-sm,8px);padding:12px 14px}.ppt-workbench .ppt-preview-help+details summary{font-size:12.5px}
.ppt-workbench .ppt-inspector{flex:none;width:var(--ppt-inspector,360px);padding:14px 0 14px 12px;min-width:0;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}.ppt-workbench .ppt-inspector-panel[hidden]{display:none!important}.ppt-workbench .ppt-inspector .card{border:var(--dsh-control-border-width,1px) solid var(--w-border);border-radius:var(--dsw-radius-md,10px);padding:16px;margin:0 0 16px;background:var(--dsw-alias-settings-card-fill,var(--w-canvas));box-shadow:var(--dsh-card-shadow,none)}.ppt-workbench .ppt-inspector h3{font-size:15.5px;margin:0 0 14px}.ppt-workbench .ppt-inspector .card>div>label,.ppt-workbench .ppt-inspector .card>label{font-size:12.5px;margin:14px 0 5px;color:var(--w-muted)}.ppt-workbench .ppt-inspector input,.ppt-workbench .ppt-inspector textarea,.ppt-workbench .ppt-inspector select{font-size:13.5px}.ppt-workbench .ppt-inspector textarea{min-height:72px}.ppt-workbench .ppt-inspector .tools{gap:8px;margin-top:16px}.ppt-workbench .ppt-inspector .tools button{font-size:12.5px;min-height:32px;padding:6px 10px}
.ppt-workbench .ppt-inspector .coaching-grid,.ppt-workbench .ppt-inspector .before-after,.ppt-workbench .ppt-inspector .data-before-after,.ppt-workbench .ppt-inspector .data-workbench .data-controls{grid-template-columns:1fr}.ppt-workbench .ppt-inspector .coaching{margin-top:0}.ppt-workbench .ppt-inspector .coaching p,.ppt-workbench .ppt-inspector .data-workbench p{font-size:13px;line-height:1.65}.ppt-workbench .ppt-inspector .coaching blockquote{margin:10px 0;padding-inline-start:12px}.ppt-workbench .ppt-inspector .muted{font-size:12px;color:var(--w-muted)}.ppt-workbench .ppt-structure{border-top:var(--dsh-control-border-width,0.5px) solid var(--w-border);padding-top:14px;margin-top:14px}.ppt-workbench .ppt-structure .w-button{font-size:12.5px}
.ppt-workbench.pptw button.primary,:is(.ppt-workbench,.ppt-dialog) button.primary{background:var(--w-primary);color:var(--w-on-primary);border-color:var(--w-primary)}.ppt-workbench .ppt-library{max-width:1000px;padding:12px 0 24px}.ppt-workbench .ppt-library .w-row-button{padding:14px 16px;border:0;border-radius:0;background:transparent}.ppt-workbench dialog:modal,.ppt-dialog:modal{overscroll-behavior:contain}.ppt-workbench dialog::backdrop,.ppt-dialog::backdrop{overflow:hidden;overscroll-behavior:contain}
:is(.ppt-workbench,.ppt-dialog) .ppt-create-wizard{display:flex;flex-direction:column;gap:10px}:is(.ppt-workbench,.ppt-dialog) .ppt-create-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:10px}:is(.ppt-workbench,.ppt-dialog) .ppt-create-head-row{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}:is(.ppt-workbench,.ppt-dialog) .ppt-create-refbox{border:1px dashed var(--w-border);border-radius:var(--dsw-radius-sm,8px);padding:10px 12px;background:var(--w-soft);display:flex;flex-direction:column;gap:8px}:is(.ppt-workbench,.ppt-dialog) .ppt-create-refmeta{display:flex;align-items:center;gap:8px;flex-wrap:wrap}@media(max-width:680px){:is(.ppt-workbench,.ppt-dialog) .ppt-create-grid{grid-template-columns:1fr}}
:is(.ppt-workbench,.ppt-dialog) .notice{border:var(--dsh-control-border-width,1px) solid var(--w-border);border-radius:var(--dsw-radius-sm,8px);background:var(--w-bg);color:var(--w-text)}:is(.ppt-workbench,.ppt-dialog) .notice.error{color:var(--dsw-alias-state-error-primary,#ad3636);background:var(--dsw-alias-interactive-bg-hover-danger,var(--w-bg))}.ppt-workbench .ppt-data-warning{display:flex;gap:10px;align-items:center;flex-wrap:wrap}:is(.ppt-workbench,.ppt-dialog) .ppt-downloads{display:flex;flex-direction:column;gap:12px}:is(.ppt-workbench,.ppt-dialog) .ppt-download-group{display:flex;flex-direction:column;gap:6px}:is(.ppt-workbench,.ppt-dialog) .ppt-download-group h4{margin:0;font-size:12px;font-weight:650;color:var(--w-muted)}:is(.ppt-workbench,.ppt-dialog) .ppt-downloads-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}:is(.ppt-workbench,.ppt-dialog) .ppt-downloads .tools{display:flex;flex-direction:column;align-items:stretch;gap:8px}:is(.ppt-workbench,.ppt-dialog) .ppt-downloads .w-button,:is(.ppt-workbench,.ppt-dialog) .ppt-downloads button{font-size:13px;min-height:34px;justify-content:flex-start;width:100%;white-space:normal;text-align:start;line-height:1.3}.w-dialog-modal.ppt-download-dialog,.dsh-fallback-modal-dialog.ppt-download-dialog,.ppt-dialog.w-dialog.ppt-download-dialog{width:min(760px,calc(100dvw - 32px));max-width:min(760px,calc(100dvw - 32px))}@media(max-width:560px){:is(.ppt-workbench,.ppt-dialog) .ppt-downloads-grid{grid-template-columns:1fr}}
.ppt-workbench .ppt-pace-summary{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;list-style:none}.ppt-workbench .ppt-pace-summary::-webkit-details-marker{display:none}.ppt-workbench .ppt-lightbox-dirty-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 12px;margin-bottom:12px;border-radius:var(--dsw-radius-sm,8px);border:1px solid color-mix(in oklab,var(--dsw-alias-state-warn-primary,#b45309) 35%,var(--w-border));background:color-mix(in oklab,var(--dsw-alias-state-warn-primary,#b45309) 10%,var(--w-canvas));color:var(--w-text);font-size:12.5px}
.ppt-workbench .ppt-image-section{border-block:var(--dsh-control-border-width,0.5px) solid var(--w-border);margin:16px 0;padding:14px 0}.ppt-workbench .ppt-image-section>summary{font-size:13.5px}.ppt-workbench .ppt-image-section input,.ppt-workbench .ppt-image-section select{width:100%;margin-bottom:12px}.ppt-workbench .ppt-image-section input[type=file]{font-size:12px}.ppt-workbench :focus-visible{outline:2px solid var(--w-accent);outline-offset:2px}.ppt-workbench .w-dialog,.ppt-dialog.w-dialog{max-width:680px}.ppt-workbench .ppt-inspector .image-preview{max-height:180px;object-fit:contain;background:var(--w-soft)}
@container dsh-workbench (max-width:1100px){.ppt-workbench .ppt-editor{flex-wrap:wrap}.ppt-workbench .ppt-page-rail{width:var(--ppt-rail-width,180px)}.ppt-workbench .ppt-canvas-region{flex:1 1 320px}.ppt-workbench .ppt-split-resizer-right{display:none}.ppt-workbench .ppt-inspector{width:100%;border-top:var(--dsh-control-border-width,0.5px) solid var(--w-border);padding:16px 0}.ppt-workbench .ppt-inspector .coaching-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ppt-workbench .ppt-page-buttons{max-height:400px}.ppt-workbench .ppt-split-preview,.ppt-workbench .ppt-canvas-visual-diff{grid-template-columns:1fr}}
@container dsh-workbench (max-width:760px){.ppt-workbench .ppt-editor{flex-direction:column;min-height:0}.ppt-workbench .ppt-split-resizer{display:none}.ppt-workbench .ppt-page-rail{width:100%;border-bottom:var(--dsh-control-border-width,0.5px) solid var(--w-border);padding:12px 0}.ppt-workbench .ppt-page-buttons{display:flex;flex-direction:row;max-height:150px;overflow:auto;gap:8px}.ppt-workbench .ppt-slide-row{min-width:165px;max-width:220px;flex-shrink:0}.ppt-workbench .ppt-rail-actions{flex-direction:row;flex-wrap:wrap}.ppt-workbench .ppt-rail-actions .w-button{width:auto}.ppt-workbench .ppt-canvas-region{padding:14px 0;background:var(--w-canvas);margin:0}.ppt-workbench .preview{margin:0;min-height:0}.ppt-workbench .ppt-preview-tools .w-icon-button{margin-inline-start:0}.ppt-workbench .ppt-inspector .coaching-grid{grid-template-columns:1fr}.ppt-workbench .ppt-preview-tools .w-button{font-size:12px}.ppt-workbench .ppt-inspector{width:100%;padding:16px 0}}
.ppt-workbench .ppt-editor-modebar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:4px 0 10px;padding:6px 10px;border:var(--dsh-control-border-width,1px) solid var(--w-border);border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-settings-card-fill,var(--w-bg))}.ppt-workbench .ppt-editor-modemeta{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--w-muted)}.ppt-workbench .ppt-lightbox-badge{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;background:color-mix(in oklab,var(--w-accent) 14%,var(--w-canvas));border:1px solid color-mix(in oklab,var(--w-accent) 32%,transparent);color:var(--w-accent);font-family:var(--dsh-font-mono,ui-monospace,monospace);font-size:11px;font-weight:700;letter-spacing:0.04em}.ppt-workbench .ppt-mode-toggle{display:inline-flex;align-items:center;gap:3px;padding:3px;border-radius:var(--dsw-radius-md,10px);border:var(--dsh-control-border-width,1px) solid var(--w-border);background:var(--w-canvas)}.ppt-workbench .ppt-mode-btn{border:0!important;border-radius:var(--dsw-radius-sm,7px)!important;padding:4px 11px!important;font-size:12px!important;font-weight:650;background:transparent!important;color:var(--w-muted)!important}.ppt-workbench .ppt-mode-btn[aria-pressed=true]{background:var(--w-primary)!important;color:var(--w-on-primary)!important}
.ppt-workbench .ppt-lightbox-table{position:relative;padding:18px;border-radius:var(--dsw-radius-lg,14px);border:var(--dsh-control-border-width,1px) solid var(--w-border);background-color:var(--w-bg);background-image:radial-gradient(ellipse at 50% 35%,color-mix(in oklab,var(--w-accent) 9%,var(--w-canvas)) 0%,transparent 72%),linear-gradient(to right,color-mix(in oklab,var(--w-border) 42%,transparent) 1px,transparent 1px),linear-gradient(to bottom,color-mix(in oklab,var(--w-border) 42%,transparent) 1px,transparent 1px);background-size:100% 100%,24px 24px,24px 24px;box-shadow:inset 0 1px 0 rgba(255,255,255,0.22);min-width:0}.ppt-workbench .ppt-lightbox-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(238px,1fr));gap:16px;align-items:stretch;min-width:0}.ppt-workbench .ppt-lightbox-slide,.ppt-workbench .ppt-lightbox-add-card{display:flex;flex-direction:column;gap:8px;padding:10px;border-radius:var(--dsw-radius-md,12px);border:var(--dsh-control-border-width,1px) solid var(--w-border);background:var(--dsw-alias-settings-card-fill,var(--w-canvas));box-shadow:0 6px 18px rgba(15,23,42,0.08),inset 0 1px 0 rgba(255,255,255,0.3);min-width:0}
.ppt-workbench .ppt-lightbox-slide[draggable=true]{cursor:grab}.ppt-workbench .ppt-lightbox-slide[data-dragging=true]{opacity:.45}.ppt-workbench .ppt-lightbox-slide[data-drag-over=true]{box-shadow:0 0 0 2px var(--w-accent),0 10px 24px rgba(15,23,42,0.12)}.ppt-workbench .ppt-lightbox-slide[data-active=true]{border-color:var(--w-accent);box-shadow:0 0 0 2px color-mix(in oklab,var(--w-accent) 28%,transparent),0 10px 24px rgba(15,23,42,0.12)}.ppt-workbench .ppt-lightbox-mount-top{display:flex;align-items:center;gap:6px;min-width:0}.ppt-workbench .ppt-lightbox-stamp{font-family:var(--dsh-font-mono,ui-monospace,monospace);font-variant-numeric:tabular-nums;font-size:10.5px;font-weight:700;letter-spacing:0.05em;color:var(--w-muted);flex:none}.ppt-workbench .ppt-lightbox-slide[data-active=true] .ppt-lightbox-stamp{color:var(--w-accent)}.ppt-workbench .ppt-lightbox-layout{font-size:10.5px!important;padding:0 6px!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:130px}.ppt-workbench .ppt-lightbox-mount-top .ppt-page-dot{margin-inline-start:auto}
.ppt-workbench .ppt-lightbox-film{width:100%;aspect-ratio:16/9;padding:0!important;border:1px solid color-mix(in oklab,var(--w-border) 85%,var(--w-accent))!important;border-radius:var(--dsw-radius-sm,8px)!important;background:linear-gradient(160deg,var(--w-canvas) 0%,color-mix(in oklab,var(--w-accent) 5%,var(--w-bg)) 100%)!important;box-shadow:inset 0 0 18px color-mix(in oklab,var(--w-accent) 7%,transparent);overflow:hidden;cursor:pointer;display:block!important;text-align:start!important}.ppt-workbench .ppt-lightbox-film:hover:not(:disabled){border-color:var(--w-accent)!important;box-shadow:inset 0 0 22px color-mix(in oklab,var(--w-accent) 13%,transparent),0 4px 12px rgba(15,23,42,0.1)}
.ppt-workbench .ppt-film-inner{height:100%;display:flex;flex-direction:column;gap:4px;padding:7px 9px;min-width:0;overflow:hidden}.ppt-workbench .ppt-film-head{flex:none;display:flex;flex-direction:column;gap:2px;min-width:0}.ppt-workbench .ppt-film-kicker{font-family:var(--dsh-font-mono,ui-monospace,monospace);font-size:9px;font-weight:700;text-transform:uppercase;color:var(--w-accent);letter-spacing:0.06em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ppt-workbench .ppt-film-title{font-size:12px;font-weight:700;line-height:1.25;color:var(--w-text);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.ppt-workbench .ppt-film-sub{margin:0;font-size:10px;color:var(--w-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ppt-workbench .ppt-film-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;justify-content:flex-start;gap:3px;overflow:hidden}
.ppt-workbench .ppt-film-media{height:44px;border-radius:4px;overflow:hidden;background:var(--w-soft);display:flex;justify-content:center}.ppt-workbench .ppt-film-media img{height:100%;width:100%;object-fit:cover}.ppt-workbench .ppt-film-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px}.ppt-workbench .ppt-film-chip{padding:2px 5px;border-radius:4px;background:color-mix(in oklab,var(--w-bg) 85%,var(--w-accent) 5%);border:0.5px solid var(--w-border);font-size:9.5px;line-height:1.25;display:flex;flex-direction:row;align-items:baseline;gap:4px;min-width:0;overflow:hidden}.ppt-workbench .ppt-film-chip strong{flex:none;font-size:10.5px;color:var(--w-accent)}.ppt-workbench .ppt-film-chip span,.ppt-workbench .ppt-film-bullets li,.ppt-workbench .ppt-film-table-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.ppt-workbench .ppt-film-bullets{margin:0;padding-inline-start:13px;font-size:9.5px;line-height:1.35;color:var(--w-muted)}.ppt-workbench .ppt-film-table{display:grid;gap:2px;font-size:9px;color:var(--w-muted)}.ppt-workbench .ppt-film-table-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;border-bottom:0.5px solid var(--w-border);padding-bottom:1px}.ppt-workbench .ppt-film-text{margin:0;font-size:10px;line-height:1.35;color:var(--w-muted);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.ppt-workbench .ppt-film-formula{font-size:9.5px;padding:3px 6px;border-radius:4px;background:var(--w-bg);border:0.5px solid var(--w-border);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ppt-workbench .ppt-film-takeaway{flex:none;margin-top:auto;font-size:9px;font-weight:600;line-height:1.35;color:var(--w-text);padding:2px 5px;border-radius:4px;background:color-mix(in oklab,var(--w-accent) 10%,var(--w-bg));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ppt-workbench .ppt-lightbox-mount-bottom{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px}.ppt-workbench .ppt-lightbox-move-group{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px}.ppt-workbench .ppt-lightbox-mini-btn{display:inline-flex;align-items:center;justify-content:center;padding:2px 7px!important;font-size:11px!important;min-height:24px;border-radius:6px!important}.ppt-workbench .ppt-lightbox-focus-btn{padding:2px 9px!important;font-size:11px!important;font-weight:650;min-height:24px;border-radius:6px!important;background:var(--w-selected)!important;border-color:var(--w-accent)!important;color:var(--w-accent)!important}.ppt-workbench .ppt-lightbox-add-card{border-style:dashed;background:color-mix(in oklab,var(--w-canvas) 82%,transparent)}.ppt-workbench .ppt-lightbox-add-body{flex:1;display:flex;flex-direction:column;justify-content:center;gap:8px;padding:6px 2px}.ppt-workbench .ppt-lightbox-add-body label{margin:0;font-size:11.5px;color:var(--w-muted)}
@media(prefers-reduced-motion:no-preference){.ppt-workbench .ppt-lightbox-slide,.ppt-workbench .ppt-lightbox-film{transition:transform 160ms var(--dsh-ease-out,ease-out),box-shadow 160ms var(--dsh-ease-out,ease-out),border-color 160ms ease}.ppt-workbench .ppt-lightbox-slide:hover{transform:translateY(-2px)}}
.ppt-workbench.ppt-in-project>.dsh-header{gap:6px;padding-inline:10px}.ppt-workbench.ppt-in-project>.dsh-header .dsh-header-leading{gap:6px}.ppt-workbench.ppt-in-project>.dsh-header .dsh-header-title{max-width:118px;overflow:hidden;text-overflow:ellipsis}.ppt-workbench.ppt-in-project>.dsh-header .w-tabs>button{padding:4px 7px;gap:4px;font-size:12px;flex:none}.ppt-workbench.ppt-in-project>.dsh-header .w-header-actions{gap:4px}.ppt-workbench.ppt-in-project>.dsh-header .w-header-actions .w-button:not(.w-icon-button){padding:4px 8px;font-size:12px;gap:4px}
@container dsh-workbench (max-width:1260px){.ppt-workbench.ppt-in-project>.dsh-header{flex-wrap:wrap;height:auto;min-height:48px;padding-block:6px;row-gap:6px;overflow:visible}.ppt-workbench.ppt-in-project>.dsh-header>.dsh-header-leading{flex:0 1 auto;max-width:100%;overflow:visible;flex-wrap:wrap;gap:6px 8px}.ppt-workbench.ppt-in-project>.dsh-header .dsh-header-tabs{flex:0 1 auto;overflow:visible}.ppt-workbench.ppt-in-project>.dsh-header .w-tabs{flex-wrap:wrap;overflow:visible}.ppt-workbench.ppt-in-project>.dsh-header>.w-header-actions{margin-inline-start:auto;flex-wrap:wrap;gap:4px}}
@container dsh-workbench (max-width:1260px){
  .ppt-workbench.ppt-in-project>.dsh-header>.w-header-actions{max-width:100%;min-width:0}
}
@container dsh-workbench (max-width:760px){
  /* The medium layout wraps rows. A wrapped column would put the preview and
     inspector to the right of the rail when the host fixes the page height. */
  .ppt-workbench .ppt-editor{flex:none;flex-wrap:nowrap}
  .ppt-workbench .ppt-canvas-region{flex:none;width:100%}
  .ppt-workbench .ppt-page-rail{gap:6px;padding:6px 0}
  .ppt-workbench .ppt-inspector{overflow:visible}
  .ppt-workbench .ppt-inspector>*{min-width:0;max-width:100%}
  .ppt-workbench .ppt-editor-modemeta>span:not(.ppt-lightbox-badge){display:none}
  .ppt-workbench .ppt-editor-modebar{margin:0;padding:5px 7px}
  .ppt-workbench.ppt-in-project>.dsh-header .dsh-header-brand{max-width:100%}
  .ppt-workbench.ppt-in-project>.dsh-header .dsh-header-title{min-width:0}
  .ppt-workbench.ppt-in-project>.dsh-header>.w-header-actions{margin-inline-start:0}
}
.ppt-workbench .ppt-project-actions{display:contents}
@container dsh-workbench (max-width:560px){
  .ppt-workbench.ppt-in-project[data-main=true]>.dsh-header{padding-inline-start:max(12px,calc(10px + var(--dsh-frame-leading-clearance,0px) - var(--dsh-frame-top-clearance,0px)))}
  .ppt-workbench.ppt-in-project>.dsh-header>.w-header-actions{width:100%}
  .ppt-workbench .ppt-project-actions{display:flex;flex-wrap:wrap;align-items:center;width:100%;gap:4px}
  .ppt-workbench .ppt-project-actions .w-button:not(.w-icon-button){flex:1 1 auto}
  .ppt-workbench .ppt-lightbox-grid{grid-template-columns:minmax(0,1fr)}
  .ppt-workbench.ppt-in-project>.dsh-header .w-tabs>button{padding:5px 4px}
  .ppt-workbench.ppt-in-project>.dsh-header .w-tabs>button svg,
  .ppt-workbench .ppt-project-actions .w-button:not(.w-icon-button)>svg,
  .ppt-workbench .ppt-project-actions .w-button:not(.w-icon-button)>span:has(>svg){display:none}
  .ppt-workbench.ppt-in-project>.dsh-header .w-header-actions .w-button:not(.w-icon-button){padding:5px 7px}
  .ppt-workbench .ppt-mode-btn{padding-inline:7px!important}
  .ppt-workbench .ppt-preview-tools .w-button{padding:4px 6px}
}
`;
