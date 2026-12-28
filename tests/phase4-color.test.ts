import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyChromaPixel, applyGradePixel, computeScopes, defaultColorGrade, evaluateCurve,
  findLutPreset, generatedLutPresets, isIdentityGrade, parseCube, sampleLut,
  type ColorGrade, type LutData,
} from '../src/core/color.js';

const approx = (actual: number, expected: number, msg?: string): void => {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${msg ?? ''} expected ${expected}, got ${actual}`);
};
const approxRgb = (actual: readonly number[], expected: readonly number[]): void => {
  assert.equal(actual.length, 3);
  expected.forEach((e, i) => approx(actual[i]!, e, `channel ${i}`));
};
const grade = (over: Partial<ColorGrade>): ColorGrade => ({ ...defaultColorGrade(), ...over });

test('color: default grade is identity and returns fresh objects', () => {
  const g = defaultColorGrade();
  assert.equal(g.enabled, true);
  assert.equal(g.exposure, 0);
  assert.equal(g.contrast, 1);
  assert.equal(g.saturation, 1);
  assert.deepEqual(g.lift, { r: 0, g: 0, b: 0 });
  assert.deepEqual(g.gamma, { r: 1, g: 1, b: 1 });
  assert.deepEqual(g.gain, { r: 1, g: 1, b: 1 });
  assert.deepEqual(g.curves.master, [{ x: 0, y: 0 }, { x: 1, y: 1 }]);
  assert.deepEqual(g.vignette, { amount: 0, midpoint: 0.5, feather: 0.5 });
  assert.deepEqual(g.chroma, {
    enabled: false, keyColor: '#00ff00', similarity: 0.25, smoothness: 0.1, spill: 0.5,
  });
  assert.equal(isIdentityGrade(g), true);
  approxRgb(applyGradePixel([12, 130, 250], g), [12, 130, 250]);
  // Mutating one default must not leak into the next.
  g.curves.master[0]!.y = 0.9;
  g.lift.r = 0.5;
  const fresh = defaultColorGrade();
  assert.equal(fresh.curves.master[0]!.y, 0);
  assert.equal(fresh.lift.r, 0);
});

test('color: isIdentityGrade detects every non-neutral stage', () => {
  assert.equal(isIdentityGrade(grade({ exposure: 0.1 })), false);
  assert.equal(isIdentityGrade(grade({ saturation: 0.9 })), false);
  assert.equal(isIdentityGrade(grade({ hue: 360 })), true);
  assert.equal(isIdentityGrade(grade({ hue: 10 })), false);
  assert.equal(isIdentityGrade(grade({ lift: { r: 0.01, g: 0, b: 0 } })), false);
  assert.equal(isIdentityGrade(grade({ vignette: { amount: 0.2, midpoint: 0.5, feather: 0.5 } })), false);
  const diagonal = grade({});
  diagonal.curves.master = [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }];
  assert.equal(isIdentityGrade(diagonal), true);
  diagonal.curves.red = [{ x: 0, y: 0 }, { x: 0.5, y: 0.7 }, { x: 1, y: 1 }];
  assert.equal(isIdentityGrade(diagonal), false);
  const chromaOnly = grade({});
  chromaOnly.chroma.enabled = true;
  assert.equal(isIdentityGrade(chromaOnly), false);
  assert.equal(isIdentityGrade(grade({ lutPreset: 'warm' })), false);
  const zeroLut = grade({ lut: { name: 'x', dimension: 3, size: 2, data: new Array(24).fill(0), intensity: 0 } });
  assert.equal(isIdentityGrade(zeroLut), true);
  // Disabled grade is a no-op even with wild values.
  assert.equal(isIdentityGrade(grade({ enabled: false, exposure: 3 })), true);
  approxRgb(applyGradePixel([10, 20, 30], grade({ enabled: false, exposure: 3 })), [10, 20, 30]);
});

test('color: exposure, brightness, contrast with known values', () => {
  approxRgb(applyGradePixel([64, 32, 16], grade({ exposure: 1 })), [128, 64, 32]);
  approxRgb(applyGradePixel([64, 32, 16], grade({ exposure: -1 })), [32, 16, 8]);
  approxRgb(applyGradePixel([100, 100, 100], grade({ brightness: 0.1 })), [125.5, 125.5, 125.5]);
  approxRgb(
    applyGradePixel([100, 200, 127.5], grade({ contrast: 2 })),
    [72.5, 255, 127.5], // 200 -> 272.5 clamped
  );
  // Opacity mixes graded with original.
  approxRgb(applyGradePixel([64, 64, 64], grade({ exposure: 1 }), 0.5), [96, 96, 96]);
  approxRgb(applyGradePixel([64, 64, 64], grade({ exposure: 1 }), 0), [64, 64, 64]);
});

test('color: saturation, vibrance and hue rotation', () => {
  const luma = 0.2126 * 255;
  approxRgb(applyGradePixel([255, 0, 0], grade({ saturation: 0 })), [luma, luma, luma]);
  // luma(200,100,100) = 121.26; saturation 2 pushes red past clamp.
  approxRgb(applyGradePixel([200, 100, 100], grade({ saturation: 2 })), [255, 78.74, 78.74]);
  // Vibrance boosts muted colors but leaves fully saturated red alone.
  const muted = applyGradePixel([150, 120, 120], grade({ vibrance: 1 }));
  assert.ok(muted[0] - muted[1] > 30, `muted spread grew: ${muted}`);
  approxRgb(applyGradePixel([255, 0, 0], grade({ vibrance: 1 })), [255, 0, 0]);
  // Hue 180 turns red into cyan-ish (luma-preserving matrix), 360 is identity.
  const rotated = applyGradePixel([255, 0, 0], grade({ hue: 180 }));
  approx(rotated[0], 0);
  approx(rotated[1], 0.426 * 255);
  approx(rotated[2], 0.426 * 255);
  approxRgb(applyGradePixel([200, 80, 40], grade({ hue: 360 })), [200, 80, 40]);
});

test('color: temperature and tint white-balance gains', () => {
  approxRgb(applyGradePixel([128, 128, 128], grade({ temperature: 1 })), [166.4, 134.4, 89.6]);
  approxRgb(applyGradePixel([128, 128, 128], grade({ temperature: -1 })), [89.6, 121.6, 166.4]);
  approxRgb(applyGradePixel([128, 128, 128], grade({ tint: 1 })), [140.8, 96, 140.8]);
  approxRgb(applyGradePixel([128, 128, 128], grade({ tint: -1 })), [115.2, 160, 115.2]);
});

test('color: lift, gamma, gain wheels', () => {
  approxRgb(
    applyGradePixel([0, 0, 0], grade({ lift: { r: 0.1, g: 0, b: 0 } })),
    [25.5, 0, 0],
  );
  approxRgb(
    applyGradePixel([100, 50, 25], grade({ gain: { r: 2, g: 2, b: 2 } })),
    [200, 100, 50],
  );
  // gamma 2 brightens 0.25 -> sqrt -> 0.5; gamma 0.5 darkens 0.5 -> 0.25.
  approxRgb(
    applyGradePixel([63.75, 63.75, 63.75], grade({ gamma: { r: 2, g: 2, b: 2 } })),
    [127.5, 127.5, 127.5],
  );
  approxRgb(
    applyGradePixel([127.5, 127.5, 127.5], grade({ gamma: { r: 0.5, g: 0.5, b: 0.5 } })),
    [63.75, 63.75, 63.75],
  );
});

test('color: curve evaluation is smooth, monotone and clamped', () => {
  const identity = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  approx(evaluateCurve(identity, 0.37), 0.37);
  approx(evaluateCurve([], 0.37), 0.37);
  const sCurve = [{ x: 0, y: 0 }, { x: 0.5, y: 0.75 }, { x: 1, y: 1 }];
  approx(evaluateCurve(sCurve, 0.5), 0.75);
  approx(evaluateCurve(sCurve, 0.25), 0.40625); // monotone-cubic value
  approx(evaluateCurve(sCurve, -1), 0);
  approx(evaluateCurve(sCurve, 2), 1);
  // Unsorted input and monotonicity across the range.
  const shuffled = [sCurve[2]!, sCurve[0]!, sCurve[1]!];
  let prev = -1;
  for (let i = 0; i <= 20; i++) {
    const y = evaluateCurve(shuffled, i / 20);
    assert.ok(y >= prev && y >= 0 && y <= 1, `monotone at ${i / 20}: ${y}`);
    prev = y;
  }
  // Master curve in the grade; per-channel curve touches one channel only.
  const master = grade({});
  master.curves.master = [{ x: 0, y: 0 }, { x: 1, y: 0.5 }];
  approxRgb(applyGradePixel([255, 127.5, 0], master), [127.5, 63.75, 0]);
  const redOnly = grade({});
  redOnly.curves.red = [{ x: 0, y: 0 }, { x: 1, y: 0.5 }];
  approxRgb(applyGradePixel([255, 255, 255], redOnly), [127.5, 255, 255]);
});

test('color: vignette darkens corners, spares center, negative brightens', () => {
  const vig = grade({ vignette: { amount: 1, midpoint: 0.5, feather: 0.5 } });
  approxRgb(applyGradePixel([200, 200, 200], vig, 1, { x: 0.5, y: 0.5 }), [200, 200, 200]);
  approxRgb(applyGradePixel([200, 200, 200], vig, 1, { x: 0, y: 0 }), [0, 0, 0]);
  const edge = applyGradePixel([200, 200, 200], vig, 1, { x: 0, y: 0.5 });
  assert.ok(edge[0] > 0 && edge[0] < 200, `edge partially darkened: ${edge[0]}`);
  const brighten = grade({ vignette: { amount: -0.5, midpoint: 0.5, feather: 0.5 } });
  approxRgb(applyGradePixel([100, 100, 100], brighten, 1, { x: 1, y: 1 }), [150, 150, 150]);
  // Without uv the vignette is skipped entirely.
  approxRgb(applyGradePixel([200, 200, 200], vig), [200, 200, 200]);
});

function identityCubeText(size: number): string {
  const rows: string[] = [`LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        rows.push(`${r / (size - 1)} ${g / (size - 1)} ${b / (size - 1)}`);
      }
    }
  }
  return rows.join('\n');
}

test('color: parseCube accepts valid 1D and 3D files with headers', () => {
  const lut1d = parseCube([
    '# a comment',
    'TITLE "My Look"',
    'DOMAIN_MIN 0 0 0',
    'DOMAIN_MAX 1 1 1',
    'LUT_1D_SIZE 2',
    '0 0.25 0',
    '1 0.75 0.5',
  ].join('\n'), 'look.cube');
  assert.equal(lut1d.dimension, 1);
  assert.equal(lut1d.size, 2);
  assert.equal(lut1d.name, 'look.cube'); // provided name wins over TITLE
  assert.equal(lut1d.intensity, 1);
  approxRgb(sampleLut(lut1d, [1, 0, 0.5]), [1, 0.25, 0.25]);
  approxRgb(sampleLut(lut1d, [0.5, 0.5, 0.5]), [0.5, 0.5, 0.25]);
  // TITLE is used when no name is provided.
  assert.equal(parseCube('TITLE "Titled"\nLUT_1D_SIZE 2\n0 0 0\n1 1 1', '').name, 'Titled');

  const lut3d = parseCube(identityCubeText(4), 'identity');
  assert.equal(lut3d.dimension, 3);
  assert.equal(lut3d.data.length, 4 ** 3 * 3);
  approxRgb(sampleLut(lut3d, [0.2, 0.55, 0.9]), [0.2, 0.55, 0.9]);
  approxRgb(sampleLut(lut3d, [1, 0, 1]), [1, 0, 1]);
});

test('color: parseCube bakes a non-default domain into the data', () => {
  const lut = parseCube([
    'DOMAIN_MIN 0 0 0',
    'DOMAIN_MAX 0.5 0.5 0.5',
    'LUT_1D_SIZE 2',
    '0 0 0',
    '0.5 0.5 0.5',
  ].join('\n'), 'domain');
  // Input 1 clamps to the domain edge and yields the last entry.
  approxRgb(sampleLut(lut, [1, 1, 1]), [0.5, 0.5, 0.5]);
  approxRgb(sampleLut(lut, [0, 0, 0]), [0, 0, 0]);
});

test('color: parseCube rejects corrupt, oversized and malformed files', () => {
  const bad: [string, string][] = [
    ['missing size', '0 0 0\n1 1 1'],
    ['too few rows', 'LUT_3D_SIZE 2\n0 0 0\n1 1 1'],
    ['too many rows', 'LUT_1D_SIZE 2\n0 0 0\n0.5 0.5 0.5\n1 1 1'],
    ['NaN token', 'LUT_1D_SIZE 2\n0 0 0\nNaN 1 1'],
    ['infinity token', 'LUT_1D_SIZE 2\n0 0 0\nInfinity 1 1'],
    ['value above range', 'LUT_1D_SIZE 2\n0 0 0\n2.5 1 1'],
    ['value below range', 'LUT_1D_SIZE 2\n0 0 0\n-1.5 1 1'],
    ['size too large 3D', `LUT_3D_SIZE 65\n${'0 0 0\n'.repeat(8)}`],
    ['size too large 1D', 'LUT_1D_SIZE 257\n0 0 0'],
    ['size too small', 'LUT_3D_SIZE 1\n0 0 0'],
    ['combined sizes', 'LUT_1D_SIZE 2\nLUT_3D_SIZE 2\n0 0 0'],
    ['unknown keyword', 'LUT_3D_SIZE 2\nGAMMA 2.2\n0 0 0'],
    ['keyword after data', 'LUT_1D_SIZE 2\n0 0 0\nTITLE "late"\n1 1 1'],
    ['short data row', 'LUT_1D_SIZE 2\n0 0\n1 1 1'],
    ['bad domain', 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 0 1 1\nLUT_1D_SIZE 2\n0 0 0\n1 1 1'],
    ['empty file', ''],
    ['huge line count', '#x\n'.repeat(400_001)],
  ];
  for (const [name, text] of bad) {
    assert.throws(() => parseCube(text, 'bad'), Error, name);
  }
});

test('color: sampleLut tetrahedral interpolation at vertices and center', () => {
  // Only the (1,0,0) vertex is red; everything else black.
  const data = new Array<number>(24).fill(0);
  data[3] = 1; // entry index 1 = (r=1,g=0,b=0), red channel
  const lut: LutData = { name: 'tetra', dimension: 3, size: 2, data, intensity: 1 };
  approxRgb(sampleLut(lut, [1, 0, 0]), [1, 0, 0]); // exact vertex
  approxRgb(sampleLut(lut, [0, 0, 0]), [0, 0, 0]);
  // Tetrahedral weight of V100 here is fr-fg = 0.25 (trilinear would be 0.375).
  approxRgb(sampleLut(lut, [0.5, 0.25, 0]), [0.25, 0, 0]);

  // Only the white corner is set: center weight is min(fr,fg,fb) = 0.5.
  const corner = new Array<number>(24).fill(0);
  corner[21] = 1; corner[22] = 1; corner[23] = 1;
  const cornerLut: LutData = { name: 'corner', dimension: 3, size: 2, data: corner, intensity: 1 };
  approxRgb(sampleLut(cornerLut, [0.5, 0.5, 0.5]), [0.5, 0.5, 0.5]);
  approxRgb(sampleLut(cornerLut, [1, 1, 1]), [1, 1, 1]);
  // Out-of-range input clamps.
  approxRgb(sampleLut(cornerLut, [2, 2, 2]), [1, 1, 1]);
  assert.throws(
    () => sampleLut({ name: 'broken', dimension: 3, size: 4, data: [0, 0, 0], intensity: 1 }, [0, 0, 0]),
    Error,
  );
});

test('color: generated presets are valid 17-cubed LUTs with Arabic names', () => {
  const presets = generatedLutPresets();
  const ids = presets.map((p) => p.id);
  for (const required of ['warm', 'cool', 'teal-orange', 'mono']) {
    assert.ok(ids.includes(required), `preset ${required} exists`);
  }
  for (const preset of presets) {
    assert.match(preset.name, /[\u0600-\u06FF]/, `${preset.id} has an Arabic name`);
    assert.equal(preset.lut.dimension, 3);
    assert.equal(preset.lut.size, 17);
    assert.equal(preset.lut.data.length, 17 ** 3 * 3);
    assert.ok(preset.lut.data.every((v) => v >= 0 && v <= 1));
  }
  const warm = findLutPreset('warm')!;
  const warmGray = sampleLut(warm, [0.5, 0.5, 0.5]);
  assert.ok(warmGray[0] > 0.5 && warmGray[2] < 0.5, `warm shifts gray: ${warmGray}`);
  const coolGray = sampleLut(findLutPreset('cool')!, [0.5, 0.5, 0.5]);
  assert.ok(coolGray[2] > 0.5 && coolGray[0] < 0.5, `cool shifts gray: ${coolGray}`);
  const mono = sampleLut(findLutPreset('mono')!, [0.9, 0.2, 0.4]);
  approx(mono[0], mono[1]);
  approx(mono[1], mono[2]);
  const teal = findLutPreset('teal-orange')!;
  const shadow = sampleLut(teal, [0.125, 0.125, 0.125]);
  const highlight = sampleLut(teal, [0.875, 0.875, 0.875]);
  assert.ok(shadow[2] > shadow[0], `shadows go teal: ${shadow}`);
  assert.ok(highlight[0] > highlight[2], `highlights go orange: ${highlight}`);
  assert.equal(findLutPreset('does-not-exist'), undefined);
  // Returned presets are copies: mutating one does not poison the cache.
  warm.data[0] = 0.123;
  assert.notEqual(findLutPreset('warm')!.data[0], 0.123);
});

test('color: grade LUT stage mixes by intensity and resolves presets', () => {
  const mono = findLutPreset('mono')!;
  const full = applyGradePixel([255, 0, 0], grade({ lut: mono }));
  approx(full[0], full[1]);
  approx(full[1], full[2]);
  const none = applyGradePixel([255, 0, 0], grade({ lut: { ...mono, intensity: 0 } }));
  approxRgb(none, [255, 0, 0]);
  const half = applyGradePixel([255, 0, 0], grade({ lut: { ...mono, intensity: 0.5 } }));
  approx(half[0], (255 + full[0]) / 2);
  approx(half[1], full[1] / 2);
  // Preset id resolution, and unknown ids are ignored rather than crashing.
  approxRgb(applyGradePixel([255, 0, 0], grade({ lutPreset: 'mono' })), full);
  approxRgb(applyGradePixel([255, 0, 0], grade({ lutPreset: 'nope' })), [255, 0, 0]);
});

test('color: chroma key alpha for key, distant and fringe pixels', () => {
  const chroma = { enabled: true, keyColor: '#00ff00', similarity: 0.25, smoothness: 0.1, spill: 0.5 };
  assert.equal(applyChromaPixel([0, 255, 0], chroma)[3], 0); // exact key
  assert.equal(applyChromaPixel([255, 0, 0], chroma)[3], 1); // distant red
  assert.equal(applyChromaPixel([255, 255, 255], chroma)[3], 1); // white
  assert.equal(applyChromaPixel([0, 0, 0], chroma)[3], 1); // black
  assert.equal(applyChromaPixel([0, 255, 0], { ...chroma, enabled: false })[3], 1);
  const fringe = applyChromaPixel([80, 200, 80], chroma);
  assert.ok(fringe[3] > 0.1 && fringe[3] < 0.6, `fringe alpha partial: ${fringe[3]}`);
  // Hard edge when smoothness is 0.
  assert.equal(applyChromaPixel([80, 200, 80], { ...chroma, smoothness: 0, similarity: 0.1 })[3], 1);
});

test('color: chroma spill suppression reduces dominant-channel fringe', () => {
  const base = { enabled: true, keyColor: '#00ff00', similarity: 0.25, smoothness: 0.1 };
  const noSpill = applyChromaPixel([80, 200, 80], { ...base, spill: 0 });
  const fullSpill = applyChromaPixel([80, 200, 80], { ...base, spill: 1 });
  approx(noSpill[1], 200);
  assert.ok(fullSpill[1] < noSpill[1] - 50, `green fringe reduced: ${fullSpill[1]}`);
  assert.equal(fullSpill[3], noSpill[3]); // alpha unaffected by spill
  // Blue key despills blue; opaque pixels are untouched by spill.
  const blue = applyChromaPixel([80, 80, 200], {
    enabled: true, keyColor: '#0000ff', similarity: 0.25, smoothness: 0.1, spill: 1,
  });
  assert.ok(blue[3] < 1 && blue[2] < 150, `blue fringe reduced: ${blue}`);
  const opaque = applyChromaPixel([20, 180, 20], { ...base, spill: 1, similarity: 0.01, smoothness: 0.01 });
  assert.equal(opaque[3], 1);
  approx(opaque[1], 180);
});

function solidFrame(
  width: number, height: number, rgba: [number, number, number, number],
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) buf.set(rgba, i * 4);
  return buf;
}

test('color: scopes of a pure red frame', () => {
  const scopes = computeScopes(solidFrame(4, 2, [255, 0, 0, 255]), 4, 2);
  assert.equal(scopes.sampleCount, 8);
  assert.equal(scopes.histogram.r.length, 256);
  approx(scopes.histogram.r[255]!, 1);
  approx(scopes.histogram.r[0]!, 0);
  approx(scopes.histogram.g[0]!, 1);
  approx(scopes.histogram.b[0]!, 1);
  approx(scopes.histogram.luma[54]!, 1); // floor(0.2126*255)
  assert.equal(scopes.waveform.length, 4); // one column per pixel column
  assert.equal(scopes.waveform[0]!.length, 64);
  approx(scopes.waveform[0]![50]!, 1); // luma row: 63 - floor(54.213/4)
  approx(scopes.parade.r[0]![0]!, 1); // red at top row
  approx(scopes.parade.g[0]![63]!, 1); // green at bottom row
  assert.equal(scopes.vectorscope.length, 64);
  approx(scopes.vectorscope[21]![0]!, 1); // red Cb/Cr cell (BT.601: Cb=0.331, Cr>1)
  approx(scopes.vectorscope[32]![32]!, 0); // center empty
});

test('color: scopes ignore transparent pixels and respect caps', () => {
  const buf = new Uint8ClampedArray([
    255, 0, 0, 255, // counted
    255, 0, 0, 0, // ignored
    0, 0, 255, 127, // ignored (alpha < 128)
    0, 0, 255, 128, // counted
  ]);
  const scopes = computeScopes(buf, 4, 1);
  assert.equal(scopes.sampleCount, 2);
  approx(scopes.histogram.r[255]!, 1);
  approx(scopes.histogram.b[255]!, 1);
  // Custom bin count and waveform column cap.
  const binned = computeScopes(solidFrame(200, 1, [255, 255, 255, 255]), 200, 1, 16);
  assert.equal(binned.histogram.r.length, 16);
  approx(binned.histogram.r[15]!, 1);
  assert.equal(binned.waveform.length, 128);
  // Neutral gray lands in the vectorscope center.
  const gray = computeScopes(solidFrame(2, 2, [128, 128, 128, 255]), 2, 2);
  approx(gray.vectorscope[32]![31]!, 1);
  assert.throws(() => computeScopes(new Uint8ClampedArray(4), 0, 1), Error);
  assert.throws(() => computeScopes(new Uint8ClampedArray(4), 4, 4), Error);
});
