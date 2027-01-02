// All release actions are local. Keep successful logs out of the chat.
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
process.chdir(path.resolve(__dirname, '..'))
const task = process.argv[2]
fs.mkdirSync('.cache/logs', { recursive: true })

function run(label, command, ...args) {
  const file = '.cache/logs/' + label + '.log'
  const fd = fs.openSync(file, 'w')
  const result = spawnSync(command, args, { stdio: ['ignore', fd, fd] })
  fs.closeSync(fd)
  if (result.status !== 0) {
    console.error('Failed — ' + label + ' (see ' + file + ')')
    if (result.error) console.error(result.error.message)
    console.error(fs.readFileSync(file, 'utf8').trim().split('\n').slice(-14).join('\n').slice(-1600))
    process.exit(result.status || 1)
  }
  console.log('✓ ' + label)
}

function preview() {
  if (task === 'test:preview') run('preview-dev', './build.sh', '--dev')
  const tools = './tests/visual'
  if (!fs.existsSync(tools + '/node_modules/playwright-core')) {
    run('browser-tools', 'npm', 'ci', '--prefix', tools, '--ignore-scripts', '--no-audit', '--no-fund')
  }
  run('zones', 'node', tools + '/zones.cjs')
  run('snapshots', 'node', tools + '/run.cjs')
  run('layout', 'node', tools + '/routes.cjs')
  run('controller-switch', 'node', tools + '/controller-switch.cjs')
}

function check() {
  run('syntax', 'npm', 'run', 'audit:static')
  run('unit', 'node', '--test', ...fs.readdirSync('tests').filter(n => n.endsWith('.cjs')).map(n => 'tests/' + n))
  run('engine', './build.sh', '--dev')
  run('input', 'python3', 'tests/test-input.py')
  run('native-mqtt', 'node', 'tests/native/mqtt.cjs')
  run('native-host', 'node', 'tests/native/host.cjs')
  if (process.platform === 'darwin') {
    run('hdr-build', 'swiftc', '-module-cache-path', '.cache/swift/desktop-tests', 'macos/HDR.swift', 'macos/Capture.swift', 'tests/HDRTests.swift', '-o', '.cache/dev/hdr-test')
    run('hdr', '.cache/dev/hdr-test')
  }
}

switch (task) {
  case 'dev': run('engine', './build.sh', '--dev'); break
  case 'check': check(); break
  case 'test:preview': preview(); break
  case 'build:desktop':
  case 'release':
  case 'build:all':
    if (task !== 'build:desktop') run('tizen', './build.sh', 'tizen')
    check(); preview()
    run('build-mac', './build.sh', '--app')
    run('build-windows', 'scripts/build-windows.sh', '--reuse-mac')
    run('packages', 'scripts/release.sh')
    run('verify-packages', 'node', 'scripts/packages.cjs', '--browser')
    console.log('Local packages verified in dist. Ambilight Studio ' + require('../manifest.json').version)
    break
  default: throw Error('Unknown task')
}
