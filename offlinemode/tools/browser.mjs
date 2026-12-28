// Shared browser setup for the headless tests in this folder.
//
// puppeteer-core and ws are deliberately not project dependencies. They are
// looked up, in order, from this folder upwards (a local `npm i puppeteer-core
// ws` works), from NODE_PATH, and from the original dev machine's checkout.
// Chrome comes from CHROME_PATH, else the first installed candidate below.
import {createRequire} from 'module';
import fs from 'fs';

const bases = [import.meta.url, '/Users/chon/code/mindustry-web/package.json'];

export function requireTool(name){
    for(const base of bases){
        try{ return createRequire(base)(name); }catch(e){ if(e.code !== 'MODULE_NOT_FOUND') throw e; }
    }
    throw new Error(`${name} not found: run "npm i ${name}" or point NODE_PATH at a node_modules folder that has it`);
}

export const chromePath = [
    process.env.CHROME_PATH,
    process.env.HOME + '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/opt/pw-browsers/chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
].find(p => p && fs.existsSync(p));
