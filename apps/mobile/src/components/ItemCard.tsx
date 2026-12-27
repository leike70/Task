import { Check, Clock, Image as ImageIcon, Link2, MapPin, Sparkles } from 'lucide-react';
import { getPrimaryTimestamp, isItemOverdue, type Intake, type Item } from '@shixiang/shared';
import { extractItemHighlights, formatItemTimeDisplay, formatTimeClock } from '../lib/format';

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

  const endClock = item.kind === 'event' && item.endAt ? formatTimeClock(item.endAt) : '';
  const showEndRange = Boolean(endClock && endClock !== timeInfo.clock && !showDateInRightCol);

  const timeToneClass = isDone
    ? 'muted'
    : overdue
      ? 'overdue'
      : timeInfo.tone === 'today'
        ? 'today'
        : item.kind === 'event' || timeInfo.tone === 'tomorrow'
          ? 'primary'
          : 'muted';

  const dateSubText = overdue
    ? timeInfo.dayTag.replace('已', '').replace(/\s+/g, '')
    : showDateInRightCol
      ? timeInfo.tone === 'today' || timeInfo.tone === 'tomorrow' || timeInfo.tone === 'soon'
        ? `${compactDate} ${timeInfo.dayTag}`
        : shortDate
      : showEndRange
        ? `至 ${endClock}`
        : timeInfo.tone === 'today' || timeInfo.tone === 'tomorrow'
          ? timeInfo.dayTag
          : shortDate;

  const hasMetaLine = Boolean(location || timeInfo.dualCompactLabel || item.linkedItemId);
  const hasQuietFooter = Boolean(
    item.tags.length > 0 || hasImages || item.isNew || item.dshSessionId
  );

  return (
    <article
      className={`m3-item-card ${isDone ? 'is-done' : ''} ${
        overdue && !isDone ? 'is-overdue' : ''
      } ${item.kind === 'event' ? 'is-event' : 'is-task'}`}
    >
      {/* Left Minimal Anchor: Precision Checkbox for Tasks, Architectural Light Pillar for Events */}
      <div className="m3-card-leading">
        {item.kind === 'task' ? (
          <button
            type="button"
            className={`m3-checkbox-hit ${isDone ? 'checked' : ''} ${
              overdue && !isDone ? 'overdue' : ''
            }`}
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

      {/* Main Content Area: Swiss-Precision Typography & Airy Hierarchy */}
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
              <div className={`m3-time-anchor tone-${timeToneClass}`}>
                <span className="m3-time-clock">{timeInfo.clock}</span>
                <span className="m3-time-sub">
                  {(timeToneClass === 'overdue' || timeToneClass === 'today') && (
                    <span className="m3-time-dot" aria-hidden="true" />
                  )}
                  <span className="m3-time-sub-text">{dateSubText}</span>
                </span>
              </div>
            ) : (
              <div className="m3-time-anchor tone-muted">
                <span className="m3-time-anytime">随时</span>
              </div>
            )}
          </div>

          {summary && <p className="m3-summary-text">{summary}</p>}

          {hasMetaLine && (
            <div className="m3-card-meta-line">
              {location && (
                <span className="m3-meta-inline is-location">
                  <MapPin size={12} strokeWidth={2.1} />
                  <span>{location}</span>
                </span>
              )}
              {location && timeInfo.dualCompactLabel && (
                <span className="m3-meta-dot" aria-hidden="true">
                  ·
                </span>
              )}
              {timeInfo.dualCompactLabel && (
                <span className="m3-meta-inline is-dual">
                  <Clock size={11.5} strokeWidth={2.1} />
                  <span>{timeInfo.dualCompactLabel}</span>
                </span>
              )}
              {item.linkedItemId && (
                <span className="m3-meta-outline-chip">
                  <Link2 size={11} strokeWidth={2.2} />
                  <span>{item.kind === 'event' ? '关联截止待办' : '关联开始日程'}</span>
                </span>
              )}
            </div>
          )}
        </button>

        {/* Ultra-Quiet Metadata Line (No Heavy Dividers or Loud Color Pills) */}
        {hasQuietFooter && (
          <div className="m3-card-quiet-meta">
            {item.tags.slice(0, 3).map((tag) => (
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
                {item.source === 'dsh_dispatch' ? 'DSH回写' : '新入库'}
              </span>
            )}
            {item.dshSessionId && <span className="m3-quiet-tag is-ai">DSH</span>}
          </div>
        )}
      </div>
    </article>
  );
}
