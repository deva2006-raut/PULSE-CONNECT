import type { ReactNode } from 'react'

export function PageHeader({
  badge,
  title,
  subtitle,
  actions,
}: {
  badge?: ReactNode
  title: string
  subtitle: string
  actions?: ReactNode
}) {
  return (
    <header className="pc-page-header">
      <div className="pc-page-header-copy">
        {badge}
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {actions && <div className="pc-page-actions">{actions}</div>}
    </header>
  )
}
