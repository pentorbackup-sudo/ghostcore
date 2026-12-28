const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { createHash } = require("crypto");

const BACKUP_KEY = "ghostcore.windows-management-backups";
const STARTUP_SUBKEYS = [
  "Software\\Microsoft\\Windows\\CurrentVersion\\Run",
  "Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce",
];
const STARTUP_EXTENSIONS = new Set([".lnk", ".url", ".exe", ".cmd", ".bat", ".vbs", ".js", ".ps1"]);
const SERVICE_MODES = new Set(["Automatic", "Manual", "Disabled"]);
const SERVICE_STATES = new Set(["Running", "Stopped"]);
const SERVICE_CATALOG = [
  { id: "sysmain", name: "SysMain", title: "SysMain", description: "Windows-Dienst für Speicheroptimierung. Änderungen können Start- und Ladezeiten beeinflussen.", risk: "Mittel", recommendedMode: "Automatic" },
  { id: "windows-search", name: "WSearch", title: "Windows Search", description: "Indexiert Inhalte für schnellere Suchergebnisse. Manuell kann die Suche verzögert sein.", risk: "Mittel", recommendedMode: "Automatic" },
  { id: "print-spooler", name: "Spooler", title: "Druckwarteschlange", description: "Erforderlich für lokale und Netzwerkdrucker. Nur ändern, wenn du nicht druckst.", risk: "Mittel", recommendedMode: "Automatic" },
  { id: "bluetooth", name: "bthserv", title: "Bluetooth-Unterstützung", description: "Erforderlich für Bluetooth-Geräte, Controller und Audio.", risk: "Mittel", recommendedMode: "Manual" },
  { id: "geolocation", name: "lfsvc", title: "Geolocation-Dienst", description: "Stellt Standortfunktionen für Windows und Apps bereit.", risk: "Mittel", recommendedMode: "Manual" },
  { id: "fax", name: "Fax", title: "Fax", description: "Legacy-Faxdienst. Faxfunktionen stehen bei Deaktivierung nicht zur Verfügung.", risk: "Niedrig", recommendedMode: "Disabled" },
  { id: "remote-registry", name: "RemoteRegistry", title: "Remote Registry", description: "Ermöglicht entfernte Registry-Zugriffe. Deaktivieren verbessert die Sicherheit; Fernverwaltung kann betroffen sein.", risk: "Niedrig", recommendedMode: "Disabled" },
  { id: "xbox-auth", name: "XblAuthManager", title: "Xbox Live Auth Manager", description: "Für Xbox-Anmeldung, Xbox Live und einige Game-Pass-Funktionen.", risk: "Mittel", recommendedMode: "Manual" },
  { id: "xbox-save", name: "XblGameSave", title: "Xbox Live Game Save", description: "Synchronisiert Spielstände für unterstützte Xbox-Spiele.", risk: "Mittel", recommendedMode: "Manual" },
  { id: "xbox-network", name: "XboxNetApiSvc", title: "Xbox Live Networking", description: "Netzwerkfunktionen für Xbox Live und bestimmte Spiele.", risk: "Mittel", recommendedMode: "Manual" },
  { id: "xbox-accessory", name: "XboxGipSvc", title: "Xbox Accessory Management", description: "Unterstützt Xbox-Zubehör und Controller.", risk: "Mittel", recommendedMode: "Manual" },
];

const DEBLOAT_CATALOG = [
  { id: "clipchamp", packageName: "Clipchamp.Clipchamp", title: "Clipchamp", description: "Microsoft-Videoeditor." },
  { id: "bing-news", packageName: "Microsoft.BingNews", title: "Microsoft Nachrichten", description: "Nachrichten-App." },
  { id: "bing-weather", packageName: "Microsoft.BingWeather", title: "Microsoft Wetter", description: "Wetter-App." },
  { id: "solitaire", packageName: "Microsoft.MicrosoftSolitaireCollection", title: "Microsoft Solitaire Collection", description: "Vorinstallierte Kartenspiel-Sammlung." },
  { id: "get-help", packageName: "Microsoft.GetHelp", title: "Hilfe anfordern", description: "Microsoft-Support-App." },
  { id: "get-started", packageName: "Microsoft.Getstarted", title: "Tipps", description: "Windows-Einführungs-App." },
  { id: "feedback-hub", packageName: "Microsoft.WindowsFeedbackHub", title: "Feedback Hub", description: "App zum Senden von Windows-Feedback." },
  { id: "office-hub", packageName: "Microsoft.MicrosoftOfficeHub", title: "Microsoft 365 (Office)", description: "Office-Start-App; installierte Office-Programme bleiben unangetastet." },
  { id: "maps", packageName: "Microsoft.WindowsMaps", title: "Karten", description: "Windows-Karten-App." },
  { id: "zune-music", packageName: "Microsoft.ZuneMusic", title: "Media Player (Legacy)", description: "Ältere Musik-App. Der aktuelle Windows Media Player bleibt erhalten." },
  { id: "zune-video", packageName: "Microsoft.ZuneVideo", title: "Filme & TV", description: "Ältere Video-App." },
  { id: "power-automate", packageName: "Microsoft.PowerAutomateDesktop", title: "Power Automate", description: "Desktop-Automatisierung. Eigene Flows stehen danach nicht mehr zur Verfügung." },
];

const POWERSHELL_SCRIPT = String.raw`
param([Parameter(Mandatory = $true)][string]$PayloadPath)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Test-Administrator {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-ServiceDefinition([string]$id) {
  $definition = @($data.services | Where-Object { [string]$_.id -ceq $id }) | Select-Object -First 1
  if ($null -eq $definition) { throw 'Der angeforderte Dienst steht nicht auf der unterstützten Liste.' }
  return $definition
}

$script:serviceInventory = $null
function Get-ServiceRecord([string]$id) {
  $definition = Get-ServiceDefinition $id
  if ($null -eq $script:serviceInventory) {
    $script:serviceInventory = @(Get-CimInstance -ClassName Win32_Service -ErrorAction Stop)
  }
  $service = $script:serviceInventory |
    Where-Object { $_.Name -ceq [string]$definition.name } | Select-Object -First 1
  if ($null -eq $service) {
    return [ordered]@{ id = $id; name = [string]$definition.name; title = [string]$definition.title; available = $false }
  }
  $startMode = switch ([string]$service.StartMode) {
    'Auto' { 'Automatic' }
    'Manual' { 'Manual' }
    'Disabled' { 'Disabled' }
    default { [string]$service.StartMode }
  }
  return [ordered]@{
    id = $id
    name = [string]$definition.name
    title = [string]$definition.title
    description = [string]$definition.description
    risk = [string]$definition.risk
    recommendedMode = [string]$definition.recommendedMode
    available = $true
    state = [string]$service.State
    startMode = [string]$startMode
    processId = [int]$service.ProcessId
  }
}

function Assert-Administrator {
  if (-not (Test-Administrator)) { throw 'Administratorrechte erforderlich. Starte Ghost Core über „Als Admin neu starten“.' }
}

function Get-StartupRoots {
  return @(
    [ordered]@{ scope = 'user'; path = [Environment]::GetFolderPath([Environment+SpecialFolder]::Startup) },
    [ordered]@{ scope = 'allUsers'; path = [Environment]::GetFolderPath([Environment+SpecialFolder]::CommonStartup) }
  ) | Where-Object { $_.path }
}

function Get-StartupRegistryEntries {
  $entries = @()
  foreach ($rootName in @('HKCU', 'HKLM')) {
    $viewNames = @('Registry32')
    if ([Environment]::Is64BitOperatingSystem) { $viewNames = @('Registry64', 'Registry32') }
    foreach ($viewName in $viewNames) {
      $hive = if ($rootName -eq 'HKCU') { [Microsoft.Win32.RegistryHive]::CurrentUser } else { [Microsoft.Win32.RegistryHive]::LocalMachine }
      $view = [Microsoft.Win32.RegistryView]::$viewName
      $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
      try {
        foreach ($subKeyName in $data.startupSubkeys) {
          $key = $baseKey.OpenSubKey([string]$subKeyName, $false)
          if ($null -eq $key) { continue }
          try {
            foreach ($name in $key.GetValueNames()) {
              if ([string]::IsNullOrWhiteSpace([string]$name)) { continue }
              $kind = [string]$key.GetValueKind([string]$name)
              if ($kind -notin @('String', 'ExpandString')) { continue }
              $command = [string]$key.GetValue([string]$name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
              $entries += [ordered]@{
                kind = 'registry'
                root = $rootName
                view = $viewName
                subKey = [string]$subKeyName
                name = [string]$name
                valueKind = $kind
                command = $command
                scope = if ($rootName -eq 'HKLM') { 'allUsers' } else { 'user' }
              }
            }
          } finally { $key.Dispose() }
        }
      } finally { $baseKey.Dispose() }
    }
  }
  return $entries
}

function Get-StartupEntries {
  $entries = @(Get-StartupRegistryEntries)
  $allowedExtensions = @('.lnk', '.url', '.exe', '.cmd', '.bat', '.vbs', '.js', '.ps1')
  foreach ($root in (Get-StartupRoots)) {
    if (-not (Test-Path -LiteralPath $root.path -PathType Container)) { continue }
    foreach ($file in @(Get-ChildItem -LiteralPath $root.path -File -ErrorAction Stop)) {
      if ($file.Extension.ToLowerInvariant() -notin $allowedExtensions) { continue }
      $entries += [ordered]@{
        kind = 'folder'
        scope = [string]$root.scope
        path = [string]$file.FullName
        name = [string]$file.Name
        command = ''
      }
    }
  }
  return $entries
}

function Assert-StartupEntry($entry) {
  if ([string]$entry.kind -eq 'registry') {
    if ([string]$entry.root -notin @('HKCU', 'HKLM') -or
        [string]$entry.view -notin @('Registry64', 'Registry32') -or
        [string]$entry.subKey -notin @($data.startupSubkeys) -or
        [string]$entry.valueKind -notin @('String', 'ExpandString') -or
        [string]::IsNullOrWhiteSpace([string]$entry.name)) {
      throw 'Der Autostart-Registryeintrag ist nicht unterstützt.'
    }
    if ([string]$entry.root -eq 'HKLM') { Assert-Administrator }
    return
  }
  if ([string]$entry.kind -eq 'folder') {
    $root = @(Get-StartupRoots | Where-Object { [string]$_.scope -ceq [string]$entry.scope }) | Select-Object -First 1
    if ($null -eq $root) { throw 'Der Autostart-Ordner ist nicht unterstützt.' }
    $fullPath = [IO.Path]::GetFullPath([string]$entry.path)
    $rootPath = [IO.Path]::GetFullPath([string]$root.path).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if (-not $fullPath.StartsWith($rootPath, [StringComparison]::OrdinalIgnoreCase) -or
        [IO.Path]::GetExtension($fullPath).ToLowerInvariant() -notin @('.lnk', '.url', '.exe', '.cmd', '.bat', '.vbs', '.js', '.ps1')) {
      throw 'Der Autostart-Dateipfad liegt außerhalb der unterstützten Startordner.'
    }
    if ([string]$entry.scope -eq 'allUsers') { Assert-Administrator }
    return
  }
  throw 'Der Autostart-Eintrag hat einen ungültigen Typ.'
}

function Disable-StartupEntry($entry, [string]$parkedPath) {
  Assert-StartupEntry $entry
  if ([string]$entry.kind -eq 'registry') {
    $hive = if ([string]$entry.root -eq 'HKCU') { [Microsoft.Win32.RegistryHive]::CurrentUser } else { [Microsoft.Win32.RegistryHive]::LocalMachine }
    $view = [Enum]::Parse([Microsoft.Win32.RegistryView], [string]$entry.view)
    $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
    try {
      $key = $baseKey.OpenSubKey([string]$entry.subKey, $true)
      if ($null -eq $key) { throw 'Der Registry-Schlüssel wurde nicht gefunden.' }
      try {
        if (@($key.GetValueNames()) -notcontains [string]$entry.name) { throw 'Der Autostart-Eintrag wurde inzwischen geändert.' }
        $kind = [string]$key.GetValueKind([string]$entry.name)
        $value = [string]$key.GetValue([string]$entry.name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if ($kind -cne [string]$entry.valueKind -or $value -cne [string]$entry.command) {
          throw 'Der Autostart-Eintrag wurde seit dem Scan geändert. Scanne erneut.'
        }
        $key.DeleteValue([string]$entry.name, $false)
      } finally { $key.Dispose() }
    } finally { $baseKey.Dispose() }
    return
  }
  if (-not (Test-Path -LiteralPath $entry.path -PathType Leaf)) { throw 'Die Autostart-Datei existiert nicht mehr.' }
  if (Test-Path -LiteralPath $parkedPath) { throw 'Für diese Autostart-Datei existiert bereits eine Sicherungsdatei.' }
  $parkedRoot = [IO.Path]::GetFullPath([string]$data.startupBackupRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  $parkedFullPath = [IO.Path]::GetFullPath($parkedPath)
  if (-not $parkedFullPath.StartsWith($parkedRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Der Sicherungspfad liegt außerhalb des Ghost-Core-Benutzerordners.'
  }
  New-Item -ItemType Directory -Path $data.startupBackupRoot -Force | Out-Null
  Move-Item -LiteralPath $entry.path -Destination $parkedFullPath -ErrorAction Stop
}

function Restore-StartupEntry($entry, [string]$parkedPath) {
  Assert-StartupEntry $entry
  if ([string]$entry.kind -eq 'registry') {
    $hive = if ([string]$entry.root -eq 'HKCU') { [Microsoft.Win32.RegistryHive]::CurrentUser } else { [Microsoft.Win32.RegistryHive]::LocalMachine }
    $view = [Enum]::Parse([Microsoft.Win32.RegistryView], [string]$entry.view)
    $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
    try {
      $key = $baseKey.CreateSubKey([string]$entry.subKey, $true)
      try {
        if (@($key.GetValueNames()) -contains [string]$entry.name) { throw 'Der Autostart-Eintrag ist bereits vorhanden; er wurde nicht überschrieben.' }
        $kind = [Microsoft.Win32.RegistryValueKind]::String
        if ([string]$entry.valueKind -eq 'ExpandString') { $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString }
        $key.SetValue([string]$entry.name, [string]$entry.command, $kind)
      } finally { $key.Dispose() }
    } finally { $baseKey.Dispose() }
    return
  }
  if (-not (Test-Path -LiteralPath $parkedPath -PathType Leaf)) { throw 'Die gesicherte Autostart-Datei fehlt.' }
  if (Test-Path -LiteralPath $entry.path) { throw 'Am ursprünglichen Ort liegt bereits eine Datei; sie wurde nicht überschrieben.' }
  New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName([string]$entry.path)) -Force | Out-Null
  Move-Item -LiteralPath $parkedPath -Destination ([string]$entry.path) -ErrorAction Stop
}

function Get-DebloatInventory {
  $administrator = Test-Administrator
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $currentSid = [string]$identity.User.Value
  $provisionedPackages = @()
  $installedInventory = @()
  if ($administrator) {
    $provisionedPackages = @(Get-AppxProvisionedPackage -Online -ErrorAction Stop)
    $installedInventory = @(Get-AppxPackage -AllUsers -ErrorAction Stop)
  } else {
    $installedInventory = @(Get-AppxPackage -ErrorAction Stop)
  }
  $apps = @(
    foreach ($definition in $data.apps) {
      $installed = @($installedInventory | Where-Object { $_.Name -ceq [string]$definition.packageName })
      $currentUserInstalled = $false
      $userCount = 0
      foreach ($package in $installed) {
        if ($administrator) {
          foreach ($userInfo in @($package.PackageUserInformation)) {
            if ([string]$userInfo.InstallState -eq 'Installed') {
              $userCount += 1
              if ([string]$userInfo.UserSecurityId.Value -eq $currentSid) { $currentUserInstalled = $true }
            }
          }
        } else {
          $userCount += 1
          $currentUserInstalled = $true
        }
      }
      $provisioned = if ($administrator) {
        @($provisionedPackages | Where-Object { $_.DisplayName -ceq [string]$definition.packageName }).Count
      } else { 0 }
      [ordered]@{
        id = [string]$definition.id
        packageName = [string]$definition.packageName
        title = [string]$definition.title
        description = [string]$definition.description
        currentUserInstalled = [bool]$currentUserInstalled
        installedUserCount = [int]$userCount
        provisionedCount = [int]$provisioned
      }
    }
  )
  return [ordered]@{ isAdmin = [bool]$administrator; apps = $apps }
}

try {
  $data = [IO.File]::ReadAllText($PayloadPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
  $result = switch ([string]$data.mode) {
    'services-scan' {
      $records = @(
        foreach ($definition in $data.services) { Get-ServiceRecord ([string]$definition.id) }
      )
      [ordered]@{ isAdmin = [bool](Test-Administrator); services = $records }
      break
    }
    'service-get' {
      Get-ServiceRecord ([string]$data.id)
      break
    }
    'service-mode' {
      Assert-Administrator
      if ([string]$data.startMode -notin @('Automatic', 'Manual', 'Disabled')) { throw 'Der Starttyp wird nicht unterstützt.' }
      $service = Get-ServiceRecord ([string]$data.id)
      if (-not $service.available) { throw 'Der Windows-Dienst ist nicht installiert.' }
      if ([string]$service.state -cne [string]$data.expectedState -or [string]$service.startMode -cne [string]$data.expectedStartMode) {
        throw 'Der Windows-Dienst wurde seit dem Scan geändert. Scanne erneut.'
      }
      Set-Service -Name ([string]$service.name) -StartupType ([string]$data.startMode) -ErrorAction Stop
      $script:serviceInventory = $null
      $updated = Get-ServiceRecord ([string]$data.id)
      if ([string]$updated.startMode -cne [string]$data.startMode) { throw 'Windows hat den neuen Dienst-Starttyp nicht bestätigt.' }
      [ordered]@{ success = $true; startMode = [string]$updated.startMode; state = [string]$updated.state }
      break
    }
    'service-state' {
      Assert-Administrator
      if ([string]$data.action -notin @('start', 'stop')) { throw 'Die Dienstaktion wird nicht unterstützt.' }
      $service = Get-ServiceRecord ([string]$data.id)
      if (-not $service.available) { throw 'Der Windows-Dienst ist nicht installiert.' }
      if ([string]$service.state -cne [string]$data.expectedState -or [string]$service.startMode -cne [string]$data.expectedStartMode) {
        throw 'Der Windows-Dienst wurde seit dem Scan geändert. Scanne erneut.'
      }
      if ([string]$data.action -eq 'start') {
        Start-Service -Name ([string]$service.name) -ErrorAction Stop
        $targetState = [System.ServiceProcess.ServiceControllerStatus]::Running
      } else {
        Stop-Service -Name ([string]$service.name) -ErrorAction Stop
        $targetState = [System.ServiceProcess.ServiceControllerStatus]::Stopped
      }
      $controller = Get-Service -Name ([string]$service.name) -ErrorAction Stop
      $controller.WaitForStatus($targetState, [TimeSpan]::FromSeconds(30))
      $script:serviceInventory = $null
      $updated = Get-ServiceRecord ([string]$data.id)
      $expectedState = if ([string]$data.action -eq 'start') { 'Running' } else { 'Stopped' }
      if ([string]$updated.state -cne $expectedState) { throw 'Windows hat den neuen Dienstzustand nicht bestätigt.' }
      [ordered]@{ success = $true; startMode = [string]$updated.startMode; state = [string]$updated.state }
      break
    }
    'service-restore' {
      Assert-Administrator
      $service = Get-ServiceRecord ([string]$data.id)
      if (-not $service.available) { throw 'Der Windows-Dienst ist nicht installiert.' }
      if ([string]$service.state -cne [string]$data.expectedState -or [string]$service.startMode -cne [string]$data.expectedStartMode) {
        throw 'Der Windows-Dienst wurde seit dem Scan geändert. Scanne erneut.'
      }
      if ([string]$data.originalStartMode -notin @('Automatic', 'Manual', 'Disabled') -or
          [string]$data.originalState -notin @('Running', 'Stopped')) {
        throw 'Die gesicherte Dienstkonfiguration ist ungültig.'
      }
      if ([string]$data.originalState -eq 'Running' -and
          [string]$service.state -ne 'Running' -and
          [string]$data.originalStartMode -eq 'Disabled') {
        Set-Service -Name ([string]$service.name) -StartupType Manual -ErrorAction Stop
        Start-Service -Name ([string]$service.name) -ErrorAction Stop
        $controller = Get-Service -Name ([string]$service.name) -ErrorAction Stop
        $controller.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Running, [TimeSpan]::FromSeconds(30))
        Set-Service -Name ([string]$service.name) -StartupType Disabled -ErrorAction Stop
      } else {
        Set-Service -Name ([string]$service.name) -StartupType ([string]$data.originalStartMode) -ErrorAction Stop
        if ([string]$data.originalState -eq 'Running' -and [string]$service.state -ne 'Running') {
          Start-Service -Name ([string]$service.name) -ErrorAction Stop
        } elseif ([string]$data.originalState -eq 'Stopped' -and [string]$service.state -ne 'Stopped') {
          Stop-Service -Name ([string]$service.name) -ErrorAction Stop
        }
      }
      $targetState = if ([string]$data.originalState -eq 'Running') {
        [System.ServiceProcess.ServiceControllerStatus]::Running
      } else {
        [System.ServiceProcess.ServiceControllerStatus]::Stopped
      }
      $controller = Get-Service -Name ([string]$service.name) -ErrorAction Stop
      $controller.WaitForStatus($targetState, [TimeSpan]::FromSeconds(30))
      $script:serviceInventory = $null
      $updated = Get-ServiceRecord ([string]$data.id)
      if ([string]$updated.startMode -cne [string]$data.originalStartMode -or
          [string]$updated.state -cne [string]$data.originalState) {
        throw 'Windows hat die gesicherte Dienstkonfiguration nicht bestätigt.'
      }
      [ordered]@{ success = $true; startMode = [string]$updated.startMode; state = [string]$updated.state }
      break
    }
    'startup-scan' {
      [ordered]@{ isAdmin = [bool](Test-Administrator); items = @(Get-StartupEntries) }
      break
    }
    'startup-disable' {
      Disable-StartupEntry $data.entry ([string]$data.parkedPath)
      [ordered]@{ success = $true }
      break
    }
    'startup-restore' {
      Restore-StartupEntry $data.entry ([string]$data.parkedPath)
      [ordered]@{ success = $true }
      break
    }
    'debloat-scan' {
      Get-DebloatInventory
      break
    }
    'debloat-remove-current' {
      $definition = @($data.apps | Where-Object { [string]$_.id -ceq [string]$data.id }) | Select-Object -First 1
      if ($null -eq $definition) { throw 'Die App steht nicht auf der unterstützten Liste.' }
      $packages = @(Get-AppxPackage -Name ([string]$definition.packageName) -ErrorAction Stop)
      if ($packages.Count -eq 0) { throw 'Die App ist für dieses Benutzerkonto nicht installiert.' }
      foreach ($package in $packages) {
        Remove-AppxPackage -Package ([string]$package.PackageFullName) -ErrorAction Stop
      }
      $remaining = @(Get-AppxPackage -Name ([string]$definition.packageName) -ErrorAction Stop)
      if ($remaining.Count -gt 0) { throw 'Windows meldet das App-Paket nach der Entfernung weiterhin als installiert.' }
      [ordered]@{ success = $true; removedPackages = [int]$packages.Count }
      break
    }
    'debloat-remove-all' {
      Assert-Administrator
      $definition = @($data.apps | Where-Object { [string]$_.id -ceq [string]$data.id }) | Select-Object -First 1
      if ($null -eq $definition) { throw 'Die App steht nicht auf der unterstützten Liste.' }
      $packages = @(Get-AppxPackage -AllUsers -ErrorAction Stop | Where-Object { $_.Name -ceq [string]$definition.packageName })
      $removedPackages = 0
      foreach ($package in $packages) {
        Remove-AppxPackage -Package ([string]$package.PackageFullName) -AllUsers -ErrorAction Stop
        $removedPackages += 1
      }
      $provisioned = @(Get-AppxProvisionedPackage -Online -ErrorAction Stop |
        Where-Object { $_.DisplayName -ceq [string]$definition.packageName })
      foreach ($package in $provisioned) {
        Remove-AppxProvisionedPackage -Online -PackageName ([string]$package.PackageName) -ErrorAction Stop | Out-Null
      }
      $remainingPackages = @(Get-AppxPackage -AllUsers -ErrorAction Stop |
        Where-Object { $_.Name -ceq [string]$definition.packageName })
      $remainingProvisioned = @(Get-AppxProvisionedPackage -Online -ErrorAction Stop |
        Where-Object { $_.DisplayName -ceq [string]$definition.packageName })
      if ($remainingPackages.Count -gt 0 -or $remainingProvisioned.Count -gt 0) {
        throw 'Windows meldet weiterhin installierte oder provisionierte Pakete.'
      }
      [ordered]@{ success = $true; removedPackages = [int]$removedPackages; deprovisionedPackages = [int]$provisioned.Count }
      break
    }
    default { throw 'Unbekannte Windows-Verwaltungsaktion.' }
  }
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $result -Compress -Depth 8))
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
`;

function getStartupEntryId(entry) {
  validateStartupEntry(entry);
  const identity = entry.kind === "registry"
    ? ["registry", entry.root, entry.view, entry.subKey, entry.name]
    : ["folder", entry.scope, path.win32.normalize(entry.path).toLowerCase()];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 32);
}

function validateStartupEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error("Der Autostart-Eintrag ist ungültig.");
  }
  if (entry.kind === "registry") {
    if (!["HKCU", "HKLM"].includes(entry.root) ||
        !["Registry64", "Registry32"].includes(entry.view) ||
        !STARTUP_SUBKEYS.includes(entry.subKey) ||
        !["String", "ExpandString"].includes(entry.valueKind) ||
        typeof entry.name !== "string" || !entry.name.trim() || entry.name.length > 256 ||
        typeof entry.command !== "string" || entry.command.length > 32768) {
      throw new Error("Der Autostart-Registryeintrag wird nicht unterstützt.");
    }
    return;
  }
  if (entry.kind === "folder") {
    if (!["user", "allUsers"].includes(entry.scope) || typeof entry.path !== "string" ||
        !path.win32.isAbsolute(entry.path) ||
        !STARTUP_EXTENSIONS.has(path.win32.extname(entry.path).toLowerCase()) ||
        path.win32.basename(entry.path) !== entry.name) {
      throw new Error("Der Autostart-Dateieintrag wird nicht unterstützt.");
    }
    return;
  }
  throw new Error("Der Autostart-Eintrag hat einen unbekannten Typ.");
}

function sameStartupEntry(left, right) {
  if (!left || !right || left.kind !== right.kind) return false;
  if (left.kind === "registry") {
    return left.root === right.root &&
      left.view === right.view &&
      left.subKey === right.subKey &&
      left.name === right.name &&
      left.valueKind === right.valueKind &&
      left.command === right.command;
  }
  return left.scope === right.scope &&
    path.win32.normalize(left.path).toLowerCase() === path.win32.normalize(right.path).toLowerCase();
}

function validateServiceMode(mode) {
  if (!SERVICE_MODES.has(mode)) throw new Error("Der Dienst-Starttyp wird nicht unterstützt.");
  return mode;
}

function validateServiceState(state) {
  if (!SERVICE_STATES.has(state)) throw new Error("Der Dienstzustand kann nicht sicher gesichert werden.");
  return state;
}

function validateDebloatScope(scope) {
  if (!["currentUser", "allUsers"].includes(scope)) throw new Error("Der App-Entfernungsumfang wird nicht unterstützt.");
  return scope;
}

function normalizeArray(value) {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function createWindowsManagementService({ app, storage, runPowerShell: runPowerShellOverride }) {
  const backupDirectory = path.join(app.getPath("userData"), "startup-disabled");
  let mutationQueue = Promise.resolve();

  function serializeMutation(operation) {
    const result = mutationQueue.then(operation, operation);
    mutationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  function readBackups() {
    const raw = storage.getItem(BACKUP_KEY);
    if (raw === null) return { version: 1, services: {}, startup: {} };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new Error(`Windows-Sicherungen konnten nicht gelesen werden: ${error.message}`);
    }
    if (!parsed || parsed.version !== 1 || !parsed.services || Array.isArray(parsed.services) ||
        !parsed.startup || Array.isArray(parsed.startup)) {
      throw new Error("Windows-Sicherungen haben ein ungültiges Format.");
    }
    for (const [id, backup] of Object.entries(parsed.services)) {
      if (!SERVICE_CATALOG.some(service => service.id === id) ||
          !backup || !SERVICE_MODES.has(backup.startMode) || !SERVICE_STATES.has(backup.state)) {
        throw new Error("Eine Dienstsicherung enthält nicht unterstützte Daten.");
      }
    }
    for (const [id, record] of Object.entries(parsed.startup)) {
      if (!record || !record.entry) throw new Error("Eine Autostartsicherung ist unvollständig.");
      const entryId = getStartupEntryId(record.entry);
      if (entryId !== id || !["registry", "folder"].includes(record.entry.kind)) {
        throw new Error("Eine Autostartsicherung enthält einen ungültigen Eintrag.");
      }
      if (record.entry.kind === "folder" && record.parkedPath !== getParkedPath(record.entry, id)) {
        throw new Error("Der gesicherte Autostart-Dateipfad ist ungültig.");
      }
    }
    return parsed;
  }

  function writeBackups(backups) {
    storage.setItem(BACKUP_KEY, JSON.stringify(backups));
  }

  function getParkedPath(entry, id = getStartupEntryId(entry)) {
    return path.join(backupDirectory, `${id}_${path.win32.basename(entry.path)}`);
  }

  function requireService(id) {
    const service = SERVICE_CATALOG.find(item => item.id === id);
    if (!service) throw new Error("Der angeforderte Dienst ist nicht freigegeben.");
    return service;
  }

  function requireDebloatApp(id) {
    const appDefinition = DEBLOAT_CATALOG.find(item => item.id === id);
    if (!appDefinition) throw new Error("Die App steht nicht auf der unterstützten Entfernliste.");
    return appDefinition;
  }

  function runPowerShell(mode, payload = {}, timeout = 30000) {
    if (process.platform !== "win32") {
      return Promise.reject(new Error("Windows-Verwaltungsfunktionen sind nur unter Windows verfügbar."));
    }
    let temporaryDirectory;
    try {
      temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "ghostcore-windows-management-"));
      const payloadPath = path.join(temporaryDirectory, "payload.json");
      const scriptPath = path.join(temporaryDirectory, "action.ps1");
      fs.writeFileSync(payloadPath, JSON.stringify({
        ...payload,
        mode,
        services: SERVICE_CATALOG,
        apps: DEBLOAT_CATALOG,
        startupSubkeys: STARTUP_SUBKEYS,
        startupBackupRoot: backupDirectory,
      }), { encoding: "utf8", mode: 0o600 });
      fs.writeFileSync(scriptPath, `\uFEFF${POWERSHELL_SCRIPT}`, { encoding: "utf8", mode: 0o600 });
    } catch (error) {
      if (temporaryDirectory) {
        try { fs.rmSync(temporaryDirectory, { recursive: true, force: true }); } catch (cleanupError) {
          console.error("Temporäre Windows-Verwaltungsdateien konnten nicht entfernt werden:", cleanupError.message);
        }
      }
      return Promise.reject(error);
    }

    const payloadPath = path.join(temporaryDirectory, "payload.json");
    const scriptPath = path.join(temporaryDirectory, "action.ps1");
    return new Promise((resolve, reject) => {
      execFile("powershell.exe", [
        "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", scriptPath, "-PayloadPath", payloadPath,
      ], {
        windowsHide: true,
        timeout,
        maxBuffer: 2 * 1024 * 1024,
        encoding: "utf8",
      }, (error, stdout, stderr) => {
        try {
          fs.rmSync(temporaryDirectory, { recursive: true, force: true });
        } catch (cleanupError) {
          console.error("Temporäre Windows-Verwaltungsdateien konnten nicht entfernt werden:", cleanupError.message);
        }
        if (error) {
          reject(new Error((stderr || "").trim() || error.message));
          return;
        }
        try {
          resolve(JSON.parse((stdout || "").trim()));
        } catch (parseError) {
          reject(new Error(`Windows-Verwaltung lieferte ungültige Daten: ${parseError.message}`));
        }
      });
    });
  }

  const executePowerShell = runPowerShellOverride || runPowerShell;

  async function getService(id) {
    requireService(id);
    const record = await executePowerShell("service-get", { id });
    if (!record.available) throw new Error("Dieser Windows-Dienst ist auf dem System nicht installiert.");
    record.startMode = validateServiceMode(record.startMode);
    if (record.state !== "Running" && record.state !== "Stopped") {
      throw new Error(`Der Dienst befindet sich in einem nicht unterstützten Zustand (${record.state}).`);
    }
    return record;
  }

  async function saveServiceBackup(backups, id, current) {
    if (backups.services[id]) return;
    backups.services[id] = {
      startMode: validateServiceMode(current.startMode),
      state: validateServiceState(current.state),
    };
    writeBackups(backups);
  }

  async function scanServices() {
    const [raw, backups] = await Promise.all([
      executePowerShell("services-scan"),
      Promise.resolve(readBackups()),
    ]);
    return {
      isAdmin: raw.isAdmin === true,
      services: normalizeArray(raw.services).map(service => ({
        ...service,
        hasBackup: Boolean(backups.services[service.id]),
      })),
    };
  }

  function setServiceMode(id, startMode) {
    requireService(id);
    validateServiceMode(startMode);
    return serializeMutation(async () => {
      const backups = readBackups();
      const current = await getService(id);
      if (current.startMode === startMode) return scanServices();
      await saveServiceBackup(backups, id, current);
      await executePowerShell("service-mode", {
        id,
        startMode,
        expectedState: current.state,
        expectedStartMode: current.startMode,
      });
      const inventory = await scanServices();
      const updated = inventory.services.find(service => service.id === id);
      if (!updated || updated.startMode !== startMode) {
        throw new Error("Windows hat den neuen Dienst-Starttyp nicht bestätigt. Die Sicherung bleibt erhalten.");
      }
      return inventory;
    });
  }

  function setServiceState(id, action) {
    requireService(id);
    if (!["start", "stop"].includes(action)) throw new Error("Die Dienstaktion wird nicht unterstützt.");
    return serializeMutation(async () => {
      const backups = readBackups();
      const current = await getService(id);
      const desiredState = action === "start" ? "Running" : "Stopped";
      if (current.state === desiredState) return scanServices();
      await saveServiceBackup(backups, id, current);
      await executePowerShell("service-state", {
        id,
        action,
        expectedState: current.state,
        expectedStartMode: current.startMode,
      });
      const inventory = await scanServices();
      const updated = inventory.services.find(service => service.id === id);
      if (!updated || updated.state !== desiredState) {
        throw new Error("Windows hat den neuen Dienstzustand nicht bestätigt. Die Sicherung bleibt erhalten.");
      }
      return inventory;
    });
  }

  function restoreService(id) {
    requireService(id);
    return serializeMutation(async () => {
      const backups = readBackups();
      const backup = backups.services[id];
      if (!backup) throw new Error("Für diesen Dienst gibt es keine Ghost-Core-Sicherung.");
      const current = await getService(id);
      await executePowerShell("service-restore", {
        id,
        originalStartMode: backup.startMode,
        originalState: backup.state,
        expectedState: current.state,
        expectedStartMode: current.startMode,
      });
      const restored = await getService(id);
      if (restored.startMode !== backup.startMode || restored.state !== backup.state) {
        throw new Error("Der Windows-Dienst wurde nicht vollständig auf den gesicherten Zustand zurückgesetzt.");
      }
      delete backups.services[id];
      writeBackups(backups);
      return scanServices();
    });
  }

  async function scanStartup() {
    let backups = { startup: {} }, backupWarning = "";
    try { backups = readBackups(); }
    catch (error) { backupWarning = error.message || "Autostart-Sicherungen konnten nicht gelesen werden."; }
    const raw = await executePowerShell("startup-scan");
    const activeItems = normalizeArray(raw.items).map(entry => {
      const id = getStartupEntryId(entry);
      const backup = backups.startup[id];
      return {
        ...entry,
        id,
        enabled: true,
        requiresAdmin: entry.root === "HKLM" || entry.scope === "allUsers",
        hasBackup: Boolean(backup),
        conflict: Boolean(backup),
      };
    });
    const activeIds = new Set(activeItems.map(item => item.id));
    const disabledItems = Object.entries(backups.startup)
      .filter(([id]) => !activeIds.has(id))
      .map(([id, record]) => ({
        ...record.entry,
        id,
        enabled: false,
        requiresAdmin: record.entry.root === "HKLM" || record.entry.scope === "allUsers",
        hasBackup: true,
        conflict: false,
      }));
    return {
      isAdmin: raw.isAdmin === true,
      backupWarning,
      items: [...activeItems, ...disabledItems].sort((left, right) =>
        left.name.localeCompare(right.name, "de", { sensitivity: "base" })),
    };
  }

  function setStartupEnabled(id, enabled) {
    if (!/^[0-9a-f]{32}$/.test(id) || typeof enabled !== "boolean") {
      throw new Error("Der Autostart-Auftrag ist ungültig.");
    }
    return serializeMutation(async () => {
      const backups = readBackups();
      if (enabled) {
        const record = backups.startup[id];
        if (!record) throw new Error("Für diesen Autostart-Eintrag gibt es keine Ghost-Core-Sicherung.");
        await executePowerShell("startup-restore", {
          entry: record.entry,
          parkedPath: record.entry.kind === "folder" ? record.parkedPath : "",
        });
        const verified = await executePowerShell("startup-scan");
        const restoredEntry = normalizeArray(verified.items)
          .find(entry => getStartupEntryId(entry) === id);
        if (!restoredEntry) {
          throw new Error("Windows hat den wiederhergestellten Autostart-Eintrag nicht bestätigt. Die Sicherung bleibt erhalten.");
        }
        delete backups.startup[id];
        writeBackups(backups);
        return scanStartup();
      }

      if (backups.startup[id]) throw new Error("Dieser Autostart-Eintrag ist bereits gesichert und deaktiviert.");
      const current = await executePowerShell("startup-scan");
      const entry = normalizeArray(current.items)
        .find(item => getStartupEntryId(item) === id);
      if (!entry) throw new Error("Der Autostart-Eintrag wurde nicht gefunden. Scanne erneut.");
      validateStartupEntry(entry);
      const record = { entry };
      if (entry.kind === "folder") record.parkedPath = getParkedPath(entry, id);
      backups.startup[id] = record;
      writeBackups(backups);
      try {
        await executePowerShell("startup-disable", {
          entry,
          parkedPath: record.parkedPath || "",
        });
      } catch (operationError) {
        let afterFailure;
        try {
          afterFailure = await executePowerShell("startup-scan");
        } catch (scanError) {
          throw new Error(`${operationError.message} Die Sicherung bleibt erhalten, weil der Autostart danach nicht erneut geprüft werden konnte: ${scanError.message}`);
        }
        const unchangedEntry = normalizeArray(afterFailure.items)
          .find(item => getStartupEntryId(item) === id && sameStartupEntry(item, entry));
        const parkedFileExists = record.entry.kind === "folder" && fs.existsSync(record.parkedPath);
        if (unchangedEntry && !parkedFileExists) {
          delete backups.startup[id];
          writeBackups(backups);
          throw operationError;
        }
        throw new Error(`${operationError.message} Die Sicherung bleibt erhalten, da sich der Eintrag möglicherweise bereits geändert hat.`);
      }
      const verified = await executePowerShell("startup-scan");
      if (normalizeArray(verified.items).some(item => getStartupEntryId(item) === id)) {
        throw new Error("Windows führt den Autostart-Eintrag weiterhin auf. Die Sicherung bleibt erhalten.");
      }
      return scanStartup();
    });
  }

  async function scanDebloat() {
    return executePowerShell("debloat-scan", {}, 90000);
  }

  function removeDebloatApp(id, scope) {
    requireDebloatApp(id);
    validateDebloatScope(scope);
    if (scope === "allUsers") {
      return serializeMutation(async () => {
        const result = await executePowerShell("debloat-remove-all", { id }, 120000);
        const inventory = await scanDebloat();
        const remaining = normalizeArray(inventory.apps).find(app => app.id === id);
        if (!remaining || Number(remaining.installedUserCount) > 0 || Number(remaining.provisionedCount) > 0) {
          throw new Error("Windows meldet weiterhin installierte oder provisionierte Pakete. Prüfe den Bestand; mögliche Teiländerungen sind erfolgt.");
        }
        return { ...result, inventory };
      });
    }
    return serializeMutation(async () => {
      const result = await executePowerShell("debloat-remove-current", { id }, 90000);
      const inventory = await scanDebloat();
      const remaining = normalizeArray(inventory.apps).find(app => app.id === id);
      if (!remaining || remaining.currentUserInstalled) {
        throw new Error("Windows meldet das Paket für dieses Benutzerkonto weiterhin als installiert. Prüfe den Bestand.");
      }
      return { ...result, inventory };
    });
  }

  return {
    scanServices,
    setServiceMode,
    setServiceState,
    restoreService,
    scanStartup,
    setStartupEnabled,
    scanDebloat,
    removeDebloatApp,
  };
}

module.exports = {
  DEBLOAT_CATALOG,
  SERVICE_CATALOG,
  createWindowsManagementService,
  getStartupEntryId,
  validateDebloatScope,
  validateServiceMode,
  validateServiceState,
  validateStartupEntry,
};
