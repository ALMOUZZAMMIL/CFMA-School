// Small progressive enhancements. Every page works without JavaScript.
(function () {
  'use strict';
  var DETAILS_OK = 'open' in document.createElement('details');

  // Confirm before important or destructive actions: <form data-confirm="...">, <button data-confirm="...">
  // Shown in the portal's own dialog where the browser supports <dialog>, otherwise the browser's confirm.
  var dialogSupported = typeof window.HTMLDialogElement === 'function';
  function askConfirm(msg, onYes) {
    var body = document.body;
    var dlg = document.createElement('dialog');
    dlg.className = 'dialog';
    dlg.setAttribute('aria-labelledby', 'confirm-msg');
    var inner = document.createElement('div');
    inner.className = 'dialog-body';
    var icon = document.createElement('span');
    icon.className = 'dialog-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '!';
    var p = document.createElement('p');
    p.id = 'confirm-msg';
    p.textContent = msg;
    inner.appendChild(icon); inner.appendChild(p);
    var foot = document.createElement('div');
    foot.className = 'dialog-foot';
    var no = document.createElement('button');
    no.type = 'button'; no.className = 'btn'; no.textContent = body.getAttribute('data-confirm-cancel') || 'Cancel';
    var yes = document.createElement('button');
    yes.type = 'button'; yes.className = 'btn btn-primary'; yes.textContent = body.getAttribute('data-confirm-ok') || 'OK';
    foot.appendChild(no); foot.appendChild(yes);
    dlg.appendChild(inner); dlg.appendChild(foot);
    body.appendChild(dlg);
    var done = function () { dlg.close(); dlg.remove(); };
    no.addEventListener('click', done);
    dlg.addEventListener('cancel', function () { setTimeout(function () { if (dlg.isConnected) dlg.remove(); }, 0); });
    yes.addEventListener('click', function () { done(); onYes(); });
    dlg.showModal();
    no.focus();
  }

  document.addEventListener('submit', function (e) {
    var form = e.target;
    var submitter = e.submitter;
    var msg = (submitter && submitter.getAttribute('data-confirm')) || form.getAttribute('data-confirm');
    if (msg && form.dataset.confirmed !== '1') {
      if (!dialogSupported || !form.requestSubmit) {
        if (!window.confirm(msg)) { e.preventDefault(); return; }
      } else {
        e.preventDefault();
        askConfirm(msg, function () {
          form.dataset.confirmed = '1';
          if (submitter && submitter.form === form) form.requestSubmit(submitter); else form.requestSubmit();
          delete form.dataset.confirmed;
        });
        return;
      }
    }
    // Prevent double submission on slow connections (server also rejects duplicates).
    if (form.hasAttribute('data-once')) {
      if (form.dataset.sent) { e.preventDefault(); return; }
      form.dataset.sent = '1';
      // Loading state: <form data-loading> with <button data-loading-text="...">
      if (form.hasAttribute('data-loading')) {
        form.setAttribute('aria-busy', 'true');
        form.querySelectorAll('[data-loading-text]').forEach(function (b) {
          b.dataset.label = b.textContent;
          b.textContent = b.getAttribute('data-loading-text');
        });
      }
      setTimeout(function () {
        form.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
      }, 0);
    }
  });

  try { if (localStorage.getItem('csma.menuFolded') === '1') document.documentElement.classList.add('sb-folded'); } catch (err) { /* private mode */ }

  // Phone menu: works without JavaScript through the #menu link; with it, no history entry is added
  // and Escape closes it. The account menu closes when clicking elsewhere.
  var menu = document.getElementById('menu');
  function setMenu(open) {
    if (!menu) return;
    menu.classList.toggle('open', open);
    if (open) { var first = menu.querySelector('.sb-item'); if (first) first.focus(); }
    if (!open && location.hash === '#menu') history.replaceState(null, '', location.pathname + location.search);
  }
  document.addEventListener('click', function (e) {
    if (menu) {
      if (e.target.closest('a[href="#menu"]')) {
        e.preventDefault();
        // On a computer the menu button folds the side menu to icons (remembered in this browser).
        if (window.matchMedia('(min-width: 1101px)').matches && e.target.closest('[data-menu-toggle]')) {
          var folded = document.documentElement.classList.toggle('sb-folded');
          try { localStorage.setItem('csma.menuFolded', folded ? '1' : '0'); } catch (err) { /* private mode */ }
        } else setMenu(true);
        return;
      }
      if (e.target.closest('.sb-close, .sb-backdrop')) { e.preventDefault(); setMenu(false); return; }
    }
    document.querySelectorAll('details.dropdown[open]').forEach(function (d) { if (!d.contains(e.target)) d.removeAttribute('open'); });
    // Older browsers (Windows 10's first Edge) do not open and close <details> by themselves.
    if (!DETAILS_OK) {
      var sum = e.target.closest('details > summary');
      if (sum) {
        e.preventDefault();
        var box = sum.parentNode;
        if (box.hasAttribute('open')) box.removeAttribute('open'); else box.setAttribute('open', '');
      }
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (menu && (menu.classList.contains('open') || location.hash === '#menu')) setMenu(false);
    document.querySelectorAll('details.dropdown[open]').forEach(function (d) { d.removeAttribute('open'); d.querySelector('summary').focus(); });
  });

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-print]');
    if (t) { e.preventDefault(); window.print(); }
    // Show / hide password: <button data-pw-toggle="input-id" data-show="..." data-hide="...">
    var pw = e.target.closest('[data-pw-toggle]');
    if (pw) {
      var input = document.getElementById(pw.getAttribute('data-pw-toggle'));
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      pw.setAttribute('aria-pressed', String(show));
      pw.textContent = pw.getAttribute(show ? 'data-hide' : 'data-show');
      input.focus();
    }
    var all = e.target.closest('[data-all-present]');
    if (all) {
      document.querySelectorAll('.att-present input[type=radio]').forEach(function (r) { r.checked = true; });
      updateSummary();
    }
  });

  // Show/hide parts of a form depending on a radio choice: data-show-when="status=missed,cancelled"
  function applyShowWhen() {
    document.querySelectorAll('[data-show-when]').forEach(function (el) {
      var parts = el.getAttribute('data-show-when').split('=');
      var name = parts[0];
      var values = parts[1].split(',');
      var checked = document.querySelector('input[name="' + name + '"]:checked');
      el.hidden = !(checked && values.indexOf(checked.value) >= 0);
    });
  }
  document.addEventListener('change', function (e) {
    if (e.target.type === 'radio') { applyShowWhen(); updateSummary(); }
  });

  // Live count on the attendance page.
  function updateSummary() {
    var box = document.querySelector('[data-att-summary]');
    if (!box) return;
    var counts = { present: 0, absent: 0, late: 0, excused: 0 };
    document.querySelectorAll('.att-choices input:checked').forEach(function (r) { counts[r.value]++; });
    var labels = {};
    document.querySelectorAll('.att-row:first-child .att-opt').forEach(function (l) {
      var input = l.querySelector('input');
      labels[input.value] = l.textContent.replace(/^\s*\S+\s*/, '').trim();
    });
    box.textContent = Object.keys(counts).map(function (k) { return (labels[k] || k) + ': ' + counts[k]; }).join(' · ');
  }

  // Tell the user when they lose their connection.
  // The portal usually runs on a computer of the school: without internet it still works. So
  // "offline" is shown only when the portal itself does not answer, not when the internet is down.
  function net() {
    var el = document.getElementById('net-status');
    if (!el) return;
    if (navigator.onLine || typeof fetch !== 'function') { el.hidden = true; return; }
    fetch('/healthz', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { el.hidden = r.ok; })
      .catch(function () { el.hidden = false; });
  }
  window.addEventListener('online', net);
  window.addEventListener('offline', net);

  // Coming back with the browser's Back button: make forms usable again.
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    document.querySelectorAll('form[data-sent]').forEach(function (form) {
      delete form.dataset.sent;
      form.removeAttribute('aria-busy');
      form.querySelectorAll('button').forEach(function (b) { b.disabled = false; if (b.dataset.label) b.textContent = b.dataset.label; });
    });
  });

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('[data-pw-toggle]').forEach(function (b) { b.hidden = false; });
    applyShowWhen(); updateSummary(); net();
  });

  // Warning before an idle sign-out, and recovery after one. Nothing typed is stored in the
  // browser: the form simply stays on the page, and after signing in again in another tab its
  // security token is refreshed so it can be saved. Only same-origin requests are made.
  var box = document.getElementById('session-warning');
  if (box && window.fetch) {
    var userId = box.getAttribute('data-user');
    var timer = null;
    var show = function (which) {
      box.hidden = !which;
      box.querySelectorAll('[data-session-msg]').forEach(function (m) { m.hidden = m.getAttribute('data-session-msg') !== which; });
      box.querySelector('[data-session-action="stay"]').hidden = which !== 'warning';
      box.querySelector('[data-session-action="signin"]').hidden = which !== 'ended';
    };
    var token = function () { var i = document.querySelector('input[name="_csrf"]'); return i ? i.value : ''; };
    var schedule = function (seconds) { clearTimeout(timer); timer = setTimeout(check, Math.max(15, seconds) * 1000); };
    var apply = function (st) {
      if (!st.signedIn || String(st.user) !== userId) { box.dataset.state = 'ended'; show('ended'); schedule(15); return; }
      if (box.dataset.state === 'ended') {
        // Signed in again (same person): refresh the form tokens so this page can be saved.
        document.querySelectorAll('input[name="_csrf"]').forEach(function (i) { i.value = st.csrf; });
        show('restored');
        box.dataset.state = '';
        setTimeout(function () { if (box.dataset.state !== 'ended') show(null); }, 8000);
      } else if (st.remainingSeconds <= 150) show('warning');
      else show(null);
      schedule(st.remainingSeconds <= 150 ? st.remainingSeconds + 5 : st.remainingSeconds - 120);
    };
    var check = function () {
      fetch('/session/status', { credentials: 'same-origin', cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(apply)
        .catch(function () { schedule(60); });
    };
    box.querySelector('[data-session-action="stay"]').addEventListener('click', function () {
      fetch('/session/keepalive', { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': token() } })
        .then(function (r) { return r.json(); }).then(apply).catch(function () { schedule(30); });
    });
    check();
  }

  // Fingerprint scanner file: read the chosen attendance file into the text box, so it can be
  // checked before sending (the page also works by pasting the file's contents).
  Array.prototype.forEach.call(document.querySelectorAll('input[type=file][data-fill]'), function (input) {
    var target = document.getElementById(input.getAttribute('data-fill'));
    if (!target || typeof FileReader !== 'function') return;
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { target.value = String(reader.result || ''); };
      reader.readAsText(f);
    });
  });

  // Spreadsheet file (.xlsx, .xls, .csv): sent to the server, which reads it and gives back the
  // list as text in the box below, to be checked before importing.
  Array.prototype.forEach.call(document.querySelectorAll('input[type=file][data-read-url]'), function (input) {
    var target = document.getElementById(input.getAttribute('data-read-into'));
    var status = document.getElementById(input.id + '-status');
    var form = input.form;
    var csrf = form && form.querySelector('input[name=_csrf]');
    if (!target || !csrf || typeof FileReader !== 'function' || typeof window.fetch !== 'function') return;
    var say = function (msg) { if (status) status.textContent = msg; };
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      if (!f) return;
      say(input.getAttribute('data-reading'));
      var reader = new FileReader();
      reader.onload = function () {
        window.fetch(input.getAttribute('data-read-url'), {
          method: 'POST', credentials: 'same-origin', body: reader.result,
          headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': csrf.value, 'X-File-Name': encodeURIComponent(f.name) },
        }).then(function (r) {
          if (r.status === 413) throw new Error(input.getAttribute('data-read-big'));
          return r.json().then(function (j) { if (!r.ok || typeof j.text !== 'string') throw new Error(j.error || input.getAttribute('data-read-failed')); return j.text; });
        }).then(function (text) {
          target.value = text;
          say(input.getAttribute('data-read-done'));
        }).catch(function (e) { say(e && e.message ? e.message : input.getAttribute('data-read-failed')); });
      };
      reader.onerror = function () { say(input.getAttribute('data-read-failed')); };
      reader.readAsArrayBuffer(f);
    });
  });

  // Lessons without a teacher: "same teacher for every line shown" sets every line's choice.
  Array.prototype.forEach.call(document.querySelectorAll('select[data-fill-selects]'), function (all) {
    var cls = all.getAttribute('data-fill-selects');
    all.addEventListener('change', function () {
      Array.prototype.forEach.call(document.querySelectorAll('select.' + cls), function (sel) { sel.value = all.value; });
    });
  });

  // "What they teach": choosing a section shows only that section's classes in the class lists.
  Array.prototype.forEach.call(document.querySelectorAll('[data-teach]'), function (box) {
    var section = box.querySelector('[data-teach-section]');
    if (!section) return;
    function apply() {
      var id = section.value;
      Array.prototype.forEach.call(box.querySelectorAll('[data-teach-classes] [data-section]'), function (g) {
        var show = !id || g.getAttribute('data-section') === id;
        g.hidden = !show;
        if (!show) Array.prototype.forEach.call(g.querySelectorAll('input'), function (o) { o.checked = false; });
      });
    }
    section.addEventListener('change', apply);
    apply();
  });

  // Class day calendar: the ‹ › buttons move the grid left and right by most of its width.
  Array.prototype.forEach.call(document.querySelectorAll('[data-pan]'), function (btn) {
    var box = document.querySelector('[data-pan-box]');
    if (!box) return;
    btn.addEventListener('click', function () {
      box.scrollBy({ left: Number(btn.getAttribute('data-pan')) * Math.max(160, box.clientWidth * 0.8), behavior: 'smooth' });
    });
  });
})();
