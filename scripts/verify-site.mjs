// Zero-dependency static-site verifier for author-maintained, HTMLHint-validated HTML on hansjio.dev.
// Scope: practical hygiene checks — not an adversarial HTML5 parser.
// Checks: privacy/denylist patterns, strict-CSP basics, internal links/assets, canonical/OG/Twitter/citation
// metadata, JSON-LD syntax & URLs, sitemap.xml, and llms.txt local links/fragments.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const SITE_ORIGIN = 'https://hansjio.dev';
const APPROVED_SAME_AS = new Set([
  'https://github.com/hansjio',
  'https://huggingface.co/hansjio'
]);
const CITATION_PAGES = new Set([
  'projects/tsektxt.html',
  'notes/local-llm-assistants.html',
  'notes/bellhop-zero-pilot.html',
  'notes/tsektxt-reversed-labels.html',
  'notes/household-food-share.html'
]);
const TSEKTXT_AUTHORS = [
  'Clark Amba',
  'Hans Jio Arca',
  'Samantha Nicole Fernandez',
  'Christian Dysar Nuñezca'
];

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

function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function pageUrlForRel(rel) {
  return rel === 'index.html' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}/${rel}`;
}

function isValidAbsHttpsUrl(raw) {
  if (typeof raw !== 'string' || !/^https:\/\//i.test(raw)) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname.length > 0;
  } catch {
    return false;
  }
}

function parseAttrs(attrStr) {
  const attrs = [];
  const cleaned = attrStr.replace(/\/\s*$/, '');
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    attrs.push({
      name: m[1].toLowerCase(),
      value: m[2] ?? m[3] ?? m[4] ?? '',
      hasValue: m[2] !== undefined || m[3] !== undefined || m[4] !== undefined
    });
  }
  return attrs;
}

function getAttr(attrs, name) {
  const hit = attrs.find((a) => a.name === name);
  return hit ? hit.value : null;
}

function resolveSameOriginFile(rawUrl, baseUrl) {
  let u;
  try {
    u = new URL(rawUrl, baseUrl);
  } catch {
    return { invalid: true, sameOrigin: false };
  }
  if (u.origin !== SITE_ORIGIN) {
    return { invalid: false, sameOrigin: false };
  }
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(u.pathname);
  } catch {
    return { invalid: true, sameOrigin: true };
  }
  const relPath = decodedPath.replace(/^\/+/, '') || 'index.html';
  const resolved = path.resolve(ROOT, relPath);
  const rootPrefix = ROOT.endsWith(path.sep) ? ROOT : ROOT + path.sep;
  if (resolved !== ROOT && !resolved.startsWith(rootPrefix)) {
    return { invalid: true, sameOrigin: true };
  }
  let fragment = null;
  if (u.hash) {
    try {
      fragment = decodeURIComponent(u.hash.slice(1));
    } catch {
      return { invalid: true, sameOrigin: true };
    }
  }
  return { invalid: false, sameOrigin: true, resolved, fragment, url: u };
}

function extractElementIds(htmlFilePath) {
  const html = fs.readFileSync(htmlFilePath, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  const ids = new Set();
  const idRe = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
  let m;
  while ((m = idRe.exec(html)) !== null) {
    ids.add(m[1] ?? m[2]);
  }
  return ids;
}

function checkSameOriginTarget(rawUrl, baseUrl, sourceLabel, errorTag, checkFragment = false) {
  const target = resolveSameOriginFile(rawUrl, baseUrl);
  if (target.invalid) {
    console.error(`[${errorTag}] Invalid URL "${rawUrl}" in ${sourceLabel}`);
    errors++;
    return { sameOrigin: target.sameOrigin, ok: false };
  }
  if (!target.sameOrigin) return { sameOrigin: false, ok: false };
  if (!isRegularFile(target.resolved)) {
    console.error(`[${errorTag}] Missing local file for "${rawUrl}" in ${sourceLabel}`);
    errors++;
    return { sameOrigin: true, ok: false };
  }
  if (checkFragment && target.fragment && path.extname(target.resolved).toLowerCase() === '.html') {
    const ids = extractElementIds(target.resolved);
    if (!ids.has(target.fragment)) {
      console.error(`[${errorTag}] Missing HTML fragment "#${target.fragment}" in "${rawUrl}" referenced from ${sourceLabel}`);
      errors++;
      return { sameOrigin: true, ok: false };
    }
  }
  return { sameOrigin: true, ok: true };
}

function isValidSlashDate(str) {
  const m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(str);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function walkJsonLdValue(val, rel, baseUrl) {
  if (Array.isArray(val)) {
    for (const item of val) walkJsonLdValue(item, rel, baseUrl);
  } else if (val && typeof val === 'object') {
    validateJsonLdNode(val, rel, baseUrl, false);
  }
}

function validateJsonLdNode(node, rel, baseUrl, isRoot = false) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    console.error(`[JSON-LD] Expected object node in ${rel}`);
    errors++;
    return;
  }
  if (isRoot && node['@context'] !== 'https://schema.org') {
    console.error(`[JSON-LD] Invalid @context in ${rel}: ${String(node['@context'])}`);
    errors++;
  } else if (!isRoot && '@context' in node && node['@context'] !== 'https://schema.org') {
    console.error(`[JSON-LD] Invalid nested @context in ${rel}: ${JSON.stringify(node['@context'])}`);
    errors++;
  }
  if ('@type' in node) {
    const t = node['@type'];
    const validType = (typeof t === 'string' && t.trim().length > 0)
      || (Array.isArray(t) && t.length > 0 && t.every((x) => typeof x === 'string' && x.trim().length > 0));
    if (!validType) {
      console.error(`[JSON-LD] Invalid @type value (${JSON.stringify(t)}) in ${rel}`);
      errors++;
    }
  } else if (isRoot) {
    if (!Array.isArray(node['@graph']) || node['@graph'].length === 0) {
      console.error(`[JSON-LD] Root node missing @type or non-empty @graph in ${rel}`);
      errors++;
    }
  }
  if ('@graph' in node) {
    if (!Array.isArray(node['@graph']) || node['@graph'].length === 0) {
      console.error(`[JSON-LD] @graph must be a non-empty array in ${rel}`);
      errors++;
    } else {
      for (const item of node['@graph']) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || !('@type' in item)) {
          console.error(`[JSON-LD] Invalid @graph member in ${rel}`);
          errors++;
        } else {
          validateJsonLdNode(item, rel, baseUrl, false);
        }
      }
    }
  }
  if ('sameAs' in node) {
    const vals = Array.isArray(node.sameAs) ? node.sameAs : [node.sameAs];
    for (const u of vals) {
      if (typeof u !== 'string' || !APPROVED_SAME_AS.has(u)) {
        console.error(`[JSON-LD] Unapproved sameAs URL (${String(u)}) in ${rel}`);
        errors++;
      }
    }
  }
  for (const urlKey of ['url', 'image', 'mainEntityOfPage']) {
    if (urlKey in node) {
      const vals = Array.isArray(node[urlKey]) ? node[urlKey] : [node[urlKey]];
      for (const u of vals) {
        if (typeof u === 'string') {
          checkSameOriginTarget(u, baseUrl, rel, 'JSON-LD');
        }
      }
    }
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === '@context' || k === '@graph' || k === 'sameAs') continue;
    walkJsonLdValue(v, rel, baseUrl);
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

// 3. HTML strict-CSP, metadata, JSON-LD, and internal link/asset checks (3-pass practical regex)
for (const file of htmlFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const baseUrl = pageUrlForRel(rel);
  const rawContent = fs.readFileSync(file, 'utf8');
  const cleanHtml = rawContent.replace(/<!--[\s\S]*?-->/g, '');

  const metaByProp = new Map();
  const metaByName = new Map();
  const canonicals = [];
  let pageJsonLdCount = 0;
  let tsektxtJsonLdAuthors = null;

  // Pass 1: inspect and strip <script> blocks
  const markupOnly = cleanHtml.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (_, attrStr, body) => {
    const attrs = parseAttrs(attrStr || '');
    for (const attr of attrs) {
      if (attr.name === 'style') {
        console.error(`[CSP] Inline style attribute found on <script> in ${rel}`);
        errors++;
      }
      if (/^on[a-z]+$/i.test(attr.name)) {
        console.error(`[CSP] Inline event handler (${attr.name}) found on <script> in ${rel}`);
        errors++;
      }
    }
    const srcAttr = attrs.find((a) => a.name === 'src');
    if (srcAttr) {
      if (body.trim().length > 0) {
        console.error(`[CSP] External <script src> has non-empty inline body in ${rel}`);
        errors++;
      }
      const srcVal = srcAttr.value.trim();
      if (!srcVal || srcVal.startsWith('#') || (/^[a-z][a-z0-9+.-]*:/i.test(srcVal) && !/^https?:/i.test(srcVal))) {
        console.error(`[CSP] Invalid <script src="${srcVal}"> in ${rel}`);
        errors++;
      } else {
        checkedRefs++;
        const res = checkSameOriginTarget(srcVal, baseUrl, rel, 'CSP');
        if (!res.sameOrigin) {
          console.error(`[CSP] Cross-origin <script src="${srcVal}"> disallowed in ${rel}`);
          errors++;
        }
      }
      return '';
    }
    const isStrictJsonLd = attrs.length === 1
      && attrs[0].name === 'type'
      && attrs[0].value.toLowerCase() === 'application/ld+json';
    if (!isStrictJsonLd) {
      console.error(`[CSP] Inline <script> tag without strict type="application/ld+json" found in ${rel}`);
      errors++;
      return '';
    }
    const trimmed = body.trim();
    if (!trimmed) {
      console.error(`[JSON-LD] Empty JSON-LD block in ${rel}`);
      errors++;
      return '';
    }
    if (/<\/script|<!--/i.test(trimmed)) {
      console.error(`[JSON-LD] Unsafe sequence inside JSON-LD block in ${rel}`);
      errors++;
      return '';
    }
    try {
      const parsed = JSON.parse(trimmed);
      validateJsonLdNode(parsed, rel, baseUrl, true);
      if (rel === 'projects/tsektxt.html' && parsed && parsed['@type'] === 'ScholarlyArticle') {
        tsektxtJsonLdAuthors = Array.isArray(parsed.author)
          ? parsed.author.map((a) => (a && typeof a === 'object' ? a.name : null))
          : null;
      }
      pageJsonLdCount++;
      jsonLdCount++;
    } catch (err) {
      console.error(`[JSON-LD] Invalid JSON in ${rel}: ${err.message}`);
      errors++;
    }
    return '';
  });

  if (/<script\b/i.test(markupOnly)) {
    console.error(`[CSP] Unclosed <script> element in ${rel}`);
    errors++;
  }
  if (/<style\b/i.test(markupOnly)) {
    console.error(`[CSP] Inline <style> element found in ${rel}`);
    errors++;
  }

  // Pass 2: inspect opening tags in non-script markup
  const tagRe = /<([a-zA-Z][a-zA-Z0-9:-]*)(\s[^>]*)?>/g;
  let tm;
  while ((tm = tagRe.exec(markupOnly)) !== null) {
    const tag = tm[1].toLowerCase();
    const attrs = parseAttrs(tm[2] || '');

    for (const attr of attrs) {
      if (attr.name === 'style') {
        console.error(`[CSP] Inline style attribute found on <${tag}> in ${rel}`);
        errors++;
      }
      if (/^on[a-z]+$/i.test(attr.name)) {
        console.error(`[CSP] Inline event handler (${attr.name}) found on <${tag}> in ${rel}`);
        errors++;
      }
    }

    if (tag === 'meta') {
      const prop = getAttr(attrs, 'property');
      const name = getAttr(attrs, 'name');
      const content = getAttr(attrs, 'content');
      if (prop && content !== null) {
        if (!metaByProp.has(prop)) metaByProp.set(prop, []);
        metaByProp.get(prop).push(content);
      }
      if (name && content !== null) {
        if (!metaByName.has(name)) metaByName.set(name, []);
        metaByName.get(name).push(content);
      }
    }

    if (tag === 'link') {
      const relAttr = getAttr(attrs, 'rel');
      const hrefAttr = getAttr(attrs, 'href');
      if (relAttr && hrefAttr !== null) {
        const relTokens = relAttr.toLowerCase().trim().split(/\s+/);
        if (relTokens.includes('canonical')) {
          canonicals.push(hrefAttr);
        }
      }
    }

    for (const attr of attrs) {
      if (attr.name !== 'href' && attr.name !== 'src') continue;
      const val = attr.value.trim();
      if (!val || val.startsWith('mailto:') || val.startsWith('data:') || val.startsWith('#')) continue;
      if (/^javascript:/i.test(val)) {
        console.error(`[CSP] Disallowed javascript: URL "${val}" on <${tag}> in ${rel}`);
        errors++;
        continue;
      }
      const target = resolveSameOriginFile(val, baseUrl);
      if (target.invalid) {
        console.error(`[LINK] Invalid URL "${val}" in ${rel}`);
        errors++;
        continue;
      }
      if (target.sameOrigin) {
        checkedRefs++;
        if (!isRegularFile(target.resolved)) {
          console.error(`[LINK] Missing local file for "${val}" in ${rel}`);
          errors++;
        }
      }
    }
  }

  // Pass 3: page-level assertions
  if (pageJsonLdCount === 0) {
    console.error(`[JSON-LD] Missing JSON-LD block in ${rel}`);
    errors++;
  }

  const canonicalUrl = canonicals.length === 1 ? canonicals[0] : null;
  if (!canonicalUrl || !isValidAbsHttpsUrl(canonicalUrl)) {
    console.error(`[META] Missing or invalid single canonical ${SITE_ORIGIN}/... URL in ${rel}`);
    errors++;
  } else {
    const res = checkSameOriginTarget(canonicalUrl, baseUrl, rel, 'META');
    if (!res.sameOrigin) {
      console.error(`[META] Canonical URL "${canonicalUrl}" is not on ${SITE_ORIGIN} in ${rel}`);
      errors++;
    }
  }

  const getFirstProp = (k) => (metaByProp.get(k) || [null])[0];
  const getFirstName = (k) => (metaByName.get(k) || [null])[0];

  const requiredOg = ['og:type', 'og:site_name', 'og:url', 'og:title', 'og:description', 'og:image', 'og:image:alt'];
  for (const prop of requiredOg) {
    const val = getFirstProp(prop);
    if (!val || !val.trim()) {
      console.error(`[META] Missing meta property="${prop}" in ${rel}`);
      errors++;
    } else if (prop === 'og:url' && canonicalUrl && val !== canonicalUrl) {
      console.error(`[META] og:url ("${val}") does not match canonical ("${canonicalUrl}") in ${rel}`);
      errors++;
    } else if (prop === 'og:image') {
      if (!isValidAbsHttpsUrl(val)) {
        console.error(`[META] og:image must be a valid absolute https:// URL ("${val}") in ${rel}`);
        errors++;
      } else {
        checkSameOriginTarget(val, baseUrl, rel, 'META');
      }
    }
  }

  const ogType = getFirstProp('og:type');
  if (ogType === 'article') {
    const articleAuthor = getFirstProp('article:author');
    if (!articleAuthor || !articleAuthor.trim()) {
      console.error(`[META] og:type="article" requires article:author in ${rel}`);
      errors++;
    }
  } else if (ogType === 'profile') {
    for (const pk of ['profile:first_name', 'profile:last_name', 'profile:username']) {
      const pv = getFirstProp(pk);
      if (!pv || !pv.trim()) {
        console.error(`[META] og:type="profile" requires ${pk} in ${rel}`);
        errors++;
      }
    }
  }

  const requiredTwitter = ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:alt'];
  for (const name of requiredTwitter) {
    const val = getFirstName(name);
    if (!val || !val.trim()) {
      console.error(`[META] Missing meta name="${name}" in ${rel}`);
      errors++;
    } else if (name === 'twitter:image') {
      if (!isValidAbsHttpsUrl(val)) {
        console.error(`[META] twitter:image must be a valid absolute https:// URL ("${val}") in ${rel}`);
        errors++;
      } else {
        checkSameOriginTarget(val, baseUrl, rel, 'META');
      }
    }
  }

  if (CITATION_PAGES.has(rel)) {
    for (const name of ['citation_title', 'citation_author', 'citation_publication_date', 'citation_public_url']) {
      const vals = metaByName.get(name) || [];
      if (vals.length === 0 || !vals[0].trim()) {
        console.error(`[CITATION] Missing meta name="${name}" in ${rel}`);
        errors++;
      } else if (name === 'citation_public_url' && canonicalUrl && vals[0] !== canonicalUrl) {
        console.error(`[CITATION] citation_public_url ("${vals[0]}") does not match canonical ("${canonicalUrl}") in ${rel}`);
        errors++;
      } else if (name === 'citation_publication_date' && !isValidSlashDate(vals[0])) {
        console.error(`[CITATION] Invalid citation_publication_date ("${vals[0]}", expected YYYY/MM/DD) in ${rel}`);
        errors++;
      }
    }
    if (rel === 'projects/tsektxt.html') {
      const authors = metaByName.get('citation_author') || [];
      if (JSON.stringify(authors) !== JSON.stringify(TSEKTXT_AUTHORS)) {
        console.error(`[CITATION] TsekTxt citation_author list mismatch: ${JSON.stringify(authors)}`);
        errors++;
      }
      if (!tsektxtJsonLdAuthors || JSON.stringify(tsektxtJsonLdAuthors) !== JSON.stringify(TSEKTXT_AUTHORS)) {
        console.error(`[CITATION] TsekTxt JSON-LD author list mismatch: ${JSON.stringify(tsektxtJsonLdAuthors)}`);
        errors++;
      }
      const appendixMatch = /<dt>\s*Authors\s*<\/dt>\s*<dd>([\s\S]*?)<\/dd>/i.exec(markupOnly);
      const appendixText = appendixMatch ? appendixMatch[1].trim() : '';
      if (!appendixText.startsWith(TSEKTXT_AUTHORS.join(', '))) {
        console.error('[CITATION] TsekTxt Appendix author list does not match expected ordered authors');
        errors++;
      }
      if (metaByName.has('citation_pdf_url') || metaByName.has('citation_doi')) {
        console.error('[CITATION] Unexpected citation_pdf_url or citation_doi on projects/tsektxt.html');
        errors++;
      }
    }
  }
}

// 4. Verify sitemap.xml URLs correspond to existing regular files
const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
const locRe = /<loc>https:\/\/hansjio\.dev\/([^<]*)<\/loc>/g;
let sm;
let sitemapCount = 0;
while ((sm = locRe.exec(sitemap)) !== null) {
  sitemapCount++;
  const relPath = sm[1] || 'index.html';
  if (!isRegularFile(path.join(ROOT, relPath))) {
    console.error(`[SITEMAP] Missing file for URL: ${relPath}`);
    errors++;
  }
}

// 5. Verify llms.txt exists, is non-empty, and all Markdown links/fragments resolve locally
const llmsPath = path.join(ROOT, 'llms.txt');
if (!isRegularFile(llmsPath)) {
  console.error('[LLMS] Missing llms.txt at repository root');
  errors++;
} else {
  const llmsText = fs.readFileSync(llmsPath, 'utf8');
  if (!llmsText.trim()) {
    console.error('[LLMS] llms.txt is empty');
    errors++;
  } else {
    const mdLinkRe = /\[[^\]]+\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
    let lm;
    while ((lm = mdLinkRe.exec(llmsText)) !== null) {
      llmsLinkCount++;
      const url = lm[1] || lm[2];
      checkSameOriginTarget(url, `${SITE_ORIGIN}/`, 'llms.txt', 'LLMS', true);
    }
    if (llmsLinkCount === 0) {
      console.error('[LLMS] llms.txt contains no Markdown links');
      errors++;
    }
  }
}

if (errors > 0) {
  console.error(`\nFAILED: ${errors} error(s) across ${allTextFiles.length} text files.`);
  process.exit(1);
}

console.log(
  `PASS: ${allTextFiles.length} text files (${htmlFiles.length} HTML), ${checkedRefs} internal refs, ${sitemapCount} sitemap URLs, ${jsonLdCount} JSON-LD blocks, ${llmsLinkCount} llms.txt links, ${compiledPrivate.length} private denylist terms, 0 CSP violations, 0 forbidden hits.`
);
