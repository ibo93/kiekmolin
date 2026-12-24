// Kiek mol in — Reservierungs-Erinnerung gegen No-Shows.
//
// Läuft stündlich (netlify.toml), sendet aber nur in zwei Fenstern
// (deutsche Zeit), immer nur bei BESTAETIGTER Reservierung:
//   17-19 Uhr  für MORGEN  "Bleibt es dabei?" -- "Ich komme" oder absagen
//   9-11 Uhr   für HEUTE   alle, die gestern Abend noch keine bekamen
//                          (erst danach gebucht oder Versand misslungen)
// "Ich komme" speichert res-zusage.js in guest_confirmed_at (SQL 53). Fehlt
// die Spalte, geht die Mail ohne diesen Knopf raus: ein Knopf, der nicht
// speichern kann, waere schlimmer als keiner.
//
// Spam-/Fehler-Schutz:
//   - pro Reservierung genau EINE Erinnerung (reservations.reminder_email_sent_at,
//     wird atomar beansprucht; fehlt die Spalte -> Function beendet sich sauber)
//   - erst ab 3 Std nach Buchung (wer heute früh für heute Abend bucht,
//     braucht keine Erinnerung)
//   - nur Zeiten, die noch mindestens 1 Std in der Zukunft liegen
//
// EINMALIG in Supabase:
//   ALTER TABLE reservations ADD COLUMN IF NOT EXISTS reminder_email_sent_at timestamptz;
//
// ENV: SUPABASE_URL, SUPABASE_SERVICE_KEY, RESEND_API_KEY, EMAIL_FROM (optional)

'use strict';

var SUPABASE_URL = process.env.SUPABASE_URL || 'https://mvrgmbdokdzmumdyezha.supabase.co';
var SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
var RESEND_API_KEY = process.env.RESEND_API_KEY || '';
var EMAIL_FROM = process.env.EMAIL_FROM || 'Kiek mol in <bestellung@kiekmolin.de>';
var nurText = require('./lib/nur-text').nurText;
var MAIL = require('./lib/mail-rahmen');
var FRIST = require('./lib/storno-frist');

function sbHeaders(extra) {
    return Object.assign({ 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Content-Type': 'application/json' }, extra || {});
}

async function sbGet(path) {
    var res = await fetch(SUPABASE_URL + '/rest/v1/' + path, { headers: sbHeaders() });
    if (!res.ok) {
        var t = ''; try { t = await res.text(); } catch (e) {}
        var err = new Error('GET ' + path.split('?')[0] + ' -> ' + res.status);
        err.status = res.status; err.body = t;
        throw err;
    }
    return res.json();
}

function berlinDateStr() {
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
}
function berlinHourMin() {
    var s = new Date().toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hour12: false });
    return { h: parseInt(s.slice(0, 2), 10), hm: s.slice(0, 5) };
}
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

async function sendMail(to, subject, html, rest) {
    // Mit Textfassung -- siehe lib/nur-text.js. Diese Erinnerung geht
    // an GAESTE, also zaehlt hier jede Kleinigkeit, die die Mail
    // durch den Spamfilter bringt. Absender/Antwort/Rueckfall: lib/mail-rahmen.js
    var res = await MAIL.senden(RESEND_API_KEY, Object.assign(MAIL.versandKopf(rest, EMAIL_FROM),
        { to: [to], subject: subject, html: html, text: nurText(html) }), EMAIL_FROM);
    if (!res.ok) { var t = ''; try { t = await res.text(); } catch (e) {} throw new Error('Resend ' + res.status + ': ' + t.slice(0, 150)); }
}

// ABSAGEN IN DER ERINNERUNG (29.10.2026): die Erinnerung geht morgens
// zwischen 9 und 11 Uhr raus -- bei einem Tisch um 12 Uhr liegt sie schon in
// der Frist des Lokals. Dann gleich der Anruf statt eines Links, den
// res-cancel.js verweigern wuerde (lib/storno-frist.js).
function absageKasten(res, rest, cancelUrl, jetzt) {
    var grenze = FRIST.spaetestens(res.reservation_date, res.reservation_time, rest.features, rest.phone, rest);
    var tel = rest.phone ? 'tel:' + String(rest.phone).replace(/[^\d+]/g, '') : '';
    if (grenze !== null && (jetzt == null ? Date.now() : jetzt) >= grenze) {
        return MAIL.kasten('Du kannst doch nicht kommen? So kurz vorher bitte kurz anrufen – dann kann das Team den Tisch gleich weitergeben:<br>' +
            MAIL.knopf('Anrufen: ' + esc(rest.phone), tel, 'voll'));
    }
    return MAIL.kasten('Du kannst doch nicht kommen? Kein Problem – sag einfach kurz ab, dann kann das Team den Tisch weitergeben:<br>' +
        MAIL.knopf('Reservierung absagen', cancelUrl, 'rot') +
        (grenze !== null ? '<div style="margin-top:6px;font-size:12px;color:#57534e;">Online bis <strong>' + esc(FRIST.fristText(grenze)) + '</strong>, danach bitte anrufen: <a href="' + tel + '" style="color:#0b3d33;">' + esc(rest.phone) + '</a></div>' : ''));
}

// Der Knopf "Ich komme". Ohne Antwort bleibt der Tisch reserviert -- das
// steht dabei, damit niemand aus Sorge anruft.
function zusageKasten(res) {
    return MAIL.kasten('<strong>Bleibt es dabei?</strong> Ein Tipp genügt, dann weiß das Team Bescheid:<br>' +
        MAIL.knopf('Ich komme', 'https://kiekmolin.de/.netlify/functions/res-zusage?id=' + encodeURIComponent(res.id), 'voll') +
        '<div style="margin-top:6px;font-size:12px;color:#57534e;">Ohne Antwort bleibt dein Tisch trotzdem reserviert.</div>', 'gruen');
}

// Die Erinnerung selbst -- eigene Funktion, damit werkzeug/mails-ansehen.js
// sie ohne Datenbank bauen kann. wie = { morgen: true, zusage: true }
function erinnerungsMail(res, rest, timeStr, wie) {
    wie = wie || {};
    var Tag = wie.morgen ? 'Morgen' : 'Heute', tag = wie.morgen ? 'morgen' : 'heute';
    var restName = rest.name || 'dem Restaurant';
    var cancelUrl = 'https://kiekmolin.de/.netlify/functions/res-cancel?id=' + encodeURIComponent(res.id);
    var addr = [rest.street, rest.city].filter(Boolean).join(', ');

    // Rahmen: lib/mail-rahmen.js (17.10.2026).
    var html = MAIL.rahmen({
        titelText: Tag + ': Dein Tisch um ' + timeStr + ' Uhr',
        vorschau: Tag + ' um ' + timeStr + ' Uhr bei ' + restName + (wie.zusage ? ' – bleibt es dabei?' : ' – wir freuen uns auf dich.'),
        lokal: rest.name ? rest : null,
        status: { text: Tag, art: 'gruen' },
        titel: Tag + ': Dein Tisch um ' + esc(timeStr) + ' Uhr',
        inhalt: '<p style="margin:0 0 4px;">Moin' + (res.guest_name ? ' ' + esc(res.guest_name) : '') + ',</p>' +
            '<p style="margin:0;">kleine Erinnerung: Dein Tisch bei <strong>' + esc(restName) + '</strong> ist ' + tag + ' um <strong>' + esc(timeStr) + ' Uhr</strong> für <strong>' + (res.party_size || 2) + (+res.party_size === 1 ? ' Person' : ' Personen') + '</strong> reserviert. Wir freuen uns auf dich!</p>' +
            (wie.zusage ? zusageKasten(res) : '') +
            MAIL.detailKarte([
                ['Personen', esc(res.party_size || 2)],
                ['Adresse', addr ? esc(addr) : ''],
                ['Telefon', rest.phone ? '<a href="tel:' + esc(rest.phone) + '" style="color:#0b3d33;">' + esc(rest.phone) + '</a>' : '']
            ], { links: Tag, rechts: esc(timeStr) + ' Uhr' }) +
            MAIL.verweise([['Route planen', MAIL.routeUrl(rest)], ['Speisekarte ansehen', rest.name ? MAIL.lokalUrl(rest) : '']]) +
            absageKasten(res, rest, cancelUrl),
        fuss: 'Diese Erinnerung wurde automatisch von kiekmolin.de verschickt.'
    });
    return html;
}

exports.handler = async function () {
    if (!RESEND_API_KEY || !SUPABASE_KEY) return { statusCode: 200, body: 'env fehlt - skipped' };

    var now = berlinHourMin();
    // Sende-Fenster siehe oben (Function läuft stündlich)
    var morgen = now.h >= 17 && now.h < 19;
    if (!morgen && (now.h < 9 || now.h >= 11)) return { statusCode: 200, body: 'ausserhalb Sende-Fenster' };

    var fuerTag = berlinDateStr();
    if (morgen) { var d = new Date(fuerTag + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); fuerTag = d.toISOString().slice(0, 10); }
    var bookedBefore = new Date(Date.now() - 3 * 3600000).toISOString();

    var list;
    try {
        list = await sbGet('reservations?reservation_date=eq.' + fuerTag +
            '&status=eq.confirmed&guest_email=not.is.null&reminder_email_sent_at=is.null' +
            '&created_at=lt.' + encodeURIComponent(bookedBefore) +
            '&select=id,restaurant_id,guest_name,guest_email,party_size,reservation_date,reservation_time&limit=200');
    } catch (e) {
        if (e.status === 400 && /reminder_email_sent_at/.test(e.body || '')) {
            console.warn('[res-reminder] Spalte reminder_email_sent_at fehlt. Bitte einmalig anlegen. Keine Mails verschickt.');
            return { statusCode: 200, body: 'column missing - skipped' };
        }
        throw e;
    }
    if (!list.length) return { statusCode: 200, body: 'keine Kandidaten' };

    // Gibt es die Spalte fuer "Ich komme"? Eigene, winzige Abfrage: fehlt sie,
    // darf das nicht die Erinnerungen selbst verhindern.
    var zusage = false;
    try { await sbGet('reservations?select=guest_confirmed_at&limit=1'); zusage = true; }
    catch (e) { console.warn('[res-reminder] ohne "Ich komme": guest_confirmed_at nicht lesbar (' + e.message + '). datenbank/53-ich-komme.sql einspielen.'); }

    // Restaurant-Infos einmal laden
    var restaurants = {};
    try {
        (await sbGet('restaurants?select=id,slug,name,street,city,phone,email,logo_url,features,opening_hours,opening_time&limit=200')).forEach(function (r) { restaurants[r.id] = r; });
    } catch (e) {}

    var sent = 0, skipped = 0;
    for (var i = 0; i < list.length; i++) {
        var res = list[i];
        var timeStr = String(res.reservation_time || '').slice(0, 5);

        // Nur erinnern, wenn die Zeit noch mind. ~1 Std entfernt ist
        if (!morgen && timeStr && timeStr <= now.hm) { skipped++; continue; }

        // Atomar beanspruchen -> genau eine Erinnerung pro Reservierung
        var claim = await fetch(SUPABASE_URL + '/rest/v1/reservations?id=eq.' + encodeURIComponent(res.id) +
            '&reminder_email_sent_at=is.null', {
            method: 'PATCH',
            headers: sbHeaders({ 'Prefer': 'return=representation' }),
            body: JSON.stringify({ reminder_email_sent_at: new Date().toISOString() })
        });
        if (!claim.ok) { skipped++; continue; }
        var claimed = await claim.json();
        if (!claimed.length) { skipped++; continue; }

        var rest = restaurants[res.restaurant_id] || {};
        var restName = rest.name || 'dem Restaurant';
        var html = erinnerungsMail(res, rest, timeStr, { morgen: morgen, zusage: zusage });

        try {
            await sendMail(res.guest_email, (morgen ? 'Morgen um ' + timeStr + ' Uhr: Bleibt es dabei? – ' : 'Erinnerung: Dein Tisch heute um ' + timeStr + ' Uhr – ') + restName, html, rest);
            sent++;
        } catch (e) {
            console.error('[res-reminder] Mail fehlgeschlagen:', e.message);
            // Anspruch zurueckgeben: der naechste Lauf versucht es noch einmal.
            // Sonst staende beim Wirt "Noch keine Antwort", obwohl der Gast
            // nie gefragt wurde.
            try {
                await fetch(SUPABASE_URL + '/rest/v1/reservations?id=eq.' + encodeURIComponent(res.id), {
                    method: 'PATCH', headers: sbHeaders({ 'Prefer': 'return=minimal' }), body: JSON.stringify({ reminder_email_sent_at: null })
                });
            } catch (e2) { console.error('[res-reminder] Anspruch nicht zurueckgegeben:', e2.message); }
            skipped++;
        }
    }

    console.log('[res-reminder] sent=' + sent + ' skipped=' + skipped);
    return { statusCode: 200, body: 'sent=' + sent + ' skipped=' + skipped };
};

exports._erinnerungsMail = erinnerungsMail;
