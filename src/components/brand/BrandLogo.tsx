import { useState } from 'react';
import logoDark from '../../assets/brand/logo-dark.webp';
import logoLight from '../../assets/brand/logo-light.webp';
import saintPaul from '../../assets/brand/saint-paul.webp';
import './brand.css';

export const BRAND_LOGO_ALT = 'SPOT, Saint Paul Ethiopian Orthodox Tewahedo Church';

export interface BrandLogoProps {
  /** "dark" is the black logo (on light); "light" is the white logo (on dark); "auto" switches with data-theme. */
  tone: 'dark' | 'light' | 'auto';
  className?: string;
  /** Hide the image from assistive technology when the text title is next to it. */
  decorative?: boolean;
}

/** Church logo. Keeps its shape. If the image fails to load, nothing is drawn (the text title stays). */
export function BrandLogo({ tone, className, decorative }: BrandLogoProps) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  if (tone === 'auto') {
    const extra = className ? ' ' + className : '';
    return (
      <>
        <img
          className={'brand-logo brand-logo-dark brand-logo-theme-light' + extra}
          src={logoDark}
          alt={decorative ? '' : BRAND_LOGO_ALT}
          aria-hidden={decorative ? true : undefined}
          draggable={false}
          onError={() => setFailed(true)}
        />
        <img
          className={'brand-logo brand-logo-light brand-logo-theme-dark' + extra}
          src={logoLight}
          alt={decorative ? '' : BRAND_LOGO_ALT}
          aria-hidden={decorative ? true : undefined}
          draggable={false}
          onError={() => setFailed(true)}
        />
      </>
    );
  }
  return (
    <img
      className={'brand-logo brand-logo-' + tone + (className ? ' ' + className : '')}
      src={tone === 'dark' ? logoDark : logoLight}
      alt={decorative ? '' : BRAND_LOGO_ALT}
      aria-hidden={decorative ? true : undefined}
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

/**
 * Saint Paul icon. Sacred art: never stretched, recolored, rotated or covered, and never cropped,
 * except to the head and shoulders in {@link SaintPaulBust}, which the owner asked for (#267).
 */
export function SaintPaulIcon({ className }: { className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      className={'saint-paul' + (className ? ' ' + className : '')}
      src={saintPaul}
      alt=""
      aria-hidden="true"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

/** Saint Paul's head and shoulders, for the bar of the big screen, where the whole icon would be too small. */
export function SaintPaulBust() {
  return (
    <span className="saint-paul-bust" aria-hidden="true">
      <SaintPaulIcon />
    </span>
  );
}
