// GUTSCHEIN AUF DEM SERVER (30.12.2026): abgelaufen, verbraucht, abgeschaltet
// oder vom falschen Lokal -- bis dahin pruefte das nur der Browser. Hier
// laeuft der echte Handler gegen eine vorgetaeuschte Datenbank.
'use strict';
var path = require('path'), fs = require('fs');
process.env.SUPABASE_SERVICE_KEY = 'test';
var F = path.join(__dirname, '..', 'netlify', 'functions');
var G = require(path.join(F, 'lib', 'gutschein.js')), handler = require(path.join(F, 'order-save.js')).handler;
var ok = 0, alle = 0;
function t(n, b, x) { alle++; if (b) ok++; console.log((b ? 'OK   | ' : 'FAIL | ') + n + (b ? '' : '  -> ' + JSON.stringify(x))); }
var tag = function (d) { return G.tagInBerlin(new Date(Date.now() + d * 86400000)); };
var C = function (x) { return Object.assign({ id: 1, code: 'X', type: 'percent', value: 10, is_active: true, restaurant_id: 'R', valid_from: tag(-5), valid_until: tag(5), min_order: 0, max_uses: 1, used_count: 0 }, x); };
var db;
function welt(c, x) { db = Object.assign({ c: c, orders: [], stoer: false, rennen: 0 }, x); }
global.fetch = async function (url, o) {
    var u = String(url), m = (o && o.method) || 'GET', a = function (d, s) { return { ok: !s, status: s || 200, json: async function () { return d; }, text: async function () { return JSON.stringify(d); } }; };
    if (u.indexOf('/coupons?') > 0) {
        if (db.stoer) return a({}, 500);
        if (m === 'GET') return a(db.c ? [Object.assign({}, db.c)] : []);
        if (db.rennen-- > 0) db.c.used_count++;           // jemand anders war schneller
        if (u.indexOf('used_count=eq.' + db.c.used_count + '&') < 0) return a([]);
        Object.assign(db.c, JSON.parse(o.body)); return a([db.c]);
    }
    if (u.indexOf('/orders?order_number') > 0) return a(db.orders.filter(function (b) { return u.indexOf(b.order_number) > 0; }));
    if (u.indexOf('/orders') > 0 && m === 'POST') { db.orders.push(JSON.parse(o.body)); return a([{ id: 'n' }]); }
    if (u.indexOf('/restaurants?') > 0) return a([{ id: 'R', features: [] }]);
    if (u.indexOf('/menu_items?') > 0) return a([{ id: 'a', name: 'Pizza', base_price: 10 }]);
    return a([]);
};
async function bestelle(nr) {
    var r = await handler({ httpMethod: 'POST', body: JSON.stringify({ order: { order_number: nr || 'N1', restaurant_id: 'R', order_type: 'pickup', items: [{ menu_item_id: 'a', name: 'Pizza', quantity: 2 }], subtotal: 20, discount: 2, total: 18, coupon_code: 'X' } }) });
    return { s: r.statusCode, b: JSON.parse(r.body) };
}
(async function () {
    welt(C()); var r = await bestelle();
    t('gueltig: geht durch und wird gezaehlt', r.b.ok && db.c.used_count === 1 && r.b.gutschein_gezaehlt === true, [r, db.c]);
    r = await bestelle('N1'); t('dieselbe Bestellung nochmal (Netz weg): wird nicht als "schon eingeloest" abgewiesen', r.s === 200, r);
    r = await bestelle('N2'); t('zweite Bestellung mit verbrauchtem Code: abgewiesen', r.s === 422 && /schon eingelöst/.test(r.b.gutschein_abgelehnt) && r.b.preis_abgelehnt === true, r);
    var faelle = [['abgelaufen', C({ valid_until: tag(-1) }), /abgelaufen/], ['noch nicht gueltig', C({ valid_from: tag(2) }), /später/], ['abgeschaltet', C({ is_active: false }), /aktiv/], ['fremdes Lokal', C({ restaurant_id: 'Z' }), /anderen Restaurant/], ['unter Mindestwert', C({ min_order: 25 }), /25,00/], ['gibt es nicht', null, /gibt es nicht/]];
    for (var i = 0; i < faelle.length; i++) { welt(faelle[i][1]); r = await bestelle(); t(faelle[i][0] + ': abgewiesen mit Satz, nichts gespeichert', r.s === 422 && faelle[i][2].test(r.b.error) && !db.orders.length, r); }
    welt(C({ valid_until: tag(0) })); r = await bestelle(); t('am letzten Tag gilt er noch', r.b.ok, r);
    welt(C({ restaurant_id: null, max_uses: 0, used_count: 7 })); r = await bestelle(); t('ohne Lokal und ohne Grenze: gilt ueberall', r.b.ok && db.c.used_count === 8, r);
    welt(C({ max_uses: 9 }), { rennen: 1 }); r = await bestelle(); t('zwei gleichzeitig: keine Einloesung geht verloren', db.c.used_count === 2, db.c);
    welt(C(), { stoer: true }); r = await bestelle(); t('Datenbank klemmt: Bestellung geht trotzdem durch', r.b.ok, r);
    var P = fs.readFileSync(path.join(F, 'paypal-zahlung.js'), 'utf8'), H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    t('PayPal prueft denselben Gutschein, bevor Geld fliesst', /GUTSCHEIN\.pruefen\(hol, order\)/.test(P) && /GUTSCHEIN\.zaehlen/.test(P));
    t('keine fest eingebauten Codes mehr in der App', !/WILLKOMMEN10|KIEKMOLIN10/.test(H));
    t('der Gast liest den Gutschein-Satz, nicht "Preise geaendert"', /if \(_preisAbgelehnt\.gutschein_abgelehnt\)/.test(H));
    console.log('\n' + ok + '/' + alle + ' bestanden'); process.exit(ok === alle ? 0 : 1);
})();
