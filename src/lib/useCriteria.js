// The purchasing criteria in force, for any screen that judges a deal (T-1427;
// docs/context/payout-calculator.md "Purchasing criteria").
//   · `ready` is false until the saved rule has actually been read (or handed in by a quote that
//     carries it). Until then a screen must NOT show a green light: the defaults it holds may be
//     looser than what the owner saved. A failed read retries (2 s, 5 s, 10 s, then every 30 s).
//   · re-read when the setting changes anywhere (`app_settings` is a live table), so an open
//     calculator never goes on calling Buy under a rule the owner has just tightened.
//   · a slower, older read never overwrites a newer value (each read / set takes a number).
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLive } from '../hooks.js';
import { cleanCriteria, DEFAULT_CRITERIA } from './payout.js';

const RETRY_MS = [2000, 5000, 10000];

export function useCriteria({ onSignOut } = {}) {
  const [state, setState] = useState({ criteria: cleanCriteria(DEFAULT_CRITERIA), info: null, ready: false });
  const seq = useRef(0);
  const tries = useRef(0);
  const timer = useRef(null);
  const alive = useRef(true);
  const read = async () => {
    const mine = ++seq.current;
    try {
      const r = await api.payoutCriteria();
      if (!alive.current || mine !== seq.current || !r?.criteria) return;
      tries.current = 0;
      setState({ criteria: cleanCriteria(r.criteria), info: { saved: !!r.saved, by: r.by || null, when: r.when || null }, ready: true });
    } catch (e) {
      if (e?.unauthorized) return onSignOut?.();
      if (!alive.current || mine !== seq.current) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(read, RETRY_MS[Math.min(tries.current++, RETRY_MS.length)] ?? 30000);
    }
  };
  useEffect(() => { alive.current = true; read(); return () => { alive.current = false; clearTimeout(timer.current); }; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useLive(['app_settings'], read, { mount: false });
  // A value from somewhere that is itself the truth: this screen's own save, or a quote that
  // carries the rule in force. `info` undefined keeps what is shown about who set it.
  const set = (criteria, info) => { seq.current++; setState((s) => ({ criteria: cleanCriteria(criteria), info: info === undefined ? s.info : info, ready: true })); };
  return [state.criteria, state.info, set, state.ready];
}
