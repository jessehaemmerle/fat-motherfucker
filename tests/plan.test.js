import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stageFor, budgetFor, parseKg, upsertEntry, removeEntry, sanitizeEntries,
  weeksBetween, planKgAt, nextMilestone, progress, weeklyRate, adviceFor,
  bmi, bmr, validateContent,
} from '../js/plan.js';

// Neutrale Beispielwerte: Die echten Plan-Zahlen liegen nur verschlüsselt vor.
const stages = [
  { from: 100, to: 90, kcal: 2000, budget: [800, 800, 200, 200] },
  { from: 90, to: 85, kcal: 1900, budget: [800, 800, 200, 100] },
  { from: 85, to: 80, kcal: 1800, budget: [700, 800, 200, 100] },
];
const labels = ['Mittag', 'Abend', 'Nachtisch', 'Puffer'];
const milestones = [{ kg: 95, label: 'a' }, { kg: 90, label: 'b' }, { kg: 80, label: 'Ziel' }];

test('stageFor: Stufe wechselt genau an der unteren Grenze', () => {
  assert.equal(stageFor(100, stages).kcal, 2000);
  assert.equal(stageFor(90, stages).kcal, 2000);
  assert.equal(stageFor(89.9, stages).kcal, 1900);
  assert.equal(stageFor(85, stages).kcal, 1900);
  assert.equal(stageFor(84.9, stages).kcal, 1800);
  assert.equal(stageFor(80, stages).kcal, 1800);
});

test('stageFor: Werte außerhalb des Plans bleiben in den Grenzen', () => {
  assert.equal(stageFor(120, stages).kcal, 2000);
  assert.equal(stageFor(70, stages).kcal, 1800);
  assert.equal(stageFor(NaN, stages).kcal, 2000);
});

test('budgetFor: Teile tragen Namen und ergeben das Tagesziel', () => {
  for (const s of stages) {
    const parts = budgetFor(s, labels);
    assert.equal(parts.reduce((sum, p) => sum + p.kcal, 0), s.kcal);
    assert.deepEqual(parts.map((p) => p.label), labels);
  }
});

test('parseKg: Komma und Punkt, Grenzen 40 bis 300', () => {
  assert.equal(parseKg('131,4'), 131.4);
  assert.equal(parseKg('131.4'), 131.4);
  assert.equal(parseKg(' 131 '), 131);
  assert.equal(parseKg('131,44'), 131.4);
  assert.equal(parseKg('abc'), null);
  assert.equal(parseKg(''), null);
  assert.equal(parseKg('39'), null);
  assert.equal(parseKg('301'), null);
  assert.equal(parseKg('13 1'), null);
});

test('upsertEntry: ein Eintrag pro Tag, sortiert nach Datum', () => {
  let e = upsertEntry([], { date: '2026-12-14', kg: 98.2 });
  e = upsertEntry(e, { date: '2026-12-07', kg: 100 });
  e = upsertEntry(e, { date: '2026-12-14', kg: 97.9 });
  assert.deepEqual(e, [
    { date: '2026-12-07', kg: 100 },
    { date: '2026-12-14', kg: 97.9 },
  ]);
  assert.deepEqual(removeEntry(e, '2026-12-07'), [{ date: '2026-12-14', kg: 97.9 }]);
});

test('sanitizeEntries: defekte Daten ergeben ein leeres oder bereinigtes Log', () => {
  assert.deepEqual(sanitizeEntries(null), []);
  assert.deepEqual(sanitizeEntries('kaputt'), []);
  assert.deepEqual(sanitizeEntries({ a: 1 }), []);
  assert.deepEqual(
    sanitizeEntries([
      { date: '2026-12-14', kg: 98 },
      { date: 'gestern', kg: 98 },
      { date: '2026-12-07', kg: '100' },
      { date: '2026-12-08', kg: 1400 },
      null,
      { date: '2026-12-14', kg: 97.5 },
    ]),
    [{ date: '2026-12-14', kg: 97.5 }],
  );
});

test('weeksBetween: zählt Wochen zwischen zwei Tagen', () => {
  assert.equal(weeksBetween('2026-12-07', '2026-12-07'), 0);
  assert.equal(weeksBetween('2026-12-07', '2026-12-21'), 2);
  assert.equal(weeksBetween('2026-12-07', '2027-03-08'), 13);
});

test('planKgAt: interpoliert und klemmt an den Enden', () => {
  const curve = [100, 99, 97];
  assert.equal(planKgAt(0, curve), 100);
  assert.equal(planKgAt(0.5, curve), 99.5);
  assert.equal(planKgAt(1.5, curve), 98);
  assert.equal(planKgAt(-3, curve), 100);
  assert.equal(planKgAt(40, curve), 97);
});

test('nextMilestone: nächste Marke unter dem aktuellen Gewicht', () => {
  assert.equal(nextMilestone(100, milestones).kg, 95);
  assert.equal(nextMilestone(95, milestones).kg, 90);
  assert.equal(nextMilestone(90.1, milestones).kg, 90);
  assert.equal(nextMilestone(80, milestones), null);
  assert.equal(nextMilestone(75, milestones), null);
});

test('progress: Anteil der Strecke von Start bis Ziel, geklemmt', () => {
  assert.equal(progress(100, 100, 80), 0);
  assert.equal(progress(80, 100, 80), 1);
  assert.equal(progress(110, 100, 80), 0);
  assert.equal(progress(70, 100, 80), 1);
  assert.equal(progress(90, 100, 80), 0.5);
});

test('weeklyRate: braucht 14 Tage Spanne in den letzten 28 Tagen', () => {
  const today = '2027-01-11';
  assert.equal(weeklyRate([], today), null);
  assert.equal(weeklyRate([{ date: '2027-01-04', kg: 96 }, { date: '2027-01-11', kg: 95.2 }], today), null);
  const rate = weeklyRate([
    { date: '2026-11-01', kg: 110 },
    { date: '2026-12-21', kg: 97.6 },
    { date: '2027-01-04', kg: 96 },
    { date: '2027-01-11', kg: 95.2 },
  ], today);
  assert.ok(Math.abs(rate - 0.8) < 1e-9);
});

test('adviceFor: unter 0,4 zu langsam, über 1,2 zu schnell', () => {
  assert.equal(adviceFor(null), null);
  assert.equal(adviceFor(0.39), 'slow');
  assert.equal(adviceFor(-0.2), 'slow');
  assert.equal(adviceFor(0.4), 'ok');
  assert.equal(adviceFor(1.2), 'ok');
  assert.equal(adviceFor(1.21), 'fast');
});

test('bmi und bmr: Formeln mit Beispielwerten', () => {
  assert.ok(Math.abs(bmi(81, 180) - 25) < 1e-9);
  assert.equal(bmr({ kg: 80, heightCm: 180, age: 30, sex: 'm' }), 1780);
  assert.equal(bmr({ kg: 80, heightCm: 180, age: 30, sex: 'f' }), 1614);
});

test('validateContent: stimmiger Inhalt ohne Befund, Fehler werden benannt', () => {
  const good = {
    profile: { startKg: 100, goalKg: 80 },
    stages,
    budgetLabels: labels,
    milestones,
    planCurve: [100, 90, 80],
    slowCurve: [100, 95, 90, 80],
    recipes: [{ id: 'suppe', name: 'Suppe', kcal: 500, protein: 30, ingredients: [], steps: '' }],
    fixedMeals: { imbiss: { name: 'Imbiss', kcal: 800 } },
    week: Array.from({ length: 7 }, () => ({ day: 'Tag', mittag: 'imbiss', abend: ['suppe'], nachtisch: 'suppe' })),
  };
  assert.deepEqual(validateContent(good), []);

  const badBudget = structuredClone(good);
  badBudget.stages[0].budget = [800, 800, 200, 100];
  assert.equal(validateContent(badBudget).length, 1);

  const badRef = structuredClone(good);
  badRef.week[2].abend = ['gibtsnicht'];
  assert.match(validateContent(badRef)[0], /gibtsnicht/);

  const badWeek = structuredClone(good);
  badWeek.week.pop();
  assert.ok(validateContent(badWeek).length >= 1);

  const badCurve = structuredClone(good);
  badCurve.planCurve = [99, 80];
  assert.ok(validateContent(badCurve).length >= 1);
});
