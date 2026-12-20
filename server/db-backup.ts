/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * «النسخ الاحتياطي»: a full copy of the platform data (everything in MySQL except
 * login sessions, one-time codes and image blobs — images already live in their
 * own durable folder) saved as a gzip JSON file.
 *
 *  - Files go to a folder that survives deploys (`<domain>/menuplus-backups`, or BACKUP_STORAGE_DIR).
 *  - Once a day (Iraq time, after the chosen hour) a copy is made, the oldest beyond «keep» are removed,
 *    and the file is sent to the admin's Telegram (same target as the admin notices, unless set here).
 *  - A failed run sends a Telegram alert.
 *  - Restore: the whole platform, or one restaurant (its record, branches, categories and items).
 *    Every restore first saves a «قبل الاسترجاع» copy, so it can be undone.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import {
  applyChanges,
  exportAllFromStore,
  getInternalStoreItem,
  markAuthorizedSubdomainWrite,
  readAll,
  setInternalStoreItem,
} from './db/store.ts';
import { getAdminNoticesConfig } from './admin-notices.ts';
import { PRIMARY_PLATFORM_OWNER_PHONE } from './platform-constants.ts';
import { sendTelegramDocumentToTarget, sendTelegramTestMessage } from './telegram-otp.ts';

const CFG_KEY = 'backup_cfg/main';
const STATE_KEY = 'backup_state/main';
const FORMAT = 'menuplus-backup';
const FILE_RE = /^menuplus-backup-(\d{4}-\d{2}-\d{2})-(\d{4})(?:-(auto|manual|pre-restore|upload))?\.json\.gz$/;
/** Telegram bots may send files up to 50 MB. */
const TELEGRAM_MAX_BYTES = 49 * 1024 * 1024;
const IRAQ_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Short-lived or machine-only keys that must not be copied or restored. */
const SKIP_PREFIXES = [
  'telegram_otp_sessions/',
  'telegram_pending_start/',
  'telegram_msg_lock/',
  'user_sessions/',
  'dev_agent_sessions/',
  'dev_agent_backups/',
  'web_push_expiry_sent/',
  'media_files/',
  'custom_font_files/',
  'backup_state/',
  'backup_link_tokens/',
  'settings/telegram_poll_state',
];

export type BackupKind = 'auto' | 'manual' | 'pre-restore' | 'upload';

export interface BackupConfig {
  enabled: boolean;
  /** Iraq-time hour (0-23) after which the daily copy is made. */
  hour: number;
  /** How many files to keep (older ones are deleted). */
  keep: number;
  sendTelegram: boolean;
  /** Phone or chat id; empty = the admin notices target. */
  target: string;
  /** Chat linked with the «ربط تيليجرامي» button (/start bkp_… in the bot); used before any phone. */
  linkedChatId?: string;
  linkedName?: string;
  linkedAt?: number;
}

export interface BackupState {
  lastDay?: string;
  lastAt?: number;
  lastOk?: boolean;
  lastError?: string;
  lastFile?: string;
  lastSize?: number;
  lastTelegram?: 'sent' | 'skipped' | 'failed' | 'too_big' | 'no_target';
  lastTelegramError?: string;
  claim?: { token: string; day: string; at: number };
}

export interface BackupFileInfo {
  name: string;
  size: number;
  at: number;
  kind: BackupKind;
}

export interface BackupSummary {
  restaurants: number;
  branches: number;
  items: number;
  categories: number;
  orders: number;
  accounts: number;
  keys: number;
}

interface BackupPayload {
  format: string;
  version: number;
  createdAt: number;
  kind: BackupKind;
  build?: string;
  summary: BackupSummary;
  data: Record<string, unknown>;
}

const DEFAULT_CFG: BackupConfig = { enabled: true, hour: 4, keep: 14, sendTelegram: true, target: '' };

export function normalizeBackupConfig(raw: unknown): BackupConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const hour = Math.round(Number(r.hour));
  const keep = Math.round(Number(r.keep));
  return {
    enabled: r.enabled !== false,
    hour: Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_CFG.hour,
    keep: Number.isFinite(keep) ? Math.min(60, Math.max(3, keep)) : DEFAULT_CFG.keep,
    sendTelegram: r.sendTelegram !== false,
    target: String(r.target || '').trim().slice(0, 40),
    ...(r.linkedChatId ? { linkedChatId: String(r.linkedChatId).slice(0, 32) } : {}),
    ...(r.linkedName ? { linkedName: String(r.linkedName).slice(0, 80) } : {}),
    ...(Number(r.linkedAt) > 0 ? { linkedAt: Number(r.linkedAt) } : {}),
  };
}

export async function getBackupConfig(): Promise<BackupConfig> {
  const raw = await getInternalStoreItem<BackupConfig>(CFG_KEY, { force: true }).catch(() => null);
  return normalizeBackupConfig(raw);
}

/** Saves the page settings; the linked Telegram chat is kept unless `unlinkTelegram` is sent. */
export async function saveBackupConfig(raw: unknown): Promise<BackupConfig> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const prev = await getBackupConfig();
  const cfg = normalizeBackupConfig({
    ...r,
    linkedChatId: r.unlinkTelegram === true ? '' : prev.linkedChatId,
    linkedName: r.unlinkTelegram === true ? '' : prev.linkedName,
    linkedAt: r.unlinkTelegram === true ? 0 : prev.linkedAt,
  });
  await setInternalStoreItem(CFG_KEY, cfg);
  return cfg;
}

export async function getBackupState(): Promise<BackupState> {
  return (await getInternalStoreItem<BackupState>(STATE_KEY, { force: true }).catch(() => null)) || {};
}

async function patchBackupState(patch: Partial<BackupState>): Promise<void> {
  const cur = await getBackupState();
  await setInternalStoreItem(STATE_KEY, { ...cur, ...patch });
}

// ---------------------------------------------------------------------------
// Folder
// ---------------------------------------------------------------------------

function hostingerDomainRoot(): string | null {
  const cands = [process.cwd()];
  try {
    cands.push(fs.realpathSync(process.cwd()));
  } catch {
    /* ignore */
  }
  for (const c of cands) {
    const parts = c.split(path.sep);
    const idx = parts.lastIndexOf('hbuilds');
    if (idx > 0) return parts.slice(0, idx).join(path.sep) || path.sep;
  }
  return null;
}

let resolvedDir: { dir: string; durable: boolean } | null = null;

/** Folder for backup files; `durable` is false when only the app folder (wiped on deploy) was usable. */
export function getBackupDir(): { dir: string; durable: boolean } {
  if (resolvedDir) return resolvedDir;
  const fromEnv = String(process.env.BACKUP_STORAGE_DIR || '').trim();
  const root = hostingerDomainRoot();
  const cands = [fromEnv ? path.resolve(fromEnv) : '', root ? path.join(root, 'menuplus-backups') : ''].filter(Boolean);
  for (const dir of cands) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      resolvedDir = { dir, durable: true };
      return resolvedDir;
    } catch (err) {
      console.warn(`[Backup] Cannot use ${dir}: ${(err as Error)?.message || err}`);
    }
  }
  const dir = path.resolve(process.cwd(), 'data', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  resolvedDir = { dir, durable: false };
  return resolvedDir;
}

export function isValidBackupName(name: string): boolean {
  return FILE_RE.test(String(name || ''));
}

export function resolveBackupPath(name: string): string | null {
  if (!isValidBackupName(name)) return null;
  const { dir } = getBackupDir();
  const full = path.join(dir, name);
  return fs.existsSync(full) ? full : null;
}

export function listBackupFiles(): BackupFileInfo[] {
  const { dir } = getBackupDir();
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: BackupFileInfo[] = [];
  for (const name of names) {
    const m = FILE_RE.exec(name);
    if (!m) continue;
    try {
      const st = fs.statSync(path.join(dir, name));
      out.push({ name, size: st.size, at: st.mtimeMs, kind: (m[3] as BackupKind) || 'manual' });
    } catch {
      /* ignore */
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

export function deleteBackupFile(name: string): boolean {
  const full = resolveBackupPath(name);
  if (!full) return false;
  fs.unlinkSync(full);
  return true;
}

/** Keeps the newest `keep` automatic/manual copies; pre-restore and uploaded copies are kept for 30 days. */
function pruneBackups(keep: number): number {
  const files = listBackupFiles();
  const regular = files.filter((f) => f.kind === 'auto' || f.kind === 'manual');
  const special = files.filter((f) => f.kind === 'pre-restore' || f.kind === 'upload');
  const drop = [
    ...regular.slice(keep),
    ...special.filter((f) => Date.now() - f.at > 30 * 24 * 60 * 60 * 1000),
  ];
  let removed = 0;
  for (const f of drop) {
    try {
      if (deleteBackupFile(f.name)) removed++;
    } catch {
      /* ignore */
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

function shouldSkipKey(key: string): boolean {
  return SKIP_PREFIXES.some((p) => key.startsWith(p));
}

export function summarizeBackupData(data: Record<string, unknown>): BackupSummary {
  const s: BackupSummary = { restaurants: 0, branches: 0, items: 0, categories: 0, orders: 0, accounts: 0, keys: 0 };
  for (const [k, v] of Object.entries(data)) {
    s.keys++;
    if (k.startsWith('restaurants/')) {
      const isBranch = Boolean(v && typeof v === 'object' && (v as Record<string, unknown>).parentRid);
      if (isBranch) s.branches++;
      else s.restaurants++;
    } else if (k.startsWith('items/')) s.items++;
    else if (k.startsWith('cats/')) s.categories++;
    else if (k.startsWith('orders/')) s.orders++;
    else if (k.startsWith('accounts/')) s.accounts++;
  }
  return s;
}

function iraqParts(ms: number): { day: string; hhmm: string; hour: number } {
  const d = new Date(ms + IRAQ_OFFSET_MS);
  const iso = d.toISOString();
  return { day: iso.slice(0, 10), hhmm: iso.slice(11, 13) + iso.slice(14, 16), hour: d.getUTCHours() };
}

function uniqueFileName(ms: number, kind: BackupKind): string {
  const { dir } = getBackupDir();
  const { day, hhmm } = iraqParts(ms);
  let name = `menuplus-backup-${day}-${hhmm}-${kind}.json.gz`;
  // two copies in the same minute: bump the minute label
  let bump = 1;
  while (fs.existsSync(path.join(dir, name)) && bump < 60) {
    const { day: d2, hhmm: h2 } = iraqParts(ms + bump * 60_000);
    name = `menuplus-backup-${d2}-${h2}-${kind}.json.gz`;
    bump++;
  }
  return name;
}

export async function createBackup(kind: BackupKind): Promise<BackupFileInfo & { summary: BackupSummary }> {
  const all = await exportAllFromStore();
  const data: Record<string, unknown> = {};
  for (const key of Object.keys(all).sort()) {
    if (shouldSkipKey(key)) continue;
    data[key] = all[key];
  }
  const createdAt = Date.now();
  const payload: BackupPayload = {
    format: FORMAT,
    version: 1,
    createdAt,
    kind,
    build: String(process.env.MENUPLUS_BUILD_ID || '') || undefined,
    summary: summarizeBackupData(data),
    data,
  };
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 9 });
  const { dir } = getBackupDir();
  const name = uniqueFileName(createdAt, kind);
  const tmp = path.join(dir, `.${name}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, gz);
  fs.renameSync(tmp, path.join(dir, name));
  return { name, size: gz.length, at: createdAt, kind, summary: payload.summary };
}

export function readBackupFile(fullPath: string): BackupPayload {
  return parseBackupBuffer(fs.readFileSync(fullPath));
}

export function parseBackupBuffer(buf: Buffer): BackupPayload {
  let raw: Buffer;
  try {
    raw = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf;
  } catch {
    throw new Error('الملف تالف أو ليس نسخة احتياطية من منيو بلس.');
  }
  let parsed: BackupPayload;
  try {
    parsed = JSON.parse(raw.toString('utf8')) as BackupPayload;
  } catch {
    throw new Error('الملف تالف أو ليس نسخة احتياطية من منيو بلس.');
  }
  if (!parsed || parsed.format !== FORMAT || !parsed.data || typeof parsed.data !== 'object') {
    throw new Error('هذا الملف ليس نسخة احتياطية من منيو بلس.');
  }
  return parsed;
}

/** Saves an uploaded backup (e.g. the copy from Telegram) into the folder after checking it. */
export function saveUploadedBackup(buf: Buffer): BackupFileInfo & { summary: BackupSummary } {
  const parsed = parseBackupBuffer(buf);
  const gz = buf[0] === 0x1f && buf[1] === 0x8b ? buf : zlib.gzipSync(buf, { level: 9 });
  const { dir } = getBackupDir();
  const at = Date.now();
  const name = uniqueFileName(at, 'upload');
  fs.writeFileSync(path.join(dir, name), gz);
  return { name, size: gz.length, at, kind: 'upload', summary: summarizeBackupData(parsed.data) };
}

// ---------------------------------------------------------------------------
// Telegram
// ---------------------------------------------------------------------------

export type BackupTargetSource = 'linked' | 'backup' | 'notices' | 'owner' | 'none';

/**
 * Where backups go: the chat linked with «ربط تيليجرامي», else the number set here,
 * else the admin notices target, else the platform owner's phone.
 */
export async function resolveBackupTarget(cfg: BackupConfig): Promise<{ target: string; source: BackupTargetSource }> {
  if (cfg.linkedChatId) return { target: cfg.linkedChatId, source: 'linked' };
  if (cfg.target) return { target: cfg.target, source: 'backup' };
  const notices = await getAdminNoticesConfig().catch(() => null);
  if (notices?.target) return { target: notices.target, source: 'notices' };
  if (PRIMARY_PLATFORM_OWNER_PHONE) return { target: PRIMARY_PLATFORM_OWNER_PHONE, source: 'owner' };
  return { target: '', source: 'none' };
}

async function resolveTarget(cfg: BackupConfig): Promise<string> {
  return (await resolveBackupTarget(cfg)).target;
}

/** One-time token for the «ربط تيليجرامي» deep link (valid 15 minutes). */
export async function createBackupTelegramLinkToken(): Promise<string> {
  const token = crypto.randomBytes(12).toString('hex');
  await setInternalStoreItem(`backup_link_tokens/${token}`, { exp: Date.now() + 15 * 60_000 });
  return token;
}

/** Short test message to the current target, returning Telegram's own reason on failure. */
export async function sendBackupTestMessage(): Promise<{ ok: boolean; message: string; source: BackupTargetSource }> {
  const cfg = await getBackupConfig();
  const { target, source } = await resolveBackupTarget(cfg);
  if (!target) return { ok: false, message: 'ماكو تيليجرام مربوط — اضغط «ربط تيليجرامي».', source };
  const r = await sendTelegramTestMessage(target, '✅ تجربة: النسخ الاحتياطية لمنيو بلس راح توصلك هنا.');
  return { ok: r.ok, message: r.message, source };
}

function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function buildBackupCaption(info: { name: string; size: number; summary: BackupSummary }): string {
  const s = info.summary;
  return [
    '🗄️ نسخة احتياطية — منيو بلس',
    `🏪 المطاعم: ${s.restaurants}${s.branches ? ` (+${s.branches} فرع)` : ''}`,
    `🍔 الأصناف: ${s.items} · الأقسام: ${s.categories}`,
    `🧾 الطلبات: ${s.orders} · الحسابات: ${s.accounts}`,
    `📦 الحجم: ${fmtSize(info.size)}`,
    'للاسترجاع: لوحة الأدمن ← قاعدة البيانات ← النسخ الاحتياطي ← رفع نسخة.',
  ].join('\n');
}

let lastSendError = '';

async function sendBackupToTelegram(
  cfg: BackupConfig,
  info: { name: string; size: number; summary: BackupSummary }
): Promise<BackupState['lastTelegram']> {
  lastSendError = '';
  if (!cfg.sendTelegram) return 'skipped';
  const target = await resolveTarget(cfg);
  if (!target) return 'no_target';
  if (info.size > TELEGRAM_MAX_BYTES) {
    await sendTelegramTestMessage(
      target,
      `⚠️ النسخة الاحتياطية اليوم حجمها ${fmtSize(info.size)} وهو أكبر من حد تيليجرام (50 MB). النسخة محفوظة على السيرفر وتگدر تنزلها من لوحة الأدمن.`
    ).catch(() => null);
    return 'too_big';
  }
  const full = resolveBackupPath(info.name);
  if (!full) return 'failed';
  const r = await sendTelegramDocumentToTarget(target, fs.readFileSync(full), info.name, buildBackupCaption(info));
  if (!r.ok) {
    lastSendError = r.message;
    console.warn('[Backup] Telegram send failed:', r.message);
  }
  return r.ok ? 'sent' : 'failed';
}

async function alertBackupFailure(cfg: BackupConfig, message: string): Promise<void> {
  const target = await resolveTarget(cfg);
  if (!target) return;
  await sendTelegramTestMessage(
    target,
    `⚠️ فشل النسخ الاحتياطي اليومي لمنيو بلس\nالسبب: ${message.slice(0, 300)}\nافتح لوحة الأدمن ← قاعدة البيانات ← النسخ الاحتياطي وجرب «نسخة هسه».`
  ).catch(() => null);
}

/** Make a copy now, prune old files, optionally send it to Telegram, and record the result. */
export async function runBackupNow(
  kind: 'auto' | 'manual',
  opts: { send?: boolean; day?: string } = {}
): Promise<{
  ok: boolean;
  file?: BackupFileInfo & { summary: BackupSummary };
  telegram?: BackupState['lastTelegram'];
  telegramError?: string;
  error?: string;
}> {
  const cfg = await getBackupConfig();
  try {
    const file = await createBackup(kind);
    pruneBackups(cfg.keep);
    const telegram = opts.send === false ? 'skipped' : await sendBackupToTelegram(cfg, file);
    await patchBackupState({
      ...(opts.day ? { lastDay: opts.day } : {}),
      lastAt: file.at,
      lastOk: true,
      lastError: '',
      lastFile: file.name,
      lastSize: file.size,
      lastTelegram: telegram,
      lastTelegramError: telegram === 'failed' ? lastSendError : '',
    });
    return { ok: true, file, telegram, telegramError: telegram === 'failed' ? lastSendError : undefined };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[Backup] failed:', message);
    await patchBackupState({
      ...(opts.day ? { lastDay: opts.day } : {}),
      lastAt: Date.now(),
      lastOk: false,
      lastError: message.slice(0, 300),
    }).catch(() => null);
    if (kind === 'auto') await alertBackupFailure(cfg, message);
    return { ok: false, error: message };
  }
}

/**
 * Daily check (called every few minutes). Several app processes may run at once
 * (menuplus.io and admin.menuplus.io), so a short claim in the database makes sure
 * only one of them makes the day's copy.
 */
export async function runDailyBackupCheck(now = Date.now()): Promise<boolean> {
  const cfg = await getBackupConfig();
  if (!cfg.enabled) return false;
  const { day, hour } = iraqParts(now);
  if (hour < cfg.hour) return false;
  const state = await getBackupState();
  if (state.lastDay === day) return false;
  if (state.claim && state.claim.day === day && now - state.claim.at < 15 * 60_000) return false;

  const token = crypto.randomBytes(8).toString('hex');
  await patchBackupState({ claim: { token, day, at: now } });
  await new Promise((r) => setTimeout(r, 2500 + Math.floor(Math.random() * 2500)));
  const again = await getBackupState();
  if (again.claim?.token !== token || again.lastDay === day) return false;

  await runBackupNow('auto', { day });
  return true;
}

// ---------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------

export interface BackupRestaurantEntry {
  rid: string;
  name: string;
  slug: string;
  branches: number;
  items: number;
  existsNow: boolean;
}

export async function listBackupRestaurants(name: string): Promise<BackupRestaurantEntry[]> {
  const full = resolveBackupPath(name);
  if (!full) throw new Error('النسخة غير موجودة.');
  const { data } = readBackupFile(full);
  const current = await readAll(true);
  const rests = Object.entries(data).filter(([k]) => k.startsWith('restaurants/')) as Array<[string, Record<string, unknown>]>;
  const out: BackupRestaurantEntry[] = [];
  for (const [k, r] of rests) {
    if (!r || typeof r !== 'object' || r.parentRid) continue;
    const rid = k.slice('restaurants/'.length);
    const branchIds = rests.filter(([, b]) => b && b.parentRid === rid).map(([bk]) => bk.slice('restaurants/'.length));
    const scope = new Set([rid, ...branchIds]);
    const items = Object.entries(data).filter(
      ([ik, iv]) => ik.startsWith('items/') && scope.has(String((iv as Record<string, unknown>)?.rid || ''))
    ).length;
    out.push({
      rid,
      name: String(r.n || r.name || rid),
      slug: String(r.slug || ''),
      branches: branchIds.length,
      items,
      existsNow: Boolean(current[k]),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

function markRestaurants(put: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(put)) {
    if (k.startsWith('restaurants/') && v && typeof v === 'object') {
      put[k] = markAuthorizedSubdomainWrite({ ...(v as Record<string, unknown>) });
    }
  }
}

async function applyInChunks(put: Record<string, unknown>, del: string[]): Promise<void> {
  const keys = Object.keys(put);
  const CHUNK = 400;
  for (let i = 0; i < keys.length; i += CHUNK) {
    const part: Record<string, unknown> = {};
    for (const k of keys.slice(i, i + CHUNK)) part[k] = put[k];
    await applyChanges({ put: part }, true);
  }
  for (let i = 0; i < del.length; i += CHUNK) {
    await applyChanges({ del: del.slice(i, i + CHUNK) }, true);
  }
}

export interface RestoreResult {
  safetyCopy: string;
  restored: number;
  removed: number;
}

/**
 * Whole platform: every key of the backup is written back and keys that did not
 * exist at backup time are removed (sessions, codes and images are never touched).
 */
export async function restoreFullBackup(name: string): Promise<RestoreResult> {
  const full = resolveBackupPath(name);
  if (!full) throw new Error('النسخة غير موجودة.');
  const { data } = readBackupFile(full);
  const safety = await createBackup('pre-restore');
  const current = await readAll(true);
  const put: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (shouldSkipKey(k) || k === CFG_KEY) continue;
    put[k] = v;
  }
  const del = Object.keys(current).filter(
    (k) => !(k in data) && !shouldSkipKey(k) && k !== CFG_KEY && !k.startsWith('backup_')
  );
  markRestaurants(put);
  await applyInChunks(put, del);
  return { safetyCopy: safety.name, restored: Object.keys(put).length, removed: del.length };
}

/**
 * One restaurant: its record, its branches, and their categories and items return to
 * the backup state. Orders and everything else stay as they are now.
 */
export async function restoreRestaurantFromBackup(name: string, rid: string): Promise<RestoreResult> {
  const full = resolveBackupPath(name);
  if (!full) throw new Error('النسخة غير موجودة.');
  const { data } = readBackupFile(full);
  const mainKey = `restaurants/${rid}`;
  const main = data[mainKey] as Record<string, unknown> | undefined;
  if (!main || typeof main !== 'object') throw new Error('هذا المطعم غير موجود في النسخة.');

  const scopeOf = (src: Record<string, unknown>): Set<string> => {
    const ids = new Set([rid]);
    for (const [k, v] of Object.entries(src)) {
      if (k.startsWith('restaurants/') && v && typeof v === 'object' && (v as Record<string, unknown>).parentRid === rid) {
        ids.add(k.slice('restaurants/'.length));
      }
    }
    return ids;
  };
  const inScope = (k: string, v: unknown, ids: Set<string>): boolean => {
    if (k.startsWith('restaurants/')) return ids.has(k.slice('restaurants/'.length));
    if (k.startsWith('items/') || k.startsWith('cats/')) {
      return ids.has(String((v as Record<string, unknown>)?.rid || ''));
    }
    return false;
  };

  const safety = await createBackup('pre-restore');
  const current = await readAll(true);
  const backupIds = scopeOf(data);
  const currentIds = scopeOf(current);
  const put: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (inScope(k, v, backupIds)) put[k] = v;
  }
  const del: string[] = [];
  for (const [k, v] of Object.entries(current)) {
    if (k in put) continue;
    if (inScope(k, v, currentIds) || inScope(k, v, backupIds)) del.push(k);
  }
  markRestaurants(put);
  await applyInChunks(put, del);
  return { safetyCopy: safety.name, restored: Object.keys(put).length, removed: del.length };
}
