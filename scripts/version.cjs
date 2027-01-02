// Version the app inputs, excluding documentation, tests and generated artifacts.
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const read = file => fs.readFileSync(file, 'utf8')
const files = ['manifest.json', 'package.json', 'package-lock.json', 'macos/Info.plist', 'RELEASE.md']

function nextVersion(version, date, changed) {
  const legacy = /^(\d{4})\.(\d+)\.0-beta\.(\d+)$/.exec(version)
  const parts = /^(\d{2})\.(\d+)\.0-nightly\.(\d+)$/.exec(version)
  if (legacy) return (Number(legacy[1]) % 100) + '.' + Number(legacy[2]) + '.0-nightly.' + Number(legacy[3])
  if (!parts) throw Error('Expected YY.M.0-nightly.N or YYYY.M.0-beta.N in manifest.json')
  const year = date.getFullYear() % 100, month = date.getMonth() + 1
  const elapsed = (year - Number(parts[1])) * 12 + month - Number(parts[2])
  if (elapsed < 0) throw Error('Local date is earlier than the project version. Check the system clock.')
  const nightly = elapsed > 0 ? 1 : Number(parts[3]) + Number(changed)
  if (nightly > 99) throw Error('Monthly nightly build limit reached')
  return year + '.' + month + '.0-nightly.' + nightly
}

function updateReleaseNotes(notes, current, next) {
  return notes.split(current).join(next)
}

function sourceHash() {
  const hash = createHash('sha256')
  const inputs = [
    'build.sh', 'controls.json', 'LICENSE',
    'assets/Studio.icns', 'assets/favicon.png',
    'native/Cargo.toml', 'native/build.rs', 'native/Cargo.lock', 'native/NOTICES.txt',
    'scripts/engine.sh', 'scripts/build-windows.sh', 'scripts/release.sh', 'scripts/ui.cjs', 'scripts/targets.cjs',
    ...fs.readdirSync('macos').filter(f => f.endsWith('.swift')).map(f => 'macos/' + f),
    ...fs.readdirSync('windows').filter(f => /\.(py|cmd|ps1)$/.test(f)).map(f => 'windows/' + f),
    ...fs.readdirSync('native/src', { recursive: true }).filter(f => f.endsWith('.rs')).map(f => 'native/src/' + f),
    ...fs.readdirSync('ui', { recursive: true }).filter(f => /\.(html|css|js)$/.test(f)).map(f => 'ui/' + f),
  ]
  for (const f of inputs.sort()) hash.update(f + '\0').update(fs.readFileSync(f))
  for (const f of ['manifest.json', 'package.json', 'package-lock.json']) {
    const data = JSON.parse(read(f))
    delete data.version
    if (data.packages) delete data.packages[''].version
    hash.update(JSON.stringify(data))
  }
  hash.update(read('macos/Info.plist').replace(/(CFBundle(?:ShortVersionString|Version)<\/key><string>)[^<]+/g, '$1'))
  return hash.digest('hex')
}

function run(mode) {
  process.chdir(path.resolve(__dirname, '..'))
  const app = 'Ambilight Studio.app/Contents/'
  const manifest = JSON.parse(read(files[0]))
  const old = manifest.version
  const hash = sourceHash()
  const built = app + 'Resources/source.sha256'
  let changed = fs.existsSync(built) && read(built).trim() !== hash && JSON.parse(read(app + 'Resources/manifest.json')).version === old
  const tag = 'v' + old
  if (fs.existsSync('.git')) {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
    if (git('tag', '--list', tag)) {
      if (mode === 'release') throw Error(tag + ' already exists. Publish a new version.')
      const diff = git('diff', '--name-only', tag, '--', 'macos', 'native', 'ui', 'windows', 'scripts/ui.cjs', 'scripts/targets.cjs', 'scripts/engine.sh', 'scripts/build-windows.sh', 'scripts/release.sh', 'build.sh', 'assets', 'controls.json', 'package*.json', 'manifest.json', ':!tests')
      changed ||= !!diff
    }
  }
  const version = nextVersion(old, new Date(), changed)
  const base = version.replace(/-nightly\.\d+$/, '')
  const nightly = version.match(/-nightly\.(\d+)$/)?.[1] || '0'
  const build = base + '.' + nightly
  const output = files.map(read)
  for (const i of [0, 1, 2]) {
    const json = JSON.parse(output[i])
    json.version = version
    if (i === 2) json.packages[''].version = version
    output[i] = JSON.stringify(json, null, 2) + '\n'
  }
  output[3] = output[3].replace(/(CFBundleVersion<\/key><string>)[^<]+/, '$1' + build)
    .replace(/(CFBundleShortVersionString<\/key><string>)[^<]+/, '$1' + base)
  output[4] = updateReleaseNotes(output[4], old, version)
  for (const [i, file] of files.entries()) {
    if (read(file) === output[i]) continue
    if (mode !== 'build') throw Error(file + ' needs a version update. Run ./build.sh first.')
    fs.writeFileSync(file, output[i])
  }
  if (mode === 'build') fs.writeFileSync('.cache/source.sha256', hash + '\n')
  if (mode === 'release' && read(built).trim() !== hash) throw Error('App inputs changed. Rebuild before packaging.')
  console.log('Ambilight Studio ' + version + ' (build ' + build + ')')
}

module.exports = nextVersion
module.exports.updateReleaseNotes = updateReleaseNotes
if (require.main === module) run(process.argv[2])
