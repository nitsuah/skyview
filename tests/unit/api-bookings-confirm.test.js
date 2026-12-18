import { describe, it, expect, beforeEach } from 'vitest';
import { resetMocks, call, requireAuthMock, responses, ran, stripeMock, availabilityMock, emailMocks, OPERATOR, OTHER_OPERATOR, CLIENT, baseBooking, BOOKING_ID, allStripeFns } from './_bookings-test-setup.js';

describe('POST /api/bookings/:id/confirm', () => {
  const confirmResponses = () => [
    [/^SELECT \* FROM bookings WHERE id/, [baseBooking]],
    [/^UPDATE bookings SET status = 'confirmed'/, [{ ...baseBooking, status: 'confirmed' }]],
    [/^SELECT email FROM users/, [{ email: 'cora@example.com' }]],
    [/^SELECT title FROM jobs/, [{ title: 'Roof survey' }]],
  ];

  beforeEach(() => {
    resetMocks();
  });

  it('only lets the booked operator confirm', async () => {
    responses.current = confirmResponses();
    requireAuthMock.mockResolvedValue(CLIENT);
    expect((await call('POST', `/${BOOKING_ID}/confirm`)).status).toBe(403);
    requireAuthMock.mockResolvedValue(OTHER_OPERATOR);
    expect((await call('POST', `/${BOOKING_ID}/confirm`)).status).toBe(403);
    requireAuthMock.mockResolvedValue(OPERATOR);
    responses.current = [];
    expect((await call('POST', `/${BOOKING_ID}/confirm`)).status).toBe(404);
  });

  it('409s when another accepted booking now overlaps', async () => {
    requireAuthMock.mockResolvedValue(OPERATOR);
    responses.current = confirmResponses();
    availabilityMock.mockResolvedValue({ ok: false, reason: 'Overlaps another booking' });
    const res = await call('POST', `/${BOOKING_ID}/confirm`);
    expect(res.status).toBe(409);
    expect(availabilityMock).toHaveBeenCalledWith(OPERATOR.id, baseBooking.scheduled_at, baseBooking.duration_hours, BOOKING_ID);
    expect(ran(/SET status = 'confirmed'/)).toBe(false);
  });

  it('confirms a pending booking, emails the client, and makes no Stripe call', async () => {
    requireAuthMock.mockResolvedValue(OPERATOR);
    responses.current = confirmResponses();
    const res = await call('POST', `/${BOOKING_ID}/confirm`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('confirmed');
    expect(emailMocks.sendBookingConfirmedEmail).toHaveBeenCalledWith('cora@example.com', { title: 'Roof survey' }, OPERATOR.name);
    for (const fn of allStripeFns()) expect(fn).not.toHaveBeenCalled();
  });

  it('409s when payment setup has not finished', async () => {
    requireAuthMock.mockResolvedValue(OPERATOR);
    responses.current = [[/^SELECT \* FROM bookings WHERE id/, [{ ...baseBooking, stripe_payment_intent_id: null }]]];
    expect((await call('POST', `/${BOOKING_ID}/confirm`)).status).toBe(409);
    expect(ran(/SET status = 'confirmed'/)).toBe(false);
  });

  it('409s when the booking is no longer pending', async () => {
    requireAuthMock.mockResolvedValue(OPERATOR);
    responses.current = [confirmResponses()[0]];
    expect((await call('POST', `/${BOOKING_ID}/confirm`)).status).toBe(409);
  });

  it('still confirms when the email fails', async () => {
    requireAuthMock.mockResolvedValue(OPERATOR);
    responses.current = confirmResponses();
    emailMocks.sendBookingConfirmedEmail.mockRejectedValue(new Error('smtp down'));
    expect((await call('POST', `/${BOOKING_ID}/confirm`)).status).toBe(200);
  });
});