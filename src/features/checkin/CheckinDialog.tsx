import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * Pop-up over the check-in page. Closes with Escape, the close button, and a tap outside, keeps
 * the focus inside, and gives it back afterwards.
 */
export function CheckinDialog({
  title,
  subtitle,
  onDismiss,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = box.current;
    const before = document.activeElement;
    // A modal dialog keeps the focus inside. jsdom has no showModal, there it opens as a plain dialog.
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    return () => {
      if (dialog?.open && typeof dialog.close === 'function') dialog.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  return (
    <dialog
      ref={box}
      className="member-dialog"
      aria-labelledby={id}
      onCancel={(e) => {
        // Escape, or the back button on Android.
        e.preventDefault();
        onDismiss();
      }}
      onClick={(e) => {
        // The content fills the box, so a click on the dialog itself is a click outside.
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div className="member-dialog-body">
        <div className="member-dialog-head">
          <div>
            <h2 id={id}>{title}</h2>
            {subtitle ? <p className="muted">{subtitle}</p> : null}
          </div>
          <button type="button" className="btn-small" aria-label="Close" onClick={onDismiss}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
