// START-INTRO "Kiek mol in" (24.12.2026) -- gezeichnet statt Video.
//
// Ibo: "den Anfang Animation noch besser machen", danach "Intro bauen ist gut".
// Was schiefgehen kann, ohne dass es jemand merkt:
//   - der gruene Schirm bleibt stehen (Worker startet nicht, kein 'load')
//   - der Grund wird zu frueh durchsichtig: man sieht die halb geladene Seite
//   - der Zeichner benutzt etwas von der Seite -> im Worker ein Fehler
//   - am Ende deckt das Guckloch die Ecken nicht: gruene Zipfel springen weg
// Der Zeichner wird hier AUSGEFUEHRT, mit einer Leinwand, die mitschreibt.
// Ob es im Browser laeuft, misst werkzeug/start-intro-messen.js.
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var W = path.join(__dirname, '..');
var H = fs.readFileSync(path.join(W, 'index.html'), 'utf8');
var n = 0, ok = 0;
function t(l, c, x) { n++; if (c === true) ok++; console.log((c === true ? 'OK  ' : 'FAIL') + ' | ' + l + (c === true ? '' : '  -> ' + x)); }
var a = H.indexOf('<div id="splashScreen"'), skriptA = H.indexOf('<script>', a) + 8, skriptE = H.indexOf('</script>', a);
var block = H.slice(a, skriptE), code = H.slice(skriptA, skriptE);

// ---- Seite nachbauen: zaehlt Zeit und Bilder von Hand ----
function seite(o) {
    o = o || {};
    var uhr = [], bilder = [], jetzt = 0, kreise = [], loch = 0, ereignis = {}, einf = 0, klassen = {}, laeufe = [];
    function leinwand() {
        var op = 'source-over', letzter = null, c = {};
        ['save', 'restore', 'translate', 'scale', 'setTransform', 'clearRect', 'fillRect', 'beginPath', 'rect', 'clip', 'stroke'].forEach(function (k) { c[k] = function () { if (k === 'restore') op = 'source-over'; }; });
        c.arc = function (x, y, r) { letzter = { x: x, y: y, r: r }; };
        c.fill = function () { if (op === 'destination-out') loch = letzter; };
        c.createRadialGradient = c.createLinearGradient = function () { return { addColorStop: function () {} }; };
        Object.defineProperty(c, 'globalCompositeOperation', { set: function (v) { op = v; }, get: function () { return op; } });
        return c;
    }
    var bild = { getContext: function () { if (o.ohneBild) throw new Error('kein Bild'); return leinwand(); } };
    var splash = { classList: { add: function (k) { klassen[k] = true; } }, parentNode: { removeChild: function () { splash.parentNode = null; } } };
    var win = { innerWidth: o.w || 390, innerHeight: o.h || 844, devicePixelRatio: 3, matchMedia: function () { return { matches: !!o.ruhig }; }, addEventListener: function (k, f) { ereignis[k] = f; } };
    var spei = o.gesehen ? { kmi_splash_seen: '1' } : {};
    var k = { window: win, console: console, Math: Math, Object: Object, Path2D: function () {}, showOnboarding: function () { einf++; },
        document: { readyState: o.fertig ? 'complete' : 'loading', getElementById: function (i) { return i === 'splashScreen' ? splash : bild; } },
        sessionStorage: { getItem: function (x) { return spei[x] || null; }, setItem: function (x, v) { spei[x] = v; } },
        setTimeout: function (f, ms) { uhr.push({ f: f, um: jetzt + (ms || 0) }); }, requestAnimationFrame: function (f) { if (!o.keinTakt) bilder.push(f); } };
    if (o.worker) {
        win.Worker = win.OffscreenCanvas = function () {};
        bild.transferControlToOffscreen = function () { return bild; };
        k.URL = { createObjectURL: function (b) { return b; } }; k.Blob = function (t2) { this.text = t2.join(''); };
        k.Worker = function (b) {
            var ich = this, innen = { Math: Math, Object: Object, Path2D: function () {}, requestAnimationFrame: k.requestAnimationFrame, postMessage: function (w) { laeufe.push(w); ich.onmessage({ data: w }); } };
            vm.createContext(innen); vm.runInContext(b.text, innen);
            ich.postMessage = function (d) { innen.onmessage({ data: d }); }; ich.terminate = function () { bilder = []; };
        };
    }
    vm.createContext(k); vm.runInContext(code, k);
    return {
        bis: function (ms, schritt) {
            while (jetzt < ms && splash.parentNode) {
                jetzt += schritt || 16;
                var f = uhr.filter(function (u) { return u.um <= jetzt; }); uhr = uhr.filter(function (u) { return u.um > jetzt; }); f.forEach(function (u) { u.f(); });
                var b = bilder; bilder = []; b.forEach(function (g) { g(jetzt); });
            }
            return jetzt;
        },
        laden: function () { ereignis.load && ereignis.load(); },
        weg: function () { return !splash.parentNode; }, klassen: klassen, einf: function () { return einf; }, loch: function () { return loch; }, win: win, laeufe: laeufe
    };
}

[['Handy', 390, 844], ['schmales Handy', 320, 568], ['iPad quer', 1180, 820], ['PC', 1920, 1080]].forEach(function (g) {
    var s = seite({ w: g[1], h: g[2], fertig: true }), ende = s.bis(6000), l = s.loch();
    t(g[0] + ': läuft durch und ist nach ' + ende + ' ms weg', s.weg() && ende > 2000 && ende < 2700, ende);
    var ecke = l && Math.max(Math.hypot(l.x, l.y), Math.hypot(g[1] - l.x, l.y), Math.hypot(l.x, g[2] - l.y), Math.hypot(g[1] - l.x, g[2] - l.y));
    t(g[0] + ': am Ende deckt das Guckloch den ganzen Schirm, bis in die Ecken', !!l && l.r >= ecke, JSON.stringify(l) + ' Ecke ' + ecke);
});
var s = seite({ worker: true, fertig: true }), e = s.bis(6000);
t('im eigenen Prozess: der Zeichner kommt ohne die Seite aus und meldet da/fertig', s.weg() && s.laeufe.join() === 'da,fertig', s.laeufe.join());
t('danach kommt die Einführung für neue Gäste, genau einmal', s.einf() === 1, s.einf());

s = seite(); s.bis(2400);
t('App lädt noch: das Logo bleibt stehen, der Grund bleibt dicht', !s.weg() && !s.klassen.flug, JSON.stringify(s.klassen));
s.laden(); e = s.bis(6000);
t('App ist da: hineinfliegen, dann weg (' + e + ' ms)', s.weg() && s.klassen.flug === true && !s.klassen.weg && e < 3500, e);
s = seite(); e = s.bis(9000);
t('"load" kommt nie: nach ' + e + ' ms trotzdem weg', s.weg() && e < 5000, e);
s = seite({ keinTakt: true, fertig: true }); e = s.bis(9000);
t('kein einziges Bild: nach ' + e + ' ms weiter, kein grüner Schirm', s.weg() && e < 2200, e);
s = seite({ ohneBild: true, fertig: true });
t('Zeichnen geht gar nicht: sofort weiter', s.weg(), '');
s = seite({ ohneBild: true, worker: true, fertig: true }); e = s.bis(9000);
t('Zeichnen geht im eigenen Prozess nicht: gleich weiter', s.weg() && e < 700, e);
t('zweites Mal in derselben Sitzung: kein Intro', seite({ gesehen: true }).weg(), '');
t('"Bewegung reduzieren": kein Intro', seite({ ruhig: true }).weg(), '');
s = seite({ fertig: true }); s.bis(400); s.bis(2600, 400);
t('Aussetzer (400 ms) lässt nichts überspringen, nur kurz langsamer', !s.weg(), 'schon weg');

t('Grund erst beim Flug durchsichtig', /#splashScreen \{[^}]*background: #003d33;/.test(block) && /#splashScreen\.flug \{ background: none; \}/.test(block), '');
t('nichts nachzuladen: keine Datei, kein fremder Server', !/https?:\/\/|\/intro\/|<video|\.webm|\.mp4/.test(block), '');
t('klein (' + Math.round(block.length / 1024) + ' KB, das Video hatte 100-210)', block.length < 20000, block.length);
t('altes Video ist raus', !/splashVideo|kiek-start-v5/.test(H) && !fs.existsSync(path.join(W, 'intro')), '');

console.log('\n' + (ok === n ? 'Alle ' + n + ' Tests bestanden.' : (n - ok) + ' von ' + n + ' Tests FEHLGESCHLAGEN.'));
process.exit(ok === n ? 0 : 1);
