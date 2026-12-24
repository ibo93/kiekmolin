// LEER IST NICHT VOLL (23.12.2026). Gemessen bei der Greetsieler Boerse um
// 22:34: 15 Tische, 0 Reservierungen, 0 Sperrungen -- und die Karte schrieb
// rot "Heute ausgebucht", nur weil alle Uhrzeiten schon vorbei waren.
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var n = 0, ok = 0;
function t(l, c, x) { n++; if (c === true) ok++; console.log((c === true ? 'OK  ' : 'FAIL') + ' | ' + l + (c === true ? '' : '  -> ' + x)); }
function fn(name, q) { q = q || H; var i = q.indexOf('function ' + name + '('); if (i < 0) return ''; if (q.slice(i - 6, i) === 'async ') i -= 6; var d = 0, j = q.indexOf('{', i); for (var k = j; k < q.length; k++) { if (q[k] === '{') d++; else if (q[k] === '}') { d--; if (!d) return q.slice(i, k + 1); } } return ''; }
async function karte(uhr, zeiten, belegung, quelle) {
  function D() { return new Date(2026, 11, 23, uhr[0], uhr[1]); }
  function antwort(b) { return Promise.resolve({ ok: true, json: function () { return Promise.resolve(b); } }); }
  var sb = { SUPABASE_URL: 'x', SUPABASE_KEY: 'k', kmiToken: function () { return 'k'; }, todayStrLocal: function () { return '2026-12-23'; },
    generateReservationSlots: function () { return zeiten; }, sbRead: function () { return antwort([{ id: 1 }, { id: 2 }]); },
    fetch: function () { return antwort({ ok: true, belegung: belegung }); }, Date: D };
  vm.createContext(sb);
  vm.runInContext('var _slotSpeicher = {};' + ['belegungHolen', 'getTableAvailabilityByTime', 'heuteNichtFreiText', '_slotEinerKarte'].map(function (f) { return fn(f, quelle); }).join('\n'), sb);
  var el = { innerHTML: '' }; await sb._slotEinerKarte('r1', el); return el.innerHTML;
}
(async function () {
  var Z = ['18:00', '20:00', '21:00'], h;
  h = await karte([22, 34], Z, []);
  t('22:34, nichts gebucht: "keine Reservierung mehr möglich", nicht ausgebucht', /Heute keine Reservierung mehr möglich/.test(h) && !/ausgebucht|#ef4444/.test(h), h);
  h = await karte([12, 0], [], []);
  t('Heute gar keine Zeiten (Ruhetag): "Heute keine Reservierungen"', /Heute keine Reservierungen</.test(h) && !/ausgebucht/.test(h), h);
  h = await karte([19, 0], Z, []);
  t('19:00, nichts gebucht: 2 Uhrzeiten verfügbar', /2 Uhrzeiten verfügbar/.test(h), h);
  h = await karte([12, 0], Z, [{ reservation_time: '00:00:00', status: 'blocked' }]);
  t('Ganzer Tag gesperrt: bleibt "Heute ausgebucht"', /Heute ausgebucht/.test(h), h);
  h = await karte([19, 0], Z, [{ reservation_time: '20:00:00', status: 'blocked' }, { reservation_time: '21:00:00', status: 'blocked' }]);
  t('Alle restlichen Uhrzeiten gesperrt: "Heute ausgebucht"', /Heute ausgebucht/.test(h), h);
  var B = []; Z.forEach(function (z) { B.push({ reservation_time: z + ':00', status: 'confirmed' }, { reservation_time: z + ':00', status: 'confirmed' }); });
  h = await karte([12, 0], Z, B);
  t('Alle Tische belegt: "Heute ausgebucht"', /Heute ausgebucht/.test(h), h);
  var kaputt = H.replace("return leerWeil('vorbei')", 'return []');
  h = await karte([22, 34], Z, [], kaputt);
  t('Gegenprobe: ohne Grund kommt der alte Fehler zurück', kaputt !== H && /Heute ausgebucht/.test(h), h);
  t('Kiek nutzt denselben Text statt fest "Ausgebucht"', /heuteNichtFreiText\(slots\)/.test(fn('handleAsyncTableQuery')) && !/: 'Ausgebucht';/.test(fn('handleAsyncTableQuery')), '');
  console.log('\n' + ok + '/' + n + ' bestanden'); process.exit(ok === n ? 0 : 1);
})();
