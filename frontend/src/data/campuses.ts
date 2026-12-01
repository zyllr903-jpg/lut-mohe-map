import rawConfig from '../../../shared/campuses.json'

export type CampusId = 'lgp' | 'pjp'

export interface Bounds {
  south: number
  west: number
  north: number
  east: number
}

export interface Campus {
  id: CampusId
  name: string
  short_name: string
  address: string
  needs_osm_verification: boolean
  center: [number, number]
  default_zoom: number
  bounds: Bounds
  note?: string
}

export interface Category {
  id: string
  label: string
  color: string
}

export interface AppConfig {
  project_name: string
  ar_panorama_url: string
  campuses: Record<CampusId, Campus>
  categories: Category[]
  building_aliases: Record<string, { canonical: string; aliases: string[] }[]>
}

/** 打包进前端的兜底配置（后端不可用时仍能显示地图）。 */
export const bundledConfig = rawConfig as unknown as AppConfig

export const CAMPUS_ORDER: CampusId[] = ['lgp', 'pjp']
