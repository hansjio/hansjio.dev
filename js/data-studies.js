(function () {
  var switcher = document.getElementById('study-switcher');
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.study-tab'));
  var panels = Array.prototype.slice.call(document.querySelectorAll('.study-panel'));
  var moreWrap = document.getElementById('studies-more-wrap');
  var allBtn = document.getElementById('studies-show-all');
  if (!tabs.length || !panels.length) return;

  if (switcher) switcher.hidden = false;

  // When the archive grows past VISIBLE_LIMIT entries, collapse older items
  // in the left list behind an expand toggle while keeping the right pane to 1 study.
  var VISIBLE_LIMIT = 5;
  var listExpanded = false;

  function updateListVisibility() {
    var hasOverflow = tabs.length > VISIBLE_LIMIT;
    if (moreWrap) moreWrap.hidden = !hasOverflow;
    if (!hasOverflow) return;

    tabs.forEach(function (tab, i) {
      tab.hidden = !listExpanded && i >= VISIBLE_LIMIT;
    });
    if (!listExpanded) {
      var selectedHidden = tabs.some(function (tab) {
        return tab.getAttribute('aria-selected') === 'true' && tab.hidden;
      });
      if (selectedHidden) {
        selectStudy(tabs[0].getAttribute('aria-controls'), true);
      }
    }
    if (allBtn) {
      allBtn.setAttribute('aria-expanded', listExpanded ? 'true' : 'false');
      allBtn.textContent = listExpanded
        ? 'Show fewer studies'
        : 'Show all ' + tabs.length + ' studies';
    }
  }

  function visibleTabs() {
    return tabs.filter(function (tab) { return !tab.hidden; });
  }

  function selectStudy(id, updateHash) {
    var targetIdx = tabs.findIndex(function (tab) {
      return tab.getAttribute('aria-controls') === id;
    });
    if (targetIdx >= VISIBLE_LIMIT && !listExpanded) {
      listExpanded = true;
      updateListVisibility();
    }

    tabs.forEach(function (tab) {
      var active = tab.getAttribute('aria-controls') === id;
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.setAttribute('tabindex', active ? '0' : '-1');
    });
    panels.forEach(function (panel) {
      panel.hidden = panel.id !== id;
    });
    if (updateHash && window.history && window.history.replaceState) {
      window.history.replaceState(null, '', '#' + id);
    }
  }

  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      selectStudy(tab.getAttribute('aria-controls'), true);
    });
    tab.addEventListener('keydown', function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var shown = visibleTabs();
      var idx = shown.indexOf(tab);
      if (idx === -1) return;
      var nextIdx = null;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (idx + 1) % shown.length;
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = (idx - 1 + shown.length) % shown.length;
      if (e.key === 'Home') nextIdx = 0;
      if (e.key === 'End') nextIdx = shown.length - 1;
      if (nextIdx !== null) {
        e.preventDefault();
        shown[nextIdx].focus();
        selectStudy(shown[nextIdx].getAttribute('aria-controls'), true);
      }
    });
  });

  if (allBtn) {
    allBtn.addEventListener('click', function () {
      listExpanded = !listExpanded;
      updateListVisibility();
    });
  }

  updateListVisibility();

  var initialHash = window.location.hash ? window.location.hash.slice(1) : '';
  var validIds = panels.map(function (p) { return p.id; });
  if (validIds.indexOf(initialHash) !== -1) {
    selectStudy(initialHash, false);
  } else {
    selectStudy(validIds[0], false);
  }

  window.addEventListener('hashchange', function () {
    var h = window.location.hash ? window.location.hash.slice(1) : '';
    if (validIds.indexOf(h) !== -1) selectStudy(h, false);
  });
})();
