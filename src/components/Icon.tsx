import type { ReactNode } from 'react';

/** Line icons of the redesign (T65): 24px box, 2px stroke, round ends. */
const ICONS = {
  home: <path d="M4 11l8-7 8 7v9h-5.5v-5.5h-5V20H4v-9Z" />,
  'check-in': (
    <>
      <rect x="4" y="4" width="16" height="17" rx="3" />
      <path d="M8.5 13l2.5 2.5 4.5-5M9 2.5v3M15 2.5v3" />
    </>
  ),
  trophy: (
    <path d="M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H3.5c0 3 1.2 4.7 3.8 5M17 6h3.5c0 3-1.2 4.7-3.8 5M12 14v4M8 20.5h8" />
  ),
  microphone: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6" />
    </>
  ),
  screen: (
    <>
      <rect x="3" y="4" width="18" height="12.5" rx="2" />
      <path d="M12 16.5V20M8 20.5h8" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.3 9.3a2.8 2.8 0 1 1 4 2.6c-.9.4-1.3 1-1.3 2M12 17v.01" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-4 2.8-6.5 6.5-6.5s6.5 2.5 6.5 6.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14c2.2.9 3.5 3 3.5 6" />
    </>
  ),
  smile: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.3 14.2a4.5 4.5 0 0 0 7.4 0M9 9.5v.01M15 9.5v.01" />
    </>
  ),
  shuffle: (
    <path d="M3 7h3.5c5 0 6 10 11 10H21M3 17h3.5c1.8 0 3-1.3 4-3M13.5 10c1-1.7 2.2-3 4-3H21M18 4l3 3-3 3M18 14l3 3-3 3" />
  ),
  bolt: <path d="M13 3 5 13.5h6L10 21l8.5-11h-6L13 3Z" />,
  flag: <path d="M5 21V4.5c4-2.5 8 2.5 14 0v9.5c-6 2.5-10-2.5-14 0" />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  clapper: <path d="M4 9h16v11H4zM4 9l1-4 15-1v5M9 4.7 8 9M14 4.3 13 9" />,
  crown: <path d="M4 18.5h16M4.5 15.5 3 7.5l5 3.5 4-6 4 6 5-3.5-1.5 8h-15Z" />,
  alert: (
    <>
      <path d="M12 3.5 2.5 20h19L12 3.5Z" />
      <path d="M12 10v4.5M12 17.2v.3" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  link: (
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1 1M17.4 17.4l1 1M18.4 5.6l-1 1M6.6 17.4l-1 1" />
    </>
  ),
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />,
  chevron: <path d="M9 5l7 7-7 7" />,
  bars: <path d="M5 20v-4M9.7 20v-7M14.3 20V9M19 20V4" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  name: IconName;
  /** Width and height in px (default 24). */
  size?: number;
  /** Fill the shape with the text color too, for example the crowns of places 1 to 3. */
  filled?: boolean;
  /** Text for screen readers. Leave it out when there is text beside the icon. */
  label?: string;
  className?: string;
}

/** One line icon in the color of the text around it. */
export function Icon({ name, size = 24, filled = false, label, className }: IconProps) {
  return (
    <svg
      className={'icon' + (className ? ' ' + className : '')}
      data-icon={name}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}
