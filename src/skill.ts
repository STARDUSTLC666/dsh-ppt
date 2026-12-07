import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

export interface SkillRegistration {
  name: string
  description: string
  content: string
  resourceBase: { kind: 'directory'; path: string }
  source?: string
}

export interface SkillsService {
  register(definition: SkillRegistration): () => void
}

export const SKILL_NAMES = ['dsh-ppt'] as const

export function bundledSkillsDir(): string {
  return fileURLToPath(new URL('../skills/', import.meta.url))
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n').trim()
  }
  return trimmed
}

export function parseSkillFile(text: string): { name: string; description: string; content: string } {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n?/.exec(normalized)
  if (!match) return { name: '', description: '', content: normalized }
  let name = '', description = ''
  for (const rawLine of match[1].split('\n')) {
    const keyMatch = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/.exec(rawLine.trim())
    if (!keyMatch) continue
    if (keyMatch[1] === 'name') name = unquoteYamlScalar(keyMatch[2])
    else if (keyMatch[1] === 'description') description = unquoteYamlScalar(keyMatch[2])
  }
  return { name, description, content: normalized.slice(match[0].length).trimStart() }
}

export function registerPptSkill(ctx: { skills: SkillsService }): () => void {
  const skillName = SKILL_NAMES[0]
  const dir = join(bundledSkillsDir(), skillName)
  const parsed = parseSkillFile(readFileSync(join(dir, 'SKILL.md'), 'utf8'))
  if (!parsed.name || !parsed.description || !parsed.content) {
    throw new Error('技能 ' + skillName + ' 的 frontmatter 不完整（name/description/content 均不能为空）')
  }
  return ctx.skills.register({ ...parsed, resourceBase: { kind: 'directory', path: dir }, source: 'runtime' })
}
