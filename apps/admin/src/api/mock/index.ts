import { setTransport } from '../client';
import { createMockServer } from './server';
import { createDb } from './seed';

let server: ReturnType<typeof createMockServer> | null = null;

/** Install the in-memory backend (VITE_API_MOCK=1). Pass `fresh` in tests for an isolated DB. */
export function installMock(opts: { fresh?: boolean; now?: () => Date } = {}) {
  if (!server || opts.fresh) server = createMockServer(createDb(opts.now));
  setTransport(server.transport);
  return server;
}
