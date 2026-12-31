// Vetro catalog validation and serialization. See ../LICENSE.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const acorn = require('acorn');

// Limits of the TV's installer (Vetro 0.4.0 and 0.5.0, app/service/plugin-host.js: checkManifest, checkBundle).
// Vetro Shards is the name of the plugin system since 0.5.0; the technical names (plugins/, .vplugin, index.json
// format, manifest fields) are unchanged so that every Vetro version reads this list.
// Copied, not imported: CI does not have the Vetro repo. Re-read them when a new Vetro version changes the API.
const ID = /^[a-z][a-z0-9-]{1,31}$/, RESERVED = ['install', 'resume', 'developer'];
const PERMISSIONS = ['exec'];
const BUNDLED = ['launcher', 'tuner'];   // built-in Shards of Vetro (0.5.0: launcher; 0.7.0: tuner): the TV refuses a bundle with their id
const FILE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;
const MAX_FILES = 20, MAX_BYTES = 512 * 1024;

// What this list asks on top of what the TV checks (see CONTRIBUTING.md). Mechanical only: a person still reads the code.
const SEMVER = /^\d+\.\d+\.\d+$/;
const BANNED = [[/\beval\s*\(/, 'eval()'], [/\bnew\s+Function\b/, 'new Function']];

function text(folder, rel) { return fs.readFileSync(path.join(folder, rel), 'utf8'); }

// The manifest key "intercepts": the apps whose launcher tile the Shard takes over. The same rules as the TV (Vetro's plugin host).
function intercepts(list) {
    if (list == null) return [];
    if (!Array.isArray(list) || !list.length || list.length > 3) return ['intercepts must be a list of 1-3 apps'];
    const e = [], seen = {};
    list.forEach((a, i) => {
        if (!a || typeof a !== 'object' || Array.isArray(a)) { e.push('intercepts[' + i + '] must be an object with appId and label'); return; }
        if (typeof a.appId !== 'string' || !/^[A-Za-z0-9_.-]{1,120}$/.test(a.appId) || /^\.+$/.test(a.appId)) e.push('intercepts[' + i + '].appId must be a Tizen app id (letters, digits, . _ -)');
        if (typeof a.label !== 'string' || !a.label.trim() || a.label.length > 24 || /[\u0000-\u001f\u007f<>]/.test(a.label)) e.push('intercepts[' + i + '].label must be 1-24 characters of plain text');
        if (typeof a.appId === 'string' && seen[a.appId]) e.push('intercepts lists ' + a.appId + ' twice');
        seen[a.appId] = true;
    });
    return e;
}

// The manifest key "controlCenter": one card in the launcher's Control center (Vetro 0.7.0). The same rules as the TV (plugin-host.js: checkControlCenter).
function controlCenter(cc) {
    if (cc == null) return [];
    if (typeof cc !== 'object' || Array.isArray(cc)) return ['controlCenter must be an object with a label'];
    if (typeof cc.label !== 'string' || !cc.label.trim() || cc.label.length > 24 || /[\u0000-\u001f\u007f<>]/.test(cc.label)) return ['controlCenter.label must be 1-24 characters of plain text'];
    return [];
}

function validate(id, m, files) {
    const e = [];
    if (!ID.test(id) || RESERVED.indexOf(id) >= 0) e.push('the folder name is not a valid id (2-32 chars, a-z 0-9 -, starts with a letter; not ' + RESERVED.join(', ') + ')');
    if (BUNDLED.includes(id)) e.push(id + ' is bundled with Vetro and cannot be replaced');
    if (m.id !== id) e.push('manifest id "' + m.id + '" must equal the folder name');
    if (m.apiVersion !== 1) e.push('apiVersion must be 1');
    const str = (k, min, max, required) => {
        if (m[k] == null) { if (required) e.push(k + ' is required'); return; }
        if (typeof m[k] !== 'string' || m[k].length < min || m[k].length > max) e.push(k + ' must be a string of ' + min + '-' + max + ' characters');
    };
    str('name', 1, 40, true); str('version', 1, 24, true); str('description', 1, 160, true); str('author', 1, 60, true);
    if (typeof m.version === 'string' && !SEMVER.test(m.version)) e.push('version must look like 1.2.3');
    if (m.author === 'your-github-login') e.push('author is still the template placeholder: use your GitHub login');
    if (m.description && /^One line that says/.test(m.description)) e.push('description is still the template placeholder');
    const perms = m.permissions == null ? [] : m.permissions;
    if (!Array.isArray(perms)) e.push('permissions must be a list');
    else perms.forEach(p => { if (PERMISSIONS.indexOf(p) < 0) e.push('unknown permission "' + p + '" (the TV knows: ' + PERMISSIONS.join(', ') + ')'); });
    if (m.ui != null && (typeof m.ui.label !== 'string' || !m.ui.label || m.ui.label.length > 24)) e.push('ui.label must be 1-24 characters');
    if (m.main != null && (typeof m.main !== 'string' || !FILE.test(m.main))) e.push('main must be a file name inside the Shard folder');
    intercepts(m.intercepts).forEach(msg => e.push(msg));
    controlCenter(m.controlCenter).forEach(msg => e.push(msg));
    const names = Object.keys(files);
    if (names.length > MAX_FILES) e.push('a bundle holds at most ' + MAX_FILES + ' files (this one has ' + names.length + ')');
    const total = names.reduce((n, f) => n + Buffer.byteLength(files[f]), 0);
    if (total > MAX_BYTES) e.push('files add up to ' + total + ' bytes; the TV accepts at most ' + MAX_BYTES);
    names.forEach(f => { if (!FILE.test(f)) e.push('file name not allowed on the TV: ' + f); });
    if (typeof files[m.main || 'index.js'] !== 'string') e.push('entry file ' + (m.main || 'index.js') + ' is missing');
    if (m.ui && typeof files[m.main || 'index.js'] === 'string' && !/['"]ui['"]/.test(files[m.main || 'index.js'])) e.push('manifest.ui is set but the entry file never mentions the "ui" route');
    if (m.intercepts != null && typeof files[m.main || 'index.js'] === 'string' && !/\blaunch\s*:\s*function|\blaunch\s*\(/.test(files[m.main || 'index.js'])) e.push('manifest.intercepts is set but the entry file has no launch(appId) method');
    if (m.controlCenter != null && typeof files[m.main || 'index.js'] === 'string') {
        const entry = files[m.main || 'index.js'];
        if (!/\bcard\s*:\s*function|\bcard\s*\(|\bcard\s*:\s*\w+\s*[,}]/.test(entry)) e.push('manifest.controlCenter is set but the entry file has no card() method');
        if (!/\bcardSelect\s*:\s*function|\bcardSelect\s*\(|\bcardSelect\s*:\s*\w+\s*[,}]/.test(entry)) e.push('manifest.controlCenter is set but the entry file has no cardSelect(rowId) method');
    }

    if (typeof files['README.md'] !== 'string') e.push('README.md is missing (start from template/README.md)');
    else if (perms.indexOf('exec') >= 0 && !/^#{1,6}\s+Commands\b/mi.test(files['README.md'])) e.push('asks for exec, so README.md needs a "Commands it runs" section listing every command and why');
    names.filter(f => /\.(c|m)?js$/.test(f)).forEach(f => {
        BANNED.forEach(b => { if (b[0].test(files[f])) e.push(f + ' uses ' + b[1] + ', which this list does not accept'); });
        try { acorn.parse(files[f], {ecmaVersion: 5, allowReturnOutsideFunction: true}); }
        catch (error) { e.push(f + ' is not ES5 compatible: ' + error.message); }
    });
    return e;
}

function pack(folder, id) {
    if (fs.lstatSync(folder).isSymbolicLink()) throw Error('Symlink Shard folders are not allowed');
    const manifest = JSON.parse(text(folder, 'manifest.json'));
    const files = {}, errors = [];
    (function walk(dir, prefix) {
        for (const n of fs.readdirSync(dir).sort()) {
            if (n.charAt(0) === '.' || n === 'node_modules' || n === 'config.json') continue;
            const full = path.join(dir, n), rel = prefix + n;
            if (fs.lstatSync(full).isSymbolicLink()) { errors.push(rel + ' is a symlink'); continue; }
            if (fs.statSync(full).isDirectory()) { walk(full, rel + '/'); continue; }
            if (rel === 'manifest.json') continue;
            const buf = fs.readFileSync(full);
            if (buf.includes(0)) errors.push(rel + ' is a binary file; a bundle holds text only');
            else files[rel] = buf.toString('utf8');
        }
    })(folder, '');
    errors.push(...validate(id, manifest, files));
    // Registry-only fields (author, description) stay in the manifest: the TV ignores what it does not know.
    return { manifest, errors, text: JSON.stringify({ format: 'vetro-plugin', version: 1, manifest, files }) + '\n' };
}

module.exports={pack}
