import type { ReactNode } from 'react';
import { GoabInput } from '@abgov/react-components';

interface FilterBarProps {
  search: string;
  onSearch: (value: string) => void;
  placeholder?: string;
  children?: ReactNode;
}

export function FilterBar({ search, onSearch, placeholder = 'Search', children }: FilterBarProps) {
  return (
    <div className="filter-bar">
      <div className="filter-bar__search">
        <GoabInput
          name="search"
          type="search"
          leadingIcon="search"
          ariaLabel={placeholder}
          placeholder={placeholder}
          value={search}
          width="100%"
          onChange={(event) => onSearch(event.value)}
        />
      </div>
      {children}
    </div>
  );
}
