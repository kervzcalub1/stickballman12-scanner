// The "?" guide on the listing-photos panel of one SKU (`EditedPhotosPanel`, the "manage" view
// of Find Image Listings) - site-wide guide, docs/context/page-guide.md. Shown by
// src/components/PageGuide.jsx:
//   `phEditedPhotosHelpKey(state)` turns what the panel shows into ONE key,
//   `PH_EDITED_PHOTOS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `phEditedPhotosTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/ph-report.md ("PH Edited Photos").
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). What SAVES here: an
// upload (one slot, or the staged set) and a remove - both on our own photo store and records,
// for this SKU's EDITED set only. A warehouse photo is never changed here. The two downloads
// and the zoom only look. "Build from template" / "Auto-search Images" start the image search
// of the build view (src/lib/help/imageFinder.js), which can spend a paid catalogue call.
// One reader: the PH team (a superadmin in the PH workspace sees the same buttons).

export const SLOT_LABELS = ['Side', 'Diagonal', 'Outsole', 'Top', 'Rear', 'Extra 1', 'Extra 2'];

export const PH_EDITED_PHOTOS_HELP = {
  not_configured: { tone: 'stop', title: 'Photo storage is not set up on this server.',
    why: 'The page says that photo storage is not set up yet. No photo can be uploaded until it is.',
    steps: ['Tell an admin what the line on the page says.', 'You do not need to press anything else. Nothing was saved or changed.'] },
  loading: { tone: 'ok', title: 'The page is reading the photos of this SKU.',
    why: 'The edited photos and the warehouse photos come from our own records.',
    steps: ['Wait until the slots appear.'] },
  load_error: { tone: 'stop', title: 'The photos of this SKU were not loaded.',
    why: 'The red message says why. The page does not know which photos this SKU has, so it shows no slots.',
    steps: ['Press “↻ Try again”.', 'Do not upload anything for this SKU until its photos are shown.'] },
  staged_error: { tone: 'stop', title: 'The upload stopped before every staged photo was saved.',
    why: 'The red message says why. The staged photos are still in the box. In the row of slots under it, a slot with a tick is saved.',
    steps: ['Press the button that starts with “Upload” again. It sends every staged photo once more.', 'If it fails again, tell an admin what the red message says.'] },
  staged: { tone: 'warn', title: 'Photos are staged. They are not saved yet.',
    why: 'The first staged photo goes to “Side”, the second to “Diagonal”, and so on in the order of the slots. Nothing is saved until you press the button that starts with “Upload”.',
    steps: ['Check the name under each staged photo. It is the slot that photo will fill.', 'Drag a photo, or press “◀” and “▶”, until each photo sits on the right name.',
      'Press “×” on a photo to take it out. Press “Add more” to choose more photos.',
      'Press the button that starts with “Upload”. Each photo is saved as this SKU’s edited photo of its slot, and it replaces the edited photo that was in that slot.',
      'Press “Clear” to take every staged photo out without saving.'],
    tip: 'If you load another SKU or press “Build from template” now, the page asks first, because the staged photos would be cleared.' },
  error: { tone: 'stop', title: 'The last upload, removal or download did not work.',
    why: 'The red message says why. In the row of slots, a slot with a tick has a saved photo. A slot with no tick has none.',
    steps: ['Look at the slots to see what is saved.', 'Do the same thing again.', 'If it fails again, tell an admin what the red message says.'] },
  search_error: { tone: 'stop', title: 'The image search did not open.',
    why: 'The red message at the top says why, for example that no match was found for this SKU, or that the image lookup failed. The photos on this page were not changed.',
    steps: ['Check the SKU next to “Build from template”.', 'Press “Build from template” again if the lookup failed.', 'If no source has the shoe, upload finished photos here by hand.'] },
  replacing: { tone: 'warn', title: 'The box for new photos is open. Nothing is replaced yet.',
    why: 'This SKU already has edited photos. A photo you upload to a slot replaces the edited photo in that slot. The other slots keep theirs.',
    steps: ['Drag finished photos into the box, or tap it to choose them. They are staged first, and you can put them in order before anything is saved.',
      'Press “Cancel” in the box to close it and change nothing.',
      'When “Auto-search Images” is shown, it opens the build view, where the page looks for photos of the shoe and puts them on our template.'] },
  empty: { tone: 'ok', title: 'This SKU has no edited photo yet.',
    why: 'The seven slots are empty. Edited photos are kept next to the warehouse photos and never replace or remove them.',
    steps: ['Drag finished photos into the box, or tap it to choose them. They are staged first, and nothing is saved until you press the button that starts with “Upload”.',
      'Or press an empty slot to choose one photo for that slot. That photo is saved at once.',
      'Or press “Build from template” to let the page look for photos of the shoe and put them on our template.'],
    tip: 'A photo is uploaded as it is. This page does not cut it out or put it on a template.' },
  ready: { tone: 'ok', title: 'These are the edited photos saved for this SKU.',
    why: 'A slot with a tick has a saved edited photo. Edited photos are kept next to the warehouse photos and never replace or remove them.',
    steps: ['Press a photo to see it large.', 'Press the small picture button on a slot to replace that one photo. The new photo is saved at once.',
      'Press “×” on a slot to remove that edited photo. The page asks first, and the warehouse photos stay.',
      'Press an empty slot to choose a photo for it. It is saved at once.',
      'Press “Replace listing images” to stage several new photos at once.',
      'Press “Download all photos” to save every photo of this SKU, edited and warehouse, as one zip file.'],
    tip: '“Build from template” opens the build view. Nothing here changes until slides are uploaded from there.' },
};

/**
 * Which text fits the panel. Order: the panel itself (storage, reading, not read), what the
 * person is DOING (staged photos), errors, an open replace box, then the ordinary states.
 *   s = { configured, loading, loadFailed, staged, error, searchError, replacing, edited }
 */
export function phEditedPhotosHelpKey(s = {}) {
  if (s.configured === false) return 'not_configured';
  if (s.loading) return 'loading';
  if (s.loadFailed) return 'load_error';
  if (s.staged) return s.error ? 'staged_error' : 'staged';
  if (s.error) return 'error';
  if (s.searchError) return 'search_error';
  if (s.replacing) return 'replacing';
  return s.edited ? 'ready' : 'empty';
}

const P = {
  notConfigured: { sel: '[data-testid="pe-not-configured"]', hl: 'Photo storage', title: 'This line is about the server.', points: ['Photo storage is not set up, so nothing can be uploaded.', 'An admin has to fix it.'] },
  loading: { sel: '[data-testid="pe-loading"]', hl: 'Loading photos…', title: 'The photos of this SKU are being read.', points: ['The slots appear here when they are read.'] },
  loadFailed: { sel: '[data-testid="pe-load-failed"]', hl: 'The red message', title: 'The photos were not read.', points: ['The message says why.', '“↻ Try again” reads them once more.'] },
  error: { sel: '[data-testid="pe-error"]', hl: 'The red message', title: 'This message is about the last thing you did here.', points: ['It says why an upload, a removal or a download did not work.'] },
  searchError: { sel: '[data-testid="if-error"]', hl: 'The red message', title: 'This message is about the image search.', points: ['It says why the build view did not open.', 'The photos saved for this SKU were not changed.'] },
  head: { sel: '.if-manage-head', hl: 'The SKU and “Build from template”', title: 'This is the SKU whose photos are shown.', points: ['“Build from template” opens the build view: the page looks for photos of the shoe in the photo feeds of Nike and adidas first.', 'When neither feed has the shoe, it asks the paid catalogue of GOAT and StockX photos, unless the answer for this shoe was looked up in the last hours. A fresh search can be one or two paid requests.', 'While it says “Finding…”, wait.'] },
  count: { sel: '.pe-head', hl: 'Edited listing set', title: 'This counts the edited photos saved.', points: ['The first number is how many of the seven slots have a saved edited photo.'] },
  downloadAll: { sel: '.pe-actionbar', hl: 'Download all photos', title: 'This button saves a zip file.', points: ['The file holds every photo of this SKU: the edited ones and the warehouse ones.', 'It changes nothing.'] },
  replace: { sel: '.pe-replace', hl: 'Replace listing images', title: 'This opens the box for several new photos.', points: ['Pressing it replaces nothing yet. It only opens the box.', 'To change one photo, use the small picture button on its slot.'] },
  auto: { sel: '.pe-autosearch', hl: 'Auto-search Images', title: 'This opens the build view.', points: ['It does the same as “Build from template”.', 'When neither the Nike feed nor the adidas feed has the shoe, the search asks the paid catalogue of GOAT and StockX photos, unless the answer for this shoe was looked up in the last hours. A fresh search can be one or two paid requests.', 'Nothing saved here is replaced until slides are uploaded from the build view.'] },
  drop: { sel: '.pe-dropzone', hl: 'The box for photos', title: 'Finished photos go in here.', points: ['Drag photos in, or tap the box to choose them. Seven at most.', 'They are staged first. Nothing is saved yet.', 'When “Cancel” is shown, it closes the box and changes nothing.'] },
  stage: { sel: '.pe-stage', hl: 'The staged photos', title: 'These photos are waiting to be uploaded.', points: ['The name under a photo is the slot it will fill.', '“◀” and “▶” move a photo one place. You can also drag it.', '“×” takes one photo out. “Clear” takes all of them out.', 'The button that starts with “Upload” saves them. Each one replaces the edited photo already in its slot.', '“Add more” chooses more photos.'] },
  slots: { sel: '.pe-grid', hl: 'The seven slots', title: 'One slot is one edited photo of this SKU.', points: ['The slots are “Side”, “Diagonal”, “Outsole”, “Top”, “Rear”, “Extra 1” and “Extra 2”.', 'A tick after the name means a photo is saved there.', 'Press a filled slot to see the photo large. Press an empty slot to choose a photo, which is saved at once.', 'The small picture button replaces the photo. “×” removes it, after the page asks.', 'The two Extra slots are never used as the small picture of the shoe.'] },
  originals: { sel: '.pe-originals', hl: 'Warehouse originals', title: 'These are the photos the warehouse took.', points: ['They are here to look at. Nothing on this page changes them.', 'Press one to see it large.', 'When “Download originals” is shown, it saves them as one zip file.'] },
};

const TOURS = {
  not_configured: ['notConfigured'],
  loading: ['loading'],
  load_error: ['loadFailed'],
  staged_error: ['error', 'stage', 'slots'],
  staged: ['stage', 'slots'],
  error: ['error', 'slots', 'downloadAll'],
  search_error: ['searchError', 'head', 'slots'],
  replacing: ['drop', 'auto', 'slots', 'originals'],
  empty: ['drop', 'slots', 'head', 'auto', 'originals'],
  ready: ['slots', 'count', 'replace', 'downloadAll', 'head', 'originals'],
};

export function phEditedPhotosTour(key) {
  return (TOURS[PH_EDITED_PHOTOS_HELP[key] ? key : 'ready']).map((p) => P[p]);
}
