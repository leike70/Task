import { useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, X } from 'lucide-react';
import type { Item, PendingReview } from '@shixiang/shared';
import { formatTimeClock } from '../lib/format';

interface PendingReviewPanelProps {
  reviews: PendingReview[];
  items: Item[];
  onApprove: (id: string) => void;
  onDismiss: (id: string) => void;
}

const REASON_LABEL: Record<PendingReview['reason'], string> = {
  conflict_update: '疑似修改已有事项',
  possible_duplicate: '疑似与已有事项重复',
  ambiguous_time: '时间模糊 / 需人工确认',
};

export function PendingReviewPanel({
  reviews,
  items,
  onApprove,
  onDismiss,
}: PendingReviewPanelProps) {
  const [expanded, setExpanded] = useState(false);

  if (reviews.length === 0) return null;

  return (
    <section className="m3-review-banner" aria-label="待确认项">
      <button
        type="button"
        className="m3-review-head"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <AlertTriangle size={16} />
          <span>有 {reviews.length} 条待确认变更</span>
        </span>
        {expanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
      </button>

      {expanded && (
        <div className="m3-review-list">
          {reviews.map((rev) => {
            const target = rev.targetItemId
              ? items.find((i) => i.id === rev.targetItemId)
              : undefined;
            const proposedIso = rev.proposedPatch.startAt ?? rev.proposedPatch.dueAt;
            return (
              <div key={rev.id} className="m3-review-item">
                <div className="m3-review-reason">
                  {REASON_LABEL[rev.reason]} · {rev.summary}
                </div>
                <div className="m3-review-title">{rev.proposedPatch.title}</div>
                {proposedIso && (
                  <div className="m3-review-meta">
                    建议时间：{new Date(proposedIso).toLocaleDateString('zh-CN')}{' '}
                    {formatTimeClock(proposedIso)}
                  </div>
                )}
                {target && (
                  <div className="m3-review-meta">关联已有事项：「{target.title}」</div>
                )}
                <div className="m3-action-bar" style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    className="m3-btn-filled compact"
                    onClick={() => onApprove(rev.id)}
                  >
                    <Check size={14} />
                    {rev.proposedAction === 'update' ? '确认更新' : '确认入库'}
                  </button>
                  <button
                    type="button"
                    className="m3-btn-tonal compact"
                    onClick={() => onDismiss(rev.id)}
                  >
                    <X size={14} />
                    忽略
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
