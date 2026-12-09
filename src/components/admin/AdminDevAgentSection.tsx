/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * «برمجة الموقع» — chat with Gemini that works on the whole site (platform owner only).
 * Code changes arrive as review cards: «اعتمد وانشر» merges (Hostinger deploys), «ارفض» discards,
 * «تراجع» restores a published change. Risky actions wait for «نفّذ».
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Database,
  ExternalLink,
  GitPullRequest,
  Globe,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Server,
  ShieldAlert,
  Square,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../utils/storage';
import '../../styles/dev-agent.css';

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

interface AgentEvent {
  id: string;
  at: number;
  kind: 'user' | 'assistant' | 'tool' | 'confirm' | 'pr' | 'error' | 'system';
  text?: string;
  tool?: string;
  label?: string;
  ok?: boolean;
  pr?: { number: number; url: string; title: string };
  decision?: 'approved' | 'rejected';
}

interface AgentSessionView {
  id: string;
  title: string;
  status: 'idle' | 'running' | 'awaiting_confirm' | 'error';
  error: string;
  events: AgentEvent[];
  pending: { summary: string; danger: string; tool: string } | null;
  updatedAt: number;
}

interface AgentStatus {
  gemini: boolean;
  geminiKeys: number;
  github: boolean;
  repo: string;
  hostinger: boolean;
  model: string;
}

interface PrView {
  pr: { number: number; title: string; body: string; state: string; url: string; mergeable: boolean | null };
  files: Array<{ filename: string; status: string; additions: number; deletions: number; patch: string }>;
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

// ---------------------------------------------------------------------------
// Light markdown (no HTML injection): ``` blocks, `code`, **bold**, line breaks
// ---------------------------------------------------------------------------

function renderInline(text: string, keyBase: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('`')) out.push(<code key={`${keyBase}-c${i++}`}>{tok.slice(1, -1)}</code>);
    else out.push(<strong key={`${keyBase}-b${i++}`}>{tok.slice(2, -2)}</strong>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function RichText({ text }: { text: string }) {
  const blocks = text.split(/```/);
  return (
    <>
      {blocks.map((block, bi) => {
        if (bi % 2 === 1) {
          const body = block.replace(/^[a-zA-Z0-9_-]*\n/, '');
          return (
            <pre key={bi} className="mp-dev-pre" dir="ltr">
              {body}
            </pre>
          );
        }
        return (
          <div key={bi} className="mp-dev-text">
            {block.split('\n').map((line, li) => (
              <React.Fragment key={li}>
                {renderInline(line, `${bi}-${li}`)}
                {li < block.split('\n').length - 1 && <br />}
              </React.Fragment>
            ))}
          </div>
        );
      })}
    </>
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

function DiffView({ patch }: { patch: string }) {
  if (!patch) return <div className="mp-dev-muted">لا يوجد عرض للفرق (ملف كبير أو ثنائي)</div>;
  return (
    <pre className="mp-dev-diff" dir="ltr">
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
    <div className={`mp-dev-pr is-${state || 'loading'}`}>
      <div className="mp-dev-pr-head">
        <GitPullRequest size={18} />
        <div className="mp-dev-pr-title">
          <strong>{title}</strong>
          <span>
            #{number}
            {data && (
              <>
                {' · '}
                {data.files.length} ملف · <b className="is-add">+{adds}</b> <b className="is-del">−{dels}</b>
              </>
            )}
          </span>
        </div>
        <span className={`mp-dev-pr-state is-${state}`}>
          {state === 'merged' ? 'منشور' : state === 'closed' ? 'مرفوض' : state === 'open' ? 'بانتظار اعتمادك' : '…'}
        </span>
      </div>

      {error && <div className="mp-dev-error-line">{error}</div>}

      {data && (
        <>
          <button type="button" className="mp-dev-link-btn" onClick={() => setOpen((v) => !v)}>
            {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            {open ? 'إخفاء التغييرات' : 'عرض التغييرات'}
          </button>
          {open && (
            <div className="mp-dev-files">
              {data.files.map((f) => (
                <details key={f.filename} className="mp-dev-file" open={data.files.length <= 3}>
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

          <div className="mp-dev-pr-actions">
            {state === 'open' && !confirmMerge && (
              <>
                <button type="button" className="mp-dev-btn is-primary" onClick={() => setConfirmMerge(true)} disabled={!!busy}>
                  <Check size={15} /> اعتمد وانشر
                </button>
                <button type="button" className="mp-dev-btn" onClick={() => void act('close')} disabled={!!busy}>
                  {busy === 'close' ? <Loader2 size={15} className="animate-spin" /> : <X size={15} />} ارفض
                </button>
              </>
            )}
            {state === 'open' && confirmMerge && (
              <div className="mp-dev-confirm-inline">
                <span>سيُنشر هذا التعديل على الموقع الحي خلال دقيقتين. متأكد؟</span>
                <button type="button" className="mp-dev-btn is-primary" onClick={() => void act('merge')} disabled={!!busy}>
                  {busy === 'merge' ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} نعم، انشر
                </button>
                <button type="button" className="mp-dev-btn" onClick={() => setConfirmMerge(false)} disabled={!!busy}>
                  إلغاء
                </button>
              </div>
            )}
            {state === 'merged' && (
              <button type="button" className="mp-dev-btn" onClick={() => void act('rollback')} disabled={!!busy}>
                {busy === 'rollback' ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />} تراجع عن هذا التعديل
              </button>
            )}
            <a className="mp-dev-btn is-ghost" href={data.pr.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} /> GitHub
            </a>
          </div>
        </>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Main section
// ---------------------------------------------------------------------------

interface Props {
  pageTitle?: string;
  showToast: (msg: string) => void;
}

const SUGGESTIONS = [
  'افحص صحة الخادم وقاعدة البيانات وأعطني ملخصاً',
  'كم مطعم ومتجر عندنا، وكم منها باقته مدفوعة؟',
  'اشرح لي كيف تعمل صفحة الطلبات في لوحة التحكم',
  'تحقق من آخر عملية نشر على Hostinger',
];

export const AdminDevAgentSection: React.FC<Props> = ({ pageTitle, showToast }) => {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [sessions, setSessions] = useState<Array<{ id: string; title: string; updatedAt: number }>>([]);
  const [current, setCurrent] = useState<AgentSessionView | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [showList, setShowList] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const lastEventCount = useRef(0);

  const loadSessions = useCallback(async () => {
    try {
      const res = await api<{ sessions: Array<{ id: string; title: string; updatedAt: number }> }>('GET', `${BASE}/sessions`);
      setSessions(res.sessions);
      return res.sessions;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'تعذّر التحميل');
      return [];
    }
  }, []);

  const openSession = useCallback(async (id: string) => {
    try {
      const res = await api<{ session: AgentSessionView }>('GET', `${BASE}/sessions/${id}`);
      setCurrent(res.session);
      setShowList(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذّر فتح المحادثة');
    }
  }, [showToast]);

  const newSession = useCallback(async () => {
    try {
      const res = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions`, {});
      setCurrent(res.session);
      setShowList(false);
      void loadSessions();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذّر إنشاء محادثة');
    }
  }, [loadSessions, showToast]);

  useEffect(() => {
    void (async () => {
      try {
        setStatus(await api<AgentStatus>('GET', `${BASE}/status`));
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'تعذّر التحميل');
        return;
      }
      const list = await loadSessions();
      if (list[0]) void openSession(list[0].id);
    })();
  }, [loadSessions, openSession]);

  // Poll while the agent works
  const running = current?.status === 'running';
  useEffect(() => {
    if (!current || !running) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const res = await api<{ session: AgentSessionView }>('GET', `${BASE}/sessions/${current.id}`);
        setCurrent(res.session);
        if (res.session.status !== 'running') void loadSessions();
      } catch {
        /* keep polling */
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [current?.id, running, loadSessions]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const n = current?.events.length || 0;
    if (n !== lastEventCount.current) {
      lastEventCount.current = n;
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [current?.events.length, current?.status]);

  const send = async (textArg?: string) => {
    const text = (textArg ?? draft).trim();
    if (!text || sending) return;
    let target = current;
    setSending(true);
    try {
      if (!target) {
        const created = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions`, {});
        target = created.session;
      }
      const res = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions/${target.id}/message`, { text });
      setCurrent(res.session);
      setDraft('');
      void loadSessions();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذّر الإرسال');
    } finally {
      setSending(false);
    }
  };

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

  const lastUndecidedConfirmId = useMemo(() => {
    if (current?.status !== 'awaiting_confirm') return '';
    const ev = [...(current.events || [])].reverse().find((e) => e.kind === 'confirm' && !e.decision);
    return ev?.id || '';
  }, [current]);

  if (loadError && !status) {
    return (
      <div className="mp-dev" dir="rtl">
        <div className="mp-dev-banner is-error">
          <ShieldAlert size={18} /> {loadError}
        </div>
      </div>
    );
  }

  return (
    <div className="mp-dev" dir="rtl">
      <div className="mp-dev-top">
        <div className="mp-dev-heading">
          <Bot size={22} />
          <div>
            <h2>{pageTitle || 'برمجة الموقع'}</h2>
            <p>تكلّم مع Gemini ليعدّل الموقع وقاعدة البيانات ويدير Hostinger. تعديلات الكود لا تُنشر إلا بعد اعتمادك.</p>
          </div>
        </div>
        <div className="mp-dev-chips">
          <span className={`mp-dev-chip ${status?.gemini ? 'is-on' : 'is-off'}`}>Gemini {status?.gemini ? `✓ ${status.geminiKeys}` : '✗'}</span>
          <span className={`mp-dev-chip ${status?.github ? 'is-on' : 'is-off'}`}>GitHub {status?.github ? '✓' : '✗'}</span>
          <span className={`mp-dev-chip ${status?.hostinger ? 'is-on' : 'is-off'}`}>Hostinger {status?.hostinger ? '✓' : '✗'}</span>
          <span className="mp-dev-chip is-on">قاعدة البيانات ✓</span>
        </div>
      </div>

      {status && !status.github && (
        <div className="mp-dev-banner is-warn">
          <AlertTriangle size={18} />
          <div>
            <strong>تعديل الكود غير مفعّل بعد: ينقص GITHUB_TOKEN</strong>
            <span>
              أنشئ في GitHub مفتاحاً (Fine-grained token) لمستودع {status.repo} فقط بصلاحيتي Contents و Pull requests (قراءة وكتابة)، ثم أضفه في
              Hostinger ← متغيرات البيئة باسم GITHUB_TOKEN. القراءة من قاعدة البيانات و Hostinger تعمل الآن.
            </span>
          </div>
        </div>
      )}
      {status && !status.gemini && (
        <div className="mp-dev-banner is-error">
          <ShieldAlert size={18} /> مفاتيح Gemini غير مضافة على الخادم (GEMINI_API_KEYS1 … GEMINI_API_KEYS20).
        </div>
      )}

      <div className="mp-dev-body">
        <aside className={`mp-dev-sessions ${showList ? 'is-open' : ''}`}>
          <button type="button" className="mp-dev-btn is-primary is-block" onClick={() => void newSession()}>
            <MessageSquarePlus size={16} /> محادثة جديدة
          </button>
          <div className="mp-dev-session-list">
            {sessions.length === 0 && <div className="mp-dev-muted">لا توجد محادثات بعد</div>}
            {sessions.map((s) => (
              <div key={s.id} className={`mp-dev-session ${current?.id === s.id ? 'is-active' : ''}`}>
                <button type="button" onClick={() => void openSession(s.id)}>
                  <span>{s.title}</span>
                  <em>{new Date(s.updatedAt).toLocaleString('ar-IQ-u-nu-latn', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</em>
                </button>
                <button type="button" className="mp-dev-icon-btn" aria-label="حذف المحادثة" onClick={() => void removeSession(s.id)}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </aside>

        <section className="mp-dev-chat">
          <button type="button" className="mp-dev-list-toggle" onClick={() => setShowList((v) => !v)}>
            {showList ? 'إخفاء المحادثات' : `المحادثات (${sessions.length})`}
          </button>

          <div className="mp-dev-log">
            {(!current || current.events.length === 0) && (
              <div className="mp-dev-empty">
                <Bot size={34} />
                <strong>ماذا تريد أن أفعل في الموقع؟</strong>
                <div className="mp-dev-suggestions">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" onClick={() => void send(s)} disabled={sending || !status?.gemini}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {current?.events.map((ev) => {
              if (ev.kind === 'user') {
                return (
                  <div key={ev.id} className="mp-dev-msg is-user">
                    <RichText text={ev.text || ''} />
                  </div>
                );
              }
              if (ev.kind === 'assistant') {
                return (
                  <div key={ev.id} className="mp-dev-msg is-bot">
                    <RichText text={ev.text || ''} />
                  </div>
                );
              }
              if (ev.kind === 'tool') {
                const Icon = toolIcon(ev.tool);
                return (
                  <div key={ev.id} className={`mp-dev-step ${ev.ok === false ? 'is-fail' : ''}`}>
                    <Icon size={13} />
                    <span>{ev.label}</span>
                    {ev.ok === false ? <XCircle size={13} /> : <CheckCircle2 size={13} />}
                  </div>
                );
              }
              if (ev.kind === 'confirm') {
                const live = ev.id === lastUndecidedConfirmId;
                return (
                  <div key={ev.id} className={`mp-dev-confirm ${live ? 'is-live' : ''}`}>
                    <div className="mp-dev-confirm-head">
                      <ShieldAlert size={17} />
                      <strong>يحتاج موافقتك</strong>
                      {ev.decision && <span className={`mp-dev-decision is-${ev.decision}`}>{ev.decision === 'approved' ? 'نُفّذ' : 'رُفض'}</span>}
                    </div>
                    <div className="mp-dev-confirm-text">{ev.text}</div>
                    {ev.label && <div className="mp-dev-confirm-danger">{ev.label}</div>}
                    {live && (
                      <div className="mp-dev-pr-actions">
                        <button type="button" className="mp-dev-btn is-danger" onClick={() => void decide(true)}>
                          <Check size={15} /> نفّذ
                        </button>
                        <button type="button" className="mp-dev-btn" onClick={() => void decide(false)}>
                          <X size={15} /> ارفض
                        </button>
                      </div>
                    )}
                  </div>
                );
              }
              if (ev.kind === 'pr' && ev.pr) {
                return <PrCard key={ev.id} number={ev.pr.number} title={ev.pr.title} showToast={showToast} />;
              }
              if (ev.kind === 'error') {
                return (
                  <div key={ev.id} className="mp-dev-banner is-error">
                    <XCircle size={16} /> {ev.text}
                  </div>
                );
              }
              return (
                <div key={ev.id} className="mp-dev-system">
                  {ev.text}
                </div>
              );
            })}

            {running && (
              <div className="mp-dev-thinking">
                <Loader2 size={15} className="animate-spin" /> يعمل…
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <form
            className="mp-dev-composer"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={
                current?.status === 'awaiting_confirm'
                  ? 'وافق أو ارفض الإجراء المعلّق أولاً'
                  : 'اكتب ما تريد… مثلاً: غيّر لون زر الطلب في المنيو إلى الأخضر'
              }
              rows={2}
              disabled={running || current?.status === 'awaiting_confirm' || !status?.gemini}
            />
            {running ? (
              <button type="button" className="mp-dev-send is-stop" onClick={() => void stop()} aria-label="إيقاف">
                <Square size={16} />
              </button>
            ) : (
              <button type="submit" className="mp-dev-send" disabled={sending || !draft.trim() || current?.status === 'awaiting_confirm'} aria-label="إرسال">
                {sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
              </button>
            )}
          </form>
        </section>
      </div>
    </div>
  );
};

export default AdminDevAgentSection;
