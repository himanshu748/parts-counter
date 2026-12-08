import init, { RelateDb } from './vendor/relate.js';
import { desk } from './desk.js';
import { parseBookings } from './catalog.js';
import { bixiLoans, bixiWeeks } from './bixi.js';

async function asset(path, format = 'json') {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${path}: HTTP ${response.status}.`);
  return response[format]();
}

const ready = (async () => {
  const [queries, sample] = await Promise.all([asset('queries.json'), asset('catalog.json'), init()]);
  const persistent = Boolean(navigator.storage?.getDirectory);
  const db = persistent ? await RelateDb.open('opfs://parts-counter-v1') : new RelateDb();
  const counter = desk(db, queries);
  if (!counter.seeded()) counter.replace(sample);
  return { counter, persistent, sample, queries };
})();
async function judgeWeek(sample, queries) {
  const [stock, csv] = await Promise.all([asset('week-stock.csv', 'text'), asset('week-example.csv', 'text')]);
  const start = parseBookings(csv).map((row) => row.start).sort()[0];
  const db = new RelateDb();
  try {
    const trial = desk(db, queries, () => start);
    trial.replace(sample, []);
    trial.importStock(stock);
    const before = trial.importBookings(csv, start);
    for (const row of before.bookings) {
      for (const swap of row.swaps) {
        const after = trial.previewSwap(start, row.id, swap);
        if (after.bookings.every((booking) => booking.conflicts.length === 0))
          return { before, after, swap, booking: row.id };
      }
    }
    throw new Error('The example has no single approved swap that resolves the week.');
  } finally {
    db.free();
  }
}
ready.catch(() => {});
async function compareWeeks(sample, queries) {
  const [stock, ...csvs] = await Promise.all([
    asset('week-stock.csv', 'text'),
    ...bixiWeeks.map(({ file }) => asset(file, 'text')),
  ]);
  const db = new RelateDb();
  try {
    const trial = desk(db, queries, () => bixiWeeks[0].start);
    trial.replace(sample, []);
    trial.importStock(stock);
    return bixiWeeks.map(({ start, file }, i) => ({ ...trial.compareWeek(start, bixiLoans(csvs[i])), file }));
  } finally {
    db.free();
  }
}
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    const { id, op, value, kit } = data;
    try {
      const { counter, persistent, sample, queries } = await ready;
      let message;
      if (op === 'checkout') message = `Reserved every required item under ${counter.checkout(kit, value)}.`;
      else if (op === 'release') { counter.release(value); message = `Released ${value}.`; }
      else if (op === 'json') { counter.replace(JSON.parse(value)); message = 'Imported catalog.'; }
      else if (op === 'csv') { counter.importStock(value); message = 'Added stock without changing approvals.'; }
      else if (op === 'reset') { counter.replace(sample); message = 'Restored the sample catalog.'; }
      else if (op === 'judgeWeek') {
        self.postMessage({ id, result: await judgeWeek(sample, queries) });
        return;
      }
      else if (op === 'compareWeek') {
        self.postMessage({ id, result: await compareWeeks(sample, queries) });
        return;
      }
      else if (op === 'importBookings') {
        self.postMessage({ id, result: counter.importBookings(value.csv, value.start || undefined) });
        return;
      }
      else if (op === 'week') {
        self.postMessage({ id, result: counter.week(value || undefined) });
        return;
      }
      else if (op === 'previewWeekSwap') {
        const before = counter.week(value.start);
        const after = counter.previewSwap(value.start, value.id, value.swap);
        self.postMessage({ id, result: { before, after } });
        return;
      }
      else if (op === 'previewStock') {
        self.postMessage({ id, result: counter.previewStock(value) });
        return;
      }
      else if (op === 'export') {
        self.postMessage({ id, result: counter.snapshot() });
        return;
      } else if (op === 'graph') {
        self.postMessage({ id, result: counter.graph(kit) });
        return;
      } else if (op === 'readiness') {
        self.postMessage({ id, result: counter.readinessReceipt(kit) });
        return;
      } else if (op !== 'view' && op !== 'previewReturn') throw new Error('Unknown desk operation.');
      const returnPreview = op === 'previewReturn' ? counter.previewReturn(value) : null;
      self.postMessage({ id, result: { ...counter.view(kit), persistent, message, returnPreview } });
    } catch (error) {
      self.postMessage({ id, error: String(error.message ?? error) });
    }
  });
};
