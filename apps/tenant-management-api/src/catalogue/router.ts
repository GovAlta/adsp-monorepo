import { UnauthorizedUserError, User } from '@abgov/adsp-service-sdk';
import { createValidationHandler } from '@core-services/core-common';
import {
  ADSP_ADMIN_ROLE,
  diffPermissionIds,
  isSameCatalogue,
  PermissionCatalogue,
  SaveCatalogueRequest,
  SaveCatalogueResult,
  StoredCatalogue,
  validateCatalogue,
} from '@core-services/permission-catalogue';
import { RequestHandler, Router } from 'express';
import { body } from 'express-validator';
import { Logger } from 'winston';

export interface CatalogueStore {
  get(): Promise<StoredCatalogue>;
  create(
    catalogue: PermissionCatalogue,
    expectedRevision: number | null,
    expectedLastUpdated: string | null,
  ): Promise<{ revision: number; lastUpdated: string }>;
  activate(revision: number): Promise<void>;
}

export interface CatalogueRouterProps {
  logger: Logger;
  store: CatalogueStore;
  now?: () => Date;
}

const LOG_CONTEXT = 'permission-catalogue-router';

const formatUser = (user: User) => `${user.name} (ID: ${user.id})`;

const assertAdspAdmin: RequestHandler = (req, _res, next) => {
  const user = req.user as User;
  if (!user?.isCore || !user.roles?.includes(ADSP_ADMIN_ROLE)) {
    next(new UnauthorizedUserError('manage the permission catalogue', user));
  } else {
    next();
  }
};

export function createCatalogueRouter({ logger, store, now = () => new Date() }: CatalogueRouterProps): Router {
  const router = Router();
  router.use(assertAdspAdmin);

  router.get('/catalogue', async (_req, res, next) => {
    try {
      res.send(await store.get());
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/catalogue',
    createValidationHandler(
      body('expectedRevision').exists(),
      body('expectedRevision').optional({ nullable: true }).isInt({ min: 0 }).toInt(),
      body('expectedLastUpdated').exists(),
      body('expectedLastUpdated').optional({ nullable: true }).isISO8601(),
      body('catalogue').isObject(),
    ),
    async (req, res, next) => {
      try {
        const user = req.user as User;
        const { expectedRevision, expectedLastUpdated, catalogue }: SaveCatalogueRequest = req.body;
        // The API sets lastChange from the token, so a value from the client is dropped.
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { lastChange, ...content } = catalogue;

        const errors = validateCatalogue(content);
        if (errors.length) {
          res.status(400).send({ errorMessage: 'The permission catalogue is not valid.', errors });
          return;
        }

        const stored = await store.get();
        if (stored.revision !== null && isSameCatalogue(stored.catalogue, content)) {
          if (stored.activeRevision === null || stored.activeRevision < stored.revision) {
            await store.activate(stored.revision);
          }
          const result: SaveCatalogueResult = {
            revision: stored.revision,
            lastUpdated: stored.lastUpdated,
            changed: false,
          };
          res.send(result);
          return;
        }

        const saved = await store.create(
          { lastChange: { userId: user.id, userName: user.name, at: now().toISOString() }, ...content },
          expectedRevision,
          expectedLastUpdated,
        );

        const { added, changed, removed } = diffPermissionIds(stored.catalogue, content);
        logger.info(
          `Permission catalogue revision ${saved.revision} saved by ${formatUser(user)} ` +
            `(previous revision ${stored.revision ?? 'none'}). ` +
            `Added: ${added.join(', ') || 'none'}. Changed: ${changed.join(', ') || 'none'}. ` +
            `Removed: ${removed.join(', ') || 'none'}.`,
          { context: LOG_CONTEXT, user: formatUser(user) },
        );

        const result: SaveCatalogueResult = { ...saved, changed: true };
        res.send(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
