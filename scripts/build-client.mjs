import { coverSvg } from '../skills/dsh-ppt/scripts/deck-composition.mjs'
import { listThemes } from '../skills/dsh-ppt/scripts/deck-themes.mjs'
import { wrapClient } from '@stardustlc/dsh-updates/build'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const normalize = value => value.replace(/\r\n/g, '\n')
const kit = normalize(readFileSync(join(root, 'templates/workbench-ui.js'), 'utf8'))
let client = normalize(readFileSync(join(root, 'templates/client.js'), 'utf8'))
const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (client.includes('__ENGINE__')) {
  if (!['dsh-hyperframes', 'dsh-remotion'].includes(name)) throw new Error('Unknown media engine package')
  client = client.replaceAll('__ENGINE__', name.slice(4))
}
const prints = Object.fromEntries(listThemes().map(theme => {
  const inverted = theme.tokens.coverMode === 'inverted-accent'
  return [theme.id, {
    paper: inverted ? theme.tokens.coverBg : theme.tokens.canvas,
    ink: inverted ? '#F8FAFC' : theme.tokens.inkPrimary,
    svg: coverSvg(theme), centered: inverted,
  }]
}))
const directory = join(root, 'templates/panels')
const parts = existsSync(directory) ? readdirSync(directory).filter(name => name.endsWith('.js')).sort().map(name => normalize(readFileSync(join(directory, name), 'utf8'))).join('\n') : ''
const marker = client.includes('const W = createWorkbenchUI(React, require);')
  ? 'const W = createWorkbenchUI(React, require);'
  : 'const W = createWorkbenchUI(React);'
if (!client.includes(marker)) throw new Error('Workbench source marker missing')
client = client.replace(marker, () => marker + '\nconst PPT_PRINTS = ' + JSON.stringify(prints) + ';\n' + parts)
// This is also the standalone build entry documented in templates/client.js.
// Never write an intermediate client that calls an undefined updates guard.
const source = '// Generated from templates/client.js, templates/panels/ and templates/workbench-ui.js. Edit the sources.\n(function () {\n' + kit + '\n' + client + '\n})();\n'
const icon = 'data:image/webp;base64,' + readFileSync(join(root, 'assets/plugin-icon.webp')).toString('base64')
const bundle = wrapClient(source, name, version, icon)
mkdirSync(join(root, 'lib'), { recursive: true })
writeFileSync(join(root, 'lib/client.js'), bundle)
