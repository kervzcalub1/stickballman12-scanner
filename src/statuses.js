// Single source of truth for item statuses on the frontend (keys mirror
// api/_lib/statuses.js). Soft, low-contrast colors so the pills/dropdowns are
// easy on the eyes. `fg` = text color, `bg` = pill background.
const ALL_STATUSES = [
  // `needs_shelf` is the stored key most held pairs still carry. Shelving was retired on
  // 2026-12-18: it READS "In Stock" like `in_stock`, is never offered in a picker, and becomes
  // `in_stock` in the database at the status migration (docs/archive/shelving/README.md).
  { key: 'needs_shelf', label: 'In Stock', fg: '#7bc99a', bg: 'rgba(123,201,154,0.14)', legacy: true },
  { key: 'in_stock',    label: 'In Stock',                   fg: '#7bc99a', bg: 'rgba(123,201,154,0.14)' },
  { key: 'pre_sold',    label: 'Pre-Sold',                   fg: '#b9a3e8', bg: 'rgba(185,163,232,0.16)' },
  { key: 'no_box',      label: 'Bought Without Box',         fg: '#e0a878', bg: 'rgba(224,168,120,0.15)' },
  { key: 'shipped',     label: 'Shipped',                    fg: '#86b3e6', bg: 'rgba(134,179,230,0.16)' },
  { key: 'sold',        label: 'Sold',                       fg: '#9aa0e0', bg: 'rgba(154,160,224,0.16)' },
  { key: 'returned',    label: 'Returned',                   fg: '#e9c46a', bg: 'rgba(233,196,106,0.14)' },
  { key: 'missing',     label: 'Probably Sold',              fg: '#e08f8f', bg: 'rgba(224,143,143,0.14)' },
  { key: 'issue',       label: 'Issue',                      fg: '#e08f8f', bg: 'rgba(224,143,143,0.14)' },
  // Empty shoe boxes only: the carton went onto a pair and is spent. Terminal, so it
  // can never be shelved or handed out again (api/_lib/statuses.js).
  { key: 'used',        label: 'Used on a pair',             fg: '#8a63e0', bg: 'rgba(155,120,230,0.16)' },
  // Received without a box and set aside until its box is ready — the VIN sticker goes
  // on then (No Box → Box swap). Not sellable, never the PH team's (no-box.md).
  { key: 'box_swap',    label: 'Box swap pending',           fg: '#d7a35c', bg: 'rgba(215,163,92,0.15)' },
];
// What a person can PICK: every status once. (Labels and colours for any stored key: STATUS_MAP.)
export const STATUSES = ALL_STATUSES.filter((x) => !x.legacy);


export const STATUS_MAP = Object.fromEntries(ALL_STATUSES.map((s) => [s.key, s]));
export const statusLabel = (key) => STATUS_MAP[key]?.label || String(key || '').replace(/_/g, ' ');
// The key a picker shows for a stored status: the two held-stock keys are one choice.
export const statusPick = (key) => (key === 'needs_shelf' ? 'in_stock' : key);
