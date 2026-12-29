// The "?" guide on the Settings page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `settingsHelpKey(state)` turns what the screen shows into ONE key,
//   `SETTINGS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `settingsTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. One reader: admins (the route and the server both refuse the rest).
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). The guide NEVER states
// the margin itself: it says what the box is and what it feeds. The Mailboxes card keeps its
// own state (components/MailboxSettings.jsx), so it has a tour step and no key.

export const SETTINGS_HELP = {
  load_error: { tone: 'stop', title: 'The settings were not loaded.',
    why: 'The red message says why. The boxes do not hold the saved margin and address, so the boxes of both forms cannot be typed in and nothing can be saved.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is reading the settings.',
    why: 'It reads the saved margin and the saved shipping address. The boxes cannot be typed in until they arrive.',
    steps: ['Wait until the boxes open.'] },
  margin_error: { tone: 'stop', title: 'The margin was not saved.',
    why: 'The red message at the top says why. When it is about the number in the box, nothing was sent and the saved margin is the same as before.',
    steps: ['Type a number from 0 to 200 in “Margin %”. An empty box is not accepted.', 'Press “Save margin”.', 'If the message is about something else, read it and press “Save margin” again.'] },
  ship_error: { tone: 'stop', title: 'The shipping address was not saved.',
    why: 'The red message inside the “Shipping address” card says why. The saved address is the same as before.',
    steps: ['Fill in Name, Street, City, State and ZIP. All five are needed.', 'Press “Save address”.'] },
  margin_saved: { tone: 'ok', title: 'The margin was saved.',
    why: 'The green line next to “Save margin” says “✓ Saved” and how many pairs that are not listed yet were re-priced with the new margin.',
    steps: ['Read the number of re-priced pairs.', 'Ask people who have the app open to reload the page. Until then, the Final price their screen works out when they type an indicator uses the margin from when they opened the app.',
      'Pairs that are already listed keep their price until somebody re-prices them.'] },
  ship_saved: { tone: 'ok', title: 'The shipping address was saved.',
    why: 'The green “✓ Saved” next to “Save address” means the new address is stored.',
    steps: ['Suppliers see the new address on their order the next time the order is read.', 'A manifest that is printed from now on carries the new address in its SHIP TO block.', 'A manifest that was printed or saved before still shows the old address.'] },
  ready: { tone: 'ok', title: 'These settings count for the whole app.',
    why: 'The page has three cards: the price margin, the address suppliers ship to, and the mailboxes the server reads. Each card is saved by its own button, and a change counts for everybody.',
    steps: ['To change the margin, type the new percent in “Margin %”, check the “Preview” line under it, and press “Save margin”.',
      'To change where suppliers ship, correct the boxes under “Shipping address” and press “Save address”.',
      'To connect a mailbox, follow the steps inside the “Mailboxes” card.', 'Leaving the page without pressing a Save button keeps the old values.'],
    tip: 'Saving the margin changes prices at once, so check the “Preview” line before you press “Save margin”.' },
};

/**
 * Which text fits the screen. Order: the read itself, then a save that was refused (margin
 * first: it is at the top), then a save that worked, then the ordinary state.
 *   s = { loaded, loadError, marginError, shipError, marginSaved, shipSaved }
 */
export function settingsHelpKey(s = {}) {
  if (s.loadError) return 'load_error';
  if (!s.loaded) return 'loading';
  if (s.marginError) return 'margin_error';
  if (s.shipError) return 'ship_error';
  if (s.marginSaved) return 'margin_saved';
  if (s.shipSaved) return 'ship_saved';
  return 'ready';
}

const P = {
  failed: { sel: '[data-testid="set-load-failed"]', hl: 'The red message', title: 'The settings could not be read.', points: ['The boxes of both forms cannot be typed in until the settings are read.', 'Press “↻ Try again”.'] },
  loading: { sel: '[data-testid="set-loading"]', hl: 'Loading…', title: 'The settings are being read.', points: ['Wait until the boxes open.'] },
  error: { sel: '[data-testid="set-error"]', hl: 'The red message', title: 'This message is about the margin.', points: ['It says why the margin was not saved.', 'It stays until the margin is saved.'] },
  margin: { sel: '[data-guide="margin"]', hl: 'Price margin', title: 'The margin turns the Global Indicator into the Final price.',
    points: ['The Final price is the indicator plus this percent, rounded to a whole dollar.',
      'The server uses it when a received pair gets its first price, and when indicators are refreshed.', 'The Price Inquiry page uses it to show its “Final” price.',
      'The PH team’s screens use it to fill in the Final price when an indicator is typed on New Inventory or on a rescale request.',
      'The “Preview” line shows what an indicator of $100 becomes with the number in the box.',
      '“Save margin” stores it and at once re-prices the pairs that are not sold, not on Intelligent Inventory and not on any store, when their price is still the indicator plus the old margin.',
      'A price that somebody typed by hand is kept. In-store pairs, existing-stock pairs, empty shoe boxes, pre-sell pairs, waitlisted pairs and box-swap pairs are not re-priced.'] },
  marginSaved: { sel: '[data-testid="set-margin-saved"]', hl: '✓ Saved', title: 'The margin is stored.', points: ['The number after it is how many pairs were re-priced.', 'It goes away when you type in the box again.'] },
  ship: { sel: '[data-guide="ship-to"]', hl: 'Shipping address', title: 'This is where suppliers send their boxes.',
    points: ['Suppliers see it on their order in the supplier portal.', 'It prints as the SHIP TO block on the pages of the manifest.', 'Name, Street, City, State and ZIP are needed. Phone and Email may be left empty.', '“Save address” stores it for everybody.'] },
  shipError: { sel: '[data-testid="set-ship-error"]', hl: 'The red message', title: 'This message is about the address.', points: ['It says why the address was not saved.'] },
  shipSaved: { sel: '[data-testid="set-ship-saved"]', hl: '✓ Saved', title: 'The address is stored.', points: ['It goes away when you type in a box again.'] },
  mail: { sel: '.mbx-card', hl: 'Mailboxes', title: 'These are the mailboxes the server reads by itself.',
    points: ['The card’s own text says what the mailboxes are read for. Reading moves, deletes and marks nothing in the mailbox.',
      'A mailbox is connected with an app password, which is a second password that Google or Yahoo make for one app. The steps in the card say where to get it.',
      'The app password is checked by signing in once and is then stored encrypted. The page does not show it again.',
      'A message in this card, green or red, is about the mailboxes only.'] },
};
const ORDER = {
  load_error: ['failed', 'mail'],
  loading: ['loading'],
  margin_error: ['error', 'margin'],
  ship_error: ['shipError', 'ship'],
  margin_saved: ['marginSaved', 'margin', 'ship', 'mail'],
  ship_saved: ['shipSaved', 'ship', 'margin', 'mail'],
  ready: ['margin', 'ship', 'mail'],
};
export function settingsTour(key) { return (ORDER[key] || ORDER.ready).map((p) => P[p]); }
