import { describe, it, expect, beforeEach } from 'vitest';
import { resetMocks, call, requireAuthMock, responses, ran, stripeMock, queries, emailMocks, OPERATOR, OTHER_OPERATOR, baseBooking, BOOKING_ID, JOB_ID, allStripeFns } from './_bookings-test-setup.js';

describe('POST /api/bookings/:id/decline', () => {
  const declineResponses = (booking = baseBooking) => [
    [/^SELECT \* FROM bookings WHERE id/, [booking]],
    [/^UPDATE bookings SET status = 'cancelled'/, [{ ...booking, status: 'cancelled' }]],
    [/^SELECT email FROM users/, [{ email: 'cora@example.com' }]],
    [/^SELECT title FROM jobs/, [{ title: 'Roof survey' }]],
  ];

  beforeEach(() => {
    resetMocks();
    requireAuthMock.mockResolvedValue(OPERATOR);
  });

  it('only lets the booked operator decline', async () => {
    responses.current = declineResponses();
    requireAuthMock.mockResolvedValue(OTHER_OPERATOR);
    expect((await call('POST', `/${BOOKING_ID}/decline`)).status).toBe(403);
    expect(stripeMock.paymentIntents.cancel).not.toHaveBeenCalled();
  });

  it('cancels the booking, reopens the job, emails the client and releases the authorization', async () => {
    responses.current = declineResponses();
    stripeMock.paymentIntents.cancel.mockResolvedValue({ id: 'pi_123', status: 'canceled' });

    const res = await call('POST', `/${BOOKING_ID}/decline`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
    expect(queries().find((q) => /^UPDATE jobs SET status = 'open'/.test(q.text)).values).toEqual([JOB_ID]);
    expect(emailMocks.sendBookingDeclinedEmail).toHaveBeenCalledWith('cora@example.com', { title: 'Roof survey' });
    expect(stripeMock.paymentIntents.cancel).toHaveBeenCalledWith('pi_123');
  });

  it('409s without touching Stripe when the booking is not pending', async () => {
    responses.current = [declineResponses()[0]];
    expect((await call('POST', `/${BOOKING_ID}/decline`)).status).toBe(409);
    expect(ran(/^UPDATE jobs/)).toBe(false);
    expect(stripeMock.paymentIntents.cancel).not.toHaveBeenCalled();
  });

  it('still declines when the Stripe cancel fails (uncaptured PIs expire on their own)', async () => {
    responses.current = declineResponses();
    stripeMock.paymentIntents.cancel.mockRejectedValue(new Error('stripe down'));
    const res = await call('POST', `/${BOOKING_ID}/decline`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
  });

  it('skips the Stripe cancel when the booking has no PaymentIntent', async () => {
    responses.current = declineResponses({ ...baseBooking, stripe_payment_intent_id: null });
    expect((await call('POST', `/${BOOKING_ID}/decline`)).status).toBe(200);
    expect(stripeMock.paymentIntents.cancel).not.toHaveBeenCalled();
  });
});