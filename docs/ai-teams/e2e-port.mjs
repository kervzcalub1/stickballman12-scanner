#!/usr/bin/env node
// The port the Playwright suite will use — worked out the way playwright.config.js does it:
// E2E_PORT from the process environment wins, else the E2E_PORT line in ./.env, else 5189.
// Only that one line of .env is read; nothing else from it is used or printed.
//
//   lsof -i :"$(node docs/ai-teams/e2e-port.mjs)"     # must print nothing before a local run
//
// Outside CI the suite REUSES a server already on that port, real keys and all.
import fs from 'node:fs';
import path from 'node:path';

let v = process.env.E2E_PORT;
if (v === undefined) {
  const envPath = path.join(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^E2E_PORT=(.*)$/);
      if (!m) continue;
      v = m[1];
      if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
      break;                                   // the config keeps the FIRST definition too
    }
  }
}
console.log(Number(v) || 5189);
