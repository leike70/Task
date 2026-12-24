import {
  buildIntakeSystemPrompt,
  parseIntakeResponse,
  type AppSettings,
  type ExtractedItemCandidate,
  type IntakeAttachment,
  type Item,
  type UserProfile,
} from '@shixiang/shared';

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

/**
 * Calls any OpenAI-compatible multimodal chat completions API (including DeepSeek V4.1 Flash)
 * to extract structured items from freeform text + screenshots.
 */
export async function analyzeIntakeWithApi(params: {
  rawText: string;
  attachments: IntakeAttachment[];
  existingItems: Item[];
  apiConfig: AppSettings['api'];
  userProfile?: UserProfile;
}): Promise<ExtractedItemCandidate[]> {
  const { rawText, attachments, existingItems, apiConfig, userProfile } = params;
  if (!apiConfig.apiKey.trim()) {
    throw new Error('请先在右上角「设置」中填入 API Key（如 DeepSeek V4.1 Flash），或切换到电脑版 DSH 整理');
  }

  const endpoint = `${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const profileLines = [
    userProfile?.name?.trim() ? `姓名：${userProfile.name.trim()}` : '',
    userProfile?.studentId?.trim() ? `学号：${userProfile.studentId.trim()}` : '',
    userProfile?.extraInfo?.trim() ? `其他信息：${userProfile.extraInfo.trim()}` : '',
  ].filter(Boolean);
  const profileSection =
    profileLines.length > 0
      ? `\n\n用户个人档案（遇到名单、排班、分组、考试/答辩安排时，请优先结合以下信息筛选与用户本人相关的条目）：\n${profileLines.join('\n')}`
      : '';
  const systemPrompt = `${buildIntakeSystemPrompt(new Date(), existingItems)}${profileSection}`;

  const userParts: ContentPart[] = [];
  if (rawText.trim()) {
    userParts.push({ type: 'text', text: `用户投递文本：\n${rawText.trim()}` });
  } else {
    userParts.push({
      type: 'text',
      text: '请仔细识别以下截图中的所有通知、日期、作业截止时间、会议或待办事项并按 JSON 格式提取。',
    });
  }

  for (const img of attachments) {
    userParts.push({
      type: 'image_url',
      image_url: { url: img.dataUrl },
    });
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiConfig.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: apiConfig.model.trim() || 'deepseek-flash',
      temperature: 0.1,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: attachments.length > 0 ? userParts : userParts[0]?.type === 'text' ? userParts[0].text : rawText },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`API 请求失败 (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };

  const content = data.choices?.[0]?.message?.content;
  const rawOutput =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((c) => c.text ?? '').join('\n')
        : '';

  if (!rawOutput.trim()) {
    throw new Error('模型未返回有效文本内容');
  }

  return parseIntakeResponse(rawOutput);
}

/**
 * Compresses an uploaded/shared image File into a crisp, token-friendly JPEG DataURL.
 */
export async function compressImageFile(file: File, maxDim = 1440, quality = 0.82): Promise<IntakeAttachment> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

  return await new Promise<IntakeAttachment>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({
          id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name || 'screenshot.jpg',
          mimeType: file.type || 'image/jpeg',
          dataUrl,
          width: img.width,
          height: img.height,
        });
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const outUrl = canvas.toDataURL('image/jpeg', quality);
      resolve({
        id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name || 'screenshot.jpg',
        mimeType: 'image/jpeg',
        dataUrl: outUrl,
        width: w,
        height: h,
      });
    };
    img.onerror = () => {
      resolve({
        id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name || 'screenshot.png',
        mimeType: file.type || 'image/png',
        dataUrl,
      });
    };
    img.src = dataUrl;
  });
}
