import { ValueServiceClient } from '../client';
import { createReportCatalog } from './index';

describe('createReportCatalog', () => {
  const client = {} as ValueServiceClient;

  it('registers pdf summary and no other pdf sections', () => {
    const catalog = createReportCatalog(client);

    expect(catalog.pdf.summary).toEqual(expect.any(Function));
    expect(catalog.pdf.trends).toBeUndefined();
    expect(catalog.pdf.topResources).toBeUndefined();
    expect(catalog.form).toBeUndefined();
  });

  it.each(['summary', 'topResources'] as const)('registers the agent %s handler', (sectionId) => {
    // Arrange
    const catalog = createReportCatalog(client);

    // Act
    const handler = catalog.agent[sectionId];

    // Assert
    expect(handler).toEqual(expect.any(Function));
  });

  it.each(['trends', 'insights', 'apiDrilldown'] as const)('leaves the agent %s section unregistered', (sectionId) => {
    // Arrange
    const catalog = createReportCatalog(client);

    // Act
    const handler = catalog.agent[sectionId];

    // Assert
    expect(handler).toBeUndefined();
  });
});
