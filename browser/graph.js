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

/** Line endpoints for each edge: node side to node side, or top/bottom within a column. */
export function edgeSegments(layout) {
  const { width: w, height: h } = layout.nodeSize;
  return layout.edges.map(({ from, to, rel }) => {
    const forward = from.x <= to.x;
    const x1 = from.x + (from.x === to.x ? w / 2 : forward ? w : 0);
    const x2 = to.x + (from.x === to.x ? w / 2 : forward ? 0 : w);
    const y1 = from.y + (from.x === to.x ? (from.y < to.y ? h : 0) : h / 2);
    const y2 = to.y + (from.x === to.x ? (from.y < to.y ? 0 : h) : h / 2);
    return { from, to, rel, x1, y1, x2, y2 };
  });
}

const LABEL_CHAR_W = 6.2; // 9px uppercase edge labels, measured with a little room to spare
const LABEL_H = 10;
// Points along an edge to try, nearest the middle first: 0.5, 0.47, 0.53, ... out to 0.08 and 0.92.
const LABEL_STOPS = Array.from({ length: 29 }, (_, i) => 0.5 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.03);

/**
 * Pick a point along each edge for its relationship label so labels do not sit
 * on top of each other, or under a node box, where several edges meet.
 * When no point is fully clear, the label goes where it covers the least.
 */
export function placeEdgeLabels(segments, nodes = [], nodeSize = { width: 0, height: 0 }) {
  const area = (a, b) => Math.max(0, (a.w + b.w) / 2 - Math.abs(a.x - b.x)) * Math.max(0, (a.h + b.h) / 2 - Math.abs(a.y - b.y));
  const pad = 4;
  const obstacles = nodes.map((n) => ({ x: n.x + nodeSize.width / 2, y: n.y + nodeSize.height / 2, w: nodeSize.width + pad, h: nodeSize.height + pad }));
  const boxes = [];
  return segments.map(({ rel, x1, y1, x2, y2 }) => {
    const w = rel.length * LABEL_CHAR_W + 4;
    // y is the text baseline: just above the line first, then just below it.
    // Boxes are centred on the glyphs, about 3.5 units above the baseline.
    const at = (t, dy) => ({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t + dy - 3.5, w, h: LABEL_H });
    const cost = (b) => [...boxes, ...obstacles].reduce((sum, o) => sum + area(b, o), 0);
    let best = null;
    search: for (const dy of [-3, 10]) {
      for (const t of LABEL_STOPS) {
        const b = at(t, dy);
        const c = cost(b);
        if (best === null || c < best.c) best = { b, c };
        if (c === 0) break search;
      }
    }
    boxes.push(best.b);
    return { x: Math.round(best.b.x * 10) / 10, y: Math.round((best.b.y + 3.5) * 10) / 10 };
  });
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
  const segments = edgeSegments(layout);
  const labels = placeEdgeLabels(segments, layout.nodes, layout.nodeSize);
  // Lines go under the nodes; their labels go in a layer above them so a node never hides one.
  const labelLayer = make('g', { class: 'edge-labels' });
  segments.forEach(({ from, to, rel, x1, y1, x2, y2 }, i) => {
    const title = `${from.label} ${from.id} -[:${rel}]-> ${to.label} ${to.id}`;
    const group = make('g', { class: `edge-line rel-${rel.toLowerCase()}` });
    group.append(make('title', {}, title));
    group.append(make('line', { x1, y1, x2, y2, 'marker-end': 'url(#arrow)' }));
    svg.append(group);
    const label = make('g', { class: `edge rel-${rel.toLowerCase()}` });
    label.append(make('title', {}, title));
    label.append(make('text', { x: labels[i].x, y: labels[i].y, 'text-anchor': 'middle' }, rel));
    labelLayer.append(label);
  });
  for (const n of layout.nodes) {
    const group = make('g', { class: `node label-${n.label.toLowerCase()}${n.selected ? ' selected' : ''}${n.held ? ' held' : ''}`, transform: `translate(${n.x},${n.y})` });
    group.append(make('title', {}, `${n.label} ${n.id}${n.name && n.name !== n.id ? ': ' + n.name : ''}${n.held ? ' (held by a reservation)' : ''}`));
    group.append(make('rect', { width: w, height: h, rx: 6 }));
    group.append(make('text', { x: 8, y: 14, class: 'node-label' }, n.label));
    group.append(make('text', { x: 8, y: 28, class: 'node-id' }, n.id.length > 20 ? n.id.slice(0, 19) + '…' : n.id));
    svg.append(group);
  }
  svg.append(labelLayer);
  return svg;
}
