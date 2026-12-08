// Column layout and SVG drawing for the selected kit's Relate neighbourhood.
// Pure layout (testable in Node) plus a DOM renderer; no third-party graph library.

const COLUMNS = { Reservation: 0, Kit: 0, Item: 1, Model: 2, Capability: 2, Approval: 3 };
const NODE_W = 150;
const NODE_H = 34;
const COL_GAP = 70;
const ROW_GAP = 14;
const PAD = 16;

/** Position nodes in columns by label: kits and holds, physical items, models and modes, approvals. */
export function layoutGraph({ kit, nodes, edges }) {
  const columns = [[], [], [], []];
  const rank = (n) => (n.label === 'Kit' && n.id === kit ? 0 : n.label === 'Kit' ? 1 : 2);
  for (const n of [...nodes].sort((a, b) => rank(a) - rank(b) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0) || (a.id < b.id ? -1 : 1))) {
    columns[COLUMNS[n.label] ?? 3].push(n);
  }
  const placed = new Map();
  columns.forEach((column, c) => column.forEach((n, r) => {
    placed.set(n.key, { ...n, x: PAD + c * (NODE_W + COL_GAP), y: PAD + r * (NODE_H + ROW_GAP), selected: n.label === 'Kit' && n.id === kit });
  }));
  const rows = Math.max(1, ...columns.map((column) => column.length));
  return {
    width: PAD * 2 + 4 * NODE_W + 3 * COL_GAP,
    height: PAD * 2 + rows * NODE_H + (rows - 1) * ROW_GAP,
    nodes: [...placed.values()],
    edges: edges.filter((e) => placed.has(e.source) && placed.has(e.target))
      .map((e) => ({ ...e, from: placed.get(e.source), to: placed.get(e.target) })),
    nodeSize: { width: NODE_W, height: NODE_H },
  };
}

const SVG = 'http://www.w3.org/2000/svg';

/** Draw a layout as an accessible SVG. Each node has a tooltip with its label and name. */
export function renderGraphSvg(doc, layout) {
  const make = (tag, attrs = {}, text) => {
    const node = doc.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    if (text != null) node.textContent = text;
    return node;
  };
  const { width, height } = layout;
  const { width: w, height: h } = layout.nodeSize;
  const svg = make('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', class: 'kit-graph', width: '100%' });
  svg.append(make('title', {}, `Relate graph around the selected kit: ${layout.nodes.length} nodes, ${layout.edges.length} relationships`));
  const defs = make('defs');
  const marker = make('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 10, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' });
  marker.append(make('path', { d: 'M0,0 L10,5 L0,10 z', class: 'edge-head' }));
  defs.append(marker);
  svg.append(defs);
  for (const { from, to, rel } of layout.edges) {
    const forward = from.x <= to.x;
    const x1 = from.x + (from.x === to.x ? w / 2 : forward ? w : 0);
    const x2 = to.x + (from.x === to.x ? w / 2 : forward ? 0 : w);
    const y1 = from.y + (from.x === to.x ? (from.y < to.y ? h : 0) : h / 2);
    const y2 = to.y + (from.x === to.x ? (from.y < to.y ? 0 : h) : h / 2);
    const group = make('g', { class: `edge rel-${rel.toLowerCase()}` });
    group.append(make('line', { x1, y1, x2, y2, 'marker-end': 'url(#arrow)' }));
    group.append(make('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 3, 'text-anchor': 'middle' }, rel));
    svg.append(group);
  }
  for (const n of layout.nodes) {
    const group = make('g', { class: `node label-${n.label.toLowerCase()}${n.selected ? ' selected' : ''}${n.held ? ' held' : ''}`, transform: `translate(${n.x},${n.y})` });
    group.append(make('title', {}, `${n.label} ${n.id}${n.name && n.name !== n.id ? ': ' + n.name : ''}${n.held ? ' (held by a reservation)' : ''}`));
    group.append(make('rect', { width: w, height: h, rx: 6 }));
    group.append(make('text', { x: 8, y: 14, class: 'node-label' }, n.label));
    group.append(make('text', { x: 8, y: 28, class: 'node-id' }, n.id.length > 20 ? n.id.slice(0, 19) + '…' : n.id));
    svg.append(group);
  }
  return svg;
}
