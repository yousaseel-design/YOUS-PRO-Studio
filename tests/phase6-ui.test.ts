// Phase 6: preferences validation (incl. hostile input), workspaces,
// Arabic/English fuzzy command search, command-registry completeness,
// shortcut remapping/conflicts, diagnostic redaction, settings store,
// cache accounting, and static UI wiring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  WORKSPACE_PRESETS, applyUserWorkspace, applyWorkspacePreset,
  buildDiagnosticReport, defaultPreferences, deleteUserWorkspace,
  parsePreferencesJson, redactDiagnosticText, resetWorkspaceLayout,
  saveUserWorkspace, serializePreferences, validatePreferences,
  withLayoutSizes, withPanelVisibility, PreferencesError,
  type Preferences,
} from '../src/core/preferences.js';
import {
  COMMAND_DEFINITIONS, COMMAND_IDS, CommandRegistry, DEFAULT_BINDINGS,
  ShortcutConflictError, assignShortcut, findShortcutConflicts,
  formatBinding, resolveCommandId, searchCommands,
} from '../src/core/commands.js';
import {
  SettingsStore, clearDirContents, dirStats, parseCacheClearTarget,
  parseDiagnosticLines, probeToolVersion, updateStatus,
} from '../src/main/settingsStore.js';
import { CHANNELS } from '../src/shared/ipc.js';

const OPTS = { knownCommandIds: COMMAND_IDS, defaultBindings: DEFAULT_BINDINGS };
const asRecord = (p: Preferences) => JSON.parse(JSON.stringify(p)) as Record<string, unknown>;

// ------------------------------------------------------------- preferences
test('defaults are valid and presets really differ in panels/order/sizes', () => {
  const prefs = defaultPreferences();
  assert.deepEqual(validatePreferences(asRecord(prefs), OPTS), prefs);
  assert.equal(WORKSPACE_PRESETS.length, 5);
  const editing = applyWorkspacePreset(prefs, 'editing');
  const color = applyWorkspacePreset(prefs, 'color');
  const motion = applyWorkspacePreset(prefs, 'motion');
  assert.equal(editing.layout.panels.library, true);
  assert.equal(editing.layout.panels.color, false);
  assert.equal(color.layout.panels.color, true);
  assert.equal(color.layout.panels.library, false);
  assert.notDeepEqual(color.layout.order, editing.layout.order);
  assert.notDeepEqual(motion.layout.order, editing.layout.order);
  assert.ok(color.layout.sizes.timelineHeight < editing.layout.sizes.timelineHeight);
  assert.equal(color.activeWorkspace, 'color');
  // Presets preserve unrelated preferences.
  const custom = { ...prefs, uiScale: 1.25, autosaveIntervalSec: 60 };
  const applied = applyWorkspacePreset(custom, 'audio');
  assert.equal(applied.uiScale, 1.25);
  assert.equal(applied.autosaveIntervalSec, 60);
  assert.throws(() => applyWorkspacePreset(prefs, 'nope'), PreferencesError);
});

test('hostile preferences are rejected, never repaired', () => {
  const base = () => asRecord(defaultPreferences());
  const bad: [string, (p: Record<string, unknown>) => void][] = [
    ['unknown top field', (p) => { p.evil = 1; }],
    ['missing field', (p) => { delete p.uiScale; }],
    ['version 2', (p) => { p.version = 2; }],
    ['autosave too small', (p) => { p.autosaveIntervalSec = 5; }],
    ['autosave too large', (p) => { p.autosaveIntervalSec = 7200; }],
    ['autosave fractional', (p) => { p.autosaveIntervalSec = 30.5; }],
    ['uiScale huge', (p) => { p.uiScale = 4; }],
    ['uiScale NaN-ish string', (p) => { p.uiScale = '1'; }],
    ['reduceMotion not boolean', (p) => { p.reduceMotion = 'yes'; }],
    ['panel size huge', (p) => {
      (p.layout as Record<string, unknown>).sizes = {
        libraryWidth: 99999, inspectorWidth: 300, timelineHeight: 330, drawerHeight: 420,
      };
    }],
    ['unknown panel', (p) => {
      ((p.layout as Record<string, unknown>).panels as Record<string, unknown>).evil = true;
    }],
    ['all columns hidden', (p) => {
      const panels = (p.layout as Record<string, unknown>).panels as Record<string, unknown>;
      panels.library = panels.preview = panels.inspector = false;
    }],
    ['order duplicate', (p) => {
      (p.layout as Record<string, unknown>).order = ['library', 'library', 'preview'];
    }],
    ['dangling user workspace', (p) => { p.activeWorkspace = 'user:غير موجودة'; }],
    ['duplicate user workspace names', (p) => {
      const layout = (p.layout as Record<string, unknown>);
      p.userWorkspaces = [
        { name: 'مساحتي', layout }, { name: 'مساحتي', layout },
      ];
    }],
    ['bidi control in name', (p) => {
      p.userWorkspaces = [{ name: 'x\u202ey', layout: p.layout }];
    }],
    ['unknown shortcut command', (p) => {
      p.shortcuts = { 'evil.command': { code: 'KeyJ', mod: true, shift: false, alt: false } };
    }],
    ['reserved shortcut', (p) => {
      p.shortcuts = { 'project.save': { code: 'KeyW', mod: true, shift: false, alt: false } };
    }],
    ['bad binding code', (p) => {
      p.shortcuts = { 'project.save': { code: 'F13', mod: true, shift: false, alt: false } };
    }],
    ['binding extra field', (p) => {
      p.shortcuts = {
        'project.save': { code: 'KeyJ', mod: true, shift: false, alt: false, path: '/etc/passwd' },
      };
    }],
    ['effective shortcut conflict', (p) => {
      // Ctrl/Cmd+K already belongs to the command palette.
      p.shortcuts = { 'project.save': { code: 'KeyK', mod: true, shift: false, alt: false } };
    }],
  ];
  for (const [name, mutate] of bad) {
    const candidate = base();
    mutate(candidate);
    assert.throws(() => validatePreferences(candidate, OPTS), PreferencesError, name);
  }
  // __proto__ smuggled through JSON text.
  const proto = JSON.stringify(base()).replace(
    '"shortcuts":{}',
    '"shortcuts":{"__proto__.polluted":{"code":"KeyJ","mod":true,"shift":false,"alt":false}}',
  );
  assert.throws(() => parsePreferencesJson(proto, OPTS), PreferencesError);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  // Oversized and non-JSON payloads.
  assert.throws(() => parsePreferencesJson('x'.repeat(300 * 1024), OPTS), PreferencesError);
  assert.throws(() => parsePreferencesJson('{not json', OPTS), PreferencesError);
  assert.throws(() => parsePreferencesJson('[1,2,3]', OPTS), PreferencesError);
  // Round-trip through JSON text is lossless.
  const prefs = saveUserWorkspace(defaultPreferences(), 'مساحتي');
  assert.deepEqual(parsePreferencesJson(serializePreferences(prefs), OPTS), prefs);
});

test('user workspaces: save, apply, delete, reset, panel/size guards', () => {
  let prefs = applyWorkspacePreset(defaultPreferences(), 'color');
  prefs = withLayoutSizes(prefs, { libraryWidth: 400 });
  assert.equal(prefs.activeWorkspace, 'custom');
  prefs = saveUserWorkspace(prefs, 'ألواني');
  assert.equal(prefs.activeWorkspace, 'user:ألواني');
  const switched = applyWorkspacePreset(prefs, 'editing');
  const restored = applyUserWorkspace(switched, 'ألواني');
  assert.equal(restored.layout.panels.color, true);
  assert.equal(restored.layout.sizes.libraryWidth, 400);
  // Saving again under the same name replaces instead of duplicating.
  const replaced = saveUserWorkspace(restored, 'ألواني');
  assert.equal(replaced.userWorkspaces.length, 1);
  const deleted = deleteUserWorkspace(replaced, 'ألواني');
  assert.equal(deleted.userWorkspaces.length, 0);
  assert.equal(deleted.activeWorkspace, 'custom');
  assert.throws(() => deleteUserWorkspace(deleted, 'ألواني'), PreferencesError);
  assert.throws(() => saveUserWorkspace(deleted, '   '), PreferencesError);
  const reset = resetWorkspaceLayout(restored);
  assert.equal(reset.activeWorkspace, 'editing');
  assert.equal(reset.layout.panels.color, false);
  // Last visible column cannot be hidden; sizes are bounded.
  const oneColumn = withPanelVisibility(
    withPanelVisibility(defaultPreferences(), 'library', false),
    'inspector', false,
  );
  assert.throws(() => withPanelVisibility(oneColumn, 'preview', false), PreferencesError);
  assert.throws(() => withLayoutSizes(prefs, { timelineHeight: 5000 }), PreferencesError);
});

// ------------------------------------------------------------- commands
test('fuzzy search matches Arabic variants and English', () => {
  const ids = (q: string) => searchCommands(COMMAND_DEFINITIONS, q).map((h) => h.definition.id);
  assert.ok(ids('حفظ').includes('project.save'));
  assert.equal(ids('حِفظ')[0], 'project.save'); // diacritics ignored
  assert.ok(ids('مساحه اللون').includes('workspace.color')); // ة/ه folding
  assert.ok(ids('اعدادات').includes('app.settings')); // إ/ا folding
  assert.ok(ids('اختصارات').includes('app.shortcuts'));
  assert.ok(ids('export').includes('project.exportOpen'));
  assert.ok(ids('تصد').includes('project.exportOpen')); // subsequence/prefix
  assert.ok(ids('undo').includes('edit.undo'));
  assert.ok(ids('تراجع').includes('edit.undo'));
  assert.equal(ids('').length, Math.min(30, COMMAND_DEFINITIONS.length));
  assert.deepEqual(ids('zzzzqqqq'), []);
  // Exact title beats incidental keyword matches.
  assert.equal(ids('حفظ المشروع')[0], 'project.save');
});

test('every command definition has a real handler in the renderer', async () => {
  const main = await readFile(join(process.cwd(), 'src/renderer/main.ts'), 'utf8');
  for (const def of COMMAND_DEFINITIONS) {
    assert.ok(main.includes(`'${def.id}':`), `no handler for ${def.id}`);
  }
  const registry = new CommandRegistry(COMMAND_DEFINITIONS);
  assert.equal(registry.missingHandlers().length, COMMAND_DEFINITIONS.length);
  let ran = 0;
  for (const def of COMMAND_DEFINITIONS) registry.register(def.id, () => { ran += 1; });
  assert.deepEqual(registry.missingHandlers(), []);
  assert.equal(registry.execute('project.save'), true);
  assert.equal(ran, 1);
  assert.equal(registry.execute('no.such'), false);
  assert.throws(() => registry.register('project.save', () => undefined));
  assert.throws(() => registry.register('no.such', () => undefined));
  // Default bindings are conflict-free; Ctrl/Cmd+K is the palette.
  assert.deepEqual(findShortcutConflicts(COMMAND_DEFINITIONS, {}), []);
  const palette = COMMAND_DEFINITIONS.find((d) => d.id === 'app.commandPalette')!;
  assert.deepEqual(palette.defaultBinding,
    { code: 'KeyK', mod: true, shift: false, alt: false });
});

test('shortcut remapping works logically and conflicts are rejected', () => {
  const ev = (code: string, mods: Partial<{ ctrl: boolean; shift: boolean; alt: boolean }> = {}) => ({
    code, ctrlKey: mods.ctrl ?? false, metaKey: false,
    shiftKey: mods.shift ?? false, altKey: mods.alt ?? false,
  });
  // Default resolution.
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyS', { ctrl: true })), 'project.save');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyK', { ctrl: true })), 'app.commandPalette');
  // Remap save to Ctrl+J: new combo works, old one stops.
  const overrides = assignShortcut(COMMAND_DEFINITIONS, {}, 'project.save',
    { code: 'KeyJ', mod: true, shift: false, alt: false });
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, overrides, ev('KeyJ', { ctrl: true })), 'project.save');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, overrides, ev('KeyS', { ctrl: true })), null);
  // Cmd counts as mod too.
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, overrides,
    { code: 'KeyJ', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }),
  'project.save');
  // Conflict with an existing command is rejected with its identity.
  assert.throws(
    () => assignShortcut(COMMAND_DEFINITIONS, {}, 'project.save',
      { code: 'KeyO', mod: true, shift: false, alt: false }),
    (e: unknown) => e instanceof ShortcutConflictError
      && e.conflictingId === 'project.open',
  );
  // Reserved combos and unbinding.
  assert.throws(() => assignShortcut(COMMAND_DEFINITIONS, {}, 'project.save',
    { code: 'KeyW', mod: true, shift: false, alt: false }), PreferencesError);
  const unbound = assignShortcut(COMMAND_DEFINITIONS, {}, 'project.save', null);
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, unbound, ev('KeyS', { ctrl: true })), null);
  // Re-assigning the default removes the override; conflicts list stays empty.
  const restored = assignShortcut(COMMAND_DEFINITIONS, overrides, 'project.save',
    { code: 'KeyS', mod: true, shift: false, alt: false });
  assert.deepEqual(restored, {});
  assert.deepEqual(findShortcutConflicts(COMMAND_DEFINITIONS, overrides), []);
  assert.equal(formatBinding({ code: 'KeyK', mod: true, shift: false, alt: false }), 'Ctrl/Cmd+K');
  assert.equal(formatBinding(null), '—');
});

// ------------------------------------------------------------- diagnostics
test('diagnostic redaction strips paths and secrets, keeps versions', () => {
  const dirty = [
    'ffmpeg version 6.1.1 Copyright',
    'input /home/aseel/Videos/secret-project.mp4 failed',
    'output C:\\Users\\aseel\\Documents\\export.mp4',
    'home ~/projects/yous/settings.json',
    'contact aseel@example.com',
    'Authorization: Bearer abc.def.ghi',
    'api_key=sk-live-1234567890 token: hunter2',
    'jwt eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart',
    'hash 0123456789abcdef0123456789abcdef0123456789abcdef',
  ].join('\n');
  const clean = redactDiagnosticText(dirty);
  assert.ok(clean.includes('ffmpeg version 6.1.1'));
  for (const leak of ['aseel', 'secret-project', 'example.com', 'sk-live',
    'hunter2', 'eyJhbGci', '0123456789abcdef0123456789abcdef0123456789abcdef',
    '/home/', 'C:\\Users']) {
    assert.ok(!clean.includes(leak), `leaked: ${leak}`);
  }
  const report = buildDiagnosticReport({
    generatedAt: '2026-12-21T00:00:00Z', appVersion: '5.0.0',
    platform: 'linux', arch: 'x64', electronVersion: '45', chromeVersion: '140',
    nodeVersion: '22',
    ffmpeg: { available: true, version: '6.1.1', source: 'من PATH النظام' },
    ffprobe: { available: false, version: null, source: 'غير موجود' },
    updateState: 'غير مهيأ',
    cache: { proxyBytes: 10, proxyFiles: 1, analysisBytes: 0, analysisFiles: 0 },
    logLines: ['فتح /home/aseel/project.youspro'],
  });
  assert.ok(report.includes('6.1.1'));
  assert.ok(!report.includes('/home/aseel'));
});

// ------------------------------------------------------------- main store
test('settings store: round-trip, corrupt quarantine, hostile import', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yous-settings-'));
  const store = new SettingsStore(dir);
  const first = await store.load();
  assert.equal(first.recoveredFromCorrupt, false);
  assert.deepEqual(first.preferences, defaultPreferences());

  const saved = await store.save({ ...defaultPreferences(), uiScale: 1.2 });
  assert.equal(saved.uiScale, 1.2);
  const loaded = await store.load();
  assert.equal(loaded.preferences.uiScale, 1.2);
  await assert.rejects(
    store.save({ ...defaultPreferences(), uiScale: 9 } as Preferences),
    PreferencesError,
  );

  // Corrupt file: defaults + quarantined copy, no crash.
  await writeFile(join(dir, 'preferences.json'), '{broken', 'utf8');
  const recovered = await store.load();
  assert.equal(recovered.recoveredFromCorrupt, true);
  assert.deepEqual(recovered.preferences, defaultPreferences());
  const names = await readdir(dir);
  assert.ok(names.some((n) => n.startsWith('preferences.json.corrupt-')));

  // Import/export through files; hostile import rejected and not saved.
  const exportPath = join(dir, 'exported.json');
  await store.exportToFile(exportPath, { ...defaultPreferences(), autosaveIntervalSec: 60 });
  const imported = await store.importFromFile(exportPath);
  assert.equal(imported.autosaveIntervalSec, 60);
  const hostilePath = join(dir, 'hostile.json');
  const hostile = asRecord(defaultPreferences());
  hostile.evil = true;
  await writeFile(hostilePath, JSON.stringify(hostile), 'utf8');
  await assert.rejects(store.importFromFile(hostilePath), PreferencesError);
  assert.equal((await store.load()).preferences.autosaveIntervalSec, 60);
});

test('cache accounting and clearing are bounded and symlink-safe', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yous-cache-'));
  const outside = join(dir, 'outside.txt');
  await writeFile(outside, 'keep me', 'utf8');
  const cacheDir = join(dir, 'analysis');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(join(cacheDir, 'sub'), { recursive: true });
  await writeFile(join(cacheDir, 'a.bin'), Buffer.alloc(100));
  await writeFile(join(cacheDir, 'sub', 'b.bin'), Buffer.alloc(50));
  await symlink(outside, join(cacheDir, 'link.txt')).catch(() => undefined);
  const stats = await dirStats(cacheDir);
  assert.equal(stats.files, 2);
  assert.equal(stats.bytes, 150);
  const removed = await clearDirContents(cacheDir);
  assert.equal(removed, 2);
  assert.equal(await readFile(outside, 'utf8'), 'keep me');
  assert.deepEqual(await dirStats(cacheDir), { bytes: 0, files: 0 });
  assert.deepEqual(await dirStats(join(dir, 'missing')), { bytes: 0, files: 0 });
  assert.equal(parseCacheClearTarget('proxy'), 'proxy');
  assert.throws(() => parseCacheClearTarget('../../etc'));
  assert.throws(() => parseDiagnosticLines('nope'));
  assert.throws(() => parseDiagnosticLines(Array.from({ length: 201 }, () => 'x')));
  assert.equal(parseDiagnosticLines(['x'.repeat(900)])[0]!.length, 500);
});

test('diagnostics probe shape and honest update state', async () => {
  const ffmpeg = await probeToolVersion('ffmpeg');
  assert.ok(['path', 'missing'].includes(ffmpeg.source));
  if (ffmpeg.available) {
    assert.equal(ffmpeg.source, 'path');
    assert.ok(ffmpeg.version && ffmpeg.version.length > 0);
  } else {
    assert.equal(ffmpeg.version, null);
  }
  const update = updateStatus();
  assert.equal(update.state, 'not-configured');
  assert.ok(update.messageAr.includes('غير مهيأ'));
});

// ------------------------------------------------------------- wiring
test('phase-6 IPC channels are allowlisted and handled in main', async () => {
  const values = Object.values(CHANNELS);
  assert.equal(new Set(values).size, values.length, 'channel names unique');
  const main = await readFile(join(process.cwd(), 'src/main/main.ts'), 'utf8');
  for (const key of ['settingsGet', 'settingsSet', 'settingsImport',
    'settingsExport', 'settingsCacheStats', 'settingsCacheClear',
    'diagnosticsGet', 'diagnosticsExportLog', 'updateStatus'] as const) {
    assert.ok(main.includes(`ipcMain.handle(CHANNELS.${key}`), `handler ${key}`);
    assert.ok(main.includes(`guard(event, CHANNELS.${key})`), `guard ${key}`);
  }
});

test('every static button (incl. palette/settings) has a wired handler', async () => {
  const html = await readFile(join(process.cwd(), 'src/renderer/index.html'), 'utf8');
  const main = await readFile(join(process.cwd(), 'src/renderer/main.ts'), 'utf8');
  const ids = [...html.matchAll(/<button[^>]*\bid="([^"]+)"/g)].map((m) => m[1]!);
  for (const id of ids) {
    assert.ok(main.includes(`on('${id}'`) || main.includes(`byId<HTMLButtonElement>('${id}')`),
      `button #${id} has no handler wiring`);
  }
  for (const id of ['btn-palette-open', 'btn-settings-open', 'btn-settings-close']) {
    assert.ok(ids.includes(id), id);
  }
  // Accessibility scaffolding present in the static shell.
  for (const marker of ['id="sr-announcer"', 'aria-live="polite"',
    'id="workspace-bar"', 'role="tablist"', 'role="application"']) {
    assert.ok(html.includes(marker), marker);
  }
  const css = await readFile(join(process.cwd(), 'src/renderer/styles.css'), 'utf8');
  assert.ok(css.includes('prefers-reduced-motion'));
  assert.ok(css.includes(':focus-visible'));
});
