import { createContext, useContext, type ReactNode } from 'react';
import { BrandLogo } from './BrandLogo';
import { PatternBand } from './PatternBand';
import './brand.css';

/** True inside the big screen (/screen), which draws the branding once around every view. */
const InsideBigScreen = createContext(false);

export function BigScreenBrandScope({ children }: { children: ReactNode }) {
  return <InsideBigScreen.Provider value>{children}</InsideBigScreen.Provider>;
}

export interface ProjectorBrandProps {
  /** Background behind the view, used to pick the corner logo: ivory (default) or dark. */
  tone?: 'ivory' | 'dark';
}

/**
 * Branding for a projector view: a PatternBand at the top and bottom, and a small logo in the
 * bottom left corner (the offline badge sits bottom right). Saint Paul is only on the
 * landing page (/), never on a projector view.
 * Inside /screen it draws nothing, because /screen draws the same branding around the view.
 */
export function ProjectorBrand({ tone = 'ivory' }: ProjectorBrandProps) {
  const inside = useContext(InsideBigScreen);
  if (inside) return null;
  return <BrandChrome tone={tone} />;
}

/** The branding pieces themselves (used by /screen and by ProjectorBrand). */
export function BrandChrome({ tone = 'ivory' }: ProjectorBrandProps) {
  return (
    <div className="brand-chrome" data-testid="brand-chrome" aria-hidden="true">
      <PatternBand className="brand-chrome-top" />
      <PatternBand className="brand-chrome-bottom" />
      <BrandLogo tone={tone === 'dark' ? 'light' : 'dark'} decorative className="brand-corner-logo" />
    </div>
  );
}
