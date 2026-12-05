#!/usr/bin/env node
// Verschlüsselt private/content.json nach content.enc.json.
// Aufruf: npm run encrypt   (Zugangsdaten per Abfrage oder PLAN99_USER / PLAN99_PASS)
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { sealContent } from '../js/vault.js';
import { validateContent } from '../js/plan.js';
import { askCredentials } from './credentials.mjs';

const root = new URL('../', import.meta.url);
const source = process.argv[2] ?? fileURLToPath(new URL('private/content.json', root));

const content = JSON.parse(await readFile(source, 'utf8'));
const problems = validateContent(content);
if (problems.length) {
  console.error(`Inhalt nicht stimmig:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}

const { user, pass } = await askCredentials();
// Der Geheimtext ist öffentlich und lässt sich offline durchprobieren:
// Nur ein langes Passwort schützt.
if (pass.trim().length < 16) {
  console.error('Das Passwort ist zu kurz. Nimm mindestens 16 Zeichen, besser eine Passphrase aus 5 bis 6 Wörtern.');
  process.exit(1);
}

const sealed = await sealContent(user, pass, content);
await writeFile(new URL('content.enc.json', root), `${JSON.stringify(sealed)}\n`);
console.log(`content.enc.json geschrieben (${sealed.ct.length} Zeichen Geheimtext, ${sealed.iter} PBKDF2-Runden).`);
