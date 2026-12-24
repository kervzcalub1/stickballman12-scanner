// Save once (docs/context/receiving.md "Save once"). A one-time code sent with a single-batch
// save. The SAME code is sent again when the person presses Submit after a save whose answer
// never arrived, so the server can answer with the batch it already made instead of making a
// second one. A new code is made only after a save is known to have gone through, or after
// the server says the list no longer matches what was saved.
export function newCommitKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`;
}

// Holder for a screen. `take(payload)` gives the code for this save: the same code while the
// payload is word for word the same (a retry), a new code as soon as anything in it changed
// (a different list is a different save). `done()` forgets it after a save that went through.
export function commitKeyHolder() {
  let key = null;
  let print = null;
  return {
    take(payload) {
      const p = JSON.stringify(payload ?? null);
      if (!key || p !== print) { key = newCommitKey(); print = p; }
      return key;
    },
    done() { key = null; print = null; },
  };
}
