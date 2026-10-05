// Express 5 (path-to-regexp v8) rejects Express 4 patterns such as '/*' when
// the route is registered, which happens at import time — so a bad pattern
// crashes the server on boot while tsc and the other tests still pass. Loading
// every router here turns that into a test failure.

import fs from 'fs';
import path from 'path';

// Any property access returns a no-op function, so modules that build queues,
// Redis clients or Prisma calls at import time load without real services.
const stub = (): unknown =>
  new Proxy(function noop() {}, {
    get: (_t, prop) => (prop === '__esModule' ? true : prop === 'then' ? undefined : stub()),
    apply: () => stub(),
    construct: () => stub() as object,
  });

jest.mock('../../config/db', () => ({ __esModule: true, default: stub() }));
jest.mock('../../services/queueService', () => stub());
jest.mock('ioredis', () => stub());
jest.mock('bullmq', () => stub());
jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));

const routeFiles = fs
  .readdirSync(path.join(__dirname, '..'))
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'));

describe('route modules', () => {
  it.each(routeFiles)('%s registers without a path syntax error', (file) => {
    expect(() => {
      jest.isolateModules(() => {
        require(path.join(__dirname, '..', file));
      });
    }).not.toThrow();
  });
});
