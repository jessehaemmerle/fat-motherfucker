# Plan 99

Privater Plan als installierbare Web-App (PWA). Die Inhalte liegen
ausschließlich verschlüsselt im Repo und werden erst nach der Anmeldung im
Browser entschlüsselt. Statische Dateien ohne Build-Schritt, ausgeliefert über
GitHub Pages.

## So funktioniert der Schutz

GitHub Pages kennt keinen serverseitigen Login. Deshalb ist nicht die Seite
gesperrt, sondern der Inhalt verschlüsselt:

- `content.enc.json` enthält den gesamten Plan samt persönlichen Daten als
  Geheimtext (AES-256-GCM).
- Der Schlüssel entsteht aus Benutzername und Passwort (PBKDF2-HMAC-SHA-256,
  600.000 Runden). Ohne beide lässt sich nichts lesen.
- Der Rest des Repos ist nur die leere Hülle der App: Oberfläche, Logik,
  Service Worker.

Grenzen, die man kennen sollte:

- Jeder kann den Geheimtext herunterladen und Passwörter offline
  durchprobieren. Der Schutz ist so stark wie das Passwort: mindestens 16
  Zeichen, besser eine Passphrase aus 5 bis 6 zufälligen Wörtern.
- „Angemeldet bleiben“ legt den Schlüssel nicht exportierbar im Browser ab. Wer
  das entsperrte Gerät in der Hand hat, kann die App öffnen.
- Die Gewichtseinträge liegen verschlüsselt im Browser des Geräts. Die
  Sicherungsdatei aus der App ist unverschlüsselt.

## Inhalt oder Zugangsdaten ändern

```sh
npm run decrypt   # fragt Benutzer und Passwort, schreibt private/content.json
# private/content.json bearbeiten
npm run encrypt   # prüft den Inhalt, schreibt content.enc.json
git add content.enc.json && git commit -m "Inhalt aktualisiert" && git push
```

Neue Zugangsdaten: `npm run decrypt` mit den alten, `npm run encrypt` mit den
neuen. Vorher in der App unter Verlauf die Einträge als Datei sichern, denn
sie sind mit den alten Zugangsdaten verschlüsselt.

`private/` steht in `.gitignore`. Klartext gehört nie ins Repo.

## Aufbau

| Datei | Aufgabe |
| --- | --- |
| `index.html`, `styles.css` | Gerüst, Anmeldung, Gestaltung |
| `content.enc.json` | verschlüsselter Inhalt |
| `js/vault.js` | Schlüsselableitung, Ver- und Entschlüsselung |
| `js/plan.js` | Logik ohne DOM und ohne Plan-Zahlen |
| `js/app.js` | Anmeldung, Anzeige, Navigation, Speicher, Diagramm |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline-Betrieb und Installation |
| `tools/` | `encrypt.mjs`, `decrypt.mjs` |
| `tests/` | Tests für `js/plan.js` und `js/vault.js` |

## Lokal starten und testen

```sh
npm start        # http://localhost:8080
npm test         # node --test, keine Abhängigkeiten
```

Service Worker und WebCrypto laufen nur über HTTPS oder `localhost`.

## Deployment

Jeder Push auf `main` startet `.github/workflows/pages.yml`: Tests, dann
Deployment der App-Dateien auf GitHub Pages. Dafür muss unter
*Settings > Pages > Source* „GitHub Actions“ gewählt sein.

## Hinweise

- Die Seite trägt `noindex`.
- Der Service Worker antwortet aus dem Cache und aktualisiert im Hintergrund.
  Eine neue Version erscheint beim zweiten Öffnen nach dem Deployment.
- Bei einem Umzug auf einen anderen Pfad `id` in `manifest.webmanifest` anpassen.
- Schrift: Bricolage Grotesque, SIL Open Font License (`fonts/OFL.txt`).
