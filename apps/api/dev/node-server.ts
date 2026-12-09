import { createHarness } from './harness';
const h = await createHarness(); await h.serve(Number(process.env.PORT ?? 8787)); console.log('TALLY API (node harness) on', process.env.PORT ?? 8787);
