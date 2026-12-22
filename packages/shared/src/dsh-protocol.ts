import type { DispatchArtifact, DispatchRecord, DispatchResult, ExtractedItemCandidate } from './types.ts';
import { parseIntakeResponse } from './intake-prompt.ts';

export const DSH_RESULT_FENCE = 'shixiang-result-json';

export function buildDshExecutionPrompt(
  dispatch: Pick<DispatchRecord, 'kind' | 'title' | 'prompt' | 'existingItemsSummary'> & {
    permission?: DispatchRecord['permission'];
  },
  savedAttachmentPaths: string[]
): string {
  const nowIso = new Date().toISOString();
  const isFullPrivilege = dispatch.permission !== 'restricted';
  const privilegeSection = isFullPrivilege
    ? [
        '【执行权限与能力授权】',
        '- 你当前运行在用户的 Windows 电脑上，已获得最高自主执行权限（danger-full-access，无需向用户二次确认）。',
        '- 你可以直接联网搜索（web_search）、读取任意网页（web_fetch / curl / PowerShell Invoke-WebRequest）、运行 PowerShell/Python/Node 脚本、读写电脑本地文件（包括桌面、文档、下载目录与工作区），以及按需打开或自动化控制本地浏览器（如 Start-Process 打开网页或使用 Playwright/浏览器工具）直接替用户完成任务。',
        '- 请优先一步到位直接把事办成，不要只给步骤让用户自己点；遇到需要登录态或验证码等确实无法自动完成的环节，再明确告知具体卡点。',
        '',
      ].join('\n')
    : '【执行权限】当前为受限安全工作区模式，可联网查询并在工作目录内读写文件。\n';

  const attachmentSection =
    savedAttachmentPaths.length > 0
      ? `\n已落盘的手机端附件图片路径（请按需读取查看）：\n${savedAttachmentPaths.map((p) => `- ${p}`).join('\n')}\n`
      : '';

  const existingSection = dispatch.existingItemsSummary
    ? `\n用户手机端当前已有活跃事项（如需更新截止时间请填写对应 matchedItemId）：\n${dispatch.existingItemsSummary}\n`
    : '';

  if (dispatch.kind === 'chat') {
    return `你正在通过「事项清单」手机 App 的聊天窗口与用户直接对话（电脑端 DSH 实时代理）。
当前时间：${nowIso}
${privilegeSection}${attachmentSection}${existingSection}
用户发来的消息：
${dispatch.prompt}

请用清晰、自然、直接的中文回复用户并按需在电脑端直接执行操作（包括联网查网页、打开网页、处理本地文件等）。如果你生成了本地文件或需要帮用户新增/修改事项，请在回复最末尾附加一个 \`\`\`${DSH_RESULT_FENCE} JSON 块（纯闲聊或问答无须修改事项时，extractedChanges 填 []，artifacts 填 []）：

\`\`\`${DSH_RESULT_FENCE}
{
  "summary": "1-2句简明摘要",
  "artifacts": [],
  "extractedChanges": []
}
\`\`\``;
  }

  return `你正在响应来自用户手机端「事项清单」App 的远程派单。
当前时间：${nowIso}
派单类型：${dispatch.kind}
派单标题：${dispatch.title}
${privilegeSection}${attachmentSection}${existingSection}
用户具体要求：
${dispatch.prompt}

执行完毕后，请先用简洁中文给出执行结果说明；然后在回复的最末尾**必须**附加一个用 \`\`\`${DSH_RESULT_FENCE} 包裹的 JSON 块，供手机 App 自动回写到首页事项清单（若本次没有产生需要写回的新增/更新事项，extractedChanges 填 []）：

\`\`\`${DSH_RESULT_FENCE}
{
  "summary": "给手机端展示的简明结果摘要（1-3句话）",
  "artifacts": [
    { "label": "产物说明", "path": "电脑上的绝对文件路径" }
  ],
  "extractedChanges": [
    {
      "action": "create",
      "matchedItemId": null,
      "kind": "task",
      "title": "事项标题",
      "notes": "补充说明",
      "dueAt": "2026-12-25T23:59:00+08:00",
      "startAt": null,
      "endAt": null,
      "tags": ["学业/MOOC"],
      "confidence": "high",
      "timeAmbiguous": false,
      "conflictReason": ""
    }
  ]
}
\`\`\``;
}

export function parseDshExecutionResult(rawOutput: string, sessionId?: string): DispatchResult {
  const regex = new RegExp('```' + DSH_RESULT_FENCE + '\\s*([\\s\\S]*?)```', 'i');
  const match = rawOutput.match(regex);
  const cleanText = rawOutput.replace(regex, '').trim();

  if (!match?.[1]) {
    return {
      summary: cleanText.slice(0, 500) || 'DSH 已完成执行（未返回结构化回写块）',
      sessionId,
      artifacts: [],
      extractedChanges: [],
      rawOutputPreview: cleanText.slice(0, 4000),
    };
  }

  try {
    const parsed = JSON.parse(match[1].trim()) as {
      summary?: unknown;
      artifacts?: unknown;
      extractedChanges?: unknown;
    };
    const artifacts: DispatchArtifact[] = Array.isArray(parsed.artifacts)
      ? parsed.artifacts
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .map((a) => ({
            label: typeof a.label === 'string' ? a.label : '产物文件',
            path: typeof a.path === 'string' ? a.path : '',
          }))
          .filter((a) => a.path.length > 0)
      : [];

    let extractedChanges: ExtractedItemCandidate[] = [];
    if (Array.isArray(parsed.extractedChanges)) {
      extractedChanges = parseIntakeResponse(JSON.stringify({ items: parsed.extractedChanges }));
    }

    return {
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : cleanText.slice(0, 500) || '已完成执行',
      sessionId,
      artifacts,
      extractedChanges,
      rawOutputPreview: cleanText.slice(0, 4000),
    };
  } catch {
    return {
      summary: cleanText.slice(0, 500) || 'DSH 已执行完成（结构化 JSON 解析降级）',
      sessionId,
      artifacts: [],
      extractedChanges: [],
      rawOutputPreview: rawOutput.slice(0, 4000),
    };
  }
}
