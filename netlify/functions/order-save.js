// Serverseitiges Speichern einer Bestellung -- der NORMALE Weg. Der direkte
// Insert aus dem Browser (öffentlicher anon-Key) ist nur noch der Notweg,
// falls diese Function nicht erreichbar ist.
//
// Umgedreht wurde das wegen der Preise: hier wird gegengerechnet (siehe
// lib/preis-pruefung.js), und eine Prüfung, an der man vorbeigehen kann, ist
// keine. Vorher liefen die Bestellungen direkt in die Datenbank und diese
// Function war der Fallback bei RLS.
//
// MUSS im Git-Repo liegen (sonst beim Deploy weg).
//
// Nutzt den SUPABASE_SERVICE_KEY (umgeht RLS). Ist der nicht gesetzt, fällt es
// auf den anon-Key zurück -- dann hilft es bei RLS allerdings nicht und meldet
// den Fehler klar zurück.
//
// Aufruf: POST /.netlify/functions/order-save   Body: { "order": { ...felder... } }
// Antwort: { ok:true, id } | { ok:false, status, error }

'use strict';

var SUPABASE_URL = process.env.SUPABASE_URL || 'https://mvrgmbdokdzmumdyezha.supabase.co';
var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12cmdtYmRva2R6bXVtZHllemhhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU1NjEyOTgsImV4cCI6MjA4MTEzNzI5OH0.7Ciwa2UKUHwtorvq3p6sN69XmVvPg0Kvg5lgrovxpDw';
var SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
var KEY = SERVICE_KEY || SUPABASE_ANON_KEY;

var CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json; charset=utf-8'
};

function json(code, obj) { return { statusCode: code, headers: CORS, body: JSON.stringify(obj) }; }

// Nur bekannte/sichere Felder übernehmen -- keine willkürlichen Spalten
// aus dem Browser durchreichen.
var ALLOWED = [
    'order_number', 'restaurant_id', 'restaurant_name', 'status', 'order_type',
    'customer_name', 'customer_phone', 'customer_email',
    'delivery_address', 'delivery_notes', 'customer_notes',
    'items', 'subtotal', 'delivery_fee', 'tip', 'discount', 'total',
    'payment_method', 'table_number', 'coupon_code', 'requested_time', 'created_at', 'scheduled_at',
    // Sofort-Bestaetigung. Fehlt eine dieser Spalten, wirft der
    // selbst-heilende Insert sie raus -- die Bestellung geht trotzdem
    // durch, nur ohne Zusage.
    'accepted_at', 'estimated_minutes', 'estimated_time',
    // Einwilligung in die EINE Bewertungsanfrage per Mail. Ohne true
    // verschickt review-mail nichts (BGH VI ZR 225/17). Fehlt die Spalte
    // noch, wirft der selbst-heilende Insert sie raus -- eine Bestellung
    // darf nicht an einer Bewertungsspalte scheitern.
    'review_consent',
    // Stempelkarte einloesen (datenbank/46). Fehlt die Spalte, wirft der
    // selbst-heilende Insert sie raus -- die Bestellung geht trotzdem durch.
    'stempel_einloesen'
];

// Selbst-heilender Insert: fehlt eine Spalte in der Tabelle, entfernen und erneut.
async function resilientInsert(payload) {
    var body = {};
    ALLOWED.forEach(function (k) { if (payload[k] !== undefined) body[k] = payload[k]; });
    var lastStatus = 0, lastText = '';
    for (var i = 0; i < 15; i++) {
        var res = await fetch(SUPABASE_URL + '/rest/v1/orders', {
            method: 'POST',
            headers: {
                'apikey': KEY, 'Authorization': 'Bearer ' + KEY,
                'Content-Type': 'application/json', 'Prefer': 'return=representation'
            },
            body: JSON.stringify(body)
        });
        if (res.ok) { var data = null; try { data = await res.json(); } catch (e) {} return { ok: true, data: data }; }
        lastStatus = res.status;
        try { lastText = await res.text(); } catch (e) { lastText = ''; }
        var m = lastText.match(/Could not find the '([^']+)'/)
             || lastText.match(/'([^']+)' column/)
             || lastText.match(/column "?([a-zA-Z_]+)"? .*does not exist/i);
        if (res.status === 400 && m && m[1] && Object.prototype.hasOwnProperty.call(body, m[1])) {
            delete body[m[1]];
            continue;
        }
        break;
    }
    return { ok: false, status: lastStatus, text: lastText };
}

// ---------------------------------------------------------------------------
// Preisprüfung: die Kartendaten holen und gegenrechnen.
// ---------------------------------------------------------------------------
var preisPruefung = require('./lib/preis-pruefung');
var WARTEZEIT = require('./lib/wartezeit');
var ZAHLSPERRE = require('./lib/zahlsperre');
var PORTIONEN = require('./lib/portionen');
var GUTSCHEIN = require('./lib/gutschein');

function kopf() {
    return { 'apikey': KEY, 'Authorization': 'Bearer ' + KEY };
}

async function hol(pfad) {
    var res = await fetch(SUPABASE_URL + '/rest/v1/' + pfad, { headers: kopf() });
    if (!res.ok) throw new Error(pfad.split('?')[0] + ': HTTP ' + res.status);
    return await res.json();
}

// Gibt { ok, gruende, ... } zurück, oder { ok:true, unpruefbar:'grund' },
// wenn die Kartendaten nicht zu holen waren.
//
// Fällt die Datenbankabfrage aus, geht die Bestellung DURCH. Das ist Absicht:
// eine Störung beim Nachschlagen darf keine echten Bestellungen verhindern --
// dann stünde der Wirt am Freitagabend ohne Bestellungen da, weil eine
// Nebenabfrage klemmt. Der Fall wird in der Antwort vermerkt, damit er in den
// Netlify-Logs sichtbar ist und nicht still bleibt.
// Das Restaurant holen, ohne an einer fehlenden Spalte zu zerbrechen.
// Welche Spalten es gibt, entscheidet die Datenbank -- nicht meine
// Annahme darueber.
async function hausDaten(rid) {
    var basis = 'restaurants?id=eq.' + rid + '&select=';
    try {
        return await hol(basis + 'id,delivery_fee,free_delivery_from,min_order_value&limit=1');
    } catch (e) {
        if (!/ 400 /.test(' ' + e.message + ' ')) throw e;
        console.warn('[order-save] Zusatzspalten fehlen, nehme die sicheren:', e.message);
        try {
            return await hol(basis + 'id,delivery_fee&limit=1');
        } catch (e2) {
            console.warn('[order-save] Restaurant nicht ladbar:', e2.message);
            return [];
        }
    }
}

// SOFORT BESTAETIGEN: DIE ENTSCHEIDUNG GEHOERT AUF DEN SERVER.
//
// Vorher lief die automatische Annahme in index.html und nur nach einem
// Kassen-Push -- also nur, solange das Dashboard des Wirts offen war.
// Hier laeuft sie bei JEDER Bestellung, auch nachts um elf mit
// geschlossenem Laptop.
//
// Faellt die Abfrage aus, wird NICHT bestaetigt. Die Bestellung geht
// trotzdem durch und wartet auf den Wirt -- lieber ein Klick zu viel als
// eine Zusage, die auf einer geratenen Zahl steht.
async function hausFeatures(rid) {
    try {
        var rows = await hol('restaurants?id=eq.' + encodeURIComponent(rid) + '&select=features&limit=1');
        return (rows[0] && rows[0].features) || [];
    } catch (e) {
        console.warn('[order-save] features nicht ladbar, keine Sofort-Bestaetigung:', e.message);
        return null;
    }
}

async function preisCheck(order) {
    var daten = {};
    try {
        var rid = encodeURIComponent(order.restaurant_id);
        var ergebnisse = await Promise.all([
            // NUR SPALTEN, DIE ES SICHER GIBT -- DER REST OPTIONAL.
            //
            // Am 27.08.2026 im Protokoll gefunden:
            //     restaurants?select=id,delivery_fee,free_delivery_from,
            //                        min_order_value  ->  400
            //
            // min_order_value gibt es in der Tabelle nicht. Ich hatte die
            // Spalte am Vortag in den select genommen, ohne nachzusehen,
            // ob sie ueberhaupt existiert.
            //
            // Die Folge war schlimmer als der fehlende Mindestbestellwert:
            // Promise.all bricht bei einem 400 ab, preisCheck() landet im
            // catch und meldet "unpruefbar" -- und damit ging JEDE
            // Bestellung wieder ungeprueft durch. Genau der stille Ausfall,
            // den ich zwei Tage vorher repariert hatte, von mir selbst
            // wieder eingebaut.
            //
            // Deshalb jetzt zweistufig: erst mit den Zusatzspalten
            // versuchen, bei 400 auf die sicheren zurueckfallen. Fehlt die
            // Spalte, fehlt nur der Mindestbestellwert -- der Preis-Schutz
            // laeuft weiter.
            hausDaten(rid),
            // KEIN 'price' HIER. Die Spalte heisst base_price -- 'price'
            // gibt es auf menu_items nicht. PostgREST antwortete deshalb
            // mit 400 (42703, "column menu_items.price does not exist"),
            // die ganze Abfrage fiel aus, preisCheck() ging in den
            // catch-Zweig und meldete "unpruefbar".
            //
            // Das ist absichtlich so gebaut: eine Stoerung beim
            // Nachschlagen soll keine echte Bestellung verhindern. Genau
            // deshalb ist es aber nie aufgefallen -- der Preis-Check war
            // bei JEDER Bestellung aus, und niemand hat etwas gemerkt.
            // Am 25.08.2026 standen die 42703-Zeilen im Protokoll.
            //
            // preis-pruefung.js liest mi.price weiterhin, aber nur mit
            // "!= null" davor -- ohne die Spalte rechnet es mit
            // base_price und sizes weiter.
            hol('menu_items?restaurant_id=eq.' + rid + '&select=id,name,base_price,sizes'),
            // Aktionspreise sind von Hand angelegte Paare, davon gibt es
            // wenige. Ohne Filter geholt, weil die Spalte restaurant_id dort
            // nicht existiert und eine id-Liste die URL sprengen würde.
            hol('menu_cross_sells?select=target_item_id,cross_sell_price&limit=2000').catch(function () { return []; })
        ]);
        daten.restaurant = (ergebnisse[0] || [])[0] || null;
        daten.menuItems = ergebnisse[1] || [];
        daten.crossSells = ergebnisse[2] || [];

        if (order.coupon_code) {
            var g = await GUTSCHEIN.pruefen(hol, order);
            if (g.klemmt) return { ok: true, unpruefbar: g.klemmt };
            if (g.satz) return { ok: false, gutschein: g.satz, gruende: [g.satz] };
            daten.coupon = g.coupon;
        }
    } catch (e) {
        return { ok: true, unpruefbar: e.message };
    }
    if (!daten.menuItems.length) return { ok: true, unpruefbar: 'keine Karte gefunden' };
    return preisPruefung.pruefe(order, daten);
}

// STEMPELKARTE EINLOESEN (datenbank/46): nur mit Guthaben. Sonst saehe der
// Wirt bei der Bestellung "Gast loest ein", obwohl nichts da ist. Den echten
// Abzug macht die Datenbank beim Annehmen (atomar) -- das hier ist nur die
// Vorpruefung. Kann sie nicht pruefen (Funktion fehlt, Netz), bleibt der
// Wunsch stehen: dann entscheidet die Datenbank beim Annehmen.
async function stempelGuthabenDa(order) {
    try {
        var res = await fetch(SUPABASE_URL + '/rest/v1/rpc/kmi_stempel_stand', {
            method: 'POST',
            headers: { 'apikey': KEY, 'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ p_restaurant: order.restaurant_id, p_telefon: String(order.customer_phone || '') })
        });
        if (!res.ok) { console.warn('[order-save] Stempel-Vorpruefung nicht moeglich', res.status); return true; }
        var s = await res.json();
        return !!(s && s.aktiv && s.guthaben > 0);
    } catch (e) { console.warn('[order-save] Stempel-Vorpruefung', e && e.message); return true; }
}

// WhatsApp-Angebot eingeloest? (datenbank/42) Kam die Bestellung mit einem
// persoenlichen Kampagnen-Code, beim Gast eintragen: wann, welche Bestellung,
// wie viel Umsatz -- daraus rechnet der Monatsbericht. Nur mit dem
// Dienstschluessel, und eine Bestellung haengt NIE davon ab: fehlt die
// Tabelle (SQL 42 nicht eingespielt), steht es im Protokoll, mehr nicht.
async function kampagneEingeloest(order, id) {
    var code = String(order.coupon_code || '').trim().toUpperCase();
    if (!code || !SERVICE_KEY) return;
    try {
        var res = await fetch(SUPABASE_URL + '/rest/v1/wa_kampagnen_empfaenger?code=eq.' + encodeURIComponent(code)
            + '&restaurant_id=eq.' + encodeURIComponent(order.restaurant_id) + '&eingeloest_at=is.null', {
            method: 'PATCH',
            headers: { 'apikey': SERVICE_KEY, 'Authorization': 'Bearer ' + SERVICE_KEY, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
            body: JSON.stringify({ eingeloest_at: new Date().toISOString(), bestell_id: id ? String(id) : null, umsatz: parseFloat(order.total) || 0 })
        });
        if (!res.ok && res.status !== 404) console.warn('[order-save] Kampagnen-Einloesung nicht eingetragen', res.status, code);
    } catch (e) { console.warn('[order-save] Kampagnen-Einloesung', e && e.message); }
}

exports.handler = async function (event) {
    if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
    if (event.httpMethod !== 'POST') return json(405, { ok: false, error: 'Nur POST' });

    var body;
    try { body = JSON.parse(event.body || '{}'); } catch (e) { return json(400, { ok: false, error: 'Ungueltiges JSON' }); }
    var order = body.order || body;
    if (!order || typeof order !== 'object' || !order.order_number) {
        return json(400, { ok: false, error: 'order/order_number fehlt' });
    }
    if (!order.restaurant_id) {
        return json(400, { ok: false, error: 'restaurant_id fehlt' });
    }

    // ZAHLSPERRE -- vor allem anderen.
    //
    // Vor der Preis-Pruefung, weil die drei Abfragen auf die Karte schickt,
    // die bei einem gesperrten Betrieb niemand braucht. Und vor dem Insert,
    // weil danach eine Bestellung in der Kueche steht.
    //
    // Die App zeigt die Sperre schon vorher an. Hier landet nur, wer sie
    // nicht gesehen hat: eine alte Fassung im Zwischenspeicher, der
    // Notweg, oder ein Aufruf der Adresse von aussen.
    var _sperre = await ZAHLSPERRE.pruefe(order.restaurant_id, 'bestellen', KEY);
    if (!_sperre.erlaubt) {
        console.warn('[order-save] Zahlsperre ' + _sperre.stufe + ' -- Bestellung '
            + order.order_number + ' abgewiesen.');
        return ZAHLSPERRE.abweisung(_sperre, CORS);
    }

    try {
        var pruefung = await preisCheck(order);
        if (!pruefung.ok) {
            // 422 und NICHT 200: der Browser darf danach nicht auf den
            // direkten Insert ausweichen, sonst wäre die Prüfung umsonst.
            console.warn('[order-save] Preis abgelehnt', order.order_number, pruefung.gruende.join(' | '));
            return {
                statusCode: 422,
                headers: CORS,
                body: JSON.stringify({
                    ok: false,
                    preis_abgelehnt: true,
                    gutschein_abgelehnt: pruefung.gutschein || undefined,
                    error: pruefung.gutschein || 'Der Preis dieser Bestellung stimmt nicht mit der Karte überein.',
                    gruende: pruefung.gruende,
                    mindestens: pruefung.mindestens,
                    gemeldet: pruefung.gemeldet
                })
            };
        }
        if (pruefung.unpruefbar) {
            console.warn('[order-save] Preis ungeprueft durchgelassen', order.order_number, pruefung.unpruefbar);
        } else if (pruefung.ungeprueft && pruefung.ungeprueft.length) {
            console.warn('[order-save] nicht in der Karte gefunden', order.order_number, pruefung.ungeprueft.join(', '));
        }

        // Sofort bestaetigen, wenn der Wirt das eingeschaltet hat. Muss VOR
        // dem Insert passieren: eine Bestellung, die erst als 'received'
        // landet und danach umgeschrieben wird, klingelt beim Wirt und
        // steht eine Sekunde lang falsch in der Kueche.
        var feats = await hausFeatures(order.restaurant_id);
        var zusage = (feats === null) ? null
            : WARTEZEIT.zusage(feats, order.order_type, !!(order.requested_time || order.scheduled_at));
        if (zusage) Object.keys(zusage).forEach(function (k) { order[k] = zusage[k]; });

        if (order.stempel_einloesen) order.stempel_einloesen = await stempelGuthabenDa(order);
        else delete order.stempel_einloesen;

        // PORTIONEN (09.11.2026): erst abziehen, dann speichern. Reicht es
        // nicht, 409 -- und KEIN Notweg im Browser, sonst waere die letzte
        // Portion zweimal verkauft. Laesst sich die Bestellung danach nicht
        // speichern, wird zurueckgebucht.
        var _posten = PORTIONEN.posten(order);
        var _port = await PORTIONEN.buchen(SUPABASE_URL, KEY, order.restaurant_id, _posten, 'pruefen');
        if (!_port.ok) {
            console.warn('[order-save] Portionen reichen nicht', order.order_number, _port.gericht, _port.rest);
            return json(409, { ok: false, portionen: true, error: PORTIONEN.satz(_port), gericht: _port.gericht, rest: _port.rest });
        }
        if (_port.fehlt) console.warn('[order-save] Portionen nicht gezaehlt: kmi_portionen_buchen fehlt (SQL 52)');

        var r = await resilientInsert(order);
        if (!r.ok && _port.gebucht) await PORTIONEN.buchen(SUPABASE_URL, KEY, order.restaurant_id, _posten, 'zurueck');
        if (r.ok) {
            var id = (r.data && r.data[0] && r.data[0].id) || null;
            await kampagneEingeloest(order, id);
            var gezaehlt = await GUTSCHEIN.zaehlen(SUPABASE_URL, KEY, order.coupon_code);
            return json(200, {
                ok: true, id: id, track_token: (r.data && r.data[0] && r.data[0].track_token) || null, via: SERVICE_KEY ? 'service' : 'anon',
                // Damit der Browser dem Gast nicht "wird gleich bestaetigt"
                // zeigt, waehrend sie schon bestaetigt ist.
                sofort_bestaetigt: !!zusage,
                gutschein_gezaehlt: gezaehlt,
                // false = Gast wollte einloesen, hat aber kein Guthaben
                stempel_einloesen: order.stempel_einloesen === undefined ? undefined : !!order.stempel_einloesen,
                minuten: (zusage && zusage.estimated_minutes) || null
            });
        }
        return json(200, {
            ok: false,
            status: r.status,
            error: String(r.text || '').slice(0, 400),
            service_key_gesetzt: !!SERVICE_KEY
        });
    } catch (e) {
        return json(500, { ok: false, error: e.message });
    }
};
