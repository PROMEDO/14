/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Types and server calls of the «برمجة الموقع» page. The session cookie is shared by all
 * *.menuplus.io hosts; the CSRF header is added by the fetch interceptor (main.tsx).
 */

export interface AttachmentMeta {
  name: string;
  mimeType: string;
  size: number;
  thumb?: string;
}

export interface PlanStep {
  title: string;
  status: 'pending' | 'in_progress' | 'done';
}

export interface OwnerQuestion {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: Array<{ label: string; description?: string }>;
}

export interface OwnerAnswer {
  question: string;
  chosen: string[];
  other?: string;
}

export interface ConnectionCheck {
  ok: boolean;
  title: string;
  lines: string[];
  ms: number;
}

export interface AgentEvent {
  id: string;
  at: number;
  kind: 'user' | 'assistant' | 'tool' | 'confirm' | 'pr' | 'error' | 'system' | 'plan' | 'question' | 'notice';
  plan?: PlanStep[];
  questions?: OwnerQuestion[];
  answers?: OwnerAnswer[];
  answered?: 'answered' | 'cancelled';
  text?: string;
  tool?: string;
  label?: string;
  ok?: boolean;
  pr?: { number: number; url: string; title: string };
  decision?: 'approved' | 'rejected';
  attachments?: AttachmentMeta[];
  voice?: { durationSec: number; transcript?: string; transcribing?: boolean };
  usage?: RunUsage;
}

/** Gemini usage of one answer (all its steps together). */
export interface RunUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  ms: number;
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)} ألف`;
}

export interface AgentSessionView {
  id: string;
  title: string;
  status: 'idle' | 'running' | 'awaiting_confirm' | 'awaiting_answer' | 'error';
  error: string;
  events: AgentEvent[];
  pending: { summary: string; danger: string; tool: string } | null;
  updatedAt: number;
  draft?: string;
  stopping?: boolean;
}

export interface AgentStatus {
  gemini: boolean;
  geminiKeys: number;
  github: boolean;
  repo: string;
  hostinger: boolean;
  model: string;
}

export interface PrView {
  pr: { number: number; title: string; body: string; state: string; url: string; mergeable: boolean | null };
  files: Array<{ filename: string; status: string; additions: number; deletions: number; patch: string }>;
}

export interface SessionListItem {
  id: string;
  title: string;
  updatedAt: number;
  pinned?: boolean;
}

export interface PendingFile {
  key: string;
  name: string;
  mimeType: string;
  size: number;
  data: string; // base64 without prefix
  thumb?: string;
}

export const BASE = '/api/admin/dev-agent';
export const MAX_FILES = 6;
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_RECORD_SEC = 300;

export async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'include',
    cache: 'no-store',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (res.status === 401 || res.status === 403) {
    throw new Error(json.error || 'هذه الصفحة لمالك المنصة فقط. سجّل دخولك من لوحة الإدارة.');
  }
  if (!res.ok || json.ok === false) throw new Error(json.error || `خطأ ${res.status}`);
  return json as T;
}

/** Where the admin panel lives for this host (dev.menuplus.io → admin.menuplus.io; local → same origin). */
export function adminPanelUrl(): string {
  const { protocol, hostname, port } = window.location;
  if (hostname.startsWith('dev.') && hostname !== 'dev.localhost') return `${protocol}//admin.${hostname.slice(4)}/`;
  return `${protocol}//127.0.0.1${port ? `:${port}` : ''}/admin/home`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function readFileBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || '').replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error || new Error('read failed'));
    r.readAsDataURL(file);
  });
}

export function makeThumb(file: File): Promise<string | undefined> {
  if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 220 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(undefined);
    };
    img.src = url;
  });
}

export function guessMime(file: File): string {
  if (file.type) return file.type;
  if (/\.(ts|tsx|js|jsx|mjs|css|json|md|txt|csv|sql|html|yml|yaml|xml|log|sh|py|php)$/i.test(file.name)) return 'text/plain';
  return 'application/octet-stream';
}
