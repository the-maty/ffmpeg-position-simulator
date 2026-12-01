// Run with: node tests/metadata-regression.cjs (requires ffmpeg and ffprobe).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const elements = {};
function element(id) {
    return elements[id] ||= {
        value: '', style: { setProperty() {} }, listeners: {}, options: [{ value: '.mkv' }],
        addEventListener(event, callback) { (this.listeners[event] ||= []).push(callback); },
        setAttribute() {}, appendChild() {}, load() {},
        getBoundingClientRect() { return { width: 640, height: 480 }; }
    };
}
for (const [id, value] of Object.entries({ videoWidth: 64, videoHeight: 64,
    videoExt: '.mkv', outputName: 'output', outputExt: '.mkv',
    targetBitrate: '1000000', blurRadius: 2, bitrateMode: 'manual' })) element(id).value = String(value);
const context = { document: { getElementById: element, createElement: () => element('resizer') },
    ResizeObserver: class { observe() {} }, navigator: {}, setTimeout,
    URL: { createObjectURL() { return 'blob:local-video'; }, revokeObjectURL() {} } };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8'), context);

assert.equal(context.normalizedOutputName('Muz\u030ci v letu S01E01 Poklad CZ 2026'),
    'muzi_v_letu_s01e01_poklad_cz_2026_blurred');
assert.equal(context.normalizedOutputName('  Žluťoučký... KŮŇ -- 2026!  '), 'zlutoucky_kun_2026_blurred');
assert.equal(context.normalizedOutputName('...'), 'video_blurred');

function run(program, args) {
    const result = spawnSync(program, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, `${program}: ${result.stderr || result.error}`);
    return result.stdout;
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-regression-'));
try {
    const chapters = path.join(temp, 'chapters.txt');
    fs.writeFileSync(chapters, ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=200\ntitle=Opening chapter\n' +
        '[CHAPTER]\nTIMEBASE=1/1000\nSTART=200\nEND=400\ntitle=Closing chapter\n');
    const attachment = path.join(temp, 'original-source.txt');
    fs.writeFileSync(attachment, 'PRIVATE_ORIGIN attached file');
    const subtitles = path.join(temp, 'subtitles.srt');
    fs.writeFileSync(subtitles, '1\n00:00:00,050 --> 00:00:00,350\nSubtitle content stays.\n');
    const input = path.join(temp, 'PRIVATE_ORIGIN.mkv');
    run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=10:duration=0.4',
        '-f', 'lavfi', '-i', 'sine=duration=0.4', '-f', 'ffmetadata', '-i', chapters,
        '-f', 'srt', '-i', subtitles, '-f', 'srt', '-i', subtitles,
        '-map', '0:v', '-map', '1:a', '-map', '3:s', '-map', '4:s', '-map_chapters', '2',
        '-c:v', 'mpeg4', '-c:a', 'aac', '-c:s', 'copy',
        '-metadata', 'title=PRIVATE_ORIGIN title', '-metadata', 'artist=PRIVATE_ORIGIN author',
        '-metadata', 'comment=PRIVATE_ORIGIN comment', '-metadata', 'creation_time=2020-01-02T03:04:05Z',
        '-metadata:s:v', 'title=PRIVATE_ORIGIN video', '-metadata:s:v', 'BPS=1000000',
        '-metadata:s:a', 'title=PRIVATE_ORIGIN audio', '-metadata:s:a', 'language=eng',
        '-metadata:s:s', 'title=PRIVATE_ORIGIN subtitles',
        '-attach', attachment, '-metadata:s:t', 'mimetype=text/plain', input]);
    const expectedSubtitles = run('ffmpeg', ['-v', 'error', '-i', input, '-map', '0:s:0', '-f', 'srt', '-']);

    element('videoFile').listeners.change[0]({ target: { files: [{ name: path.basename(input) }] } });
    assert.equal(element('outputName').value, 'private_origin_blurred', 'Output name must normalize the selected filename and append _blurred');
    element('videoName').value = input;

    for (const mode of ['manual', 'auto']) {
        for (const ext of ['.mkv', '.mp4']) {
            const output = path.join(temp, `${mode}${ext}`);
            element('bitrateMode').value = mode;
            element('outputName').value = output;
            element('outputExt').value = ext;
            vm.runInContext('generateCommand()', context);
            // Exercise the generated command with a software encoder so the test
            // also runs on machines without Apple hardware encoding support.
            const command = element('output').value.replace('hevc_videotoolbox', 'mpeg4')
                .replace('ffmpeg -i', 'ffmpeg -v error -nostdin -i');
            run('/bin/sh', ['-c', command]);
            const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-show_format', '-show_streams',
                '-show_chapters', '-of', 'json', output]));
            assert.deepEqual(probe.chapters.map(chapter => chapter.tags.title),
                ['Opening chapter', 'Closing chapter'], 'Keep chapter titles');
            assert.deepEqual(probe.chapters.map(chapter => [Number(chapter.start_time), Number(chapter.end_time)]),
                [[0, 0.2], [0.2, 0.4]], 'Keep chapter times');
            assert(!JSON.stringify(probe).includes('PRIVATE_ORIGIN'), 'Remove identifying metadata and attachments');
            assert(!JSON.stringify(probe).includes('2020-01-02'), 'Remove original creation date');
            assert(!probe.streams.some(stream => stream.codec_type === 'attachment'));
            const audio = probe.streams.find(stream => stream.codec_type === 'audio');
            assert(audio, 'Keep audio');
            assert(!audio.tags?.language || audio.tags.language === 'und', 'Remove original audio language tag');
            const subtitleStreams = probe.streams.filter(stream => stream.codec_type === 'subtitle');
            assert.equal(subtitleStreams.length, 2, 'Keep all subtitle tracks');
            for (let i = 0; i < subtitleStreams.length; i++) {
                assert.equal(subtitleStreams[i].codec_name, ext === '.mkv' ? 'subrip' : 'mov_text');
                const actual = run('ffmpeg', ['-v', 'error', '-i', output, '-map', `0:s:${i}`, '-f', 'srt', '-']);
                assert.equal(actual, expectedSubtitles, 'Keep subtitle text and timing');
            }
        }
    }
    console.log('Metadata regression: MKV/MP4 in both bitrate modes strip source tags and keep chapters and all subtitles.');
} finally {
    fs.rmSync(temp, { recursive: true, force: true });
}
