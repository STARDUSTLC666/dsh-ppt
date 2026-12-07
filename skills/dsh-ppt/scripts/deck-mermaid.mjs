/**
 * deck-mermaid.mjs —— dsh-ppt 的零依赖确定性 Mermaid 编译器：
 * 支持 Mode A（flowchart / graph TD/TB/BT/LR/RL，含 7+ 节点几何、subgraph 簇容器、链式/并发边与多线型标签）
 * 与 Mode B（sequenceDiagram，含 participant/actor、同步/异步/返回/终止消息、activate 激活条、Note 与 alt/loop/opt/par 组合片段）。
 *
 * 双后端同构输出：
 *   1. PPTX：100% 原生可编辑 PowerPoint 几何图形 <p:sp> 与真实锚点附着连接线 <p:cxnSp>（<a:stCxn> / <a:endCxn>，0=top,1=left,2=bottom,3=right）
 *   2. HTML：语义化响应式主题自适应矢量图 <svg class="deck-mermaid-svg">
 *
 * 零外部运行时依赖，仅使用 Node 内置模块。
 */

import { mixHex, relativeLuminance, bestContrastInk } from './deck-themes.mjs'
import { normalizeHex6 } from './deck-utils.mjs'
import { roundRectAdj, escapeHtml, measureEmWidth, computeTextFit, ooxmlConnector, createOoxmlCtx } from './deck-chrome.mjs'

const makeLru = (max = 128) => {
  const m = new Map()
  return (k, fn) => {
    if (m.has(k)) { const v = m.get(k); m.delete(k); m.set(k, v); return v }
    const v = fn()
    if (m.size >= max) m.delete(m.keys().next().value)
    m.set(k, v)
    return v
  }
}
const FLOW_AST_CACHE = makeLru(128), SEQ_AST_CACHE = makeLru(128), COMPILE_CACHE = makeLru(128), HTML_CACHE = makeLru(128)
const HEX_STRICT_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const validHex = (v) => { const s = String(v ?? '').trim(); return HEX_STRICT_RE.test(s) ? '#' + normalizeHex6(s) : '' }

// ---------------------------------------------------------------------------
// 1. 源码提取与模式自动识别
// ---------------------------------------------------------------------------

export function extractMermaidSource(slideOrText) {
  const raw = typeof slideOrText === 'string'
    ? slideOrText
    : slideOrText && typeof slideOrText === 'object'
      ? (typeof slideOrText.mermaid === 'string' && slideOrText.mermaid.trim() !== '' ? slideOrText.mermaid : typeof slideOrText.text === 'string' ? slideOrText.text : '')
      : ''
  let text = String(raw ?? '').replace(/\r\n?/g, '\n').trim()
  const fence = /^(`{3,}|~{3,})\s*(?:mermaid)?[ \t]*\n([\s\S]*?)\n\1\s*$/i.exec(text)
  if (fence) text = fence[2].trim()
  return text.replace(/%%\{[\s\S]*?\}%%/g, '').split('\n').map((ln) => ln.replace(/\s*%%.*$/, '')).filter((ln) => ln.trim() !== '').join('\n').trim()
}

export function detectMermaidMode(slideOrText, fallbackVariant = '') {
  const src = extractMermaidSource(slideOrText)
  const first = (src.split('\n')[0] ?? '').trim()
  if (/^sequenceDiagram\b/i.test(first)) return 'sequence'
  if (/^(?:flowchart|graph)\b/i.test(first)) return 'flowchart'
  const v = String(fallbackVariant ?? '').trim().toLowerCase()
  if (v === 'sequence' || v === 'sequencediagram') return 'sequence'
  return /(?:^|\n)\s*(?:participant|actor)\s+\S+/i.test(src) || /--?>>/.test(src) ? 'sequence' : 'flowchart'
}

// ---------------------------------------------------------------------------
// 2. Mode A：Mermaid Flowchart / Graph 词法与语法解析器
// ---------------------------------------------------------------------------

function unquoteMermaidText(raw) {
  let s = String(raw ?? '').trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1)
  return s.replace(/<br\s*\/?>/gi, '\n').replace(/\\n/g, '\n').split('\n')
    .map((p) => p.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]*)`/g, '$1').replace(/\s+/g, ' ').trim())
    .filter(Boolean).join('\n')
}

function splitBalanced(str, delim) {
  const out = []
  let cur = '', quote = null, sq = 0, pr = 0, cu = 0
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i]
    if (quote) { cur += ch; if (ch === quote && str[i - 1] !== '\\') quote = null; continue }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue }
    if (ch === '[') sq += 1; else if (ch === ']') sq = Math.max(0, sq - 1)
    else if (ch === '(') pr += 1; else if (ch === ')') pr = Math.max(0, pr - 1)
    else if (ch === '{') cu += 1; else if (ch === '}') cu = Math.max(0, cu - 1)
    if (ch === delim && sq === 0 && pr === 0 && cu === 0) { if (cur.trim()) out.push(cur.trim()); cur = '' }
    else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}
const splitTopLevelStatements = (src) => src.split('\n').flatMap((ln) => (ln.trim() ? splitBalanced(ln.trim(), ';') : []))

const EDGE_INLINE_PATTERNS = [
  [/^<--\s*("[^"\n]+"|'[^'\n]+'|[^-\n]+?)\s*-->/, true, true, '', false],
  [/^<==\s*("[^"\n]+"|'[^'\n]+'|[^=\n]+?)\s*==>/, true, true, '', true],
  [/^<-\.\s*([\s\S]+?)\s*\.->/, true, true, 'dash', false],
  [/^-\.\s*([\s\S]+?)\s*\.->/, false, true, 'dash', false],
  [/^-\.\s*([\s\S]+?)\s*-\.-/, false, false, 'dash', false],
  [/^==\s*("[^"\n]+"|'[^'\n]+'|[^=\n]+?)\s*==>/, false, true, '', true],
  [/^==\s*("[^"\n]+"|'[^'\n]+'|[^=\n]+?)\s*===/, false, false, '', true],
  [/^--\s*("[^"\n]+"|'[^'\n]+'|[^-=><|\n]+?)\s*-->/, false, true, '', false],
  [/^--\s*("[^"\n]+"|'[^'\n]+'|[^-=><|\n]+?)\s*---/, false, false, '', false],
]
const EDGE_DIRECT_PATTERNS = [
  [/^<-\.+->/, true, true, 'dash', false], [/^<==+>/, true, true, '', true], [/^<--+>/, true, true, '', false],
  [/^-\.+->/, false, true, 'dash', false], [/^-\.+-/, false, false, 'dash', false], [/^==+>/, false, true, '', true],
  [/^===+/, false, false, '', true], [/^--+>/, false, true, '', false], [/^---+/, false, false, '', false],
]

function matchEdgeOperatorAt(str, pos) {
  const slice = str.slice(pos)
  for (const [re, headArrow, tailArrow, dash, thick] of EDGE_INLINE_PATTERNS) {
    const m = re.exec(slice)
    if (m) return { length: m[0].length, edge: { headArrow, tailArrow, dash, thick, label: unquoteMermaidText(m[1]) } }
  }
  for (const [re, headArrow, tailArrow, dash, thick] of EDGE_DIRECT_PATTERNS) {
    const m = re.exec(slice)
    if (m) {
      let consumed = m[0].length, label = ''
      const pm = /^\s*\|\s*([^|]*?)\s*\|/.exec(slice.slice(consumed))
      if (pm) { consumed += pm[0].length; label = unquoteMermaidText(pm[1]) }
      return { length: consumed, edge: { headArrow, tailArrow, dash, thick, label } }
    }
  }
  return null
}

function tokenizeFlowChain(stmt) {
  const nodeGroups = [], edgeOps = []
  let cur = '', quote = null, sq = 0, pr = 0, cu = 0, i = 0
  while (i < stmt.length) {
    const ch = stmt[i]
    if (quote) { cur += ch; if (ch === quote && stmt[i - 1] !== '\\') quote = null; i += 1; continue }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; i += 1; continue }
    if (ch === '[') sq += 1; else if (ch === ']') sq = Math.max(0, sq - 1)
    else if (ch === '(') pr += 1; else if (ch === ')') pr = Math.max(0, pr - 1)
    else if (ch === '{') cu += 1; else if (ch === '}') cu = Math.max(0, cu - 1)
    else if (sq === 0 && pr === 0 && cu === 0 && (ch === '-' || ch === '=' || ch === '<')) {
      const hit = matchEdgeOperatorAt(stmt, i)
      if (hit && cur.trim() !== '') { nodeGroups.push(cur.trim()); edgeOps.push(hit.edge); cur = ''; i += hit.length; continue }
    }
    cur += ch; i += 1
  }
  if (cur.trim() !== '') nodeGroups.push(cur.trim())
  return { nodeGroups, edgeOps }
}

const NODE_SHAPE_RULES = [
  [/^\(\[([\s\S]*)\]\)$/, 'stadium'], [/^\[\(([\s\S]*)\)\]$/, 'cylinder'], [/^\[\[([\s\S]*)\]\]$/, 'subroutine'],
  [/^\(\(\(([\s\S]*)\)\)\)$/, 'circle'], [/^\(\(([\s\S]*)\)\)$/, 'circle'], [/^\{\{([\s\S]*)\}\}$/, 'hexagon'],
  [/^\{([\s\S]*)\}$/, 'diamond'], [/^\(([\s\S]*)\)$/, 'round'], [/^\[\/([\s\S]*)\/\]$/, 'parallelogram'], [/^\[([\s\S]*)\]$/, 'rect'],
]

function parseNodeToken(rawToken) {
  let token = String(rawToken ?? '').trim(), className = ''
  if (!token) return null
  const cls = /^(.*?):::([A-Za-z0-9_-]+)\s*$/.exec(token)
  if (cls) { token = cls[1].trim(); className = cls[2].trim() }
  const m = /^([A-Za-z0-9_\u4E00-\u9FFF.-]+)\s*([\s\S]*)$/.exec(token)
  if (!m) return null
  const id = m[1], rest = m[2].trim()
  if (!rest) return { id, shape: null, label: null, className }
  for (const [re, shape] of NODE_SHAPE_RULES) {
    const hit = re.exec(rest)
    if (hit) return { id, shape, label: unquoteMermaidText(hit[1]) || id, className }
  }
  return { id, shape: 'rect', label: unquoteMermaidText(rest) || id, className }
}

function parseStyleProps(styleStr) {
  const out = {}
  for (const part of String(styleStr ?? '').split(',')) {
    const kv = /^([a-zA-Z-]+)\s*:\s*(.+)$/.exec(part.trim())
    if (!kv) continue
    const k = kv[1].toLowerCase()
    if (k === 'fill' || k === 'stroke' || k === 'color') {
      const hex = validHex(kv[2])
      if (hex) out[k] = hex
    }
  }
  return out
}

export function parseMermaidFlowchart(slideOrText) {
  const src = extractMermaidSource(slideOrText)
  return FLOW_AST_CACHE(src, () => {
    const statements = splitTopLevelStatements(src)
    let direction = 'TD', sgAutoIdx = 0
    const nodesMap = new Map(), edges = [], subgraphs = [], subgraphById = new Map(), subgraphStack = [], classDefs = new Map(), nodeStyles = new Map()

    const upsertNode = (parsed) => {
      if (!parsed || !parsed.id) return null
      const activeSg = subgraphStack[subgraphStack.length - 1] ?? null
      let existing = nodesMap.get(parsed.id)
      if (!existing) {
        existing = { id: parsed.id, label: parsed.label || parsed.id, shape: parsed.shape || 'rect', subgraphId: activeSg ? activeSg.id : null, className: parsed.className || '', order: nodesMap.size }
        nodesMap.set(parsed.id, existing)
      } else {
        if (parsed.label) existing.label = parsed.label
        if (parsed.shape) existing.shape = parsed.shape
        if (parsed.className) existing.className = parsed.className
        if (!existing.subgraphId && activeSg) existing.subgraphId = activeSg.id
      }
      if (activeSg && existing.subgraphId === activeSg.id) {
        for (const sg of subgraphStack) if (!sg.nodeIds.includes(parsed.id)) sg.nodeIds.push(parsed.id)
      }
      return existing
    }

    statements.forEach((stmt, idx) => {
      if (idx === 0) {
        const hm = /^(?:flowchart|graph)(?:\s+(TD|TB|BT|LR|RL))?\s*$/i.exec(stmt)
        if (hm) { const d = (hm[1] || 'TD').toUpperCase(); direction = d === 'TB' ? 'TD' : d; return }
        const ih = /^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\s+([\s\S]+)$/i.exec(stmt)
        if (ih) { const d = ih[1].toUpperCase(); direction = d === 'TB' ? 'TD' : d; stmt = ih[2].trim() }
      }
      if (/^direction\s+(?:TD|TB|BT|LR|RL)\s*$/i.test(stmt) || /^(?:linkStyle|click)\b/i.test(stmt)) return
      const cd = /^classDef\s+([A-Za-z0-9_-]+)\s+(.+)$/i.exec(stmt)
      if (cd) { classDefs.set(cd[1], parseStyleProps(cd[2])); return }
      const ca = /^class\s+([^\s]+)\s+([A-Za-z0-9_-]+)\s*$/i.exec(stmt)
      if (ca) { for (const nid of ca[1].split(',').map((x) => x.trim()).filter(Boolean)) { const n = nodesMap.get(nid); if (n) n.className = ca[2] } return }
      const sm = /^style\s+([A-Za-z0-9_.-]+)\s+(.+)$/i.exec(stmt)
      if (sm) { nodeStyles.set(sm[1], parseStyleProps(sm[2])); return }

      const sgm = /^subgraph\s+([\s\S]+)$/i.exec(stmt)
      if (sgm) {
        const rest = sgm[1].trim()
        const bf = /^([A-Za-z0-9_.-]+)\s*\[\s*([\s\S]+?)\s*\]\s*$/.exec(rest)
        const qf = /^"([^"]+)"\s*$/.exec(rest)
        const tf = /^([A-Za-z0-9_.-]+)\s+([\s\S]+)$/.exec(rest)
        let sgId = '', sgTitle = ''
        if (bf) { sgId = bf[1]; sgTitle = unquoteMermaidText(bf[2]) }
        else if (qf) { sgId = 'sg_' + (++sgAutoIdx); sgTitle = unquoteMermaidText(qf[1]) }
        else if (tf) { sgId = tf[1]; sgTitle = unquoteMermaidText(tf[2]) }
        else { sgId = rest.replace(/[^A-Za-z0-9_.-]/g, '_') || ('sg_' + (++sgAutoIdx)); sgTitle = unquoteMermaidText(rest) }
        let sg = subgraphById.get(sgId)
        if (!sg) {
          sg = { id: sgId, title: sgTitle || sgId, parentId: subgraphStack[subgraphStack.length - 1]?.id ?? null, nodeIds: [], order: subgraphs.length }
          subgraphs.push(sg); subgraphById.set(sgId, sg)
        }
        subgraphStack.push(sg); return
      }
      if (/^end\s*$/i.test(stmt)) { subgraphStack.pop(); return }

      const { nodeGroups, edgeOps } = tokenizeFlowChain(stmt)
      if (nodeGroups.length === 0) return
      if (edgeOps.length === 0) { for (const item of splitBalanced(nodeGroups[0], '&')) upsertNode(parseNodeToken(item)); return }
      const resolvedGroups = nodeGroups.map((g) => splitBalanced(g, '&').map((t) => upsertNode(parseNodeToken(t))).filter(Boolean))
      for (let g = 0; g < edgeOps.length; g += 1) {
        const op = edgeOps[g]
        for (const srcNode of resolvedGroups[g] ?? []) {
          for (const dstNode of resolvedGroups[g + 1] ?? []) {
            const sgS = subgraphById.get(srcNode.id), sgD = subgraphById.get(dstNode.id)
            const actualSrc = sgS?.nodeIds.length ? (nodesMap.get(sgS.nodeIds[sgS.nodeIds.length - 1]) || srcNode) : srcNode
            const actualDst = sgD?.nodeIds.length ? (nodesMap.get(sgD.nodeIds[0]) || dstNode) : dstNode
            edges.push({ id: 'e' + (edges.length + 1), from: actualSrc.id, to: actualDst.id, label: op.label || '', headArrow: Boolean(op.headArrow), tailArrow: op.tailArrow !== false, dash: op.dash || '', thick: Boolean(op.thick) })
          }
        }
      }
    })

    for (const sg of subgraphs) {
      if (sg.nodeIds.length > 0 && nodesMap.has(sg.id) && nodesMap.get(sg.id).label === sg.id && !edges.some((e) => e.from === sg.id || e.to === sg.id)) nodesMap.delete(sg.id)
    }
    const nodes = [...nodesMap.values()].map((n) => ({
      ...n, customStyle: { ...(n.className && classDefs.has(n.className) ? classDefs.get(n.className) : {}), ...(nodeStyles.get(n.id) ?? {}) },
    }))
    return { mode: 'flowchart', direction, nodes, edges, subgraphs: subgraphs.filter((sg) => sg.nodeIds.some((id) => nodesMap.has(id))) }
  })
}

// ---------------------------------------------------------------------------
// 3. Mode A：确定性 Sugiyama 分层有向图几何布局求解器
// ---------------------------------------------------------------------------

function wrapNodeLabelLines(label, maxEmPerLine = 12.5) {
  const out = []
  for (const line of String(label ?? '').split('\n').map((s) => s.trim()).filter(Boolean)) {
    if (measureEmWidth(line, true) <= maxEmPerLine || line.length <= 6) { out.push(line); continue }
    const hasSp = line.includes(' '), words = hasSp ? line.split(/\s+/) : [...line]
    let cur = ''
    for (const unit of words) {
      const next = cur + (hasSp && cur ? ' ' : '') + unit
      if (cur && measureEmWidth(next, true) > maxEmPerLine) { out.push(cur); cur = unit }
      else cur = next
    }
    if (cur) out.push(cur)
  }
  return out.length > 0 ? out.slice(0, 3) : ['Node']
}

function estimateNaturalNodeSize(node, nodeCount, isHoriz = false) {
  const lines = wrapNodeLabelLines(node.label, node.shape === 'diamond' ? 10.5 : nodeCount >= 9 ? 11.5 : 13.5)
  const basePt = nodeCount >= 11 ? 10.5 : nodeCount >= 7 ? 11.5 : 12.5
  const textWIn = (Math.max(2.6, ...lines.map((l) => measureEmWidth(l, true))) * basePt) / 72
  const textHIn = (lines.length * basePt * 1.24) / 72
  const cV = !isHoriz && nodeCount >= 7
  const sh = node.shape
  if (sh === 'diamond') return { lines, basePt, w: Math.min(3.30, Math.max(1.88, textWIn * 2.12 + 0.56)), h: Math.min(1.34, Math.max(cV ? 0.76 : 0.86, textHIn * 2.10 + 0.30)) }
  if (sh === 'circle') { const d = Math.min(1.56, Math.max(cV ? 0.72 : 0.84, Math.max(textWIn * 1.32 + 0.38, textHIn * 1.30 + 0.28))); return { lines, basePt, w: d * 1.24, h: d } }
  if (sh === 'cylinder') return { lines, basePt, w: Math.min(2.75, Math.max(1.56, textWIn + 0.68)), h: Math.min(1.16, Math.max(cV ? 0.68 : 0.78, textHIn + 0.36)) }
  if (sh === 'subroutine') return { lines, basePt, w: Math.min(2.90, Math.max(1.66, textWIn * 1.18 + 0.76)), h: Math.min(1.04, Math.max(cV ? 0.52 : 0.60, textHIn + 0.26)) }
  if (sh === 'stadium') { const h = Math.min(0.98, Math.max(cV ? 0.50 : 0.56, textHIn + 0.24)); return { lines, basePt, w: Math.min(2.85, Math.max(1.54, textWIn + h * 0.78 + 0.44)), h } }
  return { lines, basePt, w: Math.min(2.85, Math.max(1.52, textWIn + 0.64)), h: Math.min(1.04, Math.max(cV ? 0.50 : 0.58, textHIn + 0.26)) }
}

function portCoordinates(b, siteIdx) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2
  return siteIdx === 0 ? { x: cx, y: b.y } : siteIdx === 1 ? { x: b.x, y: cy } : siteIdx === 2 ? { x: cx, y: b.y + b.h } : { x: b.x + b.w, y: cy }
}

const makeAxis = (isHoriz) => (isHoriz
  ? { m: 'x', c: 'y', ms: 'w', cs: 'h', mc: 'cx', cc: 'cy', ori: 'horizontal', cOri: 'vertical', fwd: [3, 1], rev: [1, 3], cFwd: [2, 0], cRev: [0, 2], chPorts: [0, 2], chBase: 0.24, chStep: 0.20 }
  : { m: 'y', c: 'x', ms: 'h', cs: 'w', mc: 'cy', cc: 'cx', ori: 'vertical', cOri: 'horizontal', fwd: [2, 0], rev: [0, 2], cFwd: [3, 1], cRev: [1, 3], chPorts: [1, 3], chBase: 0.26, chStep: 0.22 })

export function layoutMermaidFlowchart(astInput, areaBox = { x: 0.62, y: 1.86, w: 12.09, h: 4.78 }) {
  const ast = astInput?.mode === 'flowchart' ? astInput : parseMermaidFlowchart(astInput)
  const rawNodes = ast.nodes.length > 0 ? ast.nodes : [
    { id: 'Start', label: 'Start', shape: 'stadium', subgraphId: null, order: 0, customStyle: {} },
    { id: 'End', label: 'End', shape: 'stadium', subgraphId: null, order: 1, customStyle: {} },
  ]
  const rawEdges = ast.nodes.length > 0 ? ast.edges : [{ id: 'e1', from: 'Start', to: 'End', label: '', headArrow: false, tailArrow: true, dash: '', thick: false }]
  const nodeById = new Map(rawNodes.map((n) => [n.id, n]))
  const nCount = rawNodes.length, direction = ast.direction || 'TD', isHoriz = direction === 'LR' || direction === 'RL'
  const ax = makeAxis(isHoriz)

  // Step 1：DFS 破环（Cycle Breaking）
  const adjRaw = new Map(rawNodes.map((n) => [n.id, []]))
  rawEdges.forEach((e, idx) => { if (e.from !== e.to && adjRaw.has(e.from) && adjRaw.has(e.to)) adjRaw.get(e.from).push({ to: e.to, idx }) })
  const visitState = new Map(rawNodes.map((n) => [n.id, 0])), reversedEdgeIdx = new Set()
  const dfsCycle = (u) => {
    visitState.set(u, 1)
    for (const { to, idx } of adjRaw.get(u) ?? []) { const st = visitState.get(to); if (st === 1) reversedEdgeIdx.add(idx); else if (st === 0) dfsCycle(to) }
    visitState.set(u, 2)
  }
  for (const n of rawNodes) if (visitState.get(n.id) === 0) dfsCycle(n.id)

  const dagEdges = rawEdges.map((e, idx) => {
    if (e.from === e.to) return null
    const rev = reversedEdgeIdx.has(idx)
    return { origIdx: idx, u: rev ? e.to : e.from, v: rev ? e.from : e.to, reversed: rev, label: e.label }
  }).filter(Boolean)

  // Step 2：最长路径层级分配 + 源点紧致化 + 同级互斥子图主轴隔离
  const inDeg = new Map(rawNodes.map((n) => [n.id, 0])), outAdj = new Map(rawNodes.map((n) => [n.id, []])), inAdj = new Map(rawNodes.map((n) => [n.id, []]))
  for (const de of dagEdges) { inDeg.set(de.v, (inDeg.get(de.v) ?? 0) + 1); outAdj.get(de.u).push(de.v); inAdj.get(de.v).push(de.u) }
  const rank = new Map(rawNodes.map((n) => [n.id, 0])), remIn = new Map(inDeg), topo = []
  const queue = rawNodes.filter((n) => (inDeg.get(n.id) ?? 0) === 0).map((n) => n.id)
  while (queue.length > 0) {
    const u = queue.shift(), ru = rank.get(u) ?? 0
    topo.push(u)
    for (const v of outAdj.get(u) ?? []) {
      if (ru + 1 > (rank.get(v) ?? 0)) rank.set(v, ru + 1)
      remIn.set(v, (remIn.get(v) ?? 1) - 1)
      if (remIn.get(v) === 0) queue.push(v)
    }
  }
  for (const n of rawNodes) if (!topo.includes(n.id)) topo.push(n.id)
  for (const n of rawNodes) {
    if ((inAdj.get(n.id)?.length ?? 0) === 0 && (outAdj.get(n.id)?.length ?? 0) > 0) {
      const minSucc = Math.min(...outAdj.get(n.id).map((v) => rank.get(v) ?? 1))
      if (minSucc > 1) rank.set(n.id, minSucc - 1)
    }
  }

  if (ast.subgraphs.length >= 2) {
    const sgById = new Map(ast.subgraphs.map((sg) => [sg.id, sg]))
    const sgSets = new Map(ast.subgraphs.map((sg) => [sg.id, new Set(sg.nodeIds)]))
    const isAnc = (anc, desc) => {
      let cur = sgById.get(desc)?.parentId ?? null
      for (const seen = new Set(); cur && !seen.has(cur); cur = sgById.get(cur)?.parentId ?? null) { if (cur === anc) return true; seen.add(cur) }
      return false
    }
    const disjoint = []
    for (let i = 0; i < ast.subgraphs.length; i += 1) {
      for (let j = i + 1; j < ast.subgraphs.length; j += 1) {
        const a = ast.subgraphs[i], b = ast.subgraphs[j]
        if (isAnc(a.id, b.id) || isAnc(b.id, a.id)) continue
        const sA = sgSets.get(a.id), sB = sgSets.get(b.id)
        if (sA.size > 0 && sB.size > 0 && ![...sA].some((id) => sB.has(id))) disjoint.push([a.id, b.id])
      }
    }
    const sgEdges = new Map(ast.subgraphs.map((sg) => [sg.id, new Set()]))
    for (const de of dagEdges) for (const [idA, idB] of disjoint) {
      if (sgSets.get(idA).has(de.u) && sgSets.get(idB).has(de.v)) sgEdges.get(idA).add(idB)
      if (sgSets.get(idB).has(de.u) && sgSets.get(idA).has(de.v)) sgEdges.get(idB).add(idA)
    }
    const sgReach = (start, target) => {
      const vis = new Set([start]), st = [start]
      while (st.length > 0) for (const nxt of sgEdges.get(st.pop()) ?? []) { if (nxt === target) return true; if (!vis.has(nxt)) { vis.add(nxt); st.push(nxt) } }
      return false
    }
    const orderedPairs = []
    for (const [idA, idB] of disjoint) {
      const ab = sgReach(idA, idB), ba = sgReach(idB, idA)
      if (ab && !ba) orderedPairs.push([idA, idB])
      else if (ba && !ab) orderedPairs.push([idB, idA])
    }
    for (let iter = 0; iter < orderedPairs.length + 2; iter += 1) {
      let changed = false
      for (const [idA, idB] of orderedPairs) {
        const maxA = Math.max(...[...sgSets.get(idA)].map((id) => rank.get(id) ?? 0))
        const mB = [...sgSets.get(idB)], minB = Math.min(...mB.map((id) => rank.get(id) ?? 0))
        if (minB <= maxA) { const d = maxA + 1 - minB; for (const id of mB) rank.set(id, (rank.get(id) ?? 0) + d); changed = true }
      }
      for (const u of topo) {
        const ru = rank.get(u) ?? 0
        for (const v of outAdj.get(u) ?? []) if (ru + 1 > (rank.get(v) ?? 0)) { rank.set(v, ru + 1); changed = true }
      }
      if (!changed) break
    }
  }

  const minR = Math.min(...rawNodes.map((n) => rank.get(n.id) ?? 0))
  if (minR > 0) for (const n of rawNodes) rank.set(n.id, (rank.get(n.id) ?? 0) - minR)
  const layerCount = Math.max(0, ...rawNodes.map((n) => rank.get(n.id) ?? 0)) + 1

  // Step 3：跨层虚拟节点 + 4 轮双向重心交叉最小化
  const sgOrderMap = new Map(ast.subgraphs.map((sg, i) => [sg.id, i + 1]))
  const vertices = new Map()
  for (const n of rawNodes) {
    const sz = estimateNaturalNodeSize(n, nCount, isHoriz)
    vertices.set(n.id, { id: n.id, isDummy: false, rank: rank.get(n.id) ?? 0, subgraphId: n.subgraphId, order: n.order, ...sz, node: n })
  }
  const unitPred = new Map([...vertices.keys()].map((k) => [k, []])), unitSucc = new Map([...vertices.keys()].map((k) => [k, []]))
  let dummySeq = 0
  for (const de of dagEdges) {
    const ru = rank.get(de.u) ?? 0, rv = rank.get(de.v) ?? 0
    if (rv <= ru) continue
    let prev = de.u
    for (let r = ru + 1; r < rv; r += 1) {
      const did = '__dummy_' + (++dummySeq), sgU = nodeById.get(de.u)?.subgraphId
      vertices.set(did, { id: did, isDummy: true, rank: r, subgraphId: sgU === nodeById.get(de.v)?.subgraphId ? sgU : null, order: 1000 + dummySeq, w: isHoriz ? 0.10 : 0.14, h: isHoriz ? 0.14 : 0.10, lines: [], basePt: 10, node: null })
      unitPred.set(did, [prev]); unitSucc.set(did, []); unitSucc.get(prev).push(did); prev = did
    }
    unitSucc.get(prev).push(de.v); unitPred.get(de.v).push(prev)
  }

  const layers = Array.from({ length: layerCount }, () => [])
  for (const v of vertices.values()) layers[v.rank].push(v.id)
  const tieBreak = (a, b) => {
    const va = vertices.get(a), vb = vertices.get(b)
    return (sgOrderMap.get(va.subgraphId) ?? 0) - (sgOrderMap.get(vb.subgraphId) ?? 0) || va.order - vb.order
  }
  layers.forEach((l) => l.sort(tieBreak))
  const posInLayer = new Map(), refreshPos = (r) => layers[r].forEach((vid, i) => posInLayer.set(vid, i))
  for (let r = 0; r < layerCount; r += 1) refreshPos(r)

  const sweepLayer = (r, nbrMap) => {
    const bary = new Map()
    layers[r].forEach((vid, i) => {
      const ns = nbrMap.get(vid) ?? []
      bary.set(vid, ns.length ? ns.reduce((s, k) => s + (posInLayer.get(k) ?? 0), 0) / ns.length : i)
    })
    layers[r].sort((a, b) => { const d = (bary.get(a) ?? 0) - (bary.get(b) ?? 0); return Math.abs(d) > 0.05 ? d : tieBreak(a, b) })
    refreshPos(r)
  }
  for (let pass = 0; pass < 4; pass += 1) {
    for (let r = 1; r < layerCount; r += 1) sweepLayer(r, unitPred)
    for (let r = layerCount - 2; r >= 0; r -= 1) sweepLayer(r, unitSucc)
  }

  if (ast.subgraphs.length >= 2) {
    const sgRanges = new Map()
    for (const sg of ast.subgraphs) { const rs = sg.nodeIds.map((id) => rank.get(id)).filter((r) => r !== undefined); if (rs.length) sgRanges.set(sg.id, [Math.min(...rs), Math.max(...rs)]) }
    const overlap = new Set()
    for (let i = 0; i < ast.subgraphs.length; i += 1) for (let j = i + 1; j < ast.subgraphs.length; j += 1) {
      const a = ast.subgraphs[i], b = ast.subgraphs[j], ra = sgRanges.get(a.id), rb = sgRanges.get(b.id)
      if (a.parentId !== b.id && b.parentId !== a.id && ra && rb && ra[0] <= rb[1] && rb[0] <= ra[1]) { overlap.add(a.id); overlap.add(b.id) }
    }
    if (overlap.size > 0) for (let r = 0; r < layerCount; r += 1) {
      layers[r].sort((a, b) => {
        const va = vertices.get(a), vb = vertices.get(b)
        const sga = overlap.has(va.subgraphId) ? (sgOrderMap.get(va.subgraphId) ?? 0) : 0
        const sgb = overlap.has(vb.subgraphId) ? (sgOrderMap.get(vb.subgraphId) ?? 0) : 0
        return sga - sgb || (posInLayer.get(a) ?? 0) - (posInLayer.get(b) ?? 0)
      })
      refreshPos(r)
    }
  }

  // Step 4：自适应盒尺寸与子图感知均衡坐标求解（主/副轴统一坐标 ax）
  const hasSubgraphs = ast.subgraphs.length > 0
  const hasBackEdge = rawEdges.some((e) => e.from !== e.to && (rank.get(e.from) ?? 0) > (rank.get(e.to) ?? 0))
  const padOuterX = Math.max(hasSubgraphs ? 0.18 : 0.06, !isHoriz && hasBackEdge ? 0.46 : 0)
  const padOuterTop = Math.max(hasSubgraphs ? (isHoriz ? 0.40 : 0.34) : 0.05, isHoriz && hasBackEdge ? 0.44 : 0)
  const padOuterBot = Math.max(hasSubgraphs ? 0.14 : 0.05, isHoriz && hasBackEdge ? 0.44 : 0)
  const innerBox = { x: areaBox.x + padOuterX, y: areaBox.y + padOuterTop, w: Math.max(2.0, areaBox.w - padOuterX * 2), h: Math.max(1.6, areaBox.h - padOuterTop - padOuterBot) }
  const orderedRanks = Array.from({ length: layerCount }, (_, r) => (direction === 'BT' || direction === 'RL' ? layerCount - 1 - r : r))
  const realLayers = orderedRanks.map((r) => layers[r].map((vid) => vertices.get(vid)).filter((v) => !v.isDummy))

  const rawLayerThickness = realLayers.map((items) => (items.length > 0 ? Math.max(...items.map((v) => v[ax.ms])) : 0.50))
  const rawLayerGaps = [], layerLabelWidths = [], sgFlags = []
  for (let i = 0; i < layerCount - 1; i += 1) {
    const rA = orderedRanks[i], rB = orderedRanks[i + 1]
    const labeled = dagEdges.filter((de) => { const ru = rank.get(de.u) ?? 0, rv = rank.get(de.v) ?? 0; return de.label && ((ru === rA && rv === rB) || (ru === rB && rv === rA)) })
    const maxLW = labeled.length ? Math.max(...labeled.map((de) => Math.min(1.65, Math.max(0.50, (measureEmWidth(de.label, true) * 10) / 72 + 0.20)))) : 0
    layerLabelWidths.push(maxLW)
    const sgA = new Set(realLayers[i].map((v) => v.subgraphId).filter(Boolean)), sgB = new Set(realLayers[i + 1].map((v) => v.subgraphId).filter(Boolean))
    const opens = hasSubgraphs && [...sgB].some((s) => !sgA.has(s)), closes = hasSubgraphs && [...sgA].some((s) => !sgB.has(s))
    sgFlags.push([opens, closes])
    let gap = isHoriz ? (labeled.length ? Math.max(0.76, maxLW + 0.16) : 0.54) : (labeled.length ? 0.56 : 0.38)
    if (opens && closes) gap += isHoriz ? 0.36 : 0.44; else if (opens) gap += isHoriz ? 0.24 : 0.36; else if (closes) gap += isHoriz ? 0.18 : 0.22
    rawLayerGaps.push(gap)
  }

  const availPrimary = innerBox[ax.ms], availCross = innerBox[ax.cs]
  const sumThick = rawLayerThickness.reduce((a, b) => a + b, 0), sumGaps = rawLayerGaps.reduce((a, b) => a + b, 0)
  let layerThickness = [...rawLayerThickness], layerGaps = [...rawLayerGaps], thickScale = 1
  if (sumThick + sumGaps > availPrimary) {
    const minGaps = rawLayerGaps.map((g, i) => {
      const [opens, closes] = sgFlags[i], lw = layerLabelWidths[i] ?? 0
      const labelFloor = isHoriz && lw > 0 ? Math.min(1.08, Math.max(0.76, lw + 0.16)) : 0
      const sgFloor = opens && closes ? (isHoriz ? 0.56 : 0.54) : opens ? (isHoriz ? 0.42 : 0.44) : 0
      return Math.min(g, Math.max(Math.min(g, (isHoriz ? 0.34 : 0.30) + (g > 0.50 ? 0.08 : 0)), sgFloor, labelFloor))
    })
    const minGapsTotal = minGaps.reduce((a, b) => a + b, 0)
    if (sumThick + minGapsTotal <= availPrimary && sumGaps > 0) {
      const extra = availPrimary - sumThick - minGapsTotal
      const flex = rawLayerGaps.reduce((s, g, i) => s + Math.max(0, g - minGaps[i]), 0)
      layerGaps = rawLayerGaps.map((g, i) => minGaps[i] + (flex > 0 ? extra * (Math.max(0, g - minGaps[i]) / flex) : 0))
    } else if (availPrimary - minGapsTotal >= sumThick * 0.62) {
      thickScale = (availPrimary - minGapsTotal) / Math.max(0.1, sumThick)
      layerThickness = rawLayerThickness.map((t) => t * thickScale); layerGaps = minGaps
    } else {
      thickScale = availPrimary / Math.max(0.1, sumThick + minGapsTotal)
      layerThickness = rawLayerThickness.map((t) => t * thickScale); layerGaps = minGaps.map((g) => g * thickScale)
    }
  }
  for (const items of realLayers) for (const v of items) v[ax.ms] *= thickScale

  const totalPrimaryUsed = layerThickness.reduce((a, b) => a + b, 0) + layerGaps.reduce((a, b) => a + b, 0)
  let cursorPrimary = innerBox[ax.m] + Math.max(0, (availPrimary - totalPrimaryUsed) / 2)
  const layerPrimaryCenters = layerThickness.map((t, i) => { const c = cursorPrimary + t / 2; cursorPrimary += t + (layerGaps[i] ?? 0); return c })

  const placedBoxes = new Map()
  realLayers.forEach((items, layerIdx) => {
    if (!items.length) return
    const baseGap = isHoriz ? 0.34 : 0.36, sgExtra = hasSubgraphs ? (isHoriz ? 0.44 : 0.34) : 0
    const gaps = items.slice(0, -1).map((v, j) => baseGap + (v.subgraphId !== items[j + 1].subgraphId && (v.subgraphId || items[j + 1].subgraphId) ? sgExtra : 0))
    const rawCS = items.map((v) => v[ax.cs]), sumC = rawCS.reduce((a, b) => a + b, 0), sumG = gaps.reduce((a, b) => a + b, 0)
    let cGapScale = 1, cSizeScale = 1
    if (sumC + sumG > availCross) {
      const floorG = gaps.reduce((s, g) => s + Math.min(g, 0.20 + (g > baseGap ? 0.18 : 0)), 0)
      if (sumC + floorG <= availCross && sumG > 0) cGapScale = (availCross - sumC) / sumG
      else { if (sumG > 0) cGapScale = floorG / sumG; cSizeScale = Math.max(0.52, (availCross - floorG) / Math.max(0.1, sumC)) }
    }
    const effS = rawCS.map((s) => s * cSizeScale), effG = gaps.map((g) => g * cGapScale)
    let cursorC = innerBox[ax.c] + Math.max(0, (availCross - effS.reduce((a, b) => a + b, 0) - effG.reduce((a, b) => a + b, 0)) / 2)
    const pCenter = layerPrimaryCenters[layerIdx]
    items.forEach((v, j) => {
      v[ax.cs] = effS[j]
      const b = {}
      b[ax.ms] = v[ax.ms]; b[ax.cs] = v[ax.cs]; b[ax.m] = pCenter - v[ax.ms] / 2; b[ax.c] = cursorC
      b.cx = b.x + b.w / 2; b.cy = b.y + b.h / 2
      placedBoxes.set(v.id, b)
      cursorC += effS[j] + (effG[j] ?? 0)
    })
  })

  // 单节点层重心对齐 + 多节点层入度=1 叶子父节点对齐
  for (let sweep = 0; sweep < 3; sweep += 1) {
    for (const items of realLayers) {
      if (items.length !== 1) continue
      const v = items[0], box = placedBoxes.get(v.id)
      if (!box) continue
      const allN = [...(inAdj.get(v.id) ?? []), ...(outAdj.get(v.id) ?? [])].filter((id) => placedBoxes.has(id))
      const sameN = allN.filter((id) => !hasSubgraphs || nodeById.get(id)?.subgraphId === v.subgraphId || !v.subgraphId)
      const nbrs = sameN.length ? sameN : allN
      if (!nbrs.length) continue
      const target = nbrs.reduce((s, id) => s + placedBoxes.get(id)[ax.cc], 0) / nbrs.length
      const nc = Math.max(innerBox[ax.c], Math.min(innerBox[ax.c] + innerBox[ax.cs] - box[ax.cs], target - box[ax.cs] / 2))
      box[ax.c] = nc; box[ax.cc] = nc + box[ax.cs] / 2
    }
  }
  for (let i = 1; i < layerCount; i += 1) {
    const items = realLayers[i]
    if (items.length < 2) continue
    items.forEach((v, j) => {
      const preds = (inAdj.get(v.id) ?? []).filter((id) => placedBoxes.has(id))
      if (preds.length !== 1) return
      const box = placedBoxes.get(v.id), pBox = placedBoxes.get(preds[0])
      if (!box || !pBox) return
      const gapOf = (a, b) => (a.subgraphId !== b.subgraphId && (a.subgraphId || b.subgraphId) ? 0.44 : 0.24)
      const prevB = j > 0 ? placedBoxes.get(items[j - 1].id) : null
      const nextB = j < items.length - 1 ? placedBoxes.get(items[j + 1].id) : null
      const minAllow = prevB ? prevB[ax.c] + prevB[ax.cs] + gapOf(items[j], items[j - 1]) : innerBox[ax.c]
      const maxAllow = nextB ? nextB[ax.c] - box[ax.cs] - gapOf(items[j], items[j + 1]) : innerBox[ax.c] + innerBox[ax.cs] - box[ax.cs]
      if (minAllow <= maxAllow) {
        const nc = Math.max(minAllow, Math.min(maxAllow, pBox[ax.cc] - box[ax.cs] / 2))
        box[ax.c] = nc; box[ax.cc] = nc + box[ax.cs] / 2
      }
    })
  }

  const subgraphBoxes = ast.subgraphs.map((sg) => {
    const mbs = sg.nodeIds.map((id) => placedBoxes.get(id)).filter(Boolean)
    if (!mbs.length) return null
    const padX = Math.min(0.16, Math.max(0.08, 0.16 * thickScale)), padB = Math.min(0.12, Math.max(0.08, 0.12 * thickScale))
    const x = Math.max(areaBox.x + 0.02, Math.min(...mbs.map((b) => b.x)) - padX)
    const y = Math.max(areaBox.y + 0.02, Math.min(...mbs.map((b) => b.y)) - 0.36)
    const right = Math.min(areaBox.x + areaBox.w - 0.02, Math.max(...mbs.map((b) => b.x + b.w)) + padX)
    const bottom = Math.min(areaBox.y + areaBox.h - 0.02, Math.max(...mbs.map((b) => b.y + b.h)) + padB)
    return { id: sg.id, title: sg.title, parentId: sg.parentId, x, y, w: Math.max(0.8, right - x), h: Math.max(0.6, bottom - y) }
  }).filter(Boolean)

  // 缩放后按实际可用 fitBox 宽度均衡重排（防单字孤行）
  const joinToks = (toks) => toks.reduce((s, tok) => {
    if (!s) return tok
    const pA = /[A-Za-z0-9]$/.test(s), nA = /^[A-Za-z0-9]/.test(tok), pC = /[\u3400-\u9fff]$/.test(s), nC = /^[\u3400-\u9fff]/.test(tok)
    return s + ((pA && nA) || (pA && nC) || (pC && nA) ? ' ' : '') + tok
  }, '')
  const rewrapForBox = (label, curLines, fitBoxW, refPt = 10) => {
    const availEm = Math.max(2.8, (((fitBoxW - 0.08) * 72) / refPt) * 0.90)
    if (!curLines.some((ln) => measureEmWidth(ln, true) > availEm)) return curLines
    const out = []
    for (const para of String(label ?? '').split('\n').map((s) => s.trim()).filter(Boolean)) {
      if (measureEmWidth(para, true) <= availEm) { out.push(para); continue }
      const toks = []
      let cur = ''
      for (const ch of para) {
        if (/\s/.test(ch)) { if (cur) { toks.push(cur); cur = '' } }
        else if (/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch)) { if (cur) { toks.push(cur); cur = '' } toks.push(ch) }
        else cur += ch
      }
      if (cur) toks.push(cur)
      if (toks.length <= 1) { out.push(para); continue }
      const lineToks = []
      let ln = []
      for (const tok of toks) {
        if (ln.length && measureEmWidth(joinToks([...ln, tok]), true) > availEm) { lineToks.push(ln); ln = [tok] }
        else ln.push(tok)
      }
      if (ln.length) lineToks.push(ln)
      if (lineToks.length >= 2) {
        const last = lineToks[lineToks.length - 1], prev = lineToks[lineToks.length - 2]
        if (last.length === 1 && measureEmWidth(joinToks(last), true) < 1.85 && prev.length >= 2) last.unshift(prev.pop())
      }
      for (const lt of lineToks) out.push(joinToks(lt))
    }
    return out.length ? out.slice(0, 3) : curLines
  }

  const fitBoxFor = (sh, b) => (sh === 'diamond' ? { w: Math.max(0.55, b.w * 0.58), h: Math.max(0.32, b.h * 0.58) }
    : sh === 'stadium' ? { w: Math.max(0.55, b.w - b.h * 0.50 - 0.08), h: Math.max(0.32, b.h * 0.82) }
    : sh === 'subroutine' ? { w: Math.max(0.55, b.w * 0.70 - 0.08), h: Math.max(0.32, b.h * 0.82) }
    : sh === 'cylinder' ? { w: Math.max(0.55, b.w * 0.82 - 0.08), h: Math.max(0.32, b.h * 0.68) }
    : sh === 'circle' ? { w: Math.max(0.55, b.w * 0.72), h: Math.max(0.32, b.h * 0.72) }
    : { w: Math.max(0.55, b.w - 0.20), h: Math.max(0.32, b.h * 0.82) })

  const positionedNodes = rawNodes.map((n) => {
    const b = placedBoxes.get(n.id), v = vertices.get(n.id), fitBox = fitBoxFor(n.shape, b)
    const lines = rewrapForBox(n.label, v.lines, fitBox.w, 10)
    const fit = computeTextFit(lines, fitBox, 'cardBody', { maxPt: Math.min(13.5, v.basePt + 0.5), minPt: 10, padXPt: 3, padYPt: 2, lineHeight: 1.18, spaceAfterPt: 1, bold: true })
    return {
      id: n.id, label: n.label, lines, shape: n.shape, subgraphId: n.subgraphId, customStyle: n.customStyle, rank: v.rank,
      isRoot: (inAdj.get(n.id)?.length ?? 0) === 0, isSink: (outAdj.get(n.id)?.length ?? 0) === 0,
      x: +b.x.toFixed(4), y: +b.y.toFixed(4), w: +b.w.toFixed(4), h: +b.h.toFixed(4), cx: +b.cx.toFixed(4), cy: +b.cy.toFixed(4),
      fontPt: Math.max(10, fit.fontPt),
    }
  })

  const posNodeMap = new Map(positionedNodes.map((n) => [n.id, n]))
  const usedLabelAnchors = [], lanes = { low: 0, high: 0 }
  const isRevDir = direction === 'RL' || direction === 'BT'
  const mkPt = (mVal, cVal) => (isHoriz ? { x: +mVal.toFixed(4), y: +cVal.toFixed(4) } : { x: +cVal.toFixed(4), y: +mVal.toFixed(4) })

  const positionedEdges = rawEdges.map((e, idx) => {
    const src = posNodeMap.get(e.from), dst = posNodeMap.get(e.to)
    if (!src || !dst) return null
    let outIdx = 2, inIdx = 0, orientation = ax.ori, waypoints = null, channelAnchor = null

    const isBack = src.id !== dst.id && (isRevDir ? dst[ax.m] >= src[ax.m] + src[ax.ms] - 0.06 : src[ax.m] >= dst[ax.m] + dst[ax.ms] - 0.06)
    const minM = Math.min(src[ax.m], dst[ax.m]), maxM = Math.max(src[ax.m] + src[ax.ms], dst[ax.m] + dst[ax.ms])
    const hasInlineBlk = src.id !== dst.id && !isBack && Math.abs(src[ax.cc] - dst[ax.cc]) < 0.22 && positionedNodes.some((n) =>
      n.id !== src.id && n.id !== dst.id && n[ax.m] < maxM - 0.06 && n[ax.m] + n[ax.ms] > minM + 0.06 && src[ax.cc] >= n[ax.c] - 0.06 && src[ax.cc] <= n[ax.c] + n[ax.cs] + 0.06)

    if (isBack || hasInlineBlk) {
      const spanned = positionedNodes.filter((n) => n[ax.m] < maxM + 0.04 && n[ax.m] + n[ax.ms] > minM - 0.04)
      const minC = Math.min(...spanned.map((n) => n[ax.c])), maxC = Math.max(...spanned.map((n) => n[ax.c] + n[ax.cs]))
      let useLow = (src[ax.cc] + dst[ax.cc]) / 2 <= (minC + maxC) / 2
      if (isHoriz) {
        const blkAbove = (pt) => positionedNodes.some((n) => n.id !== pt.id && n.x < pt.cx + 0.04 && n.x + n.w > pt.cx - 0.04 && n.y + n.h <= pt.y + 0.04)
        const blkBelow = (pt) => positionedNodes.some((n) => n.id !== pt.id && n.x < pt.cx + 0.04 && n.x + n.w > pt.cx - 0.04 && n.y >= pt.y + pt.h - 0.04)
        const topB = blkAbove(src) || blkAbove(dst), botB = blkBelow(src) || blkBelow(dst)
        if (useLow && topB && !botB) useLow = false; else if (!useLow && botB && !topB) useLow = true
      }
      outIdx = inIdx = useLow ? ax.chPorts[0] : ax.chPorts[1]
      orientation = ax.ori
      const chPos = useLow
        ? Math.max(areaBox[ax.c] + 0.08, minC - ax.chBase - (lanes.low++) * ax.chStep)
        : Math.min(areaBox[ax.c] + areaBox[ax.cs] - 0.08, maxC + ax.chBase + (lanes.high++) * ax.chStep)
      const fp = portCoordinates(src, outIdx), tp = portCoordinates(dst, inIdx)
      waypoints = [mkPt(fp[ax.m], fp[ax.c]), mkPt(fp[ax.m], chPos), mkPt(tp[ax.m], chPos), mkPt(tp[ax.m], tp[ax.c])]
      channelAnchor = mkPt((fp[ax.m] + tp[ax.m]) / 2, chPos)
    } else if (src.id === dst.id) {
      outIdx = 3; inIdx = 0; orientation = 'horizontal'
    } else if (dst[ax.m] >= src[ax.m] + src[ax.ms] - 0.06) {
      [outIdx, inIdx] = ax.fwd; orientation = ax.ori
    } else if (src[ax.m] >= dst[ax.m] + dst[ax.ms] - 0.06) {
      if (src[ax.c] + src[ax.cs] + 0.08 < dst[ax.c]) { [outIdx, inIdx] = ax.cFwd; orientation = ax.cOri }
      else if (dst[ax.c] + dst[ax.cs] + 0.08 < src[ax.c]) { [outIdx, inIdx] = ax.cRev; orientation = ax.cOri }
      else { [outIdx, inIdx] = ax.rev; orientation = ax.ori }
    } else {
      [outIdx, inIdx] = dst[ax.cc] >= src[ax.cc] ? ax.cFwd : ax.cRev; orientation = ax.cOri
    }

    const fromPt = portCoordinates(src, outIdx), toPt = portCoordinates(dst, inIdx)
    const dx = toPt.x - fromPt.x, dy = toPt.y - fromPt.y
    const isCollinear = !waypoints && ((orientation === 'vertical' && Math.abs(dx) < 0.035) || (orientation === 'horizontal' && Math.abs(dy) < 0.035))
    const connectorPreset = waypoints ? 'routedPolyline' : src.id === dst.id ? 'bentConnector3' : isCollinear ? 'straightConnector1' : 'bentConnector3'

    let adj1 = 50000, avoidedBlocker = null
    if (!waypoints && connectorPreset === 'bentConnector3' && orientation === 'horizontal' && Math.abs(dx) > 0.35 && Math.abs(dy) > 0.15) {
      const minX = Math.min(fromPt.x, toPt.x), maxX = Math.max(fromPt.x, toPt.x)
      const blks = positionedNodes.filter((n) => n.id !== src.id && n.id !== dst.id && n.x < maxX - 0.04 && n.x + n.w > minX + 0.04 && fromPt.y >= n.y - 0.08 && fromPt.y <= n.y + n.h + 0.08)
      if (blks.length > 0) {
        const blk = dx > 0 ? blks.reduce((a, b) => (a.x <= b.x ? a : b)) : blks.reduce((a, b) => (a.x + a.w >= b.x + b.w ? a : b))
        const edgeX = dx > 0 ? blk.x : blk.x + blk.w, sgn = dx > 0 ? 1 : -1
        const bendX = dx > 0 ? Math.max(fromPt.x + 0.12, Math.min(edgeX - 0.12, (fromPt.x + edgeX) / 2)) : Math.min(fromPt.x - 0.12, Math.max(edgeX + 0.12, (fromPt.x + edgeX) / 2))
        if ((bendX - fromPt.x) * sgn > 0.05 && (toPt.x - bendX) * sgn > 0.15) {
          adj1 = Math.max(10000, Math.min(90000, Math.round(((bendX - fromPt.x) / dx) * 100000)))
          avoidedBlocker = { side: 'start', bendX, blocker: blk }
        }
      }
    }

    let labelBox = null
    if (e.label) {
      const lw = Math.min(2.1, Math.max(0.50, (measureEmWidth(e.label, true) * 10) / 72 + 0.20)), lh = 0.23
      let lx = (fromPt.x + toPt.x) / 2 - lw / 2, ly = (fromPt.y + toPt.y) / 2 - lh / 2
      if (channelAnchor) { lx = channelAnchor.x - lw / 2; ly = channelAnchor.y - lh / 2 }
      else if (avoidedBlocker?.side === 'start') { lx = (avoidedBlocker.bendX + toPt.x) / 2 - lw / 2; ly = toPt.y - lh / 2 }
      else if (connectorPreset === 'straightConnector1' && orientation === 'vertical' && Math.abs(dy) < 0.62) lx = fromPt.x + 0.10
      else if (connectorPreset === 'bentConnector3' && orientation === 'vertical' && Math.abs(dx) > 0.35) lx = fromPt.x + dx * 0.62 - lw / 2
      else if (connectorPreset === 'bentConnector3' && orientation === 'horizontal' && Math.abs(dy) > 0.35) ly = fromPt.y + dy * 0.62 - lh / 2
      if (!channelAnchor && !avoidedBlocker && orientation === 'horizontal' && Math.abs(dx) < lw + 0.08) {
        const lifted = Math.min(fromPt.y, toPt.y) - lh - 0.06
        ly = lifted >= areaBox.y + 0.02 ? lifted : Math.max(fromPt.y, toPt.y) + 0.06
      }
      for (const n of positionedNodes) {
        if (n.id === src.id || n.id === dst.id) continue
        if (lx < n.x + n.w + 0.03 && lx + lw > n.x - 0.03 && ly < n.y + n.h + 0.03 && ly + lh > n.y - 0.03) {
          const below = n.y + n.h + 0.05
          ly = below + lh <= areaBox.y + areaBox.h - 0.02 ? below : Math.max(areaBox.y + 0.02, n.y - lh - 0.05)
        }
      }
      for (const prev of usedLabelAnchors) if (Math.abs(lx - prev.x) < lw * 0.78 && Math.abs(ly - prev.y) < lh * 0.92) ly += lh + 0.04
      lx = Math.max(areaBox.x + 0.02, Math.min(areaBox.x + areaBox.w - lw - 0.02, lx))
      ly = Math.max(areaBox.y + 0.02, Math.min(areaBox.y + areaBox.h - lh - 0.02, ly))
      usedLabelAnchors.push({ x: lx, y: ly })
      labelBox = { x: +lx.toFixed(4), y: +ly.toFixed(4), w: +lw.toFixed(4), h: lh, fontPt: 10 }
    }
    return { ...e, index: idx, outIdx, inIdx, orientation, connectorPreset, adj1, waypoints, fromPt: { x: +fromPt.x.toFixed(4), y: +fromPt.y.toFixed(4) }, toPt: { x: +toPt.x.toFixed(4), y: +toPt.y.toFixed(4) }, labelBox }
  }).filter(Boolean)

  return { mode: 'flowchart', direction, areaBox, subgraphs: subgraphBoxes, nodes: positionedNodes, edges: positionedEdges }
}

// ---------------------------------------------------------------------------
// 4. Mode B：Mermaid SequenceDiagram 解析器与确定性时序几何求解器
// ---------------------------------------------------------------------------

export function parseMermaidSequence(slideOrText) {
  const src = extractMermaidSource(slideOrText)
  return SEQ_AST_CACHE(src, () => {
    const rawLines = src.split('\n')
    const participants = [], partMap = new Map(), events = [], frames = [], frameStack = [], activeStacks = new Map(), activations = []
    let autonumber = false, msgCount = 0

    const ensureActor = (rawId, explicitLabel = '', kind = 'participant') => {
      const id = unquoteMermaidText(rawId).replace(/\s+/g, ' ').trim()
      if (!id) return null
      let p = partMap.get(id)
      if (!p) { p = { id, label: explicitLabel ? unquoteMermaidText(explicitLabel) : id, kind, index: participants.length }; participants.push(p); partMap.set(id, p) }
      else { if (explicitLabel) p.label = unquoteMermaidText(explicitLabel); if (kind === 'actor') p.kind = 'actor' }
      return p
    }
    const pushAct = (actorId, step) => {
      if (!activeStacks.has(actorId)) activeStacks.set(actorId, [])
      const st = activeStacks.get(actorId)
      st.push({ actorId, startStep: step, depth: st.length })
    }
    const popAct = (actorId, step) => {
      const st = activeStacks.get(actorId)
      if (!st?.length) return
      const item = st.pop()
      activations.push({ actorId, startStep: item.startStep, endStep: Math.max(item.startStep + 0.6, step), depth: item.depth })
    }

    for (let i = 0; i < rawLines.length; i += 1) {
      const line = rawLines[i].trim()
      if (!line || (i === 0 && /^sequenceDiagram\b/i.test(line)) || /^(?:title|links|link|box)\b/i.test(line)) continue
      if (/^autonumber\b/i.test(line)) { autonumber = true; continue }
      const actorDecl = /^(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i.exec(line)
      if (actorDecl) { ensureActor(actorDecl[2], actorDecl[3] ?? '', actorDecl[1].toLowerCase()); continue }
      const actCmd = /^(activate|deactivate)\s+(.+)$/i.exec(line)
      if (actCmd) {
        const p = ensureActor(actCmd[2])
        if (p) { const curStep = Math.max(0, events.length - 0.25); if (actCmd[1].toLowerCase() === 'activate') pushAct(p.id, curStep); else popAct(p.id, curStep) }
        continue
      }
      const noteM = /^Note\s+(left of|right of|over)\s+([^:]+?)\s*:\s*(.+)$/i.exec(line)
      if (noteM) {
        const pl = noteM[1].toLowerCase()
        const placement = pl.startsWith('left') ? 'left' : pl.startsWith('right') ? 'right' : 'over'
        const actors = noteM[2].split(',').map((s) => ensureActor(s.trim())).filter(Boolean)
        if (actors.length) events.push({ type: 'note', step: events.length, placement, actors: actors.map((a) => a.id), text: unquoteMermaidText(noteM[3]) })
        continue
      }
      const fOpen = /^(loop|alt|opt|par|critical|break)\b\s*(.*)$/i.exec(line)
      if (fOpen) {
        const frame = { kind: fOpen[1].toLowerCase(), label: unquoteMermaidText(fOpen[2]), startStep: events.length, endStep: events.length, dividers: [], depth: frameStack.length }
        frames.push(frame); frameStack.push(frame); events.push({ type: 'frame-start', step: events.length, frame }); continue
      }
      const fDiv = /^(else|and|option)\b\s*(.*)$/i.exec(line)
      if (fDiv && frameStack.length > 0) {
        const div = { kind: fDiv[1].toLowerCase(), label: unquoteMermaidText(fDiv[2]), step: events.length }
        frameStack[frameStack.length - 1].dividers.push(div); events.push({ type: 'frame-divider', step: events.length, divider: div }); continue
      }
      if (/^end\s*$/i.test(line)) { const closed = frameStack.pop(); if (closed) closed.endStep = Math.max(closed.startStep, events.length - 1); continue }
      const msgM = /^([^-=:>]+?)\s*(--?>>|--?>|--?[xX]|--?\))([+-])?\s*([^:]+?)\s*:\s*(.*)$/.exec(line)
      if (msgM) {
        const srcA = ensureActor(msgM[1]), arrow = msgM[2], actMod = msgM[3] || '', dstA = ensureActor(msgM[4])
        if (!srcA || !dstA) continue
        msgCount += 1
        const rawText = unquoteMermaidText(msgM[5]), text = autonumber ? msgCount + '. ' + rawText : rawText
        const head = arrow.endsWith('>>') ? 'filled' : /[xX]$/.test(arrow) ? 'cross' : arrow.endsWith(')') ? 'async' : 'open'
        const stepIdx = events.length
        events.push({ type: 'message', step: stepIdx, from: srcA.id, to: dstA.id, arrow, dash: arrow.startsWith('--') ? 'dash' : '', head, text })
        if (actMod === '+') pushAct(dstA.id, stepIdx); else if (actMod === '-') popAct(srcA.id, stepIdx)
      }
    }

    const finalStep = Math.max(0, events.length - 1)
    while (frameStack.length > 0) { const f = frameStack.pop(); f.endStep = Math.max(f.startStep, finalStep) }
    for (const [actorId, st] of activeStacks.entries()) {
      while (st.length > 0) { const it = st.pop(); activations.push({ actorId, startStep: it.startStep, endStep: Math.max(it.startStep + 0.6, finalStep), depth: it.depth }) }
    }
    return { mode: 'sequence', autonumber, participants, events, frames, activations }
  })
}

export function layoutMermaidSequence(astInput, areaBox = { x: 0.62, y: 1.86, w: 12.09, h: 4.78 }) {
  const ast = astInput?.mode === 'sequence' ? astInput : parseMermaidSequence(astInput)
  const rawParts = ast.participants.length > 0 ? ast.participants : [
    { id: 'Client', label: 'Client', kind: 'participant', index: 0 },
    { id: 'Server', label: 'Server', kind: 'participant', index: 1 },
  ]
  const pCount = rawParts.length, firstId = rawParts[0].id, lastId = rawParts[pCount - 1].id
  const hasLeftNote = ast.events.some((e) => e.type === 'note' && e.placement === 'left' && e.actors[0] === firstId)
  const hasRightExtra = ast.events.some((e) => (e.type === 'note' && e.placement === 'right' && e.actors[e.actors.length - 1] === lastId) || (e.type === 'message' && e.from === lastId && e.to === lastId))
  const notePad = pCount >= 10 ? 1.15 : 1.55, edgePad = pCount >= 10 ? 0.12 : 0.24
  const leftPad = hasLeftNote ? notePad : edgePad, rightPad = hasRightExtra ? notePad : edgePad
  const usableW = Math.max(2.4, areaBox.w - leftPad - rightPad)

  const headH = 0.48, footH = 0.42, topY = areaBox.y + 0.02, botY = areaBox.y + areaBox.h - footH - 0.02
  const colSpan = pCount === 1 ? usableW : usableW / pCount
  const minGap = pCount <= 1 ? 0 : Math.min(0.10, usableW / (pCount * 8))
  const maxFitW = pCount <= 1 ? 2.10 : (usableW - (pCount - 1) * minGap) / pCount
  const desiredW = pCount === 1 ? Math.min(2.10, usableW) : Math.min(2.10, Math.max(0.96, colSpan * 0.74))
  const boxW = Math.min(desiredW, maxFitW)
  const minPartPt = boxW < 0.85 ? 8 : 10

  const participants = rawParts.map((p, idx) => {
    const cx = pCount === 1 ? areaBox.x + leftPad + usableW / 2 : areaBox.x + leftPad + boxW / 2 + idx * ((usableW - boxW) / (pCount - 1))
    const fit = computeTextFit(p.label, { w: Math.max(0.14, boxW - 0.10), h: headH - 0.08 }, 'cardTitle', { maxPt: 12.5, minPt: minPartPt, padXPt: 3, padYPt: 2 })
    return {
      ...p, cx: +cx.toFixed(4), w: +boxW.toFixed(4), fontPt: Math.max(minPartPt, fit.fontPt),
      topBox: { x: +(cx - boxW / 2).toFixed(4), y: +topY.toFixed(4), w: +boxW.toFixed(4), h: headH },
      bottomBox: { x: +(cx - boxW / 2).toFixed(4), y: +botY.toFixed(4), w: +boxW.toFixed(4), h: footH },
      lifelineTopY: +(topY + headH).toFixed(4), lifelineBottomY: +botY.toFixed(4),
    }
  })

  const partById = new Map(participants.map((p) => [p.id, p]))
  const bandTop = topY + headH + 0.22, bandBottom = botY - 0.18, bandH = Math.max(0.8, bandBottom - bandTop)
  const weights = ast.events.map((ev) => (ev.type === 'frame-start' ? 1.15 : ev.type === 'frame-divider' ? 1.02 : ev.type === 'note' ? 1.32 : ev.type === 'message' && ev.from === ev.to ? 1.38 : 0.88))
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1
  const unitH = Math.min(0.62, bandH / totalWeight)
  let cursorY = bandTop + Math.max(0, (bandH - totalWeight * unitH) * 0.28)
  const stepYs = ast.events.map((_, i) => { const slotH = weights[i] * unitH, sy = cursorY + slotH * 0.54; cursorY += slotH; return sy })

  const yAtStep = (s) => {
    if (!stepYs.length) return (bandTop + bandBottom) / 2
    const lo = Math.max(0, Math.min(stepYs.length - 1, Math.floor(s))), hi = Math.max(0, Math.min(stepYs.length - 1, Math.ceil(s)))
    const frac = s - Math.floor(s)
    return stepYs[lo] * (1 - frac) + stepYs[hi] * frac
  }

  const minPx = Math.min(...participants.map((p) => p.topBox.x)), maxPx = Math.max(...participants.map((p) => p.topBox.x + p.w))
  const positionedFrames = ast.frames.map((f, fIdx) => {
    const y1 = Math.max(topY + headH + 0.06, (stepYs[f.startStep] ?? bandTop) - unitH * 0.42)
    const y2 = Math.min(botY - 0.06, (stepYs[f.endStep] ?? bandBottom) + unitH * 0.44)
    const inset = f.depth * 0.14
    const fx = Math.max(areaBox.x + 0.04, minPx - 0.18 + inset)
    const fw = Math.min(areaBox.x + areaBox.w - 0.04 - fx, maxPx - minPx + 0.36 - inset * 2)
    return {
      id: 'frame_' + (fIdx + 1), kind: f.kind.toUpperCase(), label: f.label,
      x: +fx.toFixed(4), y: +y1.toFixed(4), w: +Math.max(1.6, fw).toFixed(4), h: +Math.max(0.52, y2 - y1).toFixed(4),
      dividers: f.dividers.map((d) => ({ kind: d.kind, label: d.label, y: +((stepYs[d.step] ?? (y1 + y2) / 2) - unitH * 0.34).toFixed(4) })),
    }
  })

  const actW = 0.15
  const positionedActivations = ast.activations.map((act, idx) => {
    const p = partById.get(act.actorId)
    if (!p) return null
    const ay1 = Math.max(topY + headH + 0.08, yAtStep(act.startStep) - 0.04)
    const ay2 = Math.min(botY - 0.08, Math.max(ay1 + 0.24, yAtStep(act.endStep) + 0.06))
    return { id: 'act_' + (idx + 1), actorId: act.actorId, x: +(p.cx - actW / 2 + act.depth * 0.05).toFixed(4), y: +ay1.toFixed(4), w: actW, h: +(ay2 - ay1).toFixed(4) }
  }).filter(Boolean)

  const positionedMessages = [], positionedNotes = []
  const msgFontPt = ast.events.filter((e) => e.type === 'message').length >= 9 ? 10 : 10.5
  let prevNoteBottom = -Infinity

  ast.events.forEach((ev, idx) => {
    const rawY = stepYs[idx] ?? bandTop
    if (ev.type === 'message') {
      const y = Number.isFinite(prevNoteBottom) ? Math.min(bandBottom - 0.04, Math.max(rawY, prevNoteBottom + 0.33)) : rawY
      prevNoteBottom = -Infinity
      const src = partById.get(ev.from), dst = partById.get(ev.to)
      if (!src || !dst) return
      if (src.id === dst.id) {
        const loopW = Math.min(0.68, Math.max(0.42, colSpan * 0.30)), loopH = Math.min(0.32, Math.max(0.20, unitH * 0.46)), startX = src.cx + 0.08
        const lblW = Math.min(2.4, Math.max(0.9, (measureEmWidth(ev.text, false) * msgFontPt) / 72 + 0.24))
        positionedMessages.push({
          ...ev, isSelf: true, y: +y.toFixed(4), x1: +startX.toFixed(4), x2: +(startX + loopW).toFixed(4), loopH: +loopH.toFixed(4), fontPt: msgFontPt,
          labelBox: { x: +Math.min(areaBox.x + areaBox.w - lblW - 0.04, startX + loopW + 0.08).toFixed(4), y: +(y - loopH * 0.55).toFixed(4), w: +lblW.toFixed(4), h: 0.26 },
        })
      } else {
        const dirSign = dst.cx >= src.cx ? 1 : -1, off = Math.min(0.08, Math.abs(dst.cx - src.cx) * 0.25)
        const x1 = src.cx + dirSign * off, x2 = dst.cx - dirSign * off
        const spanW = Math.max(0.7, Math.abs(x2 - x1) - 0.14)
        const textW = Math.min(spanW, Math.max(0.65, (measureEmWidth(ev.text, false) * msgFontPt) / 72 + 0.22))
        positionedMessages.push({
          ...ev, isSelf: false, y: +y.toFixed(4), x1: +x1.toFixed(4), x2: +x2.toFixed(4), fontPt: msgFontPt,
          labelBox: { x: +((x1 + x2) / 2 - textW / 2).toFixed(4), y: +(y - 0.26).toFixed(4), w: +textW.toFixed(4), h: 0.23 },
        })
      }
    } else if (ev.type === 'note') {
      const actors = ev.actors.map((id) => partById.get(id)).filter(Boolean)
      if (!actors.length) return
      const minC = Math.min(...actors.map((a) => a.cx)), maxC = Math.max(...actors.map((a) => a.cx))
      let nw = Math.min(3.6, Math.max(1.45, (measureEmWidth(ev.text, false) * 10) / 72 + 0.42)), nx = minC - nw / 2
      if (ev.placement === 'left') {
        const avail = Math.max(0.75, minC - actors[0].w / 2 - 0.10 - (areaBox.x + 0.03))
        nw = Math.min(2.65, avail, nw); nx = Math.max(areaBox.x + 0.03, minC - actors[0].w / 2 - nw - 0.10)
      } else if (ev.placement === 'right') {
        const avail = Math.max(0.75, (areaBox.x + areaBox.w - 0.03) - (maxC + actors[actors.length - 1].w / 2 + 0.10))
        nw = Math.min(2.65, avail, nw); nx = Math.min(areaBox.x + areaBox.w - nw - 0.03, maxC + actors[actors.length - 1].w / 2 + 0.10)
      } else if (actors.length >= 2) {
        nw = Math.min(areaBox.w - 0.12, Math.max(nw, maxC - minC + 0.90)); nx = (minC + maxC) / 2 - nw / 2
      } else {
        nw = Math.min(2.65, areaBox.w - 0.12, nw); nx = minC - nw / 2
      }
      nx = Math.max(areaBox.x + 0.03, Math.min(areaBox.x + areaBox.w - nw - 0.03, nx))
      const noteLines = wrapNodeLabelLines(ev.text, Math.max(8, Math.floor(((nw - 0.22) * 72) / 10.2)))
      const noteH = Math.min(0.56, Math.max(noteLines.length > 1 ? 0.44 : 0.34, unitH * (noteLines.length > 1 ? 0.82 : 0.68)))
      const noteFit = computeTextFit(noteLines, { w: Math.max(0.6, nw - 0.20), h: Math.max(0.24, noteH - 0.06) }, 'cardBody', { maxPt: 10, minPt: 8.5, padXPt: 2, padYPt: 1, lineHeight: 1.15, spaceAfterPt: 0, bold: false })
      const ny = Math.max(bandTop - 0.06, Math.min(bandBottom - noteH, rawY - noteH / 2))
      prevNoteBottom = ny + noteH
      positionedNotes.push({ ...ev, lines: noteLines, x: +nx.toFixed(4), y: +ny.toFixed(4), w: +nw.toFixed(4), h: +noteH.toFixed(4), fontPt: Math.max(8.5, noteFit.fontPt) })
    }
  })

  positionedFrames.forEach((f) => {
    for (const note of positionedNotes) {
      if (note.y >= f.y - 0.05 && note.y + note.h <= f.y + f.h + 0.08) {
        const l = Math.max(areaBox.x + 0.02, Math.min(f.x, note.x - 0.10)), r = Math.min(areaBox.x + areaBox.w - 0.02, Math.max(f.x + f.w, note.x + note.w + 0.10))
        f.x = +l.toFixed(4); f.w = +Math.max(1.6, r - l).toFixed(4)
      }
    }
  })

  return { mode: 'sequence', areaBox, participants, frames: positionedFrames, activations: positionedActivations, messages: positionedMessages, notes: positionedNotes }
}

export function compileMermaidSlide(slideOrText, areaBox = { x: 0.62, y: 1.86, w: 12.09, h: 4.78 }, fallbackVariant = '') {
  const src = extractMermaidSource(slideOrText)
  const mode = detectMermaidMode(src, fallbackVariant || slideOrText?.variant)
  const key = `${mode}|${areaBox.x},${areaBox.y},${areaBox.w},${areaBox.h}|${src}`
  return COMPILE_CACHE(key, () => (mode === 'sequence' ? layoutMermaidSequence(parseMermaidSequence(src), areaBox) : layoutMermaidFlowchart(parseMermaidFlowchart(src), areaBox)))
}

// ---------------------------------------------------------------------------
// 5. PPTX 原生 OOXML 渲染器（100% <p:sp> 节点 + <p:cxnSp> <a:stCxn>/<a:endCxn> 连接线）
// ---------------------------------------------------------------------------

const FLOW_M_STD = { l: 0.04, r: 0.04, t: 0.02, b: 0.02 }
function resolveFlowNodePreset(shape, box, chromeCfg) {
  if (shape === 'stadium') return { preset: 'flowChartTerminator', marginsIn: FLOW_M_STD }
  if (shape === 'diamond') return { preset: 'diamond', marginsIn: { l: 0.02, r: 0.02, t: 0.02, b: 0.02 } }
  if (shape === 'cylinder') return { preset: 'can', adjs: { adj: 20000 }, marginsIn: FLOW_M_STD }
  if (shape === 'circle') return { preset: 'ellipse', marginsIn: FLOW_M_STD }
  if (shape === 'subroutine') return { preset: 'flowChartPredefinedProcess', marginsIn: FLOW_M_STD }
  if (shape === 'hexagon') return { preset: 'hexagon', marginsIn: { l: 0.10, r: 0.10, t: 0.03, b: 0.03 } }
  if (shape === 'parallelogram') return { preset: 'parallelogram', marginsIn: { l: 0.12, r: 0.12, t: 0.03, b: 0.03 } }
  if (shape === 'round') return { preset: 'roundRect', adj: roundRectAdj(box.w, box.h, Math.max(14, chromeCfg.cardRadiusPx || 14)), marginsIn: FLOW_M_STD }
  const r = chromeCfg.cardRadiusPx > 0 ? Math.min(10, chromeCfg.cardRadiusPx) : 6
  return { preset: r > 0 ? 'roundRect' : 'rect', adj: roundRectAdj(box.w, box.h, r), marginsIn: FLOW_M_STD }
}

function resolveOoxmlConnectionSite(shape, cardinalIdx) {
  const idx = ((cardinalIdx % 4) + 4) % 4
  return shape === 'cylinder' ? [0, 2, 3, 4][idx] : shape === 'circle' ? [0, 2, 4, 6][idx] : idx
}

function resolveFlowNodePalette(node, theme) {
  const tk = theme.tokens, cs = node.customStyle || {}
  const cFill = validHex(cs.fill), cStroke = validHex(cs.stroke), cColor = validHex(cs.color)
  if (cFill) return { fill: cFill, stroke: cStroke || tk.accentPrimary, textColor: cColor || (relativeLuminance(cFill) < 0.38 ? '#FFFFFF' : '#0F172A'), strokePt: 1.25, bold: true }
  if (node.shape === 'stadium' || (node.isRoot && node.shape !== 'diamond')) return { fill: tk.accentPrimary, stroke: tk.accentPrimary, textColor: tk.inkOnAccent, strokePt: 1.25, bold: true }
  if (node.shape === 'diamond') return { fill: tk.accentSoft, stroke: tk.accentPrimary, textColor: tk.accentText, strokePt: 1.35, bold: true }
  if (node.shape === 'cylinder') return { fill: tk.surface2, stroke: tk.accentSecondary, textColor: tk.inkPrimary, strokePt: 1.15, bold: true }
  if (node.shape === 'subroutine' || node.shape === 'circle') return { fill: tk.accentSoft, stroke: tk.accentSecondary, textColor: tk.inkPrimary, strokePt: 1.1, bold: true }
  if (node.isSink) return { fill: tk.accentSoft, stroke: tk.accentPrimary, textColor: tk.inkPrimary, strokePt: 1.15, bold: true }
  return { fill: tk.surface1, stroke: tk.hairline, textColor: tk.inkPrimary, strokePt: 1.0, bold: false }
}

function renderFlowchartPptx(model, nextIdFn, chromeCfg, theme, langAttr) {
  const ox = createOoxmlCtx(nextIdFn, theme, langAttr, chromeCfg), tk = theme.tokens, shapes = []
  const sgFill = theme.dark ? mixHex(tk.surface1, tk.accentPrimary, 0.12) : mixHex(tk.surface1, tk.accentSoft, 0.42)

  model.subgraphs.forEach((sg, idx) => {
    shapes.push(ox.text('Mermaid Subgraph ' + sg.id, sg, sg.title, {
      preset: 'roundRect', adj: roundRectAdj(sg.w, sg.h, Math.max(8, chromeCfg.cardRadiusPx)),
      fill: sgFill, stroke: idx % 2 === 0 ? tk.accentPrimary : tk.accentSecondary, strokePt: 1.0, dash: 'dash',
      anchor: 't', marginsIn: { l: 0.14, r: 0.14, t: 0.06, b: 0.04 },
      sizePt: 10.5, color: tk.accentText, bold: true, align: 'l', heading: true, lineHeight: 1.15,
    }))
  })

  const nodeSpids = new Map(model.nodes.map((n) => [n.id, nextIdFn()]))
  const nodeById = new Map(model.nodes.map((n) => [n.id, n]))
  model.nodes.forEach((node) => {
    const geom = resolveFlowNodePreset(node.shape, node, chromeCfg), pal = resolveFlowNodePalette(node, theme)
    shapes.push(ox.text('Mermaid Node ' + node.id, node, node.lines.map((ln, i) => [ln, { bold: pal.bold || i === 0 }]), {
      preset: geom.preset, adj: geom.adj, adjs: geom.adjs, fill: pal.fill, stroke: pal.stroke, strokePt: pal.strokePt,
      shadow: theme.shadow && !chromeCfg.cardBorderless, anchor: 'ctr', autofit: false, marginsIn: geom.marginsIn,
      sizePt: node.fontPt, color: pal.textColor, align: 'ctr', heading: pal.bold, lineHeight: 1.16,
    }, nodeSpids.get(node.id)))
  })

  const labelShapes = []
  model.edges.forEach((edge) => {
    const srcSpid = nodeSpids.get(edge.from), dstSpid = nodeSpids.get(edge.to)
    const outOoxml = resolveOoxmlConnectionSite(nodeById.get(edge.from)?.shape, edge.outIdx)
    const inOoxml = resolveOoxmlConnectionSite(nodeById.get(edge.to)?.shape, edge.inIdx)
    const color = edge.thick ? tk.accentPrimary : (theme.dark ? tk.inkSecondary : mixHex(tk.inkSecondary, tk.accentPrimary, 0.32))
    const widthPt = edge.thick ? 2.25 : 1.4

    if (Array.isArray(edge.waypoints) && edge.waypoints.length >= 3) {
      for (let wi = 0; wi < edge.waypoints.length - 1; wi += 1) {
        const first = wi === 0, last = wi === edge.waypoints.length - 2
        shapes.push(ooxmlConnector(nextIdFn(), 'Mermaid Edge ' + edge.from + '->' + edge.to + ' Seg ' + (wi + 1), edge.waypoints[wi], edge.waypoints[wi + 1], {
          stCxn: first ? { id: srcSpid, idx: outOoxml } : null, endCxn: last ? { id: dstSpid, idx: inOoxml } : null,
          color, widthPt, dash: edge.dash, headArrow: first && Boolean(edge.headArrow), tailArrow: last && Boolean(edge.tailArrow),
        }))
      }
    } else {
      shapes.push(ooxmlConnector(nextIdFn(), 'Mermaid Edge ' + edge.from + '->' + edge.to, edge.fromPt, edge.toPt, {
        preset: edge.connectorPreset, orientation: edge.orientation, adj1: edge.adj1 ?? 50000,
        stCxn: { id: srcSpid, idx: outOoxml }, endCxn: { id: dstSpid, idx: inOoxml },
        color, widthPt, dash: edge.dash, headArrow: edge.headArrow, tailArrow: edge.tailArrow,
      }))
    }
    if (edge.label && edge.labelBox) {
      labelShapes.push(ox.pill('Mermaid Edge Label ' + edge.id, edge.labelBox, edge.label, {
        fill: tk.canvas, stroke: tk.accentPrimary, strokePt: 0.75, autofit: false,
        marginsIn: { l: 0.04, r: 0.04, t: 0.01, b: 0.01 }, sizePt: edge.labelBox.fontPt, color: tk.accentText, lineHeight: 1.05,
      }))
    }
  })

  shapes.push(...labelShapes)
  return shapes.join('')
}

function renderSequencePptx(model, nextIdFn, chromeCfg, theme, langAttr) {
  const ox = createOoxmlCtx(nextIdFn, theme, langAttr, chromeCfg), tk = theme.tokens, shapes = []
  const cardPreset = chromeCfg.cardRadiusPx > 0 ? 'roundRect' : 'rect'
  const frameFill = theme.dark ? mixHex(tk.surface1, tk.accentPrimary, 0.10) : mixHex(tk.surface1, tk.accentSoft, 0.36)
  const condMargins = { l: 0.02, r: 0.02, t: 0, b: 0 }

  model.frames.forEach((frame) => {
    shapes.push(ox.rect('Sequence Frame ' + frame.kind, frame, { preset: 'rect', fill: frameFill, fillAlpha: 0.85, stroke: tk.accentPrimary, strokePt: 1.0 }))
    const tagW = Math.min(0.86, Math.max(0.56, frame.kind.length * 0.12 + 0.24))
    shapes.push(ox.text('Sequence Frame Tag ' + frame.kind, { x: frame.x, y: frame.y, w: tagW, h: 0.24 }, frame.kind, {
      preset: 'homePlate', adjs: { adj: 22000 }, fill: tk.accentPrimary, marginsIn: { l: 0.04, r: 0.08, t: 0.01, b: 0.01 },
      sizePt: 9.5, color: tk.inkOnAccent, bold: true, align: 'ctr', heading: true, lineHeight: 1.0,
    }))
    if (frame.label) {
      shapes.push(ox.text('Sequence Frame Cond ' + frame.kind, { x: frame.x + tagW + 0.08, y: frame.y + 0.01, w: Math.max(0.6, frame.w - tagW - 0.14), h: 0.23 }, '[' + frame.label + ']', {
        txBox: true, marginsIn: condMargins, sizePt: 10, color: tk.accentText, bold: true, align: 'l', lineHeight: 1.05,
      }))
    }
    frame.dividers.forEach((div, dIdx) => {
      shapes.push(ox.line('Sequence Frame Divider ' + (dIdx + 1), { x: frame.x, y: div.y }, { x: frame.x + frame.w, y: div.y }, { color: tk.accentPrimary, widthPt: 0.85, dash: 'dash' }))
      shapes.push(ox.text('Sequence Frame Else ' + (dIdx + 1), { x: frame.x + 0.10, y: div.y + 0.02, w: Math.max(0.8, frame.w - 0.20), h: 0.22 }, '[' + (div.label ? div.kind + ' ' + div.label : div.kind) + ']', {
        txBox: true, marginsIn: condMargins, sizePt: 9.5, color: tk.accentText, bold: true, align: 'l', lineHeight: 1.05,
      }))
    })
  })

  model.participants.forEach((p, idx) => {
    const topSpid = nextIdFn(), botSpid = nextIdFn(), isPrimary = idx === 0
    const displayLabel = p.kind === 'actor' ? '◈ ' + p.label : p.label
    shapes.push(ox.text('Sequence Participant Top ' + p.id, p.topBox, displayLabel, {
      preset: cardPreset, adj: roundRectAdj(p.topBox.w, p.topBox.h, Math.min(8, chromeCfg.cardRadiusPx)),
      fill: isPrimary ? tk.accentPrimary : tk.surface2, stroke: tk.accentPrimary, strokePt: isPrimary ? 1.25 : 1.0,
      marginsIn: { l: 0.08, r: 0.08, t: 0.04, b: 0.04 }, sizePt: p.fontPt, color: isPrimary ? tk.inkOnAccent : tk.inkPrimary, bold: true, align: 'ctr', heading: true, lineHeight: 1.15,
    }, topSpid))
    shapes.push(ox.text('Sequence Participant Bottom ' + p.id, p.bottomBox, displayLabel, {
      preset: cardPreset, adj: roundRectAdj(p.bottomBox.w, p.bottomBox.h, Math.min(8, chromeCfg.cardRadiusPx)),
      fill: tk.surface1, stroke: tk.hairline, strokePt: 0.85, marginsIn: { l: 0.08, r: 0.08, t: 0.03, b: 0.03 },
      sizePt: Math.max(p.fontPt >= 10 ? 10 : 7.5, p.fontPt - 0.5), color: tk.inkSecondary, bold: true, align: 'ctr', heading: true, lineHeight: 1.1,
    }, botSpid))
    shapes.push(ooxmlConnector(nextIdFn(), 'Sequence Lifeline ' + p.id, { x: p.cx, y: p.lifelineTopY }, { x: p.cx, y: p.lifelineBottomY }, {
      preset: 'straightConnector1', stCxn: { id: topSpid, idx: 2 }, endCxn: { id: botSpid, idx: 0 }, color: tk.inkMuted, widthPt: 1.0, dash: 'dash', tailArrow: false,
    }))
  })

  model.activations.forEach((act) => shapes.push(ox.rect('Sequence Activation ' + act.id, act, { preset: 'rect', fill: tk.accentSoft, stroke: tk.accentPrimary, strokePt: 1.0 })))

  model.messages.forEach((msg, idx) => {
    const color = msg.dash ? tk.accentSecondary : tk.accentPrimary
    const tailEndType = msg.head === 'cross' ? 'oval' : msg.head === 'open' || msg.head === 'async' ? 'arrow' : 'triangle'
    if (msg.isSelf) {
      const yTop = msg.y - msg.loopH / 2, yBot = msg.y + msg.loopH / 2
      shapes.push(ox.line('Sequence Self Out ' + (idx + 1), { x: msg.x1, y: yTop }, { x: msg.x2, y: yTop }, { color, widthPt: 1.35, dash: msg.dash }))
      shapes.push(ox.line('Sequence Self Down ' + (idx + 1), { x: msg.x2, y: yTop }, { x: msg.x2, y: yBot }, { color, widthPt: 1.35, dash: msg.dash }))
      shapes.push(ooxmlConnector(nextIdFn(), 'Sequence Message ' + (idx + 1), { x: msg.x2, y: yBot }, { x: msg.x1, y: yBot }, { preset: 'straightConnector1', color, widthPt: 1.35, dash: msg.dash, tailArrow: true, tailEndType }))
    } else {
      shapes.push(ooxmlConnector(nextIdFn(), 'Sequence Message ' + (idx + 1), { x: msg.x1, y: msg.y }, { x: msg.x2, y: msg.y }, { preset: 'straightConnector1', color, widthPt: 1.4, dash: msg.dash, tailArrow: true, tailEndType }))
    }
    if (msg.text) {
      shapes.push(ox.text('Sequence Label ' + (idx + 1), msg.labelBox, msg.text, {
        preset: 'roundRect', adj: 24000, fill: tk.canvas, fillAlpha: 0.92, marginsIn: { l: 0.04, r: 0.04, t: 0.01, b: 0.01 },
        sizePt: msg.fontPt, color: tk.inkPrimary, bold: !msg.dash, align: msg.isSelf ? 'l' : 'ctr', lineHeight: 1.08,
      }))
    }
  })

  const noteFill = theme.dark ? mixHex(tk.surface2, tk.warning, 0.18) : mixHex(tk.surface1, '#FEF3C7', 0.65)
  model.notes.forEach((note, idx) => {
    const lines = Array.isArray(note.lines) && note.lines.length > 0 ? note.lines : [note.text]
    shapes.push(ox.text('Sequence Note ' + (idx + 1), note, lines, {
      preset: 'foldedCorner', fill: noteFill, stroke: tk.accentSecondary, strokePt: 0.85,
      marginsIn: { l: 0.07, r: 0.09, t: 0.03, b: 0.03 }, sizePt: note.fontPt, color: tk.inkPrimary, align: 'ctr', lineHeight: 1.14,
    }))
  })
  return shapes.join('')
}

export function renderMermaidPptx(slide, area, nextIdFn, chromeCfg, theme, langAttr) {
  const model = compileMermaidSlide(slide, area, slide.variant)
  return model.mode === 'sequence' ? renderSequencePptx(model, nextIdFn, chromeCfg, theme, langAttr) : renderFlowchartPptx(model, nextIdFn, chromeCfg, theme, langAttr)
}

// ---------------------------------------------------------------------------
// 6. HTML 语义化矢量图渲染器（<svg class="deck-mermaid-svg">）
// ---------------------------------------------------------------------------

const f1 = (v) => v.toFixed(1)

function svgFlowShapeMarkup(node, px) {
  const x = px(node.x), y = px(node.y), w = px(node.w), h = px(node.h), sh = node.shape
  const cls = 'mm-node mm-shape-' + escapeHtml(sh) + (node.isRoot ? ' is-root' : node.isSink ? ' is-sink' : '')
  const cFill = validHex(node.customStyle?.fill), cStroke = validHex(node.customStyle?.stroke)
  const st = cFill ? ` style="fill:${escapeHtml(cFill)};stroke:${escapeHtml(cStroke || 'var(--accent)')}"` : ''

  if (sh === 'diamond') return `<polygon class="${cls}" points="${f1(x + w / 2)},${f1(y)} ${f1(x + w)},${f1(y + h / 2)} ${f1(x + w / 2)},${f1(y + h)} ${f1(x)},${f1(y + h / 2)}"${st}/>`
  if (sh === 'hexagon') { const d = Math.min(20, w * 0.16); return `<polygon class="${cls}" points="${f1(x + d)},${f1(y)} ${f1(x + w - d)},${f1(y)} ${f1(x + w)},${f1(y + h / 2)} ${f1(x + w - d)},${f1(y + h)} ${f1(x + d)},${f1(y + h)} ${f1(x)},${f1(y + h / 2)}"${st}/>` }
  if (sh === 'parallelogram') { const sk = Math.min(20, w * 0.14); return `<polygon class="${cls}" points="${f1(x + sk)},${f1(y)} ${f1(x + w)},${f1(y)} ${f1(x + w - sk)},${f1(y + h)} ${f1(x)},${f1(y + h)}"${st}/>` }
  if (sh === 'circle') return `<ellipse class="${cls}" cx="${f1(x + w / 2)}" cy="${f1(y + h / 2)}" rx="${f1(w / 2)}" ry="${f1(h / 2)}"${st}/>`
  if (sh === 'stadium') { const r = f1(h / 2); return `<rect class="${cls}" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" rx="${r}" ry="${r}"${st}/>` }
  if (sh === 'cylinder') {
    const ry = Math.min(11, h * 0.16), x1 = f1(x), x2 = f1(x + w), yT = f1(y + ry), yB = f1(y + h - ry), rx = f1(w / 2), ryS = f1(ry)
    return `<path class="${cls}" d="M ${x1} ${yT} A ${rx} ${ryS} 0 0 1 ${x2} ${yT} L ${x2} ${yB} A ${rx} ${ryS} 0 0 1 ${x1} ${yB} Z"${st}/><path class="mm-cyl-cap" d="M ${x1} ${yT} A ${rx} ${ryS} 0 0 0 ${x2} ${yT}"/>`
  }
  if (sh === 'subroutine') {
    const ins = Math.max(8, w * 0.09)
    return `<rect class="${cls}" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" rx="6"${st}/><line class="mm-sub-rail" x1="${f1(x + ins)}" y1="${f1(y)}" x2="${f1(x + ins)}" y2="${f1(y + h)}"/><line class="mm-sub-rail" x1="${f1(x + w - ins)}" y1="${f1(y)}" x2="${f1(x + w - ins)}" y2="${f1(y + h)}"/>`
  }
  return `<rect class="${cls}" x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" rx="${sh === 'round' ? 14 : 8}"${st}/>`
}

function buildEdgePathSvg(edge, px) {
  if (Array.isArray(edge.waypoints) && edge.waypoints.length >= 3) {
    const pts = edge.waypoints.map((pt) => ({ x: px(pt.x), y: px(pt.y) }))
    const parts = [`M ${f1(pts[0].x)} ${f1(pts[0].y)}`]
    for (let i = 1; i < pts.length - 1; i += 1) {
      const prev = pts[i - 1], cur = pts[i], next = pts[i + 1]
      const d1 = Math.hypot(cur.x - prev.x, cur.y - prev.y), d2 = Math.hypot(next.x - cur.x, next.y - cur.y)
      const cr = Math.min(10, d1 / 2, d2 / 2)
      if (cr < 2) parts.push(`L ${f1(cur.x)} ${f1(cur.y)}`)
      else parts.push(`L ${f1(cur.x - ((cur.x - prev.x) / d1) * cr)} ${f1(cur.y - ((cur.y - prev.y) / d1) * cr)} Q ${f1(cur.x)} ${f1(cur.y)} ${f1(cur.x + ((next.x - cur.x) / d2) * cr)} ${f1(cur.y + ((next.y - cur.y) / d2) * cr)}`)
    }
    const last = pts[pts.length - 1]
    return parts.concat(`L ${f1(last.x)} ${f1(last.y)}`).join(' ')
  }
  const x1 = px(edge.fromPt.x), y1 = px(edge.fromPt.y), x2 = px(edge.toPt.x), y2 = px(edge.toPt.y)
  if (edge.connectorPreset === 'straightConnector1') return `M ${f1(x1)} ${f1(y1)} L ${f1(x2)} ${f1(y2)}`
  const bendFrac = Math.max(0.1, Math.min(0.9, (edge.adj1 ?? 50000) / 100000))
  const sx = x2 >= x1 ? 1 : -1, sy = y2 >= y1 ? 1 : -1
  if (edge.orientation === 'vertical') {
    const my = y1 + (y2 - y1) * bendFrac, er = Math.min(8, Math.abs(x2 - x1) / 2, Math.abs(my - y1), Math.abs(y2 - my))
    if (er < 2) return `M ${f1(x1)} ${f1(y1)} L ${f1(x1)} ${f1(my)} L ${f1(x2)} ${f1(my)} L ${f1(x2)} ${f1(y2)}`
    return `M ${f1(x1)} ${f1(y1)} L ${f1(x1)} ${f1(my - sy * er)} Q ${f1(x1)} ${f1(my)} ${f1(x1 + sx * er)} ${f1(my)} L ${f1(x2 - sx * er)} ${f1(my)} Q ${f1(x2)} ${f1(my)} ${f1(x2)} ${f1(my + sy * er)} L ${f1(x2)} ${f1(y2)}`
  }
  const mx = x1 + (x2 - x1) * bendFrac, er = Math.min(8, Math.abs(mx - x1), Math.abs(x2 - mx), Math.abs(y2 - y1) / 2)
  if (er < 2) return `M ${f1(x1)} ${f1(y1)} L ${f1(mx)} ${f1(y1)} L ${f1(mx)} ${f1(y2)} L ${f1(x2)} ${f1(y2)}`
  return `M ${f1(x1)} ${f1(y1)} L ${f1(mx - sx * er)} ${f1(y1)} Q ${f1(mx)} ${f1(y1)} ${f1(mx)} ${f1(y1 + sy * er)} L ${f1(mx)} ${f1(y2 - sy * er)} Q ${f1(mx)} ${f1(y2)} ${f1(mx + sx * er)} ${f1(y2)} L ${f1(x2)} ${f1(y2)}`
}

export function renderMermaidHtml(slide, index = 0) {
  const src = extractMermaidSource(slide)
  const key = `${index}|${slide?.title ?? ''}|${slide?.variant ?? ''}|${src}`
  return HTML_CACHE(key, () => {
    const model = compileMermaidSlide(slide, { x: 0, y: 0, w: 12.09, h: 4.78 }, slide.variant)
    const px = (v) => v * 100, uid = 'mm-' + (index + 1)
    const ariaLabel = escapeHtml(slide.title || (model.mode === 'sequence' ? 'Sequence Diagram' : 'Flowchart'))
    const defs = `<defs><marker id="${uid}-arrow" viewBox="0 0 10 10" refX="8.8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="var(--accent)"/></marker><marker id="${uid}-arrow-muted" viewBox="0 0 10 10" refX="8.8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--ink-secondary)"/></marker><marker id="${uid}-cross" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 1.5 1.5 L 8.5 8.5 M 8.5 1.5 L 1.5 8.5" stroke="var(--negative)" stroke-width="2"/></marker></defs>`

    if (model.mode === 'sequence') {
      const framesSvg = model.frames.map((f) => {
        const fx = px(f.x), fy = px(f.y), tagW = Math.max(54, f.kind.length * 11 + 22)
        const divs = f.dividers.map((d) => `<line class="mm-seq-div" x1="${f1(fx)}" y1="${f1(px(d.y))}" x2="${f1(px(f.x + f.w))}" y2="${f1(px(d.y))}"/><text class="mm-seq-cond" x="${f1(fx + 12)}" y="${f1(px(d.y) + 17)}">[${escapeHtml(d.label ? d.kind + ' ' + d.label : d.kind)}]</text>`).join('')
        return `<g class="mm-seq-frame"><rect class="mm-frame-box" x="${f1(fx)}" y="${f1(fy)}" width="${f1(px(f.w))}" height="${f1(px(f.h))}" rx="6"/><polygon class="mm-frame-tag" points="${f1(fx)},${f1(fy)} ${f1(fx + tagW)},${f1(fy)} ${f1(fx + tagW)},${f1(fy + 15)} ${f1(fx + tagW - 9)},${f1(fy + 24)} ${f1(fx)},${f1(fy + 24)}"/><text class="mm-frame-tag-txt" x="${f1(fx + (tagW - 4) / 2)}" y="${f1(fy + 16)}" text-anchor="middle">${escapeHtml(f.kind)}</text>${f.label ? `<text class="mm-seq-cond" x="${f1(fx + tagW + 10)}" y="${f1(fy + 17)}">[${escapeHtml(f.label)}]</text>` : ''}${divs}</g>`
      }).join('')
      const partsSvg = model.participants.map((p, idx) => {
        const lbl = escapeHtml(p.kind === 'actor' ? '◈ ' + p.label : p.label), pri = idx === 0 ? ' is-primary' : ''
        const tx = f1(px(p.topBox.x)), tw = f1(px(p.topBox.w)), cx = f1(px(p.cx))
        return `<g class="mm-seq-participant${pri}" data-participant="${escapeHtml(p.id)}"><line class="mm-lifeline" x1="${cx}" y1="${f1(px(p.lifelineTopY))}" x2="${cx}" y2="${f1(px(p.lifelineBottomY))}"/><rect class="mm-part-top${pri}" x="${tx}" y="${f1(px(p.topBox.y))}" width="${tw}" height="${f1(px(p.topBox.h))}" rx="7"/><text class="mm-part-txt${pri}" x="${cx}" y="${f1(px(p.topBox.y + p.topBox.h / 2) + 5)}" text-anchor="middle">${lbl}</text><rect class="mm-part-bot" x="${tx}" y="${f1(px(p.bottomBox.y))}" width="${tw}" height="${f1(px(p.bottomBox.h))}" rx="7"/><text class="mm-part-bot-txt" x="${cx}" y="${f1(px(p.bottomBox.y + p.bottomBox.h / 2) + 4.5)}" text-anchor="middle">${lbl}</text></g>`
      }).join('')
      const actsSvg = model.activations.map((a) => `<rect class="mm-seq-act" x="${f1(px(a.x))}" y="${f1(px(a.y))}" width="${f1(px(a.w))}" height="${f1(px(a.h))}" rx="2"/>`).join('')
      const msgsSvg = model.messages.map((m) => {
        const mEnd = m.head === 'cross' ? `url(#${uid}-cross)` : `url(#${uid}-arrow)`, dCls = m.dash ? ' is-dash' : '', lb = m.labelBox
        const line = m.isSelf
          ? `<path class="mm-seq-msg${dCls}" d="M ${f1(px(m.x1))} ${f1(px(m.y - m.loopH / 2))} L ${f1(px(m.x2))} ${f1(px(m.y - m.loopH / 2))} L ${f1(px(m.x2))} ${f1(px(m.y + m.loopH / 2))} L ${f1(px(m.x1))} ${f1(px(m.y + m.loopH / 2))}" fill="none" marker-end="${mEnd}"/>`
          : `<line class="mm-seq-msg${dCls}" x1="${f1(px(m.x1))}" y1="${f1(px(m.y))}" x2="${f1(px(m.x2))}" y2="${f1(px(m.y))}" marker-end="${mEnd}"/>`
        return `<g class="mm-seq-msg-grp">${line}${m.text ? `<rect class="mm-edge-pill" x="${f1(px(lb.x))}" y="${f1(px(lb.y))}" width="${f1(px(lb.w))}" height="${f1(px(lb.h))}" rx="5"/><text class="mm-seq-msg-txt" x="${f1(px(lb.x + lb.w / 2))}" y="${f1(px(lb.y + lb.h / 2) + 4.5)}" text-anchor="middle">${escapeHtml(m.text)}</text>` : ''}</g>`
      }).join('')
      const notesSvg = model.notes.map((n) => {
        const noteLines = Array.isArray(n.lines) && n.lines.length > 0 ? n.lines : [n.text]
        const cx = px(n.x + n.w / 2), cy = px(n.y + n.h / 2)
        const maxEm = Math.max(1, ...noteLines.map((ln) => measureEmWidth(ln, false)))
        const fs = Math.max(9.5, Math.min(12, (n.fontPt || 10) * 1.16, Math.max(40, px(n.w) - 16) / maxEm)), step = fs * 1.24
        const startY = cy - ((noteLines.length - 1) * step) / 2 + fs * 0.35
        const tspans = noteLines.map((ln, i) => `<tspan x="${f1(cx)}" y="${f1(startY + i * step)}">${escapeHtml(ln)}</tspan>`).join('')
        return `<g class="mm-seq-note"><rect class="mm-note-box" x="${f1(px(n.x))}" y="${f1(px(n.y))}" width="${f1(px(n.w))}" height="${f1(px(n.h))}" rx="6"/><text class="mm-note-txt" font-size="${f1(fs)}" text-anchor="middle">${tspans}</text></g>`
      }).join('')
      return `<div class="mermaid-board is-sequence" data-mermaid-mode="sequence"><svg class="deck-mermaid-svg" viewBox="0 0 1209 478" role="img" aria-label="${ariaLabel}">${defs}${framesSvg}${partsSvg}${actsSvg}${msgsSvg}${notesSvg}</svg></div>`
    }

    const sgSvg = model.subgraphs.map((sg) => `<g class="mm-subgraph" data-subgraph="${escapeHtml(sg.id)}"><rect class="mm-sg-box" x="${f1(px(sg.x))}" y="${f1(px(sg.y))}" width="${f1(px(sg.w))}" height="${f1(px(sg.h))}" rx="10"/><text class="mm-sg-title" x="${f1(px(sg.x) + 14)}" y="${f1(px(sg.y) + 21)}">${escapeHtml(sg.title)}</text></g>`).join('')
    const edgesSvg = model.edges.map((e) => {
      const cls = 'mm-edge' + (e.dash ? ' is-dash' : '') + (e.thick ? ' is-thick' : '')
      return `<g class="mm-edge-grp" data-from="${escapeHtml(e.from)}" data-to="${escapeHtml(e.to)}"><path class="${cls}" d="${buildEdgePathSvg(e, px)}" fill="none"${e.headArrow ? ` marker-start="url(#${uid}-arrow)"` : ''}${e.tailArrow ? ` marker-end="url(#${uid}-${e.thick ? 'arrow' : 'arrow-muted'})"` : ''}/></g>`
    }).join('')
    const edgeLabelsSvg = model.edges.map((e) => (!e.label || !e.labelBox ? '' : `<g class="mm-edge-lbl"><rect class="mm-edge-pill is-bordered" x="${f1(px(e.labelBox.x))}" y="${f1(px(e.labelBox.y))}" width="${f1(px(e.labelBox.w))}" height="${f1(px(e.labelBox.h))}" rx="12"/><text class="mm-edge-txt" x="${f1(px(e.labelBox.x + e.labelBox.w / 2))}" y="${f1(px(e.labelBox.y + e.labelBox.h / 2) + 4.5)}" text-anchor="middle">${escapeHtml(e.label)}</text></g>`)).join('')
    const nodesSvg = model.nodes.map((n) => {
      const cx = px(n.cx), cy = px(n.cy) + (n.shape === 'cylinder' ? 5 : 0), fs = Math.max(12.5, n.fontPt * 1.18), step = fs * 1.24
      const startY = cy - ((n.lines.length - 1) * step) / 2 + fs * 0.35
      const cFill = validHex(n.customStyle?.fill), cColor = validHex(n.customStyle?.color)
      const textCls = 'mm-node-txt' + ((n.shape === 'stadium' || (n.isRoot && n.shape !== 'diamond')) && !cFill ? ' is-on-accent' : '')
      const customInk = cColor || (cFill ? bestContrastInk(cFill) : '')
      const tspans = n.lines.map((ln, i) => `<tspan x="${f1(cx)}" y="${f1(startY + i * step)}">${escapeHtml(ln)}</tspan>`).join('')
      return `<g class="mm-node-grp" data-node="${escapeHtml(n.id)}">${svgFlowShapeMarkup(n, px)}<text class="${textCls}" font-size="${f1(fs)}" text-anchor="middle"${customInk ? ` style="fill:${escapeHtml(customInk)}"` : ''}>${tspans}</text></g>`
    }).join('')
    return `<div class="mermaid-board is-flowchart" data-mermaid-mode="flowchart" data-direction="${escapeHtml(model.direction)}"><svg class="deck-mermaid-svg" viewBox="0 0 1209 478" role="img" aria-label="${ariaLabel}">${defs}${sgSvg}${edgesSvg}${nodesSvg}${edgeLabelsSvg}</svg></div>`
  })
}

export const MERMAID_CSS = `
.mermaid-board{width:100%;flex:1 1 0;min-height:0;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden}
svg.deck-mermaid-svg{width:100%;height:100%;max-height:100%;display:block;font-family:var(--font-body)}
.mm-sg-box{fill:color-mix(in srgb, var(--surface1) 62%, var(--accent-soft));stroke:var(--accent);stroke-width:1.4;stroke-dasharray:6 4}
.mm-sg-title{fill:var(--accent-text);font-family:var(--font-heading);font-weight:800;font-size:13.5px;letter-spacing:.03em}
.mm-node{fill:var(--surface1);stroke:var(--hairline);stroke-width:1.4}
.mm-node.mm-shape-stadium,.mm-node.is-root:not(.mm-shape-diamond){fill:var(--accent);stroke:var(--accent)}
.mm-node.mm-shape-diamond{fill:var(--accent-soft);stroke:var(--accent);stroke-width:1.8}
.mm-node.mm-shape-cylinder{fill:var(--surface2);stroke:var(--accent2);stroke-width:1.5}
.mm-node.mm-shape-subroutine,.mm-node.mm-shape-circle,.mm-node.is-sink:not(.mm-shape-stadium):not(.is-root){fill:var(--accent-soft);stroke:var(--accent);stroke-width:1.5}
.mm-cyl-cap,.mm-sub-rail{fill:none;stroke:var(--accent2);stroke-width:1.3}
.mm-node-txt{fill:var(--fg);font-family:var(--font-heading);font-weight:700}
.mm-node-txt.is-on-accent{fill:var(--ink-on-accent)}
.mm-edge{stroke:var(--ink-secondary);stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
.mm-edge.is-dash{stroke-dasharray:6 4}
.mm-edge.is-thick{stroke:var(--accent);stroke-width:2.8}
.mm-edge-pill{fill:var(--bg);opacity:.95}
.mm-edge-pill.is-bordered{stroke:var(--accent);stroke-width:1.1}
.mm-edge-txt{fill:var(--accent-text);font-size:12px;font-weight:700}
.mm-frame-box{fill:color-mix(in srgb, var(--surface1) 70%, var(--accent-soft));stroke:var(--accent);stroke-width:1.3}
.mm-frame-tag{fill:var(--accent)}
.mm-frame-tag-txt{fill:var(--ink-on-accent);font-family:var(--font-heading);font-size:11px;font-weight:800;letter-spacing:.06em}
.mm-seq-cond{fill:var(--accent-text);font-size:12px;font-weight:700}
.mm-seq-div{stroke:var(--accent);stroke-width:1.15;stroke-dasharray:5 4}
.mm-lifeline{stroke:var(--muted);stroke-width:1.3;stroke-dasharray:5 4}
.mm-part-top{fill:var(--surface2);stroke:var(--accent);stroke-width:1.4}
.mm-part-top.is-primary{fill:var(--accent);stroke:var(--accent)}
.mm-part-txt{fill:var(--fg);font-family:var(--font-heading);font-size:13.5px;font-weight:800}
.mm-part-txt.is-primary{fill:var(--ink-on-accent)}
.mm-part-bot{fill:var(--surface1);stroke:var(--hairline);stroke-width:1.1}
.mm-part-bot-txt{fill:var(--ink-secondary);font-family:var(--font-heading);font-size:12.5px;font-weight:700}
.mm-seq-act{fill:var(--accent-soft);stroke:var(--accent);stroke-width:1.3}
.mm-seq-msg{stroke:var(--accent);stroke-width:1.85}
.mm-seq-msg.is-dash{stroke:var(--accent2);stroke-dasharray:6 4}
.mm-seq-msg-txt{fill:var(--fg);font-size:12.5px;font-weight:600}
.mm-note-box{fill:color-mix(in srgb, var(--surface2) 72%, var(--warning));stroke:var(--accent2);stroke-width:1.2}
.mm-note-txt{fill:var(--fg);font-size:12px;font-weight:600}
`
