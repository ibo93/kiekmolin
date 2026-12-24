// Fehlersuche 24.12.2026: Fehler, die niemand gemeldet hatte, weil sie
// still sind. Alles wird AUSGEFUEHRT, nicht nur gelesen.
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var n = 0, ok = 0;
function t(l, c, x) { n++; if (c === true) ok++; console.log((c === true ? 'OK  ' : 'FAIL') + ' | ' + l + (c === true ? '' : '  -> ' + x)); }
function fn(name) {   // Funktion bis zur schliessenden Klammer in Spalte 0
    var i = H.search(new RegExp('^(async )?function ' + name + '\\(', 'm')); if (i < 0) throw new Error(name + ' fehlt');
    return H.slice(i, H.indexOf('\n}\n', i) + 3);
}
function el() { return { style: {}, textContent: '', value: '', innerHTML: '' }; }
function uhr(zeit) { var D = Date; function F() { return arguments.length ? new (Function.prototype.bind.apply(D, [null].concat([].slice.call(arguments))))() : new D(zeit); } F.now = function () { return new D(zeit).getTime(); }; F.prototype = D.prototype; return F; }

(async function () {
    // ---- 1. Gutschein an der Kasse: angezeigt = bezahlt ----
    var els = {}, k = { console: console, Math: Math, parseFloat: parseFloat, window: {}, VAT_RATES: { pickup: 0.07 }, orderType: 'pickup', tipAmount: 0, currentOrderRestaurant: null, activeCoupon: null, couponDiscount: 0,
        orderCart: [{ total_price: 40 }], requestedTime: 'asap', formatPrice: function (x) { return x.toFixed(2).replace('.', ',') + ' €'; }, stempelCheckout: function () {}, alkoholHinweisZeigen: function () {},
        document: { getElementById: function (i) { return els[i] || (els[i] = el()); } } };
    vm.createContext(k);
    vm.runInContext(fn('updateCheckoutTotals') + 'var _origUpdateCheckoutTotals = updateCheckoutTotals;' + fn('patchCheckoutTotalsForCoupon') + 'patchCheckoutTotalsForCoupon();', k);
    k.updateCheckoutTotals(); t('ohne Gutschein: 40,00 €', els.checkoutTotal.textContent === '40,00 €', els.checkoutTotal.textContent);
    k.activeCoupon = { code: 'TEST10', type: 'percent', value: 10 };
    k.updateCheckoutTotals(); t('10 % Gutschein: 36,00 €', els.checkoutTotal.textContent === '36,00 €', els.checkoutTotal.textContent);
    k.updateCheckoutTotals(); k.updateCheckoutTotals();
    t('Kasse neu gezeichnet (Trinkgeld, Lieferart): immer noch 36,00 €, nicht 32,00 €', els.checkoutTotal.textContent === '36,00 €', els.checkoutTotal.textContent);
    k.activeCoupon = null; k.updateCheckoutTotals(); t('Gutschein entfernt: wieder 40,00 €', els.checkoutTotal.textContent === '40,00 €', els.checkoutTotal.textContent);

    // ---- 2. Abschicken schlaegt fehl: Gutschein bleibt; Uhrzeit haengt nicht ----
    k.klappt = false; k.gesendet = [];
    vm.runInContext('async function submitOrder() { gesendet.push(window._requestedTimeForOrder); if (klappt) orderCart = []; } var _origSubmitOrder = submitOrder;' + fn('getRequestedTimeValue') + fn('patchSubmitOrder') + 'patchSubmitOrder();', k);
    k.activeCoupon = { code: 'TEST10', type: 'percent', value: 10 };
    k.requestedTime = 'custom'; els.requestedTimeInput = el(); els.requestedTimeInput.value = '19:00';
    await k.submitOrder();
    t('Abschicken schlug fehl: der Gutschein ist noch da', !!k.activeCoupon, k.activeCoupon);
    k.requestedTime = 'asap'; k.klappt = true; await k.submitOrder();
    t('auf „Sobald möglich“ zurückgestellt: keine alte Uhrzeit an der Bestellung', k.gesendet[0] === '19:00' && !k.gesendet[1], JSON.stringify(k.gesendet));
    t('Bestellung durch: Gutschein ist verbraucht', k.activeCoupon === null, k.activeCoupon);

    // ---- 3. Naechste Oeffnung: zweite Schicht, Ferien ----
    function auf(zeit, r) { var g = { Date: uhr(zeit), String: String, parseInt: parseInt }; vm.createContext(g); vm.runInContext(fn('getVacationInfo') + fn('naechsteOeffnung'), g); return (g.naechsteOeffnung(r) || {}).text; }
    var oh = {}; ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'].forEach(function (d) { oh[d + '_start'] = '11:30'; oh[d + '_end'] = '14:00'; oh[d + '_start2'] = '17:00'; oh[d + '_end2'] = '22:00'; });
    var x = auf('2026-12-28T15:00:00', { opening_hours: oh }); t('Mittagspause: „heute 17:00 Uhr“, nicht „morgen“', x === 'heute 17:00 Uhr', x);
    x = auf('2026-12-28T09:00:00', { opening_hours: oh }); t('morgens: „heute 11:30 Uhr“', x === 'heute 11:30 Uhr', x);
    x = auf('2026-12-28T15:00:00', { opening_hours: oh, features: ['vacation:2026-12-27:2026-12-30'] }); t('Betriebsferien bis Mittwoch: Donnerstag, nicht morgen', x === 'Donnerstag 11:30 Uhr', x);

    // ---- 4. Karte/Kiek: Ferien, Ausgebucht, alle Tische gesperrt ----
    async function frei(features, belegung) {
        var g = { Date: uhr('2026-12-28T12:00:00'), String: String, Array: Array, parseInt: parseInt, window: {}, SUPABASE_URL: '', SUPABASE_KEY: '', kmiToken: function () { return ''; },
            APP_DATA: { restaurants: [{ id: 'r', features: features }] }, todayStrLocal: function () { return '2026-12-28'; }, generateReservationSlots: function () { return ['18:00', '19:00']; },
            sbRead: async function () { return { json: async function () { return [{ id: 1 }, { id: 2 }]; } }; }, belegungHolen: async function () { return { ok: true, belegung: belegung || [] }; } };
        vm.createContext(g); vm.runInContext(fn('getVacationInfo') + fn('ausgebuchtZeitraeume') + fn('ausgebuchtAm') + fn('getTableAvailabilityByTime'), g);
        var l = await g.getTableAvailabilityByTime('r'); return l.length + (l.grund ? ' ' + l.grund : '');
    }
    x = await frei([]); t('normaler Tag: 2 Uhrzeiten', x === '2', x);
    x = await frei(['vacation:2026-12-27:2026-12-30']); t('Betriebsferien: keine Uhrzeit auf der Karte', x === '0 zu', x);
    x = await frei(['ausgebucht:2026-12-01:2026-12-31']); t('Zeitraum ausgebucht: keine Uhrzeit auf der Karte', x === '0 voll', x);
    x = await frei(['no_reservations']); t('Reservieren abgeschaltet: keine Uhrzeit auf der Karte', x === '0 zu', x);
    var sperre = [1, 2].map(function (i) { return { status: 'blocked', table_id: i, reservation_time: '00:00:00' }; });
    x = await frei([], sperre); t('alle Tische einzeln gesperrt: voll, nicht „1 frei“', x === '0 voll', x);

    // ---- 5. Gaesteformular ----
    async function formular(zeiten, belegung) {
        var e2 = { reservationRestaurantId: { value: 'r' }, reservationDate: { value: '2027-01-05' }, partySize: { value: '2' } }, bekam = null;
        var g = { console: console, Date: uhr('2026-12-28T12:00:00'), parseInt: parseInt, Math: Math, String: String, window: { _realTableCount: 2 }, APP_DATA: { restaurants: [{ id: 'r', features: [] }] }, selectedSlot: null,
            document: { getElementById: function (i) { return e2[i] || (e2[i] = el()); } }, resSchritt: function () {}, localDayStr: function () { return '2026-12-28'; }, onlineTischeUm: function () { return null; },
            generateReservationSlots: function () { return zeiten; }, belegungHolen: async function () { return { ok: true, belegung: belegung || [] }; }, resTeilSchalterZeigen: function () {}, ausgebuchtAngebotSetzen: function () {},
            renderFallbackSlots: function () { throw new Error('Rueckfall'); }, slotsNurAnfrage: function () {}, resSlotsHtml: function (l) { return l.map(function (s) { return s.time + (s.voll ? ' voll' : ''); }).join(','); }, resTippZeigen: function () {} };
        vm.createContext(g); vm.runInContext(fn('getVacationInfo') + fn('ausgebuchtZeitraeume') + fn('ausgebuchtAm') + fn('renderSlotsWithSuggestions') + fn('loadAvailableSlots'), g);
        await g.loadAvailableSlots(); return e2.availableSlotsContainer.innerHTML;
    }
    x = await formular([]); t('Tag ohne Uhrzeiten: „keine Uhrzeiten“, nicht „Ausgebucht“', /keine Uhrzeiten für Online/.test(x) && !/usgebucht/.test(x), x);
    x = await formular(['18:00'], sperre); t('alle Tische einzeln gesperrt: „Ausgebucht“, Zeit nicht wählbar', /Ausgebucht/.test(x), x);
    x = await formular(['18:00']); t('sonst: Uhrzeit wählbar', /^18:00</.test(x), x);

    // ---- 6. Kalender am 31. ----
    var c = { currentCalendarMonth: new Date(2027, 0, 31), renderCalendar: function () {} }; vm.createContext(c); vm.runInContext(fn('changeCalendarMonth'), c); c.changeCalendarMonth(1);
    t('am 31. Januar einen Monat weiter: Februar, nicht März', c.currentCalendarMonth.getMonth() === 1, String(c.currentCalendarMonth));
var alle = (H.match(/\.setMonth\(\S+\.getMonth\(\) \+ delta\)/g) || []).length, sicher = (H.match(/(\S+)\.setDate\(1\); \1\.setMonth\(\1\.getMonth\(\) \+ delta\)/g) || []).length;
    t('auch Reservierungs- und Tischplan-Kalender (' + sicher + ' von ' + alle + ')', alle >= 4 && sicher === alle, alle + '/' + sicher);

    // ---- 7. Zaehler und Erinnerung beim Wirt ----
    t('„Reservierungen heute“ zählt Sperren und Absagen nicht mit', /select=id,party_size&reservation_date=eq\.\$\{today\}&status=not\.in\.\(blocked,cancelled\)`/.test(H), '');
    var i7 = H.indexOf('var staleRes = reservations.filter(') + 'var staleRes = reservations.filter('.length, f7 = H.slice(i7, H.indexOf('});', i7) + 1);
    var alt = vm.runInNewContext('(' + f7 + ')', { TODAY: 'h' });
    t('offene Reservierung seit 10 Minuten: es klingelt (Feld heißt createdAt)', alt({ status: 'pending', date: 'h', createdAt: new Date(Date.now() - 600000).toISOString() }) === true && alt({ status: 'pending', date: 'h', createdAt: new Date().toISOString() }) === false, '');

    console.log('\n' + (ok === n ? 'Alle ' + n + ' Tests bestanden.' : (n - ok) + ' von ' + n + ' Tests FEHLGESCHLAGEN.'));
    process.exit(ok === n ? 0 : 1);
})().catch(function (e) { console.log('FAIL | Abbruch: ' + e.stack); process.exit(1); });
