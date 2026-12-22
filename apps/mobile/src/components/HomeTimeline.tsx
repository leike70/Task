import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Sparkles } from 'lucide-react';
import {
  classifyItemBucket,
  getCalendarDayDiff,
  getPrimaryTimestamp,
  isItemOverdue,
  sortItemsForBucket,
  type Intake,
  type Item,
} from '@shixiang/shared';
import { getDateGroupMeta, type DateGroupMeta } from '../lib/format';
import type { HomeViewFilter } from './Header';
import { ItemCard } from './ItemCard';

interface HomeTimelineProps {
  items: Item[];
  intakes: Intake[];
  selectedTag: string | null;
  activeFilter: HomeViewFilter;
  searchQuery: string;
  onSelectTag: (tag: string | null) => void;
  onToggleDone: (id: string) => void;
  onOpenDetail: (item: Item) => void;
  onOpenCapture: () => void;
  onQuickAddTodo: (title: string) => void;
}

interface DayGroup {
  meta: DateGroupMeta;
  items: Item[];
}

function groupByNaturalDay(list: Item[], nowMs: number, separateOverdue: boolean): DayGroup[] {
  const groups: DayGroup[] = [];
  const byKey = new Map<string, DayGroup>();

  for (const item of list) {
    const overdue = separateOverdue && isItemOverdue(item, nowMs);
    const ts = getPrimaryTimestamp(item);
    const iso = ts ? new Date(ts).toISOString() : item.createdAt;
    const meta = getDateGroupMeta(iso, nowMs, overdue);
    const existing = byKey.get(meta.key);
    if (existing) {
      existing.items.push(item);
    } else {
      const next: DayGroup = { meta, items: [item] };
      byKey.set(meta.key, next);
      groups.push(next);
    }
  }
  return groups;
}

export function HomeTimeline({
  items,
  intakes,
  selectedTag,
  activeFilter,
  searchQuery,
  onSelectTag,
  onToggleDone,
  onOpenDetail,
  onOpenCapture,
  onQuickAddTodo,
}: HomeTimelineProps) {
  const [showCompleted, setShowCompleted] = useState(false);
  const [quickTodoText, setQuickTodoText] = useState('');

  const intakeMap = useMemo(() => new Map(intakes.map((i) => [i.id, i])), [intakes]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (item.status !== 'active') continue;
      for (const tag of item.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
  }, [items]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedTag && !item.tags.includes(selectedTag)) return false;
      if (q) {
        const hay = `${item.title} ${item.location ?? ''} ${item.notes ?? ''} ${item.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, selectedTag, searchQuery]);

  const nowMs = Date.now();

  const urgent = useMemo(
    () =>
      sortItemsForBucket(
        filtered.filter((i) => classifyItemBucket(i, nowMs) === 'urgent'),
        'urgent',
        nowMs
      ),
    [filtered, nowMs]
  );

  const todayOnly = useMemo(
    () =>
      urgent.filter((item) => {
        if (isItemOverdue(item, nowMs)) return true;
        const ts = getPrimaryTimestamp(item);
        return ts !== null && getCalendarDayDiff(ts, nowMs) <= 0;
      }),
    [urgent, nowMs]
  );

  const future = useMemo(
    () =>
      sortItemsForBucket(
        filtered.filter((i) => classifyItemBucket(i, nowMs) === 'future'),
        'future',
        nowMs
      ),
    [filtered, nowMs]
  );

  const unscheduled = useMemo(
    () =>
      sortItemsForBucket(
        filtered.filter((i) => classifyItemBucket(i, nowMs) === 'unscheduled'),
        'unscheduled',
        nowMs
      ),
    [filtered, nowMs]
  );

  // Unified Todo View: connects ALL active tasks (overdue + scheduled with dueAt + unscheduled)
  const unifiedTodos = useMemo(() => {
    const activeTasks = filtered.filter((i) => i.kind === 'task' && i.status === 'active');
    const overdueTasks = sortItemsForBucket(
      activeTasks.filter((i) => isItemOverdue(i, nowMs)),
      'urgent',
      nowMs
    );
    const scheduledTasks = sortItemsForBucket(
      activeTasks.filter((i) => !isItemOverdue(i, nowMs) && getPrimaryTimestamp(i) !== null),
      'future',
      nowMs
    );
    const flexibleTasks = sortItemsForBucket(
      activeTasks.filter((i) => getPrimaryTimestamp(i) === null),
      'unscheduled',
      nowMs
    );
    return {
      total: activeTasks.length,
      overdue: overdueTasks,
      scheduled: scheduledTasks,
      flexible: flexibleTasks,
    };
  }, [filtered, nowMs]);

  const completed = useMemo(
    () =>
      sortItemsForBucket(
        filtered.filter((i) => classifyItemBucket(i, nowMs) === 'completed'),
        'completed',
        nowMs
      ),
    [filtered, nowMs]
  );

  const completedTasks = useMemo(
    () => completed.filter((i) => i.kind === 'task'),
    [completed]
  );

  const visibleUrgent = activeFilter === 'today' ? todayOnly : urgent;
  const urgentGroups = useMemo(
    () => groupByNaturalDay(visibleUrgent, nowMs, true),
    [visibleUrgent, nowMs]
  );
  const futureGroups = useMemo(() => groupByNaturalDay(future, nowMs, false), [future, nowMs]);

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = quickTodoText.trim();
    if (!clean) return;
    onQuickAddTodo(clean);
    setQuickTodoText('');
  };

  if (items.length === 0) {
    return (
      <section className="m3-empty-card">
        <div className="m3-empty-icon">
          <Sparkles size={26} />
        </div>
        <div className="m3-empty-title">还没有事项</div>
        <p className="m3-empty-desc">
          点击右下角「投递」，随手打字或分享截图，AI 会自动提取地点、一句话总结和截止时间并排好日程。
        </p>
        <button type="button" className="m3-btn-filled" onClick={onOpenCapture}>
          投递第一条事项
        </button>
      </section>
    );
  }

  const isTodoView = activeFilter === 'todo';
  const showUrgent =
    activeFilter === 'all' || activeFilter === 'today' || activeFilter === 'three_days';
  const showFuture = activeFilter === 'all' || activeFilter === 'future';
  const showUnscheduledInAll = activeFilter === 'all';

  const noMatch = isTodoView
    ? unifiedTodos.total === 0
    : (showUrgent ? visibleUrgent.length : 0) +
        (showFuture ? future.length : 0) +
        (showUnscheduledInAll ? unscheduled.length : 0) ===
      0;

  return (
    <div className="m3-timeline">
      {allTags.length > 0 && (
        <div className="m3-tag-strip h-scroll" role="tablist" aria-label="按标签筛选">
          <button
            type="button"
            className={`m3-tag-pill ${selectedTag === null ? 'active' : ''}`}
            onClick={() => onSelectTag(null)}
          >
            全部标签
          </button>
          {allTags.map((tag) => (
            <button
              key={tag}
              type="button"
              className={`m3-tag-pill ${selectedTag === tag ? 'active' : ''}`}
              onClick={() => onSelectTag(selectedTag === tag ? null : tag)}
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      {/* Quick Inline Add Bar inside Unified Todo View (Google Tasks style) */}
      {isTodoView && (
        <form className="m3-quick-todo-bar" onSubmit={handleQuickAddSubmit}>
          <Plus size={18} className="m3-quick-todo-icon" />
          <input
            type="text"
            className="m3-quick-todo-input"
            placeholder="快速记一条待办，回车直接入库…"
            value={quickTodoText}
            onChange={(e) => setQuickTodoText(e.target.value)}
          />
          {quickTodoText.trim() && (
            <button type="submit" className="m3-quick-todo-submit">
              添加
            </button>
          )}
        </form>
      )}

      {noMatch && (
        <div className="m3-quiet-card">
          {searchQuery
            ? `没有找到包含「${searchQuery}」的活跃事项`
            : activeFilter === 'today'
              ? '今日暂无待处理事项，节奏很从容'
              : activeFilter === 'three_days'
                ? '未来 3 个自然日内暂无紧迫事项'
                : activeFilter === 'future'
                  ? '暂无 3 日之后的排期事项'
                  : '所有待办任务都已清空'}
        </div>
      )}

      {/* ================= UNIFIED TODO VIEW (All Tasks Connected) ================= */}
      {isTodoView && (
        <>
          {unifiedTodos.overdue.length > 0 && (
            <section className="m3-section">
              <div className="m3-section-head tone-overdue">
                <span className="m3-section-badge">已逾期任务</span>
                <span className="m3-section-sub">需优先完成</span>
                <span className="m3-section-count">{unifiedTodos.overdue.length}</span>
              </div>
              <div className="m3-card-list">
                {unifiedTodos.overdue.map((item) => (
                  <ItemCard
                    key={item.id}
                    item={item}
                    sourceIntake={
                      item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined
                    }
                    showDateInRightCol
                    onToggleDone={onToggleDone}
                    onOpenDetail={onOpenDetail}
                  />
                ))}
              </div>
            </section>
          )}

          {unifiedTodos.scheduled.length > 0 && (
            <section className="m3-section">
              <div className="m3-section-head tone-primary">
                <span className="m3-section-badge">已排期任务</span>
                <span className="m3-section-sub">按截止时间排序 · 与首页联动</span>
                <span className="m3-section-count">{unifiedTodos.scheduled.length}</span>
              </div>
              <div className="m3-card-list">
                {unifiedTodos.scheduled.map((item) => (
                  <ItemCard
                    key={item.id}
                    item={item}
                    sourceIntake={
                      item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined
                    }
                    showDateInRightCol
                    onToggleDone={onToggleDone}
                    onOpenDetail={onOpenDetail}
                  />
                ))}
              </div>
            </section>
          )}

          {unifiedTodos.flexible.length > 0 && (
            <section className="m3-section">
              <div className="m3-section-head tone-muted">
                <span className="m3-section-badge">随时待办</span>
                <span className="m3-section-sub">无固定截止时间</span>
                <span className="m3-section-count">{unifiedTodos.flexible.length}</span>
              </div>
              <div className="m3-card-list">
                {unifiedTodos.flexible.map((item) => (
                  <ItemCard
                    key={item.id}
                    item={item}
                    sourceIntake={
                      item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined
                    }
                    onToggleDone={onToggleDone}
                    onOpenDetail={onOpenDetail}
                  />
                ))}
              </div>
            </section>
          )}

          {completedTasks.length > 0 && (
            <section className="m3-section">
              <button
                type="button"
                className="m3-completed-toggle"
                onClick={() => setShowCompleted((v) => !v)}
              >
                {showCompleted ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <span>已完成任务</span>
                <span className="m3-section-count">{completedTasks.length}</span>
              </button>
              {showCompleted && (
                <div className="m3-card-list">
                  {completedTasks.map((item) => (
                    <ItemCard
                      key={item.id}
                      item={item}
                      sourceIntake={
                        item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined
                      }
                      onToggleDone={onToggleDone}
                      onOpenDetail={onOpenDetail}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* ================= CHRONOLOGICAL NATURAL-DAY TIMELINE ================= */}
      {!isTodoView && showUrgent &&
        urgentGroups.map((group) => (
          <section key={group.meta.key} className="m3-section">
            <div className={`m3-section-head tone-${group.meta.tone}`}>
              <span className="m3-section-badge">{group.meta.badge}</span>
              <span className="m3-section-sub">{group.meta.dateText}</span>
              <span className="m3-section-count">{group.items.length}</span>
            </div>
            <div className="m3-card-list">
              {group.items.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  sourceIntake={
                    item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined
                  }
                  showDateInRightCol={group.meta.tone === 'overdue'}
                  onToggleDone={onToggleDone}
                  onOpenDetail={onOpenDetail}
                />
              ))}
            </div>
          </section>
        ))}

      {!isTodoView && showFuture && futureGroups.length > 0 && (
        <>
          {activeFilter === 'all' && urgentGroups.length > 0 && (
            <div className="m3-divider-caption">未来排期 · 3日之后</div>
          )}
          {futureGroups.map((group) => (
            <section key={group.meta.key} className="m3-section">
              <div className="m3-section-head tone-future">
                <span className="m3-section-badge">{group.meta.dateText}</span>
                <span className="m3-section-sub">{group.meta.badge}</span>
                <span className="m3-section-count">{group.items.length}</span>
              </div>
              <div className="m3-card-list">
                {group.items.map((item) => (
                  <ItemCard
                    key={item.id}
                    item={item}
                    sourceIntake={
                      item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined
                    }
                    onToggleDone={onToggleDone}
                    onOpenDetail={onOpenDetail}
                  />
                ))}
              </div>
            </section>
          ))}
        </>
      )}

      {!isTodoView && showUnscheduledInAll && unscheduled.length > 0 && (
        <section className="m3-section">
          <div className="m3-section-head tone-muted">
            <span className="m3-section-badge">随时待办</span>
            <span className="m3-section-sub">无固定日期</span>
            <span className="m3-section-count">{unscheduled.length}</span>
          </div>
          <div className="m3-card-list">
            {unscheduled.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                sourceIntake={item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined}
                onToggleDone={onToggleDone}
                onOpenDetail={onOpenDetail}
              />
            ))}
          </div>
        </section>
      )}

      {/* Collapsible Completed Footer */}
      {activeFilter === 'all' && completed.length > 0 && (
        <section className="m3-section">
          <button
            type="button"
            className="m3-completed-toggle"
            onClick={() => setShowCompleted((v) => !v)}
          >
            {showCompleted ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span>已完成与已过日程</span>
            <span className="m3-section-count">{completed.length}</span>
          </button>
          {showCompleted && (
            <div className="m3-card-list">
              {completed.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  sourceIntake={
                    item.sourceIntakeId ? intakeMap.get(item.sourceIntakeId) : undefined
                  }
                  onToggleDone={onToggleDone}
                  onOpenDetail={onOpenDetail}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
