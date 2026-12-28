import type { ReactNode } from 'react'

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'critical' | 'info'

export function StatusBadge({
  tone = 'neutral',
  icon,
  children,
}: {
  tone?: BadgeTone
  icon?: ReactNode
  children: ReactNode
}) {
  return (
    <span className={`pc-badge ${tone === 'neutral' ? '' : tone}`.trim()}>
      {icon}
      <span>{children}</span>
    </span>
  )
}
