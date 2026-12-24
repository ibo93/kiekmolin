// WAS KOENNEN GAESTE GERADE? (24.12.2026): ist etwas zu, muss der Wirt es
// oben im Dashboard sehen -- mit Grund. Anlass: Greetsieler Boerse, der
// ganze Dezember "ausgebucht", und niemand fand den Eintrag.
'use strict';
var fs = require('fs'), path = require('path');
var H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var ok = 0, alle = 0;
function t(n, b, x) { alle++; if (b) ok++; console.log((b ? 'OK   | ' : 'FAIL | ') + n + (b ? '' : '  -> ' + x)); }
function fn(name) { var i = H.indexOf('function ' + name + '('); if (i < 0) throw new Error('fehlt: ' + name); if (H.slice(i - 6, i) === 'async ') i -= 6; var d = 0, j = H.indexOf('{', H.indexOf(')', i)); for (var k = j; k < H.length; k++) { if (H[k] === '{') d++; else if (H[k] === '}') { d--; if (!d) return H.slice(i, k + 1); } } }
var ferien = null;
var stand = new Function('getVacationInfo', 'ausgebuchtZeitraeume', 'ausgebuchtDatum', 'ausgebuchtTelefon', 'zahlsperreReservierenAus', 'zahlsperreBestellenAus', 'checkIfOpen', 'getClosingTimeToday', 'getOpeningTimeToday', 'todayStrLocal',
    fn('gastStand') + ';return gastStand;')(
    function () { return ferien; },
    function (r) { return (r.features || []).filter(function (f) { return /^ausgebucht:/.test(f); }).map(function (f) { var p = f.split(':'); return { von: p[1], bis: p[2] }; }).concat(r.abende || []); },
    function (d) { return d; }, function (r) { return r.phone; }, function (r) { return r.sperre === 'aus'; }, function (r) { return !!r.sperre; },
    function () { return true; }, function () { return '22:30'; }, function () { return ''; }, function () { return '2026-12-24'; });
function L(f, x) { return Object.assign({ phone: '1', features: f || [] }, x); }
var s = stand(L(['abholung', 'lieferung']));
t('alles offen: drei Mal gruen, kein Knopf', s.every(function (z) { return z.offen && !z.knopf; }), JSON.stringify(s));
s = stand(L(['ausgebucht:2026-12-01:2026-12-31']));
t('der Boersen-Fall: Reservieren steht auf zu, mit Zeitraum und Freigeben', !s[0].offen && /2026-12-01 bis 2026-12-31/.test(s[0].text) && s[0].knopf === 'Wieder freigeben', JSON.stringify(s[0]));
t('Bestellen bleibt dabei offen', s[1].offen);
s = stand(L(['ausgebucht:2027-02-01:2027-02-07']));
t('erst spaeter ausgebucht: heute offen, aber gewarnt', s[0].offen && s[0].warnung && /2027-02-01/.test(s[0].text), JSON.stringify(s[0]));
s = stand(L([], { abende: [{ von: '2026-12-24', bis: '2026-12-24', titel: 'Silvester' }] }));
t('voller Abend aus dem Kontingent: kein Knopf, der nichts bewirkt', !s[0].offen && !s[0].knopf, JSON.stringify(s[0]));
s = stand(L([]), [{ status: 'blocked', reservation_date: '2026-12-24', reservation_time: '00:00:00', table_id: null }]);
t('Tag gesperrt: steht da', !s[0].offen && s[0].ziel === 'sperrung');
s = stand(L([]), [{ status: 'blocked', reservation_date: '2026-12-24', reservation_time: '00:00:00', table_id: 't1' }]);
t('nur EIN Tisch gesperrt: weiter offen', s[0].offen);
s = stand(L(['no_ordering', 'no_reservations']));
t('ausgeschaltet: beide zu, beide mit Einschalten', !s[0].offen && !s[1].offen && s[0].knopf === 'Einschalten' && s[1].knopf === 'Einschalten');
s = stand(L([], { sperre: 'pause' })); t('Zahlsperre: Grund ja, Knopf nein', !s[1].offen && /Rechnung/.test(s[1].text) && !s[1].knopf && s[0].offen);
ferien = { from: '2026-12-20', to: '2026-12-31', active: true, toNice: '31.12.' };
s = stand(L([])); t('Betriebsferien: alles zu, mit Datum', s.every(function (z) { return !z.offen && /31\.12\./.test(z.text); }), JSON.stringify(s)); ferien = null;
s = stand(L([], { is_active: false })); t('ausgeblendetes Lokal wird gemeldet', !s[2].offen && /unsichtbar/.test(s[2].titel));

console.log('\n-- Speichern --');
function speichern(alt, antwort, art, an) {
    var gesendet = null, toasts = [];
    var f = new Function('getControlRestaurantId', 'showToast', 'SUPABASE_KEY', 'SUPABASE_URL', 'kmiToken', 'document', 'sbRead', 'fetch', 'todayStrLocal', 'APP_DATA', 'updateFeatureToggles', 'ausgebuchtUI', 'gastStandNeu', fn('gastStandSetzen') + ';return gastStandSetzen;');
    var nix = function () {};
    return f(function () { return 'A'; }, function (m, a) { toasts.push([m, a]); }, 'k', 'u', nix, { querySelectorAll: function () { return []; } },
        async function () { return { json: async function () { return [{ features: alt }]; } }; },
        async function (u, o) { gesendet = JSON.parse(o.body).features; return { ok: true, json: async function () { return antwort || [{ features: gesendet }]; } }; },
        function () { return '2026-12-24'; }, {}, nix, nix, nix)(art, an).then(function (r) { return { r: r, g: gesendet, t: toasts }; });
}
(async function () {
    var x = await speichern(['lieferung', 'no_reservations', 'ausgebucht:2026-12-01:2026-12-31', 'ausgebucht:2027-02-01:2027-02-07'], null, 'reservations', true);
    t('Freigeben nimmt Schalter und laufenden Zeitraum weg, spaetere bleiben', JSON.stringify(x.g) === '["lieferung","ausgebucht:2027-02-01:2027-02-07"]', JSON.stringify(x.g));
    x = await speichern(['no_ordering'], null, 'ordering', false);
    t('zweimal ausschalten bleibt aus (kein Umschalten)', JSON.stringify(x.g) === '["no_ordering"]', JSON.stringify(x.g));
    x = await speichern(['ausgebucht:2026-12-01:2026-12-31'], null, 'ordering', true);
    t('Bestellen einschalten laesst "ausgebucht" in Ruhe', x.g.length === 1);
    x = await speichern([], [], 'ordering', false);
    t('keine Zeile zurueck: kein "gespeichert", sondern eine Fehlermeldung', x.r === false && x.t.length === 1 && x.t[0][1] === 'error', JSON.stringify(x.t));
    var html = new Function(fn('gastStandHtml') + ';return gastStandHtml;')();
    t('Stand nicht lesbar: sagen, nicht den alten zeigen', /nicht prüfbar/.test(html({}, [], false)));
    t('die Karte steht vor allem anderen im Dashboard', /box\.innerHTML = kopf \+ gast \+/.test(fn('dashZeichnen')));
    console.log('\n' + ok + '/' + alle + ' bestanden'); process.exit(ok === alle ? 0 : 1);
})();
