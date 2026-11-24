import { isFormGenerationTool, isGenerationSavePoint, readGenerationProgress } from './formGeneration';

const plan = {
  type: 'form-generation-progress',
  phase: 'plan',
  total: 1,
  steps: [{ index: 1, type: 'category', label: 'Applicant details' }],
};

describe('readGenerationProgress', () => {
  it('starts empty when the tool has written nothing, and ignores output that is not progress', () => {
    // Act
    const progress = readGenerationProgress([{ type: 'other' }, null]);

    // Assert
    expect(progress).toEqual(expect.objectContaining({ total: 0, steps: [], done: false }));
  });

  it('lists the planned steps as pending, numbering and typing any that arrive without', () => {
    // Act
    const progress = readGenerationProgress([
      { type: 'form-generation-progress', phase: 'plan', reason: 'Two sections.', steps: [{ label: 'First' }, {}] },
    ]);

    // Assert
    expect(progress.total).toBe(2);
    expect(progress.reason).toBe('Two sections.');
    expect(progress.steps).toEqual([
      { index: 1, type: 'category', label: 'First', status: 'pending' },
      { index: 2, type: 'category', label: '', status: 'pending' },
    ]);
  });

  it('reports the outcome of the run when it completes', () => {
    // Act
    const progress = readGenerationProgress([
      plan,
      {
        type: 'form-generation-progress',
        phase: 'complete',
        saved: 0,
        failures: [{ index: 1, label: 'Applicant details', message: 'Invalid scope.' }],
        validation: { ok: false, errors: [{ path: '/', message: 'Missing elements.' }] },
      },
    ]);

    // Assert
    expect(progress).toEqual(
      expect.objectContaining({
        done: true,
        total: 1,
        saved: 0,
        recovered: [],
        notAttempted: [],
        failures: [{ index: 1, label: 'Applicant details', message: 'Invalid scope.' }],
        validation: { ok: false, errors: [{ path: '/', message: 'Missing elements.' }] },
      }),
    );
  });

  it('shows that the run is waiting for the AI service to have room', () => {
    // Act
    const progress = readGenerationProgress([
      plan,
      { type: 'form-generation-progress', phase: 'waiting', waitMs: 30000, index: 1 },
    ]);

    // Assert
    expect(progress.waiting).toEqual({ waitMs: 30000, index: 1 });
    expect(progress.steps).toHaveLength(1);
  });

  it('stops showing the wait as soon as the run calls again', () => {
    // Act
    const progress = readGenerationProgress([
      plan,
      { type: 'form-generation-progress', phase: 'waiting', waitMs: 30000, index: 1 },
      { type: 'form-generation-progress', phase: 'resumed', index: 1 },
    ]);

    // Assert
    expect(progress.waiting).toBeUndefined();
  });

  it('stops showing the wait once the run moves on', () => {
    // Act
    const progress = readGenerationProgress([
      plan,
      { type: 'form-generation-progress', phase: 'waiting', waitMs: 30000, index: 1 },
      { type: 'form-generation-progress', phase: 'step', index: 1, status: 'saved', attempt: 1, pass: 1 },
    ]);

    // Assert
    expect(progress.waiting).toBeUndefined();
    expect(progress.saved).toBe(1);
  });
});

describe('isGenerationSavePoint', () => {
  it.each([
    [{ type: 'form-generation-progress', phase: 'step', status: 'saved' }, true],
    [{ type: 'form-generation-progress', phase: 'complete' }, true],
    [{ type: 'form-generation-progress', phase: 'step', status: 'running' }, false],
    [{ type: 'form-generation-progress', phase: 'waiting', waitMs: 30000 }, false],
    [{ phase: 'complete' }, false],
  ])('tells the editor to reload the saved form only after a save: %p', (output, expected) => {
    // Act
    const savePoint = isGenerationSavePoint(output);

    // Assert
    expect(savePoint).toBe(expected);
  });
});

describe('isFormGenerationTool', () => {
  it.each([
    ['generate-form', true],
    ['formGenerationRun', true],
    ['formSchemaPatch', false],
    [undefined, false],
  ])('recognises the form generation tool by name: %p', (toolName, expected) => {
    // Act
    const generation = isFormGenerationTool(toolName);

    // Assert
    expect(generation).toBe(expected);
  });
});
