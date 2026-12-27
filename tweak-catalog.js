// Whitelist of all supported per-user Windows tweaks (HKCU only).
// Every operation is backed up before it is written and can be restored.
const TWEAKS = [
  /* ---------- Allgemein (windows) ---------- */
  {
    id: "windows-tips-off",
    checkKey: "windows:0",
    title: "Windows-Tipps & Vorschläge ausschalten",
    description: "Schaltet Windows-Willkommenstipps, Vorschläge im Startmenü und Hinweise in den Einstellungen für dein Benutzerkonto aus.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "SoftLandingEnabled", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "SubscribedContent-338389Enabled", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "SubscribedContent-310093Enabled", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "SystemPaneSuggestionsEnabled", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "start-menu-websearch-off",
    checkKey: "windows:1",
    title: "Websuche im Startmenü deaktivieren",
    description: "Verhindert Bing-Webvorschläge in der Windows-Suche über eine Benutzer-Richtlinie. Die lokale Suche bleibt erhalten.",
    operations: [
      { subKey: "Software\\Policies\\Microsoft\\Windows\\Explorer", name: "DisableSearchBoxSuggestions", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "suggested-apps-off",
    checkKey: "windows:2",
    title: "Vorgeschlagene Apps nicht automatisch installieren",
    description: "Verhindert, dass Windows automatisch vorgeschlagene Apps, Spiele oder Hersteller-Apps im Hintergrund installiert.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "SilentInstalledAppsEnabled", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "PreInstalledAppsEnabled", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "OemPreInstalledAppsEnabled", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "start-menu-track-docs-off",
    checkKey: "windows:3",
    title: "Zuletzt verwendete Dokumente nicht verfolgen",
    description: "Verhindert, dass Windows zuletzt geöffnete Dokumente für Startmenü und Sprunglisten erfasst.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "Start_TrackDocs", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "explorer-this-pc",
    checkKey: "windows:4",
    title: "Explorer startet mit „Dieser PC“",
    description: "Öffnet neue Explorer-Fenster direkt bei „Dieser PC“ statt bei „Schnellzugriff“ oder „Start“.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "LaunchTo", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "lock-screen-tips-off",
    checkKey: "windows:5",
    title: "Tipps und Hinweise auf dem Sperrbildschirm ausschalten",
    description: "Blendet Fun-Facts, Tipps und Werbehinweise auf dem Sperrbildschirm aus. Das Sperrbildschirm-Bild selbst bleibt unverändert.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "RotatingLockScreenOverlayEnabled", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "SubscribedContent-338387Enabled", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "lock-screen-spotlight-off",
    checkKey: "windows:6",
    title: "Windows Spotlight auf dem Sperrbildschirm ausschalten",
    description: "Der Sperrbildschirm verwendet ein festes Bild statt wechselnder Spotlight-Bilder. Eigene Fotos oder Diashows bleiben unverändert.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager", name: "RotatingLockScreenEnabled", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "autoplay-off",
    checkKey: "windows:7",
    title: "AutoPlay für Wechseldatenträger deaktivieren",
    description: "Verhindert, dass Windows beim Anschließen von USB-Sticks, Speicherkarten oder Datenträgern automatisch Aktionen startet.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\AutoplayHandlers", name: "DisableAutoplay", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "start-recommendations-off",
    checkKey: "windows:8",
    title: "Startmenü-Empfehlungen ausblenden",
    description: "Blendet die Empfehlungsliste im Windows-11-Startmenü aus. Angeheftete Apps und die Suche bleiben verfügbar.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "Start_IrisRecommendations", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "search-highlights-off",
    checkKey: "windows:9",
    title: "Such-Highlights in der Windows-Suche ausblenden",
    description: "Blendet wechselnde Such-Highlights und Illustrationen in der Windows-Suche aus. Die lokale Suche bleibt erhalten.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\SearchSettings", name: "IsDynamicSearchBoxEnabled", kind: "DWord", value: 0 },
    ],
  },

  /* ---------- Gaming ---------- */
  {
    id: "game-mode-on",
    checkKey: "gaming:0",
    title: "Windows-Spielmodus aktivieren",
    description: "Schaltet den automatischen Windows-Spielmodus ein. Windows priorisiert dann erkannte Spiele; bestimmte FPS-Werte werden nicht garantiert.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\GameBar", name: "AutoGameModeEnabled", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "game-dvr-history-off",
    checkKey: "gaming:1",
    title: "Game-DVR-Aufnahmeverlauf ausschalten",
    description: "Deaktiviert die historische Hintergrundaufnahme von Game DVR. Xbox-Aufnahmen stehen danach nicht mehr zur Verfügung.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR", name: "HistoricalCaptureEnabled", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "game-dvr-off",
    checkKey: "gaming:2",
    title: "Game DVR / Game Bar ausschalten",
    description: "Deaktiviert Hintergrundaufnahmen. Xbox Game Bar-Aufnahmen stehen dann nicht mehr zur Verfügung.",
    operations: [
      { subKey: "System\\GameConfigStore", name: "GameDVR_Enabled", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR", name: "AppCaptureEnabled", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "game-bar-tips-off",
    checkKey: "gaming:3",
    title: "Game Bar-Starttipps ausschalten",
    description: "Schaltet den Starttipp-Hinweis der Xbox Game Bar aus. Die Game Bar selbst bleibt verfügbar; je nach App-Version kann Windows den Hinweis erneut zeigen.",
    operations: [
      { subKey: "Software\\Microsoft\\GameBar", name: "ShowStartupPanel", kind: "DWord", value: 0 },
    ],
  },

  /* ---------- Performance ---------- */
  {
    id: "animations-off",
    checkKey: "performance:0",
    title: "Fensteranimationen deaktivieren",
    description: "Schaltet die Minimieren- und Maximieren-Animationen von Fenstern ab. Die Änderung wird nach dem nächsten Ab- und Anmelden vollständig übernommen.",
    premium: true,
    operations: [
      { subKey: "Control Panel\\Desktop\\WindowMetrics", name: "MinAnimate", kind: "String", value: "0" },
    ],
  },
  {
    id: "transparency-off",
    checkKey: "performance:1",
    title: "Transparenzeffekte deaktivieren",
    description: "Schaltet den Transparenzeffekt von Startmenü, Taskleiste und Fenstern ab. Die Oberfläche wird klarer und die Grafikkarte wird etwas weniger belastet.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", name: "EnableTransparency", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "startup-delay-off",
    checkKey: "performance:2",
    title: "Startverzögerung von Autostart-Apps deaktivieren",
    description: "Entfernt die künstliche Wartezeit, die Windows vor dem Start von Autostart-Programmen einlegt. Die Programme selbst werden nicht verändert.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Serialize", name: "StartupDelayInMSec", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Serialize", name: "WaitForIdleState", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "background-apps-off",
    checkKey: "performance:3",
    title: "Hintergrund-Apps deaktivieren",
    description: "Verhindert, dass Store- und UWP-Apps im Hintergrund weiterlaufen. Desktop-Programme bleiben möglich; Benachrichtigungen dieser Apps können ausbleiben.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications", name: "GlobalUserDisabled", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "taskbar-animations-off",
    checkKey: "performance:4",
    title: "Taskleisten-Animationen deaktivieren",
    description: "Schaltet Animationen der Taskleiste und Vorschauleisten ab. Unter Windows 11 wirkt der Wert je nach Build nur teilweise; der vorherige Wert wird gesichert.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "TaskbarAnimations", kind: "DWord", value: 0 },
    ],
  },

  /* ---------- Maus & Tastatur (input) ---------- */
  {
    id: "mouse-acceleration-off",
    checkKey: "input:0",
    title: "Mausbeschleunigung ausschalten",
    description: "Setzt die Mauszeigerbeschleunigung für dein Windows-Benutzerkonto zurück.",
    operations: [
      { subKey: "Control Panel\\Mouse", name: "MouseSpeed", kind: "String", value: "0" },
      { subKey: "Control Panel\\Mouse", name: "MouseThreshold1", kind: "String", value: "0" },
      { subKey: "Control Panel\\Mouse", name: "MouseThreshold2", kind: "String", value: "0" },
    ],
  },
  {
    id: "keyboard-repeat-fast",
    checkKey: "input:1",
    title: "Tastatur-Wiederholung beschleunigen",
    description: "Setzt die Wiederholungsrate auf das Maximum und die Verzögerung auf das Minimum. Windows übernimmt das nach dem nächsten Anmelden.",
    operations: [
      { subKey: "Control Panel\\Keyboard", name: "KeyboardSpeed", kind: "String", value: "31" },
      { subKey: "Control Panel\\Keyboard", name: "KeyboardDelay", kind: "String", value: "0" },
    ],
  },
  {
    id: "mouse-trails-off",
    checkKey: "input:2",
    title: "Mausspur deaktivieren",
    description: "Schaltet die sichtbare Zeigerspur der Maus ab. Das ändert nur die Darstellung, nicht die Mausgeschwindigkeit.",
    operations: [
      { subKey: "Control Panel\\Mouse", name: "MouseTrails", kind: "String", value: "0" },
    ],
  },
  {
    id: "mouse-sensitivity-default",
    checkKey: "input:3",
    title: "Mausgeschwindigkeit auf Standard setzen",
    description: "Setzt die Mausgeschwindigkeit auf den Windows-Standardwert 10 von 20 zurück. Die Mausbeschleunigung wird dabei nicht verändert.",
    operations: [
      { subKey: "Control Panel\\Mouse", name: "MouseSensitivity", kind: "String", value: "10" },
    ],
  },
  {
    id: "wheel-scroll-fast",
    checkKey: "input:4",
    title: "Mausrad: schneller scrollen (5 Zeilen)",
    description: "Stellt das Mausrad auf 5 Zeilen pro Raste statt der üblichen 3. Das Scrollen wird schneller; die Einstellung gilt pro Benutzerkonto.",
    operations: [
      { subKey: "Control Panel\\Desktop", name: "WheelScrollLines", kind: "String", value: "5" },
    ],
  },

  /* ---------- Datenschutz (privacy) ---------- */
  {
    id: "advertising-id-off",
    checkKey: "privacy:0",
    title: "Windows-Werbe-ID deaktivieren",
    description: "Deaktiviert die Werbe-ID für dieses Windows-Benutzerkonto.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo", name: "Enabled", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "location-access-off",
    checkKey: "privacy:1",
    title: "Standortzugriff für Apps deaktivieren",
    description: "Setzt den Standortzugriff für Apps auf „Verweigern“. Die Einstellung gilt für dein Windows-Benutzerkonto und wird vorher gesichert.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\location", name: "Value", kind: "String", value: "Deny" },
    ],
  },
  {
    id: "feedback-requests-off",
    checkKey: "privacy:2",
    title: "Windows-Feedbackanfragen deaktivieren",
    description: "Setzt die Feedback-Häufigkeit auf 0. Windows fragt dann nicht mehr regelmäßig nach Feedback.",
    operations: [
      { subKey: "Software\\Microsoft\\Siuf\\Rules", name: "NumberOfSIUFInPeriod", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Siuf\\Rules", name: "PeriodInNanoSeconds", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "tailored-experiences-off",
    checkKey: "privacy:3",
    title: "Maßgeschneiderte Erlebnisse deaktivieren",
    description: "Verhindert, dass Windows Diagnosedaten nutzt, um personalisierte Tipps, Werbung und Empfehlungen anzuzeigen.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Privacy", name: "TailoredExperiencesWithDiagnosticDataEnabled", kind: "DWord", value: 0 },
      { subKey: "Software\\Policies\\Microsoft\\Windows\\CloudContent", name: "DisableTailoredExperiencesWithDiagnosticData", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "app-launch-tracking-off",
    checkKey: "privacy:4",
    title: "App-Startverfolgung deaktivieren",
    description: "Verhindert, dass Windows gestartete Apps erfasst, um Startmenü und Suche zu verbessern.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "Start_TrackProgs", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "clipboard-history-off",
    checkKey: "privacy:5",
    title: "Zwischenablage-Verlauf deaktivieren",
    description: "Schaltet den Verlauf der Zwischenablage aus. Windows speichert dann keine kopierten Texte und Bilder für spätere Einfügungen; die Zwischenablage selbst funktioniert weiter.",
    operations: [
      { subKey: "Software\\Microsoft\\Clipboard", name: "EnableClipboardHistory", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "error-reporting-off",
    checkKey: "privacy:6",
    title: "Windows-Fehlerberichte deaktivieren",
    description: "Verhindert, dass Windows Fehlerberichte an Microsoft sendet. Abstürze von Programmen werden weiterhin angezeigt.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\Windows Error Reporting", name: "Disabled", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "online-speech-off",
    checkKey: "privacy:7",
    title: "Online-Spracherkennung deaktivieren",
    description: "Schaltet die cloudbasierte Spracherkennung für Spracheingabe und Diktat ab. Die Offline-Spracherkennung von Windows bleibt verfügbar.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Speech_OneCore\\Settings\\OnlineSpeechPrivacy", name: "HasAccepted", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "inking-typing-personalization-off",
    checkKey: "privacy:8",
    title: "Eingabe- und Handschrift-Sammlung deaktivieren",
    description: "Verhindert, dass Windows Tipp- und Handschriftdaten sowie Kontakte sammelt, um Wörterbücher und Vorschläge zu personalisieren.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\InputPersonalization", name: "RestrictImplicitTextCollection", kind: "DWord", value: 1 },
      { subKey: "Software\\Microsoft\\InputPersonalization", name: "RestrictImplicitInkCollection", kind: "DWord", value: 1 },
      { subKey: "Software\\Microsoft\\InputPersonalization\\TrainedDataStore", name: "HarvestContacts", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\CPSS\\Store\\InkingAndTypingPersonalization", name: "Value", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Personalization\\Settings", name: "AcceptedPrivacyPolicy", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "camera-access-off",
    checkKey: "privacy:9",
    title: "Kamera-Zugriff für Apps deaktivieren",
    description: "Verweigert Apps den Zugriff auf die Kamera, auch Desktop-Programmen. Kamera-Apps funktionieren erst nach dem Wiederherstellen; der Gerätetreiber bleibt aktiv.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam", name: "Value", kind: "String", value: "Deny" },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam\\NonPackaged", name: "Value", kind: "String", value: "Deny" },
    ],
  },
  {
    id: "microphone-access-off",
    checkKey: "privacy:10",
    title: "Mikrofon-Zugriff für Apps deaktivieren",
    description: "Verweigert Apps den Zugriff auf das Mikrofon, auch Desktop-Programmen. Sprach- und Videoanrufe funktionieren erst nach dem Wiederherstellen; der Gerätetreiber bleibt aktiv.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone", name: "Value", kind: "String", value: "Deny" },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone\\NonPackaged", name: "Value", kind: "String", value: "Deny" },
    ],
  },

  /* ---------- Energie (power) ---------- */
  {
    id: "screen-saver-off",
    checkKey: "power:0",
    title: "Bildschirmschoner deaktivieren",
    description: "Deaktiviert den Bildschirmschoner für dieses Windows-Benutzerkonto und verhindert dessen automatische Aktivierung.",
    operations: [
      { subKey: "Control Panel\\Desktop", name: "ScreenSaveActive", kind: "String", value: "0" },
    ],
  },
  {
    id: "screen-saver-lock-off",
    checkKey: "power:1",
    title: "Bildschirmschoner-Sperre deaktivieren",
    description: "Verhindert, dass Windows nach einem Bildschirmschoner automatisch zur Anmeldung zurückkehrt.",
    operations: [
      { subKey: "Control Panel\\Desktop", name: "ScreenSaveIsSecure", kind: "String", value: "0" },
    ],
  },
  {
    id: "screen-saver-timeout-10",
    checkKey: "power:2",
    title: "Bildschirmschoner nach 10 Minuten",
    description: "Setzt die Wartezeit bis zum Bildschirmschoner auf 10 Minuten statt eines längeren Hersteller- oder Standardwertes.",
    operations: [
      { subKey: "Control Panel\\Desktop", name: "ScreenSaveTimeOut", kind: "String", value: "600" },
    ],
  },
  {
    id: "display-off-10",
    checkKey: "power:3",
    title: "Bildschirm nach 10 Minuten ausschalten",
    description: "Schaltet den Bildschirm nach 10 Minuten für Netz- und Batteriebetrieb aus und sorgt damit für schnellere Energiesparzustände.",
    operations: [
      { subKey: "7516b95f-f776-4464-8c53-06167f40cc99", name: "3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e", kind: "PowerCfg", value: 600 },
    ],
  },
  {
    id: "sleep-after-30",
    checkKey: "power:4",
    title: "Ruhezustand nach 30 Minuten",
    description: "Versetzt den PC nach 30 Minuten Inaktivität in den Energiesparmodus. Gilt für Netz- und Batteriebetrieb.",
    operations: [
      { subKey: "238c9fa8-0aad-41ed-83f4-97be242c8f20", name: "29f6c1db-86da-48c5-9fdb-f2b67b1f44da", kind: "PowerCfg", value: 1800 },
    ],
  },
  {
    id: "disk-off-30",
    checkKey: "power:5",
    title: "Festplatten-Ruhezeit auf 30 Minuten",
    description: "Versetzt interne Festplatten nach 30 Minuten Inaktivität in die Ruhephase, um Energie zu sparen und Laufzeit zu verlängern.",
    operations: [
      { subKey: "0012ee47-9041-4b5d-9b77-535fba8b1442", name: "6738e2c4-e8a5-4a42-b16a-e040e769756e", kind: "PowerCfg", value: 1800 },
    ],
  },
  {
    id: "usb-suspend-off",
    checkKey: "power:6",
    title: "USB-Energiesparen deaktivieren",
    description: "Verhindert das Ausschalten angeschlossener USB-Geräte durch Windows und verbessert Stabilität bei Peripherie und Adaptern.",
    operations: [
      { subKey: "2a737441-1930-4402-8d77-b2bebba308a3", name: "48e6b7a6-50f5-4782-a5d4-53bb8f07e226", kind: "PowerCfg", value: 0 },
    ],
  },
  {
    id: "display-off-5",
    checkKey: "power:7",
    title: "Bildschirm nach 5 Minuten ausschalten",
    description: "Schaltet den Bildschirm besonders früh aus und senkt damit Verbrauch und Wärme deutlich.",
    operations: [
      { subKey: "7516b95f-f776-4464-8c53-06167f40cc99", name: "3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e", kind: "PowerCfg", value: 300 },
    ],
  },
  {
    id: "display-off-never",
    checkKey: "power:8",
    title: "Bildschirm nie automatisch ausschalten",
    description: "Deaktiviert das automatische Abschalten des Displays für Netz- und Batteriebetrieb.",
    operations: [
      { subKey: "7516b95f-f776-4464-8c53-06167f40cc99", name: "3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e", kind: "PowerCfg", value: 0 },
    ],
  },
  {
    id: "sleep-after-15",
    checkKey: "power:9",
    title: "Ruhezustand nach 15 Minuten",
    description: "Versetzt den PC nach 15 Minuten Inaktivität in den Energiesparmodus.",
    operations: [
      { subKey: "238c9fa8-0aad-41ed-83f4-97be242c8f20", name: "29f6c1db-86da-48c5-9fdb-f2b67b1f44da", kind: "PowerCfg", value: 900 },
    ],
  },
  {
    id: "sleep-never",
    checkKey: "power:10",
    title: "Ruhezustand nie automatisch",
    description: "Verhindert, dass Windows den PC nach Inaktivität automatisch in den Energiesparmodus versetzt.",
    operations: [
      { subKey: "238c9fa8-0aad-41ed-83f4-97be242c8f20", name: "29f6c1db-86da-48c5-9fdb-f2b67b1f44da", kind: "PowerCfg", value: 0 },
    ],
  },
  {
    id: "disk-off-10",
    checkKey: "power:11",
    title: "Festplatten-Ruhezeit auf 10 Minuten",
    description: "Versetzt interne Laufwerke früher in die Ruhephase und reduziert Last, Geräusch und Stromverbrauch.",
    operations: [
      { subKey: "0012ee47-9041-4b5d-9b77-535fba8b1442", name: "6738e2c4-e8a5-4a42-b16a-e040e769756e", kind: "PowerCfg", value: 600 },
    ],
  },
  {
    id: "disk-never",
    checkKey: "power:12",
    title: "Festplatten nie ausschalten",
    description: "Deaktiviert die automatische Festplatten-Ruhephase für maximale Antwortgeschwindigkeit.",
    operations: [
      { subKey: "0012ee47-9041-4b5d-9b77-535fba8b1442", name: "6738e2c4-e8a5-4a42-b16a-e040e769756e", kind: "PowerCfg", value: 0 },
    ],
  },
  {
    id: "wake-timers-disable",
    checkKey: "power:13",
    title: "Weckzeitgeber deaktivieren",
    description: "Verhindert, dass geplante Aufgaben oder Anwendungen den PC aus dem Energiesparmodus aufwecken.",
    operations: [
      { subKey: "238c9fa8-0aad-41ed-83f4-97be242c8f20", name: "bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d", kind: "PowerCfg", value: 0 },
    ],
  },
  {
    id: "pcie-aspm-off",
    checkKey: "power:14",
    title: "PCIe-Energiesparen deaktivieren",
    description: "Deaktiviert PCIe-ASPMPower-saving für stabilere GPU-, NVMe- und Adapterverbindungen.",
    operations: [
      { subKey: "501a4d13-42af-4429-9fd1-a8218c268e20", name: "ee12f906-d277-404b-b6da-e5fa1a576df5", kind: "PowerCfg", value: 0 },
    ],
  },
  {
    id: "hibernate-off",
    checkKey: "power:15",
    title: "Ruhemodus und Schnellstart deaktivieren",
    description: "Deaktiviert die Windows-Ruhezustandsdatei und den Schnellstart. Kann bei Support oder Dual-Boot helfen und Speicherplatz freigeben.",
    operations: [
      { subKey: "SYSTEM", name: "HIBERNATE", kind: "Hibernate", value: 0 },
    ],
  },

  /* ---------- Explorer & Menüs (registry) ---------- */
  {
    id: "menu-delay-zero",
    checkKey: "registry:0",
    title: "Menüverzögerung auf 0 setzen",
    description: "Entfernt die kurze Wartezeit beim Öffnen von Windows-Menüs.",
    operations: [
      { subKey: "Control Panel\\Desktop", name: "MenuShowDelay", kind: "String", value: "0" },
    ],
  },
  {
    id: "show-file-extensions",
    checkKey: "registry:1",
    title: "Dateinamenerweiterungen anzeigen",
    description: "Zeigt Dateiendungen wie .exe, .jpg oder .txt im Explorer an. Das ändert keine Dateien.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "HideFileExt", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "show-hidden-files",
    checkKey: "registry:2",
    title: "Versteckte Dateien anzeigen",
    description: "Zeigt versteckte Dateien und Ordner im Explorer. Geschützte Systemdateien bleiben weiterhin verborgen.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "Hidden", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "explorer-full-path",
    checkKey: "registry:3",
    title: "Vollständigen Pfad in Titelleiste anzeigen",
    description: "Zeigt den Ordnerpfad im Titel des Explorer-Fensters an. Der Explorer übernimmt die Änderung nach einem Neustart.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "FullPath", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "quick-access-recent-off",
    checkKey: "registry:4",
    title: "Zuletzt verwendete Dateien im Schnellzugriff ausblenden",
    description: "Blendet zuletzt verwendete und häufig verwendete Dateien im Explorer-Schnellzugriff aus. Die Dateien selbst bleiben unverändert.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer", name: "ShowRecent", kind: "DWord", value: 0 },
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer", name: "ShowFrequent", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "taskbar-search-off",
    checkKey: "registry:5",
    title: "Suchfeld in der Taskleiste ausblenden",
    description: "Blendet das Windows-Suchfeld aus der Taskleiste aus. Die Suche bleibt über die Starttaste verfügbar; die Taskleiste übernimmt das nach einem Neustart des Explorers.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Search", name: "SearchboxTaskbarMode", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "taskbar-left",
    checkKey: "registry:6",
    title: "Taskleiste linksbündig ausrichten",
    description: "Richtet Start-Schaltfläche, Suche und Apps am linken Rand der Taskleiste aus (Windows 11). Danach ist ein Neustart des Explorers oder ein erneutes Anmelden nötig.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "TaskbarAl", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "taskbar-widgets-off",
    checkKey: "registry:7",
    title: "Widgets-Schaltfläche ausblenden",
    description: "Blendet die Widgets-Schaltfläche aus der Taskleiste aus (Windows 11). Die Widgets-App bleibt installiert; je nach Build kann ein Explorer-Neustart nötig sein.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "TaskbarDa", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "taskbar-taskview-off",
    checkKey: "registry:8",
    title: "Aufgabenansicht-Schaltfläche ausblenden",
    description: "Blendet die Schaltfläche für die Aufgabenansicht aus der Taskleiste aus. Die Tastenkombination Windows+Tab bleibt verfügbar.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "ShowTaskViewButton", kind: "DWord", value: 0 },
    ],
  },
  {
    id: "taskbar-clock-seconds",
    checkKey: "registry:9",
    title: "Sekunden in der Taskleisten-Uhr anzeigen",
    description: "Zeigt zusätzlich zu Stunden und Minuten auch die Sekunden in der Uhr der Taskleiste an. In der Regel ist ein Neustart des Explorers nötig.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "ShowSecondsInSystemClock", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "explorer-compact-mode",
    checkKey: "registry:10",
    title: "Kompakte Ordneransicht im Explorer",
    description: "Stellt den Explorer auf die kompakte Ansicht mit engeren Zeilenabständen um (Windows 11). Inhalte und Dateien bleiben unverändert.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "UseCompactMode", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "hide-desktop-icons",
    checkKey: "registry:11",
    title: "Desktop-Symbole ausblenden",
    description: "Blendet alle Symbole auf dem Desktop aus, ohne Dateien zu löschen. Über das Desktop-Kontextmenü oder nach dem Wiederherstellen sind sie wieder sichtbar.",
    premium: true,
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "HideIcons", kind: "DWord", value: 1 },
    ],
  },
  {
    id: "sync-provider-notifications-off",
    checkKey: "registry:12",
    title: "Synchronisierungs-Hinweise im Explorer ausblenden",
    description: "Blendet Benachrichtigungen von Cloud-Speichern wie OneDrive im Explorer aus. Die Synchronisierung selbst läuft weiter.",
    operations: [
      { subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "ShowSyncProviderNotifications", kind: "DWord", value: 0 },
    ],
  },
];

module.exports = { TWEAKS };
