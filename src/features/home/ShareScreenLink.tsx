import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { bigScreenAddress } from './homeData';

const COPIED_MS = 3000;

/** Copies the address of the big screen. When the browser does not allow it, shows the address to copy by hand. */
export default function ShareScreenLink() {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const address = bigScreenAddress(window.location.origin);

  useEffect(() => {
    if (state !== 'copied') return;
    const id = window.setTimeout(() => setState('idle'), COPIED_MS);
    return () => window.clearTimeout(id);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <>
      <button type="button" className="btn home-share-btn" onClick={() => void copy()}>
        <Icon name="link" size={18} />
        <span>Share link</span>
      </button>
      <span aria-live="polite" className="home-share-status">
        {state === 'copied' ? 'Link copied.' : state === 'failed' ? 'Copy this link: ' + address : ''}
      </span>
    </>
  );
}
