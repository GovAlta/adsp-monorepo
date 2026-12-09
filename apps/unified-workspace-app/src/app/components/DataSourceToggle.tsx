import { useDataSource } from '../DataSourceContext';

export function DataSourceToggle() {
  const { source, setSource } = useDataSource();
  const isReal = source === 'real';

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '4px 10px',
        background: isReal ? '#D1FAE5' : '#FEF3C7',
        border: `1px solid ${isReal ? '#6EE7B7' : '#FCD34D'}`,
        borderRadius: '20px',
        cursor: 'pointer',
        userSelect: 'none',
        fontSize: '12px',
        fontWeight: 600,
        color: isReal ? '#065F46' : '#92400E',
        transition: 'all 0.15s',
      }}
      onClick={() => setSource(isReal ? 'fake' : 'real')}
      title={isReal ? 'Real ADSP data — click for demo data' : 'Demo data — click for real ADSP data'}
    >
      <div
        style={{
          width: '28px',
          height: '16px',
          background: isReal ? '#10B981' : '#D1D5DB',
          borderRadius: '8px',
          position: 'relative',
          transition: 'background 0.15s',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: '2px',
            left: isReal ? '14px' : '2px',
            width: '12px',
            height: '12px',
            background: '#fff',
            borderRadius: '50%',
            transition: 'left 0.15s',
            boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
          }}
        />
      </div>
      {isReal ? 'Real Data' : 'Demo Data'}
    </div>
  );
}
