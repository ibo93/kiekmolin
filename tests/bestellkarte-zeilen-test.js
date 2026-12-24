// DIE BESTELLKARTE ALS ZEILEN (24.12.2026). Ibo: "mach das neue rein".
// Vorher 385 px je Gericht. gerichtKartenHtml wird wirklich ausgefuehrt.
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), fehl = 0;
function t(n, ok, d) { console.log((ok ? 'OK   | ' : 'FAIL | ') + n + (ok ? '' : '  -> ' + String(d).slice(0, 400))); if (!ok) fehl++; }
var a = H.indexOf('function gerichtKartenHtml'), quelle = H.slice(a, H.indexOf('function renderMenuItemsForGuest', a));
var nur = false, g = { window: { _menuPopularItems: { pizza: 1 } }, currentLanguage: 'de', currentOrderRestaurant: {}, nurSpeisekarte: function () { return nur; },
    getTranslatedItem: function () { return {}; }, getDishNumber: function (i) { return i.nr || ''; }, getMenuBadgeIcons: function (i) { return i.sym || ''; },
    gerichtBild: function () { return '<img>'; }, escapeHtml: function (s) { return String(s).replace(/"/g, '&quot;'); }, Math: Math, Array: Array, String: String };
vm.createContext(g); vm.runInContext(quelle, g);
var h = g.gerichtKartenHtml([{ id: 'x1', nr: '31', name: 'Pizza', base_price: 10, sizes: [{ price: 8.5 }, { price: 10 }], description: 'Tomate' }], 4);
t('Name mit Nummer, Beschreibung und "ab"-Preis stehen da', /31 Pizza/.test(h) && /Tomate/.test(h) && /ab 8,50 €/.test(h), h);
t('"Beliebt" steht dabei', /kmi-gericht-marke">Beliebt/.test(h), h);
t('Zeile und Plus oeffnen das richtige Gericht (Versatz der Kategorie)', (h.match(/openItemOptions\('x1', window\._menuDisplayItems\[4\]\)/g) || []).length === 2, h);
t('das Plus zaehlt nicht doppelt', /class="kmi-gericht-plus"[^>]*event\.stopPropagation\(\);openItemOptions/.test(h), h);
t('der Info-Knopf (Allergene) ist noch da', /openGerichtInfo\('x1'\)/.test(h), h);
t('das Plus hat einen Namen fuer Vorlesegeraete', /aria-label="31 Pizza hinzufügen"/.test(h), h);
t('ohne Symbole kein leeres Kaestchen', !/<span style="display:inline-flex[^>]*><\/span>/.test(h), h);
var aus = g.gerichtKartenHtml([{ id: 'x2', name: 'Cola', price: 2, is_available: false }]);
t('ausverkauft: steht dran und ist nicht bestellbar', /Ausverkauft/.test(aus) && !/openItemOptions/.test(aus), aus);
nur = true; var kar = g.gerichtKartenHtml([{ id: 'x3', name: 'Suppe', price: 5 }]);
t('Lokal ohne Bestellung: Karte ja, Bestellen nein', /Suppe/.test(kar) && !/openItemOptions|kmi-gericht-plus/.test(kar), kar);
t('das Plus ist gross genug zum Tippen (44 px)', /\.kmi-gericht-plus \{[^}]*width: 44px; height: 44px/.test(H));
process.exit(fehl ? 1 : 0);
