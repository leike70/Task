import {
  AlertCircle,
  Check,
  Clock,
  Flame,
  Image as ImageIcon,
  Link2,
  MapPin,
  Sparkles,
} from 'lucide-react';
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

const HIGH_STAKES_RE =
  /考试|期中|期末|测验|答辩|面试|选课|抢课|报名|志愿|截止|ddl|汇报|演讲|比赛|竞赛|体检|缴费|注册|签字|审核/i;

const REMINDER_NOTE_RE =
  /带|携带|准考证|校园卡|身份证|座号|考场|注意|务必|必须|不要忘|提前|提交|上传|密码|会议号|腾讯会议|链接/i;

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
  const isTomorrow = !isDone && !overdue && dayDiff === 1;
  const isHighStakes =
    !isDone &&
    (HIGH_STAKES_RE.test(item.title) ||
      item.tags.some((t) => HIGH_STAKES_RE.test(t)) ||
      Boolean(item.linkedItemId));

  const hasImportantSummary = Boolean(
    summary && (overdue || isImminent || isToday || isHighStakes || REMINDER_NOTE_RE.test(summary))
  );

  // Determine clear visual urgency tier so critical reminders pop immediately
  const urgencyClass = isDone
    ? 'tier-done'
    : overdue
      ? 'tier-overdue'
      : isImminent || isToday
        ? 'tier-today'
        : isHighStakes || isTomorrow
          ? 'tier-important'
          : 'tier-calm';

  // Prominent top eyebrow badge for overdue / imminent / today / high-stakes items
  let alertBadge: { tone: 'overdue' | 'imminent' | 'today' | 'important'; text: string } | null =
    null;
  if (!isDone) {
    if (overdue) {
      alertBadge = {
        tone: 'overdue',
        text: timeInfo.dayTag || '已逾期',
      };
    } else if (isImminent) {
      alertBadge = {
        tone: 'imminent',
        text: `${formatImminentCountdown(diffMs)}${item.kind === 'event' ? '开始' : '截止'}`,
      };
    } else if (isToday) {
      alertBadge = {
        tone: 'today',
        text: item.kind === 'event' ? '今日日程' : '今日截止',
      };
    } else if (isHighStakes) {
      alertBadge = {
        tone: 'important',
        text: item.linkedItemId
          ? item.kind === 'event'
            ? '窗口开启'
            : '窗口截止'
          : isTomorrow
            ? '明日重要'
            : '重要提醒',
      };
    }
  }

  const endClock = item.kind === 'event' && item.endAt ? formatTimeClock(item.endAt) : '';
  const showEndRange = Boolean(endClock && endClock !== timeInfo.clock && !showDateInRightCol);

  const timeToneClass = isDone
    ? 'muted'
    : overdue
      ? 'overdue'
      : isImminent || isToday
        ? 'today'
        : isHighStakes || item.kind === 'event' || isTomorrow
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
      className={`m3-item-card ${urgencyClass} ${isDone ? 'is-done' : ''} ${
        overdue && !isDone ? 'is-overdue' : ''
      } ${item.kind === 'event' ? 'is-event' : 'is-task'}`}
    >
      {/* Left Anchor: Precision Checkbox for Tasks, Luminous Vertical Pillar for Events */}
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

      {/* Main Content Area: Contrast-Driven Luxury Hierarchy */}
      <div className="m3-card-body">
        <button
          type="button"
          className="m3-card-tapzone"
          onClick={() => onOpenDetail(item)}
        >
          <div className="m3-card-top">
            <div className="m3-card-title-col">
              {alertBadge && (
                <div className={`m3-alert-eyebrow tone-${alertBadge.tone}`}>
                  {alertBadge.tone === 'overdue' ? (
                    <AlertCircle size={11.5} strokeWidth={2.5} />
                  ) : alertBadge.tone === 'imminent' || alertBadge.tone === 'today' ? (
                    <Flame size={11.5} strokeWidth={2.4} />
                  ) : (
                    <span className="m3-eyebrow-dot" aria-hidden="true" />
                  )}
                  <span>{alertBadge.text}</span>
                </div>
              )}
              <div className="m3-card-title">{item.title}</div>
            </div>

            {timeInfo.hasTime ? (
              <div className={`m3-time-anchor tone-${timeToneClass}`}>
                <span className="m3-time-clock">{timeInfo.clock}</span>
                <span className="m3-time-sub">
                  <span className="m3-time-sub-text">{dateSubText}</span>
                </span>
              </div>
            ) : (
              <div className="m3-time-anchor tone-muted is-anytime">
                <span className="m3-time-anytime">随时</span>
              </div>
            )}
          </div>

          {summary && (
            <p className={`m3-summary-text ${hasImportantSummary ? 'is-callout' : ''}`}>
              {summary}
            </p>
          )}

          {hasMetaLine && (
            <div className="m3-card-meta-line">
              {location && (
                <span className="m3-meta-chip is-location">
                  <MapPin size={14.5} strokeWidth={2.4} />
                  <span>{location}</span>
                </span>
              )}
              {timeInfo.dualCompactLabel && (
                <span className="m3-meta-chip is-dual">
                  <Clock size={14} strokeWidth={2.4} />
                  <span>{timeInfo.dualCompactLabel}</span>
                </span>
              )}
              {item.linkedItemId && (
                <span className="m3-meta-outline-chip">
                  <Link2 size={12.5} strokeWidth={2.3} />
                  <span>{item.kind === 'event' ? '关联截止待办' : '关联开始日程'}</span>
                </span>
              )}
            </div>
          )}
        </button>

        {/* Quiet Typographic Metadata Footnote */}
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
