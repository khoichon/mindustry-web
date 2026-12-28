// web-proxy-test.mjs -- checks resources/web-proxy.js without the game.
//
// Starts a small Wisp server and some web sites, all on this machine, and makes
// the requests that TeaVM's HttpURLConnection makes. No build needed.
//
// Usage: node tools/web-proxy-test.mjs [--screenshot out.png] [--tls https://host/]
//   --tls   also fetch this real address through the local proxy (needs internet)
import http from 'http';
import https from 'https';
import net from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {execFileSync} from 'child_process';
import {fileURLToPath} from 'url';
import {requireTool, chromePath} from './browser.mjs';

const puppeteer = requireTool('puppeteer-core');
const {WebSocketServer} = requireTool('ws');
const resources = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../backend-teavm/resources');
const option = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const screenshot = option('--screenshot'), tls = option('--tls');

let failed = 0;
function check(name, ok, detail){
    console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : ': ' + JSON.stringify(detail)}`);
    if(!ok) failed++;
}
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));

// ---- sites. Only cors.test lets web pages read its answers.
const seen = [];
const binary = Buffer.from(Array.from({length: 70000}, (_, i) => i * 7 & 255));
function site(req, res){
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
        const host = req.headers.host.split(':')[0];
        seen.push({method: req.method, host, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString()});
        if(host === 'cors.test') res.setHeader('Access-Control-Allow-Origin', '*');
        if(req.url === '/redirect') return res.writeHead(302, {Location: 'http://other.test/final'}).end();
        if(req.url === '/to-local') return res.writeHead(302, {Location: 'http://127.0.0.1/secret'}).end();
        if(req.url === '/to-localhost') return res.writeHead(302, {Location: 'http://localhost./secret'}).end();
        if(host === 'simple.test'){ // allows reading, but knows nothing of preflights
            res.setHeader('Access-Control-Allow-Origin', '*');
            if(req.method === 'OPTIONS') return res.writeHead(404).end();
        }
        if(req.url === '/slow'){
            let left = 8;
            const timer = setInterval(() => { res.write('x'); if(!--left){ clearInterval(timer); res.end(); } }, 400);
            return;
        }
        if(req.url === '/late') return setTimeout(() => res.end('late'), 1500);
        if(req.url === '/binary') return res.end(binary);
        if(req.url === '/missing') return res.writeHead(404).end('no such page');
        res.setHeader('X-Test', 'yes');
        res.end(`hello from ${host}`);
    });
}
const sites = http.createServer(site), sitesPort = await listen(sites);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'web-proxy-test-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=secure.test', '-addext', 'subjectAltName=DNS:secure.test',
    '-keyout', path.join(temp, 'key.pem'), '-out', path.join(temp, 'cert.pem')], {stdio: 'ignore'});
const secure = https.createServer({key: fs.readFileSync(path.join(temp, 'key.pem')), cert: fs.readFileSync(path.join(temp, 'cert.pem'))}, site), securePort = await listen(secure);
fs.rmSync(temp, {recursive: true});

// ---- Wisp server: v1, or v2 with a login if the client offers it
const wisp = new WebSocketServer({port: 0, host: '127.0.0.1', handleProtocols: p => p.has('wisp-v2') ? 'wisp-v2' : false});
await new Promise(r => wisp.once('listening', r));
const wispUrl = `ws://127.0.0.1:${wisp.address().port}/`;
let connections = 0;
const reached = [];
wisp.on('connection', ws => {
    connections++;
    const streams = new Map();
    const send = (type, id, data) => { const head = Buffer.alloc(5); head[0] = type; head.writeUInt32LE(id, 1); if(ws.readyState === 1) ws.send(Buffer.concat([head, data])); };
    const buffer = Buffer.from([255, 0, 0, 0]);
    if(ws.protocol === 'wisp-v2') send(5, 0, Buffer.from([2, 0, 2, 1, 0, 0, 0, 1]));
    else send(3, 0, buffer);
    ws.on('message', data => {
        const type = data[0], id = data.readUInt32LE(1), body = data.subarray(5);
        if(type === 5){
            const userLength = body[7], user = body.subarray(10, 10 + userLength).toString(), pass = body.subarray(10 + userLength).toString();
            if(user === 'player' && pass === 'sécret') send(3, 0, buffer);
            else send(4, 0, Buffer.from([0xc0]));
        }else if(type === 1){
            const port = body.readUInt16LE(1), host = body.subarray(3).toString();
            reached.push(`${host}:${port}`);
            const local = host.endsWith('.test');
            const socket = net.connect(local ? (port === 443 ? securePort : sitesPort) : port, local ? '127.0.0.1' : host);
            streams.set(id, socket);
            socket.on('data', d => send(2, id, d));
            socket.on('close', () => { if(streams.delete(id)) send(4, id, Buffer.from([2])); });
            socket.on('error', () => {});
        }else if(type === 2){
            streams.get(id)?.write(body);
            send(3, id, buffer);
        }else if(type === 4){
            const socket = streams.get(id);
            streams.delete(id);
            socket?.end();
        }
    });
    ws.on('close', () => streams.forEach(s => s.destroy()));
});

// ---- page
const page_ = http.createServer((req, res) => {
    if(req.url === '/') return res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><head></head><body><script src="web-proxy.js"></script></body>');
    const file = path.join(resources, req.url);
    if(!file.startsWith(resources) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type': 'text/javascript'}).end(fs.readFileSync(file));
});
const pageUrl = `http://127.0.0.1:${await listen(page_)}/`;
const browser = await puppeteer.launch({headless: true, executablePath: chromePath,
    args: ['--no-sandbox', '--ignore-certificate-errors', // the browser accepts secure.test, libcurl.js must not
         '--proxy-server=direct://', `--host-resolver-rules=MAP *.test:80 127.0.0.1:${sitesPort}, MAP *.test:443 127.0.0.1:${securePort}`]});
try{
    const page = await browser.newPage();
    if(process.env.VERBOSE) page.on('console', m => console.log('   [page]', m.text()));
    page.on('pageerror', e => check('no page errors', false, e.message));
    await page.goto(pageUrl);
    const reload = async(config) => {
        await page.evaluate(c => { localStorage.setItem('mindustryweb.proxy.test', '20000'); if(c) localStorage.setItem('mindustryweb.proxy', JSON.stringify(c)); }, config);
        await page.reload();
        seen.length = reached.length = connections = 0;
    };
    // the calls TeaVM's TXHRURLConnection makes
    const start = (url, method = 'GET', headers = {}, body = null) => page.evaluate((url, method, headers, body) => {
        window.answer = new Promise(resolve => {
            const xhr = new XMLHttpRequest();
            xhr.open(method, url);
            for(const k in headers) xhr.setRequestHeader(k, headers[k]);
            xhr.responseType = 'arraybuffer';
            xhr.onreadystatechange = () => {
                if(xhr.readyState !== 4) return;
                const bytes = new Uint8Array(xhr.response);
                resolve({status: xhr.status, headers: xhr.getAllResponseHeaders(), length: bytes.length, sum: bytes.reduce((a, b) => (a * 31 + b) % 1000003, 0), text: new TextDecoder().decode(bytes.subarray(0, 200))});
            };
            xhr.send(body && new TextEncoder().encode(body).buffer);
        });
    }, url, method, headers, body);
    const answer = () => page.evaluate(() => Promise.race([window.answer, new Promise(r => setTimeout(() => r('no answer: ' + (document.getElementById('msproxy-box')?.innerText ?? '')), 15000))]));
    const dialog = () => page.waitForSelector('#msproxy-box', {timeout: 30000}).then(() => page.$eval('#msproxy-box', b => b.innerText));
    const open = () => page.$('#msproxy-box').then(Boolean);
    const request = async(...args) => { await start(...args); return answer(); };

    await reload({url: wispUrl});
    let r = await request('http://cors.test/');
    check('a site that allows web pages is contacted directly', r.text === 'hello from cors.test' && !await open() && !connections, r);

    await start('http://blocked.test/');
    let text = await dialog();
    check('a blocked site brings up the question', text.includes('blocked.test') && text.includes('not encrypted'), text);
    check('nothing reaches the proxy before the answer', connections === 0, connections);
    await page.click('#msproxy-no');
    r = await answer();
    check('refusing fails the request', r.status === 0 && connections === 0, r);
    r = await request('http://blocked.test/');
    check('and does not ask again', r.status === 0 && !await open(), r);

    await reload();
    await start('http://blocked.test/a', 'GET', {Authorization: 'token t', 'User-Agent': 'fixture'});
    text = await dialog();
    await page.click('#msproxy-yes');
    r = await answer();
    let last = seen.at(-1);
    check('agreeing gets the answer', r.status === 200 && r.text === 'hello from blocked.test' && /x-test: yes/i.test(r.headers), r);
    check('with the headers the mod set', last.headers.authorization === 'token t' && last.headers['user-agent'] === 'fixture', last.headers);
    r = await request('http://blocked.test/binary');
    check('the next request does not ask, and binary data survives', r.length === binary.length && r.sum === binary.reduce((a, b) => (a * 31 + b) % 1000003, 0) && !await open(), r);
    r = await request('http://blocked.test/missing');
    check('error statuses come through', r.status === 404 && r.text === 'no such page', r);
    r = await request('http://blocked.test/redirect', 'GET', {Authorization: 'token t', 'X-Other': 'kept'});
    last = seen.at(-1);
    check('a redirect to another site loses the login', r.text === 'hello from other.test' && !last.headers.authorization && last.headers['x-other'] === 'kept', [r, last]);
    await start('http://blocked.test/to-local');
    text = await dialog();
    check('a redirect to a local address is refused', text.includes('local address') && !reached.some(a => a.startsWith('127.')), [text, reached]);
    await page.click('#msproxy-no');
    await answer();

    await reload({url: wispUrl, sites: ['http://blocked.test']});
    await start('http://blocked.test/to-localhost');
    text = await dialog();
    check('also when it is written with a final dot', text.includes('local address') && !reached.some(a => a.startsWith('localhost')), [text, reached]);
    await page.click('#msproxy-no');
    await answer();

    await reload({url: wispUrl, sites: ['http://blocked.test']});
    r = await page.evaluate(() => new Promise(resolve => {
        const xhr = new XMLHttpRequest(), results = [];
        const go = url => { xhr.open('GET', url); xhr.onreadystatechange = () => { if(xhr.readyState === 4) next(); }; xhr.send(); };
        const next = () => { results.push(xhr.responseText || xhr.response); if(results.length === 3) resolve(results); else go(results.length === 1 ? 'http://cors.test/' : 'http://blocked.test/again'); };
        setTimeout(resolve, 8000, results);
        go('http://blocked.test/');
    }));
    check('one request object can be used again', r.join() === 'hello from blocked.test,hello from cors.test,hello from blocked.test', r);

    await reload({url: wispUrl});
    await page.evaluate(() => {
        window.results = [];
        for(const url of ['http://blocked.test/', 'http://blocked.test/late']){
            const xhr = new XMLHttpRequest();
            xhr.open('GET', url);
            xhr.onreadystatechange = () => { if(xhr.readyState === 4) results.push(xhr.status); };
            xhr.send();
        }
    });
    await dialog();
    await page.click('#msproxy-no');
    await new Promise(r => setTimeout(r, 3000));
    check('refusing also covers requests already under way', !await open() && await page.evaluate(() => results.join()) === '0,0', await page.evaluate(() => results));

    await reload();
    await start('http://simple.test/', 'POST', {}, 'x');
    await dialog();
    await page.click('#msproxy-no');
    r = await answer();
    check('a refused POST still goes out directly, once', r.text === 'hello from simple.test' && seen.filter(s => s.method === 'POST').length === 1 && !connections, [r, seen]);

    await page.evaluate(() => localStorage.setItem('mindustryweb.proxy.test', '1500'));
    await page.evaluate(c => localStorage.setItem('mindustryweb.proxy', JSON.stringify(c)), {url: wispUrl, sites: ['http://blocked.test']});
    await page.reload();
    r = await request('http://blocked.test/slow');
    check('a slow download is not cut off', r.text === 'xxxxxxxx', r);

    await reload({url: wispUrl});
    await start('http://blocked.test/post', 'POST', {}, '{"a":1}');
    await dialog();
    check('a blocked POST was not sent directly', !seen.some(s => s.method === 'POST'), seen);
    await page.click('#msproxy-remember');
    await page.click('#msproxy-yes');
    r = await answer();
    const posts = seen.filter(s => s.method === 'POST');
    check('and arrives once', r.status === 200 && posts.length === 1 && posts[0].body === '{"a":1}', [r, posts]);
    await reload();
    r = await request('http://blocked.test/');
    check('a remembered site is not asked about after a reload', r.status === 200 && connections === 1, r);
    await page.evaluate(() => window.__msProxySettings());
    check('and is listed in the settings', (await dialog()).includes('http://blocked.test'), await dialog());
    await page.click('#msproxy-sites button');
    await page.click('#msproxy-save');
    await reload();
    await start('http://blocked.test/');
    check('where it can be removed', !!await dialog());
    await page.click('#msproxy-no');

    r = await request('http://down.invalid/');
    check('a site that is down brings up no question', r.status === 0 && !await open(), r);
    r = await request('http://192.168.1.1/').catch(e => e.message);
    check('local addresses are never offered', r.status === 0 && !await open(), r);

    await reload({url: wispUrl});
    await start('https://secure.test/');
    text = await dialog();
    check('https explains what the proxy sees', text.includes('stay encrypted'), text);
    if(screenshot) await page.screenshot({path: screenshot});
    await page.click('#msproxy-yes');
    await page.waitForSelector('#msproxy-box .msproxy-warn');
    text = await dialog();
    check('an untrusted certificate is refused', text.includes('did not work') && seen.filter(s => s.host === 'secure.test' && s.method === 'GET').length === 1 /* the direct one */, [text, seen]);
    await page.click('#msproxy-no');
    await answer();

    await reload({url: 'ws://127.0.0.1:1/'});
    await start('http://blocked.test/');
    await dialog();
    await page.click('#msproxy-yes');
    await page.waitForSelector('#msproxy-box .msproxy-warn + p', {timeout: 70000});
    await page.waitForFunction(() => document.querySelector('#msproxy-box').innerText.includes('did not work'), {timeout: 70000});
    await page.$eval('#msproxy-url', (e, url) => { e.value = url; }, wispUrl);
    await page.click('#msproxy-yes');
    r = await answer();
    check('after a dead proxy, another can be entered', r.status === 200, r);

    await reload({url: wispUrl, user: 'player'});
    await start('http://blocked.test/');
    await dialog();
    await page.type('#msproxy-pass', 'wrong');
    await page.click('#msproxy-yes');
    await page.waitForFunction(() => document.querySelector('#msproxy-box')?.innerText.includes('wrong user name or password'), {timeout: 70000}).then(() => check('a wrong password is reported', true), () => check('a wrong password is reported', false));
    await page.$eval('#msproxy-pass', e => { e.value = 'sécret'; });
    await page.click('#msproxy-yes');
    r = await answer();
    check('and the right one works', r.status === 200, r);
    check('the password is not stored for good', !await page.evaluate(() => JSON.stringify(localStorage).includes('sécret')));

    if(tls){
        await reload({url: wispUrl, sites: [new URL(tls).origin]});
        r = await request(tls);
        check(`${tls} answers through the proxy`, r.status === 200, r);
        console.log('     ', reached.join(' '), r.text?.slice(0, 80));
    }
}finally{
    await browser.close();
    for(const s of [sites, secure, page_]) s.close();
    wisp.clients.forEach(c => c.terminate());
    wisp.close();
}
console.log(failed ? `WEB PROXY TEST FAIL (${failed})` : 'WEB PROXY TEST PASS');
process.exit(failed ? 1 : 0);
