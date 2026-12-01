import { CAMPUS_ORDER, type AppConfig, type CampusId } from '../data/campuses'

interface CampusSwitcherProps {
  config: AppConfig
  value: CampusId
  onChange: (id: CampusId) => void
}

export default function CampusSwitcher({ config, value, onChange }: CampusSwitcherProps) {
  return (
    <div className="segmented" role="tablist" aria-label="切换校区">
      {CAMPUS_ORDER.map((id) => {
        const campus = config.campuses[id]
        const active = id === value
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            className={active ? 'segmented__item is-active' : 'segmented__item'}
            onClick={() => onChange(id)}
          >
            {campus.short_name}
          </button>
        )
      })}
    </div>
  )
}
