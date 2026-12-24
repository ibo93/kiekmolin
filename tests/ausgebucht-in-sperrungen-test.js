// "AUSGEBUCHT" MUSS UNTER SPERRUNGEN STEHEN (24.12.2026). Bei der Greetsieler
// Boerse lasen Gaeste "Ausgebucht", unter Sperrungen stand "Keine kommenden
// Sperrungen" -- der Eintrag liegt am Lokal (features), nicht bei den Sperren.
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var n = 0, ok = 0;
function t(l, c, x) { n++; if (c === true) ok++; console.log((c === true ? 'OK  ' : 'FAIL') + ' | ' + l + (c === true ? '' : '  -> ' + x)); }
function fn(name) { var i = H.indexOf('function ' + name + '('); if (i < 0) throw new Error('fehlt: ' + name); if (H.slice(i - 6, i) === 'async ') i -= 6; var d = 0, j = H.indexOf('{', H.indexOf(')', i)); for (var k = j; k < H.length; k++) { if (H[k] === '{') d++; else if (H[k] === '}') { d--; if (!d) return H.slice(i, k + 1); } } }
var J = new Date().getFullYear() + 1, V = J + '-05-01', B = J + '-05-31';
function welt(features, sperren) {
  var w = { patch: [], toast: [], box: { innerHTML: '' }, features: features };
  var sb = { window: {}, APP_DATA: { restaurants: [] }, SUPABASE_URL: 'x', SUPABASE_KEY: 'k', kmiToken: function () { return 't'; }, sperrKopf: function () { return {}; },
    todayStrLocal: function () { return J + '-01-01'; }, sperrDatumKurz: String, escapeHtml: String, sperrLokal: function () { return 'BOERSE'; }, getControlRestaurantId: function () { return 'ANDERES'; },
    ausgebuchtUI: function () { w.ui = true; }, showToast: function (m) { w.toast.push(m); }, document: { getElementById: function (id) { return id === 'blockKommende' ? w.box : null; } },
    sbRead: async function (u) { if (/\/restaurants\?/.test(u)) { if (w.features === 'kaputt') return { ok: false, status: 500 }; return { ok: true, json: async function () { return [{ features: w.features }]; } }; } return { ok: true, json: async function () { return sperren || []; } }; },
    fetch: async function (u, o) { w.patch.push([u, JSON.parse(o.body).features]); w.features = JSON.parse(o.body).features; return { ok: true, json: async function () { return [{ features: w.features }]; } }; } };
  vm.createContext(sb);
  vm.runInContext(['ausgebuchtZeitraeume', 'ausgebuchtDatum', 'ausgebuchtText', 'getVacationInfo', 'blockZeitraeumeHtml', 'blockKommendeLaden', 'ausgebuchtSpeichern', 'blockAusgebuchtWeg'].map(fn).join('\n'), sb);
  w.sb = sb; return w;
}
(async function () {
  var A = 'ausgebucht:' + V + ':' + B, w = welt(['lieferung', A]);
  await w.sb.blockKommendeLaden('BOERSE');
  t('Ausgebucht-Zeitraum steht unter Sperrungen, mit Löschen', /Ausgebucht: 1\. Mai – 31\. Mai/.test(w.box.innerHTML) && /blockAusgebuchtWeg\('/.test(w.box.innerHTML) && !/Keine kommenden/.test(w.box.innerHTML), w.box.innerHTML);
  await w.sb.blockAusgebuchtWeg(V + ':' + B); await new Promise(function (r) { setTimeout(r, 10); });
  t('Löschen trifft das Lokal der Sperrungen, nicht das der Übersicht', w.patch.length === 1 && /eq\.BOERSE/.test(w.patch[0][0]) && !w.ui, JSON.stringify(w.patch));
  t('Nur dieser Eintrag fällt weg', w.patch[0][1].join() === 'lieferung', JSON.stringify(w.patch[0][1]));
  t('Danach: "Keine kommenden Sperrungen"', /Keine kommenden Sperrungen/.test(w.box.innerHTML), w.box.innerHTML);
  w = welt([A], [{ reservation_date: V, reservation_time: '00:00:00', table_id: null }]); await w.sb.blockKommendeLaden('BOERSE');
  t('Neben echten Sperrungen steht beides', /Ausgebucht: /.test(w.box.innerHTML) && /ganzer Tag/.test(w.box.innerHTML), w.box.innerHTML);
  w = welt('kaputt'); await w.sb.blockKommendeLaden('BOERSE');
  t('Nicht lesbar: wird gesagt, kein "Keine kommenden Sperrungen"', /nicht prüfbar/.test(w.box.innerHTML) && !/Keine kommenden/.test(w.box.innerHTML), w.box.innerHTML);
  w = welt(['vacation:' + V + ':' + B]); await w.sb.blockKommendeLaden('BOERSE');
  t('Betriebsferien stehen auch da', /Betriebsferien: 1\. Mai – 31\. Mai/.test(w.box.innerHTML), w.box.innerHTML);
  console.log('\n' + ok + '/' + n + ' bestanden'); process.exit(ok === n ? 0 : 1);
})();
