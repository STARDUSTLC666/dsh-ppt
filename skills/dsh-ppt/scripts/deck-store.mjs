/** Replace workspace metadata only after its complete new JSON is written. */
import { lstatSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export function writeWorkspaceJson(file, value) {
  const existing = lstatSync(file, { throwIfNoEntry: false, bigint: true })
  if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw new Error('dsh-ppt：存储文件不是普通文件，已保留原文件')
  const bytes = JSON.stringify(value, null, 2)
  if (bytes === undefined) throw new Error('dsh-ppt：存储内容不是有效的 JSON，已保留原文件')
  const temporary = file + '.tmp-' + randomUUID()
  mkdirSync(dirname(file), { recursive: true })
  try {
    writeFileSync(temporary, bytes + '\n', { flag: 'wx', mode: 0o600, flush: true })
    const latest = lstatSync(file, { throwIfNoEntry: false, bigint: true })
    if (latest?.dev !== existing?.dev || latest?.ino !== existing?.ino || latest?.ctimeNs !== existing?.ctimeNs || latest?.size !== existing?.size) {
      throw new Error('dsh-ppt：存储文件已被其他操作修改，请重新加载后再保存')
    }
    renameSync(temporary, file)
  } finally {
    try { unlinkSync(temporary) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}
