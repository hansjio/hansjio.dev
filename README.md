# Hans Jio Arca — Personal Publishing Site

Static, zero-framework HTML/CSS/JS site for `hansjio.dev`. It works on desktop, phones, in dark mode, and on A4 paper, and loads nothing from other servers.

## Structure

- `index.html` — Responsive homepage (`1240px` constant shell, 3-link top nav `Home | Notes | About`, one primary sans typeface across all pages): **Projects** on the left, **Notes** and **Data Studies** on the right
- `projects/` — One page per project (`algospectral.html`, `carinderia-pos.html`, `lupong-tagapamayapa.html`, `tsektxt.html`, `bellhop.html`)
- `notes/` — Dated notes (`index.html`, `local-llm-assistants.html`, `tsektxt-reversed-labels.html`, `bellhop-zero-pilot.html`, `household-food-share.html`) + `rss.xml`
- `data-studies.html` — Public-data studies, with a picker (`js/data-studies.js`)
- `about.html` — Background, experience, technical focus, education, campus leadership, and 10 completed credentials
- `assets/images/carinderia/` — Showcase screens with made-up data (`North`, `South`, `Central`)
- `assets/images/llm-assistants/` — Law-assistant screen (cropped, no case records) and sales-assistant screen (made-up branches and sales)
- `assets/images/tsektxt/` — V2 calibration and Phrase Integrated Gradients diagnostic figures

## Local Preview & Verification

```bash
# Serve locally (Python stdlib)
python -m http.server 8000

# Verify JS syntax, internal links, asset references, and strict-CSP hygiene
node scripts/verify-site.mjs
```
