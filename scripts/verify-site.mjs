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
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname.length > 0;
  } catch {
    return false;
  }
}

function parseTagAttrs(html, startPos) {
  const attrs = [];
  let i = startPos;
  const len = html.length;
  let selfClosing = false;
  while (i < len) {
    while (i < len && /[\s/]/.test(html[i])) {
      if (html[i] === '/' && html[i + 1] === '>') {
        selfClosing = true;
        return { attrs, end: i + 2, selfClosing };
      }
      i++;
    }
    if (i >= len) break;
    if (html[i] === '>') {
      return { attrs, end: i + 1, selfClosing };
    }
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(html[i])) i++;
    const name = html.slice(nameStart, i).toLowerCase();
    while (i < len && /\s/.test(html[i])) i++;
    let value = '';
    let hasValue = false;
    if (html[i] === '=') {
      hasValue = true;
      i++;
      while (i < len && /\s/.test(html[i])) i++;
      if (html[i] === '"' || html[i] === "'") {
        const quote = html[i++];
        const valStart = i;
        while (i < len && html[i] !== quote) i++;
        value = html.slice(valStart, i);
        if (i < len) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(html[i])) i++;
        value = html.slice(valStart, i);
      }
    }
    if (name) attrs.push({ name, value, hasValue });
  }
  return { attrs, end: len, selfClosing, unclosed: true };
}

function tokenizeHtml(html) {
  const tokens = [];
  let i = 0;
  const len = html.length;
  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (html[lt + 1] === '/') {
      const m = /^<\/([a-zA-Z][a-zA-Z0-9:-]*)\s*>/.exec(html.slice(lt));
      if (m) {
        tokens.push({ kind: 'close', name: m[1].toLowerCase(), start: lt, end: lt + m[0].length });
        i = lt + m[0].length;
      } else {
        i = lt + 1;
      }
      continue;
    }
    const nameMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)(?=[\s/>])/.exec(html.slice(lt));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const tagName = nameMatch[1].toLowerCase();
    const { attrs, end, selfClosing, unclosed } = parseTagAttrs(html, lt + nameMatch[0].length);
    if (tagName === 'script' || tagName === 'style') {
      if (unclosed) {
        tokens.push({ kind: 'raw', name: tagName, attrs, body: '', unclosed: true });
        break;
      }
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'ig');
      closeRe.lastIndex = end;
      const cm = closeRe.exec(html);
      if (!cm) {
        tokens.push({ kind: 'raw', name: tagName, attrs, body: html.slice(end), unclosed: true });
        break;
      }
      tokens.push({ kind: 'raw', name: tagName, attrs, body: html.slice(end, cm.index), unclosed: false });
      i = cm.index + cm[0].length;
      continue;
    }
    tokens.push({ kind: 'open', name: tagName, attrs, selfClosing, start: lt, end });
    i = end;
  }
  return tokens;
}

function getAttr(attrs, name) {
  const hit = attrs.find((a) => a.name === name);
  return hit ? hit.value : null;
}

function extractElementIds(htmlFilePath) {
  const html = fs.readFileSync(htmlFilePath, 'utf8');
  const ids = new Set();
  for (const tok of tokenizeHtml(html)) {
    if (tok.kind === 'open' || tok.kind === 'raw') {
      const id = getAttr(tok.attrs, 'id');
      if (id) ids.add(id);
    }
  }
  return ids;
}

function resolveSameOriginFile(rawUrl, baseUrl) {
  let u;
  try {
    u = new URL(rawUrl, baseUrl);
  } catch {
    return null;
  }
  if (u.origin !== SITE_ORIGIN) return null;
  const decodedPath = decodeURIComponent(u.pathname);
  const relPath = decodedPath.replace(/^\/+/, '') || 'index.html';
  const resolved = path.resolve(ROOT, relPath);
  const fragment = u.hash ? decodeURIComponent(u.hash.slice(1)) : null;
  return { resolved, fragment, url: u };
}

function checkSameOriginTarget(rawUrl, baseUrl, sourceLabel, errorTag, checkFragment = false) {
  const target = resolveSameOriginFile(rawUrl, baseUrl);
  if (!target) return { sameOrigin: false, ok: false };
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
  const hasType = '@type' in node;
  const hasGraph = '@graph' in node;
  if (hasType) {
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
  if (hasGraph) {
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
    if (Array.isArray(v)) {
      for (const item of v) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          validateJsonLdNode(item, rel, baseUrl, false);
        }
      }
    } else if (v && typeof v === 'object') {
      validateJsonLdNode(v, rel, baseUrl, false);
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
  const baseUrl = pageUrlForRel(rel);
  const rawContent = fs.readFileSync(file, 'utf8');
  const tokens = tokenizeHtml(rawContent);

  const metaByProp = new Map();
  const metaByName = new Map();
  const canonicals = [];
  let pageJsonLdCount = 0;
  let tsektxtJsonLdAuthors = null;

  for (const tok of tokens) {
    if (tok.kind === 'close') {
      if (tok.name === 'script' || tok.name === 'style') {
        console.error(`[CSP] Unexpected stray </${tok.name}> closing tag in ${rel}`);
        errors++;
      }
      continue;
    }

    // Check style / on* attrs on all open and raw elements
    for (const attr of tok.attrs) {
      if (attr.name === 'style') {
        console.error(`[CSP] Inline style attribute found on <${tok.name}> in ${rel}`);
        errors++;
      }
      if (/^on[a-z]+$/.test(attr.name)) {
        console.error(`[CSP] Inline event handler (${attr.name}) found on <${tok.name}> in ${rel}`);
        errors++;
      }
    }

    if (tok.kind === 'raw' && tok.name === 'style') {
      console.error(`[CSP] Inline <style> element found in ${rel}`);
      errors++;
      continue;
    }

    if (tok.kind === 'raw' && tok.name === 'script') {
      if (tok.unclosed) {
        console.error(`[CSP] Unclosed <script> element in ${rel}`);
        errors++;
        continue;
      }
      const srcAttr = tok.attrs.find((a) => a.name === 'src');
      if (srcAttr) {
        if (tok.body.trim().length > 0) {
          console.error(`[CSP] External <script src> has non-empty inline body in ${rel}`);
          errors++;
        }
        const srcVal = srcAttr.value.trim();
        if (!srcVal || srcVal.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(srcVal) && !/^https?:/i.test(srcVal)) {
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
        continue;
      }
      const isStrictJsonLd = tok.attrs.length === 1
        && tok.attrs[0].name === 'type'
        && tok.attrs[0].value.toLowerCase() === 'application/ld+json';
      if (!isStrictJsonLd) {
        console.error(`[CSP] Inline <script> tag without strict type="application/ld+json" found in ${rel}`);
        errors++;
        continue;
      }
      const trimmed = tok.body.trim();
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
        validateJsonLdNode(parsed, rel, baseUrl, true);
        if (rel === 'projects/tsektxt.html') {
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
      continue;
    }

    if (tok.name === 'meta') {
      const prop = getAttr(tok.attrs, 'property');
      const name = getAttr(tok.attrs, 'name');
      const content = getAttr(tok.attrs, 'content');
      if (prop && content !== null) {
        if (!metaByProp.has(prop)) metaByProp.set(prop, []);
        metaByProp.get(prop).push(content);
      }
      if (name && content !== null) {
        if (!metaByName.has(name)) metaByName.set(name, []);
        metaByName.get(name).push(content);
      }
    }

    if (tok.name === 'link') {
      const relAttr = getAttr(tok.attrs, 'rel');
      const hrefAttr = getAttr(tok.attrs, 'href');
      if (relAttr && hrefAttr !== null) {
        const relTokens = relAttr.toLowerCase().trim().split(/\s+/);
        if (relTokens.includes('canonical')) {
          canonicals.push(hrefAttr);
        }
      }
    }

    // Check href / src attributes on non-script elements
    for (const attr of tok.attrs) {
      if (attr.name === 'href' || attr.name === 'src') {
        const val = attr.value.trim();
        if (!val || val.startsWith('mailto:') || val.startsWith('data:') || val.startsWith('#')) continue;
        let parsed;
        try {
          parsed = new URL(val, baseUrl);
        } catch {
          console.error(`[LINK] Invalid URL "${val}" in ${rel}`);
          errors++;
          continue;
        }
        if (parsed.origin === SITE_ORIGIN) {
          checkedRefs++;
          checkSameOriginTarget(val, baseUrl, rel, 'LINK');
        }
      }
    }
  }

  if (pageJsonLdCount === 0) {
    console.error(`[JSON-LD] Missing JSON-LD block in ${rel}`);
    errors++;
  }

  // Canonical checks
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
      if (!tsektxtJsonLdAuthors || JSON.stringify(tsektxtJsonLdAuthors) !== JSON.stringify(TSEKTXT_AUTHORS)) {
        console.error(`[CITATION] TsekTxt JSON-LD author list mismatch: ${JSON.stringify(tsektxtJsonLdAuthors)}`);
        errors++;
      }
      const appendixMatch = /<dt>\s*Authors\s*<\/dt>\s*<dd>([\s\S]*?)<\/dd>/i.exec(rawContent);
      const appendixText = appendixMatch ? appendixMatch[1] : '';
      let prevIdx = -1;
      for (const author of TSEKTXT_AUTHORS) {
        const idx = appendixText.indexOf(author);
        if (idx === -1 || idx < prevIdx) {
          console.error(`[CITATION] TsekTxt Appendix author order missing/mismatched for "${author}"`);
          errors++;
          break;
        }
        prevIdx = idx;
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
    const mdLinkRe = /\[[^\]]+\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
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
