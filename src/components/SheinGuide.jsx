// The "?" guide of the one SHEIN page (src/screens/Shein.jsx, docs/context/page-guide.md). The shell
// mounts ONE <PageGuide> for every section but "Shoes on SHEIN" (that section mounts its own). A
// section does not mount a second "?": it reports the few facts the guide's key needs up to the shell
// through this context. Hidden sections stay mounted and keep reporting; the shell reads only the
// facts of the section on screen.
import { createContext, useContext, useEffect } from 'react';

export const SheinGuideContext = createContext(null);

// useSheinGuide('orders', { loaded, err, … }): plain values only (they are compared as JSON).
export function useSheinGuide(part, state) {
  const report = useContext(SheinGuideContext);
  const sig = JSON.stringify(state);
  useEffect(() => { if (report) report(part, JSON.parse(sig)); }, [report, part, sig]);
}
