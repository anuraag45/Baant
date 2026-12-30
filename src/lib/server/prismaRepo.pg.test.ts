import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe } from 'vitest';
import { PrismaRepo } from './prismaRepo';
import { describeRepoContract } from './repoContract';

/**
 * Runs the shared repo contract against a real PostgreSQL. Opt in with TEST_DATABASE_URL (the
 * schema must already be migrated). `npm run test:pg` starts a throwaway database and sets it.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('PrismaRepo on real PostgreSQL', () => {
  let db: PrismaClient;

  beforeAll(() => {
    db = new PrismaClient({ datasourceUrl: url });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  describeRepoContract(async () => {
    // Cascades remove members, expenses, shares, settlements, recurring, invites and devices.
    await db.household.deleteMany();
    return { repo: new PrismaRepo(db) };
  });
});
