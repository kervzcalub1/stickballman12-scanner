#!/usr/bin/env node
// Fingerprint of the review inputs (docs/ai-teams/QA_PROTOCOL.md §A).
//
//   node docs/ai-teams/fingerprint.mjs <manifest-out> [--require-clean]
//
// Writes the manifest and prints its SHA-256 (the snapshot id). One line per tracked or
// untracked, non-ignored path, except docs/ai-teams/runs/ (the run records):
//
//   <kind> <sha256|-> <json-encoded path>
//
//   -   regular file            x   regular file with an executable bit
//   l   symbolic link (hash of its target text)
//   dir a listed path that is now a directory (a tracked file replaced by a folder, a submodule)
//
// A tracked file that is deleted in the worktree has NO line: a deletion is the absence of
// the path. So an unstaged deletion, the same deletion staged, and the same deletion
// committed all give one digest — an approved deletion survives being committed.
//
// Paths are JSON-encoded, so a path with a newline or quote is still exactly one line.
// Sorted by raw bytes, so the digest does not depend on the machine's locale.
// ANY error stops the script with exit 1 and NO digest and NO manifest: git exiting
// non-zero, git printing ANYTHING on stderr (it reports an unreadable directory as a
// warning and still exits 0 — the files inside would silently be missing), a path that
// cannot be examined or read, or a missing path that is not a tracked deletion.
//
// --require-clean (the check before an approved push): additionally fail unless every
// covered path is committed — no modified, staged, deleted or untracked file outside the
// run records. A clean tree means the commit being pushed holds exactly what was reviewed.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const requireClean = args.includes('--require-clean');
const out = args.find((a) => !a.startsWith('--'));
const fail = (msg) => { console.error(`fingerprint: ${msg}`); process.exit(1); };
if (!out) fail('usage: node docs/ai-teams/fingerprint.mjs <manifest-out> [--require-clean]');

const RUNS = 'docs/ai-teams/runs/';
// Every git call must exit 0 AND say nothing on stderr: `git ls-files -o` warns "could not
// open directory … Permission denied" and exits 0 with the rest of the listing.
const git = (...a) => {
  const r = spawnSync('git', a, { maxBuffer: 1 << 28, env: { ...process.env, LC_ALL: 'C' } });
  if (r.error) throw new Error(`git ${a[0]}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`git ${a[0]} exited ${r.status}: ${String(r.stderr).trim().split('\n')[0]}`);
  if (r.stderr && r.stderr.length) throw new Error(`git ${a[0]} reported a problem: ${String(r.stderr).trim().split('\n')[0]}`);
  return r.stdout;
};
const split = (buf) => buf.toString('latin1').split('\0').filter(Boolean).map((s) => Buffer.from(s, 'latin1'));
const sha = (data) => createHash('sha256').update(data).digest('hex');

try {
  const root = git('rev-parse', '--show-toplevel').toString().trim();
  process.chdir(root);
  const covered = (p) => !p.toString('latin1').startsWith(RUNS);
  const tracked = new Set(split(git('ls-files', '-c', '-z')).filter(covered).map((b) => b.toString('latin1')));
  const all = new Map();
  for (const b of split(git('ls-files', '-co', '--exclude-standard', '-z'))) if (covered(b)) all.set(b.toString('latin1'), b);
  if (!all.size) fail('no paths to fingerprint');

  if (requireClean) {
    const dirty = split(git('status', '--porcelain=v1', '-z', '--untracked-files=all'))
      .map((b) => b.toString('utf8')).filter((l) => !l.slice(3).startsWith(RUNS));
    if (dirty.length) fail(`--require-clean: ${dirty.length} covered path(s) are not committed, e.g. ${JSON.stringify(dirty[0])}`);
  }

  const lines = [];
  for (const key of [...all.keys()].sort((a, b) => Buffer.compare(all.get(a), all.get(b)))) {
    const raw = all.get(key);
    const shown = JSON.stringify(raw.toString('utf8'));
    let st;
    try { st = fs.lstatSync(raw); } catch (e) {
      if (e.code === 'ENOENT' && tracked.has(key)) continue;   // a tracked deletion = no line
      throw new Error(`cannot examine ${shown}: ${e.code || e.message}`);
    }
    if (st.isSymbolicLink()) lines.push(`l ${sha(fs.readlinkSync(raw))} ${shown}`);
    else if (st.isDirectory()) lines.push(`dir - ${shown}`);
    else if (st.isFile()) lines.push(`${st.mode & 0o111 ? 'x' : '-'} ${sha(fs.readFileSync(raw))} ${shown}`);
    else throw new Error(`${shown} is neither a file, a link nor a directory`);
  }
  if (!lines.length) fail('nothing left to fingerprint');
  const body = lines.join('\n') + '\n';
  const dest = path.resolve(root, out);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(`${dest}.tmp`, body);
  fs.renameSync(`${dest}.tmp`, dest);
  process.stdout.write(`${sha(body)}\n`);
} catch (e) {
  fail(e.message.split('\n')[0]);
}
