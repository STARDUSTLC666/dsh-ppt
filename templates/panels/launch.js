// The bundle contains small, static drawings built from the actual theme catalog.
// Rendering a thumbnail never launches the engine or requests an external image.
function PptSwatch({ id, title = 'Q4' }) {
  const print = Object.hasOwn(PPT_PRINTS, id) ? PPT_PRINTS[id] : null;
  if (!print) return h('span', { className: 'ppt-print ppt-print-auto', 'aria-hidden': 'true' }, h(W.Icon, { name: 'sparkles', size: 22 }));
  return h('span', { className: print.centered ? 'ppt-print ppt-print-center' : 'ppt-print', style: { backgroundColor: print.paper, color: print.ink }, 'aria-hidden': 'true' },
    print.svg ? h('img', { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(print.svg), alt: '', loading: 'lazy' }) : null,
    h('span', { className: 'ppt-print-title' }, title));
}

function PptThemePicker({ themes, value, change, disabled }) {
  const [expanded, setExpanded] = React.useState(false);
  const picks = ['swiss', 'soft'];
  if (value !== 'auto' && !picks.includes(value)) picks[1] = value;
  const visible = expanded ? themes : picks.map(id => themes.find(t => t.id === id)).filter(Boolean);
  const options = [{ id: 'auto', name: pptText('自动匹配', 'Automatic') }, ...visible];
  return h('div', { className: 'ppt-picker' },
    h('div', { className: 'ppt-create-head-row' }, h('strong', null, pptText('视觉主题', 'Theme')),
      themes.length > 2 ? h('button', { type: 'button', className: 'ppt-text-button', 'aria-expanded': expanded, onClick: () => setExpanded(!expanded) },
        expanded ? pptText('收起', 'Show less') : pptText('全部 ' + themes.length + ' 套', 'All ' + themes.length + ' themes'),
        h(W.Icon, { name: expanded ? 'up' : 'right', size: 14 })) : null),
    h('div', { className: 'ppt-picks', role: 'group', 'aria-label': pptText('视觉主题', 'Theme') }, options.map(t =>
      h('button', { key: t.id, className: 'ppt-pick', type: 'button', disabled, title: t.bestFor || t.name,
        'data-ppt-theme': t.id, 'aria-pressed': value === t.id, onClick: () => change(t.id) },
        h(PptSwatch, { id: t.id }), h('span', null, t.name || t.id),
        value === t.id ? h('span', { className: 'ppt-pick-check' }, h(W.Icon, { name: 'check', size: 12 })) : null))));
}

function PptStart({ busy, open, demo, copy }) {
  return h('section', { className: 'ppt-start', 'data-tour': 'ppt-library' },
    h('div', { className: 'ppt-start-art', 'aria-hidden': 'true' }, ['soft', 'swiss', 'editorial-forest'].map(id => h(PptSwatch, { key: id, id }))),
    h(W.Empty, { icon: 'slides', title: pptText('从大纲开始，或导入已有资料', 'Start with an outline or import a file') },
      pptText('用 Markdown 写要点，生成可编辑的 PPTX 和离线 HTML。', 'Turn Markdown notes into editable PowerPoint slides and offline HTML.')),
    h('div', { className: 'ppt-start-actions' },
      h(W.Button, { variant: 'primary', icon: 'plus', 'data-tour': 'ppt-start', disabled: busy, onClick: () => open('create') }, pptText('新建演示文稿', 'New presentation')),
      h(W.Button, { icon: 'file', disabled: busy, onClick: () => open('office') }, pptText('导入 Excel / Word / PDF / HTML', 'Import Excel / Word / PDF / HTML')),
      h(W.Button, { icon: 'upload', disabled: busy, onClick: () => open('import') }, pptText('导入 PPTX 翻新', 'Modernize a PPTX'))),
    h('div', { className: 'ppt-start-links' },
      h(W.Button, { size: 'sm', variant: 'ghost', icon: 'sparkles', disabled: busy, onClick: demo }, pptText('一键体验旗舰示例', 'Try the sample deck')),
      h(W.Button, { size: 'sm', variant: 'ghost', icon: 'copy', onClick: copy }, pptText('复制对话指令', 'Copy chat prompt'))));
}

const PPT_LAUNCH_CSS = `
.pptw .ppt-print{display:block;position:relative;container-type:inline-size;aspect-ratio:16/9;width:100%;border-radius:var(--dsw-radius-sm,8px);overflow:hidden;box-shadow:inset 0 0 0 1px var(--w-border)}
.pptw .ppt-print img{position:absolute;inset:0;width:100%;height:100%;object-fit:fill}
.pptw .ppt-print-title{position:absolute;top:50%;transform:translateY(-50%);left:7%;max-width:52%;text-wrap:balance;font-size:14cqw;font-weight:700;line-height:1.24;overflow-wrap:anywhere;text-align:left}
.pptw .ppt-print-center .ppt-print-title{top:44%;left:10%;width:80%;max-width:none;text-align:center}
.pptw .ppt-print-center .ppt-print-title::after{display:none}
.pptw .ppt-print-title::after{content:'';display:block;width:22cqw;height:1.3cqw;background:currentColor;opacity:.45;margin-top:3cqw}
.pptw .ppt-lightbox-film>.ppt-print{border-radius:0;height:100%}.pptw .ppt-lightbox-film .ppt-print-title{font-size:5.4cqw;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}
.pptw .ppt-lightbox-film .ppt-print-title::after{display:none}
.pptw .ppt-film-inner[data-themed]{container-type:inline-size;padding:6% 6% 5%;gap:9%}
.pptw .ppt-film-inner[data-themed] .ppt-film-body{justify-content:center}
.pptw .ppt-film-inner[data-themed] .ppt-film-grid{gap:4%;align-items:stretch}
.pptw .ppt-film-inner[data-themed] .ppt-film-chip{font-size:4.2cqw;padding:2.6% 3%;text-align:left;line-height:1.3}
.pptw .ppt-film-inner[data-themed] .ppt-film-chip strong{display:block;font-size:6.3cqw;line-height:1.4}
.pptw .ppt-film-inner[data-themed] .ppt-film-bullets{text-align:left;font-size:4.5cqw;line-height:1.75}
.pptw .ppt-film-inner[data-themed] .ppt-film-title{font-size:5.5cqw}
.pptw .ppt-film-inner[data-layout=kpi][data-variant] .ppt-film-chip{flex-direction:column;align-items:stretch;justify-content:center;gap:0}
.pptw .ppt-film-inner[data-layout=kpi][data-variant] .ppt-film-chip strong{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.pptw .ppt-film-inner[data-variant=spotlight] .ppt-film-chip:first-child{grid-row:1/span 2;padding:7%}
.pptw .ppt-film-inner[data-variant=spotlight] .ppt-film-chip:first-child strong{font-size:7.6cqw}
.pptw .ppt-film-inner[data-variant=spotlight] .ppt-film-chip:not(:first-child){flex-direction:row;align-items:center;justify-content:space-between;gap:3%;border:0;border-top:1px solid var(--w-border);background:none;border-radius:0}
.pptw .ppt-film-inner[data-variant=spotlight] .ppt-film-chip:not(:first-child) strong{order:1;font-size:5.7cqw;max-width:55%}
.pptw .ppt-film-inner[data-variant=frameless] .ppt-film-grid{grid-template-columns:repeat(3,minmax(0,1fr))}
.pptw .ppt-film-inner[data-variant=frameless] .ppt-film-chip{padding:9% 0;border:0;border-top:2px solid var(--w-accent);background:none;border-radius:0}
.pptw .ppt-film-inner[data-variant=recap]{display:grid;grid-template-columns:32% minmax(0,1fr);align-items:center;gap:6%}
.pptw .ppt-film-inner[data-variant=recap] .ppt-film-sub{font-size:4cqw}
.pptw .ppt-film-inner[data-variant=recap] .ppt-film-grid{grid-template-columns:minmax(0,1fr);gap:1.8cqw}
.pptw .ppt-film-inner[data-variant=recap] .ppt-film-chip{border:0;border-top:1px solid var(--w-border);border-radius:0;background:none;padding:1% 0}
.pptw .ppt-start{margin:clamp(26px,9dvh,110px) auto 0;max-width:760px;text-align:center;padding:0 12px 32px;overflow-wrap:anywhere}
.pptw .ppt-start .w-empty{padding:24px 0;max-width:none;min-height:0;gap:8px}.pptw .ppt-start .w-empty-icon{display:none}
.pptw .ppt-start .w-empty h2{margin:0;font-size:clamp(20px,2vw,27px);font-weight:650;line-height:1.35}
.pptw .ppt-start .w-muted{text-align:center;text-wrap:balance;color:var(--w-muted);margin:0;line-height:1.6}
.pptw .ppt-start-art,.pptw .ppt-start-actions,.pptw .ppt-start-links{display:flex;justify-content:center;gap:10px;flex-wrap:wrap}
.pptw .ppt-start-art{max-width:390px;margin:auto;gap:0;padding:16px 0;flex-wrap:nowrap}
.pptw .ppt-start-art .ppt-print{flex:0 0 43%;box-shadow:0 8px 26px #10192b1f,0 0 0 1px var(--w-border)}
.pptw .ppt-start-art .ppt-print:first-child{transform:translate(20%,6%) rotate(-9deg)}
.pptw .ppt-start-art .ppt-print:last-child{transform:translate(-20%,6%) rotate(9deg)}
.pptw .ppt-start-art .ppt-print:nth-child(2){z-index:1}
.pptw .ppt-start-links{margin-top:16px;color:var(--w-muted)}
@container dsh-workbench (max-width:600px){.pptw .ppt-start-actions{display:grid}.pptw .ppt-start-art{max-width:260px}.pptw .ppt-start-links{gap:4px}}
.ppt-create.w-dialog-modal,.ppt-create.w-dialog{width:min(580px,calc(100dvw - 24px));max-width:calc(100dvw - 24px);max-height:calc(100dvh - 32px);box-sizing:border-box}
.ppt-create.w-dialog{max-width:100%;min-height:0;overflow:hidden}
.ppt-create .w-dialog-body{min-height:0;overflow:auto;overscroll-behavior:contain;padding:16px 20px}
.ppt-create .w-dialog-footer,.ppt-create .w-dialog-header{flex:none;padding:14px 20px}
.ppt-create .w-dialog-footer{display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.ppt-create .w-dialog-footer>*:not(.ppt-submit-row){max-height:15dvh;overflow:auto;overflow-wrap:anywhere}
.ppt-create .ppt-submit-row{display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px}
.ppt-create .ppt-submit-row button{min-height:38px;white-space:normal}
.ppt-create .ppt-create-wizard{gap:9px;color:var(--w-text);font-size:14px;line-height:1.5}
.ppt-create .ppt-create-wizard>*{flex-shrink:0;max-width:100%;min-width:0;box-sizing:border-box}
.ppt-create .ppt-create-wizard label:not(.w-checkbox),.ppt-create .ppt-create-head-row strong{font-size:14px;font-weight:600;margin:0}
.ppt-create .ppt-create-wizard input,.ppt-create .ppt-create-wizard textarea,.ppt-create .ppt-create-wizard select{font:inherit;min-width:0;max-width:100%;box-sizing:border-box}
.ppt-create .ppt-create-wizard small{color:var(--w-muted);font-size:12px}
.ppt-create .ppt-create-wizard input::placeholder,.ppt-create .ppt-create-wizard textarea::placeholder{color:var(--w-muted);opacity:.9}
.ppt-create .ppt-create-wizard textarea{line-height:1.55;min-height:94px;padding:10px 12px}
.ppt-create .ppt-entry-modes,.ppt-create .ppt-picks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.ppt-create .ppt-entry-modes{padding:4px;gap:3px;background:var(--w-soft);border-radius:var(--dsw-radius-md,11px);margin-bottom:8px}
.ppt-create .ppt-entry-modes button,.ppt-create .ppt-text-button,.ppt-create .ppt-pick{border:0;background:transparent;font:inherit;font-size:13px;color:var(--w-muted);padding:0;cursor:pointer;border-radius:var(--dsw-radius-sm,7px);min-width:0}
.ppt-create .ppt-entry-modes button,.ppt-create .ppt-text-button{display:flex;align-items:center;justify-content:center;gap:4px;min-height:32px}
.ppt-create .ppt-entry-modes button[aria-pressed=true]{color:var(--w-text);font-weight:600;background:var(--w-canvas);box-shadow:0 1px 4px #10192b1c}
.ppt-create .ppt-entry-modes button:hover,.ppt-create .ppt-pick:hover{color:var(--w-text)}
.ppt-create .ppt-text-button,.ppt-create .ppt-pick[aria-pressed=true]{color:var(--w-accent)}
.ppt-create .ppt-text-button:hover{text-decoration:underline}
.ppt-create .ppt-picker{margin:6px 0}.ppt-create .ppt-picks{margin-top:5px;gap:12px}
.ppt-create .ppt-pick{position:relative;text-align:center;overflow-wrap:anywhere;display:flex;flex-direction:column;align-items:center;gap:6px;line-height:1.35}
.ppt-create .ppt-pick[aria-pressed=true]{font-weight:600}
.ppt-create .ppt-pick[aria-pressed=true] .ppt-print{outline:2px solid currentColor;outline-offset:1px;outline-color:var(--w-accent)}
.ppt-create .ppt-print-auto{display:grid;place-items:center;color:var(--w-accent);background:color-mix(in srgb,currentColor 6%,var(--w-canvas))}
.ppt-create .ppt-pick-check{position:absolute;top:5px;right:5px;display:grid;place-items:center;width:16px;height:16px;border-radius:50%;background:var(--w-primary);color:var(--w-on-primary);box-shadow:0 0 0 1px var(--w-canvas)}
.ppt-create .ppt-create-wizard details{border-top:1px solid var(--w-border);padding-top:6px}
.ppt-create .ppt-create-wizard summary{cursor:pointer;line-height:32px;font-weight:500}
.ppt-create .ppt-create-wizard summary small{float:right;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ppt-create .ppt-create-wizard .ppt-create-grid>*{min-width:0}
.ppt-create .ppt-create-refbox{overflow-wrap:anywhere}
.ppt-create .ppt-create-refbox:focus-within{outline:2px solid var(--w-accent);outline-offset:2px}
.ppt-create .ppt-create-refbox label.ppt-file-picker{position:relative;display:grid;justify-items:center;gap:5px;text-align:center;padding:8px 0;cursor:pointer}
.ppt-create .ppt-file-picker>svg{color:var(--w-accent)}
.ppt-create .ppt-file-picker input[type=file]{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
.ppt-create .ppt-create-head-row{min-height:32px}
.ppt-create .ppt-create-refmeta>select{min-width:0;max-width:100%}
@media(max-width:480px),(max-height:540px){.ppt-create .w-dialog-header,.ppt-create .w-dialog-footer{padding:10px 14px}.ppt-create .w-dialog-body{padding:12px 14px}.ppt-create .ppt-entry-modes button{font-size:12px}.ppt-create .ppt-create-head-row{gap:3px}.ppt-create .ppt-create-wizard textarea{height:106px}.ppt-create .ppt-picks{gap:9px}}
@media(max-width:360px){.ppt-create .ppt-entry-modes svg{display:none}.ppt-create .ppt-submit-row button{font-size:12px;padding-inline:6px}.ppt-create .ppt-create-head-row label:not(.w-checkbox){font-size:12px}}
`;
