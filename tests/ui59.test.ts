// YOUS-PRO Studio 5.9: slim tracks, user-controlled timeline height,
// clear track flag buttons. Behaviour that needs a DOM is verified in
// Electron (docs/screenshots/5.9/); these tests pin the contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSequence, makeTrack } from '../src/core/model.js';
import { EN57 } from '../src/renderer/ui57-en.js';
import { translate57 } from '../src/renderer/ui57-translate.js';

const root = join(__dirname, '..', '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const main = read('src/renderer/main.ts');
const css = read('src/renderer/styles.css');
const workspace = read('src/renderer/workspace.ts');
const layer59 = css.slice(css.indexOf('5.9 LAYER'));

test('5.9 new tracks default to slim heights (48 visual / 42 audio)', () => {
  assert.equal(makeTrack('video', 'V').height, 48);
  assert.equal(makeTrack('caption', 'C').height, 48);
  assert.equal(makeTrack('adjustment', 'Adj').height, 48);
  assert.equal(makeTrack('audio', 'A').height, 42);
  // Default sequence: 4 visual + 2 audio, was 4*64 + 2*56 = 368.
  const seq = makeSequence();
  assert.equal(seq.tracks.reduce((n, t) => n + t.height, 0), 4 * 48 + 2 * 42);
});

test('5.9 S/M/L sizes scale to the slim defaults, M is the default', () => {
  assert.match(main, /s: \{ visual: 36, audio: 32 \}/);
  assert.match(main, /m: \{ visual: 48, audio: 42 \}/);
  assert.match(main, /l: \{ visual: 84, audio: 72 \}/);
  assert.match(main, /t\.kind === 'audio' \? size\.audio : size\.visual/);
});

test('5.9 timeline panel cap protects the preview instead of clipping drags', () => {
  assert.ok(layer59.includes('#timeline-panel { max-height: calc(100vh - 260px); }'));
  // Short windows and the docked-drawer layout get the same bound.
  assert.match(layer59, /@media \(max-height: 820px\) \{\s+#timeline-panel \{ max-height: calc\(100vh - 260px\); \}/);
  assert.match(layer59, /body:has\(> \.drawer:not\(\[hidden\]\)\) > #timeline-panel \{\s+max-height: calc\(100vh - 260px\); \}/);
  // Narrow drawer layout: stricter, but no longer the old 20vh.
  assert.ok(layer59.includes('max-height: calc(55vh - 140px)'));
  assert.ok(!/max-height: (34vh|40vh|20vh)/.test(layer59));
  // Simple mode: splitter visible, no forced tall panel, no height cap.
  assert.ok(layer59.includes('body.simple56 .splitter-h { display: block; }'));
  assert.ok(layer59.includes('body.simple56 #timeline-panel { min-height: 0; }'));
  assert.match(main, /timelineHeight: prefs\.layout\.sizes\.timelineHeight/);
});

test('5.9 splitter is fully keyboard usable with a spoken value', () => {
  for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']) {
    assert.ok(workspace.includes(`'${key}'`), key);
  }
  assert.ok(workspace.includes("setAttribute('aria-valuetext'"));
  assert.ok(workspace.includes("setAttribute('aria-valuenow'"));
  assert.equal(translate57('412 بكسل', EN57), '412 px');
});

test('5.9 track flags: right buttons per kind, pressed state, undoable', () => {
  // Lock on every track; mute only where audio can exist; hide only
  // where something is drawn — an already-set flag keeps its button.
  assert.ok(main.includes("track.kind === 'audio' || track.kind === 'video' || track.muted"));
  assert.ok(main.includes("track.kind !== 'audio' || track.hidden"));
  assert.ok(main.includes("b.setAttribute('aria-pressed', String(on))"));
  assert.ok(main.includes('setTrackFlags(s, track.id, apply(track))'));
  for (const cls of ['flag-lock59', 'flag-mute59', 'flag-hide59']) {
    assert.ok(main.includes(cls), cls);
    assert.match(layer59, new RegExp(`\\.${cls}\\.on \\{ background:`));
  }
  // 26px targets on slim tracks; secondary controls in a popover, not gone.
  assert.match(layer59, /\.track-head \.track-flag59 \{\s+width: 26px; height: 26px;/);
  assert.ok(layer59.includes('.track-head.compact59.open59 .track-sub59'));
  assert.ok(main.includes('track-props59'));
  assert.ok(main.includes("setAttribute('aria-expanded'"));
});

test('5.9 flag tooltips translate to English, including the off states', () => {
  assert.equal(translate57('قفل «V1»', EN57), 'Lock “V1”');
  assert.equal(translate57('فتح قفل «V1»', EN57), 'Unlock “V1”');
  assert.equal(translate57('كتم «A1»', EN57), 'Mute “A1”');
  assert.equal(translate57('إلغاء كتم «A1»', EN57), 'Unmute “A1”');
  assert.equal(translate57('إخفاء «V2»', EN57), 'Hide “V2”');
  assert.equal(translate57('إظهار «V2»', EN57), 'Show “V2”');
  assert.equal(translate57('خصائص المسار «V1»', EN57), 'Track “V1” properties');
});
