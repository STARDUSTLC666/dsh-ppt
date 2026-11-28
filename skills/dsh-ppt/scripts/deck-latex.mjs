import { basename } from 'node:path/posix'
import { parentPort, workerData } from 'node:worker_threads'
import { groups, invalid, openLatexProject, required } from './latex-project.mjs'

const sectionNames = new Set(['part', 'chapter', 'section', 'subsection', 'subsubsection'])
const formatting = new Set(
  'textbf textit texttt textrm textsf textsc textnormal emph underline alert mbox protect emph frametitle framesubtitle'.split(
    ' ',
  ),
)
const ignored = new Set(
  'label centering small footnotesize scriptsize tiny normalsize large Large LARGE huge Huge noindent hfill vfill medskip bigskip smallskip newpage clearpage hline toprule midrule bottomrule addlinespace phantomsection appendix raggedright raggedleft tableofcontents'.split(
    ' ',
  ),
)
const setup = new Set(
  'documentclass usepackage usetheme usecolortheme usefonttheme useinnertheme useoutertheme setbeamertemplate setbeamercolor setbeamerfont setlength setcounter newcommand renewcommand providecommand DeclareMathOperator newenvironment graphicspath title author date institute metadata hypersetup'.split(
    ' ',
  ),
)
const overlays = new Set(['pause', 'only', 'uncover', 'visible', 'invisible', 'onslide', 'alt', 'temporal'])
const containers = new Set(
  'figure figure* table table* center flushleft flushright itemize enumerate description block exampleblock alertblock columns column minipage quote quotation theorem proof example abstract document'.split(
    ' ',
  ),
)
const escaped = {
  '%': '%',
  '&': '&',
  _: '_',
  '#': '#',
  $: '$',
  '{': '{',
  '}': '}',
  ' ': ' ',
  ',': ' ',
  ';': ' ',
  '!': '',
  LaTeX: 'LaTeX',
  TeX: 'TeX',
  ldots: '…',
  dots: '…',
  textbackslash: '\\',
  textasciitilde: '~',
  textasciicircum: '^',
}
const rawName = n => (n.name || '').replace(/\*$/, '')
const compact = s => s.replace(/\s+/g, ' ').trim()
const short = (s, limit) => (s.length <= limit ? s : s.slice(0, limit - 1).trimEnd() + '…')

function interpret(project, lang) {
  const local = (zh, en) => (lang === 'en' ? en : zh)
  const { nodes, raw } = project
  const doc = nodes.find(n => n.kind === 'env' && n.name === 'document')
  const body = doc?.content || nodes
  const meta = new Map(),
    definitions = new Set()
  const pages = []
  let section = '',
    pageWarnings = null
  function warn(n, zh, en) {
    project.warn(n, zh, en)
    if (
      pageWarnings &&
      !pageWarnings.some(w => w.file === n.file && w.line === n.location?.start?.line && w.en === en)
    ) {
      pageWarnings.push({ file: n.file, line: n.location?.start?.line || 1, zh, en })
    }
  }
  function inline(n) {
    const name = rawName(n),
      args = groups(n)
    if (['text.string', 'verb', 'env.verbatim'].includes(n.kind)) return n.content
    if (n.kind === 'activeCharacter') return raw(n) === '~' ? ' ' : raw(n)
    if (n.kind === 'command.url') return n.url
    if (n.kind === 'command.href' || n.kind === 'arg.group' || n.kind === 'group') return text(n.content)
    if (n.kind === 'inlineMath' || n.kind === 'displayMath') return '$' + math(n) + '$'
    if (n.kind !== 'command') return ' '
    if (Object.hasOwn(escaped, name)) return escaped[name]
    if (formatting.has(name)) return text(args.at(-1)?.content)
    if (['texorpdfstring', 'foreignlanguage', 'textcolor'].includes(name))
      return text(args[name === 'texorpdfstring' ? 0 : 1]?.content)
    if (name === 'and') return ', '
    if (name === 'today') return ''
    if (name === 'item') return ' '
    if (/^(?:cite|parencite|textcite|autocite|ref|eqref|pageref)/.test(name)) {
      warn(n, '引用以原稿的键名显示', 'References are shown as source keys')
      return '[' + required(n, args.length - 1) + ']'
    }
    if (ignored.has(name) || setup.has(name) || ['vspace', 'hspace', 'column', 'cline', 'cmidrule'].includes(name))
      return ' '
    if (overlays.has(name)) {
      warn(n, '分步显示已合并为静态内容', 'Overlay steps are combined into static content')
      return args.map(a => text(a.content)).join(' ')
    }
    warn(n, '未展开命令 \\' + name, 'Unexpanded command \\' + name)
    return args.length ? args.map(a => text(a.content)).join(' ') : '\\' + name
  }
  function text(list) {
    return compact((list || []).map(inline).join(''))
  }
  function math(n) {
    const s = raw(n)
    for (const token of s.matchAll(/\\([A-Za-z]+)/g))
      if (definitions.has(token[1]))
        warn(n, '公式使用自定义命令 \\' + token[1], 'Formula uses a custom command \\' + token[1])
    if (n.kind.startsWith('env.math')) {
      const inner = s
        .replace(/^\\begin\{[^}]+\}/, '')
        .replace(/\\end\{[^}]+\}$/, '')
        .replace(/\\label\{[^}]*\}/g, '')
        .trim()
      return /^(align|gather|multline)/.test(n.name) ? '\\begin{aligned}' + inner + '\\end{aligned}' : inner
    }
    if (s.startsWith('$$') || s.startsWith('\\[') || s.startsWith('\\(')) return s.slice(2, -2).trim()
    return s.slice(1, -1).trim()
  }
  for (const n of [...nodes, ...(doc?.content || [])]) {
    if (['newcommand', 'providecommand', 'renewcommand', 'DeclareMathOperator'].includes(rawName(n)))
      definitions.add(required(n).replace(/^\\/, ''))
    if (['author', 'title', 'date', 'institute'].includes(n.name)) meta.set(n.name, text(groups(n)[0]?.content))
    if (['usetheme', 'usecolortheme', 'setbeamertemplate', 'setbeamercolor'].includes(n.name))
      project.warn(n, '使用 PPT 主题重新排版', 'Slides use the PPT theme in place of the Beamer theme')
  }
  const deckTitle = meta.get('title') || basename(project.main).replace(/\.tex$/i, '')
  const sectionTitle = n => text(groups(n)[0]?.content)
  const mode =
    nodes.some(n => n.name === 'documentclass' && required(n) === 'beamer') || body.some(n => n.name === 'frame')
      ? 'beamer'
      : 'paper'
  function table(n) {
    const rows = [],
      cells = []
    let cell = ''
    function finishRow() {
      cells.push(compact(cell))
      cell = ''
      if (cells.some(Boolean)) rows.push(cells.splice(0))
      else cells.length = 0
    }
    for (const part of n.content) {
      if (part.kind === 'linebreak' || part.name === 'tabularnewline') finishRow()
      else if (part.kind === 'alignmentTab') {
        cells.push(compact(cell))
        cell = ''
      } else cell += inline(part)
    }
    finishRow()
    return rows
  }
  function collect(list, frame) {
    const blocks = []
    let buffer = ''
    const flush = () => {
      const value = compact(buffer)
      if (value) blocks.push({ kind: 'text', value })
      buffer = ''
    }
    function walk(children) {
      for (let i = 0; i < children.length; i++) {
        const n = children[i],
          name = rawName(n),
          args = groups(n)
        if (n.kind === 'missingInput') {
          warn(n, '未能展开输入文件 ' + required(n), 'Could not expand input ' + required(n))
          continue
        }
        if (['parbreak', 'linebreak'].includes(n.kind) || name === 'par') {
          flush()
          continue
        }
        if (n.kind === 'command' && (overlays.has(name) || name === 'item')) {
          if (name === 'item') flush()
          const next = children[i + 1]
          const mark = next?.kind === 'text.string' && /^<[\d,+.:\w\s-]+>/.exec(next.content)
          if (mark) {
            buffer += next.content.slice(mark[0].length)
            i++
            warn(n, '分步显示已合并为静态内容', 'Overlay steps are combined into static content')
          }
          if (overlays.has(name)) buffer += inline(n)
          else {
            const label = n.args?.find(a => a.kind === 'arg.optional')
            if (label) buffer += text(label.content) + ' '
          }
          continue
        }
        if (
          n.kind === 'command' &&
          [
            'frametitle',
            'framesubtitle',
            'titlepage',
            'maketitle',
            'insertsectionhead',
            'insertsection',
            'note',
            'caption',
            'includegraphics',
          ].includes(name)
        ) {
          flush()
          if (name === 'frametitle') frame.title = sectionTitle(n)
          else if (name === 'framesubtitle') frame.subtitle = sectionTitle(n)
          else if (name === 'titlepage' || name === 'maketitle') {
            frame.cover = true
            frame.title = deckTitle
            frame.subtitle = [meta.get('author'), meta.get('institute'), meta.get('date')].filter(Boolean).join(' · ')
          } else if (name === 'insertsection' || name === 'insertsectionhead') buffer += section
          else if (name === 'note') blocks.push({ kind: 'note', value: sectionTitle(n) })
          else if (name === 'caption') blocks.push({ kind: 'caption', value: sectionTitle(n) })
          else {
            const ref = required(n),
              img = project.image(n, ref)
            if (img) blocks.push({ kind: 'image', image: img, value: ref })
            else {
              warn(n, '缺少可用的 PNG/JPEG 配图：' + ref, 'Missing supported PNG/JPEG image: ' + ref)
              blocks.push({ kind: 'note', value: ref })
            }
          }
          continue
        }
        if (n.kind === 'displayMath' || n.kind.startsWith('env.math')) {
          flush()
          blocks.push({ kind: 'formula', value: math(n) })
          continue
        }
        if (['env.verbatim', 'env.lstlisting', 'env.minted'].includes(n.kind)) {
          flush()
          blocks.push({ kind: 'code', value: typeof n.content === 'string' ? n.content : raw(n) })
          continue
        }
        if (n.kind === 'env') {
          flush()
          if (name === 'tabular' || name === 'tabularx') {
            const rows = table(n)
            if (rows.length) blocks.push({ kind: 'table', rows, value: rows.map(r => r.join(' | ')).join('\n') })
          } else if (['tikzpicture', 'axis', 'picture', 'pspicture'].includes(name)) {
            warn(
              n,
              '代码绘图 ' + name + ' 需要另附导出的图片',
              'Supply an exported image for ' + name + ' code graphics',
            )
            blocks.push({ kind: 'note', value: raw(n) })
          } else if (name === 'thebibliography') {
            warn(n, '参考文献环境保留为来源说明', 'Bibliography retained as source notes')
            blocks.push({ kind: 'note', value: text(n.content) })
          } else {
            if (name === 'columns') warn(n, '多栏布局按阅读顺序合并', 'Columns were flattened in reading order')
            if (!containers.has(name))
              warn(n, '环境 ' + name + ' 已按文字处理', 'Environment ' + name + ' was flattened to text')
            if (['block', 'exampleblock', 'alertblock'].includes(name) && args.length)
              blocks.push({ kind: 'text', value: sectionTitle(n) })
            walk(n.content)
            flush()
          }
          continue
        }
        if (n.kind === 'arg.group') {
          walk(n.content)
          continue
        }
        buffer += inline(n)
      }
    }
    walk(list)
    flush()
    return blocks
  }
  function summarize(value) {
    // Keep a complete source sentence when possible. Unabridged paragraphs stay in the notes.
    const match = value.match(/^.+?(?:[。！？]|[.!?](?=\s|$))/u)
    if (value.length <= 160) return value
    if (match && match[0].length <= 300) return match[0]
    return value.includes('$') ? value : short(value, 240)
  }
  function emit(page, blocks, warnings, origin) {
    if (pages.length >= 240)
      invalid('预览超过 240 页，请拆分源文件', 'The outline exceeds 240 slides; split the source')
    const texts = blocks.filter(b => b.kind === 'text'),
      formulas = blocks.filter(b => b.kind === 'formula')
    const pictures = blocks.filter(b => b.kind === 'image'),
      tables = blocks.filter(b => b.kind === 'table'),
      codes = blocks.filter(b => b.kind === 'code')
    const captions = blocks.filter(b => b.kind === 'caption').map(b => b.value)
    const parts = blocks.map(b => b.value).filter(Boolean)
    const result = {
      title: page.title || section || local('幻灯片', 'Slide') + ' ' + (pages.length + 1),
      layout: 'bullets',
      bullets: texts.map(b => (mode === 'paper' ? summarize(b.value) : b.value)),
      notes: parts.join('\n\n'),
    }
    if (page.subtitle) result.subtitle = page.subtitle
    if (page.cover) result.layout = 'cover'
    const addWarning = (zh, en) => {
      const w = { file: origin.file, line: origin.location?.start?.line || 1, zh, en }
      warnings.push(w)
      project.warn(origin, zh, en)
    }
    if (tables.length) {
      const rows = tables[0].rows
      if (rows.length <= 9 && rows.every(row => row.length <= 8 && row.every(c => [...c].length <= 60))) {
        result.layout = 'table'
        result.rows = rows
      } else {
        addWarning(
          '表格超出原生单页表格尺寸，完整数据保留在备注中',
          'The table exceeds single-slide limits; full data is in the notes',
        )
        result.bullets.push(...rows.slice(0, 4).map(row => short(row.join(' | '), 160)))
      }
      if (
        tables.length > 1 ||
        pictures.length ||
        codes.length ||
        (result.layout === 'table' && (texts.length || formulas.length))
      )
        addWarning('混排表格页的其他内容保存在备注中', 'Additional mixed table content is retained in the notes')
    } else if (pictures.length) {
      result.layout = 'image-right'
      const imgs = pictures
        .slice(0, 4)
        .map((b, i) => ({ src: b.image.src, alt: captions[i] || b.value, fit: 'contain' }))
      if (imgs.length === 1) result.image = imgs[0]
      else result.images = imgs
      if (pictures.length > 4 || codes.length)
        addWarning('未展示的素材在备注中列出', 'Additional material is listed in the notes')
    } else if (codes.length) {
      result.layout = 'code'
      result.code = codes[0].value
      if (codes.length > 1 || texts.length || formulas.length)
        addWarning('代码块以外的内容保存在备注中', 'Content beyond the main code block is preserved in the notes')
    }
    if (formulas.length) {
      if (formulas.length === 1 && !texts.length && result.layout === 'bullets') {
        result.layout = 'callout'
        result.variant = 'formula'
        result.formula = formulas[0].value
      } else if (result.layout !== 'table' && result.layout !== 'code')
        result.bullets.push(...formulas.map(b => '$' + b.value + '$'))
    }
    if (captions.length) {
      if (!result.subtitle) result.subtitle = captions.join(' · ')
      if (result.layout === 'bullets') result.bullets.push(...captions)
    }
    if (result.bullets.length > 7) {
      addWarning(
        '要点超过单页容量，前七项显示在页面，其余保留在备注中',
        'The first seven points appear on the slide; the rest remain in the notes',
      )
      result.bullets = result.bullets.slice(0, 7)
    }
    pages.push({
      id: 'p' + (pages.length + 1),
      slide: result,
      warnings: [...warnings],
      file: origin.file,
      line: origin.location?.start?.line || 1,
    })
  }
  if (mode === 'beamer') {
    for (let i = 0; i < body.length; i++) {
      const n = body[i]
      if (sectionNames.has(rawName(n))) section = sectionTitle(n)
      if (!((n.kind === 'env' || n.kind === 'command') && n.name === 'frame')) {
        if (n.kind === 'command' && ['maketitle', 'titlepage'].includes(n.name)) {
          const page = {},
            warnings = []
          pageWarnings = warnings
          const b = collect([n], page)
          emit(page, b, warnings, n)
        }
        continue
      }
      const args = groups(n)
      const frame = n.kind === 'env' ? { title: text(args[0]?.content), subtitle: text(args[1]?.content) } : {}
      const warnings = []
      pageWarnings = warnings
      let elements = n.kind === 'env' ? n.content : args.at(-1)?.content || []
      if (
        n.kind === 'command' &&
        !args.length &&
        body[i + 1]?.kind === 'text.string' &&
        /^<[^>]+>$/.test(body[i + 1].content)
      ) {
        warn(n, '分步显示已合并为静态内容', 'Overlay steps are combined into static content')
        i++
        if (body[i + 1]?.kind === 'text.string' && /^\[[^\]]*\]$/.test(body[i + 1].content)) i++
        if (body[i + 1]?.kind === 'arg.group') elements = body[++i].content
      }
      // Beamer accepts an overlay spec before the optional frame options and title.
      if (n.kind === 'env' && elements[0]?.kind === 'text.string' && /^<[\w\d,+.:\s-]+>$/.test(elements[0].content)) {
        warn(n, '分步显示已合并为静态内容', 'Overlay steps are combined into static content')
        elements = elements.slice(1)
        if (elements[0]?.kind === 'text.string' && /^\[[^\]]*\]$/.test(elements[0].content))
          elements = elements.slice(1)
        if (elements[0]?.kind === 'arg.group') {
          frame.title = text(elements[0].content)
          elements = elements.slice(1)
        }
        if (elements[0]?.kind === 'arg.group') {
          frame.subtitle = text(elements[0].content)
          elements = elements.slice(1)
        }
      }
      const blocks = collect(elements, frame)
      emit(frame, blocks, warnings, n)
    }
  } else {
    const start = doc || { file: project.main },
      sections = []
    let current = { heading: '', nodes: [], origin: start }
    function finish() {
      if (current.nodes.length) sections.push(current)
    }
    for (const n of body) {
      if (n.kind === 'command' && sectionNames.has(rawName(n))) {
        finish()
        current = { heading: sectionTitle(n), nodes: [], origin: n }
      } else if (n.kind === 'env' && n.name === 'abstract') {
        finish()
        sections.push({ heading: local('摘要', 'Abstract'), nodes: n.content, origin: n })
        current = { heading: current.heading, nodes: [], origin: n }
      } else if (!(n.kind === 'command' && (setup.has(n.name) || ['maketitle', 'titlepage'].includes(n.name))))
        current.nodes.push(n)
    }
    finish()
    emit(
      { title: deckTitle, cover: true, subtitle: [meta.get('author'), meta.get('date')].filter(Boolean).join(' · ') },
      [],
      [],
      start,
    )
    for (const s of sections) {
      const warnings = []
      pageWarnings = warnings
      const blocks = collect(s.nodes, {})
      let group = [],
        part = 0,
        points = 0
      const flush = () => {
        if (!group.length) return
        const title = (s.heading || deckTitle) + (part ? ' (' + (part + 1) + ')' : '')
        emit({ title }, group, [...warnings], s.origin)
        part++
        group = []
        points = 0
      }
      const media = b => ['formula', 'table', 'image', 'code'].includes(b.kind)
      const paginated = blocks.flatMap(block => {
        if (block.kind !== 'table' || block.rows.length <= 9) return [block]
        const pieces = []
        for (let i = 1; i < block.rows.length; i += 8) {
          const rows = [block.rows[0], ...block.rows.slice(i, i + 8)]
          pieces.push({ ...block, rows, value: rows.map(r => r.join(' | ')).join('\n') })
        }
        return pieces
      })
      for (const block of paginated) {
        if (
          (media(block) && group.some(b => b.kind !== 'caption')) ||
          (block.kind === 'text' && (points >= 5 || group.some(media)))
        )
          flush()
        group.push(block)
        if (block.kind === 'text') points++
      }
      flush()
    }
    if (pages.length === 1) invalid('没有找到可导入的正文', 'No importable document content was found')
  }
  if (!pages.length) invalid('没有找到 Beamer 的 frame 页面', 'No Beamer frames were found')
  return { pages, mode, deckTitle }
}

export function planLatexImport(request) {
  const project = openLatexProject(request.filePath, request.inlineSource)
  const { pages, mode, deckTitle } = interpret(project, request.lang)
  const key = project.key(),
    plan = request.plan || {}
  if (plan.key !== undefined && plan.key !== key)
    invalid('源文件已更改，请重新检查', 'Sources changed; inspect the files again')
  if (request.inspectOnly || (!plan.pages && (request.instructions || pages.length > request.maxSlides))) {
    const offset = plan.offset ?? 0,
      limit = plan.limit ?? 5
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= pages.length ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 10
    )
      invalid('检查范围无效：每次 1–10 页', 'Invalid inspection range: use 1–10 slides per call')
    return {
      kind: 'latex-inspection',
      ok: true,
      main: project.main,
      key,
      mode,
      title: deckTitle,
      total: pages.length,
      offset,
      nextOffset: offset + limit < pages.length ? offset + limit : null,
      warnings: project.diagnostics.slice(0, 12),
      warningCount: project.diagnostics.length,
      slides: pages
        .slice(offset, offset + limit)
        .map(({ id, slide, warnings, file, line }) => ({
          id,
          title: slide.title,
          layout: slide.layout,
          bullets: slide.bullets.map(b => short(b, 400)),
          ...(slide.subtitle ? { subtitle: slide.subtitle } : {}),
          ...(slide.formula ? { formula: short(slide.formula, 1200) } : {}),
          ...(slide.rows ? { rows: slide.rows } : {}),
          images: (slide.images || (slide.image ? [slide.image] : [])).map(i => i.alt),
          excerpt: short(slide.notes, 1000),
          excerptTruncated: slide.notes.length > 1000,
          warnings: warnings.slice(0, 5),
          file,
          line,
        })),
    }
  }
  if (plan.pages !== undefined && plan.key !== key)
    invalid('使用检查结果中的 key 来编排页面', 'Use the inspection key for a customized outline')
  const selection = plan.pages ?? pages.map(p => ({ id: p.id }))
  if (!Array.isArray(selection) || !selection.length || selection.length > Math.min(request.maxSlides ?? 120, 120))
    invalid('所选页数超出当前页数预算', 'The selected pages exceed the current slide budget')
  const lookup = new Map(pages.map(p => [p.id, p.slide]))
  let mediaBytes = 0
  const slides = selection.map(row => {
    if (!row || !lookup.has(row.id)) invalid('大纲页不存在', 'Unknown outline slide ID')
    const slide = { ...lookup.get(row.id) }
    if (row.also !== undefined) {
      if (!Array.isArray(row.also) || row.also.length > 120 || row.also.some(id => !lookup.has(id)))
        invalid('合并的来源页无效', 'Invalid additional source slides')
      slide.notes = [
        slide.notes,
        ...[...new Set(row.also)]
          .filter(id => id !== row.id)
          .map(id => lookup.get(id).title + '\n' + lookup.get(id).notes),
      ].join('\n\n')
    }
    if (row.title !== undefined) {
      if (typeof row.title !== 'string' || !row.title.trim() || row.title.length > 200)
        invalid('页标题需为 1–200 个字符', 'Slide titles must contain 1–200 characters')
      slide.title = row.title.trim()
    }
    if (row.bullets !== undefined) {
      if (
        !Array.isArray(row.bullets) ||
        row.bullets.length > 12 ||
        row.bullets.some(b => typeof b !== 'string' || b.length > 2000)
      )
        invalid(
          '每页最多 12 个要点，每项最多 2000 字符',
          'Use at most 12 points per slide and 2000 characters per point',
        )
      slide.bullets = row.bullets.map(b => b.trim()).filter(Boolean)
    }
    mediaBytes += (slide.images || [slide.image]).reduce((n, img) => n + (img?.src?.length || 0), 0)
    if (mediaBytes > 36 * 1024 * 1024)
      invalid('所选页面的配图过大，请压缩后重试', 'Reduce image sizes in the selected slides')
    return slide
  })
  return {
    kind: 'latex-build',
    title: deckTitle,
    mode,
    slides,
    warnings: project.diagnostics.slice(0, 12),
    warningCount: project.diagnostics.length,
  }
}

if (parentPort && workerData?.kind === 'dsh-ppt-latex') {
  try {
    parentPort.postMessage({ value: planLatexImport(workerData.request) })
  } catch (error) {
    parentPort.postMessage({ error: error.message })
  }
}
