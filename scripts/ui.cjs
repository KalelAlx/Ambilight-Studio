// Preserve the classic script scope, cascade and original line endings.
const fs = require('node:fs')
const path = require('node:path')
const { Script } = require('node:vm')
const { targets, fields, windowsLabels } = require('./targets.cjs')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

function render(file, target = 'macos', parents = []) {
  if (!Object.hasOwn(targets, target)) throw Error('Unknown platform ' + target)
  const rel = file.startsWith('ui/') ? file : 'ui/' + file
  if (parents.includes(rel)) throw Error('Circular include ' + rel)
  let output = ''
  for (const line of read(rel).split(/(?<=\n)/)) {
    const directive = line.trimEnd().match(/^\/\/ @ui ([\w/-]+\.(?:css|js))$/)
    if (directive) output += render('ui/' + directive[1], target, [...parents, rel])
    else output += line
  }
  return target === 'windows' && rel === 'ui/panel.html' ? windowsLabels(output) : output
}

module.exports = render

if (require.main === module) {
  const outDir = process.argv[2]
  const platform = process.argv[3] || 'macos'
  const panel = render('panel.html', platform)
  const desk = render('desk.js', platform)
  new Script(desk, { filename: 'desk.js' })
  new Script(panel.split('<script>')[1].split('</script>')[0], { filename: 'panel.html' })
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true })
    if (platform === 'windows') fs.writeFileSync(path.join(outDir, 'controls.json'), JSON.stringify(fields(platform)))
    fs.writeFileSync(path.join(outDir, 'panel.html'), panel)
    fs.writeFileSync(path.join(outDir, 'desk.js'), desk)
  }
}
