// node subs.mjs  (run from $LIB) → out/subs.json: one cue per spoken segment, same text the page burns in
import fs from 'fs'; import path from 'path'; import url from 'url';
const LIB = process.env.LIB; const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const { openDemo, closeServer } = await import(path.join(LIB, 'core/render/page.mjs'));
const { browser, page } = await openDemo(HERE, { w: 1920, h: 1080, q: '', gl: false });
const subs = await page.evaluate(() => window.SEGSUBS);
fs.mkdirSync(path.join(HERE, 'out'), { recursive: true }); fs.writeFileSync(path.join(HERE, 'out/subs.json'), JSON.stringify(subs));
console.log('subs', subs.length); await browser.close(); closeServer();
