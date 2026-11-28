// The same four PO reports as CSV — the spreadsheet half of `manifestPdf.js`.
//
// A PDF is what you print, sign and send. A CSV is what someone pivots, sorts and
// pastes into the message to the supplier. The reports carry identical data either
// way; only the shape differs, so the two must be generated from the SAME inputs
// (`ManifestPrint` passes exactly what it hands the PDF builder).
//
// One row = one line, with the box repeated on every row rather than written once as a
// heading: a spreadsheet with heading rows can't be sorted or filtered, which is the
// only reason to want a CSV in the first place.

const esc = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// cols: [[key, 'Label'], …]
export function toCsv(cols, rows) {
  const head = cols.map(([, label]) => esc(label)).join(',');
  const body = rows.map((r) => cols.map(([k]) => esc(r[k])).join(',')).join('\n');
  return `${head}\n${body}`;
}

const boxLabel = (b) => (b?.kind === 'replacement' ? 'Replacement' : b?.box_number ?? '');

// A declared amount, or null. BLANK IS NOT ZERO: a line the supplier left empty has
// nothing said about it, and writing 0 into the cell would invent a number — the same
// rule the Costs page enforces. An empty cell also keeps SUM() honest in a spreadsheet.
const declared = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const money = (n) => (n == null ? '' : n.toFixed(2));
// Cost and tip are both PER PAIR, per size, so a line is qty x (cost + tip).
function moneyCells(l) {
  const c = declared(l.unit_cost); const t = declared(l.tip);
  const q = Number(l.qty_expected) || 0;
  return {
    cost: money(c), tip: money(t),
    line: money(c == null && t == null ? null : ((c || 0) + (t || 0)) * q),
  };
}

// What the supplier declared, per label.
function perBoxRows({ boxes, lines, boxId }) {
  const byId = new Map((boxes || []).map((b) => [String(b.id), b]));
  return (lines || [])
    .filter((l) => l.po_box_id != null && (boxId == null || String(l.po_box_id) === String(boxId)))
    .map((l) => {
      const b = byId.get(String(l.po_box_id));
      return {
        box: boxLabel(b), tracking: b?.tracking_number || '',
        name: l.name || '', sku: l.sku || '', size: l.size || '', dims: l.dimensions || '', qty: l.qty_expected ?? '',
        ...moneyCells(l),
      };
    });
}

// The whole order as one list, however it was declared.
function wholeRows({ lines }) {
  const m = new Map();
  for (const l of lines || []) {
    // A shoe line is identified by its size; an empty-box line by its size AND the
    // carton it ships in — the same size can arrive in two different boxes.
    const k = `${l.sku}|${l.size || ''}|${l.dimensions || ''}`;
    const cur = m.get(k);
    // Same SKU+size declared on two labels merges into one row, so its money merges
    // too: the per-pair cost is carried from the first line that named one (they are
    // the same pair at the same price), and the line total re-derives from the merged
    // qty rather than being added up out of step with it.
    if (cur) {
      cur.qty += Number(l.qty_expected) || 0;
      cur._cost = cur._cost ?? declared(l.unit_cost);
      cur._tip = cur._tip ?? declared(l.tip);
    } else {
      m.set(k, {
        name: l.name || '', sku: l.sku || '', size: l.size || '', dims: l.dimensions || '', qty: Number(l.qty_expected) || 0,
        _cost: declared(l.unit_cost), _tip: declared(l.tip),
      });
    }
  }
  return [...m.values()].map((r) => ({
    name: r.name, sku: r.sku, size: r.size, dims: r.dims, qty: r.qty,
    cost: money(r._cost), tip: money(r._tip),
    line: money(r._cost == null && r._tip == null ? null : ((r._cost || 0) + (r._tip || 0)) * r.qty),
  }));
}

// OUR count, per box we opened.
function receivedRows({ receivedBoxes }) {
  return (receivedBoxes || []).flatMap((b) => (b.items || []).map((i) => ({
    box: b.box_number ?? '', tracking: b.tracking_number || '',
    name: i.name || '', sku: i.sku || '', size: i.size || '', qty: i.qty ?? '',
  })));
}

// Discrepancies per box. Clean boxes are kept as ONE row each ("no difference") for the
// same reason the PDF names them: a sheet of nothing but problems can't be told apart
// from one where nobody looked.
function discrepancyRows({ boxDiffs }) {
  const out = [];
  for (const b of boxDiffs || []) {
    if (!b.received) {
      out.push({ box: b.box_number, declared: b.expected_units, counted: '', result: 'not received yet', qty: '', name: '', sku: '', size: '' });
      continue;
    }
    if (!b.diffs?.length) {
      out.push({ box: b.box_number, declared: b.expected_units, counted: b.received_units, result: 'no difference', qty: '', name: '', sku: '', size: '' });
      continue;
    }
    for (const d of b.diffs) {
      const base = { box: b.box_number, declared: b.expected_units, counted: b.received_units, name: d.name || '', sku: d.sku || '', size: d.size || '' };
      // A pair that sits in another box is not short or extra (T-1286) — its own row,
      // saying where, so a filter on "short" finds only what is really missing.
      const moved = d.moved || 0; const resized = d.resized || 0;
      if (d.qty - moved - resized > 0) out.push({ ...base, result: d.kind === 'missing' ? 'short' : 'extra', qty: d.qty - moved - resized });
      // The same shoe in a different size than listed: not short, not extra either.
      if (resized > 0) out.push({
        ...base, qty: resized,
        result: d.kind === 'missing'
          ? `size differs (came as size ${(d.other_sizes || []).join(' / ')})`
          : `size differs (listed as size ${(d.other_sizes || []).join(' / ')})`,
      });
      if (moved > 0) out.push({
        ...base, qty: moved,
        result: d.kind === 'missing'
          ? `in another box (came in box ${(d.other_boxes || []).join(', ')})`
          : `in another box (listed for box ${(d.other_boxes || []).join(', ')})`,
      });
    }
  }
  return out;
}

// Money columns ride on the END of the row so an existing sheet's columns keep their
// positions — anyone with a saved formula or a pivot pointing at column D still works.
const MONEY_COLS = [['cost', 'Shelf price per pair'], ['tip', 'Tip per pair'], ['line', 'Line total']];
const BOX_MONEY_COLS = [['cost', 'Cost per box'], ['tip', 'Tip per box'], ['line', 'Line total']];

// An EMPTY-BOX order counts boxes, not pairs, and carries one column a shoes order
// doesn't: the carton, which goes in right after the size it was made for.
function retitle(cols, boxesOrder) {
  if (!boxesOrder) return cols;
  const out = [];
  for (const [k, label] of cols) {
    out.push([k, label === 'Pairs declared' ? 'Boxes declared'
      : label === 'Pairs counted' ? 'Boxes counted'
      : label === 'Pairs' ? 'Boxes' : label]);
    if (k === 'size') out.push(['dims', 'Box size']);
  }
  return out;
}

// A store order's invoice (docs/store-orders-plan.md): one row per store × shoe × size,
// with the price each and the line total, store name on every row so it sorts and pivots.
function invoiceRows({ lines = [], stores = [] }) {
  const out = [];
  for (const st of stores) {
    const mine = lines.filter((l) => l.po_box_id == null && Number(l.po_store_id) === Number(st.id))
      .sort((a, b) => (a.sku === b.sku ? String(a.size).localeCompare(String(b.size), undefined, { numeric: true }) : String(a.sku).localeCompare(String(b.sku))));
    for (const l of mine) {
      const c = declared(l.unit_cost);
      const q = Number(l.qty_expected) || 0;
      out.push({ store: st.name, name: l.name || '', sku: l.sku || '', size: l.size || '', qty: q,
        cost: money(c), line: c == null ? '' : money(c * q) });
    }
  }
  return out;
}

const SHAPES = {
  invoice: {
    cols: [['store', 'Store'], ['name', 'Item'], ['sku', 'SKU'], ['size', 'Size'], ['qty', 'Pairs'], ['cost', 'Price each'], ['line', 'Line total']],
    rows: invoiceRows,
  },
  perbox: {
    cols: [['box', 'Box'], ['tracking', 'Tracking'], ['name', 'Item'], ['sku', 'SKU'], ['size', 'Size'], ['qty', 'Pairs declared']],
    money: true,
    rows: perBoxRows,
  },
  whole: {
    cols: [['name', 'Item'], ['sku', 'SKU'], ['size', 'Size'], ['qty', 'Pairs declared']],
    money: true,
    rows: wholeRows,
  },
  received: {
    cols: [['box', 'Box'], ['tracking', 'Tracking'], ['name', 'Item'], ['sku', 'SKU'], ['size', 'Size'], ['qty', 'Pairs counted']],
    rows: receivedRows,
  },
  discrepancies: {
    cols: [['box', 'Box'], ['declared', 'Declared'], ['counted', 'Counted'], ['result', 'Result'],
      ['qty', 'Pairs'], ['name', 'Item'], ['sku', 'SKU'], ['size', 'Size']],
    rows: discrepancyRows,
  },
};

// mode → CSV text. Returns '' for a mode with nothing in it, so the caller can say so
// rather than handing someone a file with a header row and no data.
export function buildManifestCsv(mode, data) {
  const shape = SHAPES[mode];
  if (!shape) return '';
  const rows = shape.rows(data) || [];
  if (!rows.length) return '';
  // `received` and `discrepancies` are OUR count of what came out of the box, not what
  // the supplier declared — there is no per-line money on them, so they stay unpriced
  // whatever the caller asks for.
  const boxesOrder = String(data?.po?.order_kind || 'shoes') === 'boxes';
  const money = boxesOrder ? BOX_MONEY_COLS : MONEY_COLS;
  const cols = retitle(data?.prices && shape.money ? [...shape.cols, ...money] : shape.cols, boxesOrder);
  return toCsv(cols, rows);
}
