// Run with: node tests/filename-crypto-regression.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const elements = {};
function element(id) {
    return elements[id] ||= {
        value: '', checked: false, style: { setProperty() {} }, listeners: {},
        addEventListener(event, callback) { (this.listeners[event] ||= []).push(callback); },
        setAttribute() {}, appendChild() {},
        getBoundingClientRect() { return { width: 640, height: 480 }; }
    };
}
for (const [id, value] of Object.entries({ videoWidth: 1920, videoHeight: 1080,
    videoName: 'Seriál S01E02 1080p.WEB.TREZZOR', videoExt: '.mkv',
    outputName: "Žluťoučký 'kůň' $(touch NEVER)", outputExt: '.mkv',
    targetBitrate: '1000000', blurRadius: 2, bitrateMode: 'manual',
    filenamePassword: "tajné 'heslo' $(touch NEVER)" })) element(id).value = String(value);
const context = { document: { getElementById: element, createElement: () => element('resizer') },
    ResizeObserver: class { observe() {} }, navigator: {}, setTimeout,
    crypto: webcrypto, TextEncoder, TextDecoder, btoa, atob };
vm.createContext(context);
for (const file of ['filename-crypto.js', 'script.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
}
async function click(id) { await element(id).listeners.click[0](); }
(async () => {
    const name = `${element('outputName').value}.mkv`;
    const password = element('filenamePassword').value;
    assert(element('output').value.startsWith('ffmpeg '));
    element('encryptFilename').checked = true;
    context.generateCommand();
    assert(!element('output').value.startsWith('ffmpeg '), 'Block plaintext command while encryption is pending');
    await click('encryptNameBtn');
    const command = element('output').value;
    assert(command.startsWith('ffmpeg '));
    assert(!command.includes(password));
    assert(!command.includes(name));
    const encrypted = element('encryptionStatus').textContent.replace('Výsledný název: ', '');
    assert(encrypted.endsWith('~S01E02_1080p.WEB.mkv'));
    assert.equal(await context.decryptOutputFilename(encrypted, password), name);
    await assert.rejects(context.decryptOutputFilename(encrypted, 'wrong'));
    await assert.rejects(context.decryptOutputFilename(encrypted.replace('1080p', '720p'), password));
    await assert.rejects(context.decryptOutputFilename(encrypted.replace(/^CRYPT1-./, 'CRYPT1-X'), password));
    await assert.rejects(context.decryptOutputFilename('CRYPT-old-none.mkv', password));
    await assert.rejects(context.encryptOutputFilename('x'.repeat(200) + '.mkv', password, 'input.mkv'), /255/);
    await assert.rejects(context.encryptOutputFilename('../file.mkv', password, 'input.mkv'), /cesty/);
    await assert.rejects(context.encryptOutputFilename('file.mkv', '', 'input.mkv'), /heslo/);
    const second = await context.encryptOutputFilename(name, password, element('videoName').value + '.mkv');
    assert.notEqual(second, encrypted, 'Random salt and IV');
    element('encryptedFilename').value = encrypted;
    await click('decryptNameBtn');
    assert.equal(element('decryptionStatus').textContent, name);
    // Execute both generated command branches with a stand-in encoder. This
    // verifies shell quoting and the exact encrypted output argument.
    for (const mode of ['manual', 'auto']) {
        element('bitrateMode').value = mode;
        context.generateCommand();
        const shell = 'ffprobe() { printf "1000000\\n"; }; ffmpeg() { for arg do last=$arg; done; printf "%s" "$last"; };\n' + element('output').value;
        const result = spawnSync('/bin/sh', ['-c', shell], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, encrypted);
    }
    element('outputName').value = 'changed';
    context.generateCommand();
    assert(!element('output').value.startsWith('bps=$('), 'Invalidate encryption after a filename edit');
    element('encryptFilename').checked = false;
    context.generateCommand();
    assert(element('output').value.includes("'changed.mkv'"));
    console.log('Filename encryption: round-trip, wrong password, tampering, randomization, length, UI invalidation and shell output passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
