const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function app() {
  const elements = new Map();
  const element = () => ({ hidden: true, files: [], classList: { toggle() {} }, setAttribute() {}, replaceChildren() {}, append() {}, querySelectorAll() { return []; }, pause() {}, load() {}, removeAttribute() {} });
  const context = vm.createContext({ document: { querySelector(s) { if (!elements.has(s)) elements.set(s, element()); return elements.get(s); }, createElement: element }, window: {}, URL: { createObjectURL() { return 'blob:test'; }, revokeObjectURL() {} }, requestAnimationFrame() {}, cancelAnimationFrame() {}, setTimeout, console });
  context.VTTCue = class {
    constructor(startTime, endTime, text) { Object.assign(this, { startTime, endTime, text }); }
  };
  const track = { cues: [], addCue(cue) { this.cues.push(cue); }, removeCue(cue) { this.cues.splice(this.cues.indexOf(cue), 1); } };
  context.document.querySelector('#video').addTextTrack = () => track;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'transcripts.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), context);
  return context;
}
const motion = 'timestampUnixMilliseconds,syncedUnixMilliseconds,userAccelerationX\n999,1250,1\n';
const media = 'mediaType,timestampUnixMilliseconds,syncedUnixMilliseconds,wasWritten\nvideo,800,1000,true\n';
const record = JSON.stringify({ mediaMappings: { phoneMOV: { originMs: 1000 } } });
const transcript = JSON.stringify({ schemaVersion: 1, segments: [
  { startSeconds: 4, durationSeconds: .2, text: ' Hello' },
  { startSeconds: 4.2, durationSeconds: .3, text: ' there.' },
  { startSeconds: 6, durationSeconds: .5, text: ' Next line.' }
] });
function files() { return new Map([['watch-data/motion.csv', motion], ['phone-data/motion.csv', motion.replace('1250', '1500')], ['phone-data/media-timestamps.csv', media], ['sync-record.json', record]]); }

test('reads separate device CSVs with synced timestamps and preserves paths', () => {
  const context = app(); context.files = files();
  const data = vm.runInContext('buildData(files)', context);
  assert.equal(data.watch[0].series[0].points[0].time, 1250);
  assert.equal(data.phone[0].series[0].points[0].time, 1500);
  assert.equal(vm.runInContext("fileKey('aligned/watch-data/motion.csv')", context), 'watch-data/motion.csv');
  assert.equal(context.files.has('merged_motion.csv'), false);
});

test('slow watch sensors also prefer synced time', () => {
  const context = app(); context.files = files();
  context.files.set('watch-data/heading.csv', 'timestampUnixMilliseconds,syncedUnixMilliseconds,magnetic_heading_deg\n999,1750,20\n');
  context.files.set('watch-data/altimeter.csv', 'timestampUnixMilliseconds,syncedUnixMilliseconds,pressure_kpa\n999,1800,100\n');
  context.files.set('watch-data/pedometer.csv', 'timestampUnixMilliseconds,syncedUnixMilliseconds,step_count\n999,1900,2\n');
  const data = vm.runInContext('buildData(files)', context);
  for (const [title, time] of [['Heading', 1750], ['Air pressure', 1800], ['Step count', 1900]]) assert.equal(data.watch.find(c => c.title === title).series[0].points[0].time, time);
});

test('video clock uses synchronization record, with synced CSV fallback', () => {
  const context = app(); context.media = media; context.record = record;
  assert.equal(vm.runInContext('getVideoStart(parseCsv(media), record)', context), 1000);
  assert.equal(vm.runInContext('getVideoStart(parseCsv(media))', context), 1000);
  context.record = '{}';
  assert.throws(() => vm.runInContext('getVideoStart(parseCsv(media), record)', context), /Invalid synchronized/);
});

test('legacy merged tables still load on original timestamps', () => {
  const context = app();
  context.files = new Map([['merged_motion.csv', 'watch_timestampUnixMilliseconds,watch_userAccelerationX,phone_timestampUnixMilliseconds,phone_userAccelerationX\n1200,1,1300,2\n']]);
  const data = vm.runInContext('buildData(files)', context);
  assert.equal(data.watch[0].series[0].points[0].time, 1200);
  assert.equal(data.phone[0].series[0].points[0].time, 1300);
});

test('folder loader finds the phone transcript and never reads watch audio', async () => {
  const context = app();
  context.inputFiles = [...files()].map(([name, text]) => ({ name: name.split('/').pop(), webkitRelativePath: `aligned/${name}`, text: async () => text }));
  context.inputFiles.push({ name: 'video.mov', webkitRelativePath: 'aligned/phone-data/video.mov' });
  context.inputFiles.push({ name: 'transcript.json', webkitRelativePath: 'aligned/watch-data/transcript.json', text() { throw Error('Must ignore unrelated transcript'); } });
  context.inputFiles.push({ name: 'transcript.json', webkitRelativePath: 'aligned/phone-data/transcript.json', text: async () => transcript });
  context.inputFiles.push({ name: 'audio_0001.wav', webkitRelativePath: 'aligned/watch-data/audio_0001.wav', text() { throw Error('Must ignore watch audio'); } });
  await vm.runInContext('loadFolder(inputFiles)', context);
  assert.equal(vm.runInContext('videoStart', context), 1000);
  assert.equal(vm.runInContext('data.watch[0].series[0].points[0].time', context), 1250);
  assert.equal(vm.runInContext('captionTrack.cues[0].text', context), 'Hello there.');
  assert.equal(vm.runInContext('captionTrack.cues[0].startTime', context), 4);
});

test('ZIP loader uses the recording root transcript and ignores WAV entries', async () => {
  const context = app();
  const entries = [...files()].map(([name, text]) => ({ name: `aligned/${name}`, async: async () => text }));
  entries.push({ name: 'aligned/phone-data/video.mov', async: async () => ({}) });
  entries.push({ name: 'aligned/transcript.json', async: async () => transcript });
  entries.push({ name: 'aligned/watch-data/audio_0001.wav', async() { throw Error('Must ignore watch audio'); } });
  const zip = { files: Object.fromEntries(entries.map(e => [e.name, e])) };
  context.JSZip = context.window.JSZip = { loadAsync: async () => zip };
  await vm.runInContext("loadZip({ name: 'aligned.zip' })", context);
  assert.equal(vm.runInContext('videoStart', context), 1000);
  assert.equal(vm.runInContext('data.phone[0].series[0].points[0].time', context), 1500);
  assert.equal(vm.runInContext('captionTrack.mode', context), 'showing');
  assert.equal(vm.runInContext('captionTrack.cues[1].startTime', context), 6);
  vm.runInContext('reset()', context);
  assert.equal(vm.runInContext('captionTrack.cues.length', context), 0);
});

test('recorder JSON skips invalid timing, sorts words and preserves pauses and sentences', async () => {
  const context = app();
  const { segments } = JSON.parse(transcript);
  context.input = {
    name: 'transcript.json',
    text: async () => JSON.stringify({ schemaVersion: 1, segments: [
      ...segments.reverse(),
      { startSeconds: 4.65, durationSeconds: .1, text: ' Yes.' },
      { startSeconds: -1, durationSeconds: .1, text: 'Ignored' },
      null
    ] })
  };
  const cues = await vm.runInContext('readTranscript(input)', context);
  assert.deepEqual(Array.from(cues, cue => cue.text), ['Hello there.', 'Yes.', 'Next line.']);
  assert.equal(cues[0].end, 4.65);
  assert.equal(cues[2].start, 6);
  context.input.text = async () => '{"schemaVersion":2,"segments":[]}';
  await assert.rejects(vm.runInContext('readTranscript(input)', context), /version 1/);
});

test('current orientation never displays a future sample', () => {
  const context = app();
  context.devicePixelRatio = 1;
  context.canvas = { getBoundingClientRect() { return { width: 400, height: 200 }; }, getContext() { return { scale() {} }; } };
  context.chart = { type: 'orientation', series: [{ points: [{ time: 900, value: 1 }, { time: 1100, value: 2 }] }] };
  vm.runInContext('drawOrientation = (ctx, box, visible) => { globalThis.shown = visible[0]; }; drawChart(canvas, chart, 1000)', context);
  assert.equal(context.shown.length, 1);
  assert.equal(context.shown[0].time, 900);
});

test('motion scale stays stable across windows and includes recording spikes', () => {
  const context = app();
  context.files = new Map([['watch-data/motion.csv', 'timestampUnixMilliseconds,userAccelerationX\n0,0.01\n5000,4.5\n10000,0.02\n']]);
  const chart = vm.runInContext('buildData(files).watch[0]', context);
  assert.ok(chart.valueRange[0] <= -2);
  assert.ok(chart.valueRange[1] > 4.5);
  context.chart = chart;
  context.devicePixelRatio = 1;
  context.video = { currentTime: 0 };
  const labels = [];
  context.canvas = {
    getBoundingClientRect() { return { width: 400, height: 200 }; },
    getContext() {
      return {
        scale() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
        fillText(label) { labels.push(label); }
      };
    }
  };
  vm.runInContext('plot = (ctx, points) => { globalThis.shown = points; }', context);
  let firstTicks;
  for (const cursor of [0, 5000, 10000]) {
    labels.length = 0;
    context.cursor = cursor;
    vm.runInContext('drawChart(canvas, chart, cursor)', context);
    assert.deepEqual(Array.from(context.shown, point => point.time), [cursor]);
    const ticks = labels.slice(0, 4);
    assert.equal(ticks.length, 4);
    firstTicks ??= ticks;
    assert.deepEqual(ticks, firstTicks);
  }
});
