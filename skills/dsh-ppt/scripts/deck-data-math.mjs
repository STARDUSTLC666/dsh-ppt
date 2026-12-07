/** Shared Node/browser arithmetic. No eval, property access, assignments or I/O. */
export function createDataMath() {
  const functions = {
    min: (v) => Math.min(...v), max: (v) => Math.max(...v), sum: (v) => v.reduce((a, b) => a + b, 0),
    abs: (v) => Math.abs(v[0]), floor: (v) => Math.floor(v[0]), ceil: (v) => Math.ceil(v[0]),
    round: (v) => {
      const d = v[1] ?? 0
      if (!Number.isInteger(d) || d < 0 || d > 6) throw new Error('round digits: 0–6')
      const s = 10 ** d
      return Math.round((v[0] + Number.EPSILON) * s) / s
    },
  }
  const finite = (v) => { if (!Number.isFinite(v) || Math.abs(v) > 1e15) throw new Error('Result must be finite and within ±1e15'); return Object.is(v, -0) ? 0 : v }
  function inspect(ast, known) {
    const deps = new Set()
    let nodes = 0
    const visit = (n, depth = 0) => {
      if (!n || ++nodes > 256 || depth > 32) throw new Error('Formula exceeds its complexity limit')
      if (n.type === 'Literal' && typeof n.value === 'number') return void finite(n.value)
      if (n.type === 'Identifier') { if (!known.has(n.name)) throw new Error('Unknown metric: ' + n.name); return void deps.add(n.name) }
      if (n.type === 'UnaryExpression' && (n.operator === '+' || n.operator === '-')) return visit(n.argument, depth + 1)
      if (n.type === 'BinaryExpression' && ['+', '-', '*', '/', '%', '**'].includes(n.operator)) { visit(n.left, depth + 1); return visit(n.right, depth + 1) }
      if (n.type === 'CallExpression' && n.callee?.type === 'Identifier' && Object.hasOwn(functions, n.callee.name.toLowerCase())) {
        const name = n.callee.name.toLowerCase(), args = n.arguments
        if (!Array.isArray(args) || args.length < 1 || args.length > 16 || (['abs', 'floor', 'ceil'].includes(name) && args.length !== 1) || (name === 'round' && args.length > 2)) throw new Error('Invalid function arguments')
        return void args.forEach((a) => visit(a, depth + 1))
      }
      throw new Error('Only arithmetic and min/max/sum/abs/floor/ceil/round are supported')
    }
    visit(ast)
    return [...deps]
  }
  function evaluate(ast, lookup) {
    const visit = (n) => {
      if (n.type === 'Literal') return finite(n.value)
      if (n.type === 'Identifier') return finite(lookup(n.name))
      if (n.type === 'UnaryExpression') return finite((n.operator === '-' ? -1 : 1) * visit(n.argument))
      if (n.type === 'CallExpression') return finite(functions[n.callee.name.toLowerCase()](n.arguments.map(visit)))
      const l = visit(n.left), r = visit(n.right), op = n.operator
      if ((op === '/' || op === '%') && r === 0) throw new Error('Division by zero')
      return finite(op === '+' ? l + r : op === '-' ? l - r : op === '*' ? l * r : op === '/' ? l / r : op === '%' ? l % r : l ** r)
    }
    return visit(ast)
  }
  function inputValue(metric, value) {
    if (typeof value !== 'number') throw new Error('Input must be a number')
    finite(value)
    if (value < metric.min || value > metric.max || Math.abs((value - metric.min) / metric.step - Math.round((value - metric.min) / metric.step)) > 1e-6) throw new Error('Input outside range or step: ' + metric.id)
    return value
  }
  function solve(metrics, overrides = {}) {
    const byId = new Map(metrics.map((m) => [m.id, m]))
    for (const k of Object.keys(overrides)) if (byId.get(k)?.kind !== 'input') throw new Error('Only declared assumptions can change: ' + k)
    // Order-independent topological evaluation (Kahn's algorithm): acyclic chains of any length succeed, cycles fail.
    const inDeg = new Map(), dependents = new Map(), known = new Set(byId.keys())
    for (const m of metrics) { inDeg.set(m.id, 0); dependents.set(m.id, []) }
    for (const m of metrics) {
      if (m.kind !== 'formula') continue
      const unique = new Set(Array.isArray(m.dependencies) ? m.dependencies : inspect(m.ast, known))
      for (const dep of unique) { if (!byId.has(dep)) throw new Error('Unknown metric: ' + dep); dependents.get(dep).push(m.id) }
      inDeg.set(m.id, unique.size)
    }
    const queue = metrics.filter((m) => inDeg.get(m.id) === 0).map((m) => m.id), values = new Map()
    const lookup = (id) => { if (!values.has(id)) throw new Error('Unknown metric: ' + id); return values.get(id) }
    for (let head = 0; head < queue.length; head += 1) {
      const id = queue[head], m = byId.get(id)
      values.set(id, m.kind === 'formula' ? evaluate(m.ast, lookup) : m.kind === 'input' ? inputValue(m, Object.hasOwn(overrides, id) ? overrides[id] : m.value) : finite(m.value))
      for (const next of dependents.get(id)) { const d = inDeg.get(next) - 1; inDeg.set(next, d); if (d === 0) queue.push(next) }
    }
    if (values.size < metrics.length) throw new Error('Cyclic or excessively deep formula: ' + (metrics.find((m) => !values.has(m.id))?.id || ''))
    return Object.fromEntries(metrics.map((m) => [m.id, values.get(m.id)]))
  }
  const format = (value, metric, language = 'zh') => new Intl.NumberFormat(language === 'en' ? 'en-US' : 'zh-CN', {
    style: (metric.format?.style || 'number') === 'number' ? 'decimal' : metric.format.style,
    minimumFractionDigits: metric.format?.digits ?? 2, maximumFractionDigits: metric.format?.digits ?? 2,
  }).format(value) + (metric.format?.unit || '')
  return { inspect, solve, format, finite, inputValue }
}
