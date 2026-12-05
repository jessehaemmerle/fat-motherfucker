# Plan 99: privater Plan als PWA (Design)

Stand: 2026-12-05

## Absicht

Ein persönlicher Plan soll als App am Handy liegen und nur für seinen
Besitzer lesbar sein, obwohl Repo und Seite öffentlich sind.

## Ziele

- Installierbare PWA, die offline startet.
- Fünf Bereiche: Heute, Woche, Rezepte, Regeln, Verlauf.
- Gewicht eintragen und mit der Plankurve vergleichen; die App leitet daraus
  die aktuelle Stufe ab und zeigt Körperdaten samt Berechnung.
- Anmeldung mit Benutzername und Passwort.
- Deployment über GitHub Pages in diesem Repo, ohne Build-Schritt.

## Nicht-Ziele

- Kein Server, kein Konto, keine Synchronisierung zwischen Geräten.
- Kein Kalorien-Tracking, kein Abhaken von Mahlzeiten.

## Anti-Ziele

- Kein Klartext im Repo: weder Inhalte noch persönliche Zahlen, auch nicht in
  Tests, Doku oder Git-Historie.
- Kein Schein-Login: Eine Passwortabfrage, hinter der der Inhalt lesbar im
  Quelltext liegt, ist ausgeschlossen.
- Die App darf ohne Speicherzugriff nicht kaputtgehen.

## Rahmenbedingungen

- GitHub Pages liefert nur statische Dateien aus und kennt keinen
  serverseitigen Login.
- Auslieferung unter einem Unterpfad: alle Pfade relativ.
- Keine Laufzeit-Abhängigkeiten, keine externen Requests.

## Ansätze

1. **Inhalt verschlüsseln, im Browser entschlüsseln (gewählt).** Der Schlüssel
   entsteht per PBKDF2 aus Benutzername und Passwort, verschlüsselt wird mit
   AES-GCM. Bleibt auf GitHub Pages, funktioniert offline. Der Geheimtext ist
   öffentlich, also hängt alles an einem starken Passwort.
2. Eigener Server mit HTTP Basic Auth. Echter Login, Repo kann privat sein,
   braucht aber Server-Betrieb und ein eigenes Deployment.
3. Passwortabfrage nur in JavaScript. Kein Schutz, verworfen.

## Entscheidungen

- Vom Besitzer: verschlüsselt auf GitHub Pages; Körperdaten und Berechnung in
  der App; Zugangsdaten werden erzeugt und lassen sich per Skript ändern.
- Vom Bau: PBKDF2-HMAC-SHA-256 mit 600.000 Runden, AES-256-GCM; Benutzername
  geht in die Schlüsselableitung ein; „Angemeldet bleiben“ speichert den nicht
  exportierbaren Schlüssel in IndexedDB; Gewichtseinträge liegen mit demselben
  Schlüssel verschlüsselt in `localStorage`; die Logik in `js/plan.js` enthält
  keine Plan-Zahlen; Tests arbeiten mit neutralen Beispielwerten.

## Dem Bau überlassen

Dateischnitt, Diagramm-Details, Cache-Strategie des Service Workers.
