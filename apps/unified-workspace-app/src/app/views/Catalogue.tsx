import { useState } from 'react';
import { GoabBadge, GoabButton, GoabDropdown, GoabDropdownItem, GoabGrid, GoabText } from '@abgov/react-components';
import type { GoabIconType } from '@abgov/ui-components-common';
import { EmptyState } from '../components/EmptyState';
import { FilterBar } from '../components/FilterBar';
import type { IconTone } from '../components/IconTile';
import { IconTile } from '../components/IconTile';
import { LoadState } from '../components/LoadState';
import { PageHeader } from '../components/PageHeader';
import { useApi } from '../useApi';

type CatalogueCategory = 'app' | 'documentation' | 'service' | 'infrastructure' | 'workspace';

interface CatalogueEntry {
  id: string;
  name: string;
  description: string;
  category: CatalogueCategory;
  access: 'everyone' | 'platform';
  url: string;
  internal?: boolean;
}

const ALL_CATEGORIES = 'all';

const CATEGORIES: Array<{ id: CatalogueCategory; label: string; icon: GoabIconType; tone: IconTone }> = [
  { id: 'app', label: 'Applications', icon: 'apps', tone: 'brand' },
  { id: 'documentation', label: 'Documentation', icon: 'book', tone: 'info' },
  { id: 'service', label: 'Platform services', icon: 'layers', tone: 'accent' },
  { id: 'infrastructure', label: 'Infrastructure', icon: 'server', tone: 'warning' },
  { id: 'workspace', label: 'Workspace', icon: 'analytics', tone: 'success' },
];

function matches(entry: CatalogueEntry, search: string): boolean {
  const term = search.trim().toLowerCase();
  return !term || entry.name.toLowerCase().includes(term) || entry.description.toLowerCase().includes(term);
}

function open(entry: CatalogueEntry) {
  if (entry.internal) {
    window.location.hash = entry.url;
    return;
  }
  window.open(entry.url, '_blank', 'noopener,noreferrer');
}

function CatalogueCard({ entry, icon, tone }: { entry: CatalogueEntry; icon: GoabIconType; tone: IconTone }) {
  return (
    <article className="catalogue-card">
      <div className="catalogue-card__header">
        <IconTile icon={icon} tone={tone} />
        <GoabText tag="h3" size="heading-xs" mt="none" mb="none">
          {entry.name}
        </GoabText>
      </div>
      <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="none">
        {entry.description}
      </GoabText>
      <div className="catalogue-card__footer">
        <GoabButton
          type="tertiary"
          size="compact"
          trailingIcon={entry.internal ? undefined : 'open'}
          onClick={() => open(entry)}
        >
          Open<span className="sr-only"> {entry.name}</span>
        </GoabButton>
        {entry.access === 'platform' && <GoabBadge type="information" content="Platform users" />}
      </div>
    </article>
  );
}

export function Catalogue() {
  const api = useApi<{ entries?: CatalogueEntry[] }>('/api/catalogue');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>(ALL_CATEGORIES);

  const entries = api.data?.entries ?? [];
  const availableCategories = CATEGORIES.filter((c) => entries.some((entry) => entry.category === c.id));
  const visibleCategories = availableCategories.filter((c) => category === ALL_CATEGORIES || c.id === category);
  const visibleEntries = entries.filter((entry) => matches(entry, search));

  return (
    <div className="page">
      <PageHeader
        title="Services"
        description="Applications, documentation and tools on the platform."
        actions={
          <FilterBar search={search} onSearch={setSearch} placeholder="Search services">
            <GoabDropdown
              name="category"
              ariaLabel="Filter by category"
              value={category}
              width="14rem"
              onChange={(detail) => setCategory(detail.value ?? ALL_CATEGORIES)}
            >
              <GoabDropdownItem value={ALL_CATEGORIES} label="All categories" />
              {availableCategories.map((c) => (
                <GoabDropdownItem key={c.id} value={c.id} label={c.label} />
              ))}
            </GoabDropdown>
          </FilterBar>
        }
      />

      <LoadState loading={api.loading} error={api.error} onRetry={api.reload}>
        {visibleCategories.map((c) => {
          const inCategory = visibleEntries.filter((entry) => entry.category === c.id);
          if (inCategory.length === 0) return null;
          return (
            <section key={c.id} className="catalogue-section" aria-label={c.label}>
              <div className="section-header">
                <GoabText tag="h2" size="heading-s" mt="none" mb="none">
                  {c.label}
                </GoabText>
                <GoabText tag="span" size="body-xs" color="secondary" mt="none" mb="none">
                  {inCategory.length}
                </GoabText>
              </div>
              <GoabGrid minChildWidth="18rem" gap="m">
                {inCategory.map((entry) => (
                  <CatalogueCard key={entry.id} entry={entry} icon={c.icon} tone={c.tone} />
                ))}
              </GoabGrid>
            </section>
          );
        })}

        {visibleCategories.every((c) => !visibleEntries.some((entry) => entry.category === c.id)) && (
          <EmptyState
            icon="search"
            heading="No services found"
            description={
              entries.length === 0 ? 'There is nothing in the catalogue yet.' : 'Try a different search or category.'
            }
            action={
              entries.length > 0 && (search || category !== ALL_CATEGORIES) ? (
                <GoabButton
                  type="tertiary"
                  size="compact"
                  onClick={() => {
                    setSearch('');
                    setCategory(ALL_CATEGORIES);
                  }}
                >
                  Clear filters
                </GoabButton>
              ) : undefined
            }
          />
        )}
      </LoadState>
    </div>
  );
}
