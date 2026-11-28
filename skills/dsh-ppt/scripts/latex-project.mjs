import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import nativePath, { posix as path } from 'node:path'
import { createHash } from 'node:crypto'
import { latexParser } from 'latex-utensils'

export function invalid(zh, en) {
  throw new Error(zh + ' / ' + en)
}
export const groups = node => (node.args || []).filter(arg => arg.kind === 'arg.group')
export const simple = nodes =>
  (nodes || [])
    .map(n =>
      typeof n.content === 'string'
        ? n.content
        : Array.isArray(n.content)
          ? simple(n.content)
          : n.kind === 'command'
            ? '\\' + n.name
            : ' ',
    )
    .join('')
    .trim()
export const required = (node, index = 0) => simple(groups(node)[index]?.content)

export function openLatexProject(filePath, inlineSource) {
  if (typeof filePath !== 'string' || !/\.tex$/i.test(filePath))
    invalid('请指定主 .tex 文件', 'Specify the main .tex file')
  const main = nativePath.basename(filePath)
  const root = inlineSource === undefined ? realpathSync(nativePath.dirname(filePath)) : null
  const sources = new Map(),
    pictures = new Map(),
    hash = createHash('sha256')
  let textBytes = 0,
    imageBytes = 0,
    expandedBytes = 0
  const MiB = 1024 * 1024
  function add(name, bytes, map) {
    if (sources.size + pictures.size >= 128)
      invalid('工程引用超过 128 个文件', 'The project references more than 128 files')
    if (map === sources) {
      textBytes += bytes.length
      if (bytes.length > MiB || textBytes > 2 * MiB)
        invalid('源码超过限制，请拆分文稿', 'Limit each source to 1 MiB and the project sources to 2 MiB')
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        if (text.includes('\0')) throw new Error()
        map.set(name, text)
      } catch {
        invalid('请将文件保存为 UTF-8：' + name, 'Save this file as UTF-8: ' + name)
      }
    } else {
      imageBytes += bytes.length
      const png = /\.png$/i.test(name)
      if (imageBytes > 12 * MiB) invalid('配图合计超过 12 MiB', 'Images exceed the 12 MiB project limit')
      const valid = png
        ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      if (!valid) return false
      map.set(name, 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + bytes.toString('base64'))
    }
    hash.update(name).update('\0').update(bytes).update('\0')
    return true
  }
  function load(name, map) {
    if (map.has(name)) return true
    if (!root || name.startsWith('../') || path.isAbsolute(name) || /[:\\\0]/.test(name)) return false
    if (map === sources ? !/\.tex$/i.test(name) : !/\.(png|jpe?g)$/i.test(name)) return false
    const candidate = nativePath.resolve(root, name)
    let resolved
    try {
      resolved = realpathSync(candidate)
    } catch (e) {
      if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(e.code)) return false
      throw e
    }
    const relative = nativePath.relative(root, resolved)
    if (!relative || relative === '..' || relative.startsWith('..' + nativePath.sep) || nativePath.isAbsolute(relative))
      return false
    const expected = statSync(resolved)
    if (!expected.isFile()) return false
    const fd = openSync(resolved, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    try {
      const stat = fstatSync(fd)
      if (
        !stat.isFile() ||
        stat.dev !== expected.dev ||
        stat.ino !== expected.ino ||
        realpathSync(candidate) !== resolved
      )
        return false
      if (stat.size > (map === sources ? MiB : 5 * MiB))
        invalid('引用文件过大：' + name, 'Referenced file is too large: ' + name)
      const bytes = Buffer.alloc(stat.size)
      let count = 0
      while (count < bytes.length) {
        const n = readSync(fd, bytes, count, bytes.length - count, null)
        if (!n) break
        count += n
      }
      const end = fstatSync(fd)
      if (count !== bytes.length || end.size !== stat.size || end.mtimeMs !== stat.mtimeMs)
        invalid('文件已更改，请重试', 'A source file changed while reading; retry')
      return add(name, bytes, map)
    } finally {
      closeSync(fd)
    }
  }
  if (inlineSource !== undefined) {
    if (typeof inlineSource !== 'string' || Buffer.byteLength(inlineSource) > MiB)
      invalid('粘贴的源码超过限制或格式无效', 'Pasted source must be text up to 1 MiB')
    add(main, Buffer.from(inlineSource), sources)
  } else if (!load(main, sources)) invalid('未找到可读的主 TeX 文件', 'Could not read the main TeX file')
  const parsed = new Map(),
    graphicsDirs = new Set(),
    diagnostics = [],
    seenWarnings = new Set()
  let visited = 0
  function warn(node, zh, en) {
    const file = node.file,
      line = node.location?.start?.line || 1
    const id = file + ':' + line + ':' + en
    if (seenWarnings.has(id)) return
    seenWarnings.add(id)
    if (diagnostics.length >= 500)
      invalid('导入提示超过 500 条，请拆分文稿', 'Split the document to review more than 500 import notices')
    diagnostics.push({ file, line, zh, en })
    return diagnostics.at(-1)
  }
  function raw(node) {
    return node.location ? sources.get(node.file).slice(node.location.start.offset, node.location.end.offset) : ''
  }
  function resolveRef(from, ref, map, extensions, dirs = []) {
    if (!ref || /[\\:\x00-\x1f]/.test(ref) || ref.startsWith('/')) return
    const bases = [path.dirname(from), path.dirname(main), ...dirs]
    for (const base of bases)
      for (const ext of extensions) {
        const target = path.normalize(path.join(base, ref + ext))
        if (load(target, map)) return target
      }
  }
  function parse(file) {
    expandedBytes += Buffer.byteLength(sources.get(file))
    if (expandedBytes > 4 * MiB)
      invalid('展开后的章节超过 4 MiB，请拆分文稿', 'Expanded source text exceeds 4 MiB; split the document')
    if (!parsed.has(file)) {
      try {
        parsed.set(file, latexParser.parse(sources.get(file), { enableLocation: true }).content)
      } catch (e) {
        invalid(
          file + ' 第 ' + (e.location?.start?.line || 1) + ' 行附近无法解析',
          'Could not parse ' + file + ' near line ' + (e.location?.start?.line || 1),
        )
      }
    }
    return parsed.get(file)
  }
  function expand(nodes, file, stack, depth = 0) {
    if (depth > 96) invalid('TeX 嵌套过深', 'TeX nesting is too deep')
    const out = []
    for (const original of nodes) {
      if (++visited > 160000)
        invalid('展开后的 TeX 工程过大，请拆分章节', 'The expanded project is too large; split it into chapters')
      const node = { ...original, file }
      if (node.kind === 'command' && ['input', 'include'].includes(node.name)) {
        const ref = required(node),
          target = resolveRef(file, ref, sources, ['', '.tex'])
        if (!target) warn(node, '未导入引用文件 ' + ref, 'Missing selected input file ' + ref)
        else if (stack.includes(target)) warn(node, '跳过循环引用 ' + target, 'Skipped recursive include ' + target)
        else for (const child of expand(parse(target), target, [...stack, target], depth + 1)) out.push(child)
        // Keep a marker so the preview can attach missing-input notices to their slide.
        if (!target || stack.includes(target)) out.push({ ...node, kind: 'missingInput' })
        continue
      }
      if (node.args) node.args = expand(node.args, file, stack, depth + 1)
      if (Array.isArray(node.content)) node.content = expand(node.content, file, stack, depth + 1)
      if (node.kind === 'command' && node.name === 'graphicspath') {
        for (const group of groups(node)[0]?.content || []) {
          if (group.kind === 'arg.group') graphicsDirs.add(path.join(path.dirname(file), simple(group.content)))
        }
      }
      out.push(node)
    }
    return out
  }
  return {
    main,
    key: () => hash.copy().digest('hex'),
    raw,
    warn,
    diagnostics,
    nodes: expand(parse(main), main, [main]),
    image(node, ref) {
      const name = resolveRef(node.file, ref, pictures, ['', '.png', '.jpg', '.jpeg'], graphicsDirs)
      return name && { name, src: pictures.get(name) }
    },
  }
}
