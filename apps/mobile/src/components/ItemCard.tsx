import { Check, Clock, Image as ImageIcon, Link2, MapPin, Sparkles } from 'lucide-react';
import {
  getCalendarDayDiff,
  getPrimaryTimestamp,
  isItemOverdue,
  type Intake,
  type Item,
} from '@shixiang/shared';
import { extractItemHighlights, formatItemTimeDisplay, formatTimeClock } from '../lib/format';

interface ItemCardProps {
  item: Item;
  sourceIntake?: Intake;
  showDateInRightCol?: boolean;
  onToggleDone: (id: string) => void;
  onOpenDetail: (item: Item) => void;
}

function formatImminentCountdown(diffMs: number): string {
  const mins = Math.max(1, Math.round(diffMs / 60_000));
  if (mins < 60) return `${mins}分钟后`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins >= 15 ? `${hours}小时${remMins}分后` : `${hours}小时后`;
}

export function ItemCard({
  item,
  sourceIntake,
  showDateInRightCol = false,
  onToggleDone,
  onOpenDetail,
}: ItemCardProps) {
  const nowMs = Date.now();
  const overdue = isItemOverdue(item, nowMs);
  const isDone = item.status === 'done';
  const timeInfo = formatItemTimeDisplay(item, nowMs);
  const ts = getPrimaryTimestamp(item);
  const hasImages = Boolean(sourceIntake && sourceIntake.attachments.length > 0);
  const { location, summary } = extractItemHighlights(item);

  let shortDate = '';
  let compactDate = '';
  let diffMs = Number.POSITIVE_INFINITY;
  let dayDiff = Number.POSITIVE_INFINITY;
  if (ts !== null) {
    const d = new Date(ts);
    shortDate = `${d.getMonth() + 1}月${d.getDate()}日`;
    compactDate = `${d.getMonth() + 1}/${d.getDate()}`;
    diffMs = ts - nowMs;
    dayDiff = getCalendarDayDiff(ts, nowMs);
  }

  const isImminent = !isDone && !overdue && diffMs > 0 && diffMs <= 3 * 60 * 60 * 1000;
  const isToday = !isDone && !overdue && dayDiff === 0;

  const endClock = item.kind === 'event' && item.endAt ? formatTimeClock(item.endAt) : '';
  const timeClockText =
    endClock && endClock !== timeInfo.clock ? `${timeInfo.clock}–${endClock}` : timeInfo.clock;

  // Clean, zero-redundancy date/urgency label right beside the large clock
  let timeContextLabel = '';
  if (timeInfo.hasTime) {
    if (overdue) {
      timeContextLabel = timeInfo.dayTag.replace(/\s+/g, '');
    } else if (isImminent) {
      timeContextLabel = formatImminentCountdown(diffMs);
    } else if (showDateInRightCol) {
      timeContextLabel =
        timeInfo.tone === 'today' || timeInfo.tone === 'tomorrow'
          ? `${compactDate} ${timeInfo.dayTag}`
          : shortDate;
    } else if (isToday) {
      timeContextLabel = item.kind === 'event' ? '今天' : '今日截止';
    } else if (dayDiff === 1) {
      timeContextLabel = '明天';
    } else {
      timeContextLabel = shortDate;
    }
  }

  const stateTone = isDone
    ? 'done'
    : overdue
      ? 'overdue'
      : isImminent || isToday
        ? 'today'
        : item.kind === 'event'
          ? 'event'
          : 'calm';

  const hasSubRow = Boolean(
    timeInfo.dualCompactLabel ||
      item.linkedItemId ||
      item.tags.length > 0 ||
      hasImages ||
      item.isNew ||
      item.dshSessionId
  );

  return (
    <article
      className={`m3-item-card state-${stateTone} ${isDone ? 'is-done' : ''} ${
        overdue && !isDone ? 'is-overdue' : ''
      } ${item.kind === 'event' ? 'is-event' : 'is-task'}`}
    >
      {/* 1. Top Hero Strip: Prominent Time (Left) & Location (Right) — Zero Clash with Title */}
      {(timeInfo.hasTime || location) && (
        <div
          className="m3-card-hero-bar"
          onClick={() => onOpenDetail(item)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenDetail(item);
            }
          }}
        >
          <div className="m3-hero-time-group">
            {timeInfo.hasTime ? (
              <>
                <span className="m3-hero-clock">{timeClockText}</span>
                {timeContextLabel && <span className="m3-hero-day">{timeContextLabel}</span>}
              </>
            ) : (
              <span className="m3-hero-anytime">随时待办</span>
            )}
          </div>

          {location && (
            <span className="m3-hero-loc" title={location}>
              <MapPin size={13.5} strokeWidth={2.3} />
              <span>{location}</span>
            </span>
          )}
        </div>
      )}

      {/* 2. Main Row: Full-Width Title + Crisp Checkbox/Pillar + Full Concise AI Summary */}
      <div className="m3-card-main-row">
        <div className="m3-card-leading">
          {item.kind === 'task' ? (
            <button
              type="button"
              className={`m3-checkbox-hit ${isDone ? 'checked' : ''} ${
                overdue && !isDone ? 'overdue' : ''
              } ${isToday || isImminent ? 'urgent' : ''}`}
              onClick={() => onToggleDone(item.id)}
              aria-label={isDone ? `取消完成 ${item.title}` : `标记完成 ${item.title}`}
            >
              <span className="m3-checkbox-circle">
                <Check size={12.5} strokeWidth={3} />
              </span>
            </button>
          ) : (
            <div className="m3-event-pillar-wrap" aria-label="日程">
              <span className="m3-event-pillar" />
            </div>
          )}
        </div>

        <button
          type="button"
          className="m3-card-content-btn"
          onClick={() => onOpenDetail(item)}
        >
          <div className="m3-card-title-row">
            <div className="m3-card-title">{item.title}</div>
            {!timeInfo.hasTime && !location && <span className="m3-inline-anytime">随时</span>}
          </div>

          {summary && <p className="m3-summary-text">{summary}</p>}

          {hasSubRow && (
            <div className="m3-card-sub-meta">
              {timeInfo.dualCompactLabel && (
                <span className="m3-sub-chip is-accent">
                  <Clock size={11.5} strokeWidth={2.2} />
                  <span>{timeInfo.dualCompactLabel}</span>
                </span>
              )}
              {item.linkedItemId && (
                <span className="m3-sub-chip is-link">
                  <Link2 size={11.5} strokeWidth={2.2} />
                  <span>{item.kind === 'event' ? '关联截止待办' : '关联开始日程'}</span>
                </span>
              )}
              {item.tags.slice(0, 2).map((tag) => (
                <span key={tag} className="m3-quiet-tag">
                  #{tag}
                </span>
              ))}
              {hasImages && (
                <span className="m3-quiet-tag has-icon" title="包含原始截图">
                  <ImageIcon size={11} strokeWidth={2} />
                  原图
                </span>
              )}
              {item.isNew && (
                <span className="m3-quiet-tag is-new">
                  <Sparkles size={10.5} strokeWidth={2.2} />
                  {item.source === 'dsh_dispatch' ? 'DSH' : '新'}
                </span>
              )}
              {item.dshSessionId && <span className="m3-quiet-tag">DSH</span>}
            </div>
          )}
        </button>
      </div>
    </article>
  );
}
