export function LoadingSkeleton({
  label = 'Loading content',
  cards = 3,
}: {
  label?: string
  cards?: number
}) {
  return (
    <div className="pc-skeleton-stack" role="status" aria-label={label}>
      <div className="pc-skeleton-block" style={{ width: '42%' }} />
      <div className="pc-metric-grid">
        {Array.from({ length: cards }).map((_, idx) => (
          <div key={idx} className="pc-skeleton-block pc-skeleton-card" />
        ))}
      </div>
    </div>
  )
}
