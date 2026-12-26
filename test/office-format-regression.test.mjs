import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { buildZip } from '../skills/dsh-ppt/scripts/deck-utils.mjs'
import { extractOfficeSource } from '../skills/dsh-ppt/scripts/deck-office.mjs'
import { renderDeck, readRenderReceipt, RENDERER_VERSION } from '../skills/dsh-ppt/scripts/deck-render.mjs'

async function workbook(cells, { styles = '', date1904 = false, shared = '', state = '', prefixed = false, mode = '', name = 'Data' } = {}) {
  const prefix = prefixed ? 'pr:' : ''
  const head = cells.map((_, i) => '<c t="str"><v>Column ' + i + '</v></c>').join('')
  const bytes = buildZip([
    { name: 'xl/workbook.xml', data: '<workbook xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<workbookPr date1904 = "' + date1904 + '"/><sheets><sheet name="' + name + '" rel:id="rId1" ' + state + '/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<' + prefix + 'Relationships xmlns:pr="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<' + prefix + 'Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml" ' + mode + '/></' + prefix + 'Relationships>' },
    { name: 'xl/styles.xml', data: '<styleSheet>' + styles + '</styleSheet>' },
    { name: 'xl/sharedStrings.xml', data: '<sst>' + shared + '</sst>' },
    { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row>' + head + '</row><row>' + cells.join('') + '</row></sheetData></worksheet>' },
  ])
  const deck = await extractOfficeSource({ bytes, fileName: 'sample.xlsx', lang: 'en' })
  return deck._sheets[0]
}

const numeric = (style, v) => '<c s="' + style + '"><v>' + v + '</v></c>'
test('Excel preserves clocks, datetimes and elapsed hours in both date systems', async () => {
  const styles = '<cellXfs><xf numFmtId="0"/><xf numFmtId="14"><alignment horizontal="right"/></xf>' +
    '<xf numFmtId="20"/><xf numFmtId="22"/><xf numFmtId="46"/></cellXfs>'
  for (const date1904 of [true, false]) {
    const day = date1904 ? 44561 : 46023
    const sheet = await workbook([numeric(0, 0), numeric(1, day), numeric(2, 0.5), numeric(3, day + 0.5), numeric(4, 1.75)], { date1904, styles })
    assert.deepEqual(sheet.rows[1], ['0', '2026-01-01', '12:00:00', '2026-01-01 12:00:00', '42:00:00'])
  }
})

test('Excel custom formats keep fractional seconds, escaped literals and non-numeric cells distinct', async () => {
  const styles = '<numFmts><numFmt numFmtId="164" formatCode="hh:mm:ss.000"/>' +
    '<numFmt numFmtId="165" formatCode="0.00 &quot;days&quot;"/><numFmt numFmtId="166" formatCode="yyyy-mm-dd hh:mm"/></numFmts>' +
    '<cellXfs><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="14" applyNumberFormat="false"/></cellXfs>'
  const sheet = await workbook([numeric(0, 0.5 / 86400), numeric(1, 123), numeric(2, 46023.25), numeric(3, 44561),
    '<c s="2" t="str"><v>000123</v></c>', '<c s="2" t="b"><v>0</v></c>'], { styles })
  assert.deepEqual(sheet.rows[1], ['00:00:00.500', '123', '2026-01-01 06:00:00', '44561', '000123', 'FALSE'])
})

test('Excel rich strings handle empty text runs and skip phonetic guides without leaking markup', async () => {
  const rich = '<r><t/></r><r><t>ABC</t></r><rPh sb="0" eb="3"><t>phonetic</t></rPh><r><t> &amp; D</t></r>'
  const sheet = await workbook(['<c t="inlineStr"><is>' + rich + '</is></c>', '<c t="s"><v>1</v></c>'],
    { shared: '<si/><si>' + rich + '</si>' })
  assert.deepEqual(sheet.rows[1], ['ABC & D', 'ABC & D'])
})

test('Excel accepts prefixed package relationships, with no fallback for external references', async () => {
  const cells = [numeric(0, 1), numeric(0, 2)]
  const sheet = await workbook(cells, { prefixed: true, name: 'Data &amp; stats > Q1' })
  assert.equal(sheet.name, 'Data & stats > Q1')
  assert.deepEqual(sheet.rows[1], ['1', '2'])
  await assert.rejects(workbook(cells, { prefixed: true, mode: 'TargetMode = "External"' }), /No valid worksheets/)
})

test('Excel ignores hidden and veryHidden sheets even with whitespace around the state attribute', async () => {
  for (const state of ['state = "hidden"', "state = 'veryHidden'"]) {
    await assert.rejects(workbook([numeric(0, 1), numeric(0, 2)], { state }), /No valid worksheets/)
  }
})

function chunk(name, data = Buffer.alloc(0)) {
  const bytes = Buffer.alloc(data.length + 12)
  bytes.writeUInt32BE(data.length, 0)
  bytes.write(name, 4, 'ascii')
  data.copy(bytes, 8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
  return bytes
}

function renderFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ppt-png-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const pptxPath = join(dir, 'fixture.pptx'), outputDir = join(dir, 'render')
  const source = buildZip([{ name: 'ppt/presentation.xml', data: '<p:presentation><p:sldIdLst><p:sldId id="256"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>' }])
  writeFileSync(pptxPath, source)
  const run = bytes => renderDeck({ pptxPath, outputDir }, async () => ({
    ENGINE_VERSION: RENDERER_VERSION,
    createConverter: async () => ({
      backend: 'native', dispose: async () => {},
      async renderImages(request) {
        mkdirSync(request.outputDir)
        const path = join(request.outputDir, 'page.png')
        writeFileSync(path, bytes)
        return { sourceSha256: hash(source), pageCount: 1, images: [{ page: 1, path, width: 1, height: 1 }] }
      },
    }),
  }))
  return { run, pptxPath, outputDir }
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const signature = Buffer.from('89504e470d0a1a0a', 'hex')
const header = chunk('IHDR', Buffer.from('00000001000000010806000000', 'hex'))
const pixels = deflateSync(Buffer.from([0, 255, 0, 0, 255]))
const idat = chunk('IDAT', pixels), end = chunk('IEND')
const png = (...chunks) => Buffer.concat([signature, header, ...chunks, end])

test('renderer rejects absent, empty, duplicate-header and malformed PNG chunks before publication', async t => {
  const { run, outputDir } = renderFixture(t)
  const invalidLength = Buffer.from(idat)
  invalidLength.writeUInt32BE(0x7fffffff, 0)
  for (const bytes of [png(), png(chunk('IDAT')), png(chunk('IDAT', Buffer.alloc(12))), png(header, idat), png(invalidLength), png(idat, end),
    png(idat, chunk('tEXt'), idat), png(chunk('tEXt', Buffer.from('IDAT')))]) {
    await assert.rejects(run(bytes), /PNG/)
    assert.equal(existsSync(outputDir), false)
  }
})

test('receipt accepts split image data and rejects missing pixel data even if recorded lengths and hashes match', async t => {
  const { run, pptxPath } = renderFixture(t)
  const valid = png(chunk('IDAT', pixels.subarray(0, 1)), chunk('IDAT', pixels.subarray(1)))
  const { receiptPath, pngPaths } = await run(valid)
  assert.equal(readRenderReceipt(pptxPath, receiptPath).ok, true)
  const receipt = JSON.parse(readFileSync(receiptPath))
  const empty = png()
  writeFileSync(pngPaths[0], empty)
  Object.assign(receipt.pngs[0], { byteLength: empty.length, sha256: hash(empty) })
  writeFileSync(receiptPath, JSON.stringify(receipt))
  assert.equal(readRenderReceipt(pptxPath, receiptPath).ok, false)
})
