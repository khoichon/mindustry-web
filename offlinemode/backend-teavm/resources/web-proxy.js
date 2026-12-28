// Web requests that browsers block, sent through a Wisp proxy instead.
//
// Java's HttpURLConnection, and so Arc's Http, is XMLHttpRequest in the web
// build. Browsers only let it read answers from servers that allow web pages
// to (CORS), and never let an https page use plain http. The desktop game has
// no such limits, so mods, and downloads from the mod browser, run into them.
//
// Every request is tried directly first. If the browser blocks it, the player
// is asked whether this site may be reached through a proxy. Nothing connects
// to a proxy before they agree. A Wisp server passes on raw TCP connections;
// libcurl.js runs HTTP and TLS here in the page, so for https the proxy sees
// which host is contacted but not what is sent or received.
(function () {
'use strict';

var DEFAULT_URL = 'wss://anura.pro/';
var KEY = 'mindustryweb.proxy';
var TIMEOUT = 60000; // without any data
try { TIMEOUT = +localStorage.getItem(KEY + '.test') || TIMEOUT; } catch (e) {}

var once = {};    // origins allowed until the page is reloaded
var denied = {};  // origins refused until the page is reloaded
var asking = {};  // origin -> promise of the answer
var dialogs = Promise.resolve(); // one dialog at a time
var loading = null;

function config() {
    var c = null;
    try { c = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    c = c || {};
    return { url: c.url || DEFAULT_URL, user: c.user || '', sites: Array.isArray(c.sites) ? c.sites : [] };
}
function save(c) {
    try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) {}
}
// The password stays in this tab: localStorage would keep it readable forever.
function password(value) {
    try {
        if (value === undefined) return sessionStorage.getItem(KEY) || '';
        sessionStorage.setItem(KEY, value);
    } catch (e) {}
    return value || '';
}

// Automated tests have no one to answer. web-proxy-test.mjs opts back in.
function canAsk() {
    try { return !navigator.webdriver || !!localStorage.getItem(KEY + '.test'); } catch (e) { return !navigator.webdriver; }
}

// The proxy can't reach the player's own network, only its own.
function isLocal(host) {
    host = host.replace(/^\[|\]$|\.+$/g, '').toLowerCase();
    return host.indexOf('.') < 0 && host.indexOf(':') < 0 || /\.(local|localhost|internal)$/.test(host) ||
        /^(0|10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^(::1?$|::ffff:|f[cd]|fe[89ab])/.test(host) && host.indexOf(':') >= 0;
}

// ------------------------------------------------------------------- dialogs

function el(tag, props, children) {
    var e = document.createElement(tag);
    for (var k in props) e[k] = props[k];
    (children || []).forEach(function (c) { e.append(c); });
    return e;
}

// Which mods could be behind a request. Requests don't say who made them.
function mods() {
    try {
        return JSON.parse(window.__msModState).filter(function (m) { return m.code && m.state === 'enabled'; })
            .map(function (m) { return m.title; });
    } catch (e) { return null; }
}

function openDialog(title, body, buttons) {
    var shade = el('div', { id: 'msproxy-shade' }, [el('div', { id: 'msproxy-box' }, [
        el('div', { className: 'msproxy-title', textContent: title })].concat(body, [el('div', { className: 'msproxy-row' }, buttons)]))]);
    // the game listens on the window, and would take the keys typed here
    ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'wheel'].forEach(function (t) {
        shade.addEventListener(t, function (e) { e.stopPropagation(); });
    });
    document.body.append(shade);
    return shade;
}

function serverFields(c) {
    var url = el('input', { id: 'msproxy-url', type: 'text', spellcheck: false, value: c.url });
    var user = el('input', { id: 'msproxy-user', type: 'text', spellcheck: false, autocomplete: 'off', value: c.user });
    var pass = el('input', { id: 'msproxy-pass', type: 'password', autocomplete: 'off', value: password() });
    var error = el('div', { id: 'msproxy-err' });
    return {
        nodes: [
            el('label', { textContent: 'Proxy server (Wisp)' }), url,
            el('details', { open: !!c.user }, [el('summary', { textContent: 'This server needs a login' }),
                el('label', { textContent: 'User name' }), user, el('label', { textContent: 'Password (kept until this tab closes)' }), pass]),
            error
        ],
        error: error,
        // stores the fields; false if the address is no good
        store: function () {
            var value = url.value.trim(), parsed = null;
            try { parsed = new URL(value); } catch (e) {}
            if (!parsed || !/^wss?:$/.test(parsed.protocol)) { error.textContent = 'The address must start with wss:// or ws://'; return false; }
            if (value.slice(-1) !== '/') value += '/';
            c.url = value;
            c.user = user.value.trim();
            password(pass.value);
            save(c);
            return true;
        }
    };
}

/** Asks whether this origin may be reached through the proxy. */
function ask(origin, failure) {
    if (asking[origin]) return asking[origin];
    var answer = asking[origin] = dialogs.then(function () {
        return new Promise(function (resolve) {
            var c = config(), site = new URL(origin), names = mods(), plain = site.protocol === 'http:';
            var who = names === null ? 'Mindustry or a mod' : !names.length ? 'Mindustry' :
                names.length === 1 ? 'The mod "' + names[0] + '" (or Mindustry itself)' :
                'One of your mods (' + names.join(', ') + ') or Mindustry itself';
            var fields = serverFields(c);
            var remember = el('input', { id: 'msproxy-remember', type: 'checkbox' });
            var body = [el('p', {}, [who + ' wants to connect to ', el('b', { textContent: site.host }), ', but the browser blocked it. A proxy server can pass the request on.'])];
            if (failure) body.unshift(el('p', { className: 'msproxy-warn', textContent: 'The proxy did not work: ' + failure }));
            body.push(plain
                ? el('p', { className: 'msproxy-warn', textContent: 'This connection is not encrypted. Whoever runs the proxy can read and change everything in it, including passwords and access tokens.' })
                : el('p', { textContent: 'Whoever runs the proxy can see your IP address and that you connect to ' + site.hostname + ' and to sites it redirects to. The contents stay encrypted.' }));
            body.push(el('p', { textContent: 'Only continue if you trust the proxy and expected this connection.' }));
            body = body.concat(fields.nodes, [el('label', { className: 'msproxy-check' }, [remember, ' Always use the proxy for this site'])]);
            var no = el('button', { id: 'msproxy-no', textContent: 'Don\'t connect' });
            var yes = el('button', { id: 'msproxy-yes', textContent: 'Use the proxy' });
            var shade = openDialog('Use a proxy?', body, [no, yes]);
            function done(ok) { shade.remove(); delete asking[origin]; resolve(ok); }
            no.onclick = function () { denied[origin] = true; done(false); };
            yes.onclick = function () {
                c.sites = c.sites.filter(function (s) { return s !== origin; }).concat(remember.checked ? [origin] : []);
                if (!fields.store()) return;
                once[origin] = true;
                done(true);
            };
        });
    });
    dialogs = answer;
    return answer;
}

/** Opened from Settings -> Developer options. */
window.__msProxySettings = function () {
    if (document.getElementById('msproxy-shade')) return;
    var c = config(), fields = serverFields(c), list = el('div', { id: 'msproxy-sites' });
    function show() {
        list.replaceChildren.apply(list, c.sites.length ? c.sites.map(function (site) {
            return el('div', {}, [el('span', { textContent: site }), el('button', { textContent: 'Remove', onclick: function () {
                c.sites = c.sites.filter(function (s) { return s !== site; });
                delete once[site];
                show();
            } })]);
        }) : ['None']);
    }
    show();
    var cancel = el('button', { textContent: 'Cancel' }), ok = el('button', { id: 'msproxy-save', textContent: 'Save' });
    var shade = openDialog('Web proxy', [el('p', { textContent: 'Used only for sites that the browser blocks, and only after asking you.' })]
        .concat(fields.nodes, [el('label', { textContent: 'Sites that always use the proxy' }), list]), [cancel, ok]);
    cancel.onclick = function () { shade.remove(); };
    // asks again about sites refused earlier: this is how to change one's mind
    ok.onclick = function () { if (fields.store()) { denied = {}; shade.remove(); } };
};

// ----------------------------------------------------------- Wisp v2 login

// libcurl.js speaks Wisp v1, which has no login. For servers that need one,
// this does the v2 handshake first and hides it from libcurl.js.
// Packet: [type u8][stream u32le][payload]. INFO(5): [major][minor][extensions...],
// extension = [id u8][len u32le][data]. Extensions: 1 UDP, 2 password, 4 MOTD.
var REASONS = {
    0x04: 'the server rejected the protocol extensions',
    0x41: 'the server rejected the handshake',
    0xc0: 'wrong user name or password',
    0xc1: 'the server rejected the login',
    0xc2: 'the server needs a user name and password'
};
var wispError = '';

function clientInfo(server, user, pass) {
    var view = new DataView(server.buffer, server.byteOffset, server.byteLength), offered = {}, out = [2, 0];
    for (var i = 7; i + 5 <= server.length; i += 5 + view.getUint32(i + 1, true)) offered[server[i]] = true;
    function u32(n) { return [n & 255, n >> 8 & 255, n >> 16 & 255, n >>> 24]; }
    if (offered[1]) out.push(1, 0, 0, 0, 0);
    if (offered[4]) out.push(4, 0, 0, 0, 0);
    if (offered[2]) {
        var u = new TextEncoder().encode(user), p = new TextEncoder().encode(pass);
        out = out.concat([2], u32(3 + u.length + p.length), [u.length, p.length & 255, p.length >> 8], Array.from(u), Array.from(p));
    }
    return new Uint8Array([5, 0, 0, 0, 0].concat(out));
}

var NativeSocket = window.WebSocket;
class LoginSocket extends EventTarget {
    constructor(url, user, pass) {
        super();
        var self = this, state = 'info', ws = this.ws = new NativeSocket(url, ['wisp-v2']);
        this.url = url; this.binaryType = 'arraybuffer'; this.protocol = '';
        ws.binaryType = 'arraybuffer';
        function emit(e) { self.dispatchEvent(e); if (self['on' + e.type]) self['on' + e.type](e); }
        function fail(why) { wispError = why; emit(new Event('error')); ws.close(); }
        ws.onopen = function () { emit(new Event('open')); };
        ws.onerror = function () { emit(new Event('error')); };
        ws.onclose = function (e) { emit(new CloseEvent('close', { code: e.code, reason: e.reason, wasClean: e.wasClean })); };
        ws.onmessage = function (e) {
            var b = new Uint8Array(e.data);
            if (state === 'info' && b[0] === 5) { state = 'login'; ws.send(clientInfo(b, user, pass)); return; }
            if (state === 'info') return fail('the server has no login (Wisp v1); remove the user name');
            if (state === 'login' && b[0] === 4) return fail(REASONS[b[5]] || 'the server refused the login');
            state = 'open'; // the first CONTINUE is what a v1 client waits for
            emit(new MessageEvent('message', { data: e.data }));
        };
    }
    get readyState() { return this.ws.readyState; }
    get bufferedAmount() { return this.ws.bufferedAmount; }
    send(data) { this.ws.send(data); }
    close(code, reason) { this.ws.close(code, reason); }
}

// ------------------------------------------------------------------ requests

function loadLibcurl() {
    return loading = loading || new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        var embedded = (window.__MINDUSTRY_EMBEDDED__ || {})['libcurl/libcurl_full.js'];
        script.src = embedded ? URL.createObjectURL(new Blob([atob(embedded)], { type: 'text/javascript' })) : 'libcurl/libcurl_full.js';
        script.onerror = function () { loading = null; reject(new Error('libcurl.js did not load')); };
        script.onload = function () { libcurl.load_wasm().then(resolve, function (e) { loading = null; reject(e); }); };
        document.head.append(script);
    }).then(function () {
        libcurl.logger = function (type, text) { console.log('[proxy] ' + text); };
        // only sockets that libcurl.js opens to the proxy
        function Socket(url, protocols) {
            var c = config();
            if (c.user && String(url) === c.url) return new LoginSocket(url, c.user, password());
            return protocols === undefined ? new NativeSocket(url) : new NativeSocket(url, protocols);
        }
        Socket.prototype = NativeSocket.prototype;
        ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (k, i) { Socket[k] = i; });
        window.WebSocket = Socket;
    });
}

/** Follows redirects itself, to keep logins and encryption from leaking away. */
async function proxied(method, url, headers, body) {
    await loadLibcurl();
    wispError = '';
    libcurl.set_websocket(config().url);
    var abort = new AbortController(), timer;
    // starts over whenever something arrives: a large mod may take a while
    function wait() {
        clearTimeout(timer);
        timer = setTimeout(function () { abort.abort(); }, TIMEOUT);
    }
    async function read(res) {
        var chunks = [], reader = res.body && res.body.getReader(), part;
        while (reader && !(part = await reader.read()).done) {
            chunks.push(part.value);
            wait();
        }
        return new Blob(chunks).arrayBuffer();
    }
    try {
        for (var hop = 0; hop < 10; hop++) {
            wait();
            var res = await libcurl.fetch(url, { method: method, headers: headers, body: body || undefined, redirect: 'manual', signal: abort.signal });
            var next = [301, 302, 303, 307, 308].indexOf(res.status) >= 0 && res.headers.get('location');
            if (!next) return { status: res.status, statusText: res.statusText, headers: res.raw_headers, body: await read(res) };
            await read(res);
            var from = new URL(url), to = new URL(next, url);
            if (!/^https?:$/.test(to.protocol) || from.protocol === 'https:' && to.protocol === 'http:') throw new Error(from.host + ' redirects to an unencrypted address');
            if (isLocal(to.hostname)) throw new Error(from.host + ' redirects to a local address');
            if (to.origin !== from.origin) headers = without(headers, /^(authorization|cookie|proxy-authorization)$/i);
            if (res.status === 303 && method !== 'HEAD' || res.status < 303 && method === 'POST') {
                method = 'GET';
                body = null;
                headers = without(headers, /^content-/i);
            }
            url = to.href;
        }
        throw new Error('too many redirects');
    } catch (e) {
        throw new Error(wispError || (abort.signal.aborted ? 'no answer after ' + TIMEOUT / 1000 + ' seconds' : e.message));
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Whether a failed request failed because the browser hides the answer, rather
 * than because the site or the network is down. Such a site does answer a
 * request whose result stays hidden. An https page can't try plain http at all.
 */
function blockedByBrowser(url) {
    if (location.protocol === 'https:' && url.protocol === 'http:') return Promise.resolve(navigator.onLine);
    return fetch(url.href, { method: 'HEAD', mode: 'no-cors', credentials: 'omit', cache: 'no-store' }).then(function () { return true; }, function () { return false; });
}

function without(headers, names) {
    var out = {};
    for (var k in headers) if (!names.test(k)) out[k] = headers[k];
    return out;
}

var Native = window.XMLHttpRequest;
class ProxyRequest extends Native {
    open(method, url) {
        this.ms = { method: method.toUpperCase(), url: new URL(url, location.href), headers: {} };
        // an earlier answer from the proxy hides the real properties
        (this.msAnswer || []).forEach(function (k) { delete this[k]; }, this);
        this.msAnswer = null;
        super.open.apply(this, arguments);
    }

    setRequestHeader(name, value) {
        this.ms.headers[name] = name in this.ms.headers ? this.ms.headers[name] + ', ' + value : value;
        super.setRequestHeader(name, value);
    }

    send(body) {
        var self = this, ms = this.ms, origin = ms.url.origin, report = this.onreadystatechange;
        var eligible = /^https?:$/.test(ms.url.protocol) && origin !== location.origin && !isLocal(ms.url.hostname);
        if (!eligible || denied[origin] || !canAsk()) return super.send(body);

        // The caller only hears about the final outcome.
        this.onreadystatechange = null;
        function finish() { self.onreadystatechange = report; if (report) report.call(self, new Event('readystatechange')); }
        function viaProxy(failure) {
            if (denied[origin]) return refused(); // while this one was under way
            var allowed = !failure && (once[origin] || config().sites.indexOf(origin) >= 0);
            Promise.resolve(allowed || ask(origin, failure)).then(function (ok) {
                if (!ok) return refused();
                return proxied(ms.method, ms.url.href, ms.headers, body).then(function (res) {
                    var type = self.responseType, text = res.headers.filter(function (h) { return !/^(content-(encoding|length)|transfer-encoding)$/i.test(h[0]); })
                        .concat([['content-length', res.body.byteLength]]).map(function (h) { return h[0] + ': ' + h[1]; }).join('\r\n');
                    var values = {
                        readyState: 4, status: res.status, statusText: res.statusText, responseURL: ms.url.href,
                        response: type === 'arraybuffer' ? res.body : new TextDecoder().decode(res.body),
                        getAllResponseHeaders: function () { return text; },
                        getResponseHeader: function (name) {
                            var all = res.headers.filter(function (h) { return h[0].toLowerCase() === name.toLowerCase(); });
                            return all.length ? all.map(function (h) { return h[1]; }).join(', ') : null;
                        }
                    };
                    for (var k in values) Object.defineProperty(self, k, { value: values[k], configurable: true });
                    self.msAnswer = Object.keys(values);
                    finish();
                }, function (e) {
                    console.warn('[proxy] ' + ms.url.host + ': ' + e.message);
                    delete once[origin];
                    viaProxy(e.message);
                });
            });
        }
        var sent = false, held = false;
        function onSent() { sent = true; }
        // The request fails, except one that was held back below: without a
        // proxy it goes out as it would have without this script.
        function refused() {
            if (!held) return finish();
            self.upload.removeEventListener('load', onSent);
            var type = self.responseType;
            self.open(ms.method, ms.url.href);
            for (var k in ms.headers) self.setRequestHeader(k, ms.headers[k]);
            self.responseType = type;
            self.onreadystatechange = report;
            Native.prototype.send.call(self, body);
        }
        if (once[origin] || config().sites.indexOf(origin) >= 0) return viaProxy();

        if (ms.method !== 'GET' && ms.method !== 'HEAD') {
            // A listener here makes the browser ask the server for permission
            // before sending. Otherwise the server might act on a request whose
            // answer is then blocked, and a second time through the proxy.
            this.upload.addEventListener('load', onSent);
        }
        this.addEventListener('loadend', function () {
            if (self.status !== 0 || sent) return finish();
            blockedByBrowser(ms.url).then(function (blocked) {
                held = ms.method !== 'GET' && ms.method !== 'HEAD';
                if (blocked) viaProxy();
                else finish();
            });
        }, { once: true });
        super.send(body);
    }
}
window.XMLHttpRequest = ProxyRequest;

document.head.append(el('style', { textContent:
    '#msproxy-shade{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:2147483600;font-family:sans-serif}' +
    '#msproxy-box{background:#1c1c22;color:#e6e6ee;border:2px solid #ffd37f;border-radius:6px;padding:20px;width:min(440px,90vw);max-height:90vh;overflow:auto;box-sizing:border-box;font-size:14px;line-height:1.45}' +
    '#msproxy-box p{margin:0 0 10px;overflow-wrap:anywhere}#msproxy-box .msproxy-title{font-size:18px;color:#ffd37f;margin-bottom:10px}' +
    '#msproxy-box .msproxy-warn{color:#ff9d7a}#msproxy-err{color:#ff7a7a;min-height:1.4em}' +
    '#msproxy-box label{display:block;margin:8px 0 4px;color:#b8b8c4}#msproxy-box summary{margin-top:8px;cursor:pointer;color:#b8b8c4}' +
    '#msproxy-box input:not([type=checkbox]){width:100%;box-sizing:border-box;background:#101014;color:#fff;border:1px solid #4a4a56;border-radius:4px;padding:8px;font-size:14px}' +
    '#msproxy-sites div{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:4px 0;overflow-wrap:anywhere}' +
    '.msproxy-row{display:flex;justify-content:flex-end;gap:10px;margin-top:14px}' +
    '#msproxy-box button{background:#2c2c36;color:#e6e6ee;border:1px solid #4a4a56;border-radius:4px;padding:8px 14px;cursor:pointer;font-size:14px}#msproxy-box button:hover{background:#3a3a48}'
}));
})();
