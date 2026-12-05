#!/usr/bin/env node
// Entschlüsselt content.enc.json nach private/content.json (steht in .gitignore).
// Aufruf: npm run decrypt   (Zugangsdaten per Abfrage oder PLAN99_USER / PLAN99_PASS)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { openContent } from '../js/vault.js';
import { askCredentials } from './credentials.mjs';

const root = new URL('../', import.meta.url);
const sealed = JSON.parse(await readFile(new URL('content.enc.json', root), 'utf8'));
const { user, pass } = await askCredentials();

let content;
try {
  ({ content } = await openContent(user, pass, sealed));
} catch {
  console.error('Benutzername oder Passwort stimmt nicht.');
  process.exit(1);
}

await mkdir(new URL('private/', root), { recursive: true });
await writeFile(new URL('private/content.json', root), `${JSON.stringify(content, null, 2)}\n`);
console.log('private/content.json geschrieben. Die Datei bleibt lokal und wird nicht committet.');
