import { Calendar, Check, Clock, Image as ImageIcon, MapPin, Sparkles } from 'lucide-react';
import { getPrimaryTimestamp, isItemOverdue, type Intake, type Item } from '@shixiang/shared';
import { extractItemHighlights, formatItemTimeDisplay } from '../lib/format';

interface ItemCardProps {
  item: Item;
  sourceIntake?: Intake;
  showDateInRightCol?: boolean;
  onToggleDone: (id: string) => void;
  onOpenDetail: (item: Item) => void;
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
  if (ts !== null) {
    const d = new Date(ts);
    shortDate = `${d.getMonth() + 1}月${d.getDate()}日`;
    compactDate = `${d.getMonth() + 1}/${d.getDate()}`;
  }

  const timeToneClass = isDone
    ? 'muted'
    : overdue
      ? 'overdue'
      : timeInfo.tone === 'today'
        ? 'today'
        : item.kind === 'event' || timeInfo.tone === 'tomorrow'
          ? 'primary'
          : 'muted';

  const hasFooterMeta = Boolean(
    item.tags.length > 0 || hasImages || item.isNew || item.dshSessionId
  );

  return (
    <article
      className={`m3-item-card ${isDone ? 'is-done' : ''} ${
        overdue && !isDone ? 'is-overdue' : ''
      } ${item.kind === 'event' ? 'is-event' : 'is-task'}`}
    >
      {/* Left Comfortable Touch Target: Checkbox for Tasks, Calendar Pill for Events */}
      <div className="m3-card-leading">
        {item.kind === 'task' ? (
          <button
            type="button"
            className={`m3-checkbox-hit ${isDone ? 'checked' : ''} ${overdue && !isDone ? 'overdue' : ''}`}
            onClick={() => onToggleDone(item.id)}
            aria-label={isDone ? `取消完成 ${item.title}` : `标记完成 ${item.title}`}
          >
            <span className="m3-checkbox-circle">
              <Check size={14} strokeWidth={3} />
            </span>
          </button>
        ) : (
          <div className="m3-event-badge-icon" aria-label="日程">
            <Calendar size={16} strokeWidth={2.2} />
          </div>
        )}
      </div>

      {/* Main Content Area: Spacious Title + Dedicated Key Info (Location & Summary) + Right Time Pill */}
      <div className="m3-card-body">
        <button
          type="button"
          className="m3-card-tapzone"
          onClick={() => onOpenDetail(item)}
        >
          <div className="m3-card-top">
            <div className="m3-card-title-col">
              <div className="m3-card-title">{item.title}</div>
            </div>

            {timeInfo.hasTime ? (
              <div className={`m3-time-pill tone-${timeToneClass}`}>
                <span className="m3-time-pill-clock">{timeInfo.clock}</span>
                <span className="m3-time-pill-date">
                  {overdue
                    ? timeInfo.dayTag.replace('已', '').replace(/\s+/g, '')
                    : showDateInRightCol
                      ? timeInfo.tone === 'today' || timeInfo.tone === 'tomorrow' || timeInfo.tone === 'soon'
                        ? `${compactDate} ${timeInfo.dayTag}`
                        : shortDate
                      : shortDate}
                </span>
              </div>
            ) : (
              <div className="m3-time-pill tone-muted">
                <Clock size={12} />
                <span className="m3-time-pill-date">随时</span>
              </div>
            )}
          </div>

          {/* Dedicated Key Info Zone: Dual Time Hint + Location Chip + Full 2-Line One-Sentence Summary */}
          {(timeInfo.dualCompactLabel || location || summary) && (
            <div className="m3-key-info-box">
              {(timeInfo.dualCompactLabel || location) && (
                <div className="m3-key-info-pills">
                  {timeInfo.dualCompactLabel && (
                    <div className="m3-dual-time-chip">
                      <Clock size={12} strokeWidth={2.2} />
                      <span>{timeInfo.dualCompactLabel}</span>
                    </div>
                  )}
                  {location && (
                    <div className="m3-location-chip">
                      <MapPin size={13} strokeWidth={2.2} />
                      <span>{location}</span>
                    </div>
                  )}
                </div>
              )}
              {summary && <p className="m3-summary-text">{summary}</p>}
            </div>
          )}
        </button>

        {/* Quiet Metadata Footer (Only rendered when tags/image/new/dsh exist) */}
        {hasFooterMeta && (
          <div className="m3-card-footer">
            <div className="m3-card-chips">
              {item.tags.slice(0, 3).map((tag) => (
                <span key={tag} className="m3-mini-tag">
                  #{tag}
                </span>
              ))}
              {hasImages && (
                <span className="m3-mini-tag has-icon" title="包含原始截图">
                  <ImageIcon size={11} />
                  原图
                </span>
              )}
              {item.isNew && (
                <span className="m3-mini-tag new">
                  <Sparkles size={10} />
                  {item.source === 'dsh_dispatch' ? 'DSH回写' : '新入库'}
                </span>
              )}
              {item.dshSessionId && <span className="m3-mini-tag ai">已关联DSH</span>}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
