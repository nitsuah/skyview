import { describe, it, expect, beforeEach } from 'vitest';
import { resetMocks, call, requireAuthMock, responses, setResponses, queries, CLIENT, OPERATOR, OTHER_OPERATOR, ADMIN, baseBooking, BOOKING_ID } from './_bookings-test-setup.js';

describe('GET /api/bookings and /api/bookings/:id', () => {
  beforeEach(() => {
    resetMocks();
  });

  it('lists only the caller\'s own bookings by role', async () => {
    requireAuthMock.mockResolvedValue(CLIENT);
    setResponses([[/FROM bookings b/, [baseBooking]]]);
    const res = await call('GET', '');
    expect(res.body).toEqual([baseBooking]);
    expect(queries()[0].text).toMatch(/WHERE b.client_id = \?/);
    expect(queries()[0].values).toEqual([CLIENT.id]);
  });

  it('lets a party or an admin read a booking, but not a stranger', async () => {
    setResponses([[/SELECT \* FROM bookings WHERE id/, [baseBooking]]]);
    requireAuthMock.mockResolvedValue(OPERATOR);
    expect((await call('GET', `/${BOOKING_ID}`)).status).toBe(200);
    requireAuthMock.mockResolvedValue(ADMIN);
    expect((await call('GET', `/${BOOKING_ID}`)).status).toBe(200);
    requireAuthMock.mockResolvedValue(OTHER_OPERATOR);
    expect((await call('GET', `/${BOOKING_ID}`)).status).toBe(403);
  });
});