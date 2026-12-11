import type { PermissionCatalogue } from './types';

export * from './compare';
export * from './registration';
export * from './schema';
export * from './types';
export * from './validate';

export const emptyCatalogue = (): PermissionCatalogue => ({ groups: [], permissions: [] });
