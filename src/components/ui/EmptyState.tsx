import type { ReactNode } from 'react'

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="pc-empty-state" role="status">
      {icon}
      <strong>{title}</strong>
      <p>{description}</p>
      {action}
    </div>
  )
}
