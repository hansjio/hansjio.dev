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
let jsonLdCount = 0;
let llmsLinkCount = 0;

const CITATION_PAGES = new Set([
  'projects/tsektxt.html',
  'notes/bellhop-zero-pilot.html',
  'notes/tsektxt-reversed-labels.html',
  'notes/household-food-share.html'
]);

function getMetaContent(content, attrName, attrVal) {
  const escaped = attrVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(`<meta\\s+[^>]*${attrName}="${escaped}"[^>]*content="([^"]*)"[^>]*>`, 'i');
  const re2 = new RegExp(`<meta\\s+[^>]*content="([^"]*)"[^>]*${attrName}="${escaped}"[^>]*>`, 'i');
  const m = re1.exec(content) || re2.exec(content);
  return m ? m[1] : null;
}

function checkSiteUrlExists(url, sourceLabel, errorTag) {
  if (!url.startsWith('https://hansjio.dev/')) return;
  const raw = url.slice('https://hansjio.dev/'.length).split('#')[0].split('?')[0];
  const relPath = raw || 'index.html';
  if (!fs.existsSync(path.join(ROOT, relPath))) {
    console.error(`[${errorTag}] Missing local file for URL "${url}" in ${sourceLabel}`);
    errors++;
  }
}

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
  // Strict <script> inspection: allow external src scripts (empty body) or pure application/ld+json data blocks
  const scriptRe = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let smScript;
  let pageJsonLdCount = 0;
  while ((smScript = scriptRe.exec(content)) !== null) {
    const attrs = smScript[1].trim();
    const body = smScript[2];
    if (/\bsrc\s*=/i.test(attrs)) {
      if (body.trim().length > 0) {
        console.error(`[CSP] External <script src> has non-empty inline body in ${rel}`);
        errors++;
      }
      continue;
    }
    if (!/^type\s*=\s*"application\/ld\+json"$/i.test(attrs)) {
      console.error(`[CSP] Inline <script> tag without strict type="application/ld+json" found in ${rel}`);
      errors++;
      continue;
    }
    const trimmed = body.trim();
    if (!trimmed) {
      console.error(`[JSON-LD] Empty JSON-LD block in ${rel}`);
      errors++;
      continue;
    }
    if (/<\/script|<!--/i.test(trimmed)) {
      console.error(`[JSON-LD] Unsafe sequence inside JSON-LD block in ${rel}`);
      errors++;
      continue;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed['@context'] !== 'https://schema.org') {
        console.error(`[JSON-LD] Invalid @context in ${rel}: ${parsed['@context']}`);
        errors++;
      }
      const hasGraph = Array.isArray(parsed['@graph']) && parsed['@graph'].length > 0;
      const hasType = typeof parsed['@type'] === 'string' && parsed['@type'].length > 0;
      if (!hasGraph && !hasType) {
        console.error(`[JSON-LD] Missing @type or non-empty @graph in ${rel}`);
        errors++;
      }
      pageJsonLdCount++;
      jsonLdCount++;
    } catch (err) {
      console.error(`[JSON-LD] Invalid JSON in ${rel}: ${err.message}`);
      errors++;
    }
  }
  if (pageJsonLdCount === 0) {
    console.error(`[JSON-LD] Missing JSON-LD block in ${rel}`);
    errors++;
  }

  // Canonical + OG/Twitter metadata checks
  const canonicalMatch = /<link\s+[^>]*rel="canonical"[^>]*href="(https:\/\/hansjio\.dev\/[^"]*)"[^>]*>/i.exec(content)
    || /<link\s+[^>]*href="(https:\/\/hansjio\.dev\/[^"]*)"[^>]*rel="canonical"[^>]*>/i.exec(content);
  const canonicalUrl = canonicalMatch ? canonicalMatch[1] : null;
  if (!canonicalUrl) {
    console.error(`[META] Missing canonical https://hansjio.dev/... URL in ${rel}`);
    errors++;
  } else {
    checkSiteUrlExists(canonicalUrl, rel, 'META');
  }

  const requiredOg = ['og:type', 'og:site_name', 'og:url', 'og:title', 'og:description', 'og:image', 'og:image:alt'];
  for (const prop of requiredOg) {
    const val = getMetaContent(content, 'property', prop);
    if (!val || !val.trim()) {
      console.error(`[META] Missing meta property="${prop}" in ${rel}`);
      errors++;
    } else if (prop === 'og:url' && canonicalUrl && val !== canonicalUrl) {
      console.error(`[META] og:url ("${val}") does not match canonical ("${canonicalUrl}") in ${rel}`);
      errors++;
    } else if (prop === 'og:image') {
      checkSiteUrlExists(val, rel, 'META');
    }
  }

  const requiredTwitter = ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:alt'];
  for (const name of requiredTwitter) {
    const val = getMetaContent(content, 'name', name);
    if (!val || !val.trim()) {
      console.error(`[META] Missing meta name="${name}" in ${rel}`);
      errors++;
    } else if (name === 'twitter:image') {
      checkSiteUrlExists(val, rel, 'META');
    }
  }

  // Citation meta tags for scholarly/essay pages
  if (CITATION_PAGES.has(rel)) {
    for (const name of ['citation_title', 'citation_author', 'citation_publication_date', 'citation_public_url']) {
      const val = getMetaContent(content, 'name', name);
      if (!val || !val.trim()) {
        console.error(`[CITATION] Missing meta name="${name}" in ${rel}`);
        errors++;
      } else if (name === 'citation_public_url' && canonicalUrl && val !== canonicalUrl) {
        console.error(`[CITATION] citation_public_url ("${val}") does not match canonical ("${canonicalUrl}") in ${rel}`);
        errors++;
      }
    }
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
const locRe = /<loc>https:\/\/hansjio\.dev\/([^<]*)<\/loc>/g;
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

// 5. Verify llms.txt exists and all https://hansjio.dev/ links resolve locally
const llmsPath = path.join(ROOT, 'llms.txt');
if (!fs.existsSync(llmsPath)) {
  console.error('[LLMS] Missing llms.txt at repository root');
  errors++;
} else {
  const llmsText = fs.readFileSync(llmsPath, 'utf8');
  const llmsUrlRe = /https:\/\/hansjio\.dev\/[^\s)>\]"'`,]*/g;
  let lm;
  while ((lm = llmsUrlRe.exec(llmsText)) !== null) {
    llmsLinkCount++;
    checkSiteUrlExists(lm[0], 'llms.txt', 'LLMS');
  }
}

if (errors > 0) {
  console.error(`\nFAILED: ${errors} error(s) across ${allTextFiles.length} text files.`);
  process.exit(1);
}

console.log(
  `PASS: ${allTextFiles.length} text files (${htmlFiles.length} HTML), ${checkedRefs} internal refs, ${sitemapCount} sitemap URLs, ${jsonLdCount} JSON-LD blocks, ${llmsLinkCount} llms.txt links, ${compiledPrivate.length} private denylist terms, 0 CSP violations, 0 forbidden hits.`
);
