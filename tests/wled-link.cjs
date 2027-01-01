const { test } = require('node:test')
const assert = require('node:assert/strict')
const panel = require('../scripts/ui.cjs')('panel.html')

function validPrivateIp(ip) {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(String(ip || '').trim())
  if (!m) return false
  const parts = m.slice(1)
  if (parts.some(p => p.length > 1 && p.startsWith('0'))) return false
  const [a, b, c, d] = parts.map(Number)
  if ([a, b, c, d].some(n => n > 255)) return false
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

test('WLED settings link follows the private controller address, including unsaved edits', () => {
  const link = { setAttribute(key, v) { this[key] = v }, removeAttribute(key) { delete this[key] } }
  const controllerHealth = {}, saved = {}
  const update = new Function('el', 'controllerHealth', 'saved', panel.slice(panel.indexOf('function wledSettingsUrl'), panel.indexOf('function addDiscovery')) + ';return updateWledLink')(() => link, controllerHealth, saved)
  for (const address of ['192.168.1.20', '', '10.0.1.5', '10.0.1.5/path', '172.16.0.1', '172.32.0.1', '127.0.0.1', '192.168.1.999', '10.0.01.1', 'example.org', '172.31.255.1']) {
    update(address)
    assert.equal(link.href, validPrivateIp(address) ? 'http://' + address + '/settings' : undefined)
    assert.equal(link['aria-disabled'], String(!validPrivateIp(address)))
  }
  Object.assign(controllerHealth, { address: '192.168.1.20', network: { ip: '192.168.1.21' } })
  Object.assign(saved, { NetworkInterface: 'auto' })
  update(controllerHealth.address)
  assert.equal(link.href, 'http://192.168.1.21/settings')
  update('192.168.1.22')
  assert.equal(link.href, 'http://192.168.1.22/settings')
})
