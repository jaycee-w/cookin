import type { ReactNode, SVGProps } from 'react';

/**
 * Hand-drawn 20 px line icons. One stroke weight, round caps, currentColor.
 * Decorative by default; pass `title` when an icon carries meaning on its own.
 */
type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number; title?: string };

function Icon({ size = 16, title, children, ...props }: IconProps & { children: ReactNode }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} {...props}>
    {title && <title>{title}</title>}
    {children}
  </svg>;
}

export const ArrowRight = (p: IconProps) => <Icon {...p}><path d="M3.5 10h12.5M11.5 5.5 16 10l-4.5 4.5" /></Icon>;
export const ArrowLeft = (p: IconProps) => <Icon {...p}><path d="M16.5 10H4M8.5 5.5 4 10l4.5 4.5" /></Icon>;
export const ArrowUpRight = (p: IconProps) => <Icon {...p}><path d="M6 14 14.5 5.5M7.5 5.5h7v7" /></Icon>;
export const ArrowUp = (p: IconProps) => <Icon {...p}><path d="M10 16.5V4M5.5 8.5 10 4l4.5 4.5" /></Icon>;
export const Plus = (p: IconProps) => <Icon {...p}><path d="M10 4v12M4 10h12" /></Icon>;
export const Close = (p: IconProps) => <Icon {...p}><path d="m5 5 10 10M15 5 5 15" /></Icon>;
export const Check = (p: IconProps) => <Icon {...p}><path d="m4.5 10.5 3.5 3.5 7.5-8" /></Icon>;
export const Stop = (p: IconProps) => <Icon {...p}><rect x="5.5" y="5.5" width="9" height="9" rx="1.5" /></Icon>;
export const Refresh = (p: IconProps) => <Icon {...p}><path d="M15.5 8A6 6 0 0 0 4.6 6.4M4.5 12a6 6 0 0 0 10.9 1.6" /><path d="M4.5 3.5v3h3M15.5 16.5v-3h-3" /></Icon>;

/** Decisions: two paths leaving one point. */
export const Decisions = (p: IconProps) => <Icon {...p}><path d="M3.5 10h4c2 0 3-4.5 5.5-4.5h3.5M7.5 10c2 0 3 4.5 5.5 4.5h3.5" /><circle cx="3.5" cy="10" r="0.6" fill="currentColor" /></Icon>;
/** Sources: a signal arriving. */
export const Sources = (p: IconProps) => <Icon {...p}><path d="M4 16a1 1 0 1 0 0-.01" /><path d="M4 10.5a5.5 5.5 0 0 1 5.5 5.5M4 5a11 11 0 0 1 11 11" /></Icon>;
export const Settings = (p: IconProps) => <Icon {...p}><path d="M3.5 6h6M13.5 6h3M3.5 14h3M10.5 14h6" /><circle cx="11.5" cy="6" r="2" /><circle cx="8.5" cy="14" r="2" /></Icon>;
export const SignOut = (p: IconProps) => <Icon {...p}><path d="M8 4H5.5A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8M12 6.5 15.5 10 12 13.5M15.5 10H8" /></Icon>;
export const Switch = (p: IconProps) => <Icon {...p}><path d="M4 7h11l-3-3M16 13H5l3 3" /></Icon>;
export const Paperclip = (p: IconProps) => <Icon {...p}><path d="m15.5 9.5-5.6 5.6a3.5 3.5 0 0 1-5-5l6-6a2.3 2.3 0 0 1 3.3 3.3l-5.8 5.8a1.1 1.1 0 0 1-1.6-1.6l5.2-5.2" /></Icon>;
export const External = (p: IconProps) => <Icon {...p}><path d="M11.5 4.5h4v4M15.5 4.5 9 11M13.5 11.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" /></Icon>;
export const Lock = (p: IconProps) => <Icon {...p}><rect x="4.5" y="9" width="11" height="7.5" rx="1.5" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" /></Icon>;
export const Eye = (p: IconProps) => <Icon {...p}><path d="M2.5 10s2.7-5 7.5-5 7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5Z" /><circle cx="10" cy="10" r="2.2" /></Icon>;
export const Quote = (p: IconProps) => <Icon {...p}><path d="M4 5.5h12M4 9.5h8M4 13.5h5" /><path d="M14 12v4.5M12 14.5l2 2 2-2" /></Icon>;

/* Source formats */
export const News = (p: IconProps) => <Icon {...p}><rect x="3.5" y="4" width="13" height="12" rx="1.5" /><path d="M6.5 7.5h7M6.5 10.5h7M6.5 13.5h4" /></Icon>;
export const Podcast = (p: IconProps) => <Icon {...p}><rect x="7.5" y="3.5" width="5" height="8.5" rx="2.5" /><path d="M5 10a5 5 0 0 0 10 0M10 15v2" /></Icon>;
export const Video = (p: IconProps) => <Icon {...p}><rect x="3" y="5" width="14" height="10" rx="2" /><path d="M8.5 8v4l3.5-2-3.5-2Z" /></Icon>;
export const Event = (p: IconProps) => <Icon {...p}><rect x="3.5" y="5" width="13" height="11" rx="1.5" /><path d="M3.5 8.5h13M7 3.5v3M13 3.5v3" /></Icon>;
export const Social = (p: IconProps) => <Icon {...p}><path d="M4 14.5V6a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 16 6v5.5a1.5 1.5 0 0 1-1.5 1.5H7l-3 1.5Z" /></Icon>;
export const Data = (p: IconProps) => <Icon {...p}><ellipse cx="10" cy="5.5" rx="5.5" ry="2" /><path d="M4.5 5.5v9c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2v-9M4.5 10c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2" /></Icon>;
export const LinkIcon = (p: IconProps) => <Icon {...p}><path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.8.8M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l.8-.8" /></Icon>;
export const FileIcon = (p: IconProps) => <Icon {...p}><path d="M11.5 3.5H6A1.5 1.5 0 0 0 4.5 5v10A1.5 1.5 0 0 0 6 16.5h8a1.5 1.5 0 0 0 1.5-1.5V7.5l-4-4Z" /><path d="M11.5 3.5v4h4" /></Icon>;

/** The assistant's mark in chat: a small open triangle, after the wordmark. */
export const CookinMark = (p: IconProps) => <Icon {...p}><path d="M10 4.5 15.5 15h-11L10 4.5Z" /></Icon>;

export const formatIcons = { news: News, podcast: Podcast, video: Video, event: Event, social: Social, data: Data } as const;
