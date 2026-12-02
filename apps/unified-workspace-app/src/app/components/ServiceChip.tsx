interface ServiceChipProps {
  serviceName: string;
  url?: string;
}

const SERVICE_COLORS: Record<string, string> = {
  'Form Service': '#0070C4',
  'File Service': '#7C3AED',
  'Notification Service': '#059669',
  'PDF Service': '#DC2626',
  'Event Service': '#D97706',
  'Status Service': '#0891B2',
  'Calendar Service': '#EC4899',
  'Configuration Service': '#6366F1',
  'Directory Service': '#64748B',
};

export function ServiceChip({ serviceName, url }: ServiceChipProps) {
  const color = SERVICE_COLORS[serviceName] ?? '#6B7280';
  const shortName = serviceName.replace(' Service', '');

  const chip = (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        padding: '2px 8px',
        borderRadius: '12px',
        fontSize: '11px',
        fontWeight: 500,
        background: `${color}18`,
        color,
        border: `1px solid ${color}40`,
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: color, flexShrink: 0 }} />
      {shortName}
    </span>
  );

  if (url) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
        {chip}
      </a>
    );
  }

  return chip;
}
