// The stores on the database's own rules, run in a Postgres in memory.
import { beforeAll } from 'vitest';
import { storesContract } from '../core/stores.contract';
import { localDatabase, type LocalDatabase } from './__fixtures__/localDatabase';
import { cloudStores } from './cloudStores';

let local: LocalDatabase;
beforeAll(async () => { local = await localDatabase(); }, 60_000);

storesContract('On the database', () => ({
  as(person) {
    // The library asks for its client on every call, so the account is there by then.
    const account = local.signUp(person);
    return cloudStores(async () => { await account; return local.client(person); });
  },
  damage(workspaceId, hash) { local.files.get(`snapshots/${workspaceId}/${hash}`)![0] ^= 1; },
}));
