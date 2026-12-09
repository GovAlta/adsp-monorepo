import { fireEvent, render, screen } from '@testing-library/react';
import { FilterBar } from './FilterBar';

describe('FilterBar', () => {
  test('shows the current search text', () => {
    const { container } = render(<FilterBar search="platform" onSearch={jest.fn()} />);

    expect(container.querySelector('goa-input')?.getAttribute('value')).toBe('platform');
  });

  test('uses the placeholder as the accessible label', () => {
    const { container } = render(<FilterBar search="" onSearch={jest.fn()} placeholder="Search by tenant" />);

    expect(container.querySelector('goa-input')?.getAttribute('arialabel')).toBe('Search by tenant');
  });

  test('reports typed search text', () => {
    const onSearch = jest.fn();
    const { container } = render(<FilterBar search="" onSearch={onSearch} />);

    fireEvent(
      container.querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'demo' } }),
    );

    expect(onSearch).toHaveBeenCalledWith('demo');
  });

  test('renders extra filters beside the search', () => {
    render(
      <FilterBar search="" onSearch={jest.fn()}>
        <span>Level filter</span>
      </FilterBar>,
    );

    expect(screen.getByText('Level filter')).toBeTruthy();
  });
});
