/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Message pieces of the «برمجة الموقع» page: formatted replies, work steps, change (PR) cards,
 * the task list, question cards, attachments and the settings sheet.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  CircleDot,
  Code2,
  Copy,
  Database,
  ExternalLink,
  FileText,
  GitPullRequest,
  Globe,
  Loader2,
  RefreshCw,
  RotateCcw,
  Server,
  Sparkles,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  api,
  BASE,
  formatBytes,
  type AgentEvent,
  type AttachmentMeta,
  type ConnectionCheck,
  type PlanStep,
  type PrView,
} from './api';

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
    <div className="dc-code">
      <div className="dc-code-head">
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

function MarkdownImpl({ text, live }: { text: string; live?: boolean }) {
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
    <div className={`dc-md${live ? ' is-live' : ''}`}>
      {nodes}
      {live && <span className="dc-caret" />}
    </div>
  );
}

/** Parsed once per text: finished replies are not re-parsed on every live update. */
export const Markdown = React.memo(MarkdownImpl);

// ---------------------------------------------------------------------------
// Work steps — always shown in full
// ---------------------------------------------------------------------------

function toolIcon(tool?: string) {
  if (!tool) return Wrench;
  if (tool.startsWith('code_')) return Code2;
  if (tool.startsWith('db_')) return Database;
  if (tool.startsWith('hostinger')) return Server;
  if (tool.startsWith('site') || tool.startsWith('server')) return Globe;
  return Wrench;
}

const ToolStepsImpl: React.FC<{ steps: AgentEvent[]; live: boolean }> = ({ steps, live }) => (
  <ol className="dc-steps">
    {steps.map((st, i) => {
      const Icon = toolIcon(st.tool);
      const isLast = i === steps.length - 1;
      const state = st.ok === false ? 'is-fail' : live && isLast ? 'is-live' : 'is-done';
      return (
        <li key={st.id} className={state}>
          <span className="dc-step-ico">
            <Icon size={14} />
          </span>
          <span className="dc-step-text">
            <span>{st.label}</span>
            {st.tool && <code dir="ltr">{st.tool}</code>}
          </span>
          <span className="dc-step-state">
            {state === 'is-fail' ? (
              <XCircle size={14} />
            ) : state === 'is-live' ? (
              <Loader2 size={14} className="dc-spin" />
            ) : (
              <CheckCircle2 size={14} />
            )}
          </span>
        </li>
      );
    })}
  </ol>
);

/** Redrawn only when a step is added or changes state. */
export const ToolSteps = React.memo(
  ToolStepsImpl,
  (a, b) =>
    a.live === b.live &&
    a.steps.length === b.steps.length &&
    a.steps.every((st, i) => st === b.steps[i] || (st.id === b.steps[i].id && st.ok === b.steps[i].ok && st.label === b.steps[i].label))
);

// ---------------------------------------------------------------------------
// Change (PR) card
// ---------------------------------------------------------------------------

function DiffView({ patch }: { patch: string }) {
  if (!patch) return <div className="dc-muted">لا يوجد عرض للفرق (ملف كبير أو ثنائي)</div>;
  return (
    <pre className="dc-diff" dir="ltr">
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

export const PrCard: React.FC<{ number: number; title: string; toast: (m: string) => void }> = ({ number, title, toast }) => {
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
      toast(res.message);
      setConfirmMerge(false);
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'فشل الإجراء');
    } finally {
      setBusy('');
    }
  };

  const state = data?.pr.state || '';
  const adds = data?.files.reduce((n, f) => n + f.additions, 0) || 0;
  const dels = data?.files.reduce((n, f) => n + f.deletions, 0) || 0;

  return (
    <div className={`dc-card dc-pr is-${state || 'loading'}`}>
      <div className="dc-card-head">
        <span className="dc-card-ico">
          <GitPullRequest size={16} />
        </span>
        <div className="dc-card-title">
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
        <span className={`dc-pill is-${state}`}>
          {state === 'merged' ? 'منشور' : state === 'closed' ? 'مرفوض' : state === 'open' ? 'بانتظار اعتمادك' : '…'}
        </span>
      </div>

      {error && <div className="dc-error-line">{error}</div>}

      {data && (
        <>
          <button type="button" className="dc-link" onClick={() => setOpen((v) => !v)}>
            <ChevronDown size={14} className={open ? 'is-up' : ''} />
            {open ? 'إخفاء التغييرات' : 'عرض التغييرات'}
          </button>
          {open && (
            <div className="dc-files">
              {data.files.map((f) => (
                <details key={f.filename} className="dc-file" open={data.files.length <= 3}>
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

          <div className="dc-actions">
            {state === 'open' && !confirmMerge && (
              <>
                <button type="button" className="dc-btn is-primary" onClick={() => setConfirmMerge(true)} disabled={!!busy}>
                  <Check size={15} /> اعتمد وانشر
                </button>
                <button type="button" className="dc-btn" onClick={() => void act('close')} disabled={!!busy}>
                  {busy === 'close' ? <Loader2 size={15} className="dc-spin" /> : <X size={15} />} ارفض
                </button>
              </>
            )}
            {state === 'open' && confirmMerge && (
              <div className="dc-inline-confirm">
                <span>ينتشر على الموقع الحي خلال دقيقتين. متأكد؟</span>
                <button type="button" className="dc-btn is-primary" onClick={() => void act('merge')} disabled={!!busy}>
                  {busy === 'merge' ? <Loader2 size={15} className="dc-spin" /> : <Check size={15} />} نعم، انشر
                </button>
                <button type="button" className="dc-btn" onClick={() => setConfirmMerge(false)} disabled={!!busy}>
                  إلغاء
                </button>
              </div>
            )}
            {state === 'merged' && (
              <button type="button" className="dc-btn" onClick={() => void act('rollback')} disabled={!!busy}>
                {busy === 'rollback' ? <Loader2 size={15} className="dc-spin" /> : <RotateCcw size={15} />} تراجع عن هذا التعديل
              </button>
            )}
            <a className="dc-btn is-ghost" href={data.pr.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} /> GitHub
            </a>
          </div>
        </>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Task list
// ---------------------------------------------------------------------------

export const PlanCard: React.FC<{ steps: PlanStep[]; live: boolean }> = ({ steps, live }) => {
  const done = steps.filter((s) => s.status === 'done').length;
  return (
    <div className="dc-card dc-plan">
      <div className="dc-plan-head">
        <strong>خطوات العمل</strong>
        <span>
          {done}/{steps.length}
        </span>
      </div>
      <ol className="dc-plan-list">
        {steps.map((st, i) => {
          const active = st.status === 'in_progress';
          return (
            <li key={i} className={`is-${st.status}`}>
              <span className="dc-plan-ico">
                {st.status === 'done' ? (
                  <CheckCircle2 size={16} />
                ) : active ? (
                  live ? <Loader2 size={16} className="dc-spin" /> : <CircleDot size={16} />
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

// ---------------------------------------------------------------------------
// Questions with choices
// ---------------------------------------------------------------------------

export const QuestionCard: React.FC<{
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
      <div className="dc-card dc-question is-done">
        <div className="dc-q-done-head">{ev.answered === 'cancelled' ? 'أُلغيت الأسئلة' : 'إجاباتك'}</div>
        {qs.map((q, i) => {
          const a = ev.answers?.[i];
          return (
            <div key={i} className="dc-q-summary">
              <span>{q.question}</span>
              {a && <b>{[...a.chosen, ...(a.other ? [a.other] : [])].join('، ')}</b>}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="dc-card dc-question">
      {qs.map((q, qi) => (
        <div key={qi} className="dc-q">
          <div className="dc-q-title">
            {q.header && <span className="dc-q-chip">{q.header}</span>}
            <span>{q.question}</span>
            {q.multiSelect && <em>تگدر تختار أكثر من واحد</em>}
          </div>
          <div className="dc-q-options">
            {q.options.map((op, oi) => {
              const on = chosen[qi]?.includes(op.label);
              return (
                <button
                  key={op.label}
                  type="button"
                  className={`dc-q-option${on ? ' is-on' : ''}`}
                  onClick={() => toggle(qi, op.label, !!q.multiSelect)}
                >
                  <span className={`dc-q-mark${q.multiSelect ? ' is-box' : ''}`}>{on ? <Check size={12} /> : oi + 1}</span>
                  <span className="dc-q-text">
                    <strong>{op.label}</strong>
                    {op.description && <small>{op.description}</small>}
                  </span>
                </button>
              );
            })}
            {otherOpen[qi] ? (
              <input
                className="dc-q-other"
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
              <button
                type="button"
                className="dc-q-option is-other"
                onClick={() => setOtherOpen((p) => p.map((o, i) => (i === qi ? true : o)))}
              >
                <span className="dc-q-mark">…</span>
                <span className="dc-q-text">
                  <strong>إجابة ثانية</strong>
                </span>
              </button>
            )}
          </div>
        </div>
      ))}
      <div className="dc-actions">
        <button
          type="button"
          className="dc-btn is-primary"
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
          {busy ? <Loader2 size={15} className="dc-spin" /> : <Check size={15} />} أرسل
        </button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

export const AttachmentChips: React.FC<{ items: AttachmentMeta[] }> = ({ items }) => (
  <div className="dc-att-row">
    {items.map((a, i) =>
      a.thumb ? (
        <figure key={i} className="dc-att-img" title={a.name}>
          <img src={a.thumb} alt={a.name} />
        </figure>
      ) : (
        <div key={i} className="dc-att-file" title={a.name}>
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
// Settings sheet (connections live here)
// ---------------------------------------------------------------------------

const CONNECTIONS = [
  { key: 'gemini', label: 'Gemini', Icon: Sparkles },
  { key: 'github', label: 'GitHub', Icon: GitPullRequest },
  { key: 'database', label: 'قاعدة البيانات', Icon: Database },
  { key: 'hostinger', label: 'Hostinger', Icon: Server },
] as const;

interface ModelProbeResult {
  checkedAt: number;
  models: string[];
  rows: { slot: number; cells: { code: string; ms: number }[] }[];
}

const PROBE_CODE_LABEL: Record<string, string> = {
  ok: '✓',
  '503': 'مزدحم',
  '429': 'رصيد',
  '404': 'غير متاح',
  '403': 'مرفوض',
  '400': 'مرفوض',
  timeout: 'بطيء',
};

/** «فحص الموديلات»: one tiny request per key × model, sent from the server. */
const ModelProbe: React.FC = () => {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ModelProbeResult | null>(null);
  const [error, setError] = useState('');

  const run = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      setResult(await api<ModelProbeResult>('POST', `${BASE}/model-probe`, {}));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر الفحص');
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <div className="dc-modal-section">
      <div className="dc-modal-row">
        <span className="dc-modal-label">فحص الموديلات</span>
        <button type="button" className="dc-btn is-sm" onClick={() => void run()} disabled={busy}>
          {busy ? <Loader2 size={14} className="dc-spin" /> : <Sparkles size={14} />} {busy ? 'يفحص…' : 'افحص'}
        </button>
      </div>
      <div className="dc-muted dc-modal-sub">
        يرسل من الخادم طلباً صغيراً جداً بكل مفتاح على كل موديل (بدون إظهار المفاتيح) حتى تعرف أيها يخدمه Google الآن.
      </div>
      {error && <div className="dc-conn-line dc-probe-error">{error}</div>}
      {result && (
        <>
          <div className="dc-probe-wrap">
            <table className="dc-probe">
              <thead>
                <tr>
                  <th>المفتاح</th>
                  {result.models.map((m, i) => (
                    <th key={m} title={m}>
                      {m.replace(/^gemini-/, '')}
                      {i === 0 ? ' ★' : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.slot}>
                    <td>{r.slot ? `#${r.slot}` : 'GEMINI_API_KEY'}</td>
                    {r.cells.map((c, i) => (
                      <td key={i} className={c.code === 'ok' ? 'is-ok' : 'is-bad'} title={`${c.code} · ${(c.ms / 1000).toFixed(1)} ث`}>
                        {PROBE_CODE_LABEL[c.code] || c.code}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="dc-probe-total">
                  <td>يشتغل</td>
                  {result.models.map((m, i) => (
                    <td key={m}>
                      {result.rows.filter((r) => r.cells[i]?.code === 'ok').length}/{result.rows.length}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <div className="dc-muted dc-modal-sub">
            ★ الموديل الأساسي، والباقي احتياط بالترتيب. «مزدحم» = 503 من Google، «رصيد» = 429 انتهى الرصيد.
          </div>
        </>
      )}
    </div>
  );
};

export const SettingsSheet: React.FC<{
  checks: Record<string, ConnectionCheck> | null;
  checking: boolean;
  checkedAt: number;
  adminUrl: string;
  onCheck: () => void;
  onClose: () => void;
}> = ({ checks, checking, checkedAt, adminUrl, onCheck, onClose }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="dc-modal-scrim" onClick={onClose}>
      <div className="dc-modal" role="dialog" aria-modal="true" aria-label="الإعدادات" onClick={(e) => e.stopPropagation()}>
        <div className="dc-modal-head">
          <strong>الإعدادات</strong>
          <button type="button" className="dc-icon-btn" onClick={onClose} aria-label="إغلاق">
            <X size={18} />
          </button>
        </div>

        <div className="dc-modal-section">
          <div className="dc-modal-row">
            <span className="dc-modal-label">حالة الربط</span>
            <button type="button" className="dc-btn is-sm" onClick={onCheck} disabled={checking}>
              {checking ? <Loader2 size={14} className="dc-spin" /> : <RefreshCw size={14} />} افحص الآن
            </button>
          </div>
          {checkedAt > 0 && (
            <div className="dc-muted dc-modal-sub">
              آخر فحص {new Date(checkedAt).toLocaleTimeString('ar-IQ-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}
            </div>
          )}
          <div className="dc-conn-list">
            {CONNECTIONS.map(({ key, label, Icon }) => {
              const c = checks?.[key];
              const state = !c ? 'wait' : c.ok ? 'ok' : 'bad';
              return (
                <div key={key} className={`dc-conn is-${state}`}>
                  <div className="dc-conn-head">
                    <Icon size={16} />
                    <strong>{c?.title || label}</strong>
                    <span className="dc-conn-state">
                      <i />
                      {!c ? (checking ? 'يفحص…' : '—') : c.ok ? 'مربوط' : 'مشكلة'}
                    </span>
                  </div>
                  {c?.lines.map((l, i) => (
                    <div key={i} className="dc-conn-line">
                      {l}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>

        <ModelProbe />

        <div className="dc-modal-section">
          <a className="dc-modal-link" href={adminUrl}>
            <ExternalLink size={15} /> فتح لوحة الإدارة
          </a>
        </div>
      </div>
    </div>
  );
};
