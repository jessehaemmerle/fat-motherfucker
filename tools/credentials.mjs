// Zugangsdaten aus der Umgebung (PLAN99_USER, PLAN99_PASS) oder per Abfrage.
import { createInterface } from 'node:readline/promises';

export async function askCredentials() {
  let { PLAN99_USER: user, PLAN99_PASS: pass } = process.env;
  if (user && pass) return { user, pass };
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    user ||= await rl.question('Benutzername: ');
    pass ||= await rl.question('Passwort (wird beim Tippen angezeigt): ');
  } finally {
    rl.close();
  }
  return { user, pass };
}
