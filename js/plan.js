// Reine Plan-Logik: keine DOM- und keine Speicherzugriffe, keine Plan-Zahlen.
// Alle Werte (Stufen, Marken, Kurven) kommen aus dem entschlüsselten Inhalt.

const DAY_MS = 86400000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// stages: absteigend sortiert, je { from, to, kcal, budget }.
export function stageFor(kg, stages) {
  const w = Number.isFinite(kg) ? kg : stages[0].from;
  return stages.find((s) => w >= s.to) ?? stages.at(-1);
}

export function budgetFor(stage, labels) {
  return stage.budget.map((kcal, i) => ({ label: labels[i], kcal }));
}

export function parseKg(text) {
  const s = String(text ?? '').trim().replace(',', '.');
  if (!/^\d{2,3}(\.\d{1,2})?$/.test(s)) return null;
  const kg = Math.round(Number(s) * 10) / 10;
  return kg >= 40 && kg <= 300 ? kg : null;
}

function toUtc(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function isValidDate(iso) {
  if (typeof iso !== 'string' || !ISO_DATE.test(iso)) return false;
  return new Date(toUtc(iso)).toISOString().slice(0, 10) === iso;
}

function isValidEntry(e) {
  return Boolean(e) && isValidDate(e.date)
    && typeof e.kg === 'number' && Number.isFinite(e.kg) && e.kg >= 40 && e.kg <= 300;
}

function byDate(a, b) {
  return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
}

export function upsertEntry(entries, entry) {
  const rest = entries.filter((e) => e.date !== entry.date);
  return [...rest, { date: entry.date, kg: entry.kg }].sort(byDate);
}

export function removeEntry(entries, date) {
  return entries.filter((e) => e.date !== date);
}

export function sanitizeEntries(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isValidEntry).reduce(upsertEntry, []);
}

export function weeksBetween(isoA, isoB) {
  return (toUtc(isoB) - toUtc(isoA)) / (7 * DAY_MS);
}

export function planKgAt(week, curve) {
  if (week <= 0) return curve[0];
  const last = curve.length - 1;
  if (week >= last) return curve[last];
  const i = Math.floor(week);
  return curve[i] + (curve[i + 1] - curve[i]) * (week - i);
}

export function nextMilestone(kg, milestones) {
  return milestones.find((m) => m.kg < kg) ?? null;
}

export function progress(kg, startKg, goalKg) {
  const p = (startKg - kg) / (startKg - goalKg);
  return Math.min(1, Math.max(0, p));
}

// Mittleres Tempo in kg pro Woche (positiv = Abnahme) aus den Einträgen der
// letzten 28 Tage; null, solange weniger als 14 Tage dazwischen liegen.
export function weeklyRate(entries, todayIso) {
  const end = toUtc(todayIso);
  const recent = entries.filter((e) => {
    const t = toUtc(e.date);
    return t <= end && t >= end - 28 * DAY_MS;
  });
  if (recent.length < 2) return null;
  const first = recent[0];
  const latest = recent.at(-1);
  const weeks = weeksBetween(first.date, latest.date);
  if (weeks < 2) return null;
  return (first.kg - latest.kg) / weeks;
}

export function adviceFor(rate) {
  if (rate === null || !Number.isFinite(rate)) return null;
  if (rate < 0.4) return 'slow';
  if (rate > 1.2) return 'fast';
  return 'ok';
}

export function bmi(kg, heightCm) {
  const m = heightCm / 100;
  return kg / (m * m);
}

// Grundumsatz nach Mifflin-St-Jeor in kcal pro Tag.
export function bmr({ kg, heightCm, age, sex }) {
  return 10 * kg + 6.25 * heightCm - 5 * age + (sex === 'f' ? -161 : 5);
}

// Prüft den Inhalt vor dem Verschlüsseln. Liefert eine Liste von Befunden.
export function validateContent(c) {
  const problems = [];
  const stages = c.stages ?? [];
  for (const s of stages) {
    const sum = (s.budget ?? []).reduce((a, b) => a + b, 0);
    if (sum !== s.kcal) problems.push(`Stufe ${s.kcal} kcal: Budget ergibt ${sum}.`);
    if ((s.budget ?? []).length !== (c.budgetLabels ?? []).length) problems.push(`Stufe ${s.kcal} kcal: Budget und Namen passen nicht zusammen.`);
  }
  if (!stages.length) problems.push('Keine Stufen vorhanden.');

  const known = new Set([...(c.recipes ?? []).map((r) => r.id), ...Object.keys(c.fixedMeals ?? {})]);
  if ((c.week ?? []).length !== 7) problems.push(`Die Woche hat ${(c.week ?? []).length} statt 7 Tage.`);
  for (const d of c.week ?? []) {
    for (const id of [d.mittag, ...(d.abend ?? []), d.nachtisch]) {
      if (!known.has(id)) problems.push(`${d.day}: Mahlzeit "${id}" gibt es nicht.`);
    }
  }

  const { startKg, goalKg } = c.profile ?? {};
  for (const name of ['planCurve', 'slowCurve']) {
    const curve = c[name] ?? [];
    if (curve[0] !== startKg || curve.at(-1) !== goalKg) problems.push(`${name} läuft nicht von ${startKg} bis ${goalKg} kg.`);
  }
  return problems;
}
