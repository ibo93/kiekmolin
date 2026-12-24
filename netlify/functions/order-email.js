// Bestell- und Reservierungs-E-Mails an den Kunden (via Resend, https://resend.com).
//
// MUSS im Git-Repo liegen (sonst beim Deploy weg).
//
// Aufrufe vom Frontend (fire-and-forget):
//   POST /.netlify/functions/order-email   Body: { "order_id": "<uuid>" }
//     -> Bestellbestätigung
//   POST /.netlify/functions/order-email   Body: { "reservation_id": "<uuid>", "event": "received" }
//     -> Reservierungsanfrage eingegangen (event auch: "confirmed" | "cancelled")
//
// Verhalten:
//   - OHNE RESEND_API_KEY macht die Function NICHTS (200, {skipped:true}) --
//     gefahrlos deploybar, aktiviert sich erst mit dem Key.
//   - Duplikatschutz über confirmation_email_sent_at (orders bzw. reservations,
//     nur beim Eingang): Spalte wird atomar "beansprucht". Fehlt die Spalte,
//     wird trotzdem gesendet (das Frontend ruft nur einmal pro Ereignis an).
//   - Bestätigt/Abgelehnt-Mails haben keinen Spalten-Schutz -- sie werden
//     durch die explizite Aktion des Gastronomen ausgelöst.
//
// ENV:
//   RESEND_API_KEY   (Pflicht für den Versand; ohne -> still inaktiv)
//   EMAIL_FROM       optional, Default 'Kiek mol in <bestellung@kiekmolin.de>'
//                    -- die Domain muss bei Resend verifiziert sein!
//                    (kiekmolin.de ist seit Juli 2026 verifiziert; EMAIL_FROM in
//                    Netlify steht auf bestellung@kiekmolin.de. Zum Testen ohne
//                    Domain ginge 'onboarding@resend.dev' -- liefert dann NUR an
//                    die eigene Resend-Konto-Adresse.)
//   SUPABASE_URL, SUPABASE_SERVICE_KEY  optional (sonst anon-Fallback)
//
// EMPFOHLEN einmalig in Supabase:
//   ALTER TABLE orders ADD COLUMN IF NOT EXISTS confirmation_email_sent_at timestamptz;
//   ALTER TABLE reservations ADD COLUMN IF NOT EXISTS confirmation_email_sent_at timestamptz;
//   ALTER TABLE orders ADD COLUMN IF NOT EXISTS accepted_email_sent_at timestamptz;
//
// Die dritte Spalte gehoert zur Annahme-Mail und braucht eine EIGENE, denn
// sonst haelt sich die Annahme-Mail wegen des Stempels der Eingangs-Mail
// sofort fuer schon versendet. Fehlt die Spalte, wird trotzdem gesendet --
// nur ohne Duplikatschutz.

'use strict';

var SUPABASE_URL = process.env.SUPABASE_URL || 'https://mvrgmbdokdzmumdyezha.supabase.co';
var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12cmdtYmRva2R6bXVtZHllemhhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU1NjEyOTgsImV4cCI6MjA4MTEzNzI5OH0.7Ciwa2UKUHwtorvq3p6sN69XmVvPg0Kvg5lgrovxpDw';
var SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || SUPABASE_ANON_KEY;
var RESEND_API_KEY = process.env.RESEND_API_KEY || '';
var EMAIL_FROM = process.env.EMAIL_FROM || 'Kiek mol in <bestellung@kiekmolin.de>';
var nurText = require('./lib/nur-text').nurText;
var WARTEZEIT = require('./lib/wartezeit');
var ZAHLART = require('./lib/zahlart');
var BESTELLART = require('./lib/bestellart');
var MAIL = require('./lib/mail-rahmen');
var FRIST = require('./lib/storno-frist');

var CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Type': 'application/json; charset=utf-8'
};


// DER LINK "BESTELLSTATUS VERFOLGEN" BRAUCHT DAS GEHEIMNIS DER BESTELLUNG.
//
// Gemeldet am 11.11.2026, 07:33, mit Bildschirmfoto: Link aus der Mail ->
// "Bestellung nicht gefunden". Im Protokoll: orders?order_number=ilike...
// -> 200, null Zeilen. Die Bestelltabelle ist fuer Fremde zu (gut so), die
// Bestellnummer ist ratbar und darf nichts oeffnen. order-track.js sagt
// seit Monaten "es steht im Link der Bestaetigungsmail" -- es stand nie drin.
// Die Regel steht in den drei Mails (Bestaetigung, Annahme, neue Zeit) direkt
// am trackUrl -- die Tests ziehen die Mail-Bausteine einzeln heraus.

function json(code, obj) { return { statusCode: code, headers: CORS, body: JSON.stringify(obj) }; }

function sbHeaders(extra) {
    return Object.assign({
        'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Content-Type': 'application/json'
    }, extra || {});
}

function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function eur(n) { return (Number(n) || 0).toFixed(2).replace('.', ',') + ' €'; }

// BITTE UM EINE GOOGLE-BEWERTUNG -- hier, nicht in der App.
//
// In der App sprangen dem Gast NACH dem Bestellen drei Fenster entgegen:
// Sterne nach 60 Sekunden, "Google Bewertung" nach zwei Minuten, dazu noch
// eins 30 Sekunden nach der Bestätigung. Zu dem Zeitpunkt hatte er noch
// nichts gegessen -- er konnte gar nicht bewerten, was er nicht kannte.
//
// In der E-Mail steht die Bitte einmal, ganz unten, und der Gast liest sie,
// wenn es ihm passt. Ohne Link vom Restaurant kommt gar nichts -- eine
// Google-SUCHE nach dem Restaurantnamen wäre geraten und führt oft auf die
// falsche Seite.
function bewertungsBlock(rest, restName) {
    var url = rest && (rest.google_maps_url || rest.googleMapsUrl);
    if (!url || String(url).indexOf('http') !== 0) return '';
    return MAIL.kasten(
        '<strong>Hat es geschmeckt?</strong><br>Eine kurze Bewertung hilft ' + esc(restName || 'dem Restaurant') + ' sehr.<br>' +
        MAIL.knopf('★ Bei Google bewerten', url, 'rand'), 'gruen');
}

function buildEmail(o, rest) {
    var typeLabel = BESTELLART.text(o.order_type)
        + (BESTELLART.vorOrt(o.order_type) && o.table_number ? ' · Tisch ' + esc(o.table_number) : '');

    var items = Array.isArray(o.items) ? o.items : [];
    var rows = items.map(function (it) {
        var opts = it.options ? '<br><span style="font-size:12px;color:#6b7280;">' + esc(it.options) + '</span>' : '';
        return '<tr>' +
            '<td style="padding:8px 0;border-bottom:1px solid #e5e7eb;">' + (Number(it.quantity) || 1) + '× ' + esc(it.name) + opts + '</td>' +
            '<td style="padding:8px 0;border-bottom:1px solid #e5e7eb;text-align:right;white-space:nowrap;">' + eur(it.price) + '</td>' +
        '</tr>';
    }).join('');

    function sumRow(label, val, bold) {
        return '<tr><td style="padding:4px 0;' + (bold ? 'font-weight:700;font-size:16px;' : 'color:#6b7280;') + '">' + label +
            '</td><td style="padding:4px 0;text-align:right;white-space:nowrap;' + (bold ? 'font-weight:700;font-size:16px;' : 'color:#6b7280;') + '">' + val + '</td></tr>';
    }
    var sums = '';
    if (Number(o.subtotal) > 0) sums += sumRow('Zwischensumme', eur(o.subtotal));
    if (Number(o.delivery_fee) > 0) sums += sumRow('Liefergebühr', eur(o.delivery_fee));
    if (Number(o.tip) > 0) sums += sumRow('Trinkgeld', eur(o.tip));
    if (Number(o.discount) > 0) sums += sumRow('Rabatt', '−' + eur(o.discount));
    sums += sumRow('Gesamt', eur(o.total), true);

    var addr = '';
    var da = o.delivery_address;
    if (o.order_type === 'delivery' && da && typeof da === 'object') {
        addr = '<p style="margin:16px 0 0;color:#374151;"><strong>Lieferadresse:</strong><br>' +
            esc((da.street || '') + ' ' + (da.house_number || '')) + '<br>' +
            esc((da.zip || '') + ' ' + (da.city || '')) + '</p>';
    }

    // Mit Geheimnis (?t=), sonst oeffnet der Link nichts -- siehe DER LINK ... oben.
    var trackUrl = 'https://kiekmolin.de/order/' + encodeURIComponent(o.order_number || '')
        + (/^[0-9a-f]{32}$/.test(String(o.track_token || '').toLowerCase()) ? '?t=' + String(o.track_token).toLowerCase() : '');
    // Auch hier stand eine eigene Liste ohne card_on_delivery -- in der
    // Mail an den Gast stand dann "Zahlung: card_on_delivery".
    var payLabel = esc(ZAHLART.text(o.payment_method));

    // DER BEZAHLLINK MUSS IN DIE MAIL.
    //
    // Bisher stand er an genau EINER Stelle: auf dem Bestaetigungsschirm
    // nach dem Absenden. Tab zu, Handy gesperrt, versehentlich
    // weggewischt -- und der Gast hatte keine Moeglichkeit mehr zu
    // zahlen. Kein Link in der Mail, keiner in der Bestellverfolgung.
    // Fuer den Wirt sah das aus wie ein Gast, der nicht zahlen will.
    var paypalBlock = '';
    if (String(o.payment_method || '').toLowerCase() === 'paypal') {
        var feats = (rest && rest.features) || [];
        function featWert(pref) {
            try {
                var f = feats.find(function (x) { return String(x).indexOf(pref) === 0; });
                return f ? String(f).slice(pref.length) : '';
            } catch (e) { return ''; }
        }
        var ppName = featWert('paypal_me:');
        var ppMail = featWert('paypal_mail:');
        var ppEigen = featWert('zahlungslink:');
        var ppBetrag = (Number(o.total) || 0).toFixed(2);

        // Dieselben Regeln wie im Browser. Zwei Stellen mit zwei Regeln
        // laufen frueher oder spaeter auseinander -- und dann bekommt der
        // Gast in der Mail einen anderen Link als auf dem Bildschirm.
        var ppUrl = '', betragDrin = false;
        if (/^[A-Za-z0-9_-]{1,30}$/.test(ppName)) {
            ppUrl = 'https://paypal.me/' + ppName + '/' + ppBetrag + 'EUR';
            betragDrin = true;
        } else if (/^[^\s@<>"']+@[^\s@<>"']+\.[A-Za-z]{2,}$/.test(ppMail)) {
            ppUrl = 'https://www.paypal.com/cgi-bin/webscr?cmd=_xclick'
                  + '&business=' + encodeURIComponent(ppMail)
                  + '&currency_code=EUR&amount=' + ppBetrag
                  + '&item_name=' + encodeURIComponent('Bestellung ' + (o.order_number || ''))
                  + '&no_shipping=1';
            betragDrin = true;
        } else if (/^https:\/\//i.test(ppEigen) && !/[<>"']/.test(ppEigen)) {
            ppUrl = ppEigen;
            betragDrin = false;
        }

        if (ppUrl) {
            paypalBlock =
                '<div style="margin:20px 0;padding:16px;background:#f0f7ff;border:1px solid #cfe4ff;border-radius:12px;text-align:center;">' +
                  '<p style="margin:0 0 10px;font-size:15px;font-weight:700;color:#0070f3;">Noch offen: mit PayPal bezahlen</p>' +
                  '<p style="margin:0 0 12px;color:#374151;font-size:13px;">' +
                    (betragDrin
                      ? 'Deine Bestellung ist eingegangen. Der Betrag ist schon eingetragen.'
                      : 'Deine Bestellung ist eingegangen. Bitte trage bei PayPal ' + ppBetrag.replace('.', ',') + ' € ein.') +
                  '</p>' +
                  '<a href="' + esc(ppUrl) + '" style="display:inline-block;background:#0070f3;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:9999px;font-weight:600;">' +
                    ppBetrag.replace('.', ',') + ' € mit PayPal bezahlen</a>' +
                '</div>';
        } else {
            // Lieber sagen, dass etwas fehlt, als den Gast im Glauben
            // lassen, es sei erledigt.
            paypalBlock =
                '<div style="margin:20px 0;padding:16px;background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;">' +
                  '<p style="margin:0;color:#9a3412;font-size:13px;">Für die Zahlung per PayPal meldet sich das Restaurant bei dir — es ist noch kein PayPal-Link hinterlegt.</p>' +
                '</div>';
        }
    }

    var restName = o.restaurant_name || (rest && rest.name) || 'Restaurant';
    var html = MAIL.rahmen({
        titelText: 'Bestellung eingegangen',
        vorschau: 'Bestellung #' + (o.order_number || '') + ' bei ' + restName + ' ist eingegangen – ' + eur(o.total) + '.',
        lokal: rest ? Object.assign({ name: restName }, rest) : { name: restName },
        status: { text: 'Eingegangen', art: 'gelb' },
        titel: 'Deine Bestellung ist da',
        inhalt: '<p style="margin:0 0 4px;color:#57534e;font-size:13px;">#' + esc(o.order_number) + ' · ' + typeLabel + '</p>' +
            '<p style="margin:0 0 16px;">Moin' + (o.customer_name ? ' ' + esc(o.customer_name) : '') + ', deine Bestellung ist beim Restaurant eingegangen. Sobald sie bestätigt wird, siehst du den Live-Status hier:</p>' +
            MAIL.knopf('Bestellstatus verfolgen', trackUrl, 'voll') +
            '<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;margin-top:18px;">' + rows + '</table>' +
            '<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;margin-top:8px;">' + sums + '</table>' +
            '<p style="margin:12px 0 0;color:#57534e;font-size:13px;">Zahlung: ' + payLabel + '</p>' +
            paypalBlock +
            addr +
            (o.delivery_notes ? '<p style="margin:8px 0 0;color:#57534e;font-size:13px;">Hinweis: ' + esc(o.delivery_notes) + '</p>' : '') +
            bewertungsBlock(rest, restName),
        fuss: 'Diese Bestätigung wurde automatisch von kiekmolin.de verschickt. Fragen zur Bestellung beantwortet das Restaurant.'
    });

    return {
        subject: 'Bestellbestätigung #' + (o.order_number || '') + ' – ' + (o.restaurant_name || 'Kiek mol in'),
        html: html
    };
}

// ZWEITE MAIL: DIE BESTELLUNG IST ANGENOMMEN.
//
// Bisher ging genau EINE Mail raus -- beim Bestelleingang ("ist eingegangen,
// wird gleich bestaetigt"). Die Bestaetigung selbst und vor allem die
// Wartezeit bekam der Gast nur zu sehen, wenn er die App offen liess.
//
// Fuer Betriebe, die aus ihrer Kasse arbeiten, ist das der entscheidende
// Punkt: dort nimmt kiekmolin die Bestellung automatisch an, der Wirt
// oeffnet das Dashboard nie -- und ohne diese Mail erfaehrt der Gast nichts.
// Er sitzt vor einer Bestellung, von der er nicht weiss, ob sie jemand
// gesehen hat.
function buildAcceptedEmail(o, rest) {
    var lieferung = o.order_type === 'delivery';
    var typeLabel = lieferung ? 'Lieferung'
        : (o.order_type === 'dine_in' ? 'Vor Ort' + (o.table_number ? ' · Tisch ' + esc(o.table_number) : '') : 'Abholung');

    var min = parseInt(o.estimated_minutes, 10);

    // Ibo am 13.09.2026: "bei Abholung steht 25 min, muss auf der Mail 25
    // min stehen."
    //
    // Steht in der Bestellung keine Zahl, nehmen wir die, die der Wirt
    // eingestellt hat -- dieselbe, die er in seinem Dashboard sieht.
    // Vorher stand in der Mail dann "Das Restaurant bereitet deine
    // Bestellung jetzt zu", obwohl im Dashboard "Abholung 25 Min" steht.
    //
    // ABER nur, wenn er ueberhaupt eine Zusage machen will. Steht der
    // Schalter auf aus, bleibt die Mail ohne Zahl -- eine Zeit, die
    // niemand versprochen hat, ist schlimmer als keine.
    if (!(min > 0) && rest && WARTEZEIT.an(rest.features)) {
        min = WARTEZEIT.minuten(rest.features, o.order_type);
    }

    var zeitText = '';
    if (min > 0) {
        // Zusaetzlich die Uhrzeit nennen. "in 45 Minuten" muss der Gast
        // umrechnen, "gegen 19:20 Uhr" nicht -- und wer die Mail zwanzig
        // Minuten spaeter liest, rechnet sonst falsch.
        var uhr = '';
        try {
            var ziel = o.estimated_time ? new Date(o.estimated_time) : new Date(Date.now() + min * 60000);
            uhr = ziel.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
        } catch (e) {}
        zeitText = lieferung
            ? 'Deine Bestellung ist in etwa <strong>' + min + ' Minuten</strong> bei dir'
            : 'Du kannst sie in etwa <strong>' + min + ' Minuten</strong> abholen';
        if (uhr) zeitText += ' – also gegen <strong>' + esc(uhr) + ' Uhr</strong>';
        zeitText += '.';
    } else {
        zeitText = 'Das Restaurant bereitet deine Bestellung jetzt zu.';
    }

    // Mit Geheimnis (?t=), sonst oeffnet der Link nichts -- siehe DER LINK ... oben.
    var trackUrl = 'https://kiekmolin.de/order/' + encodeURIComponent(o.order_number || '')
        + (/^[0-9a-f]{32}$/.test(String(o.track_token || '').toLowerCase()) ? '?t=' + String(o.track_token).toLowerCase() : '');
    var restName = o.restaurant_name || (rest && rest.name) || 'Restaurant';

    var adresse = '';
    if (!lieferung && rest && (rest.street || rest.city)) {
        adresse = '<p style="margin:16px 0 0;color:#374151;"><strong>Abholadresse:</strong><br>' +
            esc([rest.street, rest.city].filter(Boolean).join(', ')) + '</p>';
    }

    var html = MAIL.rahmen({
        titelText: 'Bestellung bestätigt',
        vorschau: restName + ' hat deine Bestellung angenommen' + (min > 0 ? ' – ca. ' + min + ' Minuten.' : '.'),
        lokal: rest ? Object.assign({ name: restName }, rest) : { name: restName },
        status: { text: '✓ Angenommen', art: 'gruen' },
        titel: 'Bestellung bestätigt',
        inhalt: '<p style="margin:0 0 4px;color:#57534e;font-size:13px;">#' + esc(o.order_number) + ' · ' + typeLabel + '</p>' +
            '<p style="margin:0 0 16px;">Moin' + (o.customer_name ? ' ' + esc(o.customer_name) : '') +
                ', ' + esc(restName) + ' hat deine Bestellung angenommen. ' + zeitText + '</p>' +
            MAIL.knopf('Bestellstatus verfolgen', trackUrl, 'voll') +
            adresse +
            MAIL.verweise([['Route planen', lieferung ? '' : MAIL.routeUrl(rest)],
                [rest && rest.phone ? 'Anrufen' : '', rest && rest.phone ? 'tel:' + String(rest.phone).replace(/[^\d+]/g, '') : '']]) +
            (rest && rest.phone ? '<p style="margin:12px 0 0;color:#57534e;font-size:13px;">Etwas stimmt nicht? Ruf direkt an: ' + esc(rest.phone) + '</p>' : '')
    });

    return {
        subject: 'Bestellung bestätigt #' + (o.order_number || '') +
                 (min > 0 ? ' – ca. ' + min + ' Min' : '') + ' – ' + restName,
        html: html
    };
}

// Reservierungs-E-Mail: r = reservations-Zeile, rest = {name, street, city, phone}
// DRITTE MAIL: DIE ZEIT HAT SICH GEAENDERT.
//
// Ibo am 14.09.2026: "kann sein, dass er morgen 35 min hat -- da muss
// auch 35 min in der E-Mail stehen."
//
// Das galt fuer NEUE Bestellungen sofort. Fuer eine LAUFENDE gab es gar
// keinen Weg: war einmal 25 Minuten zugesagt, blieb es dabei, auch wenn
// die Kueche voll war. Der Wirt konnte nur stornieren oder den Gast
// warten lassen.
//
// Diese Mail hat bewusst KEINEN Duplikatschutz. Aendert der Wirt zweimal,
// muss der Gast zweimal Bescheid bekommen -- sonst haelt er sich an eine
// Zeit, die nicht mehr gilt.
function buildZeitEmail(o, rest) {
    var lieferung = o.order_type === 'delivery';
    var restName = o.restaurant_name || (rest && rest.name) || 'Restaurant';
    var min = parseInt(o.estimated_minutes, 10);

    var uhr = '';
    try {
        var ziel = o.estimated_time ? new Date(o.estimated_time)
                 : (min > 0 ? new Date(Date.now() + min * 60000) : null);
        if (ziel) uhr = ziel.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
    } catch (e) {}

    // Die UHRZEIT ist die Angabe, die traegt. "Noch 40 Minuten" gilt ab
    // dem Lesen der Mail -- und wer sie zehn Minuten spaeter oeffnet,
    // rechnet falsch.
    var satz;
    if (uhr) {
        satz = lieferung
            ? 'Deine Bestellung ist jetzt gegen <strong>' + esc(uhr) + ' Uhr</strong> bei dir'
            : 'Du kannst sie jetzt gegen <strong>' + esc(uhr) + ' Uhr</strong> abholen';
        if (min > 0) satz += ' – also in etwa ' + min + ' Minuten';
        satz += '.';
    } else if (min > 0) {
        satz = lieferung
            ? 'Deine Bestellung ist in etwa <strong>' + min + ' Minuten</strong> bei dir.'
            : 'Du kannst sie in etwa <strong>' + min + ' Minuten</strong> abholen.';
    } else {
        satz = 'Das Restaurant hat die Zeit für deine Bestellung angepasst.';
    }

    // Mit Geheimnis (?t=), sonst oeffnet der Link nichts -- siehe DER LINK ... oben.
    var trackUrl = 'https://kiekmolin.de/order/' + encodeURIComponent(o.order_number || '')
        + (/^[0-9a-f]{32}$/.test(String(o.track_token || '').toLowerCase()) ? '?t=' + String(o.track_token).toLowerCase() : '');

    var html = MAIL.rahmen({
        titelText: 'Neue Zeit für deine Bestellung',
        vorschau: restName + ' hat die Zeit angepasst' + (uhr ? ' – jetzt gegen ' + uhr + ' Uhr.' : '.'),
        lokal: rest ? Object.assign({ name: restName }, rest) : { name: restName },
        status: { text: 'Zeit geändert', art: 'gelb' },
        titel: 'Neue Zeit für deine Bestellung',
        inhalt: '<p style="margin:0 0 4px;color:#57534e;font-size:13px;">#' + esc(o.order_number) + ' · ' + (lieferung ? 'Lieferung' : 'Abholung') + '</p>' +
            '<p style="margin:0 0 16px;">Moin' + (o.customer_name ? ' ' + esc(o.customer_name) : '') +
                ', ' + esc(restName) + ' hat die Zeit angepasst. ' + satz + '</p>' +
            MAIL.knopf('Bestellstatus verfolgen', trackUrl, 'voll') +
            (rest && rest.phone ? '<p style="margin:12px 0 0;color:#57534e;font-size:13px;">Passt das nicht? Ruf kurz an: ' + esc(rest.phone) + '</p>' : '')
    });

    return {
        subject: 'Neue Zeit #' + (o.order_number || '') + (uhr ? ' – gegen ' + uhr + ' Uhr' : '') + ' – ' + restName,
        html: html
    };
}

function buildReservationEmail(r, rest, eventType) {
    var restName = (rest && rest.name) || 'das Restaurant';
    var dateStr = r.reservation_date;
    try {
        dateStr = new Date(r.reservation_date + 'T12:00:00').toLocaleDateString('de-DE',
            { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    } catch (e) {}
    var timeStr = String(r.reservation_time || '').slice(0, 5);

    var head, intro;
    if (eventType === 'confirmed') {
        head = 'Reservierung bestätigt';
        intro = 'gute Nachricht: ' + esc(restName) + ' hat deine Reservierung bestätigt. Wir freuen uns auf dich!';
    } else if (eventType === 'cancelled') {
        head = 'Reservierung leider nicht möglich';
        intro = 'leider kann ' + esc(restName) + ' deine Reservierung zu diesem Zeitpunkt nicht annehmen. ' +
            'Versuch es gern mit einer anderen Uhrzeit' + ((rest && rest.phone) ? ' oder ruf direkt an: <a href="tel:' + esc(rest.phone) + '" style="color:#003d33;">' + esc(rest.phone) + '</a>' : '') + '.';
    } else {
        head = 'Anfrage ist angekommen';
        intro = 'deine Reservierungsanfrage bei ' + esc(restName) + ' ist eingegangen. Das Restaurant bestätigt sie so schnell wie möglich — du bekommst dann noch eine E-Mail.';
    }

    // Rahmen, Lokal-Band und Knoepfe: lib/mail-rahmen.js (17.10.2026).
    var kurzTag = dateStr;
    try {
        kurzTag = new Date(r.reservation_date + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
    } catch (e) {}
    var details = MAIL.detailKarte([
        ['Datum', esc(dateStr)],
        ['Personen', esc(r.party_size || 2)],
        ['Anlass', r.occasion ? esc(MAIL.anlassText(r.occasion)) : ''],
        ['Hinweis', r.notes ? esc(r.notes) : ''],
        ['Adresse', MAIL.adresse(rest) ? esc(MAIL.adresse(rest)) : '']
    ], { links: esc(kurzTag), rechts: esc(timeStr) + ' Uhr' });

    var verweise = eventType === 'cancelled' ? '' : MAIL.verweise([
        ['Route planen', MAIL.routeUrl(rest)],
        ['In den Kalender', eventType === 'confirmed' ? MAIL.kalenderUrl(r, rest) : ''],
        [(rest && rest.phone) ? 'Anrufen' : '', (rest && rest.phone) ? 'tel:' + String(rest.phone).replace(/[^\d+]/g, '') : '']
    ]);

    // Absage-Link SOFORT mitgeben -- nicht erst in der Erinnerungs-Mail.
    // Die kommt nämlich erst am Tag der Reservierung zwischen 9 und 11 Uhr:
    // Wer Montag für Samstag bucht und Mittwoch absagen will, hätte keinen
    // Weg gehabt; wer um 18:00 für 19:30 desselben Tages bucht, bekommt gar
    // keine Erinnerung mehr. Je früher der Gast absagen kann, desto eher
    // kriegt das Restaurant den Tisch noch weitervergeben.
    var cancelBlock = '';
    if (r.id && eventType !== 'cancelled') {
        var cancelUrl = 'https://kiekmolin.de/.netlify/functions/res-cancel?id=' + encodeURIComponent(r.id);
        // FRIST (lib/storno-frist.js, 29.10.2026): kurz vorher nur telefonisch.
        // Dieselbe Rechnung wie res-cancel.js -- die Mail verspricht nichts,
        // was der Link dann verweigert.
        var grenze = FRIST.spaetestens(r.reservation_date, r.reservation_time, rest && rest.features, rest && rest.phone, rest);
        var telLink = (rest && rest.phone) ? 'tel:' + String(rest.phone).replace(/[^\d+]/g, '') : '';
        if (grenze !== null && Date.now() >= grenze) {
            cancelBlock = MAIL.kasten(
                '<strong>Doch etwas dazwischengekommen?</strong><br>' +
                'So kurz vorher geht die Absage nur telefonisch – dann weiß ' + esc(restName) + ' sofort Bescheid und kann den Tisch weitergeben.<br>' +
                MAIL.knopf('Anrufen: ' + esc(rest.phone), telLink, 'voll'));
        } else {
            cancelBlock = MAIL.kasten(
                '<strong>Doch etwas dazwischengekommen?</strong><br>' +
                'Sag uns bitte kurz Bescheid – dann kann ' + esc(restName) + ' den Tisch noch weitergeben.<br>' +
                MAIL.knopf('Reservierung absagen', cancelUrl, 'rot') +
                (grenze !== null
                    ? '<div style="margin-top:6px;font-size:12px;color:#57534e;">Online absagen geht bis <strong>' + esc(FRIST.fristText(grenze)) + '</strong>. Danach bitte anrufen: <a href="' + telLink + '" style="color:#0b3d33;">' + esc(rest.phone) + '</a></div>'
                    : (rest && rest.phone)
                        ? '<div style="margin-top:6px;font-size:12px;color:#57534e;">Oder telefonisch: <a href="tel:' + esc(rest.phone) + '" style="color:#0b3d33;">' + esc(rest.phone) + '</a></div>'
                        : ''));
        }
    }

    var html = MAIL.rahmen({
        titelText: head,
        vorschau: eventType === 'confirmed' ? 'Dein Tisch bei ' + restName + ' am ' + kurzTag + ' um ' + timeStr + ' Uhr ist bestätigt.'
                : eventType === 'cancelled' ? restName + ' kann die Reservierung leider nicht annehmen.'
                : 'Deine Anfrage bei ' + restName + ' ist da – du bekommst noch eine Bestätigung.',
        lokal: rest,
        status: eventType === 'confirmed' ? { text: '✓ Bestätigt', art: 'gruen' }
              : eventType === 'cancelled' ? { text: 'Nicht möglich', art: 'rot' }
              : { text: 'Wartet auf Bestätigung', art: 'gelb' },
        titel: head,
        inhalt: '<p style="margin:0 0 4px;">Moin' + (r.guest_name ? ' ' + esc(r.guest_name) : '') + ',</p>' +
            '<p style="margin:0;">' + intro + '</p>' +
            details + verweise +
            (eventType === 'cancelled' ? '<div style="margin-top:16px;">' + MAIL.knopf('Andere Uhrzeit wählen', MAIL.lokalUrl(rest), 'voll') + '</div>' : '') +
            // KEINE Bitte um eine Bewertung mehr (Ibo, 17.10.2026). Bei der
            // Bestaetigung war der Gast noch gar nicht da -- "Hat es
            // geschmeckt?" vor dem Essen. Dafuer gibt es review-mail.js am
            // Tag nach dem Besuch.
            cancelBlock,
        fuss: 'Diese E-Mail wurde automatisch von kiekmolin.de verschickt.' +
            (eventType === 'received' ? ' Die Reservierung ist erst nach Bestätigung durch das Restaurant verbindlich.' : '')
    });

    var subjPrefix = eventType === 'confirmed' ? 'Reservierung bestätigt'
        : (eventType === 'cancelled' ? 'Reservierung nicht möglich' : 'Reservierungsanfrage eingegangen');
    return { subject: subjPrefix + ' – ' + restName + ', ' + timeStr + ' Uhr', html: html };
}

async function sendViaResend(to, mail, rest, lokalName) {
    // MIT TEXTFASSUNG.
    //
    // Gefragt am 31.08.2026, warum manche Mails auf "Gesendet" stehen
    // bleiben statt "Geliefert": eine Ursache, die wir selbst gesetzt
    // haben, ist eine Mail aus reinem HTML. Spamfilter bei web.de und
    // GMX werten die schlechter -- sie wird eher gedrosselt.
    //
    // Kein Zaubermittel gegen Abpraller. Nur ein Grund weniger.
    // Absender mit Lokalnamen, Antworten ans Lokal, Rueckfall: lib/mail-rahmen.js
    var res = await MAIL.senden(RESEND_API_KEY, Object.assign(MAIL.versandKopf(rest, EMAIL_FROM, lokalName),
        { to: [to], subject: mail.subject, html: mail.html, text: nurText(mail.html) }), EMAIL_FROM);
    if (!res.ok) {
        var t = ''; try { t = await res.text(); } catch (e) {}
        var err = new Error('Resend ' + res.status + ': ' + t.slice(0, 200));
        err.resend = true;
        throw err;
    }
}

async function handleReservation(resvId, eventType) {
    var resv = null;
    if (eventType === 'received') {
        // Duplikatschutz wie bei Bestellungen: atomar beanspruchen
        var claimRes = await fetch(SUPABASE_URL + '/rest/v1/reservations?id=eq.' + encodeURIComponent(resvId) +
            '&confirmation_email_sent_at=is.null', {
            method: 'PATCH',
            headers: sbHeaders({ 'Prefer': 'return=representation' }),
            body: JSON.stringify({ confirmation_email_sent_at: new Date().toISOString() })
        });
        if (claimRes.ok) {
            var claimed = await claimRes.json();
            if (!claimed.length) return json(200, { ok: true, skipped: true, reason: 'schon versendet' });
            resv = claimed[0];
        }
    }
    if (!resv) {
        var rows = await fetch(SUPABASE_URL + '/rest/v1/reservations?id=eq.' + encodeURIComponent(resvId) + '&select=*', { headers: sbHeaders() });
        if (!rows.ok) return json(500, { error: 'Reservierung nicht lesbar (' + rows.status + ')' });
        var data = await rows.json();
        if (!data.length) return json(404, { error: 'Reservierung nicht gefunden' });
        resv = data[0];
    }

    var to = String(resv.guest_email || '').trim();
    if (!to || to.indexOf('@') < 1) return json(200, { ok: true, skipped: true, reason: 'keine Gast-E-Mail' });

    var rest = null;
    if (resv.restaurant_id) {
        try {
            var rres = await fetch(SUPABASE_URL + '/rest/v1/restaurants?id=eq.' + encodeURIComponent(resv.restaurant_id) + '&select=id,slug,name,street,city,phone,email,google_maps_url,logo_url,features,opening_hours,opening_time', { headers: sbHeaders() });
            if (rres.ok) { var rl = await rres.json(); rest = rl[0] || null; }
        } catch (e) {}
    }

    await sendViaResend(to, buildReservationEmail(resv, rest, eventType), rest);
    return json(200, { ok: true, sent: true });
}

// ERNEUT SENDEN (06.11.2026).
//
// Ibo, mit einem Resend-Fenster voller roter Zeile: "Recipient not found"
// bei lars.janasen@autohaus-wirdemann.de -- der Gast hatte sich vertippt.
// Danach sperrt Resend die Adresse, und es gab keinen Weg, die Mail an die
// richtige Adresse zu schicken. "ja mach das da kann ich machen."
//
// Der Wirt traegt im Bearbeiten-Fenster die richtige Adresse ein und
// drueckt "Bestaetigung erneut senden". Hierher kommt der Aufruf MIT
// seiner Anmeldung. Wir lesen die Reservierung mit SEINEM Schluessel --
// die Lese-Regel (09-alles-in-einem) zeigt sie nur dem eigenen Haus. Kommt
// nichts zurueck, darf er nicht. So kann kein Fremder einem Gast beliebig
// oft Mails schicken lassen.
//
// Welche Mail? Die, die zum Stand passt: offen -> Anfrage eingegangen,
// abgesagt -> nicht moeglich, sonst -> bestaetigt. Kein Duplikatschutz --
// "erneut" ist ja gerade der Sinn.
function erneutArt(status) {
    if (status === 'pending') return 'received';
    if (status === 'cancelled' || status === 'rejected') return 'cancelled';
    return 'confirmed';
}

async function handleErneut(resvId, auth) {
    var token = String(auth || '').replace(/^Bearer\s+/i, '').trim();
    if (!token || token === SUPABASE_ANON_KEY) return json(401, { ok: false, fehler: 'Nicht angemeldet.' });
    var pr = await fetch(SUPABASE_URL + '/rest/v1/reservations?id=eq.' + encodeURIComponent(resvId) + '&select=id,status', {
        headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + token }
    });
    if (pr.status === 401) return json(401, { ok: false, fehler: 'Anmeldung abgelaufen. Bitte neu anmelden.' });
    var pl = pr.ok ? await pr.json().catch(function () { return []; }) : [];
    if (!pl.length) return json(403, { ok: false, fehler: 'Diese Reservierung gehört nicht zu deinem Lokal.' });

    var rows = await fetch(SUPABASE_URL + '/rest/v1/reservations?id=eq.' + encodeURIComponent(resvId) + '&select=*', { headers: sbHeaders() });
    var data = rows.ok ? await rows.json() : [];
    if (!data.length) return json(404, { ok: false, fehler: 'Reservierung nicht gefunden.' });
    var resv = data[0];
    var to = String(resv.guest_email || '').trim();
    if (!to || to.indexOf('@') < 1) return json(200, { ok: false, fehler: 'Keine E-Mail-Adresse eingetragen.' });

    var rest = null;
    if (resv.restaurant_id) {
        try {
            var rres = await fetch(SUPABASE_URL + '/rest/v1/restaurants?id=eq.' + encodeURIComponent(resv.restaurant_id) + '&select=id,slug,name,street,city,phone,email,google_maps_url,logo_url,features,opening_hours,opening_time', { headers: sbHeaders() });
            if (rres.ok) { var rl = await rres.json(); rest = rl[0] || null; }
        } catch (e) {}
    }
    var art = erneutArt(resv.status);
    await sendViaResend(to, buildReservationEmail(resv, rest, art), rest);
    return json(200, { ok: true, sent: true, an: to, art: art });
}

exports.handler = async function (event) {
    if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };

    // ---- Selbst-Test per Browser-Link (GET) ------------------------------
    // Aufruf:  /.netlify/functions/order-email?test=1
    //   -> sagt, ob RESEND_API_KEY gesetzt ist.
    // Aufruf:  /.netlify/functions/order-email?test=1&to=deine@mail.de
    //   -> versucht eine Test-E-Mail zu senden und zeigt das genaue Ergebnis
    //      (inkl. Resend-Fehler, falls z.B. die Absender-Domain nicht verifiziert ist).
    if (event.httpMethod === 'GET') {
        var q = event.queryStringParameters || {};
        if (!q.test) {
            return json(200, { ok: true, hinweis: 'E-Mail-Funktion aktiv. Test: ?test=1 (Key-Check) bzw. ?test=1&to=deine@mail.de (Test-Versand).' });
        }
        if (!RESEND_API_KEY) {
            return json(200, {
                ok: false, key_gesetzt: false,
                hinweis: 'RESEND_API_KEY ist in Netlify NICHT gesetzt -> es werden derzeit KEINE E-Mails verschickt. In Netlify unter Site configuration > Environment variables eintragen und neu deployen.'
            });
        }
        var to = String(q.to || '').trim();
        if (!to || to.indexOf('@') < 1) {
            return json(200, {
                ok: true, key_gesetzt: true, absender: EMAIL_FROM,
                hinweis: 'Key ist gesetzt. Fuer einen echten Test-Versand ?to=deine@mail.de anhaengen.'
            });
        }
        // Nur der Betreiber (24.12.2026): vorher konnte jeder ueber diese
        // Adresse beliebig viele Mails mit unserem Absender verschicken --
        // danach landen auch echte Bestaetigungen im Spam.
        if (!(await require('./lib/verwalter').darfVerwalten(event))) {
            return json(403, { ok: false, key_gesetzt: true, hinweis: 'Test-Versand nur angemeldet als Betreiber.' });
        }
        try {
            await sendViaResend(to, {
                subject: 'Kiek mol in – Test-E-Mail ✅',
                html: MAIL.rahmen({
                    titelText: 'Test erfolgreich', vorschau: 'Der Versand von kiekmolin.de funktioniert.',
                    status: { text: '✓ Versand klappt', art: 'gruen' }, titel: 'Test erfolgreich',
                    inhalt: '<p style="margin:0;">Wenn du diese E-Mail siehst, funktioniert der Versand von kiekmolin.de. ' +
                        'Bestell- und Reservierungsbestaetigungen kommen jetzt an.</p>'
                })
            });
            return json(200, { ok: true, key_gesetzt: true, gesendet: true, an: to, absender: EMAIL_FROM });
        } catch (e) {
            return json(200, {
                ok: false, key_gesetzt: true, gesendet: false, absender: EMAIL_FROM, fehler: e.message,
                hinweis: 'Resend hat den Versand abgelehnt. Haeufigste Ursache: die Absender-Domain (' + EMAIL_FROM + ') ist bei Resend nicht verifiziert.'
            });
        }
    }
    // ----------------------------------------------------------------------

    if (event.httpMethod !== 'POST') return json(405, { error: 'Nur POST' });

    // Ohne Key: bewusst still (kein Fehler im Frontend-Log nötig)
    if (!RESEND_API_KEY) return json(200, { ok: true, skipped: true, reason: 'RESEND_API_KEY nicht gesetzt' });

    var body = {};
    try { body = JSON.parse(event.body || '{}'); } catch (e) {}

    // Reservierungs-Zweig: {reservation_id, event: received|confirmed|cancelled}
    var resvId = body.reservation_id || body.reservationId || '';
    if (resvId) {
        if (!/^[0-9a-f-]{10,}$/i.test(String(resvId))) return json(400, { error: 'reservation_id ungueltig' });
        var evType = String(body.event || 'received').toLowerCase();
        if (evType === 'erneut') {
            var hd = event.headers || {};
            try {
                return await handleErneut(resvId, hd.authorization || hd.Authorization || '');
            } catch (e) {
                return json(e.resend ? 502 : 500, { ok: false, fehler: e.resend ? 'Resend hat abgelehnt: ' + e.message : 'Fehler: ' + e.message });
            }
        }
        if (['received', 'confirmed', 'cancelled'].indexOf(evType) < 0) evType = 'received';
        try {
            return await handleReservation(resvId, evType);
        } catch (e) {
            return json(e.resend ? 502 : 500, { error: e.message });
        }
    }

    var orderId = body.order_id || body.orderId || '';
    if (!orderId || !/^[0-9a-f-]{10,}$/i.test(String(orderId))) return json(400, { error: 'order_id fehlt/ungueltig' });

    // Zweig "Zeit geaendert": eigene Mail, ohne Duplikatschutz.
    // Aendert der Wirt zweimal, muss der Gast zweimal Bescheid bekommen.
    if (String(body.event || '').toLowerCase() === 'zeit_geaendert') {
        try {
            var zRead = await fetch(SUPABASE_URL + '/rest/v1/orders?id=eq.' + encodeURIComponent(orderId) + '&select=*', { headers: sbHeaders() });
            if (!zRead.ok) return json(500, { error: 'Bestellung nicht lesbar (' + zRead.status + ')' });
            var zData = await zRead.json();
            if (!zData.length) return json(404, { error: 'Bestellung nicht gefunden' });
            var zOrder = zData[0];

            var zTo = String(zOrder.customer_email || '').trim();
            if (!zTo || zTo.indexOf('@') < 1) return json(200, { ok: true, skipped: true, reason: 'keine Kunden-E-Mail' });

            var zRest = null;
            if (zOrder.restaurant_id) {
                try {
                    var zres = await fetch(SUPABASE_URL + '/rest/v1/restaurants?id=eq.'
                        + encodeURIComponent(zOrder.restaurant_id) + '&select=id,slug,name,city,phone,email,logo_url', { headers: sbHeaders() });
                    if (zres.ok) { var zl = await zres.json(); zRest = zl[0] || null; }
                } catch (e) {}
            }

            await sendViaResend(zTo, buildZeitEmail(zOrder, zRest), zRest, zOrder.restaurant_name);
            return json(200, { ok: true, sent: true, event: 'zeit_geaendert' });
        } catch (e) {
            return json(e.resend ? 502 : 500, { error: e.message });
        }
    }

    // Zweig "angenommen": eigene Mail mit der Wartezeit.
    //
    // Bewusst getrennt vom Eingangs-Zweig darunter, und mit EIGENEM
    // Duplikatschutz -- sonst wuerde die Annahme-Mail den Stempel der
    // Eingangs-Mail sehen und sich fuer schon versendet halten.
    if (String(body.event || '').toLowerCase() === 'accepted') {
        try {
            // Genauso beanspruchen wie unten. Fehlt die Spalte, antwortet
            // PostgREST mit 400 -- dann lesen wir normal und senden trotzdem.
            // Lieber eine Mail doppelt als gar keine.
            var aClaim = await fetch(SUPABASE_URL + '/rest/v1/orders?id=eq.' + encodeURIComponent(orderId) +
                '&accepted_email_sent_at=is.null', {
                method: 'PATCH',
                headers: sbHeaders({ 'Prefer': 'return=representation' }),
                body: JSON.stringify({ accepted_email_sent_at: new Date().toISOString() })
            });
            var aOrder = null;
            if (aClaim.ok) {
                var aRows = await aClaim.json();
                if (!aRows.length) return json(200, { ok: true, skipped: true, reason: 'schon versendet' });
                aOrder = aRows[0];
            } else {
                var aRead = await fetch(SUPABASE_URL + '/rest/v1/orders?id=eq.' + encodeURIComponent(orderId) + '&select=*', { headers: sbHeaders() });
                if (!aRead.ok) return json(500, { error: 'Bestellung nicht lesbar (' + aRead.status + ')' });
                var aData = await aRead.json();
                if (!aData.length) return json(404, { error: 'Bestellung nicht gefunden' });
                aOrder = aData[0];
            }

            var aTo = String(aOrder.customer_email || '').trim();
            if (!aTo || aTo.indexOf('@') < 1) return json(200, { ok: true, skipped: true, reason: 'keine Kunden-E-Mail' });

            var aRest = null;
            if (aOrder.restaurant_id) {
                try {
                    var arres = await fetch(SUPABASE_URL + '/rest/v1/restaurants?id=eq.'
                        + encodeURIComponent(aOrder.restaurant_id) + '&select=id,slug,name,street,city,phone,email,features,logo_url',
                        { headers: sbHeaders() });
                    if (arres.ok) { var arl = await arres.json(); aRest = arl[0] || null; }
                } catch (e) {}
            }

            await sendViaResend(aTo, buildAcceptedEmail(aOrder, aRest), aRest, aOrder.restaurant_name);
            return json(200, { ok: true, sent: true, event: 'accepted' });
        } catch (e) {
            return json(e.resend ? 502 : 500, { error: e.message });
        }
    }

    try {
        // Duplikatschutz: Bestellung atomar beanspruchen. 0 Zeilen zurück =
        // schon versendet. 400 = Spalte fehlt -> trotzdem senden (Frontend
        // ruft nur einmal pro Bestellung an).
        var claimRes = await fetch(SUPABASE_URL + '/rest/v1/orders?id=eq.' + encodeURIComponent(orderId) +
            '&confirmation_email_sent_at=is.null', {
            method: 'PATCH',
            headers: sbHeaders({ 'Prefer': 'return=representation' }),
            body: JSON.stringify({ confirmation_email_sent_at: new Date().toISOString() })
        });
        var order = null;
        if (claimRes.ok) {
            var claimed = await claimRes.json();
            if (!claimed.length) return json(200, { ok: true, skipped: true, reason: 'schon versendet' });
            order = claimed[0];
        } else {
            // Spalte fehlt (oder anderes Problem) -> Bestellung normal lesen
            var rows = await fetch(SUPABASE_URL + '/rest/v1/orders?id=eq.' + encodeURIComponent(orderId) + '&select=*', { headers: sbHeaders() });
            if (!rows.ok) return json(500, { error: 'Bestellung nicht lesbar (' + rows.status + ')' });
            var data = await rows.json();
            if (!data.length) return json(404, { error: 'Bestellung nicht gefunden' });
            order = data[0];
        }

        var to = String(order.customer_email || '').trim();
        if (!to || to.indexOf('@') < 1) return json(200, { ok: true, skipped: true, reason: 'keine Kunden-E-Mail' });

        // Das Restaurant dazuholen -- ohne seinen Google-Link bleibt der
        // Bewertungs-Block leer. Schlägt es fehl, geht die Bestätigung
        // trotzdem raus: eine Bestellbestätigung darf nie an einer
        // Nebensache scheitern.
        var restOrder = null;
        if (order.restaurant_id) {
            try {
                var orres = await fetch(SUPABASE_URL + '/rest/v1/restaurants?id=eq.'
                    + encodeURIComponent(order.restaurant_id) + '&select=id,slug,name,city,email,google_maps_url,features,logo_url',
                    { headers: sbHeaders() });
                if (orres.ok) { var orl = await orres.json(); restOrder = orl[0] || null; }
            } catch (e) {}
        }

        // SCHON BESTAETIGT? DANN NICHT "wird gleich bestaetigt" SCHREIBEN.
        //
        // Wenn der Wirt "sofort bestaetigen" eingeschaltet hat, steht die
        // Bestellung bereits auf accepted, bevor diese Mail gebaut wird.
        // Die Eingangsmail wuerde dem Gast dann sagen, er solle warten --
        // und die Wartezeit stuende nirgends. Also geht hier direkt die
        // Bestaetigung raus, mit der Zahl.
        var sofort = String(order.status || '').toLowerCase() === 'accepted';
        if (sofort) {
            // Den Stempel der Annahme-Mail gleich mit beanspruchen, sonst
            // schickt ein spaeteres event:'accepted' dieselbe Mail noch
            // einmal. Klappt das nicht, wird trotzdem gesendet -- lieber
            // eine Mail doppelt als gar keine.
            try {
                await fetch(SUPABASE_URL + '/rest/v1/orders?id=eq.' + encodeURIComponent(orderId) +
                    '&accepted_email_sent_at=is.null', {
                    method: 'PATCH',
                    headers: sbHeaders({ 'Prefer': 'return=minimal' }),
                    body: JSON.stringify({ accepted_email_sent_at: new Date().toISOString() })
                });
            } catch (e) {}
            await sendViaResend(to, buildAcceptedEmail(order, restOrder), restOrder, order.restaurant_name);
            return json(200, { ok: true, sent: true, event: 'accepted', sofort: true });
        }

        await sendViaResend(to, buildEmail(order, restOrder), restOrder, order.restaurant_name);
        return json(200, { ok: true, sent: true });
    } catch (e) {
        return json(e.resend ? 502 : 500, { error: e.message });
    }
};

// Fuer werkzeug/mails-ansehen.js: die Mails ohne Datenbank bauen.
exports._baue = { buildEmail: buildEmail, buildAcceptedEmail: buildAcceptedEmail, buildZeitEmail: buildZeitEmail, buildReservationEmail: buildReservationEmail };
