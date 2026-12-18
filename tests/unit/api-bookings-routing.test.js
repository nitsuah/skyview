import { describe, it, expect, beforeEach } from 'vitest';
import { resetMocks, call, requireAuthMock } from './_bookings-test-setup.js';

describe('routing', () => {
  beforeEach(() => {
    resetMocks();
  });

  it('answers CORS preflight without auth', async () => {
    const res = await call('OPTIONS', '');
    expect(res.status).toBe(204);
    expect(requireAuthMock).not.toHaveBeenCalled();
  });

  it('404s unknown method/route combinations', async () => {
    expect((await call('DELETE', '')).status).toBe(404);
    expect((await call('GET', '/booking-1/confirm')).status).toBe(404);
  });

  it('401s every route when unauthenticated', async () => {
    requireAuthMock.mockResolvedValue(null);
    for (const [method, path] of [
      ['GET', ''], ['POST', ''], ['GET', '/booking-1'],
      ['POST', '/booking-1/confirm'], ['POST', '/booking-1/decline'], ['POST', '/booking-1/complete'], ['POST', '/booking-1/cancel'],
    ]) {
      expect((await call(method, path, method === 'POST' ? {} : undefined)).status).toBe(401);
    }
  });
});