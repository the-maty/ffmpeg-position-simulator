// Run with: node tests/bitrate-regression.cjs (requires ffmpeg and ffprobe).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const elements = {};
function element(id) {
    return elements[id] ||= {
        value: '', style: { setProperty() {} },
        addEventListener() {}, setAttribute() {}, appendChild() {},
        getBoundingClientRect() { return { width: 640, height: 480 }; }
    };
}
for (const [id, value] of Object.entries({ videoWidth: 64, videoHeight: 64,
    videoExt: '.mkv', outputName: 'output', outputExt: '.mkv',
    targetBitrate: '', blurRadius: 2, bitrateMode: 'auto' })) element(id).value = String(value);
const context = { document: { getElementById: element, createElement: () => element('resizer') },
    ResizeObserver: class { observe() {} }, navigator: {}, setTimeout };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8'), context);

function run(program, args) {
    const result = spawnSync(program, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, `${program}: ${result.stderr || result.error}`);
    return result.stdout.trim();
}
function generatedCommand(file, mode = 'auto', bitrate = '') {
    element('videoName').value = file;
    element('videoExt').value = path.extname(file);
    element('bitrateMode').value = mode;
    element('targetBitrate').value = bitrate;
    vm.runInContext('generateCommand()', context);
    return element('output').value;
}
function execute(command) {
    // Execute the generated shell and real probes, intercept only the final encode
    // so the test does not depend on Apple hardware or create an output video.
    return spawnSync('/bin/sh', ['-c', `ffmpeg() { printf '%s\\n' "$@"; };\n${command}`],
        { encoding: 'utf8' });
}
function check(file, expected, scansPackets) {
    const result = execute(generatedCommand(file));
    assert.equal(result.status, 0, result.stderr);
    const args = result.stdout.trim().split('\n');
    assert.equal(args[args.indexOf('-b:v') + 1], String(expected));
    assert.equal(args[args.indexOf('-i') + 1], file, 'Shell quoting must preserve the filename');
    assert.equal(result.stderr.includes('Počítám ho z video paketů'), scansPackets);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bitrate-regression-'));
try {
    const mkv = path.join(temp, "video with 'quotes'.mkv");
    run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=10:duration=0.6',
        '-f', 'lavfi', '-i', 'sine=duration=1.2',
        '-f', 'lavfi', '-i', 'testsrc2=size=128x128:rate=10:duration=0.6',
        '-map', '0:v', '-map', '1:a', '-map', '2:v', '-c:v', 'mpeg4', '-c:a', 'pcm_s16le', mkv]);
    const metadata = JSON.parse(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=bit_rate:stream_tags=BPS,BPS-eng', '-of', 'json', mkv]));
    assert(!metadata.streams[0].bit_rate && !metadata.streams[0].tags?.BPS && !metadata.streams[0].tags?.['BPS-eng'],
        'Fixture must reproduce missing MKV bitrate metadata');
    const packets = JSON.parse(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'packet=pts_time,duration_time,size', '-of', 'json', mkv])).packets;
    const bytes = packets.reduce((total, packet) => total + Number(packet.size), 0);
    const start = Math.min(...packets.map(packet => Number(packet.pts_time)));
    const end = Math.max(...packets.map(packet => Number(packet.pts_time) + Number(packet.duration_time)));
    check(mkv, Math.floor(bytes * 8 / (end - start) * 0.8), true);

    for (const tag of ['BPS', 'BPS-eng']) {
        const tagged = path.join(temp, `${tag}.mkv`);
        run('ffmpeg', ['-v', 'error', '-i', mkv, '-map', '0', '-c', 'copy',
            '-metadata:s:v:0', `${tag}=1234567`, tagged]);
        check(tagged, Math.floor(1234567 * 0.8), false);
    }
    const mp4 = path.join(temp, 'stream-bitrate.mp4');
    run('ffmpeg', ['-v', 'error', '-i', mkv, '-map', '0:v:0', '-c', 'copy', mp4]);
    const streamRate = Number(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=bit_rate', '-of', 'default=nw=1:nk=1', mp4]));
    assert(streamRate > 0);
    check(mp4, Math.floor(streamRate * 0.8), false);

    const manual = execute(generatedCommand(mkv, 'manual', '2000000'));
    assert.equal(manual.status, 0, manual.stderr);
    assert.match(manual.stdout, /-b:v\n1600000\n/);
    assert.equal(manual.stderr, '');

    const audio = path.join(temp, 'audio.mka');
    run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=0.1', audio]);
    const failed = execute(generatedCommand(audio));
    assert.notEqual(failed.status, 0);
    assert.equal(failed.stdout, '', 'Do not encode when no video bitrate can be determined');
    assert.match(failed.stderr, /Datový tok videa se nepodařilo zjistit/);
    console.log('Bitrate regression: MKV packets, BPS tags, stream bitrate, manual mode and failure passed.');
} finally {
    fs.rmSync(temp, { recursive: true, force: true });
}
