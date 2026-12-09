// "Take it" — one person claims an audit before working it, so two people never work the
// same record. Used on a buying request that needs auditing and on a batch received with
// no manifest, in the list row and on the record itself.
//
// `row` carries the claim as the server sends it for THIS viewer:
//   audit_taken_by (name) · audit_taken_mine · audit_taken_can_release (mine, or an admin)
// `canTake` is whether this person may audit at all; without it only the badge shows.
// `onAct('take' | 'release', takenAt)` does the call and re-reads — the caller owns errors.
// `takenAt` comes with a release and must be passed on to the API.
//
// It sits inside rows that open on click, so every button stops the click going further.
import React, { useState } from 'react';

export function AuditTake({ row, canTake = false, onAct, compact = false }) {
  const [busy, setBusy] = useState(false);
  const taken = !!row?.audit_taken_by || !!row?.audit_taken_mine;
  if (!taken && !canTake) return null;
  const act = (what) => async (e) => {
    e.preventDefault(); e.stopPropagation();
    if (busy) return;
    setBusy(true);
    // A release names the claim that is ON SCREEN (when it was taken), so a stale row can
    // never release somebody who took it since.
    try { await onAct(what, what === 'release' ? row?.audit_taken_at : undefined); } finally { setBusy(false); }
  };
  const who = row?.audit_taken_by || 'Someone';
  return (
    <span className={`audit-take ${compact ? 'compact' : ''}`} data-audit-take={taken ? (row.audit_taken_mine ? 'mine' : 'other') : 'free'}
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {!taken && (
        <button type="button" className="btn sm audit-take-btn" disabled={busy} onClick={act('take')}
          title="Put this audit under your name so nobody else works on it">
          {busy ? 'Taking…' : 'Take it'}
        </button>
      )}
      {taken && (
        <span className={`presence-badge ${row.audit_taken_mine ? 'mine' : ''}`}
          title={row.audit_taken_mine ? 'This audit is under your name — nobody else can work on it' : `${who} took this audit — nobody else can work on it until they release it`}>
          {row.audit_taken_mine ? 'You’re on this' : `${who} is on this`}
        </span>
      )}
      {taken && row.audit_taken_can_release && canTake && (
        <button type="button" className="btn sm ghost" disabled={busy} onClick={act('release')}
          title={row.audit_taken_mine ? 'Hand it back so somebody else can take it' : `Release it from ${who} so somebody else can take it`}>
          {busy ? 'Releasing…' : 'Release'}
        </button>
      )}
    </span>
  );
}
