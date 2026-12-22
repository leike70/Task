import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface SheetDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  leadingAction?: ReactNode;
  trailingAction?: ReactNode;
  children: ReactNode;
}

/**
 * Accessible mobile bottom sheet backed by native <dialog> + showModal().
 * Applies modern-web-guidance: top-layer rendering, closedby="any" with outside-pointer fallback,
 * overscroll-behavior containment on dialog:modal & ::backdrop, no manual focus trap or body scroll lock.
 */
export function SheetDialog({
  open,
  onClose,
  title,
  leadingAction,
  trailingAction,
  children,
}: SheetDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Progressive fallback for browsers lacking <dialog closedby="any">
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="sheet-dialog"
      aria-labelledby={titleId}
      onClose={() => {
        if (ref.current) ref.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, unknown>)}
    >
      <div className="sheet-surface">
        <div className="sheet-handle" aria-hidden="true" />
        <header className={`sheet-header ${leadingAction ? 'has-leading' : ''}`}>
          {leadingAction ? <div className="sheet-leading">{leadingAction}</div> : null}
          <h1 id={titleId} className="sheet-title">
            {title}
          </h1>
          <div className="sheet-trailing">
            {trailingAction}
            <button
              type="button"
              className="m3-sheet-close"
              aria-label="关闭面板"
              onClick={() => ref.current?.close()}
            >
              <X size={19} />
            </button>
          </div>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </dialog>
  );
}
