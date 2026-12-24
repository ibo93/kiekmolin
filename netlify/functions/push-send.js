// Server-Endpoint für echte Web Push (auch bei geschlossenem Browser/Handy).
// Wird vom Frontend aufgerufen wenn sich Order-/Reservierungs-Status ändert.

var webpush = require('web-push');
var https = require('https');
var http = require('http');
var url = require('url');

var CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
};

var VAPID_PUBLIC = process.env.VAPID_PUBLIC;
var VAPID_PRIVATE = process.env.VAPID_PRIVATE;
var VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:info@kiekmolin.de';
var SUPABASE_URL = (process.env.SUPABASE_URL || 'https://mvrgmbdokdzmumdyezha.supabase.co')
    .replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
// OHNE die Ersatz-Adresse lief diese Function nie: SUPABASE_URL steht bei
// Netlify nicht in den Umgebungsvariablen (gemessen 14.10.2026), und die
// Pruefung "ENV fehlt" brach jeden Lauf mit 500 ab -- 29.968 Mal in
// sieben Tagen, kein einziger Push an einen Wirt. Dieselbe Zeile wie in
// mahnung.js, lib/alarm.js, lib/zahlsperre.js. tests/supabase-adresse-test.js.
var SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

if (VAPID_PUBLIC && VAPID_PRIVATE) {
    try { webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE); }
    catch (e) { console.warn('VAPID setup failed:', e.message); }
}

function httpRequest(method, targetUrl, headers, body) {
    return new Promise(function(resolve, reject) {
        var parsed = url.parse(targetUrl);
        var lib = parsed.protocol === 'http:' ? http : https;
        var opts = {
            method: method,
            hostname: parsed.hostname,
            port: parsed.port,
            path: parsed.path,
            headers: headers || {}
        };
        var req = lib.request(opts, function(res) {
            var chunks = [];
            res.on('data', function(c) { chunks.push(c); });
            res.on('end', function() {
                resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
            });
        });
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

function supabaseSelect(table, query) {
    var u = SUPABASE_URL + '/rest/v1/' + table + '?' + query;
    return httpRequest('GET', u, {
        'apikey': SUPABASE_SERVICE_KEY,
        'Authorization': 'Bearer ' + SUPABASE_SERVICE_KEY,
        'Accept': 'application/json'
    }, null).then(function(r) {
        if (r.status >= 200 && r.status < 300) {
            try { return JSON.parse(r.body); } catch (e) { return []; }
        }
        throw new Error(table + ' HTTP ' + r.status);
    });
}

function supabaseDelete(table, query) {
    var u = SUPABASE_URL + '/rest/v1/' + table + '?' + query;
    return httpRequest('DELETE', u, {
        'apikey': SUPABASE_SERVICE_KEY,
        'Authorization': 'Bearer ' + SUPABASE_SERVICE_KEY,
        'Prefer': 'return=minimal'
    }, null).catch(function() { return null; });
}

var ID = /^[0-9a-f-]{20,}$/i;

// null = keine brauchbare Nummer. payload null = dieser Stand wird nicht gemeldet.
async function meldungBauen(body) {
    if (ID.test(String(body.order_id || ''))) {
        var o = (await supabaseSelect('orders', 'id=eq.' + encodeURIComponent(body.order_id)
            + '&select=*&limit=1'))[0];
        if (!o) return { to: {}, payload: null };
        var text = {
            accepted: 'Deine Bestellung wurde angenommen!',
            confirmed: 'Deine Bestellung ist bestätigt!',
            preparing: 'Dein Essen wird zubereitet...',
            ready: o.order_type === 'dine_in' ? 'Dein Essen wird serviert!'
                : o.order_type === 'delivery' ? 'Dein Essen ist fertig und wird gleich geliefert!' : 'Dein Essen ist fertig zur Abholung!',
            out_for_delivery: 'Dein Essen ist unterwegs – in ca. 10–15 Min. bei dir!',
            delivered: 'Guten Appetit! Bestellung abgeschlossen.',
            cancelled: 'Deine Bestellung wurde leider storniert.'
                + (o.cancellation_reason ? ' Grund: ' + String(o.cancellation_reason).slice(0, 120) + '.' : '')
                + (o.refund_needed ? ' Der Betrag wird erstattet.' : '')
        }[o.status];
        return { to: { phone: o.customer_phone, email: o.customer_email },
                 payload: text ? { title: 'Bestellung ' + (o.order_number || ''), body: text, url: '/', tag: 'order-status-' + o.id,
                                   requireInteraction: true, type: 'order_status', orderId: o.id } : null };
    }
    if (ID.test(String(body.reservation_id || ''))) {
        var r = (await supabaseSelect('reservations', 'id=eq.' + encodeURIComponent(body.reservation_id)
            + '&select=id,status,guest_phone,guest_email,reservation_date,reservation_time&limit=1'))[0];
        if (!r) return { to: {}, payload: null };
        var p = String(r.reservation_date || '').split('-');
        var wann = p.length === 3 ? ' am ' + p[2] + '.' + p[1] + '.' + (r.reservation_time ? ' um ' + String(r.reservation_time).slice(0, 5) + ' Uhr' : '') : '';
        var m = {
            confirmed: ['Reservierung bestätigt', 'Deine Reservierung' + wann + ' wurde bestätigt!'],
            cancelled: ['Reservierung abgelehnt', 'Deine Reservierung' + wann + ' wurde leider abgelehnt.'],
            seated: ['Tisch bereit', 'Willkommen! Dein Tisch ist bereit.']
        }[r.status];
        return { to: { phone: r.guest_phone, email: r.guest_email },
                 payload: m ? { title: m[0], body: m[1], url: '/', tag: 'reservation-status-' + r.id, requireInteraction: true, type: 'reservation_status' } : null };
    }
    return null;
}

exports.handler = async function(event) {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 204, headers: CORS_HEADERS, body: '' };
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Method not allowed' }) };
    }
    if (!VAPID_PUBLIC || !VAPID_PRIVATE || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
        console.warn('push-send: missing env vars (VAPID_PUBLIC/VAPID_PRIVATE/SUPABASE_URL/SUPABASE_SERVICE_KEY)');
        return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Server not configured' }) };
    }

    var body;
    try { body = JSON.parse(event.body || '{}'); }
    catch (e) { return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

    // EMPFAENGER UND TEXT KOMMEN AUS DER DATENBANK (24.12.2026).
    // Bisher nahm diese Function beides vom Aufrufer, ohne Anmeldung: wer eine
    // E-Mail-Adresse kannte, konnte ihr frei geschriebene Meldungen mit eigenem
    // Link unter unserem Namen aufs Handy schicken. Jetzt kommt nur noch die
    // Nummer der Bestellung oder Reservierung herein -- heraus geht deren
    // wirklicher Stand an deren wirklichen Gast.
    var meldung = null;
    try { meldung = await meldungBauen(body); }
    catch (e) { return { statusCode: 502, headers: CORS_HEADERS, body: JSON.stringify({ sent: 0, error: 'Lookup failed' }) }; }
    if (!meldung) {
        return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ sent: 0, error: 'order_id or reservation_id required' }) };
    }
    if (!meldung.payload || (!meldung.to.phone && !meldung.to.email)) {
        return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ sent: 0, failed: 0, total: 0, note: 'nothing to send' }) };
    }
    var to = meldung.to, payload = meldung.payload;

    // Subscriptions per phone und/oder email holen, dedupliziert per endpoint
    var subs = [];
    var seen = {};
    try {
        if (to.phone) {
            var byPhone = await supabaseSelect('push_subscriptions', 'customer_phone=eq.' + encodeURIComponent(to.phone) + '&select=*');
            byPhone.forEach(function(s) { if (!seen[s.endpoint]) { seen[s.endpoint] = 1; subs.push(s); } });
        }
        if (to.email) {
            var byEmail = await supabaseSelect('push_subscriptions', 'customer_email=eq.' + encodeURIComponent(to.email) + '&select=*');
            byEmail.forEach(function(s) { if (!seen[s.endpoint]) { seen[s.endpoint] = 1; subs.push(s); } });
        }
    } catch (e) {
        console.warn('Supabase select failed:', e.message);
        return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Lookup failed' }) };
    }

    if (subs.length === 0) {
        return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify({ sent: 0, failed: 0, total: 0, note: 'no subscriptions' }) };
    }

    var pushPayload = JSON.stringify({
        title: payload.title || 'Kiek mol in',
        body: payload.body || '',
        url: payload.url || '/',
        tag: payload.tag || ('kmi-' + Date.now()),
        requireInteraction: payload.requireInteraction === true,
        type: payload.type || 'general',
        orderId: payload.orderId || null,
        actions: payload.actions || []
    });

    var sent = 0, failed = 0;
    var deletions = [];

    await Promise.all(subs.map(function(sub) {
        var subscription = {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh_key, auth: sub.auth_key }
        };
        return webpush.sendNotification(subscription, pushPayload)
            .then(function() { sent++; })
            .catch(function(err) {
                failed++;
                var sc = err && err.statusCode;
                if (sc === 404 || sc === 410) {
                    // Subscription stale -> aus DB entfernen
                    deletions.push(supabaseDelete('push_subscriptions', 'endpoint=eq.' + encodeURIComponent(sub.endpoint)));
                } else {
                    console.warn('webpush failed (' + sc + '):', err && err.body);
                }
            });
    }));

    if (deletions.length) { try { await Promise.all(deletions); } catch (e) {} }

    return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({ sent: sent, failed: failed, total: subs.length })
    };
};
