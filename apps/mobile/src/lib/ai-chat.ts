import {
  classifyItemBucket,
  createId,
  type AppSettings,
  type ChatFileAttachment,
  type ChatMessage,
  type DsPendingAction,
  type IntakeAttachment,
  type Item,
  type SchoolQueryKind,
  type UserProfile,
} from '@shixiang/shared';
import { formatItemTimeDisplay } from './format';
import { querySchoolViaBridge } from './school';

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface ApiToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

type ApiMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ApiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface DsToolExecutors {
  createItem?: (input: {
    kind: Item['kind'];
    title: string;
    location?: string;
    summary?: string;
    notes?: string;
    dueAt?: string | null;
    startAt?: string | null;
    endAt?: string | null;
    tags?: string[];
  }) => { id: string; title: string };
  updateItem?: (
    itemId: string,
    patch: Partial<
      Pick<Item, 'title' | 'status' | 'location' | 'summary' | 'notes' | 'dueAt' | 'startAt' | 'tags'>
    >
  ) => { ok: boolean; message: string };
  deleteItem?: (itemId: string) => { ok: boolean; message: string };
  dispatchToPcDsh?: (input: {
    title: string;
    prompt: string;
  }) => Promise<{ ok: boolean; message: string }>;
}

const DS_AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'open_webpage',
      description:
        '联网打开并读取任意网页的正文内容（支持动态渲染网页转 Markdown）。当用户提供网址、让你打开某个网页查看信息、或需要读取搜索结果详情时使用。',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: '要打开的完整网页 URL，例如 https://example.com',
          },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        '实时联网搜索最新网页、新闻、公告、文档、官网入口或资料。需要查实时信息或用户未给出具体网址时先调用此工具。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '简洁精准的搜索关键词',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_school_info',
      description:
        '通过电脑端岱宗盒子 (dzhz) 只读实时查询西安交通大学校园教务与思源学堂信息：课表(schedule)、考试安排(exams)、思源学堂作业DDL(homework)、成绩(grades)、校园通知(notices)、空闲教室(emptyrooms)。当用户询问学校课程、考试时间考场、思源作业截止、成绩或教室时直接调用。',
      parameters: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['schedule', 'exams', 'homework', 'grades', 'notices', 'emptyrooms'],
            description: '要查询的校园信息类别',
          },
          keyword: {
            type: 'string',
            description: '可选筛选关键词（如课程名、学期、教学楼）',
          },
        },
        required: ['kind'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_item',
      description:
        '向用户提议在「事项清单」创建一条新的待办任务或日程活动（生成待确认卡片，需用户点击确认后才真正写入）。仅在用户明确需要记下来或安排事项时调用。',
      parameters: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['task', 'event'],
            description: 'task 表示待办任务（带截止时间或随时待办），event 表示日程活动/会议/课程',
          },
          title: { type: 'string', description: '简洁明确的事项标题' },
          location: { type: 'string', description: '地点或平台（如 教三201、腾讯会议、MOOC）' },
          summary: {
            type: 'string',
            description: 'AI总结简化版（严格8-20字内，不重复标题/时间/地点，只写最核心提醒，直接完整显示在卡片）',
          },
          notes: { type: 'string', description: '原文详细版（保留完整原始通知、具体要求、链接与细节）' },
          dueAt: {
            type: 'string',
            description: 'ISO 8601 带时区时间（如 2026-12-25T23:59:00+08:00），task 截止时间',
          },
          startAt: {
            type: 'string',
            description: 'ISO 8601 带时区时间，event 开始时间',
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: '1-3 个简短分类标签',
          },
        },
        required: ['kind', 'title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_item',
      description:
        '向用户提议修改某条已有事项（生成待确认卡片，需用户点击确认后才生效）。必须使用上方清单中提供的 itemId。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { type: 'string', description: '要修改的事项 ID（如 item_xxx）' },
          title: { type: 'string' },
          status: { type: 'string', enum: ['active', 'done'] },
          location: { type: 'string' },
          summary: { type: 'string', description: 'AI总结简化版（8-20字内，完整显示在卡片）' },
          notes: { type: 'string', description: '原文详细版' },
          dueAt: { type: 'string', nullable: true },
          startAt: { type: 'string', nullable: true },
          tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['itemId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_item',
      description: '当用户明确要求删除某条已有事项时，生成删除确认卡片等待用户确认。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { type: 'string', description: '要删除的事项 ID' },
        },
        required: ['itemId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'dispatch_to_pc_dsh',
      description:
        '向用户提议将电脑端操作（如电脑浏览器登录交互、读写本地电脑文件、执行脚本）派单给电脑版 DSH（不会自动派发，而是生成待确认卡片，等用户点击确认后才真正发给电脑）。不要在用户未要求操作电脑时随意调用。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '简短派单标题（15字以内）' },
          prompt: { type: 'string', description: '给电脑版 DSH 的完整明确执行要求' },
        },
        required: ['title', 'prompt'],
      },
    },
  },
];

function resolveTargetItem(existingItems: Item[], rawId: string, fallbackTitle?: string): Item | undefined {
  const cleaned = rawId.trim().replace(/^\[?id\s*:\s*/i, '').replace(/\]$/, '').trim();
  if (cleaned) {
    const byId = existingItems.find((i) => i.id === cleaned);
    if (byId) return byId;
  }
  const needle = (fallbackTitle?.trim() || cleaned).toLowerCase();
  if (!needle) return undefined;
  const activeExact = existingItems.find(
    (i) => i.status === 'active' && i.title.trim().toLowerCase() === needle
  );
  if (activeExact) return activeExact;
  const anyExact = existingItems.find((i) => i.title.trim().toLowerCase() === needle);
  if (anyExact) return anyExact;
  const partialMatches = existingItems.filter(
    (i) => i.status === 'active' && i.title.toLowerCase().includes(needle)
  );
  if (partialMatches.length === 1) return partialMatches[0];
  return undefined;
}

function buildActiveItemsContext(items: Item[]): string {
  const nowMs = Date.now();
  const active = items.filter((i) => i.status === 'active');
  if (active.length === 0) return '（用户当前清单为空）';

  const lines = active.slice(0, 45).map((item) => {
    const bucket = classifyItemBucket(item, nowMs);
    const time = formatItemTimeDisplay(item, nowMs);
    const loc = item.location ? ` | 地点: ${item.location}` : '';
    const tags = item.tags.length ? ` [${item.tags.join(', ')}]` : '';
    const notes = item.notes ? ` | 备注: ${item.notes.slice(0, 80)}` : '';
    return `- [id:${item.id}] (${bucket}) [${item.kind === 'event' ? '日程' : '任务'}] ${item.title} | ${
      time.hasTime ? `${time.dayTag} (${time.exactText})` : '无期限'
    }${loc}${tags}${notes}`;
  });
  return lines.join('\n');
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/[)）\]】。，,]+$/, '');
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.slice(0, 32);
  }
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function createAbortError(): Error {
  const err = new Error('已手动终止任务');
  err.name = 'AbortError';
  return err;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 16_000,
  externalSignal?: AbortSignal
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw createAbortError();
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (externalSignal?.aborted) {
      throw createAbortError();
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function openWebpage(
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ ok: boolean; url: string; content: string }> {
  if (signal?.aborted) throw createAbortError();
  const url = normalizeUrl(rawUrl);
  // 1) Primary: Jina Reader (renders JS pages into clean Markdown with CORS enabled)
  try {
    const readerUrl = `https://r.jina.ai/${url}`;
    const res = await fetchWithTimeout(
      readerUrl,
      {
        headers: {
          Accept: 'text/plain',
          'X-Return-Format': 'markdown',
        },
      },
      18_000,
      signal
    );
    if (res.ok) {
      const text = (await res.text()).trim();
      if (text.length > 40) {
        return {
          ok: true,
          url,
          content: text.slice(0, 9000),
        };
      }
    }
  } catch (err) {
    if (signal?.aborted) throw createAbortError();
    void err;
    // fall through to direct fetch
  }

  if (signal?.aborted) throw createAbortError();

  // 2) Fallback: Direct fetch + HTML strip
  try {
    const res = await fetchWithTimeout(url, { method: 'GET' }, 12_000, signal);
    if (res.ok) {
      const raw = await res.text();
      const cleaned = raw.includes('<html') || raw.includes('<body') ? stripHtmlToText(raw) : raw.trim();
      if (cleaned.length > 20) {
        return {
          ok: true,
          url,
          content: cleaned.slice(0, 8000),
        };
      }
    }
    return {
      ok: false,
      url,
      content: `网页直接抓取返回 HTTP ${res.status}。如该网站需要登录态或有防爬限制，建议改用 dispatch_to_pc_dsh 交给电脑版 DSH 打开访问。`,
    };
  } catch (err) {
    if (signal?.aborted) throw createAbortError();
    return {
      ok: false,
      url,
      content: `手机端无法直接读取该网页（${err instanceof Error ? err.message : String(err)}）。如该网页需要登录态或受跨域/反爬限制，可调用 dispatch_to_pc_dsh 交给电脑版 DSH 直接打开操作。`,
    };
  }
}

export async function searchWebOnline(
  query: string,
  signal?: AbortSignal
): Promise<{ ok: boolean; content: string }> {
  if (signal?.aborted) throw createAbortError();
  const cleanQuery = query.trim();
  if (!cleanQuery) return { ok: false, content: '搜索关键词为空' };

  // 1) Primary: Jina Search (CORS-friendly live web search)
  try {
    const res = await fetchWithTimeout(
      `https://s.jina.ai/${encodeURIComponent(cleanQuery)}`,
      { headers: { Accept: 'text/plain' } },
      16_000,
      signal
    );
    if (res.ok) {
      const text = (await res.text()).trim();
      if (text.length > 40) {
        return { ok: true, content: text.slice(0, 7500) };
      }
    }
  } catch {
    if (signal?.aborted) throw createAbortError();
    // fall through to DuckDuckGo + Wikipedia fallback
  }

  if (signal?.aborted) throw createAbortError();

  // 2) Fallback: DuckDuckGo Instant Answer + Chinese Wikipedia search
  const chunks: string[] = [];
  try {
    const ddgRes = await fetchWithTimeout(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`,
      {},
      8000,
      signal
    );
    if (ddgRes.ok) {
      const ddg = (await ddgRes.json()) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
      };
      if (ddg.AbstractText) {
        chunks.push(`【摘要】${ddg.Heading ?? ''}\n${ddg.AbstractText}\n${ddg.AbstractURL ?? ''}`);
      }
      const related = (ddg.RelatedTopics ?? [])
        .filter((t) => t.Text)
        .slice(0, 5)
        .map((t) => `- ${t.Text} ${t.FirstURL ? `(${t.FirstURL})` : ''}`);
      if (related.length > 0) chunks.push(`【相关结果】\n${related.join('\n')}`);
    }
  } catch {
    if (signal?.aborted) throw createAbortError();
    // ignore
  }

  if (signal?.aborted) throw createAbortError();

  try {
    const wikiRes = await fetchWithTimeout(
      `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&origin=*&srlimit=4`,
      {},
      8000,
      signal
    );
    if (wikiRes.ok) {
      const wiki = (await wikiRes.json()) as {
        query?: { search?: Array<{ title: string; snippet: string }> };
      };
      const items = (wiki.query?.search ?? []).map(
        (s) =>
          `- ${s.title}: ${stripHtmlToText(s.snippet)} (https://zh.wikipedia.org/wiki/${encodeURIComponent(s.title)})`
      );
      if (items.length > 0) chunks.push(`【百科条目】\n${items.join('\n')}`);
    }
  } catch {
    if (signal?.aborted) throw createAbortError();
    // ignore
  }

  if (chunks.length > 0) {
    return { ok: true, content: chunks.join('\n\n').slice(0, 6000) };
  }
  return {
    ok: false,
    content:
      '手机端实时搜索暂未返回结果（可能受网络或限流影响）。如需深度检索或打开特定网站，可直接调用 dispatch_to_pc_dsh 交给电脑版 DSH 执行。',
  };
}

function extractMessageText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text?: string }).text ?? '') : ''))
      .join('\n')
      .trim();
  }
  return '';
}

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"'）)】》]+/gi) ?? [];
  return [...new Set(matches.map(normalizeUrl))].slice(0, 2);
}

function formatAttachedFilesForPrompt(
  files: ChatFileAttachment[] | undefined,
  maxCharsPerFile: number
): string {
  if (!files || files.length === 0) return '';
  return files
    .map((f) => {
      const body = f.extractedText?.trim();
      if (!body) {
        return `【附件文件：${f.name}（${f.summary}）】`;
      }
      const clipped =
        body.length > maxCharsPerFile
          ? `${body.slice(0, maxCharsPerFile)}\n…（历史上下文已截断）`
          : body;
      return `【附件文件：${f.name}（${f.summary}）】\n${clipped}`;
    })
    .join('\n\n');
}

export async function sendBuiltInDsChat(params: {
  history: ChatMessage[];
  userText: string;
  attachments?: IntakeAttachment[];
  files?: ChatFileAttachment[];
  apiConfig: AppSettings['api'];
  mailboxConfig?: AppSettings['mailbox'];
  userProfile?: UserProfile;
  existingItems: Item[];
  includeTaskContext: boolean;
  toolExecutors?: DsToolExecutors;
  onProgress?: (statusText: string) => void;
  signal?: AbortSignal;
}): Promise<{ text: string; model: string; actions: string[]; pendingActions: DsPendingAction[] }> {
  const {
    history,
    userText,
    attachments = [],
    files = [],
    apiConfig,
    mailboxConfig,
    userProfile,
    existingItems,
    includeTaskContext,
    onProgress,
    signal,
  } = params;

  if (signal?.aborted) {
    throw createAbortError();
  }

  if (!apiConfig.apiKey.trim()) {
    throw new Error('请先在右上角「设置 → 内置 AI 接口」中填入 API Key');
  }

  const endpoint = `${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const model = apiConfig.model.trim() || 'deepseek-flash';
  const nowStr = new Date().toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const profileParts = [
    userProfile?.name?.trim() ? `- 姓名：${userProfile.name.trim()}` : '',
    userProfile?.studentId?.trim() ? `- 学号：${userProfile.studentId.trim()}` : '',
    userProfile?.extraInfo?.trim() ? `- 其他补充信息：\n${userProfile.extraInfo.trim()}` : '',
  ].filter(Boolean);
  const userProfileSection =
    profileParts.length > 0
      ? `\n以下是用户保存在本地的个人档案（用户发来名单、表格、PDF、考试/答辩/排班/分班安排或让你查询学校事项时，务必主动对照姓名、学号与补充信息精准筛出与用户本人相关的条目）：\n${profileParts.join('\n')}`
      : '';

  const systemPrompt = [
    '你是「Task」手机 App 内置的私人助手（DeepSeek）。',
    `当前本地时间：${nowStr}。计算「今天/明天/后天/3天内」一律按自然日（00:00-23:59）理解。`,
    '工具权限与安全准则（必须严格遵守）：',
    '1. 只读能力（open_webpage / web_search / query_school_info）可直接调用：用户发网址、查资料，或问学校课表/考试/思源作业/成绩/空教室/校园通知时，主动调用对应只读工具，给出准确结论。',
    '2. 任何写入或外部执行操作（create_item / update_item / delete_item / dispatch_to_pc_dsh）均由系统自动弹出「待确认操作卡片」保护，不会擅自执行：',
    '   - 新建事项分类准则：有明确窗口期的事项（如选课、报名、志愿填报等有开放与截止时间）请同时传 startAt 与 dueAt（系统将一键拆为开始日程 + 截止待办）；考试/会议/讲座等单次事件只建 1 个 event 日程（传 startAt，不传 dueAt）；普通作业等无窗口期任务只建 1 个 task 待办（传 dueAt，不传 startAt）。',
    '   - 当用户明确提出要新建/修改/删除事项，或明确要求交给电脑版 DSH 执行某事时，**必须立即调用对应的工具**，不要只在文字里口头询问而不调用工具（只有调用了工具，App 界面才会出现「确认执行 / 取消」卡片！）。',
    '   - 工具返回 awaiting_user_confirmation 后，在回复中简明说明方案并提示用户点击下方「确认执行」，严禁谎称已经执行完成。',
    '   - 严禁在用户没有要求操作电脑时擅自调用 dispatch_to_pc_dsh。',
    '3. 调用 update_item / delete_item 时，itemId 必须传纯 ID 字符串（例如 item_abc123，不要带 id: 前缀）。',
    '回复风格：简洁干练、结论先行、用简体中文，重点加粗或分点，附上参考链接（如有）。',
    userProfileSection,
    includeTaskContext
      ? `\n以下是用户手机端当前活跃事项清单（操作已有事项时请准确引用 id）：\n${buildActiveItemsContext(existingItems)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const recent: ApiMessage[] = history
    .filter(
      (m) =>
        m.status !== 'error' &&
        (m.text.trim().length > 0 || (m.files && m.files.length > 0))
    )
    .slice(-12)
    .map((m) => {
      const filesBlock = formatAttachedFilesForPrompt(m.files, 4000);
      const merged = [m.text.trim(), filesBlock].filter(Boolean).join('\n\n');
      return {
        role: m.role,
        content: merged,
      };
    });

  const currentFilesBlock = formatAttachedFilesForPrompt(files, 22_000);
  const combinedUserText = [
    userText.trim() ||
      (files.length > 0
        ? '请结合我的个人信息，查看并分析这些附件文件的内容：'
        : attachments.length > 0
          ? '请帮我查看并解读这些图片内容。'
          : ''),
    currentFilesBlock,
  ]
    .filter(Boolean)
    .join('\n\n');

  let userContent: string | ContentPart[];
  if (attachments.length > 0) {
    const parts: ContentPart[] = [
      {
        type: 'text',
        text: combinedUserText || '请帮我查看并解读这些图片内容。',
      },
      ...attachments.map((img): ContentPart => ({
        type: 'image_url',
        image_url: { url: img.dataUrl },
      })),
    ];
    userContent = parts;
  } else {
    userContent = combinedUserText;
  }

  const messages: ApiMessage[] = [
    { role: 'system', content: systemPrompt },
    ...recent,
    { role: 'user', content: userContent },
  ];

  const executedActions: string[] = [];
  const proposedActions: DsPendingAction[] = [];
  let resolvedModel = model;
  const MAX_TOOL_ROUNDS = 5;

  const callChatApi = async (withTools: boolean) => {
    const body: Record<string, unknown> = {
      model,
      temperature: 0.35,
      messages,
    };
    if (withTools) {
      body.tools = DS_AGENT_TOOLS;
      body.tool_choice = 'auto';
    }
    return await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiConfig.apiKey.trim()}`,
        },
        body: JSON.stringify(body),
      },
      60_000,
      signal
    );
  };

  let forceTextOnlyNext = false;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    if (signal?.aborted) throw createAbortError();
    const isFinalRound = round === MAX_TOOL_ROUNDS || forceTextOnlyNext;
    let res = await callChatApi(!isFinalRound);

    // Graceful fallback if the user's selected model (e.g. deepseek-reasoner) doesn't support `tools`
    if (round === 0 && !res.ok && (res.status === 400 || res.status === 422)) {
      const urls = extractUrlsFromText(userText);
      if (urls.length > 0) {
        onProgress?.(`正在联网打开网页 ${extractDomain(urls[0]!)}…`);
        const fetchedChunks: string[] = [];
        for (const u of urls) {
          if (signal?.aborted) throw createAbortError();
          const page = await openWebpage(u, signal);
          if (page.ok) {
            executedActions.push(`读取网页 ${extractDomain(u)}`);
            fetchedChunks.push(`【已自动读取网页：${page.url}】\n${page.content.slice(0, 6000)}`);
          }
        }
        if (fetchedChunks.length > 0) {
          const lastIdx = messages.length - 1;
          const extraText = `\n\n${fetchedChunks.join('\n\n')}`;
          const lastMsg = messages[lastIdx];
          if (lastMsg && lastMsg.role === 'user') {
            if (typeof lastMsg.content === 'string') {
              lastMsg.content += extraText;
            } else {
              lastMsg.content = [...lastMsg.content, { type: 'text', text: extraText }];
            }
          }
        }
      }
      if (signal?.aborted) throw createAbortError();
      onProgress?.('正在生成回复…');
      res = await callChatApi(false);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`API 请求失败 (${res.status}): ${errText.slice(0, 220)}`);
    }

    const data = (await res.json()) as {
      model?: string;
      choices?: Array<{
        message?: {
          content?: string | Array<{ text?: string }> | null;
          tool_calls?: ApiToolCall[];
        };
      }>;
    };

    resolvedModel = data.model || resolvedModel;
    const msg = data.choices?.[0]?.message;
    const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

    if (toolCalls.length === 0 || isFinalRound) {
      const text =
        extractMessageText(msg?.content) ||
        (proposedActions.length > 0
          ? '已为你准备好以下待确认操作，请核对后点击下方「确认执行」或「取消」：'
          : '');
      if (!text) {
        throw new Error('模型返回为空，请检查模型名称与接口配置');
      }
      return {
        text,
        model: resolvedModel,
        actions: executedActions,
        pendingActions: proposedActions,
      };
    }

    // Record assistant tool-call turn
    messages.push({
      role: 'assistant',
      content: typeof msg?.content === 'string' ? msg.content : null,
      tool_calls: toolCalls,
    });

    let ranReadOnlyToolInRound = false;
    let proposedInRound = false;

    // Execute every tool call requested by DS
    for (const tc of toolCalls) {
      if (signal?.aborted) throw createAbortError();
      const fnName = tc.function?.name ?? '';
      let args: Record<string, unknown> = {};
      try {
        args = tc.function?.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
      } catch {
        args = {};
      }

      let toolOutput = '';

      if (fnName === 'open_webpage') {
        ranReadOnlyToolInRound = true;
        const rawUrl = String(args.url ?? '').trim();
        const domain = extractDomain(normalizeUrl(rawUrl));
        onProgress?.(`正在联网打开网页 ${domain}…`);
        const page = await openWebpage(rawUrl, signal);
        if (page.ok) {
          executedActions.push(`打开网页 ${domain}`);
        }
        toolOutput = page.ok
          ? `已成功打开 ${page.url}，网页内容如下：\n\n${page.content}`
          : page.content;
      } else if (fnName === 'web_search') {
        ranReadOnlyToolInRound = true;
        const q = String(args.query ?? '').trim();
        onProgress?.(`正在联网搜索「${q.slice(0, 18)}」…`);
        const sr = await searchWebOnline(q, signal);
        if (sr.ok) {
          executedActions.push(`联网搜索「${q.slice(0, 14)}」`);
        }
        toolOutput = sr.content;
      } else if (fnName === 'query_school_info') {
        ranReadOnlyToolInRound = true;
        const kindRaw = String(args.kind ?? 'homework');
        const kindLabels: Record<SchoolQueryKind, string> = {
          schedule: '本学期课表',
          exams: '考试安排',
          homework: '思源作业',
          grades: '教务成绩',
          notices: '校园通知',
          emptyrooms: '空闲教室',
        };
        const kind: SchoolQueryKind = kindRaw in kindLabels ? (kindRaw as SchoolQueryKind) : 'homework';
        const keyword = String(args.keyword ?? '').trim();
        onProgress?.(`正在查询学校${kindLabels[kind]}…`);
        if (!mailboxConfig) {
          toolOutput = '手机端未配置电脑连接，请先在「设置 → 电脑 DSH 连接」配对并开启「校园教务（岱宗盒子）」。';
        } else {
          try {
            const res = await querySchoolViaBridge(mailboxConfig, kind, keyword, signal);
            if (res.ok) {
              executedActions.push(`查询学校·${kindLabels[kind]}`);
            }
            toolOutput = res.summary;
          } catch (err) {
            if (signal?.aborted) throw createAbortError();
            toolOutput = `查询学校${kindLabels[kind]}失败：${err instanceof Error ? err.message : String(err)}。请确认电脑已运行桥接与岱宗盒子服务并在「设置 → 校园教务」中登录。`;
          }
        }
      } else if (fnName === 'create_item') {
        const title = String(args.title ?? '').trim();
        const kind = args.kind === 'event' ? 'event' : 'task';
        if (!title) {
          toolOutput = '提议失败：缺少事项标题';
        } else {
          proposedInRound = true;
          const startStr = typeof args.startAt === 'string' && args.startAt.trim() ? args.startAt.trim() : null;
          const dueStr = typeof args.dueAt === 'string' && args.dueAt.trim() ? args.dueAt.trim() : null;
          const startMs = startStr ? Date.parse(startStr) : Number.NaN;
          const dueMs = dueStr ? Date.parse(dueStr) : Number.NaN;
          const isDualWindow =
            !Number.isNaN(startMs) && !Number.isNaN(dueMs) && Math.abs(dueMs - startMs) >= 60_000;
          const locText = typeof args.location === 'string' && args.location.trim() ? ` · ${args.location.trim()}` : '';
          const timeLines = isDualWindow
            ? `\n开始（日程）：${startStr!.replace('T', ' ').slice(0, 16)}\n截止（待办）：${dueStr!.replace('T', ' ').slice(0, 16)}`
            : startStr
              ? `\n开始：${startStr.replace('T', ' ').slice(0, 16)}`
              : dueStr
                ? `\n截止：${dueStr.replace('T', ' ').slice(0, 16)}`
                : '';
          proposedActions.push({
            id: createId('act'),
            type: 'create_item',
            label: isDualWindow
              ? '新建双节点（开始日程 + 截止待办）'
              : kind === 'event'
                ? '新建日程'
                : '新建待办',
            summary: `${title}${locText}${timeLines}`,
            status: 'pending',
            payload: {
              kind,
              title,
              location: typeof args.location === 'string' ? args.location : undefined,
              summary: typeof args.summary === 'string' ? args.summary : undefined,
              notes: typeof args.notes === 'string' ? args.notes : undefined,
              dueAt: dueStr,
              startAt: startStr,
              tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
            },
          });
          toolOutput = JSON.stringify({
            ok: true,
            status: 'awaiting_user_confirmation',
            message: `已生成「新建事项：${title}」待确认卡片，尚未落库，请询问用户是否点击下方「确认执行」。`,
          });
        }
      } else if (fnName === 'update_item') {
        const rawItemId = String(args.itemId ?? '').trim();
        const target = resolveTargetItem(
          existingItems,
          rawItemId,
          typeof args.title === 'string' ? args.title : undefined
        );
        if (!target) {
          toolOutput = JSON.stringify({ ok: false, message: `未找到 ID 为 ${rawItemId} 的事项` });
        } else {
          proposedInRound = true;
          const patch: Record<string, unknown> = {};
          const changeHints: string[] = [];
          if (typeof args.title === 'string') {
            patch.title = args.title;
            changeHints.push(`标题改为「${args.title}」`);
          }
          if (args.status === 'active' || args.status === 'done') {
            patch.status = args.status;
            changeHints.push(args.status === 'done' ? '标记为已完成' : '恢复为进行中');
          }
          if (typeof args.location === 'string') {
            patch.location = args.location;
            changeHints.push(`地点：${args.location}`);
          }
          if (typeof args.summary === 'string') {
            patch.summary = args.summary;
            changeHints.push('更新简化总结');
          }
          if (typeof args.notes === 'string') {
            patch.notes = args.notes;
            changeHints.push('更新原文详细版');
          }
          if (args.dueAt === null || typeof args.dueAt === 'string') {
            patch.dueAt = args.dueAt;
            changeHints.push(args.dueAt ? `截止时间改为 ${args.dueAt.replace('T', ' ').slice(0, 16)}` : '清除截止时间');
          }
          if (args.startAt === null || typeof args.startAt === 'string') {
            patch.startAt = args.startAt;
            changeHints.push(args.startAt ? `开始时间改为 ${args.startAt.replace('T', ' ').slice(0, 16)}` : '清除开始时间');
          }
          if (Array.isArray(args.tags)) {
            patch.tags = args.tags.map(String);
            changeHints.push('更新标签');
          }
          proposedActions.push({
            id: createId('act'),
            type: 'update_item',
            label: '修改事项',
            summary: `「${target.title}」：${changeHints.join('、') || '更新字段'}`,
            status: 'pending',
            payload: { itemId: target.id, patch },
          });
          toolOutput = JSON.stringify({
            ok: true,
            status: 'awaiting_user_confirmation',
            message: `已生成「修改事项：${target.title}」待确认卡片，尚未执行，请请用户点击下方「确认执行」。`,
          });
        }
      } else if (fnName === 'delete_item') {
        const rawItemId = String(args.itemId ?? '').trim();
        const target = resolveTargetItem(existingItems, rawItemId);
        if (!target) {
          toolOutput = JSON.stringify({ ok: false, message: `未找到 ID 为 ${rawItemId} 的事项` });
        } else {
          proposedInRound = true;
          proposedActions.push({
            id: createId('act'),
            type: 'delete_item',
            label: '删除事项',
            summary: `将永久移除事项「${target.title}」`,
            status: 'pending',
            payload: { itemId: target.id },
          });
          toolOutput = JSON.stringify({
            ok: true,
            status: 'awaiting_user_confirmation',
            message: `已生成「删除事项：${target.title}」待确认卡片，尚未删除，请向用户确认后再由其点击确认按钮。`,
          });
        }
      } else if (fnName === 'dispatch_to_pc_dsh') {
        proposedInRound = true;
        const title = String(args.title ?? '远程执行任务').trim();
        const prompt = String(args.prompt ?? userText).trim();
        proposedActions.push({
          id: createId('act'),
          type: 'dispatch_to_pc_dsh',
          label: '派单给电脑版 DSH',
          summary: `${title}\n指令：${prompt.slice(0, 120)}${prompt.length > 120 ? '…' : ''}`,
          status: 'pending',
          payload: { title, prompt },
        });
        toolOutput = JSON.stringify({
          ok: true,
          status: 'awaiting_user_confirmation',
          message: `已生成「派单给电脑版 DSH：${title}」待确认卡片，尚未向电脑发送。请说明将交给电脑执行的任务，并请用户点击下方「确认执行」。`,
        });
      } else {
        toolOutput = `工具 ${fnName} 当前未启用`;
      }

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: toolOutput,
      });
    }

    // If this round only proposed user-approval actions, finish cleanly with a text explanation next round
    if (proposedInRound && !ranReadOnlyToolInRound) {
      forceTextOnlyNext = true;
    }

    onProgress?.('正在整理结果…');
  }

  throw new Error('工具调用轮次已达上限，请精简问题后重试');
}

export async function testApiConnection(apiConfig: AppSettings['api']): Promise<{
  ok: boolean;
  latencyMs: number;
  model: string;
  reply?: string;
  error?: string;
}> {
  const started = performance.now();
  const model = apiConfig.model.trim() || 'deepseek-flash';
  if (!apiConfig.baseUrl.trim() || !apiConfig.apiKey.trim()) {
    return {
      ok: false,
      latencyMs: 0,
      model,
      error: '请先填写 API Base URL 和 API Key',
    };
  }
  try {
    const endpoint = `${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiConfig.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 16,
        temperature: 0,
        messages: [{ role: 'user', content: '请只回复 OK' }],
      }),
    });
    const latencyMs = Math.round(performance.now() - started);
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        latencyMs,
        model,
        error: `HTTP ${res.status}: ${errText.slice(0, 180)}`,
      };
    }
    const data = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = data.choices?.[0]?.message?.content?.trim() || 'OK';
    return {
      ok: true,
      latencyMs,
      model: data.model || model,
      reply: reply.slice(0, 40),
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      model,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
