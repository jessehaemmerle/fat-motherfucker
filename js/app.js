import {
  stageFor, budgetFor, parseKg, upsertEntry, removeEntry, sanitizeEntries,
  weeksBetween, planKgAt, nextMilestone, progress, weeklyRate, adviceFor, bmi, bmr,
} from './plan.js';
import { openContent, decryptJson, encryptJson } from './vault.js';

const ENTRIES_V1 = 'plan99.entries.v1'; // alter, unverschlüsselter Stand
const ENTRIES_V2 = 'plan99.entries.v2';
const VIEWS = ['heute', 'woche', 'rezepte', 'regeln', 'verlauf'];
const TITLES = { woche: 'Woche', rezepte: 'Rezepte', regeln: 'Regeln', verlauf: 'Verlauf' };
const DAY_MS = 86400000;

const nf0 = new Intl.NumberFormat('de-DE');
const nf1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const fmtKcal = (n) => `${nf0.format(n)} kcal`;
const fmtKg = (n) => `${nf1.format(n)} kg`;
const round10 = (n) => Math.round(n / 10) * 10;
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// Zustand: C ist der entschlüsselte Inhalt, key der Schlüssel dazu.
let sealed = null;
let C = null;
let key = null;
let entries = [];
let entriesStale = false;
let started = false;
let recipeById = new Map();

const meal = (id) => recipeById.get(id) ?? C.fixedMeals[id];
const mealLink = (id) => (
  recipeById.has(id) ? `<a href="#rezept-${id}">${esc(meal(id).name)}</a>` : esc(meal(id).name)
);

function todayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const utcDate = (iso) => new Date(`${iso}T00:00:00Z`);
const fmtDate = (iso, opts) => new Intl.DateTimeFormat('de-AT', { timeZone: 'UTC', ...opts }).format(utcDate(iso));
const weekdayIndex = () => (new Date().getDay() + 6) % 7;

const latest = () => entries.at(-1) ?? null;
const currentKg = () => latest()?.kg ?? C.profile.startKg;
const goalReached = () => currentKg() <= C.profile.goalKg;
const currentStage = () => stageFor(currentKg(), C.stages);
const proteinText = () => `${C.profile.proteinMin} bis ${C.profile.proteinMax} g`;

// ---------- Schlüssel auf dem Gerät (nicht exportierbar, in IndexedDB) ----------

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('plan99', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbOp(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const keyStore = {
  get: () => dbOp('readonly', (s) => s.get('key')),
  set: (k) => dbOp('readwrite', (s) => s.put(k, 'key')),
  clear: () => dbOp('readwrite', (s) => s.delete('key')),
};

// ---------- Einträge: verschlüsselt im Gerätespeicher ----------

async function loadEntries() {
  let list = [];
  let stale = false;
  try {
    const raw = localStorage.getItem(ENTRIES_V2);
    if (raw) {
      try {
        list = sanitizeEntries(await decryptJson(key, JSON.parse(raw)));
      } catch {
        stale = true; // mit anderen Zugangsdaten gespeichert
      }
    }
    const legacy = localStorage.getItem(ENTRIES_V1);
    if (legacy) {
      let old = [];
      try { old = sanitizeEntries(JSON.parse(legacy)); } catch { /* defekt: verwerfen */ }
      list = list.reduce(upsertEntry, old);
      localStorage.setItem(ENTRIES_V2, JSON.stringify(await encryptJson(key, list)));
      localStorage.removeItem(ENTRIES_V1);
    }
  } catch { /* Speicher blockiert: leer starten */ }
  return { list, stale };
}

async function saveEntries() {
  try {
    localStorage.setItem(ENTRIES_V2, JSON.stringify(await encryptJson(key, entries)));
    entriesStale = false;
    return true;
  } catch {
    return false;
  }
}

// ---------- Heute ----------

function courseHtml(slot, ids) {
  const [first, alt] = ids;
  const m = meal(first);
  const notes = [];
  if (m.protein) notes.push(`Eiweiß ${m.protein} g.`);
  if (m.note) notes.push(esc(m.note));
  if (alt) notes.push(`Oder: ${mealLink(alt)}, ${fmtKcal(meal(alt).kcal)}.`);
  return `<li>
    <span class="course-slot">${slot}</span>
    <div class="course-line">
      <span class="course-name">${mealLink(first)}</span>
      <span class="leader" aria-hidden="true"></span>
      <span class="course-kcal">${fmtKcal(m.kcal)}</span>
    </div>
    ${notes.length ? `<p class="course-note">${notes.join(' ')}</p>` : ''}
  </li>`;
}

function menuFoot(day, stage) {
  const picks = [meal(day.mittag), meal(day.abend[0]), meal(day.nachtisch)];
  const sum = picks.reduce((s, m) => s + m.kcal, 0);
  const protein = picks.every((m) => m.protein) ? picks.reduce((s, m) => s + m.protein, 0) : null;
  const rest = stage.kcal - sum;
  let tail;
  if (rest > 50) tail = `Bleiben ${fmtKcal(rest)} Puffer.`;
  else if (rest >= -50) tail = 'Damit ist das Tagesziel erreicht.';
  else tail = `Das sind ${fmtKcal(-rest)} über dem Tagesziel: ${esc(stage.hint)}`;
  const head = protein
    ? `Zusammen ${fmtKcal(sum)} und rund ${protein} g Eiweiß.`
    : `Zusammen rund ${fmtKcal(sum)}.`;
  return `${head} ${tail}`;
}

function routeHtml() {
  const { startKg, goalKg } = C.profile;
  const kg = currentKg();
  const pos = (v) => progress(v, startKg, goalKg) * 100;
  const stops = [{ kg: startKg }, ...C.milestones];
  const stopHtml = stops.map((s) => (
    `<span class="route-stop${kg <= s.kg ? ' done' : ''}" style="left:${pos(s.kg)}%"></span>`
  )).join('');
  const labelHtml = stops.map((s) => `<span style="left:${pos(s.kg)}%">${s.kg}</span>`).join('');
  const next = nextMilestone(kg, C.milestones);
  let text;
  if (!latest()) text = `Start bei ${startKg} kg. Trag im Verlauf dein Gewicht ein, dann wandert die Markierung.`;
  else if (!next) text = `Ziel erreicht: ${goalKg} kg.`;
  else text = `Aktuell ${fmtKg(kg)}. Noch ${fmtKg(kg - next.kg)} bis ${next.kg} kg.`;
  return `<section class="route" aria-labelledby="h-route">
    <h2 id="h-route">Strecke</h2>
    <p>${text}</p>
    <div class="route-track" aria-hidden="true">
      <span class="route-fill" style="width:${pos(kg)}%"></span>
      ${stopHtml}
      <span class="route-me" style="left:${pos(kg)}%"></span>
    </div>
    <div class="route-labels" aria-hidden="true">${labelHtml}</div>
  </section>`;
}

function renderHeute() {
  const day = C.week[weekdayIndex()];
  const stage = currentStage();
  const budget = budgetFor(stage, C.budgetLabels);
  const dots = ['dot-veg', 'dot-protein', 'dot-side'];
  $('#view-heute').innerHTML = `
    <h1 class="day">
      <span class="day-name">${esc(day.day)}</span>
      <span class="day-date">${fmtDate(todayIso(), { day: 'numeric', month: 'long' })}</span>
    </h1>

    <section class="menu" aria-labelledby="h-menu">
      <h2 id="h-menu">Tageskarte</h2>
      <ol class="courses">
        ${courseHtml('Mittag', [day.mittag])}
        ${courseHtml('Abend', day.abend)}
        ${courseHtml('Nachtisch', [day.nachtisch])}
      </ol>
      <p class="menu-foot">${menuFoot(day, stage)}</p>
    </section>
    ${day.note ? `<p class="day-note">${esc(day.note)}</p>` : ''}

    <section aria-labelledby="h-budget">
      <h2 id="h-budget">Tagesrahmen: ${fmtKcal(stage.kcal)}</h2>
      <div class="budget-bar" aria-hidden="true">
        ${budget.map((p) => `<span style="flex:${p.kcal}"></span>`).join('')}
      </div>
      <ul class="budget-legend">
        ${budget.map((p) => `<li><span>${esc(p.label)}</span><b>${nf0.format(p.kcal)}</b></li>`).join('')}
      </ul>
      <p class="small">${esc(stage.hint)} Eiweißziel: ${proteinText()}.</p>
    </section>

    <section aria-labelledby="h-plate">
      <h2 id="h-plate">Teller-Regel</h2>
      <div class="plate-row">
        <svg class="plate-svg" viewBox="0 0 100 100" role="img" aria-label="Teller in drei Teilen: eine Hälfte, zwei Viertel">
          <path class="plate-veg" d="M50 50 L50 6 A44 44 0 0 0 50 94 Z"/>
          <path class="plate-protein" d="M50 50 L50 6 A44 44 0 0 1 94 50 Z"/>
          <path class="plate-side" d="M50 50 L94 50 A44 44 0 0 1 50 94 Z"/>
        </svg>
        <ul class="plate-list">
          ${C.texts.plate.map((t, i) => `<li><span class="dot ${dots[i]}"></span><span>${esc(t)}</span></li>`).join('')}
        </ul>
      </div>
      <p class="small">${esc(C.texts.plateNote)}</p>
    </section>

    ${routeHtml()}
  `;
}

// ---------- Woche, Rezepte, Regeln ----------

function renderWoche() {
  const todayIdx = weekdayIndex();
  $('#lead-woche').textContent = C.texts.weekLead;
  $('#week-list').innerHTML = C.week.map((d, i) => `<li>
      <div class="week-day">${esc(d.day)}${i === todayIdx ? ' <span class="pill">heute</span>' : ''}</div>
      <dl class="week-rows">
        <dt>Mittag</dt><dd>${mealLink(d.mittag)}</dd>
        <dt>Abend</dt><dd>${d.abend.map(mealLink).join(' oder ')}</dd>
        <dt>Nachtisch</dt><dd>${mealLink(d.nachtisch)}</dd>
      </dl>
      ${d.note ? `<p class="day-note">${esc(d.note)}</p>` : ''}
    </li>`).join('');
}

function recipeHtml(r) {
  return `<details class="fold" id="rezept-${esc(r.id)}">
    <summary>
      <span class="fold-name">${esc(r.name)}</span>
      <span class="fold-meta">${nf0.format(r.kcal)} kcal, ${r.protein} g Eiweiß</span>
    </summary>
    <div class="fold-body">
      <ul class="ingredients">${r.ingredients.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <p class="steps">${esc(r.steps)}</p>
      ${r.freezes ? '<span class="tag">lässt sich einfrieren</span>' : ''}
    </div>
  </details>`;
}

function renderRezepte() {
  const group = (title, kind) => `<section>
    <h2 class="group-title">${title}</h2>
    ${C.recipes.filter((r) => r.kind === kind).map(recipeHtml).join('')}
  </section>`;
  $('#lead-rezepte').textContent = C.texts.recipeLead;
  $('#recipe-list').innerHTML = group('Hauptmahlzeiten', 'haupt') + group('Nachtisch', 'nachtisch');
}

function renderRegeln() {
  const fold = (r, open) => `<details class="fold"${open ? ' open' : ''}>
    <summary><span class="fold-name">${esc(r.title)}</span></summary>
    <div class="fold-body">
      <ul class="rule-items">${r.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    </div>
  </details>`;
  $('#lead-regeln').textContent = C.texts.rulesLead;
  $('#rule-list').innerHTML = C.ruleGroups.map((g) => `<section>
    <h2 class="group-title">${esc(g.title)}</h2>
    ${g.rules.map((r) => fold(r, g.open)).join('')}
  </section>`).join('');
}

// ---------- Verlauf ----------

function adviceHtml(rate, weeksIn) {
  const kind = adviceFor(rate);
  if (!kind) return '<p class="small">Für das Tempo braucht es Einträge über mindestens 2 Wochen.</p>';
  const pace = `Tempo der letzten Wochen: ${nf1.format(rate)} kg pro Woche.`;
  const text = {
    ok: 'Du liegst im Plan, nichts ändern.',
    slow: 'Prüf zuerst Öl, Getränke, Snacks und Wochenenden. Bleibt es über 3 Wochen dabei, iss 200 kcal weniger.',
    fast: weeksIn < 3
      ? 'In den ersten 2 Wochen ist das meist Wasser. Erst danach gilt das Plantempo.'
      : 'Das ist schneller als nötig. Bleibt es dabei oder bist du ständig müde und hungrig, iss 200 kcal mehr.',
  }[kind];
  return `<p class="advice ${kind}">${pace} ${text}</p>`;
}

function renderStatus() {
  const l = latest();
  const staleNote = entriesStale
    ? '<p class="advice slow">Frühere Einträge auf diesem Gerät wurden mit anderen Zugangsdaten gespeichert und lassen sich nicht lesen. Lade deine Sicherungsdatei, falls du eine hast.</p>'
    : '';
  if (!l) {
    $('#log-status').innerHTML = `${staleNote}<p class="empty">Noch kein Eintrag. Trag dein Startgewicht ein, dann beginnt die Plankurve an diesem Tag.</p>`;
    return;
  }
  const stage = currentStage();
  const next = nextMilestone(l.kg, C.milestones);
  const weeksIn = weeksBetween(entries[0].date, l.date);
  const diff = l.kg - planKgAt(weeksIn, C.planCurve);
  const curveText = Math.abs(diff) < 0.05
    ? 'genau darauf'
    : `${fmtKg(Math.abs(diff))} ${diff > 0 ? 'darüber' : 'darunter'}`;
  const facts = goalReached()
    ? `<dt>Ziel</dt><dd>erreicht. Erhaltung bei rund ${fmtKcal(C.profile.maintenanceKcal)}, in Schritten von 100 bis 200 kcal pro Woche steigern.</dd>`
    : `<dt>Stufe</dt><dd>${fmtKcal(stage.kcal)} pro Tag</dd>
       <dt>Nächste Marke</dt><dd>${next.kg} kg, noch ${fmtKg(l.kg - next.kg)}</dd>
       <dt>Plankurve</dt><dd>${curveText}</dd>`;
  $('#log-status').innerHTML = `${staleNote}
    <div class="status-now">
      <span class="status-kg">${fmtKg(l.kg)}</span>
      <span class="status-date">am ${fmtDate(l.date, { day: 'numeric', month: 'long', year: 'numeric' })}</span>
    </div>
    <dl class="facts">${facts}</dl>
    ${goalReached() ? '' : adviceHtml(weeklyRate(entries, todayIso()), weeksIn)}`;
}

function chartSvg() {
  const { startKg, goalKg, planStart } = C.profile;
  const W = 360; const H = 236; const L = 32; const R = 8; const T = 10; const B = 26;
  const start = entries[0]?.date ?? planStart;
  const pts = entries.map((e) => ({ ...e, w: weeksBetween(start, e.date) }));
  const maxW = Math.max(C.slowCurve.length - 1, ...pts.map((p) => p.w + 2));
  const yMax = Math.max(startKg + 2, ...pts.map((p) => p.kg + 2));
  const yMin = Math.min(goalKg - 4, ...pts.map((p) => p.kg - 2));
  const x = (w) => L + (w / maxW) * (W - L - R);
  const y = (k) => T + ((yMax - k) / (yMax - yMin)) * (H - T - B);
  const line = (vals) => vals.map(([w, k], i) => `${i ? 'L' : 'M'}${x(w).toFixed(1)} ${y(k).toFixed(1)}`).join(' ');
  const curve = (c) => line(c.map((k, i) => [i, k]));

  // Hilfslinien alle 10 kg, mit Abstand zur Ziellinie, damit sich die Zahlen nicht überdecken.
  const marks = [];
  for (let k = Math.ceil((goalKg + 5) / 10) * 10; k <= startKg; k += 10) marks.push(k);
  const grid = marks.map((k) => `
    <line class="grid" x1="${L}" x2="${W - R}" y1="${y(k)}" y2="${y(k)}"/>
    <text class="axis-text" x="${L - 6}" y="${y(k) + 4}" text-anchor="end">${k}</text>`).join('');

  const ticks = [0, 26, 52, 78].filter((w) => w <= maxW).map((w, i) => {
    const iso = new Date(utcDate(start).getTime() + w * 7 * DAY_MS).toISOString().slice(0, 10);
    const anchor = i === 0 ? 'start' : (x(w) > W - R - 20 ? 'end' : 'middle');
    return `<text class="axis-text" x="${x(w)}" y="${H - 8}" text-anchor="${anchor}">${fmtDate(iso, { month: 'short', year: '2-digit' })}</text>`;
  }).join('');

  const dots = pts.map((p) => `<circle class="me-dot" cx="${x(p.w).toFixed(1)}" cy="${y(p.kg).toFixed(1)}" r="4">
      <title>${fmtDate(p.date, { day: 'numeric', month: 'short', year: 'numeric' })}: ${fmtKg(p.kg)}</title>
    </circle>`).join('');

  const label = `Gewichtsverlauf: Plankurve von ${startKg} auf ${goalKg} kg${pts.length ? `, dazu ${pts.length} eigene Einträge` : ''}`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">
    ${grid}
    <line class="goal" x1="${L}" x2="${W - R}" y1="${y(goalKg)}" y2="${y(goalKg)}"/>
    <text class="axis-text" x="${L - 6}" y="${y(goalKg) + 4}" text-anchor="end">${goalKg}</text>
    <path class="slow" d="${curve(C.slowCurve)}"/>
    <path class="plan" d="${curve(C.planCurve)}"/>
    ${pts.length > 1 ? `<path class="me-line" d="${line(pts.map((p) => [p.w, p.kg]))}"/>` : ''}
    ${dots}
    ${ticks}
  </svg>`;
}

function renderList() {
  const list = $('#log-list');
  if (!entries.length) {
    list.innerHTML = '<li class="empty">Hier erscheinen deine Wiegungen.</li>';
    return;
  }
  list.innerHTML = [...entries].reverse().map((e) => `<li>
    <span class="log-date">${fmtDate(e.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>
    <span class="log-kg">${fmtKg(e.kg)}</span>
    <button type="button" class="link-btn" data-del="${e.date}">Löschen</button>
  </li>`).join('');
}

function renderStages() {
  const current = goalReached() ? null : currentStage().kcal;
  $('#stage-table').innerHTML = `<ul class="stage-rows">${C.stages.map((s) => `
    <li class="${s.kcal === current ? 'current' : ''}">
      <span class="stage-range">${s.from} bis ${s.to} kg${s.kcal === current ? ' <span class="pill">aktuell</span>' : ''}</span>
      <span class="stage-kcal">${fmtKcal(s.kcal)}</span>
      <span class="stage-tempo">${esc(s.tempo)}</span>
    </li>`).join('')}</ul>`;
}

// Körperdaten und Berechnung: Startwerte aus dem Profil, aktuelle Werte aus der letzten Wiegung.
function renderProfile() {
  const p = C.profile;
  const l = latest();
  const person = { heightCm: p.heightCm, age: p.age, sex: p.sex };
  const startBmr = bmr({ kg: p.startKg, ...person });
  const startUse = startBmr * p.pal;
  const rows = [
    ['Größe', `${p.heightCm} cm`],
    ['Alter', `${p.age} Jahre`],
    ['Start', `${p.startKg} kg, BMI ${nf1.format(bmi(p.startKg, p.heightCm))}`],
    ['Ziel', `${p.goalKg} kg, BMI ${nf1.format(bmi(p.goalKg, p.heightCm))}`],
    ['Grundumsatz zum Start', fmtKcal(Math.round(startBmr))],
    ['Verbrauch zum Start', `rund ${fmtKcal(round10(startUse))} (${esc(p.palNote)}, Faktor ${nf2.format(p.pal)})`],
    ['Defizit zum Start', `rund ${fmtKcal(round10(startUse - C.stages[0].kcal))}`],
    ['Eiweißziel', `${proteinText()} pro Tag`],
    ['Erhaltung im Ziel', `rund ${fmtKcal(p.maintenanceKcal)}`],
  ];
  let now = '';
  if (l) {
    const use = bmr({ kg: l.kg, ...person }) * p.pal;
    const nowRows = [
      ['BMI heute', nf1.format(bmi(l.kg, p.heightCm))],
      ['Verbrauch heute', `rund ${fmtKcal(round10(use))}`],
    ];
    if (!goalReached()) nowRows.push(['Defizit heute', `rund ${fmtKcal(round10(use - currentStage().kcal))}`]);
    now = `<dl class="facts facts-now">${nowRows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  }
  $('#profile-box').innerHTML = `${now}
    <dl class="facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    <p class="small">${esc(C.texts.numbersNote)}</p>`;
  $('#stage-note').textContent = `Das Eiweißziel bleibt in allen Stufen bei ${proteinText()} pro Tag.`;
}

function renderDynamic() {
  $('#stage-chip').textContent = goalReached() ? 'Ziel erreicht' : fmtKcal(currentStage().kcal);
  renderHeute();
  renderStatus();
  $('#log-chart').innerHTML = chartSvg();
  renderList();
  renderStages();
  renderProfile();
}

function renderStatic() {
  renderWoche();
  renderRezepte();
  renderRegeln();
  $('#source-list').innerHTML = C.sources.map((s) => (
    `<li><a href="${esc(s.url)}" rel="noopener">${esc(s.label)}</a></li>`
  )).join('');
}

// ---------- Eingaben ----------

function setMsg(el, text, isError = false) {
  el.textContent = text;
  el.classList.toggle('error', isError);
}

async function commit(msgEl, okText) {
  const saved = await saveEntries();
  renderDynamic();
  setMsg(
    msgEl,
    saved ? okText : `${okText} Der Browser blockiert aber den Speicher: Nach dem Schließen ist der Eintrag weg.`,
    !saved,
  );
}

function initForm() {
  const form = $('#log-form');
  const dateEl = $('#log-date');
  const kgEl = $('#log-kg');
  const msg = $('#log-msg');
  dateEl.value = todayIso();
  dateEl.max = todayIso();

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const date = dateEl.value;
    const kg = parseKg(kgEl.value);
    if (!sanitizeEntries([{ date, kg: 100 }]).length) {
      setMsg(msg, 'Bitte ein Datum wählen.', true);
      dateEl.focus();
      return;
    }
    if (date > todayIso()) {
      setMsg(msg, 'Das Datum liegt in der Zukunft.', true);
      dateEl.focus();
      return;
    }
    if (kg === null) {
      setMsg(msg, 'Bitte ein Gewicht zwischen 40 und 300 kg eingeben, zum Beispiel 98,4.', true);
      kgEl.focus();
      return;
    }
    entries = upsertEntry(entries, { date, kg });
    kgEl.value = '';
    commit(msg, `Gespeichert: ${fmtKg(kg)} am ${fmtDate(date, { day: 'numeric', month: 'long' })}.`);
  });

  $('#log-list').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-del]');
    if (!btn) return;
    if (btn.dataset.armed) {
      entries = removeEntry(entries, btn.dataset.del);
      commit(msg, 'Eintrag gelöscht.');
      return;
    }
    btn.dataset.armed = '1';
    btn.textContent = 'Wirklich löschen';
    setTimeout(() => {
      if (!btn.isConnected) return;
      delete btn.dataset.armed;
      btn.textContent = 'Löschen';
    }, 4000);
  });
}

function initBackup() {
  const msg = $('#backup-msg');

  $('#export-btn').addEventListener('click', () => {
    if (!entries.length) {
      setMsg(msg, 'Es gibt noch keine Einträge zum Sichern.', true);
      return;
    }
    const blob = new Blob([JSON.stringify({ app: 'plan-99', entries }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `plan-99-gewicht-${todayIso()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setMsg(msg, `${entries.length} Einträge als unverschlüsselte Datei gesichert.`);
  });

  $('#import-file').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    let incoming = [];
    try {
      const data = JSON.parse(await file.text());
      incoming = sanitizeEntries(Array.isArray(data) ? data : data?.entries);
    } catch {
      incoming = [];
    }
    if (!incoming.length) {
      setMsg(msg, 'Die Datei enthält keine gültigen Einträge.', true);
      return;
    }
    entries = incoming.reduce(upsertEntry, entries);
    commit(msg, `${incoming.length} Einträge geladen.`);
  });
}

// ---------- Navigation ----------

function route() {
  if (!C) return;
  const hash = decodeURIComponent(location.hash.slice(1));
  let view = VIEWS.includes(hash) ? hash : null;
  let recipeId = null;
  if (!view && hash.startsWith('rezept-') && recipeById.has(hash.slice(7))) {
    view = 'rezepte';
    recipeId = hash.slice(7);
  }
  view ??= 'heute';
  for (const v of VIEWS) $(`#view-${v}`).hidden = v !== view;
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.dataset.tab === view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = TITLES[view] ? `${TITLES[view]} | Plan 99` : 'Plan 99';
  if (recipeId) {
    const el = document.getElementById(`rezept-${recipeId}`);
    el.open = true;
    el.scrollIntoView({ block: 'start' });
  } else {
    window.scrollTo(0, 0);
  }
}

// ---------- Anmeldung ----------

function showLock(text = '', isError = false) {
  document.body.classList.add('locked');
  document.body.classList.remove('booting');
  setMsg($('#lock-msg'), text, isError);
}

function initLock() {
  const form = $('#lock-form');
  const userEl = $('#lock-user');
  const passEl = $('#lock-pass');
  const btn = $('#lock-btn');
  const msg = $('#lock-msg');

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!sealed) {
      setMsg(msg, 'Die Inhalte sind noch nicht geladen. Lade die Seite neu.', true);
      return;
    }
    if (!userEl.value.trim() || !passEl.value) {
      setMsg(msg, 'Bitte Benutzername und Passwort eingeben.', true);
      return;
    }
    btn.disabled = true;
    setMsg(msg, 'Entsperre …');
    try {
      const opened = await openContent(userEl.value, passEl.value, sealed);
      C = opened.content;
      key = opened.key;
    } catch {
      setMsg(msg, 'Benutzername oder Passwort stimmt nicht.', true);
      btn.disabled = false;
      passEl.select();
      return;
    }
    const remember = $('#lock-remember').checked;
    await (remember ? keyStore.set(key) : keyStore.clear()).catch(() => {});
    passEl.value = '';
    btn.disabled = false;
    setMsg(msg, '');
    await start();
  });
}

function initLogout() {
  $('#logout-btn').addEventListener('click', async () => {
    await keyStore.clear().catch(() => {});
    location.hash = '';
    location.reload();
  });
}

// ---------- Installation und Offline ----------

function initInstall() {
  const btn = $('#install-btn');
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let deferred = null;
  const reveal = () => { if (!standalone) btn.hidden = false; };

  // Web Install API, wo vorhanden; sonst das eingefangene beforeinstallprompt.
  if ('install' in navigator) reveal();
  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferred = ev;
    reveal();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    btn.hidden = true;
  });
  btn.addEventListener('click', async () => {
    if ('install' in navigator) {
      try {
        await navigator.install();
        btn.hidden = true;
      } catch { /* abgebrochen: Knopf bleibt */ }
      return;
    }
    const ev = deferred;
    if (!ev) return;
    deferred = null;
    btn.hidden = true;
    ev.prompt();
    await ev.userChoice.catch(() => {});
  });
}

function initServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// ---------- Start ----------

async function start() {
  recipeById = new Map(C.recipes.map((r) => [r.id, r]));
  ({ list: entries, stale: entriesStale } = await loadEntries());
  renderStatic();
  renderDynamic();
  if (!started) {
    started = true;
    initForm();
    initBackup();
    initLogout();
    window.addEventListener('hashchange', route);

    // Nach Mitternacht oder beim Zurückkehren in die App den Tag neu zeichnen.
    let renderedDay = todayIso();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && renderedDay !== todayIso()) {
        renderedDay = todayIso();
        $('#log-date').value = renderedDay;
        $('#log-date').max = renderedDay;
        renderWoche();
        renderDynamic();
      }
    });
  }
  document.body.classList.remove('locked', 'booting');
  route();
}

async function boot() {
  initServiceWorker();
  initInstall();
  initLock();
  try {
    const res = await fetch('content.enc.json');
    if (!res.ok) throw new Error(String(res.status));
    sealed = await res.json();
  } catch {
    showLock('Die Inhalte konnten nicht geladen werden. Prüf die Verbindung und lade die Seite neu.', true);
    return;
  }
  // Angemeldet geblieben? Dann mit dem gespeicherten Schlüssel öffnen.
  const remembered = await keyStore.get().catch(() => null);
  if (remembered) {
    try {
      C = await decryptJson(remembered, sealed);
      key = remembered;
      await start();
      return;
    } catch {
      await keyStore.clear().catch(() => {}); // Zugangsdaten wurden geändert
    }
  }
  showLock();
}

boot();
