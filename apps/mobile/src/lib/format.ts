import {
  getCalendarDayDiff,
  getPrimaryTimestamp,
  isItemOverdue,
  type Item,
} from '@shixiang/shared';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function formatHeaderDate(now = new Date()): {
  eyebrow: string;
  year: number;
  month: number;
  day: number;
  monthDay: string;
  weekday: string;
  clock: string;
  greeting: string;
} {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const weekday = WEEKDAYS[now.getDay()] ?? '';
  const hour = now.getHours();
  const clock = `${String(hour).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const greeting =
    hour < 6 ? '夜深了' : hour < 12 ? '上午好' : hour < 18 ? '下午好' : '晚上好';
  return {
    eyebrow: `${year}年${month}月${day}日 · ${weekday}`,
    year,
    month,
    day,
    monthDay: `${month}月${day}日`,
    weekday,
    clock,
    greeting,
  };
}

export function formatTimeClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatExactDateTime(ts: number, nowMs = Date.now()): string {
  const d = new Date(ts);
  const now = new Date(nowMs);
  const clock = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const weekday = WEEKDAYS[d.getDay()] ?? '';
  const yearPrefix = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}年` : '';
  return `${yearPrefix}${d.getMonth() + 1}月${d.getDate()}日 ${weekday} · ${clock}`;
}

export interface DateGroupMeta {
  key: string;
  badge: string;
  dateText: string;
  tone: 'overdue' | 'today' | 'tomorrow' | 'soon' | 'future';
}

export function getDateGroupMeta(iso: string, nowMs = Date.now(), isOverdueGroup = false): DateGroupMeta {
  if (isOverdueGroup) {
    return {
      key: 'overdue',
      badge: '已逾期',
      dateText: '需尽快处理',
      tone: 'overdue',
    };
  }
  const d = new Date(iso);
  const now = new Date(nowMs);
  const diffDays = getCalendarDayDiff(d.getTime(), nowMs);
  const yearPrefix = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}年` : '';
  const dateText = `${yearPrefix}${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS[d.getDay()] ?? ''}`;
  const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

  if (diffDays === 0) return { key, badge: '今天', dateText, tone: 'today' };
  if (diffDays === 1) return { key, badge: '明天', dateText, tone: 'tomorrow' };
  if (diffDays === 2) return { key, badge: '后天', dateText, tone: 'soon' };
  if (diffDays === 3) return { key, badge: '3天后', dateText, tone: 'soon' };
  if (diffDays < 0) return { key, badge: `逾期${Math.abs(diffDays)}天`, dateText, tone: 'overdue' };
  return { key, badge: `${diffDays}天后`, dateText, tone: 'future' };
}

export function formatDateGroupTitle(iso: string, nowMs = Date.now()): string {
  const meta = getDateGroupMeta(iso, nowMs);
  return `${meta.badge} · ${meta.dateText}`;
}

export interface ItemTimeDisplay {
  hasTime: boolean;
  exactText: string;
  dayTag: string;
  clock: string;
  tone: 'overdue' | 'today' | 'tomorrow' | 'soon' | 'future' | 'none';
  hasDualTimes?: boolean;
  startExactText?: string;
  dueExactText?: string;
  dualCompactLabel?: string;
}

export function formatItemTimeDisplay(item: Item, nowMs = Date.now()): ItemTimeDisplay {
  const startMs = item.startAt ? Date.parse(item.startAt) : Number.NaN;
  const dueMs = item.dueAt ? Date.parse(item.dueAt) : Number.NaN;
  const hasValidStart = !Number.isNaN(startMs);
  const hasValidDue = !Number.isNaN(dueMs);
  const hasDualTimes = hasValidStart && hasValidDue && Math.abs(dueMs - startMs) >= 60_000;

  const startExactText = hasValidStart ? formatExactDateTime(startMs, nowMs) : undefined;
  const dueExactText = hasValidDue ? formatExactDateTime(dueMs, nowMs) : undefined;

  let dualCompactLabel: string | undefined;
  if (hasDualTimes) {
    const sDate = new Date(startMs);
    const dDate = new Date(dueMs);
    const sameDay =
      sDate.getFullYear() === dDate.getFullYear() &&
      sDate.getMonth() === dDate.getMonth() &&
      sDate.getDate() === dDate.getDate();
    const sClock = formatTimeClock(item.startAt!);
    const dClock = formatTimeClock(item.dueAt!);
    dualCompactLabel = sameDay
      ? `开始 ${sClock} · 截止 ${dClock}`
      : `始 ${sDate.getMonth() + 1}/${sDate.getDate()} ${sClock} · 止 ${dDate.getMonth() + 1}/${dDate.getDate()} ${dClock}`;
  }

  const ts = getPrimaryTimestamp(item);
  if (ts === null) {
    return {
      hasTime: false,
      exactText: '无固定日期',
      dayTag: '无期限',
      clock: '',
      tone: 'none',
    };
  }

  const d = new Date(ts);
  const clock = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const endClock = item.endAt ? formatTimeClock(item.endAt) : '';
  const exactBase = formatExactDateTime(ts, nowMs);
  const exactText = endClock && item.kind === 'event' ? `${exactBase}–${endClock}` : exactBase;
  const diffDays = getCalendarDayDiff(ts, nowMs);

  const extra = { hasDualTimes, startExactText, dueExactText, dualCompactLabel };

  if (isItemOverdue(item, nowMs)) {
    const dayTag = diffDays < 0 ? `已逾期 ${Math.abs(diffDays)} 天` : '已逾期（今日）';
    return { hasTime: true, exactText, dayTag, clock, tone: 'overdue', ...extra };
  }

  if (diffDays < 0) {
    return { hasTime: true, exactText, dayTag: `${Math.abs(diffDays)}天前`, clock, tone: 'future', ...extra };
  }
  if (diffDays === 0) {
    return { hasTime: true, exactText, dayTag: '今天', clock, tone: 'today', ...extra };
  }
  if (diffDays === 1) {
    return { hasTime: true, exactText, dayTag: '明天', clock, tone: 'tomorrow', ...extra };
  }
  if (diffDays === 2) {
    return { hasTime: true, exactText, dayTag: '后天', clock, tone: 'soon', ...extra };
  }
  if (diffDays === 3) {
    return { hasTime: true, exactText, dayTag: '3天后', clock, tone: 'soon', ...extra };
  }
  return { hasTime: true, exactText, dayTag: `${diffDays}天后`, clock, tone: 'future', ...extra };
}

export function formatRelativeBadge(item: Item, nowMs = Date.now()): string {
  const info = formatItemTimeDisplay(item, nowMs);
  if (!info.hasTime) return '无期限';
  return `${info.dayTag} · ${info.exactText}`;
}

export function maskSecret(value?: string): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return '未填写';
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}••••`;
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function extractHostLabel(url?: string): string {
  const trimmed = url?.trim() ?? '';
  if (!trimmed) return '未填写';
  try {
    return new URL(trimmed).host;
  } catch {
    return trimmed.slice(0, 32);
  }
}

export function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

export function fromDatetimeLocalValue(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export interface ItemHighlights {
  location?: string;
  summary?: string;
}

const EXPLICIT_LOCATION_RE = /(?:地点|位置|教室|场所|会议室|平台)\s*[:：]\s*([^\n，,。；;]+)/;
const IMPLICIT_LOCATION_RE =
  /(腾讯会议\s*[\d\- ]{0,16}|Zoom\s*[\d\- ]{0,14}|飞书会议|钉钉会议|中国大学\s*MOOC|超星学习通|学习通|雨课堂|智慧树|MOOC|(?:主楼|教[一二三四五六七八九十\d]|教学楼|实验楼|逸夫楼|图书馆|报告厅|礼堂|办公楼|体育馆|科技楼|信息楼|综合楼|[A-Z]\d?楼)[A-Za-z0-9\-#室层楼]{0,10})/;

function compactCardSummary(text?: string, title?: string): string | undefined {
  const cleaned = text?.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  if (title && cleaned === title.trim()) return undefined;
  // Extract the sharpest short phrase so legacy items also stay concise and fully readable on cards
  const firstClause = cleaned
    .split(/[。！？\n；;]/)
    .map((s) => s.trim())
    .find((s) => s.length >= 4);
  const target = firstClause && cleaned.length > 28 ? firstClause : cleaned;
  if (target.length <= 28) return target;
  return `${target.slice(0, 26).trimEnd()}…`;
}

/**
 * Extracts key scannable highlights (location/platform + concise AI summary) for an item card.
 * Prefers explicit item.summary (AI concise version); falls back gracefully to shortened legacy notes.
 */
export function extractItemHighlights(
  item: Pick<Item, 'title' | 'location' | 'summary' | 'notes'>
): ItemHighlights {
  const rawNotes = item.notes?.trim() ?? '';
  const explicitSummary = item.summary?.replace(/\s+/g, ' ').trim();
  const explicitLoc = item.location?.trim();

  const pickSummary = (fallbackText?: string) => {
    if (explicitSummary) {
      return explicitSummary === item.title.trim() ? undefined : explicitSummary;
    }
    return compactCardSummary(fallbackText, item.title);
  };

  if (explicitLoc) {
    return {
      location: explicitLoc,
      summary: pickSummary(rawNotes),
    };
  }
  if (!rawNotes) {
    const titleLoc = item.title.match(IMPLICIT_LOCATION_RE)?.[1]?.trim();
    return { location: titleLoc || undefined, summary: pickSummary(undefined) };
  }

  const explicitMatch = rawNotes.match(EXPLICIT_LOCATION_RE);
  if (explicitMatch?.[1]) {
    const loc = explicitMatch[1].trim();
    const cleaned = rawNotes
      .replace(explicitMatch[0], '')
      .replace(/^[\s，,。；;·|/]+/, '')
      .replace(/[\s，,。；;·|/]+$/, '')
      .trim();
    return {
      location: loc,
      summary: pickSummary(cleaned),
    };
  }

  const implicitMatch = rawNotes.match(IMPLICIT_LOCATION_RE);
  if (implicitMatch?.[1]) {
    const loc = implicitMatch[1].trim();
    const remainder = rawNotes === loc ? undefined : rawNotes;
    return { location: loc, summary: pickSummary(remainder) };
  }

  return { summary: pickSummary(rawNotes) };
}
