import type { Category } from '../data/campuses'
import type { MatchedAlias } from '../services/api'

interface SearchFilterBarProps {
  query: string
  onQueryChange: (q: string) => void
  categories: Category[]
  selectedCategory: string | null
  onCategoryChange: (catId: string | null) => void
  matchedAliases: MatchedAlias[]
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <circle cx="11" cy="11" r="6.8" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M16.2 16.2 21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export default function SearchFilterBar({
  query,
  onQueryChange,
  categories,
  selectedCategory,
  onCategoryChange,
  matchedAliases,
}: SearchFilterBarProps) {
  return (
    <div className="filter-bar">
      <div className="search-box">
        <span className="search-box__icon">
          <SearchIcon />
        </span>
        <input
          type="search"
          className="search-box__input"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="搜楼名/旧称或关键词（如：西教1、南塔、设计院楼）"
          aria-label="搜索校园指引点"
        />
        {query && (
          <button
            type="button"
            className="search-box__clear"
            onClick={() => onQueryChange('')}
            aria-label="清空搜索"
          >
            ×
          </button>
        )}
      </div>

      {matchedAliases.length > 0 && (
        <div className="alias-hints" aria-live="polite">
          {matchedAliases.slice(0, 3).map((a) => (
            <span key={`${a.matched}-${a.canonical}`} className="alias-pill">
              已关联别名：{a.matched} → {a.canonical}
            </span>
          ))}
        </div>
      )}

      <div className="cat-chips" role="group" aria-label="按分类筛选">
        <button
          type="button"
          className={selectedCategory === null ? 'cat-chip is-active' : 'cat-chip'}
          aria-pressed={selectedCategory === null}
          onClick={() => onCategoryChange(null)}
        >
          全部
        </button>
        {categories.map((cat) => {
          const active = selectedCategory === cat.id
          return (
            <button
              key={cat.id}
              type="button"
              className={active ? 'cat-chip is-active' : 'cat-chip'}
              aria-pressed={active}
              style={active ? { backgroundColor: cat.color, borderColor: cat.color } : undefined}
              onClick={() => onCategoryChange(active ? null : cat.id)}
            >
              <span
                className="cat-chip__dot"
                style={{ backgroundColor: active ? '#ffffff' : cat.color }}
                aria-hidden="true"
              />
              {cat.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
