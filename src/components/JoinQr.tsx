import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { JOIN_QR_TEXT, joinLink } from '../lib/domain/joinTeam';
import { Icon } from './Icon';
import { QrCode } from './QrCode';
import './joinQr.css';

/** The general QR code for leaders who lost their page (#264). The same for all teams. */
export function JoinQr({ testId }: { testId?: string }) {
  return (
    <figure className="join-qr" data-testid={testId}>
      <QrCode value={joinLink()} label={JOIN_QR_TEXT} />
      <figcaption>{JOIN_QR_TEXT}</figcaption>
    </figure>
  );
}

/** The code alone, without the caption, when the dialog heading already says the same (#315). */
function JoinQrCodeOnly() {
  return (
    <figure className="join-qr" data-testid="screen-join-qr">
      <QrCode value={joinLink()} label={JOIN_QR_TEXT} />
    </figure>
  );
}

/** Button for staff that shows the same QR code as large as the window. */
export function JoinQrButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn join-qr-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="users" size={18} /> QR code for lost pages
      </button>
      {open ? <JoinQrDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/**
 * Small button on the big screen that shows the QR code for lost pages when a leader asks for it
 * (#315). It sits in the slim top bar, so it covers nothing of the game and is in the same place
 * in every view. The code stays open until someone closes it with "Close" or Escape.
 */
export function ScreenLostPageQrButton() {
  const [open, setOpen] = useState(false);
  // In the page body, so the slim top bar (above the big screen layer) does not cover it.
  return createPortal(
    <>
      <button
        type="button"
        className="btn screen-lost-qr-button"
        aria-haspopup="dialog"
        data-testid="screen-lost-qr-button"
        onClick={() => setOpen(true)}
      >
        <Icon name="users" size={16} /> Lost page QR code
      </button>
      {open ? <JoinQrDialog onClose={() => setOpen(false)} screen /> : null}
    </>,
    document.body,
  );
}

function JoinQrDialog({ onClose, screen = false }: { onClose: () => void; screen?: boolean }) {
  const id = useId();
  const box = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = box.current;
    const before = document.activeElement;
    // jsdom has no showModal, there it opens as a plain dialog.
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
      className={'join-qr-dialog' + (screen ? ' is-screen' : '')}
      data-testid={screen ? 'screen-lost-qr-dialog' : undefined}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="join-qr-dialog-head">
        <h2 id={id}>{screen ? JOIN_QR_TEXT : 'Leaders who lost their page'}</h2>
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
      {screen ? <JoinQrCodeOnly /> : <JoinQr />}
    </dialog>
  );
}
