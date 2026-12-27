import type {
  ExtractedItemCandidate,
  HomeBucket,
  Item,
  ItemSource,
  PendingReview,
  PendingReviewReason,
} from './types.ts';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Returns the signed difference in local natural calendar days:
 * 0 = today, 1 = tomorrow, 2 = day after tomorrow, -1 = yesterday.
 */
export function getCalendarDayDiff(targetMs: number, nowMs = Date.now()): number {
  const now = new Date(nowMs);
  const target = new Date(targetMs);
  const startNow = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  return Math.round((startTarget - startNow) / MS_PER_DAY);
}

export function getPrimaryTimestamp(item: Pick<Item, 'kind' | 'dueAt' | 'startAt' | 'endAt'>): number | null {
  const iso = item.kind === 'event' ? item.startAt ?? item.dueAt : item.dueAt ?? item.startAt;
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

export function isEventExpired(item: Pick<Item, 'kind' | 'status' | 'startAt' | 'endAt' | 'dueAt'>, nowMs: number): boolean {
  if (item.kind !== 'event' || item.status !== 'active') return false;
  const endIso = item.endAt ?? item.startAt ?? item.dueAt;
  if (!endIso) return false;
  const endMs = Date.parse(endIso);
  if (Number.isNaN(endMs)) return false;
  // Events without explicit endAt stay active for 2 hours after startAt before naturally archiving
  const effectiveEnd = item.endAt ? endMs : endMs + 2 * 60 * 60 * 1000;
  return effectiveEnd < nowMs;
}

export function isItemOverdue(item: Pick<Item, 'kind' | 'status' | 'dueAt' | 'startAt'>, nowMs: number): boolean {
  if (item.status !== 'active' || item.kind !== 'task') return false;
  const target = getPrimaryTimestamp(item);
  return target !== null && target < nowMs;
}

/**
 * Classifies an item into the 3 home buckets per domain model (strictly by natural calendar day):
 * - urgent: overdue tasks + items scheduled/due today or within the next 3 natural calendar days (diffDays <= 3)
 * - future: items scheduled/due more than 3 natural calendar days away (diffDays > 3)
 * - unscheduled: tasks/events without a date
 * - completed: done/archived items or naturally expired events
 */
export function classifyItemBucket(item: Item, nowMs = Date.now()): HomeBucket {
  if (item.status === 'done' || item.status === 'archived') {
    return 'completed';
  }
  if (isEventExpired(item, nowMs)) {
    return 'completed';
  }
  const target = getPrimaryTimestamp(item);
  if (target === null) {
    return 'unscheduled';
  }
  if (isItemOverdue(item, nowMs) || getCalendarDayDiff(target, nowMs) <= 3) {
    return 'urgent';
  }
  return 'future';
}

export function sortItemsForBucket(items: Item[], bucket: HomeBucket, nowMs = Date.now()): Item[] {
  return [...items].sort((a, b) => {
    if (bucket === 'urgent') {
      const aOverdue = isItemOverdue(a, nowMs) ? 0 : 1;
      const bOverdue = isItemOverdue(b, nowMs) ? 0 : 1;
      if (aOverdue !== bOverdue) return aOverdue - bOverdue;
      const aTs = getPrimaryTimestamp(a) ?? Number.MAX_SAFE_INTEGER;
      const bTs = getPrimaryTimestamp(b) ?? Number.MAX_SAFE_INTEGER;
      return aTs - bTs;
    }
    if (bucket === 'future') {
      const aTs = getPrimaryTimestamp(a) ?? Number.MAX_SAFE_INTEGER;
      const bTs = getPrimaryTimestamp(b) ?? Number.MAX_SAFE_INTEGER;
      return aTs - bTs;
    }
    if (bucket === 'completed') {
      const aDone = Date.parse(a.completedAt ?? a.updatedAt);
      const bDone = Date.parse(b.completedAt ?? b.updatedAt);
      return bDone - aDone;
    }
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}

function normalizeTitle(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\-_.,，。！？!?:：()（）【】[\]「」《》]/g, '');
}

export function findSimilarActiveItem(title: string, existingItems: Item[]): Item | undefined {
  const norm = normalizeTitle(title);
  if (norm.length < 2) return undefined;
  return existingItems.find((item) => {
    if (item.status !== 'active') return false;
    const other = normalizeTitle(item.title);
    if (!other) return false;
    if (norm === other) return true;
    const shorter = norm.length <= other.length ? norm : other;
    const longer = norm.length > other.length ? norm : other;
    return shorter.length >= 4 && longer.includes(shorter);
  });
}

export interface ReconcileOutput {
  itemsToCreate: Item[];
  pendingReviews: PendingReview[];
}

export function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Applies the unified intake/dispatch write-back rule:
 * - High-confidence new items without duplicates or ambiguous time auto-commit to Home.
 * - Updates to existing items, suspected duplicates, or ambiguous/low-confidence items become PendingReviews.
 */
export function reconcileCandidates(params: {
  candidates: ExtractedItemCandidate[];
  existingItems: Item[];
  source: ItemSource;
  sourceType: 'intake' | 'dispatch';
  sourceId: string;
  dshSessionId?: string;
  nowIso?: string;
  /** When true, candidates with both explicit startAt and dueAt split into a linked Start Event + Due Task */
  splitDualTimeItems?: boolean;
}): ReconcileOutput {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const itemsToCreate: Item[] = [];
  const pendingReviews: PendingReview[] = [];
  const activeExisting = params.existingItems.filter((i) => i.status === 'active');

  for (const cand of params.candidates) {
    const cleanTitle = cand.title.trim();
    if (!cleanTitle) continue;

    const cleanTags = Array.from(
      new Set((cand.tags ?? []).map((t) => t.trim()).filter(Boolean))
    ).slice(0, 4);

    const matchedById = cand.matchedItemId
      ? activeExisting.find((i) => i.id === cand.matchedItemId)
      : undefined;
    const matchedBySimilarity = matchedById ?? findSimilarActiveItem(cleanTitle, activeExisting);

    let reviewReason: PendingReviewReason | null = null;
    let summary = '';

    if (cand.action === 'update' && matchedBySimilarity) {
      reviewReason = 'conflict_update';
      summary = cand.conflictReason?.trim() || `疑似修改已有事项「${matchedBySimilarity.title}」`;
    } else if (matchedBySimilarity) {
      reviewReason = 'possible_duplicate';
      summary = cand.conflictReason?.trim() || `与已有事项「${matchedBySimilarity.title}」高度相似`;
    } else if (cand.timeAmbiguous || cand.confidence === 'low') {
      reviewReason = 'ambiguous_time';
      summary = cand.conflictReason?.trim() || '时间表达较模糊或识别置信度较低，请确认后再入库';
    }

    if (reviewReason) {
      pendingReviews.push({
        id: createId('rev'),
        reason: reviewReason,
        summary,
        proposedAction: matchedBySimilarity ? 'update' : 'create',
        targetItemId: matchedBySimilarity?.id,
        proposedPatch: {
          kind: cand.kind === 'event' ? 'event' : 'task',
          title: cleanTitle,
          location: cand.location?.trim() || undefined,
          summary: cand.summary?.trim() || undefined,
          notes: cand.notes?.trim() || undefined,
          dueAt: cand.dueAt ?? null,
          startAt: cand.startAt ?? null,
          endAt: cand.endAt ?? null,
          tags: cleanTags,
        },
        sourceType: params.sourceType,
        sourceId: params.sourceId,
        createdAt: nowIso,
      });
    } else {
      const startMs = cand.startAt ? Date.parse(cand.startAt) : Number.NaN;
      const dueMs = cand.dueAt ? Date.parse(cand.dueAt) : Number.NaN;
      const shouldSplit =
        Boolean(params.splitDualTimeItems) &&
        !Number.isNaN(startMs) &&
        !Number.isNaN(dueMs) &&
        Math.abs(dueMs - startMs) >= 60_000 &&
        !/(?:（开始）|（截止）|\(开始\)|\(截止\))$/.test(cleanTitle);

      if (shouldSplit) {
        const startId = createId('item');
        const dueId = createId('item');
        const baseFields = {
          location: cand.location?.trim() || undefined,
          summary: cand.summary?.trim() || undefined,
          notes: cand.notes?.trim() || undefined,
          tags: cleanTags,
          status: 'active' as const,
          source: params.source,
          sourceIntakeId: params.sourceType === 'intake' ? params.sourceId : undefined,
          sourceDispatchId: params.sourceType === 'dispatch' ? params.sourceId : undefined,
          dshSessionId: params.dshSessionId,
          createdAt: nowIso,
          updatedAt: nowIso,
          completedAt: null,
          isNew: true,
        };
        const startEvent: Item = {
          ...baseFields,
          id: startId,
          kind: 'event',
          title: `${cleanTitle}（开始）`,
          startAt: cand.startAt ?? null,
          dueAt: null,
          endAt: null,
          linkedItemId: dueId,
        };
        const dueTask: Item = {
          ...baseFields,
          id: dueId,
          kind: 'task',
          title: `${cleanTitle}（截止）`,
          startAt: null,
          dueAt: cand.dueAt ?? null,
          endAt: null,
          linkedItemId: startId,
        };
        itemsToCreate.push(startEvent, dueTask);
        activeExisting.push(startEvent, dueTask);
      } else {
        const item: Item = {
          id: createId('item'),
          kind: cand.kind === 'event' ? 'event' : 'task',
          title: cleanTitle,
          location: cand.location?.trim() || undefined,
          summary: cand.summary?.trim() || undefined,
          notes: cand.notes?.trim() || undefined,
          dueAt: cand.dueAt ?? null,
          startAt: cand.startAt ?? null,
          endAt: cand.endAt ?? null,
          tags: cleanTags,
          status: 'active',
          source: params.source,
          sourceIntakeId: params.sourceType === 'intake' ? params.sourceId : undefined,
          sourceDispatchId: params.sourceType === 'dispatch' ? params.sourceId : undefined,
          dshSessionId: params.dshSessionId,
          createdAt: nowIso,
          updatedAt: nowIso,
          completedAt: null,
          isNew: true,
        };
        itemsToCreate.push(item);
        activeExisting.push(item);
      }
    }
  }

  return { itemsToCreate, pendingReviews };
}
