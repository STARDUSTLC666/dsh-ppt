/**
 * deck-math.mjs —— dsh-ppt 零外部依赖确定性 LaTeX 数学公式编译器（含 128 条有界 LRU 缓存）。
 * 将 LaTeX 解析为 AST，并同构编译为：
 *   1. ECMA-376 Office Math (<a14:m><m:oMathPara><m:oMath>)
 *   2. W3C MathML (<math xmlns="http://www.w3.org/1998/Math/MathML">)
 *   3. 混排段落行内 DrawingML Run 描述符（真上下标 baseline，杜绝 LibreOffice 吞行内公式）
 *   4. 2D 公式自然宽高比几何估算器
 */

import { hex6 } from './deck-utils.mjs'

const A14_NS = 'http://schemas.microsoft.com/office/drawing/2010/main'
const OMML_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'

const XML_FAST_RE = /[&<>"'\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/
const XML_ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }
const escapeXmlText = (v) => {
  const s = String(v ?? '')
  return XML_FAST_RE.test(s)
    ? s.replace(/[\u000B\u000C]/g, ' ').replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"']/g, (c) => XML_ENT[c])
    : s
}
const HTML_FAST_RE = /[&<>"]/
const escapeHtmlText = (v) => {
  const s = String(v ?? '')
  return HTML_FAST_RE.test(s) ? s.replace(/[&<>"]/g, (c) => XML_ENT[c]) : s
}

// 有界 LRU 缓存（最大 128 条，避免重复解析/编译相同公式）
function createLru(limit = 128) {
  const map = new Map()
  return {
    get(k) {
      if (!map.has(k)) return undefined
      const v = map.get(k); map.delete(k); map.set(k, v); return v
    },
    set(k, v) {
      if (map.has(k)) map.delete(k)
      else if (map.size >= limit) map.delete(map.keys().next().value)
      map.set(k, v); return v
    },
  }
}
const AST_CACHE = createLru(128), MATHML_CACHE = createLru(128), OMML_CACHE = createLru(128)

// ---------------------------------------------------------------------------
// 紧凑符号/希腊字母/大型算子/定界符与字体映射表（100% 无损保留全部 LaTeX 命令）
// ---------------------------------------------------------------------------

const kvMap = (spec) => {
  const o = {}, p = spec.trim().split(/\s+/)
  for (let i = 0; i < p.length; i += 2) o[p[i]] = p[i + 1]
  return Object.freeze(o)
}
const selfMap = (spec) => Object.freeze(Object.fromEntries(spec.trim().split(/\s+/).map((k) => [k, k])))

const GREEK_MAP = kvMap(
  'alpha α beta β gamma γ delta δ epsilon ϵ varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ lambda λ mu μ nu ν xi ξ omicron ο pi π varpi ϖ rho ρ varrho ϱ sigma σ varsigma ς tau τ upsilon υ phi ϕ varphi φ chi χ psi ψ omega ω ' +
  'Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Upsilon Υ Phi Φ Psi Ψ Omega Ω',
)

const SYMBOL_MAP = Object.freeze({
  ...kvMap(
    'nabla ∇ partial ∂ infty ∞ emptyset ∅ varnothing ∅ ell ℓ hbar ℏ Re ℜ Im ℑ aleph ℵ wp ℘ degree ° circ ∘ bullet ∙ cdot · cdots ⋯ ldots … dots … vdots ⋮ ddots ⋱ ' +
    'times × div ÷ pm ± mp ∓ ast ∗ star ⋆ oplus ⊕ ominus ⊖ otimes ⊗ oslash ⊘ odot ⊙ dagger † ddagger ‡ top ⊤ bot ⊥ perp ⊥ parallel ∥ mid | nmid ∤ angle ∠ triangle △ ' +
    'forall ∀ exists ∃ nexists ∄ neg ¬ lnot ¬ land ∧ wedge ∧ lor ∨ vee ∨ in ∈ notin ∉ ni ∋ subset ⊂ supset ⊃ subseteq ⊆ supseteq ⊇ subsetneq ⊊ supsetneq ⊋ cup ∪ cap ∩ setminus ∖ ' +
    'leq ≤ le ≤ geq ≥ ge ≥ neq ≠ ne ≠ approx ≈ sim ∼ simeq ≃ cong ≅ equiv ≡ propto ∝ ll ≪ gg ≫ prec ≺ succ ≻ preceq ≼ succeq ≽ triangleq ≜ defeq ≔ coloneqq ≔ ' +
    'rightarrow → to → leftarrow ← gets ← leftrightarrow ↔ Rightarrow ⇒ implies ⇒ Leftarrow ⇐ Leftrightarrow ⇔ iff ⇔ mapsto ↦ longmapsto ⟼ longrightarrow ⟶ longleftarrow ⟵ Longrightarrow ⟹ Longleftarrow ⟸ Longleftrightarrow ⟺ ' +
    'uparrow ↑ downarrow ↓ updownarrow ↕ Uparrow ⇑ Downarrow ⇓ nearrow ↗ searrow ↘ swarrow ↙ nwarrow ↖ hookrightarrow ↪ hookleftarrow ↩ rightharpoonup ⇀ ' +
    'langle ⟨ rangle ⟩ lfloor ⌊ rfloor ⌋ lceil ⌈ rceil ⌉ Vert ‖ | ‖ { { } } % % & & # # _ _ $ $ prime ′',
  ),
  backslash: '\\',
})

const NARY_OPERATORS = Object.freeze(Object.fromEntries([
  ...Object.entries(kvMap('sum ∑ prod ∏ coprod ∐ bigcup ⋃ bigcap ⋂ bigoplus ⨁ bigotimes ⨂ bigvee ⋁ bigwedge ⋀ bigsqcup ⨆')).map(([k, chr]) => [k, { chr, limLoc: 'undOvr' }]),
  ...Object.entries(kvMap('int ∫ iint ∬ iiint ∭ oint ∮')).map(([k, chr]) => [k, { chr, limLoc: 'subSup' }]),
]))

const LIMIT_FUNCTIONS = Object.freeze({ lim: 'lim', limsup: 'lim sup', liminf: 'lim inf', max: 'max', min: 'min', sup: 'sup', inf: 'inf', argmax: 'arg max', argmin: 'arg min' })
const UPRIGHT_FUNCTIONS = selfMap('sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp det dim ker deg gcd Pr hom arg Var Cov tr diag rank sgn softmax sigmoid ReLU GELU mod')

const ACCENT_COMMANDS = Object.freeze(Object.fromEntries([
  ['hat', '\u0302', '^'], ['widehat', '\u0302', '^'], ['check', '\u030C', 'ˇ'], ['tilde', '\u0303', '~'], ['widetilde', '\u0303', '~'],
  ['acute', '\u0301', '´'], ['grave', '\u0300', '`'], ['dot', '\u0307', '˙'], ['ddot', '\u0308', '¨'], ['breve', '\u0306', '˘'],
  ['bar', '\u0304', '¯'], ['vec', '\u20D7', '→'], ['overrightarrow', '\u20D7', '→'],
].map(([k, omml, mathml]) => [k, { omml, mathml }])))

const SPACING_MODIFIER_ACCENT = Object.freeze(Object.fromEntries([
  ['hat', 'ˆ', 12000], ['widehat', 'ˆ', 12000], ['check', 'ˇ', 12000], ['tilde', '˜', 12000], ['widetilde', '˜', 12000],
  ['acute', 'ˊ', 12000], ['grave', 'ˋ', 12000], ['dot', '˙', 14000], ['ddot', '¨', 14000], ['breve', '˘', 12000], ['bar', '¯', 14000], ['vec', '¯', 14000],
].map(([k, glyph, baseline]) => [k, { glyph, baseline }])))

const DELIM_COMMANDS = Object.freeze({
  ...kvMap('( ( ) ) [ [ ] ] \\{ { \\} } { { } } | | \\| ‖ \\Vert ‖ \\vert | \\langle ⟨ \\rangle ⟩ \\lfloor ⌊ \\rfloor ⌋ \\lceil ⌈ \\rceil ⌉ / /'),
  '.': '',
})

const SAFE_BMP_CAL = kvMap('B ℬ E ℰ F ℱ H ℋ I ℐ L ℒ M ℳ R ℛ')
const SAFE_BMP_BB = kvMap('C ℂ H ℍ N ℕ P ℙ Q ℚ R ℝ Z ℤ')
const SPACE_COMMANDS = Object.freeze({ ',': '\u2009', ':': '\u2005', ';': '\u2004', '!': '', ' ': ' ', quad: '\u2003', qquad: '\u2003\u2003', enspace: '\u2002' })
const BINARY_OR_REL_OPS = new Set('+ - − = < > ± ∓ × ÷ · ∗ ⊕ ⊖ ⊗ ⊙ ≤ ≥ ≠ ≈ ∼ ≃ ≅ ≡ ∝ ≪ ≫ ≺ ≻ ≼ ≽ ≜ ≔ ∈ ∉ ∋ ⊂ ⊃ ⊆ ⊇ ∪ ∩ ∖ ∧ ∨ ∥ ∤ → ← ↔ ⇒ ⇐ ⇔ ↦ ⟼ ⟶ ⟵ ⟹ ⟸ ⟺ ↪ ↩'.split(' '))

const IGNORE_STYLE_CMDS = new Set(['displaystyle', 'textstyle', 'scriptstyle', 'limits', 'nolimits', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr'])
const TEXT_CMDS = new Set(['text', 'textrm', 'textup', 'textbf', 'mbox', 'operatorname'])
const NARY_STOP_CMDS = new Set(['leq', 'le', 'geq', 'ge', 'neq', 'ne', 'approx', 'equiv', 'rightarrow', 'to', 'Rightarrow', 'iff'])
const MATRIX_DELIMS = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''] }

// ---------------------------------------------------------------------------
// 文本数学定界检测与货币误判防护
// ---------------------------------------------------------------------------

function isLikelyCurrencySpan(inner) {
  const trimmed = inner.trim()
  if (!trimmed) return true
  const stripped = trimmed.replace(/\\(?:text|textrm|textbf|mbox|operatorname)\s*\{[^}]*\}/g, '')
  return /^\d[\d,.]*\s*(?:[kKmMbBtT]|万|亿|元|美元|万元|亿元)?(?:\s|$|[\u4E00-\u9FFF])/.test(stripped)
    && (/[\u4E00-\u9FFF]/.test(stripped) || /\s+[a-zA-Z]{2,}\s+/.test(stripped))
}

export function splitMathSegments(input) {
  const str = String(input ?? '')
  if (!str || (!str.includes('$') && !str.includes('\\[') && !str.includes('\\('))) return str ? [{ type: 'text', value: str }] : []
  const segments = [], len = str.length
  let cur = 0, textStart = 0
  const pushText = (end) => { if (end > textStart) segments.push({ type: 'text', value: str.slice(textStart, end).replace(/\\\$/g, '$') }) }
  const tryPaired = (closeTok, display) => {
    const close = str.indexOf(closeTok, cur + 2)
    if (close <= cur + 2) return false
    const inner = str.slice(cur + 2, close).trim()
    if (!inner) return false
    pushText(cur); segments.push({ type: 'math', latex: inner, display }); cur = close + 2; textStart = cur; return true
  }
  while (cur < len) {
    if (str[cur] === '\\' && str[cur + 1] === '$') { cur += 2; continue }
    if (str[cur] === '$' && str[cur + 1] === '$') { if (!tryPaired('$$', true)) cur += 2; continue }
    if (str[cur] === '\\' && str[cur + 1] === '[' && tryPaired('\\]', true)) continue
    if (str[cur] === '\\' && str[cur + 1] === '(' && tryPaired('\\)', false)) continue
    if (str[cur] === '$') {
      const nextCh = str[cur + 1] ?? ''
      if (nextCh && nextCh !== '$' && !/\s/.test(nextCh)) {
        let close = cur + 1, found = -1
        while (close < len) {
          if (str[close] === '\\') { close += 2; continue }
          if (str[close] === '\n') break
          if (str[close] === '$' && !/\s/.test(str[close - 1] ?? '') && !/\d/.test(str[close + 1] ?? '') && str[close + 1] !== '$') { found = close; break }
          close += 1
        }
        if (found > cur + 1 && !isLikelyCurrencySpan(str.slice(cur + 1, found))) {
          pushText(cur); segments.push({ type: 'math', latex: str.slice(cur + 1, found).trim(), display: false }); cur = found + 1; textStart = cur; continue
        }
      }
    }
    cur += 1
  }
  pushText(len)
  return segments
}

export const containsLatexMath = (input) => splitMathSegments(input).some((s) => s.type === 'math')

export function looksLikeRawLatex(input) {
  const s = String(input ?? '').trim()
  if (!s) return false
  if (containsLatexMath(s)) return true
  return /\\(?:frac|dfrac|tfrac|binom|sqrt|sum|prod|int|oint|bigcup|bigcap|left|right|begin|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega|nabla|partial|infty|leq|geq|neq|approx|equiv|pm|times|cdot|in|notin|subset|subseteq|forall|exists|rightarrow|Rightarrow|leftrightarrow|mapsto|ldots|cdots|hat|bar|vec|tilde|dot|ddot|overline|underline|sin|cos|tan|log|ln|exp|max|min|lim|arg|text|mathbf|mathrm|mathcal|mathbb|boldsymbol)\b/.test(s)
    || /[A-Za-z0-9)\]}]\s*[_^]\s*(?:\{[^}]+\}|[A-Za-z0-9\\])/.test(s)
}

export function unwrapOuterMathDelimiters(input) {
  const s = String(input ?? '').trim()
  if (((s.startsWith('$$') && s.endsWith('$$')) || (s.startsWith('\\[') && s.endsWith('\\]')) || (s.startsWith('\\(') && s.endsWith('\\)'))) && s.length > 4) return s.slice(2, -2).trim()
  if (s.startsWith('$') && s.endsWith('$') && s.length > 2 && !s.slice(1, -1).includes('$')) return s.slice(1, -1).trim()
  return s
}

export function maskMathSpans(input) {
  const raw = String(input ?? '')
  if (!raw.includes('$') && !raw.includes('\\[') && !raw.includes('\\(') && !raw.includes('`')) return { masked: raw, stash: [] }
  const stash = []
  const put = (val) => { const idx = stash.length; stash.push(val); return `\uE010MATH${idx}\uE011` }
  const codeMasked = raw.replace(/`[^`\n]+`/g, (m) => put(m))
  const segs = splitMathSegments(codeMasked)
  if (!segs.some((s) => s.type === 'math')) return { masked: codeMasked, stash }
  return { masked: segs.map((s) => (s.type === 'math' ? put(s.display ? `$$${s.latex}$$` : `$${s.latex}$`) : s.value)).join(''), stash }
}

export const unmaskMathSpans = (masked, stash) =>
  (!stash || !stash.length ? masked : String(masked).replace(/\uE010MATH(\d+)\uE011/g, (_, idx) => stash[Number(idx)] ?? ''))

// ---------------------------------------------------------------------------
// LaTeX 词法分词器 & 递归下降 AST 语法分析器
// ---------------------------------------------------------------------------

const SINGLE_CHAR_TOK = { '{': 'lbrace', '}': 'rbrace', '[': 'lbrack', ']': 'rbrack', '^': 'sup', _: 'sub', '&': 'colSep' }

function tokenizeLatex(latex) {
  const src = String(latex ?? '').replace(/((?:^|[^\\])(?:\\\\)*)%[^\n]*/g, '$1')
  const tokens = [], n = src.length
  let i = 0
  while (i < n) {
    const ch = src[i]
    if (/\s/.test(ch)) { i += 1; continue }
    if (ch === '\\') {
      if (i + 1 >= n) break
      const next = src[i + 1]
      if (next === '\\') {
        tokens.push({ type: 'rowSep', value: '\\\\' }); i += 2
        if (src[i] === '[') { const e = src.indexOf(']', i + 1); if (e > i) i = e + 1 }
        continue
      }
      if (/[a-zA-Z]/.test(next)) {
        let j = i + 1; while (j < n && /[a-zA-Z]/.test(src[j])) j += 1
        const cmd = src.slice(i + 1, j)
        if (TEXT_CMDS.has(cmd)) {
          while (j < n && /\s/.test(src[j])) j += 1
          if (src[j] === '{') {
            let depth = 1, k = j + 1
            while (k < n && depth > 0) {
              if (src[k] === '\\' && k + 1 < n) { k += 2; continue }
              if (src[k] === '{') depth += 1; else if (src[k] === '}') depth -= 1
              k += 1
            }
            tokens.push({ type: 'textGroup', cmd, value: src.slice(j + 1, Math.max(j + 1, k - 1)).replace(/\\([#$%&_{}])/g, '$1').replace(/~/g, ' ') })
            i = k; continue
          }
        }
        tokens.push({ type: 'cmd', value: cmd }); i = j; continue
      }
      tokens.push({ type: 'cmd', value: next }); i += 2; continue
    }
    if (SINGLE_CHAR_TOK[ch]) { tokens.push({ type: SINGLE_CHAR_TOK[ch], value: ch }); i += 1; continue }
    if (ch === '~') { tokens.push({ type: 'space', value: '\u00A0' }); i += 1; continue }
    if (ch === "'") { let j = i; while (j < n && src[j] === "'") j += 1; tokens.push({ type: 'prime', count: j - i }); i = j; continue }
    if (/[0-9]/.test(ch)) { let j = i; while (j < n && (/[0-9]/.test(src[j]) || (src[j] === '.' && /[0-9]/.test(src[j + 1] ?? '')))) j += 1; tokens.push({ type: 'num', value: src.slice(i, j) }); i = j; continue }
    if (/[a-zA-Z]/.test(ch)) { tokens.push({ type: 'ident', value: ch }); i += 1; continue }
    tokens.push({ type: 'char', value: ch === '-' ? '−' : ch }); i += 1
  }
  return tokens
}

export function parseLatexMath(latex) {
  const clean = unwrapOuterMathDelimiters(latex)
  const cached = AST_CACHE.get(clean)
  if (cached) return cached

  const tokens = tokenizeLatex(clean)
  let pos = 0
  const peek = (o = 0) => tokens[pos + o] ?? null
  const next = () => tokens[pos++] ?? null
  const makeRow = (ch) => (!ch || !ch.length ? { type: 'row', children: [] } : ch.length === 1 ? ch[0] : { type: 'row', children: ch })

  const readEnvName = () => {
    if (peek()?.type !== 'lbrace') return ''
    next(); let name = ''
    while (peek() && peek().type !== 'rbrace') name += next().value ?? ''
    if (peek()?.type === 'rbrace') next()
    return name.trim()
  }

  const readDelim = () => {
    const tok = peek()
    if (!tok) return ''
    if (tok.type === 'cmd') { next(); return DELIM_COMMANDS['\\' + tok.value] ?? DELIM_COMMANDS[tok.value] ?? SYMBOL_MAP[tok.value] ?? tok.value }
    if (tok.type === 'char' || tok.type === 'lbrack' || tok.type === 'rbrack') { next(); const v = tok.value === '−' ? '-' : tok.value; return DELIM_COMMANDS[v] ?? v }
    return ''
  }

  const parseArg = () => {
    const tok = peek()
    if (!tok) return { type: 'row', children: [] }
    if (tok.type === 'lbrace') { next(); const e = parseExpr((t) => t.type === 'rbrace'); if (peek()?.type === 'rbrace') next(); return e }
    return parseBase() ?? { type: 'row', children: [] }
  }

  const parseOptBrack = () => {
    if (peek()?.type !== 'lbrack') return null
    next(); const e = parseExpr((t) => t.type === 'rbrack'); if (peek()?.type === 'rbrack') next(); return e
  }

  const parseMatrix = (env) => {
    const rows = []; let row = [], cell = []
    const flushCell = () => { row.push(makeRow(cell)); cell = [] }
    const flushRow = () => { flushCell(); if (row.length) rows.push(row); row = [] }
    while (pos < tokens.length) {
      const tok = peek()
      if (tok.type === 'cmd' && tok.value === 'end') { next(); readEnvName(); break }
      if (tok.type === 'colSep') { next(); flushCell(); continue }
      if (tok.type === 'rowSep') { next(); flushRow(); continue }
      const item = parseScripted((t) => t.type === 'colSep' || t.type === 'rowSep' || (t.type === 'cmd' && t.value === 'end'))
      if (item) cell.push(item); else next()
    }
    if (cell.length || row.length) flushRow()
    if (!rows.length) rows.push([{ type: 'row', children: [] }])
    const node = { type: 'matrix', env, rows }, pair = MATRIX_DELIMS[env]
    return pair ? { type: 'delim', open: pair[0], close: pair[1], body: node } : node
  }

  const applyStyle = (ast, kind) => {
    if (!ast) return ast
    if (ast.type === 'ident' || ast.type === 'num') {
      if (kind === 'cal' || kind === 'bb') {
        const bmp = kind === 'cal' ? SAFE_BMP_CAL : SAFE_BMP_BB, up = kind === 'bb', chars = [...ast.value]
        const mk = (c) => (c in bmp ? { type: 'sym', value: bmp[c], variant: kind, bmp: true, upright: up } : { type: 'sym', value: c, variant: kind, bmp: false, upright: up })
        return chars.length > 1 ? makeRow(chars.map(mk)) : mk(chars[0] ?? ast.value)
      }
      return { ...ast, style: kind }
    }
    if (ast.type === 'sym') return { ...ast, style: kind }
    if (ast.type === 'row') return { ...ast, children: ast.children.map((c) => applyStyle(c, kind)) }
    return { type: 'style', style: kind, body: ast }
  }

  function parseBase() {
    const tok = peek()
    if (!tok) return null
    if (tok.type === 'lbrace') { next(); const inner = parseExpr((t) => t.type === 'rbrace'); if (peek()?.type === 'rbrace') next(); return inner }
    if (tok.type === 'textGroup') { next(); return { type: 'text', value: tok.value, bold: tok.cmd === 'textbf' } }
    if (tok.type === 'num' || tok.type === 'ident' || tok.type === 'space') { next(); return { type: tok.type, value: tok.value } }
    if (tok.type === 'lbrack' || tok.type === 'rbrack' || tok.type === 'char') { next(); return { type: 'op', value: tok.value } }
    if (tok.type !== 'cmd') { next(); return null }

    const cmd = tok.value; next()
    if (IGNORE_STYLE_CMDS.has(cmd)) return parseBase()
    if (cmd in SPACE_COMMANDS) return SPACE_COMMANDS[cmd] ? { type: 'space', value: SPACE_COMMANDS[cmd] } : { type: 'row', children: [] }
    if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac' || cmd === 'cfrac') return { type: 'frac', bar: true, num: parseArg(), den: parseArg() }
    if (cmd === 'binom' || cmd === 'tbinom' || cmd === 'dbinom') return { type: 'delim', open: '(', close: ')', body: { type: 'frac', bar: false, num: parseArg(), den: parseArg() } }
    if (cmd === 'sqrt') { const deg = parseOptBrack(), body = parseArg(); return deg ? { type: 'root', deg, body } : { type: 'sqrt', body } }
    if (cmd === 'left') {
      const open = readDelim(), body = parseExpr((t) => t.type === 'cmd' && t.value === 'right')
      let close = ''; if (peek()?.type === 'cmd' && peek().value === 'right') { next(); close = readDelim() }
      return { type: 'delim', open, close, body }
    }
    if (cmd === 'begin') return parseMatrix(readEnvName())
    if (cmd in ACCENT_COMMANDS) return { type: 'acc', cmd, chr: ACCENT_COMMANDS[cmd].omml, mathmlChr: ACCENT_COMMANDS[cmd].mathml, body: parseArg() }
    if (cmd === 'overline' || cmd === 'underline') return { type: 'bar', pos: cmd === 'underline' ? 'bot' : 'top', body: parseArg() }
    if (cmd === 'overbrace' || cmd === 'underbrace') {
      const isUp = cmd === 'overbrace', body = parseArg(), bar = { type: 'bar', pos: isUp ? 'top' : 'bot', body }
      if (peek()?.type === (isUp ? 'sup' : 'sub')) { next(); return { type: isUp ? 'limUpp' : 'limLow', base: bar, lim: parseArg() } }
      return bar
    }
    if (cmd === 'overset' || cmd === 'stackrel' || cmd === 'underset') {
      const lim = parseArg(), base = parseArg()
      return { type: cmd === 'underset' ? 'limLow' : 'limUpp', base, lim }
    }
    if (cmd === 'mathbf' || cmd === 'bm' || cmd === 'boldsymbol') return applyStyle(parseArg(), 'bold')
    if (cmd === 'mathrm') return applyStyle(parseArg(), 'roman')
    if (cmd === 'mathcal') return applyStyle(parseArg(), 'cal')
    if (cmd === 'mathbb') return applyStyle(parseArg(), 'bb')
    if (cmd === 'mathit') return applyStyle(parseArg(), 'italic')

    if (cmd in NARY_OPERATORS) {
      const spec = NARY_OPERATORS[cmd]; let sub = null, sup = null, limLoc = spec.limLoc
      while (peek()) {
        if (peek().type === 'cmd' && (peek().value === 'limits' || peek().value === 'nolimits')) { limLoc = next().value === 'limits' ? 'undOvr' : 'subSup'; continue }
        if (peek().type === 'sub' && !sub) { next(); sub = parseArg(); continue }
        if (peek().type === 'sup' && !sup) { next(); sup = parseArg(); continue }
        break
      }
      const parts = []
      while (pos < tokens.length) {
        const t = peek()
        if (!t || t.type === 'rbrace' || t.type === 'rbrack' || t.type === 'colSep' || t.type === 'rowSep') break
        if (t.type === 'cmd' && (t.value === 'right' || t.value === 'end')) break
        if (parts.length && ((t.type === 'char' && '+-−=<>'.includes(t.value)) || (t.type === 'cmd' && NARY_STOP_CMDS.has(t.value)))) break
        const p = parseScripted(); if (!p) break; parts.push(p)
      }
      return { type: 'nary', cmd, chr: spec.chr, limLoc, sub, sup, body: makeRow(parts) }
    }
    if (cmd === 'arg' && peek()?.type === 'cmd' && (peek().value === 'max' || peek().value === 'min')) return { type: 'func', name: 'arg ' + next().value, limitOp: true }
    if (cmd in LIMIT_FUNCTIONS) return { type: 'func', name: LIMIT_FUNCTIONS[cmd], limitOp: true }
    if (cmd in UPRIGHT_FUNCTIONS) return { type: 'func', name: UPRIGHT_FUNCTIONS[cmd], limitOp: false }
    if (cmd in GREEK_MAP) return { type: 'sym', value: GREEK_MAP[cmd], greek: true, upright: cmd[0] === cmd[0].toUpperCase() }
    if (cmd in SYMBOL_MAP) {
      const sym = SYMBOL_MAP[cmd]
      return BINARY_OR_REL_OPS.has(sym) ? { type: 'op', value: sym } : { type: 'sym', value: sym, upright: sym === '|' || sym === '‖' }
    }
    return { type: 'func', name: cmd, limitOp: false }
  }

  function parseScripted(stop) {
    if (pos >= tokens.length || (stop && stop(peek()))) return null
    const base = parseBase(); if (!base) return null
    let primes = ''
    while (peek()?.type === 'prime') { const c = next().count; primes += c === 1 ? '′' : c === 2 ? '″' : '′'.repeat(c) }
    let sub = null, sup = primes ? { type: 'sym', value: primes } : null
    while (peek()) {
      if (peek().type === 'sub' && !sub) { next(); sub = parseArg(); continue }
      if (peek().type === 'sup') { next(); const s = parseArg(); sup = sup ? makeRow([sup, s]) : s; continue }
      break
    }
    if (base.type === 'func' && base.limitOp && sub && !sup) return { type: 'limLow', base, lim: sub }
    if (sub && sup) return { type: 'subsup', base, sub, sup }
    if (sub) return { type: 'sub', base, sub }
    if (sup) return { type: 'sup', base, sup }
    return base
  }

  function parseExpr(stop) {
    const items = []
    while (pos < tokens.length) {
      const tok = peek()
      if (!tok || tok.type === 'rbrace' || (stop && stop(tok))) break
      const item = parseScripted(stop)
      if (!item) break
      if (!(item.type === 'row' && !item.children.length)) items.push(item)
    }
    return makeRow(items)
  }

  return AST_CACHE.set(clean, parseExpr())
}

// ---------------------------------------------------------------------------
// W3C MathML 编译器
// ---------------------------------------------------------------------------

export function astToMathMl(ast, options = {}) {
  const row = (n) => `<mrow>${emit(n)}</mrow>`
  function emit(node) {
    if (!node) return '<mrow></mrow>'
    switch (node.type) {
      case 'row': return `<mrow>${node.children.map(emit).join('')}</mrow>`
      case 'num': return `<mn${node.style === 'bold' ? ' mathvariant="bold"' : ''}>${escapeHtmlText(node.value)}</mn>`
      case 'ident': return `<mi${node.style === 'bold' ? ' mathvariant="bold"' : node.style === 'roman' ? ' mathvariant="normal"' : ''}>${escapeHtmlText(node.value)}</mi>`
      case 'sym': {
        const mv = node.variant === 'bb' && !node.bmp ? 'double-struck' : node.variant === 'cal' && !node.bmp ? 'script' : node.style === 'bold' ? 'bold' : (node.upright || node.style === 'roman') ? 'normal' : ''
        return `<mi${mv ? ` mathvariant="${mv}"` : ''}>${escapeHtmlText(node.value)}</mi>`
      }
      case 'op': return `<mo>${escapeHtmlText(node.value)}</mo>`
      case 'text': return `<mtext${node.bold ? ' style="font-weight:700"' : ''}>${escapeHtmlText(node.value)}</mtext>`
      case 'space': return `<mtext>${escapeHtmlText(node.value)}</mtext>`
      case 'func': return `<mi mathvariant="normal">${escapeHtmlText(node.name)}</mi>`
      case 'style': return `<mstyle mathvariant="${node.style === 'bold' ? 'bold' : node.style === 'roman' ? 'normal' : 'italic'}">${emit(node.body)}</mstyle>`
      case 'frac': return `<mfrac${node.bar === false ? ' linethickness="0"' : ''}>${row(node.num)}${row(node.den)}</mfrac>`
      case 'sqrt': return `<msqrt>${emit(node.body)}</msqrt>`
      case 'root': return `<mroot>${row(node.body)}${row(node.deg)}</mroot>`
      case 'sub': return `<msub>${row(node.base)}${row(node.sub)}</msub>`
      case 'sup': return `<msup>${row(node.base)}${row(node.sup)}</msup>`
      case 'subsup': return `<msubsup>${row(node.base)}${row(node.sub)}${row(node.sup)}</msubsup>`
      case 'limLow': return `<munder>${row(node.base)}${row(node.lim)}</munder>`
      case 'limUpp': return `<mover>${row(node.base)}${row(node.lim)}</mover>`
      case 'nary': {
        const op = `<mo largeop="true" movablelimits="false">${escapeHtmlText(node.chr)}</mo>`, uo = node.limLoc === 'undOvr'
        const hdr = node.sub && node.sup ? (uo ? `<munderover>${op}${row(node.sub)}${row(node.sup)}</munderover>` : `<msubsup>${op}${row(node.sub)}${row(node.sup)}</msubsup>`)
          : node.sub ? (uo ? `<munder>${op}${row(node.sub)}</munder>` : `<msub>${op}${row(node.sub)}</msub>`)
          : node.sup ? (uo ? `<mover>${op}${row(node.sup)}</mover>` : `<msup>${op}${row(node.sup)}</msup>`) : op
        return `<mrow>${hdr}${emit(node.body)}</mrow>`
      }
      case 'delim': return `<mrow>${node.open ? `<mo stretchy="true">${escapeHtmlText(node.open)}</mo>` : ''}${emit(node.body)}${node.close ? `<mo stretchy="true">${escapeHtmlText(node.close)}</mo>` : ''}</mrow>`
      case 'matrix': return `<mtable class="math-matrix">${node.rows.map((r) => `<mtr>${r.map((c) => `<mtd>${emit(c)}</mtd>`).join('')}</mtr>`).join('')}</mtable>`
      case 'acc': return `<mover accent="true">${row(node.body)}<mo>${escapeHtmlText(node.mathmlChr)}</mo></mover>`
      case 'bar': return node.pos === 'bot' ? `<munder>${row(node.body)}<mo stretchy="true">_</mo></munder>` : `<mover>${row(node.body)}<mo stretchy="true">¯</mo></mover>`
      default: return '<mrow></mrow>'
    }
  }
  const cls = options.className ? ` class="${escapeHtmlText(options.className)}"` : ''
  return `<math xmlns="${MATHML_NS}" display="${options.display ? 'block' : 'inline'}"${cls}>${emit(ast)}</math>`
}

export function latexToMathMl(latex, options = {}) {
  const key = `${options.display ? 1 : 0}|${options.className || ''}|${String(latex ?? '')}`
  return MATHML_CACHE.get(key) ?? MATHML_CACHE.set(key, astToMathMl(parseLatexMath(latex), options))
}

// ---------------------------------------------------------------------------
// ECMA-376 Office Math (<m:oMath>) 编译器
// ---------------------------------------------------------------------------

function ommlRun(text, opts = {}) {
  const val = String(text ?? '')
  if (!val) return ''
  const mPr = (opts.nor ? '<m:nor/>' : '') + (opts.scr ? `<m:scr m:val="${opts.scr}"/>` : '') + (!opts.nor && opts.sty ? `<m:sty m:val="${opts.sty}"/>` : '')
  let aPr = ''
  if (opts.sizePt || opts.color) {
    aPr = `<a:rPr${opts.sizePt ? ` sz="${Math.round(opts.sizePt * 100)}"` : ''}${opts.sty === 'b' || opts.bold ? ' b="1"' : ''}>${
      opts.color ? `<a:solidFill><a:srgbClr val="${hex6(opts.color)}"/></a:solidFill>` : ''
    }</a:rPr>`
  }
  return `<m:r>${mPr ? `<m:rPr>${mPr}</m:rPr>` : ''}${aPr}<m:t${/^\s|\s$/.test(val) ? ' xml:space="preserve"' : ''}>${escapeXmlText(val)}</m:t></m:r>`
}

export function astToOmml(ast, options = {}) {
  const rd = { sizePt: options.sizePt, color: options.color }
  const nonEmpty = (xml) => (xml && xml.trim() ? xml : ommlRun('\u200B', { ...rd, nor: true }))
  const tag = (t, node, st) => `<m:${t}>${nonEmpty(emit(node, st))}</m:${t}>`

  function emit(node, st = '') {
    if (!node) return ''
    switch (node.type) {
      case 'row': return node.children.map((c) => emit(c, st)).join('')
      case 'num': return ommlRun(node.value, { ...rd, sty: node.style === 'bold' || st === 'bold' ? 'b' : undefined })
      case 'ident': { const e = node.style || st; return ommlRun(node.value, { ...rd, sty: e === 'bold' ? 'b' : e === 'roman' ? 'p' : undefined }) }
      case 'sym': {
        if (node.variant === 'bb' && !node.bmp) return ommlRun(node.value, { ...rd, scr: 'double-struck', sty: 'b' })
        if (node.variant === 'cal' && !node.bmp) return ommlRun(node.value, { ...rd, scr: 'script' })
        const e = node.style || st
        return ommlRun(node.value, { ...rd, sty: e === 'bold' ? 'b' : (node.upright || e === 'roman') ? 'p' : undefined })
      }
      case 'op': return ommlRun(BINARY_OR_REL_OPS.has(node.value) && node.value !== '′' && node.value !== '″' ? ` ${node.value} ` : node.value, { ...rd, sty: 'p' })
      case 'text': return ommlRun(node.value, { ...rd, nor: true, bold: node.bold })
      case 'space': return ommlRun(node.value, { ...rd, nor: true })
      case 'func': return ommlRun(node.name + (!node.limitOp && /^[a-zA-Z]/.test(node.name) ? ' ' : ''), { ...rd, nor: true })
      case 'style': return emit(node.body, node.style)
      case 'frac': return `<m:f>${node.bar === false ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : ''}${tag('num', node.num, st)}${tag('den', node.den, st)}</m:f>`
      case 'sqrt': return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${tag('e', node.body, st)}</m:rad>`
      case 'root': return `<m:rad><m:radPr><m:degHide m:val="0"/></m:radPr>${tag('deg', node.deg, st)}${tag('e', node.body, st)}</m:rad>`
      case 'sub': return `<m:sSub>${tag('e', node.base, st)}${tag('sub', node.sub, st)}</m:sSub>`
      case 'sup': return `<m:sSup>${tag('e', node.base, st)}${tag('sup', node.sup, st)}</m:sSup>`
      case 'subsup': return `<m:sSubSup>${tag('e', node.base, st)}${tag('sub', node.sub, st)}${tag('sup', node.sup, st)}</m:sSubSup>`
      case 'limLow': return `<m:limLow>${tag('e', node.base, st)}${tag('lim', node.lim, st)}</m:limLow>`
      case 'limUpp': return `<m:limUpp>${tag('e', node.base, st)}${tag('lim', node.lim, st)}</m:limUpp>`
      case 'nary': {
        const hasSub = Boolean(node.sub && !(node.sub.type === 'row' && !node.sub.children.length))
        const hasSup = Boolean(node.sup && !(node.sup.type === 'row' && !node.sup.children.length))
        return `<m:nary><m:naryPr><m:chr m:val="${escapeXmlText(node.chr)}"/><m:limLoc m:val="${node.limLoc === 'subSup' ? 'subSup' : 'undOvr'}"/>${!hasSub ? '<m:subHide m:val="1"/>' : ''}${!hasSup ? '<m:supHide m:val="1"/>' : ''}</m:naryPr>${hasSub ? tag('sub', node.sub, st) : '<m:sub/>'}${hasSup ? tag('sup', node.sup, st) : '<m:sup/>'}${tag('e', node.body, st)}</m:nary>`
      }
      case 'delim': return `<m:d><m:dPr><m:begChr m:val="${escapeXmlText(node.open ?? '')}"/><m:endChr m:val="${escapeXmlText(node.close ?? '')}"/></m:dPr>${tag('e', node.body, st)}</m:d>`
      case 'matrix': {
        const cols = Math.max(1, ...node.rows.map((r) => r.length))
        return `<m:m>${node.rows.map((r) => `<m:mr>${Array.from({ length: cols }, (_, c) => tag('e', r[c], st)).join('')}</m:mr>`).join('')}</m:m>`
      }
      case 'acc': return `<m:acc><m:accPr><m:chr m:val="${escapeXmlText(node.chr)}"/></m:accPr>${tag('e', node.body, st)}</m:acc>`
      case 'bar': return `<m:bar><m:barPr><m:pos m:val="${node.pos === 'bot' ? 'bot' : 'top'}"/></m:barPr>${tag('e', node.body, st)}</m:bar>`
      default: return ''
    }
  }
  const inner = nonEmpty(emit(ast))
  if (options.wrapDrawingMl !== false) return `<a14:m xmlns:a14="${A14_NS}"><m:oMathPara xmlns:m="${OMML_NS}"><m:oMath>${inner}</m:oMath></m:oMathPara></a14:m>`
  if (options.para) return `<m:oMathPara xmlns:m="${OMML_NS}"><m:oMath>${inner}</m:oMath></m:oMathPara>`
  return `<m:oMath xmlns:m="${OMML_NS}">${inner}</m:oMath>`
}

export function latexToOmml(latex, options = {}) {
  const key = `${options.wrapDrawingMl !== false ? 1 : 0}|${options.para ? 1 : 0}|${options.sizePt ?? ''}|${options.color ?? ''}|${String(latex ?? '')}`
  return OMML_CACHE.get(key) ?? OMML_CACHE.set(key, astToOmml(parseLatexMath(latex), options))
}

// ---------------------------------------------------------------------------
// 混排段落行内 DrawingML Run 编译
// ---------------------------------------------------------------------------

export function astToOoxmlInlineRuns(ast) {
  const runs = []
  const push = (text, m = {}) => { if (text) runs.push({ text, italic: Boolean(m.italic), bold: Boolean(m.bold), baseline: m.baseline ?? 0, spcEm: m.spcEm ?? 0, math: !m.isText }) }
  const flat = (n) => astToOoxmlInlineRuns(n).map((r) => r.text).join('')

  function walk(node, m = {}) {
    if (!node) return
    switch (node.type) {
      case 'row': node.children.forEach((c) => walk(c, m)); break
      case 'num': push(node.value, { ...m, italic: false, bold: m.bold || node.style === 'bold' }); break
      case 'ident': push(node.value, { ...m, italic: node.style !== 'roman' && node.style !== 'bold', bold: m.bold || node.style === 'bold' }); break
      case 'sym':
        if (node.variant === 'bb' && !node.bmp) push(node.value, { ...m, italic: false, bold: true })
        else if (node.variant === 'cal' && !node.bmp) push(node.value, { ...m, italic: true, bold: true })
        else push(node.value, { ...m, italic: !node.upright && node.style !== 'roman', bold: m.bold || node.style === 'bold' })
        break
      case 'op': push(BINARY_OR_REL_OPS.has(node.value) && !m.baseline ? ` ${node.value} ` : node.value, { ...m, italic: false }); break
      case 'text': push(node.value, { ...m, italic: false, bold: m.bold || node.bold, isText: true }); break
      case 'space': push(node.value, { ...m, italic: false }); break
      case 'func': push(node.name + (!node.limitOp ? ' ' : ''), { ...m, italic: false }); break
      case 'style': walk(node.body, { ...m, bold: m.bold || node.style === 'bold' }); break
      case 'frac': {
        const wrap = (part) => { const p = part?.type === 'row' && part.children.length > 1; if (p) push('(', { ...m, italic: false }); walk(part, m); if (p) push(')', { ...m, italic: false }) }
        wrap(node.num); push(node.bar === false ? ' ¦ ' : '/', { ...m, italic: false }); wrap(node.den); break
      }
      case 'sqrt': push('√(', { ...m, italic: false }); walk(node.body, m); push(')', { ...m, italic: false }); break
      case 'root': walk(node.deg, { ...m, baseline: 35000 }); push('√(', { ...m, italic: false }); walk(node.body, m); push(')', { ...m, italic: false }); break
      case 'sub': case 'limLow': walk(node.base, m); walk(node.sub ?? node.lim, { ...m, baseline: -25000 }); break
      case 'sup': case 'limUpp':
        walk(node.base, m); if (node.base?.type === 'sym' && node.base.bmp) push('\u2009', { ...m, italic: false })
        walk(node.sup ?? node.lim, { ...m, baseline: 35000 }); break
      case 'subsup':
        walk(node.base, m); if (node.base?.type === 'sym' && node.base.bmp) push('\u2009', { ...m, italic: false })
        walk(node.sub, { ...m, baseline: -25000 }); walk(node.sup, { ...m, baseline: 35000 }); break
      case 'nary':
        push(node.chr, { ...m, italic: false }); if (node.sub) walk(node.sub, { ...m, baseline: -25000 }); if (node.sup) walk(node.sup, { ...m, baseline: 35000 })
        push(' ', { ...m, italic: false }); walk(node.body, m); break
      case 'delim':
        if (node.open) push(node.open, { ...m, italic: false }); walk(node.body, m); if (node.close) push(node.close, { ...m, italic: false }); break
      case 'matrix': push(node.rows.map((r) => r.map(flat).join(', ')).join('; '), { ...m, italic: false }); break
      case 'acc': {
        const baseStr = flat(node.body), isVec = node.cmd === 'vec' || node.cmd === 'overrightarrow', comb = isVec ? '\u0304' : node.chr
        const nfc = (baseStr + comb).normalize('NFC')
        if ([...nfc].length === 1 && nfc !== baseStr) { push(nfc, { ...m, italic: true, bold: m.bold || isVec }); break }
        if (/^[a-zA-Z]$/.test(baseStr) && comb === '\u0304') { push(baseStr + '\u0304', { ...m, italic: true, bold: m.bold || isVec }); break }
        const spec = SPACING_MODIFIER_ACCENT[node.cmd] ?? { glyph: 'ˆ', baseline: 12000 }
        push(baseStr + spec.glyph, { ...m, italic: true, bold: m.bold || isVec, spcEm: -0.44 }); push('\u2009', { ...m, italic: false }); break
      }
      case 'bar': {
        const comb = node.pos === 'bot' ? '\u0332' : '\u0304'
        push([...flat(node.body)].map((c) => (c + comb).normalize('NFC')).join(''), { ...m, italic: true }); break
      }
      default: break
    }
  }
  walk(ast)
  return runs
}

// ---------------------------------------------------------------------------
// 2D 结构判定与自然宽高比几何估算器
// ---------------------------------------------------------------------------

const MATH_2D_TYPES = new Set(['frac', 'sqrt', 'root', 'nary', 'matrix', 'limLow', 'limUpp'])
export function has2dMathConstruct(ast) {
  if (!ast) return false
  if (MATH_2D_TYPES.has(ast.type)) return true
  if (ast.type === 'row') return ast.children.some(has2dMathConstruct)
  return Boolean(has2dMathConstruct(ast.body) || has2dMathConstruct(ast.base) || has2dMathConstruct(ast.num) || has2dMathConstruct(ast.den) || has2dMathConstruct(ast.sub) || has2dMathConstruct(ast.sup))
}

export function measureMathAst(ast) {
  if (!ast) return { widthEm: 0.6, heightEm: 1.0 }
  switch (ast.type) {
    case 'row': {
      if (!ast.children.length) return { widthEm: 0.4, heightEm: 1.0 }
      let w = 0, h = 1.0
      for (const c of ast.children) { const m = measureMathAst(c); w += m.widthEm; h = Math.max(h, m.heightEm) }
      return { widthEm: w, heightEm: h }
    }
    case 'num': return { widthEm: Math.max(0.55, ast.value.length * 0.56), heightEm: 1.0 }
    case 'ident': case 'sym': return { widthEm: 0.62, heightEm: 1.0 }
    case 'op': return { widthEm: BINARY_OR_REL_OPS.has(ast.value) ? 1.15 : 0.48, heightEm: 1.0 }
    case 'text': { let w = 0; for (const c of ast.value) w += (c.codePointAt(0) ?? 0) > 0x2E80 ? 1.0 : 0.54; return { widthEm: Math.max(0.5, w), heightEm: 1.05 } }
    case 'space': return { widthEm: 0.35 * ast.value.length, heightEm: 1.0 }
    case 'func': return { widthEm: ast.name.length * 0.54 + 0.25, heightEm: 1.05 }
    case 'style': return measureMathAst(ast.body)
    case 'frac': { const n = measureMathAst(ast.num), d = measureMathAst(ast.den); return { widthEm: Math.max(n.widthEm, d.widthEm) + 0.52, heightEm: (n.heightEm + d.heightEm) * 0.86 + 0.54 } }
    case 'sqrt': { const b = measureMathAst(ast.body); return { widthEm: b.widthEm + 0.72, heightEm: b.heightEm + 0.32 } }
    case 'root': { const dg = measureMathAst(ast.deg), b = measureMathAst(ast.body); return { widthEm: dg.widthEm * 0.6 + b.widthEm + 0.78, heightEm: b.heightEm + 0.36 } }
    case 'sub': { const b = measureMathAst(ast.base), s = measureMathAst(ast.sub); return { widthEm: b.widthEm + s.widthEm * 0.68, heightEm: Math.max(1.22, b.heightEm + 0.22) } }
    case 'sup': { const b = measureMathAst(ast.base), s = measureMathAst(ast.sup); return { widthEm: b.widthEm + s.widthEm * 0.68, heightEm: Math.max(1.28, b.heightEm + 0.30) } }
    case 'subsup': { const b = measureMathAst(ast.base), sb = measureMathAst(ast.sub), sp = measureMathAst(ast.sup); return { widthEm: b.widthEm + Math.max(sb.widthEm, sp.widthEm) * 0.68, heightEm: Math.max(1.42, b.heightEm + 0.42) } }
    case 'limLow': case 'limUpp': { const b = measureMathAst(ast.base), l = measureMathAst(ast.lim); return { widthEm: Math.max(b.widthEm, l.widthEm * 0.74) + 0.2, heightEm: b.heightEm + 0.62 } }
    case 'nary': {
      const sb = ast.sub ? measureMathAst(ast.sub) : { widthEm: 0 }, sp = ast.sup ? measureMathAst(ast.sup) : { widthEm: 0 }, b = measureMathAst(ast.body)
      const uo = ast.limLoc === 'undOvr'
      const opW = uo ? Math.max(1.25, sb.widthEm * 0.68, sp.widthEm * 0.68) : 1.05 + Math.max(sb.widthEm, sp.widthEm) * 0.65
      const opH = uo ? 1.55 + (ast.sub ? 0.42 : 0) + (ast.sup ? 0.42 : 0) : 1.75
      return { widthEm: opW + 0.22 + b.widthEm, heightEm: Math.max(opH, b.heightEm) }
    }
    case 'delim': { const b = measureMathAst(ast.body); return { widthEm: b.widthEm + ((ast.open ? 1 : 0) + (ast.close ? 1 : 0)) * 0.46, heightEm: Math.max(1.18, b.heightEm * 1.06) } }
    case 'matrix': {
      const cols = Math.max(1, ...ast.rows.map((r) => r.length)), colW = Array(cols).fill(0.6)
      let totalH = 0
      for (const r of ast.rows) {
        let rowH = 1.0
        r.forEach((cell, ci) => { const m = measureMathAst(cell); colW[ci] = Math.max(colW[ci], m.widthEm); rowH = Math.max(rowH, m.heightEm) })
        totalH += rowH
      }
      return { widthEm: colW.reduce((a, b) => a + b, 0) + (cols - 1) * 0.92 + 0.5, heightEm: totalH + Math.max(0, ast.rows.length - 1) * 0.34 + 0.36 }
    }
    case 'acc': case 'bar': { const b = measureMathAst(ast.body); return { widthEm: b.widthEm, heightEm: b.heightEm + 0.28 } }
    default: return { widthEm: 0.8, heightEm: 1.0 }
  }
}

export function fitFormulaBoxIn(ast, containerBoxIn, options = {}) {
  const { padXIn = 0.28, padYIn = 0.14, emIn = 0.31, align = 'ctr' } = options
  const metrics = measureMathAst(ast)
  const maxW = Math.max(0.8, containerBoxIn.w - padXIn * 2), maxH = Math.max(0.36, containerBoxIn.h - padYIn * 2)
  const natW = Math.max(0.9, metrics.widthEm * emIn), natH = Math.max(0.40, metrics.heightEm * emIn * 1.06)
  const scale = Math.min(1, maxW / natW, maxH / natH)
  const w = +(natW * scale).toFixed(4), h = +(natH * scale).toFixed(4)
  return {
    x: +(align === 'l' ? containerBoxIn.x + padXIn : containerBoxIn.x + (containerBoxIn.w - w) / 2).toFixed(4),
    y: +(containerBoxIn.y + (containerBoxIn.h - h) / 2).toFixed(4),
    w, h, widthEm: metrics.widthEm, heightEm: metrics.heightEm,
  }
}
