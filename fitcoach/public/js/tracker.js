// Heute-Ansicht: Wochenleiste, Hero (Rest-kcal + Ring), Coach-Karte,
// Soforthilfe, Kacheln, Mahlzeiten – und das Essen-Eintragen-Sheet.
import {
  db, state, toast, escapeHtml, todayISO, formatDate, verschiebeDatum,
  fetchMitTimeout, authHeaders, onViewShow, haptik, animiereZahl, showView,
} from './state.js';
import { hoereZu, sprachEingabeVerfuegbar, sprich } from './speech.js';
import { sucheLebensmittel, naehrwerteFuer } from './foods.js';

const MAHLZEITEN = [
  { key: 'fruehstueck', label: 'Frühstück', icon: 'i-sunrise' },
  { key: 'mittag', label: 'Mittag', icon: 'i-sun' },
  { key: 'abend', label: 'Abend', icon: 'i-moon' },
  { key: 'snack', label: 'Snacks', icon: 'i-cookie' },
];

const RING_UMFANG = 2 * Math.PI * 52; // r=52 aus dem SVG

let favoriten = [];

// Tagesrest (Ziel minus gegessen) – Grundlage für Fit-Checks und Coach
let tagesRest = { kcal: 0, protein: 0, carbs: 0, fett: 0 };

// ---------- Abend-Reserve (Soforthilfe) ----------
// "Geplant ist nicht gegessen": die Reserve senkt nur die Fit-Checks,
// nie die echten Zahlen.
const RESERVE_KEY = 'fc_reserve';

function aktiveReserve() {
  try {
    const r = JSON.parse(localStorage.getItem(RESERVE_KEY));
    return r && r.datum === todayISO() ? Number(r.kcal) || 0 : 0;
  } catch { return 0; }
}
function setzeReserve(kcal) {
  if (kcal > 0) localStorage.setItem(RESERVE_KEY, JSON.stringify({ datum: todayISO(), kcal }));
  else localStorage.removeItem(RESERVE_KEY);
}

// ---------- Tagesdaten laden & rendern ----------

export async function refreshTracker() {
  if (!state.profile) return; // Ansicht ist ohne Profil nicht sinnvoll
  document.getElementById('tracker-date-long').textContent =
    new Date(state.date).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  document.getElementById('tracker-date-label').textContent =
    state.date === todayISO() ? 'Moin!' : formatDate(state.date);

  // Alles lokal – sofort da, auch offline
  const entries = db.alle('food_entries', (e) => e.datum === state.date);
  const wasser = db.alle('water_entries', (w) => w.datum === state.date)
    .reduce((s, w) => s + w.menge_ml, 0);

  renderWochenleiste();
  renderZusammenfassung(entries);
  renderWasser(wasser);
  renderTraining();
  renderMahlzeiten(entries);
  renderTagesTipp(entries, wasser);
  renderCoachKarte(entries);
}

// ---------- Wochenleiste: die letzten 7 Tage, Tag antippen ----------

function renderWochenleiste() {
  const strip = document.getElementById('week-strip');
  const getrackt = new Set(db.alle('food_entries').map((e) => e.datum));
  const tage = [];
  for (let i = 6; i >= 0; i--) tage.push(todayISO(-i));
  strip.innerHTML = tage.map((iso) => {
    const d = new Date(iso);
    const wd = d.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '');
    const cls = ['week-day'];
    if (iso === state.date) cls.push('active');
    if (getrackt.has(iso)) cls.push('tracked');
    return `<button type="button" class="${cls.join(' ')}" data-tag="${iso}"
      role="tab" aria-selected="${iso === state.date}" aria-label="${formatDate(iso)}">
      <small>${wd}</small><strong>${d.getDate()}</strong></button>`;
  }).join('');
}

// Wie viele Tage in Folge wurde getrackt? (heute zählt mit, sobald 1 Eintrag da ist)
function trackingSerie() {
  const tage = new Set(db.alle('food_entries').map((e) => e.datum));
  let serie = 0;
  let tag = tage.has(todayISO()) ? todayISO() : todayISO(-1);
  while (tage.has(tag) && serie < 365) {
    serie++;
    tag = verschiebeDatum(tag, -1);
  }
  return serie;
}

// Die App denkt mit: EIN relevanter Hinweis zur aktuellen Lage – keine Floskeln.
function renderTagesTipp(entries, wasser) {
  const el = document.getElementById('tages-tipp');
  if (state.date !== todayISO()) { el.hidden = true; return; }

  const p = state.profile;
  const stunde = new Date().getHours();
  const serie = trackingSerie();
  let tipp = '';

  if (tagesRest.kcal < 0) {
    tipp = 'Heute drüber – kein Drama. Die Wochenbilanz entscheidet, morgen geht es weiter.';
  } else if (entries.length === 0 && stunde >= 12) {
    tipp = 'Noch nichts getrackt – ein Foto-Scan dauert keine 10 Sekunden.';
  } else if (tagesRest.protein > 30 && stunde >= 16) {
    tipp = `Noch ${Math.round(tagesRest.protein)} g Protein offen – Magerquark, Skyr oder Eier schließen die Lücke.`;
  } else if (wasser < (p.wasserziel_ml || 2500) * 0.5 && stunde >= 15) {
    tipp = 'Du liegst beim Wasser unter der Hälfte – ein großes Glas jetzt hilft.';
  } else if (serie >= 3) {
    tipp = `${serie} Tage in Folge getrackt – genau so entsteht ein Ergebnis.`;
  }

  el.textContent = tipp;
  el.hidden = !tipp;

  if (serie >= 2) {
    document.getElementById('tracker-date-long').textContent += ` · Serie: ${serie} Tage`;
  }
}

function renderZusammenfassung(entries) {
  const p = state.profile;
  const sum = (k) => Math.round(entries.reduce((s, e) => s + Number(e[k] || 0), 0));
  const kcal = sum('kalorien');
  const rest = p.kalorienziel - kcal;

  animiereZahl(document.getElementById('kcal-eaten'), kcal);
  document.getElementById('kcal-goal').textContent = p.kalorienziel;

  // Die EINE große Zahl: übrig (oder neutral: über dem Tagesziel)
  const restEl = document.getElementById('kcal-rest');
  animiereZahl(restEl, Math.abs(rest));
  restEl.classList.toggle('over', rest < 0);
  document.getElementById('kcal-rest-label').textContent =
    rest >= 0 ? 'Übrig heute' : 'Über dem Tagesziel';

  // Abend-Reserve sichtbar machen (nur heute)
  const note = document.getElementById('kcal-reserve-note');
  const reserve = state.date === todayISO() ? aktiveReserve() : 0;
  note.hidden = !reserve;
  if (reserve) note.textContent = `davon ${reserve} kcal für den Abend reserviert`;

  const ring = document.getElementById('kcal-ring-fg');
  const anteil = Math.min(kcal / p.kalorienziel, 1);
  ring.style.strokeDashoffset = RING_UMFANG * (1 - anteil);
  ring.classList.toggle('over', rest < 0);
  document.getElementById('ring-pct').textContent =
    Math.round((kcal / p.kalorienziel) * 100) + ' %';

  setMakro('p', sum('protein_g'), p.protein_g);
  setMakro('c', sum('carbs_g'), p.carbs_g);
  setMakro('f', sum('fett_g'), p.fett_g);

  tagesRest = {
    kcal: rest,
    protein: p.protein_g - sum('protein_g'),
    carbs: p.carbs_g - sum('carbs_g'),
    fett: p.fett_g - sum('fett_g'),
  };
}

function setMakro(kürzel, ist, soll) {
  document.getElementById(`macro-${kürzel}-label`).textContent = `${ist}/${soll} g`;
  document.getElementById(`macro-${kürzel}-bar`).style.width =
    Math.min((ist / soll) * 100, 100) + '%';
}

function renderWasser(ml) {
  const ziel = state.profile.wasserziel_ml || 2500;
  document.getElementById('water-current').textContent = ml;
  document.getElementById('water-goal').textContent = ziel;
  document.getElementById('water-bar').style.width = Math.min((ml / ziel) * 100, 100) + '%';
}

function renderTraining() {
  const heute = db.alle('workouts', (w) => w.datum === state.date && w.abgeschlossen);
  const el = document.getElementById('tile-training');
  if (!heute.length) {
    el.textContent = 'Noch nicht erfasst';
    el.classList.add('tile-empty');
  } else {
    el.textContent = heute.map((w) => w.plan_name || 'Workout').join(' · ');
    el.classList.remove('tile-empty');
  }
}

function renderMahlzeiten(entries) {
  const container = document.getElementById('meals');

  const leerHinweis = entries.length === 0 ? `
    <div class="glass card empty-state">
      <svg class="icon"><use href="#i-sparkle"/></svg>
      <div>
        <h3>Noch nichts getrackt ${state.date === todayISO() ? 'heute' : 'an diesem Tag'}</h3>
        <p class="muted">Scanne dein Gericht mit der Kamera unten – oder trag es oben in Sekunden ein.</p>
      </div>
    </div>` : '';

  container.innerHTML = leerHinweis + MAHLZEITEN.map(({ key, label, icon }) => {
    const list = entries.filter((e) => e.mahlzeit === key);
    const kcal = Math.round(list.reduce((s, e) => s + Number(e.kalorien), 0));
    const items = list.map((e) => `
      <div class="meal-entry">
        <div>
          <div>${escapeHtml(e.name)}${e.geschaetzt ? ' <small class="muted">~</small>' : ''}</div>
          <div class="entry-meta">
            ${e.menge_g ? Math.round(e.menge_g) + ' g · ' : ''}P ${Math.round(e.protein_g)} · C ${Math.round(e.carbs_g)} · F ${Math.round(e.fett_g)}
            ${e.quelle === 'ki_scan' ? ' · KI-Scan' : ''}
          </div>
        </div>
        <div class="row">
          <strong>${Math.round(e.kalorien)}</strong>
          ${e.id ? `<button class="entry-del" data-id="${e.id}" aria-label="Löschen"><svg class="icon sm"><use href="#i-x"/></svg></button>` : ''}
        </div>
      </div>`).join('');
    return `
      <div class="glass card meal-card">
        <div class="meal-head">
          <div><h3><svg class="icon"><use href="#${icon}"/></svg> ${label}</h3><small>${kcal} kcal</small></div>
          <button class="btn small" data-add-meal="${key}">+ Hinzufügen</button>
        </div>
        ${items ? `<div class="meal-entries">${items}</div>` : ''}
      </div>`;
  }).join('');
}

// ---------- Eintrag speichern (lokal, sofort, mit Rückgängig) ----------

export async function speichereEintrag(row) {
  const neu = db.insert('food_entries', { ...row, datum: state.date });
  haptik();
  eintragsToast(neu.name, neu.protein_g, neu.id);
  return true;
}

// Sprechende Bestätigung: sagt sofort, ob das Essen ins Tagesziel passt.
// Ehrlich, aber neutral – keine Schuldgefühle, kein "Ausgleichen durch Fasten".
export function eintragsToast(name, protein = 0, undoId = null) {
  const undo = undoId ? {
    label: 'Rückgängig',
    onClick: () => {
      db.delete('food_entries', undoId);
      refreshTracker();
      toast('Eintrag entfernt');
    },
  } : null;

  const p = state.profile;
  if (!p) { toast(`${name} eingetragen ✓`, undo); return; }
  const gegessen = db.alle('food_entries', (e) => e.datum === todayISO())
    .reduce((s, e) => s + Number(e.kalorien || 0), 0);
  const rest = p.kalorienziel - gegessen; // Eintrag ist schon drin

  if (rest < 0) {
    toast(`${name} eingetragen – ${Math.abs(Math.round(rest))} kcal über dem Tagesziel.`, undo);
  } else if (Number(protein) >= 25) {
    toast(`${name}: starke ${Math.round(protein)} g Protein. Noch ${Math.round(rest)} kcal übrig.`, undo);
  } else {
    toast(`${name} eingetragen – passt. Noch ${Math.round(rest)} kcal übrig.`, undo);
  }
}

// Live-Vorschau im Sheet: passt das, was gerade in den Feldern steht,
// noch in den Tag? Berücksichtigt die Abend-Reserve.
function aktualisiereFit() {
  const el = document.getElementById('food-fit');
  const kcal = parseFloat(document.getElementById('food-kcal').value);
  if (!state.profile || !(kcal > 0) || state.date !== todayISO()) { el.hidden = true; return; }
  const istAbend = document.getElementById('food-mahlzeit').value === 'abend';
  const reserve = istAbend ? 0 : aktiveReserve();
  const restNach = tagesRest.kcal - reserve - kcal;
  el.hidden = false;
  if (restNach >= 0) {
    el.textContent = `Passt ins Tagesziel – danach noch ${Math.round(restNach)} kcal übrig`
      + (reserve ? ` (${reserve} kcal Abend-Reserve eingerechnet).` : '.');
    el.style.color = 'var(--text-muted)';
  } else {
    el.textContent = `Damit wärst du ${Math.abs(Math.round(restNach))} kcal über deinem Tagesziel`
      + (reserve ? ` (inkl. ${reserve} kcal Abend-Reserve).` : '.');
    el.style.color = 'var(--danger)';
  }
}

// ---------- Sheet: Zuletzt / Favoriten / Manuell ----------

function mahlzeitNachUhrzeit() {
  const h = new Date().getHours();
  if (h < 11) return 'fruehstueck';
  if (h < 15) return 'mittag';
  if (h < 21) return 'abend';
  return 'snack';
}

function gewaehlteMahlzeit() {
  return document.getElementById('food-mahlzeit').value;
}

function öffneFoodModal(mahlzeit) {
  document.getElementById('food-form').reset();
  document.getElementById('food-fit').hidden = true;
  document.getElementById('food-details').open = false;
  document.getElementById('food-mahlzeit').value = mahlzeit || mahlzeitNachUhrzeit();
  ladeFavoriten();
  ladeZuletzt();
  // Mit Historie starten wir bei "Zuletzt" (eine Handbewegung statt tippen),
  // ohne Historie direkt bei "Manuell".
  zeigeFoodTab(zuletzt.length ? 'recent' : 'manual');
  document.getElementById('food-modal').showModal();
}

function zeigeFoodTab(tab) {
  for (const t of ['manual', 'favs', 'recent']) {
    document.getElementById(`food-${t}`).hidden = t !== tab;
    document.getElementById(`food-tab-${t}`).classList.toggle('active', t === tab);
  }
  document.getElementById('food-submit').hidden = tab !== 'manual';
}

function ladeFavoriten() {
  const ziel = document.getElementById('food-favs');
  favoriten = db.alle('favorites').sort((a, b) => a.name.localeCompare(b.name));
  ziel.innerHTML = favoriten.length
    ? favoriten.map((f, i) => favHtml(f, `fav:${i}`)).join('')
    : '<p class="muted">Noch keine Favoriten. Hake beim manuellen Eintrag „Als Favorit speichern" an.</p>';
}

let zuletzt = [];
function ladeZuletzt() {
  const ziel = document.getElementById('food-recent');
  const alle = db.alle('food_entries')
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const seen = new Set();
  zuletzt = alle.filter((e) => !seen.has(e.name) && seen.add(e.name)).slice(0, 12);
  ziel.innerHTML = zuletzt.length
    ? zuletzt.map((f, i) => favHtml(f, `recent:${i}`)).join('')
    : '<p class="muted">Noch keine Einträge.</p>';
}

// Zeile antippen = übernehmen & Portion anpassen · Plus = sofort eintragen
function favHtml(f, ref) {
  return `
    <div class="fav-item">
      <button type="button" class="fav-main" data-edit="${ref}">
        <span>${escapeHtml(f.name)}<br><small>${f.menge_g ? Math.round(f.menge_g) + ' g · ' : ''}P ${Math.round(f.protein_g)} · C ${Math.round(f.carbs_g)} · F ${Math.round(f.fett_g)}</small></span>
        <strong>${Math.round(f.kalorien)} kcal</strong>
      </button>
      <button type="button" class="fav-plus" data-insert="${ref}" aria-label="${escapeHtml(f.name)} sofort eintragen">
        <svg class="icon sm"><use href="#i-plus"/></svg>
      </button>
    </div>`;
}

function vorlageAus(ref) {
  const [art, idx] = ref.split(':');
  return (art === 'fav' ? favoriten : zuletzt)[Number(idx)] || null;
}

async function sofortEintragen(ref) {
  const f = vorlageAus(ref);
  if (!f) return;
  const ok = await speichereEintrag({
    mahlzeit: gewaehlteMahlzeit(),
    name: f.name,
    menge_g: f.menge_g,
    kalorien: f.kalorien,
    protein_g: f.protein_g,
    carbs_g: f.carbs_g,
    fett_g: f.fett_g,
    quelle: 'favorit',
  });
  if (ok) {
    document.getElementById('food-modal').close();
    refreshTracker();
  }
}

// Vorlage ins Manuell-Formular übernehmen (Portion anpassbar, rechnet live mit)
let vorlage = null; // Basis-Werte der übernommenen Vorlage
function vorlageBearbeiten(ref) {
  const f = vorlageAus(ref);
  if (!f) return;
  vorlage = f.menge_g > 0 ? { ...f } : null;
  document.getElementById('food-name').value = f.name;
  document.getElementById('food-menge').value = f.menge_g || '';
  document.getElementById('food-kcal').value = Math.round(f.kalorien);
  document.getElementById('food-protein').value = Math.round(f.protein_g);
  document.getElementById('food-carbs').value = Math.round(f.carbs_g);
  document.getElementById('food-fett').value = Math.round(f.fett_g);
  zeigeFoodTab('manual');
  aktualisiereFit();
  haptik();
}

// ---------- Spracheingabe + KI-Schätzung im Sheet ----------

async function starteDiktat() {
  const micBtn = document.getElementById('food-mic');
  // Falls der Browser keine eigene Spracherkennung hat (häufig iPhone/Safari):
  // Eingabefeld fokussieren, damit der Nutzer das Tastatur-Mikrofon nutzt.
  if (!sprachEingabeVerfuegbar) {
    zeigeFoodTab('manual');
    document.getElementById('food-name').focus();
    toast('Tippe ins Feld und nutze das Mikrofon-Symbol auf deiner Tastatur zum Diktieren');
    return;
  }
  try {
    zeigeFoodTab('manual');
    const text = await hoereZu({
      onStart: () => micBtn.classList.add('listening'),
      onEnd: () => micBtn.classList.remove('listening'),
    });
    document.getElementById('food-name').value = text;
    schaetzePerKI(); // direkt schätzen – eine Handbewegung weniger
  } catch (err) {
    micBtn.classList.remove('listening');
    toast(err.message);
  }
}

async function schaetzePerKI() {
  const text = document.getElementById('food-name').value.trim();
  if (!text) { toast('Beschreibe zuerst das Gericht'); return; }
  if (!navigator.onLine) { toast('KI-Schätzung braucht Internet – Werte kannst du auch von Hand eintragen'); return; }

  const btn = document.getElementById('food-ki');
  btn.disabled = true;
  try {
    const res = await fetchMitTimeout('/api/analyze-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Fehler ${res.status}`);
    }
    const e = await res.json();
    if (!e.erkannt) { toast('Das klingt nicht nach Essen – beschreibe es genauer'); return; }

    vorlage = null;
    document.getElementById('food-name').value = e.gericht;
    document.getElementById('food-menge').value = e.portionsgroesse_g;
    document.getElementById('food-kcal').value = e.kalorien;
    document.getElementById('food-protein').value = e.protein_g;
    document.getElementById('food-carbs').value = e.carbs_g;
    document.getElementById('food-fett').value = e.fett_g;
    aktualisiereFit();
    toast('KI-Schätzung (~) übernommen – prüfe die Werte');
    sprich(`${e.gericht}, geschätzt ${e.kalorien} Kilokalorien und ${e.protein_g} Gramm Protein.`);
  } catch (err) {
    toast('KI-Schätzung fehlgeschlagen: ' + err.message);
  } finally {
    btn.disabled = false;
  }
}

// ---------- Coach-Karte: eine passende nächste Mahlzeit (lokal, offline) ----------

const COACH_IDEEN = [
  { name: 'Haferflocken mit Milch und Apfel', kcal: 380, p: 15, c: 60, f: 8, ab: 5, bis: 11 },
  { name: 'Rührei mit Tomaten und Vollkornbrot', kcal: 400, p: 24, c: 25, f: 22, ab: 5, bis: 12 },
  { name: 'Skyr mit Beeren und Walnüssen', kcal: 320, p: 28, c: 24, f: 12, ab: 6, bis: 22 },
  { name: 'Magerquark mit Banane', kcal: 250, p: 30, c: 25, f: 1, ab: 6, bis: 23 },
  { name: 'Hähnchen mit Reis und Salat', kcal: 520, p: 45, c: 55, f: 10, ab: 11, bis: 21 },
  { name: 'Thunfisch-Salat mit Vollkornbrot', kcal: 380, p: 35, c: 30, f: 12, ab: 11, bis: 21 },
  { name: 'Mercimek-Suppe mit Brot', kcal: 400, p: 20, c: 55, f: 9, ab: 11, bis: 22 },
  { name: 'Putenstreifen mit Paprika aus der Pfanne', kcal: 350, p: 40, c: 12, f: 14, ab: 11, bis: 22 },
  { name: 'Lachs mit Ofengemüse', kcal: 480, p: 35, c: 20, f: 28, ab: 16, bis: 22 },
  { name: 'Griechischer Joghurt mit Honig und Nüssen', kcal: 300, p: 15, c: 20, f: 17, ab: 6, bis: 23 },
  { name: 'Hüttenkäse mit Gurke', kcal: 200, p: 24, c: 8, f: 8, ab: 6, bis: 23 },
  { name: 'Proteinshake mit Milch', kcal: 220, p: 30, c: 12, f: 5, ab: 6, bis: 23 },
];

let coachKandidaten = [];
let coachIdx = 0;

function renderCoachKarte(entries) {
  const card = document.getElementById('coach-card');
  if (state.date !== todayISO() || !state.profile) { card.hidden = true; return; }
  card.hidden = false;

  const text = document.getElementById('coach-text');
  const actions = document.getElementById('coach-card-actions');
  const stunde = new Date().getHours();
  const gegessen = new Set(entries.map((e) => e.name));

  // Budget fast leer? Ehrlich sagen statt etwas reinzuquetschen.
  if (tagesRest.kcal < 120) {
    text.textContent = tagesRest.kcal < 0
      ? 'Dein Tagesziel ist erreicht. Wasser oder Tee – und morgen geht es normal weiter.'
      : `Nur noch ${Math.round(tagesRest.kcal)} kcal übrig – etwas Leichtes wie Gemüsesticks oder ein Tee passt noch.`;
    actions.hidden = true;
    return;
  }
  actions.hidden = false;

  coachKandidaten = COACH_IDEEN.filter((v) =>
    stunde >= v.ab && stunde <= v.bis &&
    v.kcal <= tagesRest.kcal + 80 &&
    !gegessen.has(v.name)
  );
  if (!coachKandidaten.length) coachKandidaten = COACH_IDEEN.filter((v) => v.kcal <= tagesRest.kcal + 80);
  if (!coachKandidaten.length) coachKandidaten = [COACH_IDEEN[10]]; // Hüttenkäse als Notnagel

  // Fehlt viel Protein, kommen die proteinreichsten zuerst
  if (tagesRest.protein > 30) coachKandidaten.sort((a, b) => b.p - a.p);

  const v = coachKandidaten[coachIdx % coachKandidaten.length];
  text.innerHTML = `Passt jetzt gut: <strong>${escapeHtml(v.name)}</strong> – ca. `
    + `<span class="coach-kcal">${v.kcal} kcal</span>, ${v.p} g Protein.`;
}

async function coachEintragen() {
  const v = coachKandidaten[coachIdx % coachKandidaten.length];
  if (!v) return;
  await speichereEintrag({
    mahlzeit: mahlzeitNachUhrzeit(),
    name: v.name,
    menge_g: null,
    kalorien: v.kcal,
    protein_g: v.p,
    carbs_g: v.c,
    fett_g: v.f,
    geschaetzt: true,
    quelle: 'coach',
  });
  refreshTracker();
}

// ---------- KI-Coach (Modal, online) ----------

let coachVorschlaege = [];

async function oeffneCoach() {
  if (!navigator.onLine) { toast('Der KI-Coach braucht eine Internetverbindung'); return; }
  const status = document.getElementById('coach-status');
  const liste = document.getElementById('coach-list');
  liste.innerHTML = '';
  status.textContent = 'Dein Coach überlegt …';
  document.getElementById('coach-modal').showModal();

  try {
    const res = await fetchMitTimeout('/api/coach', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        ziel: state.profile.ziel,
        kalorienziel: state.profile.kalorienziel,
        rest_kalorien: tagesRest.kcal,
        rest_protein: tagesRest.protein,
        rest_carbs: tagesRest.carbs,
        rest_fett: tagesRest.fett,
        uhrzeit: new Date().getHours(),
        heute_gegessen: db.alle('food_entries', (e) => e.datum === todayISO())
          .map((e) => e.name).slice(0, 6),
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Fehler ${res.status}`);
    }
    const data = await res.json();
    coachVorschlaege = data.vorschlaege || [];
    status.textContent = data.hinweis || '';
    liste.innerHTML = coachVorschlaege.map((v, i) => `
      <div class="coach-item">
        <div class="row">
          <strong>${escapeHtml(v.gericht)}</strong>
          <span class="coach-kcal">${Math.round(v.kalorien)} kcal</span>
        </div>
        <p class="muted">${escapeHtml(v.beschreibung)}</p>
        <div class="row">
          <small class="muted">P ${Math.round(v.protein_g)} · C ${Math.round(v.carbs_g)} · F ${Math.round(v.fett_g)}</small>
          <button type="button" class="btn small" data-coach="${i}">+ Eintragen</button>
        </div>
      </div>`).join('');
  } catch (err) {
    status.textContent = 'Coach gerade nicht erreichbar: ' + err.message;
  }
}

async function uebernehmeCoachVorschlag(i) {
  const v = coachVorschlaege[i];
  if (!v) return;
  const ok = await speichereEintrag({
    mahlzeit: mahlzeitNachUhrzeit(),
    name: v.gericht,
    menge_g: null,
    kalorien: v.kalorien,
    protein_g: v.protein_g,
    carbs_g: v.carbs_g,
    fett_g: v.fett_g,
    geschaetzt: true,
    quelle: 'coach',
  });
  if (ok) {
    document.getElementById('coach-modal').close();
    refreshTracker();
  }
}

// ---------- Soforthilfe: "Worauf hast du Lust?" ----------

const HILFE = {
  suess: [
    { name: 'Quark mit Kakao und Süße', portion: '1 Schale (250 g)', kcal: 180, p: 30, c: 12, f: 2 },
    { name: 'Heiße Schokolade light (Milch + Backkakao)', portion: '250 ml', kcal: 140, p: 10, c: 14, f: 5 },
    { name: 'Proteinpudding', portion: '1 Becher (200 g)', kcal: 160, p: 20, c: 12, f: 3 },
    { name: 'Apfel mit 1 TL Erdnussmus', portion: '1 Apfel + 10 g', kcal: 160, p: 3, c: 25, f: 6 },
  ],
  herzhaft: [
    { name: 'Hüttenkäse mit Gurke und Salz', portion: '200 g', kcal: 200, p: 24, c: 8, f: 8 },
    { name: 'Gemüsesticks mit Hummus', portion: '200 g + 40 g', kcal: 180, p: 6, c: 18, f: 9 },
    { name: 'Salzgurken mit 2 Scheiben Putenbrust', portion: '150 g', kcal: 90, p: 12, c: 4, f: 2 },
    { name: 'Popcorn, selbst gemacht mit wenig Öl', portion: '30 g Mais', kcal: 140, p: 4, c: 22, f: 4 },
  ],
  hunger: [
    { name: 'Mercimek-Suppe mit Vollkornbrot', portion: '1 Teller + 1 Scheibe', kcal: 400, p: 20, c: 55, f: 9 },
    { name: 'Rührei (3 Eier) mit Vollkornbrot', portion: '1 Portion', kcal: 420, p: 28, c: 25, f: 22 },
    { name: 'Hähnchen mit Reis und Salat', portion: '1 Teller (450 g)', kcal: 520, p: 45, c: 55, f: 10 },
  ],
  langeweile: [
    { name: 'Erst ein großes Glas Wasser', portion: '500 ml', kcal: 0, p: 0, c: 0, f: 0, wasser_ml: 500 },
    { name: 'Tee oder Kaugummi – und 10 Minuten etwas anderes tun', portion: '', kcal: 0, p: 0, c: 0, f: 0 },
  ],
};

const HILFE_ORIGINAL = {
  suess: { name: 'Schokoriegel', portion: '1 Riegel (50 g)', kcal: 250, p: 4, c: 30, f: 13 },
  herzhaft: { name: 'Chips', portion: 'kleine Tüte (50 g)', kcal: 270, p: 3, c: 25, f: 17 },
  hunger: null,
  langeweile: null,
};

let hilfeKategorie = 'suess';

function öffneHilfe() {
  hilfeKategorie = 'suess';
  document.getElementById('craving-reserve').checked = aktiveReserve() > 0;
  renderHilfe();
  document.getElementById('craving-modal').showModal();
}

function renderHilfe() {
  document.querySelectorAll('#craving-chips .chip').forEach((c) =>
    c.classList.toggle('active', c.dataset.cat === hilfeKategorie)
  );
  const rest = Math.round(tagesRest.kcal);
  document.getElementById('craving-budget').textContent = rest >= 0
    ? `Du hast noch ${rest} kcal übrig – das passt alles rein:`
    : `Du bist heute ${Math.abs(rest)} kcal über dem Ziel – die leichtesten Optionen zuerst:`;

  const liste = document.getElementById('craving-list');
  const optionen = HILFE[hilfeKategorie].slice(0, hilfeKategorie === 'hunger' ? 3 : 2 + (rest < 200 ? 1 : 0));
  const original = HILFE_ORIGINAL[hilfeKategorie];

  liste.innerHTML = optionen.map((o, i) => `
    <div class="hilfe-item">
      <div class="row">
        <strong>${escapeHtml(o.name)}</strong>
        <span class="hilfe-kcal">${o.kcal > 0 ? `ca. ${o.kcal} kcal` : '0 kcal'}</span>
      </div>
      ${o.portion ? `<small class="muted">${escapeHtml(o.portion)}${o.p >= 10 ? ` · ${o.p} g Protein` : ''}</small>` : ''}
      <button type="button" class="btn coach full" data-hilfe="${i}">Eintragen</button>
    </div>`).join('')
    + (original ? `
    <div class="hilfe-original">
      <div>
        <small class="muted">Lieber das Original? Auch okay:</small><br>
        <span>${escapeHtml(original.name)} · ${escapeHtml(original.portion)} · ca. ${original.kcal} kcal</span>
      </div>
      <button type="button" class="btn small ghost" data-hilfe="original">Eintragen</button>
    </div>` : '')
    + (hilfeKategorie === 'langeweile'
      ? '<p class="hint">Oft ist es kein Hunger. Wenn doch: schau bei „Herzhaft" oder „Großer Hunger".</p>'
      : '');
}

async function hilfeEintragen(ref) {
  const o = ref === 'original' ? HILFE_ORIGINAL[hilfeKategorie] : HILFE[hilfeKategorie][Number(ref)];
  if (!o) return;

  if (o.wasser_ml) {
    db.insert('water_entries', { datum: state.date, menge_ml: o.wasser_ml });
    haptik();
    toast('Ein großes Glas Wasser – guter erster Schritt');
  } else if (o.kcal > 0) {
    await speichereEintrag({
      mahlzeit: 'snack',
      name: o.name,
      menge_g: null,
      kalorien: o.kcal,
      protein_g: o.p,
      carbs_g: o.c,
      fett_g: o.f,
      geschaetzt: true,
      quelle: 'soforthilfe',
    });
  } else {
    toast('Gute Wahl – kostet nichts vom Budget');
  }
  document.getElementById('craving-modal').close();
  refreshTracker();
}

// ---------- Initialisierung ----------

export function initTracker() {
  // KI-Coach-Modal
  document.getElementById('coach-btn').addEventListener('click', oeffneCoach);
  document.getElementById('coach-close').addEventListener('click', () =>
    document.getElementById('coach-modal').close()
  );
  document.getElementById('coach-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-coach]');
    if (btn) uebernehmeCoachVorschlag(Number(btn.dataset.coach));
  });
  onViewShow('tracker', refreshTracker);

  // Coach-Karte
  document.getElementById('coach-next').addEventListener('click', () => {
    coachIdx++;
    renderCoachKarte(db.alle('food_entries', (e) => e.datum === state.date));
    haptik();
  });
  document.getElementById('coach-add').addEventListener('click', coachEintragen);

  // Wochenleiste: Tag antippen
  document.getElementById('week-strip').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tag]');
    if (!btn) return;
    state.date = btn.dataset.tag;
    refreshTracker();
  });

  // Soforthilfe
  document.getElementById('craving-btn').addEventListener('click', öffneHilfe);
  document.getElementById('craving-close').addEventListener('click', () =>
    document.getElementById('craving-modal').close()
  );
  document.getElementById('craving-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    hilfeKategorie = chip.dataset.cat;
    renderHilfe();
  });
  document.getElementById('craving-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hilfe]');
    if (btn) hilfeEintragen(btn.dataset.hilfe);
  });
  document.getElementById('craving-reserve').addEventListener('change', (e) => {
    setzeReserve(e.target.checked ? 200 : 0);
    toast(e.target.checked
      ? '200 kcal für den Abend reserviert'
      : 'Abend-Reserve aufgehoben');
    refreshTracker();
  });

  // Wasser-Buttons
  document.querySelectorAll('[data-water]').forEach((btn) => {
    btn.addEventListener('click', () => {
      db.insert('water_entries', { datum: state.date, menge_ml: Number(btn.dataset.water) });
      haptik();
      refreshTracker();
    });
  });

  // Mahlzeit hinzufügen / Eintrag löschen (delegiert)
  document.getElementById('meals').addEventListener('click', async (e) => {
    const addBtn = e.target.closest('[data-add-meal]');
    if (addBtn) { öffneFoodModal(addBtn.dataset.addMeal); return; }

    const delBtn = e.target.closest('.entry-del');
    if (delBtn) {
      db.delete('food_entries', delBtn.dataset.id);
      refreshTracker();
    }
  });

  // Große Aktionen
  document.getElementById('add-food-quick').addEventListener('click', () => öffneFoodModal());
  document.getElementById('food-method-photo').addEventListener('click', () => {
    document.getElementById('food-modal').close();
    showView('scan');
  });

  // Spracheingabe + KI-Schätzung
  document.getElementById('food-mic').hidden = false;
  document.getElementById('food-mic').addEventListener('click', starteDiktat);
  document.getElementById('food-ki').addEventListener('click', schaetzePerKI);
  document.getElementById('food-kcal').addEventListener('input', aktualisiereFit);
  document.getElementById('food-mahlzeit').addEventListener('change', aktualisiereFit);

  // ---------- Eingebaute Lebensmittel-Suche ----------
  let dbAuswahl = null; // aktuell gewähltes DB-Lebensmittel (Basis pro 100 g)
  const nameInput = document.getElementById('food-name');
  const mengeInput = document.getElementById('food-menge');
  const suggestBox = document.getElementById('food-suggest');

  function zeigeVorschlaege() {
    const q = nameInput.value;
    const treffer = q.trim().length >= 2 ? sucheLebensmittel(q) : [];
    suggestBox.hidden = !treffer.length;
    suggestBox.innerHTML = treffer.map((f, i) => `
      <button type="button" class="suggest-item" data-suggest="${i}">
        <span>${escapeHtml(f.name)}</span>
        <small>${f.kcal} kcal · ${f.protein} P / 100 g</small>
      </button>`).join('');
    suggestBox._treffer = treffer;
  }

  function setzeWerte(food, gramm) {
    const w = naehrwerteFuer(food, gramm);
    document.getElementById('food-kcal').value = w.kalorien;
    document.getElementById('food-protein').value = w.protein_g;
    document.getElementById('food-carbs').value = w.carbs_g;
    document.getElementById('food-fett').value = w.fett_g;
    aktualisiereFit();
  }

  nameInput.addEventListener('input', () => {
    dbAuswahl = null; // Nutzer tippt selbst → Kopplung an DB-Eintrag lösen
    vorlage = null;
    zeigeVorschlaege();
  });

  suggestBox.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-suggest]');
    if (!btn) return;
    const food = suggestBox._treffer?.[Number(btn.dataset.suggest)];
    if (!food) return;
    dbAuswahl = food;
    vorlage = null;
    nameInput.value = food.name;
    mengeInput.value = food.portion; // übliche Portion vorbelegen
    setzeWerte(food, food.portion);
    suggestBox.hidden = true;
    suggestBox.innerHTML = `<p class="suggest-hint">Werte pro ${food.portion} g – Menge anpassen, Rest rechnet mit.</p>`;
    suggestBox.hidden = false;
    haptik();
  });

  // Menge geändert? DB-Eintrag oder übernommene Vorlage rechnet live mit.
  mengeInput.addEventListener('input', () => {
    const g = parseFloat(mengeInput.value);
    if (!(g > 0 && g <= 5000)) return;
    if (dbAuswahl) { setzeWerte(dbAuswahl, g); return; }
    if (vorlage && vorlage.menge_g > 0) {
      const f = g / vorlage.menge_g;
      document.getElementById('food-kcal').value = Math.round(vorlage.kalorien * f);
      document.getElementById('food-protein').value = Math.round(vorlage.protein_g * f);
      document.getElementById('food-carbs').value = Math.round(vorlage.carbs_g * f);
      document.getElementById('food-fett').value = Math.round(vorlage.fett_g * f);
      aktualisiereFit();
    }
  });

  // Beim Schließen des Sheets alles zurücksetzen
  document.getElementById('food-modal').addEventListener('close', () => {
    dbAuswahl = null;
    vorlage = null;
    suggestBox.hidden = true;
    suggestBox.innerHTML = '';
  });

  // Sheet-Tabs
  document.getElementById('food-tab-manual').addEventListener('click', () => zeigeFoodTab('manual'));
  document.getElementById('food-tab-favs').addEventListener('click', () => zeigeFoodTab('favs'));
  document.getElementById('food-tab-recent').addEventListener('click', () => zeigeFoodTab('recent'));
  document.getElementById('food-cancel').addEventListener('click', () =>
    document.getElementById('food-modal').close()
  );

  // Favoriten / Zuletzt: Zeile = übernehmen, Plus = sofort eintragen
  document.getElementById('food-modal').addEventListener('click', (e) => {
    const plus = e.target.closest('[data-insert]');
    if (plus) { sofortEintragen(plus.dataset.insert); return; }
    const edit = e.target.closest('[data-edit]');
    if (edit) vorlageBearbeiten(edit.dataset.edit);
  });

  // Manueller Eintrag (Doppel-Tap-Schutz: Button sperren, solange gespeichert wird)
  document.getElementById('food-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('food-submit');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    try {
      const name = document.getElementById('food-name').value.trim();
      const row = {
        mahlzeit: gewaehlteMahlzeit(),
        name,
        menge_g: parseFloat(document.getElementById('food-menge').value) || null,
        kalorien: parseFloat(document.getElementById('food-kcal').value) || 0,
        protein_g: parseFloat(document.getElementById('food-protein').value) || 0,
        carbs_g: parseFloat(document.getElementById('food-carbs').value) || 0,
        fett_g: parseFloat(document.getElementById('food-fett').value) || 0,
        quelle: 'manuell',
      };
      const ok = await speichereEintrag(row);
      if (!ok) return;

      if (document.getElementById('food-fav').checked) {
        db.upsert('favorites', {
          name,
          menge_g: row.menge_g, kalorien: row.kalorien,
          protein_g: row.protein_g, carbs_g: row.carbs_g, fett_g: row.fett_g,
        }, ['name']);
      }

      document.getElementById('food-modal').close();
      refreshTracker();
    } finally {
      submitBtn.disabled = false;
    }
  });
}
