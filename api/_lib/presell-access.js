// Who may use Pre-sell Listings, and on which rows (docs/context/presell-listings.md →
// "Supplier side", 2026-12-22).
//   staff (warehouse · ph_team · admin)  the whole page, every row — by role, as before.
//   supplier                             only with the `presell_listings` privilege (granted by
//                                        a real admin, read from the DB on every call), and only
//                                        on the SKU + size rows that are THEIRS
//                                        (presell_stock_owners — one owner per row, or none).
import { send, requireRole, isPrivileged } from './util.js';
import { presellOwners, supplierPresellAllowed } from './db.js';

/** → { user, ownerId } (ownerId = the supplier's user id, null for staff), or null after answering. */
export async function requirePresellAccess(req, res) {
  const user = requireRole(req, res, ['warehouse', 'ph_team', 'supplier']);   // admin auto-allowed
  if (!user) return null;
  if (user.role !== 'supplier' || isPrivileged(user.role)) return { user, ownerId: null };
  const uid = Number(user.uid);
  if (!Number.isInteger(uid) || uid <= 0 || !(await supplierPresellAllowed(uid))) {
    send(res, 403, { ok: false, error: 'Pre-sell Listings isn’t switched on for your account. Ask an admin to enable “Pre-sell Listings”.' });
    return null;
  }
  return { user, ownerId: uid };
}


/** Does this supplier own EVERY one of these stock rows? Staff (ownerId null) always do. */
export async function ownsAll(ownerId, stockIds) {
  if (!ownerId) return true;
  const ids = [...new Set((stockIds || []).map(Number))];
  if (!ids.length) return false;
  const owners = await presellOwners(ids);
  return ids.every((id) => owners.get(id) === ownerId);
}
// What ONE supplier size may hold (pairs). The team has no such cap; a bigger buy goes through them.
export const SUPPLIER_MAX_PAIRS = 200;
export const NOT_YOURS = 'That isn’t one of your pre-sell rows.';
