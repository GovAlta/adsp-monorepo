import { GoabTable } from '@abgov/react-components';
import { RootState } from '@store/index';
import { selectSectionDisplayState } from '@store/serviceReports/selectors';
import React, { FunctionComponent } from 'react';
import { useSelector } from 'react-redux';
import { ReportSectionProps, TopResource, TopResourcesColumnDescriptor } from '../registry/types';
import { PlaceholderBlock } from '../styled-components';
import { ReportSection } from './reportSection';
import { formatMetricValue } from './summaryMetricsSection';

interface TopResourcesTableProps {
  resources: TopResource[];
  columns: TopResourcesColumnDescriptor[];
}

const TopResourcesTable: FunctionComponent<TopResourcesTableProps> = ({ resources, columns }) => (
  <GoabTable width="100%" testId="reports-top-resources-table">
    <thead>
      <tr>
        <th>Name</th>
        {columns.map((column) => (
          <th key={column.id} className="goa-table-number-header">
            {column.label}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {resources.map((resource) => (
        <tr key={resource.id} data-testid={`reports-top-resource-${resource.id}`}>
          <td>{resource.label}</td>
          {columns.map((column) => (
            <td key={column.id} className="goa-table-number-column">
              {formatMetricValue(resource.values?.[column.id], column.format)}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </GoabTable>
);

export const TopResourcesSection: FunctionComponent<ReportSectionProps> = ({ descriptor }) => {
  const state = useSelector((root: RootState) => selectSectionDisplayState(descriptor.id, 'topResources')(root));
  const title = descriptor.topResourcesLabel ? `Top ${descriptor.topResourcesLabel}` : 'Top resources';
  const resources = Array.isArray(state.data) ? (state.data as TopResource[]) : [];

  return (
    <ReportSection
      title={title}
      testId="reports-section-top-resources"
      state={state}
      placeholder={<PlaceholderBlock $minHeight="8rem" data-testid="reports-top-resources-placeholder" />}
    >
      {resources.length > 0 && (
        <TopResourcesTable resources={resources} columns={descriptor.topResourcesColumns ?? []} />
      )}
    </ReportSection>
  );
};
