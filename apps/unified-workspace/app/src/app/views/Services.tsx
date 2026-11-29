import { useState, useEffect } from 'react';

interface RealService {
  id: string;
  name: string;
  description: string;
  url: string;
  status: string;
  version: string;
  category: string;
  urn: string;
}

export function Services() {
  const [search, setSearch] = useState('');
  const [services, setServices] = useState<RealService[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    fetch('/api/discovery?source=real')
      .then((r) => {
        if (!r.ok)
          return r.json().then((e) => {
            throw new Error(e.error || `HTTP ${r.status}`);
          });
        return r.json();
      })
      .then((data) => setServices(data.services ?? []))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const filtered = services.filter(
    (s) =>
      !search ||
      s.name.toLowerCase().includes(search.toLowerCase()) ||
      s.description.toLowerCase().includes(search.toLowerCase()) ||
      s.urn.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Platform Services</h2>
        <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
          {loading
            ? 'Loading…'
            : error
              ? 'Error loading'
              : `${filtered.length} of ${services.length} registered services from directory`}
        </p>
      </div>

      <input
        type="text"
        placeholder="Search by name or URN..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{
          padding: '8px 14px',
          border: '1px solid #d1d5db',
          borderRadius: '8px',
          fontSize: '14px',
          outline: 'none',
          width: '300px',
        }}
      />

      {error && (
        <div
          style={{
            padding: '16px',
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '8px',
            color: '#991B1B',
            fontSize: '14px',
          }}
        >
          Failed to load services: {error}
        </div>
      )}

      {loading ? (
        <div style={{ padding: '40px', textAlign: 'center', color: '#6B7280' }}>Loading live service data…</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '16px' }}>
          {filtered.map((svc) => (
            <div
              key={svc.id}
              style={{
                background: '#fff',
                borderRadius: '8px',
                border: '1px solid #e5e7eb',
                padding: '20px',
                boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: '15px', color: '#111827' }}>{svc.name}</div>
                  <div style={{ fontSize: '12px', color: '#9CA3AF', marginTop: '2px' }}>{svc.version}</div>
                </div>
                <span
                  style={{
                    padding: '2px 8px',
                    background: '#E8F2FA',
                    color: '#0070C4',
                    borderRadius: '4px',
                    fontSize: '11px',
                    fontWeight: 600,
                  }}
                >
                  {svc.category}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '13px', color: '#6B7280', lineHeight: 1.5 }}>{svc.description}</p>
              <code
                style={{
                  fontSize: '11px',
                  background: '#f3f4f6',
                  padding: '4px 8px',
                  borderRadius: '4px',
                  color: '#374151',
                  wordBreak: 'break-all',
                }}
              >
                {svc.urn || svc.id}
              </code>
              {svc.url && (
                <a
                  href={svc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    padding: '6px 14px',
                    border: '1px solid #d1d5db',
                    borderRadius: '6px',
                    fontSize: '12px',
                    color: '#374151',
                    textDecoration: 'none',
                    fontWeight: 500,
                    alignSelf: 'flex-start',
                    marginTop: 'auto',
                  }}
                >
                  Open URL
                </a>
              )}
            </div>
          ))}
          {filtered.length === 0 && !loading && (
            <div style={{ gridColumn: '1/-1', padding: '40px', textAlign: 'center', color: '#6B7280' }}>
              No services match your search
            </div>
          )}
        </div>
      )}

      {!loading && services.length > 0 && (
        <div style={{ fontSize: '11px', color: '#9CA3AF', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span
            style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10B981', display: 'inline-block' }}
          />
          Live · directory-service.adsp-dev.gov.ab.ca
        </div>
      )}
    </div>
  );
}
