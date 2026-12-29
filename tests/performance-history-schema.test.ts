import { describe, expect, it } from 'vitest';
import { emptyData } from '../src/data/types';
import { ValidationError, validateData } from '../src/data/schema';

const snapshot = {
  date: '2026-12-19',
  tasksScore: 80,
  projectsScore: null,
  goalsScore: null,
  overallScore: null,
  tasksTotal: 5,
  tasksDone: 4,
  tasksInProgress: 1,
  projectsEligible: 0,
  projectsDone: 0,
  projectsTotalTasks: 0,
  projectsDoneTasks: 0,
  goalsCount: 0,
  goalsCompleted: 0,
  goalsAvgProgress: null,
  dimensionsAvailable: 1,
};

describe('performanceHistory schema compatibility', () => {
  it('accepts date-keyed snapshots without an id', () => {
    const data = validateData({
      ...emptyData(),
      performanceHistory: [{ ...snapshot }],
    });

    expect(data.performanceHistory).toHaveLength(1);
    expect(data.performanceHistory[0]).toMatchObject(snapshot);
    expect(data.performanceHistory[0]).not.toHaveProperty('id');
  });

  it('rejects duplicate dates instead of relying on a missing id', () => {
    expect(() =>
      validateData({
        ...emptyData(),
        performanceHistory: [{ ...snapshot }, { ...snapshot }],
      }),
    ).toThrow(/performanceHistory\[1\]\.date is duplicated/);
  });

  it('continues validating snapshot dates and metrics', () => {
    expect(() =>
      validateData({
        ...emptyData(),
        performanceHistory: [{ ...snapshot, date: 'not-a-date' }],
      }),
    ).toThrow(ValidationError);
  });
});
