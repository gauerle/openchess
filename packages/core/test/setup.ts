import fc from 'fast-check';

// Fixed seed so every run gives the same result; set FC_SEED to explore others.
fc.configureGlobal({ seed: Number(process.env.FC_SEED ?? 20261203), numRuns: 200 });
