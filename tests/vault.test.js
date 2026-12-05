import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sealContent, openContent, encryptJson, decryptJson } from '../js/vault.js';

const ITER = 1000; // nur im Test so niedrig, damit er schnell läuft
const content = { hello: 'Grüße', list: [1, 2, 3] };

test('sealContent/openContent: richtige Zugangsdaten liefern den Inhalt zurück', async () => {
  const sealed = await sealContent('anna', 'korrekt-pferd-batterie', content, ITER);
  assert.deepEqual(Object.keys(sealed).sort(), ['ct', 'iter', 'iv', 'kdf', 'salt', 'v']);
  assert.ok(!JSON.stringify(sealed).includes('Grüße'));
  const opened = await openContent('anna', 'korrekt-pferd-batterie', sealed);
  assert.deepEqual(opened.content, content);
});

test('openContent: falsches Passwort oder falscher Benutzer wird abgewiesen', async () => {
  const sealed = await sealContent('anna', 'korrekt-pferd-batterie', content, ITER);
  await assert.rejects(openContent('anna', 'korrekt-pferd-batteriE', sealed));
  await assert.rejects(openContent('berta', 'korrekt-pferd-batterie', sealed));
  await assert.rejects(openContent('', '', sealed));
});

test('openContent: Benutzername ohne Groß/Klein und Leerraum, Passwort ohne Rand-Leerraum', async () => {
  const sealed = await sealContent('Anna', 'korrekt-pferd-batterie', content, ITER);
  const opened = await openContent('  anna ', ' korrekt-pferd-batterie\n', sealed);
  assert.deepEqual(opened.content, content);
});

test('sealContent: jede Verschlüsselung nutzt neues Salz und neuen IV', async () => {
  const a = await sealContent('anna', 'pw', content, ITER);
  const b = await sealContent('anna', 'pw', content, ITER);
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ct, b.ct);
});

test('decryptJson: veränderter Geheimtext wird erkannt', async () => {
  const sealed = await sealContent('anna', 'pw', content, ITER);
  const { key } = await openContent('anna', 'pw', sealed);
  const box = await encryptJson(key, { kg: 100 });
  assert.deepEqual(await decryptJson(key, box), { kg: 100 });
  const flipped = (box.ct[0] === 'A' ? 'B' : 'A') + box.ct.slice(1);
  await assert.rejects(decryptJson(key, { ...box, ct: flipped }));
});
