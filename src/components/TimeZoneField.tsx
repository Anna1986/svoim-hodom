import { useMemo } from 'react'

export function TimeZoneField({ label, value, onChange, emptyLabel = 'Не указан' }: {
  label: string; value: string; onChange: (value: string) => void; emptyLabel?: string;
}) {
  const zones = useMemo(() => {
    const supported = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Europe/Moscow', 'Europe/Samara', 'Europe/Paris', 'Asia/Dubai', 'Asia/Tokyo', 'America/New_York']
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone
    return [...new Set(['UTC', local, value, ...supported].filter(Boolean))]
  }, [value])
  return <label className="field"><span>{label}</span>
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {zones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>)}
    </select>
  </label>
}
