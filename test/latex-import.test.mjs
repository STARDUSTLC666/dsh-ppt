import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { buildPptTools } from '../lib/tools.js'
import { resolvePptConfig } from '../lib/config.js'
import { planLatexImport } from '../skills/dsh-ppt/scripts/deck-latex.mjs'

const fixtureDir = fileURLToPath(new URL('./fixtures/latex/', import.meta.url))
const tools = buildPptTools(resolvePptConfig({}))
const tool = tools.find(t => t.name === 'ppt_from_office')
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1cAAAAASUVORK5CYII='
async function fixture(t) {
  const parent = path.resolve('.test-output')
  await mkdir(parent, { recursive: true })
  const dir = await mkdtemp(path.join(parent, 'tex-agent-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await cp(fixtureDir, dir, { recursive: true })
  await mkdir(path.join(dir, 'paper/figures'), { recursive: true })
  await writeFile(path.join(dir, 'paper/figures/sample.png'), Buffer.from(png, 'base64'))
  const context = { agent: { session: { header: { cwd: dir } } } }
  return { dir, call: args => tool.execute(args, context) }
}
test('registered Harness importer exposes a read-only model inspection and exports editable Beamer math and tables', async t => {
  const { call, dir } = await fixture(t)
  const p = await call({ filePath: 'class.tex', inspectOnly: true })
  assert.equal(p.mode, 'beamer')
  assert.deepEqual(p, JSON.parse(JSON.stringify(p)), 'Harness tool outputs must be lossless JSON')
  assert.equal(p.total, 4)
  assert.equal(p.nextOffset, null)
  assert.deepEqual(
    p.slides.map(s => s.title),
    ['测量方法课', '核心公式', '观测数据', '课堂讨论'],
  )
  assert.match(p.slides[1].formula, /\\frac/)
  assert.match(p.slides[1].excerpt, /原始样本/)
  assert.deepEqual(p.slides[2].rows, [
    ['组别', '次数'],
    ['甲', '12'],
    ['乙', '8'],
  ])
  assert.deepEqual(p.slides[3].bullets, ['第一次测量', '第二次测量'])
  assert(p.slides[3].warnings.some(w => w.file === 'class.tex' && w.line > 0))
  assert(tool.output.render({}, p)[0].text.includes(p.key))
  assert(!(await readdir(dir)).includes('out'))
  const made = await call({ filePath: 'class.tex', outputDir: 'out' })
  assert.equal(made.slideCount, 4)
  const archive = unzipSync(await readFile(made.pptxPath))
  assert.match(Buffer.from(archive['ppt/slides/slide2.xml']).toString(), /<m:f>/)
  assert.match(Buffer.from(archive['ppt/slides/slide3.xml']).toString(), /<a:tbl>/)
  assert.match(tool.output.render({}, made)[0].text, /\.pptx/)
})
test('a paper can be inspected in batches and shaped by a model plan with its included chapter and graphics', async t => {
  const { call, dir } = await fixture(t)
  const input = { filePath: 'paper/main.tex' }
  const first = await call({ ...input, instructions: '讲方法和结果，两页', latexPlan: { limit: 2 } })
  assert.equal(first.mode, 'paper')
  assert.equal(first.nextOffset, 2)
  assert.equal(first.title, '湿地观测报告')
  const second = await call({ ...input, inspectOnly: true, latexPlan: { offset: 2, limit: 10, key: first.key } })
  assert.equal(first.key, second.key)
  const pic = second.slides.find(s => s.images.length),
    formula = second.slides.find(s => s.formula),
    method = second.slides.find(s => s.title === '研究方法')
  assert.deepEqual(pic.images, ['现场测点示意'])
  assert.match(formula.formula, /\\frac/)
  assert.equal(pic.file, 'chapters/results.tex')
  const pages = [{ id: pic.id }, { id: method.id, title: '现场方法', bullets: ['固定测点'], also: [formula.id] }]
  const args = { ...input, maxSlides: 2, outputDir: 'out', latexPlan: { key: first.key, pages } }
  const made = await call(args)
  assert.equal(made.slideCount, 2)
  const manifest = JSON.parse(await readFile(made.jsonPath, 'utf8'))
  assert.deepEqual(
    manifest.slides.map(s => s.title),
    [pic.title, '现场方法'],
  )
  assert.deepEqual(manifest.slides[1].bullets, ['固定测点'])
  assert.match(manifest.slides[1].notes, /早晚两次/)
  assert.match(manifest.slides[1].notes, /\\frac/)
  assert(Object.keys(unzipSync(await readFile(made.pptxPath))).some(s => /^ppt\/media\//.test(s)))
  const before = await readdir(path.join(dir, 'out'))
  await writeFile(path.join(dir, 'paper/chapters/results.tex'), '\\section{Updated}new measurements')
  await assert.rejects(call(args), /重新检查/)
  assert.deepEqual(await readdir(path.join(dir, 'out')), before)
})
test('imports read only referenced project files, report unresolved content, and accept pasted source', async t => {
  const { call, dir } = await fixture(t)
  const main =
    '\\documentclass{beamer}\\begin{document}\\begin{frame}{示例}\\input{chapter}\\includegraphics{missing.pdf}\\begin{tikzpicture}drawing\\end{tikzpicture}\\end{frame}\\end{document}'
  await writeFile(path.join(dir, 'main.tex'), main)
  await writeFile(path.join(dir, 'chapter.tex'), '一个要点。\\input{chapter}\\input{../outside}')
  const p = await call({ filePath: 'main.tex', inspectOnly: true })
  assert.equal(p.slides.length, 1)
  assert(p.warnings.some(w => w.zh.includes('循环')))
  assert(p.slides[0].warnings.some(w => w.zh.includes('代码绘图')))
  assert(p.warnings.some(w => w.zh.includes('配图')))
  assert(p.warnings.some(w => w.zh.includes('../outside')))
  const inline = await call({ filePath: 'main.tex', inspectOnly: true, latexPlan: { source: main } })
  assert(!inline.slides[0].excerpt.includes('一个要点'))
  assert.notEqual(inline.key, p.key)
  await assert.rejects(
    call({ filePath: 'broken.tex', inspectOnly: true, latexPlan: { source: '\\begin{document}{' } }),
    /无法解析/,
  )
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(tool.execute({ filePath: 'main.tex', inspectOnly: true }, { signal: ac.signal }), /abort/i)
})
test('overlay frames, late metadata, source code and long paper tables retain their structure', () => {
  const inspect = src =>
    planLatexImport({ filePath: 'example.tex', inlineSource: src, inspectOnly: true, plan: { limit: 10 } })
  const deck = inspect(
    '\\documentclass{beamer}\\begin{document}\\frame<2->{\\frametitle{标题}内容}\\begin{frame}{代码}\\begin{lstlisting}\nx = 1\n\\end{lstlisting}\\end{frame}\\end{document}',
  )
  assert.equal(deck.slides[0].title, '标题')
  assert.deepEqual(deck.slides[0].bullets, ['内容'])
  assert.equal(deck.slides[1].layout, 'code')
  assert.match(deck.slides[1].excerpt, /x = 1/)
  const rows = Array.from({ length: 12 }, (_, i) => i + ' & ' + (i + 1) + ' \\\\').join('\n')
  const p = inspect(
    '\\documentclass{article}\\begin{document}\\title{后置标题}\\maketitle\\section{数据}\\begin{table}\\caption{观测表}\\begin{tabular}{lr}A & B \\\\' +
      rows +
      '\\end{tabular}\\end{table}\\end{document}',
  )
  assert.equal(p.title, '后置标题')
  assert.equal(p.slides.length, 3)
  assert.deepEqual(
    p.slides.filter(s => s.rows).map(s => s.rows.length),
    [9, 5],
  )
})
