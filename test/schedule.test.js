import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALENDARS, dayFromISO as D, isoFromDay as iso, weekday } from '../www/js/calendars.js';
import {
  firstFromStart, firstFromRemaining, paymentDay, paidCount, status, lumpSum, allocate, payoff, periodicRate, presentValue, payments, ledger,
} from '../www/js/schedule.js';

const dates = (c, n) => Array.from({ length: n }, (_, k) => iso(paymentDay(c, k)));
const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

const monthly = (first, payDay, extra = {}) =>
  ({ amount: 100, frequency: 'monthly', calendar: 'gregorian', payDay, total: 12, apr: null, first, ...extra });

// --- calendars ---------------------------------------------------------------

test('weekday and ISO round trip', () => {
  assert.equal(weekday(D('2026-10-04')), 0); // Sunday
  assert.equal(weekday(D('1969-12-31')), 3);
  assert.equal(iso(D('2024-02-29')), '2024-02-29');
});

test('jalali anchors: Nowruz 1404/1405, Esfand 1403 is leap', () => {
  const J = CALENDARS.jalali;
  assert.equal(iso(J.fromParts(1404, 1, 1)), '2025-03-21');
  assert.equal(iso(J.fromParts(1405, 1, 1)), '2026-03-21');
  assert.equal(J.monthLength(1403, 12), 30);
  assert.equal(J.monthLength(1404, 12), 29);
  assert.equal(J.monthLength(1404, 7), 30);
  assert.deepEqual(J.toParts(D('2026-10-04')), { y: 1405, m: 7, d: 12 });
});

test('hijri round trip and month lengths', () => {
  const H = CALENDARS.hijri;
  for (let n = D('2020-01-01'); n < D('2035-01-01'); n++) {
    const p = H.toParts(n);
    assert.equal(H.fromParts(p.y, p.m, p.d), n);
  }
  for (let m = 1; m <= 12; m++) assert.ok([29, 30].includes(H.monthLength(1448, m)));
});

// --- payment dates -------------------------------------------------------------

test('monthly day 31 clamps to month end without drifting', () => {
  assert.deepEqual(dates(monthly('2025-01-31', 31), 4), ['2025-01-31', '2025-02-28', '2025-03-31', '2025-04-30']);
  assert.deepEqual(dates(monthly('2024-01-31', 31), 3), ['2024-01-31', '2024-02-29', '2024-03-31']);
});

test('monthly day 30 in February then back to 30', () => {
  assert.deepEqual(dates(monthly('2025-01-30', 30), 3), ['2025-01-30', '2025-02-28', '2025-03-30']);
});

test('start date on a clamped month: day 31 starting mid-February', () => {
  const c = monthly(null, 31);
  assert.equal(firstFromStart(c, '2025-02-10'), '2025-02-28');
  assert.equal(firstFromStart(c, '2025-03-01'), '2025-03-31');
  assert.equal(firstFromStart(c, '2025-01-31'), '2025-01-31'); // on the day itself
});

test('yearly 29 Feb falls back to 28 Feb in common years', () => {
  const c = { amount: 1, frequency: 'yearly', calendar: 'gregorian', payDay: { m: 2, d: 29 }, total: 5, first: '2024-02-29' };
  assert.deepEqual(dates(c, 5), ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
});

test('jalali monthly day 31 clamps in Mehr and in non-leap Esfand', () => {
  const c = monthly('2025-09-22', 31, { calendar: 'jalali' }); // 31 Shahrivar 1404
  const ds = dates(c, 7);
  assert.equal(ds[0], '2025-09-22');
  assert.equal(ds[1], '2025-10-22'); // 30 Mehr
  assert.equal(ds[6], '2026-03-20'); // 29 Esfand 1404 (common year)
  const leap = monthly(iso(CALENDARS.jalali.fromParts(1403, 11, 30)), 31, { calendar: 'jalali' });
  assert.equal(iso(paymentDay(leap, 1)), '2025-03-20'); // 30 Esfand 1403 (leap)
});

test('jalali yearly on 30 Esfand', () => {
  const J = CALENDARS.jalali;
  const c = { frequency: 'yearly', calendar: 'jalali', payDay: { m: 12, d: 30 }, total: 3, first: iso(J.fromParts(1403, 12, 30)) };
  assert.deepEqual(dates(c, 2).map(d => J.toParts(D(d))), [{ y: 1403, m: 12, d: 30 }, { y: 1404, m: 12, d: 29 }]);
});

test('hijri monthly day 30 clamps to 29-day months', () => {
  const H = CALENDARS.hijri;
  const c = monthly(iso(H.fromParts(1448, 1, 30 > H.monthLength(1448, 1) ? 29 : 30)), 30, { calendar: 'hijri' });
  for (const [k, d] of dates(c, 12).entries()) {
    const p = H.toParts(D(d));
    assert.equal(p.m, k + 1);
    assert.equal(p.d, H.monthLength(1448, k + 1));
  }
});

test('weekly snaps to the payment weekday', () => {
  const c = { frequency: 'weekly', payDay: 6, total: 3 }; // Saturday
  c.first = firstFromStart(c, '2026-10-04'); // Sunday
  assert.equal(c.first, '2026-10-10');
  assert.deepEqual(dates(c, 3), ['2026-10-10', '2026-10-17', '2026-10-24']);
  assert.equal(firstFromStart(c, '2026-10-10'), '2026-10-10');
});

test('daily', () => {
  const c = { frequency: 'daily', payDay: null, total: 3, first: '2024-02-28' };
  assert.deepEqual(dates(c, 3), ['2024-02-28', '2024-02-29', '2024-03-01']);
});

// --- paid count --------------------------------------------------------------

test('a payment due today counts as made', () => {
  const c = monthly('2026-01-09', 9);
  assert.equal(paidCount(c, D('2026-01-08')), 0);
  assert.equal(paidCount(c, D('2026-01-09')), 1);
  assert.equal(paidCount(c, D('2026-10-08')), 9);
  assert.equal(paidCount(c, D('2026-10-09')), 10);
  assert.equal(paidCount(c, D('2030-01-01')), 12);
});

test('remaining-as-of-today round trips for every frequency, calendar and pay day', () => {
  const todayN = D('2026-10-04');
  const cases = [];
  for (const calendar of ['gregorian', 'jalali', 'hijri'])
    for (let payDay = 1; payDay <= 31; payDay++) cases.push({ frequency: 'monthly', calendar, payDay });
  for (let payDay = 0; payDay < 7; payDay++) cases.push({ frequency: 'weekly', payDay });
  cases.push({ frequency: 'daily', payDay: null });
  cases.push({ frequency: 'yearly', calendar: 'gregorian', payDay: { m: 2, d: 29 } });
  cases.push({ frequency: 'yearly', calendar: 'jalali', payDay: { m: 12, d: 30 } });
  for (const base of cases)
    for (const remaining of [0, 1, 17, 48]) {
      const c = { ...base, total: 48 };
      c.first = firstFromRemaining(c, remaining, todayN);
      assert.equal(paidCount(c, todayN), 48 - remaining, JSON.stringify(c));
      // and the derived first is itself a valid start date
      assert.equal(firstFromStart(c, c.first), c.first, JSON.stringify(c));
    }
});

// --- amortisation --------------------------------------------------------------

// Synthetic loans: payment = annuity on the principal at the APR read as an effective annual rate,
// rounded to pennies the way lenders quote it. (Checked against real UK loan statements during development.)
const annuity = (P, apr, n) => { const r = Math.pow(1 + apr / 100, 1 / 12) - 1; return Math.round((P * r) / (1 - Math.pow(1 + r, -n)) * 100) / 100; };
const LOANS = [
  { principal: 20000, apr: 8.4, total: 48 },
  { principal: 9000, apr: 5.9, total: 36 },
  { principal: 15000, apr: 11.5, total: 60 },
].map(l => ({ ...l, amount: annuity(l.principal, l.apr, l.total) }));

test('APR is read as effective annual, not nominal/12', () => {
  for (const l of LOANS) {
    const effective = presentValue(periodicRate(l.apr, 'monthly'), l.total, l.amount);
    const nominal = presentValue(l.apr / 1200, l.total, l.amount);
    assert.ok(Math.abs(effective - l.principal) < 1, `${effective} vs ${l.principal}`);
    assert.ok(l.principal - nominal > 20, `nominal ${nominal} should undershoot ${l.principal}`);
  }
});

test('status of a running interest-bearing loan', () => {
  const todayN = D('2026-10-04');
  const c = { ...LOANS[0], frequency: 'monthly', calendar: 'gregorian', payDay: 9 };
  c.first = firstFromRemaining(c, 22, D('2026-09-22'));
  const p = c.amount;
  const s = status(c, todayN);
  assert.equal(s.remaining, 22);
  assert.equal(iso(s.next), '2026-10-09');
  assert.equal(iso(s.lastPaid), '2026-09-09');
  assert.equal(iso(s.end), '2028-07-09'); // 22 payments from Oct 2026
  near(s.principal, presentValue(s.rate, 22, p));
  near(s.principal + s.interest, 22 * p);
  assert.ok(s.interest > 0);
  near(s.monthly, p);
});

test('zero-interest commitment', () => {
  const c = { amount: 1500, frequency: 'monthly', calendar: 'gregorian', payDay: 3, total: 48, apr: null };
  c.first = firstFromRemaining(c, 30, D('2026-09-22'));
  const s = status(c, D('2026-09-22'));
  assert.equal(s.rate, 0);
  assert.equal(s.principal, 45000);
  assert.equal(s.interest, 0);
  assert.equal(lumpSum(c, D('2026-09-22'), 1000), null);
  assert.equal(status({ ...c, apr: 0 }, D('2026-09-22')).interest, 0);
});

test('finished commitment', () => {
  const c = monthly('2020-01-15', 15, { apr: 5 });
  const s = status(c, D('2026-10-04'));
  assert.equal(s.done, true);
  assert.equal(s.principal, 0);
  assert.equal(s.next, null);
  assert.equal(s.monthly, 0);
  assert.equal(lumpSum(c, D('2026-10-04'), 500), null);
});

test('normalised monthly amount per frequency', () => {
  const base = { amount: 12, total: 1000, first: '2026-01-01', apr: null };
  const t = D('2026-01-01');
  near(status({ ...base, frequency: 'daily' }, t).monthly, 365);
  near(status({ ...base, frequency: 'weekly', payDay: 4 }, t).monthly, 52);
  near(status({ ...base, frequency: 'yearly', calendar: 'gregorian', payDay: { m: 1, d: 1 } }, t).monthly, 1);
});

test('lump sum: saves interest and shortens the term; most expensive loan wins', () => {
  const todayN = D('2026-10-04');
  const res = LOANS.map(l => {
    const c = { ...l, frequency: 'monthly', calendar: 'gregorian', payDay: 9 };
    c.first = firstFromRemaining(c, 30, todayN);
    return { apr: l.apr, end: status(c, todayN).end, ...lumpSum(c, todayN, 1000) };
  });
  for (const r of res) {
    assert.ok(r.saved > 0 && r.monthsCut >= 1 && !r.settles);
    assert.ok(r.newEnd < r.end);
  }
  // At equal remaining terms, a higher rate saves more per pound.
  assert.equal(res.reduce((a, b) => (b.saved > a.saved ? b : a)).apr, 11.5);
});

test('lump sum larger than the balance settles it', () => {
  const todayN = D('2026-10-04');
  const c = { ...LOANS[1], frequency: 'monthly', calendar: 'gregorian', payDay: 11 };
  c.first = firstFromRemaining(c, 5, todayN);
  const s = status(c, todayN);
  const r = lumpSum(c, todayN, 1e6);
  assert.equal(r.settles, true);
  // Between instalments, settling costs the principal plus interest to today, as on the details page (#77).
  const po = payoff(c, todayN, 0);
  assert.ok(po.amount > s.principal);
  near(r.applied, po.amount, 1e-9);
  near(r.saved, po.saved, 1e-9);
  assert.equal(r.periodsCut, 5);
  assert.equal(r.newEnd, todayN);
});

test('lump sum on a weekly commitment reports calendar months', () => {
  const todayN = D('2026-10-04');
  const c = { amount: 100, frequency: 'weekly', payDay: 1, total: 104, apr: 20 };
  c.first = firstFromRemaining(c, 104, todayN);
  const r = lumpSum(c, todayN, 2600);
  assert.ok(r.periodsCut >= 26);
  assert.equal(r.monthsCut, Math.round((status(c, todayN).end - r.newEnd) / 30.436875));
});

// --- early payoff (UK Consumer Credit (Early Settlement) Regulations 2004) ---------

// Schedule, example 1: £5,000 over 48 monthly payments of £134.57 at 14% APR,
// settlement asked for right after the 12th instalment. Payment #0 is on 2024-10-01,
// so #11 (the 12th) is 2025-09-01 and the next month is 30 days, as in the example.
const ukExample = { amount: 134.57, frequency: 'monthly', calendar: 'gregorian', payDay: 1, total: 48, apr: 14, first: '2024-10-01' };

// The example starts from the £5,000 advance, so its balance after the 12th instalment is
// £3,984.00; the app only knows the instalment, rounded to £134.57, which gives £3,983.94.
// So each step is checked against the example's own factors, and the advance-based balance
// pins the rate.
test('payoff: the example\'s rate and balance', () => {
  const r = periodicRate(14, 'monthly');
  near(r, 0.010979, 1e-6);
  const fromAdvance = 5000 * (1 + r) ** 12 - Array.from({ length: 12 }, (_, j) => 134.57 * (1 + r) ** j).reduce((a, b) => a + b);
  near(fromAdvance, 3984.00);
  near(status(ukExample, D('2025-09-01')).principal, 3983.94);
});

test('payoff: regulation 4 example, settlement 28 days after the notice', () => {
  const today = D('2025-09-01');
  assert.equal(paidCount(ukExample, today), 12);
  const principal = status(ukExample, today).principal;
  const p = payoff(ukExample, today, 28);
  near(p.amount, principal * 1.010979 ** (28 / 30)); // example: 3,984.00 × 1.010979^(28/30) = 4,024.81
  near(p.saved, 36 * 134.57 - p.amount, 1e-9);
});

test('payoff: deferred one more month (regulation 6), instalment in between paid in full', () => {
  // 58 days lands 28 days after the 13th instalment (2025-10-01); the 13th→14th month has 31 days,
  // the example's N.B. case: balance after the 13th × 1.010979^(28/31), plus the 13th instalment.
  const after13 = status(ukExample, D('2025-10-01')).principal;
  near(after13, 3893.17 - 0.06); // example 3,893.17, same 6p as above
  const p = payoff(ukExample, D('2025-09-01'), 58);
  near(p.amount, 134.57 + after13 * 1.010979 ** (28 / 31));
  near(p.saved, 35 * 134.57 - (p.amount - 134.57), 1e-9);
});

test('payoff: 0 extra days on a payment day is the principal left', () => {
  const today = D('2025-09-01');
  const p = payoff(ukExample, today, 0);
  near(p.amount, status(ukExample, today).principal, 1e-6);
});

test('payoff: interest accrues between payments; none without APR or when finished', () => {
  const mid = payoff(ukExample, D('2025-09-16'), 0).amount;
  assert.ok(mid > status(ukExample, D('2025-09-16')).principal);
  assert.equal(payoff({ ...ukExample, apr: null }, D('2025-09-01'), 0), null);
  assert.equal(payoff(ukExample, D('2030-01-01'), 0), null);
});

test('payoff: days past the last payment leave nothing to discount', () => {
  const lastButOne = paymentDay(ukExample, 46);
  const p = payoff(ukExample, lastButOne, 60);
  near(p.amount, 134.57);
  near(p.saved, 0);
});

// With the advance and its date (#54), the payoff follows the regulations exactly: the
// example's £5,000 paid out one month before the first instalment gives its own figures,
// without the 6p from the rounded instalment.
const ukAdvance = { ...ukExample, borrowed: 5000, borrowedOn: '2024-09-01' };

test('payoff from the advance: the regulation example to the penny', () => {
  const p = payoff(ukAdvance, D('2025-09-01'), 28);
  near(p.amount, 4024.81); // example: 3,984.00 × 1.010979^(28/30)
  near(p.amount, 3984.00 * 1.010979 ** (28 / 30), 0.01);
});

test('payoff from the advance: an earlier payout adds its interest to the settlement date', () => {
  // Paid out 2024-08-15 instead of 2024-09-01: 17 more days, in a 31-day period (Aug 1 → Sep 1).
  const r = periodicRate(14, 'monthly');
  const late = payoff(ukAdvance, D('2025-09-01'), 28).amount;
  const early = payoff({ ...ukAdvance, borrowedOn: '2024-08-15' }, D('2025-09-01'), 28).amount;
  const periods = 12 + 28 / 30; // 2024-09-01 (one period before #0) → 2025-09-29
  near(early - late, 5000 * (1 + r) ** periods * ((1 + r) ** (17 / 31) - 1));
});

test('payoff from the advance: an instalment due before settlement is paid in full', () => {
  const p = payoff(ukAdvance, D('2025-09-01'), 58);
  near(p.amount, 134.57 + 3893.17 * 1.010979 ** (28 / 31)); // example's balance after the 13th
});

// Lump sum split across loans (#59): highest APR first, each gets up to its payoff amount (#77),
// the rest flows on to the next.
test('allocate: highest APR first, the rest flows to the next', () => {
  const today = D('2026-01-15');
  const mk = (id, apr, amount, total) => ({ id, amount, frequency: 'monthly', calendar: 'gregorian', payDay: 1, total, apr, first: '2025-01-01' });
  const cheap = mk('cheap', 5, 300, 48), dear = mk('dear', 20, 100, 24), mid = mk('mid', 10, 200, 36);
  const p = c => payoff(c, today, 0).amount;
  const lump = p(dear) + 1000;
  const a = allocate([cheap, dear, mid], today, lump);
  assert.ok(a.rows.length === 3);
  assert.deepEqual(a.rows.map(r => r.c.id), ['dear', 'mid', 'cheap']);
  near(a.rows[0].give, p(dear), 1e-9);
  assert.ok(a.rows[0].r.settles);
  near(a.rows[1].give, 1000, 1e-9);
  assert.equal(a.rows[2].give, 0);
  assert.equal(a.rows[2].r, null);
  near(a.left, 0, 1e-9);
  near(a.saved, a.rows[0].r.saved + a.rows[1].r.saved, 1e-9);
  near(a.rows[1].r.saved, lumpSum(mid, today, 1000).saved, 1e-9);
});

test('allocate: more than everything settles all and reports the rest', () => {
  const today = D('2026-01-15');
  const c = { amount: 100, frequency: 'monthly', calendar: 'gregorian', payDay: 1, total: 12, apr: 10, first: '2025-06-01' };
  const a = allocate([c], today, 5000);
  near(a.rows[0].give, payoff(c, today, 0).amount, 1e-9);
  near(a.left, 5000 - payoff(c, today, 0).amount, 1e-9);
  assert.deepEqual(allocate([], today, 100), { rows: [], left: 100, saved: 0 });
});

// Extra repayments outside the instalments (#75): the balance is a ledger of the advance (or the
// schedule's value), interest on the payment grid, and every instalment and extra in date order.
const flat = { amount: 100, frequency: 'monthly', calendar: 'gregorian', payDay: 1, total: 10, apr: null, first: '2025-01-01' };

test('extra repayment, finish sooner: same instalment, fewer payments', () => {
  const c = { ...flat, extra: [{ on: '2025-02-10', amount: 300, effect: 'term' }] };
  const s = status(c, D('2025-02-15'));
  assert.equal(s.paid, 2);
  assert.equal(s.remaining, 5); // 800 left - 300 = 500 = 5 × 100
  assert.equal(s.total, 7);
  near(s.owed, 500);
  assert.equal(iso(s.end), '2025-07-01');
});

test('extra repayment, lower instalment: same end, smaller payments', () => {
  const c = { ...flat, extra: [{ on: '2025-02-10', amount: 400, effect: 'payment' }] };
  const s = status(c, D('2025-02-15'));
  assert.equal(s.remaining, 8);
  near(s.amount, 50);
  near(s.owed, 400);
  assert.equal(iso(s.end), '2025-10-01');
});

test('extra repayment with interest: the balance drops by the extra on a payment day', () => {
  const day = D('2025-09-01'); // the 12th instalment
  const before = status(ukExample, day);
  const c = { ...ukExample, extra: [{ on: '2025-09-01', amount: 1000, effect: 'payment' }] };
  const s = status(c, day);
  near(s.principal, before.principal - 1000, 1e-6);
  near(s.amount, (before.principal - 1000) * before.rate / (1 - (1 + before.rate) ** -36), 1e-6);
  near(payoff(c, day, 0).amount, s.principal, 1e-6);
  const t = status({ ...ukExample, extra: [{ on: '2025-09-01', amount: 1000, effect: 'term' }] }, day);
  assert.ok(t.remaining < 36 && t.remaining > 25, String(t.remaining));
  near(t.amount, 134.57);
  assert.ok(t.owed < before.owed - 1000, 'interest saved');
});

test('extra repayment between instalments: interest to that day, then the advance-based payoff', () => {
  // £1,000 on 2025-09-16, half way through the 30-day period after the 12th instalment.
  const c = { ...ukAdvance, extra: [{ on: '2025-09-16', amount: 1000, effect: 'payment' }] };
  const r = periodicRate(14, 'monthly');
  const p = payoff(c, D('2025-09-16'), 10).amount; // settles 2025-09-26, before the next instalment
  const want = (3984.00 * (1 + r) ** (15 / 30) - 1000) * (1 + r) ** (10 / 30);
  near(p, want, 0.01);
});

test('extra repayment clearing the balance finishes the loan', () => {
  const c = { ...flat, extra: [{ on: '2025-02-10', amount: 800, effect: 'term' }] };
  const s = status(c, D('2025-02-15'));
  assert.ok(s.done);
  assert.equal(s.remaining, 0);
  assert.equal(payoff({ ...c, apr: 5 }, D('2025-02-15'), 0)?.amount ?? 0, 0);
});

test('payments list: instalments made, newest first, with the extras among them', () => {
  const c = { ...flat, extra: [{ on: '2025-02-10', amount: 300, effect: 'term' }] };
  const rows = payments(c, D('2025-03-01'));
  assert.deepEqual(rows.map(r => [iso(r.day), r.amount, r.extra ?? null]),
    [['2025-03-01', 100, null], ['2025-02-10', 300, 0], ['2025-02-01', 100, null], ['2025-01-01', 100, null]]);
});

// The lump-sum page gave a loan its principal and said it was paid off, while the details page
// asked for more to settle it (#77): a share settles only at the payoff amount, extra days included.
test('lump sum: settling takes the payoff amount with the extra days, and saves what payoff says', () => {
  const c = { ...ukAdvance, settleDays: 58 };
  const today = D('2025-09-01');
  const po = payoff(c, today, 58);
  const r = lumpSum(c, today, 1e6);
  assert.ok(r.settles);
  near(r.applied, po.amount, 1e-9);
  near(r.saved, po.saved, 1e-9);
  const a = allocate([c], today, 20000);
  near(a.rows[0].give, po.amount, 1e-9);
  near(a.left, 20000 - po.amount, 1e-9);
  near(a.saved, po.saved, 1e-9);
});

test('lump sum: just under the payoff saves just under what settling does, and more money saves more', () => {
  const c = { ...ukAdvance, settleDays: 58 };
  const today = D('2025-09-01');
  const po = payoff(c, today, 58);
  const under = lumpSum(c, today, po.amount - 1);
  assert.ok(!under.settles);
  assert.ok(under.saved < po.saved && under.saved > po.saved - 5, `${under.saved} vs ${po.saved}`);
  let prev = 0;
  for (const x of [300, 1000, 2000, 3000, 4000]) {
    const r = lumpSum(c, today, x);
    assert.ok(r.saved > prev, `${x}: ${r.saved}`);
    prev = r.saved;
  }
});

test('an extra repayment that clears the loan is listed once (#110)', () => {
  const c = { amount: 100, frequency: 'monthly', calendar: 'gregorian', payDay: 1, total: 10, apr: null, first: '2025-01-01',
    extra: [{ on: '2025-02-10', amount: 800, effect: 'term' }] };
  const extras = ledger(c).events.filter(e => e.extra != null);
  assert.equal(extras.length, 1);
  assert.equal(payments(c, D('2025-03-01')).filter(e => e.extra != null).length, 1);
});

test('a "shorter term" extra never adds instalments, even on an advance loan (#110)', () => {
  const c = { ...ukAdvance, extra: [{ on: '2025-09-10', amount: 0.01, effect: 'term' }] };
  const today = D('2025-09-15');
  assert.ok(status(c, today).remaining <= status(ukAdvance, today).remaining);
});

test('an advance loan shows the same figures before and after a harmless extra (#112)', () => {
  const today = D('2025-09-15');
  const plain = status(ukAdvance, today);
  const withExtra = status({ ...ukAdvance, extra: [{ on: '2030-01-01', amount: 1, effect: 'term' }] }, today);
  for (const k of ['remaining', 'owed', 'principal', 'end']) near(plain[k], withExtra[k], 1e-9);
});

// Paid out early, the advance with its interest is worth more than the instalments. The ledger put
// that on the last instalment, so "left" was above what the lender shows (#136).
const earlyPayout = { amount: 200, frequency: 'monthly', calendar: 'gregorian', payDay: 1, total: 48, apr: 9, first: '2025-03-01' };

test('the amount borrowed changes the payoff only, not what is left (#136)', () => {
  const today = D('2026-06-15');
  const c = { ...earlyPayout, borrowed: 8091, borrowedOn: '2025-01-15' };
  assert.deepEqual(status(c, today), status(earlyPayout, today));
  near(status(c, today).owed, 32 * 200);
  assert.deepEqual(payments(c, today), payments(earlyPayout, today));
  assert.ok(payoff(c, today, 58).amount > payoff(earlyPayout, today, 58).amount);
  near(payoff(c, today, 58).saved, status(c, today).owed - payoff(c, today, 58).amount, 1e-9);
});

test('a tiny extra on an advance loan moves neither what is left nor the payoff (#112, #136)', () => {
  const today = D('2026-06-15');
  const c = { ...earlyPayout, borrowed: 8091, borrowedOn: '2025-01-15' };
  const x = { ...c, extra: [{ on: '2026-06-10', amount: 0.01, effect: 'term' }] };
  near(status(x, today).owed, status(c, today).owed, 0.02);
  near(payoff(x, today, 58).amount, payoff(c, today, 58).amount, 0.02);
});

test('a sum short of the payoff never clears an early-payout loan in the lump-sum preview (#136)', () => {
  const today = D('2026-06-15');
  const c = { ...earlyPayout, borrowed: 8091, borrowedOn: '2025-01-15', settleDays: 58 };
  const po = payoff(c, today, 58);
  const r = lumpSum(c, today, po.amount - 5);
  assert.ok(!r.settles);
  assert.ok(r.periodsCut < status(c, today).remaining - po.dueCount, String(r.periodsCut));
  assert.ok(r.saved <= po.saved, `${r.saved} vs ${po.saved}`);
});

// A recorded repayment must close the loan exactly when it covers the payoff, early payout or late.
test('a recorded extra clears an advance loan only when it covers the payoff (#136)', () => {
  const today = D('2026-06-15');
  for (const borrowedOn of ['2024-09-01', '2025-01-15', '2025-02-20']) for (const effect of ['term', 'payment']) {
    const c = { ...earlyPayout, borrowed: 8091, borrowedOn };
    const po = payoff(c, today, 0).amount;
    const after = amount => status({ ...c, extra: [{ on: '2026-06-15', amount, effect }] }, today);
    assert.ok(after(po).done, `${borrowedOn} ${effect}: paid in full, ${after(po).owed} left`);
    assert.ok(!after(po - 10).done, `${borrowedOn} ${effect}: 10 short, shown finished`);
  }
});

test('the payoff is never above what is left, so nothing is ever saved backwards (#136)', () => {
  const c = { ...earlyPayout, borrowed: 8091, borrowedOn: '2025-01-15', settleDays: 58 };
  const today = D('2028-06-15');
  const po = payoff(c, today, 58);
  assert.ok(po.amount <= status(c, today).owed && po.saved >= 0, `${po.amount} ${po.saved}`);
  for (const x of [500, 1000, po.amount]) assert.ok(lumpSum(c, today, x).saved >= 0, String(x));
});

test('an advance smaller than the instalments are worth leaves them all owed, and no negative payoff (#136)', () => {
  const c = { amount: 100, frequency: 'monthly', calendar: 'gregorian', payDay: 1, total: 12, apr: 5, first: '2025-01-01', borrowed: 500, borrowedOn: '2024-12-01' };
  assert.equal(status(c, D('2025-01-15')).remaining, 11);
  const today = D('2025-08-15');
  for (const x of [c, { ...c, extra: [{ on: '2025-08-10', amount: 0.01, effect: 'term' }] }]) assert.ok(payoff(x, today, 0).amount >= 0);
});

// Without a rate the advance says nothing about the schedule: a gap to the instalments' sum is a
// charge nobody entered as APR. It dropped instalments, or piled them onto the last one (#132).
test('without APR the amount borrowed changes nothing, with or without extras (#132)', () => {
  const base = { amount: 100, frequency: 'monthly', calendar: 'gregorian', payDay: 1, total: 12, first: '2026-07-01' };
  const today = D('2026-12-27');
  const extra = [{ on: '2026-12-10', amount: 100, effect: 'term' }];
  for (const apr of [null, 0]) for (const borrowed of [1000, 1500]) for (const more of [{}, { extra }]) {
    const plain = { ...base, apr, ...more };
    const c = { ...plain, borrowed, borrowedOn: '2026-06-01' };
    assert.deepEqual(status(c, today), status(plain, today));
    assert.deepEqual(payments(c, D('2027-12-01')), payments(plain, D('2027-12-01')));
  }
  const s = status({ ...base, apr: null, borrowed: 1000, borrowedOn: '2026-06-01' }, today);
  assert.deepEqual([s.total, s.remaining, s.owed], [12, 6, 600]);
});
