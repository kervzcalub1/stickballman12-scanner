// The "?" guide on the PH home (the card grid of `PHTeamApp` in src/screens/PHTeam.jsx: the PH
// team, and a superadmin in the PH workspace). Same shape as src/lib/help/home.js. Pure.
//
// Cards differ by privilege, so every text says "the cards you see".
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). tone: 'ok' | 'warn' | 'stop'.

const FIND_A_PAGE = 'To find a page, look at the headings: each heading is one kind of work, and each card under it opens one page.';
const PAGES_MENU = 'Inside a page, the “Pages” button at the top lists the same pages, so you can go from one page to another without coming back here.';

export const PH_HOME_HELP = {
  loading: { tone: 'ok', title: 'The numbers on this page are not loaded yet.',
    why: 'The cards work already. The “Needs attention” tiles and the small numbers on the cards appear when the page has read the counts.',
    steps: ['You can press any card now.', FIND_A_PAGE,
      'If no number appears after a while, refresh the page. Until then, do not read the missing numbers as “nothing is waiting”.'] },
  attention: { tone: 'warn', title: 'Work is waiting. The amber tiles show what.',
    why: 'Each amber tile under “Needs attention” is work that waits for the PH team, with the number of things in it. A tile is shown only while its number is above 0.',
    steps: ['Press a tile to open its page. Some tiles open the page already filtered to that work.',
      'Do the work on that page. The number counts what is still waiting, so it goes down as the work is done.',
      'When a row “Backlog” is shown under the tiles, it is standing work that is not finished in one day. It is less urgent than the amber tiles.',
      FIND_A_PAGE, PAGES_MENU],
    tip: 'The numbers update by themselves while this page is open. You do not need to refresh.' },
  backlog: { tone: 'ok', title: 'No amber tile is shown. Standing work is listed under “Backlog”.',
    why: 'The amber tiles are for work that waits for the PH team, and none of them has a number above 0 now. The row “Backlog” is standing work that is not finished in one day.',
    steps: ['Press an item of the “Backlog” row to open its page.', FIND_A_PAGE, PAGES_MENU],
    tip: 'The numbers update by themselves while this page is open. You do not need to refresh.' },
  clear: { tone: 'ok', title: 'The page shows no “Needs attention” section now.',
    why: 'That section appears only when one of its counts is above 0. Every one of them is 0 now.',
    steps: [FIND_A_PAGE, 'Press a card to open its page.', PAGES_MENU,
      'A “Needs attention” section appears by itself when work arrives. You do not need to refresh.'] },
};

/** What the screen shows -> one key. state: { loaded (the counts were read), now, backlog (tiles shown) } */
export function phHomeHelpKey(s = {}) {
  if (!s.loaded) return 'loading';
  if (s.now) return 'attention';
  if (s.backlog) return 'backlog';
  return 'clear';
}

// ---- the walkthrough: the page top to bottom. A part that is not on the screen is skipped. ----
const P = [
  { sel: '.home-attn-grid', hl: 'Needs attention', title: 'Each amber tile is work that waits for the PH team.', points: ['The big number is how many things wait there.', 'Press the tile to open its page.', 'A tile disappears by itself when its number reaches 0.'] },
  { sel: '.home-backlog', hl: 'Backlog', title: 'This row is standing work.', points: ['It is work that is not finished in one day, so it is drawn smaller than the amber tiles.', 'Press an item to open its page.'] },
  { sel: '.home-desc-toggle', hl: 'Show descriptions', title: 'This switch writes a sentence under every card.', points: ['Switch it on to read what each card is for. Switch it off for the short view.', 'This browser remembers your choice.', 'With the switch off, hold the mouse over a card to read its sentence. On a phone, press the small ⓘ in the corner of the card.'] },
  { sel: '.ph-home .home-section', hl: 'A section of cards', title: 'The cards are grouped by the kind of work.', points: ['Each card opens one page.', 'You see only the cards that your account may use. Another person can see more cards, or fewer.', 'Press “← Home” at the top of a page to come back here.'] },
  { sel: '.ph-home .card-badges', hl: 'The numbers on a card', title: 'The small labels on a card count things on that page.', points: ['A label is shown only while its number is above 0.', 'The numbers update by themselves while this page is open.'] },
];
const LOADING = { sel: '.home-greeting', hl: 'Your name and role', title: 'The numbers on this page are not loaded yet.', points: ['The cards work already.', 'If no number appears after a while, refresh the page.'] };

export function phHomeTour(key) {
  return key === 'loading' ? [LOADING, ...P] : P;
}
