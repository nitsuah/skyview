import { describe, it, expect, beforeEach } from 'vitest';
import { resetMocks, call, requireAuthMock, responses, ran, stripeMock, stripeState, queries, callOrderOfQuery, emailMocks, CLIENT, OPERATOR, ADMIN, baseBooking, BOOKING_ID, allStripeFns } from './_bookings-test-setup.js';

describe('POST /api/bookings/:id/complete', () => {
  const completeResponses = ({ booking = { ...baseBooking, status: 'confirmed' }, opProfile = { stripe_account_id: 'acct_op', stripe_onboarded: true }, customerId = null } = {}) => [
    [/^SELECT b\.\*, j\.status AS job_status/, [{ ...booking, job_status: 'booked' }]],
    [/^UPDATE bookings SET status = 'completed'/, [{ ...booking, status: 'completed' }]],
    [/FROM operator_profiles WHERE user_id/, opProfile ? [opProfile] : []],
    [/^SELECT id, email, name, stripe_customer_id FROM users/, [{ id: CLIENT.id, email: 'cora@example.com', name: CLIENT.name, stripe_customer_id: customerId }]],
    [/^SELECT email, name FROM users/, [{ email: 'otto@example.com', name: OPERATOR.name }]],
    [/^SELECT title FROM jobs/, [{ title: 'Roof survey' }]],
  ];
  const stubStripeSuccess = () => {
    stripeMock.paymentIntents.capture.mockResolvedValue({ id: 'pi_123', latest_charge: 'ch_123' });
    stripeMock.transfers.create.mockResolvedValue({ id: 'tr_123' });
    stripeMock.customers.create.mockResolvedValue({ id: 'cus_new' });
    stripeMock.invoices.create.mockResolvedValue({ id: 'in_123' });
    stripeMock.invoiceItems.create.mockResolvedValue({ id: 'ii_123' });
    stripeMock.invoices.finalizeInvoice.mockResolvedValue({ id: 'in_123' });
    stripeMock.invoices.pay.mockResolvedValue({ id: 'in_123', paid: true });
  };
  const payoutStatuses = () => queries()
    .filter((q) => /^UPDATE bookings SET payout_status/.test(q.text))
    .map((q) => q.text.match(/payout_status = '(\w+)'/)[1]);

  beforeEach(() => {
    resetMocks();
    requireAuthMock.mockResolvedValue(CLIENT);
    stubStripeSuccess();
  });

  it('only lets the booking\'s client or an admin complete', async () => {
    responses.current = completeResponses();
    requireAuthMock.mockResolvedValue(OPERATOR);
    expect((await call('POST', `/${BOOKING_ID}/complete`)).status).toBe(403);
    requireAuthMock.mockResolvedValue(ADMIN);
    expect((await call('POST', `/${BOOKING_ID}/complete`)).status).toBe(200);
  });

  it('409s without capturing when the job was cancelled or the status is wrong', async () => {
    responses.current = [completeResponses()[0]];
    expect((await call('POST', `/${BOOKING_ID}/complete`)).status).toBe(409);
    expect(stripeMock.paymentIntents.capture).not.toHaveBeenCalled();
    expect(ran(/^UPDATE jobs/)).toBe(false);
  });

  it('captures, then completes the job, then pays out, invoices and emails the operator', async () => {
    responses.current = completeResponses();

    const res = await call('POST', `/${BOOKING_ID}/complete`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
    expect(stripeMock.paymentIntents.capture).toHaveBeenCalledWith('pi_123', {}, { idempotencyKey: `capture-${BOOKING_ID}-0` });
    expect(stripeMock.paymentIntents.capture.mock.invocationCallOrder[0])
      .toBeLessThan(callOrderOfQuery(/^UPDATE jobs SET status = 'completed'/));

    expect(stripeMock.transfers.create).toHaveBeenCalledWith(
      { amount: 8500, currency: 'usd', destination: 'acct_op', source_transaction: 'ch_123', metadata: { booking_id: BOOKING_ID } },
      { idempotencyKey: `transfer-${BOOKING_ID}` },
    );
    expect(queries().find((q) => /SET stripe_transfer_id/.test(q.text)).values).toEqual(['tr_123', BOOKING_ID]);

    expect(stripeMock.customers.create).toHaveBeenCalledWith(
      { email: 'cora@example.com', name: CLIENT.name, metadata: { skyview_user_id: CLIENT.id } },
      { idempotencyKey: `create-customer-${CLIENT.id}` },
    );
    expect(stripeMock.invoices.create).toHaveBeenCalledWith(
      { customer: 'cus_new', auto_advance: false, metadata: { booking_id: BOOKING_ID } },
      { idempotencyKey: `invoice-${BOOKING_ID}` },
    );
    expect(stripeMock.invoiceItems.create).toHaveBeenCalledWith(
      { customer: 'cus_new', invoice: 'in_123', amount: 10000, currency: 'usd', description: 'SkyView Drone Service: Roof survey' },
      { idempotencyKey: `invoice-item-${BOOKING_ID}` },
    );
    expect(stripeMock.invoices.pay).toHaveBeenCalledWith('in_123', { paid_out_of_band: true });

    expect(payoutStatuses()).toEqual(['pending', 'completed']);
    expect(emailMocks.sendBookingCompletedEmail).toHaveBeenCalledWith('otto@example.com', OPERATOR.name, { title: 'Roof survey' }, 8500);
  });

  it('moves to capture_failed, not completed or disputed, and leaves the job alone when capture fails', async () => {
    responses.current = completeResponses();
    stripeMock.paymentIntents.capture.mockRejectedValue(new Error('authorization expired'));

    const res = await call('POST', `/${BOOKING_ID}/complete`);

    expect(res.status).toBe(402);
    expect(res.body.booking.status).toBe('capture_failed');
    expect(ran(/^UPDATE bookings SET status = 'capture_failed'/)).toBe(true);
    expect(ran(/'disputed'/)).toBe(false);
    expect(ran(/^UPDATE jobs/)).toBe(false);
    expect(stripeMock.transfers.create).not.toHaveBeenCalled();
    expect(payoutStatuses()).toEqual([]);
  });

  it('keys each capture attempt separately so a retry is never a replay of the failed one', async () => {
    const attemptRow = (n) => completeResponses({ booking: { ...baseBooking, status: 'capture_failed', capture_attempts: n } });
    stripeMock.paymentIntents.capture.mockRejectedValueOnce(new Error('declined')).mockResolvedValue({ id: 'pi_123', latest_charge: 'ch_123' });
    stripeMock.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_123', status: 'requires_capture' });
    responses.current = attemptRow(1);
    expect((await call('POST', `/${BOOKING_ID}/complete`)).status).toBe(402);
    responses.current = attemptRow(2);
    expect((await call('POST', `/${BOOKING_ID}/complete`)).status).toBe(200);
    const keys = stripeMock.paymentIntents.capture.mock.calls.map((c) => c[2].idempotencyKey);
    expect(keys).toEqual([`capture-${BOOKING_ID}-1`, `capture-${BOOKING_ID}-2`]);
  });

  it('increments the attempt counter atomically in the claiming update', async () => {
    responses.current = completeResponses();
    await call('POST', `/${BOOKING_ID}/complete`);
    expect(queries().find((q) => /^UPDATE bookings SET status = 'completed'/.test(q.text)).text)
      .toMatch(/capture_attempts = capture_attempts \+ 1/);
  });

  it('treats a capture error as success when the PaymentIntent already succeeded', async () => {
    responses.current = completeResponses();
    stripeMock.paymentIntents.capture.mockRejectedValue(new Error('already captured'));
    stripeMock.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_123', status: 'succeeded', latest_charge: 'ch_123' });
    const res = await call('POST', `/${BOOKING_ID}/complete`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
    expect(ran(/^UPDATE bookings SET status = 'capture_failed'/)).toBe(false);
    expect(stripeMock.transfers.create).toHaveBeenCalled();
  });

  it('still fails when the PaymentIntent has not succeeded', async () => {
    responses.current = completeResponses();
    stripeMock.paymentIntents.capture.mockRejectedValue(new Error('expired'));
    stripeMock.paymentIntents.retrieve.mockResolvedValue({ id: 'pi_123', status: 'requires_payment_method' });
    expect((await call('POST', `/${BOOKING_ID}/complete`)).status).toBe(402);
  });

  it('treats a null capture result as a failure when payments are enabled', async () => {
    responses.current = completeResponses();
    stripeMock.paymentIntents.capture.mockResolvedValue(null);
    const res = await call('POST', `/${BOOKING_ID}/complete`);
    expect(res.status).toBe(402);
    expect(ran(/^UPDATE bookings SET status = 'capture_failed'/)).toBe(true);
    expect(ran(/^UPDATE jobs/)).toBe(false);
  });

  it('refuses completion without a PaymentIntent when payments are enabled', async () => {
    responses.current = completeResponses({ booking: { ...baseBooking, status: 'confirmed', stripe_payment_intent_id: null } });
    const res = await call('POST', `/${BOOKING_ID}/complete`);
    expect(res.status).toBe(409);
    expect(ran(/^UPDATE bookings SET status = 'completed'/)).toBe(false);
    expect(ran(/^UPDATE jobs/)).toBe(false);
  });

  // [status, completion allowed]
  it.each([
    ['pending', false],
    ['confirmed', true],
    ['in_progress', true],
    ['capture_failed', true],
    ['completed', false],
    ['cancelled', false],
    ['disputed', false],
  ])('booking status %s -> completion allowed: %s', async (status, allowed) => {
    responses.current = completeResponses({ booking: { ...baseBooking, status } });
    const res = await call('POST', `/${BOOKING_ID}/complete`);
    expect(res.status).toBe(allowed ? 200 : 409);
    expect(ran(/^UPDATE bookings SET status = 'completed'/)).toBe(allowed);
    expect(stripeMock.paymentIntents.capture).toHaveBeenCalledTimes(allowed ? 1 : 0);
  });

  it('retries a capture_failed booking through to completion', async () => {
    responses.current = completeResponses({ booking: { ...baseBooking, status: 'capture_failed' } });
    const res = await call('POST', `/${BOOKING_ID}/complete`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
    expect(ran(/^UPDATE jobs SET status = 'completed'/)).toBe(true);
  });

  it('keeps the completion but marks payout failed when the transfer fails', async () => {
    responses.current = completeResponses();
    stripeMock.transfers.create.mockRejectedValue(new Error('insufficient funds'));

    const res = await call('POST', `/${BOOKING_ID}/complete`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
    expect(ran(/^UPDATE jobs SET status = 'completed'/)).toBe(true);
    expect(payoutStatuses()).toEqual(['pending', 'failed']);
    expect(stripeMock.invoices.create).not.toHaveBeenCalled();
    expect(emailMocks.sendBookingCompletedEmail).not.toHaveBeenCalled();
  });

  it('marks payout failed when invoicing fails after the transfer', async () => {
    responses.current = completeResponses();
    stripeMock.invoices.finalizeInvoice.mockRejectedValue(new Error('invoice error'));
    expect((await call('POST', `/${BOOKING_ID}/complete`)).status).toBe(200);
    expect(stripeMock.transfers.create).toHaveBeenCalled();
    expect(payoutStatuses()).toEqual(['pending', 'failed']);
  });

  it('skips the transfer but still invoices when the operator has not finished Connect onboarding', async () => {
    responses.current = completeResponses({ opProfile: { stripe_account_id: 'acct_op', stripe_onboarded: false } });
    expect((await call('POST', `/${BOOKING_ID}/complete`)).status).toBe(200);
    expect(stripeMock.transfers.create).not.toHaveBeenCalled();
    expect(stripeMock.invoices.pay).toHaveBeenCalled();
    expect(payoutStatuses()).toEqual(['pending', 'completed']);
  });

  it('reuses an existing Stripe customer', async () => {
    responses.current = completeResponses({ customerId: 'cus_existing' });
    await call('POST', `/${BOOKING_ID}/complete`);
    expect(stripeMock.customers.create).not.toHaveBeenCalled();
    expect(stripeMock.invoices.create.mock.calls[0][0].customer).toBe('cus_existing');
  });

  it('completes the job without any payment calls when payments are off and the booking has no PaymentIntent', async () => {
    stripeState.client = null;
    responses.current = completeResponses({ booking: { ...baseBooking, status: 'confirmed', stripe_payment_intent_id: null } });
    const res = await call('POST', `/${BOOKING_ID}/complete`);
    expect(res.status).toBe(200);
    expect(ran(/^UPDATE jobs SET status = 'completed'/)).toBe(true);
    for (const fn of allStripeFns()) expect(fn).not.toHaveBeenCalled();
    expect(payoutStatuses()).toEqual([]);
  });

  it('completes the job without payment calls when Stripe is not configured', async () => {
    stripeState.client = null;
    responses.current = completeResponses();
    expect((await call('POST', `/${BOOKING_ID}/complete`)).status).toBe(200);
    expect(ran(/^UPDATE jobs SET status = 'completed'/)).toBe(true);
    expect(payoutStatuses()).toEqual([]);
  });
});