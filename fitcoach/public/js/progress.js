// Verlauf: Ziel-Karte, nächste Etappe, Gewichts-Chart (7/30/90/Ziel) mit
// 7-Tage-Mittel, Körpermaße, Wochen-Auswertung, Foto-Vergleich, Check-in.
// Alles lokal auf dem Gerät – sofort da, auch offline.
import { db, state, toast, todayISO, formatDate, onViewShow, setProfil, haptik } from './state.js';
import { makros, wochenBis, zielFortschritt } from './calc.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ZIEL_LABEL = {
  abnehmen: 'Abnehmen',
  muskelaufbau: 'Muskelaufbau',
  rekomposition: 'Rekomposition',
};

let chartRange = 'ziel'; // '7' | '30' | '90' | 'ziel'

function ladeAlles() {
  if (!state.profile) return;
  renderZiel();
  ladeGewicht();
  ladeMasse();
  ladeWoche();
  ladeFotos();
}

// ---------- Ziel-Karte (die lange Prognose wohnt jetzt hier) ----------

function renderZiel() {
  const p = state.profile;
  const card = document.getElementById('goal-card');
  const statusRow = document.getElementById('plan-status-row');
  if (!p.zielgewicht_kg || !p.zieldatum || p.ziel === 'rekomposition') {
    card.hidden = true;
    statusRow.hidden = true;
    return;
  }
  card.hidden = false;

  const wochen = wochenBis(p.zieldatum);
  const aktuell = Number(p.gewicht_kg);
  const start = p.startgewicht_kg != null ? Number(p.startgewicht_kg) : aktuell;
  const ziel = Number(p.zielgewicht_kg);
  const offen = Math.abs(ziel - aktuell).toFixed(1);

  document.getElementById('goal-label').textContent =
    `${ZIEL_LABEL[p.ziel]} · Ziel ${ziel} kg`;
  document.getElementById('goal-title').textContent =
    wochen === 0 ? 'Endspurt!' : `Noch ${offen} kg`;
  document.getElementById('goal-weeks').textContent = wochen;

  const fortschritt = zielFortschritt({ start, aktuell, ziel });
  document.getElementById('goal-bar').style.width =
    (fortschritt != null ? Math.round(fortschritt * 100) : 0) + '%';

  const geschafft = Math.abs(aktuell - start).toFixed(1);
  document.getElementById('goal-sub').textContent = fortschritt != null
    ? `${geschafft} kg geschafft · ${start} → ${ziel} kg · Zieldatum ${formatDate(p.zieldatum)}`
    : `Zieldatum ${formatDate(p.zieldatum)}`;

  // Soll vs. Ist: Wo müsstest du laut Plan HEUTE stehen – und wo stehst du?
  const planEl = document.getElementById('goal-plan');
  const statusPill = document.getElementById('plan-status');
  if (p.startdatum && p.zieldatum) {
    const t0 = new Date(p.startdatum).getTime();
    const t1 = new Date(p.zieldatum).getTime();
    const f = Math.max(0, Math.min(1, (Date.now() - t0) / Math.max(1, t1 - t0)));
    const soll = start + (ziel - start) * f;
    const delta = aktuell - soll;
    const richtungGut = ziel < start ? delta <= 0 : delta >= 0;

    planEl.hidden = false;
    statusRow.hidden = false;
    // Gleichstand nach Rundung ist "Im Plan" – niemals "0,0 kg hinter dem Plan"
    if (Math.abs(delta) < 0.05) {
      planEl.textContent = `Plan heute: ${soll.toFixed(1)} kg · Du: ${aktuell.toFixed(1)} kg → genau im Plan`;
      planEl.style.color = 'var(--accent)';
      statusPill.textContent = 'Im Plan';
      statusPill.classList.remove('off');
    } else {
      planEl.textContent = `Plan heute: ${soll.toFixed(1)} kg · Du: ${aktuell.toFixed(1)} kg → `
        + `${Math.abs(delta).toFixed(1)} kg ${richtungGut ? 'voraus' : 'hinter dem Plan'}`;
      planEl.style.color = richtungGut ? 'var(--accent)' : 'var(--danger)';
      statusPill.textContent = richtungGut
        ? `${Math.abs(delta).toFixed(1)} kg voraus`
        : `${Math.abs(delta).toFixed(1)} kg hinter dem Plan`;
      statusPill.classList.toggle('off', !richtungGut);
    }

    // Vollständig erfasste Tage der letzten 21
    let erfasst = 0;
    const food = new Set(db.alle('food_entries').map((e) => e.datum));
    for (let i = 0; i < 21; i++) if (food.has(todayISO(-i))) erfasst++;
    document.getElementById('track-days').textContent =
      `${erfasst} von 21 Tagen erfasst`;
  } else {
    planEl.hidden = true;
    statusRow.hidden = true;
  }
}

// ---------- Gewichtsverlauf ----------

function gewichtsEintraege() {
  return db.alle('weight_entries').sort((a, b) => a.datum.localeCompare(b.datum));
}

function ladeGewicht() {
  const eintraege = gewichtsEintraege();
  document.getElementById('weight-empty').hidden = eintraege.length > 0;
  document.getElementById('weight-chart').hidden = !eintraege.length;
  zeichneChart(eintraege);
  renderEtappe(eintraege);
}

// Linearer Trend der letzten Wiegungen in kg/Woche (+ = zunehmen)
function gewichtsTrend(punkte) {
  if (punkte.length < 2) return null;
  const t0 = new Date(punkte[0].datum).getTime();
  const xs = punkte.map((p) => (new Date(p.datum).getTime() - t0) / 86400000);
  const ys = punkte.map((p) => Number(p.gewicht_kg));
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b) / n;
  const my = ys.reduce((a, b) => a + b) / n;
  const steigung = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0)
    / (xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1);
  return steigung * 7;
}

// Die kleinste nächste Etappe: das nächste volle Kilo Richtung Ziel
function renderEtappe(eintraege) {
  const card = document.getElementById('etappe-card');
  const ziel = Number(state.profile?.zielgewicht_kg);
  if (!ziel || !eintraege.length || state.profile.ziel === 'rekomposition') {
    card.hidden = true;
    return;
  }
  const aktuell = Number(eintraege[eintraege.length - 1].gewicht_kg);
  const runter = ziel < aktuell;
  let etappe = runter ? Math.floor(aktuell) : Math.ceil(aktuell);
  if (etappe === aktuell) etappe += runter ? -1 : 1;
  // nie über das Ziel hinaus
  etappe = runter ? Math.max(etappe, ziel) : Math.min(etappe, ziel);

  if ((runter && aktuell <= ziel) || (!runter && aktuell >= ziel)) {
    card.hidden = false;
    document.getElementById('etappe-gewicht').textContent = `${ziel} kg`;
    document.getElementById('etappe-rest').textContent = 'Ziel erreicht';
    document.getElementById('etappe-bar').style.width = '100%';
  } else {
    card.hidden = false;
    const rest = Math.abs(aktuell - etappe);
    document.getElementById('etappe-gewicht').textContent =
      etappe.toFixed(1).replace('.0', ',0').replace('.', ',') + ' kg';
    document.getElementById('etappe-rest').textContent =
      `noch ${rest.toFixed(1)} kg`;
    // Fortschritt innerhalb dieses Kilos
    document.getElementById('etappe-bar').style.width =
      Math.round((1 - Math.min(rest, 1)) * 100) + '%';
  }
  renderPrognose(eintraege);
}

// Ehrliche Prognose aus dem Trend – klar als Trend benannt, nie als Garantie.
function renderPrognose(eintraege) {
  const el = document.getElementById('weight-forecast');
  const ziel = Number(state.profile?.zielgewicht_kg);
  const punkte = eintraege.slice(-6);
  if (!ziel || punkte.length < 3) { el.hidden = true; return; }

  const proWoche = gewichtsTrend(punkte);
  const steigung = proWoche / 7; // kg pro Tag
  const aktuell = Number(punkte[punkte.length - 1].gewicht_kg);
  const benoetigt = ziel - aktuell;              // negativ = abnehmen nötig

  el.hidden = false;
  if (Math.abs(proWoche) < 0.05) {
    el.textContent = 'Dein Gewicht ist gerade stabil – für eine Prognose braucht es etwas Bewegung im Trend.';
  } else if (benoetigt * steigung <= 0) {
    el.textContent = `Dein Trend zeigt gerade ${proWoche > 0 ? 'nach oben' : 'nach unten'} (${Math.abs(proWoche).toFixed(1)} kg/Woche) – entgegen deinem Ziel. Bleib bei deinem Kalorienziel.`;
  } else {
    const tage = Math.round(benoetigt / steigung);
    if (tage > 0 && tage < 400) {
      const datum = new Date(Date.now() + tage * 86400000)
        .toLocaleDateString('de-DE', { day: 'numeric', month: 'long' });
      el.textContent = `Dein Trend (${Math.abs(proWoche).toFixed(1)} kg/Woche): ${ziel} kg voraussichtlich um den ${datum} – keine Garantie, aber dein aktuelles Tempo.`;
    } else {
      el.hidden = true;
    }
  }
}

// 7-Tage-Mittel: pro Wiegung der Durchschnitt aller Wiegungen der letzten 7 Tage
function mittel7(eintraege) {
  return eintraege.map((e, i) => {
    const von = new Date(new Date(e.datum).getTime() - 6 * 86400000).toISOString().slice(0, 10);
    const fenster = eintraege.filter((x) => x.datum >= von && x.datum <= e.datum);
    const avg = fenster.reduce((s, x) => s + Number(x.gewicht_kg), 0) / fenster.length;
    return { datum: e.datum, wert: avg };
  });
}

function zeichneChart(alle) {
  const svg = document.getElementById('weight-chart');
  svg.innerHTML = '';
  if (alle.length === 0) return; // keine Daten = keine erfundene Kurve

  const W = 320, H = 170, padL = 34, padR = 10, padT = 12, padB = 22;
  const p = state.profile || {};
  const zeit = (iso) => new Date(iso).getTime();
  const TAG = 86400000;

  const startDatum = p.startdatum || alle[0].datum;
  const startGewicht = p.startgewicht_kg != null ? Number(p.startgewicht_kg) : Number(alle[0].gewicht_kg);
  const zielGewicht = Number(p.zielgewicht_kg) || null;
  const planAktiv = Boolean(zielGewicht && p.zieldatum);

  // Zeitfenster je nach Auswahl
  let t0, t1;
  if (chartRange === 'ziel' && planAktiv) {
    t0 = Math.min(zeit(startDatum), zeit(alle[0].datum));
    t1 = Math.max(zeit(p.zieldatum), zeit(alle[alle.length - 1].datum), t0 + 7 * TAG);
  } else {
    const tage = chartRange === 'ziel' ? 30 : Number(chartRange);
    t1 = Date.now();
    t0 = t1 - tage * TAG;
  }

  const eintraege = alle.filter((e) => zeit(e.datum) >= t0 - TAG && zeit(e.datum) <= t1 + TAG);
  const avg = mittel7(alle).filter((e) => zeit(e.datum) >= t0 - TAG && zeit(e.datum) <= t1 + TAG);

  // Plan-Gerade als Funktion der Zeit (für jedes Fenster zuschneidbar)
  const planBei = (t) => {
    const a = zeit(startDatum), b = zeit(p.zieldatum);
    if (b <= a) return startGewicht;
    return startGewicht + (zielGewicht - startGewicht) * ((t - a) / (b - a));
  };

  const werte = eintraege.map((e) => Number(e.gewicht_kg));
  let min = Math.min(...(werte.length ? werte : [startGewicht]));
  let max = Math.max(...(werte.length ? werte : [startGewicht]));
  if (planAktiv && chartRange === 'ziel') { min = Math.min(min, zielGewicht, startGewicht); max = Math.max(max, zielGewicht, startGewicht); }
  else if (planAktiv) { min = Math.min(min, planBei(t1)); max = Math.max(max, planBei(t0)); }
  if (max - min < 2) { min -= 1; max += 1; }
  const spanne = max - min;

  const x = (t) => padL + ((t - t0) / (t1 - t0)) * (W - padL - padR);
  const y = (v) => padT + (1 - (v - min) / spanne) * (H - padT - padB);

  // Gitterlinien + Beschriftung
  for (let g = 0; g <= 3; g++) {
    const wert = min + (spanne * g) / 3;
    const gy = y(wert);
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', padL); line.setAttribute('x2', W - padR);
    line.setAttribute('y1', gy); line.setAttribute('y2', gy);
    line.setAttribute('class', 'grid-line');
    svg.appendChild(line);
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', 2); label.setAttribute('y', gy + 3);
    label.setAttribute('class', 'axis-label');
    label.textContent = wert.toFixed(1);
    svg.appendChild(label);
  }

  // Plan-Linie (im gewählten Fenster zugeschnitten)
  if (planAktiv) {
    const a = Math.max(t0, zeit(startDatum));
    const b = Math.min(t1, zeit(p.zieldatum));
    if (b > a) {
      const plan = document.createElementNS(SVG_NS, 'line');
      plan.setAttribute('x1', x(a)); plan.setAttribute('y1', y(planBei(a)));
      plan.setAttribute('x2', x(b)); plan.setAttribute('y2', y(planBei(b)));
      plan.setAttribute('class', 'target-line');
      svg.appendChild(plan);
    }
  }

  // Heute-Marker
  const jetzt = Date.now();
  if (jetzt > t0 && jetzt < t1) {
    const heute = document.createElementNS(SVG_NS, 'line');
    heute.setAttribute('x1', x(jetzt)); heute.setAttribute('x2', x(jetzt));
    heute.setAttribute('y1', padT); heute.setAttribute('y2', H - padB);
    heute.setAttribute('class', 'today-line');
    svg.appendChild(heute);
    const hl = document.createElementNS(SVG_NS, 'text');
    hl.setAttribute('x', Math.min(x(jetzt) + 3, W - 40)); hl.setAttribute('y', padT + 8);
    hl.setAttribute('class', 'axis-label');
    hl.textContent = 'heute';
    svg.appendChild(hl);
  }

  // 7-Tage-Mittel als Linie (ab 3 Punkten), Einzelmessungen als Punkte
  if (avg.length >= 3) {
    const poly = document.createElementNS(SVG_NS, 'polyline');
    poly.setAttribute('points', avg.map((e) => `${x(zeit(e.datum))},${y(e.wert)}`).join(' '));
    poly.setAttribute('class', 'line');
    svg.appendChild(poly);
  } else if (eintraege.length >= 2) {
    const poly = document.createElementNS(SVG_NS, 'polyline');
    poly.setAttribute('points', eintraege.map((e) => `${x(zeit(e.datum))},${y(Number(e.gewicht_kg))}`).join(' '));
    poly.setAttribute('class', 'line');
    svg.appendChild(poly);
  }

  eintraege.forEach((e, i) => {
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', x(zeit(e.datum))); dot.setAttribute('cy', y(Number(e.gewicht_kg))); dot.setAttribute('r', 3);
    dot.setAttribute('class', i === eintraege.length - 1 ? 'dot last' : 'dot');
    svg.appendChild(dot);
  });

  // Datums-Labels links/rechts
  const erstes = document.createElementNS(SVG_NS, 'text');
  erstes.setAttribute('x', padL); erstes.setAttribute('y', H - 6);
  erstes.setAttribute('class', 'axis-label');
  erstes.textContent = (chartRange === 'ziel' ? 'Start ' : '') + kurzDatum(new Date(t0).toISOString().slice(0, 10));
  svg.appendChild(erstes);
  const letztes = document.createElementNS(SVG_NS, 'text');
  letztes.setAttribute('x', W - padR); letztes.setAttribute('y', H - 6);
  letztes.setAttribute('text-anchor', 'end');
  letztes.setAttribute('class', 'axis-label');
  letztes.textContent = chartRange === 'ziel' && planAktiv
    ? `Ziel ${kurzDatum(p.zieldatum)}`
    : kurzDatum(new Date(t1).toISOString().slice(0, 10));
  svg.appendChild(letztes);
}

function kurzDatum(iso) {
  const [, m, d] = iso.split('-');
  return `${d}.${m}.`;
}

// ---------- Körpermaße ----------

function ladeMasse() {
  const eintraege = gewichtsEintraege();
  const wEl = document.getElementById('measure-weight');
  const wDelta = document.getElementById('measure-weight-delta');
  const bEl = document.getElementById('measure-bauch');
  const bDelta = document.getElementById('measure-bauch-delta');

  if (eintraege.length) {
    const letzter = eintraege[eintraege.length - 1];
    wEl.textContent = `${Number(letzter.gewicht_kg).toFixed(1)} kg`;
    const vorWoche = [...eintraege].reverse().find((g) => g.datum <= todayISO(-6));
    if (vorWoche && vorWoche.datum !== letzter.datum) {
      const d = Number(letzter.gewicht_kg) - Number(vorWoche.gewicht_kg);
      wDelta.textContent = `${d > 0 ? '+' : ''}${d.toFixed(1)} kg diese Woche`;
    } else {
      wDelta.textContent = '';
    }
  } else {
    wEl.textContent = 'Noch nicht erfasst';
    wDelta.textContent = '';
  }

  const mitBauch = eintraege.filter((e) => Number(e.bauch_cm) > 0);
  if (mitBauch.length) {
    const letzter = mitBauch[mitBauch.length - 1];
    bEl.textContent = `${Number(letzter.bauch_cm).toFixed(1)} cm`;
    if (mitBauch.length >= 2) {
      const d = Number(letzter.bauch_cm) - Number(mitBauch[mitBauch.length - 2].bauch_cm);
      bDelta.textContent = `${d > 0 ? '+' : ''}${d.toFixed(1)} cm seit letzter Messung`;
    } else {
      bDelta.textContent = '';
    }
  } else {
    bEl.textContent = 'Noch nicht erfasst';
    bDelta.textContent = '';
  }
}

// ---------- Wochen-Auswertung (+ Sonntags-Beobachtung) ----------

function ladeWoche() {
  const seit = todayISO(-6);
  const food = db.alle('food_entries', (e) => e.datum >= seit);
  const workouts = db.alle('workouts', (w) => w.datum >= seit && w.abgeschlossen);
  const gewichte = gewichtsEintraege().filter((g) => g.datum >= todayISO(-13));

  const proTag = {};
  for (const e of food) {
    proTag[e.datum] ||= { kcal: 0, protein: 0 };
    proTag[e.datum].kcal += Number(e.kalorien);
    proTag[e.datum].protein += Number(e.protein_g);
  }
  const tage = Object.values(proTag);
  const avgKcal = tage.length ? Math.round(tage.reduce((s, t) => s + t.kcal, 0) / tage.length) : null;
  const proteinTage = tage.filter((t) => t.protein >= state.profile.protein_g).length;

  document.getElementById('week-avg-kcal').textContent = avgKcal ?? '–';
  document.getElementById('week-protein-days').textContent = `${proteinTage}/7`;
  document.getElementById('week-workouts').textContent = workouts.length;

  let diff = null;
  if (gewichte.length >= 2) {
    const letzter = gewichte[gewichte.length - 1];
    const vorWoche = [...gewichte].reverse().find((g) => g.datum <= todayISO(-6));
    if (vorWoche && vorWoche.datum !== letzter.datum) {
      diff = (Number(letzter.gewicht_kg) - Number(vorWoche.gewicht_kg)).toFixed(1);
    }
  }
  document.getElementById('week-weight-diff').textContent = diff !== null ? (diff > 0 ? `+${diff}` : diff) : '–';

  const ziel = state.profile.kalorienziel;
  let fazit = '';
  if (avgKcal !== null) {
    fazit = avgKcal <= ziel
      ? `Stark! Du liegst im Schnitt ${ziel - avgKcal} kcal unter deinem Ziel. `
      : `Du liegst im Schnitt ${avgKcal - ziel} kcal über deinem Ziel – bleib dran. `;
    fazit += proteinTage >= 5
      ? 'Protein-Ziel meistens erreicht.'
      : `Protein-Ziel an ${proteinTage} von 7 Tagen erreicht – da geht mehr.`;
  } else {
    fazit = 'Tracke deine Mahlzeiten, um eine Auswertung zu sehen.';
  }
  document.getElementById('week-summary').textContent = fazit;

  // Sonntags: eine konkrete Beobachtung + eine umsetzbare Empfehlung
  const insight = document.getElementById('week-insight');
  if (new Date().getDay() === 0) {
    insight.hidden = false;
    insight.textContent = sonntagsEinsicht();
  } else {
    insight.hidden = true;
  }
}

function sonntagsEinsicht() {
  const seit = todayISO(-13);
  const food = db.alle('food_entries', (e) => e.datum >= seit);
  const ziel = state.profile.kalorienziel;
  const pZiel = state.profile.protein_g;

  const proTag = {};
  for (const e of food) {
    proTag[e.datum] ||= { kcal: 0, protein: 0 };
    proTag[e.datum].kcal += Number(e.kalorien);
    proTag[e.datum].protein += Number(e.protein_g);
  }
  const tage = Object.entries(proTag);
  if (tage.length < 5) {
    return 'Beobachtung: Noch zu wenige erfasste Tage für ein Muster. Empfehlung: Nächste Woche jeden Tag mindestens eine Mahlzeit tracken – der Rest ergibt sich.';
  }

  // Muster 1: Wochenende deutlich höher als unter der Woche?
  const istWE = (iso) => [0, 6].includes(new Date(iso).getDay());
  const we = tage.filter(([d]) => istWE(d)).map(([, t]) => t.kcal);
  const wt = tage.filter(([d]) => !istWE(d)).map(([, t]) => t.kcal);
  if (we.length >= 2 && wt.length >= 3) {
    const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
    if (avg(we) > avg(wt) * 1.18) {
      return `Beobachtung: Am Wochenende isst du im Schnitt ${Math.round(avg(we) - avg(wt))} kcal mehr als unter der Woche. Empfehlung: Plane fürs Wochenende eine Mahlzeit bewusst größer ein – und trage sie vorher ein.`;
    }
  }

  // Muster 2: Protein-Tage laufen besser?
  const mitP = tage.filter(([, t]) => t.protein >= pZiel);
  const ohneP = tage.filter(([, t]) => t.protein < pZiel);
  if (mitP.length >= 3 && ohneP.length >= 3) {
    const quote = (a) => a.filter(([, t]) => t.kcal <= ziel).length / a.length;
    if (quote(mitP) > quote(ohneP) + 0.25) {
      return 'Beobachtung: An Tagen mit vollem Protein-Ziel bleibst du deutlich öfter im Kalorienbudget. Empfehlung: Plane das Protein fürs Abendessen schon mittags ein.';
    }
  }

  // Fallback: Erfassungsquote
  return `Beobachtung: ${tage.length} von 14 Tagen erfasst. Empfehlung: Häng die Erfassung an eine feste Gewohnheit – z. B. direkt nach dem Essen, bevor du aufstehst.`;
}

// ---------- Fortschrittsfotos (lokal als kleines JPEG gespeichert) ----------

function ladeFotos() {
  const grid = document.getElementById('photo-grid');
  const fotos = db.alle('progress_photos')
    .sort((a, b) => (b.datum || '').localeCompare(a.datum || ''))
    .slice(0, 8);
  if (!fotos.length) {
    grid.innerHTML = '<p class="muted">Lade ein „Vorher"-Foto hoch – in 8 Wochen wirst du den Unterschied sehen.</p>';
    return;
  }
  grid.innerHTML = fotos.map((f) => `
    <div class="photo-item">
      <img src="${f.bild}" alt="Fortschrittsfoto vom ${f.datum}" loading="lazy">
      <span class="photo-date">${kurzDatum(f.datum)}${f.datum.slice(0, 4)}</span>
      <button class="photo-del" data-id="${f.id}">✕</button>
    </div>`).join('');
}

// Foto auf 700 px verkleinern und als Daten-URL speichern (iOS-sicher
// über <img> + decode statt createImageBitmap)
async function fotoVerkleinern(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const maxKante = 700;
    const faktor = Math.min(1, maxKante / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * faktor));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * faktor));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function fotoHochladen(file) {
  try {
    const bild = await fotoVerkleinern(file);
    db.insert('progress_photos', { datum: todayISO(), bild });
    haptik();
    toast('Foto gespeichert ✓');
    ladeFotos();
  } catch {
    toast('Dieses Bild kann nicht gelesen werden – bitte wähle ein anderes Foto');
  }
}

// ---------- Wiege-Check-in: die App reagiert auf deine Wiegung ----------
// Vergleicht dein echtes Tempo mit dem nötigen Tempo bis zum Zieldatum.
// Lob auf Kurs, Klartext bei Stillstand, Druck wenn die Zeit knapp wird –
// und auf Wunsch passt sie das Tagesziel per Tap an (mit Begründung, nie automatisch).

function wiegeCheckIn() {
  const p = state.profile;
  const ziel = Number(p?.zielgewicht_kg);
  if (!ziel || p.ziel === 'rekomposition') return;

  const punkte = gewichtsEintraege().slice(-6);
  if (punkte.length < 2) return; // noch kein Trend möglich

  const aktuell = Number(punkte[punkte.length - 1].gewicht_kg);
  const offen = ziel - aktuell;                       // negativ = abnehmen nötig
  const richtung = Math.sign(offen) || 1;
  const rate = gewichtsTrend(punkte);                 // kg/Woche, + = zunehmen

  const wochenLeft = p.zieldatum
    ? Math.max(0, (new Date(p.zieldatum) - Date.now()) / (7 * 86400000))
    : null;
  const noetig = wochenLeft > 0.5 ? offen / wochenLeft : null; // kg/Woche nötig

  const fortschrittGut = rate * richtung;             // >0 = richtige Richtung
  const minKcal = p.geschlecht === 'm' ? 1500 : 1200;
  const zielWort = richtung < 0 ? 'abnehmen' : 'aufbauen';

  let titel, text, dringend = false;
  const aktionen = [];

  if (Math.abs(offen) <= 0.5) {
    titel = 'Ziel erreicht!';
    text = `${aktuell} kg – du bist da. Stark durchgezogen! Zeit für ein neues Ziel im Profil.`;
  } else if (fortschrittGut < 0.05) {
    titel = fortschrittGut < -0.1 ? 'Falsche Richtung.' : 'Stillstand.';
    text = `Dein Trend: ${rate >= 0 ? '+' : ''}${rate.toFixed(1)} kg/Woche – du willst aber ${zielWort}. `
      + 'Bevor wir am Kalorienziel drehen, prüfe zuerst: untracktes Essen (Soßen, Snacks, Getränke), zu großzügige Schätzungen, Wochenende. '
      + 'Die Hebel: 3 Tage ALLES tracken (auch den Schuss Öl), Protein hoch, 8.000+ Schritte täglich.';
    aktionen.push('kcal');
    dringend = wochenLeft !== null && wochenLeft < 6;
  } else if (noetig !== null && fortschrittGut < Math.abs(noetig) * 0.65) {
    const wochenBrauchst = Math.ceil(Math.abs(offen) / fortschrittGut);
    titel = wochenLeft < 5 ? 'Es wird knapp – Gas geben!' : 'Zu langsam für dein Zieldatum.';
    text = `Noch ${Math.abs(offen).toFixed(1)} kg in ${Math.ceil(wochenLeft)} Wochen = ${Math.abs(noetig).toFixed(2)} kg/Woche nötig. `
      + `Aktuell schaffst du ${fortschrittGut.toFixed(2)} kg/Woche – so brauchst du ca. ${wochenBrauchst} Wochen. `
      + (wochenLeft < 5
        ? 'Jetzt zählt jede Mahlzeit: kein untracktes Essen mehr, Protein zuerst, Alkohol streichen.'
        : 'Entweder Tempo erhöhen oder das Zieldatum ehrlich anpassen – beides ist okay, nur Selbstbetrug nicht.');
    aktionen.push('kcal', 'datum');
    dringend = wochenLeft < 5;
  } else {
    titel = 'Voll auf Kurs!';
    text = `${fortschrittGut.toFixed(1)} kg/Woche in die richtige Richtung – noch ${Math.abs(offen).toFixed(1)} kg. `
      + 'Genau so weitermachen: gleiche Routinen, gleiche Konsequenz.';
  }

  document.getElementById('checkin-label').textContent = dringend ? 'Check-in · Zeit wird knapp' : 'Wiege-Check-in';
  document.getElementById('checkin-titel').textContent = titel;
  document.getElementById('checkin-text').textContent = text;

  const wrap = document.getElementById('checkin-actions');
  wrap.innerHTML = '';
  if (aktionen.includes('kcal')) {
    const delta = richtung < 0 ? -150 : 150;
    const neu = richtung < 0 ? Math.max(minKcal, p.kalorienziel + delta) : p.kalorienziel + delta;
    if (neu !== p.kalorienziel) {
      const b = document.createElement('button');
      b.className = 'btn primary full';
      b.textContent = `Tagesziel anpassen: ${p.kalorienziel} → ${neu} kcal`;
      b.onclick = () => {
        setProfil({ ...p, kalorienziel: neu, ...prefixMakros(makros(neu, aktuell, p.ziel)) });
        toast(`Neues Tagesziel: ${neu} kcal – Makros angepasst`);
        haptik(20);
        document.getElementById('checkin-modal').close();
      };
      wrap.appendChild(b);
    }
  }
  if (aktionen.includes('datum') && fortschrittGut > 0.05) {
    const wochenNeu = Math.ceil(Math.abs(offen) / fortschrittGut);
    const datumNeu = new Date(Date.now() + wochenNeu * 7 * 86400000).toISOString().slice(0, 10);
    const b = document.createElement('button');
    b.className = 'btn full';
    b.textContent = `Zieldatum ehrlich anpassen (+${wochenNeu} Wochen)`;
    b.onclick = () => {
      setProfil({ ...state.profile, zieldatum: datumNeu });
      toast('Zieldatum angepasst – realistisch schlägt perfekt');
      document.getElementById('checkin-modal').close();
      renderZiel();
      ladeGewicht();
    };
    wrap.appendChild(b);
  }

  document.getElementById('checkin-modal').showModal();
  haptik(dringend ? 30 : 12);
}

// makros() liefert {protein, carbs, fett} – das Profil braucht *_g-Namen
function prefixMakros(m) {
  return { protein_g: m.protein, carbs_g: m.carbs, fett_g: m.fett };
}

// ---------- Initialisierung ----------

export function initProgress() {
  onViewShow('progress', ladeAlles);

  // Zeitraum-Umschalter (7/30/90/Ziel)
  document.getElementById('chart-range').addEventListener('click', (e) => {
    const btn = e.target.closest('.range-btn');
    if (!btn) return;
    chartRange = btn.dataset.range;
    document.querySelectorAll('#chart-range .range-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    zeichneChart(gewichtsEintraege());
  });

  document.getElementById('weight-add').addEventListener('click', () => {
    document.getElementById('weight-input').value = '';
    document.getElementById('weight-bauch').value = '';
    document.getElementById('weight-modal').showModal();
  });
  document.getElementById('weight-cancel').addEventListener('click', () =>
    document.getElementById('weight-modal').close()
  );
  document.getElementById('weight-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const gewicht = parseFloat(document.getElementById('weight-input').value);
    if (!(gewicht >= 30 && gewicht <= 350)) {
      toast('Bitte ein Gewicht zwischen 30 und 350 kg eingeben');
      return;
    }
    const bauch = parseFloat(document.getElementById('weight-bauch').value);
    const row = { datum: todayISO(), gewicht_kg: gewicht };
    if (bauch >= 40 && bauch <= 250) row.bauch_cm = bauch;
    db.upsert('weight_entries', row, ['datum']);
    // aktuelles Gewicht auch im Profil nachziehen
    if (state.profile) {
      setProfil({ ...state.profile, gewicht_kg: gewicht });
    }
    document.getElementById('weight-modal').close();
    haptik();
    toast('Gewicht gespeichert ✓');
    renderZiel();
    ladeGewicht();
    ladeMasse();
    ladeWoche();
    // Die App reagiert: Kurs-Check mit Empfehlungen direkt nach dem Wiegen
    wiegeCheckIn();
  });

  document.getElementById('checkin-close').addEventListener('click', () =>
    document.getElementById('checkin-modal').close()
  );

  document.getElementById('progress-photo-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) fotoHochladen(file);
    e.target.value = '';
  });

  document.getElementById('photo-grid').addEventListener('click', (e) => {
    const del = e.target.closest('.photo-del');
    if (!del) return;
    if (!confirm('Foto wirklich löschen?')) return;
    db.delete('progress_photos', del.dataset.id);
    ladeFotos();
  });
}
