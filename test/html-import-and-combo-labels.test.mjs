import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import * as pptxLib from '@office-kit/pptx'
import { parseHtmlDocument, importOfficeDeck, inspectOfficePack } from '../skills/dsh-ppt/scripts/deck-office.mjs'
import { computeComboLabelPlan, buildOfficeKitChartSpec, renderChartSvg, chartColors } from '../skills/dsh-ppt/scripts/deck-media.mjs'
import { buildDeckAsync } from '../skills/dsh-ppt/scripts/deck-advanced.mjs'
import { resolveTheme } from '../skills/dsh-ppt/scripts/deck-themes.mjs'
import { PptWorkbench } from '../lib/workbench.js'

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DAwMAAAwAB/wJ9r2IAAAAASUVORK5CYII='

async function inDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ppt-html-combo-'))
  try { return await fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

const SAMPLE_HTML_REPORT = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Acme Cloud 2026 Q3 经营简报</title>
  <style>.kpi { color: red; }</style>
  <script>window.__evil = "MUST_NOT_LEAK_SCRIPT";</script>
</head>
<body>
  <section class="hero">
    <p>ACME CLOUD · 2026 Q3 OPERATING BRIEF</p>
    <h1>AI 推理集群利用率突破 78%，毛利率连续四季抬升</h1>
    <p>面向集团执委会的季度经营复盘 · 示意数据</p>
  </section>
  <section class="kpis">
    <div class="kpi"><div class="val">¥4.82亿</div><div>Q3 云算力营收 (+46% YoY)</div></div>
    <div class="kpi"><div class="val">78.4%</div><div>GPU 集群平均利用率 (+14pp)</div></div>
    <div class="kpi"><div class="val">41.2%</div><div>平台综合毛利率 (+6.8pp)</div></div>
    <div class="kpi"><div class="val">118%</div><div>大客户净留存率 NRR</div></div>
  </section>
  <section>
    <h2>季度营收与毛利率趋势（2025 Q4 &ndash; 2026 Q3）</h2>
    <table>
      <thead><tr><th>季度</th><th>营收（亿元）</th><th>毛利率（%）</th></tr></thead>
      <tbody>
        <tr><td>2025 Q4</td><td>3.10</td><td>34.4</td></tr>
        <tr><td>2026 Q1</td><td>3.58</td><td>36.9</td></tr>
        <tr><td>2026 Q2</td><td>4.15</td><td>39.1</td></tr>
        <tr><td>2026 Q3</td><td>4.82</td><td>41.2</td></tr>
      </tbody>
    </table>
  </section>
  <section>
    <h2>四大技术降本引擎</h2>
    <ul>
      <li><strong>异构调度器 v3</strong>：训推混布削峰填谷，夜间利用率升至 74%。</li>
      <li><strong>FP8 量化解码</strong>：千 Token 推理成本下降 43%。</li>
      <li><strong>KV-Cache 池化</strong>：多轮上下文命中率达 82%。</li>
      <li><strong>液冷机柜交付</strong>：单机柜 PUE 降至 1.12。</li>
    </ul>
  </section>
  <section>
    <h2>Q4 冲刺行动</h2>
    <ol>
      <li>完成华东 2 号万卡推理池上线。</li>
      <li>锁定 TOP 20 政企客户年度保底合约。</li>
    </ol>
  </section>
</body>
</html>`

test('HTML-to-PPT: importOfficeDeck natively converts HTML briefing into KPI, auto-chart, cards, bullets, and live dataModel', () => inDir(async (dir) => {
  const htmlFile = join(dir, 'q3-brief.html')
  writeFileSync(htmlFile, SAMPLE_HTML_REPORT, 'utf8')

  const out = await importOfficeDeck({
    filePath: htmlFile,
    cwd: dir,
    outputDir: join(dir, 'out'),
    bindDataModel: true,
    overwrite: true,
  })
  assert.equal(out.ok, true)
  assert.equal(out.officeStats.sourceFormat, 'html')
  assert.equal(out.officeStats.kpiCount, 4)
  assert.equal(out.officeStats.tableCount, 1)
  assert.equal(out.dataModelBound, true)
  assert.ok(out.boundMetricCount >= 4)

  const layouts = out.slides.map((s) => s.layout)
  assert.equal(layouts[0], 'cover')
  assert.ok(layouts.includes('kpi'), `expected kpi layout in ${layouts.join(',')}`)
  assert.ok(layouts.some((l) => l === 'chart-split' || l === 'chart'), `expected chart layout from numeric HTML table in ${layouts.join(',')}`)
  assert.ok(layouts.includes('cards'), `expected cards layout from <strong> list in ${layouts.join(',')}`)
  assert.equal(layouts.at(-1), 'closing')

  const htmlOut = readFileSync(out.htmlPath, 'utf8')
  assert.ok(!htmlOut.includes('MUST_NOT_LEAK_SCRIPT'), 'script tag contents must never leak')
  assert.ok(htmlOut.includes('AI 推理集群利用率突破 78%'))

  const pres = await pptxLib.loadPresentation(new Uint8Array(readFileSync(out.pptxPath)))
  const errs = pptxLib.validatePresentation(pres).filter((i) => i.severity === 'error')
  assert.equal(errs.length, 0, `PPTX validation failed: ${errs.map((e) => e.message).join('; ')}`)
}))

test('HTML-to-PPT: supports code blocks, blockquotes, embedded PNG data URIs, and blocks XSS/SSRF/traversal/NUL', () => inDir(async (dir) => {
  const maliciousHtml = `<!doctype html><html><body>
    <section><h1>Security &amp; Architecture Review</h1><p>Executive overview</p></section>
    <section>
      <h2>Code &amp; Quote</h2>
      <pre><code class="language-ts">export const safe = true;</code></pre>
      <blockquote>Zero-trust parsing blocks every untrusted URL and script payload.</blockquote>
      <img src="data:image/png;base64,${TINY_PNG_B64}" alt="Valid Inline" />
      <img src="https://attacker.example/ssrf.png" alt="SSRF" />
      <img src="../../secret.png" alt="Traversal" />
      <img src="file:///C:/Windows/win.ini" alt="FileProto" />
      <script>alert('pwned')</script>
    </section>
  </body></html>`

  const parsed = parseHtmlDocument(Buffer.from(maliciousHtml, 'utf8'), 'sec.html', 'en', dir)
  assert.equal(parsed.language, 'en')
  assert.equal(parsed._embeddedMedia.length, 1, 'only valid inline data:image/png should be accepted')
  assert.ok(parsed.slides.some((s) => s.layout === 'code' && s.language === 'ts'))
  assert.ok(parsed.slides.some((s) => s.layout === 'quote'))
  assert.ok(!JSON.stringify(parsed).includes('pwned'))
  assert.ok(!JSON.stringify(parsed).includes('attacker.example'))
  assert.ok(!JSON.stringify(parsed).includes('win.ini'))

  assert.throws(() => parseHtmlDocument(Buffer.from([0x3c, 0x00, 0x3e]), 'bin.html'), /HTML/)
}))

test('HTML-to-PPT: inspectOfficePack and Workbench import-office accept .html/.htm uploads cleanly', () => inDir(async (dir) => {
  const htmlFile = join(dir, 'brief.htm')
  writeFileSync(htmlFile, SAMPLE_HTML_REPORT, 'utf8')
  const dossier = await inspectOfficePack({ filePath: htmlFile, cwd: dir })
  assert.equal(dossier.ok, true)
  assert.equal(dossier.sources[0].format, 'htm')
  assert.ok(dossier.docSections.length >= 3)

  const wb = new PptWorkbench({ catalogPath: join(dir, 'catalog.jsonl') })
  const dataUri = 'data:text/html;base64,' + Buffer.from(SAMPLE_HTML_REPORT, 'utf8').toString('base64')
  const res = await wb.action({ operation: 'import-office', fileName: 'q3-brief.html', data: dataUri, theme: 'consulting' })
  assert.equal(res.imported, true)
  assert.ok(res.project.slides.length >= 5)
  assert.ok(!JSON.stringify(res.project.slides).includes('.office-'), 'temp filename must never leak into slide source footers')
  // Quarterly 3-column HTML table (Revenue + Gross Margin % + Token Share %) must map to a combo chart, NOT Marimekko
  const multiColHtml = SAMPLE_HTML_REPORT.replace(
    '<th>毛利率（%）</th></tr></thead>',
    '<th>毛利率（%）</th><th>推理 Token 占比（%）</th></tr></thead>',
  ).replace('<td>34.4</td></tr>', '<td>34.4</td><td>38</td></tr>')
    .replace('<td>36.9</td></tr>', '<td>36.9</td><td>46</td></tr>')
    .replace('<td>39.1</td></tr>', '<td>39.1</td><td>55</td></tr>')
    .replace('<td>41.2</td></tr>', '<td>41.2</td><td>64</td></tr>')
  const res2 = await wb.action({ operation: 'import-office', fileName: 'q4-cloud-brief.html', data: 'data:text/html;base64,' + Buffer.from(multiColHtml, 'utf8').toString('base64'), theme: 'consulting' })
  assert.ok(res2.project.slides.some((s) => s.chart?.kind === 'combo'), 'quarterly revenue + margin HTML table must auto-profile as combo chart, not marimekko')
  assert.ok(!res2.project.slides.some((s) => s.layout === 'marimekko'), 'time-series quarterly table must not be hijacked by marimekko')
  assert.ok(!JSON.stringify(res2.project.slides).includes('.office-'), 'temp filename must never leak into slide source footers')

  await assert.rejects(
    wb.action({ operation: 'import-office', fileName: 'nul.html', data: 'data:text/html;base64,' + Buffer.from([60, 0, 62, 65]).toString('base64') }),
    /HTML/,
  )
}))

test('Combo Chart Labels: zero collision on 2025 Q4-2026 Q3 dual-axis combo, valid OOXML pointDataLabels + pill fill, and self-contained renderChartSvg', () => inDir(async (dir) => {
  const chart = {
    kind: 'combo',
    unit: '亿元 / %',
    categories: ['2025 Q4', '2026 Q1', '2026 Q2', '2026 Q3'],
    series: [
      { name: '营收（亿元）', values: [3.10, 3.58, 4.15, 4.82], chartKind: 'column' },
      { name: '毛利率（%）', values: [34.4, 36.9, 39.1, 41.2], chartKind: 'line', secondaryAxis: true },
    ],
  }
  const plan = computeComboLabelPlan(chart)
  assert.ok(plan && plan.points.length === 4)
  for (const pt of plan.points) {
    assert.ok(Math.abs(pt.lineY - pt.barY) >= 0.15, `slide point ${pt.index} label collision: barY=${pt.barY}, lineY=${pt.lineY}`)
    assert.ok(Math.abs(pt.lineFrac - pt.barY) >= 0.10, `slide point ${pt.index} bar label hits line marker: barY=${pt.barY}, lineFrac=${pt.lineFrac}`)
  }

  // Adversarial check: line dipping directly underneath bar top (e.g. bar=52%, line=35%)
  const dipChart = {
    kind: 'combo',
    categories: ['A', 'B', 'C', 'D'],
    series: [
      { name: 'Vol', values: [3.1, 4.2, 5.0, 2.8], chartKind: 'column' },
      { name: 'Rate', values: [12, 40, 22, 38], chartKind: 'line', secondaryAxis: true },
    ],
  }
  const dipPlan = computeComboLabelPlan(dipChart)
  for (const pt of dipPlan.points) {
    assert.ok(Math.abs(pt.lineY - pt.barY) >= 0.14, `dip point ${pt.index} overlapped: barY=${pt.barY}, lineY=${pt.lineY}`)
  }

  // Build real PPTX + HTML and validate both OOXML schema and self-contained SVG serialization
  const built = await buildDeckAsync({
    title: 'Combo Collision Guard',
    theme: 'consulting',
    outputDir: dir,
    slides: [{ layout: 'chart', title: '营收与毛利率趋势', chart }],
  })
  const zip = unzipSync(readFileSync(built.pptxPath))
  const chartXml = strFromU8(zip['ppt/charts/chart1.xml'])
  assert.match(chartXml, /<c:scaling><c:orientation val="minMax"\/><c:max val="6"\/><c:min val="0"\/><\/c:scaling>/)
  assert.match(chartXml, /<c:dLbl>/)

  const pres = await pptxLib.loadPresentation(new Uint8Array(readFileSync(built.pptxPath)))
  const errs = pptxLib.validatePresentation(pres).filter((i) => i.severity === 'error')
  assert.equal(errs.length, 0, `Combo PPTX validation failed: ${errs.map((e) => e.message).join('; ')}`)

  // Verify renderChartSvg remains 100% self-contained when serialized via .toString() for offline deck-data-view.mjs
  const esc = (v) => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
  const standaloneRender = new Function('esc', 'chartColors', `return (${renderChartSvg.toString()})`)(esc, chartColors)
  const svg = standaloneRender(chart, resolveTheme('consulting'))
  assert.match(svg, /<svg/)
  assert.match(svg, /34\.4/)
  assert.match(svg, /3\.1/)
}))
