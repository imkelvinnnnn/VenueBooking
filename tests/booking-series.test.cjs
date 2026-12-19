// Run with node --test tests/booking-series.test.cjs. No Google services needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.TZ = 'Asia/Kuala_Lumpur';
const backend = vm.createContext({
  Date: class extends Date { static now() { return Date.parse('2029-12-01T00:00:00'); } },
  MAX_RECURRING_OCCURRENCES: 104,
  localDate_: day => new Date(day + 'T00:00:00'),
  combine_: (date, time) => new Date(date.getFullYear(), date.getMonth(), date.getDate(),
    ...time.split(':').map(Number)),
  asLocalDate_: date => new Date(+date + 8 * 3600000).toISOString().slice(0, 10),
  validateHours_() {},
  getBlocks_: () => [],
  blocksConflict_: () => false,
  conflict_: () => false
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/BookingSeries.gs'), 'utf8'), backend);

const rule = {
  fromDate: '2030-01-01', untilDate: '2030-02-17', weekday: 0, intervalWeeks: 2,
  startTime: '13:30', endTime: '15:30', location: 'Hall'
};
const dates = options => Array.from(backend.seriesDates_({ ...rule, ...options }));
const member = (date, status = 'Approved') => {
  const row = [];
  row[6] = new Date(date + 'T13:30');
  row[11] = status;
  row[15] = 'series-1';
  row[16] = date;
  return { row };
};

test('anchor on first matching weekday and include the last matching date', () => {
  assert.deepEqual(dates({}), ['2030-01-06', '2030-01-20', '2030-02-03', '2030-02-17']);
  assert.deepEqual(dates({ intervalWeeks: 3 }), ['2030-01-06', '2030-01-27', '2030-02-17']);
  assert.equal(dates({ intervalWeeks: 1 }).length, 7);
});

test('reject invalid intervals, empty ranges and more than 104 dates', () => {
  for (const intervalWeeks of [0, -1, 1.5, '2', null]) {
    assert.throws(() => dates({ intervalWeeks }), /whole number/);
  }
  assert.throws(() => dates({ untilDate: '2030-01-05' }), /No matching/);
  assert.throws(() => dates({ untilDate: '2040-01-01' }), /Maximum/);
});

test('extension preserves skipped, rejected and individually moved slots', () => {
  const moved = member('2030-01-06');
  moved.row[6] = new Date('2030-01-07T10:00');
  const members = [moved, member('2030-01-20', 'Rejected'), member('2030-02-17')];
  const plan = backend.planSeries_(members, members, rule, { ...rule, untilDate: '2030-03-03' });
  assert.deepEqual(Array.from(plan.changes, c => c.day), ['2030-03-03']);
  assert.equal(plan.removals.length, 0);
});

test('shortening keeps history and excludes unrelated rows', () => {
  const members = [member('2020-01-05'), ...dates({}).map(day => member(day))];
  const all = [...members, member('2030-02-10')];
  const plan = backend.planSeries_(all, members, rule, { ...rule, untilDate: '2030-01-31' });
  assert.deepEqual(Array.from(plan.removals, m => m.row[16]), ['2030-02-03', '2030-02-17']);
  assert.equal(plan.changes.length, 0);
});

test('a conflict skips one date on creation and stops an edit', () => {
  backend.conflict_ = (_, __, start) => start.getDate() === 3;
  const plan = backend.planSeries_([], [], null, rule);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.changes.length, 3);
  assert.throws(() => backend.planSeries_([], [], rule, { ...rule, untilDate: '2030-03-03' }), /No changes saved/);
});
