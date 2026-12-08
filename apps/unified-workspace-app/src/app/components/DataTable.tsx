import type { ReactNode } from 'react';
import { GoabTable } from '@abgov/react-components';

interface DataTableProps {
  children: ReactNode;
}

export function DataTable({ children }: DataTableProps) {
  return (
    <div className="table-scroll">
      <GoabTable width="100%">{children}</GoabTable>
    </div>
  );
}
