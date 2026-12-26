import { memoryCloud } from './memoryStores';
import { storesContract } from './stores.contract';

storesContract('In memory', () => memoryCloud());
