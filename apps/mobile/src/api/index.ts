// App-wide API instance. EXPO_PUBLIC_API_MOCK=1 swaps the network for the in-memory mock backend.
import { authTokenStore } from '@/auth/store';
import { config } from '@/lib/config';
import { createApiClient, fetchTransport, type Transport } from './client';
import { makeEndpoints } from './endpoints';
import { createMockServer, type MockServer } from './mock/server';

export let mockServer: MockServer | null = null;
let transport: Transport;
if (config.mock) {
  mockServer = createMockServer({ latencyMs: 150, simulate: true });
  transport = mockServer.transport;
} else {
  transport = fetchTransport(config.apiUrl);
}

export const client = createApiClient({ transport, tokens: authTokenStore });
export const api = makeEndpoints(client);
export { ApiError } from './client';
export type * from './types';
