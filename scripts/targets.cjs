const targets = { macos: true, windows: true }

function windowsLabels(text) {
  return text
    .replaceAll('macOS sends', 'Windows sends')
    .replaceAll('HDR requires macOS 15', 'Windows capture uses SDR')
    .replaceAll('Mac', 'Windows')
    .replaceAll('live TV sound', 'system sound')
    .replaceAll('your Windows.', 'your PC.')
    .replaceAll('/Windows audio sync active/', '/audio sync active/')
}

function fields(target, source = require('../controls.json')) {
  if (!Object.hasOwn(targets, target)) throw Error('Unknown platform ' + target)
  const keys = new Set(source.map(f => f.key))
  if (keys.size !== source.length) throw Error('Duplicate setting')
  const result = source.map(f => ({ ...f }))
  if (target === 'windows') {
    const hdr = result.find(f => f.key === 'Hdr')
    hdr.options = { off: 'SDR' }
    hdr.hint = 'Windows capture supports SDR.'
    return JSON.parse(windowsLabels(JSON.stringify(result)))
  }
  return result
}

module.exports = { targets, fields, windowsLabels }
