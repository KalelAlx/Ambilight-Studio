const { chromium } = require('playwright-core'), assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const a = '192.168.1.20', b = '192.168.1.21'
const root = path.resolve(process.argv[2] || '.')
const fields = require(root + '/controls.json')
const desk = require(root + '/ui/desk')
const defaults = Object.fromEntries(fields.map(f => [f.key, f.default]))

let cfg = { ...defaults, Wled: a, SetupDone: true, Leds: 496, TopCount: 173, RightCount: 49, BottomCount: 225, LeftCount: 49, Segments: desk.deskPreset({ BottomCount: 225 }) }
const layouts = {}
const layoutKeys = ['Leds', 'Top', 'Right', 'Bottom', 'Left', 'TopCount', 'RightCount', 'BottomCount', 'LeftCount', 'Offset', 'StartCorner', 'Direction', 'MonitorMount', 'MonitorInches', 'Segments']
const pickLayout = src => Object.fromEntries(layoutKeys.map(k => [k, structuredClone(src[k])]))
const splitCounts = total => {
  const top = Math.round(total * 0.34), bottom = Math.round(total * 0.325)
  const left = Math.floor((total - top - bottom) / 2), right = total - top - bottom - left
  return { Leds: total, Top: true, Right: true, Bottom: true, Left: true, TopCount: top, RightCount: right, BottomCount: bottom, LeftCount: left, Segments: [] }
}
const probeCount = ip => (ip === a ? 496 : 80)

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const p = await browser.newPage()
    p.setDefaultTimeout(4500)
    p.on('pageerror', e => { throw e })
    await p.route('**/*', r => {
      const name = new URL(r.request().url()).pathname.slice(1)
      if (name === 'ui') return r.fulfill({ contentType: 'text/html', body: require('../../scripts/ui.cjs')('panel.html') })
      if (name === 'desk.js') return r.fulfill({ contentType: 'application/javascript', body: require('../../scripts/ui.cjs')('desk.js') })
      if (name === 'chrome.js') return r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(root + '/ui/chrome.js') })
      if (name === 'discover') return r.fulfill({ json: { devices: [{ address: b, name: 'Small' }] } })
      if (name === 'wled-probe') {
        const { address } = JSON.parse(r.request().postData() || '{}')
        return r.fulfill({ json: { count: probeCount(address), ver: '16' } })
      }
      if (name === 'settings') {
        if (r.request().method() === 'POST') {
          const patch = JSON.parse(r.request().postData() || '{}')
          const nextIp = patch.Wled || cfg.Wled
          if (nextIp !== cfg.Wled) {
            layouts[cfg.Wled] = pickLayout(cfg)
            Object.assign(cfg, patch)
            if (layouts[nextIp]) Object.assign(cfg, structuredClone(layouts[nextIp]))
            else Object.assign(cfg, splitCounts(probeCount(nextIp)))
          } else {
            Object.assign(cfg, patch)
          }
        }
        return r.fulfill({ json: { fields, values: cfg, version: 'test' } })
      }
      if (name === 'live') return r.fulfill({ json: { state: 'stopped', controls: {} } })
      return r.fulfill({ json: {} })
    })
    await p.goto('http://127.0.0.1:40123/ui')
    await p.click('[data-view=advanced]')
    const click = name => p.getByRole('button', { name, exact: true }).click()
    await click('Connections')
    await click('Find WLED')
    await click('Small · ' + b)
    await p.waitForFunction(() => saved.BottomCount === 26 && parts.length === 0)
    await p.fill('#Wled', a)
    await p.click('#apply')
    await p.waitForFunction(() => saved.BottomCount === 225 && parts.length === 3)
    assert.equal(cfg.Segments[0].count, 179)
    await p.fill('#Wled', b)
    await p.click('#apply')
    await p.waitForFunction(() => saved.BottomCount === 26 && parts.length === 0)
    console.log('Discovery, manual switch and restored desk passed')
  } finally { await browser.close() }
})()
