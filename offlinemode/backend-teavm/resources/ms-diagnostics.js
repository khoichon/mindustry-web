// On-page diagnostics for players who cannot open DevTools (managed
// Chromebooks block it -- see GitHub issue #2: "Offline build displays a gray
// screen"). Loaded BEFORE every other script, in index.html and in the
// standalone single-file build, so it sees boot-time failures too.
//
// - Keeps a rolling log of console output, uncaught errors and unhandled
//   promise rejections, plus basic environment info (UA, WebGL2 renderer,
//   memory hints).
// - Shows a dismissible panel with a "Copy log" button when something goes
//   wrong: an uncaught error, a console.error, the WebGL context being lost
//   (a common cause of a blank/gray canvas on low-memory devices), or the
//   game not finishing boot within BOOT_TIMEOUT_MS.
// - The game signals a finished boot through window.__msDiagBooted(), called
//   from TeavmApplication.bootDone() alongside __msBootDone.
// Everything is wrapped in try/catch: diagnostics must never break the game.
(function () {
    'use strict';
    var MAX_LINES = 400;
    var BOOT_TIMEOUT_MS = 90000;
    var lines = [];
    var errorCount = 0;
    var booted = false;
    var panel = null, panelTitle = null, panelText = null;
    var dismissed = false;
    var t0 = Date.now();

    function stamp() { return '+' + ((Date.now() - t0) / 1000).toFixed(1) + 's'; }

    function fmt(args) {
        var out = [];
        for (var i = 0; i < args.length; i++) {
            var a = args[i];
            try {
                if (a instanceof Error) out.push(a.stack || String(a));
                else if (typeof a === 'object') out.push(JSON.stringify(a));
                else out.push(String(a));
            } catch (e) { out.push(String(a)); }
        }
        return out.join(' ');
    }

    function record(level, text) {
        text = String(text).replace(/\x1b\[[0-9;]*m/g, ''); // arc's Log colors its output with ANSI codes
        lines.push(stamp() + ' [' + level + '] ' + text);
        if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
        if (panel && panel.style.display !== 'none') refresh();
    }

    function envInfo() {
        var info = [];
        try { info.push('URL: ' + location.protocol + '//' + location.host + location.pathname); } catch (e) {}
        try { info.push('User agent: ' + navigator.userAgent); } catch (e) {}
        try { if (navigator.deviceMemory) info.push('Device memory: ' + navigator.deviceMemory + ' GB'); } catch (e) {}
        try { info.push('Screen: ' + screen.width + 'x' + screen.height + ' @' + (window.devicePixelRatio || 1) + 'x'); } catch (e) {}
        try {
            var c = document.createElement('canvas');
            var gl = c.getContext('webgl2');
            if (!gl) info.push('WebGL2: NOT AVAILABLE');
            else {
                var dbg = gl.getExtension('WEBGL_debug_renderer_info');
                info.push('WebGL2: ' + (dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) +
                    ', max texture ' + gl.getParameter(gl.MAX_TEXTURE_SIZE));
                var lose = gl.getExtension('WEBGL_lose_context');
                if (lose) lose.loseContext();
            }
        } catch (e) { info.push('WebGL2 probe failed: ' + e); }
        info.push('Booted: ' + (booted ? 'yes' : 'no'));
        return info.join('\n');
    }

    function fullLog() {
        return '--- Mindustry Web diagnostics ---\n' + envInfo() + '\n\n--- Log ---\n' + lines.join('\n');
    }

    function refresh() {
        if (!panelText) return;
        panelText.value = lines.slice(-60).join('\n');
        panelText.scrollTop = panelText.scrollHeight;
    }

    function ensurePanel() {
        if (panel || !document.body) return;
        panel = document.createElement('div');
        panel.id = 'ms-diag';
        panel.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:50;' +
            'width:min(720px,92vw);background:#1e1e24;border:1px solid #6b5a2c;border-radius:8px;' +
            'padding:12px 14px;box-sizing:border-box;color:#e6e6ee;' +
            'font:13px/1.4 -apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 4px 24px rgba(0,0,0,.5)';
        panelTitle = document.createElement('div');
        panelTitle.style.cssText = 'color:#ffd37f;font-weight:600;margin-bottom:6px';
        var hint = document.createElement('div');
        hint.style.cssText = 'color:#b9b9c4;font-size:12px;margin-bottom:8px';
        hint.textContent = 'If you are reporting a bug, press "Copy log" and paste it into your GitHub issue.';
        panelText = document.createElement('textarea');
        panelText.readOnly = true;
        panelText.style.cssText = 'width:100%;height:160px;box-sizing:border-box;background:#121216;color:#cfcfd8;' +
            'border:1px solid #333;border-radius:4px;font:11px/1.35 ui-monospace,Menlo,Consolas,monospace;resize:vertical';
        var row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:8px;margin-top:8px;justify-content:flex-end';
        function btn(label, fn) {
            var b = document.createElement('button');
            b.textContent = label;
            b.style.cssText = 'background:#3a3320;color:#ffd37f;border:1px solid #6b5a2c;border-radius:4px;' +
                'padding:5px 12px;cursor:pointer;font:12px/1.2 -apple-system,"Segoe UI",Roboto,sans-serif';
            b.onclick = fn;
            row.appendChild(b);
            return b;
        }
        var copyBtn = btn('Copy log', function () {
            var text = fullLog();
            var ok = function () { copyBtn.textContent = 'Copied!'; setTimeout(function () { copyBtn.textContent = 'Copy log'; }, 1500); };
            var fallback = function () {
                // Clipboard API unavailable (file://, policy): select the full
                // log in the textarea so Ctrl+C works.
                panelText.value = text;
                panelText.focus();
                panelText.select();
                try { if (document.execCommand('copy')) { ok(); return; } } catch (e) {}
                copyBtn.textContent = 'Press Ctrl+C';
            };
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fallback);
                else fallback();
            } catch (e) { fallback(); }
        });
        btn('Reload', function () { location.reload(); });
        btn('Dismiss', function () { dismissed = true; panel.style.display = 'none'; });
        panel.appendChild(panelTitle);
        panel.appendChild(hint);
        panel.appendChild(panelText);
        panel.appendChild(row);
        document.body.appendChild(panel);
    }

    function show(title) {
        if (dismissed) return;
        try {
            if (!document.body) {
                document.addEventListener('DOMContentLoaded', function () { show(title); });
                return;
            }
            ensurePanel();
            panelTitle.textContent = title;
            panel.style.display = '';
            refresh();
        } catch (e) {}
    }

    // After boot, only uncaught errors and the game's own [teavm-boot]
    // errors (frame/listener failures) pop the panel; routine console.error
    // noise (net signaling, per-glyph font fallbacks) is just recorded.
    function onError(text) {
        errorCount++;
        if (booted && text !== undefined && String(text).indexOf('[teavm-boot]') < 0) return;
        show(booted
            ? 'The game reported an error (' + errorCount + ')'
            : 'The game hit an error while loading (' + errorCount + ')');
    }

    // console hooks
    ['log', 'info', 'warn', 'error'].forEach(function (level) {
        var orig = console[level];
        if (typeof orig !== 'function') return;
        console[level] = function () {
            try {
                var text = fmt(arguments);
                record(level, text);
                if (level === 'error') onError(text);
            } catch (e) {}
            return orig.apply(console, arguments);
        };
    });

    window.addEventListener('error', function (e) {
        try {
            var where = e.filename ? ' (' + e.filename.split('/').pop() + ':' + e.lineno + ')' : '';
            record('uncaught', (e.error && e.error.stack) || (e.message + where));
            onError();
        } catch (x) {}
    });
    window.addEventListener('unhandledrejection', function (e) {
        try {
            var r = e.reason;
            record('rejection', (r && r.stack) || String(r));
            onError();
        } catch (x) {}
    });

    // WebGL context loss turns the canvas into a blank (often gray) surface
    // with no exception anywhere. Capture phase on window catches the event
    // from the game canvas without needing it to exist yet.
    window.addEventListener('webglcontextlost', function () {
        record('error', 'WebGL context lost (the GPU driver reset or the device ran out of graphics memory)');
        show('Graphics context lost: try closing other tabs and reloading');
    }, true);
    window.addEventListener('webglcontextcreationerror', function (e) {
        record('error', 'WebGL context creation failed: ' + (e.statusMessage || 'unknown reason'));
        show('Could not start WebGL2 graphics');
    }, true);

    window.__msDiagBooted = function () {
        if (booted) return;
        booted = true;
        record('info', 'boot finished');
    };
    setTimeout(function () {
        if (!booted) {
            record('warn', 'game did not finish loading within ' + (BOOT_TIMEOUT_MS / 1000) + 's');
            show('The game is taking unusually long to load');
        }
    }, BOOT_TIMEOUT_MS);

    window.__msDiagnostics = { log: function () { return fullLog(); }, show: show }; // for tests
})();
