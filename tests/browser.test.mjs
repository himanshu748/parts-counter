import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { initSync, RelateDb } from '@relate/relate-wasm';
import { desk } from '../browser/desk.js';
import { edgeSegments, layoutGraph, placeEdgeLabels } from '../browser/graph.js';
import { bixiLoans, bixiWeeks, recoveryReceipts, summarizeWeek, summarizeWeeks } from '../browser/bixi.js';

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
initSync({ module: await readFile(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))) });
const sample = JSON.parse(await read('fixtures/catalog.json'));
const queries = Object.fromEntries(await Promise.all(['approvals', 'adapters', 'contention', 'neighborhood'].map(async (k) =>
  [k, await read(`parts_counter/queries/${k}.cypher`)])));

function fixture(today) {
  const db = new RelateDb();
  const counter = desk(db, queries, today);
  counter.replace(sample);
  return { db, counter };
}

test('the graph week planner reports inclusive overlaps and evidence-backed free swaps', async () => {
  const { db, counter } = fixture(() => '2027-01-11');
  try {
    const csv = await read('examples/week-example.csv');
    counter.importBookings(csv);
    let plan = counter.week('2027-01-11');
    assert.equal(plan.due, '2027-01-17');
    assert.equal(plan.bookings.length, 3);
    assert.deepEqual(plan.bookings[0].conflicts, [{ id: 'Annex archive', kit: false, items: ['H-02'] }]);
    assert.deepEqual(plan.bookings[1].swaps, []);
    counter.importStock(await read('examples/week-stock.csv'));
    plan = counter.week('2027-01-11');
    assert.deepEqual(plan.bookings[1].swaps, [{
      capture: 'A-05', adapter: 'H-04', approval: 'PC-A01', evidence: 'fixtures/evidence.md#pc-a01',
    }]);
    const resolved = counter.previewSwap(plan.start, plan.bookings[1].id, plan.bookings[1].swaps[0]);
    assert.ok(resolved.bookings.every(({ conflicts }) => !conflicts.length));
    assert.deepEqual(counter.week(plan.start), plan);
    assert.throws(() => counter.previewSwap(plan.start, plan.bookings[1].id, { ...plan.bookings[1].swaps[0], approval: 'unapproved' }), /not approved/);
    assert.deepEqual(counter.week('2027-01-14').bookings[0].conflicts, []);
    assert.equal(counter.check('ANNEX').status, 'ready');
    assert.throws(() => counter.importBookings(csv.replace('A-05,H-02', 'A-05,H-03')), /CSV row 3: no approved stocked route/);
    assert.deepEqual(counter.week('2027-01-11'), plan);
    counter.importBookings(csv + 'Later annex,ANNEX,2027-01-15,2027-01-16,A-05,H-04\n');
    const sameKit = counter.week('2027-01-11').bookings[1];
    assert.ok(sameKit.conflicts.some(({ kit }) => kit));
    assert.deepEqual(sameKit.swaps, []);
  } finally {
    db.free();
  }
});

test('weekly allocation replays real checkout windows without replacing approvals or changing the desk', async () => {
  const start = '2014-04-15';
  const { db, counter } = fixture(() => start);
  try {
    counter.importStock(await read('examples/week-stock.csv'));
    const loans = bixiLoans(await read('examples/week-bixi.csv'));
    const before = counter.week(start);
    const plan = counter.compareWeek(start, loans);
    assert.equal(plan.first.length, 22);
    assert.equal(plan.first.filter(row => row.approval).length, 18);
    assert.equal(plan.alternative.filter(row => row.approval).length, 21);
    assert.deepEqual(plan.preventable.map(row => row.blockedBy[0].items), [['H-02'], ['H-02'], ['H-02']]);
    assert.deepEqual(plan.swaps.map(row => [row.original.adapter, row.adapter, row.originalApproval, row.approval]), [
      ['H-02', 'H-04', 'PC-A01', 'PC-A01'], ['H-02', 'H-04', 'PC-A01', 'PC-A01'],
      ['H-02', 'H-04', 'PC-A01', 'PC-A01'],
    ]);
    assert.equal(plan.alternative.find(row => row.id === 'BIXI #7').approval, null);
    const lastCheckout = plan.first.find(row => row.id === 'BIXI #22098');
    const nextCheckout = plan.first.find(row => row.id === 'BIXI #22110');
    assert.equal(lastCheckout.due, '2014-04-20 00:54');
    assert.equal(nextCheckout.start, lastCheckout.due);
    assert.equal(nextCheckout.approval, 'PC-A01');
    assert.deepEqual(counter.week(start), before);
  } finally {
    db.free();
  }
});

test('the four BIXI weeks use distinct real windows and report net gains separately from recovered requests', async () => {
  const { db, counter } = fixture(() => bixiWeeks[0].start);
  try {
    counter.importStock(await read('examples/week-stock.csv'));
    const plans = await Promise.all(bixiWeeks.map(async ({ start, file }) => {
      const loans = bixiLoans(await read(`examples/${file}`));
      const plan = counter.compareWeek(start, loans);
      assert.equal(plan.first.length, loans.length);
      assert.ok(loans.every(row => row.start.slice(0, 10) >= start && row.start.slice(0, 10) <= plan.due && row.from === '6214' && row.start.slice(11) < '06:00'));
      const receipts = recoveryReceipts(plan);
      assert.deepEqual(receipts.map(({ before }) => before.id), plan.preventable.map(row => row.id));
      for (const { before, after, blockers } of receipts) {
        assert.deepEqual([before.start, before.due], [after.start, after.due]);
        assert.ok(after.approval && !before.approval && blockers.length > 0);
        for (const blocker of blockers) {
          assert.equal(blocker.id, blocker.before.id);
          assert.ok(blocker.before.approval);
          assert.ok(blocker.before.start < before.due && before.start < blocker.before.due);
          assert.equal(blocker.after, plan.alternative.find(row => row.id === blocker.id));
        }
      }
      return plan;
    }));
    assert.deepEqual(plans.map(plan => Object.values(summarizeWeek(plan))), [
      [22, 18, 21, 3, 0], [24, 20, 22, 2, 0], [24, 19, 20, 1, 0], [30, 21, 23, 3, 1],
    ]);
    assert.deepEqual(summarizeWeeks(plans), { checkouts: 100, firstCome: 78, withSwaps: 86, recovered: 9, displaced: 1 });
    assert.equal(counter.week().bookings.length, 0);
  } finally {
    db.free();
  }
});

test('a failed week import leaves the previous reservation schedule intact', async () => {
  const { db, counter } = fixture(() => '2027-01-11');
  try {
    const csv = await read('examples/week-example.csv');
    const saved = counter.importBookings(csv, '2027-01-11');
    assert.equal(saved.bookings.length, 3);
    const changed = csv.replace('Slide scan', 'Replacement');
    assert.throws(() => counter.importBookings(changed, '10000-01-01'), /valid week start/);
    assert.throws(() => counter.importBookings(changed, '9999-12-31'), /before year 10000/);
    assert.deepEqual(counter.week('2027-01-11'), saved);
  } finally {
    db.free();
  }
});

test('one quoted CSV field cannot impersonate a six-column header and clear a schedule', async () => {
  const { db, counter } = fixture(() => '2027-01-11');
  try {
    const csv = await read('examples/week-example.csv');
    const saved = counter.importBookings(csv);
    const [header] = csv.split('\n');
    assert.throws(() => counter.importBookings(`"${header}"\n`), /Use the header/);
    assert.deepEqual(counter.week(), saved);
    const quotedColumns = header.split(',').map((field) => `"${field}"`).join(',');
    assert.equal(counter.importBookings(quotedColumns).cleared, true);
  } finally {
    db.free();
  }
});

test('week plans only project active holds from today through their inclusive due date', async () => {
  const { db, counter } = fixture(() => '2027-01-13');
  try {
    const csv = (await read('examples/week-example.csv')).replace('2027-01-11,2027-01-13', '2027-01-11,2027-01-12');
    counter.importBookings(csv);
    const adapterLoan = counter.checkout('ADAPTER', '2027-01-13');
    const directLoan = counter.checkout('DIRECT', '2027-01-13');
    const [before, boundary, after] = counter.week('2027-01-11').bookings;
    assert.deepEqual(before.conflicts, []);
    assert.deepEqual(boundary.conflicts, [{ id: adapterLoan, kit: false, items: ['H-02'] }]);
    assert.ok(!after.conflicts.some(({ id }) => id === directLoan));
  } finally {
    db.free();
  }
});

test('return dates round-trip and overdue reservations keep holding shared stock', () => {
  let today = '2026-12-01';
  const { db, counter } = fixture(() => today);
  try {
    assert.throws(() => counter.checkout('ADAPTER', '2026-02-29'), /valid return date/);
    assert.throws(() => counter.checkout('ADAPTER', '2026-11-30'), /today or later/);
    assert.equal(counter.check('ANNEX').status, 'ready');
    const loan = counter.checkout('ADAPTER', today);
    assert.equal(counter.view('ANNEX').reservations.find(({ id }) => id === loan).overdue, false);
    const exported = JSON.parse(JSON.stringify(counter.snapshot()));
    assert.deepEqual(exported.Reservation.find(({ id }) => id === loan), { id: loan, due_on: today });
    counter.replace(exported);
    today = '2026-12-02';
    assert.equal(counter.view('ANNEX').reservations.find(({ id }) => id === loan).overdue, true);
    assert.equal(counter.check('ANNEX').status, 'not-ready');
    counter.release(loan);
    assert.equal(counter.check('ANNEX').status, 'ready');
  } finally {
    db.free();
  }
});

test('Relate WASM reproduces the four checked-in outcomes and cross-kit contention', () => {
  const { db, counter } = fixture();
  try {
    assert.equal(counter.check('DIRECT').route.route, 'direct');
    assert.equal(counter.check('ADAPTER').route.route, 'adapter');
    assert.equal(counter.check('HELD').status, 'not-ready');
    assert.equal(counter.check('UNKNOWN').status, 'unknown');
    assert.equal(counter.check('ANNEX').status, 'ready');
    const loan = counter.checkout('ADAPTER');
    assert.deepEqual(counter.snapshot().links.HOLDS.filter(([id]) => id === loan), [[loan, 'A-02'], [loan, 'H-02']]);
    assert.equal(counter.check('ANNEX').status, 'not-ready');
    assert.equal(counter.check('ANNEX').sharing[0].held_by, loan);
    assert.throws(() => counter.checkout('ANNEX'), /No items were reserved/);
    assert.ok(!counter.snapshot().Reservation.some(({ id }) => id === 'loan-ANNEX'));
    counter.release(loan);
    assert.equal(counter.check('ANNEX').status, 'ready');
  } finally { db.free(); }
});

test('a free approved substitute becomes the selected route and the held one keeps its evidence', () => {
  const { db, counter } = fixture();
  try {
    counter.checkout('ADAPTER');
    assert.equal(counter.check('ANNEX').status, 'not-ready');
    counter.importStock('kit_id,item_id,model_id\nANNEX,H-02B,HUB-3');
    const annex = counter.check('ANNEX');
    assert.equal(annex.status, 'ready');
    assert.deepEqual(annex.items, ['A-05', 'H-02B']);
    assert.deepEqual(annex.alternatives.map(({ adapter, blocked, evidence }) => ({ adapter, blocked, evidence })), [
      { adapter: 'H-02', blocked: ['H-02 is reserved'], evidence: annex.route.evidence },
    ]);
  } finally { db.free(); }
});

test('previews only the kits that would become ready without releasing stock', () => {
  const { db, counter } = fixture();
  try {
    const loan = counter.checkout('ADAPTER');
    const before = counter.snapshot();
    assert.equal(counter.check('ANNEX').status, 'not-ready');
    const preview = counter.previewReturn(loan);
    assert.deepEqual(preview, {
      loan,
      readyKits: [
        { id: 'ADAPTER', name: '02 · Approved adapter', items: ['A-02', 'H-02'], approval: 'PC-A01' },
        { id: 'ANNEX', name: '05 · Annex digitization', items: ['A-05', 'H-02'], approval: 'PC-A01' },
      ],
    });
    assert.deepEqual(counter.snapshot(), before);
    counter.release(loan);
    for (const { id, items, approval } of preview.readyKits) {
      const actual = counter.check(id);
      assert.equal(actual.status, 'ready');
      assert.deepEqual(actual.items, items);
      assert.equal(actual.route.approval, approval);
    }
    assert.throws(() => counter.previewReturn(loan), /No such reservation/);
  } finally { db.free(); }
});

test('a return preview excludes a second hold and already-ready alternatives', () => {
  const { db, counter } = fixture();
  try {
    const loan = counter.checkout('ADAPTER');
    const catalog = counter.snapshot();
    catalog.Reservation.push({ id: 'manual-annex-capture' });
    catalog.links.HOLDS.push(['manual-annex-capture', 'A-05']);
    counter.replace(catalog);
    assert.equal(counter.check('ANNEX').status, 'not-ready');
    assert.deepEqual(counter.previewReturn(loan).readyKits.map(({ id }) => id), ['ADAPTER']);
    counter.release('manual-annex-capture');
    counter.importStock('kit_id,item_id,model_id\nANNEX,H-02B,HUB-3');
    assert.equal(counter.check('ANNEX').status, 'ready');
    assert.deepEqual(counter.previewReturn(loan).readyKits.map(({ id }) => id), ['ADAPTER']);
  } finally { db.free(); }
});

test('stock preview collects bad rows and reports new versus existing assignments without writes', () => {
  const { db, counter } = fixture();
  try {
    const before = counter.snapshot();
    const header = 'kit_id,item_id,model_id\n';
    const bad = header + [
      'ANNEX,H-02B,HUB-3',
      'missing,X,HUB-3',
      'ANNEX,X,unknown',
      'ADAPTER,H-02B,CAP-A',
      'ANNEX,H-02B,HUB-3',
      'ANNEX,,HUB-3',
    ].join('\n');
    const expected = [
      'CSV row 3: unknown kit missing.',
      'CSV row 4: unknown model unknown.',
      'CSV row 5: H-02B already belongs to model HUB-3.',
      'CSV row 6: repeated kit and item pair.',
      'CSV row 7: expected three nonempty fields.',
    ];
    assert.deepEqual(counter.previewStock(bad), { errors: expected });
    assert.throws(() => counter.importStock(bad), { message: expected.join('\n') });
    const clean = header + 'ANNEX,H-02B,HUB-3\nADAPTER,H-02B,HUB-3\nANNEX,H-02,HUB-3';
    assert.deepEqual(counter.previewStock(clean), {
      errors: [], newAssets: 1, newAssignments: 2, unchangedAssignments: 1,
    });
    assert.deepEqual(counter.snapshot(), before);
    counter.importStock(clean);
    assert.deepEqual(counter.previewStock(clean), {
      errors: [], newAssets: 0, newAssignments: 0, unchangedAssignments: 3,
    });
  } finally { db.free(); }
});

test('a readiness receipt distinguishes an observed stock blocker from an unchanged approval', () => {
  const { db, counter } = fixture();
  try {
    const before = counter.readinessReceipt('ANNEX');
    assert.equal(before.kit.id, 'ANNEX');
    assert.equal(before.status, 'ready');
    const holder = counter.checkout('ADAPTER');
    const blocked = counter.readinessReceipt('ANNEX');
    assert.equal(blocked.status, 'not-ready');
    assert.equal(blocked.loan, null);
    assert.equal(blocked.route.approval, before.route.approval);
    assert.equal(blocked.route.evidence, before.route.evidence);
    assert.deepEqual(blocked.route.blocked, ['H-02 is reserved']);
    assert.ok(blocked.sharing.some(({ item, kit, held_by }) => item === 'H-02' && kit === 'ADAPTER' && held_by === holder));
    assert.deepEqual(blocked.holders, [{ item: 'H-02', held_by: holder }]);
    counter.release(holder);
    assert.deepEqual(counter.readinessReceipt('ANNEX'), before);
    const unknown = counter.readinessReceipt('UNKNOWN');
    assert.equal(unknown.status, 'unknown');
    assert.equal(unknown.route, null);
    assert.throws(() => counter.readinessReceipt('missing'), /No such kit/);
  } finally { db.free(); }
});

test('a receipt names the holder of a reserved alternative even when its selected stock is free', () => {
  const { db, counter } = fixture();
  try {
    const holder = counter.checkout('ADAPTER');
    counter.importStock('kit_id,item_id,model_id\nANNEX,H-02B,HUB-3');
    const receipt = counter.readinessReceipt('ANNEX');
    assert.equal(receipt.status, 'ready');
    assert.equal(receipt.route.adapter, 'H-02B');
    assert.equal(receipt.alternatives[0].adapter, 'H-02');
    assert.deepEqual(receipt.alternatives[0].blocked, ['H-02 is reserved']);
    assert.deepEqual(receipt.holders, [{ item: 'H-02', held_by: holder }]);
  } finally { db.free(); }
});

test('JSON and CSV import are generic and invalid rows leave the previous catalog intact', async () => {
  const { db, counter } = fixture();
  try {
    const custom = JSON.parse(await read('examples/public-inventory.json'));
    counter.replace(custom);
    const [kit] = custom.Kit;
    const model = custom.Model.find(({ role }) => role === 'capture');
    assert.equal(counter.check(kit.id).status, 'unknown');
    const before = counter.snapshot();
    assert.throws(() => counter.replace({ ...custom, Item: [...custom.Item, { id: 'dangling' }] }), /Item\[2\].*INSTANCE_OF/);
    assert.throws(() => counter.importStock(`kit_id,item_id,model_id\n${kit.id},extra,${model.id}\nmissing,x,${model.id}`), /CSV row 3/);
    assert.deepEqual(counter.snapshot(), before);
    counter.importStock(`kit_id,item_id,model_id\r\n${kit.id},"extra, two",${model.id}`);
    assert.ok(counter.snapshot().Item.some(({ id }) => id === 'extra, two'));
    assert.equal(counter.check(kit.id).status, 'unknown');
  } finally { db.free(); }
});

test('the kit graph shows the relationships behind each decision, straight from Relate rows', () => {
  const { db, counter } = fixture();
  try {
    const annex = counter.graph('ANNEX');
    const has = (source, rel, target) => annex.edges.some((e) => e.source === source && e.rel === rel && e.target === target);
    assert.ok(has('Kit:ANNEX', 'STOCKED_WITH', 'Item:H-02'));
    assert.ok(has('Item:H-02', 'INSTANCE_OF', 'Model:HUB-3'));
    assert.ok(has('Approval:PC-A01', 'NEEDS_ADAPTER', 'Model:HUB-3'));
    assert.ok(has('Kit:ADAPTER', 'STOCKED_WITH', 'Item:H-02'), 'shared stock appears as a second kit on the same item');
    assert.equal(annex.edges.length, new Set(annex.edges.map((e) => `${e.source}|${e.rel}|${e.target}`)).size);
    assert.deepEqual(annex.decision.rows, counter.graph('ANNEX').decision.rows);
    assert.ok(annex.decision.rows.some((row) => row.approval === 'PC-A01'));

    const held = counter.graph('HELD');
    assert.ok(held.edges.some((e) => e.rel === 'HOLDS'), 'an active hold is drawn as a HOLDS edge');
    assert.ok(held.nodes.some((n) => n.held));

    const unknown = counter.graph('UNKNOWN');
    assert.equal(unknown.decision.rows.length, 0, 'no approval connects the unverified kit');
    assert.ok(unknown.edges.some((e) => e.source === 'Kit:UNKNOWN' && e.rel === 'STOCKED_WITH'));

    const layout = layoutGraph(annex);
    assert.equal(layout.nodes.length, annex.nodes.length);
    assert.equal(layout.edges.length, annex.edges.length);
    const selected = layout.nodes.find((n) => n.selected);
    assert.equal(selected.key, 'Kit:ANNEX');
    assert.equal(selected.x, Math.min(...layout.nodes.map((n) => n.x)));
    assert.ok(layout.nodes.every((n) => n.x + layout.nodeSize.width <= layout.width && n.y + layout.nodeSize.height <= layout.height));
  } finally {
    db.free();
  }
});

test('relationship labels stay clear of each other and of node boxes where approval edges meet', () => {
  const n = (label, id) => ({ key: `${label}:${id}`, label, id, name: id });
  const e = (source, rel, target) => ({ source, rel, target });
  const layout = layoutGraph({
    kit: 'DIRECT',
    nodes: [n('Kit', 'DIRECT'), n('Item', 'C-01'), n('Capability', 'UVC-VIDEO'), n('Model', 'CAP-A'), n('Model', 'CAP-C'),
      n('Model', 'DESK-C'), n('Model', 'HUB-3'), n('Approval', 'PC-A01'), n('Approval', 'PC-D01')],
    edges: [e('Kit:DIRECT', 'STOCKED_WITH', 'Item:C-01'), e('Kit:DIRECT', 'HAS_HOST', 'Model:DESK-C'),
      e('Kit:DIRECT', 'REQUIRES', 'Capability:UVC-VIDEO'), e('Item:C-01', 'INSTANCE_OF', 'Model:CAP-C'),
      e('Approval:PC-A01', 'FOR_PART', 'Model:CAP-A'), e('Approval:PC-A01', 'FOR_HOST', 'Model:DESK-C'),
      e('Approval:PC-A01', 'PROVIDES', 'Capability:UVC-VIDEO'), e('Approval:PC-A01', 'NEEDS_ADAPTER', 'Model:HUB-3'),
      e('Approval:PC-D01', 'FOR_PART', 'Model:CAP-C'), e('Approval:PC-D01', 'FOR_HOST', 'Model:DESK-C'),
      e('Approval:PC-D01', 'PROVIDES', 'Capability:UVC-VIDEO')],
  });
  const segments = edgeSegments(layout);
  const labels = placeEdgeLabels(segments, layout.nodes, layout.nodeSize);
  assert.equal(labels.length, segments.length);
  const boxes = labels.map((l, i) => ({ x: l.x, y: l.y - 3.5, w: segments[i].rel.length * 6.2 + 4, h: 10 }));
  const { width: nw, height: nh } = layout.nodeSize;
  for (const [i, b] of boxes.entries()) {
    // A label wider than the gap its edge crosses cannot clear both nodes; it is drawn above them instead.
    if (Math.abs(segments[i].x2 - segments[i].x1) < b.w) continue;
    for (const node of layout.nodes) {
      const under = Math.abs(b.x - (node.x + nw / 2)) * 2 < b.w + nw && Math.abs(b.y - (node.y + nh / 2)) * 2 < b.h + nh;
      assert.ok(!under, `${segments[i].rel} label sits under ${node.label} ${node.id}`);
    }
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const clash = Math.abs(boxes[i].x - boxes[j].x) * 2 < boxes[i].w + boxes[j].w && Math.abs(boxes[i].y - boxes[j].y) * 2 < boxes[i].h + boxes[j].h;
      assert.ok(!clash, `${segments[i].rel} and ${segments[j].rel} labels overlap`);
    }
  }
});
