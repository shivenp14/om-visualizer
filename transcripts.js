// Each format reads a file and returns cues with video-relative start/end
// times in seconds, plain text, and an optional speaker label.
const transcriptFormats = [
  { extension: '.xlsx', read: readTranscriptWorkbook },
  { extension: '.json', read: readRecorderTranscript }
];

async function readTranscript(file) {
  const format = transcriptFormats.find(({ extension }) => file.name.toLowerCase().endsWith(extension));
  if (!format) {
    const extensions = transcriptFormats.map(({ extension }) => extension).join(', ');
    throw Error(`Choose a supported transcript file (${extensions}).`);
  }

  const cues = (await format.read(file)).filter(isValidTranscriptCue);
  if (!cues.length) throw Error('No captions with valid start and end times were found.');
  return cues.sort((a, b) => a.start - b.start);
}

function isValidTranscriptCue({ start, end, text }) {
  return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && text.trim() !== '';
}

async function readRecorderTranscript(file) {
  let document;
  try {
    document = JSON.parse(await file.text());
  } catch {
    throw Error('Could not read the transcript JSON.');
  }
  if (document?.schemaVersion !== 1 || !Array.isArray(document.segments)) {
    throw Error('Choose a version 1 recorder transcript with timed segments.');
  }

  const segments = [];
  for (const segment of document.segments) {
    if (!segment || typeof segment.text !== 'string' || !Number.isFinite(segment.durationSeconds)) continue;
    const start = segment.startSeconds;
    const end = start + segment.durationSeconds;
    if (isValidTranscriptCue({ start, end, text: segment.text })) segments.push({ start, end, text: segment.text });
  }
  segments.sort((a, b) => a.start - b.start);
  return groupRecorderSegments(segments);
}

function groupRecorderSegments(segments) {
  const maxCharacters = 72;
  const maxSeconds = 5;
  const pauseSeconds = 0.75;
  const minSeconds = 0.9;
  const cues = [];
  let phrase;
  for (const segment of segments) {
    if (phrase) {
      // Apple preserves the leading spaces that join each segment to the previous one.
      const text = (phrase.text + segment.text).trim();
      const end = Math.max(phrase.end, segment.end);
      const finishedSentence = /[.!?…]["”')\]]*$/.test(phrase.text);
      if (!finishedSentence && segment.start - phrase.end <= pauseSeconds &&
          end - phrase.start <= maxSeconds && text.length <= maxCharacters) {
        phrase.text = text;
        phrase.end = end;
        continue;
      }
      // Give short replies time to read while keeping distinct captions from overlapping.
      if (segment.start > phrase.start) {
        phrase.end = Math.min(segment.start, Math.max(phrase.end, phrase.start + minSeconds));
        cues.push(phrase);
      } else {
        phrase.text = text;
        phrase.end = end;
        continue;
      }
    }
    phrase = { ...segment, text: segment.text.trim() };
  }
  if (phrase) {
    phrase.end = Math.max(phrase.end, phrase.start + minSeconds);
    cues.push(phrase);
  }
  return cues;
}

async function readTranscriptWorkbook(file) {
  if (!window.JSZip) throw Error('Excel transcript support could not load. Reconnect and reload the page.');
  const { files } = await window.JSZip.loadAsync(file);
  const parser = new DOMParser();
  const readXml = async path => {
    const entry = files[path];
    if (!entry || entry.dir) throw Error('This file is missing part of its Excel workbook.');
    const xml = parser.parseFromString(await entry.async('text'), 'application/xml');
    if (elements(xml, 'parsererror').length) throw Error('This Excel workbook could not be read.');
    return xml;
  };

  const workbook = await readXml('xl/workbook.xml');
  const relationships = await readXml('xl/_rels/workbook.xml.rels');
  const links = elements(relationships, 'Relationship').filter(link => link.getAttribute('TargetMode') !== 'External');
  const pathOf = link => new URL(link.getAttribute('Target'), 'https://workbook.invalid/xl/workbook.xml').pathname.slice(1);
  const sharedLink = links.find(link => link.getAttribute('Type').endsWith('/sharedStrings'));
  const strings = sharedLink ? elements(await readXml(pathOf(sharedLink)), 'si').map(spreadsheetText) : [];

  let foundTranscriptHeaders = false;
  for (const sheet of elements(workbook, 'sheet')) {
    const relationshipId = [...sheet.attributes].find(attribute => attribute.localName === 'id')?.value;
    const link = links.find(link => link.getAttribute('Id') === relationshipId && link.getAttribute('Type').endsWith('/worksheet'));
    if (!link) continue;

    const xml = await readXml(pathOf(link));
    const rows = elements(xml, 'row').map(row => new Map(elements(row, 'c').map(cell => {
      const column = cell.getAttribute('r').replace(/\d+$/, '');
      const value = elements(cell, 'v')[0]?.textContent ?? '';
      const type = cell.getAttribute('t');
      if (type === 'inlineStr') return [column, spreadsheetText(cell)];
      return [column, type === 's' ? strings[Number(value)] ?? '' : value];
    })));
    const cues = cuesFromWorksheet(rows);
    if (!cues) continue;
    foundTranscriptHeaders = true;
    if (cues.some(isValidTranscriptCue)) return cues;
  }
  if (foundTranscriptHeaders) return [];
  throw Error('The workbook needs start_time, end_time, and text columns.');
}

function elements(node, name) {
  return [...node.getElementsByTagNameNS('*', name)];
}

function spreadsheetText(node) {
  return elements(node, 't').filter(text => text.parentNode.localName !== 'rPh').map(text => text.textContent).join('');
}

function cuesFromWorksheet(rows) {
  const columns = new Map();
  const headerIndex = rows.findIndex(row => {
    columns.clear();
    for (const [column, value] of row) columns.set(value.trim().toLowerCase(), column);
    return ['start_time', 'end_time', 'text'].every(name => columns.has(name));
  });
  if (headerIndex < 0) return null;

  return rows.slice(headerIndex + 1).map(row => {
    const get = name => row.get(columns.get(name))?.trim() ?? '';
    const seconds = name => get(name) === '' ? NaN : Number(get(name));
    return {
      start: seconds('start_time'),
      end: seconds('end_time'),
      text: get('text'),
      speaker: get('speaker')
    };
  });
}

function captionText({ text, speaker }) {
  const label = speaker && speaker.toLowerCase() !== 'unknown' ? `${speaker}: ${text}` : text;
  // VTTCue interprets WebVTT markup. Display transcript text literally.
  return label.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
