(function () {
  var root = document.documentElement;
  var btn = document.getElementById('theme-toggle');
  var lbl = document.getElementById('theme-label');
  var themeTimer = null;

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function sync() {
    if (!btn) return;
    var dark = root.dataset.theme === 'dark';
    btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    if (lbl) lbl.textContent = dark ? 'Light' : 'Dark';
  }

  if (btn) {
    btn.addEventListener('click', function () {
      var next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      if (!prefersReducedMotion()) {
        root.classList.add('theme-switching');
        if (themeTimer) clearTimeout(themeTimer);
        themeTimer = setTimeout(function () {
          root.classList.remove('theme-switching');
        }, 320);
      }
      root.dataset.theme = next;
      try {
        localStorage.setItem('theme', next);
      } catch (e) {}
      sync();
    });
    sync();
  }

  /* Progressive click-to-copy for mailto links (falls back to native mailto without JS/clipboard) */
  var copyLinks = document.querySelectorAll('[data-copy-email]');
  if (copyLinks.length) {
    var statusEl = document.createElement('span');
    statusEl.className = 'sr-only';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(statusEl);

    Array.prototype.forEach.call(copyLinks, function (el) {
      var original = el.textContent;
      var resetTimer = null;
      el.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        var addr = el.getAttribute('data-copy-email');
        if (!addr || !navigator.clipboard || !navigator.clipboard.writeText) return;
        e.preventDefault();
        navigator.clipboard.writeText(addr).then(function () {
          el.textContent = 'Copied email';
          el.setAttribute('data-copied', 'true');
          statusEl.textContent = 'Copied ' + addr + ' to clipboard.';
          if (resetTimer) clearTimeout(resetTimer);
          resetTimer = setTimeout(function () {
            el.textContent = original;
            el.removeAttribute('data-copied');
            statusEl.textContent = '';
          }, 1800);
        }, function () {
          window.location.href = 'mailto:' + addr;
        });
      });
    });
  }

  function printStamp() {
    var now = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var file = window.location.pathname.replace(/^\//, '').replace(/(^|\/)$/, '$1index.html');
    return 'Printed ' + now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) +
      ' / ' + file.replace(/[^\w./-]/g, '') + ' / hansjioarca.vercel.app';
  }

  /* Stamp the print footer, then expand closed <details> and restore their state afterward */
  window.addEventListener('beforeprint', function () {
    root.style.setProperty('--print-stamp', '"' + printStamp() + '"');
    var closed = document.querySelectorAll('details:not([open])');
    Array.prototype.forEach.call(closed, function (d) {
      d.open = true;
      d.setAttribute('data-print-open', 'true');
    });
  });

  window.addEventListener('afterprint', function () {
    var opened = document.querySelectorAll('details[data-print-open]');
    Array.prototype.forEach.call(opened, function (d) {
      d.open = false;
      d.removeAttribute('data-print-open');
    });
  });
})();
