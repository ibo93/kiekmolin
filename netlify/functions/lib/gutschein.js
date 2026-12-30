// Kiek mol in — gilt dieser Rabatt-Gutschein wirklich?
//
// Bis 30.12.2026 pruefte das nur der Browser. Der Server holte Art und Wert
// und zog ab -- auch wenn der Code abgelaufen, abgeschaltet, schon verbraucht
// oder von einem ANDEREN Lokal war. Bezahlt hat das der Wirt.
//
// Klemmt das Nachschlagen, wird NICHT abgelehnt (klemmt: true): eine
// Stoerung darf keine echte Bestellung kosten. Es steht dann im Protokoll.
'use strict';

function tagInBerlin(jetzt) {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(jetzt || new Date());
}
function zahl(x) { var n = parseFloat(x); return isFinite(n) ? n : 0; }
function verbraucht(c) { return zahl(c.max_uses) > 0 && zahl(c.used_count) >= zahl(c.max_uses); }

// '' = gilt. Sonst der Satz fuer den Gast. "verbraucht" prueft pruefen().
function hindernis(c, order, heute) {
    heute = heute || tagInBerlin();
    if (!c) return 'Diesen Gutschein gibt es nicht.';
    if (c.is_active === false) return 'Dieser Gutschein ist nicht mehr aktiv.';
    if (c.restaurant_id && String(c.restaurant_id) !== String(order.restaurant_id)) return 'Dieser Gutschein gilt bei einem anderen Restaurant.';
    if (c.valid_from && String(c.valid_from).slice(0, 10) > heute) return 'Dieser Gutschein gilt erst später.';
    if (c.valid_until && String(c.valid_until).slice(0, 10) < heute) return 'Dieser Gutschein ist abgelaufen.';
    if (zahl(c.min_order) > 0 && order.subtotal != null && zahl(order.subtotal) < zahl(c.min_order) - 0.011) {
        return 'Dieser Gutschein gilt erst ab ' + zahl(c.min_order).toFixed(2).replace('.', ',') + ' €.';
    }
    return '';
}

// hol(pfad) liefert die Zeilen oder wirft.
async function pruefen(hol, order) {
    if (!order.coupon_code) return { coupon: null, satz: '' };
    var c;
    try {
        c = (await hol('coupons?code=eq.' + encodeURIComponent(order.coupon_code) + '&select=*&limit=1'))[0] || null;
    } catch (e) {
        return { coupon: null, satz: '', klemmt: 'Gutschein nicht pruefbar: ' + (e && e.message) };
    }
    var satz = hindernis(c, order);
    if (!satz && verbraucht(c)) {
        // Zweiter Versuch DERSELBEN Bestellung? Dann hat sie den Gutschein
        // selbst verbraucht -- nicht dem Gast vorwerfen.
        var schonDa = [];
        try {
            schonDa = await hol('orders?order_number=eq.' + encodeURIComponent(order.order_number || '')
                + '&coupon_code=eq.' + encodeURIComponent(order.coupon_code) + '&select=id&limit=1');
        } catch (e) { console.warn('[gutschein] Wiederholung nicht pruefbar:', e && e.message); }
        if (!schonDa.length) satz = 'Dieser Gutschein wurde schon eingelöst.';
    }
    return { coupon: c, satz: satz };
}

// Einloesung zaehlen, NACHDEM die Bestellung gespeichert ist. Nur schreiben,
// wenn inzwischen niemand anders gezaehlt hat (used_count=eq.alt), sonst neu
// lesen. Haelt nie eine Bestellung auf.
async function zaehlen(url, key, code) {
    if (!code) return false;
    var kopf = { 'apikey': key, 'Authorization': 'Bearer ' + key };
    var wo = url + '/rest/v1/coupons?code=eq.' + encodeURIComponent(code);
    try {
        for (var i = 0; i < 4; i++) {
            var r = await fetch(wo + '&select=used_count&limit=1', { headers: kopf });
            var c = r.ok ? (await r.json())[0] : null;
            if (!c) break;
            var alt = c.used_count;
            var p = await fetch(wo + '&used_count=' + (alt == null ? 'is.null' : 'eq.' + alt) + '&select=used_count', {
                method: 'PATCH',
                headers: Object.assign({ 'Content-Type': 'application/json', 'Prefer': 'return=representation' }, kopf),
                body: JSON.stringify({ used_count: zahl(alt) + 1 })
            });
            if (!p.ok) break;
            var z = await p.json();
            if (Array.isArray(z) && z.length) return true;
        }
    } catch (e) { console.warn('[gutschein]', e && e.message); }
    console.warn('[gutschein] Einloesung NICHT gezaehlt:', code);
    return false;
}

module.exports = { pruefen: pruefen, hindernis: hindernis, zaehlen: zaehlen, tagInBerlin: tagInBerlin };
