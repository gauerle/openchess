import fc from 'fast-check';
import { seedFromEnv } from './seed';

// Fixed seed so every run gives the same result; set FC_SEED to explore others.
fc.configureGlobal({ seed: seedFromEnv(process.env.FC_SEED), numRuns: 200 });
