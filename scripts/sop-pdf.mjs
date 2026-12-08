// node scripts/sop-pdf.mjs SOP-RECOUNT   → renders SOP-RECOUNT.source.html to SOP-RECOUNT.pdf (Letter).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const name = process.argv[2];
if (!name) { console.error('usage: node scripts/sop-pdf.mjs <NAME>   (reads <NAME>.source.html)'); process.exit(1); }
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(path.resolve(`${name}.source.html`)).href, { waitUntil: 'load' });
await page.pdf({ path: `${name}.pdf`, format: 'Letter', printBackground: true, preferCSSPageSize: true });
await browser.close();
console.log(`✓ ${name}.pdf`);
