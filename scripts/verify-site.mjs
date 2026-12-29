import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const TEXT_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.md', '.xml', '.json', '.txt', '.svg', '.yml', '.yaml']);
const SKIP_DIRS = new Set(['.git', 'node_modules', '.local-screenshots', '.tmp']);
const allFiles = [];
const allTextFiles = [];
const htmlFiles = [];

function isTrackedByGit(relPath) {
  if (!fs.existsSync(path.join(ROOT, '.git'))) return false;
  try {
    const out = execFileSync('git', ['ls-files', '--', relPath], { cwd: ROOT, encoding: 'utf8' });
    return out.trim().length > 0;
  } catch {
    return false;
  }
}

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, '/');
    if (rel === '.denylist.local.txt') continue;
    if (rel === 'HANDOFF.md' && !isTrackedByGit('HANDOFF.md')) continue;
    if (entry.isDirectory()) {
      walk(full);
    } else {
      allFiles.push(full);
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTS.has(ext)) allTextFiles.push(full);
      if (ext === '.html' && !entry.name.startsWith('google')) htmlFiles.push(full);
    }
  }
}

walk(ROOT);

// Generic public-safe forbidden patterns (no private client names hardcoded here).
// Optional private terms may be supplied via untracked `.denylist.local.txt` or env `SITE_DENYLIST` (newline/comma separated).
const PUBLIC_FORBIDDEN = [
  { label: 'sales-assistant.jpg', re: /sales-assistant\.jpg/i },
  { label: 'hero-pfp', re: /hero-pfp/i },
  { label: 'academic_paper.pdf', re: /academic_paper\.pdf/i },
  { label: 'USER-MANUAL-1.pdf', re: /USER-MANUAL-1\.pdf/i },
  { label: 'malaria-documentation.pdf', re: /malaria-documentation\.pdf/i },
  { label: 'dpwh-flood_control.pdf', re: /dpwh-flood_control\.pdf/i },
  { label: 'thesis-chapters-1-3.pdf', re: /thesis-chapters-1-3\.pdf/i },
  { label: 'tsektxt-proposal.pdf', re: /tsektxt-proposal\.pdf/i },
  { label: 'tsektxt-ieee-v2.pdf', re: /tsektxt-ieee-v2\.pdf/i },
  { label: 'formspree.io', re: /formspree\.io/i },
  { label: 'github-contributions-api', re: /github-contributions-api/i }
];

const PRIVATE_FORBIDDEN = [];
const localDenyPath = path.join(ROOT, '.denylist.local.txt');
if (fs.existsSync(localDenyPath)) {
  for (const line of fs.readFileSync(localDenyPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) PRIVATE_FORBIDDEN.push(trimmed);
  }
}
if (process.env.SITE_DENYLIST) {
  for (const term of process.env.SITE_DENYLIST.split(/[\r\n,]+/)) {
    const trimmed = term.trim();
    if (trimmed) PRIVATE_FORBIDDEN.push(trimmed);
  }
}
const compiledPrivate = PRIVATE_FORBIDDEN.map((term, idx) => ({
  label: `private term #${idx + 1}`,
  re: new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
}));

let errors = 0;
let checkedRefs = 0;

// 1. Scan all file paths (including binaries) for forbidden filenames, PDFs, or tracked HANDOFF.md
for (const file of allFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  if (rel === 'HANDOFF.md') {
    console.error('[PRIVACY] HANDOFF.md must not be tracked in git or deployed');
    errors++;
  }
  if (path.extname(file).toLowerCase() === '.pdf') {
    console.error(`[PRIVACY] Unexpected PDF file in site tree: ${rel}`);
    errors++;
  }
  for (const { label, re } of PUBLIC_FORBIDDEN) {
    if (re.test(rel)) {
      console.error(`[PRIVACY] Forbidden public filename (${label}) found at ${rel}`);
      errors++;
    }
  }
  for (const { label, re } of compiledPrivate) {
    if (re.test(rel)) {
      console.error(`[PRIVACY] Forbidden denylist filename (${label}) found at ${rel}`);
      errors++;
    }
  }
}

// 2. Scan all tracked text files (including .svg, .yml, .github)
for (const file of allTextFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const content = fs.readFileSync(file, 'utf8');
  if (rel !== 'scripts/verify-site.mjs') {
    for (const { label, re } of PUBLIC_FORBIDDEN) {
      if (re.test(content)) {
        console.error(`[PRIVACY] Forbidden public pattern (${label}) found in ${rel}`);
        errors++;
      }
    }
  }
  for (const { label, re } of compiledPrivate) {
    if (re.test(content)) {
      console.error(`[PRIVACY] Forbidden denylist match (${label}) found in ${rel}`);
      errors++;
    }
  }
}

// 3. HTML strict-CSP + internal link/asset checks
for (const file of htmlFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const content = fs.readFileSync(file, 'utf8');

  if (/\sstyle\s*=\s*["']/i.test(content)) {
    console.error(`[CSP] Inline style attribute found in ${rel}`);
    errors++;
  }
  if (/\son[a-z]+\s*=\s*["']/i.test(content)) {
    console.error(`[CSP] Inline event handler found in ${rel}`);
    errors++;
  }
  const inlineScriptRe = /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi;
  if (inlineScriptRe.test(content)) {
    console.error(`[CSP] Inline <script> tag found in ${rel}`);
    errors++;
  }

  const refRe = /(?:href|src)\s*=\s*"([^"]+)"/gi;
  let m;
  while ((m = refRe.exec(content)) !== null) {
    const target = m[1];
    if (
      target.startsWith('http://') ||
      target.startsWith('https://') ||
      target.startsWith('mailto:') ||
      target.startsWith('#') ||
      target.startsWith('data:')
    ) {
      continue;
    }
    const clean = target.split('#')[0].split('?')[0];
    if (!clean) continue;
    const resolved = clean.startsWith('/')
      ? path.resolve(ROOT, clean.slice(1))
      : path.resolve(path.dirname(file), clean);
    checkedRefs++;
    if (!fs.existsSync(resolved)) {
      console.error(`[LINK] Missing target "${target}" referenced in ${rel}`);
      errors++;
    }
  }
}

// 4. Verify sitemap.xml URLs correspond to existing files
const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
const locRe = /<loc>https:\/\/hansjioarca\.vercel\.app\/([^<]*)<\/loc>/g;
let sm;
let sitemapCount = 0;
while ((sm = locRe.exec(sitemap)) !== null) {
  sitemapCount++;
  const relPath = sm[1] || 'index.html';
  if (!fs.existsSync(path.join(ROOT, relPath))) {
    console.error(`[SITEMAP] Missing file for URL: ${relPath}`);
    errors++;
  }
}

if (errors > 0) {
  console.error(`\nFAILED: ${errors} error(s) across ${allTextFiles.length} text files.`);
  process.exit(1);
}

console.log(
  `PASS: ${allTextFiles.length} text files (${htmlFiles.length} HTML), ${checkedRefs} internal refs, ${sitemapCount} sitemap URLs, ${compiledPrivate.length} private denylist terms, 0 CSP violations, 0 forbidden hits.`
);
