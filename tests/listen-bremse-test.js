// BREMSE (30.12.2026): die Restaurantliste fragt nur, wenn ein Gast hinschaut,
// und zeichnet nur neu, wenn sich etwas geaendert hat.
'use strict';
var fs = require('fs'), path = require('path');
var H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var ok = 0, alle = 0;
function t(n, b, x) { alle++; if (b) ok++; console.log((b ? 'OK   | ' : 'FAIL | ') + n + (b ? '' : '  -> ' + x)); }
var i = H.indexOf('var LISTE_ALTERT_NACH'), j = H.indexOf('// ==================== PROFILE / AUTH', i);
var w = { hidden: false, da: true, fragen: 0, gemalt: 0, zeit: 1e6, frei: 'free' }, horch;
var f = new Function('document', 'fetch', 'SUPABASE_URL', 'SUPABASE_KEY', 'kmiToken', 'APP_DATA', 'renderRestaurants', 'updateMapMarkers', 'addNotification', 'Date', 'var previousFreeTables={};' + H.slice(i, j) + ';return autoRefreshRestaurants;')(
    { get hidden() { return w.hidden; }, getElementById: function () { return { getClientRects: function () { return w.da ? [1] : []; } }; }, addEventListener: function (n, g) { horch = g; } },
    async function () { w.fragen++; return { ok: true, json: async function () { return [{ restaurant_id: 'A', status: w.frei }]; } }; }, '', '', function () {}, { restaurants: [{ id: 'A' }], favorites: [] },
    function () { w.gemalt++; }, function () {}, function () {}, { now: function () { return w.zeit; } });
(async function () {
    await f(); t('sichtbar: fragt und zeichnet', w.fragen === 1 && w.gemalt === 1, JSON.stringify(w));
    w.zeit += 30000; await f(); t('nichts geaendert: kein Neuzeichnen (das loeste je Karte neue Abfragen aus)', w.fragen === 2 && w.gemalt === 1, JSON.stringify(w));
    w.frei = 'occupied'; w.zeit += 30000; await f(); t('Tisch belegt: sofort neu', w.gemalt === 2);
    w.zeit += 6 * 60000; await f(); t('nach 5 Minuten auch ohne Aenderung, weil Uhrzeiten altern', w.gemalt === 3);
    w.hidden = true; await f(); t('im Hintergrund: keine Abfrage', w.fragen === 4, w.fragen);
    w.hidden = false; w.da = false; await f(); t('Wirt im Dashboard, Liste nicht zu sehen: keine Abfrage', w.fragen === 4, w.fragen);
    w.da = true; w.zeit += 120000; horch(); await new Promise(function (r) { setTimeout(r, 5); }); t('kommt der Gast zurueck, wird sofort aufgefrischt', w.fragen === 5, w.fragen);
    // DASHBOARD-Zahlen und Drucker-Ampel: nicht beim Gast, nicht im Hintergrund
    var a = H.indexOf('function dashboardWirdAngesehen()'), d = { hidden: false, r: 1, n: 0 }, takt;
    new Function('document', 'setInterval', 'loadDashboardStats', H.slice(a, H.indexOf('}, 30000);', a) + 10))(
        { get hidden() { return d.hidden; }, getElementById: function () { return { classList: { contains: function () { return true; } }, getClientRects: function () { return d.r ? [1] : []; } }; }, querySelector: function () { return {}; } },
        function (g) { takt = g; }, function () { d.n++; });
    takt(); t('Dashboard offen: Zahlen werden aufgefrischt', d.n === 1);
    d.r = 0; takt(); t('beim Gast: keine Dashboard-Abfragen', d.n === 1);
    d.r = 1; d.hidden = true; takt(); t('im Hintergrund: keine Dashboard-Abfragen', d.n === 1);
    t('Drucker-Ampel fragt nur, wenn man sie sieht', /setInterval\(function \(\) \{ if \(dashboardWirdAngesehen\(\)\) refreshPrinterStatus\(\); \}, 15000\)/.test(H));
    t('der Reservierungs-Alarm laeuft weiter auch im Hintergrund', !/dashboardWirdAngesehen/.test(H.slice(H.indexOf('window._resStartPolling = function'), H.indexOf('window._resStartPolling = function') + 1500)));
    // KASSE: der Ort war fest "Greetsiel", der gemerkte kam nie zum Zug
    var k = H.slice(H.indexOf("        var fields = {\n            'checkoutName'"), H.indexOf('// Bestellübersicht rendern (Stitch)'));
    k = k.slice(0, k.lastIndexOf('} catch(e) {}'));
    var ort = function (gemerkt, stadt, el) { new Function('document', 'localStorage', 'currentOrderRestaurant', k)({ getElementById: function (id) { return id === 'checkoutCity' ? el : null; } }, { getItem: function (x) { return x === 'kmi_customer_city' ? gemerkt : null; } }, { city: stadt }); return el.value; };
    var feld = (H.match(/<input[^>]*id="checkoutCity"[^>]*>/) || [''])[0];
    t('im Ort-Feld steht kein fester Ort', feld && !/ value=/.test(feld), feld);
    t('Ort: der gemerkte gilt', ort('Emden', 'Norden', { value: '', dataset: {} }) === 'Emden');
    t('Ort: sonst der Ort des Lokals, und beim naechsten Lokal dessen Ort', ort(null, 'Norden', { value: '', dataset: {} }) === 'Norden' && ort(null, 'Aurich', { value: 'Norden', dataset: { vorschlag: 'Norden' } }) === 'Aurich');
    t('keine erfundenen Lieferminuten', !/10–15 Min/.test(H));
    console.log('\n' + ok + '/' + alle + ' bestanden'); process.exit(ok === alle ? 0 : 1);
})();
