/**
 * Error log: server crashes, failed requests and browser errors, kept in MySQL (shared by every host process)
 * so the platform owner can read them in admin → «سجل الأخطاء». Same error = one row with a counter.
 */
import crypto from 'node:crypto';
import { getSharedMysqlPool } from './db/mysql';

export type ErrorSource = 'server' | 'browser' | 'pos';

const MAX_ROWS = 1000;
let tableReady: Promise<boolean> | null = null;
let lastPrune = 0;

function cut(v: unknown, n: number): string {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
}

/** Never store secrets or phone numbers in the log. */
function scrub(v: string): string {
  return v
    .replace(/(password|passwd|token|secret|apikey|api_key|authorization|cookie)(["'\s:=]+)[^\s"'&,;]+/gi, '$1$2***')
    .replace(/\+?964\d{9,10}|\b07\d{9}\b/g, '07*********')
    .replace(/mysql:\/\/[^\s"']+/gi, 'mysql://***');
}

async function ensureTable(): Promise<boolean> {
  const pool = getSharedMysqlPool();
  if (!pool) return false;
  if (!tableReady) {
    tableReady = pool
      .query(
        'CREATE TABLE IF NOT EXISTS `mp_error_log` (' +
          '`id` INT AUTO_INCREMENT PRIMARY KEY,' +
          '`sig` CHAR(40) NOT NULL UNIQUE,' +
          '`src` VARCHAR(12) NOT NULL,' +
          '`host` VARCHAR(120) NOT NULL DEFAULT "",' +
          '`path` VARCHAR(255) NOT NULL DEFAULT "",' +
          '`msg` VARCHAR(500) NOT NULL,' +
          '`detail` TEXT NULL,' +
          '`ua` VARCHAR(255) NOT NULL DEFAULT "",' +
          '`n` INT NOT NULL DEFAULT 1,' +
          '`first_at` BIGINT NOT NULL,' +
          '`last_at` BIGINT NOT NULL,' +
          'KEY `last_at` (`last_at`)' +
          ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'
      )
      .then(() => true)
      .catch(() => {
        tableReady = null;
        return false;
      });
  }
  return tableReady;
}

export async function logError(e: {
  src: ErrorSource;
  msg: unknown;
  detail?: unknown;
  host?: unknown;
  path?: unknown;
  ua?: unknown;
}): Promise<void> {
  try {
    if (!(await ensureTable())) return;
    const pool = getSharedMysqlPool();
    if (!pool) return;
    const msg = scrub(cut(e.msg, 500)) || 'خطأ غير معروف';
    const path = scrub(cut(String(e.path || '').split('?')[0], 255));
    const detail = scrub(String(e.detail ?? '').slice(0, 4000));
    const host = cut(e.host, 120);
    const ua = cut(e.ua, 255);
    const sig = crypto.createHash('sha1').update(`${e.src}|${msg}|${path.replace(/\/[\w-]{12,}/g, '/:id')}`).digest('hex');
    const now = Date.now();
    await pool.query(
      'INSERT INTO `mp_error_log` (`sig`,`src`,`host`,`path`,`msg`,`detail`,`ua`,`n`,`first_at`,`last_at`) VALUES (?,?,?,?,?,?,?,1,?,?) ' +
        'ON DUPLICATE KEY UPDATE `n`=`n`+1, `last_at`=VALUES(`last_at`), `host`=VALUES(`host`), `detail`=VALUES(`detail`), `ua`=VALUES(`ua`)',
      [sig, e.src, host, path, msg, detail, ua, now, now]
    );
    if (now - lastPrune > 3600_000) {
      lastPrune = now;
      await pool
        .query('DELETE FROM `mp_error_log` WHERE `id` NOT IN (SELECT `id` FROM (SELECT `id` FROM `mp_error_log` ORDER BY `last_at` DESC LIMIT ?) t)', [MAX_ROWS])
        .catch(() => {});
    }
  } catch {
    // the error log must never break the site
  }
}

export async function listErrors(limit = 300): Promise<any[]> {
  if (!(await ensureTable())) return [];
  const pool = getSharedMysqlPool();
  if (!pool) return [];
  const [rows] = await pool.query('SELECT `id`,`src`,`host`,`path`,`msg`,`detail`,`ua`,`n`,`first_at`,`last_at` FROM `mp_error_log` ORDER BY `last_at` DESC LIMIT ?', [limit]);
  return rows as any[];
}

export async function clearErrors(id?: number): Promise<void> {
  if (!(await ensureTable())) return;
  const pool = getSharedMysqlPool();
  if (!pool) return;
  if (id) await pool.query('DELETE FROM `mp_error_log` WHERE `id`=?', [id]);
  else await pool.query('DELETE FROM `mp_error_log`');
}

/** Browser reports: at most 20 per IP per 10 minutes. */
const hits = new Map<string, { n: number; at: number }>();
export function allowClientReport(ip: string): boolean {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now - h.at > 600_000) {
    hits.set(ip, { n: 1, at: now });
    if (hits.size > 5000) hits.clear();
    return true;
  }
  h.n += 1;
  return h.n <= 20;
}
