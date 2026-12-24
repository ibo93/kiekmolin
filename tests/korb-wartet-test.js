// DEIN KORB WARTET (24.12.2026): der Korb ueberlebt das Neuladen, und beim
// Zurueckholen gilt die frische Karte. Hier LAEUFT der Code, statt Quelltext
// zu vergleichen.
'use strict';
var fs = require('fs'), path = require('path');
var H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var ok = 0, alle = 0;
function t(n, b, x) { alle++; if (b) ok++; console.log((b ? 'OK   | ' : 'FAIL | ') + n + (b ? '' : '  -> ' + x)); }
function fn(name) { var i = H.indexOf('function ' + name + '('); if (i < 0) throw new Error('fehlt: ' + name); var d = 0, j = H.indexOf('{', H.indexOf(')', i)); for (var k = j; k < H.length; k++) { if (H[k] === '{') d++; else if (H[k] === '}') { d--; if (!d) return H.slice(i, k + 1); } } }

function welt(kaputt) {
    var lager = {}, w = {};
    var ls = { getItem: function (k) { return k in lager ? lager[k] : null; }, setItem: function (k, v) { if (kaputt) throw new Error('voll'); lager[k] = v; }, removeItem: function (k) { delete lager[k]; } };
    var f = new Function('localStorage', 'window', 'console',
        "var KORB_SCHLUESSEL='kmi_korb', _korbWarVoll=false, orderCart=[]; function korbHinweisZeigen(){} function korbGehoertZu(){return {id:'A',name:'Lokal A'};}"
        + "function formatPrice(p){return Number(p).toFixed(2).replace('.',',')+' €';}"
        + ['optionAufpreis', 'korbBis', 'korbMerken', 'korbGemerkt', 'korbAbgleichen'].map(fn).join('\n')
        + ';return {setze:function(c){orderCart=c;}, bis:korbBis, merken:korbMerken, gemerkt:korbGemerkt, abgleichen:korbAbgleichen};')(ls, w, { warn: function () {} });
    f.lager = lager; f.window = w; return f;
}
var P = function (x) { return Object.assign({ id: '1', menu_item_id: 'm1', name: 'Pizza', quantity: 2, unit_price: 8, total_price: 16, selected_options: [] }, x); };

console.log('\n-- Merken --');
var w = welt();
w.merken(); t('leerer Korb beim Start loescht nichts und legt nichts an', !w.lager.kmi_korb);
w.lager.kmi_korb = JSON.stringify({ v: 1, rid: 'A', name: 'A', bis: Date.now() + 1e6, posten: [P()] });
w.merken(); t('nach dem Neuladen ist der Korb leer -- das Gemerkte bleibt trotzdem', !!w.gemerkt());
w.setze([P()]); w.merken(); w.setze([]); w.merken();
t('selbst geleert oder bestellt: dann ist er weg', w.gemerkt() === null);
w = welt(); w.window._qrDineIn = true; w.setze([P()]); w.merken(); t('am Tisch (QR) wird nichts gemerkt', !w.lager.kmi_korb);
w = welt(); w.window._resVorbest = {}; w.setze([P()]); w.merken(); t('beim Vorbestellen auch nicht', !w.lager.kmi_korb);
w = welt(true); w.setze([P()]); var warf = false; try { w.merken(); } catch (e) { warf = true; } t('voller Speicher haelt den Korb nicht auf', !warf);
w = welt(); w.setze([P()]); w.merken();
t('am naechsten Tag ist er abgelaufen', w.gemerkt(Date.now() + 25 * 3600000) === null && !w.lager.kmi_korb);
t('abends gemerkt: gilt bis 4 Uhr frueh', new Date(w.bis(new Date(2026, 11, 24, 21, 0).getTime())).toString() === new Date(2026, 11, 25, 4, 0).toString());
t('um 1 Uhr nachts: dieselbe Nacht, nicht die naechste', new Date(w.bis(new Date(2026, 11, 25, 1, 0).getTime())).getDate() === 25);
w.lager.kmi_korb = '{kaputt'; t('kaputter Eintrag bringt nichts zum Absturz', w.gemerkt() === null);

console.log('\n-- Abgleich mit der frischen Karte --');
var A = w.abgleichen, K = function (x) { return [Object.assign({ id: 'm1', name: 'Pizza', base_price: 8, is_available: true }, x)]; };
var r = A([P()], K());
t('nichts geaendert: gleicher Preis, keine Meldung', r.posten[0].total_price === 16 && !r.saetze.length, JSON.stringify(r));
r = A([P()], K({ base_price: 9 })); t('Preis gestiegen: neuer Preis und ein Satz', r.posten[0].total_price === 18 && /9,00/.test(r.saetze[0]), JSON.stringify(r));
r = A([P(), P({ id: '2' })], K({ base_price: 9 })); t('derselbe Satz kommt nur einmal', r.saetze.length === 1, r.saetze.length);
r = A([P()], K({ is_available: false })); t('ausverkauft: faellt raus, mit Ansage', !r.posten.length && /gibt es gerade nicht/.test(r.saetze[0]));
r = A([P()], []); t('Gericht geloescht: faellt raus, mit Ansage', !r.posten.length && r.saetze.length === 1);
r = A([P(), P({ id: '2' })], K({ portionen_rest: 3 })); t('nur noch 3 Portionen: aus 2 + 2 wird 2 + 1', r.posten[0].quantity === 2 && r.posten[1].quantity === 1 && r.posten[1].total_price === 8, JSON.stringify(r.posten));
var gross = { group: 'item_sizes', option: 'gross', price: 11, price_type: 'replace' }, kaese = { group: 'e', option: 'Käse', price: 1.5, price_type: 'add', quantity: 2 };
r = A([P({ unit_price: 14, total_price: 28, selected_options: [gross, kaese] })], K({ sizes: [{ name: 'klein', price: 8 }, { name: 'gross', price: 12 }] }));
t('Groesse und Extras: 12 + 2 × 1,50 = 15', r.posten[0].unit_price === 15 && r.posten[0].selected_options[0].price === 12, r.posten[0].unit_price);
r = A([P({ selected_options: [gross] })], K({ sizes: [{ name: 'klein', price: 8 }] })); t('die Groesse gibt es nicht mehr: raus', !r.posten.length && r.saetze.length === 1);
r = A([P({ name: 'Pizza (Aktionspreis)', unit_price: 5, total_price: 10 })], K()); t('Aktionspreis bleibt', r.posten[0].total_price === 10, r.posten[0].total_price);

console.log('\n-- Preis: Extras zuerst, dann die Groesse --');
var preis = new Function('currentItemOptions', 'currentMenuItem', 'window', fn('optionAufpreis') + H.slice(H.indexOf('// ERST die Groesse, DANN') - 0, H.indexOf('return price;', H.indexOf('// ERST die Groesse, DANN'))).replace(/^/, '\nvar price = 8;\n') + 'return price;');
t('erst Kaese, dann gross: der Kaese kostet trotzdem', preis([kaese, gross]) === 14, preis([kaese, gross]));
t('andersrum genauso', preis([gross, kaese]) === 14);

console.log('\n-- Angeschlossen --');
t('jede Aenderung merkt den Korb', /korbMerken\(\);/.test(fn('updateCartBadges')));
t('die Startseite zeigt die Karte', /id="korbWartet"/.test(H) && /korbHinweisZeigen\(\)/.test(fn('renderRestaurants')));
t('unklare Bestellung wird erst geprueft, bevor nochmal bezahlt wird', fn('korbFortsetzen').indexOf('_bestellungNachpruefen') > 0 && fn('korbFortsetzen').indexOf('_bestellungNachpruefen') < fn('korbFortsetzen').indexOf('openMenuModal'));
t('die Datenschutzerklaerung nennt den Warenkorb', /angefangener Warenkorb/.test(H));
console.log('\n' + ok + '/' + alle + ' bestanden'); process.exit(ok === alle ? 0 : 1);
