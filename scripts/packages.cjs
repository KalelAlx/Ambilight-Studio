// Verify the actual shipping resources, including platform-specific UI changes.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const render = require('./ui.cjs')
const version = require('../manifest.json').version
const mac = 'Ambilight-Studio-v' + version + '-macOS-arm64.zip'
const win = 'Ambilight-Studio-' + version + '-win-x64.zip'
const file = (zip, name) => execFileSync('unzip', ['-p', 'dist/' + zip, (zip === win ? 'Ambilight Studio/' : 'Ambilight Studio.app/Contents/Resources/') + name], { maxBuffer: 64 * 1024 * 1024 })

for (const zip of [mac, win]) {
  const contents = execFileSync('unzip', ['-Z1', 'dist/' + zip], { encoding: 'utf8' })
  assert.doesNotMatch(contents, /\/(node(?:\.exe)?|node_modules|dotnet|index\.js|[^/]+\.dll)(?:\/|$)/im)
  const host = file(zip, zip === win ? 'Ambilight Studio.exe' : 'studio-host')
  if (zip === win) {
    const header = host.readUInt32LE(60)
    assert.equal(host.readUInt16LE(header + 4), 0x8664)
    assert.equal(host.readUInt16LE(header + 92), 2)
    assert.ok(host.readUInt32LE(header + 152) > 0, 'Windows icon resources missing')
  } else assert.equal(host.readUInt32LE(4), 0x0100000c)
  const engine = file(zip, zip === win ? 'studio-engine.exe' : 'studio-engine')
  if (zip === win) {
    assert.equal(engine.toString('ascii', 0, 2), 'MZ')
    assert.equal(engine.readUInt16LE(engine.readUInt32LE(60) + 4), 0x8664)
  } else assert.equal(engine.readUInt32LE(4), 0x0100000c)
  assert.ok(file(zip, 'NOTICES.txt').equals(fs.readFileSync('native/NOTICES.txt')))
  execFileSync('shasum', ['-a', '256', '-c', zip + '.sha256'], { cwd: 'dist' })
  assert.equal(JSON.parse(file(zip, 'manifest.json')).version, version)
  assert.equal(file(zip, 'desk.js').toString(), render('desk.js'))
  for (const name of ['chrome.js', 'processor.js']) {
    assert.ok(file(zip, name).equals(fs.readFileSync('ui/' + name)), name + ' differs in ' + zip)
  }
}

assert.equal(file(mac, 'panel.html').toString(), render('panel.html'))
const tmp = fs.mkdtempSync('.cache/package-check-')
try {
  for (const name of ['panel.html', 'controls.json']) fs.writeFileSync(tmp + '/' + name, file(mac, name))
  execFileSync('python3', ['windows/package.py', tmp])
  for (const name of ['panel.html', 'controls.json']) {
    assert.ok(file(win, name).equals(fs.readFileSync(tmp + '/' + name)), name + ' differs in Windows package')
  }
  assert.match(file(win, 'panel.html').toString(), /Windows display/)
  assert.equal(JSON.parse(file(win, 'controls.json')).find(f => f.key === 'Hdr').options.off, 'SDR')
  if (process.argv.includes('--browser')) {
    const routes = 'tests/visual/routes.cjs'
    execFileSync(process.execPath, [routes, 'Ambilight Studio.app/Contents/Resources'], { stdio: 'inherit' })
    for (const name of ['panel.html', 'controls.json', 'manifest.json', 'favicon.png', 'chrome.js', 'processor.js', 'desk.js']) {
      fs.writeFileSync(tmp + '/' + name, file(win, name))
    }
    fs.copyFileSync('Ambilight Studio.app/Contents/Resources/studio-host', tmp + '/studio-host')
    fs.chmodSync(tmp + '/studio-host', 0o755)
    execFileSync(process.execPath, [routes, tmp], { stdio: 'inherit' })
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }) }
