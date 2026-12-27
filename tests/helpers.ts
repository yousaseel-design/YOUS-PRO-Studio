import {
  makeEditorState, makeProject, newId, type EditorState, type MediaAsset,
} from '../src/core/model.js';
import { addClip } from '../src/core/timeline.js';

export function makeAsset(over: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: newId(), name: 'clip.mp4', kind: 'video', state: 'online',
    size: 1024, mtimeMs: 1700000000000, contentHash: 'a'.repeat(64),
    probe: { durationSec: 60, width: 1920, height: 1080, fps: { num: 30, den: 1 } },
    ...over,
  };
}

export interface Fixture {
  state: EditorState;
  videoTrackId: string;
  videoTrack2Id: string;
  audioTrackId: string;
  adjustmentTrackId: string;
  captionTrackId: string;
  asset: MediaAsset;
  audioAsset: MediaAsset;
}

/** Project with one video asset (60s @30fps = 1800 source frames) and one audio asset. */
export function makeFixture(): Fixture {
  const project = makeProject('اختبار');
  const asset = makeAsset();
  const audioAsset = makeAsset({ name: 'voice.wav', kind: 'audio', probe: { durationSec: 60, channels: 2, sampleRate: 48000 } });
  project.mediaPool.push(asset, audioAsset);
  const state = makeEditorState(project);
  const seq = project.sequences[0]!;
  const byKind = (kind: string) => seq.tracks.filter((t) => t.kind === kind);
  return {
    state,
    videoTrackId: byKind('video')[1]!.id,
    videoTrack2Id: byKind('video')[0]!.id,
    audioTrackId: byKind('audio')[0]!.id,
    adjustmentTrackId: byKind('adjustment')[0]!.id,
    captionTrackId: byKind('caption')[0]!.id,
    asset, audioAsset,
  };
}

export function addMediaClip(
  fx: Fixture, state: EditorState, start: number, sourceIn: number, sourceOut: number,
  trackId = fx.videoTrackId, speed = 1,
): { state: EditorState; clipId: string } {
  return addClip(state, {
    trackId, kind: 'media', name: fx.asset.name, mediaId: fx.asset.id,
    startFrame: start, sourceIn, sourceOut, speed,
  });
}

export function clipOf(state: EditorState, clipId: string) {
  for (const seq of state.project.sequences) {
    for (const track of seq.tracks) {
      const clip = track.clips.find((c) => c.id === clipId);
      if (clip) return clip;
    }
  }
  throw new Error(`clip not found ${clipId}`);
}
