const SERVICES = [
  { name: 'Form Service', desc: 'Build and deploy digital forms with workflow routing', icon: '📋', color: '#0070C4' },
  { name: 'File Service', desc: 'Secure file storage, virus scanning, and retrieval', icon: '📁', color: '#7C3AED' },
  { name: 'Notification Service', desc: 'Email, SMS and push notifications at scale', icon: '🔔', color: '#059669' },
  { name: 'PDF Service', desc: 'Generate PDFs from templates and form data', icon: '📄', color: '#DC2626' },
  { name: 'Event Service', desc: 'Domain event routing and audit logging', icon: '⚡', color: '#D97706' },
  { name: 'Status Service', desc: 'Monitor application and service health', icon: '📊', color: '#0891B2' },
];

export function PublicShell() {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <header style={{ background: '#00305A', color: '#fff', padding: '0 24px' }}>
        <div
          style={{
            maxWidth: '1200px',
            margin: '0 auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            height: '64px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                background: '#0070C4',
                borderRadius: '6px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '16px',
                fontWeight: 700,
                color: '#fff',
              }}
            >
              A
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '16px' }}>ADSP Unified Workspace</div>
              <div style={{ fontSize: '11px', opacity: 0.75 }}>Alberta Digital Service Platform</div>
            </div>
          </div>
          <button
            onClick={() => window.location.assign('/api/auth/login')}
            style={{
              padding: '8px 20px',
              background: '#0070C4',
              color: '#fff',
              border: 'none',
              borderRadius: '6px',
              fontSize: '14px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Sign In
          </button>
        </div>
      </header>

      {/* Hero */}
      <div
        style={{ background: 'linear-gradient(135deg, #00305A 0%, #0070C4 100%)', color: '#fff', padding: '64px 24px' }}
      >
        <div style={{ maxWidth: '900px', margin: '0 auto', textAlign: 'center' }}>
          <h1 style={{ fontSize: '36px', fontWeight: 700, margin: '0 0 16px', lineHeight: 1.2 }}>
            One Platform. Every GoA Digital Service.
          </h1>
          <p style={{ fontSize: '18px', opacity: 0.9, margin: '0 0 32px', lineHeight: 1.6 }}>
            ADSP Unified Workspace is your single front door to discover, access and manage Alberta Digital Service
            Platform capabilities across all your tenants.
          </p>
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              onClick={() => window.location.assign('/api/auth/login')}
              style={{
                padding: '12px 28px',
                background: '#fff',
                color: '#00305A',
                border: 'none',
                borderRadius: '8px',
                fontSize: '15px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Sign In with GoA Account
            </button>
            <a
              href="https://govalta.github.io/adsp-monorepo"
              target="_blank"
              rel="noopener noreferrer"
              style={{
                padding: '12px 28px',
                background: 'transparent',
                color: '#fff',
                border: '2px solid rgba(255,255,255,0.6)',
                borderRadius: '8px',
                fontSize: '15px',
                fontWeight: 600,
                textDecoration: 'none',
                display: 'inline-block',
              }}
            >
              View Documentation
            </a>
          </div>
        </div>
      </div>

      {/* Stats bar */}
      <div style={{ background: '#fff', borderBottom: '1px solid #e5e7eb', padding: '20px 24px' }}>
        <div
          style={{
            maxWidth: '1200px',
            margin: '0 auto',
            display: 'flex',
            justifyContent: 'center',
            gap: '48px',
            flexWrap: 'wrap',
          }}
        >
          {[
            ['31+', 'Government Tenants'],
            ['9', 'Platform Services'],
            ['100%', 'Tenant Isolation'],
            ['99.9%', 'Platform Uptime'],
          ].map(([v, l]) => (
            <div key={l} style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '24px', fontWeight: 700, color: '#0070C4' }}>{v}</div>
              <div style={{ fontSize: '13px', color: '#6B7280' }}>{l}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Service Catalogue */}
      <div style={{ flex: 1, padding: '48px 24px', background: '#f8f9fa' }}>
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
          <h2 style={{ fontSize: '24px', fontWeight: 700, color: '#111827', marginBottom: '8px' }}>
            Platform Services
          </h2>
          <p style={{ color: '#6B7280', marginBottom: '32px', fontSize: '15px' }}>
            Reusable capabilities available to all Alberta government product teams
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '16px' }}>
            {SERVICES.map((svc) => (
              <div
                key={svc.name}
                style={{
                  background: '#fff',
                  borderRadius: '8px',
                  padding: '20px',
                  border: '1px solid #e5e7eb',
                  display: 'flex',
                  gap: '16px',
                  alignItems: 'flex-start',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                }}
              >
                <div
                  style={{
                    width: '40px',
                    height: '40px',
                    borderRadius: '10px',
                    background: `${svc.color}18`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '20px',
                    flexShrink: 0,
                  }}
                >
                  {svc.icon}
                </div>
                <div>
                  <div style={{ fontWeight: 600, fontSize: '15px', color: '#111827' }}>{svc.name}</div>
                  <div style={{ fontSize: '13px', color: '#6B7280', marginTop: '4px', lineHeight: 1.5 }}>
                    {svc.desc}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Footer */}
      <footer
        style={{
          background: '#00305A',
          color: 'rgba(255,255,255,0.7)',
          padding: '24px',
          textAlign: 'center',
          fontSize: '13px',
        }}
      >
        <div>© {new Date().getFullYear()} Government of Alberta · Alberta Digital Service Platform</div>
        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'center', gap: '24px', flexWrap: 'wrap' }}>
          <a
            href="https://govalta.github.io/adsp-monorepo"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'rgba(255,255,255,0.7)', textDecoration: 'none' }}
          >
            Documentation
          </a>
          <a
            href="https://govalta.github.io/adsp-monorepo/platform/deployment.html"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'rgba(255,255,255,0.7)', textDecoration: 'none' }}
          >
            Deployment Guide
          </a>
        </div>
      </footer>
    </div>
  );
}
