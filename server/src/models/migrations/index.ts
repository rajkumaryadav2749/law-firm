import { foundationValidatorsAndIndexesMigration } from '@/models/migrations/001-foundation-validators-and-indexes.js';
import type { DatabaseMigration } from '@/models/migrations/migrationRunner.js';

export const ALL_MIGRATIONS: readonly DatabaseMigration[] = [
  foundationValidatorsAndIndexesMigration,
];
