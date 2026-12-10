/**
 * Vercel serverless entry point.
 *
 * Vercel's Node runtime looks for files under `api/`. This re-exports the
 * Express app (a default export of `src/index.ts`) so every request routed
 * here by `vercel.json` is handled by the same app used locally.
 *
 * `src/index.ts` already skips `app.listen()` when the `VERCEL` env var is set,
 * so importing it here does not open a port.
 */
import app from '../src/index';

export default app;
