jest.mock('../llm/planner', () => ({ planFormGeneration: jest.fn() }));
jest.mock('../llm/stepBuilder', () => ({ generateStepPayload: jest.fn() }));
jest.mock('../../schema/definitionClient', () => ({
  getLatestFormDefinition: jest.fn(),
  updateFormDefinitionSchemas: jest.fn(),
}));
jest.mock('../increment/merge', () => ({ mergeIncrement: jest.fn() }));
jest.mock('../../schema/validateCore', () => ({ validateFormSchemas: jest.fn() }));

import type { Logger } from 'winston';
import { getLatestFormDefinition, updateFormDefinitionSchemas } from '../../schema/definitionClient';
import { validateFormSchemas } from '../../schema/validateCore';
import { mergeIncrement } from '../increment/merge';
import { planFormGeneration } from '../llm/planner';
import { generateStepPayload } from '../llm/stepBuilder';
import type { GenerationPlan } from '../types';
import { runFormGeneration, type FormBuildProgress } from './orchestrator';

const logger = { log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
const form = { dataSchema: { type: 'object', properties: { name: { type: 'string' } } }, uiSchema: { type: 'Categorization', elements: [] } };

const plan: GenerationPlan = {
  complexity: 'COMPLEX',
  reason: 'Three sections.',
  variant: 'pages',
  categoryLabels: ['Applicant', 'Income', 'Household'],
  steps: [
    { index: 0, type: 'category', label: 'Applicant' },
    { index: 1, type: 'category', label: 'Income' },
    { index: 2, type: 'category', label: 'Household' },
  ] as GenerationPlan['steps'],
};

function run(overrides: Partial<Parameters<typeof runFormGeneration>[0]> = {}) {
  const emit = jest.fn(async () => undefined);
  const checkpoints: FormBuildProgress[] = [];
  const result = runFormGeneration({
    agents: {} as never,
    client: {} as never,
    logger,
    tenantId: 'tenant',
    formDefinitionId: 'income-support',
    requirement: 'Build it',
    documents: [],
    variant: 'pages',
    emit,
    onCheckpoint: async (progress) => {
      checkpoints.push(structuredClone(progress));
    },
    ...overrides,
  });
  return { result, emit, checkpoints };
}

describe('runFormGeneration checkpoints', () => {
  beforeEach(() => {
    jest.mocked(getLatestFormDefinition).mockResolvedValue(form as never);
    jest.mocked(updateFormDefinitionSchemas).mockResolvedValue(undefined as never);
    jest.mocked(planFormGeneration).mockResolvedValue(plan);
    jest.mocked(generateStepPayload).mockResolvedValue({
      dataSchemaProperties: { field: { type: 'string' } },
      uiElements: [{ type: 'Control', scope: '#/properties/field' }],
    } as never);
    jest.mocked(mergeIncrement).mockReturnValue({ ok: true, dataSchema: form.dataSchema, uiSchema: form.uiSchema } as never);
    jest
      .mocked(validateFormSchemas)
      .mockReturnValue({ ok: true, errors: [], counts: { propertyCount: 1, categoryCount: 3, controlCount: 1 } } as never);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('saves the plan, then each step as it is saved', async () => {
    const { result, checkpoints } = run();

    await result;

    expect(checkpoints.map(({ savedIndexes }) => savedIndexes)).toEqual([[], [0], [0, 1], [0, 1, 2]]);
    expect(checkpoints[0].plan).toEqual(plan);
  });

  it('continues a stopped build from its checkpoint without planning again or rebuilding saved steps', async () => {
    const { result, emit, checkpoints } = run({ resume: { plan, savedIndexes: [0, 1] } });

    const outcome = await result;

    expect(planFormGeneration).not.toHaveBeenCalled();
    expect(generateStepPayload).toHaveBeenCalledTimes(1);
    expect(generateStepPayload).toHaveBeenCalledWith(expect.objectContaining({ step: plan.steps[2] }));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ phase: 'step', index: 0, status: 'saved' }));
    expect(checkpoints[checkpoints.length - 1].savedIndexes).toEqual([0, 1, 2]);
    expect(outcome).toMatchObject({ total: 3, saved: 3, savedLabels: ['Applicant', 'Income', 'Household'] });
  });
});
