import type { AppConfig, Bounds, CampusId } from '../data/campuses'

export interface UserPosition {
  lat: number
  lng: number
  accuracy: number
}

export function isInBounds(b: Bounds, lat: number, lng: number): boolean {
  return lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east
}

/** 返回坐标所在的校区；不在任何校区围栏内时返回 null。 */
export function detectCampus(config: AppConfig, lat: number, lng: number): CampusId | null {
  for (const campus of Object.values(config.campuses)) {
    if (isInBounds(campus.bounds, lat, lng)) return campus.id
  }
  return null
}

export function formatDistance(meters: number | null | undefined): string | null {
  if (meters == null || !Number.isFinite(meters)) return null
  if (meters < 1000) return `${Math.round(meters)}m`
  return `${(meters / 1000).toFixed(1)}km`
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 前端本地基于 campuses.json 实时解析命中的新旧楼名别名（给搜索框即时反馈）。 */
export function matchLocalAliases(
  config: AppConfig,
  campusId: CampusId,
  rawQuery: string,
): { matched: string; canonical: string }[] {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return []
  const entries = config.building_aliases[campusId] ?? []
  const hits: { matched: string; canonical: string }[] = []
  for (const entry of entries) {
    for (const alias of entry.aliases) {
      const al = alias.toLowerCase()
      if (q === al || q.includes(al) || (q.length >= 2 && al.includes(q))) {
        hits.push({ matched: alias, canonical: entry.canonical })
        break
      }
    }
  }
  return hits
}

export class LocateError extends Error {}

function friendlyMessage(err: GeolocationPositionError): string {
  switch (err.code) {
    case err.PERMISSION_DENIED:
      return '未获得定位权限。可在浏览器/微信设置中允许位置访问，或直接点顶部切换校区。'
    case err.POSITION_UNAVAILABLE:
      return '暂时无法获取位置（信号弱或系统定位已关闭），请稍后再试或手动切换校区。'
    case err.TIMEOUT:
      return '定位超时，请到开阔处重试，或手动切换校区。'
    default:
      return '定位失败，请手动切换校区并拖动地图查找。'
  }
}

/** 获取当前位置；所有失败情况都转成带友好文案的 LocateError，绝不抛出未处理异常。 */
export function locateUser(): Promise<UserPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      reject(new LocateError('当前浏览器不支持定位，请手动切换校区并拖动地图查找。'))
      return
    }
    if (!window.isSecureContext) {
      reject(new LocateError('定位需要 HTTPS 安全连接，当前地址无法定位，请手动切换校区。'))
      return
    }
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          }),
        (err) => reject(new LocateError(friendlyMessage(err))),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
      )
    } catch {
      reject(new LocateError('定位失败，请手动切换校区并拖动地图查找。'))
    }
  })
}
