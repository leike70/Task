import { createId, type ChatFileAttachment, type IntakeAttachment } from '@shixiang/shared';
import { compressImageFile } from './ai-intake';
import type { PickedChatFilePayload } from './native-bridge';

export interface ResolvedChatSelection {
  files: ChatFileAttachment[];
  images: IntakeAttachment[];
}

function formatCharCount(len: number): string {
  return len >= 1000 ? `${(len / 1000).toFixed(1)}k 字` : `${len} 字`;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#10;/g, '\n')
    .replace(/&#13;/g, '');
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持原生解压');
  }
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  await writer.write(new Uint8Array(compressed));
  await writer.close();
  const ab = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(ab);
}

/**
 * Minimal zero-dependency ZIP reader for OpenXML (.docx / .xlsx / .pptx) on Web fallback.
 * Reads central directory entries and extracts matching UTF-8 XML strings.
 */
async function readZipTextEntries(
  buffer: ArrayBuffer,
  predicate: (entryName: string) => boolean
): Promise<Array<{ name: string; content: string }>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return [];

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const results: Array<{ name: string; content: string }> = [];

  for (let i = 0; i < totalEntries && cdOffset + 46 <= bytes.length; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (!predicate(name)) continue;
    if (localHeaderOffset + 30 > bytes.length) continue;
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    try {
      const uncompressed =
        compressionMethod === 0
          ? rawSlice
          : compressionMethod === 8
            ? await inflateRawBytes(rawSlice)
            : null;
      if (uncompressed) {
        results.push({ name, content: decoder.decode(uncompressed) });
      }
    } catch {
      // ignore corrupted entry
    }
  }
  return results;
}

async function extractDocxFromBuffer(buffer: ArrayBuffer): Promise<string> {
  const entries = await readZipTextEntries(buffer, (n) => n === 'word/document.xml');
  const xml = entries[0]?.content ?? '';
  if (!xml) return '';
  const text = decodeXmlEntities(
    xml.replace(/<\/w:p>/g, '\n').replace(/<\/w:tc>/g, '\t').replace(/<[^>]+>/g, '')
  )
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
  return text.length > 20_000 ? `${text.slice(0, 20_000)}\n…（已截断前 20000 字）` : text;
}

async function extractPptxFromBuffer(buffer: ArrayBuffer): Promise<string> {
  const entries = await readZipTextEntries(
    buffer,
    (n) => n.startsWith('ppt/slides/slide') && n.endsWith('.xml')
  );
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const slides = entries
    .map((entry, idx) => {
      const text = decodeXmlEntities(entry.content.replace(/<\/a:p>/g, '\n').replace(/<[^>]+>/g, ''))
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join('\n');
      return text ? `【第 ${idx + 1} 页】\n${text}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
  return slides.length > 20_000 ? `${slides.slice(0, 20_000)}\n…（已截断前 20000 字）` : slides;
}

async function extractXlsxFromBuffer(buffer: ArrayBuffer): Promise<string> {
  const entries = await readZipTextEntries(
    buffer,
    (n) =>
      n === 'xl/sharedStrings.xml' ||
      (n.startsWith('xl/worksheets/sheet') && n.endsWith('.xml'))
  );
  const sharedEntry = entries.find((e) => e.name === 'xl/sharedStrings.xml');
  const sheets = entries
    .filter((e) => e.name.startsWith('xl/worksheets/sheet'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const sharedStrings: string[] = [];
  if (sharedEntry) {
    const siMatches = sharedEntry.content.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
      const inner = m[1] ?? '';
      const joined = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
        .map((t) => decodeXmlEntities(t[1] ?? ''))
        .join('');
      sharedStrings.push(joined.replace(/\s+/g, ' ').trim());
    }
  }

  const parts: string[] = [];
  let totalLen = 0;
  for (let idx = 0; idx < sheets.length; idx++) {
    const sheet = sheets[idx]!;
    const rows: string[] = [];
    for (const rowMatch of sheet.content.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const cellMatch of (rowMatch[1] ?? '').matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cellMatch[1] ?? '';
        const body = cellMatch[2] ?? '';
        let val = '';
        if (attrs.includes('t="inlineStr"')) {
          val = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
            .map((t) => decodeXmlEntities(t[1] ?? ''))
            .join('');
        } else if (attrs.includes('t="s"')) {
          const sIdx = Number(body.match(/<v>([\s\S]*?)<\/v>/)?.[1]?.trim() ?? -1);
          val = sIdx >= 0 && sIdx < sharedStrings.length ? (sharedStrings[sIdx] ?? '') : '';
        } else {
          val = decodeXmlEntities(body.match(/<v>([\s\S]*?)<\/v>/)?.[1]?.trim() ?? '');
        }
        if (val.trim()) cells.push(val.trim());
      }
      if (cells.length > 0) {
        const line = cells.join(' | ');
        rows.push(line);
        totalLen += line.length;
      }
      if (totalLen > 20_000) break;
    }
    if (rows.length > 0) {
      if (sheets.length > 1) parts.push(`【工作表 ${idx + 1}】`);
      parts.push(rows.join('\n'));
    }
  }
  const out = parts.join('\n\n').trim();
  return out.length > 20_000 ? `${out.slice(0, 20_000)}\n…（表格较长，已截断前 20000 字）` : out;
}

export function normalizePickedNativeFiles(
  picked: PickedChatFilePayload[]
): ResolvedChatSelection {
  const files: ChatFileAttachment[] = [];
  const images: IntakeAttachment[] = [];

  for (const item of picked.slice(0, 4)) {
    const itemImages = (item.images ?? []).map((img) => ({
      id: createId('att'),
      name: img.name,
      mimeType: img.mimeType,
      dataUrl: img.dataUrl,
    }));

    // Pure image files go straight into visual thumbnails; documents (including PDFs with rendered pages) get a clean file chip too
    const isPureImage =
      item.mimeType.startsWith('image/') && !item.extractedText?.trim() && itemImages.length > 0;
    if (isPureImage) {
      images.push(...itemImages);
    } else {
      files.push({
        id: createId('file'),
        name: item.fileName || '文档',
        mimeType: item.mimeType || 'application/octet-stream',
        summary: item.summary || '已读取',
        extractedText: item.extractedText?.trim() || undefined,
      });
      if (itemImages.length > 0) {
        images.push(...itemImages);
      }
    }
  }

  return { files: files.slice(0, 4), images: images.slice(0, 6) };
}

export async function parseWebChatFiles(fileList: FileList | File[]): Promise<ResolvedChatSelection> {
  const inputFiles = Array.from(fileList).slice(0, 4);
  const files: ChatFileAttachment[] = [];
  const images: IntakeAttachment[] = [];

  for (const file of inputFiles) {
    const lower = file.name.toLowerCase();
    const mime = (file.type || '').toLowerCase();

    if (mime.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/.test(lower)) {
      images.push(await compressImageFile(file));
      continue;
    }

    if (lower.endsWith('.docx') || mime.includes('wordprocessingml')) {
      const text = await extractDocxFromBuffer(await file.arrayBuffer());
      files.push({
        id: createId('file'),
        name: file.name,
        mimeType: mime || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        summary: text ? `Word · ${formatCharCount(text.length)}` : 'Word（未提取到文字）',
        extractedText: text || undefined,
      });
      continue;
    }

    if (lower.endsWith('.xlsx') || mime.includes('spreadsheetml')) {
      const text = await extractXlsxFromBuffer(await file.arrayBuffer());
      files.push({
        id: createId('file'),
        name: file.name,
        mimeType: mime || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        summary: text ? `表格 · ${formatCharCount(text.length)}` : '表格（未提取到文字）',
        extractedText: text || undefined,
      });
      continue;
    }

    if (lower.endsWith('.pptx') || mime.includes('presentationml')) {
      const text = await extractPptxFromBuffer(await file.arrayBuffer());
      files.push({
        id: createId('file'),
        name: file.name,
        mimeType: mime || 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        summary: text ? `PPT · ${formatCharCount(text.length)}` : 'PPT（未提取到文字）',
        extractedText: text || undefined,
      });
      continue;
    }

    if (lower.endsWith('.pdf') || mime === 'application/pdf') {
      files.push({
        id: createId('file'),
        name: file.name,
        mimeType: 'application/pdf',
        summary: 'PDF（请在 Android App 内解析页面）',
        extractedText: `（用户在浏览器环境附加了 PDF 文件「${file.name}」，请提示用户在 Android 手机 App 中选择该 PDF 以自动转图识别，或截图发送。）`,
      });
      continue;
    }

    // Text / code / markdown / json / csv fallback
    try {
      const raw = (await file.text()).trim();
      const clipped = raw.length > 22_000 ? `${raw.slice(0, 22_000)}\n…（已截断前 22000 字）` : raw;
      files.push({
        id: createId('file'),
        name: file.name,
        mimeType: mime || 'text/plain',
        summary: clipped ? `文本 · ${formatCharCount(clipped.length)}` : '空文本文件',
        extractedText: clipped || undefined,
      });
    } catch {
      files.push({
        id: createId('file'),
        name: file.name,
        mimeType: mime || 'application/octet-stream',
        summary: '暂不支持解析此格式',
      });
    }
  }

  return { files: files.slice(0, 4), images: images.slice(0, 6) };
}
