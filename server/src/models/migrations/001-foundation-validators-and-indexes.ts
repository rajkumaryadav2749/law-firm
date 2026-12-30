import {
  applyCollectionGovernance,
  computeMigrationChecksum,
  type DatabaseMigration,
  type PlannedMigrationAction,
} from '@/models/migrations/migrationRunner.js';
import { FOUNDATION_COLLECTION_SPECS } from '@/models/validators/collectionValidators.js';

export const FOUNDATION_MIGRATION_ID = '001-foundation-validators-and-indexes' as const;

export const foundationValidatorsAndIndexesMigration: DatabaseMigration = {
  id: FOUNDATION_MIGRATION_ID,
  description:
    'Apply MongoDB native $jsonSchema validators and critical unique/partial indexes for the 14 foundation & Pre-P012 guardrail collections',
  checksum: computeMigrationChecksum(FOUNDATION_COLLECTION_SPECS),

  describeActions(): readonly PlannedMigrationAction[] {
    const actions: PlannedMigrationAction[] = [];
    for (const spec of FOUNDATION_COLLECTION_SPECS) {
      actions.push({
        type: 'createCollection',
        collection: spec.collection,
        detail: `Ensure validator (${spec.validationLevel}/${spec.validationAction})`,
      });
      for (const indexSpec of spec.indexes) {
        actions.push({
          type: 'createIndex',
          collection: spec.collection,
          detail: `${indexSpec.name}${indexSpec.unique ? ' [unique]' : ''}`,
        });
      }
    }
    return actions;
  },

  async up(ctx): Promise<void> {
    for (const spec of FOUNDATION_COLLECTION_SPECS) {
      const actions = await applyCollectionGovernance(ctx.db, spec, { dryRun: ctx.dryRun });
      ctx.plannedActions.push(...actions);
    }
  },
};
