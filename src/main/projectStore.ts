import { promises as fs } from 'node:fs';
import path from 'node:path';
import { APP_VERSION, type Project } from '../core/model.js';
import { validateProject } from '../core/validate.js';
import { createZip, readZip } from './zip.js';

export const PROJECT_FORMAT = 'youspro';
export const PROJECT_FORMAT_VERSION = 1;
export const MAX_PROJECT_FILE_BYTES = 64 * 1024 * 1024;

export interface ProjectMeta {
  format: string;
  formatVersion: number;
  app: string;
  appVersion: string;
  savedAt: string;
  projectId: string;
  projectName: string;
}

export function serializeProject(project: Project, appVersion = APP_VERSION): Buffer {
  const valid = validateProject(project);
  const meta: ProjectMeta = {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_FORMAT_VERSION,
    app: 'YOUS-PRO Studio',
    appVersion,
    savedAt: new Date().toISOString(),
    projectId: valid.id,
    projectName: valid.name,
  };
  return createZip([
    { name: 'meta.json', data: Buffer.from(JSON.stringify(meta, null, 2), 'utf8') },
    { name: 'project.json', data: Buffer.from(JSON.stringify(valid, null, 2), 'utf8') },
  ]);
}

export function deserializeProject(buffer: Buffer): { project: Project; meta: ProjectMeta } {
  if (buffer.length > MAX_PROJECT_FILE_BYTES) throw new Error('project file too large');
  const entries = readZip(buffer);
  const metaBuf = entries.get('meta.json');
  const projectBuf = entries.get('project.json');
  if (!metaBuf || !projectBuf) throw new Error('not a .youspro project (missing meta.json/project.json)');
  let meta: unknown;
  let rawProject: unknown;
  try { meta = JSON.parse(metaBuf.toString('utf8')); } catch { throw new Error('corrupt meta.json in project file'); }
  try { rawProject = JSON.parse(projectBuf.toString('utf8')); } catch { throw new Error('corrupt project.json in project file'); }
  if (typeof meta !== 'object' || meta === null) throw new Error('invalid project metadata');
  const m = meta as Record<string, unknown>;
  if (m.format !== PROJECT_FORMAT) throw new Error('not a .youspro project (bad format marker)');
  if (m.formatVersion !== PROJECT_FORMAT_VERSION) throw new Error(`unsupported .youspro format version: ${String(m.formatVersion)}`);
  const project = validateProject(rawProject);
  if (m.projectId !== project.id) throw new Error('project metadata id does not match project.json');
  return { project, meta: m as unknown as ProjectMeta };
}

/** Atomic write: tmp file in same directory + fsync + rename. Rotates .bak copies. */
export async function atomicWriteFile(targetPath: string, data: Buffer, bakCount = 5): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.tmp`);
  const handle = await fs.open(tmp, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    // Rotate backups before replacing: .bak5 <- .bak4 ... .bak1 <- current
    if (bakCount > 0) {
      for (let i = bakCount; i >= 2; i--) {
        await fs.rename(`${targetPath}.bak${i - 1}`, `${targetPath}.bak${i}`).catch(() => undefined);
      }
      await fs.copyFile(targetPath, `${targetPath}.bak1`).catch(() => undefined);
    }
    await fs.rename(tmp, targetPath);
  } catch (err) {
    await fs.unlink(tmp).catch(() => undefined);
    throw err;
  }
  // fsync directory so the rename itself is durable (best effort on Windows).
  try {
    const dirHandle = await fs.open(dir, 'r');
    try { await dirHandle.sync(); } finally { await dirHandle.close(); }
  } catch { /* directory fsync unsupported on some platforms */ }
}

export async function saveProjectToFile(targetPath: string, project: Project): Promise<void> {
  await atomicWriteFile(targetPath, serializeProject(project));
}

export async function loadProjectFromFile(targetPath: string): Promise<{ project: Project; meta: ProjectMeta }> {
  const stat = await fs.stat(targetPath);
  if (!stat.isFile()) throw new Error('project path is not a file');
  if (stat.size > MAX_PROJECT_FILE_BYTES) throw new Error('project file too large');
  return deserializeProject(await fs.readFile(targetPath));
}

// ------------------------------------------------------------- recovery

export interface RecoverySnapshotInfo {
  projectId: string;
  projectName: string;
  savedAt: string;
  sizeBytes: number;
  filePath: string;
}

const MAX_RECOVERY_SNAPSHOTS = 10;

export class RecoveryStore {
  constructor(private readonly rootDir: string) {}

  private dirFor(projectId: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(projectId)) throw new Error('invalid project id for recovery');
    return path.join(this.rootDir, projectId);
  }

  async write(project: Project): Promise<string> {
    const dir = this.dirFor(project.id);
    await fs.mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(dir, `snapshot-${stamp}.youspro`);
    await atomicWriteFile(file, serializeProject(project), 0);
    // Prune old snapshots.
    const files = (await fs.readdir(dir)).filter((f) => f.startsWith('snapshot-')).sort();
    while (files.length > MAX_RECOVERY_SNAPSHOTS) {
      const old = files.shift()!;
      await fs.unlink(path.join(dir, old)).catch(() => undefined);
    }
    return file;
  }

  async list(): Promise<RecoverySnapshotInfo[]> {
    let projectDirs: string[];
    try { projectDirs = await fs.readdir(this.rootDir); } catch { return []; }
    const out: RecoverySnapshotInfo[] = [];
    for (const dirName of projectDirs) {
      if (!/^[0-9a-f-]{36}$/i.test(dirName)) continue;
      const dir = path.join(this.rootDir, dirName);
      let files: string[];
      try { files = (await fs.readdir(dir)).filter((f) => f.startsWith('snapshot-')).sort(); } catch { continue; }
      const latest = files[files.length - 1];
      if (!latest) continue;
      const filePath = path.join(dir, latest);
      try {
        const stat = await fs.stat(filePath);
        const { project, meta } = deserializeProject(await fs.readFile(filePath));
        out.push({
          projectId: project.id, projectName: project.name,
          savedAt: meta.savedAt, sizeBytes: stat.size, filePath,
        });
      } catch { /* corrupt snapshot is skipped, never offered */ }
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async load(projectId: string): Promise<{ project: Project; savedAt: string } | null> {
    const infos = await this.list();
    const info = infos.find((i) => i.projectId === projectId);
    if (!info) return null;
    const { project, meta } = await loadProjectFromFile(info.filePath);
    return { project, savedAt: meta.savedAt };
  }

  async discard(projectId: string): Promise<boolean> {
    const dir = this.dirFor(projectId);
    try {
      await fs.rm(dir, { recursive: true, force: true });
      return true;
    } catch { return false; }
  }
}
