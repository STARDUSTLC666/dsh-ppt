/**
 * deck-export.mjs —— 双向 Office 逆向导出引擎（.xlsx / .docx / .memo.md / .qa-prep.md）。
 */
import { buildZip } from './deck-utils.mjs'
import { escapeXml, stripInlineMarkdown } from './deck-chrome.mjs'
import { computePaceBudget, itemMeasures } from './deck-delivery.mjs'
import { renderEvidenceHandoutSection } from './deck-evidence.mjs'

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const cleanText = (v, maxLen = 4000) => stripInlineMarkdown(String(v ?? '')).replace(/\s+/g, ' ').trim().slice(0, maxLen)
const colLetters = (idx) => { let n = idx + 1, o = ''; while (n > 0) { o = String.fromCharCode(65 + ((n - 1) % 26)) + o; n = Math.floor((n - 1) / 26) } return o }

function sanitizeSheetName(raw, used) {
  const base = (cleanText(raw, 28).replace(/[\[\]:*?\/\\']/g, '').trim() || 'Sheet').slice(0, 28)
  let cand = base, seq = 2
  while (used.has(cand.toLowerCase())) { const suf = `_${seq++}`; cand = base.slice(0, 31 - suf.length) + suf }
  used.add(cand.toLowerCase())
  return cand
}

const parseStrictNum = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return null
  // Excel coerces identifiers and rounds numbers beyond 15 significant digits.
  // Preserve those strings verbatim while keeping ordinary measures numeric.
  if (/^[+-]?0\d/.test(s) || /^\+\d{7,}$/.test(s) || s.replace(/^[+-]/, '').replace('.', '').replace(/^0+/, '').length > 15) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

function buildWorksheetXml(rows) {
  return XML_DECL + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    rows.map((rawRow, r) => {
      const row = Array.isArray(rawRow) ? rawRow : [rawRow]
      return `<row r="${r + 1}">` + row.map((raw, c) => {
        const ref = `${colLetters(c)}${r + 1}`, num = r === 0 ? null : parseStrictNum(raw)
        return num !== null
          ? `<c r="${ref}" t="n"><v>${num}</v></c>`
          : `<c r="${ref}"${r === 0 ? ' s="1"' : ''} t="inlineStr"><is><t>${escapeXml(cleanText(raw ?? '', 2000))}</t></is></c>`
      }).join('') + '</row>'
    }).join('') + '</sheetData></worksheet>'
}

export function renderDeckWorkbookXlsx(manifest) {
  const slides = Array.isArray(manifest?.slides) ? manifest.slides : []
  const en = (manifest?.language || 'zh') === 'en', used = new Set(), sheets = []

  sheets.push({
    name: sanitizeSheetName(en ? 'Summary' : '演示总览', used),
    rows: [
      en ? ['Slide', 'Layout', 'Kicker', 'Title', 'Takeaway', 'Source'] : ['页码', '版式', '章节标签', '页面标题', '核心结论', '数据出处'],
      ...slides.map((s, i) => [i + 1, s.variant ? `${s.layout}[${s.variant}]` : (s.layout || 'bullets'), cleanText(s.kicker), cleanText(s.title), cleanText(s.takeaway), cleanText(s.source)]),
    ],
  })

  slides.forEach((s, idx) => {
    const prefix = `P${idx + 1}_${cleanText(s.kicker || s.title || s.layout, 18)}`
    if (s.chart?.series?.length) {
      const cats = Array.isArray(s.chart.categories) ? s.chart.categories : []
      const maxLen = Math.max(cats.length, ...s.chart.series.map((ser) => (ser.values || []).length))
      const dataRows = Array.from({ length: maxLen }, (_, i) => [
        cleanText(cats[i] ?? `#${i + 1}`),
        ...s.chart.series.map((ser) => { const v = ser.values?.[i]; return typeof v === 'number' && Number.isFinite(v) ? v : cleanText(v ?? '') }),
      ])
      sheets.push({ name: sanitizeSheetName(prefix, used), rows: [[en ? 'Category' : '类别', ...s.chart.series.map((ser) => cleanText(ser.name || 'Series'))], ...dataRows] })
    } else if (Array.isArray(s.rows) && s.rows.length >= 2) {
      sheets.push({ name: sanitizeSheetName(prefix, used), rows: s.rows.map((r) => (Array.isArray(r) ? r.map((c) => cleanText(c)) : [cleanText(r)])) })
    } else if (['kpi', 'treemap', 'gauge', 'pricing', 'sankey'].includes(s.layout) && s.items?.length) {
      const isG = s.layout === 'gauge'
      const header = isG
        ? (en ? ['Metric', 'Actual', 'Target', 'Max', 'Unit', 'Delta'] : ['指标名称', '当前值', '目标值', '上限', '单位', '变动'])
        : (en ? ['Tag', 'Title', 'Value', 'Unit', 'Delta', 'Detail'] : ['标签', '名称', '数值', '单位', '变动', '说明'])
      const dataRows = s.items.map((it) => {
        const { value, target } = itemMeasures(s.layout, it, en)
        if (isG) return [cleanText(it.title || it.tag), value ?? '', target ?? '', it.max ?? '', cleanText(it.unit), cleanText(it.delta)]
        return [cleanText(it.tag), cleanText(it.title), value ?? '', cleanText(it.unit), cleanText(it.delta), cleanText(it.text || (Array.isArray(it.bullets) ? it.bullets.join('; ') : ''))]
      })
      sheets.push({ name: sanitizeSheetName(prefix, used), rows: [header, ...dataRows] })
    }
  })

  if (manifest?.evidence?.length) {
    sheets.push({
      name: sanitizeSheetName(en ? 'Evidence_Ledger' : '事实溯源台账', used),
      rows: [
        en ? ['ID', 'Origin', 'Tier', 'Claim', 'Source', 'Date', 'Scope', 'Confidence', 'URL'] : ['编号', '来源类别', '权威等级', '核验事实', '一手出处', '年份', '口径', '核验状态', '链接'],
        ...manifest.evidence.map((e) => [cleanText(e.id), cleanText(e.origin), e.tier ? `T${e.tier}` : '', cleanText(e.claim), cleanText(e.source), cleanText(e.date), cleanText(e.scope), cleanText(e.confidence), cleanText(e.url)]),
      ],
    })
  }

  const ct = XML_DECL + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>'
  const rootRels = XML_DECL + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
  const wbXml = XML_DECL + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    sheets.map((sh, i) => `<sheet name="${escapeXml(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>'
  const wbRels = XML_DECL + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
  const stylesXml = XML_DECL + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'

  return buildZip([
    { name: '[Content_Types].xml', data: ct }, { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: wbXml }, { name: 'xl/_rels/workbook.xml.rels', data: wbRels },
    { name: 'xl/styles.xml', data: stylesXml },
    ...sheets.map((sh, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: buildWorksheetXml(sh.rows) })),
  ])
}

const docxPara = (text, style = '', bold = false) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${escapeXml(style)}"/></w:pPr>` : ''}<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`

function docxTable(rows) {
  if (!Array.isArray(rows) || !rows.length) return ''
  const cols = Math.max(1, ...rows.map((r) => (Array.isArray(r) ? r.length : 1))), w = Math.max(800, Math.floor(9026 / cols))
  const tblPr = '<w:tblPr><w:tblW w:w="9026" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="6" w:color="334155"/><w:bottom w:val="single" w:sz="6" w:color="334155"/><w:insideH w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr>'
  const grid = '<w:tblGrid>' + `<w:gridCol w:w="${w}"/>`.repeat(cols) + '</w:tblGrid>'
  return `<w:tbl>${tblPr}${grid}` + rows.map((row, ri) => {
    const arr = Array.isArray(row) ? row : [row]
    return '<w:tr>' + Array.from({ length: cols }, (_, ci) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${ri === 0 ? '<w:shd w:val="clear" w:fill="EEF2F7"/>' : ''}</w:tcPr>${docxPara(cleanText(arr[ci] ?? ''), '', ri === 0)}</w:tc>`).join('') + '</w:tr>'
  }).join('') + '</w:tbl>'
}

export function renderDeckReportDocx(manifest, language) {
  const en = (language || manifest?.language || 'zh') === 'en', slides = Array.isArray(manifest?.slides) ? manifest.slides : []
  const title = cleanText(manifest?.title || (en ? 'Executive Report' : '汇报文档')), cover = slides.find((s) => s.layout === 'cover')
  const blocks = [docxPara(title, 'Title')]
  if (cover?.subtitle) blocks.push(docxPara(cleanText(cover.subtitle), 'Subtitle'))
  blocks.push(docxPara(en ? `Theme: ${manifest?.theme || 'consulting'} · Slides: ${slides.length} · Generated by dsh-ppt` : `主题风格：${manifest?.theme || 'consulting'} ｜ 共 ${slides.length} 页 ｜ 由 dsh-ppt 自动转为正式 Word 文档`))
  if (cover?.notes?.trim()) blocks.push(docxPara((en ? 'Speaker Notes: ' : '演讲备注：') + cleanText(cover.notes)))

  let sec = 0
  for (const s of slides) {
    if (s.layout === 'cover') continue
    blocks.push(docxPara(`${++sec}. ${cleanText(s.title || (en ? `Section ${sec}` : `第 ${sec} 节`))}`, s.layout === 'section' ? 'Heading1' : 'Heading2'))
    if (s.subtitle) blocks.push(docxPara(cleanText(s.subtitle)))
    if (s.text) blocks.push(docxPara(cleanText(s.text)))
    if (s.formula) blocks.push(docxPara(`$${String(s.formula).trim()}$`))
    if (typeof s.code === 'string' && s.code.trim()) {
      const langTag = cleanText(s.language || 'code', 32)
      blocks.push(docxPara(en ? `Code (${langTag}):` : `代码示例（${langTag}）：`, '', true))
      s.code.replace(/\r\n/g, '\n').split('\n').slice(0, 60).forEach((l) => blocks.push(docxPara(l, 'CodeBlock')))
    }
    if (typeof s.mermaid === 'string' && s.mermaid.trim()) {
      blocks.push(docxPara(en ? 'Diagram (Mermaid):' : '流程 / 时序图（Mermaid）：', '', true))
      s.mermaid.replace(/\r\n/g, '\n').split('\n').slice(0, 40).forEach((l) => blocks.push(docxPara(l, 'CodeBlock')))
    }
    if (Array.isArray(s.bullets)) s.bullets.forEach((b) => { const l = cleanText(b); if (l) blocks.push(docxPara(`• ${l}`, 'ListParagraph')) })
    if (s.items?.length) {
      if (['kpi', 'gauge', 'treemap', 'pricing', 'sankey'].includes(s.layout)) {
        blocks.push(docxTable([
          en ? ['Tag', 'Item', 'Value', 'Delta / Note'] : ['标签', '核心项', '关键数值', '变化 / 说明'],
          ...s.items.map((it) => {
            const { valueText, targetText } = itemMeasures(s.layout, it, en)
            const detail = [targetText, it.delta, it.text, ...(Array.isArray(it.bullets) ? it.bullets : [])].filter(Boolean).join(en ? '; ' : '；')
            return [cleanText(it.tag), cleanText(it.title), cleanText(valueText), cleanText(detail)]
          }),
        ]))
      } else {
        for (const it of s.items) {
          const head = [cleanText(it.tag), cleanText(it.title)].filter(Boolean).join(' · ')
          const body = [cleanText(`${it.value ?? ''}${it.unit ?? ''}`), cleanText(it.delta), cleanText(it.text), ...(Array.isArray(it.bullets) ? it.bullets.map(b => cleanText(b)) : [])].filter(Boolean).join(' — ')
          const line = [head, body].filter(Boolean).join('：')
          if (line) blocks.push(docxPara(`• ${line}`, 'ListParagraph'))
        }
      }
    }
    if (Array.isArray(s.rows) && s.rows.length >= 2) blocks.push(docxTable(s.rows))
    if (s.chart?.series?.length) {
      const cats = Array.isArray(s.chart.categories) ? s.chart.categories : []
      const maxLen = Math.max(cats.length, ...s.chart.series.map((ser) => (ser.values || []).length))
      blocks.push(docxTable([
        [en ? 'Category' : '类别', ...s.chart.series.map((ser) => cleanText(ser.name || 'Series'))],
        ...Array.from({ length: maxLen }, (_, i) => [cleanText(cats[i] ?? `#${i + 1}`), ...s.chart.series.map((ser) => String(ser.values?.[i] ?? ''))]),
      ]))
    }
    if (s.takeaway) blocks.push(docxPara((en ? 'Key Takeaway: ' : '核心结论：') + cleanText(s.takeaway), '', true))
    if (s.source) blocks.push(docxPara((en ? 'Source: ' : '数据来源：') + cleanText(s.source)))
    if (typeof s.notes === 'string' && s.notes.trim()) blocks.push(docxPara((en ? 'Speaker Notes: ' : '演讲备注：') + cleanText(s.notes)))
  }

  if (manifest?.evidence?.length) {
    blocks.push(docxPara(en ? 'Verified Evidence Ledger & Sources' : '事实核验与证据溯源清单', 'Heading1'))
    blocks.push(docxTable([
      en ? ['ID', 'Origin', 'Verified Claim', 'Primary Source & Date', 'Status'] : ['编号', '来源类别', '核验事实', '一手出处与年份', '状态'],
      ...manifest.evidence.map((e) => [cleanText(e.id), cleanText(e.origin === 'local-file' ? (en ? 'Internal' : '内部资料') : (e.tier ? `T${e.tier}` : (en ? 'External' : '权威外源'))), cleanText(e.claim), cleanText(`${e.source}${e.date ? ` (${e.date})` : ''}`), cleanText(e.confidence || 'unverified')]),
    ]))
  }

  const docXml = XML_DECL + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + blocks.join('') + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>'
  const stylesXml = XML_DECL + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:sz w:val="22"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="44"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:rPr><w:color w:val="475569"/><w:sz w:val="26"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:color w:val="0F172A"/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:color w:val="1E3A8A"/><w:sz w:val="26"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:pPr><w:ind w:left="360"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:pPr><w:shd w:val="clear" w:fill="F1F5F9"/><w:ind w:left="240"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="18"/></w:rPr></w:style></w:styles>'
  const ct = XML_DECL + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'
  const rootRels = XML_DECL + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  const docRels = XML_DECL + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'
  return buildZip([
    { name: '[Content_Types].xml', data: ct }, { name: '_rels/.rels', data: rootRels },
    { name: 'word/document.xml', data: docXml }, { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/_rels/document.xml.rels', data: docRels },
  ])
}

export function renderDeckMemoMarkdown(manifest, language) {
  const en = (language || manifest?.language || 'zh') === 'en', slides = Array.isArray(manifest?.slides) ? manifest.slides : []
  const title = cleanText(manifest?.title || (en ? 'Executive Memo' : '高管阅读备忘录')), cover = slides.find((s) => s.layout === 'cover')
  const takeaways = slides.map((s) => cleanText(s.takeaway)).filter(Boolean)
  const lines = [
    `# ${title} — ${en ? 'Executive Narrative Memo' : '高管会前阅读备忘录'}`, '',
    `> **${en ? 'Core Thesis' : '核心论点'}**：${cleanText(cover?.subtitle || takeaways[0] || title)}`, '',
    `## ${en ? '1. Executive Summary' : '一、核心结论摘要'}`, '',
    ...(takeaways.length ? takeaways.slice(0, 6).map((tk, i) => `${i + 1}. ${tk}`)
      : slides.filter((s) => !['cover', 'closing', 'section', 'agenda'].includes(s.layout)).slice(0, 6).map((s, i) => `${i + 1}. **${cleanText(s.title)}**`)),
    '', `## ${en ? '2. Detailed Argumentation' : '二、分章论证与关键事实'}`, '',
  ]
  let part = 0
  for (const s of slides) {
    if (['cover', 'agenda'].includes(s.layout)) continue
    lines.push(`### ${++part}. ${cleanText(s.title)}`)
    const para = []
    if (s.subtitle) para.push(cleanText(s.subtitle))
    if (s.text) para.push(cleanText(s.text))
    if (s.bullets?.length) para.push(s.bullets.map(b => cleanText(b)).join(en ? ' ' : '；'))
    if (s.items?.length) para.push(s.items.map((it) => {
      const { valueText, targetText } = itemMeasures(s.layout, it, en)
      const measures = [valueText, targetText, it.delta].map(v => cleanText(v)).filter(Boolean).join(en ? ', ' : '，')
      const body = [it.text, ...(Array.isArray(it.bullets) ? it.bullets : [])].map(v => cleanText(v)).filter(Boolean).join(en ? ' · ' : '、')
      const head = cleanText(it.title || it.tag) + (measures ? (en ? ` (${measures})` : `（${measures}）`) : '')
      return [head, body].filter(Boolean).join(en ? ': ' : '：')
    }).filter(Boolean).join(en ? '; ' : '；'))
    if (para.length) lines.push('', para.join(en ? ' ' : '。') + (en ? '' : '。'))
    if (s.takeaway) lines.push('', `**${en ? 'Implication' : '决策含义'}**：${cleanText(s.takeaway)}`)
    if (s.source) lines.push(`_${en ? 'Source' : '依据'}：${cleanText(s.source)}_`)
    lines.push('')
  }
  const evSec = renderEvidenceHandoutSection(manifest, en ? 'en' : 'zh')
  if (evSec) lines.push(evSec)
  return lines.join('\n')
}

export function renderQaPrepMarkdown(manifest, language, precomputedPace = null) {
  const en = (language || manifest?.language || 'zh') === 'en', slides = Array.isArray(manifest?.slides) ? manifest.slides : []
  const ledger = Array.isArray(manifest?.evidence) ? manifest.evidence : [], pace = precomputedPace || computePaceBudget(manifest)
  const title = cleanText(manifest?.title || (en ? 'Presentation' : '汇报材料'))
  const kpiClaims = []
  slides.forEach((s, idx) => {
    if (s.layout === 'kpi' && Array.isArray(s.items)) {
      s.items.slice(0, 4).forEach((it) => { if (it.value != null && it.value !== '') kpiClaims.push({ slide: idx + 1, label: cleanText(it.title || it.tag), value: `${cleanText(it.value)}${cleanText(it.unit)}`, delta: cleanText(it.delta), source: cleanText(s.source) }) })
    }
  })
  const risky = ledger.filter((e) => e.confidence !== 'verified' || e.claimType === 'forecast' || e.tier === 3)
  const lines = [
    `# ${title} — ${en ? 'Executive Q&A & Tough-Question Prep Sheet' : '会前高管质询与答辩预案（Q&A Prep）'}`, '',
    `- **${en ? 'Total Slides & Pace' : '页数与演讲配速'}**：${slides.length} ${en ? 'slides' : '页'} · ${en ? 'Est.' : '预计'} ${pace.estimatedMinutes} ${en ? 'min' : '分钟'}`,
    `- **${en ? 'High-Scrutiny Evidence Items' : '高风险/待解释证据条目'}**：${risky.length} ${en ? 'item(s)' : '项'}`,
    `- **${en ? 'Over-Budget Slides' : '节奏超预算预警页'}**：${pace.overBudgetSlides.length ? pace.overBudgetSlides.map((n) => `P${n}`).join(', ') : (en ? 'None' : '无')}`, '',
    `## ${en ? '1. Data & Evidence Challenge Defense' : '一、数据口径与事实证据质询预案'}`, '',
  ]
  if (risky.length) {
    risky.forEach((e, i) => {
      const reason = e.confidence === 'conflicting' ? (en ? 'Conflicting agency estimates' : '不同权威机构口径存在分歧')
        : e.claimType === 'forecast' ? (en ? 'Forward-looking forecast assumption' : '属于前瞻预测值而非历史实绩')
        : e.tier === 3 ? (en ? 'Tier 3 / secondary relay source' : '属于三级/媒体转引信源')
        : (en ? `Status: ${e.confidence || 'unverified'}` : `核验状态：${e.confidence || '待核验'}`)
      const scope = [e.date, e.scope].filter(Boolean).join(' · ')
      lines.push(
        `### Q${i + 1} [${e.id}] · ${reason}`,
        `- **${en ? 'Likely Executive Pushback' : '高管可能追问'}**：${en ? `"How solid is '${cleanText(e.claim)}' from ${cleanText(e.source)}? What if downside materializes?"` : `“关于「${cleanText(e.claim)}」（出处：${cleanText(e.source)}），这个口径够扎实吗？如果按保守口径算结论还成立吗？”`}`,
        `- **${en ? 'Recommended Defense' : '建议答复口径'}**：${en ? `State period/scope (${scope || 'specify scope'}). ${e.note || 'Frame as a bounded range and highlight downside resilience.'}` : `先明确时间与统计口径（${scope || '补充说明口径'}），${e.note || '用保守/中性/乐观三档区间回应，并强调在保守下限下核心决策依然成立。'}`}`,
        '',
      )
    })
  } else if (!ledger.length) {
    lines.push(en ? '- No evidence is indexed. Confirm the sources and scope of the claims before presenting.'
      : '- 尚未登记证据条目，请在演讲前核对各项结论的来源与口径。', '')
  } else {
    lines.push(en ? '- All indexed evidence items are verified (internal files or Tier 1/2 sources). Keep raw dates and scopes handy in speaker notes (`P` Presenter Console).'
      : '- 当前证据账本条目均已标为已核验（含内部原始文件或 T1/T2 权威外源）；答辩时可直接打开 HTML 按 `P` 键在提词台备查每页原文链接与年份口径。', '')
  }
  lines.push(`## ${en ? '2. Headline KPI & ROI Interrogation' : '二、核心 KPI 与投入产出（ROI）追问准备'}`, '')
  if (kpiClaims.length) {
    kpiClaims.slice(0, 5).forEach((k) => lines.push(`- **P${k.slide} · ${k.label} = ${k.value}${k.delta ? ` (${k.delta})` : ''}**：${en ? `Be ready to break down denominator, baseline period, and source (${k.source || 'internal ledger'}).` : `提前准备该指标的分母定义、对比基期与拆分结构（依据：${k.source || '见演讲备注'}）。`}`))
  } else {
    lines.push(en ? '- Prepare 2–3 quantitative guardrails (investment cap, breakeven timeline, primary downside risk).' : '- 建议提前备好 3 组兜底数字：总投入预算上限、盈亏平衡/里程碑节点、最大下行风险的止损阈值。')
  }
  lines.push('', `## ${en ? '3. Pacing & Delivery Risk Checks' : '三、演讲节奏与删减预案'}`, '')
  lines.push(pace.overBudgetSlides.length
    ? (en ? `- Slides **${pace.overBudgetSlides.map((n) => `P${n}`).join(', ')}** exceed time budget. If cut short, speak only Action Title + Takeaway.`
        : `- 第 **${pace.overBudgetSlides.map((n) => `P${n}`).join('、')}** 页信息密度偏高/超预算；若现场时间被压缩，直接口述该页顶部 Action Title 与底部 Takeaway，细节留给问答环节。`)
    : (en ? `- Pacing is balanced (~${pace.estimatedMinutes} min across ${slides.length} slides). Use \`ppt_edit({ remixPreset: "exec-5min" })\` for a 5-min executive flash brief.`
        : `- 全篇节奏均衡（共 ${slides.length} 页，预计 ${pace.estimatedMinutes} 分钟）；若临时被压缩成 5 分钟电梯汇报，可一键调用 \`ppt_edit({ remixPreset: "exec-5min" })\` 生成无损精简版。`), '')
  return lines.join('\n')
}
