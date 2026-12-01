import { addStock, links, stockImportPlan, validReturnDate, validate } from './catalog.js';

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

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

  function replace(input) {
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
    replace, snapshot, check, checkout, release, previewReturn, view, readinessReceipt,
    importStock: (text) => replace(addStock(text, snapshot())),
    previewStock(text) {
      const { catalog: _, ...report } = stockImportPlan(text, snapshot());
      return report;
    },
  };
}
