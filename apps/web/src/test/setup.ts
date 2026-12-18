import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { __setTransport, setAccess } from '@/api/http';
import { mockTransport, resetMock } from '@/mock/server';
import { clearTestSessions } from './utils';

__setTransport(mockTransport);
beforeEach(() => { resetMock(); setAccess(null); clearTestSessions(); });
afterEach(() => cleanup());
