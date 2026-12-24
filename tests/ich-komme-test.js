// "ICH KOMME" (24.12.2026): Mail am Vortag, Zusage-Seite, Anzeige beim Wirt.
// Der Test FUEHRT alles aus -- Datenbank und Mailversand sind nachgestellt.
'use strict';
process.env.SUPABASE_SERVICE_KEY = 'dienst'; process.env.RESEND_API_KEY = 'x';
var path = require('path'), fs = require('fs');
var R = path.join(__dirname, '..'), FN = path.join(R, 'netlify', 'functions');
var n = 0, ok = 0;
function t(l, c, x) { n++; if (c === true) ok++; console.log((c === true ? 'OK  ' : 'FAIL') + ' | ' + l + (c === true ? '' : '  -> ' + x)); }
console.warn = console.error = function () {}; var log = console.log;

var EchtDate = Date;
function uhr(iso) {
    var fest = new EchtDate(iso).getTime();
    global.Date = class extends EchtDate { constructor() { if (arguments.length) super(...arguments); else super(fest); } static now() { return fest; } };
}
var DB, mails, patches, spalte, resendOk, patchAntwort;
function a(st, b) { return { ok: st < 300, status: st, json: async function () { return b; }, text: async function () { return JSON.stringify(b); } }; }
global.fetch = async function (url, opt) {
    url = String(url); opt = opt || {};
    if (/resend\.com/.test(url)) { mails.push(JSON.parse(opt.body)); return a(resendOk ? 200 : 422, {}); }
    if (opt.method === 'PATCH') {
        var b = JSON.parse(opt.body); patches.push({ url: url, b: b });
        if ('guest_confirmed_at' in b && !spalte) return a(400, { message: 'column guest_confirmed_at does not exist' });
        return a(200, patchAntwort || [{ id: 'x' }]);
    }
    if (/select=guest_confirmed_at/.test(url)) return spalte ? a(200, []) : a(400, { message: 'column does not exist' });
    if (/\/restaurants\?/.test(url)) return a(200, [{ id: 'L1', name: 'Lütt <b>Lokal', phone: '04931 12', features: [] }]);
    var tag = (url.match(/reservation_date=eq\.([\d-]+)/) || [])[1];
    if (tag) return a(200, DB.filter(function (r) { return r.reservation_date === tag; }));
    return a(200, DB);
};
var ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
function gast(tag, zeit, mehr) { return Object.assign({ id: ID, restaurant_id: 'L1', guest_name: 'Janssen', guest_email: 'g@x.de', party_size: 4, reservation_date: tag, reservation_time: zeit, status: 'confirmed' }, mehr || {}); }
function neu(db, sp) { DB = db; mails = []; patches = []; spalte = sp !== false; resendOk = true; patchAntwort = null; }
var REM = require(path.join(FN, 'reservation-reminder.js')), ZU = require(path.join(FN, 'res-zusage.js'));
async function ruf(m, id) { return (await ZU.handler({ httpMethod: m, queryStringParameters: { id: id || ID } })).body; }

(async function () {
    // ---- 1. Wann geht die Mail raus? (Winterzeit: Berlin = UTC + 1) ----
    uhr('2027-01-08T16:25:00Z'); // Fr 17:25
    neu([gast('2027-01-08', '19:00:00', { id: 'heute' }), gast('2027-01-09', '12:00:00')]);
    await REM.handler();
    t('Fr 17:25: nur der Tisch von MORGEN bekommt eine Mail (auch mittags um 12)', mails.length === 1 && /12:00 Uhr/.test(mails[0].subject) && /^Morgen/.test(mails[0].subject), JSON.stringify(mails.map(function (m) { return m.subject; })));
    t('… mit "Ich komme" und Absagen', /res-zusage\?id=0f8f/.test(mails[0].html) && /res-cancel\?id=0f8f/.test(mails[0].html) && /trotzdem reserviert/.test(mails[0].html), '');
    t('… sagt nirgends "heute"', !/heute/i.test(mails[0].html), (mails[0].html.match(/.{20}heute.{20}/i) || [''])[0]);
    uhr('2027-01-09T08:25:00Z'); neu([gast('2027-01-09', '19:00:00')]); await REM.handler();
    t('Sa 9:25: noch nicht Erinnerte bekommen sie fuer HEUTE', mails.length === 1 && /heute um 19:00/.test(mails[0].subject) && /res-zusage/.test(mails[0].html), '');
    for (var h of ['2027-01-09T12:25:00Z', '2027-01-09T18:25:00Z']) { uhr(h); neu([gast('2027-01-09', '21:00:00'), gast('2027-01-10', '21:00:00')]); await REM.handler(); t('ausserhalb der Fenster nichts (' + h.slice(11, 16) + ' UTC)', mails.length === 0, mails.length); }
    uhr('2027-07-31T15:25:00Z'); neu([gast('2027-08-01', '18:00:00')]); await REM.handler();
    t('Sommerzeit und Monatswechsel: 31.7. 17:25 -> 1.8.', mails.length === 1, mails.length);

    // ---- 2. Ohne SQL 53 ----
    uhr('2027-01-08T16:25:00Z'); neu([gast('2027-01-09', '19:00:00')], false); await REM.handler();
    t('Spalte fehlt: Mail geht trotzdem raus, aber OHNE Knopf, der nicht speichern kann', mails.length === 1 && !/res-zusage/.test(mails[0].html) && /res-cancel/.test(mails[0].html), mails.length);
    neu([gast('2027-01-09', '19:00:00')]); resendOk = false; await REM.handler();
    t('Versand misslungen: Anspruch wird zurueckgegeben (sonst "Noch keine Antwort", obwohl nie gefragt)', patches.length === 2 && patches[1].b.reminder_email_sent_at === null, JSON.stringify(patches));

    // ---- 3. Die Zusage-Seite ----
    neu([gast('2027-01-09', '19:00:00')]);
    var b = await ruf('GET');
    t('Link nur geoeffnet (Virenscanner): NICHTS gespeichert, Knopf da', patches.length === 0 && /method="post"/.test(b) && /<button type="submit"/.test(b), JSON.stringify(patches));
    b = await ruf('POST');
    t('getippt: gespeichert, nur bei status=confirmed, nur diese Spalte', patches.length === 1 && /status=eq\.confirmed/.test(patches[0].url) && Object.keys(patches[0].b).join() === 'guest_confirmed_at', JSON.stringify(patches));
    t('… "bis morgen", mit Absage-Link, Name entschaerft', /bis morgen!/.test(b) && /res-cancel/.test(b) && !/<b>Lokal/.test(b), b.slice(400, 900));
    uhr('2027-01-09T09:00:00Z'); t('am Tag selbst: "bis nachher"', /bis nachher!/.test(await ruf('POST')), '');
    neu([gast('2027-01-09', '19:00:00', { status: 'cancelled' })]); b = await ruf('POST');
    t('abgesagt: keine Zusage moeglich, Anruf-Knopf', patches.length === 0 && /abgesagt/.test(b) && /tel:0493112/.test(b), '');
    neu([gast('2027-01-09', '19:00:00', { status: 'pending' })]); b = await ruf('POST');
    t('noch nicht bestaetigt: nichts gespeichert, ehrlich gesagt', patches.length === 0 && /noch nicht bestätigt/i.test(b), '');
    neu([gast('2027-01-08', '19:00:00')]); b = await ruf('POST');
    t('Termin vorbei: nichts gespeichert', patches.length === 0 && /vorbei/.test(b), '');
    neu([gast('2027-01-09', '19:00:00')], false); b = await ruf('POST');
    t('Speichern misslungen: KEIN "Schön", Tisch bleibt reserviert', !/Schön/.test(b) && /nicht gespeichert/.test(b) && /bleibt trotzdem reserviert/.test(b), '');
    neu([gast('2027-01-09', '19:00:00')]); patchAntwort = []; b = await ruf('POST');
    t('0 Zeilen geaendert ist kein Erfolg', !/Schön/.test(b) && /nicht gespeichert/.test(b), '');
    neu([]); b = await ruf('POST', "x' or 1");
    t('kaputte Kennung: abgewiesen', patches.length === 0 && /unvollständig/.test(b), '');
    global.Date = EchtDate;

    // ---- 4. Beim Wirt ----
    var H = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
    function fn(name) { var i = H.indexOf('function ' + name + '('); if (i < 0) throw new Error(name); var k = H.indexOf('\n}', i); return H.slice(i, k + 2); }
    var W = new Function('resZuSpaet', 'resPersonenHtml', 'resTischHtml', 'resQuelleChip', 'escapeHtml', 'kinSym', ['resZusage', 'resZusageChip', 'resZusageSatz', 'resGastZeileHtml'].map(fn).join('\n') + '; return { zeile: resGastZeileHtml, satz: resZusageSatz };')
        (function () { return false; }, function () { return ''; }, function () { return ''; }, function () { return ''; }, function (s) { return String(s).replace(/</g, '&lt;'); }, function () { return ''; });
    // Das Umsetzen der Datenbankzeile aus der echten Datei, nicht nachgebaut
    var feld = H.match(/zugesagt: (r\.guest_confirmed_at[^\n]*),\n\s*gefragt: ([^\n]*),\n/);
    var um = new Function('r', 'return { id: "a", name: "G", phone: r.phone, persons: r.persons || 2, status: r.status || "confirmed", zugesagt: ' + feld[1] + ', gefragt: ' + feld[2] + ' };');
    var ja = um({ guest_confirmed_at: 'x', reminder_email_sent_at: 'x', phone: '1', persons: 5 }), offen = um({ guest_confirmed_at: null, reminder_email_sent_at: 'x', phone: '1', persons: 6 });
    var nie = um({ guest_confirmed_at: null, reminder_email_sent_at: null, phone: '1' }), alt = um({ reminder_email_sent_at: 'x', phone: '1' });
    t('zugesagt -> "Kommt", kein Anruf-Knopf', />Kommt</.test(W.zeile(ja)) && !/tel:/.test(W.zeile(ja)), W.zeile(ja));
    t('gefragt ohne Antwort -> "Noch keine Antwort" + Anrufen', /Noch keine Antwort/.test(W.zeile(offen)) && /href="tel:1"/.test(W.zeile(offen)), '');
    t('nie gefragt (ohne E-Mail) -> "Bestätigt", kein falscher Alarm', />Bestätigt</.test(W.zeile(nie)), '');
    t('SQL 53 fehlt -> "Bestätigt" wie bisher', />Bestätigt</.test(W.zeile(alt)), '');
    t('Gast sitzt schon -> "Ist da", nicht "Noch keine Antwort"', /Ist da/.test(W.zeile(Object.assign({}, offen, { status: 'seated' }))) && !/keine Antwort/.test(W.zeile(Object.assign({}, offen, { status: 'seated' }))), '');
    t('Satz ueber dem Tag: 5 zugesagt, 6 offen', /5 Gäste zugesagt/.test(W.satz([ja, offen, nie])) && /bei 6 Gästen fehlt noch die Antwort/.test(W.satz([ja, offen, nie])), W.satz([ja, offen, nie]));
    t('niemand gefragt -> kein Satz', W.satz([nie, alt]) === '', '');
    var sql = fs.readFileSync(path.join(R, 'datenbank', '53-ich-komme.sql'), 'utf8');
    t('SQL: Tisch verschoben -> Zusage und Erinnerung wieder leer', /reservation_time is distinct from old\.reservation_time/.test(sql) && /new\.guest_confirmed_at := null/.test(sql) && /new\.reminder_email_sent_at := null/.test(sql), '');
    log('\n' + (ok === n ? 'Alle ' + n + ' Tests bestanden.' : (n - ok) + ' von ' + n + ' Tests FEHLGESCHLAGEN.'));
    process.exit(ok === n ? 0 : 1);
})().catch(function (e) { log('FAIL', e); process.exit(1); });
