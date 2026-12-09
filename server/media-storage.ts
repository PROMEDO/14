/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Durable storage for images uploaded at runtime (dashboard media studio, menu importer).
 *
 * Hostinger runs the app from `hbuilds/current/nodejs`, and every deploy switches
 * `current` to a brand-new version folder. Files written under the app folder
 * (`public/uploads/media`) were therefore left behind on each deploy and their
 * URLs started returning 404. Uploads now go to:
 *   1. a folder outside the version folders (`<domain>/menuplus-media`, or MEDIA_STORAGE_DIR), and
 *   2. a backup copy in the database (`media_files/<id>`), used to restore a missing file.
 * Public URLs stay `/uploads/media/<id>.<ext>`.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import {
  deleteInternalStoreItem,
  evictBlobFromCache,
  getInternalStoreItem,
  setInternalStoreItem,
} from './db/store.ts';

async function readBackup(fileId: string): Promise<{ ext?: string; dataBase64?: string } | null> {
  const key = `media_files/${fileId}`;
  const val = await getInternalStoreItem<{ ext?: string; dataBase64?: string }>(key, { force: true }).catch(
    () => null
  );
  evictBlobFromCache(key);
  return val;
}

async function writeBackup(fileId: string, ext: string, buf: Buffer): Promise<void> {
  const key = `media_files/${fileId}`;
  await setInternalStoreItem(key, {
    ext,
    mime: MIME_BY_EXT[ext] || 'image/jpeg',
    dataBase64: buf.toString('base64'),
    at: Date.now(),
  });
  evictBlobFromCache(key);
}

export const MEDIA_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif'] as const;
const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};
const MEDIA_FILE_RE = /^([a-zA-Z0-9_-]{4,80})\.(jpg|jpeg|png|webp|gif)$/i;
/** Backups larger than this are skipped (the disk copy still exists). */
const MAX_DB_BACKUP_BYTES = 3 * 1024 * 1024;

/** Media folder inside the running app (lost on Hostinger deploys; still read for older files). */
export function getAppLocalMediaDir(): string {
  return path.resolve(process.cwd(), 'public', 'uploads', 'media');
}

function realCwd(): string {
  try {
    return fs.realpathSync(process.cwd());
  } catch {
    return process.cwd();
  }
}

/** `/home/u/domains/site` when running from `/home/u/domains/site/hbuilds/<version>/nodejs`. */
function hostingerDomainRoot(): string | null {
  for (const candidate of [process.cwd(), realCwd()]) {
    const parts = candidate.split(path.sep);
    const idx = parts.lastIndexOf('hbuilds');
    if (idx > 0) return parts.slice(0, idx).join(path.sep) || path.sep;
  }
  return null;
}

let resolvedDir: string | null = null;

/** Folder that survives deploys. Falls back to the app folder when nothing better is writable. */
export function getPersistentMediaDir(): string {
  if (resolvedDir) return resolvedDir;
  const fromEnv = String(process.env.MEDIA_STORAGE_DIR || '').trim();
  const domainRoot = hostingerDomainRoot();
  const candidates = [
    fromEnv ? path.resolve(fromEnv) : '',
    domainRoot ? path.join(domainRoot, 'menuplus-media') : '',
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      resolvedDir = dir;
      return dir;
    } catch (err) {
      console.warn(`[MEDIA] Cannot use ${dir}: ${(err as Error)?.message || err}`);
    }
  }
  resolvedDir = getAppLocalMediaDir();
  fs.mkdirSync(resolvedDir, { recursive: true });
  return resolvedDir;
}

/** Folders holding the same media files from older app versions (Hostinger keeps previous builds). */
function previousVersionMediaDirs(): string[] {
  const domainRoot = hostingerDomainRoot();
  if (!domainRoot) return [];
  const hbuilds = path.join(domainRoot, 'hbuilds');
  const out: string[] = [];
  try {
    for (const entry of fs.readdirSync(hbuilds, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const dir = path.join(hbuilds, entry.name, 'nodejs', 'public', 'uploads', 'media');
      if (fs.existsSync(dir)) out.push(dir);
    }
  } catch {
    // no access to the builds folder
  }
  return out;
}

function safeJoin(dir: string, fileName: string): string | null {
  const full = path.resolve(dir, fileName);
  return full.startsWith(dir + path.sep) ? full : null;
}

/** Writes the image to the durable folder and keeps a database backup copy. */
export async function saveMediaFile(
  fileId: string,
  ext: string,
  buf: Buffer
): Promise<{ url: string; diskPath: string }> {
  const cleanExt = String(ext || 'jpg').toLowerCase();
  const fileName = `${fileId}.${cleanExt}`;
  if (!MEDIA_FILE_RE.test(fileName)) throw new Error('invalid media file name');
  const dir = getPersistentMediaDir();
  const diskPath = safeJoin(dir, fileName);
  if (!diskPath) throw new Error('invalid media path');
  await fs.promises.writeFile(diskPath, buf);
  if (buf.length <= MAX_DB_BACKUP_BYTES) {
    await writeBackup(fileId, cleanExt, buf).catch((err) =>
      console.warn('[MEDIA] DB backup failed for', fileId, (err as Error)?.message || err)
    );
  }
  return { url: `/uploads/media/${fileName}`, diskPath };
}

/** Finds a media file on disk (durable folder, app folder), or restores it from the DB backup. */
export async function locateMediaFile(fileName: string): Promise<string | null> {
  const m = MEDIA_FILE_RE.exec(fileName);
  if (!m) return null;
  const persistentDir = getPersistentMediaDir();
  for (const dir of [persistentDir, getAppLocalMediaDir()]) {
    const p = safeJoin(dir, fileName);
    if (p && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  const stored = await readBackup(m[1]);
  if (!stored?.dataBase64) return null;
  const restored = safeJoin(persistentDir, fileName);
  if (!restored) return null;
  await fs.promises.writeFile(restored, Buffer.from(stored.dataBase64, 'base64'));
  console.log(`[MEDIA] Restored ${fileName} from database backup`);
  return restored;
}

/** Removes a media file everywhere (disk copies + DB backup). */
export async function deleteMediaFile(fileId: string): Promise<boolean> {
  let removed = false;
  for (const dir of [getPersistentMediaDir(), getAppLocalMediaDir()]) {
    for (const ext of MEDIA_EXTS) {
      const p = safeJoin(dir, `${fileId}.${ext}`);
      if (p && fs.existsSync(p)) {
        fs.unlinkSync(p);
        removed = true;
      }
    }
  }
  await deleteInternalStoreItem(`media_files/${fileId}`).catch(() => {});
  return removed;
}

/** Client field listing studio URLs the owner deleted on purpose (never stored). */
export const MEDIA_LIBRARY_REMOVED_FIELD = '_mediaLibraryRemovedUrls';
const MAX_MEDIA_LIBRARY_ENTRIES = 1500;

type MediaLibraryEntry = { id?: unknown; name?: unknown; url?: unknown; createdAt?: unknown };

function mediaEntryUrl(entry: unknown): string {
  return entry && typeof entry === 'object' ? String((entry as MediaLibraryEntry).url || '').trim() : '';
}

/**
 * A restaurant save carries the device's own copy of the studio list (`mediaLibrary`).
 * When another device uploaded images meanwhile, that copy is stale and used to erase them.
 * Keep every stored entry unless this save explicitly removes its URL.
 */
export function mergeRestaurantMediaLibrary(
  incoming: Record<string, unknown>,
  existing: Record<string, unknown> | undefined
): Record<string, unknown> {
  const rawRemoved = incoming[MEDIA_LIBRARY_REMOVED_FIELD];
  const removed = new Set(
    (Array.isArray(rawRemoved) ? rawRemoved : [])
      .slice(0, 500)
      .map((u) => String(u || '').trim())
      .filter(Boolean)
  );
  const next: Record<string, unknown> = { ...incoming };
  delete next[MEDIA_LIBRARY_REMOVED_FIELD];

  const existingList = Array.isArray(existing?.mediaLibrary) ? (existing!.mediaLibrary as unknown[]) : [];
  if (!('mediaLibrary' in incoming)) {
    if (existingList.length > 0) next.mediaLibrary = existingList.filter((e) => !removed.has(mediaEntryUrl(e)));
    return next;
  }
  const incomingList = Array.isArray(incoming.mediaLibrary) ? (incoming.mediaLibrary as unknown[]) : [];
  const seen = new Set<string>();
  const merged: unknown[] = [];
  for (const entry of [...incomingList, ...existingList]) {
    const url = mediaEntryUrl(entry);
    if (!url || seen.has(url) || removed.has(url)) continue;
    seen.add(url);
    merged.push(entry);
  }
  merged.sort(
    (a, b) => (Number((b as MediaLibraryEntry).createdAt) || 0) - (Number((a as MediaLibraryEntry).createdAt) || 0)
  );
  next.mediaLibrary = merged.slice(0, MAX_MEDIA_LIBRARY_ENTRIES);
  return next;
}

/** Express handler for `GET /uploads/media/:file` (before the static `/uploads` folders). */
export function serveMediaFileMiddleware() {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const fileName = path.posix.basename(String(req.path || ''));
    const m = MEDIA_FILE_RE.exec(fileName);
    if (!m) return next();
    try {
      const filePath = await locateMediaFile(fileName);
      if (!filePath) return next();
      res.setHeader('Content-Type', MIME_BY_EXT[m[2].toLowerCase()] || 'image/jpeg');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.sendFile(filePath);
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * Startup: copy media files from the app folder and from older version folders into the
 * durable folder, and back up to the database any file that has no backup yet.
 */
export async function migrateMediaToPersistentStorage(): Promise<{ copied: number; backedUp: number; dir: string }> {
  const dir = getPersistentMediaDir();
  let copied = 0;
  let backedUp = 0;
  const sources = [getAppLocalMediaDir(), ...previousVersionMediaDirs()].filter(
    (d, i, arr) => path.resolve(d) !== path.resolve(dir) && arr.indexOf(d) === i
  );
  for (const src of sources) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(src);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!MEDIA_FILE_RE.test(name)) continue;
      const target = safeJoin(dir, name);
      const from = safeJoin(src, name);
      if (!target || !from || fs.existsSync(target)) continue;
      try {
        fs.copyFileSync(from, target);
        copied += 1;
      } catch {
        // unreadable source file
      }
    }
  }
  try {
    for (const name of fs.readdirSync(dir)) {
      const m = MEDIA_FILE_RE.exec(name);
      if (!m) continue;
      const existing = await readBackup(m[1]);
      if (existing?.dataBase64) continue;
      const buf = await fs.promises.readFile(path.join(dir, name));
      if (buf.length > MAX_DB_BACKUP_BYTES) continue;
      await writeBackup(m[1], m[2].toLowerCase(), buf);
      backedUp += 1;
    }
  } catch (err) {
    console.warn('[MEDIA] Backup pass failed:', (err as Error)?.message || err);
  }
  return { copied, backedUp, dir };
}
