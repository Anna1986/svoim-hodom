type P = { size?: number; className?: string }
const svg = (size: number, className: string, children: React.ReactNode, fill = false) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'}
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    {children}
  </svg>
)

export const IconSuitcase = ({ size = 24, className = '' }: P) => svg(size, className, <>
  <rect x="3" y="7" width="18" height="13" rx="3" />
  <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
  <path d="M3 12.5h18" />
</>)

export const IconUser = ({ size = 24, className = '' }: P) => svg(size, className, <>
  <circle cx="12" cy="8" r="4" />
  <path d="M4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5" />
</>)

export const IconCompass = ({ size = 24, className = '' }: P) => svg(size, className, <>
  <circle cx="12" cy="12" r="9" />
  <path d="M15.5 8.5l-2 5-5 2 2-5z" />
</>)

