// START-INTRO IM ECHTEN BROWSER MESSEN (08.10.2026)
//
// Gezeichnetes Intro (24.12.2026, vorher ein Video). Ein Textvergleich sieht
// nicht, ob es wirklich läuft, ruckelt, danach verschwindet oder hängt.
// Das hier lädt index.html in Chromium und schaut nach.
//
//   npm i --no-save playwright-core
//   node werkzeug/start-intro-messen.js
//
// Bilder: werkzeug/ausgabe/intro-*.png
'use strict';
var path = require('path'), fs = require('fs'), http = require('http');
var chromium = require('playwright-core').chromium;
var WURZEL = path.join(__dirname, '..'), AUS = path.join(__dirname, 'ausgabe');
var CHROM = process.env.CHROMIUM || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
var PORT = 8787;
var TYP = { '.html': 'text/html; charset=utf-8', '.webm': 'video/webm', '.mp4': 'video/mp4', '.png': 'image/png', '.woff2': 'font/woff2', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
if (!fs.existsSync(AUS)) fs.mkdirSync(AUS);

(async function () {
  var srv = http.createServer(function (q, r) {
    var p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
    var f = path.join(WURZEL, p);
    if (f.indexOf(WURZEL) !== 0 || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': TYP[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f));
  }).listen(PORT);
  var b = await chromium.launch({ executablePath: CHROM, args: ['--no-sandbox'] });
  var rot = 0, n = 0;
  function pruef(text, ok, mehr) { n++; if (!ok) rot++; console.log((ok ? 'OK  ' : 'FAIL') + ' | ' + text + (ok ? '' : '  -> ' + (mehr || ''))); }

  async function seite(opt) {
    opt = opt || {};
    var ctx = await b.newContext({ viewport: opt.viewport || { width: 390, height: 844 }, deviceScaleFactor: opt.dpr || 3, reducedMotion: opt.ruhig ? 'reduce' : 'no-preference', serviceWorkers: 'block' });
    await ctx.addInitScript(function () { try { localStorage.setItem('kmi_onboarded', 'true'); localStorage.setItem('kmi_consent', 'essential'); } catch (e) {} });
    // Fremde Server (Supabase, Schriften) gibt es hier nicht -- leer antworten.
    await ctx.route(/^https?:\/\/(?!localhost)/, function (rt) { return rt.fulfill({ status: 200, contentType: 'application/json', body: '[]' }); });
    if (opt.alt) await ctx.addInitScript(function () { delete window.OffscreenCanvas; delete HTMLCanvasElement.prototype.transferControlToOffscreen; });
    // Meldungen des eigenen Prozesses mitschreiben, Bildabstände darin messen.
    await ctx.addInitScript(function () { window._m = []; var W = window.Worker; if (!W) return; window.Worker = function (u) { var w = new W(u); w.addEventListener('message', function (e) { window._m.push([String(e.data), Math.round(performance.now())]); }); return w; }; });
    var s = await ctx.newPage(), fehler = [];
    s.on('pageerror', function (e) { fehler.push(String(e.message || e).slice(0, 120)); });
    return { ctx: ctx, s: s, fehler: fehler };
  }

  function weg(s, ms) { return s.waitForFunction(function () { return !document.getElementById('splashScreen'); }, null, { timeout: ms || 7000, polling: 16 }).then(function () { return s.evaluate(function () { return Math.round(performance.now()); }); }).catch(function () { return -1; }); }
  function start(p) { return p.s.goto('http://localhost:' + PORT + '/', { waitUntil: 'commit' }); }
  async function einer(name, opt, foto) {
    var p = await seite(opt); if (opt.bremse) { var cdp = await p.ctx.newCDPSession(p.s); await cdp.send('Emulation.setCPUThrottlingRate', { rate: opt.bremse }); }
    await start(p);
    if (foto) { await p.s.waitForSelector('#splashScreen', { state: 'attached' }); await p.s.waitForTimeout(1250); await p.s.screenshot({ path: path.join(AUS, 'intro-' + foto + '-logo.png') }); }
    var e = await weg(p.s), m = await p.s.evaluate(function () { return window._m; });
    if (foto) await p.s.screenshot({ path: path.join(AUS, 'intro-' + foto + '-danach.png') });
    pruef(name + ': läuft und ist nach ' + (e / 1000).toFixed(1) + ' s weg', e > 1500 && e < 5600, e);
    if (!opt.alt) pruef(name + ': bis zum Ende gezeichnet, nicht abgebrochen (' + JSON.stringify(m) + ')', m.length === 2 && m[0][0] === 'da' && m[1][0] === 'fertig', JSON.stringify(m));
    pruef(name + ': kein Seitenfehler', !p.fehler.length, p.fehler.join(' | '));
    return p;
  }
  var p = await einer('Handy', {}, 'handy');
  await p.s.reload({ waitUntil: 'domcontentloaded' });
  pruef('gleiche Sitzung, neu geladen: kein zweites Intro', await p.s.evaluate(function () { return !document.getElementById('splashScreen'); }));
  await p.ctx.close();
  p = await einer('PC', { viewport: { width: 1360, height: 765 }, dpr: 1 }, 'pc'); await p.ctx.close();
  p = await einer('Handy, 4-fach gebremst', { bremse: 4 }); await p.ctx.close();
  p = await einer('älteres Gerät ohne eigenen Prozess', { alt: true }); await p.ctx.close();
  p = await seite({ ruhig: true }); await p.s.goto('http://localhost:' + PORT + '/', { waitUntil: 'domcontentloaded' });
  pruef('"Bewegung reduzieren": kein Intro', await p.s.evaluate(function () { return !document.getElementById('splashScreen'); }));
  await p.ctx.close();

  await b.close(); srv.close();
  console.log(rot ? rot + ' von ' + n + ' FEHLER' : 'Alle ' + n + ' in Ordnung.');
  process.exit(rot ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
