/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useNavState } from '../../utils/navHistory';
import { ListPager, usePagedList } from '../ListPager';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Edit3,
  HardDriveDownload,
  Eye,
  Images,
  Loader2,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  ShieldAlert,
  Table2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  type AdminDbOverviewResponse,
  type AdminDbTableName,
  type AdminDbTableRowItem,
  type UnusedSiteImageItem,
  clearAdminChangeLogsApi,
  previewDbCleanupApi,
  runDbCleanupApi,
  type DbCleanupResponse,
  deleteAdminDatabaseTableRowApi,
  deleteAllUnusedSiteImagesApi,
  deleteUnusedSiteImageApi,
  fetchAdminDatabaseOverviewApi,
  fetchAdminDatabaseTableRowsApi,
  fetchUnusedSiteImagesApi,
  reconnectAdminDatabaseApi,
  updateAdminDatabaseTableRowApi,
} from '../../utils/adminApi';
import { dashModalMotion, dashSectionMotion } from '../../utils/dashboardMotion';
import { DbStatusPanel } from './DbStatusPanel';
import { DbBrowsePanel } from './DbBrowsePanel';
import { DbBackupsPanel } from './DbBackupsPanel';

interface AdminDatabaseSectionProps {
  pageTitle?: string;
  showToast: (msg: string) => void;
}

type DatabaseSubView = 'overview' | 'editor' | 'studio' | 'browse' | 'backups';

const DB_TABLES_META: Array<{ id: AdminDbTableName; label: string }> = [
  { id: 'restaurants', label: 'المتاجر والمطاعم' },
  { id: 'accounts', label: 'الحسابات والموظفون' },
  { id: 'menu_categories', label: 'أقسام المنيو' },
  { id: 'menu_items', label: 'أصناف المنيو' },
  { id: 'orders', label: 'الطلبات' },
  { id: 'change_logs', label: 'سجل التغييرات' },
  { id: 'telegram_links', label: 'ربط تيليجرام' },
  { id: 'app_kv', label: 'الإعدادات التكميلية' },
];

function formatBytes(bytes: number): string {
  const b = Number(bytes || 0);
  if (!b || b <= 0) return '0 B';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTs(ts?: number): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('ar-IQ-u-nu-latn', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(ts);
  }
}

export const AdminDatabaseSection: React.FC<AdminDatabaseSectionProps> = ({
  showToast,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [subView, setSubView] = useNavState<DatabaseSubView>('db:subview', 'overview');

  // Overview state
  const [overview, setOverview] = useState<AdminDbOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [reconnecting, setReconnecting] = useState(false);

  // Table editor state
  const [selectedTable, setSelectedTable] = useState<AdminDbTableName>('restaurants');
  const [searchInput, setSearchInput] = useNavState<string>('db:searchInput', '');
  const [appliedSearch, setAppliedSearch] = useNavState<string>('db:appliedSearch', '');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AdminDbTableRowItem[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [rowsSource, setRowsSource] = useState<'database' | 'memory'>('memory');
  const [loadingRows, setLoadingRows] = useState(false);
  const limit = 20;

  // Edit modal state
  const [editingRow, setEditingRow] = useState<AdminDbTableRowItem | null>(null);
  const [editJsonText, setEditJsonText] = useState('');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  // Delete confirmation modal state
  const [deletingRow, setDeletingRow] = useState<AdminDbTableRowItem | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Site Image Studio state
  const [unusedImages, setUnusedImages] = useState<UnusedSiteImageItem[]>([]);
  const [studioScannedCount, setStudioScannedCount] = useState(0);
  const [studioTotalBytes, setStudioTotalBytes] = useState(0);
  const [loadingStudio, setLoadingStudio] = useState(false);
  const [studioLoadedOnce, setStudioLoadedOnce] = useState(false);
  const [studioSearch, setStudioSearch] = useState('');
  const [deletingImageId, setDeletingImageId] = useState<string | null>(null);
  const [confirmDeleteAllOpen, setConfirmDeleteAllOpen] = useState(false);
  const [deletingAllImages, setDeletingAllImages] = useState(false);
  const [previewImage, setPreviewImage] = useState<UnusedSiteImageItem | null>(null);

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoadingOverview(true);
    try {
      const data = await fetchAdminDatabaseOverviewApi();
      setOverview(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر جلب حالة قاعدة البيانات';
      showToast(msg);
    } finally {
      setLoadingOverview(false);
    }
  }, [showToast]);

  const loadTableRows = useCallback(async (tbl: AdminDbTableName, pg: number, search: string) => {
    setLoadingRows(true);
    try {
      const res = await fetchAdminDatabaseTableRowsApi(tbl, { page: pg, limit, search });
      setRows(res.rows || []);
      setTotalRows(Number(res.total || 0));
      setRowsSource(res.source || 'memory');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر تحميل سجلات الجدول';
      showToast(msg);
      setRows([]);
      setTotalRows(0);
    } finally {
      setLoadingRows(false);
    }
  }, [showToast]);

  const loadUnusedImages = useCallback(async () => {
    setLoadingStudio(true);
    try {
      const res = await fetchUnusedSiteImagesApi();
      setUnusedImages(res.images || []);
      setStudioScannedCount(Number(res.scannedFilesCount || 0));
      setStudioTotalBytes(Number(res.totalBytes || 0));
      setStudioLoadedOnce(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر فحص صور الموقع غير المستخدمة';
      showToast(msg);
    } finally {
      setLoadingStudio(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  useEffect(() => {
    if (subView === 'editor') {
      void loadTableRows(selectedTable, page, appliedSearch);
    } else if (subView === 'studio' && !studioLoadedOnce) {
      void loadUnusedImages();
    }
  }, [subView, selectedTable, page, appliedSearch, loadTableRows, studioLoadedOnce, loadUnusedImages]);

  const refreshOverviewSilently = useCallback(() => {
    void loadOverview(true);
  }, [loadOverview]);

  const handleReconnect = async () => {
    setReconnecting(true);
    try {
      const res = await reconnectAdminDatabaseApi();
      if (res.overview) setOverview(res.overview);
      const isConnected = Boolean((res.checkResult as { connected?: boolean })?.connected);
      if (isConnected) {
        showToast('تم الاتصال بقاعدة بيانات MySQL ومزامنة البيانات بنجاح.');
      } else {
        const msg = String((res.checkResult as { message?: string })?.message || 'تعذر الاتصال بقاعدة البيانات');
        showToast(msg);
      }
      if (subView === 'editor') {
        void loadTableRows(selectedTable, page, appliedSearch);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'فشل إعادة الاتصال بقاعدة البيانات');
    } finally {
      setReconnecting(false);
    }
  };

  const openEditModal = (row: AdminDbTableRowItem) => {
    setEditingRow(row);
    setEditJsonText(JSON.stringify(row.raw, null, 2));
    setEditNewPassword('');
    setEditError('');
  };

  const handleSaveEdit = async () => {
    if (!editingRow) return;
    setEditError('');
    let parsed: Record<string, unknown>;
    try {
      const rawParsed = JSON.parse(editJsonText);
      if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
        setEditError('يجب أن تكون البيانات بصيغة JSON Object صالحة.');
        return;
      }
      parsed = rawParsed as Record<string, unknown>;
    } catch {
      setEditError('صيغة JSON غير صحيحة — يرجى مراجعة الأقواس والفواصل.');
      return;
    }

    if (selectedTable === 'accounts' && editNewPassword.trim()) {
      if (editNewPassword.trim().length < 6) {
        setEditError('كلمة المرور الجديدة يجب أن لا تقل عن 6 أحرف.');
        return;
      }
      parsed.newPassword = editNewPassword.trim();
    }

    setSavingEdit(true);
    try {
      await updateAdminDatabaseTableRowApi(selectedTable, editingRow.id, parsed);
      showToast('تم حفظ التعديلات في قاعدة البيانات بنجاح.');
      setEditingRow(null);
      await loadTableRows(selectedTable, page, appliedSearch);
      void loadOverview(true);
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'تعذر حفظ التعديلات');
    } finally {
      setSavingEdit(false);
    }
  };

  const requiresTypedDeleteConfirm = selectedTable === 'accounts' || selectedTable === 'restaurants';

  // «تنظيف قاعدة البيانات»
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [cleanupPreview, setCleanupPreview] = useState<DbCleanupResponse | null>(null);
  const [cleanupDone, setCleanupDone] = useState<DbCleanupResponse | null>(null);
  const [cleanupError, setCleanupError] = useState('');
  const openCleanup = async () => {
    setCleanupOpen(true);
    setCleanupPreview(null);
    setCleanupDone(null);
    setCleanupError('');
    setCleanupBusy(true);
    try {
      setCleanupPreview(await previewDbCleanupApi());
    } catch (err: unknown) {
      setCleanupError(err instanceof Error ? err.message : 'تعذر فحص قاعدة البيانات');
    } finally {
      setCleanupBusy(false);
    }
  };
  const handleRunCleanup = async () => {
    setCleanupBusy(true);
    setCleanupError('');
    try {
      const res = await runDbCleanupApi();
      setCleanupDone(res);
      showToast(`تم تنظيف ${Number(res.removed || 0).toLocaleString('en-US')} سجل غير مستخدم.`);
      void loadOverview(true);
      if (subView === 'editor') void loadTableRows(selectedTable, page, appliedSearch);
    } catch (err: unknown) {
      setCleanupError(err instanceof Error ? err.message : 'تعذر تنظيف قاعدة البيانات');
    } finally {
      setCleanupBusy(false);
    }
  };

  // «حذف كل سجل التغييرات»
  const [clearLogsOpen, setClearLogsOpen] = useState(false);
  const [clearLogsText, setClearLogsText] = useState('');
  const [clearLogsBusy, setClearLogsBusy] = useState(false);
  const handleClearAllLogs = async () => {
    if (clearLogsText.trim() !== 'حذف') return;
    setClearLogsBusy(true);
    try {
      const res = await clearAdminChangeLogsApi();
      showToast(`تم حذف ${Number(res.removed || 0).toLocaleString('en-US')} سجل من سجل التغييرات.`);
      setClearLogsOpen(false);
      setClearLogsText('');
      setPage(1);
      await loadTableRows(selectedTable, 1, appliedSearch);
      void loadOverview(true);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'تعذر حذف سجل التغييرات');
    } finally {
      setClearLogsBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingRow) return;
    if (requiresTypedDeleteConfirm && deleteConfirmText.trim() !== 'حذف') {
      showToast('اكتب كلمة "حذف" لتأكيد العملية.');
      return;
    }
    setDeletingBusy(true);
    try {
      await deleteAdminDatabaseTableRowApi(selectedTable, deletingRow.id);
      showToast('تم حذف السجل نهائياً من قاعدة البيانات.');
      setDeletingRow(null);
      setDeleteConfirmText('');
      await loadTableRows(selectedTable, page, appliedSearch);
      void loadOverview(true);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'تعذر حذف السجل');
    } finally {
      setDeletingBusy(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalRows / limit));
  const summaryKeys = useMemo(() => {
    if (rows.length === 0) return [];
    const keys = Object.keys(rows[0].summary);
    return keys.slice(0, 6);
  }, [rows]);

  const pressureBadge = useMemo(() => {
    const lvl = overview?.metrics.pressureLevel || 'low';
    if (lvl === 'high') return { text: 'ضغط مرتفع', color: '#ef4444', bg: 'rgba(239,68,68,0.12)' };
    if (lvl === 'moderate') return { text: 'ضغط متوسط', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' };
    return { text: 'أداء مستقر (ضغط منخفض)', color: '#10b981', bg: 'rgba(16,185,129,0.12)' };
  }, [overview]);

  const filteredUnusedImages = useMemo(() => {
    const q = studioSearch.trim().toLowerCase();
    if (!q) return unusedImages;
    return unusedImages.filter(
      (img) =>
        img.fileName.toLowerCase().includes(q) ||
        img.relPath.toLowerCase().includes(q) ||
        img.folderLabel.toLowerCase().includes(q)
    );
  }, [unusedImages, studioSearch]);
  const imagesPager = usePagedList(filteredUnusedImages, 'admin_unused_images', studioSearch);

  const handleDeleteSingleUnusedImage = async (img: UnusedSiteImageItem) => {
    if (deletingImageId || deletingAllImages) return;
    setDeletingImageId(img.id);
    try {
      const res = await deleteUnusedSiteImageApi(img.id);
      setUnusedImages((prev) => prev.filter((item) => item.id !== img.id));
      setStudioTotalBytes((prev) => Math.max(0, prev - (Number(res.reclaimedBytes) || img.sizeBytes || 0)));
      if (previewImage?.id === img.id) setPreviewImage(null);
      showToast(`تم حذف الصورة "${img.fileName}" نهائياً`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'تعذر حذف الصورة');
    } finally {
      setDeletingImageId(null);
    }
  };

  const handleConfirmDeleteAllUnusedImages = async () => {
    if (deletingAllImages || unusedImages.length === 0) return;
    setDeletingAllImages(true);
    try {
      const targetIds =
        studioSearch.trim() && filteredUnusedImages.length > 0
          ? filteredUnusedImages.map((img) => img.id)
          : undefined;
      const res = await deleteAllUnusedSiteImagesApi(targetIds);
      setConfirmDeleteAllOpen(false);
      setPreviewImage(null);
      if (targetIds) {
        const deletedSet = new Set(targetIds);
        setUnusedImages((prev) => prev.filter((item) => !deletedSet.has(item.id)));
      } else if (res.deletedCount > 0) {
        setUnusedImages([]);
        setStudioTotalBytes(0);
      }
      showToast(
        res.deletedCount > 0
          ? `تم حذف ${res.deletedCount} صورة مهملة وتوفير ${formatBytes(res.reclaimedBytes)}`
          : 'لا توجد صور غير مستخدمة للحذف.'
      );
      await loadUnusedImages();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'تعذر حذف الصور غير المستخدمة');
    } finally {
      setDeletingAllImages(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      {/* Sections: الحالة | التعديل | العرض | النسخ */}
      <div className="mp-db-subbar mp-dbx-nav">
        <div className="mp-dbx-tabs" role="tablist" aria-label="أقسام قاعدة البيانات">
          {(
            [
              ['overview', 'الحالة', Activity],
              ['editor', 'التعديل', Table2],
              ['browse', 'العرض', Eye],
              ['backups', 'النسخ', HardDriveDownload],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = id === 'editor' ? subView === 'editor' || subView === 'studio' : subView === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`mp-dbx-tab${active ? ' is-active' : ''}`}
                onClick={() => setSubView(id === 'editor' && subView === 'studio' ? 'studio' : id)}
              >
                {active && <motion.span layoutId="mp-dbx-pill" className="mp-dbx-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                <Icon size={15} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        {(subView === 'editor' || subView === 'studio') && (
          <div className="mp-dbx-subtabs">
            <div className="mp-seg" role="tablist" aria-label="نوع التعديل">
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'editor'}
                className={`mp-seg-btn${subView === 'editor' ? ' is-active' : ''}`}
                onClick={() => setSubView('editor')}
              >
                <Table2 size={14} />
                <span>الجداول</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'studio'}
                className={`mp-seg-btn${subView === 'studio' ? ' is-active' : ''}`}
                onClick={() => setSubView('studio')}
              >
                <Images size={14} />
                <span>استوديو صور الموقع</span>
              </button>
            </div>
            <button
              type="button"
              className="btn s"
              onClick={() => {
                if (subView === 'editor') void loadTableRows(selectedTable, page, appliedSearch);
                if (subView === 'studio') void loadUnusedImages();
              }}
              disabled={loadingRows || loadingStudio}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <RefreshCw size={14} className={loadingRows || loadingStudio ? 'animate-spin' : ''} />
              <span>تحديث</span>
            </button>
          </div>
        )}
      </div>

      {subView === 'overview' && (
        <DbStatusPanel
          overview={overview}
          loadingOverview={loadingOverview}
          reconnecting={reconnecting}
          onRefreshOverview={refreshOverviewSilently}
          onReconnect={() => void handleReconnect()}
          onCleanup={() => void openCleanup()}
          onOpenTable={(t) => {
            setSelectedTable(t);
            setPage(1);
            setAppliedSearch('');
            setSearchInput('');
            setSubView('editor');
          }}
        />
      )}

      {subView === 'browse' && <DbBrowsePanel overview={overview} showToast={showToast} />}

      {subView === 'backups' && <DbBackupsPanel showToast={showToast} />}

      {/* ================================================================= */}
      {/* SUB-VIEW 2: EDIT DATABASES (التعديل على قواعد البيانات)           */}
      {/* ================================================================= */}
      {subView === 'editor' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Table selector + search */}
          <div className="mp-framed-wrap">
            <div className="mp-framed-title">
              <span>اختيار الجدول والبحث</span>
            </div>
            <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {DB_TABLES_META.map((t) => {
                  const active = selectedTable === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`btn s${active ? ' p' : ''}`}
                      onClick={() => {
                        setSelectedTable(t.id);
                        setPage(1);
                      }}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setPage(1);
                  setAppliedSearch(searchInput.trim());
                }}
                style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}
              >
                <div style={{ position: 'relative', flex: '1 1 240px' }}>
                  <Search
                    size={14}
                    style={{
                      position: 'absolute',
                      right: '11px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--muted)',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    type="text"
                    className="inp"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={`بحث داخل ${DB_TABLES_META.find((t) => t.id === selectedTable)?.label || selectedTable}...`}
                    style={{ paddingRight: '34px', width: '100%' }}
                  />
                </div>
                <button type="submit" className="btn s p">
                  بحث
                </button>
                {appliedSearch && (
                  <button
                    type="button"
                    className="btn s"
                    onClick={() => {
                      setSearchInput('');
                      setAppliedSearch('');
                      setPage(1);
                    }}
                  >
                    مسح البحث
                  </button>
                )}
              </form>
            </div>
          </div>

          {/* Rows table */}
          <div className="mp-framed-wrap">
            <div className="mp-framed-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                سجلات {DB_TABLES_META.find((t) => t.id === selectedTable)?.label} ({totalRows}) — المصدر:{' '}
                {rowsSource === 'database' ? 'MySQL' : 'الذاكرة المؤقتة'}
              </span>
              {selectedTable === 'change_logs' && totalRows > 0 && (
                <button
                  type="button"
                  className="btn s d"
                  onClick={() => {
                    setClearLogsText('');
                    setClearLogsOpen(true);
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Trash2 size={14} />
                  <span>حذف كل سجل التغييرات</span>
                </button>
              )}
            </div>
            <div className="mp-framed-box" style={{ overflowX: 'auto' }}>
              {loadingRows ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '18px 0', color: 'var(--muted)' }}>
                  <Loader2 size={16} className="animate-spin" />
                  <span>جارٍ تحميل السجلات...</span>
                </div>
              ) : rows.length === 0 ? (
                <div style={{ padding: '18px 0', textAlign: 'center', color: 'var(--muted)', fontSize: '13px' }}>
                  لا توجد سجلات مطابقة في هذا الجدول.
                </div>
              ) : (
                <>
                  <table className="tbl" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'right', color: 'var(--muted)' }}>
                        {summaryKeys.map((k) => (
                          <th key={k} style={{ padding: '8px' }}>
                            {k}
                          </th>
                        ))}
                        <th style={{ padding: '8px', textAlign: 'left' }}>إجراءات</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.id} style={{ borderBottom: '1px solid var(--line)' }}>
                          {summaryKeys.map((k) => {
                            const val = row.summary[k];
                            const display =
                              typeof val === 'boolean'
                                ? val
                                  ? 'نعم'
                                  : 'لا'
                                : val === null || val === undefined || val === ''
                                ? '—'
                                : String(val);
                            return (
                              <td
                                key={k}
                                style={{
                                  padding: '8px',
                                  maxWidth: '180px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={display}
                              >
                                {display}
                              </td>
                            );
                          })}
                          <td style={{ padding: '8px', textAlign: 'left', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'inline-flex', gap: '6px' }}>
                              <button
                                type="button"
                                className="btn s"
                                onClick={() => openEditModal(row)}
                                title="تعديل السجل"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                              >
                                <Edit3 size={13} />
                                <span>تعديل</span>
                              </button>
                              <button
                                type="button"
                                className="btn s d"
                                onClick={() => {
                                  setDeletingRow(row);
                                  setDeleteConfirmText('');
                                }}
                                title="حذف السجل"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                              >
                                <Trash2 size={13} />
                                <span>حذف</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* Pagination */}
                  {totalPages > 1 && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: '12px',
                        paddingTop: '10px',
                        borderTop: '1px solid var(--line)',
                      }}
                    >
                      <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
                        صفحة {page} من {totalPages}
                      </span>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          className="btn s"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          <ChevronRight size={14} />
                          <span>السابق</span>
                        </button>
                        <button
                          type="button"
                          className="btn s"
                          disabled={page >= totalPages}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        >
                          <span>التالي</span>
                          <ChevronLeft size={14} />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-VIEW 3: SITE IMAGE STUDIO (استوديو صور الموقع المهملة)       */}
      {/* ================================================================= */}
      {subView === 'studio' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <motion.div className="mp-framed-wrap" {...dashSectionMotion(prefersReducedMotion, 0, true)}>
            <div className="mp-framed-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <span>استوديو صور الموقع (الصور غير المستخدمة)</span>
              <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 600 }}>
                تم فحص {studioScannedCount} ملف صورة في الموقع
              </span>
            </div>
            <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  padding: '12px 14px',
                  borderRadius: '12px',
                  border: '1px solid var(--line)',
                  background: 'var(--soft)',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 260px' }}>
                  <div style={{ fontWeight: 800, fontSize: '13.5px' }}>
                    الصور المهملة وغير المرتبطة بأي منيو أو واجهة
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--muted)', lineHeight: 1.6 }}>
                    يعرض فقط الصور التي لا تُستخدم كصورة شخصية أو بنر أو على أي صنف أو قسم في أي منيو بالموقع.
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <div className="stat-card" style={{ padding: '8px 14px', borderRadius: '10px', border: '1px solid var(--line)', textAlign: 'center' }}>
                    <div style={{ fontSize: '11px', color: 'var(--muted)' }}>صور مهملة</div>
                    <div className="tabular-nums" style={{ fontSize: '17px', fontWeight: 800 }}>
                      {unusedImages.length}
                    </div>
                  </div>
                  <div className="stat-card" style={{ padding: '8px 14px', borderRadius: '10px', border: '1px solid var(--line)', textAlign: 'center' }}>
                    <div style={{ fontSize: '11px', color: 'var(--muted)' }}>المساحة المهدورة</div>
                    <div className="tabular-nums" style={{ fontSize: '17px', fontWeight: 800 }}>
                      {formatBytes(studioTotalBytes)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Search & Bulk Actions */}
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: '420px' }}>
                  <Search
                    size={14}
                    style={{
                      position: 'absolute',
                      right: '11px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--muted)',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    type="text"
                    className="inp"
                    value={studioSearch}
                    onChange={(e) => setStudioSearch(e.target.value)}
                    placeholder="بحث باسم الصورة أو المسار..."
                    style={{ paddingRight: '34px', width: '100%' }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn s"
                    onClick={() => void loadUnusedImages()}
                    disabled={loadingStudio || deletingAllImages}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <RefreshCw size={14} className={loadingStudio ? 'animate-spin' : ''} />
                    <span>إعادة الفحص</span>
                  </button>
                  <button
                    type="button"
                    className="btn s d"
                    onClick={() => setConfirmDeleteAllOpen(true)}
                    disabled={
                      loadingStudio ||
                      deletingAllImages ||
                      Boolean(deletingImageId) ||
                      (studioSearch.trim() ? filteredUnusedImages.length === 0 : unusedImages.length === 0)
                    }
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <Trash2 size={14} />
                    <span>
                      {studioSearch.trim()
                        ? `حذف النتائج (${filteredUnusedImages.length})`
                        : `حذف الكل (${unusedImages.length})`}
                    </span>
                  </button>
                </div>
              </div>

              {/* Images Grid */}
              {loadingStudio ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '36px 0', color: 'var(--muted)' }}>
                  <Loader2 size={18} className="animate-spin" />
                  <span>جارٍ فحص جميع ملفات الصور ومطابقتها مع كل المنيوهات...</span>
                </div>
              ) : filteredUnusedImages.length === 0 ? (
                <div
                  style={{
                    padding: '36px 16px',
                    textAlign: 'center',
                    borderRadius: '12px',
                    border: '1px dashed var(--line)',
                    color: 'var(--muted)',
                    fontSize: '13.5px',
                  }}
                >
                  <CheckCircle2 size={28} style={{ color: '#10b981', margin: '0 auto 8px', display: 'block' }} />
                  <div style={{ fontWeight: 700, color: 'var(--ink)', marginBottom: '4px' }}>
                    {studioSearch.trim()
                      ? 'لا توجد صور مطابقة لبحثك'
                      : 'لا توجد أي صور مهملة حالياً'}
                  </div>
                  <div>
                    {studioSearch.trim()
                      ? 'جرّب تغيير كلمة البحث أو مسحها لعرض باقي الصور.'
                      : 'جميع الصور الموجودة في ملفات الموقع مستخدمة حالياً.'}
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
                    gap: '12px',
                  }}
                >
                  {imagesPager.pageItems.map((img) => {
                    const isDeleting = deletingImageId === img.id;
                    return (
                      <div
                        key={img.id}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          borderRadius: '12px',
                          border: '1px solid var(--line)',
                          background: 'var(--surface, var(--panel))',
                          overflow: 'hidden',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewImage(img)}
                          title={`معاينة ${img.relPath}`}
                          style={{
                            position: 'relative',
                            width: '100%',
                            aspectRatio: '4 / 3',
                            padding: 0,
                            border: 'none',
                            background: 'var(--soft)',
                            cursor: 'pointer',
                            overflow: 'hidden',
                          }}
                        >
                          <img
                            src={img.url}
                            alt={img.fileName}
                            loading="lazy"
                            style={{
                              width: '100%',
                              height: '100%',
                              objectFit: 'cover',
                              display: 'block',
                            }}
                          />
                          <span
                            style={{
                              position: 'absolute',
                              top: '6px',
                              right: '6px',
                              padding: '2px 7px',
                              borderRadius: '6px',
                              background: 'rgba(15, 23, 42, 0.72)',
                              color: '#fff',
                              fontSize: '10px',
                              fontWeight: 700,
                              direction: 'ltr',
                            }}
                          >
                            {img.folderLabel}
                          </span>
                          <span
                            style={{
                              position: 'absolute',
                              bottom: '6px',
                              left: '6px',
                              width: '24px',
                              height: '24px',
                              borderRadius: '7px',
                              background: 'rgba(15, 23, 42, 0.68)',
                              color: '#fff',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Eye size={13} />
                          </span>
                        </button>

                        <div style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, justifyContent: 'space-between' }}>
                          <div>
                            <div
                              dir="ltr"
                              title={img.relPath}
                              style={{
                                fontSize: '11.5px',
                                fontWeight: 700,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {img.fileName}
                            </div>
                            <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                              {formatBytes(img.sizeBytes)}
                            </div>
                          </div>

                          <button
                            type="button"
                            className="btn s d"
                            disabled={isDeleting || deletingAllImages || Boolean(deletingImageId)}
                            onClick={() => void handleDeleteSingleUnusedImage(img)}
                            style={{
                              width: '100%',
                              justifyContent: 'center',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                            }}
                          >
                            {isDeleting ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Trash2 size={13} />
                            )}
                            <span>{isDeleting ? 'جارٍ الحذف...' : 'حذف'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  <ListPager pager={imagesPager} label="صورة" />
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}

      {/* ================================================================= */}
      {/* EDIT ROW MODAL                                                    */}
      {/* ================================================================= */}
      {editingRow &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="mp-act-backdrop" onClick={() => !savingEdit && setEditingRow(null)}>
            <motion.div
              className="mp-modal-card"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              role="dialog"
              aria-modal="true"
              style={{ maxWidth: '640px', width: '95%', maxHeight: '88vh', padding: '20px', display: 'flex', flexDirection: 'column' }}
              {...dashModalMotion(prefersReducedMotion)}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '10px', borderBottom: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800 }}>
                  <Database size={16} />
                  <span>تعديل سجل: {editingRow.id}</span>
                </div>
                <button type="button" className="btn s" onClick={() => !savingEdit && setEditingRow(null)}>
                  <X size={15} />
                </button>
              </div>

              <div style={{ overflowY: 'auto', padding: '12px 0', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {selectedTable === 'accounts' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 700 }}>
                      تعيين كلمة مرور جديدة (اختياري — اتركه فارغاً للإبقاء على الحالية)
                    </label>
                    <input
                      type="password"
                      className="inp"
                      value={editNewPassword}
                      onChange={(e) => setEditNewPassword(e.target.value)}
                      placeholder="6 أحرف على الأقل..."
                      autoComplete="new-password"
                    />
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 700 }}>بيانات السجل (JSON)</label>
                  <textarea
                    className="inp"
                    dir="ltr"
                    rows={14}
                    value={editJsonText}
                    onChange={(e) => setEditJsonText(e.target.value)}
                    style={{
                      fontFamily: 'monospace',
                      fontSize: '12px',
                      lineHeight: 1.5,
                      width: '100%',
                      resize: 'vertical',
                    }}
                  />
                </div>

                {editError && (
                  <div style={{ color: '#ef4444', fontSize: '12.5px', fontWeight: 700 }}>{editError}</div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '10px', borderTop: '1px solid var(--line)' }}>
                <button type="button" className="btn s" onClick={() => setEditingRow(null)} disabled={savingEdit}>
                  إلغاء
                </button>
                <button type="button" className="btn s p" onClick={handleSaveEdit} disabled={savingEdit}>
                  {savingEdit ? 'جارٍ الحفظ...' : 'حفظ التعديلات في قاعدة البيانات'}
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}

      {/* ================================================================= */}
      {/* DELETE CONFIRMATION MODAL                                         */}
      {/* ================================================================= */}
      {deletingRow &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="mp-act-backdrop" onClick={() => !deletingBusy && setDeletingRow(null)}>
            <motion.div
              className="mp-modal-card"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              role="dialog"
              aria-modal="true"
              style={{ maxWidth: '440px', width: '94%', padding: '20px' }}
              {...dashModalMotion(prefersReducedMotion)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#ef4444', fontWeight: 800, marginBottom: '10px' }}>
                <ShieldAlert size={18} />
                <span>تأكيد حذف السجل نهائياً</span>
              </div>
              <p style={{ fontSize: '13px', lineHeight: 1.6, marginBottom: '12px' }}>
                هل أنت متأكد من حذف السجل <strong dir="ltr">{deletingRow.id}</strong> من جدول{' '}
                <strong>{DB_TABLES_META.find((t) => t.id === selectedTable)?.label}</strong>؟ لا يمكن التراجع عن هذا الإجراء.
              </p>

              {requiresTypedDeleteConfirm && (
                <div style={{ marginBottom: '12px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                    اكتب كلمة &quot;حذف&quot; للتأكيد:
                  </label>
                  <input
                    type="text"
                    className="inp"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="حذف"
                  />
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn s" onClick={() => setDeletingRow(null)} disabled={deletingBusy}>
                  إلغاء
                </button>
                <button
                  type="button"
                  className="btn s d"
                  onClick={handleConfirmDelete}
                  disabled={deletingBusy || (requiresTypedDeleteConfirm && deleteConfirmText.trim() !== 'حذف')}
                >
                  {deletingBusy ? 'جارٍ الحذف...' : 'تأكيد الحذف النهائي'}
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}

      {cleanupOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="mp-act-backdrop" onClick={() => !cleanupBusy && setCleanupOpen(false)}>
            <motion.div
              className="mp-modal-card"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              role="dialog"
              aria-modal="true"
              style={{ maxWidth: '480px', width: '94%', padding: '20px' }}
              {...dashModalMotion(prefersReducedMotion)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, marginBottom: '10px' }}>
                <Sparkles size={18} />
                <span>تنظيف قاعدة البيانات</span>
              </div>
              <p style={{ fontSize: '12.5px', lineHeight: 1.7, marginBottom: '12px', opacity: 0.85 }}>
                يحذف بس البقايا اللي ما إلها فائدة: جلسات دخول منتهية، بقايا تيليجرام قديمة، وبيانات مطاعم انحذفت نهائياً. المطاعم
                والحسابات والإعدادات والصور وسجل التغييرات ما تنلمس.
              </p>

              {cleanupBusy && !cleanupPreview && !cleanupDone && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 0' }}>
                  <Loader2 size={16} className="animate-spin" />
                  <span>جارٍ فحص قاعدة البيانات...</span>
                </div>
              )}

              {cleanupError && (
                <div style={{ color: '#ef4444', fontWeight: 700, fontSize: 13, marginBottom: 10 }}>{cleanupError}</div>
              )}

              {cleanupPreview && !cleanupDone && (
                cleanupPreview.total === 0 ? (
                  <div style={{ fontWeight: 700, padding: '8px 0' }}>قاعدة البيانات نظيفة، ما أكو شي يحتاج حذف ✅</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                    {cleanupPreview.groups.map((g) => (
                      <div key={g.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                        <span>{g.label}</span>
                        <strong>{g.count.toLocaleString('en-US')}</strong>
                      </div>
                    ))}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, fontWeight: 800, borderTop: '1px solid var(--line, rgba(0,0,0,.1))', paddingTop: 6 }}>
                      <span>المجموع</span>
                      <span>{cleanupPreview.total.toLocaleString('en-US')}</span>
                    </div>
                  </div>
                )
              )}

              {cleanupDone && (
                <div style={{ fontWeight: 700, padding: '8px 0', lineHeight: 1.7 }}>
                  تم حذف {Number(cleanupDone.removed || 0).toLocaleString('en-US')} سجل غير مستخدم ✅
                  {cleanupDone.failed ? <div style={{ color: '#ef4444' }}>تعذر حذف {cleanupDone.failed}</div> : null}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn s" onClick={() => setCleanupOpen(false)} disabled={cleanupBusy}>
                  {cleanupDone || cleanupPreview?.total === 0 ? 'إغلاق' : 'إلغاء'}
                </button>
                {cleanupPreview && cleanupPreview.total > 0 && !cleanupDone && (
                  <button type="button" className="btn s p" onClick={() => void handleRunCleanup()} disabled={cleanupBusy}>
                    {cleanupBusy ? 'جارٍ التنظيف...' : 'نظّف الآن'}
                  </button>
                )}
              </div>
            </motion.div>
          </div>,
          document.body
        )}

      {clearLogsOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="mp-act-backdrop" onClick={() => !clearLogsBusy && setClearLogsOpen(false)}>
            <motion.div
              className="mp-modal-card"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              role="dialog"
              aria-modal="true"
              style={{ maxWidth: '440px', width: '94%', padding: '20px' }}
              {...dashModalMotion(prefersReducedMotion)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#ef4444', fontWeight: 800, marginBottom: '10px' }}>
                <ShieldAlert size={18} />
                <span>حذف كل سجل التغييرات</span>
              </div>
              <p style={{ fontSize: '13px', lineHeight: 1.7, marginBottom: '12px' }}>
                راح ينحذف <strong>{totalRows.toLocaleString('en-US')}</strong> سجل من سجل التغييرات مرة وحدة. المنيوات والطلبات والحسابات
                والإعدادات ما تتأثر، بس تاريخ «منو عدّل شنو» يروح وما يرجع.
              </p>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                  اكتب كلمة &quot;حذف&quot; للتأكيد:
                </label>
                <input
                  type="text"
                  className="inp"
                  value={clearLogsText}
                  onChange={(e) => setClearLogsText(e.target.value)}
                  placeholder="حذف"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn s" onClick={() => setClearLogsOpen(false)} disabled={clearLogsBusy}>
                  إلغاء
                </button>
                <button
                  type="button"
                  className="btn s d"
                  onClick={handleClearAllLogs}
                  disabled={clearLogsBusy || clearLogsText.trim() !== 'حذف'}
                >
                  {clearLogsBusy ? 'جارٍ الحذف...' : 'حذف الكل نهائياً'}
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}

      {/* ================================================================= */}
      {/* DELETE ALL UNUSED IMAGES MODAL                                    */}
      {/* ================================================================= */}
      {confirmDeleteAllOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="mp-act-backdrop"
            onClick={() => !deletingAllImages && setConfirmDeleteAllOpen(false)}
          >
            <motion.div
              className="mp-modal-card"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              role="dialog"
              aria-modal="true"
              aria-label="تأكيد حذف الصور المهملة"
              style={{ maxWidth: '430px', width: '94%', padding: '20px' }}
              {...dashModalMotion(prefersReducedMotion)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#ef4444', fontWeight: 800, marginBottom: '10px' }}>
                <ShieldAlert size={18} />
                <span>تأكيد حذف الصور المهملة</span>
              </div>
              <p style={{ fontSize: '13px', lineHeight: 1.7, marginBottom: '14px' }}>
                سيتم حذف{' '}
                <strong>
                  {studioSearch.trim() ? filteredUnusedImages.length : unusedImages.length}
                </strong>{' '}
                صورة غير مستخدمة نهائياً من ملفات الموقع (مع التحقق مرة أخرى قبل الحذف من عدم ارتباطها بأي منيو). لا يمكن التراجع عن هذه العملية.
              </p>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  className="btn s"
                  onClick={() => setConfirmDeleteAllOpen(false)}
                  disabled={deletingAllImages}
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  className="btn s d"
                  onClick={() => void handleConfirmDeleteAllUnusedImages()}
                  disabled={deletingAllImages}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  {deletingAllImages ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  <span>{deletingAllImages ? 'جارٍ الحذف...' : 'حذف نهائي'}</span>
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}

      {/* ================================================================= */}
      {/* IMAGE PREVIEW LIGHTBOX MODAL                                      */}
      {/* ================================================================= */}
      {previewImage &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="mp-act-backdrop"
            onClick={() => setPreviewImage(null)}
          >
            <motion.div
              className="mp-modal-card"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              role="dialog"
              aria-modal="true"
              style={{ maxWidth: '620px', width: '94%', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}
              {...dashModalMotion(prefersReducedMotion)}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <div dir="ltr" style={{ fontWeight: 700, fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {previewImage.relPath}
                </div>
                <button type="button" className="btn s" onClick={() => setPreviewImage(null)}>
                  <X size={15} />
                </button>
              </div>

              <div
                style={{
                  borderRadius: '10px',
                  overflow: 'hidden',
                  border: '1px solid var(--line)',
                  background: 'var(--soft)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  maxHeight: '62vh',
                }}
              >
                <img
                  src={previewImage.url}
                  alt={previewImage.fileName}
                  style={{ maxWidth: '100%', maxHeight: '62vh', objectFit: 'contain', display: 'block' }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
                  الحجم: {formatBytes(previewImage.sizeBytes)} • المجلد: <span dir="ltr">{previewImage.folderLabel}</span>
                </span>
                <button
                  type="button"
                  className="btn s d"
                  disabled={deletingImageId === previewImage.id || deletingAllImages}
                  onClick={() => void handleDeleteSingleUnusedImage(previewImage)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                >
                  {deletingImageId === previewImage.id ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Trash2 size={14} />
                  )}
                  <span>حذف هذه الصورة</span>
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}
    </div>
  );
};
