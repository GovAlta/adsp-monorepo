import type { PermissionCatalogue } from './types';

export * from './compare';
export * from './schema';
export * from './types';
export * from './validate';

export const emptyCatalogue = (): PermissionCatalogue => ({ groups: [], permissions: [] });
