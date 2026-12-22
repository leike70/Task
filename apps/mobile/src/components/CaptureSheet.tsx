import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Laptop, Loader2, Sparkles, X } from 'lucide-react';
import type { IntakeAttachment } from '@shixiang/shared';
import { compressImageFile } from '../lib/ai-intake';
import type { SharedIntentPayload } from '../lib/native-bridge';
import { SheetDialog } from './SheetDialog';

interface CaptureSheetProps {
  open: boolean;
  defaultEngine: 'api' | 'dsh';
  apiModel?: string;
  hasApiKey: boolean;
  bridgeOnline?: boolean;
  initialShare: SharedIntentPayload | null;
  prefillText?: string | null;
  onClose: () => void;
  onSubmit: (params: {
    rawText: string;
    attachments: IntakeAttachment[];
    engine: 'api' | 'dsh';
  }) => Promise<unknown>;
  onManualCreate: (input: { kind: 'task' | 'event'; title: string; dueAt?: string | null }) => void;
}

export function CaptureSheet({
  open,
  defaultEngine,
  apiModel,
  hasApiKey,
  bridgeOnline,
  initialShare,
  prefillText,
  onClose,
  onSubmit,
  onManualCreate,
}: CaptureSheetProps) {
  const [rawText, setRawText] = useState('');
  const [attachments, setAttachments] = useState<IntakeAttachment[]>([]);
  const [engine, setEngine] = useState<'api' | 'dsh'>(defaultEngine);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEngine(defaultEngine);
  }, [defaultEngine]);

  useEffect(() => {
    if (prefillText) {
      setRawText(prefillText);
    }
  }, [prefillText]);

  useEffect(() => {
    if (!initialShare) return;
    if (initialShare.text) setRawText(initialShare.text);
    if (initialShare.images?.length) {
      setAttachments(
        initialShare.images.map((img, idx) => ({
          id: `share_${Date.now()}_${idx}`,
          name: img.name,
          mimeType: img.mimeType,
          dataUrl: img.dataUrl,
        }))
      );
    }
  }, [initialShare]);

  const handleFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (arr.length === 0) return;
    const compressed = await Promise.all(arr.slice(0, 6).map((f) => compressImageFile(f)));
    setAttachments((prev) => [...prev, ...compressed].slice(0, 6));
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      await handleFiles(files);
    }
  };

  const handleSubmit = async () => {
    if (!rawText.trim() && attachments.length === 0) return;
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({ rawText, attachments, engine });
      setRawText('');
      setAttachments([]);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickDirectAdd = () => {
    if (!rawText.trim()) return;
    onManualCreate({ kind: 'task', title: rawText.trim().slice(0, 60) });
    setRawText('');
    setAttachments([]);
    onClose();
  };

  return (
    <SheetDialog open={open} onClose={onClose} title="随手投递">
      <div className="m3-sheet-stack">
        {/* Google Keep-Style Clean Canvas */}
        <div className="m3-capture-canvas">
          <textarea
            id="capture-textarea"
            className="m3-capture-textarea"
            placeholder="把通知、聊天截图或想法一股脑丢这里…&#10;AI 会自动识别时间、地点并提炼一句话总结"
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            onPaste={(e) => void handlePaste(e)}
            autoFocus
          />

          {attachments.length > 0 && (
            <div className="thumb-grid" style={{ marginTop: 10 }}>
              {attachments.map((att) => (
                <div key={att.id} className="thumb-wrap">
                  <img src={att.dataUrl} alt={att.name} />
                  <button
                    type="button"
                    className="thumb-remove"
                    aria-label="移除截图"
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="m3-capture-bar">
            <button
              type="button"
              className="m3-capture-tool-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={17} />
              <span>{attachments.length > 0 ? `截图 ${attachments.length}/6` : '添加截图'}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) void handleFiles(e.target.files);
                e.target.value = '';
              }}
            />

            {/* Subtle 1-tap engine pill instead of bulky switcher */}
            <button
              type="button"
              className="m3-engine-pill"
              onClick={() => setEngine((e) => (e === 'api' ? 'dsh' : 'api'))}
              title="点击临时切换整理引擎（默认可在设置中修改）"
            >
              {engine === 'api' ? <Sparkles size={13} /> : <Laptop size={13} />}
              <span>
                {engine === 'api'
                  ? apiModel || '内置 API'
                  : `电脑 DSH${bridgeOnline ? '' : ' (排队)'}`}
              </span>
            </button>
          </div>
        </div>

        {engine === 'api' && !hasApiKey && (
          <div className="m3-inline-feedback warn">
            尚未配置 API Key，请前往「设置 → 内置 AI 接口」，或点下方「直记待办」。
          </div>
        )}

        {error && <div className="m3-inline-feedback err">{error}</div>}

        <div className="m3-action-bar">
          {rawText.trim() && attachments.length === 0 && (
            <button
              type="button"
              className="m3-btn-tonal"
              disabled={submitting}
              onClick={handleQuickDirectAdd}
            >
              直记待办
            </button>
          )}
          <button
            type="button"
            className="m3-btn-filled"
            style={{ flex: 1 }}
            disabled={submitting || (!rawText.trim() && attachments.length === 0)}
            onClick={() => void handleSubmit()}
          >
            {submitting ? (
              <>
                <Loader2 size={16} className="spin" />
                正在提取关键信息…
              </>
            ) : engine === 'dsh' ? (
              '发送给电脑 DSH 整理'
            ) : (
              'AI 智能整理入库'
            )}
          </button>
        </div>
      </div>
    </SheetDialog>
  );
}
