import { vi } from 'vitest';

const sqlMock = vi.fn();
const transactionMock = vi.fn();
vi.mock('../../netlify/functions/utils/db.js', () => ({
  sql: Object.assign(sqlMock, { transaction: transactionMock }),
}));

const requireAuthMock = vi.fn();
vi.mock('../../netlify/functions/utils/auth.js', () => ({ requireAuth: requireAuthMock }));

const availabilityMock = vi.fn();
vi.mock('../../netlify/functions/utils/scheduling.js', () => ({ checkOperatorAvailability: availabilityMock }));

const emailMocks = {
  sendBookingConfirmedEmail: vi.fn(),
  sendBookingDeclinedEmail: vi.fn(),
  sendBookingCompletedEmail: vi.fn(),
};
vi.mock('../../netlify/functions/utils/email.js', () => emailMocks);

const stripeMock = {
  paymentIntents: { create: vi.fn(), cancel: vi.fn(), capture: vi.fn(), retrieve: vi.fn() },
  transfers: { create: vi.fn() },
  customers: { create: vi.fn() },
  invoices: { create: vi.fn(), finalizeInvoice: vi.fn(), pay: vi.fn() },
  invoiceItems: { create: vi.fn() },
};
const stripeState = { client: stripeMock };
vi.mock('../../netlify/functions/utils/stripe.js', () => ({
  get stripe() { return stripeState.client; },
}));

const { default: handler } = await import('../../netlify/functions/api-bookings.mjs');

const CLIENT = { id: 'client-1', role: 'client', name: 'Cora Client' };
const OPERATOR = { id: 'op-1', role: 'operator', name: 'Otto Operator' };
const OTHER_OPERATOR = { id: 'op-2', role: 'operator', name: 'Other' };
const ADMIN = { id: 'admin-1', role: 'admin', name: 'Ada Admin' };

const BOOKING_ID = 'booking-1';
const JOB_ID = 'job-1';

const baseBooking = {
  id: BOOKING_ID,
  job_id: JOB_ID,
  client_id: CLIENT.id,
  operator_id: OPERATOR.id,
  scheduled_at: '2027-03-01T15:00:00Z',
  duration_hours: 2,
  total_cents: 10000,
  platform_fee_cents: 1500,
  operator_payout_cents: 8500,
  status: 'confirmed',
  stripe_payment_intent_id: 'pi_123',
  cancelled_at: null,
  created_at: '2027-01-01T00:00:00Z',
  updated_at: '2027-01-01T00:00:00Z',
};

const responses = { current: [] };
const normalize = (strings) => strings.join('?').replace(/\s+/g, ' ').trim();

sqlMock.mockImplementation((strings, ...values) => {
  const text = normalize(strings);
  for (const [pattern, result] of responses.current) {
    if (pattern.test(text)) {
      try {
        return Promise.resolve(typeof result === 'function' ? result(values) : result);
      } catch (err) {
        return Promise.reject(err);
      }
    }
  }
  return Promise.resolve([]);
});

const queries = () => sqlMock.mock.calls.map(([strings, ...values]) => ({ text: normalize(strings), values }));
const queryIndex = (pattern) => queries().findIndex((q) => pattern.test(q.text));
const ran = (pattern) => queryIndex(pattern) !== -1;
const callOrderOfQuery = (pattern) => sqlMock.mock.invocationCallOrder[queryIndex(pattern)];

const req = (method, path, body) => new Request(`http://localhost/api/bookings${path}`, {
  method,
  ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
});

const call = async (method, path, body) => {
  const res = await handler(req(method, path, body));
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
};

const allStripeFns = () => Object.values(stripeMock).flatMap((group) => Object.values(group));

function resetMocks() {
  responses.current = [];
  stripeState.client = stripeMock;
  sqlMock.mockClear();
  transactionMock.mockReset().mockImplementation(async (fn) => Promise.all(fn(sqlMock)));
  requireAuthMock.mockReset();
  availabilityMock.mockReset().mockResolvedValue({ ok: true });
  for (const fn of Object.values(emailMocks)) fn.mockReset().mockResolvedValue(undefined);
  for (const fn of allStripeFns()) fn.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
}

export const setResponses = (r) => { responses.current = r; };

export {
  sqlMock,
  transactionMock,
  requireAuthMock,
  availabilityMock,
  emailMocks,
  stripeMock,
  stripeState,
  handler,
  CLIENT,
  OPERATOR,
  OTHER_OPERATOR,
  ADMIN,
  BOOKING_ID,
  JOB_ID,
  baseBooking,
  responses,
  normalize,
  queries,
  queryIndex,
  ran,
  callOrderOfQuery,
  req,
  call,
  allStripeFns,
  resetMocks,
};