export function MetricCard({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string
  value: string | number
  hint?: string
  tone?: 'neutral' | 'success' | 'warning' | 'critical' | 'info'
}) {
  return (
    <div className={`pc-metric-card ${tone !== 'neutral' ? `tone-${tone}` : ''}`.trim()}>
      <span className="pc-metric-label">{label}</span>
      <strong className="pc-metric-value">{value}</strong>
      {hint && <span className="pc-metric-hint">{hint}</span>}
    </div>
  )
}
