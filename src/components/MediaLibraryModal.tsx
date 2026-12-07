/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */



import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Image as ImageIcon, Plus, Upload, X } from 'lucide-react';
import { MediaLibraryItem } from '../types';
import { isValidUploadImageFile } from '../utils/storage';

interface MediaLibraryModalProps {
  isOpen: boolean;
  items: MediaLibraryItem[];
  usedUrls?: Set<string> | string[];
  currentUrl?: string;
  multiSelect?: boolean;
  currentUrls?: string[];
  onSelect: (url: string) => void;
  onSelectMultiple?: (urls: string[]) => void;
  onUploadFiles: (files: FileList | File[]) => Promise<MediaLibraryItem[]>;
  onDeleteItem: (mediaId: string) => void;
  onClose: () => void;
}

export const MediaLibraryModal: React.FC<MediaLibraryModalProps> = ({
  isOpen,
  items,
  usedUrls,
  currentUrl,
  multiSelect = false,
  currentUrls,
  onSelect,
  onSelectMultiple,
  onUploadFiles,
  onDeleteItem,
  onClose,
}) => {
  const [selectedUrl, setSelectedUrl] = useState<string>(currentUrl || '');
  const [selectedUrls, setSelectedUrls] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);

  const usedUrlSet = useMemo(() => {
    if (!usedUrls) return null;
    const set = new Set<string>();
    usedUrls.forEach((u) => {
      const clean = String(u || '').trim();
      if (clean) set.add(clean);
    });
    return set;
  }, [usedUrls]);

  useEffect(() => {
    if (isOpen) {
      setSelectedUrl(currentUrl || '');
      const initialList: string[] = [];
      const seen = new Set<string>();
      (currentUrls || []).forEach((u) => {
        const clean = String(u || '').trim();
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          initialList.push(clean);
        }
      });
      if (initialList.length === 0 && currentUrl && String(currentUrl).trim()) {
        initialList.push(String(currentUrl).trim());
      }
      setSelectedUrls(initialList);
    }
  }, [isOpen, currentUrl, currentUrls]);

  if (!isOpen) return null;

  const hasSelection = multiSelect ? selectedUrls.length > 0 : Boolean(selectedUrl);

  const handleFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const candidateFiles = Array.from(files);
    e.target.value = '';
    const validFiles: File[] = [];
    for (const file of candidateFiles) {
      if (await isValidUploadImageFile(file)) {
        validFiles.push(file);
      }
    }
    if (validFiles.length === 0) {
      return;
    }
    setUploading(true);
    try {
      const added = await onUploadFiles(validFiles);
      if (added.length > 0) {
        if (multiSelect) {
          setSelectedUrls((prev) => {
            const next = [...prev];
            added.forEach((item) => {
              const clean = String(item.url || '').trim();
              if (clean && !next.includes(clean)) {
                next.push(clean);
              }
            });
            return next;
          });
        } else {
          setSelectedUrl(added[0].url);
        }
      }
    } finally {
      setUploading(false);
    }
  };

  const toggleItemSelection = (rawUrl: string) => {
    const clean = String(rawUrl || '').trim();
    if (!clean) return;
    if (multiSelect) {
      setSelectedUrls((prev) =>
        prev.includes(clean) ? prev.filter((u) => u !== clean) : [...prev, clean]
      );
      return;
    }
    setSelectedUrl(clean);
  };

  const handleConfirm = () => {
    if (multiSelect) {
      if (selectedUrls.length === 0) return;
      if (onSelectMultiple) {
        onSelectMultiple(selectedUrls);
      } else {
        onSelect(selectedUrls[0]);
      }
      onClose();
      return;
    }
    if (!selectedUrl) return;
    onSelect(selectedUrl);
    onClose();
  };

  const modalContent = (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        background: 'rgba(0, 0, 0, 0.62)',
        backdropFilter: 'blur(2px)',
        WebkitBackdropFilter: 'blur(2px)',
        zIndex: 100150,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="مكتبة الصور"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(820px, 100%)',
          maxHeight: 'calc(100dvh - 32px)',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--mp-glass-bg-elevated)',
          backdropFilter: 'blur(13px) saturate(1.45)',
          WebkitBackdropFilter: 'blur(13px) saturate(1.45)',
          border: '1px solid var(--mp-glass-border)',
          borderRadius: '28px',
          color: 'var(--ink)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.5)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '16px 20px',
            borderBottom: '1px solid var(--mp-glass-divider)',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 900, color: 'var(--ink)' }}>
              مكتبة الصور
            </h3>
            {multiSelect && (
              <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--muted)', marginTop: '2px' }}>
                اختر صورة أو أكثر لتتقلب تلقائياً في الغلاف
              </div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <label
              className="btn s"
              style={{
                height: '40px',
                borderRadius: '999px',
                padding: '0 14px',
                fontSize: '14px',
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                cursor: uploading ? 'wait' : 'pointer',
              }}
            >
              <Upload size={16} />
              <span>
                {uploading ? 'جاري الرفع...' : 'رفع صورة'}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                hidden
                disabled={uploading}
                onChange={(e) => void handleFilesChange(e)}
              />
            </label>

            <button
              type="button"
              onClick={handleConfirm}
              disabled={!hasSelection}
              className={hasSelection ? 'btn p' : 'btn s'}
              style={{
                height: '40px',
                borderRadius: '999px',
                padding: '0 18px',
                fontSize: '14.5px',
                fontWeight: 800,
                opacity: hasSelection ? 1 : 0.45,
                cursor: hasSelection ? 'pointer' : 'not-allowed',
              }}
            >
              {multiSelect ? `اختيار (${selectedUrls.length})` : 'اختيار'}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '999px',
                background: 'var(--mp-glass-control)',
                border: '1px solid var(--mp-glass-border)',
                color: 'var(--muted)',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          style={{
            padding: '18px 20px',
            overflowY: 'auto',
            flex: 1,
          }}
        >
          {items.length === 0 ? (
            <label
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '10px',
                padding: '44px 20px',
                borderRadius: '20px',
                border: '1.5px dashed var(--mp-glass-border)',
                background: 'var(--mp-glass-control)',
                textAlign: 'center',
                cursor: uploading ? 'wait' : 'pointer',
              }}
            >
              <ImageIcon size={32} style={{ color: 'var(--brand-ink, #34D399)' }} />
              <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--ink)' }}>
                اضغط لرفع صورة
              </div>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                hidden
                disabled={uploading}
                onChange={(e) => void handleFilesChange(e)}
              />
            </label>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(138px, 1fr))',
                gap: '12px',
              }}
            >
              {/* Quick Upload Card */}
              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  minHeight: '142px',
                  padding: '12px',
                  borderRadius: '18px',
                  border: '1.5px dashed var(--mp-glass-border)',
                  background: 'var(--mp-glass-control)',
                  color: 'var(--muted)',
                  cursor: uploading ? 'wait' : 'pointer',
                  textAlign: 'center',
                }}
              >
                <Plus size={24} style={{ color: 'var(--brand-ink, #34D399)' }} />
                <span style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ink)' }}>
                  {uploading ? 'جاري الرفع...' : 'إضافة صورة'}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  hidden
                  disabled={uploading}
                  onChange={(e) => void handleFilesChange(e)}
                />
              </label>

              {[...items]
                .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
                .map((item) => {
                const cleanItemUrl = String(item.url || '').trim();
                const multiOrderIdx = multiSelect ? selectedUrls.indexOf(cleanItemUrl) : -1;
                const isSelected = multiSelect ? multiOrderIdx >= 0 : selectedUrl === item.url;
                const isUsed = usedUrlSet
                  ? usedUrlSet.has(cleanItemUrl) ||
                    (Boolean(currentUrl) && cleanItemUrl === String(currentUrl).trim()) ||
                    (Array.isArray(currentUrls) &&
                      currentUrls.some((u) => String(u || '').trim() === cleanItemUrl))
                  : true;
                const isUnused = !isUsed;
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleItemSelection(item.url)}
                    onDoubleClick={() => {
                      if (multiSelect) return;
                      onSelect(item.url);
                      onClose();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleItemSelection(item.url);
                      }
                    }}
                    style={{
                      background: 'var(--mp-glass-control)',
                      border: isSelected
                        ? '2px solid var(--brand)'
                        : isUnused
                        ? '2.5px solid #9ca3af'
                        : '1px solid var(--mp-glass-border)',
                      boxShadow: isUnused
                        ? isSelected
                          ? '0 0 0 2px rgba(156, 163, 175, 0.85)'
                          : '0 0 0 1px rgba(156, 163, 175, 0.35)'
                        : undefined,
                      borderRadius: '18px',
                      padding: '6px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '7px',
                      cursor: 'pointer',
                      position: 'relative',
                      transition: 'border-color 0.15s ease, transform 0.15s ease',
                    }}
                  >
                    <div
                      style={{
                        position: 'relative',
                        width: '100%',
                        aspectRatio: '4 / 3',
                        borderRadius: '14px',
                        overflow: 'hidden',
                        background: 'transparent',
                      }}
                    >
                      <img
                        src={item.url}
                        alt={item.name}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          display: 'block',
                        }}
                      />

                      <button
                        type="button"
                        aria-label={`حذف ${item.name}`}
                        title="حذف الصورة"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (selectedUrl === item.url) {
                            setSelectedUrl('');
                          }
                          setSelectedUrls((prev) => prev.filter((u) => u !== cleanItemUrl));
                          onDeleteItem(item.id);
                        }}
                        style={{
                          position: 'absolute',
                          top: '6px',
                          insetInlineStart: '6px',
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          background: '#ef4444',
                          color: '#ffffff',
                          border: '1.5px solid rgba(255,255,255,0.85)',
                          display: 'grid',
                          placeItems: 'center',
                          cursor: 'pointer',
                          padding: 0,
                          boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
                        }}
                      >
                        <X size={13} strokeWidth={2.6} />
                      </button>

                      {isSelected && (
                        <span
                          aria-hidden="true"
                          style={{
                            position: 'absolute',
                            top: '6px',
                            insetInlineEnd: '6px',
                            minWidth: '22px',
                            height: '22px',
                            padding: multiSelect ? '0 5px' : 0,
                            borderRadius: '50%',
                            background: 'var(--brand)',
                            color: 'var(--on-brand, #fff)',
                            fontSize: '11.5px',
                            fontWeight: 900,
                            display: 'grid',
                            placeItems: 'center',
                            boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
                          }}
                        >
                          {multiSelect ? multiOrderIdx + 1 : <Check size={13} strokeWidth={2.8} />}
                        </span>
                      )}
                    </div>

                    <div
                      dir="auto"
                      title={item.name}
                      style={{
                        fontSize: '12.5px',
                        fontWeight: 700,
                        color: isSelected ? 'var(--brand-ink, #34D399)' : 'var(--muted)',
                        textAlign: 'center',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        padding: '0 4px 2px',
                      }}
                    >
                      {item.name}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
