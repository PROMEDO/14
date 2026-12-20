/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { StaffPermissions } from '../types';
import { getAuthHeaders } from './storage';

export interface ManagedStaffMember {
  id: string;
  name: string;
  email: string;
  phone?: string;
  roleTitle: string;
  active: boolean;
  permissions: StaffPermissions;
  createdAt?: string;
  updatedAt?: string;
  hasPassword?: boolean;
}

export interface StaffMutationPayload {
  name: string;
  email: string;
  phone?: string;
  roleTitle: string;
  password?: string;
  active: boolean;
  permissions: StaffPermissions;
}

export interface ManagedAccountRecord {
  id: string;
  source: 'account' | 'restaurant' | 'telegram_only';
  name: string;
  phone: string;
  identifier: string;
  email: string;
  /** The project's own phone (restaurant record), used for WhatsApp. */
  projectPhone?: string;
  role: 'admin' | 'partner' | 'demo' | 'telegram_only';
  roleLabel: string;
  status: 'active' | 'suspended' | 'telegram_verified';
  statusLabel: string;
  active: boolean;
  registrationDate: string;
  rid?: string;
  done?: number;
  slug?: string;
  subdomain?: string;
  social?: Record<string, string>;
  restaurantName?: string;
  projectName?: string;
  projectType?: string;
  projectTypeLabel?: string;
  planId?: string;
  planName?: string;
  isPaid?: boolean;
  verifiedPartner?: boolean;
  expiresAt?: string;
  restaurantActive?: boolean;
  telegramLinked: boolean;
  telegramUsername?: string;
  telegramChatId?: string;
  telegramLinkedAt?: string;
  lastSentAt?: string;
  hasPassword: boolean;
  isProtected: boolean;
  isCurrentUser?: boolean;
  authMethod?: string;
  itemsCount?: number;
  catsCount?: number;
  ordersCount?: number;
  hasOwnedMenu?: boolean;
  isSelfRegisteredMenuOwner?: boolean;
  permissionsSummary: string;
}

export interface AccountsStats {
  total: number;
  active: number;
  suspended: number;
  telegramVerified: number;
  admins: number;
  partners: number;
  paid?: number;
}

export interface AccountUpdatePayload {
  name?: string;
  phone?: string;
  email?: string;
  role?: 'admin' | 'partner';
  active?: boolean;
  newPassword?: string;
  projectName?: string;
  projectType?: string;
  planId?: string;
  planName?: string;
  isPaid?: boolean;
  durationDays?: number;
  expiresAt?: string;
  extendFromCurrent?: boolean;
  slug?: string;
  subdomain?: string;
  social?: Record<string, string>;
  verifiedPartner?: boolean;
}

export interface CreatePartnerPayload {
  projectName?: string;
  ownerName?: string;
  phone: string;
  email?: string;
  role?: 'partner' | 'admin';
  projectType?: string;
  planId?: string;
  planName?: string;
  durationDays?: number;
  isPaid?: boolean;
  password?: string;
  slug?: string;
  currency?: string;
  address?: string;
  whatsapp?: string;
  verifiedPartner?: boolean;
  active?: boolean;
}

export interface MyAccountProfile {
  kind: 'owner' | 'staff';
  id: string;
  name: string;
  email: string;
  phone: string;
  roleTitle: string;
  createdAt: string;
  active: boolean;
  isProtected: boolean;
  permissions: StaffPermissions;
}

export interface UpdateMyAccountPayload {
  staffId?: string;
  accountId?: string;
  name: string;
  email: string;
  phone: string;
  roleTitle: string;
  newPassword?: string;
}

async function parseApiJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & {
    success?: boolean;
    error?: string;
  };
  if (!res.ok || data.success === false) {
    if (!data.error) {
      if (res.status === 504 || res.status === 502) {
        throw new Error('انتهت مهلة انتظار البوابة مؤقتاً — تأكد من حالة المعالجة في القائمة أو أعد المحاولة.');
      }
      if (res.status === 413) {
        throw new Error('حجم البيانات المرسلة كبير جداً دفعة واحدة.');
      }
    }
    throw new Error(data.error || `فشل الطلب برمز (${res.status})`);
  }
  return data;
}

export async function fetchStaffApi(): Promise<{
  staff: ManagedStaffMember[];
  source: 'database' | 'memory';
  error?: string;
}> {
  const res = await fetch('/api/staff', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function createStaffApi(payload: StaffMutationPayload): Promise<{
  staff: ManagedStaffMember;
  persisted: boolean;
  source: 'database' | 'memory';
}> {
  const res = await fetch('/api/staff', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function updateStaffApi(
  id: string,
  payload: StaffMutationPayload
): Promise<{
  staff: ManagedStaffMember;
  persisted: boolean;
  source: 'database' | 'memory';
}> {
  const res = await fetch(`/api/staff/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function deleteStaffApi(id: string): Promise<{
  deletedId: string;
  physicalDelete: boolean;
  deleted: boolean;
  source: 'database' | 'memory';
}> {
  const res = await fetch(`/api/staff/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function fetchAccountsApi(): Promise<{
  accounts: ManagedAccountRecord[];
  stats: AccountsStats;
  source: 'database' | 'memory';
  error?: string;
}> {
  const res = await fetch('/api/accounts', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function createPartnerApi(payload: CreatePartnerPayload): Promise<{
  account: ManagedAccountRecord;
  restaurant?: {
    id: string;
    slug: string;
    subdomain?: string;
    n: string;
  } | null;
  persisted: boolean;
  source: 'database' | 'memory';
}> {
  const res = await fetch('/api/partners', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function updateAccountApi(
  id: string,
  payload: AccountUpdatePayload
): Promise<{
  account: ManagedAccountRecord;
  persisted: boolean;
  source: 'database' | 'memory';
}> {
  const res = await fetch(`/api/accounts/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function deleteAccountApi(
  id: string,
  _deleteTelegram = false
): Promise<{
  deletedId: string;
  physicalDelete: boolean;
  deleted: boolean;
  deletedTelegram: boolean;
}> {
  const res = await fetch(`/api/accounts/${encodeURIComponent(id)}?deleteTelegram=false`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function cleanupUnusedImagesApi(): Promise<{
  removedOrphanRecords: number;
  strippedUnreferencedImages: number;
  reclaimedBytes: number;
}> {
  const res = await fetch('/api/maintenance/cleanup-images', {
    method: 'POST',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function fetchMyAccountApi(params: {
  staffId?: string;
  email?: string;
  phone?: string;
}): Promise<{
  profile: MyAccountProfile;
  source: 'database' | 'memory';
}> {
  const qs = new URLSearchParams();
  if (params.staffId) qs.set('staffId', params.staffId);
  if (params.email) qs.set('email', params.email);
  if (params.phone) qs.set('phone', params.phone);
  const res = await fetch(`/api/my-account?${qs.toString()}`, {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function updateMyAccountApi(payload: UpdateMyAccountPayload): Promise<{
  profile: MyAccountProfile;
  sessionPatch: {
    name: string;
    email: string;
    phone: string;
    roleTitle: string;
  };
  persisted: boolean;
  source: 'database' | 'memory';
}> {
  const res = await fetch('/api/my-account', {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

// ============================================================================
// INTERNAL TELEGRAM BOT SETTINGS API (/api/admin/telegram/*)
// ============================================================================

export interface TelegramAdminConfig {
  enabled: boolean;
  botUsername: string;
  hasBotTokenOverride: boolean;
  hasEnvToken: boolean;
  hasEffectiveToken: boolean;
  tokenSource?: 'override' | 'env' | 'none';
  botTokenValid?: boolean;
  botTokenError?: string | null;
  maskedToken: string;
  proxyUrl?: string;
  welcomeSharePhoneText: string;
  verifiedSuccessText: string;
  orderHeaderText: string;
  orderFooterText: string;
  updatedAt: string | null;
  runtime: {
    configured: boolean;
    enabled: boolean;
    botUsername: string;
    boundUsersCount: number;
    linkedStoresCount?: number;
    pollingActive: boolean;
    botTokenValid?: boolean;
    botTokenError?: string | null;
    tokenSource?: 'override' | 'env' | 'none';
    provider: 'telegram';
    lastPollError: string | null;
    lastPollSuccessAt: string | null;
  };
}

export interface UpdateTelegramSettingsPayload {
  enabled?: boolean;
  botUsername?: string;
  botTokenOverride?: string;
  clearTokenOverride?: boolean;
  proxyUrl?: string;
  welcomeSharePhoneText?: string;
  verifiedSuccessText?: string;
  orderHeaderText?: string;
  orderFooterText?: string;
}

export async function fetchTelegramSettingsApi(): Promise<{
  success: boolean;
  config: TelegramAdminConfig;
}> {
  const res = await fetch('/api/admin/telegram/settings', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function updateTelegramSettingsApi(
  payload: UpdateTelegramSettingsPayload
): Promise<{
  success: boolean;
  config: TelegramAdminConfig;
}> {
  const res = await fetch('/api/admin/telegram/settings', {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function testTelegramBotApi(botToken?: string): Promise<{
  ok: boolean;
  bot?: { id: number; username?: string; first_name?: string };
  webhookUrl?: string;
  error?: string;
}> {
  const res = await fetch('/api/admin/telegram/test-connection', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(botToken ? { botToken } : {}),
  });
  return res.json();
}

export async function sendTelegramTestMessageApi(
  target: string,
  message?: string
): Promise<{
  ok: boolean;
  chatId?: string;
  message: string;
}> {
  const res = await fetch('/api/admin/telegram/send-test', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ target, message }),
  });
  return res.json();
}

// ============================================================================
// PARTNER DASHBOARD TELEGRAM ORDER NOTIFICATIONS API (/api/dashboard/telegram/*)
// ============================================================================

export interface DashboardTelegramStatus {
  ok: boolean;
  linked: boolean;
  enabled: boolean;
  orderChannel?: 'both' | 'telegram' | 'whatsapp' | 'app';
  whatsappConfigured?: boolean;
  telegramSendReady?: boolean;
  pollingActive?: boolean;
  pollingHealthy?: boolean;
  lastPollError?: string | null;
  lastSendError?: string | null;
  lastPollSuccessAt?: number | null;
  botEnabled: boolean;
  botConfigured: boolean;
  botTokenValid?: boolean;
  botTokenError?: string | null;
  botUsername: string;
  configuredBotUsername?: string;
  verifiedBotUsername?: string | null;
  telegramPhone: string;
  telegramUsername: string;
  proxyUrl?: string;
}

// ---- Custom subdomain (business plan) ----

export type CustomSubdomainStatus = 'provisioning' | 'active' | 'failed' | 'pending_setup' | '';

export interface CustomSubdomainState {
  ok: boolean;
  allowed?: boolean;
  baseDomain?: string;
  subdomain: string;
  status: CustomSubdomainStatus;
  fullUrl: string;
  previousSubdomains: string[];
  slug: string;
  pathUrl: string;
  error?: string;
  hostingerConfigured?: boolean;
}

export interface SubdomainAvailability {
  ok: boolean;
  available: boolean;
  reserved?: boolean;
  message?: string;
  fullUrl?: string;
}

export async function checkCustomSubdomainApi(
  subdomain: string,
  rid: string,
  signal?: AbortSignal
): Promise<SubdomainAvailability> {
  const qs = new URLSearchParams({ subdomain, rid, mode: 'subdomain' });
  const res = await fetch(`/api/subdomains/check?${qs.toString()}`, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    signal,
  });
  return (await res.json().catch(() => ({ ok: false, available: false }))) as SubdomainAvailability;
}

export async function fetchDashboardSubdomainApi(rid: string): Promise<CustomSubdomainState> {
  const res = await fetch(`/api/dashboard/subdomain?rid=${encodeURIComponent(rid)}`, {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function saveDashboardSubdomainApi(rid: string, subdomain: string): Promise<CustomSubdomainState> {
  const res = await fetch('/api/dashboard/subdomain', {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ rid, subdomain }),
  });
  return parseApiJson(res);
}

export async function recheckDashboardSubdomainApi(rid: string): Promise<CustomSubdomainState> {
  const res = await fetch('/api/dashboard/subdomain/recheck', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ rid }),
  });
  return parseApiJson(res);
}

export async function fetchAdminSubdomainApi(rid: string): Promise<CustomSubdomainState> {
  const res = await fetch(`/api/admin/subdomains/${encodeURIComponent(rid)}`, {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function saveAdminSubdomainApi(rid: string, subdomain: string): Promise<CustomSubdomainState> {
  const res = await fetch(`/api/admin/subdomains/${encodeURIComponent(rid)}`, {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ subdomain }),
  });
  return parseApiJson(res);
}

export async function retryAdminSubdomainApi(rid: string): Promise<CustomSubdomainState> {
  const res = await fetch(`/api/admin/subdomains/${encodeURIComponent(rid)}/retry`, {
    method: 'POST',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function removeAdminSubdomainApi(rid: string): Promise<CustomSubdomainState> {
  const res = await fetch(`/api/admin/subdomains/${encodeURIComponent(rid)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function fetchDashboardTelegramStatusApi(rid: string): Promise<DashboardTelegramStatus> {
  const res = await fetch(`/api/dashboard/telegram/status?rid=${encodeURIComponent(rid)}`, {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function linkDashboardTelegramApi(
  rid: string,
  phone: string
): Promise<{
  ok: boolean;
  linked: boolean;
  botUrl: string;
  botUsername: string;
  telegramPhone: string;
  telegramUsername?: string;
  message: string;
}> {
  const res = await fetch('/api/dashboard/telegram/link', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ rid, phone }),
  });
  return res.json();
}

export async function toggleDashboardTelegramApi(
  rid: string,
  enabled: boolean
): Promise<{ ok: boolean; enabled: boolean }> {
  const res = await fetch('/api/dashboard/telegram/toggle', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ rid, enabled }),
  });
  return parseApiJson(res);
}

export async function unlinkDashboardTelegramApi(rid: string): Promise<{ ok: boolean }> {
  const res = await fetch('/api/dashboard/telegram/unlink', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ rid }),
  });
  return parseApiJson(res);
}

export async function testDashboardTelegramApi(rid: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/dashboard/telegram/test', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ rid }),
  });
  return res.json();
}

export async function verifyDashboardTelegramApi(rid: string): Promise<{
  ok: boolean;
  diagnosticMessage: string;
  status?: DashboardTelegramStatus;
}> {
  const res = await fetch('/api/dashboard/telegram/verify', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ rid }),
  });
  return parseApiJson(res);
}

export interface VisitorStatsResponse {
  ok: boolean;
  last24h: number;
  total: number;
  siteLast24h?: number;
  menuLast24h?: number;
  updatedAt?: number;
}

export async function fetchAdminVisitorStatsApi(): Promise<VisitorStatsResponse> {
  const res = await fetch('/api/admin/visitor-stats', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

// ============================================================================
// AI MENU IMPORTER & DEMO REGISTRY API (/api/admin/menu-importer/*)
// ============================================================================

export interface MenuImageRegion {
  imageIndex: number;
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface MenuImporterSize {
  name: string;
  price: number;
  calories?: string;
}

export interface MenuImporterExtra {
  name: string;
  price: number;
}

export interface MenuImporterItem {
  name: string;
  description?: string;
  price: number;
  beforePrice?: number;
  calories?: string;
  image?: string;
  imageUrl?: string;
  imageSearchQuery?: string;
  imageRegion?: MenuImageRegion;
  sizes?: MenuImporterSize[];
  extras?: MenuImporterExtra[];
  choices?: string[];
}

export interface MenuImporterCategory {
  name: string;
  emoji?: string;
  subtitle?: string;
  items: MenuImporterItem[];
}

export interface ExtractedMenuDraft {
  restaurantName: string;
  tagline: string;
  aboutText: string;
  currency: string;
  projectType: string;
  brandColor: string;
  cuisineTags: string[];
  phoneDetected: string;
  prepTime: string;
  deliveryTime: string;
  taxNote: string;
  social?: {
    instagram?: string;
    facebook?: string;
    tiktok?: string;
    whatsapp?: string;
  };
  extractedLogoUrl?: string;
  extractedCoverUrls?: string[];
  logoRegion?: MenuImageRegion;
  coverRegion?: MenuImageRegion;
  categories: MenuImporterCategory[];
}

export interface ExtractMenuImagePayload {
  dataBase64: string;
  mimeType: string;
  name?: string;
}

export interface DemoMenuOptionsPayload {
  randomItemDiscount?: boolean;
  dineInDiscount?: boolean;
  welcomePopup?: boolean;
  happyHour?: boolean;
  announcementBar?: boolean;
  countdownTimer?: boolean;
  loyaltyPoints?: boolean;
  customerReviews?: boolean;
  workingHoursAndZones?: boolean;
}

export interface PublishImportedMenuPayload {
  mode: 'demo_support' | 'create_new' | 'existing';
  requireSlug?: boolean;
  targetRid?: string;
  replaceExisting?: boolean;
  updateRestaurantMeta?: boolean;
  autoFillMissingImages?: boolean;
  projectName?: string;
  ownerName?: string;
  phone?: string;
  password?: string;
  projectType?: string;
  planId?: string;
  planName?: string;
  durationDays?: number;
  isPaid?: boolean;
  slug?: string;
  currency?: string;
  tagline?: string;
  aboutText?: string;
  cuisineTags?: string[];
  prepTime?: string;
  deliveryTime?: string;
  taxNote?: string;
  logo?: string;
  coverImage?: string;
  coverImages?: string[];
  social?: Record<string, string>;
  viewOnlyMode?: boolean;
  themeShape?: string;
  color?: string;
  demoOptions?: DemoMenuOptionsPayload;
  categories: MenuImporterCategory[];
}

export interface PublishImportedMenuResult {
  success: boolean;
  mode: 'demo_support' | 'create_new' | 'existing';
  rid: string;
  slug: string;
  menuUrl: string;
  restaurantName: string;
  catsCount: number;
  itemsCount: number;
  persisted?: boolean;
}

export interface DemoMenuRecord {
  id: string;
  name: string;
  slug: string;
  menuUrl: string;
  logo: string;
  coverImage: string;
  phone: string;
  projectType: string;
  themeShape: string;
  color: string;
  currency: string;
  tagline: string;
  viewOnlyMode: boolean;
  active: boolean;
  createdAt: string;
  demoCreatedAt: number;
  expiresAt: string;
  isExpired: boolean;
  catsCount: number;
  itemsCount: number;
  viewsCount: number;
  ordersCount: number;
  demoCreatedBy: string;
}

export async function fetchDemoMenusApi(): Promise<{
  success: boolean;
  platformSupportPhone: string;
  demos: DemoMenuRecord[];
}> {
  const res = await fetch('/api/admin/menu-importer/demos', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function deleteDemoMenuApi(rid: string): Promise<{
  success: boolean;
  deletedId: string;
  deletedRecords: number;
}> {
  const res = await fetch(`/api/admin/menu-importer/demos/${encodeURIComponent(rid)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function cleanupExpiredDemoMenusApi(): Promise<{
  success: boolean;
  deletedDemos: number;
  deletedRecords: number;
}> {
  const res = await fetch('/api/admin/menu-importer/demos/cleanup-expired', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({}),
  });
  return parseApiJson(res);
}

export interface TargetAccountMenuSummary {
  rid: string;
  name: string;
  slug: string;
  isPrimary?: boolean;
}

export interface TargetAccountOption {
  id: string;
  source: 'account' | 'restaurant' | 'telegram_only';
  name: string;
  phone: string;
  email?: string;
  rid: string;
  restaurantName: string;
  planId: string;
  planName: string;
  expiresAt: string;
  menusCount: number;
  menus: TargetAccountMenuSummary[];
  active: boolean;
}

export async function fetchImporterTargetAccountsApi(): Promise<{
  success: boolean;
  accounts: TargetAccountOption[];
}> {
  const res = await fetch('/api/admin/menu-importer/target-accounts', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function promoteDemoMenuApi(
  rid: string,
  payload: {
    adoptionType?: 'create_new' | 'attach_existing';
    phone?: string;
    ownerName?: string;
    password?: string;
    slug?: string;
    targetAccountId?: string;
    attachStrategy?: 'add_menu' | 'replace_existing_menu';
    planId?: string;
    durationDays?: number;
  }
): Promise<{
  success: boolean;
  rid: string;
  slug: string;
  menuUrl?: string;
  adoptionType?: string;
  attachStrategy?: string;
  accountName?: string;
}> {
  const res = await fetch(`/api/admin/menu-importer/demos/${encodeURIComponent(rid)}/promote`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export interface DemoMenuDetailsRestaurant {
  id: string;
  name: string;
  slug: string;
  menuUrl: string;
  phone: string;
  projectType: string;
  themeShape: string;
  color: string;
  currency: string;
  tagline: string;
  aboutText: string;
  cuisineTags: string[];
  prepTime: string;
  deliveryTime: string;
  taxNote: string;
  logo: string;
  coverImage: string;
  viewOnlyMode: boolean;
  expiresAt: string;
  createdAt: string;
  isDemoMenu: boolean;
}

export async function updateDemoMenuSlugApi(
  rid: string,
  slug: string
): Promise<{
  success: boolean;
  rid: string;
  slug: string;
  menuUrl: string;
}> {
  const res = await fetch(`/api/admin/menu-importer/demos/${encodeURIComponent(rid)}/slug`, {
    method: 'PATCH',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ slug }),
  });
  return parseApiJson(res);
}

// ============================================================================
// BACKGROUND MENU IMPORT JOBS API (/api/admin/menu-importer/jobs*)
// ============================================================================

export type BackgroundImportJobStatus = 'uploading' | 'processing' | 'completed' | 'error';

export interface BackgroundImportJob {
  id: string;
  title: string;
  slug: string;
  sourceType: 'images' | 'url';
  status: BackgroundImportJobStatus;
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

export async function fetchMenuImportJobsApi(): Promise<{
  success: boolean;
  jobs: BackgroundImportJob[];
}> {
  const res = await fetch('/api/admin/menu-importer/jobs', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function createMenuImportJobApi(payload: {
  sourceType: 'images' | 'url';
  slug: string;
  url?: string;
  restaurantNameHint?: string;
  totalImages?: number;
  planId?: string;
  planName?: string;
  durationDays?: number;
  demoOptions?: Record<string, boolean>;
}): Promise<{
  success: boolean;
  job: BackgroundImportJob;
}> {
  const res = await fetch('/api/admin/menu-importer/jobs', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function uploadMenuImportJobChunkApi(
  jobId: string,
  images: Array<{ dataBase64: string; mimeType: string; name?: string }>
): Promise<{
  success: boolean;
  job: BackgroundImportJob;
}> {
  const res = await fetch(`/api/admin/menu-importer/jobs/${encodeURIComponent(jobId)}/chunk`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ images }),
  });
  return parseApiJson(res);
}

export async function startMenuImportJobApi(jobId: string): Promise<{
  success: boolean;
  job: BackgroundImportJob;
}> {
  const res = await fetch(`/api/admin/menu-importer/jobs/${encodeURIComponent(jobId)}/start`, {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({}),
  });
  return parseApiJson(res);
}

export async function dismissMenuImportJobApi(jobId: string): Promise<{
  success: boolean;
  deleted: boolean;
}> {
  const res = await fetch(`/api/admin/menu-importer/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

// ============================================================================
// PLATFORM OWNER DATABASE MONITORING & TABLE EDITOR API (/api/admin/database/*)
// ============================================================================

export type AdminDbTableName =
  | 'restaurants'
  | 'accounts'
  | 'menu_categories'
  | 'menu_items'
  | 'orders'
  | 'change_logs'
  | 'telegram_links'
  | 'app_kv';

export interface AdminDbTableStat {
  tableName: AdminDbTableName;
  labelAr: string;
  rowCount: number;
  dataBytes: number;
  indexBytes: number;
  totalBytes: number;
  indexCount: number;
}

export interface AdminDbOverviewResponse {
  success: boolean;
  configured: boolean;
  connected: boolean;
  driver: 'database' | 'memory';
  host: string;
  database: string;
  user: string;
  strategy: string;
  detectedClientIps: string[];
  hostingerFixHint?: string;
  pool: {
    connectionLimit: number;
    totalConnections: number;
    freeConnections: number;
    activeConnections: number;
    queuedRequests: number;
  };
  metrics: {
    totalQueries: number;
    failedQueries: number;
    slowQueries: number;
    queriesLastMinute: number;
    avgQueryMs: number;
    pressureLevel: 'low' | 'moderate' | 'high';
  };
  tables: AdminDbTableStat[];
  recentErrors: Array<{ at: number; context: string; message: string }>;
  /** Idle connections the MySQL server closed since the app started (harmless, not errors). */
  idleDrops?: { count: number; lastAt: number };
  lastMysqlError?: string;
}

export interface AdminDbTableRowItem {
  id: string;
  summary: Record<string, unknown>;
  raw: Record<string, unknown>;
}

export interface AdminDbTableRowsResponse {
  success: boolean;
  table: AdminDbTableName;
  source: 'database' | 'memory';
  page: number;
  limit: number;
  total: number;
  rows: AdminDbTableRowItem[];
}

export async function fetchAdminDatabaseOverviewApi(): Promise<AdminDbOverviewResponse> {
  const res = await fetch('/api/admin/database/overview', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export interface DbLiveSample {
  t: number;
  reqPerMin: number;
  errors5xx: number;
  qPerMin: number;
  avgQueryMs: number;
  failed: number;
  slow: number;
  pingMs: number | null;
  poolActive: number;
  poolFree: number;
  poolQueued: number;
  poolLimit: number;
  heapMb: number;
  rssMb: number;
  loopLagMs: number;
}
export interface DbLiveResponse {
  success: boolean;
  sampleMs: number;
  uptimeSec: number;
  pid: number;
  node: string;
  samples: DbLiveSample[];
}

/** Last 10 minutes of live samples (one every 5 s), kept in server memory. */
export async function fetchAdminDatabaseLiveApi(): Promise<DbLiveResponse> {
  const res = await fetch('/api/admin/database/live', {
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function reconnectAdminDatabaseApi(): Promise<{
  success: boolean;
  checkResult: Record<string, unknown>;
  bootstrapResult?: {
    owner: { promotedCount: number; matchedIds: string[] };
    demoUpdated: boolean;
    hmoSeededCount: number;
  } | null;
  overview: AdminDbOverviewResponse;
}> {
  const res = await fetch('/api/admin/database/reconnect', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({}),
  });
  return parseApiJson(res);
}

export async function fetchAdminDatabaseTableRowsApi(
  table: AdminDbTableName,
  params?: { page?: number; limit?: number; search?: string }
): Promise<AdminDbTableRowsResponse> {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.search) qs.set('search', params.search);
  const queryStr = qs.toString();
  const res = await fetch(`/api/admin/database/tables/${encodeURIComponent(table)}/rows${queryStr ? `?${queryStr}` : ''}`, {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function updateAdminDatabaseTableRowApi(
  table: AdminDbTableName,
  id: string,
  payload: Record<string, unknown>
): Promise<{ success: boolean; source: 'database' | 'memory'; row?: Record<string, unknown> }> {
  const res = await fetch(`/api/admin/database/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function deleteAdminDatabaseTableRowApi(
  table: AdminDbTableName,
  id: string
): Promise<{ success: boolean; deleted: boolean; source: 'database' | 'memory' }> {
  const res = await fetch(`/api/admin/database/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAuthHeaders({
      'Content-Type': 'application/json',
      'x-confirm-delete': 'true',
    }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ confirm: true }),
  });
  return parseApiJson(res);
}

export interface DbCleanupGroup {
  id: string;
  label: string;
  count: number;
}
export interface DbCleanupResponse {
  success: boolean;
  error?: string;
  groups: DbCleanupGroup[];
  total: number;
  removed?: number;
  failed?: number;
}

/** What «تنظيف قاعدة البيانات» would remove (nothing is deleted). */
export async function previewDbCleanupApi(): Promise<DbCleanupResponse> {
  const res = await fetch('/api/admin/database/cleanup', {
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

/** Runs the cleanup: only expired / orphaned leftovers are removed. */
export async function runDbCleanupApi(): Promise<DbCleanupResponse> {
  const res = await fetch('/api/admin/database/cleanup', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json', 'x-confirm-delete': 'true' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ confirm: true }),
  });
  return parseApiJson(res);
}

/** Deletes the whole change log at once (platform owner only). */
export async function clearAdminChangeLogsApi(): Promise<{ success: boolean; removed: number }> {
  const res = await fetch('/api/admin/database/change-logs/clear', {
    method: 'POST',
    headers: getAuthHeaders({
      'Content-Type': 'application/json',
      'x-confirm-delete': 'true',
    }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ confirm: true }),
  });
  return parseApiJson(res);
}

export interface UnusedSiteImageItem {
  id: string;
  source: 'uploads' | 'aistudio' | 'db_media';
  fileName: string;
  relPath: string;
  url: string;
  sizeBytes: number;
  modifiedAt: number;
  folderLabel: string;
}

export interface UnusedSiteImagesResponse {
  success: boolean;
  scannedFilesCount: number;
  totalUnused: number;
  totalBytes: number;
  images: UnusedSiteImageItem[];
}

export async function fetchUnusedSiteImagesApi(): Promise<UnusedSiteImagesResponse> {
  const res = await fetch('/api/admin/database/unused-images', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function deleteUnusedSiteImageApi(id: string): Promise<{
  success: boolean;
  deletedId: string;
  deletedCount: number;
  reclaimedBytes: number;
}> {
  const res = await fetch('/api/admin/database/unused-images/delete', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ id }),
  });
  return parseApiJson(res);
}

export async function deleteAllUnusedSiteImagesApi(ids?: string[]): Promise<{
  success: boolean;
  deletedCount: number;
  reclaimedBytes: number;
}> {
  const res = await fetch('/api/admin/database/unused-images/delete-all', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({
      confirm: true,
      ...(Array.isArray(ids) && ids.length > 0 ? { ids } : {}),
    }),
  });
  return parseApiJson(res);
}

// ============================================================================
// ADMIN NOTICES (Telegram to the platform admin: new signups, ended subscriptions)
// ============================================================================

export interface AdminNoticesConfig {
  enabled: boolean;
  target: string;
  onSignup: boolean;
  onExpired: boolean;
}

export async function fetchAdminNoticesConfigApi(): Promise<{ ok: boolean; config?: AdminNoticesConfig; error?: string }> {
  const res = await fetch('/api/admin/notices-config', {
    method: 'GET',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return res.json();
}

export async function saveAdminNoticesConfigApi(
  config: AdminNoticesConfig
): Promise<{ ok: boolean; config?: AdminNoticesConfig; error?: string }> {
  const res = await fetch('/api/admin/notices-config', {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(config),
  });
  return res.json();
}

export async function testAdminNoticeApi(target: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/admin/notices-test', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ target }),
  });
  return res.json();
}

// ---------------------------------------------------------------------------
// «النسخ الاحتياطي»
// ---------------------------------------------------------------------------
export type BackupKind = 'auto' | 'manual' | 'pre-restore' | 'upload';
export interface BackupConfig {
  enabled: boolean;
  hour: number;
  keep: number;
  sendTelegram: boolean;
  target: string;
  linkedChatId?: string;
  linkedName?: string;
  linkedAt?: number;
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
export interface BackupStatusResponse {
  config: BackupConfig;
  state: {
    lastDay?: string;
    lastAt?: number;
    lastOk?: boolean;
    lastError?: string;
    lastFile?: string;
    lastSize?: number;
    lastTelegram?: 'sent' | 'skipped' | 'failed' | 'too_big' | 'no_target';
    lastTelegramError?: string;
  };
  files: BackupFileInfo[];
  durable: boolean;
  target: { source: 'linked' | 'backup' | 'notices' | 'owner' | 'none'; masked: string };
}
export interface BackupRestaurantEntry {
  rid: string;
  name: string;
  slug: string;
  branches: number;
  items: number;
  existsNow: boolean;
}

export async function fetchBackupsApi(): Promise<BackupStatusResponse> {
  const res = await fetch('/api/admin/backups', { headers: getAuthHeaders(), credentials: 'include', cache: 'no-store' });
  return parseApiJson(res);
}

export async function runBackupApi(send: boolean): Promise<{
  file: BackupFileInfo & { summary: BackupSummary };
  telegram?: BackupStatusResponse['state']['lastTelegram'];
  telegramError?: string;
}> {
  const res = await fetch('/api/admin/backups/run', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify({ send }),
  });
  return parseApiJson(res);
}

export async function saveBackupConfigApi(
  config: BackupConfig & { unlinkTelegram?: boolean }
): Promise<{ config: BackupConfig; target: BackupStatusResponse['target'] }> {
  const res = await fetch('/api/admin/backups/config', {
    method: 'PUT',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(config),
  });
  return parseApiJson(res);
}

export function backupDownloadUrl(name: string): string {
  return `/api/admin/backups/file/${encodeURIComponent(name)}`;
}

export async function deleteBackupApi(name: string): Promise<{ success: boolean }> {
  const res = await fetch(backupDownloadUrl(name), {
    method: 'DELETE',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function fetchBackupRestaurantsApi(name: string): Promise<{ restaurants: BackupRestaurantEntry[] }> {
  const res = await fetch(`${backupDownloadUrl(name)}/restaurants`, {
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function uploadBackupApi(file: File): Promise<{ file: BackupFileInfo & { summary: BackupSummary } }> {
  const res = await fetch('/api/admin/backups/upload', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/octet-stream' }),
    credentials: 'include',
    cache: 'no-store',
    body: file,
  });
  return parseApiJson(res);
}

export async function restoreBackupApi(payload: {
  name: string;
  mode: 'full' | 'restaurant';
  rid?: string;
  confirm: string;
}): Promise<{ safetyCopy: string; restored: number; removed: number }> {
  const res = await fetch('/api/admin/backups/restore', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}

export async function createBackupTelegramLinkApi(): Promise<{ url: string }> {
  const res = await fetch('/api/admin/backups/telegram-link', {
    method: 'POST',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function sendBackupTelegramTestApi(): Promise<{ message: string }> {
  const res = await fetch('/api/admin/backups/telegram-test', {
    method: 'POST',
    headers: getAuthHeaders(),
    credentials: 'include',
    cache: 'no-store',
  });
  return parseApiJson(res);
}
