// The "?" guide on the PH "Find Image Listings" page (ImageFinder) - site-wide guide,
// docs/context/page-guide.md. Shown by src/components/PageGuide.jsx:
//   `imageFinderHelpKey(state)` turns what the screen shows into ONE key,
//   `IMAGE_FINDER_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `imageFinderTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/ph-report.md ("Image Finder").
//
// This guide covers the page with NO SKU loaded and the BUILD view (search → slots → preview →
// upload). The view in between - one SKU's saved photos - is the panel's own guide
// (src/lib/help/phEditedPhotos.js); only one "?" is on the screen at a time.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
// WHAT COSTS A PAID CALL (said in the texts, tested in the spec):
//   · the search itself, only when neither the Nike nor the adidas feed has the shoe (KicksDB:
//     one or two requests, GOAT and StockX apart; an answer is cached for hours, so a repeat is free);
//   · “Also search GOAT/StockX” - the same KicksDB lookup, asked for on purpose;
//   · “Brand & Fill” / “Re-render preview” - one cut-out per shoe photo that is not already
//     transparent (the background remover - paid only when the server uses a hosted one), and
//     the spec slide can ask KicksDB;
//   · “Cutout” on a slide - one more cut-out.
//   “Adjust size” and “Upload to server” reuse the cut-out: no new cut-out.
// WHAT SAVES: only “Upload to server” - the slides become this SKU's EDITED photos on our own
// photo store and records, and each shoe slide's cut-out is recorded too (product_cutouts; the
// SHEIN pages use it later). Nothing on this page writes to Shopify or to a marketplace.
// One reader: the PH team (a superadmin in the PH workspace sees the same buttons).

export const BUILD_SLOTS = ['Lateral', '3/4', 'Top', 'Sole', 'Heel'];

export const IMAGE_FINDER_HELP = {
  start: { tone: 'ok', title: 'Type a SKU to see its listing photos.',
    why: 'Loading a SKU only reads our own records. It costs nothing and changes nothing.',
    steps: ['Type the style code in the box and press “Load SKU”.', 'The page then shows the edited photos saved for that SKU and the photos the warehouse took.'] },
  rendering: { tone: 'warn', title: 'The page is cutting the shoes out and building the slides.',
    why: 'Each shoe photo is sent to the background remover, one after the other, and placed on the template. The bar says how many slides are done. Nothing is saved yet.',
    steps: ['Wait until the bar is gone. A slide appears in the preview as soon as it is done.', 'Do not change a slot or load another SKU now. That would stop the run and clear the slides made so far.'] },
  saving: { tone: 'warn', title: 'The slides are being saved.',
    why: 'Each slide of the preview is saved as an edited photo of this SKU, one after the other. The bar says how many are done.',
    steps: ['Wait until the bar is gone.', 'Then read the message at the top. It says how many slides were saved.'] },
  preview_failed: { tone: 'stop', title: 'Some slides were not made.',
    why: 'The list under the preview names each slide that failed and the reason. Those slides are not in the preview, and they will not be uploaded.',
    steps: ['Read the reason next to the slide.', 'If it says the background remover is rate-limited, wait a moment.',
      'When “Cutout” next to a failed shoe can be pressed, press it to try that shoe again. The shoe is cut out once more. That costs money when the site uses a paid background remover.',
      'If a photo cannot be used, press “Upload” on its slot to put another photo there, or “Skip” to leave the slot out. The page asks first, because that clears the preview.',
      'Upload only when the slides you need are in the preview.'] },
  error: { tone: 'stop', title: 'The last step did not work.',
    why: 'The red message says why. It is about the last thing you pressed: a photo for a slot, the extra search, the preview, one slide, the upload or the download.',
    steps: ['Read the red message.', 'If it is about the upload, look at the button that starts with “Upload to server”. When it can be pressed, press it again: the slides that were saved are saved again, and the rest are tried again.',
      'If it is about a photo you chose, do what the message says, or choose another file.', 'After an upload that failed for some slides, the slides that were saved are already edited photos of this SKU.'] },
  title_stale: { tone: 'warn', title: 'The title was changed after the preview was made.',
    why: 'The slides in the preview still carry the old title. The upload is off until the preview is made again, so that you see what will be saved.',
    steps: ['Press the button that starts with “Re-render preview”. Each shoe photo that still has a background is cut out again. That costs money when the site uses a paid background remover.', 'Or put the old title back. The upload comes back on.'] },
  uploaded: { tone: 'ok', title: 'The slides are saved as this SKU’s edited photos.',
    why: 'The preview shows “✓ Uploaded”. Each slide replaces the edited photo in its slot. The cut-out of each shoe slide is also kept, and the SHEIN pages use it later. The spec slide is saved as “Extra 1” and the welcome slide as “Extra 2”.',
    steps: ['Press “Download all” to save every edited photo of this SKU as one zip file.', 'Press “← Back to photos” to see the saved set.',
      'To save the same slides at the other size, choose it under “Output size” and press the button that starts with “Upload to server” again.'],
    tip: 'The slides are saved on our own photo store and records. This page does not send them to Shopify or to a marketplace.' },
  preview: { tone: 'warn', title: 'The preview is ready to check and upload.',
    why: 'The slides shown are saved only when you press the button that starts with “Upload to server”. A change made after an upload, such as another output size, is not saved until you upload again.',
    steps: ['Press a slide to see it large.', 'Press “Adjust size” under a shoe to move it or change its size. That uses the same cut-out, so no new cut-out is made.',
      'Press “Cutout” under a shoe only when it was cut out badly. The shoe is cut out once more. That costs money when the site uses a paid background remover.',
      'Press the button that starts with “Upload to server”. Each slide is saved as this SKU’s edited photo of its slot and replaces the edited photo that was there.',
      'If you change a slot, a tick box or the SKU now, the page asks first, because the preview would be cleared.'] },
  nothing_chosen: { tone: 'warn', title: 'Nothing is chosen, so there is no slide to make.',
    why: 'Every slot is empty and both tick boxes are off. The button that starts with “Brand & Fill” is off until one slot has a photo or one box is ticked.',
    steps: ['Press a slot, then press a photo in the gallery to put it there.', 'Or press “Upload” on a slot to use a photo of your own.', 'Or tick “Spec slide” or “Welcome slide”.'] },
  build: { tone: 'ok', title: 'Choose the photo for each angle, then make the preview.',
    why: 'The page found photos of this shoe and filled the slots it could. Nothing is saved, and nothing is cut out, until you press a button.',
    steps: ['Check each of the five slots: “Lateral”, “3/4”, “Top”, “Sole” and “Heel”.',
      'To change one, press the slot, then press a photo in the gallery. Or press “Upload” on the slot to use a photo of your own.',
      'Press “Skip” on a slot to leave that angle out.', 'Check “Title on the images”. It is printed on every slide.',
      'Press the button that starts with “Brand & Fill”. The number on it is how many slides it makes. Each shoe photo that still has a background is cut out. That costs money when the site uses a paid background remover.',
      'Look at the preview, then upload it.'],
    tip: 'When “Also search GOAT/StockX” is shown, pressing it asks the paid catalogue of GOAT and StockX photos, unless the answer for this shoe was looked up in the last hours. A fresh search can be one or two paid requests. Press it only when the photos shown are not enough.' },
};

/**
 * Which text fits the screen. Order: what the page is DOING (a run, a save), then errors
 * (failed slides before the plain red message), then what blocks the upload, then the
 * ordinary states of the build view.
 *   s = { product, rendering, saving, error, preview, slides, bad, titleStale, committed, canBrand }
 */
export function imageFinderHelpKey(s = {}) {
  if (!s.product) return 'start';
  if (s.rendering) return 'rendering';
  if (s.saving) return 'saving';
  if (s.preview && s.bad) return 'preview_failed';
  if (s.error) return 'error';
  if (s.preview && s.titleStale) return 'title_stale';
  if (s.preview && s.committed) return 'uploaded';
  if (s.preview && s.slides) return 'preview';
  if (!s.canBrand) return 'nothing_chosen';
  return 'build';
}

const P = {
  lookup: { sel: '.pi-lookup', hl: 'The SKU box', title: 'This box loads a SKU.', points: ['Type a style code and press “Load SKU”.', 'It reads our own records only.', 'When a preview is not uploaded yet, the page asks before it loads another SKU.'] },
  error: { sel: '[data-testid="if-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['It is about the last thing you pressed.', 'It goes away when you try again.'] },
  notice: { sel: '[data-testid="if-notice"]', hl: 'The yellow message', title: 'This message says what was done.', points: ['After a preview it says how many slides were made.', 'After an upload it says how many slides were saved.'] },
  back: { sel: '.if-back', hl: '← Back to photos', title: 'This goes back to the saved photos of the SKU.', points: ['When a preview is not uploaded yet, the page asks first, because the preview is cleared.'] },
  product: { sel: '.pi-product', hl: 'The shoe', title: 'This is the shoe the search found.', points: ['Check the name and the style code.', 'The line under them says how many photos were found, and where.', 'A note here says when only a few photos exist for the shoe.'] },
  title: { sel: '.if-title-field', hl: 'Title on the images', title: 'This name is printed on every slide.', points: ['Change it before you make the preview.', 'If you change it after, the preview must be made again before the upload.'] },
  slots: { sel: '.if-slots', hl: 'The five angles', title: 'One slot is one angle of the shoe.', points: ['Press a slot to make it the one the gallery fills.', '“Upload” puts a photo of your own in the slot. The tag “Uploaded” marks it.', '“Skip” empties the slot, so no slide is made for that angle.', 'A slot that says “Empty” makes no slide.'] },
  gallery: { sel: '.if-strip-wrap', hl: 'The gallery', title: 'These are the photos the search found.', points: ['The line above says which slot is being filled.', 'Press a photo to put it in that slot.', 'Each row is one source, and its name is above the row.'] },
  more: { sel: '[data-guide="if-more"]', hl: 'Also search GOAT/StockX', title: 'This button asks the paid catalogue of GOAT and StockX photos.', points: ['It costs nothing when the answer for this shoe was looked up in the last hours. A fresh search can be one or two paid requests.', 'It adds the GOAT and StockX photos under the others.', 'It fills only slots that are still empty. A slot you filled is not changed.', 'Press it only when the photos shown are not enough.'] },
  extras: { sel: '.if-extras', hl: 'Spec slide and Welcome slide', title: 'These two boxes add two more slides.', points: ['“Spec slide” lists the colour and the materials. The page writes it by itself, and for some shoes it asks the paid catalogue of GOAT and StockX, unless the answer for this shoe was looked up in the last hours.', '“Welcome slide” is the same picture for every shoe.', 'After a preview, a “✓” or a “!” next to a box says whether that slide was made.'] },
  size: { sel: '.if-res', hl: 'Output size', title: 'This is the size of the saved slides.', points: ['Choose one of the two sizes before you upload.', 'The one marked “eBay” is the smaller one.'] },
  brand: { sel: '.if-actions', hl: 'Brand & Fill', title: 'This button makes the preview.', points: ['The number on it is how many slides it will make.', 'Each shoe photo that still has a background is cut out. That costs money when the site uses a paid background remover.', 'After a preview its name starts with “Re-render preview”. Pressing it cuts those shoes out again.', 'Nothing is saved by this button.'] },
  grid: { sel: '.if-preview-grid', hl: 'The preview', title: 'These are the slides as they will be saved.', points: ['Press a slide to see it large.', '“Adjust size” moves the shoe or changes its size, with the same cut-out.', '“Cutout” cuts the shoe out once more. That costs money when the site uses a paid background remover.', 'The word “adjusted” after a name means you changed that shoe’s place or size.'] },
  errs: { sel: '.if-preview-errs', hl: 'Slides that failed', title: 'These slides were not made.', points: ['Each line names the slide and the reason.', 'When “Cutout” is shown on a line, it cuts that shoe out once more. That costs money when the site uses a paid background remover.'] },
  commit: { sel: '.if-commit-actions', hl: 'Upload and Download', title: 'These save the slides and fetch them.', points: ['The button that starts with “Upload to server” saves each slide as an edited photo of this SKU. The number on it is how many slides.', 'It becomes “Uploaded ✓” when every slide is saved.', '“Download all” is on after that. It saves every edited photo of this SKU as one zip file.'] },
};

const TOURS = {
  start: ['lookup'],
  rendering: ['brand', 'grid'],
  saving: ['commit', 'grid'],
  preview_failed: ['errs', 'error', 'grid', 'slots', 'commit'],
  error: ['error', 'commit', 'slots', 'back'],
  title_stale: ['title', 'brand', 'commit'],
  uploaded: ['commit', 'notice', 'size', 'back'],
  preview: ['grid', 'commit', 'size', 'brand', 'back'],
  nothing_chosen: ['slots', 'gallery', 'extras', 'brand'],
  build: ['slots', 'gallery', 'more', 'title', 'extras', 'size', 'brand', 'product', 'back'],
};

export function imageFinderTour(key) {
  return (TOURS[IMAGE_FINDER_HELP[key] ? key : 'build']).map((p) => P[p]);
}
