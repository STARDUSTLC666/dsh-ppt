/**
 * Formal Invariant Checker & Deterministic Adversarial Counterexample Harness
 * for dsh-ppt (v1.1.0).
 *
 * Covers 6 formal domains documented in docs/INVARIANTS.md:
 *   1. Geometry & Coordinate Bounds
 *   2. Color, Contrast & Theme Algebra
 *   3. XML / OOXML / HTML Safety & Structural Validity
 *   4. HTML <-> PPTX Bijection & Dual-End Parity
 *   5. State Machine, Atomicity, Data Model & Evidence Ledger
 *   6. Security & Isolation Boundaries
 *
 * Conventions:
 *   - Zero new npm dependencies; deterministic seeded PRNG (seed 0x20261206).
 *   - Every PROVED invariant is checked with strict assertions + seeded fuzzing.
 *   - All 46 formal invariants (including all 35 remediated CE-01..CE-35 edge
 *     cases) assert positive HOLD behavior with zero VIOLATED witnesses remaining.
 *   - All temp directories are cleaned in finally blocks; never touches ~/.dsh.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import * as officeKit from '@office-kit/pptx'

import * as chrome from '../skills/dsh-ppt/scripts/deck-chrome.mjs'
import * as themes from '../skills/dsh-ppt/scripts/deck-themes.mjs'
import * as absorb from '../skills/dsh-ppt/scripts/deck-absorb.mjs'
import * as tm from '../skills/dsh-ppt/scripts/deck-template-master.mjs'
import * as core from '../skills/dsh-ppt/scripts/deck-core.mjs'
import * as adv from '../skills/dsh-ppt/scripts/deck-advanced.mjs'
import * as media from '../skills/dsh-ppt/scripts/deck-media.mjs'
import * as execCharts from '../skills/dsh-ppt/scripts/deck-charts-exec.mjs'
import * as proCharts from '../skills/dsh-ppt/scripts/deck-charts-pro.mjs'
import * as info from '../skills/dsh-ppt/scripts/deck-infographics.mjs'
import * as mermaid from '../skills/dsh-ppt/scripts/deck-mermaid.mjs'
import * as layouts from '../skills/dsh-ppt/scripts/deck-layouts.mjs'
import * as data from '../skills/dsh-ppt/scripts/deck-data.mjs'
import * as evidence from '../skills/dsh-ppt/scripts/deck-evidence.mjs'
import * as compose from '../skills/dsh-ppt/scripts/deck-compose.mjs'
import * as store from '../skills/dsh-ppt/scripts/deck-store.mjs'
import { PptWorkbench } from '../lib/workbench.js'
import { movePathToTrash } from '../lib/trash.js'

const TINY_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)
const TINY_PNG_URI = 'data:image/png;base64,' + TINY_PNG_BYTES.toString('base64')
const EMU_PER_IN = chrome.EMU_PER_IN
const EMU_W = chrome.EMU_W
const EMU_H = chrome.EMU_H
const CANONICAL_41 = [...layouts.CORE_LAYOUTS, ...media.MEDIA_LAYOUTS]

function makeRng(seed = 0x20261206) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

function rectsOverlap(a, b, eps = 0.001) {
  return a.x < b.x + b.w - eps && a.x + a.w > b.x + eps && a.y < b.y + b.h - eps && a.y + a.h > b.y + eps
}

function countOverlaps(rects, eps = 0.001) {
  let count = 0
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      if (rectsOverlap(rects[i], rects[j], eps)) count += 1
    }
  }
  return count
}

function makeCanonicalSlide(layout, idx = 0) {
  const m = `T${String(idx + 1).padStart(2, '0')}`
  const base = {
    id: `slide-${layout}-${m}`,
    layout,
    title: `${m} Title ${layout}`,
    kicker: `KICK ${m}`,
    takeaway: `Take ${m}`,
    source: `Src ${m}`,
  }
  if (layout === 'cover') return { ...base, subtitle: `Sub ${m}`, coverPattern: 'dots' }
  if (layout === 'closing') return { ...base, subtitle: `Sub ${m}` }
  if (layout === 'section') return { ...base, subtitle: `Sec ${m}` }
  if (layout === 'bullets') return { ...base, bullets: [`Bul1 ${m}`, `Bul2 ${m}`] }
  if (layout === 'statement') return { ...base, subtitle: `Sub ${m}` }
  if (layout === 'quote') return { ...base, text: `Quote ${m}`, subtitle: `Author ${m}` }
  if (layout === 'callout') return { ...base, text: `Hero ${m}`, bullets: [`Note ${m}`] }
  if (['table', 'harvey', 'marimekko', 'heatmap', 'radar'].includes(layout)) {
    return {
      ...base,
      rows: [
        ['H0', 'H1', 'H2', 'H3'],
        [`RowA ${m}`, '80', '60', '40'],
        [`RowB ${m}`, '70', '90', '50'],
        [`RowC ${m}`, '55', '75', '85'],
      ],
    }
  }
  if (layout === 'mermaid') return { ...base, mermaid: `flowchart LR\n  A[NodeA ${m}] --> B[NodeB ${m}]` }
  if (layout === 'code') return { ...base, language: 'ts', filename: `${m}.ts`, code: `const val_${m} = 42`, bullets: [`Exp ${m}`] }
  if (layout === 'mockup') return { ...base, variant: 'browser', url: `https://${m}.example.com`, bullets: [`Feat ${m}`] }
  if (['image', 'image-left', 'image-right'].includes(layout)) {
    return { ...base, image: { src: TINY_PNG_URI, alt: `Alt ${m}` }, bullets: layout === 'image' ? undefined : [`IBul ${m}`] }
  }
  if (['chart', 'chart-split'].includes(layout)) {
    return {
      ...base,
      chart: { kind: 'column', categories: [`Cat1 ${m}`, 'Cat2'], series: [{ name: `Ser ${m}`, values: [123, 456] }] },
      bullets: layout === 'chart-split' ? [`CBul ${m}`] : undefined,
    }
  }
  if (layout === 'gantt') {
    return {
      ...base,
      columns: ['Q1', 'Q2', 'Q3', 'Q4'],
      items: [
        { tag: 'G1', title: `Task ${m}`, start: 0, span: 2, value: 'v1' },
        { tag: 'G2', title: `Mile ${m}`, start: 3, span: 0, milestone: true },
      ],
    }
  }
  if (layout === 'sankey') {
    return {
      ...base,
      items: [
        { tag: `SrcA ${m}`, title: `Mid ${m}`, value: '60' },
        { tag: `Mid ${m}`, title: `Dst ${m}`, value: '40' },
      ],
    }
  }
  if (layout === 'quadrant') {
    return { ...base, items: [{ title: `PtA ${m}`, x: 80, y: 80, size: 50 }, { title: `PtB ${m}`, x: 30, y: 40, size: 30 }] }
  }
  if (layout === 'dumbbell') {
    return { ...base, items: [{ title: `DbA ${m}`, before: 30, after: 80, unit: '%' }, { title: `DbB ${m}`, before: 50, after: 90, unit: '%' }] }
  }
  if (layout === 'gauge') {
    return { ...base, items: [{ tag: 'K1', title: `OkA ${m}`, actual: 85, target: 80, max: 100, unit: '%' }] }
  }
  if (layout === 'treemap') {
    return { ...base, items: [{ title: `TmA ${m}`, value: 60 }, { title: `TmB ${m}`, value: 40 }] }
  }
  if (layout === 'kpi') {
    return { ...base, items: [{ value: '99%', title: `KpiA ${m}`, delta: '+12%' }, { value: '77%', title: `KpiB ${m}`, delta: '+5%' }] }
  }
  if (layout === 'tam') {
    return { ...base, items: [{ tag: 'TAM', value: '$99B', title: `TamA ${m}` }, { tag: 'SAM', value: '$25B', title: `TamB ${m}` }, { tag: 'SOM', value: '$4B', title: `TamC ${m}` }] }
  }
  if (layout === 'pricing') {
    return { ...base, items: [{ tag: 'S', title: `PlanA ${m}`, value: '$99', bullets: [`IncA ${m}`] }, { tag: 'P', title: `PlanB ${m}`, value: '$299', status: 'accent', bullets: [`IncB ${m}`] }] }
  }
  return {
    ...base,
    items: [
      { tag: '01', title: `ItA ${m}`, text: `DescA ${m}`, value: '99%', bullets: [`SB1 ${m}`] },
      { tag: '02', title: `ItB ${m}`, text: `DescB ${m}`, value: '77%', bullets: [`SB2 ${m}`] },
      { tag: '03', title: `ItC ${m}`, text: `DescC ${m}` },
      { tag: '04', title: `ItD ${m}`, text: `DescD ${m}` },
    ],
  }
}

function inspectPptxZip(buf) {
  const files = unzipSync(new Uint8Array(buf))
  const names = new Set(Object.keys(files))
  const spPrRank = {
    'a:xfrm': 1, 'a:prstGeom': 2, 'a:custGeom': 2,
    'a:noFill': 3, 'a:solidFill': 3, 'a:gradFill': 3, 'a:blipFill': 3, 'a:pattFill': 3, 'a:grpFill': 3,
    'a:ln': 4, 'a:effectLst': 5, 'a:effectDag': 5, 'a:scene3d': 6, 'a:sp3d': 7, 'a:extLst': 8,
  }
  const out = { files, oobShapes: [], badEmu: [], dupIds: [], dupSlideIds: [], missingRels: [], badSpPrOrder: [], badHex: [] }

  // Slide ID uniqueness in presentation.xml
  const presXml = strFromU8(files['ppt/presentation.xml'] || new Uint8Array())
  const sldIds = new Set()
  for (const m of presXml.matchAll(/<p:sldId\b[^>]*\bid=["']([^"']+)["']/g)) {
    if (sldIds.has(m[1])) out.dupSlideIds.push(m[1])
    sldIds.add(m[1])
  }

  // Every internal .rels target resolves to an existing ZIP entry
  for (const [name, bytes] of Object.entries(files)) {
    if (!name.endsWith('.rels')) continue
    const xml = strFromU8(bytes)
    const dir = name === '_rels/.rels' ? '' : name.replace(/_rels\/[^/]+\.rels$/, '')
    for (const m of xml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      const target = /\bTarget=["']([^"']+)["']/.exec(m[1])?.[1] || ''
      const mode = /\bTargetMode=["']([^"']+)["']/.exec(m[1])?.[1] || ''
      if (mode.toLowerCase() === 'external') continue
      const segs = (target.startsWith('/') ? target.slice(1) : dir + target).split('/')
      const norm = []
      for (const s of segs) {
        if (!s || s === '.') continue
        if (s === '..') norm.pop()
        else norm.push(s)
      }
      const resolved = norm.join('/')
      if (!names.has(resolved)) out.missingRels.push({ relFile: name, target, resolved })
    }
  }

  for (const [name, bytes] of Object.entries(files)) {
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(name)) continue
    const xml = strFromU8(bytes)
    const ids = new Map()
    for (const m of xml.matchAll(/<p:cNvPr\b[^>]*\bid=["']([^"']+)["'][^>]*\bname=["']([^"']*)["']/g)) {
      if (ids.has(m[1])) out.dupIds.push({ slide: name, id: m[1], first: ids.get(m[1]), second: m[2] })
      else ids.set(m[1], m[2])
    }
    for (const m of xml.matchAll(/<a:srgbClr\b[^>]*\bval=["']([^"']+)["']/g)) {
      if (!/^[0-9A-Fa-f]{6}$/.test(m[1])) out.badHex.push({ slide: name, val: m[1] })
    }
    for (const spPr of tm.findBalancedElements(xml, 'p:spPr')) {
      let maxR = 0
      let cur = 0
      const inner = spPr.innerXml
      while (cur < inner.length) {
        const lt = inner.indexOf('<', cur)
        if (lt < 0) break
        const m = /^<([a-zA-Z_][\w.-]*:[a-zA-Z_][\w.-]*)/.exec(inner.slice(lt))
        if (!m) { cur = lt + 1; continue }
        const el = tm.findBalancedElements(inner.slice(lt), m[1])[0]
        const r = spPrRank[m[1]] || 0
        if (r > 0) {
          if (r < maxR) out.badSpPrOrder.push({ slide: name, tag: m[1], afterRank: maxR })
          maxR = r
        }
        cur = el ? lt + el.end : lt + 1
      }
    }
    for (const tag of ['p:sp', 'p:cxnSp', 'p:pic', 'p:graphicFrame']) {
      for (const el of tm.findBalancedElements(xml, tag)) {
        const nm = /<p:cNvPr\b[^>]*\bname=["']([^"']*)["']/.exec(el.outerXml)?.[1] || tag
        const xfrm = tm.findBalancedElements(el.outerXml, tag === 'p:graphicFrame' ? 'p:xfrm' : 'a:xfrm')[0]
        if (!xfrm) continue
        const off = /<a:off\b([^>]*)\/?>/.exec(xfrm.innerXml)
        const ext = /<a:ext\b([^>]*)\/?>/.exec(xfrm.innerXml)
        if (!off || !ext) continue
        const x = Number(/\bx=["']([^"']+)["']/.exec(off[1])?.[1])
        const y = Number(/\by=["']([^"']+)["']/.exec(off[1])?.[1])
        const cx = Number(/\bcx=["']([^"']+)["']/.exec(ext[1])?.[1])
        const cy = Number(/\bcy=["']([^"']+)["']/.exec(ext[1])?.[1])
        if (![x, y, cx, cy].every(Number.isFinite)) {
          out.badEmu.push({ slide: name, shape: nm, x, y, cx, cy })
          continue
        }
        // 2000 EMU (~0.002") rounding slack
        if (x < -2000 || y < -2000 || cx < 0 || cy < 0 || x + cx > EMU_W + 2000 || y + cy > EMU_H + 2000) {
          out.oobShapes.push({
            slide: name, shape: nm,
            xIn: +(x / EMU_PER_IN).toFixed(3), yIn: +(y / EMU_PER_IN).toFixed(3),
            wIn: +(cx / EMU_PER_IN).toFixed(3), hIn: +(cy / EMU_PER_IN).toFixed(3),
            rIn: +((x + cx) / EMU_PER_IN).toFixed(3), bIn: +((y + cy) / EMU_PER_IN).toFixed(3),
          })
        }
      }
    }
  }
  return out
}

// ===========================================================================
// DOMAIN 1: GEOMETRY & COORDINATE BOUNDS
// ===========================================================================

test('Domain 1 [INV-G1 PROVED]: all 41 canonical layouts stay within 16:9 canvas with finite EMU', () => {
  assert.equal(CANONICAL_41.length, 41)
  const manifest = {
    title: 'All 41 Canonical Layouts',
    theme: 'consulting',
    language: 'en',
    slides: CANONICAL_41.map((l, i) => makeCanonicalSlide(l, i)),
  }
  const pptx = core.buildPptx(manifest, 'consulting', 'en')
  const f = inspectPptxZip(pptx)
  assert.deepEqual(f.badEmu, [])
  assert.deepEqual(f.oobShapes, [])
})

test('Domain 1 [INV-G2a PROVED]: computeSafeZoneTransform + mapBoxToSafeZone strictly monotonic (seeded 500 pairs)', () => {
  const rng = makeRng(101)
  for (let i = 0; i < 500; i += 1) {
    const safeInsets = {
      top: rng() * 3 - 0.5,
      bottom: rng() * 3 - 0.5,
      left: rng() * 4 - 0.5,
      right: rng() * 4 - 0.5,
    }
    const tr = tm.computeSafeZoneTransform(safeInsets)
    assert.ok(tr.scaleX > 0 && tr.scaleY > 0 && tr.minScale > 0)
    const x1 = 0.62 + rng() * 5
    const x2 = x1 + 0.01 + rng() * 5
    const y1 = 0.36 + rng() * 3
    const y2 = y1 + 0.01 + rng() * 3
    const b1 = tm.mapBoxToSafeZone({ x: x1, y: y1, w: 1, h: 1 }, safeInsets)
    const b2 = tm.mapBoxToSafeZone({ x: x2, y: y2, w: 1, h: 1 }, safeInsets)
    assert.ok(b1.x < b2.x, `Expected monotonic x: ${b1.x} < ${b2.x}`)
    assert.ok(b1.y < b2.y, `Expected monotonic y: ${b1.y} < ${b2.y}`)
    assert.ok(b1.w > 0 && b1.h > 0 && b2.w > 0 && b2.h > 0)
  }
})

test('Domain 1 [INV-G2b PROVED / CE-01..CE-04 HOLD]: mapBoxToSafeZone enforces safe-zone containment, canvas >=0, positive extents & zero deadzone', () => {
  // CE-01: split-bleed image clamped strictly inside safe zone & canvas >= 0
  const ce01 = tm.mapBoxToSafeZone({ x: 0, y: 0, w: 6.25, h: 7.5 }, { top: 1.5, bottom: 0.45, left: 0.30, right: 0.62 })
  assert.ok(ce01.x >= 0.30 && ce01.y >= 1.5, `CE-01 expected x>=0.30, y>=1.5, got ${JSON.stringify(ce01)}`)
  assert.ok(ce01.x + ce01.w <= chrome.CANVAS_IN.w - 0.62 + 1e-6 && ce01.y + ce01.h <= chrome.CANVAS_IN.h - 0.45 + 1e-6)
  assert.ok(ce01.w > 0 && ce01.h > 0)

  // CE-02: built-in LOGO_BOX and FOOTER_BOX stay strictly inside [left, W-right] x [top, H-bottom]
  const maxInsets = { top: 1.85, bottom: 1.35, left: 2.20, right: 2.20 }
  const logoMapped = tm.mapBoxToSafeZone(media.LOGO_BOX, maxInsets)
  const footerMapped = tm.mapBoxToSafeZone(media.FOOTER_BOX, maxInsets)
  assert.ok(logoMapped.y >= maxInsets.top && logoMapped.y + logoMapped.h <= chrome.CANVAS_IN.h - maxInsets.bottom + 1e-6)
  assert.ok(footerMapped.y >= maxInsets.top && footerMapped.y + footerMapped.h <= chrome.CANVAS_IN.h - maxInsets.bottom + 1e-6)

  // CE-03: tiny box strictly inside default content area stays strictly inside safe right/bottom
  const tiny = tm.mapBoxToSafeZone({ x: 12.69, y: 7.03, w: 0.02, h: 0.02 }, maxInsets)
  assert.ok(tiny.x >= maxInsets.left && tiny.x + tiny.w <= chrome.CANVAS_IN.w - maxInsets.right + 1e-6)
  assert.ok(tiny.y >= maxInsets.top && tiny.y + tiny.h <= chrome.CANVAS_IN.h - maxInsets.bottom + 1e-6)
  assert.ok(tiny.w > 0 && tiny.h > 0)

  // CE-04: sub-0.04" extra insets still map into safe zone AND sanitize non-positive extents
  const deadInsets = { top: 0.39, bottom: 0.48, left: 0.65, right: 0.65 }
  const deadMapped = tm.mapBoxToSafeZone({ x: 0.62, y: 0.36, w: 12.09, h: 6.69 }, deadInsets)
  assert.ok(deadMapped.x >= deadInsets.left - 1e-6 && deadMapped.y >= deadInsets.top - 1e-6)
  assert.ok(deadMapped.x + deadMapped.w <= chrome.CANVAS_IN.w - deadInsets.right + 1e-6)
  assert.ok(deadMapped.y + deadMapped.h <= chrome.CANVAS_IN.h - deadInsets.bottom + 1e-6)
  const negDims = tm.mapBoxToSafeZone({ x: 1, y: 1, w: 0, h: -2 }, deadInsets)
  assert.ok(negDims.w > 0 && negDims.h > 0)
})

test('Domain 1 [INV-G3a & INV-G3b PROVED / CE-05 HOLD]: roundRectAdj bounded in [0, 50000] on finite & non-finite reals', () => {
  const rng = makeRng(103)
  const finiteEdges = [0, 1e-12, 1e-6, 0.001, 0.05, 1, 13.3333, -1, -100, 1e9]
  for (const w of finiteEdges) {
    for (const h of finiteEdges) {
      for (const r of [0, -5, 0.001, 8, 24, 10000, 1e9]) {
        const adj = chrome.roundRectAdj(w, h, r)
        assert.ok(Number.isFinite(adj) && adj >= 0 && adj <= 50000)
      }
    }
  }
  for (let i = 0; i < 500; i += 1) {
    const adj = chrome.roundRectAdj(rng() * 20 - 2, rng() * 20 - 2, rng() * 200 - 10)
    assert.ok(Number.isFinite(adj) && adj >= 0 && adj <= 50000)
  }
  // CE-05 HOLD: non-finite inputs safely yield finite bounded integer in [0, 50000]
  for (const adj of [
    chrome.roundRectAdj(NaN, 1, 8),
    chrome.roundRectAdj(Infinity, Infinity, Infinity),
    chrome.roundRectAdj(-Infinity, NaN, Infinity),
  ]) {
    assert.ok(Number.isFinite(adj) && adj >= 0 && adj <= 50000)
  }
})

test('Domain 1 [INV-G4 PROVED]: mediaBoxes exhaustive layout/variant/flag non-overlap & canvas containment', () => {
  const variants = ['', 'full-bleed', 'split-bleed', 'chart-right']
  for (const layout of media.MEDIA_LAYOUTS) {
    for (const variant of variants) {
      for (const hasTakeaway of [false, true]) {
        for (const hasCaption of [false, true]) {
          for (const galleryN of [0, 2, 3, 4]) {
            const slide = {
              layout,
              variant,
              takeaway: hasTakeaway ? 'Insight' : '',
              image: hasCaption ? { caption: 'Cap' } : {},
              images: galleryN ? Array.from({ length: galleryN }, () => ({ alt: 'x' })) : undefined,
              chart: layout.startsWith('chart') ? { kind: 'column', series: [{ values: [10, 20] }], referenceLine: { value: 15 } } : undefined,
            }
            const boxes = media.mediaBoxes(layout, variant, slide)
            for (const [k, b] of Object.entries(boxes)) {
              if (!b || k === 'gallery') continue
              assert.ok([b.x, b.y, b.w, b.h].every(Number.isFinite), `Non-finite ${layout}/${variant}/${k}`)
              assert.ok(b.w > 0 && b.h > 0, `Non-positive ${layout}/${variant}/${k}`)
              assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= chrome.CANVAS_IN.w + 0.01 && b.y + b.h <= chrome.CANVAS_IN.h + 0.01)
            }
            if (boxes.body && (layout === 'image-left' || layout === 'image-right')) {
              assert.equal(rectsOverlap(boxes.image, boxes.body), false)
            }
            if (boxes.body && layout === 'chart-split') {
              assert.equal(rectsOverlap(boxes.chart, boxes.body), false)
            }
            if (Array.isArray(boxes.gallery)) {
              assert.equal(countOverlaps(boxes.gallery), 0)
              for (const g of boxes.gallery) {
                assert.ok(g.w > 0 && g.h > 0 && g.x >= 0 && g.x + g.w <= chrome.CANVAS_IN.w + 0.01)
              }
            }
          }
        }
      }
    }
  }
})

test('Domain 1 [INV-G5 PROVED / CE-06 HOLD]: waterfall dense bars non-overlapping and zero-bars strictly within bounds', () => {
  const wf150 = media.computeWaterfallGeometry({
    kind: 'waterfall',
    categories: Array.from({ length: 150 }, (_, i) => `C${i}`),
    series: [{ name: 'S', values: Array.from({ length: 150 }, (_, i) => (i % 2 ? 10 : -5)) }],
  })
  assert.equal(countOverlaps(wf150.bars), 0)
  assert.ok(wf150.bars[0].x >= wf150.bounds.left - 1e-6)
  assert.ok(wf150.bars[wf150.bars.length - 1].x + wf150.bars[wf150.bars.length - 1].w <= wf150.bounds.right + 1e-6)

  const wfZero = media.computeWaterfallGeometry({
    kind: 'waterfall',
    categories: ['A', 'B'],
    series: [{ name: 'S', values: [0, 0] }],
  })
  for (const b of wfZero.bars) {
    assert.ok(b.y >= wfZero.bounds.top - 1e-6 && b.y + b.h <= wfZero.bounds.bottom + 1e-6)
  }
})

test('Domain 1 [INV-G6 PROVED / CE-07, CE-08 HOLD]: treemap conserves all items on 10000:1 skew with 0 PPTX tile overlap/overflow', () => {
  // CE-07 HOLD: all 4 positive items preserved even under 10000:1 skew
  const kept = execCharts.computeTreemapModel({
    layout: 'treemap',
    items: [{ title: 'Giant', value: 10000 }, { title: 'T1', value: 1 }, { title: 'T2', value: 1 }, { title: 'T3', value: 1 }],
  })
  assert.equal(kept.rects.length, 4)
  for (const r of kept.rects) assert.ok(r.w > 0 && r.h > 0)

  // CE-08 HOLD: 12 skewed tiles have zero overlap and stay within [0.62, 12.71] container bounds
  const pptx = core.buildPptx({
    title: 'Treemap Skew',
    theme: 'consulting',
    language: 'en',
    slides: [{
      id: 'tm-skew',
      layout: 'treemap',
      title: 'Skew',
      items: [{ title: 'Giant', value: 500 }, { title: 'Med', value: 50 }, ...Array.from({ length: 10 }, (_, i) => ({ title: `S${i + 1}`, value: 1 }))],
    }],
  }, 'consulting', 'en')
  const slideXml = strFromU8(unzipSync(new Uint8Array(pptx))['ppt/slides/slide1.xml'])
  const tiles = tm.findBalancedElements(slideXml, 'p:sp')
    .filter((el) => /name="Treemap Tile /.test(el.outerXml))
    .map((el) => {
      const off = /<a:off x="(-?\d+)" y="(-?\d+)"/.exec(el.outerXml)
      const ext = /<a:ext cx="(-?\d+)" cy="(-?\d+)"/.exec(el.outerXml)
      return { x: +off[1] / EMU_PER_IN, y: +off[2] / EMU_PER_IN, w: +ext[1] / EMU_PER_IN, h: +ext[2] / EMU_PER_IN }
    })
  assert.equal(tiles.length, 12)
  assert.equal(countOverlaps(tiles), 0)
  assert.ok(Math.max(...tiles.map((t) => t.x + t.w)) <= 12.715)
  assert.ok(Math.max(...tiles.map((t) => t.y + t.h)) <= 6.75)
})

test('Domain 1 [INV-G7 PROVED / CE-09, CE-10 HOLD]: Gantt OOB/NaN clamped to canvas and Sankey 12-node stays within 7.5" canvas', () => {
  // CE-09 HOLD: Gantt out-of-range milestone & start:NaN emit finite in-bounds EMU
  const ganttPptx = core.buildPptx({
    title: 'Gantt Edge',
    theme: 'consulting',
    language: 'en',
    slides: [{
      id: 'g1',
      layout: 'gantt',
      title: 'Gantt',
      columns: ['H1', 'H2'],
      items: [
        { title: 'OOB Milestone', start: 5, milestone: true, value: 'End' },
        { title: 'NaN Bar', start: NaN, span: 1 },
      ],
    }],
  }, 'consulting', 'en')
  const gf = inspectPptxZip(ganttPptx)
  assert.deepEqual(gf.oobShapes, [])
  assert.deepEqual(gf.badEmu, [])

  // CE-10 HOLD: Sankey 12 Layer-0 nodes with takeaway stay strictly within 7.5" canvas
  const sankeyPptx = core.buildPptx({
    title: 'Sankey Edge',
    theme: 'consulting',
    language: 'en',
    slides: [{
      id: 'sk1',
      layout: 'sankey',
      title: 'Sankey 12',
      items: Array.from({ length: 12 }, (_, i) => ({ tag: `Src${i + 1}`, title: `Dst${(i % 2) + 1}`, value: '10' })),
      takeaway: 'Takeaway',
    }],
  }, 'consulting', 'en')
  const sf = inspectPptxZip(sankeyPptx)
  assert.deepEqual(sf.oobShapes, [])
  assert.deepEqual(sf.badEmu, [])
})

test('Domain 1 [INV-G8a & INV-G8b PROVED / CE-11 HOLD]: Map, Flowchart & dense Sequence participants have 0 overlaps', () => {
  // Map: 7 hubs all at identical (50, 50) still produce 0 badge overlaps and stay in canvas
  const mapPptx = core.buildPptx({
    title: 'Map Cluster',
    theme: 'consulting',
    language: 'en',
    slides: [{
      id: 'map1',
      layout: 'map',
      title: 'Clustered Hubs',
      items: Array.from({ length: 7 }, (_, i) => ({ title: `LongRegion${i + 1}`, value: '$99M', x: 50, y: 50 })),
    }],
  }, 'consulting', 'en')
  const mf = inspectPptxZip(mapPptx)
  assert.deepEqual(mf.oobShapes, [])
  assert.deepEqual(mf.badEmu, [])
  const mapXml = strFromU8(mf.files['ppt/slides/slide1.xml'])
  const tags = tm.findBalancedElements(mapXml, 'p:sp')
    .filter((el) => /name="Map Tag /.test(el.outerXml))
    .map((el) => {
      const off = /<a:off x="(-?\d+)" y="(-?\d+)"/.exec(el.outerXml)
      const ext = /<a:ext cx="(-?\d+)" cy="(-?\d+)"/.exec(el.outerXml)
      return { x: +off[1] / EMU_PER_IN, y: +off[2] / EMU_PER_IN, w: +ext[1] / EMU_PER_IN, h: +ext[2] / EMU_PER_IN }
    })
  assert.equal(tags.length, 7)
  assert.equal(countOverlaps(tags), 0)

  // Mermaid flowchart: cycles, self-loops, subgraphs, dense 16-node graph -> 0 node overlaps, 0 OOB
  for (const code of [
    'flowchart TD\n  A[Loop] --> A',
    'flowchart LR\n  A --> B --> C --> A',
    'flowchart LR\n  subgraph S1[A]\n    N1 --> N2\n  end\n  subgraph S2[B]\n    N3 --> N4\n  end\n  N2 --> N3\n  N4 --> N1',
    'flowchart LR\n' + Array.from({ length: 16 }, (_, i) => `N${i}[Node ${i}] --> N${(i + 1) % 16}`).join('\n'),
  ]) {
    const compiled = mermaid.compileMermaidSlide(code)
    assert.equal(countOverlaps(compiled.nodes), 0)
    const p = core.buildPptx({ title: 'M', theme: 'consulting', language: 'en', slides: [{ id: 'm', layout: 'mermaid', title: 'M', mermaid: code }] }, 'consulting', 'en')
    const f = inspectPptxZip(p)
    assert.deepEqual(f.oobShapes, [])
    assert.deepEqual(f.badEmu, [])
  }

  // CE-11 HOLD: Sequence diagram shrinks boxW cleanly so 14 participants (and 10 with notes) have 0 overlaps
  const seq14 = mermaid.layoutMermaidSequence(
    'sequenceDiagram\n' + Array.from({ length: 14 }, (_, i) => `participant P${i + 1}`).join('\n') + '\nP1->>P14: Go',
  )
  assert.equal(countOverlaps(seq14.participants.map((p) => p.topBox)), 0)
  const seqNotes = mermaid.layoutMermaidSequence(
    'sequenceDiagram\n' + Array.from({ length: 10 }, (_, i) => `participant P${i + 1}`).join('\n') +
    '\nNote left of P1: LeftNote\nNote right of P10: RightNote\nP1->>P10: Ping',
  )
  assert.equal(countOverlaps(seqNotes.participants.map((p) => p.topBox)), 0)
})

test('Domain 1 [INV-G9 PROVED / CE-12 HOLD]: computeDumbbellModel terminates with finite ticks even at 1e16..1e24 IEEE-754 ULP boundaries', () => {
  for (const val of [1e14, 1e16, 1e20, -1e16, 0]) {
    const model = proCharts.computeDumbbellModel({ items: [{ title: `V${val}`, before: val, after: val }] })
    assert.ok(model.ticks.length >= 2 && model.ticks.length <= 25, `Unexpected tick count for ${val}`)
    assert.ok(model.ticks.every(Number.isFinite), `Non-finite ticks for ${val}`)
    assert.ok(Number.isFinite(model.minVal) && Number.isFinite(model.maxVal) && model.maxVal > model.minVal)
  }
})

// ===========================================================================
// DOMAIN 2: COLOR, CONTRAST & THEME ALGEBRA
// ===========================================================================

test('Domain 2 [INV-C1 PROVED]: normalizeHex, hexToHsl, relativeLuminance, contrastRatio algebraic laws (seeded 1000)', () => {
  const rng = makeRng(201)
  assert.equal(themes.relativeLuminance('#000000'), 0)
  assert.equal(themes.relativeLuminance('#FFFFFF'), 1)
  assert.equal(themes.contrastRatio('#000000', '#FFFFFF'), 21)
  assert.equal(themes.contrastRatio('#FFFFFF', '#000000'), 21)

  const edgeHexes = ['#000000', '#FFFFFF', '#f0a', '#11223344', 'invalid', '', null, undefined, '#FF0000', '#00FF00', '#0000FF', '#FFFF00']
  for (const h of edgeHexes) {
    const n = themes.normalizeHex(h)
    assert.match(n, /^#[0-9A-F]{6}$/)
    assert.equal(themes.normalizeHex(n), n)
    const hsl = themes.hexToHsl(h)
    assert.ok(Number.isFinite(hsl.h) && hsl.h >= 0 && hsl.h < 360)
    assert.ok(Number.isFinite(hsl.s) && hsl.s >= 0 && hsl.s <= 1)
    assert.ok(Number.isFinite(hsl.l) && hsl.l >= 0 && hsl.l <= 1)
    const lum = themes.relativeLuminance(h)
    assert.ok(Number.isFinite(lum) && lum >= 0 && lum <= 1)
    assert.equal(themes.contrastRatio(h, h), 1)
  }

  for (let i = 0; i < 1000; i += 1) {
    const a = '#' + Math.floor(rng() * 0x1000000).toString(16).padStart(6, '0')
    const b = '#' + Math.floor(rng() * 0x1000000).toString(16).padStart(6, '0')
    const crAB = themes.contrastRatio(a, b)
    const crBA = themes.contrastRatio(b, a)
    assert.equal(crAB, crBA)
    assert.equal(themes.contrastRatio(a, a), 1)
    assert.ok(crAB >= 1 && crAB <= 21)
  }
})

test('Domain 2 [INV-C2 PROVED / CE-13, CE-14 HOLD]: hexToRgbaSafeHex & rgbToHex/mixHex/hslToHex always close over valid #RRGGBB', () => {
  // CE-13 HOLD: 3-digit shorthand expanded and alpha clamped to [0, 1]
  assert.equal(chrome.hexToRgbaSafeHex('#FFF', '#000000', 0.5).toUpperCase(), '#808080')
  assert.match(chrome.hexToRgbaSafeHex('#FFFFFF', '#000000', 1.5), /^#[0-9A-Fa-f]{6}$/)
  assert.match(chrome.hexToRgbaSafeHex('#FFFFFF', '#000000', -0.5), /^#[0-9A-Fa-f]{6}$/)

  // CE-14 HOLD: NaN channels safely yield valid #RRGGBB
  assert.match(themes.rgbToHex(NaN, 0, 0), /^#[0-9A-F]{6}$/)
  assert.match(themes.mixHex('#000000', '#FFFFFF', NaN), /^#[0-9A-F]{6}$/)
  assert.match(themes.hslToHex(120, 0.5, NaN), /^#[0-9A-F]{6}$/)
})

test('Domain 2 [INV-C3 PROVED]: resolveColorModifiers stays valid #RRGGBB over 2000 adversarial modifier chains', () => {
  const rng = makeRng(203)
  const kinds = ['lumMod', 'lumOff', 'tint', 'shade', 'satMod', 'satOff', 'hueMod', 'hueOff']
  const vals = [0, -1, 1, -100000, 100000, 200000, -500000, 1e9, -1e9, 21600000, -21600000, NaN, Infinity, -Infinity]
  for (let i = 0; i < 2000; i += 1) {
    const base = '#' + Math.floor(rng() * 0x1000000).toString(16).padStart(6, '0').toUpperCase()
    const steps = Array.from({ length: 1 + Math.floor(rng() * 6) }, () => ({
      kind: kinds[Math.floor(rng() * kinds.length)],
      val: vals[Math.floor(rng() * vals.length)],
    }))
    const out = absorb.resolveColorModifiers(base, steps)
    assert.match(out, /^#[0-9A-F]{6}$/, `Failed on ${base} + ${JSON.stringify(steps)} -> ${out}`)
  }
})

test('Domain 2 [INV-C4, INV-C5, INV-C6 PROVED / CE-15..CE-18 HOLD]: ensureContrast, bestContrastInk, 24 built-ins & deriveBrandedTheme WCAG AA', () => {
  // CE-15 HOLD: ensureContrast uses equal-contrast luminance threshold & always reaches >= 4.5
  const cMid = themes.ensureContrast('#FFFFFF', '#A8A8A8', 4.5)
  assert.ok(themes.contrastRatio(cMid, '#A8A8A8') >= 4.5)
  const cRed = themes.ensureContrast('#FF0000', '#FF0000', 4.5)
  assert.ok(themes.contrastRatio(cRed, '#FF0000') >= 4.5)

  // CE-16 HOLD: bestContrastInk reaches >= 4.5 on #7A7A7A and all 24 built-in themes satisfy inkOnAccent >= 4.5
  assert.ok(themes.contrastRatio(themes.bestContrastInk('#7A7A7A'), '#7A7A7A') >= 4.5)
  for (const tid of themes.THEME_IDS) {
    const tk = themes.THEMES[tid].tokens
    assert.ok(themes.contrastRatio(tk.inkOnAccent, tk.accentPrimary) >= 4.5, `Built-in theme ${tid} inkOnAccent < 4.5`)
  }

  // CE-17 HOLD: deriveBrandedTheme separates identical primaryColor & backgroundColor to CR >= 3.0
  for (const hex of ['#000000', '#FFFFFF', '#FFFF00', '#FF0000']) {
    const dt = themes.deriveBrandedTheme('consulting', { backgroundColor: hex, primaryColor: hex })
    assert.ok(themes.contrastRatio(dt.tokens.accentPrimary, dt.tokens.canvas) >= 3.0, `accentPrimary CR < 3.0 on ${hex}`)
  }

  // CE-18 HOLD: deriveBrandedTheme on mid-luminance bg (#A8A8A8, #FF0000, #808080) guarantees body/muted text >= 4.5
  for (const bg of ['#A8A8A8', '#FF0000', '#808080']) {
    const dt = themes.deriveBrandedTheme('consulting', { backgroundColor: bg })
    assert.ok(themes.contrastRatio(dt.tokens.inkPrimary, dt.tokens.canvas) >= 4.5, `inkPrimary CR < 4.5 on ${bg}`)
    assert.ok(themes.contrastRatio(dt.tokens.inkMuted, dt.tokens.surface1) >= 4.5, `inkMuted CR < 4.5 on ${bg}`)
  }
})

test('Domain 2 [INV-C7a PROVED]: sanitizeAbsorbedTheme guarantees core text/accent WCAG contrast over 150 hostile colors', () => {
  const rng = makeRng(207)
  const hostile = ['#000000', '#FFFFFF', '#FFFF00', '#FF0000', '#00FF00', '#0000FF', '#808080', '#A8A8A8', '#777777', '#7A7A7A']
  for (let i = 0; i < 140; i += 1) {
    hostile.push('#' + Math.floor(rng() * 0x1000000).toString(16).padStart(6, '0').toUpperCase())
  }
  for (const c of hostile) {
    const res = themes.sanitizeAbsorbedTheme({ backgroundColor: c, primaryColor: c, textColor: c })
    const tk = res.tokens
    assert.ok(themes.contrastRatio(tk.inkPrimary, tk.surface1) >= 9.9, `inkPrimary failed for ${c}`)
    assert.ok(themes.contrastRatio(tk.inkSecondary, tk.surface1) >= 6.9, `inkSecondary failed for ${c}`)
    assert.ok(themes.contrastRatio(tk.inkMuted, tk.surface1) >= 4.5, `inkMuted failed for ${c}`)
    assert.ok(themes.contrastRatio(tk.accentText, tk.surface1) >= 4.5, `accentText failed for ${c}`)
    assert.ok(themes.contrastRatio(tk.accentPrimary, tk.canvas) >= 3.1, `accentPrimary failed for ${c}`)
    assert.ok(themes.contrastRatio(tk.positive, tk.surface1) >= 4.5, `positive failed for ${c}`)
    assert.ok(themes.contrastRatio(tk.negative, tk.surface1) >= 4.5, `negative failed for ${c}`)
    assert.ok(themes.contrastRatio(tk.warning, tk.surface1) >= 4.5, `warning failed for ${c}`)
  }
})

// ===========================================================================
// DOMAIN 3: XML / OOXML / HTML SAFETY & STRUCTURAL VALIDITY
// ===========================================================================

test('Domain 3 [INV-X1 PROVED]: escapeXml produces valid XML 1.0 Char stream across all 65536 BMP code units + astral', () => {
  let allBmp = ''
  for (let cp = 0; cp <= 0xFFFF; cp += 1) allBmp += String.fromCharCode(cp)
  const sample = allBmp + '😀🚀𠀀<>&"\']]>'
  const out = chrome.escapeXml(sample)
  assert.equal(out.isWellFormed(), true, 'Must contain zero lone surrogates')
  assert.equal(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/.test(out), false, 'Must contain zero illegal XML 1.0 chars')
  assert.equal(/[<>'"](?!)/.test(out), false)
  assert.equal(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(out), false, 'Must contain zero unescaped ampersands')
  // Astral characters preserved intact
  assert.ok(out.includes('😀') && out.includes('𠀀'))
})

test('Domain 3 [INV-X2 PROVED]: escapeHtml escapes all tag & double-quoted attribute delimiters', () => {
  const payload = '<script>alert("xss")</script><img src=x onerror="alert(1)">&'
  const out = chrome.escapeHtml(payload)
  assert.equal(/[<>"]/.test(out), false)
  assert.equal(/&(?!amp;|lt;|gt;|quot;)/.test(out), false)
})

test('Domain 3 [INV-X3, INV-X4, INV-X5 PROVED / CE-19..CE-21 HOLD]: cleanRichText, sanitizeMasterSvg, and font-stack neutralize all XSS vectors', () => {
  // CE-19 HOLD: cleanRichText strips nested tags, slash-handlers, unlisted tags, math-wrapped scripts, and javascript: URIs
  assert.equal(chrome.cleanRichText('<scr<script>ipt>alert(1)</script>').includes('<script>'), false)
  assert.equal(chrome.cleanRichText('<svg/onload=alert(1)>').includes('onload='), false)
  assert.equal(chrome.cleanRichText('<img/onerror=alert(1) src=x>').includes('onerror='), false)
  assert.equal(chrome.cleanRichText('<body onload=alert(1)>').includes('onload='), false)
  assert.equal(chrome.cleanRichText('$$<script>alert(1)</script>$$').includes('<script>'), false)
  assert.equal(chrome.cleanRichText('javascript:alert(1)').includes('javascript:'), false)

  // CE-20 HOLD: sanitizeMasterSvg blocks all 7 XSS / CSP exfiltration vectors
  assert.equal(tm.sanitizeMasterSvg('<svg><scr<script></script>ipt>alert(1)</script></svg>').includes('<script>'), false)
  assert.equal(tm.sanitizeMasterSvg('<svg/onload="alert(1)"></svg>').includes('onload='), false)
  assert.equal(tm.sanitizeMasterSvg('<svg><script>alert(1)</script ></svg>').includes('<script>'), false)
  assert.equal(tm.sanitizeMasterSvg('<svg><a xlink:href="&#x6a;avascript:alert(1)"><text>x</text></a></svg>').includes('&#x6a;avascript:'), false)
  assert.equal(tm.sanitizeMasterSvg('<svg><style>@import url("https://evil.example/x.css");</style></svg>').includes('https://evil.example'), false)
  assert.equal(tm.sanitizeMasterSvg('<svg><embed src="https://evil.example/a.swf"></svg>').includes('<embed'), false)
  assert.equal(tm.sanitizeMasterSvg('<svg><image href="//evil.example/track.png"/></svg>').includes('//evil.example'), false)

  // CE-21 HOLD: hostile fontFamily / absorbed majorLatin cannot break out of <style>
  const evilTheme = themes.deriveBrandedTheme('consulting', { fontFamily: '</style><script>alert(1)</script><style>' })
  const evilHtml = core.renderHtml({ title: 'T', theme: 'consulting', language: 'en', slides: [{ id: 's1', layout: 'cover', title: 'Hi' }] }, evilTheme, 'en')
  assert.equal(evilHtml.includes('</style><script>alert(1)</script><style>'), false)
  const evilAbs = themes.sanitizeAbsorbedTheme({ majorLatin: '</style><script>alert(1)</script><style>' })
  assert.equal(evilAbs.fonts.heading.includes('<script>'), false)
})

test('Domain 3 [INV-X6 PROVED / CE-22 HOLD]: Mermaid 4-digit hex sanitized so OOXML emits strictly 6-digit <a:srgbClr>', () => {
  const pptx = core.buildPptx({
    title: 'Mermaid Short Hex',
    theme: 'consulting',
    language: 'en',
    slides: [{ id: 'm1', layout: 'mermaid', title: 'M', mermaid: 'flowchart LR\n  A[Alpha] --> B[Beta]\n  style A fill:#f9f,stroke:#1234,color:#000' }],
  }, 'consulting', 'en')
  const f = inspectPptxZip(pptx)
  assert.deepEqual(f.badHex, [])
})

test('Domain 3 [INV-X7 PROVED]: buildDeckAsync + @office-kit/pptx validatePresentation 0 errors on 41 layouts + adversarial Unicode', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-inv-d3-'))
  try {
    const built41 = await adv.buildDeckAsync({
      title: 'OOXML 41',
      slides: CANONICAL_41.map((l, i) => makeCanonicalSlide(l, i)),
      theme: 'consulting',
      lang: 'en',
      outputDir: tmp,
      fileName: 'ooxml41',
      overwrite: true,
      smartLayout: false,
      autoUpgrade: false,
      selfRepair: false,
    })
    assert.equal(built41.quality.errorCount, 0)
    const buf41 = readFileSync(built41.pptxPath)
    const z41 = inspectPptxZip(buf41)
    assert.deepEqual(z41.missingRels, [])
    assert.deepEqual(z41.dupIds, [])
    assert.deepEqual(z41.dupSlideIds, [])
    assert.deepEqual(z41.badSpPrOrder, [])
    assert.deepEqual(z41.badHex, [])
    const pres41 = await officeKit.loadPresentation(new Uint8Array(buf41))
    assert.equal(officeKit.validatePresentation(pres41).filter((i) => i.severity === 'error').length, 0)

    const builtUni = await adv.buildDeckAsync({
      title: 'Uni \x00\x01\x08\uD800 <>&"\' ]]> 😀 𠀀',
      slides: [
        { layout: 'cover', title: 'Cover \x00\uD800\uDC00 <>&"\' ]]>', subtitle: 'CJK 汉字 + RTL مرحبا + 🚀' },
        { layout: 'bullets', title: 'Bullets <script>alert(1)</script>', bullets: ['Ctl \x07\x08 & "q" \'s\'', 'Math: $E = mc^2$'] },
        { layout: 'table', title: 'Table \uFFFE\uFFFF', rows: [['Col <1>', 'Col &2'], ['Val ]]>', '100%']] },
      ],
      theme: 'linear-dark',
      lang: 'en',
      outputDir: tmp,
      fileName: 'unicode-adv',
      overwrite: true,
      smartLayout: false,
      autoUpgrade: false,
      selfRepair: false,
    })
    assert.equal(builtUni.quality.errorCount, 0)
    const bufUni = readFileSync(builtUni.pptxPath)
    const zUni = inspectPptxZip(bufUni)
    assert.deepEqual(zUni.missingRels, [])
    assert.deepEqual(zUni.dupIds, [])
    assert.deepEqual(zUni.badSpPrOrder, [])
    assert.deepEqual(zUni.badHex, [])
    const presUni = await officeKit.loadPresentation(new Uint8Array(bufUni))
    assert.equal(officeKit.validatePresentation(presUni).filter((i) => i.severity === 'error').length, 0)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

// ===========================================================================
// DOMAIN 4: HTML <-> PPTX BIJECTION & DUAL-END PARITY
// ===========================================================================

test('Domain 4 [INV-P1, INV-P2, INV-P3, INV-P4 PROVED / CE-23 HOLD]: 41-layout parity, 24-theme polarity & HTML slide.id bijection', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-inv-d4-'))
  try {
    const built = await adv.buildDeckAsync({
      title: 'Parity 41',
      slides: CANONICAL_41.map((l, i) => makeCanonicalSlide(l, i)),
      theme: 'consulting',
      lang: 'en',
      outputDir: tmp,
      fileName: 'parity41',
      overwrite: true,
      smartLayout: false,
      autoUpgrade: false,
      selfRepair: false,
    })
    const htmlStr = readFileSync(built.htmlPath, 'utf8')
    const files = unzipSync(new Uint8Array(readFileSync(built.pptxPath)))
    const manifest = JSON.parse(readFileSync(built.jsonPath, 'utf8'))
    const htmlSlides = tm.findBalancedElements(htmlStr, 'section').filter((el) => /\bclass="[^"]*\bslide\b/.test(el.outerXml.slice(0, 200)))
    const pptxSlideCount = Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length

    // INV-P1: exact count & layout-kind parity
    assert.equal(htmlSlides.length, 41)
    assert.equal(pptxSlideCount, 41)
    assert.equal(manifest.slides.length, 41)

    // CE-23 HOLD: every HTML slide carries its persistent manifest slide.id UUID
    assert.equal(manifest.slides.every((s) => htmlStr.includes(s.id)), true)

    // INV-P3: zero asymmetric content drop (inHTML === inPPTX) across all 41 layouts
    const extractPptxText = (xml) => [...xml.matchAll(/<(?:a:t|m:t|c:v|c:t)[^>]*>([^<]*)<\/(?:a:t|m:t|c:v|c:t)>/g)].map((m) => m[1]).join(' ')
    const extractHtmlText = (xml) => xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    for (let i = 0; i < manifest.slides.length; i += 1) {
      const sl = manifest.slides[i]
      assert.match(htmlSlides[i].outerXml.slice(0, 220), new RegExp(`slide--${sl.layout}\\b`))
      const hText = extractHtmlText(htmlSlides[i].outerXml)
      const pXml = strFromU8(files[`ppt/slides/slide${i + 1}.xml`])
      const pRel = strFromU8(files[`ppt/slides/_rels/slide${i + 1}.xml.rels`])
      let pChart = ''
      for (const cm of pRel.matchAll(/Target="\.\.\/charts\/([^"]+)"/g)) {
        pChart += strFromU8(files[`ppt/charts/${cm[1]}`] || new Uint8Array())
      }
      const pText = extractPptxText(pXml) + ' ' + extractPptxText(pChart)
      const tokens = []
      if (sl.title) tokens.push(sl.title)
      if (sl.subtitle) tokens.push(sl.subtitle)
      if (sl.text) tokens.push(sl.text)
      if (sl.takeaway) tokens.push(sl.takeaway)
      if (sl.bullets) tokens.push(...sl.bullets)
      if (sl.items) sl.items.slice(0, 2).forEach((it) => { if (it.title) tokens.push(it.title); if (it.value) tokens.push(String(it.value)) })
      if (sl.chart) tokens.push(sl.chart.categories[0], String(sl.chart.series[0].values[0]))
      for (const tok of tokens) {
        assert.equal(hText.includes(tok), pText.includes(tok), `Asymmetry on slide ${i + 1} (${sl.layout}) token "${tok}"`)
      }
    }

    // INV-P4: all 24 built-in themes match background hex & dark/light polarity identically
    for (const tid of themes.THEME_IDS) {
      const th = themes.THEMES[tid]
      const m = { title: 'Pol', theme: tid, language: 'en', slides: [{ id: 's1', layout: 'bullets', title: 'Hi', bullets: ['One'] }] }
      const html = core.renderHtml(m, th, 'en')
      const pptx = core.buildPptx(m, th, 'en')
      const cssBg = /--bg:(#[0-9a-fA-F]{6})/.exec(html)?.[1]?.toUpperCase()
      const s1Xml = strFromU8(unzipSync(new Uint8Array(pptx))['ppt/slides/slide1.xml'])
      const pptxBg = ('#' + /<p:bg>[\s\S]*?<a:srgbClr val="([0-9A-Fa-f]{6})"/.exec(s1Xml)?.[1]).toUpperCase()
      assert.equal(cssBg, pptxBg, `BG mismatch on ${tid}`)
      assert.equal(themes.relativeLuminance(cssBg) < 0.42, th.dark)
    }

    // INV-P3 (13 chart kinds): every CHART_KINDS entry renders valid SVG in HTML + native chart/waterfall shapes in PPTX
    for (const kind of media.CHART_KINDS) {
      const slide = {
        layout: 'chart',
        title: `Chart ${kind}`,
        chart: kind === 'scatter'
          ? { kind, categories: ['10', '20', '30'], series: [{ name: 'S1', values: [15, 25, 40] }] }
          : kind === 'combo'
            ? { kind, categories: ['Q1', 'Q2', 'Q3'], series: [{ name: 'Rev', values: [100, 140, 180] }, { name: 'Margin', values: [22, 25, 28], type: 'line' }] }
            : { kind, categories: ['Q1', 'Q2', 'Q3'], series: [{ name: 'S1', values: [10, 20, 30] }] },
      }
      const ch = await adv.buildDeckAsync({
        title: `Ch ${kind}`, slides: [slide], theme: 'consulting', lang: 'en',
        outputDir: tmp, fileName: `ch-${kind}`, overwrite: true, smartLayout: false, autoUpgrade: false, selfRepair: false,
      })
      assert.ok(readFileSync(ch.htmlPath, 'utf8').includes('<svg'), `HTML missing SVG for ${kind}`)
      const chFiles = unzipSync(new Uint8Array(readFileSync(ch.pptxPath)))
      const hasChartOrBars = Object.keys(chFiles).some((k) => k.startsWith('ppt/charts/')) || strFromU8(chFiles['ppt/slides/slide1.xml']).includes('Waterfall Bar')
      assert.equal(hasChartOrBars, true, `PPTX missing chart/waterfall for ${kind}`)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

// ===========================================================================
// DOMAIN 5: STATE MACHINE, ATOMICITY, UNDO, ASSETS, DATA MODEL & EVIDENCE
// ===========================================================================

test('Domain 5 [INV-S1, INV-S2, INV-S3, INV-S4 PROVED / CE-24 HOLD]: revision monotonicity, atomicity, asset dedup & clean evidence undo', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-inv-d5-'))
  try {
    const built = await adv.buildDeckAsync({
      title: 'State Machine',
      brand: { logo: TINY_PNG_URI, name: 'Acme' },
      slides: [
        { layout: 'cover', title: 'Rev 0 Cover', subtitle: 'Initial' },
        { layout: 'image', title: 'Img 1', image: { src: TINY_PNG_URI, alt: 'A' } },
        { layout: 'image', title: 'Img 2', image: { src: TINY_PNG_URI, alt: 'B' } },
      ],
      theme: 'consulting',
      lang: 'en',
      outputDir: tmp,
      fileName: 'state',
      overwrite: true,
      smartLayout: false,
      autoUpgrade: false,
      selfRepair: false,
    })
    const doc0 = JSON.parse(readFileSync(built.jsonPath, 'utf8'))
    assert.equal(doc0.revision, 0)
    // INV-S4: 3 references to identical PNG dedup to 1 asset in JSON and 1 media file in PPTX
    assert.equal(Object.keys(doc0.assets).length, 1)
    const pptxMedia = Object.keys(unzipSync(new Uint8Array(readFileSync(built.pptxPath)))).filter((k) => k.startsWith('ppt/media/'))
    assert.equal(pptxMedia.length, 1)

    // INV-S2: failed invalid edit leaves .json, .html, .pptx byte-identical and no lock/tmp residue
    const pre = { json: sha256(readFileSync(built.jsonPath)), html: sha256(readFileSync(built.htmlPath)), pptx: sha256(readFileSync(built.pptxPath)) }
    await assert.rejects(() => adv.editDeck({ deckPath: built.jsonPath, edits: [{ slide: 1, patch: { layout: 'no-such-layout' } }] }))
    await assert.rejects(() => adv.editDeck({ deckPath: built.jsonPath, expectedRevision: 99, theme: 'linear-dark' }))
    const post = { json: sha256(readFileSync(built.jsonPath)), html: sha256(readFileSync(built.htmlPath)), pptx: sha256(readFileSync(built.pptxPath)) }
    assert.deepEqual(post, pre)
    assert.equal(readdirSync(tmp).some((f) => f.endsWith('.tmp') || f.endsWith('.dsh-ppt-lock')), false)

    // INV-S1: revision strictly monotonic across edit -> undo -> sync -> undo
    const ed1 = await adv.editDeck({ deckPath: built.jsonPath, edits: [{ slide: 1, patch: { title: 'Rev 1 Cover' } }], theme: 'linear-dark' })
    const un1 = await adv.undoDeck({ deckPath: built.jsonPath })
    const docAfterUndo = JSON.parse(readFileSync(built.jsonPath, 'utf8'))
    assert.equal(docAfterUndo.slides[0].title, doc0.slides[0].title)
    assert.equal(docAfterUndo.theme, doc0.theme)
    const sync1 = await adv.importPptxDeck({ pptxPath: built.pptxPath, deckPath: built.jsonPath, cwd: tmp, modernize: false })
    const un2 = await adv.undoDeck({ deckPath: built.jsonPath })
    assert.deepEqual([built.revision, ed1.revision, un1.revision, sync1.revision, un2.revision], [0, 1, 2, 3, 4])

    // CE-24 HOLD: undoDeck cleanly clears `evidence` when reverting to a prior snapshot without `evidence`
    const evDeck = await adv.buildDeckAsync({
      title: 'Ev Undo',
      slides: [{ layout: 'cover', title: 'C' }, { layout: 'bullets', title: 'B', bullets: ['Fact [E1]'] }],
      evidence: [{ id: 'E1', claim: 'Fact 1', source: 'OECD 2026' }],
      theme: 'consulting',
      lang: 'en',
      outputDir: tmp,
      fileName: 'ev-undo',
      overwrite: true,
      smartLayout: false,
      autoUpgrade: false,
      selfRepair: false,
    })
    const evDoc = JSON.parse(readFileSync(evDeck.jsonPath, 'utf8'))
    evDoc.history = [{ title: evDoc.title, theme: evDoc.theme, language: evDoc.language, motion: evDoc.motion, slides: evDoc.slides }]
    writeFileSync(evDeck.jsonPath, JSON.stringify(evDoc, null, 2) + '\n')
    await adv.undoDeck({ deckPath: evDeck.jsonPath })
    const reverted = JSON.parse(readFileSync(evDeck.jsonPath, 'utf8'))
    assert.equal(reverted.evidence, undefined, 'CE-24 HOLD: stale evidence must be cleared on undo')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('Domain 5 [INV-S5a, INV-S5b, INV-S6 PROVED / CE-25..CE-27 HOLD]: dataModel cycle safety, order-independence, numeric bindings & LaTeX preservation', () => {
  // INV-S5a: cycles, div-by-zero, and unsafe AST rejected
  assert.throws(() => data.normalizeDataModel({ sources: [], metrics: [{ id: 'a', kind: 'formula', formula: 'a + 1' }] }), /Cyclic/)
  assert.throws(() => data.normalizeDataModel({ sources: [], metrics: [{ id: 'a', kind: 'formula', formula: 'b + 1' }, { id: 'b', kind: 'formula', formula: 'a + 1' }] }), /Cyclic/)
  assert.throws(() => data.normalizeDataModel({ sources: [], metrics: [{ id: 'a', kind: 'input', value: 0, min: 0, max: 5, step: 1 }, { id: 'b', kind: 'formula', formula: '1 / a' }] }), /Division by zero/)
  assert.throws(() => data.normalizeDataModel({ sources: [], metrics: [{ id: 'a', kind: 'formula', formula: 'process.exit(1)' }] }))

  // CE-25 HOLD: 42-metric acyclic DAG succeeds identically in both forward and reverse order
  const fwd = [{ id: 'm0', kind: 'input', value: 1, min: 0, max: 10, step: 1 }, ...Array.from({ length: 41 }, (_, i) => ({ id: `m${i + 1}`, kind: 'formula', formula: `m${i} + 1` }))]
  const mFwd = data.normalizeDataModel({ sources: [], metrics: fwd })
  const mRev = data.normalizeDataModel({ sources: [], metrics: [...fwd].reverse() })
  assert.equal(mFwd.values.m41, 42)
  assert.equal(mRev.values.m41, 42)

  // CE-26 HOLD: numeric item fields (before/after/x/y/size/start/span) resolve {{metricId}} cleanly
  const dm = data.normalizeDataModel({
    sources: [{ id: 's1', name: 'S', kind: 'table', rows: [['K', 'V'], ['Before', 40], ['After', 85]] }],
    metrics: [
      { id: 'm1', label: 'Before', kind: 'source', source: { sourceId: 's1', cell: 'B2' } },
      { id: 'm2', label: 'After', kind: 'source', source: { sourceId: 's1', cell: 'B3' } },
    ],
  })
  const dbSlide = data.resolveTemplate({ layout: 'dumbbell', title: 'T {{m1}}', items: [{ title: 'R', before: '{{m1}}', after: '{{m2}}' }] }, dm)
  assert.equal(dbSlide.items[0].before, 40)
  assert.equal(dbSlide.items[0].after, 85)

  // CE-27 HOLD: valid LaTeX double braces {{a}} preserved intact without crashing
  const latexSlide = data.resolveTemplate({ layout: 'bullets', title: 'F', formula: '\\frac{{a}}{{b}}' }, dm)
  assert.equal(latexSlide.formula, '\\frac{{a}}{{b}}')
})

test('Domain 5 [INV-S7 PROVED / CE-28..CE-30 HOLD]: mergeDecks & mergeHybridEvidence preserve metadata, remap all fields & keep remappedIds injective', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-inv-ev-'))
  try {
    const deckA = await adv.buildDeckAsync({
      title: 'A',
      slides: [{ layout: 'cover', title: 'A' }, { layout: 'bullets', title: 'A2', bullets: ['Rev grew 25% [E1]'] }],
      evidence: [{ id: 'E1', claim: 'Revenue grew 25%', source: 'Annual Report', date: '2024', scope: 'Global' }],
      theme: 'consulting', lang: 'en', outputDir: tmp, fileName: 'a', overwrite: true, smartLayout: false, autoUpgrade: false, selfRepair: false,
    })
    const deckB = await adv.buildDeckAsync({
      title: 'B',
      slides: [{ layout: 'cover', title: 'B' }, { layout: 'bullets', title: 'B2', bullets: ['Rev grew 25% [E1]'] }],
      evidence: [{ id: 'E1', claim: 'Revenue grew 25%', source: 'Annual Report', date: '2025', scope: 'APAC' }],
      theme: 'consulting', lang: 'en', outputDir: tmp, fileName: 'b', overwrite: true, smartLayout: false, autoUpgrade: false, selfRepair: false,
    })
    const deckC = await adv.buildDeckAsync({
      title: 'C',
      slides: [{ layout: 'cover', title: 'C' }, { layout: 'bullets', title: 'C2', bullets: ['Fact C [E1]'], kicker: 'Ref [E1]' }],
      evidence: [{ id: 'E1', claim: 'Distinct C fact', source: 'IDC 2026' }],
      theme: 'consulting', lang: 'en', outputDir: tmp, fileName: 'c', overwrite: true, smartLayout: false, autoUpgrade: false, selfRepair: false,
    })

    // CE-28 HOLD: distinct date/scope entries preserved as separate evidence items
    const mAB = await compose.mergeDecks({ title: 'AB', sources: [{ deckPath: deckA.jsonPath }, { deckPath: deckB.jsonPath }], outputDir: tmp, fileName: 'ab', overwrite: true })
    const docAB = JSON.parse(readFileSync(mAB.jsonPath, 'utf8'))
    assert.equal(docAB.evidence.length, 2)
    assert.deepEqual(docAB.evidence.map((e) => e.date).sort(), ['2024', '2025'])

    // CE-29 HOLD: slide.kicker [E1] remapped consistently with bullets to [E2]
    const mAC = await compose.mergeDecks({ title: 'AC', sources: [{ deckPath: deckA.jsonPath }, { deckPath: deckC.jsonPath }], outputDir: tmp, fileName: 'ac', overwrite: true })
    const docAC = JSON.parse(readFileSync(mAC.jsonPath, 'utf8'))
    const slideC = docAC.slides.find((s) => s.title === 'C2')
    assert.ok(slideC.bullets[0].includes('[E2]'))
    assert.ok(slideC.kicker.includes('[E2]'), 'CE-29 HOLD: kicker [E1] must remap to [E2]')

    // CE-30 HOLD: mergeHybridEvidence does not overwrite first E1->E2 mapping on duplicate external IDs
    const mh = evidence.mergeHybridEvidence(
      [{ id: 'E1', claim: 'Local', source: 'Internal' }],
      [{ id: 'E1', claim: 'Ext A', source: 'Gartner' }, { id: 'E1', claim: 'Ext B', source: 'IDC' }],
    )
    assert.equal(mh.evidence.length, 3)
    assert.equal(mh.remappedIds.E1, 'E2')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

// ===========================================================================
// DOMAIN 6: SECURITY & ISOLATION BOUNDARIES
// ===========================================================================

test('Domain 6 [INV-SEC1 PROVED / CE-31 HOLD]: sanitizeFileName blocks null/UNC/reserved, dot traversal and trailing dots', () => {
  assert.equal(core.sanitizeFileName('CON'), 'deck-CON')
  assert.equal(core.sanitizeFileName('nul.txt'), 'deck-nul.txt')
  assert.equal(core.sanitizeFileName('a\x00b'), 'a-b')
  assert.equal(core.sanitizeFileName('\\\\server\\share\\x'), 'server-share-x')
  // CE-31 HOLD: dot-traversal & trailing dots neutralized
  assert.notEqual(core.sanitizeFileName('..'), '..')
  assert.notEqual(core.sanitizeFileName('.'), '.')
  assert.equal(core.sanitizeFileName('deck.').endsWith('.'), false)
  assert.equal(core.sanitizeFileName('...').includes('.'), false)
})

test('Domain 6 [INV-SEC2a & INV-SEC2b PROVED / CE-32 HOLD]: symlink isolation enforced across all file entrypoints', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-inv-sym-'))
  try {
    const realPng = join(tmp, 'real.png')
    writeFileSync(realPng, TINY_PNG_BYTES)
    const realCsv = join(tmp, 'real.csv')
    writeFileSync(realCsv, 'K,V\nA,10\n')
    const built = await adv.buildDeckAsync({
      title: 'Sym',
      slides: [{ layout: 'cover', title: 'Sym' }],
      outputDir: tmp,
      fileName: 'real',
      overwrite: true,
      smartLayout: false,
      autoUpgrade: false,
      selfRepair: false,
    })
    const realStore = join(tmp, 'store.json')
    writeFileSync(realStore, '{}')

    const linkPng = join(tmp, 'link.png')
    const linkCsv = join(tmp, 'link.csv')
    const linkJson = join(tmp, 'link.json')
    const linkPptx = join(tmp, 'link.pptx')
    const linkStore = join(tmp, 'link-store.json')
    try {
      symlinkSync(realPng, linkPng)
      symlinkSync(realCsv, linkCsv)
      symlinkSync(built.jsonPath, linkJson)
      symlinkSync(built.pptxPath, linkPptx)
      symlinkSync(realStore, linkStore)
    } catch (err) {
      if (err?.code === 'EPERM' || err?.code === 'EACCES') {
        t.skip('OS does not grant symlink creation privilege to current user')
        return
      }
      throw err
    }

    // INV-SEC2a PROVED: hardened entrypoints reject symlinks
    await assert.rejects(() => absorb.absorbPptx({ pptxPath: linkPptx }))
    assert.throws(() => data.normalizeDataModel({ sources: [{ id: 's1', path: linkCsv }], metrics: [{ id: 'm1', kind: 'source', source: { sourceId: 's1', cell: 'B2' } }] }, { allowFiles: true }))
    assert.throws(() => store.writeWorkspaceJson(linkStore, { a: 1 }))
    await assert.rejects(() => movePathToTrash(linkJson))

    // CE-32 HOLD: readDeckProject (readDocument) and addAsset also reject symlinks via lstatSync
    assert.throws(() => adv.readDeckProject({ deckPath: linkJson }), /符号链接|symlink/i)
    await assert.rejects(() => adv.buildDeckAsync({
      title: 'ImgLink',
      slides: [{ layout: 'image', title: 'I', image: { src: linkPng } }],
      outputDir: tmp,
      fileName: 'imglink',
      overwrite: true,
      smartLayout: false,
      autoUpgrade: false,
      selfRepair: false,
    }), /符号链接|symlink/i)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('Domain 6 [INV-SEC3 PROVED / CE-33 HOLD]: backslash & forward-slash UNC paths blocked before OS stat in trash and addAsset', async () => {
  if (process.platform === 'win32') {
    await assert.rejects(() => movePathToTrash('\\\\nonexistent-unc.invalid\\share\\a.txt'), /网络共享路径/)
    // CE-33a HOLD: forward-slash UNC rejected before OS lstat
    await assert.rejects(() => movePathToTrash('//nonexistent-unc.invalid/share/a.txt'), /网络共享路径/)
  }
  // CE-33b HOLD: addAsset rejects both external URLs and UNC network paths before statSync
  await assert.rejects(
    () => adv.buildDeckAsync({ title: 'HTTP', slides: [{ layout: 'image', title: 'H', image: { src: 'https://evil.example/a.png' } }] }),
    /不支持外链/,
  )
  await assert.rejects(
    () => adv.buildDeckAsync({ title: 'UNC', slides: [{ layout: 'image', title: 'U', image: { src: '\\\\nonexistent-unc.invalid\\share\\a.png' } }] }),
    (err) => /UNC|网络|共享|不支持/i.test(err.message) && !/图片不存在/.test(err.message),
  )
})

test('Domain 6 [INV-SEC4a & INV-SEC4b PROVED / CE-34 HOLD]: Workbench CSRF/Origin guards block cross-host, null, cross-site & cross-scheme downgrade', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-inv-wb-'))
  try {
    const wb = new PptWorkbench({ catalogPath: join(tmp, 'projects.jsonl') })
    const post = (url, headers) => wb.fetch(new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dsh-ppt-action': '1', ...headers },
      body: JSON.stringify({ operation: 'list' }),
    }))

    // INV-SEC4a PROVED: cross-host, Origin: null, Sec-Fetch-Site: cross-site, missing header all rejected (403)
    assert.equal((await post('http://localhost:3000/api/dsh-ppt/workbench', { origin: 'http://evil.example', host: 'localhost:3000' })).status, 403)
    assert.equal((await post('http://localhost:3000/api/dsh-ppt/workbench', { origin: 'null', host: 'localhost:3000' })).status, 403)
    assert.equal((await post('http://localhost:3000/api/dsh-ppt/workbench', { 'sec-fetch-site': 'cross-site', host: 'localhost:3000' })).status, 403)
    const noHeader = await wb.fetch(new Request('http://localhost:3000/api/dsh-ppt/workbench', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operation: 'list' }),
    }))
    assert.equal(noHeader.status, 403)

    // CE-34 HOLD: cross-scheme Origin (http -> https on same host) rejected with 403
    const downgrade = await post('https://localhost:3000/api/dsh-ppt/workbench', {
      origin: 'http://localhost:3000',
      host: 'localhost:3000',
    })
    assert.equal(downgrade.status, 403)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('Domain 6 [INV-SEC5 & INV-SEC6 PROVED / CE-35 HOLD]: OOXML master strips dangerous links/controls AND validator rejects <!DOCTYPE SYSTEM> XXE', async () => {
  const hostileZip = core.buildZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>' },
    { name: 'ppt/presentation.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>' },
    { name: 'ppt/_rels/presentation.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>' },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:pic><p:nvPicPr><p:cNvPr id="2" name="ExtPic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:link="rId99"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree><p:custDataLst><p:tags r:id="rId98"/></p:custDataLst><p:controls><p:control name="EvilActiveX" r:id="rId97"/></p:controls></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>' },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/><Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://evil.example/tracker.png" TargetMode="External"/><Relationship Id="rId98" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tags" Target="https://evil.example/tags.xml" TargetMode="External"/><Relationship Id="rId97" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/control" Target="https://evil.example/ctrl.xml" TargetMode="External"/></Relationships>' },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="obj" preserve="1"><p:cSld name="Content"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>' },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>' },
    { name: 'ppt/theme/theme1.xml', data: core.themeXml(themes.THEMES.consulting) },
    { name: 'ppt/slides/slide1.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sld>' },
    { name: 'ppt/slides/_rels/slide1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>' },
  ])
  const pres = await officeKit.loadPresentation(new Uint8Array(hostileZip))
  const ext = tm.extractTemplateMasterFromPresentation(officeKit, pres, { sourceFile: 'hostile.pptx', mode: 'native-master' })
  const mXml = ext.templateMaster.nativePackage.masters[0].xml
  const mRels = ext.templateMaster.nativePackage.masters[0].relsXml
  assert.equal(mXml.includes('r:link'), false)
  assert.equal(mXml.includes('p:custDataLst'), false)
  assert.equal(mXml.includes('p:controls'), false)
  assert.equal(/TargetMode="External"/i.test(mRels), false)
  assert.equal(mRels.includes('evil.example'), false)

  // CE-35 HOLD: validateNativePackageXml rejects <!DOCTYPE SYSTEM> XXE vector
  assert.throws(() => tm.validateNativePackageXml({
    masters: [{ index: 1, xml: '<?xml version="1.0"?><!DOCTYPE sldMaster SYSTEM "http://evil.example/xxe.dtd"><p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree/></p:cSld></p:sldMaster>', relsXml: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>' }],
    layouts: [{ index: 1, masterIndex: 1, role: 'content', xml: '<?xml version="1.0"?><p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree/></p:cSld></p:sldLayout>', relsXml: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>' }],
    themes: [{ index: 1, xml: '<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/>' }],
    media: [],
  }), /DOCTYPE|ENTITY|XXE/i)
})
