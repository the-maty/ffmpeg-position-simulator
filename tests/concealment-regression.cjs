// Run with: node tests/concealment-regression.cjs (FFmpeg on PATH, no npm dependencies).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const elements = {};
const element = id => elements[id] ||= {
    value: '', style: { setProperty() {} }, addEventListener() {}, setAttribute() {}, appendChild() {},
    getBoundingClientRect() { return { width: 640, height: 480 }; }
};
for (const [id, value] of Object.entries({ videoWidth: 1920, videoHeight: 1080,
    videoName: 'input', videoExt: '.mp4', outputName: 'output', outputExt: '.mp4',
    bitrateMode: 'manual', targetBitrate: 1000000 })) element(id).value = String(value);
const context = { document: { getElementById: element, createElement: () => element('resizer') },
    ResizeObserver: class { observe() {} }, navigator: {}, setTimeout };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8'), context);
function graph(rect) {
    vm.runInContext(`Object.assign(selection, ${JSON.stringify(rect)}); generateCommand()`, context);
    assert.match(element('output').value, /-c:v hevc_videotoolbox/);
    return context.buildConcealmentFilter();
}
function render(input, w, h, filter, frames = 1) {
    const run = spawnSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pixel_format', 'yuv444p',
        '-video_size', `${w}x${h}`, '-framerate', '10', '-i', 'pipe:0', '-filter_complex', filter,
        '-map', '[vout]', '-frames:v', String(frames), '-pix_fmt', 'yuv444p', '-f', 'rawvideo', 'pipe:1'],
        { input, maxBuffer: 64 * 1024 * 1024 });
    assert.equal(run.status, 0, String(run.stderr));
    assert.equal(run.stdout.length, w * h * 3 * frames);
    return run.stdout;
}
function fixture(w, h, rect, value, gradient = false) {
    const clean = Buffer.alloc(w * h * 3);
    for (let plane = 0; plane < 3; plane++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        clean[plane * w * h + y * w + x] = gradient
            ? Math.round((plane ? 90 : 50) + x * 40 / w + y * 30 / h) : (plane ? 128 : 96);
    }
    const dirty = Buffer.from(clean);
    for (let plane = 0; plane < 3; plane++) {
        for (let y = Math.floor(rect.y * h); y < Math.ceil((rect.y + rect.h) * h); y++) {
            for (let x = Math.floor(rect.x * w); x < Math.ceil((rect.x + rect.w) * w); x++) {
                dirty[plane * w * h + y * w + x] = (x + y) % 2 ? value : 255 - value;
            }
        }
    }
    return { clean, dirty };
}
function mae(a, b) { return a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length; }
const w = 160, h = 120;
const center = { x: .35, y: .35, w: .25, h: .25 };
const cases = [center,
    { x: 0, y: .3, w: .25, h: .25 }, { x: .75, y: .3, w: .25, h: .25 },
    { x: .3, y: 0, w: .25, h: .25 }, { x: .3, y: .75, w: .25, h: .25 },
    { x: 0, y: 0, w: .3, h: .3 }, { x: .7, y: .7, w: .3, h: .3 },
    { x: 0, y: .3, w: 1, h: .25 }, { x: .3, y: 0, w: .25, h: 1 },
    { x: 0, y: 0, w: 1, h: 1 },
    { x: .381, y: .427, w: .013, h: .017 },
    { x: .001, y: .001, w: .2, h: .2 }
];
// Deterministic subpixel placements exercise clipping and the opaque-core guard.
let seed = 42;
const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 2**32);
for (let i = 0; i < 24; i++) {
    const width = .01 + random() * .8, height = .01 + random() * .8;
    cases.push({ x: random() * (1 - width), y: random() * (1 - height), w: width, h: height });
}
for (const rect of cases) {
    const filter = graph(rect);
    const a = fixture(w, h, rect, 20);
    const b = fixture(w, h, rect, 200);
    const out = render(a.dirty, w, h, filter);
    assert.deepEqual(out, render(b.dirty, w, h, filter), `Object content leaked: ${JSON.stringify(rect)}`);
    if (rect.w < 1 || rect.h < 1) {
        const clean = render(a.clean, w, h, '[0:v]format=yuv420p[vout]');
        assert(mae(out, clean) < .1, `Flat background mismatch: ${mae(out, clean)} ${JSON.stringify(rect)} range ${Math.min(...out)}-${Math.max(...out)}`);
    }
}
// All chroma samples must disappear too, including a 2x2 source and full-frame fallback.
for (const [tw, th] of [[2, 2], [4, 4], [28, 28], [162, 122]]) {
    const rect = { x: 0, y: 0, w: 1, h: 1 };
    const out = render(fixture(tw, th, rect, 20).dirty, tw, th, graph(rect));
    assert.deepEqual(out, render(fixture(tw, th, rect, 200).dirty, tw, th, graph(rect)));
}
// Controlled comparison: equal scene, same object, known clean reference.
const { clean, dirty } = fixture(w, h, center, 20, true);
const reference = render(clean, w, h, '[0:v]format=yuv420p[vout]');
const reconstructed = render(dirty, w, h, graph(center));
const blurred = render(dirty, w, h,
    '[0:v]split[base][repair];[repair]crop=40:30:56:42,gblur=sigma=20:steps=2[p];[base][p]overlay=56:42,format=yuv420p[vout]');
const delogo = render(dirty, w, h, '[0:v]delogo=x=52:y=38:w=48:h=40,format=yuv420p[vout]');
const delogoGaussian = render(dirty, w, h,
    '[0:v]split[base][repair];[repair]delogo=x=52:y=38:w=48:h=40,crop=48:40:52:38,gblur=sigma=0.6[p];[base][p]overlay=52:38,format=yuv420p[vout]');
const scores = { reconstruction: mae(reconstructed, reference), gaussian: mae(blurred, reference),
    delogo: mae(delogo, reference), delogoGaussian: mae(delogoGaussian, reference) };
assert(scores.reconstruction < 1, JSON.stringify(scores));
assert(scores.reconstruction < scores.gaussian / 5, JSON.stringify(scores));
// No unrelated pixels are changed beyond the padded patch (allow chroma resampling at its edge).
for (let plane = 0; plane < 3; plane++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x < 40 || x > 110 || y < 25 || y > 85) {
        const i = plane * w * h + y * w + x;
        assert.equal(reconstructed[i], reference[i], `Outside patch: ${x},${y},${plane}`);
    }
}
// Alternating object colors on a static scene cannot create output flicker.
const frames = 6;
const sequence = Buffer.concat(Array.from({ length: frames }, (_, i) => fixture(w, h, center, i % 2 ? 200 : 20).dirty));
const clip = render(sequence, w, h, graph(center), frames);
for (let i = 1; i < frames; i++) assert.deepEqual(clip.subarray(i*w*h*3, (i+1)*w*h*3), clip.subarray(0, w*h*3));

// A cached feather mask must neither truncate the clip nor reset nonzero/VFR PTS.
function timestamps(filter) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-copyts', '-f', 'rawvideo', '-pixel_format', 'yuv444p',
        '-video_size', `${w}x${h}`, '-framerate', '10', '-i', 'pipe:0', '-filter_complex', filter,
        '-map', '[vout]', '-fps_mode', 'passthrough', '-f', 'framecrc', '-'], { input: sequence, encoding: 'buffer' });
    assert.equal(r.status, 0, String(r.stderr));
    return String(r.stdout).split('\n').filter(line => /^0,/.test(line)).map(line => line.split(',').slice(0, 4).join(','));
}
const timeFilter = "settb=1/1000,setpts='17000+N*100+mod(N,2)*30'";
assert.deepEqual(timestamps(graph(center).replace('[0:v:0]split', `[0:v:0]${timeFilter},split`)),
    timestamps(`[0:v:0]${timeFilter},format=yuv420p[vout]`));

console.log('Concealment regression: object independence, clean boundaries, frame edges, tiny/actual dimensions and temporal consistency passed.');
console.log('Synthetic gradient mean absolute YUV error (0–255):', scores);
