import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyItemBucket,
  getCalendarDayDiff,
  reconcileCandidates,
  parseIntakeResponse,
  parseDshExecutionResult,
  DSH_RESULT_FENCE,
  type Item,
} from './index.ts';

const NOW = Date.parse('2026-12-22T10:00:00+08:00');

function makeItem(overrides: Partial<Item>): Item {
  return {
    id: 'item_1',
    kind: 'task',
    title: 'MOOC 第三章测验',
    tags: ['学业/MOOC'],
    status: 'active',
    source: 'intake_api',
    createdAt: '2026-12-21T10:00:00+08:00',
    updatedAt: '2026-12-21T10:00:00+08:00',
    ...overrides,
  };
}

test('classifyItemBucket splits overdue, <=3d urgent, >3d future, unscheduled, expired event', () => {
  assert.equal(
    classifyItemBucket(makeItem({ dueAt: '2026-12-21T23:59:00+08:00' }), NOW),
    'urgent'
  );
  assert.equal(
    classifyItemBucket(makeItem({ dueAt: '2026-12-24T23:59:00+08:00' }), NOW),
    'urgent'
  );
  assert.equal(
    classifyItemBucket(makeItem({ dueAt: '2026-12-28T23:59:00+08:00' }), NOW),
    'future'
  );
  assert.equal(classifyItemBucket(makeItem({ dueAt: null }), NOW), 'unscheduled');
  assert.equal(
    classifyItemBucket(
      makeItem({
        kind: 'event',
        startAt: '2026-12-22T06:00:00+08:00',
        endAt: '2026-12-22T08:00:00+08:00',
      }),
      NOW
    ),
    'completed'
  );
});

test('classifyItemBucket uses natural calendar days instead of rolling 72 hours', () => {
  const lateNight = Date.parse('2026-12-22T22:00:00+08:00');
  const day3Late = '2026-12-25T23:59:00+08:00'; // 73h59m away, still calendar day +3
  const day4Early = '2026-12-26T00:30:00+08:00'; // calendar day +4
  assert.equal(getCalendarDayDiff(Date.parse(day3Late), lateNight), 3);
  assert.equal(getCalendarDayDiff(Date.parse(day4Early), lateNight), 4);
  assert.equal(classifyItemBucket(makeItem({ dueAt: day3Late }), lateNight), 'urgent');
  assert.equal(classifyItemBucket(makeItem({ dueAt: day4Early }), lateNight), 'future');
});

test('reconcileCandidates auto-commits clean new items and gates updates/duplicates/ambiguous time', () => {
  const existing = [
    makeItem({ id: 'item_mooc', title: '周五操作系统汇报', dueAt: '2026-12-25T14:00:00+08:00' }),
  ];

  const out = reconcileCandidates({
    candidates: [
      {
        action: 'create',
        kind: 'task',
        title: '提交物理实验报告',
        dueAt: '2026-12-24T23:59:00+08:00',
        tags: ['学业'],
        confidence: 'high',
      },
      {
        action: 'update',
        matchedItemId: 'item_mooc',
        kind: 'event',
        title: '操作系统汇报',
        startAt: '2026-12-28T14:00:00+08:00',
        confidence: 'high',
        conflictReason: '群聊通知改期至下周一',
      },
      {
        action: 'create',
        kind: 'task',
        title: '下个月找导师聊选题',
        confidence: 'medium',
        timeAmbiguous: true,
        conflictReason: '未指定具体日期',
      },
    ],
    existingItems: existing,
    source: 'intake_api',
    sourceType: 'intake',
    sourceId: 'in_1',
  });

  assert.equal(out.itemsToCreate.length, 1);
  assert.equal(out.itemsToCreate[0]?.title, '提交物理实验报告');
  assert.equal(out.itemsToCreate[0]?.isNew, true);
  assert.equal(out.pendingReviews.length, 2);
  assert.equal(out.pendingReviews[0]?.reason, 'conflict_update');
  assert.equal(out.pendingReviews[0]?.targetItemId, 'item_mooc');
  assert.equal(out.pendingReviews[1]?.reason, 'ambiguous_time');
});

test('parseIntakeResponse handles think blocks and markdown json fences', () => {
  const raw = `<think>分析中...</think>\n\`\`\`json\n{"items":[{"action":"create","kind":"event","title":"高数期中考试","startAt":"2026-12-26T09:00:00+08:00","tags":["考试"],"confidence":"high"}]}\n\`\`\``;
  const items = parseIntakeResponse(raw);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.kind, 'event');
  assert.equal(items[0]?.title, '高数期中考试');
});

test('parseDshExecutionResult parses summary, artifacts, and extractedChanges', () => {
  const raw = `已在 MOOC 查到两条新截止时间。\n\n\`\`\`${DSH_RESULT_FENCE}\n{"summary":"发现 1 条新作业截止时间","artifacts":[{"label":"核查日志","path":"C:/Users/LK/.dsh/work/mooc.md"}],"extractedChanges":[{"action":"create","kind":"task","title":"MOOC 第五章作业","dueAt":"2026-12-27T23:59:00+08:00","tags":["学业/MOOC"],"confidence":"high"}]}\n\`\`\``;
  const parsed = parseDshExecutionResult(raw, 'session-abc');
  assert.equal(parsed.sessionId, 'session-abc');
  assert.equal(parsed.summary, '发现 1 条新作业截止时间');
  assert.equal(parsed.artifacts?.length, 1);
  assert.equal(parsed.extractedChanges?.length, 1);
  assert.equal(parsed.extractedChanges?.[0]?.title, 'MOOC 第五章作业');
});

test('reconcileCandidates splits dual startAt+dueAt candidate into linked Start Event and Due Task when enabled', () => {
  const out = reconcileCandidates({
    candidates: [
      {
        action: 'create',
        kind: 'task',
        title: '选课与竞赛报名',
        location: '教务系统',
        startAt: '2026-12-23T09:00:00+08:00',
        dueAt: '2026-12-28T23:59:00+08:00',
        tags: ['教务'],
        confidence: 'high',
      },
      {
        action: 'create',
        kind: 'event',
        title: '线代期末考试',
        startAt: '2026-12-24T14:00:00+08:00',
        endAt: '2026-12-24T16:00:00+08:00',
        confidence: 'high',
      },
    ],
    existingItems: [],
    source: 'intake_api',
    sourceType: 'intake',
    sourceId: 'in_dual',
    splitDualTimeItems: true,
  });

  assert.equal(out.itemsToCreate.length, 3);
  const startEvent = out.itemsToCreate[0]!;
  const dueTask = out.itemsToCreate[1]!;
  const pureExam = out.itemsToCreate[2]!;
  assert.equal(startEvent.kind, 'event');
  assert.equal(startEvent.title, '选课与竞赛报名（开始）');
  assert.equal(startEvent.startAt, '2026-12-23T09:00:00+08:00');
  assert.equal(startEvent.dueAt, null);
  assert.equal(dueTask.kind, 'task');
  assert.equal(dueTask.title, '选课与竞赛报名（截止）');
  assert.equal(dueTask.dueAt, '2026-12-28T23:59:00+08:00');
  assert.equal(dueTask.startAt, null);
  assert.equal(startEvent.linkedItemId, dueTask.id);
  assert.equal(dueTask.linkedItemId, startEvent.id);
  assert.equal(pureExam.kind, 'event');
  assert.equal(pureExam.title, '线代期末考试');
});
