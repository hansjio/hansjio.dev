# Hans Jio Arca — Personal Publishing Site

Static, zero-framework HTML/CSS/JS site for `hansjioarca.vercel.app`. Built to stay readable and fast across desktop, mobile, dark mode, and A4 print with zero external CDN dependencies, zero personal photo galleries, and permanent crawlable URLs for every work write-up, paper, and note.

## Structure

- `index.html` — Responsive homepage (`1240px` constant shell, 3-link top nav `Home | Journal | About`, one primary sans typeface across all pages): **Projects** and a separate **Data Studies** archive section on the left, **Journal** on the right
- `projects/` — Dedicated publishable-article pages (`algospectral.html`, `carinderia-pos.html`, `lupong-tagapamayapa.html`, `tsektxt.html`, `bellhop.html`)
- `notes/` — Dated journal essays with textbook-style inline figures (`index.html`, `tsektxt-reversed-labels.html`, `bellhop-zero-pilot.html`, `household-food-share.html`) + `rss.xml`
- `data-studies.html` — Interactive story-first archive of public-data and modeling studies (`js/data-studies.js`)
- `about.html` — Background, experience, technical focus, education, campus leadership, and 10 completed credentials
- `assets/images/carinderia/` — Scrubbed synthetic showcase screens (`North`, `South`, `Central`)
- `assets/images/tsektxt/` — V2 calibration and Phrase Integrated Gradients diagnostic figures

## Local Preview & Verification

```bash
# Serve locally (Python stdlib)
python -m http.server 8000

# Verify JS syntax, internal links, asset references, and strict-CSP hygiene
node scripts/verify-site.mjs
```
