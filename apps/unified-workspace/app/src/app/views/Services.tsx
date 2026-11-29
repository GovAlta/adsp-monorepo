import { useState, useEffect } from 'react';
import { MOCK_PLATFORM_SERVICES } from '../mockData';
import type { DataSource } from '../DataSourceContext';

interface ServicesProps {
  source?: DataSource;
}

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

const ALL_TAGS = Array.from(new Set(MOCK_PLATFORM_SERVICES.flatMap((s) => s.tags)));

export function Services({ source = 'fake' }: ServicesProps) {
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [realServices, setRealServices] = useState<RealService[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (source === 'fake') {
      setRealServices([]);
      setError(null);
      return;
    }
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
      .then((data) => {
        setRealServices(data.services ?? []);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [source]);

  if (source === 'real') {
    const filtered = realServices.filter(
      (s) =>
        !search ||
        s.name.toLowerCase().includes(search.toLowerCase()) ||
        s.description.toLowerCase().includes(search.toLowerCase()) ||
        s.urn.toLowerCase().includes(search.toLowerCase()),
    );

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>
            Platform Services{' '}
            <span style={{ fontSize: '13px', fontWeight: 500, color: '#10B981', marginLeft: '8px' }}>● Live</span>
          </h2>
          <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
            {loading
              ? 'Loading…'
              : error
                ? 'Error loading'
                : `${filtered.length} of ${realServices.length} registered services from directory`}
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
            Failed to load real services: {error}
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
                <div style={{ display: 'flex', gap: '8px', marginTop: 'auto' }}>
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
                      }}
                    >
                      Open URL
                    </a>
                  )}
                </div>
              </div>
            ))}
            {filtered.length === 0 && !loading && (
              <div style={{ gridColumn: '1/-1', padding: '40px', textAlign: 'center', color: '#6B7280' }}>
                No services match your search
              </div>
            )}
          </div>
        )}
        {!loading && realServices.length > 0 && (
          <div style={{ fontSize: '11px', color: '#9CA3AF', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                background: '#10B981',
                display: 'inline-block',
              }}
            />
            Live · directory-service.adsp-dev.gov.ab.ca
          </div>
        )}
      </div>
    );
  }

  // Demo / fake mode
  const filtered = MOCK_PLATFORM_SERVICES.filter((s) => {
    const matchSearch =
      !search ||
      s.name.toLowerCase().includes(search.toLowerCase()) ||
      s.description.toLowerCase().includes(search.toLowerCase());
    const matchTag = !activeTag || s.tags.includes(activeTag);
    return matchSearch && matchTag;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>
          Platform Services{' '}
          <span style={{ fontSize: '13px', fontWeight: 500, color: '#D97706', marginLeft: '8px' }}>● Demo</span>
        </h2>
        <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
          Reusable capabilities available to all ADSP tenants
        </p>
      </div>

      <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="Search services..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            padding: '8px 14px',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            fontSize: '14px',
            outline: 'none',
            width: '240px',
          }}
        />
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button
            onClick={() => setActiveTag(null)}
            style={{
              padding: '5px 12px',
              borderRadius: '20px',
              border: '1px solid #d1d5db',
              background: !activeTag ? '#0070C4' : '#fff',
              color: !activeTag ? '#fff' : '#374151',
              fontSize: '12px',
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            All
          </button>
          {ALL_TAGS.map((tag) => (
            <button
              key={tag}
              onClick={() => setActiveTag(activeTag === tag ? null : tag)}
              style={{
                padding: '5px 12px',
                borderRadius: '20px',
                border: '1px solid #d1d5db',
                background: activeTag === tag ? '#0070C4' : '#fff',
                color: activeTag === tag ? '#fff' : '#374151',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {tag}
            </button>
          ))}
        </div>
      </div>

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
                <div style={{ fontSize: '12px', color: '#9CA3AF', marginTop: '2px' }}>Version {svc.currentVersion}</div>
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
                {svc.adoptionPercent}% adoption
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '13px', color: '#6B7280', lineHeight: 1.5 }}>{svc.description}</p>
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '12px',
                  color: '#6B7280',
                  marginBottom: '4px',
                }}
              >
                <span>{svc.adoptedByTenants} tenants using</span>
                <span>{svc.adoptionPercent}%</span>
              </div>
              <div style={{ height: '6px', background: '#f3f4f6', borderRadius: '3px', overflow: 'hidden' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${svc.adoptionPercent}%`,
                    background:
                      svc.adoptionPercent >= 80 ? '#21A450' : svc.adoptionPercent >= 50 ? '#0070C4' : '#F4A82E',
                    borderRadius: '3px',
                    transition: 'width 0.5s ease',
                  }}
                />
              </div>
            </div>
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
              {svc.tags.map((tag) => (
                <span
                  key={tag}
                  style={{
                    padding: '2px 8px',
                    background: '#f3f4f6',
                    color: '#6B7280',
                    borderRadius: '12px',
                    fontSize: '11px',
                  }}
                >
                  {tag}
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: 'auto' }}>
              {svc.documentationUrl && (
                <a
                  href={svc.documentationUrl}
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
                  }}
                >
                  View Docs
                </a>
              )}
              <button
                style={{
                  padding: '6px 14px',
                  border: '1px solid #0070C4',
                  borderRadius: '6px',
                  fontSize: '12px',
                  color: '#0070C4',
                  background: 'transparent',
                  cursor: 'pointer',
                  fontWeight: 500,
                }}
              >
                View in Tenants
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
