/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, Router } from 'express';
import sharp from 'sharp';
import {
  extractMenuFromImagesWithGemini,
  extractMenuFromUrlWithGemini,
  MenuImporterError,
  sortMenuCategoriesByImportance,
  type ExtractedMenuCategory,
  type ExtractedMenuResult,
  type NormalizedImageRegion,
} from './menu-ai-importer.ts';
import { autoFillMissingImagesBatch } from './image-search.ts';
import { readPrefixFromStore, setInternalStoreItem } from './db/store.ts';
import { checkMysqlWriteReady } from './db/mysql.ts';
import {
  collectTakenMenuSlugs,
  sanitizeSubdomainValue,
  SYSTEM_RESERVED_SUBDOMAINS,
} from './subdomain.ts';

export type ImportJobStatus = 'uploading' | 'processing' | 'completed' | 'error';

export interface PublicImportJob {
  id: string;
  title: string;
  slug: string;
  sourceType: 'images' | 'url';
  status: ImportJobStatus;
  canLeavePage: boolean;
  previewUrl?: string;
  statusText: string;
  progressPct: number;
  uploadedCount: number;
  totalImages: number;
  createdAt: number;
  updatedAt: number;
  error?: string;
  result?: {
    rid: string;
    slug: string;
    menuUrl: string;
    restaurantName: string;
    catsCount: number;
    itemsCount: number;
  };
}

interface StoredChunkImageMeta {
  index: number;
  filePath: string;
  mimeType: string;
  name: string;
}

interface InternalImportJob extends PublicImportJob {
  url?: string;
  restaurantNameHint?: string;
  demoOptions: Record<string, boolean>;
  planId: string;
  planName: string;
  durationDays: number;
  actorLabel: string;
  actorSessionMeta: {
    accountId: string;
    staffId: string;
    admin: boolean;
  };
  uploadedFiles: StoredChunkImageMeta[];
}

export interface PublishImportedMenuFnResult {
  statusCode: number;
  body: Record<string, unknown>;
}

export type ExecutePublishMenuFn = (
  body: Record<string, unknown>,
  reqMeta: {
    sessionName?: string;
    sessionPhone?: string;
    sessionEmail?: string;
    ip?: string;
  }
) => Promise<PublishImportedMenuFnResult>;

const TMP_JOBS_ROOT = path.resolve(process.cwd(), '.tmp_import_jobs');
const MEDIA_OUTPUT_DIR = path.resolve(process.cwd(), 'public', 'uploads', 'media');
const JOB_RETENTION_MS = 45 * 60 * 1000;
const WORKER_EXTRACT_BATCH_SIZE = 4;
const AUTO_FILL_CHUNK_SIZE = 30;
const MAX_UPLOAD_IMAGES = 100;

const jobsMap = new Map<string, InternalImportJob>();
let initializedFromDisk = false;

function isSafeJobId(raw: string): boolean {
  return /^mjob_[a-z0-9_]{6,48}$/.test(raw);
}

function getSafeJobDir(jobId: string): string | null {
  if (!isSafeJobId(jobId)) return null;
  const resolved = path.resolve(TMP_JOBS_ROOT, jobId);
  if (!resolved.startsWith(TMP_JOBS_ROOT + path.sep)) return null;
  return resolved;
}

function toPublicJob(job: InternalImportJob): PublicImportJob {
  return {
    id: job.id,
    title: job.title,
    slug: job.slug,
    sourceType: job.sourceType,
    status: job.status,
    canLeavePage: job.canLeavePage,
    ...(job.previewUrl ? { previewUrl: job.previewUrl } : {}),
    statusText: job.statusText,
    progressPct: job.progressPct,
    uploadedCount: job.uploadedCount,
    totalImages: job.totalImages,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.error ? { error: job.error } : {}),
    ...(job.result ? { result: job.result } : {}),
  };
}

function persistJobMetaSync(job: InternalImportJob) {
  const dir = getSafeJobDir(job.id);
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const metaPath = path.resolve(dir, 'meta.json');
    if (!metaPath.startsWith(dir + path.sep)) return;
    fs.writeFileSync(metaPath, JSON.stringify(toPublicJob(job)), 'utf8');
  } catch {
    // non-fatal metadata write failure
  }
}

function cleanupJobBinaryFiles(jobId: string) {
  const dir = getSafeJobDir(jobId);
  if (!dir || !fs.existsSync(dir)) return;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (entry.name === 'meta.json') continue;
      const target = path.resolve(dir, entry.name);
      if (target.startsWith(dir + path.sep)) {
        try {
          fs.unlinkSync(target);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}

function deleteJobDirectory(jobId: string) {
  const dir = getSafeJobDir(jobId);
  if (!dir || !fs.existsSync(dir)) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

function ensureInitializedJobsFromDisk() {
  if (initializedFromDisk) return;
  initializedFromDisk = true;
  try {
    fs.mkdirSync(TMP_JOBS_ROOT, { recursive: true });
    const now = Date.now();
    for (const entry of fs.readdirSync(TMP_JOBS_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = getSafeJobDir(entry.name);
      if (!dir) {
        try {
          fs.rmSync(path.resolve(TMP_JOBS_ROOT, entry.name), { recursive: true, force: true });
        } catch {
          // ignore
        }
        continue;
      }
      const metaPath = path.resolve(dir, 'meta.json');
      if (!metaPath.startsWith(dir + path.sep) || !fs.existsSync(metaPath)) {
        deleteJobDirectory(entry.name);
        continue;
      }
      try {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as PublicImportJob;
        if (!parsed?.id || !isSafeJobId(parsed.id) || now - (parsed.updatedAt || 0) > JOB_RETENTION_MS) {
          deleteJobDirectory(entry.name);
          continue;
        }
        // Any in-flight job from before server restart cannot resume temp buffers cleanly -> mark error clearly
        const recoveredStatus: ImportJobStatus =
          parsed.status === 'uploading' || parsed.status === 'processing' ? 'error' : parsed.status;
        cleanupJobBinaryFiles(parsed.id);
        const restored: InternalImportJob = {
          ...parsed,
          status: recoveredStatus,
          canLeavePage: false,
          ...(recoveredStatus === 'error' && !parsed.error
            ? {
                statusText: 'توقف الخادم أثناء المعالجة — يرجى إعادة المحاولة',
                error: 'تمت إعادة تشغيل الخادم قبل اكتمال إنشاء المنيو. يرجى المحاولة مرة أخرى.',
                progressPct: 100,
              }
            : {}),
          demoOptions: {},
          planId: 'vip',
          planName: 'باقة الاعمال الشاملة',
          durationDays: 14,
          actorLabel: 'الإدارة',
          actorSessionMeta: { accountId: '', staffId: '', admin: true },
          uploadedFiles: [],
        };
        jobsMap.set(restored.id, restored);
        if (recoveredStatus !== parsed.status) {
          persistJobMetaSync(restored);
        }
      } catch {
        deleteJobDirectory(entry.name);
      }
    }
  } catch {
    // ignore disk restore failure
  }
}

function pruneExpiredJobs() {
  ensureInitializedJobsFromDisk();
  const now = Date.now();
  for (const [id, job] of jobsMap.entries()) {
    if (
      (job.status === 'completed' || job.status === 'error') &&
      now - job.updatedAt > JOB_RETENTION_MS
    ) {
      jobsMap.delete(id);
      deleteJobDirectory(id);
    } else if (job.status === 'uploading' && now - job.updatedAt > 30 * 60 * 1000) {
      jobsMap.delete(id);
      deleteJobDirectory(id);
    }
  }
}

function updateJob(job: InternalImportJob, patch: Partial<InternalImportJob>) {
  Object.assign(job, patch, { updatedAt: Date.now() });
  persistJobMetaSync(job);
}

async function createThumbDataUrl(buf: Buffer): Promise<string | undefined> {
  try {
    const thumbBuf = await sharp(buf)
      .rotate()
      .resize({ width: 128, height: 128, fit: 'cover' })
      .jpeg({ quality: 72 })
      .toBuffer();
    return `data:image/jpeg;base64,${thumbBuf.toString('base64')}`;
  } catch {
    return undefined;
  }
}

async function cropRegionToPublicMediaUrl(
  files: StoredChunkImageMeta[],
  region: NormalizedImageRegion | undefined,
  maxDim: number,
  padPct: number,
  ownerMeta: { accountId: string; staffId: string; admin: boolean },
  createdFilesOut?: string[]
): Promise<string> {
  if (!region) return '';
  const sourceFile = files[region.imageIndex];
  if (!sourceFile || !fs.existsSync(sourceFile.filePath)) return '';

  try {
    const rawBuf = await fs.promises.readFile(sourceFile.filePath);
    const { data: orientedBuf, info } = await sharp(rawBuf)
      .rotate()
      .toBuffer({ resolveWithObject: true });
    const imgW = info.width || 0;
    const imgH = info.height || 0;
    if (imgW < 16 || imgH < 16) return '';

    const xmin = Math.max(0, Math.min(999, Math.min(Number(region.xmin) || 0, Number(region.xmax) || 0)));
    const xmax = Math.max(xmin + 1, Math.min(1000, Math.max(Number(region.xmin) || 0, Number(region.xmax) || 0)));
    const ymin = Math.max(0, Math.min(999, Math.min(Number(region.ymin) || 0, Number(region.ymax) || 0)));
    const ymax = Math.max(ymin + 1, Math.min(1000, Math.max(Number(region.ymin) || 0, Number(region.ymax) || 0)));

    const rawW = (xmax - xmin) / 1000;
    const rawH = (ymax - ymin) / 1000;
    const padX = rawW * padPct;
    const padY = rawH * padPct;

    const x0 = Math.max(0, Math.min(imgW - 8, Math.floor((xmin / 1000 - padX) * imgW)));
    const y0 = Math.max(0, Math.min(imgH - 8, Math.floor((ymin / 1000 - padY) * imgH)));
    const x1 = Math.min(imgW, Math.max(x0 + 8, Math.ceil((xmax / 1000 + padX) * imgW)));
    const y1 = Math.min(imgH, Math.max(y0 + 8, Math.ceil((ymax / 1000 + padY) * imgH)));

    const cropW = Math.max(8, x1 - x0);
    const cropH = Math.max(8, y1 - y0);

    const outBuf = await sharp(orientedBuf)
      .extract({ left: x0, top: y0, width: cropW, height: cropH })
      .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 84 })
      .toBuffer();

    fs.mkdirSync(MEDIA_OUTPUT_DIR, { recursive: true });
    const fileId = `img_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
    const targetFile = path.resolve(MEDIA_OUTPUT_DIR, `${fileId}.jpg`);
    if (!targetFile.startsWith(MEDIA_OUTPUT_DIR + path.sep)) return '';
    await fs.promises.writeFile(targetFile, outBuf);
    if (createdFilesOut) {
      createdFilesOut.push(targetFile);
    }

    await setInternalStoreItem(`media_owners/${fileId}`, {
      accountId: ownerMeta.accountId || '',
      staffId: ownerMeta.staffId || '',
      rid: '',
      personalRid: '',
      admin: Boolean(ownerMeta.admin),
      at: Date.now(),
    }).catch(() => {});

    return `/uploads/media/${fileId}.jpg`;
  } catch {
    return '';
  }
}

function isFatalGeminiAuthOrQuotaError(err: unknown): boolean {
  if (err instanceof MenuImporterError) {
    return err.statusCode === 403 || err.statusCode === 400;
  }
  return false;
}

async function extractFilesSliceResilient(
  slice: StoredChunkImageMeta[],
  startOffset: number,
  hints: {
    restaurantNameHint?: string;
    currencyHint: string;
    projectTypeHint: string;
  }
): Promise<Array<{ offset: number; result: ExtractedMenuResult }>> {
  const inputImages = await Promise.all(
    slice.map(async (f) => {
      const buf = await fs.promises.readFile(f.filePath);
      return {
        dataBase64: buf.toString('base64'),
        mimeType: f.mimeType || 'image/jpeg',
        name: f.name,
      };
    })
  );

  try {
    const res = await extractMenuFromImagesWithGemini({
      images: inputImages,
      restaurantNameHint: hints.restaurantNameHint,
      currencyHint: hints.currencyHint,
      projectTypeHint: hints.projectTypeHint,
      generateMissingDescriptions: true,
      detectImages: true,
      allowEmptyCategories: true,
    });
    return [{ offset: startOffset, result: res }];
  } catch (err: unknown) {
    if (isFatalGeminiAuthOrQuotaError(err)) {
      throw err;
    }
    if (slice.length > 1) {
      const mid = Math.ceil(slice.length / 2);
      const left = await extractFilesSliceResilient(slice.slice(0, mid), startOffset, hints);
      const right = await extractFilesSliceResilient(slice.slice(mid), startOffset + mid, hints);
      return [...left, ...right];
    }
    // Single image failed (e.g., unreadable decorative page) — log and skip unless all images fail
    console.warn(
      `[MenuImportJob] Skipped image at offset ${startOffset}:`,
      err instanceof Error ? err.message : String(err)
    );
    return [];
  }
}

async function runImportJobWorker(
  job: InternalImportJob,
  executePublishMenu: ExecutePublishMenuFn
) {
  const createdMediaFiles: string[] = [];
  try {
    let draft: ExtractedMenuResult;
    let cleanLogo = '';
    let cleanCovers: string[] = [];

    if (job.sourceType === 'images') {
      const totalFiles = job.uploadedFiles.length;
      const totalBatches = Math.max(1, Math.ceil(totalFiles / WORKER_EXTRACT_BATCH_SIZE));

      let mergedMeta: Omit<ExtractedMenuResult, 'categories'> | null = null;
      const categoryMap = new Map<string, ExtractedMenuCategory>();
      const mergedCategories: ExtractedMenuCategory[] = [];
      const cuisineTagSet = new Set<string>();

      for (let bIdx = 0; bIdx < totalBatches; bIdx += 1) {
        const batchStart = bIdx * WORKER_EXTRACT_BATCH_SIZE;
        const batchFiles = job.uploadedFiles.slice(batchStart, batchStart + WORKER_EXTRACT_BATCH_SIZE);
        const pct = 20 + Math.round(((bIdx + 0.5) / totalBatches) * 38);
        updateJob(job, {
          progressPct: pct,
          statusText:
            totalBatches > 1
              ? `جارٍ تحليل الصور بالذكاء الاصطناعي (دفعة ${bIdx + 1} من ${totalBatches})...`
              : 'جارٍ تحليل الأقسام والأصناف بالذكاء الاصطناعي...',
        });

        const parts = await extractFilesSliceResilient(batchFiles, batchStart, {
          restaurantNameHint: job.restaurantNameHint || mergedMeta?.restaurantName || undefined,
          currencyHint: mergedMeta?.currency || 'د.ع',
          projectTypeHint: mergedMeta?.projectType || 'restaurant',
        });

        for (const { offset, result: part } of parts) {
          const offsetRegion = (reg?: NormalizedImageRegion): NormalizedImageRegion | undefined =>
            reg
              ? {
                  ...reg,
                  imageIndex: Math.min(totalFiles - 1, Math.max(0, reg.imageIndex + offset)),
                }
              : undefined;

          if (!mergedMeta) {
            const { categories: _cats, ...restMeta } = part;
            mergedMeta = {
              ...restMeta,
              logoRegion: offsetRegion(part.logoRegion),
              coverRegion: offsetRegion(part.coverRegion),
            };
          } else {
            if (!mergedMeta.restaurantName && part.restaurantName) {
              mergedMeta.restaurantName = part.restaurantName;
            }
            if (!mergedMeta.tagline && part.tagline) mergedMeta.tagline = part.tagline;
            if (!mergedMeta.aboutText && part.aboutText) mergedMeta.aboutText = part.aboutText;
            if (!mergedMeta.brandColor && part.brandColor) mergedMeta.brandColor = part.brandColor;
            if (!mergedMeta.phoneDetected && part.phoneDetected) {
              mergedMeta.phoneDetected = part.phoneDetected;
            }
            if (!mergedMeta.prepTime && part.prepTime) mergedMeta.prepTime = part.prepTime;
            if (!mergedMeta.deliveryTime && part.deliveryTime) {
              mergedMeta.deliveryTime = part.deliveryTime;
            }
            if (!mergedMeta.taxNote && part.taxNote) mergedMeta.taxNote = part.taxNote;
            if (!mergedMeta.logoRegion && part.logoRegion) {
              mergedMeta.logoRegion = offsetRegion(part.logoRegion);
            }
            if (!mergedMeta.coverRegion && part.coverRegion) {
              mergedMeta.coverRegion = offsetRegion(part.coverRegion);
            }
            if (part.social) {
              mergedMeta.social = {
                instagram: mergedMeta.social?.instagram || part.social.instagram || '',
                facebook: mergedMeta.social?.facebook || part.social.facebook || '',
                tiktok: mergedMeta.social?.tiktok || part.social.tiktok || '',
                whatsapp: mergedMeta.social?.whatsapp || part.social.whatsapp || '',
              };
            }
          }

          for (const tag of part.cuisineTags || []) {
            const cleanTag = String(tag || '').trim();
            if (cleanTag && cuisineTagSet.size < 6) {
              cuisineTagSet.add(cleanTag);
            }
          }

          for (const cat of part.categories || []) {
            const catKey = (cat.name || '').trim().toLowerCase();
            if (!catKey) continue;
            const offsetItems = (cat.items || []).map((it) => ({
              ...it,
              ...(it.imageRegion ? { imageRegion: offsetRegion(it.imageRegion) } : {}),
            }));
            const existing = categoryMap.get(catKey);
            if (existing) {
              existing.items.push(...offsetItems);
            } else {
              const nextCat: ExtractedMenuCategory = {
                name: cat.name,
                emoji: cat.emoji || '🍽️',
                ...(cat.subtitle ? { subtitle: cat.subtitle } : {}),
                items: [...offsetItems],
              };
              categoryMap.set(catKey, nextCat);
              mergedCategories.push(nextCat);
            }
          }
        }
      }

      if (mergedCategories.length === 0) {
        throw new Error(
          'لم يتم العثور على أقسام أو أصناف واضحة داخل الصور المرفقة. يرجى التأكد من وضوح النص والأسعار.'
        );
      }

      draft = {
        ...(mergedMeta || {
          restaurantName: job.restaurantNameHint || '',
          tagline: '',
          aboutText: '',
          currency: 'د.ع',
          projectType: 'restaurant',
          brandColor: '#059669',
          cuisineTags: [],
          phoneDetected: '',
          prepTime: '',
          deliveryTime: '',
          taxNote: '',
          social: {},
        }),
        cuisineTags: Array.from(cuisineTagSet),
        categories: sortMenuCategoriesByImportance(mergedCategories),
      };

      updateJob(job, {
        title: draft.restaurantName || job.title,
        progressPct: 62,
        statusText: 'جارٍ قص وتجهيز الشعار والغلاف وصور الأطباق...',
      });

      const [croppedLogo, croppedCover] = await Promise.all([
        cropRegionToPublicMediaUrl(
          job.uploadedFiles,
          draft.logoRegion,
          400,
          0.08,
          job.actorSessionMeta,
          createdMediaFiles
        ),
        cropRegionToPublicMediaUrl(
          job.uploadedFiles,
          draft.coverRegion,
          1200,
          0.03,
          job.actorSessionMeta,
          createdMediaFiles
        ),
      ]);
      cleanLogo = croppedLogo;
      if (croppedCover) cleanCovers = [croppedCover];
      if (cleanLogo) {
        updateJob(job, { previewUrl: cleanLogo });
      }
    } else {
      updateJob(job, {
        progressPct: 34,
        statusText: 'جارٍ سحب بيانات وصور المنيو من الرابط...',
      });

      draft = await extractMenuFromUrlWithGemini({
        url: job.url || '',
        restaurantNameHint: job.restaurantNameHint || undefined,
        currencyHint: 'د.ع',
        generateMissingDescriptions: true,
      });

      cleanLogo = draft.extractedLogoUrl || '';
      cleanCovers = Array.isArray(draft.extractedCoverUrls)
        ? draft.extractedCoverUrls.slice(0, 5)
        : [];
      updateJob(job, {
        title: draft.restaurantName || job.title,
        ...(cleanLogo || cleanCovers[0] ? { previewUrl: cleanLogo || cleanCovers[0] } : {}),
        progressPct: 64,
        statusText: 'تم سحب المنيو، جارٍ تجهيز الأصناف والصور...',
      });
    }

    // Build categories and crop dish photos on server (concurrency = 6)
    const rawCategories = draft.categories.map((cat) => ({
      name: cat.name,
      emoji: cat.emoji || '🍽️',
      ...(cat.subtitle ? { subtitle: cat.subtitle } : {}),
      items: cat.items.map((it) => ({
        name: it.name,
        ...(it.description ? { description: it.description } : {}),
        image: it.imageUrl || '',
        ...(it.imageSearchQuery ? { imageSearchQuery: it.imageSearchQuery } : {}),
        ...(it.imageRegion ? { imageRegion: it.imageRegion } : {}),
        price: Math.max(0, Number(it.price) || 0),
        ...(it.beforePrice && Number(it.beforePrice) > (Number(it.price) || 0)
          ? { beforePrice: Number(it.beforePrice) }
          : {}),
        ...(it.calories ? { calories: it.calories } : {}),
        ...(it.sizes?.length ? { sizes: it.sizes } : {}),
        ...(it.extras?.length ? { extras: it.extras } : {}),
        ...(it.choices?.length ? { choices: it.choices } : {}),
      })),
    }));

    if (job.sourceType === 'images') {
      const cropTasks: Array<{ cIdx: number; iIdx: number; region: NormalizedImageRegion }> = [];
      rawCategories.forEach((cat, cIdx) => {
        cat.items.forEach((it, iIdx) => {
          if (!it.image && it.imageRegion) {
            cropTasks.push({ cIdx, iIdx, region: it.imageRegion });
          }
        });
      });

      for (let i = 0; i < cropTasks.length; i += 6) {
        const batch = cropTasks.slice(i, i + 6);
        await Promise.all(
          batch.map(async (task) => {
            const cropped = await cropRegionToPublicMediaUrl(
              job.uploadedFiles,
              task.region,
              420,
              0.02,
              job.actorSessionMeta,
              createdMediaFiles
            );
            if (cropped) {
              rawCategories[task.cIdx].items[task.iIdx].image = cropped;
            }
          })
        );
      }
    }

    // Done with raw uploaded source pages — clean them up right away to save disk
    cleanupJobBinaryFiles(job.id);
    job.uploadedFiles = [];

    // Auto-fill missing item images in safe batches of 30
    if (job.demoOptions.autoFillImages !== false) {
      const missingEntries: Array<{
        key: string;
        name: string;
        searchQuery?: string;
        categoryName?: string;
      }> = [];
      rawCategories.forEach((cat, cIdx) => {
        cat.items.forEach((it, iIdx) => {
          if (!it.image && missingEntries.length < 240) {
            missingEntries.push({
              key: `${cIdx}_${iIdx}`,
              name: it.name,
              searchQuery: it.imageSearchQuery || it.name,
              categoryName: cat.name,
            });
          }
        });
      });

      if (missingEntries.length > 0) {
        const totalChunks = Math.ceil(missingEntries.length / AUTO_FILL_CHUNK_SIZE);
        const imgMap: Record<string, string> = {};
        for (let idx = 0; idx < totalChunks; idx += 1) {
          const chunk = missingEntries.slice(
            idx * AUTO_FILL_CHUNK_SIZE,
            (idx + 1) * AUTO_FILL_CHUNK_SIZE
          );
          const pct = 72 + Math.round(((idx + 0.5) / totalChunks) * 18);
          updateJob(job, {
            progressPct: pct,
            statusText: `جارٍ إكمال صور الأصناف (${Math.min(
              missingEntries.length,
              (idx + 1) * AUTO_FILL_CHUNK_SIZE
            )} من ${missingEntries.length})...`,
          });
          try {
            const filled = await autoFillMissingImagesBatch(chunk);
            Object.assign(imgMap, filled);
          } catch {
            // keep going even if one image-lookup batch fails
          }
        }
        rawCategories.forEach((cat, cIdx) => {
          cat.items.forEach((it, iIdx) => {
            if (!it.image && imgMap[`${cIdx}_${iIdx}`]) {
              it.image = imgMap[`${cIdx}_${iIdx}`];
            }
          });
        });
      }
    }

    updateJob(job, {
      progressPct: 93,
      statusText: 'جارٍ حفظ ونشر المنيو وتفعيل المزايا...',
    });

    const publishCategories = rawCategories.map((cat) => ({
      name: cat.name,
      emoji: cat.emoji,
      ...(cat.subtitle ? { subtitle: cat.subtitle } : {}),
      items: cat.items.map(({ imageRegion: _ir, ...rest }) => rest),
    }));

    const publishRes = await executePublishMenu(
      {
        mode: 'demo_support',
        requireSlug: true,
        slug: job.slug,
        autoFillMissingImages: job.demoOptions.autoFillImages !== false,
        projectName: job.restaurantNameHint || (draft.restaurantName || '').trim() || 'منيو تجريبي',
        ownerName: 'منيو تجريبي - دعم المنصة',
        projectType: draft.projectType || 'restaurant',
        planId: job.planId || 'vip',
        planName: job.planName || 'باقة الاعمال الشاملة',
        durationDays: job.durationDays || 14,
        isPaid: true,
        currency: (draft.currency || '').trim() || 'د.ع',
        tagline: draft.tagline || '',
        aboutText: draft.aboutText || '',
        cuisineTags: draft.cuisineTags || [],
        prepTime: draft.prepTime || '',
        deliveryTime: draft.deliveryTime || '',
        taxNote: draft.taxNote || '',
        logo: cleanLogo || undefined,
        coverImage: cleanCovers[0] || undefined,
        coverImages: cleanCovers,
        social: draft.social,
        themeShape: 'toters',
        color: draft.brandColor || '#059669',
        demoOptions: {
          randomItemDiscount: job.demoOptions.randomItemDiscount !== false,
          dineInDiscount: job.demoOptions.dineInDiscount !== false,
          welcomePopup: job.demoOptions.welcomePopup !== false,
          happyHour: job.demoOptions.happyHour !== false,
          announcementBar: job.demoOptions.announcementBar !== false,
          countdownTimer: job.demoOptions.countdownTimer !== false,
          loyaltyPoints: job.demoOptions.loyaltyAndReviews !== false,
          customerReviews: job.demoOptions.loyaltyAndReviews !== false,
          workingHoursAndZones: job.demoOptions.workingHoursAndZones !== false,
        },
        categories: publishCategories,
      },
      {
        sessionName: job.actorLabel,
      }
    );

    if (publishRes.statusCode >= 400 || publishRes.body.success === false) {
      throw new Error(String(publishRes.body.error || 'تعذر حفظ ونشر المنيو في قاعدة البيانات'));
    }

    updateJob(job, {
      status: 'completed',
      progressPct: 100,
      statusText: 'اكتمل إنشاء المنيو بنسبة 100%',
      result: {
        rid: String(publishRes.body.rid || ''),
        slug: String(publishRes.body.slug || job.slug),
        menuUrl: String(publishRes.body.menuUrl || `/${job.slug}`),
        restaurantName: String(publishRes.body.restaurantName || job.title),
        catsCount: Number(publishRes.body.catsCount || publishCategories.length),
        itemsCount: Number(publishRes.body.itemsCount || 0),
      },
    });
  } catch (err: unknown) {
    cleanupJobBinaryFiles(job.id);
    job.uploadedFiles = [];
    for (const filePath of createdMediaFiles) {
      if (filePath.startsWith(MEDIA_OUTPUT_DIR + path.sep)) {
        try {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {
          // ignore
        }
      }
    }
    const msg = err instanceof Error ? err.message : 'تعذر إكمال إنشاء المنيو';
    updateJob(job, {
      status: 'error',
      progressPct: 100,
      statusText: 'تعذر إكمال إضافة المنيو',
      error: msg,
    });
  }
}

export function registerMenuImportJobRoutes(
  router: Router,
  requireCanCreatePartner: ReturnType<typeof import('./auth.ts').requireAdminOrStaff>,
  executePublishMenu: ExecutePublishMenuFn
) {
  ensureInitializedJobsFromDisk();

  // 1. List active/recent background import jobs
  router.get(
    '/api/admin/menu-importer/jobs',
    requireCanCreatePartner,
    (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      pruneExpiredJobs();
      const jobs = Array.from(jobsMap.values())
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(toPublicJob);
      return res.json({ success: true, jobs });
    }
  );

  // 2. Initialize a new background menu import job (validates slug & DB readiness fast)
  router.post(
    '/api/admin/menu-importer/jobs',
    requireCanCreatePartner,
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        pruneExpiredJobs();
        const body = (req.body || {}) as Record<string, unknown>;
        const sourceType: 'images' | 'url' = body.sourceType === 'url' ? 'url' : 'images';
        const cleanSlug = sanitizeSubdomainValue(String(body.slug || ''));

        if (!cleanSlug || cleanSlug.length < 3) {
          return res.status(400).json({
            success: false,
            error: 'الرابط المختصر للمنيو إجباري ويجب أن يكون 3 أحرف إنجليزية أو أرقام على الأقل.',
          });
        }
        if (SYSTEM_RESERVED_SUBDOMAINS.has(cleanSlug)) {
          return res.status(400).json({
            success: false,
            error: 'هذا الرابط محجوز للنظام، يرجى اختيار رابط آخر.',
          });
        }

        const restaurantsRes = await readPrefixFromStore<Record<string, unknown>>('restaurants/');
        const takenSlugs = collectTakenMenuSlugs(restaurantsRes.items);
        if (takenSlugs.has(cleanSlug)) {
          return res.status(409).json({
            success: false,
            error: 'هذا الرابط مستخدم بالفعل لمطعم آخر، يرجى اختيار رابط مختلف.',
          });
        }

        for (const existing of jobsMap.values()) {
          if (
            (existing.status === 'uploading' || existing.status === 'processing') &&
            existing.slug === cleanSlug
          ) {
            return res.status(409).json({
              success: false,
              error: 'يوجد منيو قيد الإنشاء حالياً بنفس الرابط المختصر، يرجى الانتظار أو اختيار رابط آخر.',
            });
          }
        }

        const dbGuard = await checkMysqlWriteReady();
        if (!dbGuard.ok) {
          return res.status(dbGuard.status).json({ success: false, error: dbGuard.error });
        }

        const targetUrl = typeof body.url === 'string' ? body.url.trim() : '';
        if (sourceType === 'url') {
          if (!targetUrl) {
            return res.status(400).json({ success: false, error: 'يرجى إدخال رابط المنيو المطلوب.' });
          }
          const normalizedCheck = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(targetUrl)
            ? targetUrl
            : `https://${targetUrl}`;
          try {
            const parsed = new URL(normalizedCheck);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
              throw new Error('bad-scheme');
            }
          } catch {
            return res.status(400).json({ success: false, error: 'يرجى إدخال رابط إنترنت صالح.' });
          }
        }

        const totalImages =
          sourceType === 'images' ? Math.max(0, Math.trunc(Number(body.totalImages) || 0)) : 0;
        if (sourceType === 'images' && (totalImages < 1 || totalImages > MAX_UPLOAD_IMAGES)) {
          return res.status(400).json({
            success: false,
            error: `عدد الصور يجب أن يكون بين 1 و ${MAX_UPLOAD_IMAGES} صورة.`,
          });
        }

        const rawOpts =
          body.demoOptions && typeof body.demoOptions === 'object' && !Array.isArray(body.demoOptions)
            ? (body.demoOptions as Record<string, unknown>)
            : {};
        const demoOptions: Record<string, boolean> = {
          randomItemDiscount: rawOpts.randomItemDiscount !== false,
          dineInDiscount: rawOpts.dineInDiscount !== false,
          welcomePopup: rawOpts.welcomePopup !== false,
          happyHour: rawOpts.happyHour !== false,
          announcementBar: rawOpts.announcementBar !== false,
          countdownTimer: rawOpts.countdownTimer !== false,
          loyaltyAndReviews: rawOpts.loyaltyAndReviews !== false,
          workingHoursAndZones: rawOpts.workingHoursAndZones !== false,
          autoFillImages: rawOpts.autoFillImages !== false,
        };

        const nameHint = String(body.restaurantNameHint || '').trim();
        const defaultTitle =
          nameHint ||
          (sourceType === 'url'
            ? targetUrl.replace(/^https?:\/\//i, '').split('/')[0]
            : `منيو جديد (${totalImages} ${totalImages === 1 ? 'صورة' : 'صور'})`);

        const jobId = `mjob_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        const jobDir = getSafeJobDir(jobId);
        if (!jobDir) {
          return res.status(500).json({ success: false, error: 'تعذر تجهيز مجلد المعالجة.' });
        }
        fs.mkdirSync(jobDir, { recursive: true });

        const now = Date.now();
        const job: InternalImportJob = {
          id: jobId,
          title: defaultTitle,
          slug: cleanSlug,
          sourceType,
          status: 'uploading',
          canLeavePage: sourceType === 'url',
          statusText:
            sourceType === 'url'
              ? 'جارٍ بدء سحب المنيو من الرابط...'
              : `جارٍ رفع الصور للخادم (0 من ${totalImages})...`,
          progressPct: sourceType === 'url' ? 12 : 4,
          uploadedCount: 0,
          totalImages,
          createdAt: now,
          updatedAt: now,
          url: targetUrl,
          restaurantNameHint: nameHint,
          demoOptions,
          planId: String(body.planId || 'vip'),
          planName: String(body.planName || 'باقة الاعمال الشاملة'),
          durationDays: Math.max(1, Number(body.durationDays) || 14),
          actorLabel:
            req.authSession?.name || req.authSession?.phone || req.authSession?.email || 'مدير المنصة',
          actorSessionMeta: {
            accountId: String(req.authSession?.accountId || ''),
            staffId: String(req.authSession?.staffId || ''),
            admin: Boolean(req.authSession?.admin),
          },
          uploadedFiles: [],
        };

        jobsMap.set(jobId, job);
        persistJobMetaSync(job);

        return res.status(201).json({ success: true, job: toPublicJob(job) });
      } catch (err: unknown) {
        return res.status(500).json({
          success: false,
          error: err instanceof Error ? err.message : 'تعذر بدء إنشاء المنيو',
        });
      }
    }
  );

  // 3. Append a chunk of images cleanly to an uploading job
  router.post(
    '/api/admin/menu-importer/jobs/:jobId/chunk',
    requireCanCreatePartner,
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const jobId = String(req.params.jobId || '').trim();
        const job = jobsMap.get(jobId);
        const jobDir = getSafeJobDir(jobId);
        if (!job || !jobDir) {
          return res.status(404).json({ success: false, error: 'لم يتم العثور على مهمة الإنشاء.' });
        }
        if (job.status !== 'uploading') {
          return res.status(400).json({ success: false, error: 'هذه المهمة ليست في مرحلة رفع الصور.' });
        }

        const rawImages = Array.isArray((req.body as { images?: unknown })?.images)
          ? ((req.body as { images: unknown[] }).images)
          : [];
        if (rawImages.length === 0) {
          return res.status(400).json({ success: false, error: 'لم يتم إرفاق صور في هذه الدفعة.' });
        }

        fs.mkdirSync(jobDir, { recursive: true });
        for (const item of rawImages) {
          if (!item || typeof item !== 'object') continue;
          if (job.uploadedFiles.length >= MAX_UPLOAD_IMAGES) break;
          const imgObj = item as Record<string, unknown>;
          const rawData = String(imgObj.dataBase64 || '').trim();
          const m = /^data:([a-zA-Z0-9/+.-]+);base64,(.+)$/s.exec(rawData);
          const rawMime = String(m ? m[1] : imgObj.mimeType || 'image/jpeg').toLowerCase();
          const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
          if (!/^image\/(jpeg|png|webp|gif)$/.test(mimeType)) continue;
          const base64 = (m ? m[2] : rawData).replace(/\s+/g, '');
          if (!base64) continue;

          const buf = Buffer.from(base64, 'base64');
          if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) continue;

          const idx = job.uploadedFiles.length;
          const filePath = path.resolve(jobDir, `img_${idx}.bin`);
          if (!filePath.startsWith(jobDir + path.sep)) continue;
          await fs.promises.writeFile(filePath, buf);

          if (idx === 0 && !job.previewUrl) {
            job.previewUrl = await createThumbDataUrl(buf);
          }

          job.uploadedFiles.push({
            index: idx,
            filePath,
            mimeType,
            name: String(imgObj.name || `menu_${idx + 1}.jpg`),
          });
        }

        const total = Math.max(job.totalImages || job.uploadedFiles.length, job.uploadedFiles.length);
        const pct = Math.min(17, 4 + Math.round((job.uploadedFiles.length / Math.max(1, total)) * 13));
        updateJob(job, {
          uploadedCount: job.uploadedFiles.length,
          progressPct: pct,
          statusText: `جارٍ رفع الصور للخادم (${job.uploadedFiles.length} من ${total}) — يرجى الانتظار لحين اكتمال الرفع...`,
        });

        return res.json({ success: true, job: toPublicJob(job) });
      } catch (err: unknown) {
        return res.status(500).json({
          success: false,
          error: err instanceof Error ? err.message : 'تعذر رفع دفعة الصور',
        });
      }
    }
  );

  // 4. Start asynchronous background processing and respond immediately
  router.post(
    '/api/admin/menu-importer/jobs/:jobId/start',
    requireCanCreatePartner,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const jobId = String(req.params.jobId || '').trim();
      const job = jobsMap.get(jobId);
      if (!job) {
        return res.status(404).json({ success: false, error: 'لم يتم العثور على مهمة الإنشاء.' });
      }

      if (job.status === 'processing' || job.status === 'completed') {
        return res.json({ success: true, job: toPublicJob(job) });
      }

      if (job.sourceType === 'images' && job.uploadedFiles.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'لم تصل أي صور للخادم. يرجى المحاولة مرة أخرى.',
        });
      }

      updateJob(job, {
        status: 'processing',
        canLeavePage: true,
        progressPct: Math.max(job.progressPct, 18),
        statusText:
          job.sourceType === 'images'
            ? 'تم رفع الصور بنجاح — يمكنك المغادرة أو تحديث الصفحة الآن، وسيستمر إنشاء المنيو في الخلفية...'
            : 'جارٍ سحب وتحليل المنيو في الخلفية — يمكنك المغادرة أو تحديث الصفحة الآن...',
      });

      // Fire & forget in server background
      void runImportJobWorker(job, executePublishMenu);

      return res.status(202).json({ success: true, job: toPublicJob(job) });
    }
  );

  // 5. Dismiss/clear a completed or errored job (or cancel an uploading job)
  router.delete(
    '/api/admin/menu-importer/jobs/:jobId',
    requireCanCreatePartner,
    (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const jobId = String(req.params.jobId || '').trim();
      const job = jobsMap.get(jobId);
      if (!job) {
        return res.json({ success: true, deleted: false });
      }
      if (job.status === 'processing') {
        return res.json({ success: true, deleted: false });
      }
      cleanupJobBinaryFiles(jobId);
      jobsMap.delete(jobId);
      deleteJobDirectory(jobId);
      return res.json({ success: true, deleted: true });
    }
  );
}
