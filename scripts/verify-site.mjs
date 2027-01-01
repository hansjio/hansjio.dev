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

function stripHtmlComments(html) {
  return html.replace(/<!--[\s\S]*?-->/g, '');
}

function parseAttributes(raw) {
  const attrs = [];
  const attrRe = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = attrRe.exec(raw)) !== null) {
    const name = m[1].toLowerCase();
    const value = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
    const hasValue = m[2] !== undefined || m[3] !== undefined || m[4] !== undefined;
    attrs.push({ name, value, hasValue });
  }
  return attrs;
}

function getAttr(attrs, name) {
  const hit = attrs.find((a) => a.name === name);
  return hit ? hit.value : null;
}

function parseStartTags(htmlNoComments) {
  const tags = [];
  const tagRe = /<([a-zA-Z][a-zA-Z0-9:-]*)(\s+(?:"[^"]*"|'[^']*'|[^'">])*)?\s*\/?>/g;
  let m;
  while ((m = tagRe.exec(htmlNoComments)) !== null) {
    tags.push({
      name: m[1].toLowerCase(),
      rawAttrs: m[2] || '',
      attrs: parseAttributes(m[2] || ''),
      index: m.index,
      end: tagRe.lastIndex
    });
  }
  return tags;
}

function extractElementIds(htmlFilePath) {
  const html = stripHtmlComments(fs.readFileSync(htmlFilePath, 'utf8'));
  const ids = new Set();
  for (const tag of parseStartTags(html)) {
    const id = getAttr(tag.attrs, 'id');
    if (id) ids.add(id);
  }
  return ids;
}

function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveLocalTarget(rawUrl, baseDir) {
  if (rawUrl.startsWith('mailto:') || rawUrl.startsWith('data:') || rawUrl.startsWith('#')) {
    return null;
  }
  let clean;
  let fragment = null;
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
    if (!rawUrl.startsWith(`${SITE_ORIGIN}/`)) return null;
    const afterOrigin = rawUrl.slice(`${SITE_ORIGIN}/`.length);
    const hashIdx = afterOrigin.indexOf('#');
    const pathPart = (hashIdx >= 0 ? afterOrigin.slice(0, hashIdx) : afterOrigin).split('?')[0];
    fragment = hashIdx >= 0 ? afterOrigin.slice(hashIdx + 1) : null;
    clean = pathPart || 'index.html';
    return { resolved: path.resolve(ROOT, clean), fragment, sameOrigin: true };
  }
  const hashIdx = rawUrl.indexOf('#');
  const pathPart = (hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl).split('?')[0];
  fragment = hashIdx >= 0 ? rawUrl.slice(hashIdx + 1) : null;
  if (!pathPart) return null;
  const resolved = pathPart.startsWith('/')
    ? path.resolve(ROOT, pathPart.slice(1) || 'index.html')
    : path.resolve(baseDir, pathPart);
  return { resolved, fragment, sameOrigin: true };
}

function checkLocalRef(rawUrl, baseDir, sourceLabel, errorTag, checkFragment = false) {
  const target = resolveLocalTarget(rawUrl, baseDir);
  if (!target) return false;
  if (!isRegularFile(target.resolved)) {
    console.error(`[${errorTag}] Missing local file for "${rawUrl}" in ${sourceLabel}`);
    errors++;
    return false;
  }
  if (checkFragment && target.fragment && path.extname(target.resolved).toLowerCase() === '.html') {
    const ids = extractElementIds(target.resolved);
    if (!ids.has(target.fragment)) {
      console.error(`[${errorTag}] Missing HTML fragment "#${target.fragment}" in "${rawUrl}" referenced from ${sourceLabel}`);
      errors++;
      return false;
    }
  }
  return true;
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

function validateJsonLdNode(node, rel, isRoot = false) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    console.error(`[JSON-LD] Expected object node in ${rel}`);
    errors++;
    return;
  }
  if (isRoot && node['@context'] !== 'https://schema.org') {
    console.error(`[JSON-LD] Invalid @context in ${rel}: ${String(node['@context'])}`);
    errors++;
  }
  const hasType = '@type' in node;
  const hasGraph = Array.isArray(node['@graph']);
  if (hasType) {
    const t = node['@type'];
    const validType = (typeof t === 'string' && t.trim().length > 0)
      || (Array.isArray(t) && t.length > 0 && t.every((x) => typeof x === 'string' && x.trim().length > 0));
    if (!validType) {
      console.error(`[JSON-LD] Invalid @type value (${JSON.stringify(t)}) in ${rel}`);
      errors++;
    }
  } else if (isRoot) {
    if (!hasGraph || node['@graph'].length === 0) {
      console.error(`[JSON-LD] Root node missing @type or non-empty @graph in ${rel}`);
      errors++;
    }
  }
  if (hasGraph) {
    for (const item of node['@graph']) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || !('@type' in item)) {
        console.error(`[JSON-LD] Invalid @graph member in ${rel}`);
        errors++;
      } else {
        validateJsonLdNode(item, rel, false);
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
        if (typeof u === 'string' && u.startsWith(`${SITE_ORIGIN}/`)) {
          checkLocalRef(u, ROOT, rel, 'JSON-LD');
        }
      }
    }
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === '@context' || k === '@graph' || k === 'sameAs') continue;
    if (Array.isArray(v)) {
      for (const item of v) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          validateJsonLdNode(item, rel, false);
        }
      }
    } else if (v && typeof v === 'object') {
      validateJsonLdNode(v, rel, false);
    }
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

// 3. HTML strict-CSP + metadata + JSON-LD + internal link/asset checks
for (const file of htmlFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const baseDir = path.dirname(file);
  const rawContent = fs.readFileSync(file, 'utf8');
  const noComments = stripHtmlComments(rawContent);
  const tags = parseStartTags(noComments);

  const metaByProp = new Map();
  const metaByName = new Map();
  const canonicals = [];
  let pageJsonLdCount = 0;
  let tsektxtJsonLdAuthors = null;

  for (const tag of tags) {
    if (tag.name === 'style') {
      console.error(`[CSP] Inline <style> element found in ${rel}`);
      errors++;
    }
    for (const attr of tag.attrs) {
      if (attr.name === 'style') {
        console.error(`[CSP] Inline style attribute found on <${tag.name}> in ${rel}`);
        errors++;
      }
      if (/^on[a-z]+$/.test(attr.name)) {
        console.error(`[CSP] Inline event handler (${attr.name}) found on <${tag.name}> in ${rel}`);
        errors++;
      }
    }

    if (tag.name === 'meta') {
      const prop = getAttr(tag.attrs, 'property');
      const name = getAttr(tag.attrs, 'name');
      const content = getAttr(tag.attrs, 'content');
      if (prop && content !== null) {
        if (!metaByProp.has(prop)) metaByProp.set(prop, []);
        metaByProp.get(prop).push(content);
      }
      if (name && content !== null) {
        if (!metaByName.has(name)) metaByName.set(name, []);
        metaByName.get(name).push(content);
      }
    }

    if (tag.name === 'link') {
      const relAttr = getAttr(tag.attrs, 'rel');
      const hrefAttr = getAttr(tag.attrs, 'href');
      if (relAttr && relAttr.toLowerCase() === 'canonical' && hrefAttr !== null) {
        canonicals.push(hrefAttr);
      }
    }

    // Check href / src attributes on all elements
    for (const attr of tag.attrs) {
      if (attr.name === 'href' || attr.name === 'src') {
        const val = attr.value;
        if (!val || val.startsWith('mailto:') || val.startsWith('data:') || val.startsWith('#')) continue;
        if (val.startsWith('http://') || val.startsWith('https://')) {
          if (val.startsWith(`${SITE_ORIGIN}/`)) {
            checkedRefs++;
            checkLocalRef(val, baseDir, rel, 'LINK');
          } else if (tag.name === 'script' && attr.name === 'src') {
            console.error(`[CSP] External cross-origin <script src="${val}"> disallowed in ${rel}`);
            errors++;
          }
          continue;
        }
        checkedRefs++;
        checkLocalRef(val, baseDir, rel, 'LINK');
      }
    }
  }

  // Strict <script> inspection allowing flexible whitespace in </script >
  const scriptBlockRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let sm;
  let scriptTagCount = 0;
  while ((sm = scriptBlockRe.exec(noComments)) !== null) {
    scriptTagCount++;
    const attrs = parseAttributes(sm[1]);
    const body = sm[2];
    const srcAttr = attrs.find((a) => a.name === 'src');
    if (srcAttr) {
      if (body.trim().length > 0) {
        console.error(`[CSP] External <script src> has non-empty inline body in ${rel}`);
        errors++;
      }
      if (!srcAttr.value) {
        console.error(`[CSP] Empty <script src> in ${rel}`);
        errors++;
      }
      continue;
    }
    const isStrictJsonLd = attrs.length === 1
      && attrs[0].name === 'type'
      && attrs[0].value.toLowerCase() === 'application/ld+json';
    if (!isStrictJsonLd) {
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
      validateJsonLdNode(parsed, rel, true);
      if (rel === 'projects/tsektxt.html' && Array.isArray(parsed.author)) {
        tsektxtJsonLdAuthors = parsed.author.map((a) => (a && typeof a === 'object' ? a.name : null));
      }
      pageJsonLdCount++;
      jsonLdCount++;
    } catch (err) {
      console.error(`[JSON-LD] Invalid JSON in ${rel}: ${err.message}`);
      errors++;
    }
  }
  const openScriptCount = tags.filter((t) => t.name === 'script').length;
  if (openScriptCount !== scriptTagCount) {
    console.error(`[CSP] Unmatched or malformed <script> tag count (${openScriptCount} open vs ${scriptTagCount} closed) in ${rel}`);
    errors++;
  }
  if (pageJsonLdCount === 0) {
    console.error(`[JSON-LD] Missing JSON-LD block in ${rel}`);
    errors++;
  }

  // Canonical checks
  const canonicalUrl = canonicals.length === 1 ? canonicals[0] : null;
  if (!canonicalUrl || !canonicalUrl.startsWith(`${SITE_ORIGIN}/`)) {
    console.error(`[META] Missing or invalid single canonical ${SITE_ORIGIN}/... URL in ${rel}`);
    errors++;
  } else {
    checkLocalRef(canonicalUrl, baseDir, rel, 'META');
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
      if (!val.startsWith('https://')) {
        console.error(`[META] og:image must be an absolute https:// URL ("${val}") in ${rel}`);
        errors++;
      } else {
        checkLocalRef(val, baseDir, rel, 'META');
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
      if (!val.startsWith('https://')) {
        console.error(`[META] twitter:image must be an absolute https:// URL ("${val}") in ${rel}`);
        errors++;
      } else {
        checkLocalRef(val, baseDir, rel, 'META');
      }
    }
  }

  // Citation meta checks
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
      if (tsektxtJsonLdAuthors && JSON.stringify(tsektxtJsonLdAuthors) !== JSON.stringify(TSEKTXT_AUTHORS)) {
        console.error(`[CITATION] TsekTxt JSON-LD author list mismatch: ${JSON.stringify(tsektxtJsonLdAuthors)}`);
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

// 5. Verify llms.txt exists, is non-empty, and all links/fragments resolve locally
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
    const mdLinkRe = /\[[^\]]+\]\(([^)\s]+)\)/g;
    let lm;
    while ((lm = mdLinkRe.exec(llmsText)) !== null) {
      llmsLinkCount++;
      const url = lm[1];
      if (url.startsWith(`${SITE_ORIGIN}/`) || (!url.startsWith('http://') && !url.startsWith('https://'))) {
        checkLocalRef(url, ROOT, 'llms.txt', 'LLMS', true);
      }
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
