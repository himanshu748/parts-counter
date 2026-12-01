const fields = {
  Kit: ['id', 'name'], Model: ['id', 'name', 'role'], Capability: ['id', 'name'],
  Item: ['id'], Approval: ['id', 'route', 'evidence', 'summary'], Reservation: ['id'],
};
export const links = {
  HAS_HOST: ['Kit', 'Model', 'host'], REQUIRES: ['Kit', 'Capability'],
  STOCKED_WITH: ['Kit', 'Item'], INSTANCE_OF: ['Item', 'Model'],
  FOR_PART: ['Approval', 'Model', 'capture'], FOR_HOST: ['Approval', 'Model', 'host'],
  PROVIDES: ['Approval', 'Capability'], NEEDS_ADAPTER: ['Approval', 'Model', 'adapter'],
  HOLDS: ['Reservation', 'Item'], FOR_KIT: ['Reservation', 'Kit'],
};
const object = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const owns = (map, key) => Object.hasOwn(map, key);

export function validReturnDate(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function validate(input) {
  if (!object(input) || !Array.isArray(input.Kit) || (input.links !== undefined && !object(input.links))) {
    throw new Error('Catalog must be a JSON object with a Kit array and optional links object.');
  }
  for (const key of Object.keys(input)) {
    if (key !== 'links' && !owns(fields, key)) throw new Error(`Unsupported catalog section: ${key}.`);
  }
  const out = { links: {} };
  const ids = {};
  let nodes = 0;
  let edges = 0;
  for (const [label, required] of Object.entries(fields)) {
    const rows = input[label] ?? [];
    if (!Array.isArray(rows) || (owns(input, label) && input[label] === null)) throw new Error(`${label}: expected an array.`);
    nodes += rows.length;
    if (nodes > 120) throw new Error('The browser desk supports up to 120 catalog nodes. Use the Python desk for larger inventories.');
    ids[label] = new Map();
    out[label] = rows.map((row, i) => {
      const loc = `${label}[${i + 1}]`;
      if (!object(row) || Object.keys(row).some((key) => !required.includes(key) && !(label === 'Reservation' && key === 'due_on'))) throw new Error(`${loc}: unexpected row fields.`);
      if (label === 'Reservation' && owns(row, 'due_on') && !validReturnDate(row.due_on)) throw new Error(`${loc}.due_on: expected a valid YYYY-MM-DD return date.`);
      for (const key of required) {
        if (typeof row[key] !== 'string' || !row[key].trim()) throw new Error(`${loc}.${key}: expected nonempty text.`);
      }
      if (ids[label].has(row.id)) throw new Error(`${loc}.id: duplicate ID ${row.id}.`);
      if (label === 'Model' && !['host', 'capture', 'adapter'].includes(row.role)) throw new Error(`${loc}.role: expected host, capture, or adapter.`);
      if (label === 'Approval' && !['direct', 'adapter'].includes(row.route)) throw new Error(`${loc}.route: expected direct or adapter.`);
      ids[label].set(row.id, row);
      return row;
    });
  }
  const raw = input.links ?? {};
  for (const key of Object.keys(raw)) {
    if (!owns(links, key)) throw new Error(`Unknown relationship: ${key}.`);
  }
  for (const [kind, [source, target, role]] of Object.entries(links)) {
    const pairs = raw[kind] ?? [];
    if (!Array.isArray(pairs) || (owns(raw, kind) && raw[kind] === null)) throw new Error(`links.${kind}: expected an array.`);
    edges += pairs.length;
    if (edges > 300) throw new Error('The browser desk supports up to 300 relationships.');
    const seen = new Set();
    const held = new Set();
    out.links[kind] = pairs.map((pair, i) => {
      const loc = `links.${kind}[${i + 1}]`;
      if (!Array.isArray(pair) || pair.length !== 2 || !ids[source].has(pair[0]) || !ids[target].has(pair[1])) {
        throw new Error(`${loc}: expected existing ${source} and ${target} IDs.`);
      }
      if (role && ids[target].get(pair[1]).role !== role) throw new Error(`${loc}: expected a ${role} model.`);
      const key = JSON.stringify(pair);
      if (seen.has(key)) throw new Error(`${loc}: duplicate relationship.`);
      if (['HOLDS', 'FOR_KIT'].includes(kind) && held.has(pair[1])) throw new Error(`${loc}: duplicate reservation target.`);
      held.add(pair[1]);
      seen.add(key);
      return pair;
    });
  }
  const requireCount = (label, index, id, kind, min, max = min) => {
    const n = out.links[kind].filter(([a]) => a === id).length;
    if (n < min || n > max) throw new Error(`${label}[${index + 1}]: invalid ${kind} count (${n}).`);
  };
  for (const [label, kinds] of [
    ['Kit', ['HAS_HOST', 'REQUIRES']], ['Item', ['INSTANCE_OF']],
    ['Approval', ['FOR_PART', 'FOR_HOST', 'PROVIDES']],
  ]) {
    out[label].forEach(({ id }, i) => kinds.forEach((kind) => requireCount(label, i, id, kind, 1)));
  }
  out.Approval.forEach(({ id, route }, i) => requireCount('Approval', i, id, 'NEEDS_ADAPTER', Number(route === 'adapter')));
  out.Reservation.forEach(({ id }, i) => {
    requireCount('Reservation', i, id, 'HOLDS', 1, Infinity);
    requireCount('Reservation', i, id, 'FOR_KIT', 0, 1);
  });
  return out;
}

function csvRows(text) {
  const rows = [];
  let row = [], field = '', quoted = false, closed = false;
  const input = text.replace(/^\ufeff/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (input[i + 1] === '"') { field += '"'; i++; }
      else { closed = true; quoted = false; }
    } else if (ch === ',' || ch === '\n' || ch === '\r') {
      row.push(field);
      field = ''; closed = false;
      if (ch === ',') continue;
      if (ch === '\r' && input[i + 1] === '\n') i++;
      rows.push(row); row = [];
    } else if (ch === '"' && !field && !closed) quoted = true;
    else {
      if (closed || ch === '"') throw new Error(`CSV row ${rows.length + 1}: unexpected character in quoted field.`);
      field += ch;
    }
  }
  if (quoted) throw new Error(`CSV row ${rows.length + 1}: unclosed quote.`);
  if (field || row.length || closed) rows.push([...row, field]);
  return rows;
}

const bookingColumns = ['reservation_id', 'kit_id', 'start_on', 'due_on', 'capture_id', 'adapter_id'];

export function parseBookings(text) {
  const [header = [], ...rows] = csvRows(text);
  if (header.length !== bookingColumns.length || !bookingColumns.every((name, i) => header[i] === name)) {
    throw new Error(`Use the header ${bookingColumns.join(',')}.`);
  }
  if (rows.length > 50) throw new Error('The week planner supports up to 50 reservations.');
  const ids = new Set();
  return rows.map((row, i) => {
    const [id, kit, start, due, capture, adapter] = row.map((value) => value.trim());
    const loc = `CSV row ${i + 2}`;
    if (row.length !== 6 || !id || !kit || !capture) throw new Error(`${loc}: expected a reservation, kit, dates and capture ID.`);
    if (ids.has(id)) throw new Error(`${loc}: duplicate reservation ${id}.`);
    if (!validReturnDate(start) || !validReturnDate(due) || due < start) {
      throw new Error(`${loc}: choose valid YYYY-MM-DD dates with return on or after start.`);
    }
    ids.add(id);
    return { id, kit, start, due, capture, adapter: adapter || null };
  });
}

export function stockImportPlan(text, snapshot) {
  let parsed;
  try {
    parsed = csvRows(text);
  } catch (error) {
    return { errors: [error.message] };
  }
  const [header = [], ...rows] = parsed;
  if (header.length !== 3 || header.join(',') !== 'kit_id,item_id,model_id' || !rows.length) {
    return { errors: ['Use a stock sheet with header kit_id,item_id,model_id and at least one row.'] };
  }
  const updated = structuredClone(snapshot);
  const items = new Map(updated.links.INSTANCE_OF);
  const kits = new Set(updated.Kit.map(({ id }) => id));
  const models = new Set(updated.Model.map(({ id }) => id));
  const assignments = new Set(updated.links.STOCKED_WITH.map((pair) => JSON.stringify(pair)));
  const seen = new Set();
  const errors = [];
  let newAssets = 0, newAssignments = 0, unchangedAssignments = 0;
  rows.forEach((row, i) => {
    const loc = `CSV row ${i + 2}`;
    if (row.length !== 3 || row.some((value) => !value.trim())) {
      errors.push(`${loc}: expected three nonempty fields.`);
      return;
    }
    const [kit, item, model] = row.map((value) => value.trim());
    const key = JSON.stringify([kit, item]);
    const issue = !kits.has(kit) ? `unknown kit ${kit}.`
      : !models.has(model) ? `unknown model ${model}.`
      : items.has(item) && items.get(item) !== model ? `${item} already belongs to model ${items.get(item)}.`
      : seen.has(key) ? 'repeated kit and item pair.' : null;
    if (issue) {
      errors.push(`${loc}: ${issue}`);
      return;
    }
    seen.add(key);
    if (!items.has(item)) {
      updated.Item.push({ id: item });
      updated.links.INSTANCE_OF.push([item, model]);
      items.set(item, model);
      newAssets++;
    }
    if (assignments.has(key)) {
      unchangedAssignments++;
    } else {
      updated.links.STOCKED_WITH.push([kit, item]);
      assignments.add(key);
      newAssignments++;
    }
  });
  if (errors.length) return { errors };
  return {
    errors,
    newAssets,
    newAssignments,
    unchangedAssignments,
    catalog: validate(updated),
  };
}

export function addStock(text, snapshot) {
  const report = stockImportPlan(text, snapshot);
  if (!report.catalog) throw new Error(report.errors.join('\n'));
  return report.catalog;
}
