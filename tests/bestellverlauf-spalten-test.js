// "MEINE BESTELLUNGEN" (24.12.2026). Gemessen im Protokoll: acht Abfragen in
// 24 Stunden, alle 400 "column orders.notes does not exist".
// Die Datenbank wird hier nachgestellt: sie lehnt die Spalte ab wie die echte.
'use strict';
process.env.SUPABASE_SERVICE_KEY = 'test'; process.env.SUPABASE_URL = 'http://db.test';
var fehl = 0; function t(n, ok, d) { console.log((ok ? 'OK   | ' : 'FAIL | ') + n + (ok ? '' : '  -> ' + JSON.stringify(d))); if (!ok) fehl++; }
var tok = 'aff5a6edf6c2d0a0df85b3a4f101dfdb';
global.fetch = async function (url) {
    var u = new URL(url), felder = u.searchParams.get('select').split(',');
    if (/orders$/.test(u.pathname) && felder.indexOf('notes') >= 0) return { ok: false, status: 400, text: async function () { return 'column orders.notes does not exist'; } };
    return { ok: true, status: 200, json: async function () { return /orders$/.test(u.pathname) ? [{ id: 'o1', customer_notes: 'ohne Zwiebeln', track_token: tok }] : []; } };
};
require('../netlify/functions/order-track.js').handler({ httpMethod: 'GET', queryStringParameters: { b: tok }, headers: {} }).then(function (r) {
    var b = JSON.parse(r.body);
    t('der Gast bekommt seine Bestellung statt eines Fehlers', r.statusCode === 200 && b.bestellungen.length === 1, r);
    t('seine Notiz ist dabei', !!b.bestellungen && b.bestellungen[0].notes === 'ohne Zwiebeln', b);
    process.exit(fehl ? 1 : 0);
});
