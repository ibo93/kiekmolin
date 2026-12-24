// DIE STEUERUNG MUSS DAS NEUZEICHNEN UEBERLEBEN (24.12.2026). Das Dashboard
// zeichnet sich alle 60 s neu und loeschte dabei seine eigenen Schalter --
// die Kachel "Steuerung" war leer (Foto).
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var n = 0, ok = 0;
function t(l, c, x) { n++; if (c === true) ok++; console.log((c === true ? 'OK  ' : 'FAIL') + ' | ' + l + (c === true ? '' : '  -> ' + x)); }
function fn(name) { var i = H.indexOf('function ' + name + '('); if (i < 0) throw new Error('fehlt: ' + name); var d = 0, j = H.indexOf('{', H.indexOf(')', i)); for (var k = j; k < H.length; k++) { if (H[k] === '{') d++; else if (H[k] === '}') { d--; if (!d) return H.slice(i, k + 1); } } }
// Winziger Baum: innerHTML leert die Kinder, wie im Browser.
function El(id, tag) { this.id = id || ''; this.tagName = tag || 'DIV'; this.kinder = []; this.parentElement = null; var ich = this; this.classList = { add: function () {}, toggle: function () { return true; } };
  Object.defineProperty(this, 'innerHTML', { set: function (h) { ich.kinder.forEach(function (k) { k.parentElement = null; }); ich.kinder = []; if (/id="kinDashSteuerSlot"/.test(h)) ich.appendChild(new El('kinDashSteuerSlot')); } }); }
El.prototype.appendChild = function (k) { if (k.parentElement) k.parentElement.kinder = k.parentElement.kinder.filter(function (x) { return x !== k; }); k.parentElement = this; this.kinder.push(k); };
El.prototype.contains = function (x) { for (; x; x = x.parentElement) if (x === this) return true; return false; };
function finde(e, id) { if (e.id === id) return e; for (var i = 0; i < e.kinder.length; i++) { var f = finde(e.kinder[i], id); if (f) return f; } return null; }
function welt() {
  var body = new El('body', 'BODY'), box = new El('kinDash'), heim = new El('rechts'), st = new El('dashSteuerung'), ab = new El('ausgebuchtBlock'), dat = new El('vacationFrom', 'INPUT');
  body.appendChild(box); body.appendChild(heim); heim.appendChild(st); st.appendChild(ab); st.appendChild(dat);
  var doc = { body: body, activeElement: body, getElementById: function (i) { return finde(body, i); }, createElement: function (g) { return new El('', g.toUpperCase()); } };
  var sb = { document: doc }; vm.createContext(sb);
  vm.runInContext('var _dashSteuerungHeim = null;' + ['dashSteuerungParken', 'dashSteuerungInArbeit', 'dashSteuerungEinsetzen'].map(fn).join('\n'), sb);
  return { sb: sb, box: box, doc: doc, dat: dat, zeichnen: function (parken) { if (parken) sb.dashSteuerungParken(); box.innerHTML = '<section id="kinDashSteuerSlot">'; sb.dashSteuerungEinsetzen(); } };
}
var w = welt(); w.zeichnen(true); w.zeichnen(true); w.zeichnen(true);
t('nach drei Mal Zeichnen steht "Ausgebucht" noch in der Kachel', !!finde(finde(w.box, 'kinDashSteuerSlot'), 'ausgebuchtBlock'), 'weg');
w = welt(); w.zeichnen(false); w.zeichnen(false);
t('Gegenprobe: ohne Parken ist die Kachel leer (der alte Fehler)', !finde(w.box, 'ausgebuchtBlock'), 'noch da');
w = welt(); w.zeichnen(true); w.sb.dashSteuerungParken(); w.box.innerHTML = 'Bitte Restaurant waehlen'; w.zeichnen(true);
t('auch nach "Bitte ein Restaurant wählen" kommt sie wieder', !!finde(w.box, 'ausgebuchtBlock'), 'weg');
w.doc.activeElement = w.dat; t('Datum wird gerade eingegeben: nicht neu zeichnen', w.sb.dashSteuerungInArbeit() === true, '');
w.doc.activeElement = w.doc.body; t('sonst schon', w.sb.dashSteuerungInArbeit() === false, '');
var teile = [fn('dashZeichnen'), fn('dashLaden')].join('\n').split('box.innerHTML =');
t('vor JEDEM Leeren wird geparkt (' + (teile.length - 1) + ' Stellen)', teile.length === 4 && teile.slice(0, -1).every(function (x) { return /dashSteuerungParken\(\);\s*$/.test(x); }), teile.length);
t('der 60-Sekunden-Takt fragt nach', /!document\.hidden && !dashSteuerungInArbeit\(\)\) dashLaden\(\)/.test(H), '');
console.log('\n' + ok + '/' + n + ' bestanden'); process.exit(ok === n ? 0 : 1);
