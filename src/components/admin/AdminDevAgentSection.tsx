/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * «برمجة الموقع» — chat with Gemini that works on the whole site (platform owner only).
 * Live replies, file/image attachments, voice messages, read-aloud, work steps,
 * review cards for code changes (اعتمد وانشر / ارفض / تراجع) and «نفّذ» for risky actions.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Database,
  ExternalLink,
  FileText,
  GitPullRequest,
  Globe,
  HelpCircle,
  KeyRound,
  ListChecks,
  Loader2,
  Activity,
  Circle,
  CircleDot,
  RefreshCw,
  Headphones,
  Menu,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../utils/storage';
import '../../styles/dev-agent.css';

// ---------------------------------------------------------------------------
// Types & API
// ---------------------------------------------------------------------------

interface AttachmentMeta {
  name: string;
  mimeType: string;
  size: number;
  thumb?: string;
}

interface PlanStep {
  title: string;
  status: 'pending' | 'in_progress' | 'done';
}

interface OwnerQuestion {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: Array<{ label: string; description?: string }>;
}

interface OwnerAnswer {
  question: string;
  chosen: string[];
  other?: string;
}

interface KeyState {
  activeNumber: number;
  total: number;
  cooling: number[];
}

interface ConnectionCheck {
  ok: boolean;
  title: string;
  lines: string[];
  ms: number;
}

interface AgentEvent {
  id: string;
  at: number;
  kind: 'user' | 'assistant' | 'tool' | 'confirm' | 'pr' | 'error' | 'system' | 'plan' | 'question' | 'notice';
  plan?: PlanStep[];
  questions?: OwnerQuestion[];
  answers?: OwnerAnswer[];
  answered?: 'answered' | 'cancelled';
  keySwitch?: { fromNumber: number; toNumber: number; total: number; reason: string };
  text?: string;
  tool?: string;
  label?: string;
  ok?: boolean;
  pr?: { number: number; url: string; title: string };
  decision?: 'approved' | 'rejected';
  attachments?: AttachmentMeta[];
  voice?: { durationSec: number; transcript?: string; transcribing?: boolean };
}

interface AgentSessionView {
  id: string;
  title: string;
  status: 'idle' | 'running' | 'awaiting_confirm' | 'awaiting_answer' | 'error';
  error: string;
  events: AgentEvent[];
  pending: { summary: string; danger: string; tool: string } | null;
  updatedAt: number;
  draft?: string;
  stopping?: boolean;
  geminiKey?: KeyState;
}

interface AgentStatus {
  gemini: boolean;
  geminiKeys: number;
  github: boolean;
  repo: string;
  hostinger: boolean;
  model: string;
  geminiKey?: KeyState;
}

interface PrView {
  pr: { number: number; title: string; body: string; state: string; url: string; mergeable: boolean | null };
  files: Array<{ filename: string; status: string; additions: number; deletions: number; patch: string }>;
}

interface SessionListItem {
  id: string;
  title: string;
  updatedAt: number;
}

interface PendingFile {
  key: string;
  name: string;
  mimeType: string;
  size: number;
  data: string; // base64 without prefix
  thumb?: string;
}

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'include',
    cache: 'no-store',
    headers: getAuthHeaders(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || json.ok === false) throw new Error(json.error || `خطأ ${res.status}`);
  return json as T;
}

const BASE = '/api/admin/dev-agent';
const MAX_FILES = 6;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_RECORD_SEC = 300;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function readFileBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || '').replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error || new Error('read failed'));
    r.readAsDataURL(file);
  });
}

function makeThumb(file: File): Promise<string | undefined> {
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

function guessMime(file: File): string {
  if (file.type) return file.type;
  if (/\.(ts|tsx|js|jsx|mjs|css|json|md|txt|csv|sql|html|yml|yaml|xml|log|sh|py|php)$/i.test(file.name)) return 'text/plain';
  return 'application/octet-stream';
}

function dayGroup(ts: number): string {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return 'اليوم';
  if (ts >= startToday - 86_400_000) return 'أمس';
  if (ts >= startToday - 7 * 86_400_000) return 'آخر 7 أيام';
  return new Date(ts).toLocaleDateString('ar-IQ-u-nu-latn', { month: 'long', year: 'numeric' });
}

function stripForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' (كود) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*#>_~]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

// ---------------------------------------------------------------------------
// Markdown (safe: builds React nodes, never HTML)
// ---------------------------------------------------------------------------

function renderInline(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${key}-${i++}`;
    if (tok.startsWith('`')) out.push(<code key={k}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('**')) out.push(<strong key={k}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('[')) {
      const mm = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(tok);
      out.push(
        <a key={k} href={mm?.[2]} target="_blank" rel="noopener noreferrer">
          {mm?.[1]}
        </a>
      );
    } else out.push(<em key={k}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const CodeBlock: React.FC<{ code: string; lang: string }> = ({ code, lang }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mpd-code">
      <div className="mpd-code-head">
        <span>{lang || 'code'}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'نُسخ' : 'نسخ'}
        </button>
      </div>
      <pre dir="ltr">
        <code>{code}</code>
      </pre>
    </div>
  );
};

const LIST_RE = /^\s*([-*•]|\d+[.)])\s+/;

function Markdown({ text, live }: { text: string; live?: boolean }) {
  const nodes: React.ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```\s*([\w+-]*)\s*$/.exec(line.trim());
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) body.push(lines[i++]);
      i += 1;
      nodes.push(<CodeBlock key={key++} code={body.join('\n')} lang={fence[1]} />);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const level = Math.min(4, h[1].length + 1);
      const Tag = `h${level}` as 'h2' | 'h3' | 'h4';
      nodes.push(<Tag key={key++}>{renderInline(h[2], `h${key}`)}</Tag>);
      i += 1;
      continue;
    }
    if (LIST_RE.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && LIST_RE.test(lines[i])) {
        items.push(lines[i].replace(LIST_RE, ''));
        i += 1;
      }
      const List = ordered ? 'ol' : 'ul';
      nodes.push(
        <List key={key++}>
          {items.map((it, j) => (
            <li key={j}>{renderInline(it, `l${key}-${j}`)}</li>
          ))}
        </List>
      );
      continue;
    }
    if (/^>\s?/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
      nodes.push(<blockquote key={key++}>{renderInline(q.join(' '), `q${key}`)}</blockquote>);
      continue;
    }
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^#{1,4}\s/.test(lines[i]) &&
      !LIST_RE.test(lines[i]) &&
      !/^>\s?/.test(lines[i])
    ) {
      para.push(lines[i++]);
    }
    nodes.push(
      <p key={key++}>
        {para.map((pl, j) => (
          <React.Fragment key={j}>
            {renderInline(pl, `p${key}-${j}`)}
            {j < para.length - 1 && <br />}
          </React.Fragment>
        ))}
      </p>
    );
  }
  return (
    <div className={`mpd-md ${live ? 'is-live' : ''}`}>
      {nodes}
      {live && <span className="mpd-caret" />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function toolIcon(tool?: string) {
  if (!tool) return Wrench;
  if (tool.startsWith('code_')) return Code2;
  if (tool.startsWith('db_')) return Database;
  if (tool.startsWith('hostinger')) return Server;
  if (tool.startsWith('site') || tool.startsWith('server')) return Globe;
  return Wrench;
}

const ToolSteps: React.FC<{ steps: AgentEvent[]; live: boolean }> = ({ steps, live }) => {
  const [open, setOpen] = useState(false);
  const failed = steps.filter((s) => s.ok === false).length;
  const last = steps[steps.length - 1];
  return (
    <div className={`mpd-steps ${open ? 'is-open' : ''}`}>
      <button type="button" className="mpd-steps-head" onClick={() => setOpen((v) => !v)}>
        {live ? <Loader2 size={14} className="animate-spin" /> : <Wrench size={14} />}
        <span>
          {live && last ? last.label : `${steps.length} ${steps.length === 1 ? 'خطوة' : 'خطوات'} عمل`}
          {failed > 0 && <em> · {failed} فشلت</em>}
        </span>
        <ChevronDown size={14} className="mpd-chev" />
      </button>
      {open && (
        <ol className="mpd-steps-list">
          {steps.map((st) => {
            const Icon = toolIcon(st.tool);
            return (
              <li key={st.id} className={st.ok === false ? 'is-fail' : ''}>
                <Icon size={13} />
                <span>{st.label}</span>
                {st.ok === false ? <XCircle size={13} /> : <CheckCircle2 size={13} />}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

function DiffView({ patch }: { patch: string }) {
  if (!patch) return <div className="mpd-muted">لا يوجد عرض للفرق (ملف كبير أو ثنائي)</div>;
  return (
    <pre className="mpd-diff" dir="ltr">
      {patch.split('\n').map((line, i) => {
        const cls = line.startsWith('+') ? 'is-add' : line.startsWith('-') ? 'is-del' : line.startsWith('@@') ? 'is-hunk' : '';
        return (
          <span key={i} className={cls}>
            {line}
            {'\n'}
          </span>
        );
      })}
    </pre>
  );
}

const PrCard: React.FC<{ number: number; title: string; showToast: (m: string) => void }> = ({ number, title, showToast }) => {
  const [data, setData] = useState<PrView | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'' | 'merge' | 'close' | 'rollback'>('');
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api<PrView>('GET', `${BASE}/pr/${number}`));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر التحميل');
    }
  }, [number]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (kind: 'merge' | 'close' | 'rollback') => {
    setBusy(kind);
    try {
      const res = await api<{ message: string }>('POST', `${BASE}/pr/${number}/${kind}`, {});
      showToast(res.message);
      setConfirmMerge(false);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'فشل الإجراء');
    } finally {
      setBusy('');
    }
  };

  const state = data?.pr.state || '';
  const adds = data?.files.reduce((n, f) => n + f.additions, 0) || 0;
  const dels = data?.files.reduce((n, f) => n + f.deletions, 0) || 0;

  return (
    <div className={`mpd-card mpd-pr is-${state || 'loading'}`}>
      <div className="mpd-pr-head">
        <span className="mpd-pr-icon">
          <GitPullRequest size={17} />
        </span>
        <div className="mpd-pr-title">
          <strong>{title}</strong>
          <span>
            تعديل #{number}
            {data && (
              <>
                {' · '}
                {data.files.length} ملف · <b className="is-add">+{adds}</b> <b className="is-del">−{dels}</b>
              </>
            )}
          </span>
        </div>
        <span className={`mpd-pill is-${state}`}>
          {state === 'merged' ? 'منشور' : state === 'closed' ? 'مرفوض' : state === 'open' ? 'بانتظار اعتمادك' : '…'}
        </span>
      </div>

      {error && <div className="mpd-error-line">{error}</div>}

      {data && (
        <>
          <button type="button" className="mpd-link" onClick={() => setOpen((v) => !v)}>
            <ChevronDown size={14} className={open ? 'is-up' : ''} />
            {open ? 'إخفاء التغييرات' : 'عرض التغييرات'}
          </button>
          {open && (
            <div className="mpd-files">
              {data.files.map((f) => (
                <details key={f.filename} className="mpd-file" open={data.files.length <= 3}>
                  <summary dir="ltr">
                    <span>{f.filename}</span>
                    <span>
                      <b className="is-add">+{f.additions}</b> <b className="is-del">−{f.deletions}</b>
                    </span>
                  </summary>
                  <DiffView patch={f.patch} />
                </details>
              ))}
            </div>
          )}

          <div className="mpd-actions">
            {state === 'open' && !confirmMerge && (
              <>
                <button type="button" className="mpd-btn is-primary" onClick={() => setConfirmMerge(true)} disabled={!!busy}>
                  <Check size={15} /> اعتمد وانشر
                </button>
                <button type="button" className="mpd-btn" onClick={() => void act('close')} disabled={!!busy}>
                  {busy === 'close' ? <Loader2 size={15} className="animate-spin" /> : <X size={15} />} ارفض
                </button>
              </>
            )}
            {state === 'open' && confirmMerge && (
              <div className="mpd-inline-confirm">
                <span>سيُنشر على الموقع الحي خلال دقيقتين. متأكد؟</span>
                <button type="button" className="mpd-btn is-primary" onClick={() => void act('merge')} disabled={!!busy}>
                  {busy === 'merge' ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} نعم، انشر
                </button>
                <button type="button" className="mpd-btn" onClick={() => setConfirmMerge(false)} disabled={!!busy}>
                  إلغاء
                </button>
              </div>
            )}
            {state === 'merged' && (
              <button type="button" className="mpd-btn" onClick={() => void act('rollback')} disabled={!!busy}>
                {busy === 'rollback' ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />} تراجع عن هذا التعديل
              </button>
            )}
            <a className="mpd-btn is-ghost" href={data.pr.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} /> GitHub
            </a>
          </div>
        </>
      )}
    </div>
  );
};

/** Claude-style task list: what Gemini is doing now, what is done, what is next. */
const PlanCard: React.FC<{ steps: PlanStep[]; live: boolean }> = ({ steps, live }) => {
  const done = steps.filter((s) => s.status === 'done').length;
  return (
    <div className={`mpd-card mpd-plan ${live ? 'is-live' : ''}`}>
      <div className="mpd-plan-head">
        <ListChecks size={16} />
        <strong>خطوات العمل</strong>
        <span className="mpd-plan-count">
          {done}/{steps.length}
        </span>
      </div>
      <div className="mpd-plan-bar">
        <i style={{ width: `${steps.length ? (done / steps.length) * 100 : 0}%` }} />
      </div>
      <ol className="mpd-plan-list">
        {steps.map((st, i) => {
          const active = st.status === 'in_progress';
          return (
            <li key={i} className={`is-${st.status}`}>
              <span className="mpd-plan-icon">
                {st.status === 'done' ? (
                  <CheckCircle2 size={16} />
                ) : active ? (
                  live ? <Loader2 size={16} className="animate-spin" /> : <CircleDot size={16} />
                ) : (
                  <Circle size={16} />
                )}
              </span>
              <span>{st.title}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
};

/** Questions with choices (like Claude asking before it builds). */
const QuestionCard: React.FC<{
  ev: AgentEvent;
  live: boolean;
  onSubmit: (answers: Array<{ chosen: string[]; other?: string }>) => Promise<void>;
}> = ({ ev, live, onSubmit }) => {
  const qs = ev.questions || [];
  const [chosen, setChosen] = useState<string[][]>(() => qs.map(() => []));
  const [other, setOther] = useState<string[]>(() => qs.map(() => ''));
  const [otherOpen, setOtherOpen] = useState<boolean[]>(() => qs.map(() => false));
  const [busy, setBusy] = useState(false);

  const toggle = (qi: number, label: string, multi: boolean) => {
    setChosen((prev) =>
      prev.map((c, i) => {
        if (i !== qi) return c;
        if (multi) return c.includes(label) ? c.filter((x) => x !== label) : [...c, label];
        return c[0] === label ? [] : [label];
      })
    );
    if (!multi) setOtherOpen((p) => p.map((o, i) => (i === qi ? false : o)));
  };
  const complete = qs.every((_, i) => chosen[i]?.length || other[i]?.trim());

  if (!live) {
    return (
      <div className="mpd-card mpd-question is-done">
        <div className="mpd-question-head">
          <HelpCircle size={16} />
          <strong>{ev.answered === 'cancelled' ? 'أُلغيت الأسئلة' : 'أسئلة Gemini'}</strong>
        </div>
        {qs.map((q, i) => {
          const a = ev.answers?.[i];
          return (
            <div key={i} className="mpd-q-summary">
              <span>{q.question}</span>
              {a && <b>{[...a.chosen, ...(a.other ? [a.other] : [])].join('، ')}</b>}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="mpd-card mpd-question is-live">
      <div className="mpd-question-head">
        <HelpCircle size={16} />
        <strong>Gemini يحتاج رأيك قبل أن يكمل</strong>
      </div>
      {qs.map((q, qi) => (
        <div key={qi} className="mpd-q">
          <div className="mpd-q-title">
            {q.header && <span className="mpd-q-chip">{q.header}</span>}
            <span>{q.question}</span>
            {q.multiSelect && <em>(يمكن اختيار أكثر من واحد)</em>}
          </div>
          <div className="mpd-q-options">
            {q.options.map((op) => {
              const on = chosen[qi]?.includes(op.label);
              return (
                <button key={op.label} type="button" className={`mpd-q-option ${on ? 'is-on' : ''}`} onClick={() => toggle(qi, op.label, !!q.multiSelect)}>
                  <span className={`mpd-q-mark ${q.multiSelect ? 'is-box' : ''}`}>{on && <Check size={12} />}</span>
                  <span className="mpd-q-text">
                    <strong>{op.label}</strong>
                    {op.description && <small>{op.description}</small>}
                  </span>
                </button>
              );
            })}
            {otherOpen[qi] ? (
              <input
                className="mpd-q-other"
                autoFocus
                value={other[qi]}
                placeholder="اكتب إجابتك…"
                onChange={(e) => {
                  const v = e.target.value;
                  setOther((p) => p.map((o, i) => (i === qi ? v : o)));
                  if (!q.multiSelect && v.trim()) setChosen((p) => p.map((c, i) => (i === qi ? [] : c)));
                }}
              />
            ) : (
              <button type="button" className="mpd-q-option is-other" onClick={() => setOtherOpen((p) => p.map((o, i) => (i === qi ? true : o)))}>
                <span className="mpd-q-mark" />
                <span className="mpd-q-text">
                  <strong>إجابة أخرى…</strong>
                </span>
              </button>
            )}
          </div>
        </div>
      ))}
      <div className="mpd-actions">
        <button
          type="button"
          className="mpd-btn is-primary"
          disabled={!complete || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onSubmit(qs.map((_, i) => ({ chosen: chosen[i] || [], other: other[i]?.trim() || undefined })));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} أرسل الإجابة
        </button>
        <span className="mpd-muted">أو اكتب إجابتك في الأسفل</span>
      </div>
    </div>
  );
};

const CONNECTION_ICONS: Record<string, React.ElementType> = {
  gemini: Sparkles,
  github: GitPullRequest,
  database: Database,
  hostinger: Server,
};

const ConnectionsPanel: React.FC<{
  checks: Record<string, ConnectionCheck> | null;
  checking: boolean;
  checkedAt: number;
  onCheck: () => void;
  onClose: () => void;
}> = ({ checks, checking, checkedAt, onCheck, onClose }) => (
  <div className="mpd-conn-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label="حالة الربط">
    <div className="mpd-conn" onClick={(e) => e.stopPropagation()}>
      <div className="mpd-conn-head">
        <Activity size={16} />
        <strong>حالة الربط</strong>
        {checkedAt > 0 && <span className="mpd-muted">آخر فحص {new Date(checkedAt).toLocaleTimeString('ar-IQ-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}</span>}
        <button type="button" className="mpd-btn" onClick={onCheck} disabled={checking}>
          {checking ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} افحص الآن
        </button>
        <button type="button" className="mpd-icon-btn" onClick={onClose} aria-label="إغلاق">
          <X size={16} />
        </button>
      </div>
      <div className="mpd-conn-grid">
        {(['gemini', 'github', 'database', 'hostinger'] as const).map((k) => {
          const c = checks?.[k];
          const Icon = CONNECTION_ICONS[k];
          const state = !c ? 'wait' : c.ok ? 'ok' : 'bad';
          return (
            <div key={k} className={`mpd-conn-card is-${state}`}>
              <div className="mpd-conn-title">
                <Icon size={16} />
                <strong>{c?.title || { gemini: 'Gemini', github: 'GitHub', database: 'قاعدة البيانات', hostinger: 'Hostinger' }[k]}</strong>
                <span className="mpd-conn-dot" />
                <em>{!c ? (checking ? 'يفحص…' : '—') : c.ok ? 'مربوط' : 'مشكلة'}</em>
              </div>
              {c?.lines.map((l, i) => (
                <div key={i} className="mpd-conn-line">
                  {l}
                </div>
              ))}
              {c && <div className="mpd-conn-ms">{c.ms} ms</div>}
            </div>
          );
        })}
      </div>
    </div>
  </div>
);

const AttachmentChips: React.FC<{ items: AttachmentMeta[] }> = ({ items }) => (
  <div className="mpd-att-row">
    {items.map((a, i) =>
      a.thumb ? (
        <figure key={i} className="mpd-att-img" title={a.name}>
          <img src={a.thumb} alt={a.name} />
        </figure>
      ) : (
        <div key={i} className="mpd-att-file" title={a.name}>
          <FileText size={16} />
          <div>
            <span>{a.name}</span>
            <em>{formatBytes(a.size)}</em>
          </div>
        </div>
      )
    )}
  </div>
);

// ---------------------------------------------------------------------------
// Voice recorder
// ---------------------------------------------------------------------------

function pickRecorderMime(): string {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const m of options) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return '';
}

function useVoiceRecorder(onDone: (blob: Blob, mimeType: string, durationSec: number) => void, onError: (msg: string) => void) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startRef = useRef(0);
  const cancelledRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const ctxRef = useRef<AudioContext | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  const cleanup = useCallback(() => {
    window.clearInterval(timerRef.current);
    window.cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
    setRecording(false);
    setLevel(0);
  }, []);

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError('المتصفح لا يدعم تسجيل الصوت.');
      return;
    }
    try {
      // Clear speech: echo/noise removal and automatic level, mono, good bitrate.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000 },
      });
      streamRef.current = stream;
      const mime = pickRecorderMime();
      const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 96_000 });
      chunksRef.current = [];
      cancelledRef.current = false;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        const dur = (Date.now() - startRef.current) / 1000;
        const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
        const blob = new Blob(chunksRef.current, { type });
        cleanup();
        if (!cancelledRef.current && blob.size > 0) doneRef.current(blob, type, dur);
      };
      recRef.current = rec;
      startRef.current = Date.now();
      rec.start(250);
      setRecording(true);
      setElapsed(0);
      timerRef.current = window.setInterval(() => {
        const s = (Date.now() - startRef.current) / 1000;
        setElapsed(s);
        if (s >= MAX_RECORD_SEC && rec.state !== 'inactive') rec.stop();
      }, 200);
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        ctxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
          setLevel(Math.min(1, peak / 64));
          rafRef.current = window.requestAnimationFrame(tick);
        };
        tick();
      } catch {
        /* level meter is optional */
      }
    } catch {
      cleanup();
      onError('لم يُسمح باستخدام الميكروفون. اسمح به من إعدادات المتصفح.');
    }
  }, [cleanup, onError]);

  const stop = useCallback(() => {
    if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop();
  }, []);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    stop();
  }, [stop]);

  useEffect(() => () => cleanup(), [cleanup]);

  return { recording, elapsed, level, start, stop, cancel };
}

// ---------------------------------------------------------------------------
// Main section
// ---------------------------------------------------------------------------

interface Props {
  pageTitle?: string;
  showToast: (msg: string) => void;
  onOpenAdminDrawer?: () => void;
}

const SUGGESTIONS: Array<{ icon: React.ElementType; text: string }> = [
  { icon: Server, text: 'افحص صحة الخادم وقاعدة البيانات وأعطني ملخصاً' },
  { icon: Database, text: 'كم مطعم ومتجر عندنا، وكم منها باقته مدفوعة؟' },
  { icon: Code2, text: 'اشرح لي كيف تعمل صفحة الطلبات في لوحة التحكم' },
  { icon: Globe, text: 'تحقق من آخر عملية نشر على Hostinger' },
];

export const AdminDevAgentSection: React.FC<Props> = ({ pageTitle, showToast, onOpenAdminDrawer }) => {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [current, setCurrent] = useState<AgentSessionView | null>(null);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [dragging, setDragging] = useState(false);
  const [speakingId, setSpeakingId] = useState('');
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [copiedId, setCopiedId] = useState('');
  const [connOpen, setConnOpen] = useState(false);
  const [checks, setChecks] = useState<Record<string, ConnectionCheck> | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState(0);
  const [voiceMode, setVoiceMode] = useState(() => {
    try {
      return localStorage.getItem('mpd-voice-mode') === '1';
    } catch {
      return false;
    }
  });
  const lastSpokenRef = useRef('');
  const logRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const stickToBottom = useRef(true);

  // ---------- data ----------
  const loadSessions = useCallback(async () => {
    try {
      const res = await api<{ sessions: SessionListItem[] }>('GET', `${BASE}/sessions`);
      setSessions(res.sessions);
      return res.sessions;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'تعذّر التحميل');
      return [];
    }
  }, []);

  const openSession = useCallback(
    async (id: string) => {
      try {
        const res = await api<{ session: AgentSessionView }>('GET', `${BASE}/sessions/${id}`);
        setCurrent(res.session);
        stickToBottom.current = true;
        if (window.innerWidth <= 900) setSidebarOpen(false);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'تعذّر فتح المحادثة');
      }
    },
    [showToast]
  );

  const newChat = useCallback(() => {
    setCurrent(null);
    setDraft('');
    setFiles([]);
    if (window.innerWidth <= 900) setSidebarOpen(false);
    window.setTimeout(() => textRef.current?.focus(), 50);
  }, []);

  const runChecks = useCallback(async () => {
    setChecking(true);
    try {
      const res = await api<{ checks: Record<string, ConnectionCheck>; checkedAt: number }>('GET', `${BASE}/connections`);
      setChecks(res.checks);
      setCheckedAt(res.checkedAt);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذّر الفحص');
    } finally {
      setChecking(false);
    }
  }, [showToast]);

  useEffect(() => {
    void (async () => {
      try {
        setStatus(await api<AgentStatus>('GET', `${BASE}/status`));
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'تعذّر التحميل');
        return;
      }
      await loadSessions();
      void runChecks();
    })();
  }, [loadSessions, runChecks]);

  // Live polling while Gemini works
  const running = current?.status === 'running';
  useEffect(() => {
    if (!current || !running) return undefined;
    let alive = true;
    const timer = window.setInterval(async () => {
      try {
        const res = await api<{ session: AgentSessionView }>('GET', `${BASE}/sessions/${current.id}`);
        if (!alive) return;
        setCurrent(res.session);
        if (res.session.status !== 'running') void loadSessions();
      } catch {
        /* keep polling */
      }
    }, 700);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [current?.id, running, loadSessions]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-scroll only when the reader is already at the bottom
  useEffect(() => {
    if (stickToBottom.current) bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [current?.events.length, current?.draft, current?.status]);

  const onLogScroll = () => {
    const el = logRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  // Auto-grow textarea
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(220, el.scrollHeight)}px`;
  }, [draft]);

  // ---------- files ----------
  const addFiles = useCallback(
    async (list: FileList | File[]) => {
      const incoming = Array.from(list);
      const room = MAX_FILES - files.length;
      if (incoming.length > room) showToast(`الحد الأقصى ${MAX_FILES} ملفات في الرسالة`);
      const accepted: PendingFile[] = [];
      for (const f of incoming.slice(0, Math.max(0, room))) {
        if (f.size > MAX_FILE_BYTES) {
          showToast(`${f.name}: أكبر من 8MB`);
          continue;
        }
        if (/(^|\/)\.env($|\.)/i.test(f.name) && !/\.example$/i.test(f.name)) {
          showToast('لا ترفع ملفات .env — فيها أسرار');
          continue;
        }
        try {
          const [data, thumb] = await Promise.all([readFileBase64(f), makeThumb(f)]);
          accepted.push({ key: `${f.name}-${f.size}-${Math.random()}`, name: f.name, mimeType: guessMime(f), size: f.size, data, thumb });
        } catch {
          showToast(`تعذّر قراءة ${f.name}`);
        }
      }
      if (accepted.length) setFiles((prev) => [...prev, ...accepted]);
    },
    [files.length, showToast]
  );

  const onPaste = (e: React.ClipboardEvent) => {
    const imgs = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
    if (imgs.length) {
      e.preventDefault();
      void addFiles(imgs);
    }
  };

  // ---------- sending ----------
  const answer = async (answers: Array<{ chosen: string[]; other?: string }>) => {
    if (!current) return;
    try {
      const res = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions/${current.id}/answer`, { answers });
      stickToBottom.current = true;
      setCurrent(res.session);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذّر إرسال الإجابة');
    }
  };

  const send = async (opts?: { text?: string; audio?: { mimeType: string; data: string; durationSec: number } }) => {
    const text = (opts?.text ?? draft).trim();
    if (sending || running || current?.status === 'awaiting_confirm') return;
    if (current?.status === 'awaiting_answer' && (opts?.audio || files.length)) {
      showToast('أجب على الأسئلة أولاً (اختر أو اكتب إجابتك)');
      return;
    }
    if (!text && files.length === 0 && !opts?.audio) return;
    setSending(true);
    try {
      const target = current || (await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions`, {})).session;
      const res = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions/${target.id}/message`, {
        text,
        attachments: files.map((f) => ({ name: f.name, mimeType: f.mimeType, data: f.data, thumb: f.thumb })),
        ...(opts?.audio ? { audio: opts.audio } : {}),
      });
      stickToBottom.current = true;
      setCurrent(res.session);
      setDraft('');
      setFiles([]);
      void loadSessions();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذّر الإرسال');
    } finally {
      setSending(false);
    }
  };

  const voice = useVoiceRecorder(
    (blob, mimeType, durationSec) => {
      if (durationSec < 0.8) {
        showToast('التسجيل قصير جداً');
        return;
      }
      void readFileBase64(blob).then((data) => send({ audio: { mimeType, data, durationSec } }));
    },
    useCallback((msg: string) => showToast(msg), [showToast])
  );

  const decide = async (approve: boolean) => {
    if (!current) return;
    try {
      const res = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions/${current.id}/confirm`, { approve });
      setCurrent(res.session);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'فشل الإجراء');
    }
  };

  const stop = async () => {
    if (!current) return;
    try {
      const res = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions/${current.id}/stop`, {});
      setCurrent(res.session);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'فشل الإيقاف');
    }
  };

  const removeSession = async (id: string) => {
    try {
      await api('DELETE', `${BASE}/sessions/${id}`);
      if (current?.id === id) setCurrent(null);
      void loadSessions();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذّر الحذف');
    }
  };

  // ---------- read aloud ----------
  const speak = (id: string, text: string) => {
    const synth = window.speechSynthesis;
    if (!synth) {
      showToast('المتصفح لا يدعم القراءة الصوتية');
      return;
    }
    if (speakingId === id) {
      synth.cancel();
      setSpeakingId('');
      return;
    }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(stripForSpeech(text));
    u.lang = 'ar-SA';
    const arVoice = synth.getVoices().find((v) => v.lang?.toLowerCase().startsWith('ar'));
    if (arVoice) u.voice = arVoice;
    u.onend = () => setSpeakingId('');
    u.onerror = () => setSpeakingId('');
    setSpeakingId(id);
    synth.speak(u);
  };

  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  // Voice conversation mode: read each new reply aloud when Gemini finishes.
  const prevStatusRef = useRef<string>('');
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = current?.status || '';
    if (!voiceMode || !current || prev !== 'running' || current.status === 'running') return;
    const last = [...current.events].reverse().find((e) => e.kind === 'assistant' || e.kind === 'user');
    if (last?.kind === 'assistant' && last.text && lastSpokenRef.current !== last.id) {
      lastSpokenRef.current = last.id;
      speak(last.id, last.text);
    }
  }, [current?.status, current?.events.length, voiceMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleVoiceMode = () => {
    setVoiceMode((v) => {
      const next = !v;
      try {
        localStorage.setItem('mpd-voice-mode', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      if (!next) window.speechSynthesis?.cancel();
      showToast(next ? 'وضع المحادثة الصوتية: سأقرأ لك كل رد بصوت' : 'أُوقفت القراءة التلقائية');
      return next;
    });
  };

  const copyText = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(''), 1500);
    });
  };

  // ---------- derived ----------
  const lastUndecidedConfirmId = useMemo(() => {
    if (current?.status !== 'awaiting_confirm') return '';
    const ev = [...(current.events || [])].reverse().find((e) => e.kind === 'confirm' && !e.decision);
    return ev?.id || '';
  }, [current]);

  /** Groups consecutive tool events into one «work steps» block. */
  const blocks = useMemo(() => {
    const out: Array<{ type: 'event'; ev: AgentEvent } | { type: 'steps'; id: string; steps: AgentEvent[] }> = [];
    for (const ev of current?.events || []) {
      const prev = out[out.length - 1];
      if (ev.kind === 'tool') {
        if (prev && prev.type === 'steps') prev.steps.push(ev);
        else out.push({ type: 'steps', id: ev.id, steps: [ev] });
      } else out.push({ type: 'event', ev });
    }
    return out;
  }, [current?.events]);

  const groupedSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? sessions.filter((s) => s.title.toLowerCase().includes(q)) : sessions;
    const groups: Array<{ label: string; items: SessionListItem[] }> = [];
    for (const s of list) {
      const label = dayGroup(s.updatedAt);
      const g = groups.find((x) => x.label === label);
      if (g) g.items.push(s);
      else groups.push({ label, items: [s] });
    }
    return groups;
  }, [sessions, query]);

  const awaiting = current?.status === 'awaiting_confirm';
  const awaitingAnswer = current?.status === 'awaiting_answer';
  const noGemini = status !== null && !status.gemini;
  const canSend = !noGemini && !awaiting && !sending && !running && (draft.trim().length > 0 || (!awaitingAnswer && files.length > 0));
  const keyState = current?.geminiKey || status?.geminiKey;
  const liveQuestionId = awaitingAnswer ? [...(current?.events || [])].reverse().find((e) => e.kind === 'question' && !e.answered)?.id || '' : '';
  const lastPlanId = [...(current?.events || [])].reverse().find((e) => e.kind === 'plan')?.id || '';
  const connBad = checks ? Object.values(checks).filter((c) => !c.ok).length : 0;
  const isEmpty = !current || current.events.length === 0;

  if (loadError && !status) {
    return (
      <div className="mpd" dir="rtl">
        <div className="mpd-banner is-error">
          <ShieldAlert size={18} /> {loadError}
        </div>
      </div>
    );
  }

  // ---------- composer ----------
  const composer = (
    <div
      className={`mpd-composer ${dragging ? 'is-drag' : ''} ${voice.recording ? 'is-recording' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files?.length) void addFiles(e.dataTransfer.files);
      }}
    >
      {files.length > 0 && (
        <div className="mpd-pending">
          {files.map((f) => (
            <div key={f.key} className={`mpd-pending-item ${f.thumb ? 'is-img' : ''}`} title={f.name}>
              {f.thumb ? (
                <img src={f.thumb} alt={f.name} />
              ) : (
                <>
                  <FileText size={16} />
                  <div>
                    <span>{f.name}</span>
                    <em>{formatBytes(f.size)}</em>
                  </div>
                </>
              )}
              <button type="button" aria-label="إزالة" onClick={() => setFiles((p) => p.filter((x) => x.key !== f.key))}>
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        accept="image/*,application/pdf,.txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.css,.html,.sql,.yml,.yaml,.xml,.log"
        onChange={(e) => {
          if (e.target.files?.length) void addFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {voice.recording ? (
        <div className="mpd-composer-row is-rec">
          <button type="button" className="mpd-tool-btn" onClick={voice.cancel} title="إلغاء التسجيل">
            <Trash2 size={15} />
          </button>
          <div className="mpd-recbar">
            <span className="mpd-rec-dot" />
            <span className="mpd-rec-time">{formatDuration(voice.elapsed)}</span>
            <div className="mpd-rec-wave" aria-hidden>
              {Array.from({ length: 28 }).map((_, i) => (
                <i key={i} style={{ transform: `scaleY(${0.15 + voice.level * (0.35 + 0.65 * Math.abs(Math.sin(i * 1.7 + voice.elapsed * 6)))})` }} />
              ))}
            </div>
            <span className="mpd-rec-hint">يسجّل… اضغط ↑ للإرسال</span>
          </div>
          <button type="button" className="mpd-send is-rec" onClick={voice.stop} title="إرسال التسجيل">
            <ArrowUp size={16} />
          </button>
        </div>
      ) : (
        <div className="mpd-composer-row">
          <button
            type="button"
            className="mpd-tool-btn is-attach"
            onClick={() => fileInputRef.current?.click()}
            title="إرفاق ملف أو صورة"
            disabled={running || awaiting}
          >
            <Plus size={17} />
          </button>

          <textarea
            ref={textRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (canSend) void send();
              }
            }}
            placeholder={
              noGemini
                ? 'مفاتيح Gemini غير مضافة على الخادم'
                : awaiting
                  ? 'وافق أو ارفض الإجراء المعلّق أولاً'
                  : awaitingAnswer
                    ? 'اختر من الأسئلة أعلاه… أو اكتب إجابتك هنا'
                    : 'اكتب لـ Gemini… أو أرفق صورة أو ملفاً'
            }
            rows={1}
            disabled={noGemini || awaiting}
          />

          <div className="mpd-composer-end">
            <span className="mpd-model-chip" title="مفتاح Gemini الذي يعمل الآن">
              <KeyRound size={11} /> {keyState?.total ? `${keyState.activeNumber}/${keyState.total}` : status?.model || 'Gemini'}
            </span>
            {ttsSupported && (
              <button
                type="button"
                className={`mpd-tool-btn ${voiceMode ? 'is-on' : ''}`}
                onClick={toggleVoiceMode}
                title={voiceMode ? 'وضع المحادثة الصوتية مفعّل: يقرأ كل رد بصوت' : 'تفعيل وضع المحادثة الصوتية (يقرأ الردود بصوت)'}
              >
                <Headphones size={15} />
              </button>
            )}
            {!running && (
              <button
                type="button"
                className="mpd-tool-btn"
                onClick={() => void voice.start()}
                title="تسجيل رسالة صوتية"
                disabled={noGemini || awaiting || sending}
              >
                <Mic size={15} />
              </button>
            )}
            {running ? (
              <button type="button" className="mpd-send is-stop" onClick={() => void stop()} title="إيقاف" disabled={current?.stopping}>
                <Square size={12} fill="currentColor" />
              </button>
            ) : (
              <button type="button" className="mpd-send" onClick={() => void send()} disabled={!canSend} title="إرسال">
                {sending ? <Loader2 size={15} className="animate-spin" /> : <ArrowUp size={16} />}
              </button>
            )}
          </div>
        </div>
      )}
      {dragging && <div className="mpd-drop-hint">أفلت الملفات هنا</div>}
    </div>
  );

  return (
    <div className={`mpd ${sidebarOpen ? 'has-sidebar' : ''}`} dir="rtl">
      {/* ---------------- Main (Full workspace width) ---------------- */}
      <section className="mpd-main">
        <header className="mpd-top">
          <div className="mpd-top-start">
            {onOpenAdminDrawer && (
              <button
                type="button"
                className="mpd-mobile-nav-btn"
                onClick={onOpenAdminDrawer}
                title="قائمة لوحة الإدارة"
                aria-label="قائمة لوحة الإدارة"
              >
                <Menu size={17} />
              </button>
            )}
            <div className="mpd-top-title">
              <strong>{current?.title && !isEmpty ? current.title : pageTitle || 'برمجة الموقع'}</strong>
            </div>
            <button type="button" className="mpd-top-new" onClick={newChat} title="بدء محادثة جديدة">
              <Plus size={15} />
              <span>محادثة جديدة</span>
            </button>
          </div>
          <div className="mpd-top-end">
            <button
              type="button"
              className={`mpd-conn-pill ${!checks ? 'is-wait' : connBad ? 'is-bad' : 'is-ok'}`}
              onClick={() => setConnOpen((v) => !v)}
              title="حالة الربط مع Gemini و GitHub وقاعدة البيانات و Hostinger"
            >
              {checking ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}
              <span>{!checks ? 'يفحص الربط…' : connBad ? `${connBad} مشكلة في الربط` : 'كل شيء مربوط'}</span>
            </button>
            <button
              type="button"
              className={`mpd-side-toggle ${sidebarOpen ? 'is-open' : ''}`}
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? 'إغلاق قائمة المحادثات' : 'فتح قائمة المحادثات'}
              aria-expanded={sidebarOpen}
            >
              {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
              <span>المحادثات</span>
              {sessions.length > 0 && <em>{sessions.length}</em>}
            </button>
          </div>
        </header>

        {connOpen && <ConnectionsPanel checks={checks} checking={checking} checkedAt={checkedAt} onCheck={() => void runChecks()} onClose={() => setConnOpen(false)} />}

        {status && !status.github && (
          <div className="mpd-banner is-warn">
            <AlertTriangle size={17} />
            <span>تعديل الكود غير مفعّل: أضف GITHUB_TOKEN في متغيرات البيئة على Hostinger ثم أعد التشغيل.</span>
          </div>
        )}

        {isEmpty ? (
          <div className="mpd-welcome">
            <div className="mpd-hello">
              <span className="mpd-hello-mark">
                <Sparkles size={26} />
              </span>
              <h1>كيف أساعدك في الموقع اليوم؟</h1>
              <p>أعدّل الكود (بعد اعتمادك)، وأقرأ وأعدّل قاعدة البيانات، وأدير Hostinger. أرفق صورة أو ملفاً، أو سجّل صوتك.</p>
            </div>
            {composer}
            <div className="mpd-suggest">
              {SUGGESTIONS.map(({ icon: Icon, text }) => (
                <button key={text} type="button" onClick={() => void send({ text })} disabled={noGemini || sending}>
                  <Icon size={15} /> {text}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="mpd-log" ref={logRef} onScroll={onLogScroll}>
              <div className="mpd-thread">
                {blocks.map((b, idx) => {
                  if (b.type === 'steps') {
                    const live = running && idx === blocks.length - 1 && !current?.draft;
                    return <ToolSteps key={b.id} steps={b.steps} live={live} />;
                  }
                  const ev = b.ev;
                  if (ev.kind === 'user') {
                    return (
                      <div key={ev.id} className="mpd-user">
                        {ev.attachments && ev.attachments.length > 0 && <AttachmentChips items={ev.attachments} />}
                        {ev.voice && (
                          <div className="mpd-voice">
                            <span className="mpd-voice-head">
                              <Mic size={14} /> رسالة صوتية · {formatDuration(ev.voice.durationSec)}
                            </span>
                            {ev.voice.transcribing ? (
                              <em>
                                <Loader2 size={12} className="animate-spin" /> أستمع…
                              </em>
                            ) : (
                              ev.voice.transcript && <q>{ev.voice.transcript}</q>
                            )}
                          </div>
                        )}
                        {ev.text && <div className="mpd-user-bubble">{ev.text}</div>}
                      </div>
                    );
                  }
                  if (ev.kind === 'assistant') {
                    return (
                      <div key={ev.id} className="mpd-bot">
                        <span className="mpd-bot-mark">
                          <Sparkles size={15} />
                        </span>
                        <div className="mpd-bot-body">
                          <Markdown text={ev.text || ''} />
                          <div className="mpd-msg-actions">
                            <button type="button" onClick={() => copyText(ev.id, ev.text || '')} title="نسخ">
                              {copiedId === ev.id ? <Check size={14} /> : <Copy size={14} />}
                            </button>
                            <button type="button" onClick={() => speak(ev.id, ev.text || '')} title={speakingId === ev.id ? 'إيقاف القراءة' : 'اقرأ بصوت'}>
                              {speakingId === ev.id ? <VolumeX size={14} /> : <Volume2 size={14} />}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  }
                  if (ev.kind === 'confirm') {
                    const live = ev.id === lastUndecidedConfirmId;
                    return (
                      <div key={ev.id} className={`mpd-card mpd-confirm ${live ? 'is-live' : ''}`}>
                        <div className="mpd-confirm-head">
                          <ShieldAlert size={17} />
                          <strong>يحتاج موافقتك</strong>
                          {ev.decision && <span className={`mpd-pill is-${ev.decision}`}>{ev.decision === 'approved' ? 'نُفّذ' : 'رُفض'}</span>}
                        </div>
                        <div className="mpd-confirm-text">{ev.text}</div>
                        {ev.label && <div className="mpd-muted">{ev.label}</div>}
                        {live && (
                          <div className="mpd-actions">
                            <button type="button" className="mpd-btn is-danger" onClick={() => void decide(true)}>
                              <Check size={15} /> نفّذ
                            </button>
                            <button type="button" className="mpd-btn" onClick={() => void decide(false)}>
                              <X size={15} /> ارفض
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  }
                  if (ev.kind === 'plan' && ev.plan) {
                    return <PlanCard key={ev.id} steps={ev.plan} live={running && ev.id === lastPlanId} />;
                  }
                  if (ev.kind === 'question') {
                    return <QuestionCard key={ev.id} ev={ev} live={ev.id === liveQuestionId} onSubmit={answer} />;
                  }
                  if (ev.kind === 'notice') {
                    return (
                      <div key={ev.id} className="mpd-notice">
                        <KeyRound size={15} />
                        <span>{ev.text}</span>
                      </div>
                    );
                  }
                  if (ev.kind === 'pr' && ev.pr) {
                    return <PrCard key={ev.id} number={ev.pr.number} title={ev.pr.title} showToast={showToast} />;
                  }
                  if (ev.kind === 'error') {
                    return (
                      <div key={ev.id} className="mpd-banner is-error">
                        <XCircle size={16} /> {ev.text}
                      </div>
                    );
                  }
                  return (
                    <div key={ev.id} className="mpd-system">
                      {ev.text}
                    </div>
                  );
                })}

                {running && (
                  <div className="mpd-bot">
                    <span className="mpd-bot-mark is-busy">
                      <Sparkles size={15} />
                    </span>
                    <div className="mpd-bot-body">
                      {current?.draft ? (
                        <Markdown text={current.draft} live />
                      ) : (
                        <div className="mpd-thinking">
                          <i />
                          <i />
                          <i />
                          <span>{current?.stopping ? 'يتوقف…' : 'يفكّر…'}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                <div ref={bottomRef} />
              </div>
            </div>
            <div className="mpd-dock">
              {running &&
                (() => {
                  const plan = current?.events.find((e) => e.id === lastPlanId)?.plan;
                  const now = plan?.find((s) => s.status === 'in_progress');
                  if (!plan || !now) return null;
                  const done = plan.filter((s) => s.status === 'done').length;
                  return (
                    <div className="mpd-now">
                      <Loader2 size={13} className="animate-spin" />
                      <span>
                        الآن: <b>{now.title}</b>
                      </span>
                      <em>
                        {done}/{plan.length}
                      </em>
                    </div>
                  );
                })()}
              {composer}
              <div className="mpd-disclaimer">تعديلات الكود لا تُنشر إلا بعد «اعتمد وانشر»، والحذف ينتظر «نفّذ».</div>
            </div>
          </>
        )}
      </section>

      {sidebarOpen && <div className="mpd-scrim" onClick={() => setSidebarOpen(false)} />}

      {/* ---------------- Left Sidebar (Collapsible Conversations) ---------------- */}
      <aside className="mpd-side" aria-label="قائمة المحادثات">
        <div className="mpd-side-top">
          <button type="button" className="mpd-new" onClick={newChat}>
            <Plus size={16} /> محادثة جديدة
          </button>
          <button type="button" className="mpd-icon-btn" onClick={() => setSidebarOpen(false)} title="إغلاق القائمة" aria-label="إغلاق القائمة">
            <X size={17} />
          </button>
        </div>
        <label className="mpd-search">
          <Search size={14} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث في المحادثات" />
        </label>
        <div className="mpd-side-list">
          {groupedSessions.length === 0 && <div className="mpd-muted mpd-pad">لا توجد محادثات</div>}
          {groupedSessions.map((g) => (
            <div key={g.label} className="mpd-side-group">
              <div className="mpd-side-label">{g.label}</div>
              {g.items.map((s) => (
                <div key={s.id} className={`mpd-side-item ${current?.id === s.id ? 'is-active' : ''}`}>
                  <button type="button" onClick={() => void openSession(s.id)} title={s.title}>
                    {s.title}
                  </button>
                  <button type="button" className="mpd-side-del" aria-label="حذف المحادثة" onClick={() => void removeSession(s.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
        <button type="button" className="mpd-side-foot" onClick={() => setConnOpen(true)} title="حالة الربط">
          {(['gemini', 'github', 'database', 'hostinger'] as const).map((k) => {
            const c = checks?.[k];
            const label = { gemini: 'Gemini', github: 'GitHub', database: 'قاعدة البيانات', hostinger: 'Hostinger' }[k];
            return (
              <span key={k} className={!c ? 'is-wait' : c.ok ? 'is-on' : 'is-off'}>
                <i />
                {label}
              </span>
            );
          })}
        </button>
      </aside>
    </div>
  );
};

export default AdminDevAgentSection;
