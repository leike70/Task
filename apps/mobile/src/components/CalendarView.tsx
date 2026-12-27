import { useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Plus,
  Settings,
} from 'lucide-react';
import {
  getPrimaryTimestamp,
  isItemOverdue,
  type Intake,
  type Item,
} from '@shixiang/shared';
import { triggerHaptic } from '../lib/native-bridge';
import { ItemCard } from './ItemCard';

interface CalendarViewProps {
  items: Item[];
  intakes: Intake[];
  onToggleDone: (id: string) => void;
  onOpenDetail: (item: Item) => void;
  onQuickCreateOnDate: (input: {
    kind: 'task' | 'event';
    title: string;
    dueAt?: string | null;
    startAt?: string | null;
  }) => void;
  onQuickCreateDual: (input: {
    title: string;
    startAt: string;
    dueAt: string;
  }) => void;
  onOpenSettings: () => void;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAY_FULL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1);
}

interface DayDots {
  hasOverdue: boolean;
  hasEvent: boolean;
  hasTask: boolean;
  hasOnlyDone: boolean;
  count: number;
}

export function CalendarView({
  items,
  intakes,
  onToggleDone,
  onOpenDetail,
  onQuickCreateOnDate,
  onQuickCreateDual,
  onOpenSettings,
}: CalendarViewProps) {
  const today = useMemo(() => new Date(), []);
  const todayKey = useMemo(() => toDateKey(today), [today]);

  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth()); // 0-based
  const [selectedKey, setSelectedKey] = useState(todayKey);
  const [addingOpen, setAddingOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickKind, setQuickKind] = useState<'task' | 'event' | 'dual'>('task');
  const [quickStartTime, setQuickStartTime] = useState('');
  const [quickDueDate, setQuickDueDate] = useState('');
  const [quickDueTime, setQuickDueTime] = useState('23:59');

  const touchStartXRef = useRef<number | null>(null);
  const nowMs = Date.now();

  const intakeMap = useMemo(() => {
    const map = new Map<string, Intake>();
    for (const i of intakes) map.set(i.id, i);
    return map;
  }, [intakes]);

  // Index all dated items by local YYYY-MM-DD
  const { itemsByDay, dotsByDay, monthItemCount } = useMemo(() => {
    const byDay = new Map<string, Item[]>();
    for (const item of items) {
      if (item.status === 'archived') continue;
      const ts = getPrimaryTimestamp(item);
      if (ts === null) continue;
      const key = toDateKey(new Date(ts));
      const list = byDay.get(key) ?? [];
      list.push(item);
      byDay.set(key, list);
    }

    const dots = new Map<string, DayDots>();
    let monthCount = 0;
    const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-`;

    for (const [key, list] of byDay.entries()) {
      list.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        if (a.kind !== b.kind) return a.kind === 'event' ? -1 : 1;
        return (getPrimaryTimestamp(a) ?? 0) - (getPrimaryTimestamp(b) ?? 0);
      });

      const activeList = list.filter((x) => x.status === 'active');
      if (key.startsWith(monthPrefix)) {
        monthCount += activeList.length;
      }

      let hasOverdue = false;
      let hasEvent = false;
      let hasTask = false;
      for (const it of activeList) {
        if (isItemOverdue(it, nowMs)) hasOverdue = true;
        if (it.kind === 'event') hasEvent = true;
        else hasTask = true;
      }
      dots.set(key, {
        hasOverdue,
        hasEvent,
        hasTask,
        hasOnlyDone: activeList.length === 0 && list.length > 0,
        count: activeList.length,
      });
    }

    return { itemsByDay: byDay, dotsByDay: dots, monthItemCount: monthCount };
  }, [items, nowMs, viewMonth, viewYear]);

  // Build Monday-first month grid (5 or 6 weeks cleanly)
  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const mondayOffset = (firstOfMonth.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const totalCells = mondayOffset + daysInMonth > 35 ? 42 : 35;

    const cells: Array<{
      key: string;
      day: number;
      inMonth: boolean;
      isToday: boolean;
      isWeekend: boolean;
      date: Date;
    }> = [];

    for (let i = 0; i < totalCells; i++) {
      const date = new Date(viewYear, viewMonth, 1 - mondayOffset + i);
      const col = i % 7;
      cells.push({
        key: toDateKey(date),
        day: date.getDate(),
        inMonth: date.getMonth() === viewMonth && date.getFullYear() === viewYear,
        isToday: toDateKey(date) === todayKey,
        isWeekend: col === 5 || col === 6,
        date,
      });
    }
    return cells;
  }, [viewYear, viewMonth, todayKey]);

  const shiftMonth = (delta: number) => {
    void triggerHaptic('light');
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const jumpToToday = () => {
    void triggerHaptic('light');
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
    setSelectedKey(todayKey);
  };

  const handleSelectCell = (cell: (typeof calendarCells)[number]) => {
    void triggerHaptic('light');
    setSelectedKey(cell.key);
    if (!cell.inMonth) {
      setViewYear(cell.date.getFullYear());
      setViewMonth(cell.date.getMonth());
    }
  };

  const selectedDate = useMemo(() => parseDateKey(selectedKey), [selectedKey]);
  const selectedItems = itemsByDay.get(selectedKey) ?? [];
  const selectedActiveEvents = selectedItems.filter((i) => i.status === 'active' && i.kind === 'event');
  const selectedActiveTasks = selectedItems.filter((i) => i.status === 'active' && i.kind === 'task');
  const selectedDone = selectedItems.filter((i) => i.status === 'done');

  const isViewingToday =
    viewYear === today.getFullYear() &&
    viewMonth === today.getMonth() &&
    selectedKey === todayKey;

  const selectedDiffDays = Math.round(
    (new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate()).getTime() -
      new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
      86_400_000
  );
  const relativeTag =
    selectedDiffDays === 0
      ? '今天'
      : selectedDiffDays === 1
        ? '明天'
        : selectedDiffDays === -1
          ? '昨天'
          : selectedDiffDays === 2
            ? '后天'
            : null;

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    const makeIsoOnDate = (dateObj: Date, timeStr: string): string | null => {
      if (!timeStr.trim()) return null;
      const [hh, mm] = timeStr.split(':').map(Number);
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
      return new Date(
        dateObj.getFullYear(),
        dateObj.getMonth(),
        dateObj.getDate(),
        hh!,
        mm!,
        0,
        0
      ).toISOString();
    };
    const startAt = makeIsoOnDate(selectedDate, quickStartTime);
    const dueBaseDate = quickDueDate ? parseDateKey(quickDueDate) : selectedDate;
    const dueAt = makeIsoOnDate(dueBaseDate, quickDueTime);

    if (quickKind === 'dual') {
      const resolvedStart =
        startAt ??
        makeIsoOnDate(selectedDate, '09:00')!;
      const resolvedDue =
        dueAt ??
        makeIsoOnDate(dueBaseDate, '23:59')!;
      onQuickCreateDual({
        title,
        startAt: resolvedStart,
        dueAt: resolvedDue,
      });
      setQuickTitle('');
      setAddingOpen(false);
      return;
    }

    let finalStart = startAt;
    let finalDue = dueAt;
    if (!finalStart && !finalDue) {
      const fallback = new Date(
        selectedDate.getFullYear(),
        selectedDate.getMonth(),
        selectedDate.getDate(),
        quickKind === 'event' ? 14 : 23,
        quickKind === 'event' ? 0 : 59,
        0,
        0
      ).toISOString();
      if (quickKind === 'event') finalStart = fallback;
      else finalDue = fallback;
    }
    onQuickCreateOnDate({
      kind: quickKind,
      title,
      startAt: finalStart,
      dueAt: finalDue,
    });
    setQuickTitle('');
    setAddingOpen(false);
  };

  return (
    <section className="m3-cal-page" aria-label="日历视图">
      {/* Native Google Calendar Style Top Header */}
      <header className="m3-cal-topbar">
        <div className="m3-cal-month-group">
          <h1 className="m3-cal-month-title">
            {viewYear}年{viewMonth + 1}月
          </h1>
          <span className="m3-cal-month-sub">
            {monthItemCount > 0 ? `本月 ${monthItemCount} 项待处理` : '本月暂无待办'}
          </span>
        </div>

        <div className="m3-cal-nav-actions">
          {!isViewingToday && (
            <button type="button" className="m3-cal-today-btn" onClick={jumpToToday}>
              今天
            </button>
          )}
          <button
            type="button"
            className="m3-icon-btn"
            onClick={() => shiftMonth(-1)}
            aria-label="上个月"
          >
            <ChevronLeft size={19} />
          </button>
          <button
            type="button"
            className="m3-icon-btn"
            onClick={() => shiftMonth(1)}
            aria-label="下个月"
          >
            <ChevronRight size={19} />
          </button>
          <button
            type="button"
            className="m3-icon-btn"
            onClick={onOpenSettings}
            aria-label="打开设置"
          >
            <Settings size={18} />
          </button>
        </div>
      </header>

      {/* Elevated Material 3 Month Grid Card (Swipeable Left/Right) */}
      <div
        className="m3-cal-card"
        onTouchStart={(e) => {
          touchStartXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = touchStartXRef.current;
          touchStartXRef.current = null;
          if (startX === null) return;
          const endX = e.changedTouches[0]?.clientX ?? startX;
          const delta = endX - startX;
          if (Math.abs(delta) > 48) {
            shiftMonth(delta < 0 ? 1 : -1);
          }
        }}
      >
        <div className="m3-cal-weekdays">
          {WEEKDAYS.map((w, idx) => (
            <span key={w} className={`m3-cal-weekday ${idx >= 5 ? 'weekend' : ''}`}>
              {w}
            </span>
          ))}
        </div>

        <div className="m3-cal-grid" role="grid" aria-label={`${viewYear}年${viewMonth + 1}月日历`}>
          {calendarCells.map((cell) => {
            const isSelected = cell.key === selectedKey;
            const dotInfo = dotsByDay.get(cell.key);
            return (
              <button
                key={cell.key}
                type="button"
                role="gridcell"
                aria-selected={isSelected}
                className={`m3-cal-cell ${!cell.inMonth ? 'outside' : ''} ${
                  cell.isToday ? 'is-today' : ''
                } ${isSelected ? 'is-selected' : ''} ${cell.isWeekend ? 'is-weekend' : ''}`}
                onClick={() => handleSelectCell(cell)}
              >
                <span className="m3-cal-num">{cell.day}</span>
                <span className="m3-cal-dots" aria-hidden="true">
                  {dotInfo?.hasOverdue && <span className="m3-cal-dot overdue" />}
                  {dotInfo?.hasEvent && <span className="m3-cal-dot event" />}
                  {dotInfo?.hasTask && <span className="m3-cal-dot task" />}
                  {dotInfo?.hasOnlyDone && <span className="m3-cal-dot done" />}
                </span>
              </button>
            );
          })}
        </div>

        {/* Quiet Color Legend */}
        <div className="m3-cal-legend">
          <span className="m3-cal-legend-item">
            <span className="m3-cal-dot event" />
            日程
          </span>
          <span className="m3-cal-legend-item">
            <span className="m3-cal-dot task" />
            待办
          </span>
          <span className="m3-cal-legend-item">
            <span className="m3-cal-dot overdue" />
            逾期
          </span>
          <span className="m3-cal-legend-item">
            <span className="m3-cal-dot done" />
            已完成
          </span>
        </div>
      </div>

      {/* Selected Day Agenda Header + Inline Quick Add */}
      <div className="m3-cal-agenda">
        <div className="m3-cal-agenda-head">
          <div className="m3-cal-agenda-title-wrap">
            <h2 className="m3-cal-agenda-date">
              {selectedDate.getMonth() + 1}月{selectedDate.getDate()}日 ·{' '}
              {WEEKDAY_FULL[selectedDate.getDay()]}
            </h2>
            {relativeTag && <span className="m3-badge primary">{relativeTag}</span>}
          </div>

          <button
            type="button"
            className="m3-tonal-chip active"
            onClick={() => setAddingOpen((v) => !v)}
          >
            <Plus size={14} strokeWidth={2.5} />
            记这天
          </button>
        </div>

        {addingOpen && (
          <form className="m3-cal-quick-add" onSubmit={handleQuickAddSubmit}>
            <div className="m3-cal-quick-row">
              <button
                type="button"
                className={`m3-tonal-chip ${quickKind === 'task' ? 'active' : ''}`}
                onClick={() => {
                  setQuickKind('task');
                  setQuickStartTime('');
                  setQuickDueTime('23:59');
                }}
              >
                <Check size={12} />
                待办
              </button>
              <button
                type="button"
                className={`m3-tonal-chip ${quickKind === 'event' ? 'active' : ''}`}
                onClick={() => {
                  setQuickKind('event');
                  setQuickStartTime('14:00');
                  setQuickDueTime('');
                }}
              >
                <Calendar size={12} />
                日程
              </button>
              <button
                type="button"
                className={`m3-tonal-chip ${quickKind === 'dual' ? 'active' : ''}`}
                onClick={() => {
                  setQuickKind('dual');
                  setQuickStartTime('09:00');
                  setQuickDueDate(selectedKey);
                  setQuickDueTime('23:59');
                }}
              >
                <GitBranch size={12} />
                开始日程 + 截止待办
              </button>
            </div>
            {quickKind === 'dual' && (
              <div className="m3-cal-dual-hint">
                同时生成：所选日开始日程 + 截止日待办（支持跨天）
              </div>
            )}
            <div className="m3-cal-dual-time-row">
              <label className="m3-cal-time-field">
                <span>{quickKind === 'dual' ? '开始时间（日程）' : '开始'}</span>
                <input
                  type="time"
                  className="m3-cal-time-input"
                  value={quickStartTime}
                  onChange={(e) => setQuickStartTime(e.target.value)}
                  aria-label="开始时间"
                />
              </label>
              <label className="m3-cal-time-field">
                <span>{quickKind === 'dual' ? '截止时间（待办）' : '截止'}</span>
                <input
                  type="time"
                  className="m3-cal-time-input"
                  value={quickDueTime}
                  onChange={(e) => setQuickDueTime(e.target.value)}
                  aria-label="截止时间"
                />
              </label>
            </div>
            {quickKind === 'dual' && (
              <label className="m3-cal-time-field">
                <span>截止日期（默认当天，可选跨天）</span>
                <input
                  type="date"
                  className="m3-cal-time-input"
                  value={quickDueDate || selectedKey}
                  onChange={(e) => setQuickDueDate(e.target.value)}
                  aria-label="截止日期"
                />
              </label>
            )}
            <div className="m3-quick-todo-bar" style={{ boxShadow: 'none' }}>
              <input
                type="text"
                className="m3-quick-todo-input"
                placeholder={
                  quickKind === 'dual'
                    ? '输入事项名称，一键生成开始日程 + 截止待办…'
                    : `在 ${selectedDate.getMonth() + 1}月${selectedDate.getDate()}日 添加${
                        quickKind === 'event' ? '日程' : '待办'
                      }…`
                }
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                autoFocus
              />
              <button
                type="submit"
                className="m3-quick-todo-submit"
                disabled={!quickTitle.trim()}
              >
                保存
              </button>
            </div>
          </form>
        )}

        {/* Selected Day Items List */}
        {selectedItems.length === 0 ? (
          <div className="m3-quiet-card m3-cal-empty">
            <div>这一天暂无已排期事项</div>
            <button
              type="button"
              className="m3-tonal-chip"
              onClick={() => setAddingOpen(true)}
            >
              <Plus size={13} />
              为这一天添一条安排
            </button>
          </div>
        ) : (
          <div className="m3-cal-agenda-list">
            {selectedActiveEvents.length > 0 && (
              <div className="m3-section">
                <div className="m3-section-head tone-primary">
                  <span className="m3-section-badge">日程活动</span>
                  <span className="m3-section-count">{selectedActiveEvents.length}</span>
                </div>
                <div className="m3-card-list">
                  {selectedActiveEvents.map((item) => (
                    <ItemCard
                      key={item.id}
                      item={item}
                      sourceIntake={item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined}
                      onToggleDone={onToggleDone}
                      onOpenDetail={onOpenDetail}
                    />
                  ))}
                </div>
              </div>
            )}

            {selectedActiveTasks.length > 0 && (
              <div className="m3-section">
                <div className="m3-section-head tone-today">
                  <span className="m3-section-badge">待办任务</span>
                  <span className="m3-section-count">{selectedActiveTasks.length}</span>
                </div>
                <div className="m3-card-list">
                  {selectedActiveTasks.map((item) => (
                    <ItemCard
                      key={item.id}
                      item={item}
                      sourceIntake={item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined}
                      onToggleDone={onToggleDone}
                      onOpenDetail={onOpenDetail}
                    />
                  ))}
                </div>
              </div>
            )}

            {selectedDone.length > 0 && (
              <div className="m3-section">
                <div className="m3-section-head tone-muted">
                  <span className="m3-section-badge">当日已完成</span>
                  <span className="m3-section-count">{selectedDone.length}</span>
                </div>
                <div className="m3-card-list">
                  {selectedDone.map((item) => (
                    <ItemCard
                      key={item.id}
                      item={item}
                      sourceIntake={item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined}
                      onToggleDone={onToggleDone}
                      onOpenDetail={onOpenDetail}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
