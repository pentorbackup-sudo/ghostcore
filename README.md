# Ghost Core – Desktop-App

Ghost Core ist eine Windows-App auf Electron-Basis. Der lokale Systemscan liest ausgewählte Systemdaten und Einstellungen aus. Sieben geprüfte Benutzerkonto-Tweaks lassen sich einzeln oder gesammelt anwenden, werden danach erneut aus Windows gelesen und können mit gesicherten Ausgangswerten zurückgesetzt werden. Die Systemseiten **Dienste**, **Autostart** und **Debloat** lesen echte Windows-Bestände; Änderungen sind auf freigegebene Einträge begrenzt und werden einzeln bestätigt. Noch nicht verfügbare Kategorien sind als **Coming Soon** markiert und zeigen keine Demo-Aktionen.

## Start und Build

1. Node.js (LTS) installieren.
2. `Start.bat` starten. Beim ersten Start werden die Pakete installiert.
3. Für eine EXE `Build-EXE.bat` starten. Die Dateien landen in `dist/`.

Der Windows-Installer verwendet das Ghost-Core-Icon für App und Setup. Im geführten Setup kann eine Desktop-Verknüpfung gewählt werden; zusätzlich wird eine Startmenü-Verknüpfung angeboten.

## Lokaler Systemscan

Bei jedem Programmstart lädt Ghost Core zunächst das zuletzt gespeicherte Scan-Ergebnis und führt danach automatisch einen vollständigen neuen Scan aus. So werden aktuelle Windows-/Hardwareinformationen, freier Arbeitsspeicher und Systemspeicher, Autostart-Anzahl sowie ausgewählte Registry-Werte und Windows-Dienste geprüft und unterstützte Tweaks als angewendet oder noch nicht angewendet erkannt. Der Scan läuft auch dann, wenn kein gespeichertes Ergebnis vorhanden ist oder dieses nicht geladen werden kann. Weitere Prüfungen lassen sich im Dashboard, auf der Systemseite oder der Tweak-Statusseite auslösen. Es werden keine Dateien durchsucht, Einstellungen verändert oder Scan-Ergebnisse an Supabase bzw. einen anderen Server gesendet.

Das Dashboard fasst Score, erkannte Hardware, Speicher, Uptime, laufende Prozesse, ausstehende Neustarts und Autostartprogramme zusammen und priorisiert Probleme mit konkreten manuellen Handlungsvorschlägen. Die CPU-Auslastung wird als Momentaufnahme angezeigt und nicht in den Score eingerechnet. Der Fortschritt wird während der lokalen Prüfung angezeigt. Je nach System dauert der Scan typischerweise zehn bis zwanzig Sekunden.

Der System-Score ist eine Heuristik aus freiem RAM, freiem Speicher auf dem Systemlaufwerk und der Autostart-Anzahl. Bei Speicherplatzproblemen werden sowohl der freie Anteil als auch die tatsächlich freien GiB berücksichtigt. Er ist weder ein FPS-Wert noch ein Benchmark. Nur Einstellungen mit einem zuverlässig lesbaren Prüfwert werden als erkannt oder Vorschlag markiert; andere Tweaks erscheinen als nicht geprüft/unbekannt.

### Check, Repair und Cleanup

- **Check** führt denselben lokalen, schreibgeschützten Windows-Scan aus wie das Dashboard. Er zeigt gemessene Hardware, Laufwerkskapazitäten, Windows-/Neustartdaten und verfügbare Sicherheitscenter-Anbieter. Der Scan ändert keine Einstellungen und benötigt normalerweise keine Administratorrechte. BIOS/UEFI, Secure Boot, TPM, GPU-Temperaturen und SSD-TRIM-Status werden nicht zuverlässig erfasst und deshalb als nicht verfügbar ausgewiesen.
- **Repair** kann tatsächlich gesicherte Ghost-Core-Tweak-Werte für das aktuelle Benutzerkonto wiederherstellen. Vorher erscheint eine Bestätigung mit den betroffenen Tweaks. Die Wiederherstellung benötigt keine Administratorrechte; bei einem Fehler zeigt die App den Fehler und weist auf mögliche Teiländerungen hin. SFC-, DISM- und Laufwerksreparaturen sind deaktiviert und als **Coming Soon** markiert; sie werden nicht gestartet.
- **Cleanup** sucht nach einzelnen Dateien im Windows-Benutzer-Temp-Ordner, die mindestens 14 Tage unverändert sind, und nach Dateien in bekannten DirectX-/NVIDIA-/AMD-Shader-Cache-Ordnern, die mindestens 30 Tage unverändert sind. Dateinamen und Pfade bleiben im Hauptprozess. Ordner, Verknüpfungen und neuere Dateien werden nicht gelöscht. Nach der Auswahl zeigt Ghost Core Kategorien, Anzahl und tatsächliche Gesamtgröße und fragt vor dem endgültigen Löschen erneut nach. Dateien, die sich seit der Suche geändert haben, bereits fehlen oder gesperrt sind, werden übersprungen bzw. als Fehler gemeldet. Shader-Caches können neu erstellt werden; Spiele können danach zunächst ruckeln.
- Laufwerksoptimierung ist deaktiviert und **Coming Soon**. Ghost Core liest derzeit weder den Windows-Optimierungsstatus noch den Medientyp zuverlässig aus und startet deshalb weder SSD-TRIM noch HDD-Defragmentierung.

### Windows-Tweaks und Registry

Auf **Tweak-Status** sind Game DVR/Hintergrundaufnahmen, Mausbeschleunigung, Windows-Werbe-ID und Menüverzögerung implementiert. **Registry** ergänzt Dateinamenerweiterungen, versteckte Dateien und den vollständigen Explorer-Pfad. Wähle beliebig viele nicht bereits erkannte Tweaks aus und wende sie gemeinsam an. Ghost Core sichert die vorherigen Werte lokal in `app.getPath("userData")/tweak-backups.json`; über **Gesicherte Werte wiederherstellen** können diese Werte zurückgesetzt werden. Die Auswahl ändert nur Werte des aktuellen Windows-Benutzerkontos und benötigt keine Administratorrechte. Für Explorer-Änderungen kann es erforderlich sein, ein Explorer-Fenster neu zu öffnen oder sich ab- und wieder anzumelden. Änderungen werden anschließend erneut gescannt; weitere Tweak-Kategorien zeigen **Coming Soon** statt funktionsloser Demo-Karten.

### Dienste, Autostart und Debloat

- **Dienste** liest eine feste Allowlist optionaler Windows-Dienste aus. Starttyp (automatisch, manuell, deaktiviert) und laufender Zustand (starten/stoppen) sind getrennte, jeweils einzeln bestätigte Aktionen. Vor der ersten Änderung sichert Ghost Core Starttyp und Zustand verschlüsselt lokal; **Ursprung wiederherstellen** setzt genau diese Werte zurück. Sicherheits-, Update-, RPC- und Kernsystemdienste sind nicht in der Allowlist. Änderungen brauchen Administratorrechte.
- **Autostart** scannt Registrywerte aus `Run` und `RunOnce` in 32-/64-Bit-Ansichten sowie die Windows-Autostartordner des aktuellen und aller Benutzer. Einzelne Einträge lassen sich deaktivieren und wiederherstellen. Registrywerte werden verschlüsselt gesichert; eine Autostart-Datei wird in den Ghost-Core-Benutzerordner verschoben und beim Wiederherstellen nicht überschrieben, falls am Originalort bereits eine Datei liegt. Systemweite Einträge benötigen Administratorrechte. Geplante Aufgaben werden nicht verwaltet.
- **Debloat** scannt eine begrenzte Allowlist optionaler Consumer-Appx-Pakete. Eine App kann für das aktuelle Konto entfernt werden; Administratoren können die ausdrücklich ausgewählte App zusätzlich für alle Benutzer entfernen und ihre Bereitstellung für neue Konten aufheben. Vorher zeigt Ghost Core die betroffenen Konten/Bereitstellungen und fragt einzeln nach. Die Entfernung für alle Benutzer wird nicht durch Ghost Core gesichert und kann irreversibel sein; eine Neuinstallation kann Store oder Windows erfordern. Es gibt keine Sammel-Deinstallation und keine Entfernung von Windows-, Sicherheits-, Store-, Shell- oder Treiberkomponenten.

Alle drei Seiten zeigen Scan- und Aktionsfehler ausdrücklich an. Bei Bedarf kann Ghost Core über **Als Admin neu starten** regulär die Windows-UAC anfordern; sie wird nicht umgangen.

### Treiber prüfen und herunterladen

Die Seite **Treiber** liest installierte Plug-and-Play-Treiber aus `Win32_PnPSignedDriver` und sucht auf ausdrücklichen Klick mit dem Windows Update Agent nach nicht installierten Treiberupdates, die Windows diesem PC anbietet. Verfügbare Pakete können einzeln oder gesammelt heruntergeladen werden; Ghost Core prüft pro Update, ob Windows den Download bestätigt. Dafür sind Windows Update, eine passende Verbindung und gegebenenfalls die vom Systemadministrator gesetzte Update-Richtlinie erforderlich. Es werden keine Treiber automatisch installiert. Die Pakete liegen im Windows-Updatecache, nicht als frei wählbare EXE-Dateien im Download-Ordner. Windows Update garantiert nicht, dass jeder Hersteller den neuesten OEM-Treiber dort anbietet. Installation und Treiber-Rollback innerhalb Ghost Core sind **Coming Soon**.

### Registry-Snapshots sichern und wiederherstellen

**Backup & Restore** erstellt versionierte lokale Snapshots ausschließlich der von Ghost Core unterstützten Registry-Werte. Die Datei `tweak-snapshots.json` liegt in `app.getPath("userData")`; Snapshot-Werte werden vor der Wiederherstellung gegen die Tweak-Whitelist geprüft. Jeder Snapshot kann ausdrücklich wiederhergestellt oder gelöscht werden. Beim Wiederherstellen werden die enthaltenen Werte für das aktuelle Benutzerkonto ersetzt; vorher kann ein Snapshot des aktuellen Zustands erstellt werden. Vollständige Registry-/Windows-Systemabbilder und Wiederherstellungspunkte sind **Coming Soon**; Dateien, installierte Apps und Treiber sind nicht enthalten. Es werden keine Administratorrechte angefordert.

### Gaming und automatische Spiel-Erkennung

Bei eingeschalteter Auto-Erkennung aktiviert Game Mode automatisch, sobald ein laufender Prozess einem installierten Spiel aus der Ghost-Core-Bibliothek zugeordnet werden kann. Spiele müssen dafür nicht erst zu „Spiele verwalten“ hinzugefügt werden. Die lokale Windows-Prozessüberwachung fragt ungefähr alle zwei Sekunden ab; die Erkennung ist auf bekannte Spiel-EXEs und Installationsordner begrenzt und kann daher nicht jedes Spiel automatisch zuordnen. Unbekannte Prozesse werden nicht ungefragt als Spiele behandelt: Sie müssen ausdrücklich bestätigt oder per EXE hinzugefügt werden. In „Spiele verwalten“ lassen sich individuelle Profile setzen oder einzelne Titel von der automatischen Aktivierung ausschließen.

Die Seite **Gaming** bietet den Schalter für die automatische Aktivierung, den Status der erkannten Spiele, die tatsächlich unterstützten Game-Mode-Optionen und den reversiblen Game-DVR-Tweak. Game Mode sichert vorherige Registry- und Energieplanwerte und versucht, sie beim Spielende, beim manuellen Ausschalten und beim Beenden der App wiederherzustellen. Prozesspriorität und Vollbildoptionen gelten nur für sichere, erkannte Spiel-EXEs; nicht verfügbare Funktionen bleiben deaktiviert. Die Überwachung ändert selbst keine Einstellungen, solange kein Spiel erkannt wurde und die Auto-Erkennung eingeschaltet ist. Es werden keine bestimmten FPS-, Latenz- oder Ping-Verbesserungen zugesichert.

### Internet / Netzwerk

- **Übersicht und Adapter-Scan** lesen Adapterstatus, Beschreibung, Verbindungsgeschwindigkeit, Gateway, DNS-Server, IPv4-/IPv6-MTU und Windows-Interface-Metrik mit Windows-Netzwerkbefehlen aus. Die Prüfung ist schreibgeschützt, benötigt keine Administratorrechte und überträgt Adapterdaten nicht an einen Server. Nicht lesbare Einzelwerte werden als nicht verfügbar bzw. als Hinweis angezeigt.
- **Live-Scanner** startet automatisch beim Öffnen des Scanner-Tabs und beginnt etwa alle 2,5 Sekunden eine Probe. UI-Updates ändern gezielt Messwerte, Router-Identität und Diagramm ohne die ganze Seite neu zu zeichnen. ICMP-Zeiten werden zusätzlich mit .NET `Stopwatch` gemessen, damit lokale Antworten unter 1 ms nicht durch Windows' ganzzahlige `PingReply.RoundtripTime` als 0 ms erscheinen. Gemessen werden ICMP-Rundlaufzeit zum Windows-Gateway, zu Cloudflare Edge (`1.1.1.1`) und Google Public DNS (`8.8.8.8`) sowie DNS-Auflösungszeit von `example.com` direkt über bis zu zwei konfigurierte IPv4-DNS-Server des aktiven Adapters. Die Router-Instanz zeigt Gateway-IP, Adapter und – wenn Windows es kennt – MAC-Adresse und Hostname. Der tatsächliche Router-/Herstellername kann Windows nicht immer auslesen. Die letzten 60 Messpunkte werden nur im App-Speicher gehalten und beim Beenden verworfen. Ein fehlender ICMP-Ping ist kein Beweis für einen Internetausfall; DNS-Auflösungszeit ist keine Spielserver-Latenz. Die Messung endet beim Verlassen des Scanners.
- **Tests** starten nur auf ausdrücklichen Klick: Gateway-ICMP-Ping, DNS-Auflösung von `example.com` über Windows sowie ein TCP-Verbindungsversuch zu `1.1.1.1:443`. Diese Prüfungen benötigen Netzwerkzugriff, kontaktieren die genannten Testziele und verändern keine Einstellungen. Router/Firewalls können ICMP blockieren; ein fehlgeschlagener Ping allein beweist keinen Internetausfall. Es werden keine Bandbreite und kein garantierter Ping gemessen.
- **Verlauf** speichert die letzten 60 Scan-/Test-Zusammenfassungen lokal in `app.getPath("userData")/network-history.json`. DNS-Adressen, Adapter-Namen und sonstige detaillierte Adapterdaten werden nicht im Verlauf abgelegt. Ist der Verlauf nicht lesbar oder beschreibbar, zeigt die Oberfläche den Fehler bzw. Warnhinweis.
- **Mythos-Check** ordnet allgemeine Netzwerkbehauptungen ein und ergänzt – falls Live-Messwerte vorhanden sind – konkrete Gateway-, Testziel- und DNS-Ergebnisse. Er behauptet nicht, damit die Verbindung zu einem beliebigen Spielserver gemessen zu haben.
- Unter **Tweaks** sind „Windows-DNS-Cache leeren“, DNS-Serverwechsel (Automatisch/DHCP, Cloudflare, Google Public DNS und Quad9), IPv4-MTU im validierten Bereich 1280–1500 und – falls der Treiber sie meldet – die Adapteroption „Windows darf dieses Gerät zum Energiesparen ausschalten“ implementiert. DNS-, MTU- und Energieänderungen gelten nur für den ausdrücklich gewählten, verbundenen Adapter. Vorherige Windows-Werte werden in `app.getPath("userData")/network-pending-change.json` lokal gesichert; eine Änderung wird erst nach expliziter Bestätigung dauerhaft behalten. Nach der Änderung prüft Ghost Core die DNS-Auflösung und eine TCP-Verbindung, die an die lokale IP des ausgewählten Adapters gebunden wird. Bei fehlgeschlagener Prüfung oder ausbleibender Bestätigung nach 30 Sekunden setzt die App zurück. Beim normalen Beenden und beim nächsten App-Start wird eine offene Änderung ebenfalls zurückgesetzt. Für Anwenden und Wiederherstellen sind Administratorrechte erforderlich. Das Ändern eines öffentlichen DNS-Anbieters kann die Datenschutzbedingungen ändern; MTU-Änderungen können Verbindungen stören; das Deaktivieren der Adapter-Energiesparoption kann den Stromverbrauch erhöhen. Die konkrete Risikostufe und Folgen stehen direkt bei der Aktion. Verschlüsseltes DNS, adapterübergreifende Stabilitäts- und Gaming-Presets sowie weitere treiberspezifische Optionen sind **Coming Soon**; Ghost Core behauptet keine DNS-, Ping-, FPS- oder Bandbreitenverbesserung.

Die Freundesuche verwendet den synchronisierten Discord-Benutzernamen als Suchbegriff, zeigt nur freigeschaltete Ghost-Core-Profile und speichert Freundschaften über die interne stabile Supabase-Profil-ID. Discord-E-Mail-Adressen werden nicht benötigt oder angezeigt. Suche, Anfragen, Bestätigung und Entfernung laufen über die vorhandenen geschützten Supabase-RPCs und RLS-Regeln.
- Die in der Oberfläche eingeblendeten Bestätigungen und Ergebnisse verwenden Ghost-Core-Dialoge statt nativer Browser-Pop-ups. Bei Statuswechseln aktualisiert sich der Statuspunkt sofort; schlägt die Serverbestätigung fehl, wird der vorige Zustand wieder angezeigt. Beim Offline-Status sendet Ghost Core keinen Heartbeat mit Spielaktivität.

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

GitHub Releases im öffentlichen Repository `ghostcore` stellen den NSIS-Installer für Downloads und Updates bereit. Da dieses Repository öffentlich ist, können Nutzer auch den Quellcode herunterladen.

- `.gitignore` schließt `node_modules/` und `dist/` aus.
- `.github/workflows/release.yml` baut bei einem Versions-Tag `v*.*.*` den NSIS-Installer und veröffentlicht Installer, Block Map und `latest.yml` als GitHub Release.
- `electron-builder.config.cjs` liest Owner und Repository in GitHub Actions aus `GITHUB_REPOSITORY`.

Für einen Release:

1. Pflege die tatsächlichen Änderungen in `release-notes/X.Y.Z.txt`.
2. Prüfe, dass Tag und `package.json` dieselbe Version enthalten. Für diese Version ist es `v4.3.0`:

   ```powershell
   git tag v4.3.0
   git push origin v4.3.0
   ```

3. GitHub Actions prüft die Version, baut den Installer und veröffentlicht Installer, Block Map und `latest.yml`. Die portable EXE wird nicht veröffentlicht und bleibt ein manueller Download.
4. Installierte NSIS-Versionen prüfen beim Start auf GitHub-Updates. Ein verfügbares Update wird automatisch heruntergeladen; die Installation wartet auf „Jetzt neu starten und installieren“.
5. Nutzer müssen zuerst eine Version ab 4.2.1 mit dem Auto-Updater installieren. Ghost-Core-Versionen vor 4.2.1 enthalten keinen Updater und können sich nicht selbst aktualisieren.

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

Die Migration `202612260003_social_features.sql` ergänzt die sozialen Tabellen, RLS-Regeln und RPCs. `202612270001_social_profile_rpc_refresh.sql` stellt zusätzlich `public.social_get_profile()` ohne Parameter und den `authenticated`-Grant sicher und fordert einen PostgREST-Schema-Refresh an. `202612270002_discord_friend_usernames.sql` verwendet den eindeutigen Discord-Benutzernamen als Freundes-Suchnamen und verhindert, dass er im Ghost-Core-Profil manuell geändert wird. `202612270005_presence_images.sql` ergänzt Online/Offline/Nicht-stören-Status und private Chat-Bildanhänge. Führe alle Migrationen mit `npx supabase db push` gegen dasselbe Projekt aus, das in der App konfiguriert ist. Die Social-Migration fügt die benötigten Tabellen – sofern die Publication bereits vorhanden ist – zur Supabase-Realtime-Publication hinzu. Prüfe im Supabase Dashboard, dass Realtime für die Tabellen aktiv ist; die App aktualisiert Ansichten zusätzlich regelmäßig, falls Echtzeit nicht erreichbar ist.

Falls Freunde weiterhin melden, dass `social_get_profile()` im Schema-Cache fehlt, kontrolliere zuerst, dass `202612260003_social_features.sql` wirklich auf dasselbe Supabase-Projekt angewendet wurde. Wenn die Migration bereits ausgeführt ist, führe im Supabase SQL Editor `NOTIFY pgrst, 'reload schema';` aus und starte Ghost Core neu. Die App zeigt bei diesem Fehler auch einen Hinweis auf Migration und Cache-Refresh an.

Nach der Migration:

1. Wende die Migrationen mit `npx supabase db push` an und melde dich mit einem freigeschalteten Discord-Konto an.
2. Der eindeutige Discord-Benutzername wird beim Anmelden automatisch als Freundes-Suchname synchronisiert. Wenn du ihn in Discord änderst, wird Ghost Core beim nächsten Anmelden aktualisiert. Der optionale Anzeigename bleibt separat änderbar.
3. Suche im Bereich **Nachrichten → Freunde & Anfragen** nach dem Discord-Benutzernamen. Chats sind erst nach angenommener Freundschaft möglich.
4. Blockieren beendet die Freundschaft und sperrt Chats sowie Präsenzzugriff. Meldungen werden in `ghostcore_reports` gespeichert und müssen durch die Projektadministration geprüft werden.
5. Dein Status ist standardmäßig **Online**. Klicke auf den Statuspunkt am eigenen Avatar, um zwischen **Automatisch online**, **Offline** und **Nicht stören** zu wechseln. Online wird durch den laufenden App-Heartbeat angezeigt; Offline beendet die Präsenz, während Nicht stören als eigener Status sichtbar bleibt. Unter **Einstellungen → Privatsphäre** lassen sich zusätzlich Sichtbarkeit, Spielaktivität und Lesebestätigungen steuern. Spielaktivität ist standardmäßig aus. Die App sendet höchstens einen erkannten Spielnamen, niemals lokale Pfade oder Prozessnamen.
6. Im Chat kannst du PNG-, JPEG-, GIF- und WebP-Bilder bis 5 MB anhängen. Die Bilder liegen in einem privaten Supabase-Storage-Bucket; nur Mitglieder des jeweiligen Chats erhalten signierte Abruflinks. Wenn ein Spiel erkannt wird, kannst du bestätigte Freunde über die Freundesliste zu einer Spieleinladung im Chat einladen.

Freundschaften und Chat-Inhalte sind Supabase-Daten und werden serverseitig durch Authentifizierung, Freischaltung und RLS begrenzt. Die Client-App enthält keinen Service-Role-Key. Im Online- und Nicht-stören-Modus sendet Ghost Core einen Heartbeat alle 30 Sekunden; im Offline-Modus wird die Präsenz beendet und es werden keine Spielnamen übertragen. Datensätze älter als 90 Sekunden gelten als offline. Hardwaremessungen und lokale Spielebibliothek verbleiben dagegen auf dem Gerät.

Der Publishable Key ist für die Desktop-App vorgesehen. **Keinen `service_role`-Key** eintragen; dieser umgeht RLS. Das Discord Client Secret bleibt ausschließlich in den Provider-Einstellungen von Supabase.

## Game Mode

Der Bereich **Game Mode** (`game-mode-service.js`) aktiviert ausschließlich geprüfte, reversible Windows-Änderungen und sichert vor jeder Änderung den ursprünglichen Zustand in `app.getPath("userData")/game-mode.json`. Beim Ausschalten, bei Beendigung eines automatisch erkannten Spiels, beim Schließen der App (`before-quit`) sowie bei Teilfehlern während der Aktivierung werden bereits geänderte Werte automatisch zurückgesetzt.

### Automatische Spielerkennung

- **Dauerhafte Prozessüberwachung:** Unter Windows startet Ghost Core einmalig einen leichtgewichtigen PowerShell-Hintergrundprozess, der alle 2 Sekunden die laufenden Prozesse als JSON-Zeile liefert. Es wird nicht mehr für jede Prüfung ein neuer PowerShell-Prozess gestartet. Fällt die Überwachung aus, startet Ghost Core sie automatisch neu und zeigt den Zustand in der Oberfläche an.
- **Erkennung außerhalb von Ghost Core:** Spiele werden auch erkannt, wenn sie über Steam, Epic Games, Riot, Roblox, EA, Ubisoft, Battle.net, Xbox-Verknüpfungen oder direkt über eine EXE gestartet wurden. Bereits laufende Spiele werden beim Öffnen von Ghost Core innerhalb des ersten Überwachungsintervalls erkannt.
- **Zuordnung:** Prozesse werden über den exakten EXE-Pfad, den bekannten Installationsordner des Spiels (mit sichtbarem Fenster) oder eine vom Nutzer bestätigte EXE zugeordnet. Die Spielebibliothek wird höchstens einmal pro Minute aktualisiert; für bis zu 60 installierte Spiele ohne direkten EXE-Pfad wird die Startdatei begrenzt im Installationsordner gesucht. Launcher, Updater, Crash-Handler, Anti-Cheat-, Sicherheits- und Systemprozesse sind ausgeschlossen.
- **Auswahl:** In **Spiele verwalten** legst du fest, welche Spiele automatisch erkannt werden. Jedes ausgewählte Spiel hat einen eigenen Schalter für die Auto-Erkennung und ein eigenes Profil. Die Liste ist durchsuchbar; Spiele lassen sich aus der Bibliothek hinzufügen, entfernen oder über **EXE hinzufügen** manuell zuordnen.
- **Unbekannte Prozesse:** Sichtbare Programme ohne Spielezuordnung erscheinen als „Unbekannte Prozesse“. Du kannst sie als Spiel bestätigen (dann werden sie dauerhaft über die EXE erkannt und ausgewählt) oder ignorieren. Falsch erkannte Spiele lassen sich ebenfalls ignorieren; ignorierte Prozesse können in der Verwaltung wieder zugelassen werden. Alle Entscheidungen werden lokal in `game-mode.json` gespeichert.
- **Spielkarte:** Zeigt Spielsymbol (falls verfügbar), Spielname, Quelle/Launcher, Laufzeit, PID, Game-Mode-Status sowie **Game Mode aktivieren/deaktivieren**.
- **Mehrere Prozesse & Spielende:** Startet ein Spiel mehrere Prozesse, wird es nur einmal aktiviert (ein Eintrag mit allen PIDs). Endet das Spiel, deaktiviert Ghost Core den Game Mode automatisch und stellt alle geänderten Werte wieder her. Die automatische Aktivierung lässt sich oben in der Oberfläche ein- und ausschalten.
- **Konflikterkennung:** Laufen mehrere ausgewählte Spiele gleichzeitig, zeigt Ghost Core eine Warnung an und verwendet das zuerst gestartete Spiel.
- **Profile:**
  - **Ausgewogen:** Aktiviert nur risikoarme Standardoptionen (`Windows-Spielmodus`, `Prozesspriorität „Über Normal“`).
  - **Maximale Leistung:** Aktiviert alle sechs implementierten, reversiblen Optionen mit klaren Hinweisen zu Nebenwirkungen.
  - **Benutzerdefiniert:** Jede implementierte Option lässt sich einzeln umschalten; manuelle Änderungen wechseln automatisch in dieses Profil.
- **Live-Messwerte:** CPU (`os.cpus()`-Delta) und RAM (`os.totalmem()`/`os.freemem()`) werden direkt aus dem System gelesen. GPU-Auslastung (3D-Engine-Zähler) und Netzwerk-Durchsatz werden nur angezeigt, wenn Windows echte Werte liefert; andernfalls erscheint „Nicht verfügbar“.

### RAM freigeben

Der Button **RAM freigeben** zeigt vor der Ausführung eine kurze Erklärung und startet erst nach Bestätigung. Ghost Core ruft über PowerShell/P-Invoke die Windows-Funktion `EmptyWorkingSet` für normale Benutzerprozesse auf und leert damit deren Arbeitsspeicher-Arbeitsseiten. Dabei wird **kein Prozess beendet** und keine Systemeinstellung geändert. Übersprungen werden Systemprozesse, Dateien unter `C:\Windows` und `WindowsApps`, Sicherheitssoftware, Anti-Cheat-, Launcher- und Ghost-Core-Prozesse sowie alle laufenden Spielprozesse (PID-basiert). Die freigegebene Menge wird aus dem tatsächlich verfügbaren physischen Arbeitsspeicher (`GlobalMemoryStatusEx`) vor und nach dem Vorgang gemessen und nur dann als Erfolg angezeigt, wenn der Wert nach dem Vorgang höher ist. Andernfalls meldet Ghost Core ehrlich „Keine messbare Freigabe“. Es wird keine dauerhafte FPS-Steigerung versprochen. Auf Nicht-Windows-Systemen oder bei fehlenden Rechten wird nichts geändert und eine verständliche Meldung angezeigt.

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

Folgende Funktionen sind in der Oberfläche deaktiviert und ausdrücklich als **Coming Soon** gekennzeichnet: Automatische CPU-Core-Zuweisung (Affinity), System-Timer-Auflösung (0,5 ms), automatische Hintergrund-Bereinigung, Windows-Dienste pausieren/fortsetzen, Netzwerk-Priorisierung / DSCP & QoS, Windows-Update pausieren, GPU-Zuweisung pro Spiel und automatische FPS-Steigerung. Hintergrundprozesse werden niemals pauschal beendet.

## PC-Tweaks-Übersicht

Der Bereich **PC Tweaks → Übersicht** (`app/index.html`, `tweak-service.js`, `tweak-catalog.js`) zeigt alle tatsächlich implementierten, umkehrbaren Tweaks (derzeit **48 in 6 Kategorien**, davon **16 als Premium** gekennzeichnet) und zählt anhand des echten Windows-Scans, wie viele davon bereits aktiv sind. Die Anzeige „X / Y aktiv“ und die Fortschrittsbalken stammen ausschließlich aus `checkForTweak`; nicht messbare Werte zählen nicht als angewendet.

- **Statuskarten:** „Benutzerkonto“ zeigt, dass alle Tweaks nur HKCU-Werte schreiben und keine Admin-Hilfe brauchen, inklusive Zeitpunkt der letzten Prüfung und „Jetzt prüfen“. „Premium-Tweaks“ zeigt den echten Stand der 16 Premium-Tweaks und springt per „Premium ansehen“ zur Premium-Vorauswahl. „Allgemein“ zeigt den echten Stand der Kategorie Allgemein und öffnet sie direkt. „Riskante Tweaks“ (Dienste, HKLM-Richtlinien, Sicherheitsfunktionen) bleibt ausdrücklich **Coming Soon** und deaktiviert.
- **Premium:** Premium kennzeichnet besonders wirksame oder tiefere Anpassungen (z. B. Spielmodus, Fensteranimationen, Transparenz, Hintergrund-Apps, Kamera-/Mikrofon-Sperre, Taskleisten-Layout, Uhr mit Sekunden, kompakte Explorer-Ansicht, Desktop-Symbole ausblenden). Premium-Tweaks tragen in Kategorien, Dialogen und Listen ein goldenes Premium-Abzeichen und laufen über denselben sicheren Backup-/Restore-Weg wie alle anderen Tweaks.
- **Vorauswahl:** Premium (16), Empfohlen (7), Gaming (6), Datenschutz (13), Performance (5), Explorer & Menüs (13), Allgemein (9), Maus & Tastatur (5) und Komplettpaket (alle 48). Jede Karte zeigt „X Tweaks · Y bereits aktiv“, eine echte Fortschrittsanzeige, „Liste ansehen“ (klappt die enthaltenen Tweaks mit Windows-Status aus) und „N Tweaks anwenden“. Ein Klick auf „Anwenden“ öffnet zuerst einen Auswahl-Dialog: alle Tweaks der Vorauswahl bzw. Kategorie, bereits aktive Tweaks als „Bereits aktiv“ gesperrt, offene Tweaks mit Häkchen zum Abwählen und Status „Wird angewendet“ / „Wird nicht angewendet“. Erst „N Tweaks anwenden“ im Dialog startet den vorhandenen, gesicherten Tweak-Dienst mit genau den ausgewählten Tweaks; „Abbrechen“, X und Escape schließen ohne Änderung. Buttons sind deaktiviert, solange der Scan läuft oder ein Wert nicht eindeutig prüfbar ist.
- **Kategorien:**
  - **Allgemein** (`windows`, 10): Windows-Tipps, Websuche im Startmenü, vorgeschlagene Apps, zuletzt verwendete Dokumente, Explorer startet mit „Dieser PC“, Sperrbildschirm-Tipps, Windows Spotlight, AutoPlay, Startmenü-Empfehlungen (Premium), Such-Highlights.
  - **Gaming** (4): Windows-Spielmodus (Premium), Game-DVR-Aufnahmeverlauf, Game DVR / Game Bar, Game Bar-Starttipps.
  - **Performance** (5): Fensteranimationen (Premium), Transparenzeffekte (Premium), Startverzögerung von Autostart-Apps (Premium), Hintergrund-Apps (Premium), Taskleisten-Animationen.
  - **Maus & Tastatur** (5): Mausbeschleunigung, Tastatur-Wiederholung, Mausspur, Standard-Mausgeschwindigkeit, Mausrad mit 5 Zeilen.
  - **Datenschutz** (11): Werbe-ID, Standortzugriff, Feedbackanfragen, maßgeschneiderte Erlebnisse, App-Startverfolgung, Zwischenablage-Verlauf, Fehlerberichte (Premium), Online-Spracherkennung (Premium), Eingabe-/Handschrift-Sammlung (Premium), Kamera-Zugriff (Premium), Mikrofon-Zugriff (Premium).
  - **Explorer & Menüs** (13): Menüverzögerung, Dateiendungen, versteckte Dateien, vollständiger Pfad, Schnellzugriff-Verlauf, Taskleisten-Suche, Taskleiste linksbündig (Premium), Widgets-Schaltfläche (Premium), Aufgabenansicht-Schaltfläche, Uhr mit Sekunden (Premium), kompakte Explorer-Ansicht (Premium), Desktop-Symbole ausblenden (Premium), Synchronisierungs-Hinweise.
  Jede Kategorie hat echte Zähler, Status je Tweak, „Kategorie öffnen“ und „Fehlende anwenden“ (öffnet denselben Auswahl-Dialog). Weitere Tweak-Kategorien (z. B. Grafikkarte und Energie) erscheinen als deaktivierte Coming-Soon-Chips. Dienste, Autostart und Debloat haben separate Windows-Verwaltungsseiten außerhalb des Registry-Tweak-Katalogs.
- **Sicherheit:** Jede Änderung läuft über `ghostTweaks.apply` mit Vorher-Snapshot und Backup; „Gesicherte Werte wiederherstellen“ nutzt den bestehenden Restore-Weg und stellt tiefere Registry-Schlüssel zuerst wieder her, damit neu angelegte Schlüssel leer zurückbleiben und entfernt werden. Die Registry-Aufträge werden als temporäre JSON-Datei an PowerShell übergeben, damit auch das Komplettpaket mit 48 Tweaks nicht an Windows-Befehlszeilenlimits stößt. Der Bereich „Windows-Messpunkte“ listet alle Prüfpunkte des letzten Scans aufklappbar auf.

## Projektdateien

| Datei | Zweck |
| --- | --- |
| `app/index.html` | Oberfläche |
| `main.js` | Electron-Hauptprozess, Discord-Anmeldung und Freigabeprüfung |
| `game-library.js` | Lokale Launcher-Erkennung, sichere Spielstarts und spielbezogene lokale Einstellungen |
| `game-mode-service.js` | Game-Mode-Profile, automatische Spielerkennung, Snapshots, Rollback und Live-Messwerte |
| `windows-management-service.js` | Allowlist-basierte Verwaltung von Windows-Diensten, Autostart und Appx-Paketen |
| `social-service.js` | Authentifizierte Social-RPCs, Realtime-Ereignisse, Status, Chat-Bilder und Spieleinladungen |
| `tweak-catalog.js` | Whitelist der 48 echten Benutzertweaks (HKCU, DWord/String), davon 16 Premium |
| `tweak-service.js` | Gesicherte Anwendung, Snapshots, Backup und Wiederherstellung der Katalog-Tweaks |
| `preload.js` | Sichere IPC-Brücke zwischen UI und Electron, einschließlich Systemscan |
| `supabase-config.json` | Supabase-Projekt-URL und Publishable Key |
| `electron-builder.config.cjs` | Installer- und GitHub-Release-Konfiguration |
| `.github/workflows/release.yml` | Windows-Installer-Build bei Release-Tag |
| `supabase/migrations/202612260001_initial_schema.sql` | Basistabellen und ursprüngliche RLS-Regeln |
| `supabase/migrations/202612260002_access_grants.sql` | Freigabetabelle, Hook, Zugriffsfunktion und geschützte RLS-Regeln |
| `supabase/migrations/202612260003_social_features.sql` | Freundschaften, private Chats, Reaktionen, Blockieren, Meldungen und Präsenz mit RLS |
| `supabase/migrations/202612270005_presence_images.sql` | Manuelle Präsenzstatus, private Chat-Bilder und Storage-Zugriffsregeln |
## Ghost Core 4.3.3 – Freundesuche

Die Suche verwendet den sichtbaren Discord-Anzeigenamen, beispielsweise „Rolex AZ“. Bei mehreren Treffern mit gleichem Anzeigenamen zeigt die Ergebnisliste zusätzlich den Discord-Benutzernamen zur Unterscheidung.

Für die Online-Datenbank die Datei `supabase/migrations/202612270006_discord_display_name_search.sql` im Supabase-Projekt über den **SQL Editor** ausführen. Alternativ die Migration mit dem bereits mit dem Projekt verbundenen Supabase-CLI anwenden. Anschließend sollten beide Konten einmal mit Discord angemeldet werden, damit ihre Anzeigenamen synchronisiert sind. Die Suche liefert nur bereits freigegebene Konten.

Für automatische Updates den Windows-Installer verwenden. Die portable Ausgabe nutzt diesen Installationsablauf nicht. Eine ältere installierte Version kann Änderungen am eigenen Updater erst nach Installation einer neueren Version nutzen.

## Ghost Core 4.3.4 – Chat und Emojis

Die Emoji-Auswahl bietet Kategorien, Suche und zuletzt verwendete Emojis. Über das Plus an einer Nachricht lassen sich 31 Reaktionen auswählen.

Für die zusätzlichen Reaktionen muss `supabase/migrations/202612270007_more_chat_reactions.sql` im Supabase SQL Editor ausgeführt werden. Die vorherigen Migrationen müssen bereits angewendet sein. Emojis in normalen Nachrichten funktionieren unabhängig von dieser Migration.

## Ghost Core 4.3.5 – Präsenz

Ghost Core meldet erkannte Spiele bei Änderungen an die Präsenz. Die Freundesliste reagiert auf Echtzeitereignisse und fragt zusätzlich alle 15 Sekunden nach. Online und „Nicht stören“ zeigen bei freigegebener Spielaktivität den Spielnamen. Offline und „Online-Status verbergen“ unterdrücken ihn. Bei einem Verbindungsabbruch gilt serverseitig weiterhin die 90-Sekunden-Frist für alte Präsenzdaten.

Die Migration `supabase/migrations/202612270008_default_game_activity.sql` aktiviert die Spielaktivität als Standard für neue Profile. Bestehende Einstellungen bleiben erhalten. Bestehende Nutzer können **Einstellungen → Spielaktivität automatisch teilen** aktivieren und speichern.

## Ghost Core 4.6.1 – Emoji-Reaktionen

Der Picker enthält die vollständig qualifizierten Unicode-17-Emojis und Komponenten, einschließlich Hauttönen, Flaggen und zusammengesetzten Emojis. Über die Suche sind deutsche CLDR-Namen und eingefügte Emojis auffindbar. Die Auswahl „Alle Varianten“ und „Mehr anzeigen“ erschließt die Varianten.

Für Reaktionen auf dem Supabase-Projekt muss die Migration `supabase/migrations/202612270010_unicode_emoji_reactions.sql` im **SQL Editor** ausgeführt werden. Sie erweitert die erlaubten Reaktionen und erhält vorhandene Einträge. Ohne diese Migration akzeptiert die bisherige Datenbank weiterhin nur die alte Auswahl. Alle beteiligten Desktop-Clients sollten aktualisiert werden.

Die Emoji-Daten stammen von [Unicode](https://www.unicode.org/Public/17.0.0/emoji/emoji-test.txt) und [CLDR 48](https://github.com/unicode-org/cldr/tree/release-48/common). Die Lizenz liegt unter `app/assets/unicode/`. Die eingebettete [Noto-Emoji-Schrift](https://github.com/googlefonts/noto-emoji) und ihre Lizenz liegen unter `app/assets/emoji-font/`.
