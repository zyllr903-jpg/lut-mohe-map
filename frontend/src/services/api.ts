import type { AppConfig, CampusId } from '../data/campuses'

export interface HealthResponse {
  status: 'ok' | 'degraded'
  time: string
  db: {
    journal_mode: string
    foreign_keys: boolean
    tables: string[]
    missing_tables: string[]
    ok: boolean
  }
}

export interface UserInfo {
  id: number
  username: string
  role: 'user' | 'admin'
  created_at: string
}

export interface AuthResponse {
  token: string
  token_type: string
  user: UserInfo
}

export interface PinRevision {
  id: number
  pin_id: number
  category: string
  floor_hint: string | null
  guide_text: string
  thumb_url: string
  image_url: string
  is_temporary: boolean
  editor_id: number
  editor_name: string
  edit_note: string | null
  created_at: string
}

export interface PinItem {
  id: number
  campus: CampusId
  lat: number
  lng: number
  category: string
  floor_hint: string | null
  guide_text: string
  thumb_url: string
  image_url: string
  is_temporary: boolean
  is_maybe_expired: boolean
  status: 'published' | 'outdated' | 'hidden'
  helpful_count: number
  outdated_count: number
  author_id: number
  author_name: string
  created_at: string
  last_verified_at: string
  distance_m: number | null
  latest_revision?: PinRevision | null
  revision_count?: number
  edit_locked_until?: string | null
}

export interface MatchedAlias {
  matched: string
  canonical: string
}

export interface PinListResponse {
  items: PinItem[]
  total: number
  sorted_by: 'distance' | 'recent'
  matched_aliases: MatchedAlias[]
}

export interface PinQuery {
  campus?: CampusId
  category?: string | null
  q?: string
  lat?: number | null
  lng?: number | null
}

export interface CreatePinPayload {
  campus: CampusId
  lat: number
  lng: number
  category: string
  floor_hint?: string
  guide_text: string
  is_temporary: boolean
  thumb_file?: File | null
  image_file?: File | null
}

export interface CreateRevisionPayload {
  category: string
  floor_hint?: string
  guide_text: string
  is_temporary: boolean
  edit_note?: string
  thumb_file?: File | null
  image_file?: File | null
}

export type LeaderboardSort = 'helpful' | 'pins'

export interface LeaderboardEntry {
  rank: number
  user_id: number
  username: string
  pin_count: number
  total_pin_count: number
  helpful_count: number
  outdated_count: number
  hidden_count: number
  revision_count: number
}

export interface LeaderboardResponse {
  sort: LeaderboardSort
  total: number
  items: LeaderboardEntry[]
}

export type VoteType = 'helpful' | 'outdated'

export interface VoteResponse {
  ok: boolean
  already_voted: boolean
  vote_type: VoteType
  message: string
  pin: PinItem
}

export type ReportReason = 'privacy' | 'inaccurate' | 'spam' | 'duplicate'

export interface ReportResponse {
  ok: boolean
  report_id: number
  pin_id: number
  open_report_count: number
  auto_hidden: boolean
  pin_status: 'published' | 'outdated' | 'hidden'
  message: string
}

export type AdminFilter = 'reported' | 'outdated' | 'recent'

export interface AdminReportEntry {
  id: number
  reason: ReportReason
  reason_label: string
  detail: string | null
  created_at: string
}

export interface AdminPinItem extends PinItem {
  open_report_count: number
  total_report_count: number
  report_reasons: ReportReason[]
  report_reason_labels: string[]
  open_reports: AdminReportEntry[]
}

export interface AdminCounts {
  reported: number
  outdated: number
  recent: number
}

export interface AdminPinListResponse {
  filter: AdminFilter
  items: AdminPinItem[]
  total: number
  counts: AdminCounts
}

export interface AdminPatchPayload {
  status?: 'published' | 'hidden'
  reset_outdated?: boolean
  resolve_reports?: boolean
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const TOKEN_STORAGE_KEY = 'mohe.auth_token'
const GUEST_ID_STORAGE_KEY = 'mohe.guest_uuid'
const VOTED_MAP_STORAGE_KEY = 'mohe.voted_map'
const ADMIN_TOKEN_SESSION_KEY = 'mohe.admin_token'

/** 可选后端 API 根地址：同域部署（单容器 / Nginx / Caddy 反代）保持为空；前后端分离托管时通过 VITE_API_BASE_URL 指定。 */
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')

export function resolveApiUrl(path: string): string {
  if (!API_BASE_URL || /^https?:\/\//i.test(path)) return path
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`
}

export function resolveAssetUrl(url: string): string {
  if (!url || /^https?:\/\//i.test(url) || url.startsWith('data:') || url.startsWith('blob:')) {
    return url
  }
  return resolveApiUrl(url)
}

function normalizePinUrls<
  T extends { thumb_url: string; image_url: string; latest_revision?: PinRevision | null },
>(pin: T): T {
  if (!API_BASE_URL) return pin
  return {
    ...pin,
    thumb_url: resolveAssetUrl(pin.thumb_url),
    image_url: resolveAssetUrl(pin.image_url),
    latest_revision: pin.latest_revision
      ? {
          ...pin.latest_revision,
          thumb_url: resolveAssetUrl(pin.latest_revision.thumb_url),
          image_url: resolveAssetUrl(pin.latest_revision.image_url),
        }
      : pin.latest_revision,
  }
}

let memoryGuestId: string | null = null

function generateGuestUuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().replace(/-/g, '')
    }
  } catch {
    /* ignore */
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 10)}`
}

/** 获取当前投票者唯一键：登录用户为 u:<user_id>，免登录游客为持久化 g:<local_uuid>。 */
export function getVoterKey(currentUser: UserInfo | null): string {
  if (currentUser) return `u:${currentUser.id}`
  try {
    let guestId = window.localStorage.getItem(GUEST_ID_STORAGE_KEY)
    if (!guestId || !/^[A-Za-z0-9_-]{4,64}$/.test(guestId)) {
      guestId = generateGuestUuid()
      window.localStorage.setItem(GUEST_ID_STORAGE_KEY, guestId)
    }
    memoryGuestId = guestId
    return `g:${guestId}`
  } catch {
    if (!memoryGuestId) memoryGuestId = generateGuestUuid()
    return `g:${memoryGuestId}`
  }
}

function readVotedSet(): Record<string, true> {
  try {
    const raw = window.localStorage.getItem(VOTED_MAP_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object') return parsed as Record<string, true>
  } catch {
    /* ignore */
  }
  return {}
}

export function hasLocalVoted(voterKey: string, pinId: number, voteType: VoteType): boolean {
  const map = readVotedSet()
  return Boolean(map[`${voterKey}:${pinId}:${voteType}`])
}

export function markLocalVoted(voterKey: string, pinId: number, voteType: VoteType) {
  try {
    const map = readVotedSet()
    map[`${voterKey}:${pinId}:${voteType}`] = true
    window.localStorage.setItem(VOTED_MAP_STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
}

export function getStoredAdminToken(): string | null {
  try {
    return window.sessionStorage.getItem(ADMIN_TOKEN_SESSION_KEY)
  } catch {
    return null
  }
}

export function setStoredAdminToken(token: string) {
  try {
    window.sessionStorage.setItem(ADMIN_TOKEN_SESSION_KEY, token)
  } catch {
    /* ignore */
  }
}

export function clearStoredAdminToken() {
  try {
    window.sessionStorage.removeItem(ADMIN_TOKEN_SESSION_KEY)
  } catch {
    /* ignore */
  }
}

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY)
  } catch {
    return null
  }
}

export function setStoredToken(token: string) {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token)
  } catch {
    /* ignore */
  }
}

export function clearStoredToken() {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: unknown }
    if (typeof body.detail === 'string' && body.detail.trim()) return body.detail
    if (Array.isArray(body.detail) && body.detail.length > 0) {
      const first = body.detail[0] as { msg?: string }
      if (first?.msg) return first.msg
    }
  } catch {
    /* ignore */
  }
  return `请求失败（HTTP ${res.status}）`
}

async function requestJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
    body?: BodyInit
    contentType?: string
    auth?: boolean
    adminToken?: string | null
    signal?: AbortSignal
    timeoutMs?: number
  } = {},
): Promise<T> {
  const {
    method = 'GET',
    body,
    contentType,
    auth = false,
    adminToken,
    signal,
    timeoutMs = 15000,
  } = options
  const ctrl = new AbortController()
  let timedOut = false
  const onAbort = () => ctrl.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = window.setTimeout(() => {
    timedOut = true
    ctrl.abort()
  }, timeoutMs)

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (contentType) headers['Content-Type'] = contentType
  if (auth) {
    const token = getStoredToken()
    if (token) headers.Authorization = `Bearer ${token}`
  }
  if (adminToken) {
    headers['X-Admin-Token'] = adminToken
  }

  try {
    const res = await fetch(resolveApiUrl(path), {
      method,
      body,
      headers,
      credentials: API_BASE_URL ? 'omit' : 'same-origin',
      signal: ctrl.signal,
    })
    if (!res.ok) {
      throw new ApiError(res.status, await parseErrorMessage(res))
    }
    return (await res.json()) as T
  } catch (err) {
    if (timedOut) {
      throw new ApiError(408, '请求超时（服务器可能刚唤醒或网络偏慢），请稍后再试一次')
    }
    throw err
  } finally {
    window.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

export const fetchHealth = () => requestJson<HealthResponse>('/api/health', { timeoutMs: 25000 })
export const fetchConfig = () => requestJson<AppConfig>('/api/config', { timeoutMs: 25000 })

export async function fetchPins(query: PinQuery, signal?: AbortSignal): Promise<PinListResponse> {
  const params = new URLSearchParams()
  if (query.campus) params.set('campus', query.campus)
  if (query.category) params.set('category', query.category)
  if (query.q && query.q.trim()) params.set('q', query.q.trim())
  if (query.lat != null && query.lng != null) {
    params.set('lat', String(query.lat))
    params.set('lng', String(query.lng))
  }
  const qs = params.toString()
  const res = await requestJson<PinListResponse>(qs ? `/api/pins?${qs}` : '/api/pins', {
    signal,
    timeoutMs: 30000,
  })
  return { ...res, items: res.items.map(normalizePinUrls) }
}

export async function fetchPinById(
  id: number,
  coords?: { lat: number; lng: number } | null,
  signal?: AbortSignal,
): Promise<PinItem> {
  const params = new URLSearchParams()
  if (coords) {
    params.set('lat', String(coords.lat))
    params.set('lng', String(coords.lng))
  }
  const qs = params.toString()
  const pin = await requestJson<PinItem>(qs ? `/api/pins/${id}?${qs}` : `/api/pins/${id}`, { signal })
  return normalizePinUrls(pin)
}

export async function registerUser(username: string, password: string): Promise<AuthResponse> {
  const res = await requestJson<AuthResponse>('/api/auth/register', {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify({ username, password }),
    timeoutMs: 45000,
  })
  setStoredToken(res.token)
  return res
}

export async function loginUser(username: string, password: string): Promise<AuthResponse> {
  const res = await requestJson<AuthResponse>('/api/auth/login', {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify({ username, password }),
    timeoutMs: 45000,
  })
  setStoredToken(res.token)
  return res
}

export function fetchCurrentUser(signal?: AbortSignal): Promise<{ user: UserInfo }> {
  return requestJson<{ user: UserInfo }>('/api/auth/me', { auth: true, signal, timeoutMs: 6000 })
}

export async function logoutUser(): Promise<void> {
  clearStoredToken()
  try {
    await requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST', timeoutMs: 4000 })
  } catch {
    /* ignore */
  }
}

export async function createPin(payload: CreatePinPayload): Promise<PinItem> {
  const fd = new FormData()
  fd.append('campus', payload.campus)
  fd.append('lat', String(payload.lat))
  fd.append('lng', String(payload.lng))
  fd.append('category', payload.category)
  if (payload.floor_hint && payload.floor_hint.trim()) {
    fd.append('floor_hint', payload.floor_hint.trim())
  }
  fd.append('guide_text', payload.guide_text.trim())
  fd.append('is_temporary', payload.is_temporary ? 'true' : 'false')
  if (payload.thumb_file) fd.append('thumb_file', payload.thumb_file)
  if (payload.image_file) fd.append('image_file', payload.image_file)

  const pin = await requestJson<PinItem>('/api/pins', {
    method: 'POST',
    body: fd,
    auth: true,
    timeoutMs: 45000,
  })
  return normalizePinUrls(pin)
}

export async function createPinRevision(
  pinId: number,
  payload: CreateRevisionPayload,
): Promise<PinItem> {
  const fd = new FormData()
  fd.append('category', payload.category)
  if (payload.floor_hint && payload.floor_hint.trim()) {
    fd.append('floor_hint', payload.floor_hint.trim())
  }
  fd.append('guide_text', payload.guide_text.trim())
  fd.append('is_temporary', payload.is_temporary ? 'true' : 'false')
  if (payload.edit_note && payload.edit_note.trim()) {
    fd.append('edit_note', payload.edit_note.trim())
  }
  if (payload.thumb_file) fd.append('thumb_file', payload.thumb_file)
  if (payload.image_file) fd.append('image_file', payload.image_file)

  const pin = await requestJson<PinItem>(`/api/pins/${pinId}/revisions`, {
    method: 'POST',
    body: fd,
    auth: true,
    timeoutMs: 45000,
  })
  return normalizePinUrls(pin)
}

export function fetchLeaderboard(
  sort: LeaderboardSort = 'helpful',
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams({ sort })
  return requestJson<LeaderboardResponse>(`/api/leaderboard?${params.toString()}`, {
    signal,
    timeoutMs: 10000,
  })
}

export async function votePin(
  pinId: number,
  voterKey: string,
  voteType: VoteType,
): Promise<VoteResponse> {
  const res = await requestJson<VoteResponse>(`/api/pins/${pinId}/vote`, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify({ voter_key: voterKey, vote_type: voteType }),
    timeoutMs: 10000,
  })
  return { ...res, pin: normalizePinUrls(res.pin) }
}

export function reportPin(
  pinId: number,
  reason: ReportReason,
  detail?: string,
): Promise<ReportResponse> {
  return requestJson<ReportResponse>(`/api/pins/${pinId}/report`, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify({ reason, detail: detail?.trim() || undefined }),
    timeoutMs: 10000,
  })
}

export async function fetchAdminPins(
  filter: AdminFilter,
  adminToken?: string | null,
  signal?: AbortSignal,
): Promise<AdminPinListResponse> {
  const params = new URLSearchParams({ filter })
  const res = await requestJson<AdminPinListResponse>(`/api/admin/pins?${params.toString()}`, {
    auth: true,
    adminToken: adminToken ?? getStoredAdminToken(),
    signal,
    timeoutMs: 12000,
  })
  return { ...res, items: res.items.map(normalizePinUrls) }
}

export async function patchAdminPin(
  pinId: number,
  payload: AdminPatchPayload,
  adminToken?: string | null,
): Promise<{ ok: boolean; pin: AdminPinItem; counts: AdminCounts }> {
  const res = await requestJson<{ ok: boolean; pin: AdminPinItem; counts: AdminCounts }>(
    `/api/admin/pins/${pinId}`,
    {
      method: 'PATCH',
      contentType: 'application/json',
      body: JSON.stringify(payload),
      auth: true,
      adminToken: adminToken ?? getStoredAdminToken(),
      timeoutMs: 12000,
    },
  )
  return { ...res, pin: normalizePinUrls(res.pin) }
}

export function deleteAdminPin(
  pinId: number,
  adminToken?: string | null,
): Promise<{ ok: boolean; deleted_id: number; deleted_files: string[]; counts: AdminCounts }> {
  return requestJson<{
    ok: boolean
    deleted_id: number
    deleted_files: string[]
    counts: AdminCounts
  }>(`/api/admin/pins/${pinId}`, {
    method: 'DELETE',
    auth: true,
    adminToken: adminToken ?? getStoredAdminToken(),
    timeoutMs: 12000,
  })
}
