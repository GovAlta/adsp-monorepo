import { agentReport } from './services/agentReport';
import { getSectionLoader, resetSectionLoaders } from './serviceReportRegistry';
import { registerAgentReportLoaders } from './registerAgentLoaders';

describe('registerAgentReportLoaders', () => {
  afterEach(() => {
    resetSectionLoaders();
  });

  it.each(['summary', 'topResources'] as const)('registers a gateway loader for agent %s', (sectionId) => {
    // Arrange
    registerAgentReportLoaders();

    // Act
    const loader = getSectionLoader(agentReport.id, sectionId);

    // Assert
    expect(loader).toEqual(expect.any(Function));
  });

  it.each(['trends', 'insights', 'apiDrilldown'] as const)('leaves agent %s without a loader', (sectionId) => {
    // Arrange
    registerAgentReportLoaders();

    // Act
    const loader = getSectionLoader(agentReport.id, sectionId);

    // Assert
    expect(loader).toBeUndefined();
  });
});
