(function () {
  var gate = document.getElementById('startup-gate');
  if (!gate) return;

  var wordEl = document.getElementById('gate-word');
  var whyEl = document.getElementById('gate-why');
  var localIdEl = document.getElementById('local-id');
  var brokerStopEl = document.getElementById('broker-stop');

  var scenarios = {
    match: {
      word: 'Armed.',
      why: 'The permanent order ID matches, the linked type-2 stop is active at the broker, and the daily loss cap is saved atomically.',
      localId: '1840027902',
      brokerStop: '40 @ 112.00, type 2'
    },
    id: {
      word: 'Halt.',
      why: 'The locally saved permId is actually a temporary session orderId (412). Session IDs can repeat across restarts, so the match cannot be proven.',
      localId: '412',
      brokerStop: '40 @ 112.00, type 2'
    },
    stop: {
      word: 'Halt.',
      why: 'The buy order matches, but the broker shows no linked type-2 stop protecting the 40 open shares.',
      localId: '1840027902',
      brokerStop: 'none'
    }
  };

  gate.addEventListener('change', function (e) {
    if (!e.target || e.target.name !== 'gate-case') return;
    var key = e.target.value;
    var c = scenarios[key];
    if (!c) return;
    gate.dataset.case = key;
    if (wordEl) wordEl.textContent = c.word;
    if (whyEl) whyEl.textContent = c.why;
    if (localIdEl) {
      localIdEl.textContent = c.localId;
      localIdEl.className = key === 'id' ? 'off' : '';
    }
    if (brokerStopEl) {
      brokerStopEl.textContent = c.brokerStop;
      brokerStopEl.className = key === 'stop' ? 'off' : '';
    }
  });
})();
