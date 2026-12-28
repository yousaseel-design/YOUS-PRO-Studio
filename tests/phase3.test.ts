import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  clone, defaultTextStyle, makeEditorState, makeProject,
} from '../src/core/model.js';
import { validateProject } from '../src/core/validate.js';
import {
  addClip, addElementClip, addTrack, setClipTransition, splitClip, updateClipProps,
} from '../src/core/timeline.js';
import { evaluateScene } from '../src/core/scene.js';
import {
  applyEasing, evaluateAnimation, evaluateTransition, revealCount, wrapTextLines,
} from '../src/core/effects.js';
import { SHAPES_CATALOG, SHAPE_CATEGORIES, shapeById } from '../src/core/shapesCatalog.js';
import {
  BUILTIN_TEMPLATES, applyTemplate, templateFromClips, validateTemplateData,
} from '../src/core/templates.js';
import { addMediaClip, clipOf, makeFixture } from './helpers.js';

const ROOT = process.cwd(); // npm test runs from the v5 project root

test('shapes catalog: exactly the 137 supplied stickers in 9 categories, files decode as PNG', () => {
  assert.equal(SHAPES_CATALOG.length, 137);
  assert.equal(SHAPE_CATEGORIES.length, 9);
  const counts = new Map<string, number>();
  const ids = new Set<string>();
  for (const entry of SHAPES_CATALOG) {
    counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
    assert.ok(!ids.has(entry.id), `duplicate ${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.nameAr.length > 0);
    const file = join(ROOT, 'assets', entry.file);
    assert.ok(existsSync(file), `missing ${entry.file}`);
    const head = readFileSync(file).subarray(0, 32);
    assert.deepEqual([...head.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], entry.file);
    // IHDR width/height 1000x1000, bit depth 8, color type 6 (RGBA)
    assert.equal(head.readUInt32BE(16), 1000, entry.file);
    assert.equal(head.readUInt32BE(20), 1000, entry.file);
    assert.equal(head[24], 8, entry.file);
    assert.equal(head[25], 6, entry.file);
  }
  assert.deepEqual([...counts.values()].sort((a, b) => a - b), [6, 7, 7, 8, 12, 17, 19, 28, 33]);
  // Preview sheet is not a catalog element.
  assert.ok(!SHAPES_CATALOG.some((s) => s.file.includes('preview') || s.file.includes('معاينة')));
});

test('no old 4.4.5 shape assets inside v5', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (['node_modules', 'dist', 'dist-test', 'vendor', 'release'].includes(name)) return [];
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
  const files = walk(ROOT);
  const pngs = files.filter((f) => f.endsWith('.png'));
  const shapePngs = pngs.filter((f) => f.includes(join('assets', 'shapes')));
  assert.equal(shapePngs.length, 137);
  // The only other PNGs allowed are the programmatically generated app
  // icons under build/ (phase 6) — no old 4.4.5 shape assets anywhere.
  const otherPngs = pngs.filter((f) => !shapePngs.includes(f));
  assert.ok(otherPngs.every((f) => f.includes(join('build', 'icon'))
    || f.includes(join('docs', 'screenshots'))
    // 5.9: the developer avatar + app logo, copied at the user's
    // request for the About dialog — not shape assets.
    || f.endsWith(join('assets', 'developer-avatar.png'))
    || f.endsWith(join('assets', 'yous-pro-studio.png'))),
    `unexpected PNGs: ${otherPngs.join(', ')}`);
  const text = files
    .filter((f) => /\.(ts|js|html|css|json|md)$/.test(f) && !f.endsWith('phase3.test.ts'))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  assert.ok(!text.includes('word-shapes/') && !text.includes('shapes_vectors')
    && !text.includes('social/'), 'old shape asset references must not exist');
});

test('embedded Arabic fonts present with OFL licenses', () => {
  for (const family of ['cairo', 'tajawal', 'amiri']) {
    for (const weight of [400, 700]) {
      const file = join(ROOT, 'assets', 'fonts', `${family}-arabic-${weight}-normal.woff2`);
      assert.ok(existsSync(file) && statSync(file).size > 4000, file);
      const head = readFileSync(file).subarray(0, 4).toString('latin1');
      assert.equal(head, 'wOF2');
    }
    const license = readFileSync(join(ROOT, 'assets', 'fonts', `LICENSE-${family}.txt`), 'utf8');
    assert.ok(license.includes('SIL Open Font License'), family);
  }
});

test('schema v3: text/shape/background round-trip, v2 migrates, invalid rejected', () => {
  const fx = makeFixture();
  let state = fx.state;
  const text = addElementClip(state, {
    kind: 'text', name: 'عنوان', sourceIn: 0, sourceOut: 90,
    text: 'مرحباً بالعالم', textStyle: defaultTextStyle(),
  });
  state = text.state;
  const shape = addElementClip(state, {
    kind: 'shape', name: 'قلب', sourceIn: 0, sourceOut: 90,
    shape: { catalogId: '031_heart', width: 300, height: 300, flipX: true, flipY: false },
  });
  state = shape.state;
  const bg = addElementClip(state, {
    kind: 'background', name: 'خلفية', sourceIn: 0, sourceOut: 90,
    background: { type: 'gradient', color1: '#000000', color2: '#2563eb', angle: 135 },
  });
  state = bg.state;
  const round = validateProject(clone(state.project));
  assert.equal(round.schemaVersion, 8);
  assert.equal(clipOf({ ...state, project: round }, shape.clipId).shape?.catalogId, '031_heart');

  const v2 = clone(state.project) as unknown as Record<string, unknown>;
  v2.schemaVersion = 2;
  assert.equal(validateProject(v2).schemaVersion, 8);

  const badShape = clone(state.project);
  clipOf({ ...state, project: badShape }, shape.clipId).shape!.catalogId = '999_nope';
  assert.throws(() => validateProject(badShape), /unknown shape/);
  const badColor = clone(state.project);
  clipOf({ ...state, project: badColor }, text.clipId).textStyle!.color = 'red;evil';
  assert.throws(() => validateProject(badColor), /color/);
  const badFont = clone(state.project);
  (clipOf({ ...state, project: badFont }, text.clipId).textStyle as { fontFamily: string })
    .fontFamily = 'Bad;Font}evil';
  assert.throws(() => validateProject(badFont));
});

test('text wrap: Arabic words wrap by measure, explicit lines kept, long word broken', () => {
  const measure = (s: string) => [...s].length * 10;
  const lines = wrapTextLines('مرحبا بكم في برنامج المونتاج الجديد', 90, measure);
  assert.ok(lines.length >= 3);
  for (const line of lines) assert.ok(measure(line) <= 90, line);
  assert.deepEqual(wrapTextLines('سطر أول\nسطر ثان', 1000, measure), ['سطر أول', 'سطر ثان']);
  const broken = wrapTextLines('كلمةطويلةجداًبدونمسافات', 50, measure);
  assert.ok(broken.length > 1);
  assert.equal(revealCount(10, 0), 0);
  assert.equal(revealCount(10, 0.5), 5);
  assert.equal(revealCount(10, 1), 10);
});

test('animation presets evaluate at boundaries and middle', () => {
  const anim = {
    in: { preset: 'rise' as const, durationFrames: 10, easing: 'linear' as const },
    out: { preset: 'fade' as const, durationFrames: 10, easing: 'linear' as const },
  };
  assert.equal(evaluateAnimation(anim, 0, 100).opacityMul, 0);
  assert.ok(Math.abs(evaluateAnimation(anim, 5, 100).offsetY - 0.09) < 1e-9);
  assert.equal(evaluateAnimation(anim, 50, 100).opacityMul, 1);
  assert.ok(Math.abs(evaluateAnimation(anim, 95, 100).opacityMul - 0.5) < 1e-9);
  const words = {
    in: { preset: 'words' as const, durationFrames: 20, easing: 'linear' as const },
    out: { preset: 'none' as const, durationFrames: 10, easing: 'linear' as const },
  };
  assert.equal(evaluateAnimation(words, 10, 100).reveal?.progress, 0.5);
  assert.equal(applyEasing('ease-out', 0), 0);
  assert.equal(applyEasing('ease-in', 1), 1);
});

test('transitions evaluate and scene paints outgoing under incoming', () => {
  const dissolve = { type: 'cross-dissolve' as const, durationFrames: 10, direction: 'right' as const };
  assert.equal(evaluateTransition(dissolve, 0.5).inOpacity, 0.5);
  const wipe = evaluateTransition({ type: 'wipe', durationFrames: 10, direction: 'right' }, 0.25);
  assert.deepEqual(wipe.inClipRect, { x0: 0, y0: 0, x1: 0.25, y1: 1 });
  const fadeBlack = evaluateTransition(
    { type: 'fade-black', durationFrames: 10, direction: 'right' }, 0.25);
  assert.equal(fadeBlack.outOpacity, 0.5);
  assert.equal(fadeBlack.inOpacity, 0);
  assert.equal(fadeBlack.underlayColor, '#000000');
  const slide = evaluateTransition({ type: 'slide', durationFrames: 10, direction: 'right' }, 0.5);
  assert.equal(slide.inOffsetX, -0.5);
  assert.equal(slide.outOffsetX, 0.5);

  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 0, 30);
  const b = addMediaClip(fx, a.state, 30, 30, 90);
  const withTr = setClipTransition(b.state, b.clipId, dissolve);
  const scene = evaluateScene(withTr.project, withTr.session.activeSequenceId, 35);
  const media = scene.layers.filter((l) => l.kind === 'media');
  assert.equal(media.length, 2);
  assert.ok(Math.abs(media[1]!.opacity - 0.55) < 0.01, String(media[1]!.opacity));
  // No adjacent previous -> dissolve rejected by command.
  const fx2 = makeFixture();
  const lone = addMediaClip(fx2, fx2.state, 100, 0, 60);
  assert.throws(() => setClipTransition(lone.state, lone.clipId, dissolve), /ملاصقاً/);
  // Fade to black needs no previous.
  const faded = setClipTransition(lone.state, lone.clipId,
    { type: 'fade-black', durationFrames: 10, direction: 'right' });
  assert.ok(clipOf(faded, lone.clipId).transitionIn);
});

test('scene: text/shape/background layers with animation and flip data', () => {
  const fx = makeFixture();
  let state = addTrack(fx.state, 'video').state; // third video track for 3 layers
  const bg = addElementClip(state, {
    kind: 'background', name: 'خلفية', sourceIn: 0, sourceOut: 60,
    background: { type: 'solid', color1: '#112233', color2: '#112233', angle: 0 },
  });
  state = bg.state;
  const shape = addElementClip(state, {
    kind: 'shape', name: 'نجمة', sourceIn: 0, sourceOut: 60,
    shape: { catalogId: '103_star_5', width: 400, height: 400, flipX: true, flipY: false },
  });
  state = shape.state;
  const text = addElementClip(state, {
    kind: 'text', name: 'عنوان', sourceIn: 0, sourceOut: 60,
    text: 'عنوان عربي', textStyle: defaultTextStyle(),
    animation: {
      in: { preset: 'words', durationFrames: 20, easing: 'linear' },
      out: { preset: 'none', durationFrames: 10, easing: 'linear' },
    },
  });
  state = text.state;
  const scene = evaluateScene(state.project, state.session.activeSequenceId, 10);
  assert.deepEqual(scene.layers.map((l) => l.kind), ['background', 'text', 'shape']);
  const textLayer = scene.layers[1]!;
  assert.equal(textLayer.kind, 'text');
  if (textLayer.kind === 'text') {
    assert.equal(textLayer.reveal?.mode, 'words');
    assert.ok(Math.abs((textLayer.reveal?.progress ?? 0) - 0.5) < 0.01);
    assert.equal(textLayer.box?.width, defaultTextStyle().boxWidth);
  }
  const shapeLayer = scene.layers[2]!;
  if (shapeLayer.kind === 'shape') assert.equal(shapeLayer.shape.flipX, true);
});

test('templates: 8 built-ins instantiate editable clips; user template round-trips; evil rejected', () => {
  assert.ok(BUILTIN_TEMPLATES.length >= 8);
  for (const template of BUILTIN_TEMPLATES) {
    validateTemplateData(clone(template));
    const state = makeEditorState(makeProject('قالب'));
    const applied = applyTemplate(state, template, 0);
    assert.equal(applied.clipIds.length, template.elements.length, template.id);
    const kinds = applied.clipIds.map((id) => clipOf(applied.state, id).kind);
    assert.ok(kinds.includes('text'), template.id);
    for (const id of applied.clipIds) {
      const clip = clipOf(applied.state, id);
      if (clip.shape) assert.ok(shapeById(clip.shape.catalogId), clip.shape.catalogId);
    }
  }
  // User template from selected elements -> JSON -> import -> apply.
  const fx = makeFixture();
  const text = addElementClip(fx.state, {
    kind: 'text', name: 'نصي', sourceIn: 0, sourceOut: 60,
    text: 'قالب المستخدم', textStyle: defaultTextStyle(),
  });
  const shape = addElementClip(text.state, {
    kind: 'shape', name: 'قلب', sourceIn: 0, sourceOut: 60,
    shape: { catalogId: '031_heart', width: 300, height: 300, flipX: false, flipY: false },
  });
  const saved = templateFromClips(shape.state, [text.clipId, shape.clipId], 'قالبـي');
  const revived = validateTemplateData(JSON.parse(JSON.stringify(saved)) as unknown);
  const applied = applyTemplate(makeEditorState(makeProject('جديد')), revived, 30);
  assert.equal(applied.clipIds.length, 2);
  assert.equal(applied.startFrame, 30);

  const evil = clone(saved) as unknown as Record<string, unknown>;
  (evil.elements as Record<string, unknown>[])[0]!.script = 'alert(1)';
  assert.throws(() => validateTemplateData(evil));
  const evilPath = clone(saved) as unknown as Record<string, unknown>;
  (evilPath.elements as Record<string, unknown>[])[0]!.filePath = '/etc/passwd';
  assert.throws(() => validateTemplateData(evilPath));
  const evilShape = clone(saved);
  evilShape.elements.find((e) => e.shape)!.shape!.catalogId = '../../etc/passwd';
  assert.throws(() => validateTemplateData(evilShape));
});

test('split drops transition/entrance on right half; inspector patch edits element styles', () => {
  const fx = makeFixture();
  const text = addElementClip(fx.state, {
    kind: 'text', name: 'عنوان', sourceIn: 0, sourceOut: 90,
    text: 'قبل بعد', textStyle: defaultTextStyle(),
    animation: {
      in: { preset: 'fade', durationFrames: 10, easing: 'linear' },
      out: { preset: 'fade', durationFrames: 10, easing: 'linear' },
    },
  });
  const patched = updateClipProps(text.state, text.clipId, {
    textStyle: { fontFamily: 'Amiri', color: '#ff0000' },
  });
  assert.equal(clipOf(patched, text.clipId).textStyle?.fontFamily, 'Amiri');
  assert.equal(clipOf(patched, text.clipId).textStyle?.color, '#ff0000');
  const split = splitClip(patched, text.clipId, 45);
  assert.equal(clipOf(split.state, split.rightClipId).animation?.in.preset, 'none');
  assert.equal(clipOf(split.state, text.clipId).animation?.out.preset, 'none');
  void addClip; // imported for API surface parity
});

test('every static button in index.html has a wired handler', () => {
  const html = readFileSync(join(ROOT, 'src/renderer/index.html'), 'utf8');
  const main = readFileSync(join(ROOT, 'src/renderer/main.ts'), 'utf8');
  const ids = [...html.matchAll(/<button[^>]*\bid="([^"]+)"/g)].map((m) => m[1]!);
  assert.ok(ids.length > 20);
  for (const id of ids) {
    assert.ok(main.includes(`on('${id}'`) || main.includes(`byId<HTMLButtonElement>('${id}')`),
      `button #${id} has no handler wiring`);
  }
  // Library tabs and timeline tools are class-wired.
  assert.ok(main.includes("querySelectorAll<HTMLButtonElement>('.lib-tab')"));
  assert.ok(main.includes("querySelectorAll<HTMLButtonElement>('.tool-btn')"));
});
