// NOCH TIEFER GESUCHT (24.12.2026). Ibo: "noch tiefer rein nach fehler design
// und technick". Jeder Fall hier lief vorher falsch. Die Server-Functions
// werden wirklich ausgefuehrt (Datenbank und Push gestellt), die App-Teile
// aus index.html geschnitten und ebenfalls ausgefuehrt.
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm'), Module = require('module');
var W = path.join(__dirname, '..'), F = path.join(W, 'netlify/functions/');
var html = fs.readFileSync(path.join(W, 'index.html'), 'utf8');
var fehl = 0;
function t(n, ok, d) { console.log((ok ? 'OK   | ' : 'FAIL | ') + n + (ok ? '' : '  -> ' + JSON.stringify(d))); if (!ok) fehl++; }
function schneide(kopf) {
    var a = html.indexOf(kopf); if (a < 0) return '';
    var i = html.indexOf('{', a), z = 0;
    for (; i < html.length; i++) { if (html[i] === '{') z++; else if (html[i] === '}' && !--z) return html.slice(a, i + 1); }
    return '';
}
process.env.SUPABASE_URL = 'https://db.test'; process.env.SUPABASE_SERVICE_KEY = 'dienst';
process.env.VAPID_PUBLIC = 'pub'; process.env.VAPID_PRIVATE = 'priv'; process.env.RESEND_API_KEY = 're';
var pushes = [], alt = Module._load;
Module._load = function (n) {
    if (n === 'web-push') return { setVapidDetails: function () {}, sendNotification: function (s, p) { pushes.push({ an: s.endpoint, p: JSON.parse(p) }); return Promise.resolve(); } };
    return alt.apply(this, arguments);
};
var RID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
var rufe = [], antwort = function () { return []; };
global.fetch = function (url, o) {
    o = o || {}; rufe.push({ url: String(url), m: o.method || 'GET', b: o.body });
    var a = antwort(String(url), o), st = (a && a.__status) || 200; if (a && a.__status) a = a.body || {};
    return Promise.resolve({ ok: st < 300, status: st, json: async function () { return a; }, text: async function () { return JSON.stringify(a); }, headers: { get: function () { return null; } } });
};
// push-send spricht https direkt
var https = require('https'), EE = require('events');
https.request = function (o, cb) {
    var r = new EE(); r.write = function () {}; r.end = function () {
        var a = antwort('https://' + o.hostname + o.path, o), st = (a && a.__status) || 200, res = new EE(); res.statusCode = st; cb(res);
        res.emit('data', Buffer.from(JSON.stringify(a))); res.emit('end'); }; return r;
};
var tag = function (n) { return new Date(Date.now() + n * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); };

(async function () {
    console.log('\n-- Absage-Link --');
    var cancel = require(F + 'res-cancel.js').handler, stand = 'confirmed', datum = tag(20);
    antwort = function (u, o) {
        if (/reservations\?id=/.test(u) && o.method !== 'PATCH') return [{ id: ID, status: stand, guest_name: 'Meier', reservation_date: datum, reservation_time: '19:00:00', restaurant_id: RID }];
        if (/restaurants\?/.test(u)) return [{ name: 'Lokal', phone: '', features: [] }];
        return [];
    };
    async function absage(m, q) { rufe = []; var r = await cancel({ httpMethod: m, headers: {}, queryStringParameters: Object.assign({ id: ID }, q) }); return { r: r, patch: rufe.filter(function (x) { return x.m === 'PATCH'; }).length }; }
    var a = await absage('GET');
    t('blosses Oeffnen des Links (Viren-Pruefer) sagt nichts ab', a.patch === 0, a.patch);
    t('… der Gast sieht einen Knopf', /<form method="post"[^]*Ja, Tisch absagen/.test(a.r.body), a.r.body.slice(0, 200));
    t('der Knopf sagt ab', (await absage('POST')).patch === 1);
    var app = await absage('GET', { format: 'json' });
    t('die App (hat schon gefragt) sagt direkt ab', app.patch === 1 && JSON.parse(app.r.body).abgesagt === true, app.r.body);
    for (var s of ['no_show', 'finished', 'rejected']) { stand = s; t('"' + s + '" wird nicht zu "abgesagt"', (await absage('POST')).patch === 0); }
    stand = 'confirmed'; datum = tag(-1);
    t('ein vergangener Tisch wird nicht abgesagt', (await absage('POST')).patch === 0);

    console.log('\n-- Push an den Gast --');
    var push = require(F + 'push-send.js').handler;
    antwort = function (u) {
        if (/orders\?/.test(u)) return [{ id: ID, status: 'cancelled', order_number: 'K-1', customer_phone: '0491', cancellation_reason: 'Teig aus' }];
        if (/customer_phone=eq\.0491/.test(u)) return [{ endpoint: 'gast', p256dh_key: 'x', auth_key: 'y' }];
        return [];
    };
    var ruf = async function (b) { pushes = []; return push({ httpMethod: 'POST', body: JSON.stringify(b) }); };
    var r1 = await ruf({ to: { phone: '0491' }, payload: { title: 'Gewonnen', url: 'https://boese.test' } });
    t('frei geschriebene Meldung an fremde Nummer geht nicht', r1.statusCode === 400 && !pushes.length, pushes);
    var r2 = await ruf({ order_id: ID, title: 'Gewonnen' });
    t('Storno kommt beim Gast an, mit dem Grund aus der Datenbank', JSON.parse(r2.body).sent === 1 && /storniert\. Grund: Teig aus/.test(pushes[0].p.body) && !/Gewonnen/.test(JSON.stringify(pushes)), r2.body);
    antwort = function () { return { __status: 500 }; };
    t('Datenbank kaputt ist nicht "nichts zu senden"', (await ruf({ order_id: ID })).statusCode === 502);

    console.log('\n-- Werbung, Testmail, Bewertung, Melder --');
    var mkt = require(F + 'marketing-push.js').handler;
    antwort = function (u) { if (/auth\/v1\/user/.test(u)) return { email: 'gast@example.org' }; return []; };
    var r3 = await mkt({ httpMethod: 'POST', headers: { authorization: 'Bearer x' }, body: JSON.stringify({ restaurant_id: RID, title: 'a', message: 'b' }) });
    t('ein gewoehnlicher Gast darf keine Werbung verschicken', r3.statusCode === 403, r3.statusCode);
    rufe = [];
    var r4 = await require(F + 'order-email.js').handler({ httpMethod: 'GET', headers: {}, queryStringParameters: { test: '1', to: 'fremd@example.org' } });
    t('Testmails nur fuer den Betreiber', r4.statusCode === 403 && !rufe.some(function (x) { return /resend/.test(x.url); }), r4.statusCode);

    var echt = Date, lokal = echt.prototype.toLocaleTimeString, lok2 = echt.prototype.toLocaleString;
    var quelle = fs.readFileSync(F + 'review-mail.js', 'utf8'); rufe = [];
    antwort = function (u) {
        if (/restaurants\?/.test(u)) return [{ id: RID, name: 'Lokal', slug: 'l' }];
        if (/\/reservations\?.*select=/.test(u)) return [{ id: 'r-ok', restaurant_id: RID, guest_email: 'a@example.org', status: 'finished' }, { id: 'r-weg', restaurant_id: RID, guest_email: 'b@example.org', status: 'no_show' }];
        if (/\/orders\?.*select=/.test(u)) return [{ id: 'o-weg', restaurant_id: RID, customer_email: 'c@example.org', status: 'cancelled' }];
        return [{}];
    };
    var m = new Module(F + 'review-mail.js'); m.filename = F + 'review-mail.js'; m.paths = Module._nodeModulePaths(F);
    m._compile(quelle.replace('var stunde = berlinStunde();', 'var stunde = 12;'), F + 'review-mail.js');
    await m.exports.handler({});
    var resUrl = (rufe.filter(function (x) { return /\/reservations\?.*select=/.test(x.url); })[0] || {}).url || '';
    t('gefragt wird nach dem Tag des Besuchs, nicht der Buchung', new RegExp('reservation_date=lt\\.' + tag(0)).test(resUrl) && !/created_at/.test(resUrl), resUrl);
    var post = JSON.stringify(rufe.filter(function (x) { return /resend/.test(x.url); }).map(function (x) { return x.b; }));
    t('wer da war, wird gefragt', /a@example/.test(post), post.slice(0, 200));
    t('nicht erschienen / storniert wird nicht gefragt', !/b@example|c@example/.test(post));

    var melder = require(F + 'pending-reminder.js').handler; pushes = [];
    antwort = function (u) {
        if (/reservations\?.*push_sent_at=is\.null/.test(u) && /confirmed/.test(u)) return [{ id: ID, restaurant_id: RID, guest_name: 'Auto', reservation_date: tag(1), reservation_time: '18:00', party_size: 2, status: 'confirmed' }];
        if (/push_subscriptions\?restaurant_id/.test(u)) return [{ endpoint: 'wirt', p256dh_key: 'x', auth_key: 'y', id: 1, customer_email: 'w@example.org' }];
        if (/restaurants\?/.test(u)) return [{ id: RID, name: 'Lokal' }];
        return [];
    };
    await melder({});
    t('automatisch bestaetigte Reservierung meldet sich beim Wirt', pushes.length === 1 && /Schon bestaetigt/.test(pushes[0].p.body) && !pushes[0].p.actions, pushes);

    console.log('\n-- App --');
    var g = { console: console, window: {} , JSON: JSON };
    vm.createContext(g); vm.runInContext(schneide('function resZeileAbbilden(r)'), g);
    var z = g.resZeileAbbilden({ id: 1, guest_name: 'A', guest_email: 'a@b', aktion_text: '10 %', duration_minutes: 90, guest_confirmed_at: 'x', reminder_email_sent_at: 'y', tables: { table_number: 4 } });
    t('eine Zeile behaelt E-Mail, Vorteil, Tischzeit, "Kommt" und Tisch', z.email === 'a@b' && z.aktion_text === '10 %' && z.duration === 90 && z.zugesagt && z.gefragt && z.table === 4, z);
    t('beide Ladewege nutzen dieselbe Abbildung', html.split('resZeileAbbilden').length - 1 >= 3);
    var toasts = [], sb = { useSupabase: true, console: { error: function () {} }, APP_DATA: { reservations: [{ id: 7, guestName: 'A', status: 'pending' }] }, saveData: function () {}, renderReservations: function () {}, renderReservationsPreview: function () {},
        showToast: function (x) { toasts.push(x); }, updateReservationStatus: async function () { return false; } };
    vm.createContext(sb); vm.runInContext(schneide('async function updateReservation(id, status)'), sb); await sb.updateReservation(7, 'confirmed');
    t('nicht gespeichert heisst nicht "bestätigt!"', !/bestätigt/.test(toasts.join()) && /Nicht gespeichert/.test(toasts.join()) && sb.APP_DATA.reservations[0].status === 'pending', toasts);
    var gerufen = 0, st = { console: console, SUPABASE_URL: '', SUPABASE_KEY: '', kmiToken: function () {}, dashboardOrders: [{ id: 'o' }], showToast: function (x) { toasts.push(x); }, stornoGastAnrufen: function () { gerufen++; },
        sbWrite: async function (u) { return { json: async function () { return { sent: 0 }; } }; } };
    toasts = []; vm.createContext(st); vm.runInContext(schneide('async function cancelOrderWithReason('), st); await st.cancelOrderWithReason('o', 'x', false);
    t('Gast nicht erreicht -> der Wirt soll anrufen', gerufen === 1 && !toasts.length, toasts);
    t('Wunschzeit steht in der Notiz, die die Kueche liest', /customer_notes = 'WUNSCHZEIT '/.test(html));
    var or = schneide('function reorderLastOrder(');
    t('Wiederholen rechnet den Zeilenpreis nicht noch einmal mal Menge', /item\.unit_price \|\| \(Number\(item\.price\) \|\| 0\) \/ \(item\.quantity \|\| 1\)/.test(or));
    ['order-save.js', 'paypal-zahlung.js'].forEach(function (f) { t(f + ' gibt den Schluessel zum Verfolgen zurueck', /track_token: \(?(r\.data|neu)/.test(fs.readFileSync(F + f, 'utf8'))); });
    t('kein Trinkgeld von selbst: nirgends 1 € voreingestellt', !/tipAmount = [1-9]/.test(html) && /class="kin-time-btn active" onclick="setTip\(0, this\)"/.test(html) && (html.match(/kin-time-btn active" onclick="setTip/g) || []).length === 1);
    t('Gutschein gilt am letzten Tag den ganzen Tag', !/new Date\((c|localCoupon)\.valid_until\) [<>]/.test(html));
    t('Belohnung und Bewertungs-Haken gehen bei PayPal mit', /'review_consent', 'stempel_einloesen'/.test(fs.readFileSync(F + 'paypal-zahlung.js', 'utf8')));

    console.log('\n-- Browser: fremder Code im Dashboard, Lesbarkeit im Dunkelmodus --');
    var pw; try { pw = require('playwright'); } catch (e) { try { pw = require('/opt/node22/lib/node_modules/playwright'); } catch (e2) {} }
    if (!pw) { console.log('HINWEIS | kein Browser -> Browser-Teil uebersprungen'); }
    else {
        var b = await pw.chromium.launch(), p = await b.newPage({ viewport: { width: 390, height: 800 } });
        var stile = (html.match(/<style[^>]*>[^]*?<\/style>/g) || []).join('\n').replace(/@import[^;]+;/g, '');
        await p.route('**/*', function (r) { return r.request().url().indexOf('http') === 0 ? r.abort() : r.continue(); });
        await p.setContent('<html class="dark-mode"><head>' + stile + '</head><body class="dark-mode"><div id="toastContainer"></div>'
            + '<button id="submitOrderBtn" style="background:#FFD54F;color:#003D33;"><span id="a">Bestellen</span></button>'
            + '<button class="jobs-filter-pill"><span>x</span>Alle</button><button class="btn btn-primary" id="c">Code senden</button>'
            + '<div id="reservationModal"><div class="res-feld"><input class="form-input" id="d" style="border:none;background:transparent;"></div></div></body></html>');
        await p.addScriptTag({ content: schneide('function toastSauber(html)') + schneide("function showToast(message, type = 'default')") });
        var x = await p.evaluate(async function () {
            showToast('Neu von <span><img src=x onerror="window.boese=1"></span><svg onload="window.boese=1"></svg>', 'success');
            showToast('Fertig <strong>ja</strong>'); await new Promise(function (r) { setTimeout(r, 150); });
            var c = function (s) { return getComputedStyle(document.querySelector(s)).color; };
            return { boese: !!window.boese, img: document.querySelectorAll('#toastContainer img').length, stark: !!document.querySelector('#toastContainer strong'), knopf: c('#a'), pille: c('.jobs-filter-pill'), mint: c('#c') };
        });
        await b.close();
        t('ein Gastname kann im Dashboard keinen Code ausfuehren', !x.boese && !x.img, x);
        t('… gewollte Fettschrift im Toast bleibt', x.stark);
        t('"Bestellen und bezahlen": dunkle Schrift auf Gelb, auch dunkel', x.knopf === 'rgb(0, 37, 30)', x.knopf);
        t('Job-Filter dunkel: helle Schrift', x.pille === 'rgb(232, 241, 237)', x.pille);
        t('heller Hauptknopf dunkel: dunkle Schrift', x.mint === 'rgb(0, 37, 30)', x.mint);
    }
    console.log(fehl ? '\n' + fehl + ' Fehler' : '\nAlles gruen'); process.exit(fehl ? 1 : 0);
})().catch(function (e) { console.log('FAIL | Abbruch: ' + e.stack); process.exit(1); });
