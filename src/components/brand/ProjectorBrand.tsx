import { createContext, useContext, type ReactNode } from 'react';
import { BrandLogo, SaintPaulIcon } from './BrandLogo';
import { PatternBand } from './PatternBand';
import './brand.css';

/** True inside the big screen (/screen), which draws the branding once around every view. */
const InsideBigScreen = createContext(false);

export function BigScreenBrandScope({ children }: { children: ReactNode }) {
  return <InsideBigScreen.Provider value>{children}</InsideBigScreen.Provider>;
}

export interface ProjectorBrandProps {
  /** Show the large Saint Paul icon on the side (only views with free space). */
  saintPaul?: boolean;
  /** Background behind the view, used to pick the corner logo: ivory (default) or dark. */
  tone?: 'ivory' | 'dark';
}

/**
 * Branding for a projector view: a PatternBand at the top and bottom, a small logo in the
 * bottom left corner (the offline badge sits bottom right), and optionally Saint Paul on the right.
 * Inside /screen it draws nothing, because /screen draws the same branding around the view.
 */
export function ProjectorBrand({ saintPaul = false, tone = 'ivory' }: ProjectorBrandProps) {
  const inside = useContext(InsideBigScreen);
  if (inside) return null;
  return <BrandChrome saintPaul={saintPaul} tone={tone} />;
}

/** The branding pieces themselves (used by /screen and by ProjectorBrand). */
export function BrandChrome({ saintPaul = false, tone = 'ivory' }: ProjectorBrandProps) {
  return (
    <div className="brand-chrome" data-testid="brand-chrome" data-saint={saintPaul ? 'yes' : 'no'} aria-hidden="true">
      <PatternBand className="brand-chrome-top" />
      <PatternBand className="brand-chrome-bottom" />
      <BrandLogo tone={tone === 'dark' ? 'light' : 'dark'} decorative className="brand-corner-logo" />
      {saintPaul ? <SaintPaulIcon className="brand-saint-side" /> : null}
    </div>
  );
}
