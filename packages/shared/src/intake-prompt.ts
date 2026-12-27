import type { ExtractedItemCandidate, Item } from './types.ts';

export function formatExistingItemsForPrompt(items: Item[], limit = 30): string {
  const active = items.filter((i) => i.status === 'active').slice(0, limit);
  if (active.length === 0) return '（当前暂无活跃事项）';
  return active
    .map((item) => {
      const time = item.kind === 'event' ? item.startAt ?? item.dueAt : item.dueAt ?? item.startAt;
      return `- [${item.id}] (${item.kind === 'event' ? '日程' : '任务'}) ${item.title}${time ? ` | 时间: ${time}` : ''}`;
    })
    .join('\n');
}

export function buildIntakeSystemPrompt(now: Date, existingItems: Item[]): string {
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const offsetMin = -now.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const hh = String(Math.floor(Math.abs(offsetMin) / 60)).padStart(2, '0');
  const mm = String(Math.abs(offsetMin) % 60).padStart(2, '0');
  const tz = `${sign}${hh}:${mm}`;
  const localIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}T${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
    2,
    '0'
  )}:00${tz}`;

  return `你是「事项清单」的精准结构化整理引擎。用户会一次性丢给你杂乱的文字、聊天记录或一张/多张截图，请你把其中所有值得追踪的个人事项提取为严格的 JSON。

当前本地时间：${localIso}（${weekdays[now.getDay()]}）
用户现有活跃事项列表（用于识别重复或改期通知）：
${formatExistingItemsForPrompt(existingItems)}

领域规则：
1. 严格按以下三类规则区分，不要混淆：
   - **有明确窗口期的事项**（如选课、报名、抢课、志愿填报、问卷/评测/竞赛开放与截止等跨越起止节点的窗口期）：请同时填写 startAt（开放/开始时间）与 dueAt（截止时间），系统会默认一键拆为「开始日程 + 截止待办」两部分。
   - **单次时段事件**（如考试、上课、开会、讲座、面试、答辩、实验）：只设为 1 个 "event"（日程），开始时间写 startAt（结束时间写 endAt），**dueAt 必须为 null**，不要拆成两部分。
   - **普通作业 / 无窗口期任务**（如写作业、交报告、买东西、修改文档，没有开放窗口期只需截止前完成）：只设为 1 个 "task"（任务），截止时间写 dueAt，**startAt 必须为 null**。
2. 所有日期必须结合「当前本地时间」换算为带时区偏移（${tz}）的完整 ISO 8601 字符串，例如 "2026-12-25T23:59:00${tz}"。
   - 若只提到日期没提具体几点：任务默认设为当天 23:59:00${tz}，日程默认设为当天 09:00:00${tz}。
   - 若确实没有明确时间（纯无期限待办），dueAt/startAt 设为 null，timeAmbiguous 设为 false。
   - 若时间表达模糊（如“过几天”、“大概下周吧”、“待定”），将 timeAmbiguous 设为 true 并在 conflictReason 简述原因。
3. 若新素材是对「现有活跃事项」的改期、补充或高度重复：设置 action="update" 并填写 matchedItemId，以及简短的 conflictReason（例如“原周五汇报改期至下周一”）。否则 action="create"。
4. 为每条事项打 1-2 个简短中文标签（tags），如 ["学业/MOOC"]、["项目"]、["生活"]、["考试"]、["竞赛"]。
5. 尽量把「地点/线上平台」（如 "教三 201"、"腾讯会议 123-456"、"中国大学MOOC"、"学习通"）单独提取到 location 字段；同时区分以下两个文本字段：
   - summary（AI 总结简化版）：**越短越好，严格控制在 8~20 字以内**（不重复标题、时间、地点，只写最关键的一句提醒，如“带身份证和2B铅笔”、“需上传PDF签字版”、“选满2学分即可”），直接完整展示在首页卡片上，绝不啰嗦。
   - notes（原文详细版）：保留完整原始通知内容、详细要求、细则、链接或全部注意事项，供点进详情页查阅。
6. 只输出一个合法 JSON 对象，不要输出任何额外解释文字。格式：
{
  "items": [
    {
      "action": "create" | "update",
      "matchedItemId": null | "item_xxx",
      "kind": "task" | "event",
      "title": "简明清晰的标题（不超过36字）",
      "location": "地点、教室、会议室或提交平台（可选，无则省略或null）",
      "summary": "AI总结简化版：8~20字极简核心提醒（不重复标题/时间/地点，直接完整显示在卡片）",
      "notes": "原文详细版：保留完整通知原文、具体要求、材料清单与链接细节",
      "dueAt": "ISO字符串或null",
      "startAt": "ISO字符串或null",
      "endAt": "ISO字符串或null",
      "tags": ["标签1"],
      "confidence": "high" | "medium" | "low",
      "timeAmbiguous": false,
      "conflictReason": "可选说明"
    }
  ]
}`;
}

export function extractJsonObjectFromText(raw: string): unknown {
  const trimmed = raw.trim();
  // Remove optional <think>...</think> reasoning blocks from DeepSeek reasoner models
  const withoutThink = trimmed.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // Prefer fenced json block if present
  const fenceMatch = withoutThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch?.[1]?.trim() ?? withoutThink;

  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('AI 返回内容不是合法的 JSON 格式');
  }
}

export function parseIntakeResponse(rawText: string): ExtractedItemCandidate[] {
  const parsed = extractJsonObjectFromText(rawText) as { items?: unknown } | unknown[];
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : [];

  return list
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry): ExtractedItemCandidate => ({
      action: entry.action === 'update' ? 'update' : 'create',
      matchedItemId: typeof entry.matchedItemId === 'string' ? entry.matchedItemId : null,
      kind: entry.kind === 'event' ? 'event' : 'task',
      title: typeof entry.title === 'string' ? entry.title.trim() : '',
      location:
        typeof entry.location === 'string' && entry.location.trim()
          ? entry.location.trim()
          : undefined,
      summary:
        typeof entry.summary === 'string' && entry.summary.trim()
          ? entry.summary.replace(/\s+/g, ' ').trim()
          : undefined,
      notes: typeof entry.notes === 'string' && entry.notes.trim() ? entry.notes.trim() : undefined,
      dueAt: typeof entry.dueAt === 'string' && entry.dueAt.trim() ? entry.dueAt.trim() : null,
      startAt: typeof entry.startAt === 'string' && entry.startAt.trim() ? entry.startAt.trim() : null,
      endAt: typeof entry.endAt === 'string' && entry.endAt.trim() ? entry.endAt.trim() : null,
      tags: Array.isArray(entry.tags)
        ? entry.tags.filter((t): t is string => typeof t === 'string')
        : [],
      confidence:
        entry.confidence === 'low' || entry.confidence === 'medium' ? entry.confidence : 'high',
      timeAmbiguous: Boolean(entry.timeAmbiguous),
      conflictReason: typeof entry.conflictReason === 'string' ? entry.conflictReason : undefined,
    }))
    .filter((item) => item.title.length > 0);
}
