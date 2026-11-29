interface StatTileProps {
  label: string;
  value: string | number;
  trend?: number;
  icon?: string;
  color?: string;
}

export function StatTile({ label, value, trend, icon, color = '#0070C4' }: StatTileProps) {
  return (
    <div
      style={{
        background: '#fff',
        borderRadius: '8px',
        padding: '20px 24px',
        border: '1px solid #e5e7eb',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: '13px', color: '#6B7280', fontWeight: 500 }}>{label}</span>
        {icon && (
          <span
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              background: `${color}18`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '16px',
            }}
          >
            {icon}
          </span>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
        <span style={{ fontSize: '28px', fontWeight: 700, color: '#111827', lineHeight: 1 }}>{value}</span>
        {trend !== undefined && (
          <span
            style={{
              fontSize: '12px',
              fontWeight: 600,
              color: trend >= 0 ? '#21A450' : '#E0291D',
            }}
          >
            {trend >= 0 ? '↑' : '↓'} {Math.abs(trend)}%
          </span>
        )}
      </div>
    </div>
  );
}
