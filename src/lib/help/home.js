// The "?" guide on the staff home page (src/screens/Home.jsx: warehouse, admin, superadmin).
// Same shape as the other guides, shown by the shared src/components/PageGuide.jsx. Pure.
//
// The cards, the tiles and the numbers differ by role and by privilege, so every text says
// "the cards you see" and names no card that an account may not have. The three daily buttons
// (HOME_QUICK) and the find box are drawn for everyone who reaches this page.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). tone: 'ok' | 'warn' | 'stop'.

const FIND_A_PAGE = 'To find a page, look at the headings: each heading is one kind of work, and each card under it opens one page.';

export const HOME_HELP = {
  loading: { tone: 'ok', title: 'The numbers on this page are not loaded yet.',
    why: 'The cards work already. The “Needs attention” tiles and the small numbers on the cards appear when the page has read the counts.',
    steps: ['You can press any card now.', FIND_A_PAGE,
      'If no number appears after a while, refresh the page. Until then, do not read the missing numbers as “nothing is waiting”.'] },
  attention: { tone: 'warn', title: 'Work is waiting. The amber tiles show what.',
    why: 'Each amber tile under “Needs attention” is a job that somebody is waiting for, with the number of things in it. A tile is shown only while its number is above 0, and the tiles differ from one account to another.',
    steps: ['Press a tile to open its page. Some tiles open the page already filtered to that work.',
      'Do the work on that page. The number counts what is still waiting, so it goes down as the work is done.',
      'When a row “Backlog” is shown under the tiles, it is standing work that is not finished in one day. It is less urgent than the amber tiles.',
      FIND_A_PAGE],
    tip: 'The numbers update by themselves while this page is open. You do not need to refresh.' },
  backlog: { tone: 'ok', title: 'No amber tile is shown. Standing work is listed under “Backlog”.',
    why: 'The amber tiles are for jobs that somebody is waiting for, and none of them has a number above 0 for your account now. The row “Backlog” is standing work that is not finished in one day.',
    steps: ['Press an item of the “Backlog” row to open its page.', FIND_A_PAGE],
    tip: 'The numbers update by themselves while this page is open. You do not need to refresh.' },
  clear: { tone: 'ok', title: 'The page shows no “Needs attention” section now.',
    why: 'That section appears only when one of its counts is above 0. Every count that your account is shown there is 0 now.',
    steps: [FIND_A_PAGE, 'Press a card to open its page.',
      'A “Needs attention” section appears by itself when work arrives. You do not need to refresh.'] },
};

/** What the screen shows -> one key. state: { loaded (the counts were read), now, backlog (tiles shown) } */
export function homeHelpKey(s = {}) {
  if (!s.loaded) return 'loading';
  if (s.now) return 'attention';
  if (s.backlog) return 'backlog';
  return 'clear';
}

// ---- the walkthrough: the page top to bottom. A part that is not on the screen is skipped. ----
const P = [
  { sel: '.home-find', hl: 'The find box', title: 'This box finds a shoe, not a page.', points: ['Type or scan the number of a 1ID sticker and press “Find”. The Inventory page opens with that sticker.', 'Type a SKU, a UPC, a shoe name or a shelf and press “Find”. The Inventory page opens and searches for it.'] },
  { sel: '.home-quick', hl: 'Receive, Move shoe, Scan out', title: 'These buttons open the jobs that the floor does all day.', points: ['“Receive” opens the page that receives a new shipment. “Move shoe” opens Move Shoe. “Scan out” opens Scan Out.', 'The same pages are also cards further down the page.'] },
  { sel: '.inb-today', hl: 'Expected today', title: 'This strip shows what is expected to arrive.', points: ['It is shown only when there is inbound stock to report.', 'Press it to open the page Expected This Week.'] },
  { sel: '.home-attn-grid', hl: 'Needs attention', title: 'Each amber tile is a job that somebody is waiting for.', points: ['The big number is how many things wait in that job.', 'Press the tile to open its page.', 'A tile disappears by itself when its number reaches 0.'] },
  { sel: '.home-backlog', hl: 'Backlog', title: 'This row is standing work.', points: ['It is work that is not finished in one day, so it is drawn smaller than the amber tiles.', 'Press an item to open its page.'] },
  { sel: '.home-desc-toggle', hl: 'Show descriptions', title: 'This switch writes a sentence under every card.', points: ['Switch it on to read what each card is for. Switch it off for the short view.', 'This browser remembers your choice.', 'With the switch off, hold the mouse over a card to read its sentence. On a phone, press the small ⓘ in the corner of the card.'] },
  { sel: '.home-sections .home-section', hl: 'A section of cards', title: 'The cards are grouped by the kind of work.', points: ['Each card opens one page.', 'You see only the cards that your account may use. Another person can see more cards, or fewer.', 'Press “← Home” at the top of a page to come back here.'] },
  { sel: '.home-sections .card-badges', hl: 'The numbers on a card', title: 'The small labels on a card count things on that page.', points: ['A label is shown only while its number is above 0.', 'The numbers update by themselves while this page is open.'] },
];
const LOADING = { sel: '.home-greeting', hl: 'Your name and role', title: 'The numbers on this page are not loaded yet.', points: ['The cards work already.', 'If no number appears after a while, refresh the page.'] };

export function homeTour(key) {
  return key === 'loading' ? [LOADING, ...P] : P;
}
