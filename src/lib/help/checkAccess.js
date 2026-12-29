// The "?" guide on the Check Access page (site-wide guide, docs/context/page-guide.md). Shown
// by src/components/PageGuide.jsx:
//   `checkAccessHelpKey(state)` turns what the screen shows into ONE key,
//   `CHECK_ACCESS_HELP_ADMIN` / `CHECK_ACCESS_HELP_HOLDER` are the texts { tone, title, why, steps, tip? },
//   `checkAccessTourAdmin` / `checkAccessTourHolder` are the walkthroughs; a step whose part is
//   not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/auth-roles.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). TWO READERS, one help
// object each ("Every situation" lists every key of the object it is given): an ADMIN changes
// every account; an account holding “Manage user access” changes other people's non-admin
// accounts only, cannot make an admin, and cannot tick the three privileges an admin grants.
// A text NEVER quotes a password or a link: it names the buttons. The page's dialogs have no
// key: a dialog's own words are its guide.

const SIGNED_IN = 'If that person is signed in at that moment, that sign-in keeps working until it ends, at most 8 hours later.';

function texts(admin) {
  const who = admin ? '' : ' You can change other people’s accounts, but not an admin’s account and not your own: those rows say so in grey.';
  const grant = admin
    ? 'Only an admin can tick “Manage user access”, “Connect integrations” and “Pre-sell Listings”, so those three are yours to give and to take away.'
    : '“Manage user access”, “Connect integrations” and “Pre-sell Listings” are grey for you: only an admin gives them or takes them away.';
  const roleStep = admin
    ? 'Use the box under “Role” to choose “Warehouse”, “PH Team”, “Supplier (buyer)” or “Admin”. The new role is saved the moment you choose it, with no question first.'
    : 'Use the box under “Role” to choose “Warehouse”, “PH Team” or “Supplier (buyer)”. The new role is saved the moment you choose it, with no question first. Only an admin can make somebody an admin.';
  const out = {
    load_error: { tone: 'stop', title: 'The list was not loaded.',
      why: 'The red message says why. No account is shown, so nothing can be changed yet.',
      steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.',
        ...(admin ? [] : ['When the message says that managing accounts needs an admin or the “Manage user access” privilege, this account may not use the page. Ask an admin.'])] },
    loading: { tone: 'ok', title: 'The page is loading the accounts.',
      why: 'It reads every account, with its role, its privileges and its status.',
      steps: ['Wait until the list appears.'] },
    error: { tone: 'stop', title: 'The last step was refused, or needs a look.',
      why: 'The red message says what was not done, and why. When it is about a supplier’s privileges, the tick was saved without the privileges a supplier cannot hold.',
      steps: ['Read the red message.', 'Look at the row as it is now before you try again.',
        'When it says the account was not deleted because records are filed under it, press “Reject” on that row instead. That blocks the sign-in and keeps the records.',
        'When it says a Telegram account is already linked to somebody else, press “Unlink” on that other row first.',
        'The message goes away after the next step that works.'] },
    empty: { tone: 'ok', title: 'No account has been made yet.',
      why: 'The list shows the accounts people made on the sign-up page. Nobody has signed up.',
      steps: ['Ask the person to sign up on the sign-in page.', 'Their account then shows here as “pending”, and you approve it.'] },
    capped: { tone: 'warn', title: 'This list shows up to 500 accounts.',
      why: 'The page reads 500 accounts at most, the newest first. Older accounts may be missing from the list. Accounts that asked for a password reset and accounts waiting for approval are read first.',
      steps: ['The accounts that need a decision are still at the top of the list.', 'Tell the developer when an account you need is not in the list.'] },
    pending: { tone: 'stop', title: 'An account is waiting for your decision.',
      why: 'A row with the “pending” label is somebody who signed up. They cannot sign in until the account is approved.',
      steps: ['Check the name and the username. Make sure you know who it is.', 'Check the box under “Role” first. It holds the role the account was made with.',
        'Press “Approve”. The label changes to “approved” and the person can sign in.',
        'Press “Reject” when the person should not get in. The page asks first, and a rejected account cannot sign in until somebody approves it.',
        ...(admin ? [] : ['When the pending row says in grey that only an admin can change it, leave it to an admin.'])] },
    reset_requested: { tone: 'warn', title: 'Somebody asked for a new password.',
      why: 'A row with the “reset requested” label is a person who asked for a new password on the sign-in page. Nothing has changed on their account yet.',
      steps: ['Make sure the request really comes from that person. Ask them yourself.',
        'Press “Reset password” on that row, and confirm. The old password stops working and the page shows a temporary password one time.',
        'Press the temporary password to copy it, give it to the person yourself, then press “Done”. It cannot be shown again.',
        'The row then says “temp issued” until the person has signed in and chosen their own password.',
        ...(admin ? [] : ['When the row says in grey that you cannot change it, ask an admin to do the reset.'])] },
    telegram_waiting: { tone: 'warn', title: 'A Telegram account is waiting to be linked.',
      why: 'The box “Telegram accounts waiting to be linked” lists people who tapped an approval in the Telegram group. The tap was not recorded, because the system did not know whose account it was.',
      steps: ['Find the person by the name on the line.', 'Choose their account in the “Link to…” box on that line. The link is saved at once and the line goes away.',
        'Ask the person to tap again. The next tap is recorded under their name.',
        'A supplier’s account is not offered in the box: a buyer cannot be linked.'] },
    ready: { tone: 'ok', title: 'Each row is one account: its role, its privileges and whether it can sign in.',
      why: `The role is the one job the person does and decides which pages they get. A privilege is one more permission on top of that job.${who}`,
      steps: [roleStep,
        'Tick or untick a box under “Privileges”. It is saved at once, and it works or stops working at once, because the server checks the privilege every time it is used.',
        'Press “Reject” to block a sign-in, and “Approve” to allow it again.',
        'Press “Reset password” when somebody cannot get in. You get a temporary password one time, to give to the person yourself.',
        'Press “Delete” only for an account that must go for good. The page asks first, and it cannot be undone.'],
      tip: `${grant} After a new role or a new privilege, the person signs out and signs in again to see the new pages and cards.` },
  };
  return out;
}

export const CHECK_ACCESS_HELP_ADMIN = texts(true);
export const CHECK_ACCESS_HELP_HOLDER = texts(false);

/**
 * Which text fits the screen. Order: the list itself (not loaded, loading), a refused step,
 * why the list is empty, a list that may be cut, then what waits for a decision, then the
 * ordinary state.
 *   s = { loaded, error, rows, pending, resetAsked, waiting, capped }
 */
export function checkAccessHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (!s.rows) return 'empty';
  if (s.capped) return 'capped';
  if (s.pending) return 'pending';
  if (s.resetAsked) return 'reset_requested';
  if (s.waiting) return 'telegram_waiting';
  return 'ready';
}

function parts(admin) {
  const locked = admin ? [] : ['On an admin’s row and on your own row there are no buttons. A grey line says why.'];
  return {
    error: { sel: '[data-testid="ca-error"]', hl: 'The red message', title: 'This message says what was not done.', points: ['It stays until the next step that works.'] },
    failed: { sel: '[data-testid="ca-load-failed"]', hl: 'The list was not loaded', title: 'The accounts could not be read.', points: ['Press “↻ Try again” to read them once more.'] },
    loading: { sel: '[data-testid="ca-loading"]', hl: 'Loading…', title: 'The accounts are being read.', points: ['Wait until the list appears.'] },
    empty: { sel: '[data-testid="ca-empty"]', hl: 'No accounts yet', title: 'Nobody has signed up.', points: ['An account shows here after a person signs up on the sign-in page.'] },
    capped: { sel: '[data-testid="ca-capped"]', hl: 'The yellow note', title: 'The list holds 500 accounts at most.', points: ['Older accounts may be missing from it.'] },
    list: { sel: '.access-table, .access-cards', hl: 'The accounts', title: 'One row is one account.', points: ['The row shows the name, the username, the role, the privileges, the Telegram link and the status.',
      'An account that asked for a new password is at the top. An account waiting for approval comes next.', ...locked] },
    pendingRow: { sel: '[data-status="pending"] .access-actions, [data-status="pending"] .dcard-actions', hl: 'A pending account', title: 'This account waits for your decision.',
      points: ['“Approve” lets the person sign in.', '“Reject” keeps them out. The page asks first.', ...(admin ? [] : ['When a grey line is here in place of the buttons, an admin decides.'])] },
    reset: { sel: '.reset-req-pill', hl: 'The label on the row', title: 'These labels are about the password.',
      points: ['“reset requested” means the person asked for a new password and is waiting.', '“temp issued” means a temporary password was given and the person has not chosen their own yet.',
        'Press “Reset password” on a row that says “reset requested”.'] },
    role: { sel: '.role-select', hl: 'Role', title: 'The role is the one job the person does.',
      points: ['Choosing another role saves it at once.', 'The person’s sign-in keeps the old role until they sign out and sign in again, or until it ends, at most 8 hours later.',
        'Changing the role takes the “Pre-sell Listings” privilege off the account.', ...(admin ? [] : ['A grey box cannot be changed by you.'])] },
    privs: { sel: '.priv-group', hl: 'Privileges', title: 'A privilege is a permission on top of the job.',
      points: ['A tick is saved at once.', 'A privilege you take away stops working at once, and one you give works at once.',
        'The person signs out and signs in again to see the card of a new privilege on their home page.',
        'An admin’s row has no boxes, because an admin holds every privilege. A supplier’s row offers only the buyer’s privileges.',
        admin ? 'Give “Manage user access” and “Connect integrations” with care: they open Check Access and the SHEIN and eBay connections to that person.'
          : 'A grey box is one that only an admin gives or takes away.'] },
    telegram: { sel: '.tg-link', hl: 'Telegram', title: 'This ties a Telegram account to the person.',
      points: ['“Link Telegram” asks for the person’s Telegram number. After that, a tap of theirs on an approval card is recorded under their name.',
        '“Unlink” takes the link away at once.', 'On a supplier’s row that raises buying requests, the buttons here choose the Telegram group that gets their cards.'] },
    status: { sel: '.status-pill', hl: 'Status', title: 'The status says whether the account can sign in.',
      points: ['“pending” waits for a decision and cannot sign in.', '“approved” can sign in.', '“rejected” cannot sign in.'] },
    actions: { sel: '.access-actions, .dcard-actions', hl: 'The buttons of a row', title: 'These act on one account.',
      points: [...locked, '“Approve” is shown while the account is not approved, and “Reject” while it is not rejected.',
        `After “Reject”, the account cannot sign in. ${SIGNED_IN}`,
        '“Reset password” asks first. Then the old password stops working, and a temporary password is shown one time for you to give to the person. At their next sign-in they must choose their own password.',
        `“Delete” asks first, then “Delete account” removes the account for good. It cannot be undone. ${SIGNED_IN}`,
        'An account with purchase orders, buying requests or cost presets filed under it is not deleted: the page says so, and “Reject” is the way to block it.'] },
    waiting: { sel: '.tg-waiting', hl: 'Telegram accounts waiting to be linked', title: 'These people tapped an approval and were not recorded.',
      points: ['Each line shows the Telegram name, the number and how many times they tapped.', 'Choose the person’s account in “Link to…”. The link is saved at once.', 'Then the person taps again.'] },
  };
}
const ORDER = {
  load_error: ['error', 'failed'],
  loading: ['loading'],
  error: ['error', 'list', 'actions', 'role', 'privs', 'telegram'],
  empty: ['empty'],
  capped: ['capped', 'list', 'actions'],
  pending: ['pendingRow', 'role', 'status', 'list', 'privs'],
  reset_requested: ['reset', 'actions', 'list'],
  telegram_waiting: ['waiting', 'telegram', 'list'],
  ready: ['list', 'role', 'privs', 'telegram', 'status', 'actions', 'reset', 'waiting'],
};
const tourFor = (admin) => { const P = parts(admin); return (key) => (ORDER[key] || ORDER.ready).map((p) => P[p]); };
export const checkAccessTourAdmin = tourFor(true);
export const checkAccessTourHolder = tourFor(false);
