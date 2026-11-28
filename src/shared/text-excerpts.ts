import type { EvidenceInput } from './decision-schema';

export type Excerpts = EvidenceInput['excerpts'];

export function textExcerpts(input: string, locator: string) {
  return (input.trim().match(/[\s\S]{1,2200}/g) ?? []).slice(0, 75).map((section, index) => ({
    locator: index ? locator + ' · part ' + (index + 1) : locator,
    text: section.trim(),
  })).filter(item => item.text);
}

export function transcriptExcerpts(text: string): Excerpts {
  const cues = text.replace(/\r/g, '').split(/\n{2,}/);
  return cues.flatMap(cue => {
    const lines = cue.split('\n');
    const time = lines.findIndex(line => line.includes('-->'));
    if (time < 0) return [];
    const body = lines.slice(time + 1).join(' ').trim();
    return body ? [{ locator: lines[time].split('-->')[0].trim(), text: body.slice(0, 1200) }] : [];
  }).slice(0, 75);
}

export function checkOfficeZip(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  // Inspect central-directory sizes before a package parser can inflate embedded content.
  for (let trailer = buffer.byteLength - 22; trailer >= Math.max(0, buffer.byteLength - 65557); trailer--) {
    if (view.getUint32(trailer, true) !== 0x06054b50 || trailer + 22 + view.getUint16(trailer + 20, true) !== buffer.byteLength) continue;
    const entryCount = view.getUint16(trailer + 10, true);
    let entry = view.getUint32(trailer + 16, true);
    let expanded = 0;
    if (entryCount > 1500) throw new Error('This Office file contains too many embedded items.');
    for (let index = 0; index < entryCount; index++) {
      if (entry + 46 > trailer || view.getUint32(entry, true) !== 0x02014b50) throw new Error('This Office file has an invalid archive.');
      expanded += view.getUint32(entry + 24, true);
      if (expanded > 40_000_000) throw new Error('This Office file expands beyond 40 MB.');
      entry += 46 + view.getUint16(entry + 28, true) + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true);
    }
    return;
  }
  throw new Error('This file is not a supported Office document.');
}
