import init, { RelateDb } from './vendor/relate.js';
import { desk } from './desk.js';

async function asset(path) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${path}: HTTP ${response.status}.`);
  return response.json();
}

const ready = (async () => {
  const [queries, sample] = await Promise.all([asset('queries.json'), asset('catalog.json'), init()]);
  const persistent = Boolean(navigator.storage?.getDirectory);
  const db = persistent ? await RelateDb.open('opfs://parts-counter-v1') : new RelateDb();
  const counter = desk(db, queries);
  if (!counter.seeded()) counter.replace(sample);
  return { counter, persistent, sample };
})();
ready.catch(() => {});
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    const { id, op, value, kit } = data;
    try {
      const { counter, persistent, sample } = await ready;
      let message;
      if (op === 'checkout') message = `Reserved every required item under ${counter.checkout(kit, value)}.`;
      else if (op === 'release') { counter.release(value); message = `Released ${value}.`; }
      else if (op === 'json') { counter.replace(JSON.parse(value)); message = 'Imported catalog.'; }
      else if (op === 'csv') { counter.importStock(value); message = 'Added stock without changing approvals.'; }
      else if (op === 'reset') { counter.replace(sample); message = 'Restored the sample catalog.'; }
      else if (op === 'importBookings') {
        counter.importBookings(value.csv);
        self.postMessage({ id, result: counter.week(value.start || undefined) });
        return;
      }
      else if (op === 'week') {
        self.postMessage({ id, result: counter.week(value || undefined) });
        return;
      }
      else if (op === 'previewStock') {
        self.postMessage({ id, result: counter.previewStock(value) });
        return;
      }
      else if (op === 'export') {
        self.postMessage({ id, result: counter.snapshot() });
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
