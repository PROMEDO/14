/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * «برمجة الموقع» — the isolated chat page on dev.menuplus.io (platform owner only).
 * Layout: chat history on the left, the conversation in the middle, composer at the bottom
 * (centred on a new chat). Voice is turned into text in the composer for review before sending.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  Copy,
  Loader2,
  Menu,
  Mic,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Square,
  SquarePen,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  adminPanelUrl,
  api,
  BASE,
  formatBytes,
  formatDuration,
  formatTokens,
  guessMime,
  makeThumb,
  MAX_FILE_BYTES,
  MAX_FILES,
  readFileBase64,
  type AgentEvent,
  type AgentSessionView,
  type AgentStatus,
  type ConnectionCheck,
  type PendingFile,
  type RunUsage,
  type SessionListItem,
} from './api';
import { AttachmentChips, Markdown, PlanCard, PrCard, QuestionCard, SettingsSheet, ToolSteps } from './pieces';
import { useVoiceRecorder } from './useVoiceRecorder';

const SUGGESTIONS = [
  'افحص صحة الخادم وقاعدة البيانات',
  'كم مطعم ومتجر عندنا؟',
  'اشرح لي صفحة الطلبات',
  'آخر عملية نشر على Hostinger',
];

const LOGO_SRC = '/assets/logo-plain-dark.png?v=1';
const COLLAPSE_KEY = 'dc-side-collapsed';
const isTouch = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
const isNarrow = () => typeof window !== 'undefined' && window.innerWidth <= 860;

function chatIdFromPath(): string {
  const m = /^\/c\/([A-Za-z0-9]+)\/?$/.exec(window.location.pathname);
  return m ? m[1] : '';
}

function setChatPath(id: string) {
  const next = id ? `/c/${id}` : '/';
  if (window.location.pathname !== next) window.history.replaceState(null, '', next);
}

function sortSessions(list: SessionListItem[]): SessionListItem[] {
  return [...list].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
}

/** How much this answer cost on Gemini: requests, tokens sent/received and time. */
const UsageLine: React.FC<{ usage: RunUsage }> = ({ usage }) => (
  <span
    className="dc-usage"
    title={`أُرسل ${usage.inputTokens} token (منها ${usage.cachedTokens} مخزّنة)، رجع ${usage.outputTokens}، تفكير ${usage.thoughtTokens}`}
  >
    {usage.requests} {usage.requests === 1 ? 'طلب' : 'طلبات'} · {formatTokens(usage.inputTokens + usage.outputTokens + usage.thoughtTokens)} token ·{' '}
    {Math.max(1, Math.round(usage.ms / 1000))} ث
  </span>
);

export const DevConsole: React.FC = () => {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [current, setCurrent] = useState<AgentSessionView | null>(null);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [sending, setSending] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [query, setQuery] = useState('');
  const [dragging, setDragging] = useState(false);
  const [copiedId, setCopiedId] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [checks, setChecks] = useState<Record<string, ConnectionCheck> | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState(0);
  const [menuFor, setMenuFor] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [deleting, setDeleting] = useState<SessionListItem | null>(null);
  const [ownerName, setOwnerName] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  const logRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const stickToBottom = useRef(true);
  const toastTimer = useRef(0);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(''), 3200);
  }, []);

  // ---------- data ----------
  const loadSessions = useCallback(async () => {
    try {
      const res = await api<{ sessions: SessionListItem[] }>('GET', `${BASE}/sessions`);
      setSessions(sortSessions(res.sessions));
    } catch {
      /* the list stays as it is */
    }
  }, []);

  const openSession = useCallback(
    async (id: string) => {
      try {
        const res = await api<{ session: AgentSessionView }>('GET', `${BASE}/sessions/${id}`);
        setCurrent(res.session);
        setChatPath(id);
        stickToBottom.current = true;
        setDrawerOpen(false);
      } catch (err) {
        setChatPath('');
        toast(err instanceof Error ? err.message : 'تعذّر فتح المحادثة');
      }
    },
    [toast]
  );

  const newChat = useCallback(() => {
    setCurrent(null);
    setChatPath('');
    setDraft('');
    setFiles([]);
    setDrawerOpen(false);
    window.setTimeout(() => textRef.current?.focus(), 60);
  }, []);

  const runChecks = useCallback(async () => {
    setChecking(true);
    try {
      const res = await api<{ checks: Record<string, ConnectionCheck>; checkedAt: number }>('GET', `${BASE}/connections`);
      setChecks(res.checks);
      setCheckedAt(res.checkedAt);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'تعذّر الفحص');
    } finally {
      setChecking(false);
    }
  }, [toast]);

  useEffect(() => {
    void (async () => {
      try {
        setStatus(await api<AgentStatus>('GET', `${BASE}/status`));
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'تعذّر التحميل');
        return;
      }
      await loadSessions();
      const fromUrl = chatIdFromPath();
      if (fromUrl) void openSession(fromUrl);
      void runChecks();
      void fetch('/api/account/me', { credentials: 'include', cache: 'no-store' })
        .then((r) => r.json())
        .then((j: { profile?: { name?: string } }) => setOwnerName(String(j?.profile?.name || '').trim().split(/\s+/)[0] || ''))
        .catch(() => {});
    })();
  }, [loadSessions, openSession, runChecks]);

  // Live polling while Gemini works
  const running = current?.status === 'running';
  const currentRef = useRef<AgentSessionView | null>(null);
  currentRef.current = current;
  useEffect(() => {
    if (!current || !running) return undefined;
    let alive = true;
    let busy = false;
    const id = current.id;
    const tick = async () => {
      // No requests while the tab is hidden or the previous one is still on its way.
      if (busy || document.hidden) return;
      busy = true;
      try {
        const known = currentRef.current?.id === id ? currentRef.current.events.length : 0;
        const res = await api<{ session: AgentSessionView; eventsFrom?: number }>(
          'GET',
          `${BASE}/sessions/${id}${known ? `?after=${known}` : ''}`
        );
        if (!alive) return;
        setCurrent((prev) => {
          if (typeof res.eventsFrom !== 'number' || !prev || prev.id !== id) return res.session;
          const tail = prev.events.slice(res.eventsFrom);
          const unchanged =
            prev.status === res.session.status &&
            prev.draft === res.session.draft &&
            prev.stopping === res.session.stopping &&
            JSON.stringify(tail) === JSON.stringify(res.session.events);
          if (unchanged) return prev; // nothing new: no redraw
          // Keep the old event objects so finished messages are not drawn again.
          return { ...res.session, events: [...prev.events.slice(0, res.eventsFrom), ...res.session.events] };
        });
        if (res.session.status !== 'running') void loadSessions();
      } catch {
        /* keep polling */
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => void tick(), 700);
    const onVisible = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [current?.id, running, loadSessions]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow new output only while the reader is at the bottom
  useEffect(() => {
    if (stickToBottom.current) bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [current?.events.length, current?.draft, current?.status]);

  const onLogScroll = () => {
    const el = logRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  // Auto-grow the composer
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(isNarrow() ? 168 : 240, el.scrollHeight)}px`;
  }, [draft]);

  // Close the chat menu on any outside click
  useEffect(() => {
    if (!menuFor) return undefined;
    const close = () => setMenuFor('');
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menuFor]);

  const toggleSidebar = () => {
    if (isNarrow()) {
      setDrawerOpen((v) => !v);
      return;
    }
    setCollapsed((v) => {
      const next = !v;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // ---------- files ----------
  const addFiles = useCallback(
    async (list: FileList | File[]) => {
      const incoming = Array.from(list);
      const room = MAX_FILES - files.length;
      if (incoming.length > room) toast(`الحد الأقصى ${MAX_FILES} ملفات بالرسالة`);
      const accepted: PendingFile[] = [];
      for (const f of incoming.slice(0, Math.max(0, room))) {
        if (f.size > MAX_FILE_BYTES) {
          toast(`${f.name}: أكبر من 8MB`);
          continue;
        }
        if (/(^|\/)\.env($|\.)/i.test(f.name) && !/\.example$/i.test(f.name)) {
          toast('لا ترفع ملفات .env — بيها أسرار');
          continue;
        }
        try {
          const [data, thumb] = await Promise.all([readFileBase64(f), makeThumb(f)]);
          accepted.push({ key: `${f.name}-${f.size}-${Math.random()}`, name: f.name, mimeType: guessMime(f), size: f.size, data, thumb });
        } catch {
          toast(`تعذّر قراءة ${f.name}`);
        }
      }
      if (accepted.length) setFiles((prev) => [...prev, ...accepted]);
    },
    [files.length, toast]
  );

  const onPaste = (e: React.ClipboardEvent) => {
    const imgs = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
    if (imgs.length) {
      e.preventDefault();
      void addFiles(imgs);
    }
  };

  // ---------- voice → text ----------
  const voice = useVoiceRecorder(
    (blob, mimeType, durationSec) => {
      if (durationSec < 0.8) {
        toast('التسجيل قصير جداً');
        return;
      }
      setTranscribing(true);
      void readFileBase64(blob)
        .then((data) => api<{ text: string }>('POST', `${BASE}/transcribe`, { audio: { mimeType, data, durationSec } }))
        .then((res) => {
          const text = String(res.text || '').trim();
          if (!text || /^\[تسجيل غير واضح\]$/.test(text)) {
            toast('ما وضح الصوت. جرّب مرة ثانية بمكان أهدأ.');
            return;
          }
          setDraft((d) => (d.trim() ? `${d.trimEnd()} ${text}` : text));
          window.setTimeout(() => {
            const el = textRef.current;
            if (!el) return;
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          }, 30);
        })
        .catch((err) => toast(err instanceof Error ? err.message : 'تعذّر تحويل الصوت إلى كتابة'))
        .finally(() => setTranscribing(false));
    },
    toast
  );

  // ---------- sending ----------
  const answer = async (answers: Array<{ chosen: string[]; other?: string }>) => {
    if (!current) return;
    try {
      const res = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions/${current.id}/answer`, { answers });
      stickToBottom.current = true;
      setCurrent(res.session);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'تعذّر إرسال الإجابة');
    }
  };

  const send = async (override?: string) => {
    const text = (override ?? draft).trim();
    if (sending || running || transcribing || current?.status === 'awaiting_confirm') return;
    if (current?.status === 'awaiting_answer' && files.length) {
      toast('جاوب على الأسئلة أولاً (اختر أو اكتب إجابتك)');
      return;
    }
    if (!text && files.length === 0) return;
    setSending(true);
    try {
      const target = current || (await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions`, {})).session;
      const res = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions/${target.id}/message`, {
        text,
        attachments: files.map((f) => ({ name: f.name, mimeType: f.mimeType, data: f.data, thumb: f.thumb })),
      });
      stickToBottom.current = true;
      setCurrent(res.session);
      setChatPath(res.session.id);
      setDraft('');
      setFiles([]);
      void loadSessions();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'تعذّر الإرسال');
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
      toast(err instanceof Error ? err.message : 'فشل الإجراء');
    }
  };

  const stop = async () => {
    if (!current) return;
    try {
      const res = await api<{ session: AgentSessionView }>('POST', `${BASE}/sessions/${current.id}/stop`, {});
      setCurrent(res.session);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'فشل الإيقاف');
    }
  };

  // ---------- chat list actions ----------
  const patchSession = async (id: string, body: { title?: string; pinned?: boolean }) => {
    try {
      await api('PATCH', `${BASE}/sessions/${id}`, body);
      if (body.title && current?.id === id) setCurrent((c) => (c ? { ...c, title: body.title! } : c));
      await loadSessions();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'تعذّر الحفظ');
    }
  };

  const saveRename = async () => {
    if (!renaming) return;
    const { id, value } = renaming;
    setRenaming(null);
    const old = sessions.find((s) => s.id === id)?.title || '';
    if (value.trim() && value.trim() !== old) await patchSession(id, { title: value.trim() });
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const id = deleting.id;
    setDeleting(null);
    try {
      await api('DELETE', `${BASE}/sessions/${id}`);
      if (current?.id === id) newChat();
      await loadSessions();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'تعذّر الحذف');
    }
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
    return [...(current.events || [])].reverse().find((e) => e.kind === 'confirm' && !e.decision)?.id || '';
  }, [current]);

  /** Consecutive tool events become one block of work steps. */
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

  const visibleSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sessions.filter((s) => s.title.toLowerCase().includes(q)) : sessions;
  }, [sessions, query]);

  const awaiting = current?.status === 'awaiting_confirm';
  const awaitingAnswer = current?.status === 'awaiting_answer';
  const noGemini = status !== null && !status.gemini;
  const canSend =
    !noGemini && !awaiting && !sending && !running && !transcribing && (draft.trim().length > 0 || (!awaitingAnswer && files.length > 0));
  const liveQuestionId = awaitingAnswer ? [...(current?.events || [])].reverse().find((e) => e.kind === 'question' && !e.answered)?.id || '' : '';
  const lastPlanId = [...(current?.events || [])].reverse().find((e) => e.kind === 'plan')?.id || '';
  const connBad = checks ? Object.values(checks).filter((c) => !c.ok).length : 0;
  const isEmpty = !current || current.events.length === 0;
  const adminUrl = adminPanelUrl();

  if (loadError && !status) {
    return (
      <div className="dc-gate" dir="rtl">
        <img src={LOGO_SRC} alt="منيو بلس" className="dc-gate-logo" />
        <ShieldAlert size={22} />
        <p>{loadError}</p>
        <a className="dc-btn is-primary" href={adminUrl}>
          فتح لوحة الإدارة
        </a>
      </div>
    );
  }

  // ---------- composer ----------
  const placeholder = noGemini
    ? 'مفاتيح Gemini غير مضافة على الخادم'
    : awaiting
      ? 'وافق أو ارفض الإجراء المعلّق أولاً'
      : awaitingAnswer
        ? 'اختر من الأسئلة… أو اكتب إجابتك هنا'
        : transcribing
          ? 'يحوّل صوتك إلى كتابة…'
          : 'اكتب رسالتك…';

  const composer = (
    <div
      className={`dc-composer${dragging ? ' is-drag' : ''}${voice.recording ? ' is-rec' : ''}`}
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
        <div className="dc-pending">
          {files.map((f) => (
            <div key={f.key} className={`dc-pending-item${f.thumb ? ' is-img' : ''}`} title={f.name}>
              {f.thumb ? (
                <img src={f.thumb} alt={f.name} />
              ) : (
                <div className="dc-pending-file">
                  <span>{f.name}</span>
                  <em>{formatBytes(f.size)}</em>
                </div>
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
        <div className="dc-rec">
          <button type="button" className="dc-round is-quiet" onClick={voice.cancel} aria-label="إلغاء التسجيل" title="إلغاء">
            <X size={18} />
          </button>
          <div className="dc-rec-wave" aria-hidden>
            {Array.from({ length: 36 }).map((_, i) => (
              <i key={i} style={{ transform: `scaleY(${0.12 + voice.level * (0.3 + 0.7 * Math.abs(Math.sin(i * 1.7 + voice.elapsed * 6)))})` }} />
            ))}
          </div>
          <span className="dc-rec-time">{formatDuration(voice.elapsed)}</span>
          <button type="button" className="dc-round is-primary" onClick={voice.stop} aria-label="إنهاء التسجيل وتحويله لكتابة" title="تم">
            <Check size={18} />
          </button>
        </div>
      ) : (
        <>
          <textarea
            ref={textRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isTouch()) {
                e.preventDefault();
                if (canSend) void send();
              }
            }}
            placeholder={placeholder}
            rows={1}
            disabled={noGemini || awaiting || transcribing}
            dir="auto"
          />
          <div className="dc-composer-bar">
            <button
              type="button"
              className="dc-round is-outline"
              onClick={() => fileInputRef.current?.click()}
              title="إرفاق صورة أو ملف"
              aria-label="إرفاق صورة أو ملف"
              disabled={running || awaiting}
            >
              <Plus size={18} />
            </button>
            <span className="dc-grow" />
            {transcribing ? (
              <span className="dc-transcribing">
                <Loader2 size={14} className="dc-spin" /> يكتب صوتك…
              </span>
            ) : (
              !running && (
                <button
                  type="button"
                  className="dc-round is-quiet"
                  onClick={() => void voice.start()}
                  title="سجّل صوتك ويتحول لكتابة"
                  aria-label="تسجيل صوتي"
                  disabled={noGemini || awaiting || sending}
                >
                  <Mic size={18} />
                </button>
              )
            )}
            {running ? (
              <button type="button" className="dc-round is-primary" onClick={() => void stop()} title="إيقاف" aria-label="إيقاف" disabled={current?.stopping}>
                <Square size={13} fill="currentColor" />
              </button>
            ) : (
              <button type="button" className="dc-round is-primary" onClick={() => void send()} disabled={!canSend} title="إرسال" aria-label="إرسال">
                {sending ? <Loader2 size={17} className="dc-spin" /> : <ArrowUp size={18} />}
              </button>
            )}
          </div>
        </>
      )}
      {dragging && <div className="dc-drop">أفلت الملفات هنا</div>}
    </div>
  );

  // ---------- sidebar ----------
  const sidebar = (
    <aside className="dc-side" dir="rtl" aria-label="المحادثات">
      <div className="dc-side-top">
        <img src={LOGO_SRC} alt="منيو بلس" className="dc-logo" />
        <span className="dc-grow" />
        <button type="button" className="dc-icon-btn dc-gear" onClick={() => setSettingsOpen(true)} title="الإعدادات" aria-label="الإعدادات">
          <Settings size={18} />
          {connBad > 0 && <i className="dc-dot" />}
        </button>
        <button type="button" className="dc-icon-btn" onClick={toggleSidebar} title="إخفاء القائمة" aria-label="إخفاء القائمة">
          <PanelLeftClose size={18} />
        </button>
      </div>

      <button type="button" className="dc-new" onClick={newChat}>
        <span className="dc-new-ico">
          <Plus size={15} />
        </span>
        محادثة جديدة
      </button>

      <label className="dc-search">
        <Search size={15} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث بالمحادثات" />
      </label>

      <div className="dc-side-label">المحادثات</div>
      <div className="dc-side-list">
        {visibleSessions.length === 0 && <div className="dc-muted dc-side-empty">{query ? 'ماكو نتائج' : 'ماكو محادثات بعد'}</div>}
        {visibleSessions.map((s) => (
          <div key={s.id} className={`dc-chat${current?.id === s.id ? ' is-active' : ''}${menuFor === s.id ? ' has-menu' : ''}`}>
            {renaming?.id === s.id ? (
              <input
                className="dc-chat-rename"
                autoFocus
                value={renaming.value}
                onChange={(e) => setRenaming({ id: s.id, value: e.target.value })}
                onBlur={() => void saveRename()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveRename();
                  if (e.key === 'Escape') setRenaming(null);
                }}
              />
            ) : (
              <button type="button" className="dc-chat-title" onClick={() => void openSession(s.id)} title={s.title}>
                {s.pinned && <Pin size={12} className="dc-chat-pin" />}
                <span>{s.title}</span>
              </button>
            )}
            <button
              type="button"
              className="dc-chat-more"
              aria-label="خيارات المحادثة"
              onClick={(e) => {
                e.stopPropagation();
                setMenuFor((v) => (v === s.id ? '' : s.id));
              }}
            >
              <MoreHorizontal size={16} />
            </button>
            {menuFor === s.id && (
              <div className="dc-menu" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => {
                    setMenuFor('');
                    void patchSession(s.id, { pinned: !s.pinned });
                  }}
                >
                  {s.pinned ? <PinOff size={15} /> : <Pin size={15} />} {s.pinned ? 'إلغاء التثبيت' : 'تثبيت'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuFor('');
                    setRenaming({ id: s.id, value: s.title });
                  }}
                >
                  <Pencil size={15} /> إعادة تسمية
                </button>
                <button
                  type="button"
                  className="is-danger"
                  onClick={() => {
                    setMenuFor('');
                    setDeleting(s);
                  }}
                >
                  <Trash2 size={15} /> حذف
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );

  return (
    <div className={`dc-app${collapsed ? ' is-collapsed' : ''}${drawerOpen ? ' is-drawer' : ''}`} dir="ltr">
      {sidebar}
      {drawerOpen && <div className="dc-scrim" onClick={() => setDrawerOpen(false)} />}

      <main className="dc-main" dir="rtl">
        <header className="dc-top" dir="ltr">
          <button type="button" className="dc-icon-btn dc-top-menu" onClick={toggleSidebar} aria-label="القائمة" title="القائمة">
            <Menu size={20} className="dc-only-narrow" />
            <PanelLeftOpen size={18} className="dc-only-wide" />
          </button>
          <button type="button" className="dc-icon-btn dc-top-new" onClick={newChat} aria-label="محادثة جديدة" title="محادثة جديدة">
            <SquarePen size={18} />
          </button>
          <div className="dc-top-title" dir="rtl">
            {!isEmpty && current?.title}
          </div>
          <img src={LOGO_SRC} alt="" className="dc-top-logo" />
        </header>

        {isEmpty ? (
          <div className="dc-welcome">
            <div className="dc-hello">
              <img src={LOGO_SRC} alt="" />
              <h1>{ownerName ? `أهلاً ${ownerName}، شنو نشتغل اليوم؟` : 'شنو نشتغل اليوم؟'}</h1>
            </div>
            {composer}
            <div className="dc-chips">
              {SUGGESTIONS.map((text) => (
                <button key={text} type="button" onClick={() => void send(text)} disabled={noGemini || sending}>
                  {text}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="dc-log" ref={logRef} onScroll={onLogScroll}>
              <div className="dc-thread">
                {blocks.map((b, idx) => {
                  if (b.type === 'steps') {
                    const live = running && idx === blocks.length - 1 && !current?.draft;
                    return <ToolSteps key={b.id} steps={b.steps} live={live} />;
                  }
                  const ev = b.ev;
                  if (ev.kind === 'user') {
                    return (
                      <div key={ev.id} className="dc-user">
                        {ev.attachments && ev.attachments.length > 0 && <AttachmentChips items={ev.attachments} />}
                        {ev.voice?.transcript && <div className="dc-user-bubble">{ev.voice.transcript}</div>}
                        {ev.text && <div className="dc-user-bubble">{ev.text}</div>}
                      </div>
                    );
                  }
                  if (ev.kind === 'assistant') {
                    return (
                      <div key={ev.id} className="dc-bot">
                        <Markdown text={ev.text || ''} />
                        <div className="dc-bot-actions">
                          <button type="button" onClick={() => copyText(ev.id, ev.text || '')} title="نسخ" aria-label="نسخ">
                            {copiedId === ev.id ? <Check size={15} /> : <Copy size={15} />}
                          </button>
                          {ev.usage && <UsageLine usage={ev.usage} />}
                        </div>
                      </div>
                    );
                  }
                  if (ev.kind === 'confirm') {
                    const live = ev.id === lastUndecidedConfirmId;
                    return (
                      <div key={ev.id} className={`dc-card dc-confirm${live ? ' is-live' : ''}`}>
                        <div className="dc-card-head">
                          <span className="dc-card-ico is-warn">
                            <ShieldAlert size={16} />
                          </span>
                          <div className="dc-card-title">
                            <strong>يحتاج موافقتك</strong>
                            {ev.label && <span>{ev.label}</span>}
                          </div>
                          {ev.decision && <span className={`dc-pill is-${ev.decision}`}>{ev.decision === 'approved' ? 'نُفّذ' : 'رُفض'}</span>}
                        </div>
                        <div className="dc-confirm-text">{ev.text}</div>
                        {live && (
                          <div className="dc-actions">
                            <button type="button" className="dc-btn is-danger" onClick={() => void decide(true)}>
                              <Check size={15} /> نفّذ
                            </button>
                            <button type="button" className="dc-btn" onClick={() => void decide(false)}>
                              <X size={15} /> ارفض
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  }
                  if (ev.kind === 'plan' && ev.plan) return <PlanCard key={ev.id} steps={ev.plan} live={running && ev.id === lastPlanId} />;
                  if (ev.kind === 'question') return <QuestionCard key={ev.id} ev={ev} live={ev.id === liveQuestionId} onSubmit={answer} />;
                  if (ev.kind === 'pr' && ev.pr) return <PrCard key={ev.id} number={ev.pr.number} title={ev.pr.title} toast={toast} />;
                  if (ev.kind === 'error') {
                    return (
                      <div key={ev.id} className="dc-error">
                        <XCircle size={16} /> {ev.text}
                      </div>
                    );
                  }
                  return (
                    <div key={ev.id} className="dc-system">
                      {ev.text}
                    </div>
                  );
                })}

                {running && (
                  <div className="dc-bot">
                    {current?.draft ? (
                      <Markdown text={current.draft} live />
                    ) : (
                      <div className="dc-thinking">
                        <img src={LOGO_SRC} alt="" />
                        <span>{current?.stopping ? 'يتوقف…' : 'يفكّر…'}</span>
                      </div>
                    )}
                  </div>
                )}
                <div ref={bottomRef} />
              </div>
            </div>
            <div className="dc-dock">
              {composer}
              <div className="dc-note">تعديلات الكود ما تنتشر إلا بعد «اعتمد وانشر»، والحذف ينتظر «نفّذ».</div>
            </div>
          </>
        )}
      </main>

      {settingsOpen && (
        <SettingsSheet
          checks={checks}
          checking={checking}
          checkedAt={checkedAt}
          adminUrl={adminUrl}
          onCheck={() => void runChecks()}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {deleting && (
        <div className="dc-modal-scrim" onClick={() => setDeleting(null)}>
          <div className="dc-modal is-small" role="dialog" aria-modal="true" dir="rtl" onClick={(e) => e.stopPropagation()}>
            <div className="dc-modal-head">
              <strong>حذف المحادثة؟</strong>
            </div>
            <p className="dc-modal-text">«{deleting.title}» راح تنحذف ومتگدر ترجعها.</p>
            <div className="dc-actions is-end">
              <button type="button" className="dc-btn" onClick={() => setDeleting(null)}>
                إلغاء
              </button>
              <button type="button" className="dc-btn is-danger" onClick={() => void confirmDelete()}>
                حذف
              </button>
            </div>
          </div>
        </div>
      )}

      {toastMsg && (
        <div className="dc-toast" role="status" dir="rtl">
          {toastMsg}
        </div>
      )}
    </div>
  );
};
