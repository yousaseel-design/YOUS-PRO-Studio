/**
 * 5.2 content library tests: 120 editable templates, 20 new transitions,
 * cinematic presets, procedural backgrounds, light/particles, search.
 * Quality gates: real diversity (fingerprints), no shared references on
 * instantiate, Arabic editable text everywhere, transition endpoints
 * exact and bounded, deterministic pure geometry.
 */
import test from 'node:test';
import '../src/core/validate.js'; // registers project validator for templates
import assert from 'node:assert/strict';
import {
  BACKGROUNDS_52, CINEMATIC_PRESETS_52, PARTICLES_52, TEMPLATES_52,
  TEMPLATE_CATEGORIES_52, TRANSITIONS_52, Content52Error,
  backgroundGeometry52, cinematicById52, contentCounts52,
  defaultBackground52, defaultParticle52, defaultTransitionParams52,
  evaluateTransition52, filterTemplates52, generateParticles52,
  instantiateCinematic52, instantiateTemplate52, letterboxGeometry52,
  normalizeArabic52, searchBackgrounds52, searchCinematic52, searchContent52,
  searchParticles52, searchTemplates52, searchTransitions52,
  templateById52, templateCategoryCounts52, templateFingerprint52,
  templatesByCategory52, toTemplateData52, transitionPreview52,
  validateBackground52, validateParticle52, validateTemplate52,
  validateTransitionParams52,
} from '../src/core/content52.js';
import { TRANSITION_CATALOG } from '../src/core/effects.js';
import { applyTemplate, validateTemplateData } from '../src/core/templates.js';
import { clone, makeEditorState } from '../src/core/model.js';
import { shapeById } from '../src/core/shapesCatalog.js';

const ARABIC = /[؀-ۿ]/;

// ------------------------------------------------------------ templates

test('templates52: at least 100, unique ids, every category represented', () => {
  assert.ok(TEMPLATES_52.length >= 100, `count=${TEMPLATES_52.length}`);
  assert.equal(new Set(TEMPLATES_52.map((t) => t.id)).size, TEMPLATES_52.length);
  assert.equal(new Set(TEMPLATES_52.map((t) => t.name)).size, TEMPLATES_52.length);
  for (const { category, count } of templateCategoryCounts52()) {
    assert.ok(count >= 10, `${category}: ${count}`);
    assert.equal(templatesByCategory52(category).length, count);
  }
  assert.equal(TEMPLATE_CATEGORIES_52.length, 10);
});

test('templates52: editable Arabic elements, valid shapes, staggered timing', () => {
  for (const t of TEMPLATES_52) {
    const valid = validateTemplate52(clone(t));
    assert.equal(valid.id, t.id);
    assert.ok(ARABIC.test(t.name) && ARABIC.test(t.description), t.id);
    assert.ok(t.durationFrames >= 90 && t.durationFrames <= 240, t.id);
    const texts = t.elements.filter((e) => e.kind === 'text');
    assert.ok(texts.length >= 3, t.id);
    assert.ok(texts.every((e) => e.text && ARABIC.test(e.text)), t.id);
    assert.ok(texts.some((e) => e.role === 'headline'), t.id);
    assert.ok(t.elements.some((e) => e.kind === 'background'), t.id);
    assert.ok(t.elements.some((e) => e.kind === 'shape'), t.id);
    for (const e of t.elements) {
      assert.ok(e.offsetFrames + e.durationFrames <= t.durationFrames, `${t.id}/${e.elementId}`);
      if (e.kind === 'shape') assert.ok(shapeById(e.shape!.catalogId), e.shape!.catalogId);
      if (e.animation) {
        assert.ok(e.animation.in.durationFrames >= 1 && e.animation.out.durationFrames >= 1);
      }
    }
    // Staggered entrances, not everything at frame 0.
    assert.ok(new Set(t.elements.map((e) => e.offsetFrames)).size >= 3, t.id);
    assert.equal(new Set(t.elements.map((e) => e.elementId)).size, t.elements.length, t.id);
  }
});

test('templates52: fingerprints prove real diversity, not renames', () => {
  const prints = TEMPLATES_52.map(templateFingerprint52);
  const unique = new Set(prints).size;
  assert.ok(unique >= TEMPLATES_52.length * 0.95, `unique fingerprints ${unique}/${prints.length}`);
  // Layout/animation/palette variety across the catalog.
  const headlineSizes = new Set(TEMPLATES_52.flatMap((t) =>
    t.elements.filter((e) => e.role === 'headline').map((e) => e.textStyle!.fontSize)));
  assert.ok(headlineSizes.size >= 6);
  const inAnims = new Set(TEMPLATES_52.flatMap((t) =>
    t.elements.map((e) => e.animation?.in.preset).filter(Boolean)));
  assert.ok(inAnims.size >= 10, [...inAnims].join(','));
  const aspects = new Set(TEMPLATES_52.map((t) => t.aspect));
  assert.deepEqual([...aspects].sort(), ['16:9', '1:1', '4:5', '9:16']);
});

test('templates52: instantiate mints new ids and shares no references', () => {
  for (const t of [TEMPLATES_52[0]!, TEMPLATES_52[57]!, TEMPLATES_52[119]!]) {
    const a = instantiateTemplate52(t);
    const b = instantiateTemplate52(t);
    assert.notEqual(a.instanceId, b.instanceId);
    assert.equal(a.elements.length, t.elements.length);
    const ids = new Set(a.elements.map((e) => e.id));
    assert.equal(ids.size, a.elements.length);
    for (const e of a.elements) assert.ok(!t.elements.some((x) => x.elementId === e.id));
    // Mutating an instance must not touch the catalog or sibling instance.
    const headline = a.elements.find((e) => e.role === 'headline')!;
    headline.text = 'نص معدّل';
    headline.transform.x = 9999;
    headline.textStyle!.fontSize = 1;
    const catalogHeadline = t.elements.find((e) => e.role === 'headline')!;
    assert.notEqual(catalogHeadline.text, 'نص معدّل');
    assert.notEqual(catalogHeadline.transform.x, 9999);
    assert.notEqual(b.elements.find((e) => e.role === 'headline')!.text, 'نص معدّل');
    assert.notEqual(a.elements[0], t.elements[0]);
    assert.notEqual(a.elements[0]!.transform, t.elements[0]!.transform);
  }
  // Deterministic id generator is honored.
  let n = 0;
  const inst = instantiateTemplate52(TEMPLATES_52[0]!, () => `id-${n++}`);
  assert.equal(inst.instanceId, 'id-0');
  assert.equal(inst.elements[0]!.id, 'id-1');
});

test('templates52: converts to TemplateData and applies as editable clips', () => {
  for (const t of [TEMPLATES_52[0]!, TEMPLATES_52[40]!, TEMPLATES_52[83]!, TEMPLATES_52[119]!]) {
    const data = toTemplateData52(t);
    const valid = validateTemplateData(clone(data));
    assert.equal(valid.elements.length, t.elements.length);
    const { state, clipIds } = applyTemplate(makeEditorState(), data, 0);
    assert.equal(clipIds.length, t.elements.length);
    const clips = state.project.sequences[0]!.tracks.flatMap((tr) => tr.clips);
    const applied = clips.filter((c) => clipIds.includes(c.id));
    assert.ok(applied.some((c) => c.kind === 'text' && c.text && ARABIC.test(c.text)));
    assert.ok(applied.every((c) => c.sourceOut > c.sourceIn));
  }
});

test('templates52: validation rejects corrupt templates', () => {
  assert.throws(() => validateTemplate52(null), Content52Error);
  assert.throws(() => validateTemplate52({ ...clone(TEMPLATES_52[0]), format: 'x' }), Content52Error);
  const dup = clone(TEMPLATES_52[0]!);
  dup.elements[1]!.elementId = dup.elements[0]!.elementId;
  assert.throws(() => validateTemplate52(dup), Content52Error);
  const badShape = clone(TEMPLATES_52[0]!);
  badShape.elements.find((e) => e.kind === 'shape')!.shape!.catalogId = '999_nope';
  assert.throws(() => validateTemplate52(badShape), Content52Error);
  const late = clone(TEMPLATES_52[0]!);
  late.elements[0]!.durationFrames = late.durationFrames + 30;
  assert.throws(() => validateTemplate52(late), Content52Error);
});

test('templates52: search and filters (Arabic-normalized)', () => {
  assert.equal(searchTemplates52('').length, TEMPLATES_52.length);
  assert.ok(searchTemplates52('زفاف').some((t) => t.category === 'مناسبات'));
  assert.ok(searchTemplates52('انترو').length >= 12);
  // Diacritic/alef-insensitive: إنترو with hamza still finds انترو.
  assert.ok(searchTemplates52('إنترو').length >= 12);
  assert.equal(normalizeArabic52('السَّلَامُ'), 'السلام');
  const vertical = filterTemplates52({ aspect: '9:16' });
  assert.ok(vertical.length >= 15 && vertical.every((t) => t.aspect === '9:16'));
  const news = filterTemplates52({ category: 'أخبار', aspect: '16:9' });
  assert.ok(news.length >= 10 && news.every((t) => t.category === 'أخبار'));
  assert.equal(filterTemplates52({ query: 'كلمة-غير-موجودة-أبداً' }).length, 0);
  assert.equal(templateById52(TEMPLATES_52[3]!.id)?.id, TEMPLATES_52[3]!.id);
  assert.equal(templateById52('nope'), undefined);
});

// ----------------------------------------------------------- transitions

test('transitions52: new ids beyond the existing 24, Arabic catalog', () => {
  assert.ok(TRANSITIONS_52.length >= 16, `count=${TRANSITIONS_52.length}`);
  assert.equal(TRANSITION_CATALOG.length, 24);
  const existing = new Set(TRANSITION_CATALOG.map((t) => t.type as string));
  for (const t of TRANSITIONS_52) {
    assert.ok(!existing.has(t.id), `${t.id} duplicates an existing transition`);
    assert.ok(ARABIC.test(t.nameAr) && ARABIC.test(t.description), t.id);
    assert.ok(t.keywords.length >= 2 && t.defaultDurationFrames >= 8, t.id);
    assert.ok(t.preview.loop && t.preview.durationFrames > 0, t.id);
  }
  assert.equal(new Set(TRANSITIONS_52.map((t) => t.id)).size, TRANSITIONS_52.length);
  assert.ok(searchTransitions52('حبر').some((t) => t.id === 'ink-reveal'));
  assert.equal(searchTransitions52('').length, TRANSITIONS_52.length);
});

test('transitions52: endpoints exact, mid states bounded and progressing', () => {
  for (const entry of TRANSITIONS_52) {
    const at0 = evaluateTransition52(entry.id, 0);
    const atMid = evaluateTransition52(entry.id, 0.5);
    const at1 = evaluateTransition52(entry.id, 1);
    // t=0: incoming hidden (zero coverage), outgoing visible.
    assert.equal(at0.mask.coverage, 0, entry.id);
    assert.ok(at0.outOpacity > 0, entry.id);
    // t=1: incoming exactly identity, outgoing gone, full coverage.
    assert.equal(at1.inOpacity, 1, entry.id);
    assert.equal(at1.outOpacity, 0, entry.id);
    assert.equal(at1.mask.coverage, 1, entry.id);
    assert.equal(at1.inOffsetX, 0, entry.id);
    assert.equal(at1.inScale, 1, entry.id);
    assert.equal(at1.inBlurPx, 0, entry.id);
    assert.equal(at1.rgbShiftPx, 0, entry.id);
    // t=0.5: everything within sane bounds, coverage strictly between.
    for (const st of [at0, atMid, at1]) {
      assert.ok(st.inOpacity >= 0 && st.inOpacity <= 1, entry.id);
      assert.ok(st.outOpacity >= 0 && st.outOpacity <= 1, entry.id);
      assert.ok(st.mask.coverage >= 0 && st.mask.coverage <= 1, entry.id);
      assert.ok(Math.abs(st.inOffsetX) <= 1.2 && Math.abs(st.outOffsetX) <= 1.2, entry.id);
      assert.ok(st.inScale > 0 && st.inScale <= 2 && st.outScale > 0, entry.id);
      assert.ok(st.inBlurPx >= 0 && st.inBlurPx <= 40, entry.id);
      assert.ok(st.distortion >= 0 && st.distortion <= 1, entry.id);
      assert.ok(Number.isFinite(st.inRotationDeg), entry.id);
    }
    assert.ok(atMid.mask.coverage > 0 && atMid.mask.coverage < 1, `${entry.id} mid=${atMid.mask.coverage}`);
    // Coverage monotonic across preview samples.
    const samples = transitionPreview52(entry.id, 9);
    assert.equal(samples.length, 9);
    for (let i = 1; i < samples.length; i++) {
      assert.ok(samples[i]!.mask.coverage >= samples[i - 1]!.mask.coverage - 1e-9,
        `${entry.id} coverage regressed at ${i}`);
    }
    // Out-of-range progress clamps instead of exploding.
    assert.equal(evaluateTransition52(entry.id, -2).mask.coverage, 0, entry.id);
    assert.equal(evaluateTransition52(entry.id, 5).mask.coverage, 1, entry.id);
  }
});

test('transitions52: parameters are editable, validated, and matter', () => {
  const a = defaultTransitionParams52('ink-reveal');
  const b = defaultTransitionParams52('ink-reveal');
  assert.notEqual(a, b);
  a.intensity = 0.1;
  assert.notEqual(b.intensity, 0.1);
  const soft = evaluateTransition52('wave-wipe', 0.5, { softness: 1 });
  const hard = evaluateTransition52('wave-wipe', 0.5, { softness: 0 });
  assert.ok(soft.mask.feather > hard.mask.feather);
  const strong = evaluateTransition52('vortex-swirl', 0.5, { intensity: 1 });
  const weak = evaluateTransition52('vortex-swirl', 0.5, { intensity: 0.1 });
  assert.ok(strong.distortion > weak.distortion);
  assert.throws(() => validateTransitionParams52('ink-reveal', { color: 'red' }), Content52Error);
  assert.throws(() => evaluateTransition52('ink-reveal', Number.NaN), Content52Error);
  // Reduced motion collapses to a plain fade for every type.
  for (const entry of TRANSITIONS_52) {
    const st = evaluateTransition52(entry.id, 0.5, {}, { reducedMotion: true });
    assert.equal(st.inOpacity, 0.5, entry.id);
    assert.equal(st.distortion, 0, entry.id);
    assert.equal(st.inRotationDeg, 0, entry.id);
  }
  // Seeded tiles are deterministic.
  const t1 = evaluateTransition52('checker-flip', 0.5, { seed: 7 });
  const t2 = evaluateTransition52('checker-flip', 0.5, { seed: 7 });
  assert.deepEqual(t1.mask.cells, t2.mask.cells);
  assert.ok(t1.mask.cells.length > 0 && t1.mask.cols > 0);
});

// ------------------------------------------------------------- cinematic

test('cinematic52: presets carry grade + effects + letterbox, deep-copied', () => {
  assert.ok(CINEMATIC_PRESETS_52.length >= 12);
  assert.equal(new Set(CINEMATIC_PRESETS_52.map((p) => p.id)).size, CINEMATIC_PRESETS_52.length);
  for (const p of CINEMATIC_PRESETS_52) {
    assert.ok(ARABIC.test(p.nameAr) && p.keywords.length >= 2, p.id);
    assert.ok(p.grade.contrast > 0 && p.grade.saturation >= 0, p.id);
    assert.equal(p.swatches.length, 3, p.id);
    assert.ok(p.letterbox.aspect >= 1 && p.letterbox.aspect <= 3, p.id);
  }
  const noir = instantiateCinematic52('cine-noir');
  assert.equal(noir.grade.saturation, 0);
  assert.ok(noir.effects.grain.enabled && noir.letterbox.enabled);
  noir.grade.contrast = 9;
  noir.effects.grain.amount = 0.8;
  assert.notEqual(cinematicById52('cine-noir')!.grade.contrast, 9);
  assert.notEqual(cinematicById52('cine-noir')!.effects.grain.amount, 0.8);
  assert.throws(() => instantiateCinematic52('nope'), Content52Error);
  assert.ok(searchCinematic52('نيون').some((p) => p.id === 'cine-neon-night'));
  assert.equal(searchCinematic52('').length, CINEMATIC_PRESETS_52.length);
});

test('cinematic52: letterbox geometry exact for scope on 16:9', () => {
  const scope = { enabled: true, aspect: 2.39, color: '#000000', opacity: 1 };
  const g = letterboxGeometry52(scope, 1920, 1080);
  assert.ok(Math.abs(g.pictureHeight - 1920 / 2.39) < 1e-9);
  assert.ok(Math.abs(g.barHeight * 2 + g.pictureHeight - 1080) < 1e-9);
  assert.equal(g.top.y, 0);
  assert.ok(Math.abs(g.bottom.y + g.bottom.h - 1080) < 1e-9);
  const off = letterboxGeometry52({ ...scope, enabled: false }, 1920, 1080);
  assert.equal(off.barHeight, 0);
  assert.equal(off.pictureHeight, 1080);
  // Taller-than-frame aspect never crops.
  assert.equal(letterboxGeometry52({ ...scope, aspect: 1.33 }, 1920, 1080).barHeight, 0);
  assert.throws(() => letterboxGeometry52(scope, 0, 1080), Content52Error);
});

// ------------------------------------------------------------ backgrounds

test('backgrounds52: new kinds, bounded deterministic geometry', () => {
  assert.ok(BACKGROUNDS_52.length >= 12);
  assert.equal(new Set(BACKGROUNDS_52.map((b) => b.kind)).size, BACKGROUNDS_52.length);
  for (const entry of BACKGROUNDS_52) {
    assert.ok(ARABIC.test(entry.nameAr) && entry.keywords.length >= 2, entry.kind);
    const style = validateBackground52(clone(entry.style));
    const ops = backgroundGeometry52(style, 0.5);
    assert.ok(ops.length >= 2 && ops.length <= 900, `${entry.kind}: ${ops.length} ops`);
    assert.equal(ops[0]!.op, 'fill');
    // Deterministic: same style+progress, same ops.
    assert.deepEqual(backgroundGeometry52(style, 0.5), ops, entry.kind);
    for (const op of ops) {
      assert.ok(op.opacity >= 0 && op.opacity <= 1, entry.kind);
    }
  }
  // Animated backgrounds actually move; reduced motion freezes them.
  const animated = BACKGROUNDS_52.filter((b) => b.style.animate);
  assert.ok(animated.length >= 6);
  for (const entry of animated) {
    const a = backgroundGeometry52(entry.style, 0.1);
    const b = backgroundGeometry52(entry.style, 0.9);
    assert.notDeepEqual(a, b, entry.kind);
    assert.deepEqual(
      backgroundGeometry52(entry.style, 0.9, { reducedMotion: true }),
      backgroundGeometry52(entry.style, 0.1, { reducedMotion: true }),
      entry.kind,
    );
  }
  assert.throws(() => validateBackground52({ kind: 'nope' }), Content52Error);
  assert.throws(() => defaultBackground52('nope' as never), Content52Error);
  assert.ok(searchBackgrounds52('زخرفة').some((b) => b.kind === 'islamic-geometry'));
});

// -------------------------------------------------------------- particles

test('particles52: light + particle presets, deterministic bounded elements', () => {
  assert.ok(PARTICLES_52.length >= 12);
  assert.ok(PARTICLES_52.some((p) => p.category === 'إضاءة'));
  assert.ok(PARTICLES_52.some((p) => p.category === 'جسيمات'));
  for (const entry of PARTICLES_52) {
    assert.ok(ARABIC.test(entry.nameAr) && entry.keywords.length >= 2, entry.kind);
    const style = validateParticle52(clone(entry.style));
    const els = generateParticles52(style, 0.5);
    assert.equal(els.length, style.count, entry.kind);
    assert.deepEqual(generateParticles52(style, 0.5), els, entry.kind);
    for (const el of els) {
      assert.ok(el.opacity >= 0 && el.opacity <= 1, entry.kind);
      assert.ok(el.size > 0 && Number.isFinite(el.x) && Number.isFinite(el.y), entry.kind);
      assert.ok(/^#[0-9a-f]{6}$/.test(el.color), entry.kind);
    }
    // Motion over time (except flicker-only kinds still change opacity).
    assert.notDeepEqual(generateParticles52(style, 0.15), generateParticles52(style, 0.85), entry.kind);
    // Reduced motion thins the field.
    const reduced = generateParticles52(style, 0.5, { reducedMotion: true });
    assert.ok(reduced.length < els.length, entry.kind);
  }
  assert.throws(() => validateParticle52({ kind: 'nope' }), Content52Error);
  assert.throws(() => defaultParticle52('nope' as never), Content52Error);
  assert.ok(searchParticles52('قلوب').some((p) => p.kind === 'floating-hearts'));
  assert.equal(searchParticles52('').length, PARTICLES_52.length);
});

// ----------------------------------------------------------------- search

test('content52: unified search and counts', () => {
  const counts = contentCounts52();
  assert.ok(counts.templates >= 100 && counts.transitions >= 16);
  assert.ok(counts.cinematic >= 12 && counts.backgrounds >= 12 && counts.particles >= 12);
  const all = searchContent52('');
  assert.equal(all.templates.length, counts.templates);
  assert.equal(all.transitions.length, counts.transitions);
  const glow = searchContent52('توهج');
  assert.ok(glow.cinematic.length + glow.particles.length >= 1);
  const none = searchContent52('zzz-no-such-thing-zzz');
  assert.equal(none.templates.length + none.transitions.length
    + none.cinematic.length + none.backgrounds.length + none.particles.length, 0);
});
