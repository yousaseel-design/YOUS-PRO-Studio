// YOUS-PRO Studio 5.4 — Lane A: start screen.
// New project (real), open project (real file dialog), recent projects with
// real thumbnails captured from the project itself, ready-made templates
// that really open, project search, autosave-recovery snapshots from
// projectStore (listRecovery/loadRecovery), and project info.
// Pure storage/filter helpers are DOM-free so node tests can import them.
// No stock imagery: a recent entry without a captured thumbnail gets a
// CSS gradient tile derived from its name, never a canned picture.
import type { Project } from '../core/model.js';
import type { TemplateData } from '../core/templates.js';
import type { RecoveryInfo } from '../shared/ipc.js';
import { iconElement55, setIconLabel55, type IconName55 } from './ui55-icons.js';

export interface RecentProject54 {
  projectId: string;
  name: string;
  fileName: string;
  savedAt: string; // ISO
  /** Data-URL thumbnail captured from the program canvas / first asset. */
  thumbDataUrl?: string;
  clips?: number;
  tracks?: number;
}

export interface ProjectInfo54 {
  name: string;
  sequences: number;
  tracks: number;
  clips: number;
  media: number;
  durationSec: number;
  modifiedAt: string;
}

export const RECENT_STORAGE_KEY = 'yous-recent-projects-v1';
export const START_SCREEN_SETTING_KEY = 'yous-start-screen-v1';
export const MAX_RECENTS = 8;
/** Thumbnails bigger than this are dropped instead of breaking storage. */
export const MAX_THUMB_DATA_URL = 120_000;

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function loadRecents(storage: StorageLike | null): RecentProject54[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: RecentProject54[] = [];
    for (const item of parsed.slice(0, MAX_RECENTS)) {
      if (typeof item !== 'object' || item === null) continue;
      const rec = item as Partial<RecentProject54>;
      if (typeof rec.projectId !== 'string' || typeof rec.name !== 'string') continue;
      out.push({
        projectId: rec.projectId,
        name: rec.name,
        fileName: typeof rec.fileName === 'string' ? rec.fileName : rec.name,
        savedAt: typeof rec.savedAt === 'string' ? rec.savedAt : new Date(0).toISOString(),
        thumbDataUrl: typeof rec.thumbDataUrl === 'string'
          && rec.thumbDataUrl.length <= MAX_THUMB_DATA_URL
          ? rec.thumbDataUrl : undefined,
        clips: typeof rec.clips === 'number' ? rec.clips : undefined,
        tracks: typeof rec.tracks === 'number' ? rec.tracks : undefined,
      });
    }
    return out;
  } catch { return []; }
}

export function saveRecents(
  storage: StorageLike | null, recents: RecentProject54[],
): RecentProject54[] {
  const kept = recents.slice(0, MAX_RECENTS);
  if (storage) {
    try { storage.setItem(RECENT_STORAGE_KEY, JSON.stringify(kept)); } catch { /* full: keep in memory */ }
  }
  return kept;
}

/** Newest first; same project id replaces the older entry. */
export function recordRecent(
  storage: StorageLike | null,
  recents: RecentProject54[], entry: RecentProject54,
): RecentProject54[] {
  const clean: RecentProject54 = {
    ...entry,
    thumbDataUrl: entry.thumbDataUrl && entry.thumbDataUrl.length <= MAX_THUMB_DATA_URL
      ? entry.thumbDataUrl : undefined,
  };
  const next = [clean, ...recents.filter((r) => r.projectId !== entry.projectId)];
  return saveRecents(storage, next);
}

export function removeRecent(
  storage: StorageLike | null,
  recents: RecentProject54[], projectId: string,
): RecentProject54[] {
  return saveRecents(storage, recents.filter((r) => r.projectId !== projectId));
}

export function filterRecents(
  recents: readonly RecentProject54[], query: string,
): RecentProject54[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...recents];
  return recents.filter((r) =>
    `${r.name} ${r.fileName}`.toLocaleLowerCase().includes(q));
}

export function filterTemplates(
  templates: readonly TemplateData[], query: string,
): TemplateData[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...templates];
  return templates.filter((t) =>
    `${t.name} ${t.category} ${t.description}`.toLocaleLowerCase().includes(q));
}

/** Real counts from the loaded project (no estimates). */
export function projectInfo54(project: Project): ProjectInfo54 {
  let tracks = 0;
  let clips = 0;
  let durationSec = 0;
  for (const seq of project.sequences) {
    tracks += seq.tracks.length;
    for (const track of seq.tracks) clips += track.clips.length;
    const fps = seq.fps.num / seq.fps.den;
    let frames = 0;
    for (const track of seq.tracks) {
      for (const clip of track.clips) {
        frames = Math.max(frames, clip.startFrame + (clip.sourceOut - clip.sourceIn));
      }
    }
    durationSec = Math.max(durationSec, fps > 0 ? frames / fps : 0);
  }
  return {
    name: project.name,
    sequences: project.sequences.length,
    tracks,
    clips,
    media: project.mediaPool.length,
    durationSec,
    modifiedAt: project.modifiedAt,
  };
}

/** Newest snapshot first. */
export function sortRecovery(
  items: readonly RecoveryInfo[],
): RecoveryInfo[] {
  return [...items].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export function showStartScreenOnStartup(storage: StorageLike | null): boolean {
  if (!storage) return true;
  try { return storage.getItem(START_SCREEN_SETTING_KEY) !== '0'; } catch { return true; }
}

// ------------------------------------------------------------- rendering
export interface StartScreenHost {
  newProject(): void;
  openProject(): Promise<void>;
  /** Open a recent entry: the current project enters directly; otherwise
   * the real file dialog opens (no open-by-path IPC exists in 5.3). */
  openRecent(entry: RecentProject54): void;
  removeRecentEntry(projectId: string): void;
  clearRecents(): void;
  openTemplate(template: TemplateData): void;
  listRecovery(): Promise<RecoveryInfo[]>;
  loadRecovery(projectId: string): Promise<void>;
  discardRecovery(projectId: string): Promise<void>;
  getTemplates(): TemplateData[];
  getCurrentProjectInfo(): ProjectInfo54;
  getCurrentProjectId(): string;
  onEnterWorkspace(): void;
  status(message: string, isError?: boolean): void;
}

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K, className?: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function btn(
  text: string, title: string, onClick: () => void, className?: string,
  icon?: IconName55,
): HTMLButtonElement {
  const b = makeEl('button', className, text);
  b.type = 'button';
  if (icon) setIconLabel55(b, icon, text, 15);
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', onClick);
  return b;
}

/** Deterministic gradient hue from a name (visual tile, not an image). */
export function tileHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return hash % 360;
}

/** Empty state with a real icon (5.5), never an emoji placeholder. */
function emptyNote55(icon: IconName55, text: string): HTMLElement {
  const note = makeEl('div', 'empty-note empty55');
  note.append(iconElement55(icon, 26), makeEl('span', undefined, text));
  return note;
}

/**
 * Programmatic template preview (5.5): a small canvas scene derived from
 * the template's category/name — gradient backdrop, title bars and a
 * timeline strip — so every template card shows a visual, not initials.
 */
export function templatePreview55(template: TemplateData): HTMLCanvasElement {
  const canvas = makeEl('canvas', 'start55-template-canvas');
  canvas.width = 480;
  canvas.height = 270;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const hue = tileHue(template.category + template.name);
  const grad = ctx.createLinearGradient(0, 0, 480, 270);
  grad.addColorStop(0, `hsl(${hue} 62% 30%)`);
  grad.addColorStop(1, `hsl(${(hue + 70) % 360} 62% 14%)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 480, 270);
  const glow = ctx.createRadialGradient(360, 60, 10, 360, 60, 220);
  glow.addColorStop(0, 'rgba(255,255,255,.35)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 480, 270);
  // Title block (bars stand in for the template's headline text).
  ctx.fillStyle = 'rgba(255,255,255,.92)';
  ctx.beginPath();
  ctx.roundRect(36, 84, 250, 26, 8);
  ctx.roundRect(36, 122, 170, 16, 8);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.55)';
  ctx.beginPath();
  ctx.roundRect(36, 150, 205, 12, 6);
  ctx.fill();
  // Play mark.
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  ctx.beginPath();
  ctx.moveTo(398, 92);
  ctx.lineTo(398, 140);
  ctx.lineTo(440, 116);
  ctx.closePath();
  ctx.fill();
  // Timeline strip with clips.
  ctx.fillStyle = 'rgba(8,10,18,.72)';
  ctx.fillRect(0, 222, 480, 48);
  const clipColors = ['#7c5cff', '#3d7bff', '#00c2a8', '#ffb340'];
  let x = 18;
  for (let i = 0; i < 5; i++) {
    const w = 58 + ((hue + i * 37) % 46);
    ctx.fillStyle = clipColors[i % clipColors.length]!;
    ctx.beginPath();
    ctx.roundRect(x, 234, w, 24, 6);
    ctx.fill();
    x += w + 10;
  }
  return canvas;
}

export class StartScreen54 {
  private root: HTMLElement;
  private host: StartScreenHost;
  private recents: RecentProject54[];
  private recovery: RecoveryInfo[] = [];
  private recoveryLoaded = false;
  private query = '';

  constructor(root: HTMLElement, host: StartScreenHost, storage: StorageLike | null) {
    this.root = root;
    this.host = host;
    this.recents = loadRecents(storage);
    const search = root.querySelector<HTMLInputElement>('#start-search');
    search?.addEventListener('input', () => {
      this.query = search.value;
      this.renderLists();
    });
    const toggle = root.querySelector<HTMLInputElement>('#start-show-on-startup');
    if (toggle) {
      toggle.checked = showStartScreenOnStartup(storage);
      toggle.addEventListener('change', () => {
        try {
          storage?.setItem(START_SCREEN_SETTING_KEY, toggle.checked ? '1' : '0');
        } catch { /* ignore */ }
      });
    }
  }

  get visible(): boolean { return !this.root.hidden; }

  show(): void {
    this.root.hidden = false;
    void this.refresh();
  }

  hide(): void {
    this.root.hidden = true;
    this.host.onEnterWorkspace();
  }

  recordRecent(entry: RecentProject54, storage: StorageLike | null): void {
    this.recents = recordRecent(storage, this.recents, entry);
    this.renderLists();
  }

  removeRecent(projectId: string, storage: StorageLike | null): void {
    this.recents = removeRecent(storage, this.recents, projectId);
    this.renderLists();
  }

  clearRecents(storage: StorageLike | null): void {
    this.recents = saveRecents(storage, []);
    this.renderLists();
    this.host.status('مُسحت قائمة المشاريع الأخيرة');
  }

  async refresh(): Promise<void> {
    this.renderInfo();
    this.renderLists();
    try {
      this.recovery = sortRecovery(await this.host.listRecovery());
      this.recoveryLoaded = true;
    } catch {
      this.recovery = [];
      this.recoveryLoaded = false;
    }
    this.renderRecovery();
  }

  private renderInfo(): void {
    const info = this.host.getCurrentProjectInfo();
    const box = this.root.querySelector<HTMLElement>('#start-info-body');
    if (!box) return;
    box.replaceChildren();
    const rows: [string, string][] = [
      ['الاسم', info.name],
      ['التسلسلات', String(info.sequences)],
      ['المسارات', String(info.tracks)],
      ['المقاطع', String(info.clips)],
      ['الوسائط', String(info.media)],
      ['المدة', info.durationSec > 0 ? `${Math.round(info.durationSec)} ث` : '—'],
      ['آخر تعديل', info.modifiedAt ? new Date(info.modifiedAt).toLocaleString('ar') : '—'],
    ];
    for (const [label, value] of rows) {
      const row = makeEl('div', 'kv');
      row.append(makeEl('span', undefined, label), makeEl('b', undefined, value));
      box.append(row);
    }
  }

  private renderLists(): void {
    this.renderRecents();
    this.renderTemplates();
  }

  private renderRecents(): void {
    const list = this.root.querySelector<HTMLElement>('#recent-list');
    if (!list) return;
    const shown = filterRecents(this.recents, this.query);
    list.replaceChildren();
    if (shown.length === 0) {
      list.append(emptyNote55('film', this.recents.length === 0
        ? 'لا مشاريع أخيرة بعد — افتح مشروعاً أو احفظ مشروعاً ليظهر هنا.'
        : 'لا مشاريع مطابقة للبحث.'));
      return;
    }
    const currentId = this.host.getCurrentProjectId();
    for (const entry of shown) {
      const card = makeEl('article', 'start54-recent start55-card');
      const thumb = makeEl('div', 'start54-thumb start55-thumb');
      if (entry.thumbDataUrl) {
        const img = makeEl('img');
        img.src = entry.thumbDataUrl;
        img.alt = '';
        thumb.append(img);
      } else {
        thumb.style.background =
          `linear-gradient(135deg, hsl(${tileHue(entry.name)} 55% 32%), hsl(${(tileHue(entry.name) + 60) % 360} 55% 18%))`;
        thumb.append(makeEl('span', 'start54-thumb-initials',
          entry.name.trim().slice(0, 2) || '؟'));
      }
      const body = makeEl('div', 'start54-recent-body');
      body.append(
        makeEl('div', 'start54-recent-name', entry.name),
        makeEl('div', 'muted', entry.fileName),
        makeEl('div', 'muted', new Date(entry.savedAt).toLocaleString('ar')
          + (entry.clips !== undefined ? ` · ${entry.clips} مقطع` : '')),
      );
      const openBtn = btn(
        entry.projectId === currentId ? 'متابعة' : 'فتح',
        entry.projectId === currentId
          ? 'هذا المشروع مفتوح حالياً — الدخول إلى مساحة العمل'
          : 'فتح المشروع عبر حوار اختيار الملف (يُطلب ملف المشروع)',
        () => this.host.openRecent(entry),
        'primary54', 'play',
      );
      const removeBtn = btn('إزالة', 'إزالة من قائمة المشاريع الأخيرة', () => {
        this.host.removeRecentEntry(entry.projectId);
      }, undefined, 'trash');
      const actions = makeEl('div', 'start54-recent-actions');
      actions.append(openBtn, removeBtn);
      body.append(actions);
      card.append(thumb, body);
      list.append(card);
    }
  }

  private renderTemplates(): void {
    const list = this.root.querySelector<HTMLElement>('#start-templates');
    if (!list) return;
    const shown = filterTemplates(this.host.getTemplates(), this.query);
    list.replaceChildren();
    if (shown.length === 0) {
      list.append(emptyNote55('layout', 'لا قوالب مطابقة للبحث.'));
      return;
    }
    for (const template of shown) {
      const card = makeEl('article', 'start54-template start55-card');
      const tile = makeEl('div', 'start54-thumb start55-thumb');
      tile.append(templatePreview55(template));
      card.append(tile);
      card.append(makeEl('div', 'start54-template-name', template.name));
      card.append(makeEl('div', 'muted', `${template.category} · ${template.description}`));
      card.append(btn('فتح القالب', `إنشاء مشروع من قالب «${template.name}» عند المؤشر`,
        () => this.host.openTemplate(template), 'primary54', 'layout'));
      list.append(card);
    }
  }

  private renderRecovery(): void {
    const list = this.root.querySelector<HTMLElement>('#start-recovery');
    if (!list) return;
    list.replaceChildren();
    if (!this.recoveryLoaded) {
      list.append(emptyNote55('warning', 'الاسترداد غير متاح في وضع المتصفح.'));
      return;
    }
    if (this.recovery.length === 0) {
      list.append(emptyNote55('check', 'لا لقطات استرداد — كل شيء محفوظ.'));
      return;
    }
    for (const item of this.recovery) {
      const row = makeEl('div', 'start54-recovery-row');
      row.append(makeEl('span', undefined,
        `«${item.projectName}» — ${new Date(item.savedAt).toLocaleString('ar')}`));
      row.append(btn('استرجاع', 'فتح لقطة الاسترداد هذه', () => {
        void this.host.loadRecovery(item.projectId).then(() => this.refresh());
      }, 'primary54', 'history'));
      row.append(btn('تجاهل', 'حذف لقطة الاسترداد هذه', () => {
        void this.host.discardRecovery(item.projectId).then(() => this.refresh());
      }, undefined, 'trash'));
      list.append(row);
    }
  }
}
