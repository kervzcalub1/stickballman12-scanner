// SOP & Help — the written procedures for every feature, per role, plus the FAQ.
//
// Three views in one screen, chosen by state rather than routing, because they are
// one task ("find out how to do the thing"): the INDEX (browse by area), SEARCH
// results (the moment you type), and an ARTICLE. The open article and the query
// live in `?a=` / `?q=` / `?role=` so a refresh, the Back button, and a link
// pasted into the group chat all land in the same place.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TopBar } from '../components/common.jsx';
import { NavIcon, Icon } from '../components/NavIcons.jsx';
import { SopDiagram, hasDiagram } from '../components/SopDiagram.jsx';
import { SopShot, hasShot } from '../components/SopShot.jsx';
import { SopVideo, hasVideo } from '../components/SopVideo.jsx';
import { useMediaQuery } from '../hooks.js';
import { readParam, writeParam } from '../lib/urlstate.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { sopHelpFor, sopHelpKey, sopTour } from '../lib/help/sop.js';
import {
  SOP_ROLES, SOP_AREAS, SOP_ARTICLES, FAQ, SOP_KEYWORDS,
  areaLabel, areaAccent, roleLabelSop, articleById, visibleTo, searchSop, SOP_LOCKED_ROLES,
} from '../lib/sop/index.js';

// A warehouse, PH or supplier account only ever sees ITS OWN procedures — the role
// isn't a filter they can change. Showing someone every other desk's SOPs buries the
// handful that are actually theirs. Cross-cutting procedures still appear because
// those articles list every role they apply to (see visibleTo), so a locked account
// keeps sign-in, statuses, scanning and troubleshooting.
//
// admin/superadmin are deliberately NOT locked: they supervise every desk and are the
// people answering "how does receiving do X?", so they keep the switcher and default
// to All roles.
// The list lives in lib/sop (SOP_LOCKED_ROLES) so the advisor applies the same rule.
// Kept local here only to preserve the null return, which distinguishes "locked to this
// role" from "free to switch roles" — the advisor has no such choice to make.
const lockedRoleFor = (role) => (SOP_LOCKED_ROLES.includes(role) ? role : null);

export function Sop({ user, navBack, onHome, onSignOut }) {
  const lockedRole = lockedRoleFor(user?.role);
  const defaultRoleFor = () => lockedRole || 'all';
  // A locked account ignores ?role= entirely — otherwise a pasted link would walk
  // them straight into another desk's procedures.
  const [role, setRole] = useState(() => lockedRole || readParam('role') || 'all');
  const [query, setQuery] = useState(() => readParam('q'));
  const [openId, setOpenId] = useState(() => readParam('a'));
  const isPhone = useMediaQuery('(max-width: 768px)');
  const searchRef = useRef(null);
  const topRef = useRef(null);

  useEffect(() => { writeParam('role', lockedRole || role === 'all' ? '' : role); }, [role, lockedRole]);
  useEffect(() => { writeParam('q', query); }, [query]);
  useEffect(() => { writeParam('a', openId); }, [openId]);

  // Back closes the open article before it leaves the page, matching every other
  // screen's "Back undoes the last thing you did" behaviour.
  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => { if (openId) { setOpenId(''); return true; } return false; };
    return () => { navBack.current = null; };
  }, [navBack, openId]);

  // Follow Back/Forward between articles (writeParam uses replaceState, but a
  // link someone pasted still needs to resolve on popstate).
  useEffect(() => {
    const onPop = () => { setOpenId(readParam('a')); setQuery(readParam('q')); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // A locked account opens only ITS OWN procedures - by a pasted ?a= link too (page-guide QA,
  // 2026-12-28 EST: the list and the search were scoped, the link was not, so a supplier
  // account could read a staff procedure). Such a link falls back to the list.
  const found = openId ? articleById(openId) : null;
  const article = found && (!lockedRole || visibleTo(found, lockedRole)) ? found : null;
  useEffect(() => { if (article && topRef.current) topRef.current.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  const results = useMemo(() => (query.trim().length >= 2 ? searchSop(query, role) : []), [query, role]);
  const searching = query.trim().length >= 2;

  const byArea = useMemo(() => SOP_AREAS.map((a) => ({
    ...a,
    items: SOP_ARTICLES.filter((x) => x.area === a.key && visibleTo(x, role)),
  })).filter((a) => a.items.length), [role]);

  const faqForRole = useMemo(() => FAQ.filter((f) => visibleTo(f, role)), [role]);

  // Count what THIS account can reach, not the whole library — "53 procedures" on a
  // page showing 18 of them is just wrong.
  const visibleCount = useMemo(() => ({
    articles: SOP_ARTICLES.filter((a) => visibleTo(a, role)).length,
    faqs: faqForRole.length,
  }), [role, faqForRole]);

  const open = (id) => { setOpenId(id); setQuery(''); };

  return (
    <div className="app app-wide">
      <TopBar title="SOP & Help" onHome={onHome} onSignOut={onSignOut} />
      <div ref={topRef} />

      {/* --- search + role filter: sticky, so you can re-search from inside an
          article without going back first. Kept SHORT and fully opaque — see the
          keyword chips below, which deliberately live outside it. --- */}
      <div className="sop-hero">
        <div className="sop-hero-top">
          <div>
            <h1 className="sop-h1">Standard operating procedures</h1>
            <p className="sop-lede">
              {lockedRole
                ? `The procedures for your role, ${roleLabelSop(lockedRole)}, plus the ones everyone needs.`
                : 'Every feature, written up for the person doing it. Search, or browse by area below.'}
            </p>
          </div>
          <div className="sop-count">{visibleCount.articles} procedures · {visibleCount.faqs} FAQs</div>
        </div>

        <div className="sop-searchrow">
          <span className="sop-search-icon"><Icon name="search" /></span>
          <input
            ref={searchRef}
            className="sop-search"
            type="search"
            value={query}
            placeholder={isPhone ? 'Search procedures…' : 'Search — try "no box", "shelve", "reconcile", "margin"…'}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search procedures and FAQs"
          />
          {query && <button className="btn ghost sm sop-clear" onClick={() => { setQuery(''); searchRef.current?.focus(); }}>Clear</button>}
        </div>

        {/* Only admins choose a role. Everyone else is scoped to their own account. */}
        {!lockedRole && (
          <div className="sop-roles" role="tablist" aria-label="Filter by role">
            {SOP_ROLES.map((r) => (
              <button
                key={r.key}
                role="tab"
                aria-selected={role === r.key}
                className={`sop-role${role === r.key ? ' is-on' : ''}`}
                onClick={() => setRole(r.key)}
                title={r.blurb}
              >{r.label}</button>
            ))}
          </div>
        )}
      </div>

      {/* Keyword chips sit OUTSIDE the sticky hero on purpose. They wrap to three
          rows on a normal window, and inside a sticky container that meant a tall
          translucent band sitting permanently over the article list — the cards
          scrolled underneath and both became unreadable. As ordinary page content
          they scroll away like everything else. */}
      {!searching && !article && (
        <div className="sop-chips">
          <span className="sop-chips-label">Jump to</span>
          {SOP_KEYWORDS.map((k) => (
            <button key={k} className="sop-chip" onClick={() => { setQuery(k); setOpenId(''); }}>{k}</button>
          ))}
        </div>
      )}

      {searching ? (
        <SearchResults query={query} results={results} onOpen={open} role={role} locked={!!lockedRole} />
      ) : article ? (
        <Article a={article} onOpen={open} onBack={() => setOpenId('')} role={role} />
      ) : (
        <Index byArea={byArea} faq={faqForRole} onOpen={open} role={role} locked={!!lockedRole} />
      )}
      {/* The "?" guide (src/lib/help/sop.js). An account locked to its role has no role
          buttons, so it gets the texts that never mention them. */}
      <PageGuide name="SOP & Help" help={sopHelpFor(!lockedRole)} tour={(k) => sopTour(k, !lockedRole)} fallback="index"
        helpKey={sopHelpKey({ searching, results: results.length, article: !!article })} />
    </div>
  );
}

// --- index ------------------------------------------------------------------

function Index({ byArea, faq, onOpen, role, locked = false }) {
  return (
    <>
      {byArea.map((a) => (
        <section className="home-section sop-area" key={a.key} data-accent={a.accent}>
          <h2 className="home-section-title">{areaLabel(a.key)}</h2>
          <div className="sop-list">
            {a.items.map((x) => (
              <button className="sop-item" key={x.id} onClick={() => onOpen(x.id)}>
                <span className="sop-item-title">{x.title}</span>
                <span className="sop-item-sub">{x.summary}</span>
                <span className="sop-item-meta">
                  {x.roles.filter((r) => r !== 'admin' && r !== 'superadmin').map((r) => (
                    <span className="sop-tag" key={r}>{roleLabelSop(r)}</span>
                  ))}
                  <span className="sop-steps-n">{x.steps.length} steps</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}

      <section className="home-section sop-area" data-accent="requests">
        <h2 className="home-section-title">Frequently asked</h2>
        <FaqList items={faq} onOpen={onOpen} role={role} />
        {/* A locked account's search is scoped to its role too, so it is not told "everything". */}
        <p className="sop-faq-foot">{locked
          ? <>These are the answers for your role, <strong>{roleLabelSop(role)}</strong>. The search box above looks through them and through your procedures.</>
          : <>Filtered to <strong>{roleLabelSop(role)}</strong>. Use the search box above to look across everything{role === 'all' ? '' : ' for this role'}.</>}</p>
      </section>
    </>
  );
}

// `role`: the "Full procedure" link is drawn only for a procedure this role can open.
function FaqList({ items, onOpen, role = 'all' }) {
  return (
    <div className="sop-faq">
      {items.map((f) => (
        <details className="sop-q" key={f.id}>
          <summary>{f.q}</summary>
          <div className="sop-a">
            <p>{f.a}</p>
            {f.see && articleById(f.see) && visibleTo(articleById(f.see), role) && (
              <button className="link-btn" onClick={() => onOpen(f.see)}>Full procedure: {articleById(f.see).title} →</button>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}

// --- search results ---------------------------------------------------------

function SearchResults({ query, results, onOpen, role = 'all', locked = false }) {
  const articles = results.filter((r) => r.kind === 'article');
  const faqs = results.filter((r) => r.kind === 'faq');
  if (!results.length) {
    return (
      <div className="card empty-state sop-empty" data-testid="sop-empty">
        Nothing matches <strong>“{query}”</strong> {locked ? 'in the procedures for your role' : role === 'all' ? 'in any procedure or answer' : 'for this role'}.
        {/* Only an account with the role buttons is told to use them. */}
        <div className="muted mt">{!locked && role !== 'all' ? <>Try fewer words, or switch the role filter to <strong>All roles</strong>.</> : 'Try fewer words.'}</div>
      </div>
    );
  }
  return (
    <>
      <div className="sop-results-head">{results.length} result{results.length === 1 ? '' : 's'} for “{query}”</div>
      {articles.length > 0 && (
        <section className="home-section sop-area" data-accent="listing">
          <h2 className="home-section-title">Procedures</h2>
          <div className="sop-list">
            {articles.map((r) => (
              <button className="sop-item" key={r.id} onClick={() => onOpen(r.id)}>
                <span className="sop-item-title">{r.ref.title}</span>
                <span className="sop-item-sub">{r.ref.summary}</span>
                <span className="sop-item-meta">
                  <span className="sop-tag sop-tag-area">{areaLabel(r.area)}</span>
                  {r.ref.roles.filter((x) => x !== 'admin' && x !== 'superadmin').map((x) => <span className="sop-tag" key={x}>{roleLabelSop(x)}</span>)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      {faqs.length > 0 && (
        <section className="home-section sop-area" data-accent="requests">
          <h2 className="home-section-title">Answers</h2>
          <FaqList items={faqs.map((r) => r.ref)} onOpen={onOpen} role={role} />
        </section>
      )}
    </>
  );
}

// --- article ----------------------------------------------------------------

function Article({ a, onOpen, onBack, role }) {
  const related = (a.related || []).map(articleById).filter(Boolean).filter((x) => visibleTo(x, role));
  const faqs = FAQ.filter((f) => f.see === a.id && visibleTo(f, role));
  return (
    <article className="sop-article" data-accent={areaAccent(a.area)}>
      <button className="btn ghost sm sop-back" onClick={onBack}>← All procedures</button>

      <header className="sop-head">
        <span className="sop-head-icon"><NavIcon name={ICON_FOR[a.area] || 'inventory'} /></span>
        <div>
          <div className="sop-kicker">{areaLabel(a.area)}</div>
          <h1 className="sop-title">{a.title}</h1>
          <p className="sop-summary">{a.summary}</p>
          <div className="sop-head-meta">
            {a.roles.filter((r) => r !== 'admin' && r !== 'superadmin').map((r) => <span className="sop-tag" key={r}>{roleLabelSop(r)}</span>)}
            {a.roles.includes('admin') && <span className="sop-tag">Admin</span>}
          </div>
        </div>
      </header>

      {a.when && (
        <div className="sop-when"><span className="sop-when-label">When</span>{a.when}</div>
      )}

      {a.diagram && hasDiagram(a.diagram) && <SopDiagram id={a.diagram} />}
      {/* Watch-first, then read. A tutorial is keyed by the article's own id unless the
          article names another (`video`), so a recording never drifts from its procedure. */}
      {hasVideo(a.video || a.id) && <SopVideo id={a.video || a.id} />}
      {/* `shot` is one id or several — a procedure that moves through modals needs a figure
          per screen, and one arrow-covered frame can't show a form and its confirm at once. */}
      {[].concat(a.shot || []).filter(hasShot).map((id) => <SopShot key={id} id={id} />)}

      <h2 className="sop-h2">Procedure</h2>
      <ol className="sop-steps">
        {a.steps.map((s, i) => (
          <li key={i}>
            <span className="sop-step-n">{i + 1}</span>
            <div className="sop-step-body">
              <p className="sop-step-do">{s.do}</p>
              {s.note && <p className="sop-step-note">{s.note}</p>}
              {s.warn && <p className="sop-step-warn">{s.warn}</p>}
            </div>
          </li>
        ))}
      </ol>

      {a.rules?.length > 0 && (
        <>
          <h2 className="sop-h2">Rules &amp; gotchas</h2>
          <ul className="sop-rules">
            {a.rules.map((r, i) => <li key={i}>{r}</li>)}
          </ul>
        </>
      )}

      {faqs.length > 0 && (
        <>
          <h2 className="sop-h2">Questions people ask about this</h2>
          <FaqList items={faqs} onOpen={onOpen} role={role} />
        </>
      )}

      {related.length > 0 && (
        <>
          <h2 className="sop-h2">See also</h2>
          <div className="sop-related">
            {related.map((r) => (
              <button className="sop-rel" key={r.id} onClick={() => onOpen(r.id)}>
                <span className="sop-rel-title">{r.title}</span>
                <span className="sop-rel-area">{areaLabel(r.area)}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </article>
  );
}

// Reuse the existing nav icon set so an area reads the same here as on Home.
const ICON_FOR = {
  start: 'sop',
  intake: 'receiving',
  po: 'reconcile',
  instore: 'instore',
  putaway: 'shelve',
  rescale: 'rescale',
  listing: 'report',
  fulfil: 'shipped',
  browse: 'inventory',
  admin: 'access',
  reference: 'sop',
};
