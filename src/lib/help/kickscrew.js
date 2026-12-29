// The "?" guide on the KicksCrew page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `kicksCrewHelpKey(state)` turns what the screen shows into ONE key,
//   `kicksCrewHelp(canWrite)` is the text for THIS reader  { key: { tone, title, why, steps, tip? } },
//   `kicksCrewTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/kickscrew.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
// TWO READERS. An admin, or an account with the “Connect integrations” privilege, can WRITE to
// the live KicksCrew account (`KICKSCREW_HELP`). Every other PH account can read, preview and
// correct a style code or size, but not send or set a count (`KICKSCREW_HELP_READ`). “Every
// situation” lists all the keys of the object it is given, so each reader gets only its own.
//
// WHAT REACHES A LIVE ACCOUNT FROM THIS PAGE:
//   KicksCrew (live)  the button “Send n to KicksCrew” in a preview, and “Set KicksCrew to n” in
//                     the “# Correct count” box. Both need the writer above AND the server's switch.
//   Shopify (live)    “Save and change Shopify” in the “✎ Code / size” box (any PH account).
//   Only reads        “↻ Re-read now”, the preview, opening “# Correct count”.
//   Only a file       the button that starts with “CSV” (a list for us, nothing to upload).

// The most sizes one preview or send takes (`KC_SEND_MAX` in api/_lib/kickscrew-submit.js; the
// test holds the two together).
export const KC_GUIDE_SEND_MAX = 500;

const build = (canWrite) => ({
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message at the top says why. Until a read works, the page knows nothing about the listings.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.', 'If it keeps failing, tell a lead what the red message says.'] },
  loading: { tone: 'ok', title: 'The page is reading the list.',
    why: 'It reads the copies our server keeps of the KicksCrew listings and of the Shopify stock, and compares them.',
    steps: ['Wait until the numbers and the lines appear.'] },
  sending: { tone: 'warn', title: 'A send to KicksCrew is running.',
    why: 'This browser tab asked the server to create listings on the live KicksCrew account, and the answer is not back yet. Until it is, the page starts no other send, no preview and no re-read.',
    steps: ['Wait for the answer. A message then says how many listings KicksCrew accepted.',
      'Do not refresh or close this tab while it runs. The answer would be lost, and you would not know what was listed.'] },
  ...(canWrite ? {
    preview: { tone: 'warn', title: 'The preview is open, and nothing has been sent yet.',
      why: 'The preview is the server’s plan for the sizes you ticked: the style code, the size, the quantity and the KicksCrew price of each listing it would create. When it left sizes out, a line that starts with “Left out” names the first of them, with the reason.',
      steps: ['Check the lines, above all the “KicksCrew price” column.',
        'Press the button that starts with “Send” and ends with “to KicksCrew” only when the plan is right. It asks you to confirm, and then creates those listings on the live KicksCrew account.',
        'Press “Close” to leave without sending.',
        'Changing a tick or the price closes the preview. Press the button that starts with “Preview” again after that.',
        'When the preview lists no listing, there is nothing to send. Read the reasons after “Left out”.'],
      tip: 'At the send the server reads Shopify and KicksCrew again and sends only what is still not listed, so the result can hold fewer listings than the preview.' },
  } : {
    preview_read: { tone: 'ok', title: 'The preview is open. Nothing has been sent, and your account cannot send.',
      why: 'The preview is the server’s plan for the sizes you ticked. The line under it says that sending needs an admin, or the “Connect integrations” privilege.',
      steps: ['Check the lines, above all the “KicksCrew price” column.', 'Ask an admin, or someone with that privilege, to preview and send the same sizes on their own screen. Your ticks are not shared with them.',
        'Press “Close” to close the preview.'] },
  }),
  preview_off: { tone: 'ok', title: 'The preview is open, and sending is switched off on this server.',
    why: 'The line under the preview says so. The preview is still what would be listed, but nobody can send from this page while the switch is off.',
    steps: ['Use the preview to check the plan.', 'Press “Close” when you are done.', 'Tell a lead if these sizes must be listed now.'] },
  send_unknown: { tone: 'stop', title: 'It is not known whether the last send reached KicksCrew.',
    why: 'The answer did not come back to this page. KicksCrew may have created the listings, or some of them.',
    steps: ['Do not send the same sizes again.', 'Check the KicksCrew seller portal for the listings.',
      'Or wait for the next read of KicksCrew, then look at the “Not on KicksCrew” tab: a size that was created is no longer there.',
      'Press “Dismiss” on the red message once you know.'] },
  send_refused: { tone: 'stop', title: 'The send was refused, and nothing was sent.',
    why: 'The server refused the request before anything went to KicksCrew. The red message starts with “Not sent.” and gives the reason.',
    steps: ['Read the reason.', 'Press “Dismiss”.', 'Your ticks are kept. When the reason is gone, press the button that starts with “Preview” on the “Not on KicksCrew” tab and send again.'] },
  preview_error: { tone: 'stop', title: 'The preview was not made.',
    why: 'The red message under the tick bar says why. A preview never sends anything, so nothing changed on KicksCrew.',
    steps: ['Read the reason. When it reads “Rate limit exceeded.”, wait a minute.', 'Press the button that starts with “Preview” again.', 'Press “Dismiss” to take the message away.'] },
  error: { tone: 'stop', title: 'A red message is at the top of the page.',
    why: 'The last read of the list, or the last press of “↻ Re-read now”, did not work. The message says why. The lines under it are the last ones that were read.',
    steps: ['When the message says that someone, or the server, is reading KicksCrew right now, wait about a minute.', 'Otherwise press “↻ Re-read now” again.', 'If the message keeps coming back, tell a lead what it says.'] },
  sent_problem: { tone: 'stop', title: 'The send ended, and not every listing was accepted.',
    why: 'The message says how many listings KicksCrew accepted and what happened to the rest: refused, uncertain, not attempted after a stop, or left out by the live check.',
    steps: ['Read every number on the message. Write them down when it says that the record of the send could not be saved in full.',
      'When the message counts uncertain sizes, do not send them again: it says how long they are held. Check them in the KicksCrew seller portal.',
      'Wait for the re-read of KicksCrew, then look at the “Not on KicksCrew” tab: a size that is still there was not created.',
      'Press “Dismiss” when you have read the message.'] },
  sent: { tone: 'ok', title: 'The send ended, and KicksCrew refused nothing.',
    why: 'The message says how many listings KicksCrew accepted, and how many the live check left out because they were already listed, sold, held or changed.',
    steps: ['Wait for the re-read of KicksCrew. The lines update when it finishes.', 'Press “Dismiss” when you have read the message.'] },
  not_set_up: { tone: 'warn', title: 'KicksCrew is not set up on this server.',
    why: 'The line next to “↻ Re-read now” says that the server has no API key for KicksCrew. It cannot read the listings, so the button is switched off.',
    steps: ['Tell an admin. It is a setting of the server, and nothing on this page can fix it.', 'Do not rely on the KicksCrew numbers shown here until the server can read KicksCrew again.'] },
  read_failed: { tone: 'warn', title: 'The last read of KicksCrew failed.',
    why: 'The line next to “↻ Re-read now” says why, and when the last good read was if there was one. The KicksCrew numbers on the page are from that earlier read.',
    steps: ['Press “↻ Re-read now”.', 'If it fails again, tell a lead what the line says.',
      'Until a read works, the KicksCrew numbers may be old. When a line shows “# Correct count”, that box reads both counts live.'] },
  reading: { tone: 'ok', title: 'The server is reading our listings from KicksCrew.',
    why: 'The button reads “Reading KicksCrew…”. The lines stay as the last read left them until this one ends.',
    steps: ['Wait about a minute. The lines update when the read ends.', 'If the button still reads “Reading KicksCrew…” after more than ten minutes, refresh the page and press “↻ Re-read now”.'] },
  not_read: { tone: 'warn', title: 'KicksCrew has not been read yet.',
    why: 'This server has no finished read of the KicksCrew account, so the page cannot tell what is listed there.',
    steps: ['Press “↻ Re-read now”. The first read takes about a minute.', 'Wait until the line next to the button says when KicksCrew was read.'] },
  pct_bad: { tone: 'stop', title: 'The price percent is not a usable number.',
    why: 'The red line under the tick bar says that the price must be a number from 50 to 300. The button that starts with “Preview” stays off until it is.',
    steps: ['Type the percent in the “Price” box. It is the share of the Shopify price that each size is listed at, rounded up to a whole dollar.'] },
  saved: { tone: 'ok', title: 'A change was saved.',
    why: 'The message above the list says what was changed: a count on KicksCrew, or a style code or a size.',
    steps: ['Read the message. When it says that some could not be changed, open that line again and check it.', 'Press “Dismiss” when you have read it.'] },
  empty_search: { tone: 'ok', title: 'Nothing matches that search.',
    why: 'This tab holds lines, but none fits the words in the search box and the status picked together.',
    steps: ['Clear the search box.', 'Press “All” in the row of statuses, when that row is shown.'] },
  empty_tab: { tone: 'ok', title: 'This tab is empty.',
    why: 'No line has a status that belongs to this tab right now.',
    steps: ['Look at the numbers on the other tabs.', 'Press “↻ Re-read now” if you expect a line here.'] },
  attention: { tone: 'warn', title: 'These lines differ between Shopify and KicksCrew.',
    why: 'The tab holds every line that can be acted on: “Oversell risk”, “Only on KicksCrew”, “Two style codes — check by hand”, “Not on KicksCrew” and “Fewer on KicksCrew”.',
    steps: ['Start with “Oversell risk” and “Only on KicksCrew”: there KicksCrew offers pairs that our copy of Shopify does not show.',
      'Open the “Oversell check” tab to work on those lines.', 'Open the “Not on KicksCrew” tab to list the sizes that are missing.',
      'Press a status in the row above the list to see only that status.'] },
  oversell: { tone: 'stop', title: 'These sizes can oversell on KicksCrew.',
    why: 'The tab holds “Oversell risk”, “Only on KicksCrew”, “Two style codes — check by hand” and “Matched by name — check”. On the first two, KicksCrew offers pairs that our copy of Shopify does not show.',
    steps: ['A “+” and a number in the KicksCrew column say how many pairs KicksCrew offers over Shopify.',
      'When a line shows “# Correct count”, press it. The box reads Shopify and KicksCrew live. Check the count on Shopify itself before you save.',
      canWrite ? 'When the box lets you save, saving sets the quantity of that one listing on the live KicksCrew account. A count of 0 takes the size off KicksCrew. The price is not changed. When the box says that writing is switched off, the count can be read there but not saved.'
        : 'Your account can read the live counts in that box, but saving needs an admin, or the “Connect integrations” privilege. Tell one of them the right count.',
      'A “Matched by name — check” line is not confirmed. Put the style code in the Shopify title, or use “✎ Code / size” when the line shows it.',
      'A “Two style codes — check by hand” line cannot be judged by the page. Compare the quantities by hand.'] },
  missing: { tone: 'ok', title: 'These sizes are in stock on Shopify and not listed on KicksCrew.',
    why: 'KicksCrew’s catalogue confirms each of these shoes in that size, so the size can be listed. A preview shows exactly what would be listed, and sends nothing.',
    steps: ['Tick the sizes to list. The box that starts with “Tick all shown” ticks every size shown that can be sent.',
      'Check the “Price” box: it is the percent of the Shopify price that each size is listed at, rounded up to a whole dollar.',
      'Press the button that starts with “Preview”.',
      canWrite ? 'Sending comes after the preview, with its own button. Only that button creates listings on the live KicksCrew account.'
        : 'Your account can preview. Sending needs an admin, or the “Connect integrations” privilege.',
      'A line whose tick box cannot be ticked cannot be sent from here. On a computer, hold the mouse over the box to read why.'] },
  missing_ticked: { tone: 'ok', title: 'Sizes are ticked, and the next step is the preview.',
    why: 'The bar shows how many sizes are ticked. Ticks are kept when you search, so the number can be higher than the ticks you see.',
    steps: ['Press the button that starts with “Preview”. It asks the server for the plan and sends nothing.',
      `One preview takes at most ${KC_GUIDE_SEND_MAX} sizes. With more ticked, the server refuses it and says so.`,
      'Untick a size to take it out.',
      canWrite ? 'The preview has the button that sends. Nothing reaches KicksCrew before you press that one and confirm.'
        : 'Your account can preview. Sending needs an admin, or the “Connect integrations” privilege.'] },
  catalogue: { tone: 'ok', title: 'KicksCrew cannot take these sizes as they are.',
    why: 'The tab holds “Size not in their catalogue”, “Not in their catalogue”, “Catalogue not checked” and “No style code”. Each of them is in stock on Shopify.',
    steps: ['A “Catalogue not checked” line only waits: KicksCrew’s catalogue has not been asked about it yet. Press “↻ Re-read now” when the line next to that button says that styles are still to be asked about.',
      'On a “No style code” line, press “✎ Code / size” when the line shows it, and enter the style code.',
      'When the style code or the size on a line is wrong, correct it the same way.',
      'A “Not in their catalogue” or “Size not in their catalogue” line cannot be listed from this page.'] },
  all: { tone: 'ok', title: 'Every line is listed, including the ones that match.',
    why: 'Each line is one shoe and one size, with one status. “Synced” means the same quantity on both sides.',
    steps: ['Press a status in the row above the list to see only that status.', 'Type a shoe, a style code, a SKU or a size in the search box.',
      'Press the button that starts with “CSV” to save the lines shown as a file on this device.'] },
});

export const KICKSCREW_HELP = build(true);
export const KICKSCREW_HELP_READ = build(false);
export const kicksCrewHelp = (canWrite) => (canWrite ? KICKSCREW_HELP : KICKSCREW_HELP_READ);

const TABS = ['attention', 'oversell', 'missing', 'catalogue', 'all'];

/**
 * Which text fits the screen. Order: no list at all; what the person is DOING (a send in
 * flight, an open preview); the outcome of a send that needs a decision; a preview or a read
 * that failed; the outcome of a send; what is wrong with the reading; a saved change; the
 * exact reason the list is empty; then the tab.
 *   s = { loaded, error, configured, sending, sendErr: '' | 'unknown' | 'refused',
 *         result: '' | 'ok' | 'problem', plan, sendEnabled, canSend, planError, reading,
 *         readFailed, read, note, tab, inTab, shown, picked, pctBad }
 */
export function kicksCrewHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.sending) return 'sending';
  if (s.plan) return s.sendEnabled === false ? 'preview_off' : s.canSend ? 'preview' : 'preview_read';
  if (s.sendErr === 'unknown') return 'send_unknown';
  if (s.sendErr) return 'send_refused';
  if (s.planError) return 'preview_error';
  if (s.error) return 'error';
  if (s.result) return s.result === 'problem' ? 'sent_problem' : 'sent';
  if (s.configured === false) return 'not_set_up';
  if (s.reading) return 'reading';
  if (s.readFailed) return 'read_failed';
  if (!s.read) return 'not_read';
  if (s.note) return 'saved';
  const tab = TABS.includes(s.tab) ? s.tab : 'attention';
  if (tab === 'missing' && s.picked) return s.pctBad ? 'pct_bad' : 'missing_ticked';
  if (!s.shown) return s.inTab ? 'empty_search' : 'empty_tab';
  return tab;
}

const P = {
  error: { sel: '[data-testid="kc-error"]', hl: 'The red message', title: 'This message says what did not work.', points: ['It is about reading the list or re-reading KicksCrew. It goes away by itself when a later read of the list works.'] },
  failed: { sel: '[data-testid="kc-load-failed"]', hl: 'Try again', title: 'The list was not loaded.', points: ['“↻ Try again” reads the list once more.'] },
  loading: { sel: '[data-testid="kc-loading"]', hl: 'Loading', title: 'The list is being read.', points: ['The lines appear here when the read is done.'] },
  sync: { sel: '.kc-sync', hl: 'Re-read now', title: 'This is how KicksCrew is read.',
    points: ['The button reads “↻ Re-read now”, or “Reading KicksCrew…” while a read is running.', 'Pressing it asks our server to read our listings from KicksCrew again. It only reads, and changes nothing on KicksCrew.',
      'The line next to it says when KicksCrew was last read and how many listings it holds, or why the last read failed.', 'After a good read it also says whether this server re-reads by itself.'] },
  tiles: { sel: '.kc-tiles', hl: 'The numbers', title: 'These numbers are for the whole account.',
    points: ['The first tile counts our listings that are live on KicksCrew.', 'The “oversell risk” tile counts the sizes where KicksCrew offers pairs that Shopify does not show, and the pairs over.',
      'The “matched by name” tile counts the sizes paired by the shoe’s name only, which still have to be checked.', 'The other tiles count the sizes not on KicksCrew, the sizes not in their catalogue, and the sizes that match.'] },
  tabs: { sel: '[data-guide="kc-tabs"]', hl: 'The tabs', title: 'Each tab is a view of the same lines.',
    points: ['“Needs attention” holds every line that differs and can be acted on.', '“Oversell check” holds the sizes where KicksCrew may offer more than Shopify has.',
      '“Not on KicksCrew” holds the sizes that can be listed. It is the tab with the tick boxes and the preview.', '“Catalogue gaps” holds the sizes KicksCrew cannot take as they are.',
      '“Everything” holds every line. The number on a tab counts its lines.'] },
  filters: { sel: '[data-guide="kc-filters"]', hl: 'Status, search and CSV', title: 'These make the list shorter, and save it.',
    points: ['When a row of statuses is shown, press one to see only that status, and “All” to see them all again.', 'Type a shoe, a style code, a SKU or a size to search.',
      'The button that starts with “CSV” saves the lines shown as a file on this device. It is a list for us, and nothing to upload.'] },
  submit: { sel: '[data-kc-submit]', hl: 'The tick bar', title: 'This bar prepares a preview.',
    points: ['The box that starts with “Tick all shown” ticks every size shown that can be sent.', 'The number next to it counts every ticked size, also the ones a search hides.',
      'The “Price” box is the percent of the Shopify price that each size is listed at, rounded up to a whole dollar.', 'The button that starts with “Preview” asks the server what would be listed. It sends nothing.'] },
  pctBad: { sel: '[data-kc-pct-bad]', hl: 'The red line', title: 'The price percent is not usable.', points: ['The button that starts with “Preview” stays off until the “Price” box holds a number from 50 to 300.'] },
  planError: { sel: '[data-kc-plan-error]', hl: 'The red message', title: 'The preview was not made.', points: ['The message gives the reason. Nothing was sent.', '“Dismiss” takes the message away.'] },
  plan: { sel: '[data-kc-plan]', hl: 'The preview', title: 'This is what would be listed.',
    points: ['Each line is one listing: the shoe, the style code, the US size, the quantity, the Shopify price and the KicksCrew price.', 'When sizes were left out, the line that starts with “Left out” names the first of them, with the reason.',
      'When the preview is long, only its first lines are shown, and a line under the table says so.'] },
  planActions: { sel: '[data-guide="kc-plan-actions"]', hl: 'Send or close', title: 'This is where the preview ends.',
    points: ['When a button that starts with “Send” is shown, it creates the listings on the live KicksCrew account after you confirm. While a send runs it reads “Sending…”.',
      'When a line of text is shown in its place, it says why sending is not possible here.', '“Close” closes the preview and sends nothing.'] },
  sendErr: { sel: '[data-kc-send-error]', hl: 'The red message', title: 'This is about the last send.',
    points: ['When it starts with “Not sent.”, nothing went to KicksCrew.', 'When it says that it is not known whether this was sent, do not send again before you have checked.', '“Dismiss” takes the message away.'] },
  result: { sel: '[data-kc-result]', hl: 'The result of the send', title: 'This is what the last send did.',
    points: ['It says how many listings KicksCrew accepted, out of how many.', 'It also counts what was refused, uncertain, not attempted or left out, when there is any.', '“Dismiss” takes the message away.'] },
  note: { sel: '[data-kc-fix-note]', hl: 'The message', title: 'This says what was saved.', points: ['It names the count, the style code or the size that was changed.', '“Dismiss” takes the message away.'] },
  empty: { sel: '.kc-empty', hl: 'The empty list', title: 'No line is shown.', points: ['“Nothing here.” means that the tab is empty. “Nothing matches that search.” means that the search or the status hides its lines.'] },
  table: { sel: '[data-kc-table]', hl: 'The lines', title: 'One line is one shoe and one size.',
    points: ['The shoe is shown with its style code and its Shopify SKU.', 'The two number columns are the pairs on Shopify and the pairs on KicksCrew. A “+” and a number say how many KicksCrew offers over Shopify.',
      'The two price columns are our Shopify price and our KicksCrew price.', 'The status says how the two sides compare.',
      'The Shopify numbers come from the copy our server keeps, not from a live read.'] },
  actions: { sel: '[data-kc-table] .kc-fix-cell button', hl: 'A button on a line', title: 'These buttons correct one line.',
    points: ['“# Correct count” is shown on a line whose KicksCrew count can be corrected. It opens a box that reads both counts live. Saving there changes the quantity of that one listing on the live KicksCrew account.',
      'That box says so when your account, or the server, cannot save.',
      '“✎ Code / size” is shown on a line that has a Shopify product or size to correct. It opens a box for the style code and the size.',
      'In that box you choose whether the correction is kept for this page only, or is also written to the live Shopify listing.'] },
};

const TAB_STEPS = ['tabs', 'filters', 'submit', 'pctBad', 'empty', 'table', 'actions'];

export function kicksCrewTour(key) {
  const k = KICKSCREW_HELP[key] || KICKSCREW_HELP_READ[key] ? key : 'all';
  const order = k === 'load_error' ? ['error', 'failed', 'sync']
    : k === 'loading' ? ['loading', 'sync']
    : k === 'sending' ? ['planActions', 'plan']
    : k.startsWith('preview') && k !== 'preview_error' ? ['plan', 'planActions', 'submit']
    : k === 'send_unknown' || k === 'send_refused' ? ['sendErr', 'sync', 'tabs', 'submit', 'table']
    : k === 'preview_error' ? ['planError', 'submit', 'table']
    : k === 'error' ? ['error', 'sync', ...TAB_STEPS]
    : k === 'sent_problem' || k === 'sent' ? ['result', 'sync', 'tabs', 'table']
    : ['not_set_up', 'read_failed', 'reading', 'not_read'].includes(k) ? ['sync', 'tiles', ...TAB_STEPS]
    : k === 'saved' ? ['note', 'table', 'actions']
    : k === 'pct_bad' ? ['pctBad', 'submit', 'table']
    : k === 'missing_ticked' ? ['submit', 'table', 'filters', 'tabs']
    : k === 'empty_search' ? ['empty', 'filters', 'tabs']
    : k === 'empty_tab' ? ['empty', 'tabs', 'sync', 'tiles']
    : k === 'oversell' ? ['table', 'actions', 'filters', 'tabs', 'tiles', 'sync']
    : k === 'missing' ? ['submit', 'pctBad', 'table', 'filters', 'tabs', 'sync']
    : ['tiles', 'tabs', 'filters', 'table', 'actions', 'sync'];
  return order.map((p) => P[p]);
}
