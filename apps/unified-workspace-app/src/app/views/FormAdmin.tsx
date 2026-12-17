import { useState, useEffect } from 'react';
import { isPlatformAdmin } from '../access';
import { responseError } from '../apiError';
import { MissingRoleState } from '../components/MissingRoleState';
import { FORM_ADMIN_ROLE, fetchTenantForms, useReaderTenants } from '../tenantRecords';
import type { SessionResponse } from '../types';
import { useLinks } from '../links';

interface FormAdminProps {
  session: SessionResponse;
}

interface FormDefinition {
  id: string;
  name: string;
  tenantName: string;
  tenantId: string;
  submissionCount: number;
  dispositionCount?: number;
  createdAt: string;
  status: 'published' | 'draft' | 'archived';
}

const STATUS_STYLE: Record<string, { bg: string; color: string }> = {
  published: { bg: '#D1FAE5', color: '#065F46' },
  draft: { bg: '#FEF3C7', color: '#92400E' },
  archived: { bg: '#F3F4F6', color: '#6B7280' },
};

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return iso;
  }
}

export function FormAdmin({ session }: FormAdminProps) {
  const admin = isPlatformAdmin(session);
  const reader = useReaderTenants(FORM_ADMIN_ROLE, !admin);
  const { formAdminUrl } = useLinks();
  const [forms, setForms] = useState<FormDefinition[]>([]);
  const [fetching, setFetching] = useState(true);
  const loading = fetching || reader.loading;
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft' | 'archived'>('all');
  const [tenantFilter, setTenantFilter] = useState('all');

  useEffect(() => {
    if (!admin) {
      if (reader.loading) return;
      setFetching(true);
      fetchTenantForms(reader.connected)
        .then(({ forms: records }) => setForms(records))
        .catch((e: Error) => setError(e.message))
        .finally(() => setFetching(false));
      return;
    }
    setFetching(true);
    setError('');
    fetch('/api/forms')
      .then(async (r) => {
        if (!r.ok) throw new Error(await responseError(r));
        return r.json();
      })
      .then((d) => setForms(d.forms ?? []))
      .catch((e: Error) => setError(e.message))
      .finally(() => setFetching(false));
  }, [admin, reader.loading, reader.connected]);

  const tenants = Array.from(new Set(forms.map((f) => f.tenantName))).sort();

  const filtered = forms.filter((f) => {
    const matchSearch =
      !search ||
      f.name.toLowerCase().includes(search.toLowerCase()) ||
      f.tenantName.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === 'all' || f.status === statusFilter;
    const matchTenant = tenantFilter === 'all' || f.tenantName === tenantFilter;
    return matchSearch && matchStatus && matchTenant;
  });

  const totalSubmissions = filtered.reduce((sum, f) => sum + (f.submissionCount || 0), 0);

  if (reader.missingRole) {
    return <MissingRoleState page="Form Admin" roleName="form-admin" />;
  }

  const card: React.CSSProperties = {
    background: '#fff',
    borderRadius: '8px',
    border: '1px solid #e5e7eb',
    padding: '20px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div>
        <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#111827' }}>Form Admin</h2>
        <p style={{ margin: '4px 0 0', color: '#6B7280', fontSize: '14px' }}>
          Unified view of all form definitions across tenants
        </p>
      </div>

      {/* Stats row */}
      {!loading && !error && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '12px' }}>
          {[
            { label: 'Total Forms', value: forms.length, color: '#3B82F6' },
            { label: 'Published', value: forms.filter((f) => f.status === 'published').length, color: '#10B981' },
            { label: 'Draft', value: forms.filter((f) => f.status === 'draft').length, color: '#F59E0B' },
            {
              label: 'Total Submissions',
              value: forms.reduce((s, f) => s + (f.submissionCount || 0), 0),
              color: '#6366F1',
            },
          ].map((s) => (
            <div key={s.label} style={{ ...card, padding: '14px 16px' }}>
              <div style={{ fontSize: '24px', fontWeight: 700, color: s.color }}>{s.value}</div>
              <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '2px' }}>{s.label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Filters */}
      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search forms or tenants..."
          style={{
            flex: 1,
            minWidth: '200px',
            padding: '8px 10px',
            border: '1px solid #d1d5db',
            borderRadius: '6px',
            fontSize: '14px',
          }}
        />
        {tenants.length > 1 && (
          <select
            value={tenantFilter}
            onChange={(e) => setTenantFilter(e.target.value)}
            style={{
              padding: '8px 10px',
              border: '1px solid #d1d5db',
              borderRadius: '6px',
              fontSize: '14px',
              background: '#fff',
            }}
          >
            <option value="all">All Tenants</option>
            {tenants.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        )}
        <div style={{ display: 'flex', gap: '4px' }}>
          {(['all', 'published', 'draft', 'archived'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              style={{
                padding: '6px 12px',
                fontSize: '13px',
                fontWeight: statusFilter === s ? 600 : 400,
                background: statusFilter === s ? '#111827' : 'transparent',
                color: statusFilter === s ? '#fff' : '#374151',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                cursor: 'pointer',
              }}
            >
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          style={{
            padding: '16px',
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '6px',
            color: '#991B1B',
            fontSize: '14px',
          }}
        >
          {error}
        </div>
      )}

      {/* Forms table */}
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
            <thead>
              <tr style={{ background: '#F9FAFB', borderBottom: '1px solid #e5e7eb' }}>
                {['Form Name', 'Tenant', 'Status', 'Submissions', 'Created', 'Actions'].map((h) => (
                  <th
                    key={h}
                    style={{
                      padding: '10px 16px',
                      textAlign: 'left',
                      fontWeight: 600,
                      fontSize: '12px',
                      color: '#6B7280',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: '#9CA3AF' }}>
                    Loading form definitions…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: '#9CA3AF' }}>
                    No forms match your filters.
                  </td>
                </tr>
              ) : (
                filtered.map((form, i) => (
                  <tr key={form.id} style={{ borderBottom: i < filtered.length - 1 ? '1px solid #F3F4F6' : 'none' }}>
                    <td style={{ padding: '12px 16px', fontWeight: 600, color: '#111827' }}>{form.name}</td>
                    <td style={{ padding: '12px 16px' }}>
                      <span
                        style={{
                          padding: '2px 8px',
                          background: '#EFF6FF',
                          color: '#1D4ED8',
                          borderRadius: '12px',
                          fontSize: '12px',
                        }}
                      >
                        {form.tenantName}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <span
                        style={{
                          padding: '3px 10px',
                          borderRadius: '12px',
                          fontSize: '12px',
                          fontWeight: 600,
                          ...(STATUS_STYLE[form.status] ?? STATUS_STYLE['draft']),
                        }}
                      >
                        {form.status}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px', color: '#374151' }}>
                      {form.submissionCount.toLocaleString()}
                      {form.dispositionCount != null && (
                        <span style={{ color: '#9CA3AF', fontSize: '12px' }}>
                          {' '}
                          / {form.dispositionCount.toLocaleString()} reviewed
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '12px 16px', color: '#6B7280', fontSize: '13px', whiteSpace: 'nowrap' }}>
                      {formatDate(form.createdAt)}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <a
                        href={
                          formAdminUrl
                            ? `${formAdminUrl}/${encodeURIComponent(form.tenantName)}/definitions`
                            : undefined
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '13px',
                          fontWeight: 500,
                          color: 'var(--alberta-blue, #0070C4)',
                          textDecoration: 'none',
                          padding: '4px 8px',
                          borderRadius: '4px',
                          border: '1px solid var(--alberta-blue, #0070C4)',
                          whiteSpace: 'nowrap',
                        }}
                        onMouseEnter={(e) => {
                          (e.currentTarget as HTMLAnchorElement).style.background = '#E8F2FA';
                        }}
                        onMouseLeave={(e) => {
                          (e.currentTarget as HTMLAnchorElement).style.background = 'transparent';
                        }}
                      >
                        Open ↗
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {!loading && filtered.length > 0 && (
              <tfoot>
                <tr style={{ background: '#F9FAFB', borderTop: '1px solid #e5e7eb' }}>
                  <td colSpan={3} style={{ padding: '10px 16px', fontSize: '12px', color: '#6B7280' }}>
                    Showing {filtered.length} of {forms.length} forms
                  </td>
                  <td style={{ padding: '10px 16px', fontSize: '12px', color: '#6B7280' }}>
                    {totalSubmissions.toLocaleString()} total
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
