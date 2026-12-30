// "Heute geschlossen" darf geplante Betriebsferien nicht loeschen (31.12.2026).
'use strict';
var fs = require('fs'), path = require('path');
var H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var ok = 0, alle = 0;
function t(n, b, x) { alle++; if (b) ok++; console.log((b ? 'OK   | ' : 'FAIL | ') + n + (b ? '' : '  -> ' + JSON.stringify(x))); }
function fn(name) { var i = H.search(new RegExp('(async )?function ' + name + '\\(')); return H.slice(i, H.indexOf('\n}', i) + 2); }
var tag = function (d) { return new Date(Date.now() + d * 86400000).toLocaleDateString('sv-SE'); };
var V = function (a, b) { return 'vacation:' + tag(a) + ':' + tag(b); };
var db = [];
var schreib = new Function('sbRead', 'fetch', 'SUPABASE_URL', 'SUPABASE_KEY', 'kmiToken', 'APP_DATA', fn('urlaubSchreiben') + ';return urlaubSchreiben;')(
    async function () { return { json: async function () { return [{ features: db.slice() }]; } }; },
    async function (u, o) { db = JSON.parse(o.body).features; return { ok: true, json: async function () { return [{ features: db }]; } }; }, '', '', function () {}, {});
var info = new Function(fn('getVacationInfo') + ';return getVacationInfo;')();
(async function () {
    db = ['pickup', V(-9, -8), V(10, 20)];
    await schreib('R', V(0, 0), true);
    t('heute zu: geplante Ferien bleiben, alte fallen weg', JSON.stringify(db) === JSON.stringify(['pickup', V(10, 20), V(0, 0)]), db);
    var i = info({ features: db });
    t('der Gast sieht: heute zu', i && i.active && i.to === tag(0), i);
    t('und fuer die Ferienzeit wird nicht reserviert, fuer morgen schon', i.coversDate(tag(12)) && !i.coversDate(tag(1)));
    await schreib('R', null, true);
    t('wieder oeffnen: nur heute faellt weg', JSON.stringify(db) === JSON.stringify(['pickup', V(10, 20)]), db);
    i = info({ features: db }); t('danach offen, Ferien weiter geplant', i && !i.active && i.from === tag(10), i);
    db = [V(-2, 5)]; await schreib('R', V(0, 0), true);
    t('mitten in den Ferien "heute zu": Ferien bleiben, kein zweiter Eintrag', db.length === 1 && db[0] === V(-2, 5), db);
    db = [V(10, 20)]; await schreib('R', V(30, 40)); t('neue Ferien im Formular ersetzen die alten', JSON.stringify(db) === JSON.stringify([V(30, 40)]), db);
    await schreib('R', null); t('Ferien loeschen loescht alles', db.length === 0, db);
    t('keine Ferien: kein Hinweis', info({ features: ['pickup', V(-9, -1)] }) === null);
    t('beide Knoepfe nutzen den schonenden Weg', /_patchVacation\('vacation:' \+ heute \+ ':' \+ heute, true\)/.test(fn('dashHeuteZu')) && /_patchVacation\(null, true\)/.test(fn('gastStandFerienEnde')));
    console.log('\n' + ok + '/' + alle + ' bestanden'); process.exit(ok === alle ? 0 : 1);
})();
