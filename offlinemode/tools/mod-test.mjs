// Boots the built game with mods installed and checks that each one loaded:
// state "enabled", nothing in erroredContent, and every content file in the
// mod registered as content of that mod.
//
// Usage:
//   node tools/mod-test.mjs [mod ...] [--save world.msav] [--expect-rejected]
//                           [--bundled] [--expect-lines file] [--screenshot out.png]
//
// Each mod is a folder (zipped on the fly) or a .zip/.jar file. The default is
// every folder in tools/fixtures/mods. Mods are written straight into the
// game's IndexedDB storage (mindustry/mods/), as an import followed by a reload
// would leave them. --expect-rejected inverts the check: the game must boot
// without the given mods and log why. --save also opens a save from the Load Game
// dialog and lets it run: it must contain modded blocks or units and log no
// errors. tools/fixtures/data-mod-world.msav (made with the official v160.8
// server) has every block and unit of the data fixture; it is opened by default.
//
// --bundled installs nothing and checks the mods compiled in with -PmodJars.
//
// --expect-lines: the lines that scripts print as "check ..." must be exactly
// those in the file, in order. js-mod-expected.txt is from the v160.8 server.
//
// The mod list comes from window.__msModState, set by
// backend-teavm/src/mindustry/teavm/ModState.java once loading finishes.
import http from 'http';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {crc32} from 'zlib';
import {requireTool, chromePath} from './browser.mjs';

const puppeteer = requireTool('puppeteer-core');
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '../backend-teavm/build/web');

const args = process.argv.slice(2);
let screenshot = null, expectRejected = false, save = null, fixtureWorld = false, bundled = false, expectLines = null;
const mods = [];
for(let i = 0; i < args.length; i++){
    if(args[i] === '--screenshot') screenshot = args[++i];
    else if(args[i] === '--save') save = path.resolve(args[++i]);
    else if(args[i] === '--bundled') bundled = true;
    else if(args[i] === '--expect-lines') expectLines = fs.readFileSync(args[++i], 'utf8').trim().split('\n');
    else if(args[i] === '--expect-rejected') expectRejected = true;
    else mods.push(path.resolve(args[i]));
}
if(!mods.length && !bundled){
    const dir = path.join(here, 'fixtures/mods');
    for(const name of fs.readdirSync(dir)) mods.push(path.join(dir, name));
    fixtureWorld = !save;
    save ??= path.join(here, 'fixtures/data-mod-world.msav');
}

/** Folder -> zip bytes, uncompressed. Keeps the fixtures readable in git. */
function zipFolder(dir){
    const local = [], central = [];
    let offset = 0;
    for(const rel of fs.readdirSync(dir, {recursive: true})){
        const file = path.join(dir, rel);
        if(!fs.statSync(file).isFile()) continue;
        const name = Buffer.from(rel.split(path.sep).join('/')), data = fs.readFileSync(file);
        const meta = Buffer.alloc(26); // the fields local and central headers share
        meta.writeUInt16LE(20, 0);
        meta.writeUInt16LE(0x21, 8); // DOS date 1980-01-01
        meta.writeUInt32LE(crc32(data), 10);
        meta.writeUInt32LE(data.length, 14);
        meta.writeUInt32LE(data.length, 18);
        meta.writeUInt16LE(name.length, 22);
        local.push(Buffer.from('PK\x03\x04', 'latin1'), meta, name, data);
        const tail = Buffer.alloc(14);
        tail.writeUInt32LE(offset, 10);
        central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), meta, tail, name);
        offset += 30 + name.length + data.length;
    }
    const dirBytes = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.write('PK\x05\x06', 0, 'latin1');
    end.writeUInt16LE(central.length / 4, 8);
    end.writeUInt16LE(central.length / 4, 10);
    end.writeUInt32LE(dirBytes.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, dirBytes, end]);
}

const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if(p === '/__blank'){ // same origin, no game: lets us fill IndexedDB first
        res.writeHead(200, {'Content-Type': 'text/html'}); res.end('<p>');
        return;
    }
    const file = path.join(webDir, p.endsWith('/') ? p + 'index.html' : p);
    if(!file.startsWith(webDir) || !fs.existsSync(file) || !fs.statSync(file).isFile()){
        res.writeHead(404); res.end('not found: ' + p);
        return;
    }
    const type = {'.html': 'text/html', '.js': 'text/javascript'}[path.extname(file)];
    res.writeHead(200, {'Content-Type': type || 'application/octet-stream', 'Cache-Control': 'no-cache'});
    fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await puppeteer.launch({
    headless: true, executablePath: chromePath,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage']
});
const failures = [];
try{
    const page = await browser.newPage();
    await page.setViewport({width: 1280, height: 800});
    const lines = [];
    page.on('console', m => { lines.push(m.text()); console.log('[console]', m.text()); });
    page.on('pageerror', e => failures.push('page error: ' + e.message));

    await page.goto(base + '/__blank');
    const files = {};
    for(const mod of mods){
        const folder = fs.statSync(mod).isDirectory();
        const name = path.basename(mod) + (folder ? '.zip' : '');
        files['mindustry/mods/' + name] = (folder ? zipFolder(mod) : fs.readFileSync(mod)).toString('base64');
    }
    if(save) files['mindustry/saves/1.msav'] = fs.readFileSync(save).toString('base64');
    await page.evaluate(files => new Promise((resolve, reject) => {
        const open = indexedDB.open('mindustry-fs', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('files');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const tx = open.result.transaction('files', 'readwrite');
            for(const [key, data] of Object.entries(files)){
                tx.objectStore('files').put(Uint8Array.from(atob(data), c => c.charCodeAt(0)), key);
            }
            tx.oncomplete = () => { open.result.close(); resolve(); };
            tx.onerror = () => reject(tx.error);
        };
    }), files);

    await page.goto(base + '/', {waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => window.__msModState && !document.getElementById('ms-boot'), {timeout: 150000});
    await new Promise(r => setTimeout(r, 2000)); // let frame-loop errors surface
    const click = async(x, y, settle) => {
        await page.mouse.click(x, y);
        await new Promise(r => setTimeout(r, settle));
    };
    if(save){
        const before = lines.length;
        await click(240, 231, 2500); // Play
        await click(506, 437, 2500); // Load Game
        await click(500, 440, 1000); // the only slot
        await page.waitForFunction(() => window.__msModWorld, {timeout: 30000}).catch(() => {});
        await new Promise(r => setTimeout(r, 8000)); // let the modded content update and draw
        const world = JSON.parse(await page.evaluate(() => window.__msModWorld || 'null'));
        console.log('[mod-test] world', JSON.stringify(world));
        if(!world) failures.push('the save did not open');
        else if(!Object.keys(world).length) failures.push('the save contains no modded blocks or units');
        if(fixtureWorld && Object.keys(world ?? {}).length !== 7) failures.push('expected the 4 blocks and 3 units of the data fixture');
        for(const l of lines.slice(before)) if(l.includes('[E]')) failures.push('error in world: ' + l.slice(0, 300));
    }
    if(expectLines){
        const printed = lines.map(l => l.replace(/\x1b\[\d+m/g, '').match(/\.js\]: (check .*)/)?.[1]).filter(Boolean);
        for(let i = 0; i < Math.max(printed.length, expectLines.length); i++){
            if(printed[i] !== expectLines[i]) failures.push(`script printed "${printed[i]}" instead of "${expectLines[i]}"`);
        }
    }
    const panel = await page.evaluate(() => document.getElementById('ms-diag')?.innerText);
    if(panel) failures.push('the page shows its error panel: ' + panel.split('\n')[0]);
    if(screenshot){
        fs.mkdirSync(path.dirname(path.resolve(screenshot)), {recursive: true});
        await page.screenshot({path: screenshot});
    }

    const loaded = JSON.parse(await page.evaluate(() => window.__msModState));
    console.log('[mod-test]', JSON.stringify(loaded));
    if(expectRejected){
        if(loaded.length) failures.push('expected no mods, got ' + loaded.map(m => m.name));
        if(!lines.some(l => l.includes('needs a mod build'))) failures.push('no "needs a mod build" message was logged');
    }else{
        const expected = bundled ? fs.readdirSync(path.join(webDir, 'bundled-mods')).length : mods.length;
        if(!expected || loaded.length !== expected) failures.push(`${loaded.length} of ${expected} mods loaded`);
        // printed by the Java fixture, which checks itself
        const own = loaded.some(m => m.name === 'fixture-java') && lines.filter(l => l.includes('[fixture-java]'));
        if(own && !(own.length && own.every(l => l.includes('all checks passed')))) failures.push('fixture-java: ' + (own.join('; ') || 'its checks did not run'));
        for(const m of loaded){
            if(m.state !== 'enabled') failures.push(`${m.name}: state is ${m.state}`);
            for(const e of m.errors) failures.push(`${m.name}: error in ${e}`);
            const source = mods.find(f => path.basename(f) === path.basename(m.file, '.zip') && fs.statSync(f).isDirectory());
            const content = source && path.join(source, 'content');
            if(!content || !fs.existsSync(content)) continue;
            for(const rel of fs.readdirSync(content, {recursive: true})){
                if(!/\.h?json$/.test(rel)) continue;
                // An override of vanilla content keeps the vanilla name and owner.
                const name = path.basename(rel).replace(/\.h?json$/, '');
                if(!m.content.includes(`${m.name}-${name}`) && !m.overrides.includes(name)) failures.push(`${m.name}: ${rel} was not registered`);
            }
        }
    }
}catch(e){
    failures.push(String(e));
}finally{
    await browser.close();
    server.close();
}
for(const f of failures) console.log('FAIL ', f);
console.log(failures.length ? 'MOD TEST FAIL' : 'MOD TEST PASS');
process.exit(failures.length ? 1 : 0);
