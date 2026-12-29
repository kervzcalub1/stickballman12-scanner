// The "?" guide on the Lost Package Tracker Tool (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `lostPackagesHelpKey(state)` turns what the screen shows into ONE key,
//   `LOST_PACKAGES_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `lostPackagesTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/lost-packages.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). One reader: admins and
// the PH team have the same buttons here. The two questions of the page ("Delete the run?",
// "Ask the couriers again?") are browser dialogs and have no key.

export const LOST_PACKAGES_HELP = {
  scanning: { tone: 'warn', title: 'The workbook is being read and saved.',
    why: 'Phase 1 reads the workbook in your browser, then saves every order it found as a run. The grey line under the button says how far it is.',
    steps: ['Wait. Do not close the page and do not refresh it.', 'When it is done, the new run opens by itself.'],
    tip: 'If the page is closed before the saving ends, the run is saved with only part of its orders. The run then says so, and the workbook has to be scanned again.' },
  error: { tone: 'stop', title: 'The red line says what went wrong.',
    why: 'It is about the last thing you pressed: the scan, a Phase 2 button, a removal or a delete. That press did not do what it should.',
    steps: ['Read the red line.', 'If it says no orders were found, check that the file is the month’s “Make | Order Updates Sheet” workbook.',
      'If it says Phase 2 cannot do that from where the run is now, refresh the page and look at the run again.',
      'If it says Phase 2 is checking, press “Pause” or wait for it to finish, then try again.'] },
  file_picked: { tone: 'ok', title: 'A workbook is chosen. Check the month, then scan it.',
    why: 'The name and the size of the file are shown in the box. The “Month” box is filled from the file name: the month when the name carries one, else the name itself. Nothing is saved until you press the button.',
    steps: ['Check the “Month” box, and correct it when it is wrong.', 'Press “Run Phase 1 Scan”.', 'To use another file, click the box and choose it.'],
    tip: 'Every scan saves a new run. Scanning the same workbook twice makes two runs for that month.' },
  run_error: { tone: 'stop', title: 'The run was not read.',
    why: 'The red card says why. Nothing of the run is shown until the read works.',
    steps: ['Press “↻ Try again” on the red card.', 'If it fails again, check your connection and refresh the page.'] },
  run_stale: { tone: 'stop', title: 'The run was not read again. What is shown may be out of date.',
    why: 'The red card says why the last read failed. The run under it is the one read before, so its Phase 2 numbers and its orders may have moved since.',
    steps: ['Press “↻ Try again” on the red card.', 'Do not start, stop or remove anything from the old numbers. Wait until the red card is gone.', 'If it fails again, check your connection and refresh the page.'] },
  run_loading: { tone: 'ok', title: 'The run is being read.',
    why: 'A run can hold thousands of orders, so it can take a moment.', steps: ['Wait until the run appears.'] },
  run_incomplete: { tone: 'stop', title: 'This run does not hold all of its orders.',
    why: 'The yellow line says how many orders were saved out of how many the scan found. The scan was interrupted. “⬇ Phase 1 Excel” is grey, and Phase 2 will not start on this run.',
    steps: ['Choose the same workbook under Phase 1 and press “Run Phase 1 Scan” again. That makes a new, complete run.', 'Then open this run and press “Delete run”, so that the half-saved run does not stay in the list.'] },
  removed_view: { tone: 'ok', title: 'These orders were taken off the run by hand.',
    why: 'A removed order is left out of the list, the totals and the Excel files. It is kept here with who removed it and when, in EST.',
    steps: ['Press “↩ Put back” on a line to return it to the list and the Excel.', 'Tick several lines and press the button that starts with “↩ Put back” to return them together.',
      'Pick another view in the first box above the list to leave this one.'],
    tip: 'While Phase 2 is checking, the buttons are grey. Press “Pause” on Phase 2, or wait for it to finish.' },
  p2_running: { tone: 'warn', title: 'Phase 2 is asking the couriers.',
    why: 'The server asks FedEx and EasyPost about each Lost order, one at a time. The bar and the line under it say how many are checked. It keeps going when you close this page.',
    steps: ['Leave it running. You can close the page and come back.', 'Press “Pause” to hold it. Press “Stop” to end it where it is.',
      'Findings cannot be removed or put back while it is checking.'] },
  p2_paused: { tone: 'warn', title: 'Phase 2 is paused.',
    why: 'No courier is asked while it is paused. The answers so far are kept.',
    steps: ['Press “Resume” to go on with the orders that were not asked yet.', 'Press “Stop” to end it where it is.', 'While it is paused you can remove findings or put them back.',
      'When “Resume” is grey and a yellow line says Phase 2 is not set up, tell an admin.'] },
  p2_stopped: { tone: 'warn', title: 'Phase 2 was stopped before the end.',
    why: 'Someone pressed “Stop”. The orders that were not asked about yet stay unasked. The answers so far are kept, and the Phase 2 Excel lists the rest as not checked yet.',
    steps: ['Press “Resume” to go on with the orders that were not asked yet.', 'Press “Check them all again” to ask about every Lost order from the start. It asks first, and the answers so far are replaced.',
      'When “⬇ Phase 2 Excel” is shown, it downloads what is known so far.'] },
  p2_done: { tone: 'ok', title: 'Phase 2 is done. Go through the findings.',
    why: 'The server has gone through the Lost orders of this run. The coloured tiles count them: still lost, delivered, cancelled, refunded, and the numbers neither courier could read.',
    steps: ['Press the tile “Lost (not delivered)” to see the orders that are really missing.', 'Open a tracking number to check it on the courier’s own site.',
      'Press “✕ Remove” on an order that is not lost after all, for example one that was found or settled with the store.', 'When “⬇ Phase 2 Excel” is shown, press it to download the findings.', 'A “—” under Phase 2 means this order was not asked about.', '“Check them all again” asks about every Lost order still on the run. It does not ask about orders Phase 1 marked Delivered, Cancelled or Refunded.',
      'For the monthly re-check, press “Check them all again”. It asks first, and the answers so far are replaced.'],
    tip: 'Only a real delivery counts as delivered. A number neither courier could read is “Failed to scan”. It is never counted as lost without saying so.' },
  p2_not_setup: { tone: 'warn', title: 'Phase 2 is not set up on this server.',
    why: 'The yellow line names what is missing. Phase 1 works without it: the run and its Phase 1 Excel are complete.',
    steps: ['Use “⬇ Phase 1 Excel” for now.', 'Tell an admin what the yellow line says is missing.'] },
  run_no_lost: { tone: 'ok', title: 'This run has no Lost order to ask the couriers about.',
    why: 'Phase 1 found a delivery, a cancellation or a refund for every order of the workbook, or the Lost ones were removed by hand. The Phase 2 button stays grey.',
    steps: ['Press “⬇ Phase 1 Excel” to download the result.', 'When the list says orders were removed, press “See them / put back” to look at them.'] },
  run_ready: { tone: 'ok', title: 'Phase 1 is done. Phase 2 can ask the couriers about the Lost ones.',
    why: 'The four tiles count the orders of the workbook. “Lost” means nothing in the workbook says the order was delivered, cancelled or refunded.',
    steps: ['Press a tile to list those orders.', 'Press “⬇ Phase 1 Excel” to download the Phase 1 result.', 'Press “Run Phase 2 on these results →” to have the server ask FedEx and EasyPost about every Lost order.',
      'Phase 2 runs on the server. You can close the page and come back.'] },
  runs_error: { tone: 'stop', title: 'The saved runs were not read.',
    why: 'The red line under “Saved runs” says why. Phase 1 above still works.',
    steps: ['Press “↻ Try again” on the red line.', 'If it fails again, check your connection and refresh the page.'] },
  runs_stale: { tone: 'warn', title: 'The saved runs were not read again. The list may be out of date.',
    why: 'The red line under “Saved runs” says why the last read failed. The lines under it were read before, so a new run or the newest Phase 2 state may be missing.',
    steps: ['Press “↻ Try again” on the red line.', 'Phase 1 above still works.', 'If it fails again, check your connection and refresh the page.'] },
  runs_loading: { tone: 'ok', title: 'The saved runs are being read.',
    why: 'Every scan is kept as a run, a month at a time.', steps: ['Wait until the list appears.'] },
  no_runs: { tone: 'ok', title: 'Nothing has been scanned yet.',
    why: 'This tool finds the online orders that may be lost in transit, one month at a time. It starts from the month’s “Make | Order Updates Sheet” workbook.',
    steps: ['Drop the workbook on the box under Phase 1, or click the box and choose it. It is an .xlsx file.', 'Check the month and press “Run Phase 1 Scan”.'] },
  ready: { tone: 'ok', title: 'Scan a month’s workbook, or open a saved run.',
    why: 'Phase 1 reads a month’s workbook and labels every order Refunded, Cancelled, Delivered or Lost. Phase 2 asks the couriers about the Lost ones. Every run is kept in the list at the bottom.',
    steps: ['For a new month, drop the workbook on the box under Phase 1 and press “Run Phase 1 Scan”.', 'To go on with a month, press its line under “Saved runs”.',
      'The “Phase 2” column says where each run is: not run yet, checking, paused, stopped or done.'],
    tip: 'This list shows up to 100 runs, the newest first. Older ones may be missing.' },
};

/**
 * Which text fits the screen. Order: what the person is DOING (a scan running), then the red
 * line of the last press, then a chosen file, then the open run (not read, incomplete, the
 * view of removed orders, where Phase 2 is), then the list of runs.
 *   s = { scanning, error, file, runId, run, runError, incomplete, p2, removedView, lost,
 *         setupKnown, setup, runsLoaded, runsError, runs }
 */
export function lostPackagesHelpKey(s = {}) {
  if (s.scanning) return 'scanning';
  if (s.error) return 'error';
  if (s.file) return 'file_picked';
  if (s.runId) {
    if (!s.run) return s.runError ? 'run_error' : 'run_loading';
    if (s.runError) return 'run_stale';              // the old run is still shown under the red card
    if (s.incomplete) return 'run_incomplete';
    if (s.removedView) return 'removed_view';
    if (s.p2 === 'running') return 'p2_running';
    if (s.p2 === 'paused') return 'p2_paused';
    if (s.p2 === 'stopped') return 'p2_stopped';
    if (s.p2 === 'done') return 'p2_done';
    if (s.setupKnown && !s.setup) return 'p2_not_setup';
    if (!s.lost) return 'run_no_lost';
    return 'run_ready';
  }
  if (!s.runsLoaded) return s.runsError ? 'runs_error' : 'runs_loading';
  if (s.runsError) return 'runs_stale';              // the old list is still shown under the red line
  if (!s.runs) return 'no_runs';
  return 'ready';
}

const P = {
  error: { sel: '[data-testid="lp-error"]', hl: 'The red line', title: 'This line is about the last thing you pressed.', points: ['It says why that press did not work.'] },
  p1: { sel: '.lp-p1', hl: 'Phase 1', title: 'Phase 1 starts from the month’s workbook.', points: ['Drop the .xlsx file on the box, or click the box and choose it.', 'When a file is chosen, the “Month” box and “Run Phase 1 Scan” appear.',
    'The scan reads the file in your browser and saves the orders as a new run.', 'While it works, a grey line says how far it is.'] },
  runFailed: { sel: '[data-testid="lp-run-failed"]', hl: 'The red card', title: 'The run was not read.', points: ['It says why.', '“↻ Try again” reads the run again.', 'When a run is still shown under it, that run was read before and may be out of date.'] },
  runWait: { sel: '[data-testid="lp-run-wait"]', hl: 'This card', title: 'The run is being read.', points: ['It appears here when the read is done.'] },
  incomplete: { sel: '[data-testid="lp-incomplete"]', hl: 'The yellow line', title: 'The scan of this run was interrupted.', points: ['It says how many orders were saved out of how many were found.', 'Scan the workbook again to get a complete run.'] },
  run: { sel: '.lp-run', hl: 'The run', title: 'This is the Phase 1 result of one workbook.', points: ['The four tiles count the orders: Lost, Delivered, Cancelled and Refunded. Press one to list those orders.', '“⬇ Phase 1 Excel” downloads the result. It is grey when the run is not complete.',
    '“Delete run” asks first, then deletes the run and everything checked on it. It is grey while Phase 2 is checking.'] },
  nosetup: { sel: '[data-testid="lp-nosetup"]', hl: 'The yellow line', title: 'Phase 2 is not set up on this server.', points: ['The line names what is missing.', 'Phase 1 works without it.'] },
  p2: { sel: '.lp-p2', hl: 'Phase 2', title: 'Phase 2 asks the couriers about the Lost orders.', points: ['The heading says how many Lost orders the run has.', 'Once Phase 2 was started, a bar and a line say how many are checked, and coloured tiles count the answers.',
    'The buttons change with where it is: start, “Pause”, “Resume”, “Stop”, or “Check them all again”.', 'When “⬇ Phase 2 Excel” is shown, it downloads the findings.'] },
  orders: { sel: '[data-guide="lp-orders"]', hl: 'The orders', title: 'This is the list of the run’s orders.', points: ['The first box picks which orders are listed. The search box looks for a tracking number, an order number, a store, a shoe or a SKU.',
    'The grey line counts the orders. The list shows the first 300 of them.', 'Tick orders and press the button that starts with “✕ Remove” to take them off the run. In the view of removed orders the button puts them back.',
    'When orders are listed, a tracking number opens the courier’s own site.'] },
  savedFailed: { sel: '[data-testid="lp-runs-failed"]', hl: 'The red line', title: 'The saved runs were not read.', points: ['It says why.', '“↻ Try again” reads them again.', 'When runs are still listed under it, they were read before and may be out of date.'] },
  saved: { sel: '[data-guide="lp-saved"]', hl: 'Saved runs', title: 'Every scan is kept here.', points: ['When runs are listed, each line is one scan: its month, its file, its orders and how many Phase 1 called Lost.', 'The “Phase 2” column says where that run is.', 'Press a line to open the run.'] },
};

export function lostPackagesTour(key) {
  const k = LOST_PACKAGES_HELP[key] ? key : 'ready';
  const order = k === 'runs_error' || k === 'runs_stale' ? ['savedFailed', 'saved', 'p1', 'error']
    : ['scanning', 'file_picked', 'no_runs', 'ready', 'runs_loading'].includes(k) ? ['error', 'p1', 'savedFailed', 'saved', 'runFailed', 'runWait', 'run', 'p2', 'orders']
    : k === 'removed_view' ? ['orders', 'error', 'run', 'p2', 'saved']
      : k === 'run_incomplete' ? ['incomplete', 'run', 'p1', 'error', 'p2', 'orders', 'saved']
        : k === 'run_error' || k === 'run_stale' ? ['runFailed', 'error', 'run', 'p2', 'orders', 'savedFailed', 'saved']
          : ['error', 'runFailed', 'runWait', 'nosetup', 'p2', 'run', 'incomplete', 'orders', 'p1', 'savedFailed', 'saved'];
  return order.map((p) => P[p]);
}
