// The "?" guide on SOP & Help (src/screens/Sop.jsx): the list of procedures, the search, one
// open procedure, and the questions people ask. Same shape as the other guides. Pure.
//
// TWO READERS, TWO OBJECTS ("Every situation" lists every key of the object at the mount):
//   SOP_HELP        an account locked to its own role - warehouse, PH team and SUPPLIER. It has
//                   no role buttons. A supplier reads this one, so it names no staff page, no
//                   role and nothing internal: only what the page itself shows.
//   SOP_ADMIN_HELP  admin and superadmin, who have the role buttons.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). tone: 'ok' | 'warn' | 'stop'.

const LINK = 'The address of the page keeps the open procedure and the search words. Copy the address to send the same view to somebody else.';

export const SOP_HELP = {
  no_results: { tone: 'warn', title: 'Nothing matches the words in the search box.',
    why: 'The search looks for every word that you typed, in the procedures and the answers that your account can read. No procedure and no answer holds all of them.',
    steps: ['Type fewer words, or one word that names the thing, and check the spelling.', 'Press “Clear” to see the list of procedures again.'] },
  results: { tone: 'ok', title: 'These are the procedures and the answers that match your search.',
    why: 'The search looks for every word that you typed. “Procedures” are step-by-step instructions. “Answers” are short answers to questions that people ask.',
    steps: ['Press a procedure to open it.', 'Press a question under “Answers” to read its answer.', 'Press “Clear” to see the list of procedures again.', LINK] },
  article: { tone: 'ok', title: 'One procedure is open. Follow its steps in order.',
    why: 'A procedure says when to use it, then lists the steps one by one. Some procedures also have a picture or a video, rules to keep in mind, and questions that people ask about it.',
    steps: ['Read the line “When”, if the procedure has one, to check that this is the right procedure.', 'Follow the numbered steps under “Procedure” in order.',
      'Press “← All procedures” to go back to the list.', 'To look for something else, type in the search box at the top. The results take the place of this procedure.', LINK] },
  index: { tone: 'ok', title: 'This page holds the written procedures and the answers to common questions.',
    why: 'The procedures are grouped by the area of work. The section “Frequently asked” at the bottom holds short answers. You see the procedures that your account can use.',
    steps: ['Type at least two letters in the search box to search every procedure and every answer that you can read.',
      'Or press a word after “Jump to” to search for that word.', 'Or scroll to an area and press a procedure to open it.',
      'Under “Frequently asked”, press a question to read its answer.'] },
};

export const SOP_ADMIN_HELP = {
  no_results: { ...SOP_HELP.no_results,
    why: 'The search looks for every word that you typed, in the procedures and the answers of the role that is picked. No procedure and no answer of that role holds all of them.',
    steps: ['Type fewer words, or one word that names the thing, and check the spelling.', 'Press “All roles” to search the procedures of every role.', 'Press “Clear” to see the list of procedures again.'] },
  results: { ...SOP_HELP.results,
    why: 'The search looks for every word that you typed, in the procedures and the answers of the role that is picked. “Procedures” are step-by-step instructions. “Answers” are short answers to questions that people ask.' },
  article: SOP_HELP.article,
  index: { ...SOP_HELP.index,
    why: 'The procedures are grouped by the area of work. The section “Frequently asked” at the bottom holds short answers. The role buttons under the search box pick whose procedures you see.',
    steps: ['Press a role button to see only the procedures of that role. Press “All roles” to see every procedure.',
      'Type at least two letters in the search box to search the procedures and the answers of the role that is picked.',
      'Or press a word after “Jump to” to search for that word.', 'Or scroll to an area and press a procedure to open it.',
      'Under “Frequently asked”, press a question to read its answer.'] },
};

/** `roles`: this account has the role buttons (admin, superadmin). */
export const sopHelpFor = (roles) => (roles ? SOP_ADMIN_HELP : SOP_HELP);

/** What the screen shows -> one key. state: { searching (2+ letters typed), results, article } */
export function sopHelpKey(s = {}) {
  if (s.searching) return s.results ? 'results' : 'no_results';   // the search wins over an open procedure
  if (s.article) return 'article';
  return 'index';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const SEARCH = { sel: '.sop-searchrow', hl: 'The search box', title: 'Type here to search.', points: ['The search starts when you have typed two letters.', 'It looks for every word that you typed, so fewer words find more.', 'Press “Clear” to empty the box.'] };
const ROLES = { sel: '.sop-roles', hl: 'The role buttons', title: 'These buttons pick whose procedures you see.', points: ['Press a role to see only the procedures and the answers of that role.', 'Press “All roles” to see everything. The search follows the same button.'] };
const CHIPS = { sel: '.sop-chips', hl: 'Jump to', title: 'These words are ready-made searches.', points: ['Press a word to search for it.'] };
const AREA = { sel: '.sop-area', hl: 'An area of work', title: 'The procedures are grouped by the area of work.', points: ['Each box is one procedure: its name, one line about it, and how many steps it has.', 'Press a box to open the procedure.'] };
const FAQ = { sel: '.sop-faq', hl: 'Questions and answers', title: 'These are questions that people ask.', points: ['Press a question to read its answer.', 'When an answer has a link that starts with “Full procedure”, the link opens that procedure.'] };

const TOURS = {
  no_results: [{ sel: '[data-testid="sop-empty"]', hl: 'The message', title: 'Nothing matches these words.', points: ['Type fewer words, or check the spelling.'] }, SEARCH],
  results: [{ sel: '.sop-results-head', hl: 'The number of results', title: 'These match your search.', points: ['“Procedures” are step-by-step instructions. Press one to open it.', '“Answers” are short answers. Press a question to read its answer.'] }, SEARCH],
  article: [
    { sel: '.sop-back', hl: '← All procedures', title: 'This button goes back to the list.', points: ['Press it when you have finished reading.'] },
    { sel: '.sop-when', hl: 'When', title: 'This line says when to use the procedure.', points: ['Check it first, so that you follow the right procedure.'] },
    { sel: '.sop-steps', hl: 'Procedure', title: 'These are the steps, in order.', points: ['Do them one by one, from the top.', 'A step can have a note under it. Read the note before you do the step.'] },
    { sel: '.sop-rules', hl: 'Rules & gotchas', title: 'These are the rules to keep in mind.', points: ['Read them once before you start.'] },
    { sel: '.sop-related', hl: 'See also', title: 'These are other procedures about the same work.', points: ['Press one to open it.'] },
    SEARCH,
  ],
  index: [SEARCH, CHIPS, AREA, FAQ],
};

/** `roles`: this account has the role buttons. Without them the tour never mentions them. */
export function sopTour(key, roles = false) {
  const k = SOP_HELP[key] ? key : 'index';
  const own = TOURS[k];
  if (!roles) return own;
  // The role buttons come right after the search box.
  const at = own.indexOf(SEARCH);
  return [...own.slice(0, at + 1), ROLES, ...own.slice(at + 1)];
}
