import { addStock, links, parseBookings, stockImportPlan, validReturnDate, validate } from './catalog.js';

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const overlap = (a, b) => a.start <= b.due && b.start <= a.due;
const routeItems = ({ capture, adapter }) => [capture, adapter].filter(Boolean);

function localDate() {
  const now = new Date();
  return [String(now.getFullYear()).padStart(4, '0'), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

export function query(db, cypher, params) {
  const reply = JSON.parse(db.execute(cypher, params ? JSON.stringify(params) : null));
  if (reply.error) throw new Error(reply.error);
  return reply.rows;
}

export function desk(db, queries, today = localDate) {
  const run = (cypher, params) => query(db, cypher, params);

  function replace(input, bookings = []) {
    const { links: edges, ...nodes } = validate(input);
    const params = {};
    const refs = new Map();
    const patterns = ['(:BrowserDesk)'];
    for (const [label, rows] of Object.entries(nodes)) {
      refs.set(label, new Map());
      for (const row of rows) {
        const id = `p${Object.keys(params).length}`;
        refs.get(label).set(row.id, id);
        params[id] = row;
        patterns.push(`(${id}:${label} $${id})`);
      }
    }
    for (const [kind, pairs] of Object.entries(edges)) {
      const [source, target] = links[kind];
      for (const [a, b] of pairs) patterns.push(`(${refs.get(source).get(a)})-[:${kind}]->(${refs.get(target).get(b)})`);
    }
    for (const { id, kit, start, due, capture, adapter } of bookings) {
      const booking = `p${Object.keys(params).length}`;
      params[booking] = { id, start_on: start, due_on: due };
      patterns.push(`(${booking}:Booking $${booking})-[:FOR_KIT]->(${refs.get('Kit').get(kit)})`);
      patterns.push(`(${booking})-[:BOOKS_CAPTURE]->(${refs.get('Item').get(capture)})`);
      if (adapter) patterns.push(`(${booking})-[:BOOKS_ADAPTER]->(${refs.get('Item').get(adapter)})`);
    }
    run(`OPTIONAL MATCH (old)
         DETACH DELETE old
         WITH count(*) AS removed
         CREATE ${patterns.join(', ')}`, params);
  }

  function snapshot() {
    const result = { links: {} };
    for (const label of ['Kit', 'Model', 'Capability', 'Item', 'Approval', 'Reservation']) {
      result[label] = run(`MATCH (n:${label}) RETURN properties(n) AS node ORDER BY n.id`).map(({ node }) => node);
    }
    for (const [kind, [left, right]] of Object.entries(links)) {
      result.links[kind] = run(
        `MATCH (a:${left})-[:${kind}]->(b:${right}) RETURN a.id AS a, b.id AS b ORDER BY a.id, b.id`,
      ).map(({ a, b }) => [a, b]);
    }
    return result;
  }

  function evaluate(kit, returning) {
    const choices = [];
    const params = { kit };
    for (const row of run(queries.approvals, params)) {
      const blocked = row.capture_held && !returning?.items.has(row.capture) ? [`${row.capture} is reserved`] : [];
      if (row.route === 'direct' && row.adapter_model === null) choices.push({ ...row, adapter: null, blocked });
      if (row.route === 'adapter' && row.adapter_model !== null) {
        const adapters = run(queries.adapters, { kit, model: row.adapter_model });
        if (!adapters.length) choices.push({ ...row, adapter: null, blocked: [...blocked, `No ${row.adapter_model} stocked for this kit`] });
        for (const { id, held } of adapters) {
          choices.push({ ...row, adapter: id, blocked: held && !returning?.items.has(id) ? [...blocked, `${id} is reserved`] : blocked });
        }
      }
    }
    choices.sort((a, b) => Number(Boolean(a.blocked.length)) - Number(Boolean(b.blocked.length))
      || Number(a.route !== 'direct') - Number(b.route !== 'direct')
      || order(a.capture, b.capture) || order(a.adapter ?? '', b.adapter ?? '') || order(a.approval, b.approval));
    const route = choices[0] ?? null;
    const active = run('MATCH (r:Reservation)-[:FOR_KIT]->(:Kit {id: $kit}) RETURN r.id AS loan', params)
      .find(({ loan }) => loan !== returning?.id);
    const items = route ? [route.capture, route.adapter].filter(Boolean) : [];
    const status = active || route?.blocked.length ? 'not-ready' : route ? 'ready' : 'unknown';
    return { status, route, alternatives: choices.slice(1), items, loan: active?.loan ?? null };
  }

  function check(kit) {
    const result = evaluate(kit);
    const sharing = result.items.length ? run(queries.contention, { kit, items: result.items }) : [];
    return { ...result, sharing };
  }

  function approvedRoutes(kit) {
    const { route, alternatives } = evaluate(kit);
    return [route, ...alternatives].filter((choice) =>
      choice && (choice.route === 'direct' || choice.adapter));
  }

  function bookings() {
    return run(`
      MATCH (b:Booking)-[:FOR_KIT]->(k:Kit), (b)-[:BOOKS_CAPTURE]->(c:Item)
      OPTIONAL MATCH (b)-[:BOOKS_ADAPTER]->(a:Item)
      RETURN b.id AS id, k.id AS kit, b.start_on AS start, b.due_on AS due,
             c.id AS capture, a.id AS adapter ORDER BY b.start_on, b.id`);
  }

  function importBookings(text, start = today()) {
    const range = weekRange(start);
    const rows = parseBookings(text);
    for (const [i, row] of rows.entries()) {
      if (!approvedRoutes(row.kit).some(({ capture, adapter }) => capture === row.capture && adapter === row.adapter)) {
        throw new Error(`CSV row ${i + 2}: no approved stocked route for ${row.kit} using those items.`);
      }
    }
    rows.sort((a, b) => order(a.start, b.start) || order(a.id, b.id));
    const plan = planWeek(range, rows);
    replace(snapshot(), rows);
    return rows.length ? plan : { ...plan, cleared: true };
  }

  function weekRange(start) {
    if (!validReturnDate(start)) throw new Error('Choose a valid week start date.');
    const end = new Date(`${start}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 6);
    const range = { start, due: end.toISOString().slice(0, 10) };
    if (!validReturnDate(range.due)) throw new Error('Choose a week ending before year 10000.');
    return range;
  }

  function week(start = today()) {
    return planWeek(weekRange(start), bookings());
  }

  function compareWeek(start = today(), timedRequests) {
    const range = weekRange(start);
    const intersects = timedRequests ? (a, b) => a.start < b.due && b.start < a.due : overlap;
    const window = timedRequests
      ? { start: start + ' 00:00', due: new Date(Date.parse(range.due) + 86_400_000).toISOString().slice(0, 10) + ' 00:00' }
      : range;
    const requests = (timedRequests ?? bookings()).filter(row => intersects(row, window));
    function allocate(allowSwap) {
      const accepted = [];
      return requests.map(request => {
        const routes = approvedRoutes(request.kit);
        const preferred = routes.find(route => route.capture === request.capture && route.adapter === request.adapter);
        const candidates = allowSwap ? [preferred, ...routes.filter(route => route !== preferred)] : [preferred];
        if (!preferred) throw new Error(`No approved stocked route for ${request.id}.`);
        const probe = row => planWeek(window, [...accepted, row], intersects).bookings.at(-1);
        const blockedBy = probe(request).conflicts;
        for (const route of candidates) {
          const row = { ...request, capture: route.capture, adapter: route.adapter };
          if (probe(row).conflicts.length) continue;
          accepted.push(row);
          return { ...row, approval: route.approval, evidence: route.evidence, original: request,
            originalApproval: preferred.approval, blockedBy };
        }
        return { ...request, approval: null, blockedBy };
      });
    }
    const first = allocate(false);
    const alternative = allocate(true);
    return { ...range, first, alternative,
      preventable: first.filter((row, i) => !row.approval && alternative[i].approval),
      swaps: alternative.filter(row => row.approval && (row.capture !== row.original.capture || row.adapter !== row.original.adapter)),
    };
  }

  function previewSwap(start, id, swap) {
    const range = weekRange(start);
    const rows = bookings();
    const row = planWeek(range, rows).bookings.find((booking) => booking.id === id);
    const approved = row?.swaps.find((candidate) =>
      candidate.capture === swap.capture && candidate.adapter === swap.adapter && candidate.approval === swap.approval);
    if (!approved) throw new Error('This swap is not approved and available.');
    return planWeek(range, rows.map((booking) =>
      booking.id === id ? { ...booking, capture: approved.capture, adapter: approved.adapter } : booking));
  }

  function planWeek(range, rows, intersects = overlap) {
    const current = today();
    const held = run(`
      MATCH (r:Reservation)-[:HOLDS]->(i:Item)
      OPTIONAL MATCH (r)-[:FOR_KIT]->(k:Kit)
      RETURN r.id AS id, r.due_on AS due, i.id AS item, k.id AS kit ORDER BY r.id, i.id`);
    const holdOverlaps = (hold, interval) =>
      current <= interval.due.slice(0, 10) && (!hold.due || hold.due < current || interval.start.slice(0, 10) <= hold.due);
    const booked = rows.filter((row) => intersects(row, range));
    const routes = new Map();
    const forKit = (kit) => {
      if (!routes.has(kit)) routes.set(kit, approvedRoutes(kit));
      return routes.get(kit);
    };
    return {
      ...range,
      bookings: booked.map((row) => {
        const items = routeItems(row);
        const duringWeek = {
          start: row.start > range.start ? row.start : range.start,
          due: row.due < range.due ? row.due : range.due,
        };
        const concurrent = rows.filter((other) => other.id !== row.id && intersects(other, row));
        const conflicts = concurrent.filter((other) => intersects(other, range))
          .map((other) => ({ id: other.id, kit: other.kit === row.kit,
            items: routeItems(other).filter((item) => items.includes(item)) }))
          .filter((other) => other.kit || other.items.length);
        for (const hold of held) {
          if (holdOverlaps(hold, duringWeek) && (hold.kit === row.kit || items.includes(hold.item))) {
            conflicts.push({ id: hold.id, kit: hold.kit === row.kit, items: items.includes(hold.item) ? [hold.item] : [] });
          }
        }
        const kitBusy = concurrent.some((other) => other.kit === row.kit)
          || held.some((hold) => hold.kit === row.kit && holdOverlaps(hold, row));
        const occupied = new Set([
          ...concurrent.flatMap(routeItems),
          ...held.filter((hold) => holdOverlaps(hold, row)).map((hold) => hold.item),
        ]);
        const swaps = conflicts.length && !kitBusy
          ? forKit(row.kit).filter((choice) => routeItems(choice).every((item) => !occupied.has(item)))
            .map(({ capture, adapter, approval, evidence }) => ({ capture, adapter, approval, evidence }))
          : [];
        return { ...row, conflicts, swaps };
      }),
    };
  }

  function checkout(kit, dueOn = '') {
    if (dueOn !== '' && (!validReturnDate(dueOn) || dueOn < today())) throw new Error('Choose a valid return date of today or later.');
    const result = check(kit);
    if (result.status !== 'ready') throw new Error('Kit is not ready. No items were reserved.');
    const loan = `loan-${kit}`;
    const reservation = dueOn ? { id: loan, due_on: dueOn } : { id: loan };
    const rows = run(`
      MATCH (k:Kit {id: $kit})
      WHERE NOT EXISTS { MATCH (:Reservation)-[:FOR_KIT]->(k) }
        AND NOT EXISTS { MATCH (:Reservation {id: $loan}) }
      WITH k
      MATCH (k)-[:STOCKED_WITH]->(i:Item)
      WHERE i.id IN $items AND NOT EXISTS { MATCH (:Reservation)-[:HOLDS]->(i) }
      WITH k, collect(i) AS selected
      WHERE size(selected) = size($items)
      CREATE (r:Reservation $reservation)-[:FOR_KIT]->(k)
      FOREACH (item IN selected | CREATE (r)-[:HOLDS]->(item))
      RETURN r.id AS loan`, { kit, loan, items: result.items, reservation });
    if (!rows.length) throw new Error('Stock changed. No items were reserved.');
    return loan;
  }

  function release(loan) {
    const rows = run(`
      MATCH (r:Reservation {id: $loan}) WITH r, r.id AS id
      DETACH DELETE r RETURN id`, { loan });
    if (!rows.length) throw new Error('No such reservation.');
  }

  function previewReturn(loan) {
    const items = run(`
      MATCH (:Reservation {id: $loan})-[:HOLDS]->(i:Item)
      RETURN i.id AS id`, { loan }).map(({ id }) => id);
    if (!items.length) throw new Error('No such reservation.');
    const candidates = run(`
      MATCH (k:Kit)
      WHERE EXISTS { MATCH (k)-[:STOCKED_WITH]->(i:Item) WHERE i.id IN $items }
         OR EXISTS { MATCH (:Reservation {id: $loan})-[:FOR_KIT]->(k) }
      RETURN k.id AS id, k.name AS name ORDER BY k.name, k.id`, { loan, items });
    const returning = { id: loan, items: new Set(items) };
    const readyKits = [];
    for (const kit of candidates) {
      if (evaluate(kit.id).status !== 'not-ready') continue;
      const then = evaluate(kit.id, returning);
      if (then.status === 'ready') readyKits.push({ ...kit, items: then.items, approval: then.route.approval });
    }
    return { loan, readyKits };
  }

  function view(kit) {
    const kits = run('MATCH (k:Kit) RETURN k.id AS id, k.name AS name ORDER BY k.name, k.id');
    const selected = kits.find(({ id }) => id === kit) ?? kits[0];
    const current = today();
    const reservations = run(`
      MATCH (r:Reservation)-[:HOLDS]->(i:Item)
      WITH r, i ORDER BY i.id
      RETURN r.id AS id, r.due_on AS dueOn, collect(i.id) AS items ORDER BY r.id`)
      .map((row) => ({ ...row, overdue: Boolean(row.dueOn && row.dueOn < current) }))
      .sort((a, b) => order(a.dueOn ?? '9999-99-99', b.dueOn ?? '9999-99-99') || order(a.id, b.id));
    return { kits, selected, reservations, decision: selected ? check(selected.id) : null };
  }

  /** The selected kit's neighbourhood as Relate returns it, plus the decision query and its rows. */
  function graph(kit) {
    if (!queries.neighborhood) throw new Error('The neighbourhood query is not loaded.');
    const params = { kit };
    const rows = run(queries.neighborhood, params);
    const nodes = new Map();
    const edges = [];
    const seen = new Set();
    const node = (id, label, name) => {
      const key = `${label}:${id}`;
      if (!nodes.has(key)) nodes.set(key, { key, id, label, name });
      return key;
    };
    for (const row of rows) {
      const source = node(row.source, row.source_label, row.source_name);
      const target = node(row.target, row.target_label, row.target_name);
      const key = `${source}|${row.rel}|${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source, rel: row.rel, target });
    }
    const held = new Set(edges.filter(({ rel }) => rel === 'HOLDS').map(({ target }) => target));
    return {
      kit,
      cypher: queries.neighborhood,
      params,
      rows,
      nodes: [...nodes.values()].map((n) => ({ ...n, held: held.has(n.key) }))
        .sort((a, b) => order(a.label, b.label) || order(a.id, b.id)),
      edges,
      decision: { cypher: queries.approvals, params, rows: run(queries.approvals, params) },
    };
  }

  function readinessReceipt(kit) {
    const selected = run('MATCH (k:Kit {id: $kit}) RETURN k.id AS id, k.name AS name', { kit })[0];
    if (!selected) throw new Error('No such kit.');
    const decision = check(kit);
    const items = [...new Set([decision.route, ...decision.alternatives]
      .filter(Boolean).flatMap(({ capture, adapter }) => [capture, adapter]).filter(Boolean))];
    const holders = items.length ? run(
      `MATCH (reservation:Reservation)-[:HOLDS]->(item:Item)
       WHERE item.id IN $items
       RETURN item.id AS item, reservation.id AS held_by ORDER BY item.id, reservation.id`,
      { items },
    ) : [];
    return {
      kind: 'parts-counter-readiness/v1',
      kit: selected,
      ...decision,
      holders,
    };
  }

  return {
    seeded: () => Boolean(run('MATCH (:BrowserDesk) RETURN 1 AS present').length),
    replace, snapshot, check, checkout, release, previewReturn, view, readinessReceipt, graph, importBookings, week, previewSwap, compareWeek,
    importStock: (text) => replace(addStock(text, snapshot()), bookings()),
    previewStock(text) {
      const { catalog: _, ...report } = stockImportPlan(text, snapshot());
      return report;
    },
  };
}
