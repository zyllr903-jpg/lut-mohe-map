/**
 * 学生本地屏蔽管理（免登录即用，持久化至 localStorage）。
 *
 * 支持两种粒度：
 * 1. 屏蔽单个标记点（记录快照信息，方便在「已屏蔽」中随时查看与取消屏蔽）
 * 2. 屏蔽某位作者的全部标点（用于公众监督下过滤低质/灌水账号）
 */
import type { CampusId } from '../data/campuses'
import type { PinItem } from './api'

export interface BlockedPinRecord {
  id: number
  campus: CampusId
  category: string
  floor_hint: string | null
  guide_text: string
  thumb_url: string
  author_id: number
  author_name: string
  blocked_at: string
}

export interface BlockedAuthorRecord {
  author_id: number
  author_name: string
  blocked_at: string
}

export interface BlockedState {
  pins: BlockedPinRecord[]
  authors: BlockedAuthorRecord[]
}

const BLOCKED_STORAGE_KEY = 'mohe.blocked_v1'

export function readBlockedState(): BlockedState {
  try {
    const raw = window.localStorage.getItem(BLOCKED_STORAGE_KEY)
    if (!raw) return { pins: [], authors: [] }
    const parsed = JSON.parse(raw) as Partial<BlockedState> | null
    const pins = Array.isArray(parsed?.pins)
      ? parsed.pins.filter((p) => p && typeof p.id === 'number')
      : []
    const authors = Array.isArray(parsed?.authors)
      ? parsed.authors.filter((a) => a && typeof a.author_id === 'number')
      : []
    return { pins, authors }
  } catch {
    return { pins: [], authors: [] }
  }
}

export function writeBlockedState(state: BlockedState): void {
  try {
    window.localStorage.setItem(BLOCKED_STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* ignore */
  }
}

export function addBlockedPin(state: BlockedState, pin: PinItem): BlockedState {
  const exists = state.pins.some((p) => p.id === pin.id)
  if (exists) return state
  const record: BlockedPinRecord = {
    id: pin.id,
    campus: pin.campus,
    category: pin.latest_revision?.category ?? pin.category,
    floor_hint: pin.latest_revision?.floor_hint ?? pin.floor_hint,
    guide_text: pin.latest_revision?.guide_text ?? pin.guide_text,
    thumb_url: pin.latest_revision?.thumb_url || pin.thumb_url || '',
    author_id: pin.author_id,
    author_name: pin.author_name,
    blocked_at: new Date().toISOString(),
  }
  const next: BlockedState = { ...state, pins: [record, ...state.pins] }
  writeBlockedState(next)
  return next
}

export function removeBlockedPin(state: BlockedState, pinId: number): BlockedState {
  const next: BlockedState = {
    ...state,
    pins: state.pins.filter((p) => p.id !== pinId),
  }
  writeBlockedState(next)
  return next
}

export function addBlockedAuthor(
  state: BlockedState,
  authorId: number,
  authorName: string,
): BlockedState {
  if (state.authors.some((a) => a.author_id === authorId)) return state
  const next: BlockedState = {
    ...state,
    authors: [
      {
        author_id: authorId,
        author_name: authorName,
        blocked_at: new Date().toISOString(),
      },
      ...state.authors,
    ],
  }
  writeBlockedState(next)
  return next
}

export function removeBlockedAuthor(state: BlockedState, authorId: number): BlockedState {
  const next: BlockedState = {
    ...state,
    authors: state.authors.filter((a) => a.author_id !== authorId),
  }
  writeBlockedState(next)
  return next
}

export function clearAllBlocked(): BlockedState {
  const empty: BlockedState = { pins: [], authors: [] }
  writeBlockedState(empty)
  return empty
}
