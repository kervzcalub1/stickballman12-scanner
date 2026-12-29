// The "?" guide on the Order Email Finder (site-wide guide, docs/context/page-guide.md). Shown
// by src/components/PageGuide.jsx:
//   `orderEmailFinderHelpKey(state)` turns what the screen shows into ONE key,
//   `ORDER_EMAIL_FINDER_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `orderEmailFinderTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/order-email-finder.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only READS
// the order mailboxes: nothing is filed, marked as read or changed. One reader: admins.

const CAP_TIP = 'The search takes the newest 10 emails of each folder inside the dates, and lists 60 at most. Set “From” and “To” to reach an older email.';

export const ORDER_EMAIL_FINDER_HELP = {
  camera: { tone: 'ok', title: 'The camera is open.',
    why: 'You pressed “📷 Scan barcode”. The camera reads the barcode on a paper receipt.',
    steps: ['Hold the barcode inside the frame.', 'When the camera reads it, the camera closes, the page shows what the barcode says, and the search starts.', 'Press “Close camera” to stop without scanning.'] },
  searching: { tone: 'ok', title: 'The page is searching the mailboxes.',
    why: 'Each search asks the connected mailboxes for emails that carry what you typed or scanned. It can take a moment.',
    steps: ['Wait until the button says “Find emails” again.', 'An answer that was already on the screen stays there until the new one arrives.'] },
  error: { tone: 'stop', title: 'The red line says what went wrong.',
    why: 'It is one of three things: too few characters, a search that failed, or a scan that was made while this guide was open.',
    steps: ['If it asks for at least 3 characters, type or scan the whole order number.', 'If it says the guide was open, scan the barcode again.',
      'For anything else, press “Find emails” again. If it says “Rate limit exceeded.”, wait a minute first.'] },
  off: { tone: 'stop', title: 'No mailbox is being read by this server.',
    why: 'The search needs our own mailbox connection, and it is switched off here. Nothing was searched.',
    steps: ['Open Settings, then Mailboxes.', 'Connect Gmail or Yahoo there and switch on “Read mail from this server”.', 'Come back and press “Find emails” again.'] },
  open: { tone: 'ok', title: 'An email is open under its line.',
    why: 'Once the email is read, its text is shown with what was searched for marked in yellow. Opening an email does not mark it as read.',
    steps: ['Read the text to check the order number, the shoes and the total.', 'Press the same email again to close it.', 'Press another email to open that one instead.',
      'A red line under the email means it could not be opened. Press the email twice to try again.'] },
  partial: { tone: 'stop', title: 'A mailbox could not be searched.',
    why: 'The red line names the mailbox and the reason. The list holds only what the other mailboxes answered, so an email may be missing from it.',
    steps: ['Do not take “No email found.” as final while the red line is shown.', 'Press “Find emails” again.', 'If the same mailbox fails again, check its connection in Settings, then Mailboxes.'] },
  none_dates: { tone: 'warn', title: 'No email was found between these dates.',
    why: 'The search looked only at emails between “From” and “To”, in EST days. The lines under the answer say what was searched for.',
    steps: ['Press “Any date” to search every date.', 'Check the number against the receipt.', 'A store can take a few minutes to send its email. Search again later.'],
    tip: 'When the number came from a barcode, the barcode may hold a different number from the order number printed in the email.' },
  none: { tone: 'warn', title: 'No email carries that number.',
    why: 'Every date was searched, in the folders ticked in Settings, then Mailboxes. The lines under the answer say what was searched for.',
    steps: ['Check the number against the receipt.', 'A store can take a few minutes to send its email. Search again later.',
      'When the number came from a barcode, the barcode may hold a different number from the order number printed in the email.'] },
  exact: { tone: 'ok', title: 'The receipt for this order was found.',
    why: 'The email tagged “Receipt for this order” is one the receipt reader read, and the order number it found is exactly what you searched for. It is listed first.',
    steps: ['Read its line: the store, the order number, the pairs and the total.', 'Press the email to read its text.', 'When other emails are listed, they carry the number too.'],
    tip: CAP_TIP },
  receipts: { tone: 'warn', title: 'Receipts were found, but none has this as its order number.',
    why: 'The emails carry what you searched for somewhere in their text. The receipt reader found a different order number in each receipt, or none.',
    steps: ['Compare “Order #” on each receipt with the number you searched for.', 'Press an email to read its text. What you searched for is marked in yellow.',
      'When a line says “The barcode in this email”, compare that value with what you scanned.'],
    tip: CAP_TIP },
  found: { tone: 'warn', title: 'Emails were found, but the receipt reader reads none of them as a receipt.',
    why: 'Each email is tagged “Not a receipt”, with the reason beside it. They carry what you searched for, but no order lines the reader could use.',
    steps: ['Press an email to read its text.', 'Search again later when the store’s receipt email may not have arrived yet.'],
    tip: CAP_TIP },
  start: { tone: 'ok', title: 'Type or scan an order number.',
    why: 'The page lists every email in our order mailboxes that carries the number, and what the receipt reader finds in each one. Nothing is filed, marked as read or changed.',
    steps: ['Type the order number and press “Find emails”.', 'With a handheld scanner, click the box and scan. The search starts by itself.', 'Press “📷 Scan barcode” to use the camera.',
      'The dates start on today, in EST. Press “Any date” to search every date.'] },
};

/**
 * Which text fits the screen. Order: what is open or running (camera, a search), then the red
 * line, then why nothing can be listed, then an open email, then a mailbox that failed, then
 * the exact reason the list is empty, then what was found.
 *   s = { camera, busy, error, hasRes, off, mailboxFailed, emails, dates, open, exact, receipts }
 */
export function orderEmailFinderHelpKey(s = {}) {
  if (s.camera) return 'camera';
  if (s.busy) return 'searching';
  if (s.error) return 'error';
  if (!s.hasRes) return 'start';
  if (s.off) return 'off';
  // A mailbox that failed wins over an open email: the list may be missing emails, and the
  // reader must not take what is shown as complete.
  if (s.mailboxFailed) return 'partial';
  if (s.open) return 'open';
  if (!s.emails) return s.dates ? 'none_dates' : 'none';
  if (s.exact) return 'exact';
  if (s.receipts) return 'receipts';
  return 'found';
}

const P = {
  camera: { sel: '.scanner', hl: 'The camera', title: 'The camera reads a barcode.', points: ['Hold the barcode of the receipt inside the frame.', 'The search starts as soon as it is read.'] },
  error: { sel: '[data-testid="oef-error"]', hl: 'The red line', title: 'This line says what went wrong.', points: ['Nothing was changed anywhere.'] },
  box: { sel: '.oef-row', hl: 'The search box', title: 'The order number goes here.', points: ['Type it, or click the box and scan with a handheld scanner.', '“Find emails” starts the search. It needs at least 3 characters.', '“📷 Scan barcode” opens the camera.'] },
  dates: { sel: '.oef-dates', hl: 'From and To', title: 'These pick the days to search, in EST.', points: ['Both start on today.', 'Changing a date searches again when a number is in the box.', 'When “Any date” is shown, it searches every date. When “Today” is shown, it goes back to today.'] },
  scanned: { sel: '.oef-scanned', hl: 'The barcode', title: 'This is exactly what the camera read.', points: ['The search used this text.'] },
  searching: { sel: '[data-testid="oef-searching"]', hl: 'This card', title: 'The mailboxes are being searched.', points: ['The answer appears here.'] },
  off: { sel: '[data-testid="oef-off"]', hl: 'This card', title: 'No mailbox is connected to this server.', points: ['It says where to connect one.'] },
  mailboxFailed: { sel: '[data-testid="oef-mailbox-failed"]', hl: 'The red line', title: 'This mailbox was not searched.', points: ['Its emails are missing from the list below.'] },
  summary: { sel: '.oef-summary', hl: 'The answer', title: 'This counts what was found.', points: ['It gives the number of emails, and how many of them the receipt reader read as a receipt.', 'When a receipt has this as its order number, it says so.'] },
  tried: { sel: '.oef-tried', hl: 'What was searched for', title: 'These lines say what the page searched for.', points: ['The whole text is searched first.', 'When that finds nothing and a Nike order number sits inside the text, that number is searched second.'] },
  list: { sel: '.oef-list', hl: 'The emails', title: 'When emails were found, each block is one email.', points: ['It shows the subject, the sender, the time in EST, and the mailbox and folder.', 'A green tag means the reader read it as a receipt, with the store, the order number, the pairs and the total.',
    '“Not a receipt” comes with the reason.', 'Press an email to open its text. Press it again to close it.'] },
  text: { sel: '.oef-text', hl: 'The open email', title: 'This is the text of the email.', points: ['What was searched for is marked in yellow.'] },
};

export function orderEmailFinderTour(key) {
  const k = ORDER_EMAIL_FINDER_HELP[key] ? key : 'start';
  const order = k === 'camera' ? ['camera', 'box']
    : k === 'open' ? ['text', 'list', 'summary', 'box', 'dates']
      : k === 'none_dates' || k === 'none' ? ['summary', 'tried', 'dates', 'box']
        : k === 'partial' ? ['mailboxFailed', 'summary', 'tried', 'list', 'box', 'dates']
          : ['error', 'box', 'dates', 'scanned', 'searching', 'off', 'summary', 'tried', 'mailboxFailed', 'list'];
  return order.map((p) => P[p]);
}
