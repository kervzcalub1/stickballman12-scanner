// 1ID Stickers — mint and print blank pre-printed VIN stock, and see how many are left.
//
// The point of the whole thing: intake must never stop because a label printer won't
// cooperate. So the stickers are made in bulk ahead of time, off any printer, and the
// warehouse keeps a stack at each bench. Scan the shoe, scan the sticker, done.
//
// A print RUN is kept as a unit (`run_id`) for one reason — a roll that jams at label
// 700 of 1,000 has to be reprintable without minting 1,000 fresh numbers and throwing
// the first 700 away.
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useLive } from '../hooks.js';
import { TopBar, RawVinLabelSheet } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { PH_DATETIME } from '../lib/format.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { VIN_STOCK_HELP, vinStockHelpKey, vinStockTour } from '../lib/help/vinStock.js';

const MINT_SIZES = [100, 250, 500, 1000];
// Below this the warehouse should print more before the stack runs out mid-shift.
const LOW_STOCK = 200;

export function VinStock({ onHome, onSignOut }) {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');   // the counts and the runs could not be read
  const [count, setCount] = useState(500);
  const [busy, setBusy] = useState(false);
  const [labels, setLabels] = useState(null); // vins queued for the print dialog
  const [voidInput, setVoidInput] = useState('');

  async function load() {
    try { setSummary(await api.vinStock()); setLoadError(''); }
    catch (err) { if (err.unauthorized) return onSignOut(); setLoadError(err.message || 'No answer from the server.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // LIVE (docs/context/live-updates.md) — stickers used at receiving on another bench,
  // or minted by someone else, move the counts here. Held while minting/voiding/printing.
  useLive(['vin_stock'], async () => {
    const s = await api.vinStock();
    setSummary((cur) => (JSON.stringify(cur) === JSON.stringify(s) ? cur : s));
  }, { mount: false, paused: busy || !!labels || summary == null });

  // Mint, then open the print dialog straight away with what was just minted. The two
  // are one action in the warehouse's head — a minted sticker that never got printed
  // is a gap in the stack nobody can explain later.
  // The newest run, if it is entirely unused and was minted just now. That is the
  // signature of a print that didn't come out: production has fifteen such runs, minted
  // 3 to 23 seconds before the run that actually got used, burning ~2,700 numbers.
  // Somebody hits Mint, no labels appear, so they hit Mint again — and the second run
  // prints while the first becomes a permanent hole in the numbering that nothing can
  // explain later.
  const lastRun = summary?.runs?.[0] || null;
  const strandedRun = lastRun && lastRun.available === lastRun.total
    && Date.now() - new Date(lastRun.printed_at).getTime() < 30 * 60 * 1000
    ? lastRun : null;

  async function mint() {
    const n = Number(count) || 0;
    if (!Number.isInteger(n) || n < 1 || n > 2000) { setError('Choose a whole number of stickers, from 1 to 2000.'); return; }
    // Minting burns the numbers permanently, so ask before doing it a second time when
    // the last lot is still sitting unused. Reprinting is almost always what was meant.
    if (strandedRun && !window.confirm(
      `Run ${strandedRun.run_id} (${strandedRun.total} stickers, ${strandedRun.first_vin}–${strandedRun.last_vin}) was minted `
      + `${Math.max(1, Math.round((Date.now() - new Date(strandedRun.printed_at).getTime()) / 60000))} min ago and not one has been used.\n\n`
      + `If those labels never came out of the printer, press Cancel and use “Print again” on run ${strandedRun.run_id} — `
      + `minting fresh numbers leaves run ${strandedRun.run_id} as a permanent gap.\n\nMint ${n} NEW numbers anyway?`,
    )) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { runId, vins } = await api.mintVins(n);
      setNotice(`Run ${runId} — ${vins.length} stickers minted, ${vins[0]} to ${vins[vins.length - 1]}.`);
      setLabels(vins);
      load();
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      // No answer at all (err.status is set only when the server answered): the numbers may have
      // been minted. Read the runs again, so the new run shows and the "print it again" box and
      // the question before a second mint both know about it.
      if (!err.status) {
        await load();
        setError('No answer came back, so the stickers may have been minted without printing. Look at the top line under “Print runs”. If a new run is there, press “Reprint” on it. Do not mint again.');
      } else setError(err.message);
    } finally { setBusy(false); }
  }

  async function reprint(runId) {
    setError('');
    try {
      const { vins } = await api.vinRun(runId);
      // Only the ones still unused — reprinting a sticker that's already on a shoe
      // would put a duplicate number back into the stack.
      const usable = vins.filter((v) => v.status === 'available').map((v) => v.vin);
      if (!usable.length) { setError(`Every sticker in run ${runId} is already used or voided.`); return; }
      setLabels(usable);
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
  }

  async function voidStickers() {
    const vins = [...new Set(voidInput.split(/[\s,]+/).map((v) => v.trim().toUpperCase()).filter(Boolean))];
    if (!vins.length) return;
    // A voided number can never be used again, and there is no undo: ask first, and name them.
    if (!window.confirm(`Void ${vins.length} sticker${vins.length === 1 ? '' : 's'}? ${vins.slice(0, 6).join(', ')}${vins.length > 6 ? ` and ${vins.length - 6} more` : ''}\n\nA voided sticker can never be put on a pair, and this cannot be undone. Throw the paper sticker away.`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { voided } = await api.voidVins(vins);
      const missed = vins.filter((v) => !voided.includes(v));
      setNotice(`${voided.length} sticker${voided.length === 1 ? ' was' : 's were'} voided.${missed.length ? ` ${missed.length} ${missed.length === 1 ? 'was' : 'were'} left as ${missed.length === 1 ? 'it is' : 'they are'}, because ${missed.length === 1 ? 'it is' : 'each is'} already on a pair, already voided, or not one of our stickers: ${missed.slice(0, 5).join(', ')}${missed.length > 5 ? '…' : ''}.` : ''}`);
      setVoidInput('');
      load();
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setBusy(false); }
  }

  const c = summary?.counts;
  const low = c && c.available < LOW_STOCK;

  return (
    <div className="app">
      <TopBar title="1ID Stickers" onHome={onHome} onSignOut={onSignOut} />

      <div className="card">
        <p className="muted sm">
          Pre-printed stickers for intake. Print a stack, keep it at the bench, and scan
          one onto each pair — no printer, no Wi-Fi, no waiting. Turn it on per person
          under <b>Preferences → Raw 1ID stickers</b> on the Receiving screen.
        </p>

        {loading ? <div className="muted mt">Loading…</div> : !summary ? (
          <p className="error mt" data-testid="vs-load-error">
            The sticker counts could not be loaded ({loadError || 'no answer from the server'}), so this page cannot say how many stickers are left.{' '}
            <button type="button" className="btn ghost sm" onClick={() => { setLoading(true); load(); }}>Try again</button>
          </p>
        ) : (
          <div className={`vs-counts ${low ? 'low' : ''}`} data-testid="vs-counts">
            <div className="vs-count big">
              <span className="vs-n">{c?.available ?? 0}</span>
              <span className="muted sm">unused, ready to stick</span>
            </div>
            <div className="vs-count"><span className="vs-n">{c?.assigned ?? 0}</span><span className="muted sm">on a shoe</span></div>
            <div className="vs-count"><span className="vs-n">{c?.void ?? 0}</span><span className="muted sm">voided</span></div>
          </div>
        )}
        {low && (
          <p className="vs-low">
            Under {LOW_STOCK} left — print more before the stack runs out mid-shift.
          </p>
        )}

        {error && <div className="error mt">{error}</div>}
        {notice && <div className="notice mt">{notice}</div>}

        <h3 className="rows-title mt">Print more</h3>
        {/* Visible, not just a dialog on the way past: a whole run sitting unused minutes
            after it was minted almost always means the labels never came out. */}
        {strandedRun && (
          <div className="vs-stranded">
            <b>Run {strandedRun.run_id} hasn’t been used at all.</b>{' '}
            {strandedRun.total} stickers ({strandedRun.first_vin}–{strandedRun.last_vin}), minted{' '}
            {Math.max(1, Math.round((Date.now() - new Date(strandedRun.printed_at).getTime()) / 60000))} min ago.
            If the labels never printed, print that run again rather than minting new numbers.
            <button className="btn sm" onClick={() => reprint(strandedRun.run_id)}>Print run {strandedRun.run_id} again</button>
          </div>
        )}
        <div className="vs-mint">
          {MINT_SIZES.map((n) => (
            <button key={n} type="button" className={`btn sm ${Number(count) === n ? 'primary' : 'ghost'}`}
              onClick={() => setCount(n)}>{n}</button>
          ))}
          <input type="number" min={1} max={2000} value={count} aria-label="How many stickers"
            onChange={(e) => setCount(e.target.value)} />
          <button className="btn primary" disabled={busy || !summary} onClick={mint} data-testid="vs-mint"
            title={summary ? undefined : 'The sticker counts must load first'}>
            <Icon name="print" /> {busy ? 'Minting…' : `Mint & print ${Number(count) || 0}`}
          </button>
        </div>
        <p className="muted xs">
          Each sticker gets its own number the moment it's minted, so two people printing
          at the same time can never produce the same one.
        </p>
      </div>

      <div className="card">
        <h3 className="rows-title">Print runs</h3>
        {!summary ? <p className="muted">{loading ? 'Loading…' : 'The print runs could not be loaded.'}</p>
          : !summary.runs?.length ? <p className="muted">Nothing minted yet.</p> : (
          <div className="inv-tablewrap">
            <table className="inv-table">
              <thead>
                <tr><th>Run</th><th>Printed</th><th>By</th><th>Range</th><th>Unused</th><th /></tr>
              </thead>
              <tbody>
                {summary.runs.map((r) => (
                  <tr key={r.run_id}>
                    <td>#{r.run_id}</td>
                    <td className="sm">{r.printed_at ? `${PH_DATETIME.format(new Date(r.printed_at))} EST` : '—'}</td>
                    <td className="sm">{r.printed_by || '—'}</td>
                    <td className="mono sm">{r.first_vin} – {r.last_vin}</td>
                    <td>{r.available} <span className="muted sm">of {r.total}</span></td>
                    <td>
                      <button className="btn sm ghost" disabled={!r.available}
                        title={r.available ? 'Reprint the unused stickers from this run' : 'Nothing left unused in this run'}
                        onClick={() => reprint(r.run_id)}>
                        Reprint
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h3 className="rows-title">Void a sticker</h3>
        <p className="muted sm">
          Torn, lost or misprinted. A voided number is never reused — gaps in the run are
          fine, a number on two shoes is not. One already on a shoe can't be voided here.
        </p>
        <div className="vs-void">
          <input value={voidInput} placeholder="SBM-R-000123  SBM-R-000124" aria-label="Stickers to void"
            onChange={(e) => setVoidInput(e.target.value)} />
          <button className="btn ghost danger" disabled={busy || !voidInput.trim()} onClick={voidStickers}>Void</button>
        </div>
      </div>

      {labels && <RawVinLabelSheet vins={labels} onClose={() => setLabels(null)} />}
      {/* The "?" guide (docs/context/page-guide.md). */}
      <PageGuide name="1ID Stickers" help={VIN_STOCK_HELP} tour={vinStockTour} closeSignal={labels ? 1 : 0}
        helpKey={vinStockHelpKey({ loading, hasSummary: !!summary, error: !!error, stranded: !!strandedRun, low: !!low,
          runs: summary?.runs?.length || 0 })} />
    </div>
  );
}
