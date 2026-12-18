// "Finish batch" with a box still to receive. Finishing stays allowed (a box can really be
// missing), but it is said first: once a batch is finished nothing can be received into it
// until someone reopens it, and a box that turns up later was being received as a separate
// batch, off its order (2026-12-17). Returns the question to ask, or '' when there is none.
export function finishPendingQuestion(boxes, code = 'this batch') {
  const pending = (boxes || []).filter((b) => b && b.status !== 'received')
    .map((b) => Number(b.box_number ?? b.boxNumber)).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  if (!pending.length) return '';
  const which = pending.length === 1 ? `Box ${pending[0]} is` : `Boxes ${pending.join(', ')} are`;
  return `${which} not received yet. Finish ${code} anyway?\n\n`
    + 'A finished batch takes no more boxes. If a box arrives later, reopen this batch and receive it here. Do not receive it as a new batch.';
}
