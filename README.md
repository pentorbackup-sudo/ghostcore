# Ghost Core – Desktop-App

Ghost Core ist eine Windows-App auf Electron-Basis. Beim Start liest ein lokaler Windows-Systemscan ausgewählte Systemdaten und Einstellungen aus. Die Tweaking-Seiten zeigen erkannte Zustände und Vorschläge, ändern aber noch keine Windows-Einstellungen.

## Start und Build

1. Node.js (LTS) installieren.
2. `Start.bat` starten. Beim ersten Start werden die Pakete installiert.
3. Für eine EXE `Build-EXE.bat` starten. Die Dateien landen in `dist/`.

## Lokaler Systemscan

Nach der Anmeldung lädt Ghost Core zuerst das zuletzt gespeicherte Scan-Ergebnis. Nur wenn noch keines vorhanden ist, startet automatisch ein erster Scan. Weitere Prüfungen lassen sich im Dashboard, auf der Systemseite oder der Tweak-Statusseite auslösen. Der Scan liest unter anderem Windows-/Hardwareinformationen, freien Arbeitsspeicher und Systemspeicher, Autostart-Anzahl sowie ausgewählte Registry-Werte und Windows-Dienste. Es werden keine Dateien durchsucht, Einstellungen verändert oder Scan-Ergebnisse an Supabase bzw. einen anderen Server gesendet.

Das Dashboard fasst Score, erkannte Hardware, Speicher, Uptime, laufende Prozesse, ausstehende Neustarts und Autostartprogramme zusammen und priorisiert Probleme mit konkreten manuellen Handlungsvorschlägen. Die CPU-Auslastung wird als Momentaufnahme angezeigt und nicht in den Score eingerechnet. Der Fortschritt wird während der lokalen Prüfung angezeigt. Je nach System dauert der Scan typischerweise zehn bis zwanzig Sekunden.

Der System-Score ist eine Heuristik aus freiem RAM, freiem Speicher auf dem Systemlaufwerk und der Autostart-Anzahl. Bei Speicherplatzproblemen werden sowohl der freie Anteil als auch die tatsächlich freien GiB berücksichtigt. Er ist weder ein FPS-Wert noch ein Benchmark. Nur Einstellungen mit einem zuverlässig lesbaren Prüfwert werden als erkannt oder Vorschlag markiert; andere Tweaks erscheinen als nicht geprüft/unbekannt. Die Oberfläche wendet keine Tweaks an. Die angezeigten Tweak-Seiten bleiben insoweit ein Prototyp.

## Lokale Spielbibliothek

Die Spielebibliothek erkennt Steam über die `libraryfolders.vdf`- und `appmanifest_*.acf`-Dateien sowie Epic Games über lokale `.item`-Manifeste. Riot/Valorant, Roblox, EA, Ubisoft, Battle.net und Xbox werden soweit möglich über bekannte Startmenü-Verknüpfungen erkannt. Die Suche ist auf diese Manifeste, Launcher-Orte und Startmenü-Verknüpfungen begrenzt; Laufwerke werden nicht rekursiv durchsucht und `WindowsApps` wird nie gescannt. Die automatische Erkennung ist unvollständig.

Nicht erkannte Spiele lassen sich über **Spiel hinzufügen** aus einer EXE oder `.lnk`-Verknüpfung aufnehmen. Bibliothek, lokale Pfade, Artworks und Einstellungen liegen ausschließlich in `app.getPath("userData")` (`game-library.json`). Sie werden nicht an Supabase oder andere Server übertragen. Lokale Launcher-Artworks bzw. Programmicons werden nur für die sichtbare Seite der Bibliothek geladen und in der übertragenen Bildgröße begrenzt; andernfalls erscheint das Ghost-Core-Fallback-Icon.

Die Dashboard-Liste „Zuletzt gespielt“ wird aus dieser lokalen Historie geladen und speichert dafür einen geprüften Startverweis. Dadurch muss Ghost Core beim App-Start nicht erneut alle Launcher-Verknüpfungen durchsuchen.

Für Valorant, Roblox, **ROB RUN (Steam-App-ID 4262460)**, Rocket League und erkannte Steam-Spiele kann Ghost Core zusätzlich Grafiken von den offiziellen Publisher-/Steam-Bildquellen laden. ROB RUN verwendet sein geprüftes Steam-Capsule-Bild; die allgemeinen Steam-Logo-Dateien für dieses Spiel existieren nicht. Bei Steam wird nur die öffentliche App-ID des angezeigten Spiels in der Bildanfrage sichtbar. Spielpfade, Kontodaten und eine Bibliotheksliste werden nicht übertragen. Bilder werden auf 3 MB begrenzt, unter `app.getPath("userData")/artwork-cache` zwischengespeichert und bei Netzwerkfehlern durch lokale Grafiken oder das Ghost-Core-Icon ersetzt. Nicht unterstützte Spiele verwenden weiterhin lokale Artworks/EXE-Icons; es gibt keine Garantie für Online-Logos jedes Spiels.

Spiele lassen sich lokal umbenennen, mit einem manuell gewählten Bild versehen und bei manuellen Einträgen mit einer neuen EXE oder Verknüpfung verknüpfen. Einträge können aus der Ghost-Core-Bibliothek entfernt werden; installierte Dateien bleiben unberührt. Automatisch erkannte Spiele werden beim Entfernen ausgeblendet und können über „ausgeblendete Spiele wiederherstellen“ zurückgeholt werden.

Pro Spiel sind optional Prozesspriorität (Normal/Über Normal), die Vollbildoptimierung nur für die gewählte Spiele-EXE und vom Nutzer ausgewählte Hintergrundprogramme konfigurierbar. Optionen sind standardmäßig aus; vor der ersten Aktivierung fragt Ghost Core nach Bestätigung. Hintergrundprogramme werden vor jedem Start nur nach ausdrücklicher Zustimmung um normales Schließen gebeten; Prozesse werden niemals erzwungen beendet. Geschlossene Programme werden nur bei aktiviertem Wiederherstellen, gespeichertem EXE-Pfad und direkt gestarteten Spielen nach Spielende neu gestartet. Bei Launcher-Spielen setzt Ghost Core keine Priorität auf den Launcher und kann das Spielende nicht in jedem Fall erkennen.

Die Vollbildoption verwendet nur den benutzerspezifischen AppCompat-Eintrag für die konkrete EXE und speichert den vorherigen Wert. **Änderungen rückgängig machen** stellt diesen Wert wieder her und setzt die Spieloptionen zurück. Es werden keine Dienste, systemweiten Registry-Werte, Defender-, Firewall- oder Sicherheitsoptionen geändert. Geschützte System-, Launcher-, Discord- und Anti-Cheat-Prozesse stehen nicht als Hintergrundprogramme zur Auswahl. Sicherheitssoftware wird zusätzlich anhand der Windows-Sicherheitscenter-Produktpfade ausgeschlossen; falls diese Prüfung nicht verfügbar ist, deaktiviert Ghost Core die Auswahl und das Schließen von Hintergrundprogrammen vorsichtshalber.

## Git und automatische Updates

Git ist die Versionsverwaltung; GitHub Releases verteilt die Installer. Ghost Core prüft bei installierten NSIS-Versionen beim Start auf Updates. Die portable EXE bleibt ein manueller Download und wird nicht automatisch aktualisiert. Der NSIS-Installer hat einen Dateinamen ohne Leerzeichen, damit der Pfad in `latest.yml` mit dem hochgeladenen GitHub-Asset übereinstimmt. Die Windows-Update-Unterstützung von electron-builder ist für NSIS vorgesehen: https://www.electron.build/v26/docs/features/auto-update/

Die Release-Dateien sind vorbereitet:

- `.gitignore` schließt `node_modules/` und `dist/` aus.
- `.github/workflows/release.yml` baut und veröffentlicht einen Windows-Installer, wenn ein Versions-Tag `v*.*.*` gepusht wird.
- `electron-builder.config.cjs` liest Owner und Repository aus `GITHUB_REPOSITORY` in GitHub Actions.
- `npm run release` ist für den GitHub-Actions-Release-Job vorgesehen.

Einmalige Einrichtung:

1. Erstelle auf GitHub ein Repository und verbinde es lokal als `origin`.
2. Lege die Änderungen in Git ab, pushe `main` und pushe den Release-Tag. Für die nächste Version ist es `v4.2.4`:

   ```powershell
   git add .
   git commit -m "Prepare Ghost Core 4.2.4 release"
   git push -u origin main
   git tag v4.2.4
   git push origin v4.2.4
   ```

3. GitHub Actions baut den NSIS-Installer und hängt Installer und Update-Metadaten an ein GitHub Release. Das Repository muss für automatische Downloads der Nutzer öffentlich sein. Wenn der Quellcode privat bleiben soll, nutze ein separates öffentliches Release-Repository oder einen öffentlichen Update-Server.
4. Vor dem Release die tatsächlichen Änderungen in `release-notes/X.Y.Z.txt` pflegen. Der Workflow veröffentlicht diesen Klartext als GitHub-Release-Text; fehlt die Datei, wird in der App ausdrücklich „Keine Release Notes vorhanden“ angezeigt.
5. Der Workflow überprüft, dass der Tag `vX.Y.Z` exakt der Version in `package.json` entspricht. Er veröffentlicht ausschließlich NSIS-Installer und die dazugehörigen Update-Dateien (`latest.yml`, Block Map). Die portable EXE wird in diesem Workflow nicht veröffentlicht und bleibt ein manueller Download.
6. Installierte NSIS-Versionen prüfen beim Start auf GitHub-Updates. Ein verfügbares Update wird automatisch heruntergeladen, und die alte App bleibt gesperrt, bis „Jetzt neu starten und installieren“ bestätigt wurde.
7. Nutzer müssen zuerst eine Version ab 4.2.1 mit dem Auto-Updater installieren. Ghost-Core-Versionen vor 4.2.1 enthalten keinen Updater und können sich nicht selbst aktualisieren.

Für Git-Commits muss lokal einmal Name und E-Mail gesetzt werden, falls Git danach fragt:

```powershell
git config --global user.name "DEIN NAME"
git config --global user.email "DEINE E-MAIL"
```

Lege keine GitHub- oder Discord-Secrets in Projektdateien oder Commits ab. Der GitHub-Actions-Workflow verwendet das kurzlebige `GITHUB_TOKEN` automatisch für Releases.

## Supabase-Datenbank und App-Verbindung

Die Migrationen im Ordner `supabase/migrations/` erstellen die Datenbanktabellen und Row Level Security (RLS). Ob sie bereits im Supabase-Projekt ausgeführt wurden, muss im Dashboard oder mit der Supabase CLI geprüft werden. Zum Anwenden:

```powershell
npx supabase login
npx supabase link --project-ref DEIN_PROJECT_REF
npx supabase db push
```

Die Desktop-App nutzt Supabase Auth mit Discord. Projekt-URL und Publishable Key stehen in `supabase-config.json`. Trage dort den `publishable` Key aus **Project Settings → API Keys** ein. Das ist ein öffentlicher Client-Key; RLS schützt die Daten. Alternativ sind die Umgebungsvariablen `GHOSTCORE_SUPABASE_URL` und `GHOSTCORE_SUPABASE_KEY` nutzbar.

Für Discord OAuth im Supabase Dashboard unter **Authentication → Sign In / Providers → Discord** die Discord Application ID und das Client Secret eintragen. Das Secret wird nur dort gespeichert. Als Discord OAuth Redirect URL die von Supabase angezeigte Callback-URL eintragen. In Supabase unter **Authentication → URL Configuration → Redirect URLs** außerdem diese Desktop-Rücksprungadresse zulassen:

Discord Application ID: `1558290162385944719`

`http://127.0.0.1:43821/oauth/callback`

Nach erfolgreicher Freischaltungsprüfung verschlüsselt Ghost Core die Supabase-Sitzung mit Windows Safe Storage und speichert das Profil sowie die Discord-Konto-Verknüpfung in Supabase. Abmelden beendet die Supabase-Sitzung.

## Discord-Konten freischalten

Die Migration `202612260002_access_grants.sql` richtet eine private Tabelle `public.access_grants` ein. Der Schlüssel ist ausschließlich die unveränderliche numerische Discord-User-ID; Discord-Name und Anzeigename werden nicht zur Freigabe verwendet. Normale App-Nutzer dürfen die Freigabetabelle weder lesen noch ändern. Verwalte Einträge als Projektadministrator im Supabase **Table Editor**:

1. In Discord den Entwicklermodus einschalten und über das Kontextmenü des Kontos **Benutzer-ID kopieren** auswählen.
2. Im Supabase Dashboard **Table Editor → access_grants** öffnen und eine Zeile mit dieser ID in `discord_user_id` anlegen. `note` ist optional; `granted_at` wird automatisch gesetzt.
3. Zum Widerrufen die Zeile mit dieser ID aus `access_grants` löschen.

Alternativ im SQL Editor (Platzhalter jeweils durch die numerische Discord-ID ersetzen):

```sql
insert into public.access_grants (discord_user_id, note)
values ('DISCORD_USER_ID', 'Freigabe')
on conflict (discord_user_id)
do update set note = excluded.note, granted_at = now();

delete from public.access_grants
where discord_user_id = 'DISCORD_USER_ID';
```

Nach dem Anwenden der Migration den Supabase Auth Hook **Before User Created** aktivieren und die Datenbankfunktion `public.ghostcore_before_user_created` auswählen. Supabase unterstützt diesen Hook für OAuth-Anbieter wie Discord; die Funktion prüft die Discord-`provider_id` im Hook-Ereignis und verweigert unbekannte IDs bereits vor dem Erstellen eines neuen Auth-Nutzers. Wenn die ID im Ereignis fehlt, wird sicherheitshalber ebenfalls abgelehnt. Nach dem Aktivieren den Ablauf mit einem freigegebenen und einem nicht freigegebenen Testkonto prüfen.

Der Hook wird nur beim Erstellen eines neuen Auth-Nutzers ausgeführt. Bereits vorhandene oder ohne Hook angelegte Konten werden von Ghost Core unmittelbar nach dem OAuth-Callback und bei der Wiederherstellung einer gespeicherten Sitzung geprüft. Ohne Freigabe wird die lokale Sitzung gelöscht; Profil- und Kontosynchronisierung findet nicht statt. RLS verweigert zusätzlich jeden Zugriff auf App-Daten. Nicht freigeschaltete Supabase-Auth-Konten werden nicht automatisch gelöscht. Das Profil wird erst nach einer erfolgreichen Freigabe durch die App angelegt oder aktualisiert.

Der Hook muss im Supabase Dashboard aktiviert werden; die Migration legt nur seine Funktion an. Informationen zu Auth Hooks: https://supabase.com/docs/guides/auth/auth-hooks

## Datenbanktabellen

Die Migrationen legen Folgendes an:

| Tabelle | Zweck |
| --- | --- |
| `profiles` | Ein Profil pro freigeschaltetem Supabase-Nutzer; `id` verweist auf `auth.users.id`. |
| `linked_accounts` | Discord-Verknüpfung eines Profils über Anbietername und Discord-Benutzer-ID. |
| `user_settings` | Private App-Einstellungen als JSON pro Nutzer. |
| `access_grants` | Ausschließlich administrativ verwaltete Discord-IDs, die Ghost Core verwenden dürfen. |
| `ghostcore_friendships`, `ghostcore_conversations`, `ghostcore_messages` | Freundschaftsanfragen, bestätigte Beziehungen und private Chats. |
| `ghostcore_reactions`, `ghostcore_read_state` | Reaktionen und optional sichtbare Lesebestätigungen. |
| `ghostcore_blocks`, `ghostcore_reports` | Blockierungen und Nutzerberichte. |
| `ghostcore_presence` | Zeitlich begrenzter Online-Status und optional freigegebener Spielname. |

RLS beschränkt den Datenzugriff auf freigeschaltete Nutzer und deren eigene Datensätze. Ein Profil wird nicht mehr automatisch beim Anlegen eines Supabase-Auth-Kontos erzeugt, sondern erst nach erfolgreicher Freigabe durch Ghost Core. Discord-IDs werden als Text gespeichert.

Bereits vorhandene Auth-Konten und Profile werden durch diese Migration nicht gelöscht. Für nicht freigeschaltete Nutzer bleiben App-Daten durch RLS unzugänglich.

### Freunde, Nachrichten und Präsenz

Die Migration `202612260003_social_features.sql` ergänzt die sozialen Tabellen, RLS-Regeln und RPCs. `202612270001_social_profile_rpc_refresh.sql` stellt zusätzlich `public.social_get_profile()` ohne Parameter und den `authenticated`-Grant sicher und fordert einen PostgREST-Schema-Refresh an. `202612270002_discord_friend_usernames.sql` verwendet den eindeutigen Discord-Benutzernamen als Freundes-Suchnamen und verhindert, dass er im Ghost-Core-Profil manuell geändert wird. Führe alle Migrationen mit `npx supabase db push` gegen dasselbe Projekt aus, das in der App konfiguriert ist. Die Social-Migration fügt die benötigten Tabellen – sofern die Publication bereits vorhanden ist – zur Supabase-Realtime-Publication hinzu. Prüfe im Supabase Dashboard, dass Realtime für die Tabellen aktiv ist; die App aktualisiert Ansichten zusätzlich regelmäßig, falls Echtzeit nicht erreichbar ist.

Falls Freunde weiterhin melden, dass `social_get_profile()` im Schema-Cache fehlt, kontrolliere zuerst, dass `202612260003_social_features.sql` wirklich auf dasselbe Supabase-Projekt angewendet wurde. Wenn die Migration bereits ausgeführt ist, führe im Supabase SQL Editor `NOTIFY pgrst, 'reload schema';` aus und starte Ghost Core neu. Die App zeigt bei diesem Fehler auch einen Hinweis auf Migration und Cache-Refresh an.

Nach der Migration:

1. Wende die Migrationen mit `npx supabase db push` an und melde dich mit einem freigeschalteten Discord-Konto an.
2. Der eindeutige Discord-Benutzername wird beim Anmelden automatisch als Freundes-Suchname synchronisiert. Wenn du ihn in Discord änderst, wird Ghost Core beim nächsten Anmelden aktualisiert. Der optionale Anzeigename bleibt separat änderbar.
3. Suche im Bereich **Nachrichten → Freunde & Anfragen** nach dem Discord-Benutzernamen. Chats sind erst nach angenommener Freundschaft möglich.
4. Blockieren beendet die Freundschaft und sperrt Chats sowie Präsenzzugriff. Meldungen werden in `ghostcore_reports` gespeichert und müssen durch die Projektadministration geprüft werden.
5. Unter **Einstellungen → Privatsphäre** lassen sich Online-Status, Spielaktivität und Lesebestätigungen getrennt steuern. Spielaktivität ist standardmäßig aus. Die App sendet höchstens einen erkannten Spielnamen, niemals lokale Pfade oder Prozessnamen.

Freundschaften und Chat-Inhalte sind Supabase-Daten und werden serverseitig durch Authentifizierung, Freischaltung und RLS begrenzt. Die Client-App enthält keinen Service-Role-Key. Für Präsenz sendet Ghost Core einen Heartbeat alle 30 Sekunden; Datensätze älter als 90 Sekunden gelten als offline. Hardwaremessungen und lokale Spielebibliothek verbleiben dagegen auf dem Gerät.

Der Publishable Key ist für die Desktop-App vorgesehen. **Keinen `service_role`-Key** eintragen; dieser umgeht RLS. Das Discord Client Secret bleibt ausschließlich in den Provider-Einstellungen von Supabase.

## Game Mode

Der Bereich **Game Mode** (`game-mode-service.js`) aktiviert ausschließlich geprüfte, reversible Windows-Änderungen und sichert vor jeder Änderung den ursprünglichen Zustand in `app.getPath("userData")/game-mode.json`. Beim Ausschalten, bei Beendigung eines automatisch erkannten Spiels, beim Schließen der App (`before-quit`) sowie bei Teilfehlern während der Aktivierung werden bereits geänderte Werte automatisch zurückgesetzt.

### Nutzung und Profile

- **Automatische Aktivierung:** Wähle Spiele aus der lokalen Spielebibliothek aus. Ghost Core speichert den geprüften EXE-Pfad lokal und überwacht nur diese ausgewählten Pfade; installierte Spiele ohne direkten EXE-Pfad werden innerhalb ihres bekannten Installationsordners begrenzt nach einer eindeutig passenden Startdatei durchsucht. Die Erkennung prüft etwa einmal pro Sekunde, ohne bei jedem Durchlauf die gesamte Spielebibliothek oder Startmenü-Verknüpfungen neu einzulesen. Wenn keine eindeutige EXE gefunden wird, bleibt das Spiel unerkannt statt einen Launcher oder Anti-Cheat-Prozess als Spiel zu behandeln.
- **Konflikterkennung:** Werden mehrere ausgewählte Spiele gleichzeitig erkannt, zeigt Ghost Core eine Warnung an und bleibt beim zuerst erkannten Spiel.
- **Profile:**
  - **Mittel:** Aktiviert nur risikoarme Standardoptionen (`Windows-Spielmodus`, `Prozesspriorität „Über Normal“`).
  - **Maximale Leistung:** Aktiviert alle sechs implementierten, reversiblen Optionen mit klaren Hinweisen zu Nebenwirkungen.
  - **Benutzerdefiniert:** Jede implementierte Option lässt sich einzeln umschalten; manuelle Änderungen wechseln automatisch in dieses Profil.
- **Live-Messwerte:** CPU (`os.cpus()`-Delta) und RAM (`os.totalmem()`/`os.freemem()`) werden direkt aus dem System gelesen. GPU-Auslastung (3D-Engine-Zähler) und Netzwerk-Durchsatz werden nur angezeigt, wenn Windows echte Werte liefert; andernfalls erscheint „Nicht verfügbar“.

### Unterstützte Optionen & Berechtigungen

| Option | Umsetzung | Berechtigung | Hinweis |
| --- | --- | --- | --- |
| Windows-Spielmodus | `HKCU\Software\Microsoft\GameBar` (`AllowAutoGameMode`, `AutoGameModeEnabled`) | Standardbenutzer | Vollständig reversibel über Snapshot. |
| Prozesspriorität „Über Normal“ | Nur der erkannte Spielprozess (`AboveNormal`, nie Echtzeit) | Standardbenutzer (Admin nur bei erhöhtem Spielprozess) | Geschützte System-, Treiber-, Launcher- und Anti-Cheat-Prozesse sind ausgeschlossen. |
| Game DVR / Hintergrundaufnahmen | `HKCU\System\GameConfigStore\GameDVR_Enabled`, `HKCU\Software\Microsoft\Windows\CurrentVersion\GameDVR\AppCaptureEnabled` | Standardbenutzer | Pausiert Xbox Game Bar Hintergrundaufnahmen. |
| Energieplan „Höchstleistung“ | `powercfg /setactive` (nur falls Plan vorhanden) | Standardbenutzer (bei Einschränkung Admin nötig) | Höherer Stromverbrauch / mehr Wärme. |
| Vollbildoptimierungen deaktivieren | `HKCU\Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers` für Spiel-EXE | Standardbenutzer | Wirkt vollständig ab nächstem Spielstart. |
| Fensteranimationen reduzieren | `HKCU\Control Panel\Desktop\WindowMetrics\MinAnimate` | Standardbenutzer | Reversibel über Snapshot. |

Bei Berechtigungsfehlern bietet Ghost Core optional einen regulären Neustart mit Windows-UAC (**„Als Admin neu starten“**) an; die UAC wird niemals umgangen.

### Noch nicht implementiert („Coming Soon“)

Folgende Funktionen sind in der Oberfläche deaktiviert und ausdrücklich als **Coming Soon** gekennzeichnet: Automatische CPU-Core-Zuweisung (Affinity), System-Timer-Auflösung (0,5 ms), automatische Hintergrund-Bereinigung, Windows-Dienste pausieren, Netzwerk-Priorisierung / DSCP & QoS, Windows-Update pausieren und GPU-Zuweisung pro Spiel. Hintergrundprozesse werden niemals pauschal beendet.

## Projektdateien

| Datei | Zweck |
| --- | --- |
| `app/index.html` | Oberfläche |
| `main.js` | Electron-Hauptprozess, Discord-Anmeldung und Freigabeprüfung |
| `game-library.js` | Lokale Launcher-Erkennung, sichere Spielstarts und spielbezogene lokale Einstellungen |
| `game-mode-service.js` | Game-Mode-Profile, automatische Spielerkennung, Snapshots, Rollback und Live-Messwerte |
| `social-service.js` | Authentifizierte Social-RPCs, Realtime-Ereignisse und lokaler Präsenz-Heartbeat |
| `preload.js` | Sichere IPC-Brücke zwischen UI und Electron, einschließlich Systemscan |
| `supabase-config.json` | Supabase-Projekt-URL und Publishable Key |
| `electron-builder.config.cjs` | Installer- und GitHub-Release-Konfiguration |
| `.github/workflows/release.yml` | Windows-Installer-Build bei Release-Tag |
| `supabase/migrations/202612260001_initial_schema.sql` | Basistabellen und ursprüngliche RLS-Regeln |
| `supabase/migrations/202612260002_access_grants.sql` | Freigabetabelle, Hook, Zugriffsfunktion und geschützte RLS-Regeln |
| `supabase/migrations/202612260003_social_features.sql` | Freundschaften, private Chats, Reaktionen, Blockieren, Meldungen und Präsenz mit RLS |
