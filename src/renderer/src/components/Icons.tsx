import type { ReactElement, SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

function base(size: number, props: SVGProps<SVGSVGElement>): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    focusable: false,
    ...props
  }
}

const make =
  (paths: ReactElement) =>
  ({ size = 16, ...props }: IconProps): ReactElement => <svg {...base(size, props)}>{paths}</svg>

export const IconOverview = make(
  <>
    <rect x="2" y="2" width="5" height="5" rx="1" />
    <rect x="9" y="2" width="5" height="5" rx="1" />
    <rect x="2" y="9" width="5" height="5" rx="1" />
    <rect x="9" y="9" width="5" height="5" rx="1" />
  </>
)

export const IconSkills = make(
  <>
    <path d="M5.5 4h8M5.5 8h8M5.5 12h8" />
    <circle cx="2.75" cy="4" r=".6" fill="currentColor" />
    <circle cx="2.75" cy="8" r=".6" fill="currentColor" />
    <circle cx="2.75" cy="12" r=".6" fill="currentColor" />
  </>
)

export const IconSettings = make(
  <>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.5v1.8M8 12.7v1.8M14.5 8h-1.8M3.3 8H1.5M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3M12.6 12.6l-1.3-1.3M4.7 4.7 3.4 3.4" />
  </>
)

export const IconSearch = make(
  <>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3.5 3.5" />
  </>
)

export const IconRefresh = make(
  <>
    <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
    <path d="M13.5 2.5v3h-3" />
  </>
)

export const IconShield = make(
  <>
    <path d="M8 1.75 13 3.5v4c0 3.2-2.1 5.6-5 6.75C5.1 13.1 3 10.7 3 7.5v-4L8 1.75Z" />
    <path d="m5.75 8 1.6 1.6 2.9-3.1" />
  </>
)

export const IconScan = make(
  <>
    <path d="M2 5V3a1 1 0 0 1 1-1h2M11 2h2a1 1 0 0 1 1 1v2M14 11v2a1 1 0 0 1-1 1h-2M5 14H3a1 1 0 0 1-1-1v-2" />
    <path d="M4.5 8h7" />
  </>
)

export const IconStop = make(<rect x="4" y="4" width="8" height="8" rx="1.2" />)

export const IconFolder = make(<path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" />)

export const IconFile = make(
  <>
    <path d="M4 1.75h5.25L12.5 5v8.25a1 1 0 0 1-1 1h-7.5a1 1 0 0 1-1-1V2.75a1 1 0 0 1 1-1Z" />
    <path d="M9 1.75V5.25h3.5" />
  </>
)

export const IconCopy = make(
  <>
    <rect x="5" y="5" width="8.5" height="8.5" rx="1.2" />
    <path d="M11 5V3.2a1.2 1.2 0 0 0-1.2-1.2H3.2A1.2 1.2 0 0 0 2 3.2v6.6A1.2 1.2 0 0 0 3.2 11H5" />
  </>
)

export const IconTrash = make(
  <>
    <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.2a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8L12 4" />
  </>
)

export const IconExternal = make(
  <>
    <path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5" />
    <path d="M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />
  </>
)

export const IconChevronDown = make(<path d="m4 6 4 4 4-4" />)

export const IconClose = make(<path d="m4 4 8 8M12 4l-8 8" />)

export const IconDownload = make(
  <>
    <path d="M8 2v8M4.75 7 8 10.25 11.25 7" />
    <path d="M2.5 12.5v1h11v-1" />
  </>
)

export const IconPlus = make(<path d="M8 3v10M3 8h10" />)

export const IconAlert = make(
  <>
    <path d="M8 2 14.5 13.5h-13L8 2Z" />
    <path d="M8 6.5v3" />
    <circle cx="8" cy="11.5" r=".5" fill="currentColor" />
  </>
)

/** The app mark: an inspection tag with an eyelet. */
export function BrandMark({ size = 26 }: { size?: number }): ReactElement {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 26 26" aria-hidden focusable={false}>
      <path d="M8 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8l-6-9 6-9Z" fill="var(--accent)" />
      <circle cx="8.5" cy="13" r="2" fill="var(--surface-2)" />
      <path d="m13.5 13.2 2.4 2.4 4.6-5" stroke="var(--accent-ink)" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
