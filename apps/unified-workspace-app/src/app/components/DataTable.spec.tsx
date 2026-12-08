import { render, screen } from '@testing-library/react';
import { DataTable } from './DataTable';

describe('DataTable', () => {
  test('wraps the table in a horizontally scrolling container', () => {
    const { container } = render(
      <DataTable>
        <tbody />
      </DataTable>,
    );

    expect(container.querySelector('.table-scroll goa-table')).not.toBeNull();
  });

  test('renders the table rows', () => {
    render(
      <DataTable>
        <tbody>
          <tr>
            <td>Platform</td>
          </tr>
        </tbody>
      </DataTable>,
    );

    expect(screen.getByText('Platform')).toBeTruthy();
  });

  test('makes the table full width', () => {
    const { container } = render(
      <DataTable>
        <tbody />
      </DataTable>,
    );

    expect(container.querySelector('goa-table')?.getAttribute('width')).toBe('100%');
  });
});
