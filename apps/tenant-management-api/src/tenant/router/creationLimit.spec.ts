import { InvalidOperationError } from '@core-services/core-common';
import { Logger } from 'winston';
import { TenantRepository } from '../repository';
import { getCreationAllowance, TenantCreationLimitError, validateCreationLimit } from './creationLimit';

describe('creationLimit', () => {
  const email = 'beta-tester@test.co';
  const repositoryMock = { find: jest.fn() };
  const repository = repositoryMock as unknown as TenantRepository;
  const loggerMock = { debug: jest.fn() } as unknown as Logger;
  const administered = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `t${i}`, adminEmail: email }));

  beforeEach(() => {
    repositoryMock.find.mockReset();
  });

  describe('getCreationAllowance', () => {
    it('counts every tenant the email administers, whatever its status', async () => {
      repositoryMock.find.mockResolvedValueOnce(administered(1));

      await expect(getCreationAllowance(repository, email, 2)).resolves.toEqual({ limit: 2, used: 1, remaining: 1 });
      expect(repositoryMock.find).toHaveBeenCalledWith({ adminEmailEquals: email });
    });

    it('reports no tenants left once the limit is used', async () => {
      repositoryMock.find.mockResolvedValueOnce(administered(3));

      await expect(getCreationAllowance(repository, email, 2)).resolves.toEqual({ limit: 2, used: 3, remaining: 0 });
    });

    it('reports no limit for an exempt caller', async () => {
      repositoryMock.find.mockResolvedValueOnce(administered(5));

      await expect(getCreationAllowance(repository, email, null)).resolves.toEqual({
        limit: null,
        used: 5,
        remaining: null,
      });
    });

    it.each([undefined, ''])(
      'refuses a caller without an email (%p) rather than counting every tenant',
      async (missing) => {
        await expect(getCreationAllowance(repository, missing, 1)).rejects.toThrow(InvalidOperationError);
        expect(repositoryMock.find).not.toHaveBeenCalled();
      },
    );
  });

  describe('validateCreationLimit', () => {
    it('passes under the limit', async () => {
      repositoryMock.find.mockResolvedValueOnce(administered(1));

      await expect(validateCreationLimit(loggerMock, repository, email, 2)).resolves.toBeUndefined();
    });

    it.each([
      [1, 1],
      [2, 3],
    ])('refuses with 429 when the limit is %p and the caller administers %p', async (limit, used) => {
      repositoryMock.find.mockResolvedValueOnce(administered(used));

      const refusal = validateCreationLimit(loggerMock, repository, email, limit);

      await expect(refusal).rejects.toThrow(TenantCreationLimitError);
      await expect(refusal).rejects.toMatchObject({ extra: { statusCode: 429 } });
    });

    it('names the limit and what the caller can do next', async () => {
      repositoryMock.find.mockResolvedValueOnce(administered(1));

      await expect(validateCreationLimit(loggerMock, repository, email, 1)).rejects.toThrow(
        'You can create up to 1 tenant and you already administer 1. ' +
          'To create another, ask the ADSP team to raise the limit or remove one of your tenants.',
      );
    });

    it('uses the plural for a limit above one', async () => {
      repositoryMock.find.mockResolvedValueOnce(administered(2));

      await expect(validateCreationLimit(loggerMock, repository, email, 2)).rejects.toThrow(
        'You can create up to 2 tenants and you already administer 2.',
      );
    });

    it('refuses everyone when the limit is 0', async () => {
      repositoryMock.find.mockResolvedValueOnce([]);

      await expect(validateCreationLimit(loggerMock, repository, email, 0)).rejects.toThrow(TenantCreationLimitError);
    });
  });
});
