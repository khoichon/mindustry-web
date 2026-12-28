// Boot progress overlay, used by index.html and inlined into the standalone
// single-file build (see buildStandalone), so both show loading progress.
//
// The game's own loading animation is disabled in this port (LoadRenderer
// crashed per-frame on real GPUs), so until loading finishes the canvas is
// blank. WebAssets drives the bar through __msBootProgress while it prefetches
// the asset manifest, then the game's own loading phase drives it through
// __msBootLoading; ClientLauncher hides it with __msBootDone once loading has
// finished. (Hiding it on the first frame left slow devices staring at a
// blank gray canvas for minutes -- GitHub issue #2.)
//
// Must load after ms-diagnostics.js and before the game code. The diagnostics
// panel has a higher z-index, so loading errors stay visible on top.
(function () {
    'use strict';
    var FONT = "-apple-system, 'Segoe UI', Roboto, sans-serif";
    var style = document.createElement('style');
    style.textContent =
        '#ms-boot { position: fixed; inset: 0; display: flex; flex-direction: column;' +
        ' align-items: center; justify-content: center; gap: 14px; background: #16161a; z-index: 10; }' +
        '#ms-boot-track { width: 320px; max-width: 70vw; height: 4px; border-radius: 2px;' +
        ' background: rgba(255,255,255,0.12); overflow: hidden; }' +
        '#ms-boot-fill { width: 0%; height: 100%; border-radius: 2px;' +
        ' background: #ffd37f; transition: width 120ms linear; }' +
        '#ms-boot-label { font: 13px/1.4 ' + FONT + '; color: #b9b9c4; letter-spacing: 0.02em; }';
    document.head.appendChild(style);

    var root = document.createElement('div');
    root.id = 'ms-boot';
    root.innerHTML = '<div id="ms-boot-track"><div id="ms-boot-fill"></div></div>' +
        '<div id="ms-boot-label">Loading game code\u2026</div>';
    document.body.appendChild(root);
    var fill = root.querySelector('#ms-boot-fill');
    var label = root.querySelector('#ms-boot-label');

    function set(text, pct) {
        fill.style.width = pct + '%';
        label.textContent = text;
    }
    window.__msBootProgress = function (loaded, total) {
        var pct = total > 0 ? Math.round(loaded * 100 / total) : 100;
        set('Loading assets ' + loaded + ' / ' + total, pct);
    };
    window.__msBootStatus = function (text) { set(text, 100); };

    // Game-content loading (after the asset prefetch). Single steps such as
    // content init can take a minute on low-end Chromebooks, so the label
    // names the current step and an elapsed counter keeps ticking between
    // frames to show the page is alive.
    var load = null;
    function renderLoad() {
        var secs = Math.floor((Date.now() - load.start) / 1000);
        set('Loading game content\u2026 ' + load.pct + '%' +
            (load.step ? ' \u00b7 ' + load.step : '') + ' \u00b7 ' + secs + 's', load.pct);
    }
    window.__msBootLoading = function (pct, step) {
        if (!load) {
            load = { start: Date.now(), pct: 0, step: '' };
            load.timer = setInterval(renderLoad, 1000);
        }
        load.pct = pct;
        load.step = step || '';
        renderLoad();
    };
    window.__msBootDone = function () {
        root.remove();
        if (load) clearInterval(load.timer);
        if (window.__msAfterBoot) window.__msAfterBoot();
    };
})();
