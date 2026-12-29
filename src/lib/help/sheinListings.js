// The "?" guide on SHEIN → "Shoes on SHEIN" (the Listings section; site-wide guide,
// docs/context/page-guide.md). Shown by src/components/PageGuide.jsx, mounted ONCE in
// src/screens/SheinListings.jsx (its tabs report what they show through `onGuide`):
//   `sheinListingsHelpKey(state)` turns what the screen shows into ONE key,
//   `SHEIN_LISTINGS_HELP_SEND / _VIEW[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `sheinListingsTourSend / View(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/shein-listings.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
//
// THIS SECTION WORKS ON A LIVE SHEIN SELLER ACCOUNT, so every text says which button sends
// something to SHEIN and which does not:
//   · changes nothing that is listed on SHEIN: "↻ Refresh from SHEIN", every preview (a preview of NEW
//     products started by a person who can send also asks SHEIN to convert the photos - transform-pic,
//     api/_lib/shein-publish.js - and still changes no listing), "Ask SHEIN which sizes it allows",
//     "Ask SHEIN again (read-only)";
//   · our records only: "Don't list on SHEIN", a custom size spelling, everything on Setup;
//   · SENDS TO SHEIN: the send button of a checked preview (on the preview sheet, or on the job's
//     page under Advanced → Jobs), and the automatic price update while it is On.
// Two readers (api/shein/listings.js): an admin or a holder of "Connect integrations" may SEND
// (`canWrite`); the rest of the PH team may refresh, preview and fix, and never send. One help
// object per reader, so "Every situation" never shows a text about a button the reader lacks.
import { STATUSES } from '../sheinListings.js';
import { JOB_WORDS, TERMS } from '../sheinWords.js';

const L = Object.fromEntries(Object.entries(STATUSES).map(([k, v]) => [k, `“${v.label}”`]));
const REFRESH = `“↻ ${TERMS.refresh}”`;
const WHO = 'an admin, or somebody with the “Connect integrations” privilege';

function build(send) {
  // The one sentence about who presses the button that changes SHEIN.
  const SENDER = send
    ? 'A preview opens a sheet with one line per product. You may send: the button at the bottom of that sheet, whose name ends with “on SHEIN” or holds “to SHEIN”, is the step that changes the live SHEIN store.'
    : `A preview opens a sheet with one line per product. You may not send: its send button is greyed out for you. Ask ${WHO}, to open the preview under “Advanced”, “Jobs”, “Review →” and send it.`;
  // Only a preview started by a person who can send converts photos, so only that reader is told.
  const PHOTOS = send ? ['A preview changes nothing that is listed on SHEIN. A preview of new products that you start also asks SHEIN to convert the photos.'] : [];
  const STOP_RUN = send ? [] : [`When the job is a send to SHEIN, the stop button is greyed out for you: stopping a send needs ${WHO}.`];

  return {
    // ---- the section itself ----
    loading: { tone: 'ok', title: 'The page is loading the shoes.',
      why: 'It reads the list that the last refresh saved.',
      steps: ['Wait until the shoes appear.'] },
    load_error: { tone: 'stop', title: 'The shoes were not loaded.',
      why: 'The line under “Couldn’t load your shoes” says why. Nothing is shown, so nothing can be previewed or changed yet.',
      steps: ['Press “Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },

    // ---- what the person is doing ----
    picked: { tone: 'warn', title: 'You have ticked shoes, and the bar at the bottom acts on them.',
      why: 'Every button in the bar works on the ticked shoes of this page of the list. The preview buttons start a preview on the server, and a preview changes nothing that is listed on SHEIN.',
      steps: ['Press “Add missing sizes” to preview adding the in-stock sizes that SHEIN does not have yet, for the ticked shoes that are already on SHEIN.',
        'Press “Update prices & sizes” to preview the fix for the ticked shoes with a size that needs an update: a SHEIN price, a size turned off on SHEIN, or a wrong SKU.',
        'Press “Publish new products” to preview the ticked shoes that are not on SHEIN yet. It checks them first: when all are ready the preview starts, and otherwise the fix step opens. The button says “Fix & publish” when the page already knows that some need fixing.',
        ...PHOTOS,
        'When “Replace SHEIN photos” is shown, it asks one question and then previews new photos for the ticked shoes that are on SHEIN.',
        'When the button that starts with “Bulk edit” is shown, it sets the category, brand, SHEIN details, photos and titles of the ticked new shoes in one place. It changes our records only.',
        'Press “Don’t list on SHEIN” to move the ticked shoes to “Not listing”. It asks first, and it changes our records only: nothing is sent to SHEIN.',
        'The number on a button says how many of the ticked shoes it takes. A preview button with no number takes none of them.',
        'When a red line that starts with “Didn’t go through:” is shown in the bar, read it: the button you pressed was refused.',
        'When a job is running, the preview buttons are greyed out until it ends.',
        'On a phone, press “More ▾” in the bar to see every button.',
        SENDER],
      tip: 'The ticks are dropped when the list changes: another page, tile, search, filter or sort. A grey line then says how many ticks were cleared.' },

    // ---- errors ----
    refused: { tone: 'stop', title: 'The last step was refused.',
      why: 'The red line that starts with “Didn’t go through:” says what was refused, and why. It is shown next to the button you pressed.',
      steps: ['Read the red line.', 'When it names something to fix, fix it. Then press the button again.', 'The line stays until you start another step in this section.'] },
    refresh_failed: { tone: 'warn', title: 'The page could not read the list again.',
      why: 'The yellow line that starts with “Couldn’t refresh:” says why, and when the shoes on the screen were loaded. They may be out of date.',
      steps: ['Wait: the page reads the list again by itself while this section is open.', 'If the yellow line stays, check the connection of this device and reload the page.'] },
    tab_loading: { tone: 'ok', title: 'This tab is loading.',
      why: 'Each tab reads its own list when it is opened.',
      steps: ['Wait until the list appears.'] },
    tab_error: { tone: 'stop', title: 'This tab was not loaded.',
      why: 'The red line says why. Nothing of this tab is shown yet.',
      steps: ['Press “Try again” next to the red line.', 'If it fails again, check the connection of this device and press it once more.'] },
    setup_error: { tone: 'stop', title: 'A list on the “Setup” tab was not loaded.',
      why: 'The red line in the “Categories” card or the “Brands” card says why.',
      steps: ['Wait: the page reads the list again by itself within about a minute while this tab is open.', 'If the red line stays, check the connection of this device and reload the page.'] },

    // ---- things to do now ----
    never_read: { tone: 'warn', title: 'Nothing has been read yet.',
      why: 'This section fills in after the first refresh. A refresh is a job on the server that reads Shopify and SHEIN, and it changes nothing on SHEIN.',
      steps: [`Press “${TERMS.refresh}”. The job keeps going when you close this tab.`,
        `When the line “SHEIN has to be connected first.” is shown under the button, SHEIN is not connected. ${send ? 'Connect it in the “Automatic sync” section, then come back and press the button.' : 'An admin connects it in the “Automatic sync” section.'}`,
        'When a job is already running, the button is greyed out until that job ends.'] },
    not_connected: { tone: 'warn', title: 'SHEIN is not connected.',
      why: `The yellow line under the top strip says so. ${REFRESH} is greyed out while SHEIN is not connected. What was read before is still shown.`,
      steps: [send ? 'Press “Automatic sync” in the yellow line and connect SHEIN there.' : 'Tell an admin: an admin connects SHEIN in the “Automatic sync” section.',
        `Then come back and press ${REFRESH}.`] },
    interrupted: { tone: 'warn', title: 'A refresh was interrupted.',
      why: 'The yellow banner says the server restarted while a refresh was reading, and how far the refresh got.',
      steps: ['Press “Resume” in the banner. The refresh carries on from the first unfinished product.', 'When “Resume” is greyed out and the page says SHEIN is not connected, SHEIN has to be connected first.'] },
    job_running: { tone: 'warn', title: 'A job is running on the server.',
      why: `The banner names the job, how far it is, and who started it. While it runs, ${REFRESH} and the preview buttons are greyed out. The job keeps going when you close this tab.`,
      steps: ['Wait for the banner to go away. The page follows the job by itself.',
        'Press “View job →” to see what the job is doing.',
        'When the job is still waiting to start, “Stop” cancels it before it starts. When it is running, the server stops after the product it is working on.',
        'Stopping does not take back what a send has already sent to SHEIN.',
        ...STOP_RUN,
        'A shoe that a running preview or send is working on cannot be ticked until the job ends.'] },

    // ---- Shoes: why the list is empty ----
    empty_filtered: { tone: 'ok', title: 'No shoe matches the filters that are on.',
      why: 'The line in the list names the search, brand, reason or Shopify filter that left nothing.',
      steps: ['Press “Clear all filters” to take every filter off.', 'Or press one chip after “Showing only:” to take off just that filter.'] },
    empty_status: { tone: 'ok', title: 'No shoe is on the list of the tile that is picked.',
      why: 'A tile counts the shoes whose own status is that one. A shoe’s own status is the status of its worst size that is in stock.',
      steps: ['When a button that starts with “Show” is under the line, press it to see the shoes that have such a size but whose own status is worse.', 'Press “All products” to see every shoe.', 'Or press “Clear all filters”.'] },
    empty: { tone: 'ok', title: 'No shoe is on the list.',
      why: 'The list has no shoe, and no search or filter is on.',
      steps: [`Press ${REFRESH} to read Shopify and SHEIN again. It changes nothing on SHEIN.`, 'When the list stays empty after the refresh, tell an admin.'] },

    // ---- Shoes: one text per tile ----
    blocked: { tone: 'warn', title: `The ${L.blocked} tile is picked.`,
      why: 'A blocked size cannot be sent to SHEIN until something is fixed. The line under the shoe’s name says what is stopping it.',
      steps: ['Tap a shoe to open its sizes. The “What to do” column says what to fix on each blocked size, and has the button for it when there is one.',
        `Use the box that starts with “${TERMS.stopping}” to show only the shoes with one reason.`,
        'Press “Details” to open the shoe with its photos, SHEIN details, category, brand and title.',
        'The fix buttons in the list change our records only, open another page, or start a preview. None of them changes anything that is listed on SHEIN.',
        'When a shoe is fixed, tick it and use the bar at the bottom to preview it.', SENDER] },
    error: { tone: 'stop', title: `The ${L.error} tile is picked.`,
      why: 'We tried, and SHEIN refused the change, rejected it in its review, or did not answer.',
      steps: ['Tap a shoe to open its sizes and read the message on the size.',
        'Press “Rejected” above the list to see the shoes whose send from this page SHEIN rejected, each with the button for its next step.',
        'After a send that got no answer from SHEIN, do not take it as failed: the change may have gone through. Press “Details” on the shoe, or refresh, and check before you send it again.',
        'Use the box that starts with “What’s stopping it” to show only the shoes with one reason.'] },
    out_of_date: { tone: 'warn', title: `The ${L.out_of_date} tile is picked.`,
      why: 'The shoe is on SHEIN, but SHEIN differs from Shopify: the price, a wrong SKU, a size turned off, or a change to our listing.',
      steps: ['Tap a shoe to open its sizes. The “What to do” column shows what SHEIN has now and what it would become.',
        'When “Preview the update” is shown on a size, it previews the fix for that one shoe.',
        'Or tick several shoes and press “Update prices & sizes” in the bar at the bottom.',
        `A SHEIN price that goes up may go to SHEIN’s price review. The size then shows ${L.in_review}.`, SENDER] },
    not_on_shein: { tone: 'ok', title: `The ${L.not_on_shein} tile is picked.`,
      why: 'Nothing is wrong with these sizes: they are ready to list. A shoe is either on SHEIN with sizes missing, or not on SHEIN at all.',
      steps: ['For a shoe that is on SHEIN with sizes missing, tick it and press “Add missing sizes” in the bar at the bottom.',
        'For a shoe that is not on SHEIN yet, tick it and press “Publish new products” in the bar.',
        ...PHOTOS,
        'A shoe with nothing in stock on Shopify has nothing to add until a pair is back.',
        'When the yellow banner “SHEIN isn’t taking new products right now” is shown, new products cannot be published. Previews still work.', SENDER] },
    in_review: { tone: 'ok', title: `The ${L.in_review} tile is picked.`,
      why: 'The change was sent, and SHEIN is reviewing it.',
      steps: ['There is nothing to do. Wait for SHEIN.', `Press ${REFRESH} to read what SHEIN says now. It changes nothing on SHEIN.`,
        'When SHEIN rejects a change that was sent from this page, the shoe is listed on the “Rejected” tab with SHEIN’s reason once the server has read the answer.'] },
    shein_only: { tone: 'warn', title: `The ${L.shein_only} tile is picked.`,
      why: 'These are SHEIN sizes whose SKU Shopify does not have. Automatic sync keeps them at 0 on SHEIN.',
      steps: ['Tap a shoe to open its sizes.', 'When the SKU on SHEIN is a typo, the line on the size says where to change it.', 'A row that is not a Shopify product cannot be ticked.'] },
    excluded: { tone: 'ok', title: `The ${L.excluded} list is picked.`,
      why: 'These shoes are Shopify drafts, or somebody chose “Don’t list on SHEIN”. They are not in the counts of the tiles.',
      steps: ['When the line under the shoe’s name says that a person chose not to list it, press “Details” and then “List on SHEIN again” to undo it. That changes our records only.', 'Press “All products” to go back to the other shoes.'] },
    ready: { tone: 'ok', title: 'This is the list of shoes and where each one stands on SHEIN.',
      why: 'Each row is one shoe. The chip on its right is the shoe’s own status: the status of its worst size that is in stock.',
      steps: ['Press a tile to see the shoes with that status. Press “All products” to see every shoe.',
        'Tap a shoe to open its sizes.',
        'Tick shoes to add sizes, update them or publish them. The bar that appears starts a preview first.',
        `Press ${REFRESH} to read Shopify and SHEIN again. It changes nothing on SHEIN.`,
        'Open “What do the statuses mean?” under the list to read every status.'],
      tip: SENDER },

    // ---- Rejected ----
    rej_empty_filtered: { tone: 'ok', title: 'No rejected shoe matches the search or the brand.',
      why: 'The search box and the brand box narrow this list.',
      steps: ['Press “Clear all filters”.'] },
    rej_empty: { tone: 'ok', title: 'Nothing that SHEIN rejected is waiting.',
      why: 'This tab lists the shoes whose send from this page SHEIN refused, in its review or at its pre-check.',
      steps: ['There is nothing to do here.', 'A shoe that was sent with another tool and rejected by SHEIN is not listed here.'] },
    rejected: { tone: 'warn', title: 'SHEIN rejected these shoes, and each one can be fixed and sent again.',
      why: 'Each row shows what was rejected, when, and SHEIN’s own words after “SHEIN said:”.',
      steps: ['Read SHEIN’s reason, and the line under it that says what to do next.',
        'Press “Details” to fix what SHEIN names: the photos, the SHEIN details, the category or the title. When “Fix photos” is shown, it opens the photos directly.',
        'Then press the first button on the right of the row. It starts a preview of the same change, and a preview changes nothing that is listed on SHEIN.',
        send ? 'When that button says “Publish again”, it first records that the shoe may be published again, and then starts the preview.'
          : `When that button says “Publish again”, it is greyed out for you: only ${WHO}, can press it. The line under the buttons says so.`,
        'While a job is running, that button is greyed out.', SENDER] },

    // ---- Sizes ----
    sizes_none: { tone: 'ok', title: 'No size needs mapping.',
      why: 'Every size our shoes use is a SHEIN size, is mapped, or has not been checked yet.',
      steps: ['There is nothing to do here.', 'Press “All” to see every size and what it goes to SHEIN as.'] },
    sizes_empty: { tone: 'ok', title: 'No size is on this list.',
      why: 'On “Custom” it means that no custom size has been confirmed yet. On “All” it means that no sizes have been read yet.',
      steps: ['Press “Needs mapping” to see the sizes that wait for a person.', `When “All” is empty, press ${REFRESH} at the top.`] },
    sizes_needs: { tone: 'warn', title: 'These sizes cannot go to SHEIN until a person decides.',
      why: 'Each row is one of our sizes in one SHEIN category, with the reason it is blocked.',
      steps: ['When the button that starts with “Add” and ends with “as a custom size” is shown, SHEIN takes a custom size there. Press it and follow the dialog to confirm the spelling.',
        'Saving a custom size changes our records only. It goes to SHEIN only when a person who can send checks a preview of “Add missing sizes” and sends it.',
        'When the row says that SHEIN will not take a custom size there, the size stays off SHEIN. Press “Show the products” to see the shoes it blocks. Never pick a different size.',
        'When the row says that it is not a US size we can read, fix the size on Shopify.'] },
    sizes: { tone: 'ok', title: 'This list shows our sizes and what each one goes to SHEIN as.',
      why: 'We only ever use the exact same size, never the nearest one.',
      steps: ['The label “SHEIN size” means that SHEIN has exactly the same size.',
        'The label “Mapped”, and a label that starts with “Custom”, mean that a person chose it. The row says who and when.',
        'Press “Clear” on a row to take that choice back. It asks first, the size goes back to needing a mapping, and nothing on SHEIN changes.',
        'Press “Needs mapping” to see only the sizes that wait for a person.'] },

    // ---- Advanced → Jobs ----
    jobs_empty: { tone: 'ok', title: 'No job has run yet.',
      why: 'A job is work the server does: a refresh, a preview, or a send to SHEIN.',
      steps: [`Press ${REFRESH} at the top to start the first one.`] },
    jobs_running: { tone: 'warn', title: 'A job is running on the server.',
      why: 'The card “Running now” names the job and how far it is. It runs on the server, so closing this tab does not stop it.',
      steps: ['Press “Open →” to see what the job is doing.',
        'When the job is still waiting to start, “Stop after this product” cancels it before it starts. When it is running, the server stops after the product it is working on.',
        'Stopping does not take back what a send has already sent to SHEIN.',
        ...STOP_RUN,
        'The table under the card lists the jobs that ran before.'] },
    jobs: { tone: 'ok', title: 'This list shows the jobs the server has run.',
      why: 'A job is a refresh, a preview, a send to SHEIN, a question to SHEIN about sizes, or a check of a Shopify change. The “By” column says who started it.',
      steps: ['Press “Open” on a row to see the job and its items.',
        `A preview with the label “${JOB_WORDS.awaiting_confirm}” has the button “Review →”. ${send ? 'Open it, check every line, and send it from there.' : `Sending it needs ${WHO}.`}`,
        `The label “${JOB_WORDS.expired}” means that nobody sent the preview within 24 hours. Start the preview again.`,
        `When “Resume” is shown on a job that is “${JOB_WORDS.interrupted}” or “${JOB_WORDS.stopped}”, it carries on from the first unfinished product. It is greyed out while another job is running and while SHEIN is not connected.`,
        ...(send ? [] : ['On a job that asks SHEIN about sizes, “Resume” is also greyed out for you.'])] },
    job_send: { tone: 'warn', title: 'This is one preview or one send, with a line per product.',
      why: 'A preview shows what would be sent, and it has sent nothing. A send shows what happened to each product on SHEIN.',
      steps: ['Read each line before anything is sent.',
        send ? 'On a preview that waits for you, the button at the bottom whose name ends with “on SHEIN” or holds “to SHEIN” sends it. That is the step that changes the live SHEIN store.'
          : `On a preview that waits, the send button at the bottom is greyed out for you. Ask ${WHO}, to send it.`,
        'A preview that nobody sent within 24 hours has expired and cannot be sent. When “Preview again” is shown, it starts a fresh preview of the same products.',
        'After a send that got no answer from SHEIN, do not take it as failed: the change may have gone through. When “Look again” is shown on the line, press it. It only reads from SHEIN.',
        'Press “← All jobs” to go back to the list.'] },
    job: { tone: 'ok', title: 'This is one job and its items.',
      why: 'The heading names the job and its status. The lines under it say when it started, who started it and what it did.',
      steps: ['Press “⬇ Every item (CSV)” to save the items as a file.', 'The table shows up to 300 items. A red line says so when the file itself does not hold every item.', 'Press “← All jobs” to go back to the list.'] },

    // ---- Advanced → Setup ----
    setup: { tone: 'ok', title: 'This tab holds what SHEIN needs before a new shoe can be published.',
      why: 'Each thing is set once and used by every product of that kind. Saving here changes our records only: nothing goes to SHEIN until a publish preview is checked and sent.',
      steps: ['The card “SHEIN and new products” says whether SHEIN takes new listings, and how many new products are left this month.',
        `The card “Box size and weight” holds one default per size group. ${send ? 'Check the numbers against a real box before you confirm them.' : `Only ${WHO}, can change them.`}`,
        'In “Categories”, press “Choose category” to pick the SHEIN category for one Shopify product type and size group.',
        'In “Brands”, press “Map to a SHEIN brand” on a vendor whose row says “not mapped — blocks publishing”.',
        'The card “SHEIN details per product type” holds the details that SHEIN asks for and Shopify does not have.',
        ...(send ? ['Press “Ask SHEIN again (read-only)” to read SHEIN’s limits again. It changes nothing on SHEIN.'] : [])],
      tip: 'Each shoe’s “Details” shows which of these it is still missing.' },
  };
}

export const SHEIN_LISTINGS_HELP_SEND = build(true);
export const SHEIN_LISTINGS_HELP_VIEW = build(false);

/**
 * Which text fits the screen. Order: the section not loaded → what the person is DOING (ticked
 * shoes: the bar) → the open tab's own list not loaded → what was refused → a list that could
 * not be read again → things to do now (never read, not connected, an interrupted refresh) →
 * the tab: the exact reason it is empty, a running job, then its ordinary state.
 *   s = { loaded, error, tab, connected, neverRead, active, interrupted, refused, status,
 *         // from the open tab (onGuide):
 *         rows, picked, narrowed, tabLoaded, tabError, filter, detail, send, running }
 */
export function sheinListingsHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  const tab = ['rejected', 'sizes', 'jobs', 'setup'].includes(s.tab) ? s.tab : 'products';
  if (tab === 'products' && s.picked) return 'picked';
  if (tab !== 'products') {
    if (s.tabError) return tab === 'setup' ? 'setup_error' : 'tab_error';
    if (!s.tabLoaded) return 'tab_loading';
  }
  if (s.refused) return 'refused';
  if (s.error) return 'refresh_failed';
  if (tab === 'products' && s.neverRead) return 'never_read';
  if (!s.connected) return 'not_connected';
  if (s.interrupted) return 'interrupted';
  if (tab === 'jobs') {
    if (s.detail) return s.send ? 'job_send' : 'job';
    if (s.running) return 'jobs_running';
    return s.rows ? 'jobs' : 'jobs_empty';
  }
  if (tab === 'setup') return 'setup';
  if (tab === 'sizes') {
    const needs = !s.filter || s.filter === 'needs';
    if (!s.rows) return needs ? 'sizes_none' : 'sizes_empty';
    return needs ? 'sizes_needs' : 'sizes';
  }
  if (tab === 'rejected') {
    if (!s.rows) return s.narrowed ? 'rej_empty_filtered' : 'rej_empty';
    return s.active ? 'job_running' : 'rejected';
  }
  if (!s.rows) return s.narrowed ? 'empty_filtered' : s.status && s.status !== 'all' ? 'empty_status' : 'empty';
  if (s.active) return 'job_running';
  return ['blocked', 'error', 'out_of_date', 'not_on_shein', 'in_review', 'shein_only', 'excluded'].includes(s.status) ? s.status : 'ready';
}

const PAGE = '.shl-page';
function parts(send) {
  const NO_SEND = `It is greyed out for you: it needs ${WHO}.`;
  return {
    loading: { sel: `${PAGE} [data-guide="loading"]`, hl: 'The list', title: 'The shoes appear here.', points: ['Wait until the grey bars are replaced by the shoes.'] },
    loadFailed: { sel: `${PAGE} [data-guide="load-failed"]`, hl: 'Couldn’t load your shoes', title: 'This says why the shoes were not loaded.', points: ['Press “Try again”.'] },
    strip: { sel: `${PAGE} [data-guide="strip"]`, hl: 'The top strip', title: 'This says whether SHEIN is connected and when the list was last refreshed.',
      points: [`${REFRESH} starts a job on the server that reads Shopify and SHEIN again.`, 'It changes nothing on SHEIN, and it keeps going when you close this tab.', 'It is greyed out while a job is running and while SHEIN is not connected.'] },
    notConnected: { sel: `${PAGE} [data-guide="not-connected"]`, hl: 'SHEIN isn’t connected', title: 'This line says that SHEIN is not connected.', points: [send ? 'Press “Automatic sync” in the line to go and connect it.' : 'An admin connects it in the “Automatic sync” section.', 'What was read before is still shown below.'] },
    refreshFailed: { sel: `${PAGE} [data-guide="refresh-failed"]`, hl: 'Couldn’t refresh', title: 'This line says why the list was not read again.', points: ['It also says when the shoes on the screen were loaded.'] },
    refused: { sel: `${PAGE} [data-act-note][data-kind="err"]`, hl: 'The red line', title: 'This line says what was refused.', points: ['Read it before you press the button again.'] },
    banner: { sel: `${PAGE} [data-guide="job-banner"]`, hl: 'The running job', title: 'This is the job that is running on the server.', points: ['It names the job, how far it is, and who started it.', '“Stop” cancels a job that is still waiting to start, and asks a running job to stop after the product it is working on. “View job →” opens it.', ...(send ? [] : [`On a send to SHEIN, “Stop” is greyed out for you: it needs ${WHO}.`])] },
    interrupted: { sel: `${PAGE} [data-guide="interrupted"]`, hl: 'The interrupted refresh', title: 'This refresh did not finish.', points: ['“Resume” carries on from the first unfinished product.'] },
    gate: { sel: `${PAGE} [data-gates="closed"]`, hl: 'SHEIN isn’t taking new products right now', title: 'This banner says that SHEIN refuses new products at the moment.', points: ['It says what is closed: new listings for the store, the monthly limit of new products, or the shelf limit.', 'Previews still work. Adding sizes and price updates are not affected.'] },
    neverRead: { sel: `${PAGE} [data-guide="never-read"]`, hl: 'Nothing read yet', title: 'The first refresh fills this section.', points: [`Press “${TERMS.refresh}”.`, 'It takes a few minutes and changes nothing on SHEIN.'] },
    tiles: { sel: `${PAGE} .shl-tiles`, hl: 'The status tiles', title: 'Each tile is a status, and pressing it filters the list.',
      points: [`${L.synced} is on SHEIN and matches Shopify. ${L.not_on_shein} is ready to list. ${L.out_of_date} is on SHEIN but differs from Shopify.`,
        `${L.in_review} was sent and SHEIN is reviewing it. ${L.blocked} needs a fix before it can be sent. ${L.error} was refused by SHEIN, or got no answer.`,
        `When they are shown, ${L.shein_only} is a SHEIN size whose SKU Shopify does not have, and ${L.unknown} has not been checked.`,
        'The big number counts the shoes whose own status is that one.', `When the link that starts with ${L.excluded} is shown under the tiles, it lists the shoes left off SHEIN.`] },
    tabs: { sel: `${PAGE} .shl-tabs`, hl: 'The tabs', title: 'These pick what the section shows.',
      points: ['“Shoes” is the list of every shoe.', '“Rejected” is the shoes whose send from this page SHEIN rejected.', '“Sizes” is what each of our sizes goes to SHEIN as.', 'The button that starts with “Advanced” opens “Jobs” and “Setup”.'] },
    search: { sel: `${PAGE} [data-guide="search"]`, hl: 'The search box', title: 'This finds a shoe.', points: ['Type a name, a style code, a SKU or a SHEIN code.', '“More filters” opens the brand box.', `On the ${L.blocked} and ${L.error} tiles, the box that starts with “${TERMS.stopping}” shows the shoes with one reason.`] },
    shop: { sel: `${PAGE} [data-shopfilter]`, hl: 'Shopify: active or not', title: 'This filters by how the shoe stands on Shopify.', points: ['“Active (in stock)” is active on Shopify with at least one pair.', '“Inactive or no stock” is a draft, an archived product, or a shoe with no pair. Previews leave those out.'] },
    chips: { sel: `${PAGE} [data-active-filters]`, hl: 'Showing only', title: 'These are the filters that are on.', points: ['Press a chip to take off that one filter.', 'Press “Clear all” to take them all off, the tile included.'] },
    listhead: { sel: `${PAGE} .shl-listhead`, hl: 'The list heading', title: 'This says which shoes are listed, and how many.', points: ['“Sort” changes the order.', 'When “Select all on this page” is shown, it ticks every shoe of this page that can be ticked.'] },
    empty: { sel: `${PAGE} [data-empty]`, hl: 'The empty list', title: 'This line says why nothing is listed.', points: ['When “Clear all filters” is shown, it takes every filter off.'] },
    product: { sel: `${PAGE} .shl-product`, hl: 'One shoe', title: 'One row is one shoe.',
      points: ['The tick box picks the shoe for the bar at the bottom.', 'The line under the name says what is stopping the shoe, or how it stands.', 'The chip is the shoe’s own status. Next to it, the count says how many of its sizes are on SHEIN.', '“Details” opens the shoe. Tapping the row opens its sizes.'] },
    sizesTable: { sel: `${PAGE} .shl-product .shl-vtable`, hl: 'The sizes of a shoe', title: 'One line is one size.',
      points: ['It shows the Shopify stock and price, the SHEIN size, the SKU, and the SHEIN stock and price.', 'The “What to do” column says what is wrong and has the button for it when there is one.', 'When “More ▾” is shown on a size, it holds “Don’t list this size on SHEIN”, which changes our records only.'] },
    bar: { sel: `${PAGE} .shl-bar`, hl: 'The bar for the ticked shoes', title: 'This bar acts on the ticked shoes.',
      points: ['It counts the ticked shoes and their sizes in stock.', 'When the text “left out” is shown, it names ticked shoes that will not be sent, and why.', '“Clear” takes the ticks off.', 'On a phone, “More ▾” opens the rest of the bar.'] },
    barErr: { sel: `${PAGE} .shl-bar [data-act-note][data-kind="err"]`, hl: 'The red line in the bar', title: 'The button you pressed was refused.', points: ['Read the line, fix what it names, and press the button again.'] },
    barAdd: { sel: `${PAGE} .shl-bar [data-dry="add"]`, hl: 'Add missing sizes', title: 'This previews adding sizes to shoes that are on SHEIN.', points: ['It starts a preview on the server. A preview changes nothing that is listed on SHEIN.', 'The number is how many ticked shoes it takes.'] },
    barUpdate: { sel: `${PAGE} .shl-bar [data-dry="update"]`, hl: 'Update prices & sizes', title: 'This previews the fix for sizes that need an update.', points: ['It covers a SHEIN price, a size turned off on SHEIN, and a wrong SKU.', 'It starts a preview. A preview changes nothing that is listed on SHEIN.'] },
    barPublish: { sel: `${PAGE} .shl-bar [data-dry="publish"]`, hl: 'Publish new products', title: 'This previews shoes that are not on SHEIN yet.', points: ['It checks the ticked new shoes first.', 'When some still need fixing, it opens the fix step and says “Fix & publish”.', 'It starts a preview. A preview changes nothing that is listed on SHEIN.'] },
    barOff: { sel: `${PAGE} .shl-bar [data-bar="off"]`, hl: 'Don’t list on SHEIN', title: 'This moves the ticked shoes to “Not listing”.', points: ['It asks first.', 'It changes our records only: nothing is sent to SHEIN.'] },
    modelFix: { sel: `${PAGE} [data-modelfix]`, hl: 'The Product Model notice', title: 'Some shoes on SHEIN show another shoe’s Product Model.', points: ['When the button that starts with “Preview the fix” is shown, it starts a preview of the correction.', 'A preview changes nothing that is listed on SHEIN.'] },
    legend: { sel: `${PAGE} [data-guide="legend"]`, hl: 'What do the statuses mean?', title: 'This opens the meaning of every status.', points: ['Press it to open the list.'] },
    // Rejected
    rejLead: { sel: `${PAGE} [data-guide="rej-lead"]`, hl: 'Rejected by SHEIN', title: 'This tab lists what SHEIN refused.', points: ['It holds the shoes sent from this page only.', 'Each one can be fixed and sent again.'] },
    rejRow: { sel: `${PAGE} .shl-rej`, hl: 'One rejected shoe', title: 'One row is one shoe that SHEIN rejected.', points: ['The red chip says what was rejected.', 'The line that starts with “SHEIN said:” is SHEIN’s own reason.', 'The chip “Live on SHEIN” means that SHEIN sells the shoe and rejected a later change. “Never accepted by SHEIN” means that the shoe is not for sale on SHEIN.'] },
    rejActs: { sel: `${PAGE} .shl-rej .shl-rej-acts`, hl: 'The buttons of the row', title: 'These are the next step for this shoe.', points: ['The first button starts a preview of the change that was rejected.', send ? 'When it says “Publish again”, it first records that the shoe may be published again.' : `When it says “Publish again”, it is greyed out for you: it needs ${WHO}.`, '“Details” opens the shoe to fix it.'] },
    tabLoading: { sel: `${PAGE} [data-guide="tab-loading"]`, hl: 'The list', title: 'The list of this tab appears here.', points: ['Wait until the grey bars are replaced.'] },
    tabFailed: { sel: `${PAGE} [data-guide="tab-failed"]`, hl: 'The red line', title: 'This says why the tab was not loaded.', points: ['Press “Try again” next to it.'] },
    setupFailed: { sel: `${PAGE} [data-guide="setup-failed"]`, hl: 'The red line', title: 'This says why the list was not loaded.', points: ['The page reads it again by itself while this tab is open.'] },
    // Sizes
    sizeFilter: { sel: `${PAGE} [data-guide="size-filter"]`, hl: 'Needs mapping, Custom, All', title: 'These pick which sizes are listed.', points: ['“Needs mapping” is the sizes that wait for a person.', '“Custom” is the custom sizes a person confirmed.', '“All” is every size our shoes use.'] },
    sizeTable: { sel: `${PAGE} .shl-sztable`, hl: 'The sizes', title: 'One line is one of our sizes in one SHEIN category.', points: ['The “SHEIN size” column says what it goes to SHEIN as, or why it is blocked.', 'A choice made here changes our records only.'] },
    probe: { sel: `${PAGE} [data-adv="sizeadv"]`, hl: 'Advanced', title: 'This holds what SHEIN said about the sizes it allows.', points: ['Press it to open it.', send ? 'The button “Ask SHEIN which sizes it allows” starts a job that asks SHEIN, for each category our shoes are in, which sizes it has and whether it takes custom sizes. It only reads.' : `The button in it is greyed out for you: asking SHEIN needs ${WHO}. The last answer stays here for everybody.`] },
    // Advanced
    adv: { sel: `${PAGE} [data-guide="shopify-updates"]`, hl: 'Shopify product updates', title: 'This says whether Shopify tells us when a product changes.', points: [send ? 'The button next to it connects them, or connects them again. It registers with Shopify and sends nothing to SHEIN.' : `The button next to it is greyed out for you: it needs ${WHO}.`] },
    autoPrice: { sel: `${PAGE} [data-guide="auto-price"]`, hl: 'Automatic price update', title: 'This switch lets the server send SHEIN prices by itself.',
      points: ['While it is “On”, once a day the server previews the SHEIN prices that are wrong and then sends them to SHEIN without a person.', 'While it is “Off”, a price changes on SHEIN only when a person sends a preview.', send ? 'Press “Turn on…” or “Turn off” to change it. Turning it on asks first.' : `Only ${WHO}, can change it.`] },
    // Jobs
    jobRunning: { sel: `${PAGE} [data-guide="job-running"]`, hl: 'Running now', title: 'This is the job that is running.', points: ['It runs on the server: closing this tab does not stop it.', '“Open →” shows what it is doing.', ...(send ? [] : [`On a send to SHEIN, “Stop after this product” is greyed out for you: it needs ${WHO}.`])] },
    jobs: { sel: `${PAGE} [data-guide="jobs"]`, hl: 'Jobs', title: 'Each line is one job.', points: ['It says what the job was, when it started, who started it, its status and its result.', '“Open” shows the job and its items.'] },
    jobDetail: { sel: `${PAGE} [data-guide="job-detail"]`, hl: 'One job', title: 'This is one job and its items.', points: ['“⬇ Every item (CSV)” saves the items as a file.', '“← All jobs” goes back to the list.'] },
    jobSend: { sel: `${PAGE} .shl-dinline`, hl: 'A preview or a send', title: 'Each line is one product of this preview or send.', points: ['A preview has sent nothing.', send ? 'On a preview that waits for you, the button at the bottom whose name ends with “on SHEIN” or holds “to SHEIN” sends it to SHEIN.' : `On a preview that waits, the send button at the bottom is greyed out for you: sending needs ${WHO}.`] },
    jobBack: { sel: `${PAGE} [data-guide="job-back"]`, hl: '← All jobs', title: 'This goes back to the list of jobs.', points: ['Press it when you are done with this job.'] },
    // Setup
    setupLede: { sel: `${PAGE} [data-guide="setup-lede"]`, hl: 'Publishing setup', title: 'This tab is set once for every product of a kind.', points: ['Saving here changes our records only.', 'Nothing goes to SHEIN until a publish preview is checked and sent.'] },
    gates: { sel: `${PAGE} [data-setup="gates"]`, hl: 'SHEIN and new products', title: 'This is what SHEIN last said about new listings.', points: ['It says whether SHEIN takes new listings and how many new products are left this month.', send ? '“Ask SHEIN again (read-only)” reads it again and changes nothing on SHEIN.' : `The button under it is greyed out for you: ${NO_SEND}`] },
    box: { sel: `${PAGE} [data-setup="box"]`, hl: 'Box size and weight', title: 'SHEIN needs the box of every size.', points: ['There is one default per size group.', send ? 'Check the numbers against a real box before you confirm them.' : `Only ${WHO}, can change them.`] },
    categories: { sel: `${PAGE} [data-setup="categories"]`, hl: 'Categories', title: 'This sets the SHEIN category per Shopify product type and size group.', points: ['“Choose category” picks one, and “Change” picks another.', '“Clear” takes it away again. It asks first, and nothing on SHEIN changes.'] },
    brands: { sel: `${PAGE} [data-setup="brands"]`, hl: 'Brands', title: 'This sets the SHEIN brand per Shopify vendor.', points: ['A vendor that says “not mapped — blocks publishing” needs “Map to a SHEIN brand”.'] },
    details: { sel: `${PAGE} [data-setup="details"]`, hl: 'SHEIN details per product type', title: 'These are the details SHEIN asks for and Shopify does not have.', points: ['A person sets them once per SHEIN product type.', 'When the card says to choose a category first, do that in “Categories” above.'] },
  };
}

const LIST = ['tiles', 'search', 'product', 'sizesTable', 'listhead'];
const TOURS = {
  loading: ['loading'],
  load_error: ['loadFailed'],
  picked: ['bar', 'barErr', 'barAdd', 'barUpdate', 'barPublish', 'barOff', 'product'],
  refused: ['refused', 'strip'],
  refresh_failed: ['refreshFailed', 'strip'],
  tab_loading: ['tabLoading', 'tabs'],
  tab_error: ['tabFailed', 'tabs'],
  setup_error: ['setupFailed', 'setupLede', 'tabs'],
  never_read: ['neverRead', 'strip', 'notConnected', 'banner'],
  not_connected: ['notConnected', 'strip', 'tabs'],
  interrupted: ['interrupted', 'strip'],
  job_running: ['banner', 'strip', 'product', 'tabs'],
  empty_filtered: ['empty', 'chips', 'search', 'shop'],
  empty_status: ['empty', 'tiles', 'chips'],
  empty: ['empty', 'strip'],
  blocked: ['product', 'sizesTable', 'search', 'tiles', 'chips', 'gate'],
  error: ['product', 'sizesTable', 'search', 'tabs', 'tiles'],
  out_of_date: ['product', 'sizesTable', 'tiles', 'chips', 'listhead'],
  not_on_shein: ['product', 'gate', 'sizesTable', 'tiles', 'shop', 'listhead'],
  in_review: ['product', 'strip', 'tabs', 'tiles'],
  shein_only: ['product', 'sizesTable', 'tiles', 'chips'],
  excluded: ['product', 'chips', 'tiles'],
  ready: ['strip', 'gate', 'modelFix', ...LIST, 'shop', 'tabs', 'legend'],
  rej_empty_filtered: ['empty', 'chips', 'rejLead'],
  rej_empty: ['empty', 'rejLead', 'tabs'],
  rejected: ['rejLead', 'rejRow', 'rejActs', 'tabs'],
  sizes_none: ['empty', 'sizeFilter', 'probe'],
  sizes_empty: ['empty', 'sizeFilter', 'strip'],
  sizes_needs: ['sizeTable', 'sizeFilter', 'probe', 'tabs'],
  sizes: ['sizeTable', 'sizeFilter', 'probe', 'tabs'],
  jobs_empty: ['empty', 'strip', 'adv', 'autoPrice'],
  jobs_running: ['jobRunning', 'jobs', 'adv', 'autoPrice'],
  jobs: ['jobs', 'adv', 'autoPrice', 'tabs'],
  job_send: ['jobSend', 'jobBack'],
  job: ['jobDetail', 'tabs'],
  setup: ['setupLede', 'gates', 'box', 'categories', 'brands', 'details', 'adv', 'autoPrice'],
};

const tourFor = (send) => {
  const P = parts(send);
  const help = send ? SHEIN_LISTINGS_HELP_SEND : SHEIN_LISTINGS_HELP_VIEW;
  return (key) => (TOURS[help[key] ? key : 'ready']).map((p) => P[p]);
};
export const sheinListingsTourSend = tourFor(true);
export const sheinListingsTourView = tourFor(false);
