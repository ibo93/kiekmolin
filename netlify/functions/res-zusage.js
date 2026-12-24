// "ICH KOMME" -- der Gast sagt seinen Tisch zu (Link aus der Erinnerungs-Mail).
//
// GET  ?id=<uuid>  zeigt eine Seite, die sich selbst abschickt (POST).
// POST ?id=<uuid>  speichert reservations.guest_confirmed_at.
//
// WARUM NICHT GLEICH BEIM GET SPEICHERN: Virenscanner und Mailprogramme
// oeffnen Links vorab. Dann staende beim Wirt "Kommt", obwohl niemand
// getippt hat -- schlimmer als keine Antwort. Scanner fuehren in der Regel
// kein JavaScript aus; ohne JavaScript bleibt dem Gast der Knopf.
//
// Die UUID ist wie bei res-cancel.js nicht erratbar und dient als Schluessel.
// Geaendert wird nur diese eine Spalte. SQL: datenbank/53-ich-komme.sql
//
// ENV: SUPABASE_URL, SUPABASE_SERVICE_KEY
'use strict';

var FRIST = require('./lib/storno-frist');
var SUPABASE_URL = process.env.SUPABASE_URL || 'https://mvrgmbdokdzmumdyezha.supabase.co';
var SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || '';

function kopf(extra) {
    return Object.assign({ 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Content-Type': 'application/json' }, extra || {});
}
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

var KNOPF = 'display:block;width:100%;box-sizing:border-box;padding:16px 24px;border-radius:9999px;font-family:inherit;font-size:16px;font-weight:700;text-align:center;text-decoration:none;cursor:pointer;';

function seite(titel, text, mehr, art) {
    var haken = art === 'ja' ? '<div style="width:76px;height:76px;margin:0 auto 18px;border-radius:50%;background:#fed65b;display:flex;align-items:center;justify-content:center;">'
        + '<svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="#00251e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg></div>' : '';
    return {
        statusCode: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
        body: '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            + '<title>' + titel + ' – Kiek mol in</title></head>'
            + '<body style="margin:0;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#f3f4f5;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;box-sizing:border-box;">'
            + '<main style="max-width:420px;width:100%;background:#ffffff;border-radius:28px;padding:36px 26px;text-align:center;box-sizing:border-box;">' + haken
            + '<h1 style="font-size:24px;line-height:1.2;margin:0 0 10px;color:#00251e;">' + titel + '</h1>'
            + '<p style="margin:0 0 22px;color:#404946;font-size:16px;line-height:1.5;">' + text + '</p>' + (mehr || '')
            + '</main></body></html>'
    };
}
function anrufen(tel) {
    var nr = String(tel || '').replace(/[^\d+]/g, '');
    return nr ? '<a href="tel:' + nr + '" style="' + KNOPF + 'background:#003d33;color:#ffffff;">Anrufen: ' + esc(tel) + '</a>' : '';
}

exports.handler = async function (event) {
    var id = String((event.queryStringParameters || {}).id || '');
    if (!/^[0-9a-f-]{20,}$/i.test(id)) return seite('Link unvollständig', 'Bitte nutze den Knopf aus deiner E-Mail. Dein Tisch bleibt reserviert.');
    if (!SUPABASE_KEY) return seite('Gerade nicht möglich', 'Deine Antwort konnte nicht gespeichert werden. Dein Tisch bleibt trotzdem reserviert.');

    if (event.httpMethod !== 'POST') {
        return seite('Kommst du?', 'Einen Moment, wir geben deine Zusage weiter. Passiert nichts, tippe auf den Knopf.',
            '<form id="ja" method="post" action="/.netlify/functions/res-zusage?id=' + encodeURIComponent(id) + '">'
            + '<button type="submit" style="' + KNOPF + 'border:0;background:#003d33;color:#ffffff;">Ich komme</button></form>'
            + '<script>document.getElementById("ja").submit();</script>');
    }

    var lokal = {};
    try {
        var res = await fetch(SUPABASE_URL + '/rest/v1/reservations?id=eq.' + encodeURIComponent(id)
            + '&select=id,status,reservation_date,reservation_time,restaurant_id', { headers: kopf() });
        if (!res.ok) throw new Error('lesen HTTP ' + res.status);
        var r = (await res.json())[0];
        if (!r) return seite('Nicht gefunden', 'Diese Reservierung gibt es nicht mehr.');
        try {
            var lr = await fetch(SUPABASE_URL + '/rest/v1/restaurants?id=eq.' + encodeURIComponent(r.restaurant_id) + '&select=name,phone', { headers: kopf() });
            if (lr.ok) lokal = (await lr.json())[0] || {};
        } catch (e) { console.warn('[res-zusage] Lokal nicht lesbar: ' + e.message); }

        var bei = lokal.name ? ' bei ' + esc(lokal.name) : '';
        if (['cancelled', 'rejected', 'no_show'].indexOf(r.status) >= 0)
            return seite('Diese Reservierung ist abgesagt', 'Der Tisch' + bei + ' ist nicht mehr für dich reserviert. Möchtest du doch kommen? Ruf bitte kurz an.', anrufen(lokal.phone));
        if (r.status === 'pending')
            return seite('Noch nicht bestätigt', 'Das Restaurant hat deine Anfrage noch nicht bestätigt. Du bekommst dazu eine E-Mail.', anrufen(lokal.phone));
        var wann = FRIST.berlinZeitpunkt(r.reservation_date, r.reservation_time);
        if (r.status !== 'confirmed' || (!isNaN(wann) && wann < Date.now()))
            return seite('Dieser Termin ist vorbei', 'Hier gibt es nichts mehr zu bestätigen. Bis zum nächsten Mal!');

        // Nur bestaetigte Tische, und das Ergebnis lesen: "gespeichert" sagt
        // diese Seite erst, wenn die Datenbank eine Zeile zurueckgibt.
        var upd = await fetch(SUPABASE_URL + '/rest/v1/reservations?id=eq.' + encodeURIComponent(id) + '&status=eq.confirmed', {
            method: 'PATCH', headers: kopf({ 'Prefer': 'return=representation' }),
            body: JSON.stringify({ guest_confirmed_at: new Date().toISOString() })
        });
        if (!upd.ok) throw new Error('speichern HTTP ' + upd.status + ' ' + (await upd.text()).slice(0, 160));
        if (!(await upd.json()).length) throw new Error('keine Zeile geaendert');

        var berlin = function (ms) { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); };
        var tag = String(r.reservation_date).slice(0, 10), heute = berlin(Date.now());
        var morgenD = new Date(heute + 'T12:00:00Z'); morgenD.setUTCDate(morgenD.getUTCDate() + 1);
        var bis = tag === heute ? 'bis nachher!' : tag === morgenD.toISOString().slice(0, 10) ? 'bis morgen!' : 'bis bald!';
        return seite('Schön, ' + bis, 'Das Team' + bei + ' weiß jetzt, dass du um ' + esc(String(r.reservation_time || '').slice(0, 5)) + ' Uhr kommst.',
            '<p style="margin:0;font-size:14px;color:#404946;">Kommt doch etwas dazwischen? <a href="/.netlify/functions/res-cancel?id=' + encodeURIComponent(id) + '" style="color:#003d33;font-weight:700;">Reservierung absagen</a></p>', 'ja');
    } catch (e) {
        console.error('[res-zusage]', e.message);
        return seite('Gerade nicht möglich', 'Deine Antwort konnte nicht gespeichert werden. Dein Tisch bleibt trotzdem reserviert.', anrufen(lokal.phone));
    }
};
