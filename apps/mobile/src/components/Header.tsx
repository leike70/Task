import { useEffect, useState } from 'react';
import { Check, Search, Settings, X } from 'lucide-react';
import { formatHeaderDate } from '../lib/format';

export type HomeViewFilter = 'all' | 'today' | 'three_days' | 'todo' | 'future';

interface HeaderProps {
  todayCount: number;
  urgentCount: number;
  todoCount: number;
  futureCount: number;
  activeTotalCount: number;
  activeFilter: HomeViewFilter;
  onSelectFilter: (filter: HomeViewFilter) => void;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  onOpenSettings: () => void;
  hasUpdateBadge?: boolean;
}

export function Header({
  todayCount,
  urgentCount,
  todoCount,
  futureCount,
  activeTotalCount,
  activeFilter,
  onSelectFilter,
  searchQuery,
  onChangeSearch,
  onOpenSettings,
  hasUpdateBadge = false,
}: HeaderProps) {
  const [now, setNow] = useState(() => new Date());
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const { year, monthDay, weekday, clock } = formatHeaderDate(now);

  const chips: Array<{ id: HomeViewFilter; label: string; count?: number; alert?: boolean }> = [
    { id: 'all', label: '全部', count: activeTotalCount },
    { id: 'today', label: '今日', count: todayCount, alert: todayCount > 0 },
    { id: 'three_days', label: '3日内', count: urgentCount },
    { id: 'todo', label: '待办', count: todoCount },
    { id: 'future', label: '未来', count: futureCount },
  ];

  return (
    <header className="m3-home-header">
      {/* Google At-a-Glance Hero Date Bar (Only Search + Settings — Zero Clutter) */}
      <div className="m3-top-row">
        <div className="m3-date-hero">
          <div className="m3-date-headline">
            <h1 className="m3-hero-date">{monthDay}</h1>
            <span className="m3-hero-weekday">{weekday}</span>
          </div>
          <div className="m3-date-sub">
            <span>{year}年</span>
            <span className="m3-dot-sep">·</span>
            <span className="m3-clock-num">{clock}</span>
            <span className="m3-dot-sep">·</span>
            <span className={todayCount > 0 ? 'm3-today-emphasis' : ''}>
              {todayCount > 0 ? `今日 ${todayCount} 项待处理` : '今日节奏从容'}
            </span>
          </div>
        </div>

        <div className="m3-top-actions">
          <button
            type="button"
            className={`m3-icon-btn ${searchOpen || searchQuery ? 'active' : ''}`}
            onClick={() => {
              if (searchOpen && searchQuery) {
                onChangeSearch('');
              }
              setSearchOpen((v) => !v);
            }}
            aria-label="搜索事项"
            title="搜索"
          >
            <Search size={19} strokeWidth={2} />
          </button>
          <button
            type="button"
            className="m3-icon-btn m3-icon-btn-has-dot"
            onClick={onOpenSettings}
            aria-label={hasUpdateBadge ? '打开设置（有新版本可用）' : '打开设置'}
            title={hasUpdateBadge ? '发现新版本，点击更新' : '设置'}
          >
            <Settings size={19} strokeWidth={2} />
            {hasUpdateBadge && <span className="m3-update-dot" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Collapsible Google Material 3 Pill Search Bar */}
      {(searchOpen || searchQuery.length > 0) && (
        <div className="m3-search-bar">
          <Search size={17} className="m3-search-icon" />
          <input
            type="search"
            className="m3-search-input"
            placeholder="搜索标题、地点、总结或标签…"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            autoFocus
          />
          {searchQuery && (
            <button
              type="button"
              className="m3-search-clear"
              onClick={() => onChangeSearch('')}
              aria-label="清空搜索"
            >
              <X size={15} />
            </button>
          )}
        </div>
      )}

      {/* Material 3 Expressive Filter Chips */}
      <div className="m3-filter-rail h-scroll" role="tablist" aria-label="筛选事项视图">
        {chips.map((chip) => {
          const isActive = activeFilter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`m3-filter-chip ${isActive ? 'active' : ''}`}
              onClick={() => onSelectFilter(chip.id)}
            >
              {isActive && <Check size={14} strokeWidth={2.6} className="m3-chip-check" />}
              <span>{chip.label}</span>
              {typeof chip.count === 'number' && chip.count > 0 && (
                <span className={`m3-chip-count ${chip.alert && !isActive ? 'alert' : ''}`}>
                  {chip.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </header>
  );
}
