const test = require('node:test'), assert = require('node:assert/strict'), { Script } = require('node:vm')
const render = require('../scripts/ui.cjs'), { targets, fields } = require('../scripts/targets.cjs')

for (const target of Object.keys(targets)) {
  test(target + ' inherits shared UI and settings', () => {
    const html = render('panel.html', target)
    assert.doesNotMatch(html, /^\/\/ @(if|else|end|ui|tv)\b/m)
    new Script(html.split('<script>')[1].split('</script>')[0])
    const schema = fields(target, [...require('../controls.json'), { key: 'Future', default: 42 }])
    assert.equal(schema.find(f => f.key === 'Future').default, 42)
    assert.equal(schema.some(f => f.key === 'Segments'), true)
    assert.equal(html.includes('src="chrome.js"'), true)
  })
}

test('identical audio samples and LED positions produce consistent results', () => {
  const samples = Array.from({ length: 40 }, (_, i) => ({ rms: 60 + i * 4, rise: i % 3 ? 10 : 50 }))
  const outputs = Object.keys(targets).map(target => {
    const html = render('panel.html', target)
    const sound = html.slice(html.indexOf('function soundSettings('), html.indexOf('var soundRun=null'))
    const preview = html.slice(html.indexOf('function previewSlot('), html.indexOf('function relativeToWhite('))
    const context = { samples, sourcesFor: () => ({ combined: true }) }
    const code = sound + preview + ";var rgb=[0,0,0,8,16,32];displayStripColors(rgb);JSON.stringify([soundSettings(samples,{Lighting:'screen-audio'}),rgb,[5,48,190].map(n=>Array.from({length:n},(_,i)=>previewSlot(i,n)))])"
    return new Script(code).runInNewContext(context)
  })
  assert.equal(new Set(outputs).size, 1)
  const [audio, rgb, slots] = JSON.parse(outputs[0])
  assert.ok(audio.AudioBlend > 0 && audio.AudioSensitivity > 0)
  assert.deepEqual(rgb.slice(0, 3), [0, 0, 0])
  assert.equal(Math.floor(slots[0][4] * 5 / 48), 4)
})

test('every shared frontend module is included in all three dashboards', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const shared = fs.readdirSync(path.join(__dirname, '../ui/shared'), {recursive:true})
    .filter(file => /\.(?:html|js|css)$/.test(file)).map(file => file.split(path.sep).join('/'))
  assert.ok(shared.length > 0)
  for (const target of ['macos', 'windows', 'tizen']) {
    const panel = render('panel.html', target)
    assert.doesNotMatch(panel, /^\/\/ @(ui|tv) /m)
    new Script(panel.split('<script>')[1].split('</script>')[0])
    for (const file of shared) {
      const fragment = render('shared/' + file, target)
      const expected = target === 'windows' ? require('../scripts/targets.cjs').windowsLabels(fragment) : fragment
      assert.ok(panel.includes(expected), target + ' missing ' + file)
    }
    for (const id of ['zoneViews','zoneLive','zoneExample','zoneInspect','zoneIndex']) {
      assert.equal(panel.split('id="' + id + '"').length, 2, target + ' ' + id)
    }
  }
})
