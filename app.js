const $ = s => document.querySelector(s);
const inputs = { zip: $('#zip-input'), folder: $('#folder-input') };
const video = $('#video');
const transcriptInput = $('#transcript-input');
const transcriptButton = $('#transcript-button');
const transcriptStatus = $('#transcript-status');
const chartList = $('#chart-list');
const palette = ['#13795b', '#d2783f', '#4866a8', '#9a5cad', '#b84b51', '#288c9c'];
let data = { watch: [], phone: [] };
let videoStart = 0;
let device = 'watch';
let objectUrl;
let frameId;
let captionTrack;
let transcriptRequest = 0;
let recordingRequest = 0;

inputs.zip.onchange = () => inputs.zip.files[0] && loadZip(inputs.zip.files[0]);
inputs.folder.onchange = () => inputs.folder.files.length && loadFolder([...inputs.folder.files]);
$('#open-another').onclick = reset;
$('#watch-tab').onclick = () => selectDevice('watch');
$('#phone-tab').onclick = () => selectDevice('phone');
transcriptInput.accept = transcriptFormats.map(({ extension }) => extension).join(',');
transcriptButton.onclick = () => transcriptInput.click();
transcriptInput.onchange = () => {
  const file = transcriptInput.files[0];
  transcriptInput.value = '';
  if (file) loadTranscript(file);
};
video.onplay = animate;
video.onpause = drawAll;
video.onseeked = drawAll;
window.onresize = drawAll;

async function loadTranscript(file) {
  const request = ++transcriptRequest;
  setTranscriptStatus('Reading transcript…');
  try {
    const cues = (await readTranscript(file)).map(cue => new VTTCue(cue.start, cue.end, captionText(cue)));
    if (request !== transcriptRequest) return;

    captionTrack ??= video.addTextTrack('captions', 'Transcript');
    captionTrack.mode = 'hidden';
    removeCaptionCues();
    for (const cue of cues) captionTrack.addCue(cue);
    captionTrack.mode = 'showing';
    transcriptButton.textContent = 'Replace transcript';
    setTranscriptStatus('');
  } catch (error) {
    if (request === transcriptRequest) setTranscriptStatus(error.message || 'Could not read the transcript.', true);
  }
}

function removeCaptionCues() {
  for (const cue of Array.from(captionTrack.cues)) captionTrack.removeCue(cue);
}

function resetTranscript() {
  transcriptRequest++;
  if (captionTrack) {
    captionTrack.mode = 'hidden';
    removeCaptionCues();
    captionTrack.mode = 'disabled';
  }
  transcriptInput.value = '';
  transcriptButton.textContent = 'Add transcript';
  setTranscriptStatus('');
}

function setTranscriptStatus(message, error = false) {
  transcriptStatus.textContent = message;
  transcriptStatus.hidden = !message;
  transcriptStatus.classList.toggle('error', error);
}

async function loadZip(file) {
  const request = ++recordingRequest;
  setStatus('Opening ZIP…');
  try {
    if (!window.JSZip) throw Error('ZIP support could not load. Choose a folder instead.');
    const zip = await JSZip.loadAsync(file);
    const entries = Object.values(zip.files).filter(x => !x.dir);
    const videoEntry = entries.find(x => isPhoneVideo(x.name));
    if (!videoEntry) throw Error('Missing phone-data/video.mov or phone_video.mov.');
    const csvEntries = entries.filter(x => /\.csv$/i.test(x.name) || baseName(x.name) === 'sync-record.json');
    const texts = await Promise.all(csvEntries.map(x => x.async('text')));
    const files = new Map(csvEntries.map((x, i) => [fileKey(x.name), texts[i]]));
    const transcriptEntry = matchingTranscript(entries, videoEntry.name, entry => entry.name);
    const transcript = transcriptEntry && { name: 'transcript.json', text: () => transcriptEntry.async('text') };
    await openSession(file.name.replace(/\.zip$/i, ''), await videoEntry.async('blob'), files, transcript, request);
  } catch (error) {
    if (request === recordingRequest) setStatus(error.message, true);
  }
}

async function loadFolder(files) {
  const request = ++recordingRequest;
  setStatus('Opening folder…');
  try {
    const path = file => file.webkitRelativePath || file.name;
    const videoFile = files.find(file => isPhoneVideo(path(file)));
    if (!videoFile) throw Error('Missing phone-data/video.mov or phone_video.mov.');
    const csvFiles = files.filter(x => /\.csv$/i.test(x.name) || x.name === 'sync-record.json');
    const texts = await Promise.all(csvFiles.map(x => x.text()));
    const map = new Map(csvFiles.map((x, i) => [fileKey(path(x)), texts[i]]));
    const transcript = matchingTranscript(files, path(videoFile), path);
    await openSession(files[0].webkitRelativePath.split('/')[0] || 'Recording', videoFile, map, transcript, request);
  } catch (error) {
    if (request === recordingRequest) setStatus(error.message, true);
  }
}

function matchingTranscript(entries, videoPath, path) {
  const normalize = name => name.replace(/\\/g, '/').toLowerCase();
  const directory = normalize(videoPath).split('/').slice(0, -1);
  const besideVideo = [...directory, 'transcript.json'].join('/');
  const sessionRoot = directory.at(-1) === 'phone-data'
    ? [...directory.slice(0, -1), 'transcript.json'].join('/')
    : besideVideo;
  return entries.find(entry => normalize(path(entry)) === besideVideo)
    ?? entries.find(entry => normalize(path(entry)) === sessionRoot);
}

async function openSession(name, blob, files, transcript, request = ++recordingRequest) {
  if (request !== recordingRequest) return;
  const mediaText = files.get('phone-data/media-timestamps.csv') || files.get('phone_media_timestamps.csv');
  const hasMotion = files.has('watch-data/motion.csv') || files.has('phone-data/motion.csv') || files.has('merged_motion.csv');
  if (!hasMotion || !mediaText) throw Error('Missing required motion or media timestamps file.');
  setStatus('Reading all sensor data…');
  await new Promise(r => setTimeout(r));
  if (request !== recordingRequest) return;
  videoStart = getVideoStart(parseCsv(mediaText), files.get('sync-record.json'));
  data = buildData(files);
  resetTranscript();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = URL.createObjectURL(blob);
  video.src = objectUrl;
  $('#session-name').textContent = name;
  $('#upload-screen').hidden = true;
  $('#viewer').hidden = false;
  selectDevice('watch');
  if (transcript) await loadTranscript(transcript);
}

// Retain device paths: both devices have motion.csv and location.csv.
function fileKey(path) {
  const normalized = path.replace(/\\/g, '/').toLowerCase();
  const match = normalized.match(/(?:^|\/)((?:phone|watch)-data\/.*)$/);
  return match ? match[1] : baseName(normalized);
}

function isPhoneVideo(path) {
  return /(?:^|\/)phone_video\.(mov|mp4|m4v)$/i.test(path)
    || /(?:^|\/)phone-data\/video\.(mov|mp4|m4v)$/i.test(path);
}

function deviceTable(files, device, filename) {
  const direct = files.get(`${device}-data/${filename}`);
  if (direct) return { table: parseCsv(direct), prefix: '' };
  // Support older merged exports without transforming separate-device files.
  const legacy = files.get(`merged_${filename}`);
  return legacy ? { table: parseCsv(legacy), prefix: `${device}_` } : null;
}

function buildData(files) {
  const out = { watch: [], phone: [] };
  const motionGroups = [
    ['Acceleration', 'g', 'userAcceleration', ['X', 'Y', 'Z']],
    ['Rotation rate', 'rad/s', 'rotationRate', ['X', 'Y', 'Z']],
    ['Gravity', 'g', 'gravity', ['X', 'Y', 'Z']],
    ['Raw orientation', 'quaternion', 'rawQuaternion', ['X', 'Y', 'Z', 'W'], 'orientation']
  ];
  for (const d of ['watch', 'phone']) {
    const motion = deviceTable(files, d, 'motion.csv');
    if (motion) {
      const { table, prefix: p } = motion;
      const time = `${p}timestampUnixMilliseconds`;
      const add = (title, unit, columns, labels, type) =>
        addChart(out[d], table, title, unit, time, columns.map(c => `${p}${c}`), labels, type);
      for (const [title, unit, field, axes, type] of motionGroups)
        add(title, unit, axes.map(axis => `${field}${axis}`), axes, type);
      if (d === 'watch') {
        add('Neutral orientation', 'quaternion', ['X', 'Y', 'Z', 'W'].map(x => `neutralRelativeQuaternion${x}`), ['X', 'Y', 'Z', 'W'], 'orientation');
      } else {
        add('Orientation', 'quaternion', ['X', 'Y', 'Z', 'W'].map(x => `quaternion${x}`), ['X', 'Y', 'Z', 'W'], 'orientation');
        add('Euler angles', 'radians', ['rollRadians', 'pitchRadians', 'yawRadians'], ['Roll', 'Pitch', 'Yaw']);
        add('Magnetic field', 'µT', ['magneticFieldX', 'magneticFieldY', 'magneticFieldZ'], ['X', 'Y', 'Z']);
        add('Magnetic accuracy', 'level', ['magneticFieldAccuracy'], ['Accuracy']);
        add('Forward calibration', 'status', ['isForwardCalibrated'], ['Calibrated'], 'status');
      }
    }
    const location = deviceTable(files, d, 'location.csv');
    if (location) {
      const { table, prefix: p } = location;
      const time = `${p}timestampUnixMilliseconds`;
      const add = (title, unit, columns, labels, type, windowMs) =>
        addChart(out[d], table, title, unit, time, columns.map(c => `${p}${c}`), labels, type, windowMs);
      add('Location trail', 'meters', ['latitude', 'longitude'], ['Latitude', 'Longitude'], 'trajectory', 30000);
      add('Altitude', 'm', ['altitudeMeters'], ['Altitude']);
      add('Location accuracy', 'm', ['horizontalAccuracyMeters', 'verticalAccuracyMeters'], ['Horizontal', 'Vertical'], 'metrics', 30000);
      add('Speed', 'm/s', ['speedMetersPerSecond', 'speedAccuracyMetersPerSecond'], ['Speed', 'Accuracy'], 'speed', 30000);
      add('Course', 'degrees', ['courseDegrees'], ['Course'], 'compass', 30000);
    }
  }
  const watchFile = name => files.get(`watch-data/${name}`) || files.get(name);
  addFileCharts(out.watch, watchFile('heading.csv'), [['Heading', 'degrees', ['magnetic_heading_deg', 'true_heading_deg'], ['Magnetic', 'True'], 'compass', 30000], ['Heading accuracy', 'degrees', ['heading_accuracy_deg'], ['Accuracy'], 'metrics', 30000]]);
  addFileCharts(out.watch, watchFile('altimeter.csv'), [['Relative altitude', 'm', ['relative_altitude_m'], ['Altitude'], 'timeseries', 30000], ['Air pressure', 'kPa', ['pressure_kpa'], ['Pressure'], 'timeseries', 30000]]);
  addFileCharts(out.watch, watchFile('pedometer.csv'), [['Step count', 'steps', ['step_count'], ['Steps'], 'value', 30000], ['Cadence', 'steps/s', ['current_cadence_steps_s'], ['Cadence'], 'timeseries', 15000]]);
  return out;
}

function addFileCharts(target, text, definitions) {
  if (!text) return;
  const table = parseCsv(text);
  for (const [title, unit, columns, labels, type, windowMs] of definitions) addChart(target, table, title, unit, 'timestampUnixMilliseconds', columns, labels, type, windowMs);
}

function addChart(target, table, title, unit, timeName, columns, labels, type = 'timeseries', windowMs = 5000) {
  const syncedName = timeName.replace('timestampUnixMilliseconds', 'syncedUnixMilliseconds');
  const timeIndex = table.headers.indexOf(table.headers.includes(syncedName) ? syncedName : timeName);
  const indices = columns.map(x => table.headers.indexOf(x));
  if (timeIndex < 0 || indices.every(x => x < 0)) return;
  const series = labels.map(name => ({ name, points: [] }));
  const stride = Math.max(1, Math.ceil(table.rows.length / 7000));
  for (let n = 0; n < table.rows.length; n += stride) {
    const row = table.rows[n];
    if (!valid(row[timeIndex])) continue;
    const time = Number(row[timeIndex]);
    indices.forEach((index, i) => {
      if (index < 0 || !numericOrBoolean(row[index])) return;
      const value = row[index] === 'true' ? 1 : row[index] === 'false' ? 0 : Number(row[index]);
      if (/(speed|course)/i.test(columns[i]) && value < 0) return;
      if (Number.isFinite(value)) series[i].points.push({ time, value });
    });
  }
  const populated = series.filter(x => x.points.length);
  populated.forEach(s => s.points.sort((a, b) => a.time - b.time));
  if (populated.length) {
    const chart = { title, unit, series: populated, type, windowMs };
    chart.valueRange = getValueRange(chart);
    target.push(chart);
  }
}

// Use the full recording for a stable vertical scale as the time window moves.
// Minimum ranges for motion sensors keep ordinary sensor noise in context.
function getValueRange(chart) {
  const defaults = {
    'Acceleration': [-2, 2],
    'Rotation rate': [-5, 5],
    'Gravity': [-1, 1],
    'Euler angles': [-Math.PI, Math.PI],
    'Magnetic field': [-100, 100],
    'Magnetic accuracy': [-1, 3]
  };
  let values = chart.series.flatMap(series => series.points.map(point => point.value));
  if (chart.type === 'speed' && chart.series.length > 1) {
    const accuracy = new Map(chart.series[1].points.map(point => [point.time, point.value]));
    values = chart.series[0].points.flatMap(point => accuracy.has(point.time)
      ? [point.value - accuracy.get(point.time), point.value + accuracy.get(point.time)] : [point.value]);
  }
  const bounds = defaults[chart.title];
  let min = bounds ? bounds[0] : Infinity;
  let max = bounds ? bounds[1] : -Infinity;
  // Avoid spreading large recordings into a function call.
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  if (!Number.isFinite(min)) return [0, 1];
  if (min === max) { min -= .5; max += .5; }
  const margin = (max - min) * .08;
  return [min - margin, max + margin];
}

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  return { headers: splitLine(lines[0]), rows: lines.slice(1).map(splitLine) };
}

function splitLine(line) {
  const result = [];
  let value = '', quoted = false;
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { result.push(value); value = ''; }
    else value += char;
  }
  result.push(value);
  return result;
}

function getVideoStart(table, recordText) {
  if (recordText) {
    const record = JSON.parse(recordText);
    const origin = record.mediaMappings?.phoneMOV?.originMs;
    if (typeof origin !== 'number' || !Number.isFinite(origin)) throw Error('Invalid synchronized video mapping.');
    return origin;
  }
  const type = table.headers.indexOf('mediaType');
  const time = table.headers.indexOf(table.headers.includes('syncedUnixMilliseconds') ? 'syncedUnixMilliseconds' : 'timestampUnixMilliseconds');
  const written = table.headers.indexOf('wasWritten');
  const row = table.rows.find(x => x[type] === 'video' && valid(x[time]) && (written < 0 || x[written] === 'true'));
  if (!row) throw Error('No video timestamp was found.');
  return Number(row[time]);
}

function selectDevice(next) {
  device = next;
  for (const d of ['watch', 'phone']) {
    $(`#${d}-tab`).classList.toggle('active', d === next);
    $(`#${d}-tab`).setAttribute('aria-selected', String(d === next));
  }
  $('#source-label').textContent = `${next === 'watch' ? 'Watch' : 'Phone'} data`;
  renderCharts();
}

function renderCharts() {
  chartList.replaceChildren();
  data[device].forEach((chart, index) => {
    const section = document.createElement('section');
    section.className = 'chart-block';
    const key = ['trajectory', 'orientation', 'status', 'value', 'metrics'].includes(chart.type)
      ? `<span>Older</span><span><i style="background:${device === 'watch' ? '#13795b' : '#d2783f'}"></i>Current position</span>`
      : chart.type === 'compass'
        ? chart.series.map((s, i) => `<span><i style="background:${palette[i % palette.length]}"></i>${s.name}</span>`).join('')
      : chart.series.map((s, i) => `<span><i style="background:${palette[i % palette.length]}"></i>${s.name}</span>`).join('');
    const displayKey = ['status', 'value', 'orientation', 'metrics'].includes(chart.type) ? '' : key;
    section.innerHTML = `<div class="chart-heading"><h2>${chart.title}</h2><span>${chart.unit}</span></div><div class="series-key">${displayKey}</div><canvas data-index="${index}"></canvas>`;
    chartList.append(section);
  });
  requestAnimationFrame(drawAll);
}

function animate() {
  cancelAnimationFrame(frameId);
  const tick = () => { drawAll(); if (!video.paused && !video.ended) frameId = requestAnimationFrame(tick); };
  tick();
}

function drawAll() {
  if ($('#viewer').hidden) return;
  const cursor = videoStart + video.currentTime * 1000;
  chartList.querySelectorAll('canvas').forEach(canvas => drawChart(canvas, data[device][Number(canvas.dataset.index)], cursor));
}

function drawChart(canvas, chart, cursor) {
  const box = canvas.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const ratio = devicePixelRatio || 1;
  canvas.width = Math.round(box.width * ratio); canvas.height = Math.round(box.height * ratio);
  const ctx = canvas.getContext('2d'); ctx.scale(ratio, ratio);
  const pad = { left: 42, right: 8, top: 5, bottom: 22 };
  const windowMs = chart.windowMs || 5000;
  const minT = cursor - windowMs / 2, maxT = cursor + windowMs / 2;
  const visible = chart.series.map(s => s.points.filter(p => p.time >= minT && p.time <= maxT));
  const current = visible.map(points => points.filter(p => p.time <= cursor));
  if (chart.type === 'trajectory') {
    drawTrajectory(ctx, box, pad, current, cursor, windowMs);
    return;
  }
  if (chart.type === 'compass') {
    drawCompass(ctx, box, current);
    return;
  }
  if (chart.type === 'orientation') {
    drawOrientation(ctx, box, current);
    return;
  }
  if (chart.type === 'status' || chart.type === 'value' || chart.type === 'metrics') {
    drawCurrentValue(ctx, box, current, chart);
    return;
  }
  const [minV, maxV] = chart.valueRange || getValueRange(chart);
  const width = box.width - pad.left - pad.right, height = box.height - pad.top - pad.bottom;
  const x = t => pad.left + (t - minT) / windowMs * width;
  const y = v => pad.top + height - (v - minV) / (maxV - minV) * height;
  ctx.clearRect(0, 0, box.width, box.height);
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  for (let i = 0; i <= 3; i++) {
    const yy = pad.top + height * i / 3;
    ctx.strokeStyle = '#e8ece9'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pad.left, yy); ctx.lineTo(box.width - pad.right, yy); ctx.stroke();
    ctx.fillStyle = '#64706a'; ctx.textAlign = 'left'; ctx.fillText(format(maxV - (maxV - minV) * i / 3), 2, yy + 3);
  }
  if (chart.type === 'speed') drawSpeedBand(ctx, visible, x, y);
  else visible.forEach((points, i) => plot(ctx, points, palette[i % palette.length], x, y));
  ctx.strokeStyle = '#17211d'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x(cursor), pad.top); ctx.lineTo(x(cursor), pad.top + height); ctx.stroke();
  const halfSeconds = windowMs / 2000;
  ctx.fillStyle = '#64706a'; ctx.textAlign = 'left'; ctx.fillText(`${(video.currentTime - halfSeconds).toFixed(1)}s`, pad.left, box.height - 5);
  ctx.textAlign = 'right'; ctx.fillText(`${(video.currentTime + halfSeconds).toFixed(1)}s`, box.width - pad.right, box.height - 5);
}

function drawTrajectory(ctx, box, pad, visible, cursor, windowMs) {
  const latitude = visible[0] || [];
  const longitude = visible[1] || [];
  const longitudeByTime = new Map(longitude.map(point => [point.time, point.value]));
  const pairs = latitude
    .filter(point => longitudeByTime.has(point.time))
    .map(point => ({ time: point.time, latitude: point.value, longitude: longitudeByTime.get(point.time) }));
  ctx.clearRect(0, 0, box.width, box.height);
  if (!pairs.length) {
    ctx.fillStyle = '#64706a'; ctx.font = '11px ui-sans-serif, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('No location samples in this window', box.width / 2, box.height / 2);
    return;
  }
  const origin = pairs[0];
  const latitudeScale = 111320;
  const longitudeScale = 111320 * Math.cos(origin.latitude * Math.PI / 180);
  const points = pairs.map(point => ({
    time: point.time,
    x: (point.longitude - origin.longitude) * longitudeScale,
    y: (point.latitude - origin.latitude) * latitudeScale
  }));
  let minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x));
  let minY = Math.min(...points.map(p => p.y)), maxY = Math.max(...points.map(p => p.y));
  if (minX === maxX) { minX -= 1; maxX += 1; }
  if (minY === maxY) { minY -= 1; maxY += 1; }
  const xMargin = (maxX - minX) * .15, yMargin = (maxY - minY) * .15;
  minX -= xMargin; maxX += xMargin; minY -= yMargin; maxY += yMargin;
  const width = box.width - pad.left - pad.right, height = box.height - pad.top - pad.bottom;
  const sx = value => pad.left + (value - minX) / (maxX - minX) * width;
  const sy = value => pad.top + height - (value - minY) / (maxY - minY) * height;
  ctx.strokeStyle = '#e8ece9'; ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) {
    const xx = pad.left + width * i / 3, yy = pad.top + height * i / 3;
    ctx.beginPath(); ctx.moveTo(xx, pad.top); ctx.lineTo(xx, pad.top + height); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(pad.left, yy); ctx.lineTo(pad.left + width, yy); ctx.stroke();
  }
  const trail = device === 'watch' ? '19, 121, 91' : '210, 120, 63';
  for (let i = 1; i < points.length; i++) {
    const age = Math.max(0, Math.min(1, (points[i].time - (cursor - windowMs / 2)) / windowMs));
    ctx.strokeStyle = `rgba(${trail}, ${0.18 + age * 0.82})`;
    ctx.lineWidth = 2 + age;
    ctx.beginPath(); ctx.moveTo(sx(points[i - 1].x), sy(points[i - 1].y)); ctx.lineTo(sx(points[i].x), sy(points[i].y)); ctx.stroke();
  }
  const current = points[points.length - 1];
  ctx.fillStyle = device === 'watch' ? '#13795b' : '#d2783f'; ctx.beginPath(); ctx.arc(sx(current.x), sy(current.y), 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#64706a'; ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left'; ctx.fillText(`${format(minX)} m W/E`, pad.left, box.height - 5);
  ctx.textAlign = 'right'; ctx.fillText(`${format(maxX)} m W/E`, box.width - pad.right, box.height - 5);
  ctx.save(); ctx.translate(10, box.height / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText('S / N', 0, 0); ctx.restore();
}

function drawCompass(ctx, box, visible) {
  ctx.clearRect(0, 0, box.width, box.height);
  const cx = box.width / 2, cy = box.height / 2 - 3;
  const radius = Math.min(box.width, box.height) * .31;
  ctx.strokeStyle = '#dfe5e1'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#64706a'; ctx.font = '600 10px ui-sans-serif, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]].forEach(([label, dx, dy]) => ctx.fillText(label, cx + dx * (radius + 12), cy + dy * (radius + 12)));
  visible.forEach((points, index) => {
    if (!points.length) return;
    const degrees = ((points[points.length - 1].value % 360) + 360) % 360;
    const angle = degrees * Math.PI / 180 - Math.PI / 2;
    ctx.strokeStyle = palette[index % palette.length]; ctx.lineWidth = index ? 2 : 3;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(angle) * radius * .78, cy + Math.sin(angle) * radius * .78); ctx.stroke();
    ctx.fillStyle = palette[index % palette.length]; ctx.font = '700 12px ui-monospace, monospace';
    ctx.fillText(`${Math.round(degrees)}°`, cx, cy + 15 + index * 16);
  });
  ctx.fillStyle = '#17211d'; ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
}

function drawOrientation(ctx, box, visible) {
  ctx.clearRect(0, 0, box.width, box.height);
  if (visible.length < 4 || visible.some(points => !points.length)) return drawEmpty(ctx, box, 'No orientation sample');
  const [x, y, z, w] = visible.map(points => points[points.length - 1].value);
  const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
  const pitch = Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x))));
  const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  const cx = box.width / 2, cy = box.height / 2 - 5, radius = Math.min(box.width, box.height) * .32;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, cy + pitch / (Math.PI / 2) * radius * .65); ctx.rotate(-roll);
  ctx.fillStyle = '#dceaf0'; ctx.fillRect(-radius * 2, -radius * 2, radius * 4, radius * 2);
  ctx.fillStyle = '#d9c7a4'; ctx.fillRect(-radius * 2, 0, radius * 4, radius * 2);
  ctx.strokeStyle = '#17211d'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-radius * 2, 0); ctx.lineTo(radius * 2, 0); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#17211d'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - 18, cy); ctx.lineTo(cx - 5, cy); ctx.lineTo(cx, cy + 5); ctx.lineTo(cx + 5, cy); ctx.lineTo(cx + 18, cy); ctx.stroke();
  ctx.fillStyle = '#64706a'; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'center';
  ctx.fillText(`roll ${Math.round(roll * 180 / Math.PI)}°  pitch ${Math.round(pitch * 180 / Math.PI)}°  yaw ${Math.round(yaw * 180 / Math.PI)}°`, cx, box.height - 7);
}

function drawCurrentValue(ctx, box, visible, chart) {
  ctx.clearRect(0, 0, box.width, box.height);
  const points = visible[0] || [];
  if (!points.length) return drawEmpty(ctx, box, 'No sample in this window');
  if (chart.type === 'metrics') {
    const available = visible.map((series, index) => ({ name: chart.series[index].name, value: series.length ? series[series.length - 1].value : null })).filter(item => item.value != null);
    const gap = box.width / (available.length + 1);
    available.forEach((item, index) => {
      const x = gap * (index + 1);
      ctx.fillStyle = '#17211d'; ctx.font = '750 30px ui-sans-serif, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(format(item.value), x, box.height / 2 - 12);
      ctx.fillStyle = '#64706a'; ctx.font = '11px ui-sans-serif, sans-serif';
      ctx.fillText(`${item.name} · ${chart.unit}`, x, box.height / 2 + 18);
    });
    return;
  }
  const value = points[points.length - 1].value;
  const isStatus = chart.type === 'status';
  const label = isStatus ? (value ? 'Calibrated' : 'Not calibrated') : `${Math.round(value)}`;
  ctx.fillStyle = isStatus ? (value ? '#13795b' : '#b84b51') : '#17211d';
  ctx.font = `${isStatus ? 650 : 750} ${isStatus ? 24 : 46}px ui-sans-serif, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, box.width / 2, box.height / 2 - 5);
  if (!isStatus) {
    ctx.fillStyle = '#64706a'; ctx.font = '12px ui-sans-serif, sans-serif';
    ctx.fillText(chart.unit, box.width / 2, box.height / 2 + 30);
  }
}

function drawSpeedBand(ctx, visible, x, y) {
  const speed = visible[0] || [];
  const accuracyByTime = new Map((visible[1] || []).map(point => [point.time, point.value]));
  const paired = speed.filter(point => accuracyByTime.has(point.time));
  if (paired.length) {
    ctx.fillStyle = 'rgba(19, 121, 91, 0.14)'; ctx.beginPath();
    paired.forEach((point, index) => {
      const yy = y(point.value + accuracyByTime.get(point.time));
      index ? ctx.lineTo(x(point.time), yy) : ctx.moveTo(x(point.time), yy);
    });
    [...paired].reverse().forEach(point => ctx.lineTo(x(point.time), y(point.value - accuracyByTime.get(point.time))));
    ctx.closePath(); ctx.fill();
  }
  plot(ctx, speed, palette[0], x, y);
}

function drawEmpty(ctx, box, message) {
  ctx.fillStyle = '#64706a'; ctx.font = '11px ui-sans-serif, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(message, box.width / 2, box.height / 2);
}

function plot(ctx, points, color, x, y) {
  if (!points.length) return;
  ctx.strokeStyle = color; ctx.lineWidth = 1.3; ctx.lineJoin = 'round'; ctx.beginPath();
  points.forEach((p, i) => i ? ctx.lineTo(x(p.time), y(p.value)) : ctx.moveTo(x(p.time), y(p.value)));
  ctx.stroke();
}

function format(value) {
  const a = Math.abs(value);
  return a >= 1000 || (a > 0 && a < .01) ? value.toExponential(1) : value.toFixed(a < 10 ? 2 : 1);
}

function reset() {
  recordingRequest++;
  resetTranscript();
  cancelAnimationFrame(frameId); video.pause(); video.removeAttribute('src'); video.load();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null; data = { watch: [], phone: [] }; chartList.replaceChildren();
  inputs.zip.value = ''; inputs.folder.value = ''; setStatus('');
  $('#viewer').hidden = true; $('#upload-screen').hidden = false;
}

function valid(value) { return value != null && value.trim() !== '' && Number.isFinite(Number(value)); }
function numericOrBoolean(value) { return valid(value) || value === 'true' || value === 'false'; }
function setStatus(message, error = false) { $('#status').textContent = message; $('#status').classList.toggle('error', error); }
function baseName(path) { return path.split('/').pop(); }
