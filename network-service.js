const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { randomUUID } = require("crypto");
const { isIP } = require("net");

const MAX_HISTORY = 60;
const CHANGE_CONFIRMATION_MS = 30000;
const DNS_PRESETS = Object.freeze([
  {
    id: "automatic",
    label: "Automatisch (DHCP)",
    description: "Verwendet die DNS-Server des Routers, VPNs oder Netzwerks.",
    ipv4: [],
    ipv6: [],
    risk: "low",
  },
  {
    id: "cloudflare",
    label: "Cloudflare",
    description: "Öffentlicher Resolver ohne Inhaltsfilter. Keine Garantie für geringere Latenz.",
    ipv4: ["1.1.1.1", "1.0.0.1"],
    ipv6: ["2606:4700:4700::1111", "2606:4700:4700::1001"],
    risk: "moderate",
  },
  {
    id: "google",
    label: "Google Public DNS",
    description: "Öffentlicher Resolver ohne familien- oder malwarebasierten Inhaltsfilter.",
    ipv4: ["8.8.8.8", "8.8.4.4"],
    ipv6: ["2001:4860:4860::8888", "2001:4860:4860::8844"],
    risk: "moderate",
  },
  {
    id: "quad9",
    label: "Quad9",
    description: "Öffentlicher Resolver mit Schutz vor bekannten schädlichen Domains; Fehlalarme sind möglich.",
    ipv4: ["9.9.9.9", "149.112.112.112"],
    ipv6: ["2620:fe::fe", "2620:fe::9"],
    risk: "moderate",
  },
]);

const ADAPTER_SCAN_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$readWarnings = @()
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdministrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$adapterRows = @(
  Get-NetAdapter -ErrorAction Stop | Sort-Object ifIndex | ForEach-Object {
    $adapter = $_
    $ipConfig = $null
    $ipv4Interface = $null
    $ipv6Interface = $null
    $dns4 = @()
    $dns6 = @()
    $gateways = @()
    $adapterWarnings = @()
    $powerManagement = $null
    try {
      $ipConfig = Get-NetIPConfiguration -InterfaceIndex $adapter.ifIndex -ErrorAction Stop |
        Select-Object -First 1
      if ($ipConfig) {
        $gateways += @($ipConfig.IPv4DefaultGateway | ForEach-Object { [string]$_.NextHop } | Where-Object { $_ })
        $gateways += @($ipConfig.IPv6DefaultGateway | ForEach-Object { [string]$_.NextHop } | Where-Object { $_ })
      }
    } catch {
      $adapterWarnings += "IP-Konfiguration nicht verfügbar: $($_.Exception.Message)"
    }
    try {
      $ipv4Interface = Get-NetIPInterface -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -ErrorAction Stop |
        Select-Object -First 1
      $ipv6Interface = Get-NetIPInterface -InterfaceIndex $adapter.ifIndex -AddressFamily IPv6 -ErrorAction Stop |
        Select-Object -First 1
    } catch {
      $adapterWarnings += "MTU-Werte nicht verfügbar: $($_.Exception.Message)"
    }
    try {
      $dns4 = @(Get-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -ErrorAction Stop |
        ForEach-Object { $_.ServerAddresses } | Where-Object { $_ })
      $dns6 = @(Get-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv6 -ErrorAction Stop |
        ForEach-Object { $_.ServerAddresses } | Where-Object { $_ })
    } catch {
      $adapterWarnings += "DNS-Server nicht verfügbar: $($_.Exception.Message)"
    }
    try {
      $powerManagement = Get-NetAdapterPowerManagement -Name $adapter.Name -ErrorAction Stop |
        Select-Object -First 1
    } catch {
      $adapterWarnings += "Adapter-Energieoptionen nicht verfügbar: $($_.Exception.Message)"
    }
    $readWarnings += $adapterWarnings
    [ordered]@{
      name = [string]$adapter.Name
      description = [string]$adapter.InterfaceDescription
      interfaceIndex = [int]$adapter.ifIndex
      interfaceGuid = [string]$adapter.InterfaceGuid
      status = [string]$adapter.Status
      linkSpeed = [string]$adapter.LinkSpeed
      mediaType = [string]$adapter.MediaType
      gateways = @($gateways | Select-Object -Unique)
      ipv4Dns = @($dns4 | Select-Object -Unique)
      ipv6Dns = @($dns6 | Select-Object -Unique)
      ipv4Mtu = if ($ipv4Interface) { [int]$ipv4Interface.NlMtuBytes } else { $null }
      ipv6Mtu = if ($ipv6Interface) { [int]$ipv6Interface.NlMtuBytes } else { $null }
      ipv4Metric = if ($ipv4Interface) { [int]$ipv4Interface.InterfaceMetric } else { $null }
      powerManagement = if ($powerManagement) {
        [ordered]@{
          allowComputerToTurnOffDevice = [string]$powerManagement.AllowComputerToTurnOffDevice
          selectiveSuspend = [string]$powerManagement.SelectiveSuspend
          deviceSleepOnDisconnect = [string]$powerManagement.DeviceSleepOnDisconnect
        }
      } else { $null }
    }
  }
)
[ordered]@{
  adapters = @($adapterRows)
  warnings = @($readWarnings | Select-Object -Unique)
  isAdministrator = $isAdministrator
} | ConvertTo-Json -Compress -Depth 6
`;

const NETWORK_TEST_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$tests = @()

$routeWatch = [System.Diagnostics.Stopwatch]::StartNew()
$route = Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
  Sort-Object RouteMetric | Select-Object -First 1
if ($route) {
  $ping = New-Object System.Net.NetworkInformation.Ping
  try {
    $pingWatch = [System.Diagnostics.Stopwatch]::StartNew()
    $reply = $ping.Send([string]$route.NextHop, 1500)
    $pingWatch.Stop()
    $routeWatch.Stop()
    if ($reply.Status -eq [System.Net.NetworkInformation.IPStatus]::Success) {
      $pingMs = [Math]::Round($pingWatch.Elapsed.TotalMilliseconds, 2)
      $tests += [ordered]@{ id = 'gateway'; title = 'Standardgateway'; status = 'passed'; detail = "Antwort vom Gateway in $pingMs ms (hochaufgelöste Laufzeitmessung)."; durationMs = [int]$routeWatch.ElapsedMilliseconds }
    } else {
      $tests += [ordered]@{ id = 'gateway'; title = 'Standardgateway'; status = 'warning'; detail = "Keine ICMP-Antwort ($($reply.Status)); Router oder Firewall können Ping blockieren."; durationMs = [int]$routeWatch.ElapsedMilliseconds }
    }
  } catch {
    $routeWatch.Stop()
    $tests += [ordered]@{ id = 'gateway'; title = 'Standardgateway'; status = 'warning'; detail = "Gateway-Ping fehlgeschlagen: $($_.Exception.Message)"; durationMs = [int]$routeWatch.ElapsedMilliseconds }
  } finally {
    $ping.Dispose()
  }
} else {
  $routeWatch.Stop()
  $tests += [ordered]@{ id = 'gateway'; title = 'Standardgateway'; status = 'unavailable'; detail = 'Windows meldet keine IPv4-Standardroute.'; durationMs = [int]$routeWatch.ElapsedMilliseconds }
}

$dnsWatch = [System.Diagnostics.Stopwatch]::StartNew()
try {
  $resolved = Resolve-DnsName -Name 'example.com' -Type A -DnsOnly -QuickTimeout -ErrorAction Stop |
    Select-Object -First 1
  $dnsWatch.Stop()
  if ($resolved) {
    $tests += [ordered]@{ id = 'dns'; title = 'DNS-Auflösung'; status = 'passed'; detail = "example.com wurde über die konfigurierte DNS-Auflösung gefunden."; durationMs = [int]$dnsWatch.ElapsedMilliseconds }
  } else {
    $tests += [ordered]@{ id = 'dns'; title = 'DNS-Auflösung'; status = 'warning'; detail = 'Windows hat keine DNS-Antwort zurückgegeben.'; durationMs = [int]$dnsWatch.ElapsedMilliseconds }
  }
} catch {
  $dnsWatch.Stop()
  $tests += [ordered]@{ id = 'dns'; title = 'DNS-Auflösung'; status = 'warning'; detail = "DNS-Abfrage fehlgeschlagen: $($_.Exception.Message)"; durationMs = [int]$dnsWatch.ElapsedMilliseconds }
}

$tcpWatch = [System.Diagnostics.Stopwatch]::StartNew()
$tcp = New-Object System.Net.Sockets.TcpClient
try {
  $connectTask = $tcp.ConnectAsync('1.1.1.1', 443)
  $connected = $connectTask.Wait(3000) -and $tcp.Connected
  $tcpWatch.Stop()
  if ($connected) {
    $tests += [ordered]@{ id = 'internet-tcp'; title = 'Internet-Verbindung (TCP 443)'; status = 'passed'; detail = 'Eine TCP-Verbindung zu 1.1.1.1:443 war möglich. Das ist keine Geschwindigkeitsmessung.'; durationMs = [int]$tcpWatch.ElapsedMilliseconds }
  } else {
    $tests += [ordered]@{ id = 'internet-tcp'; title = 'Internet-Verbindung (TCP 443)'; status = 'warning'; detail = 'Keine TCP-Verbindung zu 1.1.1.1:443 innerhalb von 3 Sekunden. Firewall oder Netzwerkregeln können den Test beeinflussen.'; durationMs = [int]$tcpWatch.ElapsedMilliseconds }
  }
} catch {
  $tcpWatch.Stop()
  $tests += [ordered]@{ id = 'internet-tcp'; title = 'Internet-Verbindung (TCP 443)'; status = 'warning'; detail = "TCP-Test fehlgeschlagen: $($_.Exception.Message)"; durationMs = [int]$tcpWatch.ElapsedMilliseconds }
} finally {
  $tcp.Dispose()
}

[ordered]@{ tests = @($tests) } | ConvertTo-Json -Compress -Depth 5
`;

const LIVE_PROBE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$routeCandidates = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | ForEach-Object {
  $candidate = $_
  $interface = Get-NetIPInterface -InterfaceIndex $candidate.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1
  $adapter = Get-NetAdapter -InterfaceIndex $candidate.ifIndex -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($interface -and $adapter -and $adapter.Status -eq 'Up') {
    [pscustomobject]@{ Route = $candidate; Cost = ([int]$candidate.RouteMetric + [int]$interface.InterfaceMetric) }
  }
})
$routeChoice = $routeCandidates | Sort-Object Cost | Select-Object -First 1
$route = if ($routeChoice) { $routeChoice.Route } else { $null }
function Test-PingTarget([string]$id, [string]$title, [string]$target) {
  $result = [ordered]@{ id = $id; title = $title; target = $target; latencyMs = $null; status = 'unavailable'; detail = '' }
  if (-not $target) { $result.detail = 'Kein Ziel verfügbar.'; return $result }
  $ping = New-Object System.Net.NetworkInformation.Ping
  try {
    if ($id -eq 'gateway') {
      # Prime ARP separately so the first packet's neighbor-resolution delay is not reported as router RTT.
      [void]$ping.Send($target, 1500)
    }
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    $reply = $ping.Send($target, 1200)
    $watch.Stop()
    if ($reply.Status -eq [System.Net.NetworkInformation.IPStatus]::Success) {
      $result.latencyMs = [Math]::Round($watch.Elapsed.TotalMilliseconds, 2)
      $result.status = 'passed'
      $result.detail = "ICMP-Antwort von $target; Laufzeit mit hochaufgelöster Stopwatch gemessen."
    } else {
      $result.status = 'warning'
      $result.detail = "Keine ICMP-Antwort ($($reply.Status)); das Ziel oder ein Netzwerk kann Ping blockieren."
    }
  } catch {
    $watch.Stop()
    $result.status = 'warning'
    $result.detail = "Ping fehlgeschlagen: $($_.Exception.Message)"
  } finally { $ping.Dispose() }
  $result.elapsedMs = [int]$watch.ElapsedMilliseconds
  return $result
}
$gatewayTarget = if ($route) { [string]$route.NextHop } else { '' }
$gateway = Test-PingTarget 'gateway' 'Router / Gateway' $gatewayTarget
$gatewayInstance = [ordered]@{ address = $gatewayTarget; hostname = ''; macAddress = ''; adapterName = ''; adapterDescription = '' }
if ($route) {
  try {
    $routeAdapter = Get-NetAdapter -InterfaceIndex $route.ifIndex -ErrorAction Stop | Select-Object -First 1
    if ($routeAdapter) {
      $gatewayInstance.adapterName = [string]$routeAdapter.Name
      $gatewayInstance.adapterDescription = [string]$routeAdapter.InterfaceDescription
    }
  } catch { }
  try {
    $neighbor = Get-NetNeighbor -AddressFamily IPv4 -InterfaceIndex $route.ifIndex -IPAddress $gatewayTarget -ErrorAction SilentlyContinue |
      Where-Object { $_.LinkLayerAddress -and $_.LinkLayerAddress -ne '00-00-00-00-00-00' } | Select-Object -First 1
    if ($neighbor) { $gatewayInstance.macAddress = [string]$neighbor.LinkLayerAddress }
  } catch { }
  try {
    $ptr = Resolve-DnsName -Name $gatewayTarget -Type PTR -DnsOnly -QuickTimeout -ErrorAction Stop | Select-Object -First 1
    if ($ptr -and $ptr.NameHost) { $gatewayInstance.hostname = [string]$ptr.NameHost }
  } catch { }
}
$endpoints = @(
  (Test-PingTarget 'cloudflare' 'Cloudflare Edge' '1.1.1.1'),
  (Test-PingTarget 'google' 'Google Public DNS' '8.8.8.8')
)
$dnsServers = @()
if ($route) {
  try {
    $dnsServers = @(Get-DnsClientServerAddress -InterfaceIndex $route.ifIndex -AddressFamily IPv4 -ErrorAction Stop |
      ForEach-Object { $_.ServerAddresses } | Where-Object { $_ } | Select-Object -Unique | Select-Object -First 2)
  } catch { $dnsServers = @() }
}
$dns = @()
foreach ($server in $dnsServers) {
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  $status = 'passed'
  $detail = "DNS-Abfrage example.com direkt über $server."
  try {
    $answer = Resolve-DnsName -Name 'example.com' -Type A -Server $server -DnsOnly -QuickTimeout -ErrorAction Stop |
      Select-Object -First 1
    if (-not $answer) { $status = 'warning'; $detail = 'Keine DNS-Antwort zurückgegeben.' }
  } catch {
    $status = 'warning'
    $detail = "DNS-Abfrage fehlgeschlagen: $($_.Exception.Message)"
  }
  $watch.Stop()
  $dns += [ordered]@{ id = "dns-$server"; title = "DNS $server"; target = $server; latencyMs = if ($status -eq 'passed') { [double]$watch.Elapsed.TotalMilliseconds } else { $null }; elapsedMs = [int]$watch.ElapsedMilliseconds; status = $status; detail = $detail }
}
[ordered]@{
  measuredAt = [DateTime]::UtcNow.ToString('o')
  gateway = $gateway
  gatewayInstance = $gatewayInstance
  endpoints = @($endpoints)
  dns = @($dns)
  warnings = if (-not $route) { @('Keine IPv4-Standardroute gefunden.') } elseif (-not $dnsServers.Count) { @('Für den primären Adapter wurden keine IPv4-DNS-Server ermittelt.') } else { @() }
} | ConvertTo-Json -Compress -Depth 6
`;

const FLUSH_DNS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Clear-DnsClientCache -ErrorAction Stop
[ordered]@{ cleared = $true; completedAt = [DateTime]::UtcNow.ToString('o'); message = 'Der lokale Windows-DNS-Cache wurde geleert.' } | ConvertTo-Json -Compress
`;

const NETWORK_CONFIGURATION_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
function Test-Admin {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}
if ($data.mode -in @('apply','restore') -and -not (Test-Admin)) {
  throw 'Administratorrechte erforderlich. Starte Ghost Core mit „Als Administrator ausführen“.'
}
$index = [int]$data.interfaceIndex
if ($index -lt 1 -or $index -gt 65535) { throw 'Ungültiger Netzwerkadapter-Index.' }
$adapter = Get-NetAdapter -InterfaceIndex $index -ErrorAction Stop | Select-Object -First 1
if (-not $adapter) { throw 'Der ausgewählte Netzwerkadapter wurde nicht gefunden.' }
$guid = ([guid]$adapter.InterfaceGuid).ToString('B')
$expectedGuid = ([guid]$data.interfaceGuid).ToString('B')
if ($guid -ine $expectedGuid) { throw 'Der Netzwerkadapter hat sich geändert. Bitte erneut scannen und auswählen.' }
if ($data.mode -ne 'restore' -and $adapter.Status -ne 'Up') { throw 'Der ausgewählte Adapter ist nicht verbunden. Es wurden keine Änderungen vorgenommen.' }
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdministrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
function Get-StaticDns([string]$service, [string]$adapterGuid) {
  $keyPath = "HKLM:\SYSTEM\CurrentControlSet\Services\$service\Parameters\Interfaces\$adapterGuid"
  $key = Get-Item -LiteralPath $keyPath -ErrorAction SilentlyContinue
  if (-not $key) { return [ordered]@{ exists = $false; value = '' } }
  $exists = @($key.GetValueNames()) -contains 'NameServer'
  $value = if ($exists) { [string]$key.GetValue('NameServer') } else { '' }
  return [ordered]@{ exists = $exists; value = $value }
}
function Get-DnsAddresses([int]$interfaceIndex, [string]$family) {
  $entry = Get-DnsClientServerAddress -InterfaceIndex $interfaceIndex -AddressFamily $family -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($entry) { return @($entry.ServerAddresses | ForEach-Object { [string]$_ } | Where-Object { $_ }) }
  return @()
}
function Get-AdapterPower($netAdapter) {
  try { return Get-NetAdapterPowerManagement -Name $netAdapter.Name -ErrorAction Stop | Select-Object -First 1 }
  catch { return $null }
}
function Read-Configuration {
  $ipv4Interface = Get-NetIPInterface -InterfaceIndex $index -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1
  $ipv6Interface = Get-NetIPInterface -InterfaceIndex $index -AddressFamily IPv6 -ErrorAction SilentlyContinue | Select-Object -First 1
  $power = Get-AdapterPower $adapter
  $guidValue = ([guid]$adapter.InterfaceGuid).ToString('B')
  return [ordered]@{
    interfaceGuid = $guidValue
    adapterName = [string]$adapter.Name
    status = [string]$adapter.Status
    isAdministrator = $isAdministrator
    ipv4Dns = @(Get-DnsAddresses $index 'IPv4')
    ipv6Dns = @(Get-DnsAddresses $index 'IPv6')
    ipv4StaticDns = Get-StaticDns 'Tcpip' $guidValue
    ipv6StaticDns = Get-StaticDns 'Tcpip6' $guidValue
    ipv4Mtu = if ($ipv4Interface) { [int]$ipv4Interface.NlMtuBytes } else { $null }
    allowComputerToTurnOffDevice = if ($power) { [string]$power.AllowComputerToTurnOffDevice } else { 'Unsupported' }
  }
}
function Set-DnsFamily([string]$family, [string[]]$addresses, [bool]$reset) {
  $interface = Get-NetIPInterface -InterfaceIndex $index -AddressFamily $family -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $interface) { return }
  if ($reset) {
    Set-DnsClientServerAddress -InterfaceIndex $index -AddressFamily $family -ResetServerAddresses -ErrorAction Stop
  } else {
    if (-not $addresses.Count) { throw "Keine gültigen $family-DNS-Adressen übergeben." }
    Set-DnsClientServerAddress -InterfaceIndex $index -AddressFamily $family -ServerAddresses $addresses -ErrorAction Stop
  }
}
function Restore-DnsFamily([string]$family, $staticDns, [string[]]$addresses) {
  $interface = Get-NetIPInterface -InterfaceIndex $index -AddressFamily $family -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $interface) { return }
  if ([string]$staticDns.value) {
    $servers = @(([string]$staticDns.value -split '[,; ]+') | Where-Object { $_ })
    if (-not $servers.Count) { throw "Gesicherte $family-DNS-Server sind ungültig." }
    Set-DnsClientServerAddress -InterfaceIndex $index -AddressFamily $family -ServerAddresses $servers -ErrorAction Stop
  } else {
    Set-DnsClientServerAddress -InterfaceIndex $index -AddressFamily $family -ResetServerAddresses -ErrorAction Stop
  }
}

if ($data.mode -eq 'snapshot') {
  $configuration = Read-Configuration
  if ($data.kind -eq 'power' -and $configuration.allowComputerToTurnOffDevice -notin @('Enabled','Disabled')) {
    throw 'Diese Adapter-Energieoption wird vom Treiber nicht unterstützt.'
  }
  if ($data.kind -eq 'mtu' -and $null -eq $configuration.ipv4Mtu) {
    throw 'Die IPv4-MTU dieses Adapters ist nicht verfügbar.'
  }
  $configuration | ConvertTo-Json -Compress -Depth 5
} elseif ($data.mode -eq 'apply') {
  if ($data.kind -eq 'dns') {
    $reset = [bool]$data.automatic
    Set-DnsFamily -family 'IPv4' -addresses ([string[]]@($data.ipv4)) -reset $reset
    Set-DnsFamily -family 'IPv6' -addresses ([string[]]@($data.ipv6)) -reset $reset
  } elseif ($data.kind -eq 'mtu') {
    $mtu = [int]$data.mtu
    if ($mtu -lt 1280 -or $mtu -gt 1500) { throw 'MTU-Wert muss zwischen 1280 und 1500 liegen.' }
    Set-NetIPInterface -InterfaceIndex $index -AddressFamily IPv4 -NlMtuBytes $mtu -ErrorAction Stop
  } elseif ($data.kind -eq 'power') {
    $setting = [string]$data.value
    if ($setting -notin @('Enabled','Disabled')) { throw 'Ungültiger Adapter-Energiesparwert.' }
    Set-NetAdapterPowerManagement -InputObject $adapter -AllowComputerToTurnOffDevice $setting -NoRestart -ErrorAction Stop | Out-Null
  } else {
    throw 'Unbekannte Netzwerkänderung.'
  }
  [ordered]@{ applied = $true; configuration = (Read-Configuration) } | ConvertTo-Json -Compress -Depth 5
} elseif ($data.mode -eq 'restore') {
  $backup = $data.backup
  if (-not $backup -or ([string]$backup.interfaceGuid -ine $guid)) { throw 'Gesicherte Adapterdaten passen nicht mehr zum ausgewählten Adapter.' }
  if ($data.kind -eq 'dns') {
    Restore-DnsFamily -family 'IPv4' -staticDns $backup.ipv4StaticDns -addresses ([string[]]@($backup.ipv4Dns))
    Restore-DnsFamily -family 'IPv6' -staticDns $backup.ipv6StaticDns -addresses ([string[]]@($backup.ipv6Dns))
  } elseif ($data.kind -eq 'mtu') {
    $mtu = [int]$backup.ipv4Mtu
    if ($mtu -lt 576 -or $mtu -gt 9216) { throw 'Gesicherter MTU-Wert liegt außerhalb des unterstützten Bereichs.' }
    Set-NetIPInterface -InterfaceIndex $index -AddressFamily IPv4 -NlMtuBytes $mtu -ErrorAction Stop
  } elseif ($data.kind -eq 'power') {
    $setting = [string]$backup.allowComputerToTurnOffDevice
    if ($setting -notin @('Enabled','Disabled')) { throw 'Gesicherte Adapter-Energieoption ist ungültig.' }
    Set-NetAdapterPowerManagement -InputObject $adapter -AllowComputerToTurnOffDevice $setting -NoRestart -ErrorAction Stop | Out-Null
  } else {
    throw 'Unbekannte Netzwerkänderung.'
  }
  [ordered]@{ restored = $true; configuration = (Read-Configuration) } | ConvertTo-Json -Compress -Depth 5
} elseif ($data.mode -eq 'verify') {
  $configuration = Read-Configuration
  $matches = $false
  if ($data.kind -eq 'dns') {
    if ([bool]$data.automatic) {
      $ipv4Available = $null -ne (Get-NetIPInterface -InterfaceIndex $index -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1)
      $ipv6Available = $null -ne (Get-NetIPInterface -InterfaceIndex $index -AddressFamily IPv6 -ErrorAction SilentlyContinue | Select-Object -First 1)
      $matches = (-not $ipv4Available -or -not [string]$configuration.ipv4StaticDns.value) -and
        (-not $ipv6Available -or -not [string]$configuration.ipv6StaticDns.value)
    } else {
      $ipv4Available = $null -ne (Get-NetIPInterface -InterfaceIndex $index -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1)
      $ipv6Available = $null -ne (Get-NetIPInterface -InterfaceIndex $index -AddressFamily IPv6 -ErrorAction SilentlyContinue | Select-Object -First 1)
      $current = @()
      $expected = @()
      if ($ipv4Available) { $current += @($configuration.ipv4Dns); $expected += @($data.ipv4) }
      if ($ipv6Available) { $current += @($configuration.ipv6Dns); $expected += @($data.ipv6) }
      $matches = $current.Count -eq $expected.Count
      foreach ($server in $expected) { if ($current -notcontains [string]$server) { $matches = $false } }
    }
  } elseif ($data.kind -eq 'mtu') {
    $matches = $configuration.ipv4Mtu -eq [int]$data.mtu
  } elseif ($data.kind -eq 'power') {
    $matches = $configuration.allowComputerToTurnOffDevice -eq [string]$data.value
  }
  [ordered]@{ verified = [bool]$matches; configuration = $configuration } | ConvertTo-Json -Compress -Depth 5
} else {
  throw 'Ungültige Netzwerk-Konfigurationsaktion.'
}
`;

const NETWORK_CONNECTIVITY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$dnsServers = @()
if ($data.dnsServers) { $dnsServers = @($data.dnsServers | Where-Object { $_ }) }
elseif ($data.dnsServer) { $dnsServers = @([string]$data.dnsServer) }
else {
  foreach ($family in @('IPv4','IPv6')) {
    $entry = Get-DnsClientServerAddress -InterfaceIndex ([int]$data.interfaceIndex) -AddressFamily $family -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($entry) { $dnsServers += @($entry.ServerAddresses | Where-Object { $_ }) }
  }
}
$dnsOk = $false
$dnsDetail = 'Kein DNS-Server für den Verbindungstest verfügbar.'
foreach ($server in @($dnsServers | Select-Object -Unique)) {
  try {
    $answer = Resolve-DnsName -Name 'example.com' -Type A -Server ([string]$server) -DnsOnly -QuickTimeout -ErrorAction Stop | Select-Object -First 1
    $dnsOk = $null -ne $answer
    if ($dnsOk) { $dnsDetail = "DNS-Abfrage über $server erfolgreich."; break }
    $dnsDetail = "DNS-Server $server gab keine Antwort zurück."
  } catch { $dnsDetail = "DNS-Abfrage über $server fehlgeschlagen: $($_.Exception.Message)" }
}
$tcpOk = $false
$tcpDetail = 'Kein lokaler IP-Endpunkt am ausgewählten Adapter verfügbar.'
$localAddress = Get-NetIPAddress -InterfaceIndex ([int]$data.interfaceIndex) -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -and $_.IPAddress -notlike '169.254.*' -and $_.AddressState -eq 'Preferred' } | Select-Object -First 1
$addressFamily = [System.Net.Sockets.AddressFamily]::InterNetwork
$targetAddress = '1.1.1.1'
if (-not $localAddress) {
  $localAddress = Get-NetIPAddress -InterfaceIndex ([int]$data.interfaceIndex) -AddressFamily IPv6 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -and $_.IPAddress -notlike 'fe80:*' -and $_.AddressState -eq 'Preferred' } | Select-Object -First 1
  $addressFamily = [System.Net.Sockets.AddressFamily]::InterNetworkV6
  $targetAddress = '2606:4700:4700::1111'
}
$tcp = $null
try {
  if ($localAddress) {
    $tcp = [System.Net.Sockets.TcpClient]::new($addressFamily)
    $localIp = [System.Net.IPAddress]::Parse([string]$localAddress.IPAddress)
    $tcp.Client.Bind([System.Net.IPEndPoint]::new($localIp,0))
    $task = $tcp.ConnectAsync($targetAddress,443)
    $tcpOk = $task.Wait(3000) -and $tcp.Connected
    $tcpDetail = "TCP-Ziel $targetAddress, Port 443, ausgewählter Adapter; verbunden: $([bool]$tcpOk)."
  }
} catch { $tcpOk = $false; $tcpDetail = "TCP-Prüfung über den ausgewählten Adapter fehlgeschlagen: $($_.Exception.Message)" }
finally { if ($tcp) { $tcp.Dispose() } }
[ordered]@{
  ok = [bool]($dnsOk -and $tcpOk)
  dnsOk = [bool]$dnsOk
  tcpOk = [bool]$tcpOk
  dnsServer = [string]($dnsServers -join ', ')
  detail = "$dnsDetail $tcpDetail"
} | ConvertTo-Json -Compress
`;

function runPowerShell(script, label, timeout = 20000, payload = null) {
  const payloadLine = payload === null
    ? ""
    : `$payload = '${Buffer.from(JSON.stringify(payload), "utf8").toString("base64")}'\n`;
  const encodedScript = Buffer.from(`${payloadLine}${script}`, "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
      windowsHide: true,
      timeout,
      maxBuffer: 512 * 1024,
      encoding: "utf8",
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`${label}: ${(stderr || "").trim() || error.message}`));
        return;
      }
      try {
        resolve(JSON.parse((stdout || "").trim()));
      } catch (parseError) {
        reject(new Error(`${label}: Windows lieferte ungültige Daten (${parseError.message}).`));
      }
    });
  });
}

function validateInterfaceTarget(interfaceIndex, interfaceGuid) {
  if (!Number.isInteger(interfaceIndex) || interfaceIndex < 1 || interfaceIndex > 65535) {
    throw new Error("Ungültiger Netzwerkadapter-Index.");
  }
  if (typeof interfaceGuid !== "string" ||
      !/^(?:\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(interfaceGuid)) {
    throw new Error("Ungültige Netzwerkadapter-ID.");
  }
  return { interfaceIndex, interfaceGuid: `{${interfaceGuid.replace(/[{}]/g,"").toLowerCase()}}` };
}

function validateMtu(value) {
  if (typeof value==="string"&&!/^\d{1,4}$/.test(value)) {
    throw new Error("MTU muss eine ganze Zahl zwischen 1280 und 1500 sein.");
  }
  const mtu = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(mtu) || mtu < 1280 || mtu > 1500) {
    throw new Error("MTU muss eine ganze Zahl zwischen 1280 und 1500 sein.");
  }
  return mtu;
}

function getDnsPreset(id) {
  const preset = DNS_PRESETS.find(item => item.id === id);
  if (!preset) throw new Error("Unbekannter DNS-Anbieter.");
  return preset;
}

function createNetworkService({ app }) {
  const historyPath = path.join(app.getPath("userData"), "network-history.json");
  const pendingChangePath = path.join(app.getPath("userData"), "network-pending-change.json");
  let scanInFlight = null;
  let testsInFlight = null;
  let probeInFlight = null;
  let pendingChange = null;
  let pendingTimer = null;
  let pendingError = "";
  let lastChange = null;
  let initializePromise = null;
  let initialized = false;
  let changePromise = null;
  let rollbackPromise = null;

  function readHistory() {
    try {
      const parsed = JSON.parse(fs.readFileSync(historyPath, "utf8"));
      if (!Array.isArray(parsed) || parsed.length > MAX_HISTORY ||
          parsed.some(item => !item || typeof item.id !== "string" ||
            !["scan", "test"].includes(item.type) || typeof item.createdAt !== "string" ||
            typeof item.status !== "string" || typeof item.summary !== "string")) {
        throw new Error("Ungültiges Verlaufsformat.");
      }
      return parsed;
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw new Error(`Netzwerkverlauf konnte nicht gelesen werden: ${error.message}`);
    }
  }

  function appendHistory(type, status, summary) {
    const items = [{
      id: randomUUID(),
      type,
      status,
      summary: String(summary).slice(0, 240),
      createdAt: new Date().toISOString(),
    }, ...readHistory()].slice(0, MAX_HISTORY);
    fs.mkdirSync(path.dirname(historyPath), { recursive: true });
    const temporaryPath = `${historyPath}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(items, null, 2), { encoding: "utf8", mode: 0o600 });
    try {
      fs.renameSync(temporaryPath, historyPath);
    } catch (error) {
      try { fs.unlinkSync(temporaryPath); } catch (cleanupError) {
        if (cleanupError.code !== "ENOENT") console.error("Temporärer Netzwerkverlauf konnte nicht entfernt werden:", cleanupError.message);
      }
      throw new Error(`Netzwerkverlauf konnte nicht gespeichert werden: ${error.message}`);
    }
    return items;
  }

  function validateDnsAddressList(values, family) {
    const items=Array.isArray(values)?values:typeof values==="string"?[values]:values==null?[]:null;
    if (!items || items.length > 8 ||
        items.some(value => typeof value !== "string" || isIP(value) !== family)) {
      throw new Error(`Ungültige IPv${family} DNS-Sicherung.`);
    }
    return [...items];
  }

  function validateStaticDns(value) {
    if (!value || typeof value !== "object" || typeof value.exists !== "boolean" ||
        typeof value.value !== "string" || value.value.length > 512) {
      throw new Error("Ungültige DNS-Konfigurationssicherung.");
    }
    const entries=value.value.split(/[,;\s]+/).filter(Boolean);
    if (entries.some(entry=>isIP(entry)===0)) throw new Error("Die gesicherte DNS-Konfiguration enthält ungültige Adressen.");
    return { exists:value.exists, value:value.value };
  }

  function validatePendingRecord(record) {
    if (!record || record.version !== 1 || typeof record.id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(record.id) ||
        !["dns","mtu","power"].includes(record.kind) ||
        !["applying","awaiting_confirmation","restoring"].includes(record.phase)) {
      throw new Error("Netzwerk-Rollbackdatei hat ein ungültiges Format.");
    }
    const target=validateInterfaceTarget(record.interfaceIndex,record.interfaceGuid);
    if (typeof record.adapterName!=="string"||record.adapterName.length>128||
        !record.backup||typeof record.backup!=="object") {
      throw new Error("Netzwerk-Rollbackdatei enthält ungültige Adapterdaten.");
    }
    const backup={interfaceGuid:record.backup.interfaceGuid};
    if (validateInterfaceTarget(target.interfaceIndex,backup.interfaceGuid).interfaceGuid!==target.interfaceGuid) {
      throw new Error("Sicherung gehört zu einem anderen Netzwerkadapter.");
    }
    backup.interfaceGuid=target.interfaceGuid;
    if (record.kind==="dns") {
      backup.ipv4Dns=validateDnsAddressList(record.backup.ipv4Dns,4);
      backup.ipv6Dns=validateDnsAddressList(record.backup.ipv6Dns,6);
      backup.ipv4StaticDns=validateStaticDns(record.backup.ipv4StaticDns);
      backup.ipv6StaticDns=validateStaticDns(record.backup.ipv6StaticDns);
      getDnsPreset(record.desired?.presetId);
    } else if (record.kind==="mtu") {
      const mtu=Number(record.backup.ipv4Mtu);
      if (!Number.isInteger(mtu)||mtu<576||mtu>9216) throw new Error("Gesicherter MTU-Wert ist ungültig.");
      backup.ipv4Mtu=mtu;
      validateMtu(record.desired?.mtu);
    } else {
      if (!["Enabled","Disabled"].includes(record.backup.allowComputerToTurnOffDevice)||
          typeof record.desired?.enabled!=="boolean") {
        throw new Error("Gesicherte Adapter-Energieoption ist ungültig.");
      }
      backup.allowComputerToTurnOffDevice=record.backup.allowComputerToTurnOffDevice;
    }
    if (record.deadlineAt!==null&&record.deadlineAt!==undefined&&
        (!Number.isFinite(record.deadlineAt)||record.deadlineAt<0)) {
      throw new Error("Ungültige Netzwerk-Rollbackfrist.");
    }
    return {
      version:1,
      id:record.id,
      kind:record.kind,
      ...target,
      adapterName:record.adapterName,
      phase:record.phase,
      deadlineAt:Number.isFinite(record.deadlineAt)?record.deadlineAt:null,
      backup,
      desired:record.kind==="dns"
        ?{presetId:record.desired.presetId}
        :record.kind==="mtu"
          ?{mtu:validateMtu(record.desired.mtu)}
          :{enabled:record.desired.enabled},
    };
  }

  function readPendingRecord() {
    try {
      return validatePendingRecord(JSON.parse(fs.readFileSync(pendingChangePath,"utf8")));
    } catch (error) {
      if (error.code==="ENOENT") return null;
      throw new Error(`Netzwerk-Rollback konnte nicht gelesen werden: ${error.message}`);
    }
  }

  function writePendingRecord(record) {
    fs.mkdirSync(path.dirname(pendingChangePath),{recursive:true});
    const temporaryPath=`${pendingChangePath}.tmp`;
    try {
      fs.writeFileSync(temporaryPath,JSON.stringify(record,null,2),{encoding:"utf8",mode:0o600});
    } catch (error) {
      try { fs.unlinkSync(temporaryPath); } catch (cleanupError) {
        if (cleanupError.code!=="ENOENT") console.error("Temporäre Netzwerk-Rollbackdatei konnte nicht entfernt werden:",cleanupError.message);
      }
      throw new Error(`Netzwerk-Rollback konnte nicht geschrieben werden: ${error.message}`);
    }
    try {
      fs.renameSync(temporaryPath,pendingChangePath);
    } catch (error) {
      try { fs.unlinkSync(temporaryPath); } catch (cleanupError) {
        if (cleanupError.code!=="ENOENT") console.error("Temporäre Netzwerk-Rollbackdatei konnte nicht entfernt werden:",cleanupError.message);
      }
      throw new Error(`Netzwerk-Rollback konnte nicht gespeichert werden: ${error.message}`);
    }
  }

  function removePendingRecord() {
    try { fs.unlinkSync(pendingChangePath); } catch (error) {
      if (error.code!=="ENOENT") throw new Error(`Netzwerk-Rollbackdatei konnte nicht entfernt werden: ${error.message}`);
    }
  }

  function publicChange(change) {
    if (!change) return null;
    return {
      id:change.id,
      kind:change.kind,
      adapterName:change.adapterName,
      phase:change.phase,
      deadlineAt:change.deadlineAt,
      desired:change.desired,
    };
  }

  function getChangeState() {
    return {
      pending:publicChange(pendingChange),
      lastChange:lastChange?{...lastChange}:null,
      error:pendingError,
    };
  }

  function configurationMatchesBackup(change, current) {
    if (!current||validateInterfaceTarget(change.interfaceIndex,current.interfaceGuid).interfaceGuid!==change.backup.interfaceGuid) return false;
    if (change.kind==="mtu") return current.ipv4Mtu===change.backup.ipv4Mtu;
    if (change.kind==="power") return current.allowComputerToTurnOffDevice===change.backup.allowComputerToTurnOffDevice;
    if (change.kind==="dns") {
      const toArray=value=>Array.isArray(value)?value:typeof value==="string"?[value]:[];
      const addressesMatch=(left,right)=>{
        const a=toArray(left),b=toArray(right);
        return a.length===b.length&&a.every(value=>b.includes(value));
      };
      const familyMatches=(addresses,staticDns,backupAddresses,backupStaticDns)=>{
        if (backupStaticDns.value) {
          return staticDns?.value===backupStaticDns.value&&addressesMatch(addresses||[],backupAddresses);
        }
        return !staticDns?.value;
      };
      return familyMatches(current.ipv4Dns,current.ipv4StaticDns,change.backup.ipv4Dns,change.backup.ipv4StaticDns)&&
        familyMatches(current.ipv6Dns,current.ipv6StaticDns,change.backup.ipv6Dns,change.backup.ipv6StaticDns);
    }
    return false;
  }

  function scheduleRollback(change) {
    if (pendingTimer) clearTimeout(pendingTimer);
    const delay=Math.max(0,change.deadlineAt-Date.now());
    pendingTimer=setTimeout(()=>{
      pendingTimer=null;
      void revertChange(change.id,"Bestätigungszeit abgelaufen").catch(error=>{
        pendingError=error.message;
        console.error("Ghost Core: Netzwerkänderung konnte nicht automatisch zurückgesetzt werden:",error.message);
      });
    },delay);
  }

  async function revertChange(changeId,reason="Manuell zurückgesetzt") {
    if (rollbackPromise) {
      if (rollbackPromise.id===changeId) return rollbackPromise.promise;
      throw new Error("Eine andere Netzwerkänderung wird bereits zurückgesetzt.");
    }
    const operation=(async()=>{
      if (!pendingChange||pendingChange.id!==changeId) {
        throw new Error("Diese Netzwerkänderung ist nicht mehr aktiv.");
      }
      if (pendingTimer) clearTimeout(pendingTimer);
      pendingTimer=null;
      pendingChange.phase="restoring";
      try { writePendingRecord(pendingChange); } catch (error) { pendingError=error.message; }
      const change=pendingChange;
      try {
        const raw=await runPowerShell(NETWORK_CONFIGURATION_SCRIPT,
          "Vorherige Netzwerkwerte konnten nicht wiederhergestellt werden",20000,{
            mode:"restore",kind:change.kind,interfaceIndex:change.interfaceIndex,
            interfaceGuid:change.interfaceGuid,backup:change.backup,
          });
        if (raw?.restored!==true||!configurationMatchesBackup(change,raw.configuration)) {
          throw new Error("Windows hat die Wiederherstellung nicht vollständig bestätigt.");
        }
        let cleanupWarning="";
        try { removePendingRecord(); } catch (error) { cleanupWarning=error.message; }
        pendingChange=null;
        pendingError=cleanupWarning;
        lastChange={id:change.id,kind:change.kind,adapterName:change.adapterName,
          status:cleanupWarning?"rollback_cleanup_warning":"rolled_back",
          message:cleanupWarning?`${reason}. Werte wiederhergestellt; Sicherungsdatei konnte nicht entfernt werden: ${cleanupWarning}`:reason,
          completedAt:new Date().toISOString()};
        return {...lastChange};
      } catch (error) {
        pendingError=error.message||String(error);
        lastChange={id:change.id,kind:change.kind,adapterName:change.adapterName,status:"rollback_failed",message:pendingError,completedAt:new Date().toISOString()};
        throw new Error(`Netzwerkänderung blieb bestehen; Rücksetzung fehlgeschlagen: ${pendingError}`);
      }
    })();
    rollbackPromise={id:changeId,promise:operation};
    try { return await operation; } finally {
      if (rollbackPromise?.promise===operation) rollbackPromise=null;
    }
  }

  async function initialize() {
    if (initialized) return getChangeState();
    if (initializePromise) return initializePromise;
    initializePromise=(async()=>{
      try {
        pendingChange=readPendingRecord();
        if (pendingChange) {
          await revertChange(pendingChange.id,"Nicht bestätigte Änderung nach App-Neustart zurückgesetzt");
        }
      } catch (error) {
        pendingError=error.message||String(error);
      } finally {
        initialized=true;
        initializePromise=null;
      }
      return getChangeState();
    })();
    return initializePromise;
  }

  async function applyNetworkChange(input) {
    if (changePromise) throw new Error("Eine Netzwerkänderung läuft bereits.");
    const operation=(async()=>{
      await initialize();
      if (process.platform!=="win32") throw new Error("Netzwerkänderungen sind nur unter Windows verfügbar.");
      if (pendingError) throw new Error(`Netzwerk-Rollbackstatus muss zuerst geklärt werden: ${pendingError}`);
      if (pendingChange) throw new Error("Bestätige oder setze zuerst die offene Netzwerkänderung zurück.");
      if (!input||typeof input!=="object") throw new Error("Ungültige Netzwerkänderung.");

      const target=validateInterfaceTarget(input.interfaceIndex,input.interfaceGuid);
      let kind,desired,applyValues;
      if (input.kind==="dns") {
        const preset=getDnsPreset(input.presetId);
        kind="dns";
        desired={presetId:preset.id};
        applyValues={automatic:preset.id==="automatic",ipv4:[...preset.ipv4],ipv6:[...preset.ipv6]};
      } else if (input.kind==="mtu") {
        kind="mtu";
        desired={mtu:validateMtu(input.mtu)};
        applyValues={mtu:desired.mtu};
      } else if (input.kind==="power") {
        if (typeof input.enabled!=="boolean") throw new Error("Die Adapter-Energieoption muss ausdrücklich aktiviert oder deaktiviert werden.");
        kind="power";
        desired={enabled:input.enabled};
        applyValues={value:input.enabled?"Enabled":"Disabled"};
      } else {
        throw new Error("Unbekannte Netzwerkänderung.");
      }

      const snapshot=await runPowerShell(NETWORK_CONFIGURATION_SCRIPT,
        "Netzwerkwerte konnten nicht gesichert werden",20000,{
          mode:"snapshot",kind,...target,
        });
      if (!snapshot||snapshot.isAdministrator!==true) {
        throw new Error("Administratorrechte erforderlich. Es wurde keine Änderung vorgenommen.");
      }
      if (validateInterfaceTarget(target.interfaceIndex,snapshot.interfaceGuid).interfaceGuid!==target.interfaceGuid) {
        throw new Error("Der ausgewählte Netzwerkadapter wurde während der Sicherung geändert.");
      }
      if (kind==="power"&&!["Enabled","Disabled"].includes(snapshot.allowComputerToTurnOffDevice)) {
        throw new Error("Diese Adapter-Energieoption wird vom Treiber nicht unterstützt.");
      }
      const backup={interfaceGuid:target.interfaceGuid};
      if (kind==="dns") {
        backup.ipv4Dns=validateDnsAddressList(snapshot.ipv4Dns,4);
        backup.ipv6Dns=validateDnsAddressList(snapshot.ipv6Dns,6);
        backup.ipv4StaticDns=validateStaticDns(snapshot.ipv4StaticDns);
        backup.ipv6StaticDns=validateStaticDns(snapshot.ipv6StaticDns);
      } else if (kind==="mtu") {
        const mtu=Number(snapshot.ipv4Mtu);
        if (!Number.isInteger(mtu)||mtu<576||mtu>9216) throw new Error("Der aktuelle IPv4-MTU-Wert konnte nicht sicher gesichert werden.");
        backup.ipv4Mtu=mtu;
      } else {
        backup.allowComputerToTurnOffDevice=snapshot.allowComputerToTurnOffDevice;
      }
      const change={
        version:1,id:randomUUID(),kind,...target,
        adapterName:String(snapshot.adapterName||"").slice(0,128),
        phase:"applying",deadlineAt:null,backup,desired,
      };
      if (!change.adapterName) throw new Error("Windows hat keinen gültigen Adapternamen zurückgegeben.");
      const validatedChange=validatePendingRecord(change);
      writePendingRecord(validatedChange);
      pendingChange=validatedChange;

      try {
        const applied=await runPowerShell(NETWORK_CONFIGURATION_SCRIPT,
          "Netzwerkänderung konnte nicht angewendet werden",20000,{
            mode:"apply",kind,...target,...applyValues,
          });
        if (applied?.applied!==true) throw new Error("Windows hat die Änderung nicht bestätigt.");
        const expected=kind==="dns"
          ?{automatic:applyValues.automatic,ipv4:applyValues.ipv4,ipv6:applyValues.ipv6}
          :kind==="mtu"?{mtu:desired.mtu}:{value:applyValues.value};
        const verified=await runPowerShell(NETWORK_CONFIGURATION_SCRIPT,
          "Netzwerkänderung konnte nicht geprüft werden",20000,{
            mode:"verify",kind,...target,...expected,
          });
        if (verified?.verified!==true) throw new Error("Windows meldet, dass der gewünschte Wert nicht aktiv ist.");

        const preset=kind==="dns"?getDnsPreset(desired.presetId):null;
        const connection=await runPowerShell(NETWORK_CONNECTIVITY_SCRIPT,
          "Verbindungsprüfung nach der Änderung fehlgeschlagen",12000,{
            interfaceIndex:target.interfaceIndex,
              dnsServers:preset ? [...preset.ipv4,...preset.ipv6] : [],
          });
        if (!connection||typeof connection.ok!=="boolean") throw new Error("Die Verbindungsprüfung lieferte kein gültiges Ergebnis.");
        if (!connection.ok) {
          const rollback=await revertChange(change.id,"Verbindungsprüfung fehlgeschlagen");
          return {
            status:"rolled_back",message:"Die Verbindung wurde nicht bestätigt; vorherige Werte wurden wiederhergestellt.",
            detail:String(connection.detail||"Keine Verbindungsdetails verfügbar."),
            rollback,changeId:change.id,
          };
        }

        pendingChange.phase="awaiting_confirmation";
        pendingChange.deadlineAt=Date.now()+CHANGE_CONFIRMATION_MS;
        writePendingRecord(pendingChange);
        scheduleRollback(pendingChange);
        lastChange={id:change.id,kind,adapterName:change.adapterName,status:"awaiting_confirmation",
          message:"Werte geprüft; innerhalb von 30 Sekunden bestätigen, sonst erfolgt die Rücksetzung.",
          completedAt:new Date().toISOString()};
        return {
          status:"awaiting_confirmation",pending:publicChange(pendingChange),
          backupStatus:"saved",connection:{ok:true,detail:String(connection.detail||"Verbindung geprüft.")},
        };
      } catch (error) {
        let rollbackError=null;
        if (pendingChange?.id===change.id&&pendingChange.phase!=="restoring") {
          try {
            await revertChange(change.id,"Änderung oder Prüfung fehlgeschlagen");
          } catch (caughtRollbackError) {
            rollbackError=caughtRollbackError;
          }
        } else if (pendingChange?.id===change.id&&pendingChange.phase==="restoring") {
          rollbackError=error;
        }
        if (rollbackError) {
          lastChange={id:change.id,kind,adapterName:change.adapterName,status:"rollback_failed",
            message:rollbackError.message||String(rollbackError),completedAt:new Date().toISOString()};
          throw new Error(`${error.message} Zusätzlich ist die Rücksetzung fehlgeschlagen: ${rollbackError.message}`);
        }
        lastChange={id:change.id,kind,adapterName:change.adapterName,status:"failed",
          message:error.message||String(error),completedAt:new Date().toISOString()};
        throw new Error(`${error.message} Die vorherige Konfiguration wurde wiederhergestellt.`);
      }
    })();
    changePromise=operation;
    try { return await operation; } finally {
      if (changePromise===operation) changePromise=null;
    }
  }

  async function confirmNetworkChange(changeId) {
    await initialize();
    if (!pendingChange||pendingChange.id!==changeId||
        pendingChange.phase!=="awaiting_confirmation") {
      throw new Error("Diese Netzwerkänderung kann nicht mehr bestätigt werden.");
    }
    if (Date.now()>pendingChange.deadlineAt) {
      await revertChange(changeId,"Bestätigungszeit abgelaufen");
      throw new Error("Die Bestätigungsfrist ist abgelaufen; vorherige Werte wurden wiederhergestellt.");
    }
    removePendingRecord();
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingTimer=null;
    const change=pendingChange;
    pendingChange=null;
    pendingError="";
    lastChange={id:change.id,kind:change.kind,adapterName:change.adapterName,status:"confirmed",
      message:"Änderung wurde bestätigt und bleibt aktiv.",completedAt:new Date().toISOString()};
    return {...lastChange};
  }

  async function restoreNetworkChange(changeId) {
    await initialize();
    if (changePromise) throw new Error("Eine Netzwerkänderung läuft noch. Bitte warte, bis sie geprüft wurde.");
    return revertChange(changeId,"Vom Nutzer zurückgesetzt");
  }

  async function shutdown() {
    await initialize();
    if (changePromise) {
      try { await changePromise; } catch (error) {
        console.error("Ghost Core: laufende Netzwerkänderung beim Beenden fehlgeschlagen:",error.message);
      }
    }
    if (pendingChange) await revertChange(pendingChange.id,"Ghost Core wird beendet");
    if (pendingError) throw new Error(pendingError);
  }

  function scan() {
    if (scanInFlight) return scanInFlight;
    scanInFlight = scanAdapters().finally(() => {
      scanInFlight = null;
    });
    return scanInFlight;
  }

  async function scanAdapters() {
    if (process.platform !== "win32") throw new Error("Die Netzwerkdiagnose ist nur unter Windows verfügbar.");
    await initialize();
    const raw = await runPowerShell(ADAPTER_SCAN_SCRIPT, "Netzwerkadapter konnten nicht geprüft werden");
    if (!raw || !Array.isArray(raw.adapters) || !Array.isArray(raw.warnings)) {
      throw new Error("Netzwerkscan lieferte kein gültiges Adapterergebnis.");
    }
    const adapters = raw.adapters.filter(adapter => adapter && typeof adapter.name === "string").map(adapter => ({
      name: adapter.name,
      description: typeof adapter.description === "string" ? adapter.description : "",
      interfaceIndex: Number.isInteger(adapter.interfaceIndex) ? adapter.interfaceIndex : null,
      interfaceGuid: typeof adapter.interfaceGuid === "string" ? adapter.interfaceGuid : "",
      status: typeof adapter.status === "string" ? adapter.status : "Nicht verfügbar",
      linkSpeed: typeof adapter.linkSpeed === "string" ? adapter.linkSpeed : "",
      mediaType: typeof adapter.mediaType === "string" ? adapter.mediaType : "",
      gateways: Array.isArray(adapter.gateways) ? adapter.gateways.filter(value => typeof value === "string") : [],
      ipv4Dns: Array.isArray(adapter.ipv4Dns) ? adapter.ipv4Dns.filter(value => typeof value === "string") : [],
      ipv6Dns: Array.isArray(adapter.ipv6Dns) ? adapter.ipv6Dns.filter(value => typeof value === "string") : [],
      ipv4Mtu: Number.isInteger(adapter.ipv4Mtu) ? adapter.ipv4Mtu : null,
      ipv6Mtu: Number.isInteger(adapter.ipv6Mtu) ? adapter.ipv6Mtu : null,
      ipv4Metric: Number.isInteger(adapter.ipv4Metric) ? adapter.ipv4Metric : null,
      powerManagement: adapter.powerManagement&&typeof adapter.powerManagement==="object"?{
        allowComputerToTurnOffDevice:["Enabled","Disabled","Unsupported"].includes(adapter.powerManagement.allowComputerToTurnOffDevice)
          ?adapter.powerManagement.allowComputerToTurnOffDevice:"Unsupported",
        selectiveSuspend:typeof adapter.powerManagement.selectiveSuspend==="string"?adapter.powerManagement.selectiveSuspend:"Unsupported",
        deviceSleepOnDisconnect:typeof adapter.powerManagement.deviceSleepOnDisconnect==="string"?adapter.powerManagement.deviceSleepOnDisconnect:"Unsupported",
      }:null,
    }));
    const connected = adapters.filter(adapter => adapter.status.toLowerCase() === "up");
    const routed = connected.filter(adapter => adapter.gateways.length);
    const issues = [];
    if (!connected.length) {
      issues.push({ severity: "warning", title: "Kein aktiver Netzwerkadapter", detail: "Windows meldet derzeit keinen verbundenen Adapter." });
    } else if (!routed.length) {
      issues.push({ severity: "warning", title: "Keine Standardroute erkannt", detail: "Aktive Adapter sind vorhanden, aber Windows meldet für sie kein Standardgateway." });
    }
    for (const adapter of routed) {
      if (!adapter.ipv4Dns.length && !adapter.ipv6Dns.length) {
        issues.push({ severity: "warning", title: `Kein DNS-Server für ${adapter.name}`, detail: "Für diesen gerouteten Adapter wurden keine DNS-Server gemeldet." });
      }
    }
    const primaryAdapter = routed.sort((left, right) =>
      (left.ipv4Metric ?? Number.MAX_SAFE_INTEGER) - (right.ipv4Metric ?? Number.MAX_SAFE_INTEGER))[0] || connected[0] || null;
    const result = {
      scannedAt: new Date().toISOString(),
      adapters,
      isAdministrator:raw.isAdministrator===true,
      warnings: raw.warnings.filter(value => typeof value === "string").slice(0, 20),
      issues,
      primaryAdapterName: primaryAdapter?.name || null,
    };
    let historyError = "";
    try {
      appendHistory("scan", issues.length ? "warning" : connected.length ? "passed" : "warning",
        issues.length ? `${issues.length} Netzwerkhinweis${issues.length === 1 ? "" : "e"} beim Adapter-Scan` : `${connected.length} verbundene Adapter geprüft`);
    } catch (error) {
      historyError = error.message;
    }
    result.historyError = historyError;
    return result;
  }

  function runTests() {
    if (testsInFlight) return testsInFlight;
    testsInFlight = executeNetworkTests().finally(() => {
      testsInFlight = null;
    });
    return testsInFlight;
  }

  function probe() {
    if (probeInFlight) return probeInFlight;
    probeInFlight = executeLiveProbe().finally(() => { probeInFlight = null; });
    return probeInFlight;
  }

  async function executeLiveProbe() {
    if (process.platform !== "win32") throw new Error("Live-Netzwerkmessungen sind nur unter Windows verfügbar.");
    const raw = await runPowerShell(LIVE_PROBE_SCRIPT, "Live-Netzwerkmessung fehlgeschlagen", 12000);
    if (!raw || typeof raw.measuredAt !== "string" || !raw.gateway || !raw.gatewayInstance || !Array.isArray(raw.endpoints) || !Array.isArray(raw.dns)) {
      throw new Error("Die Live-Messung lieferte kein gültiges Ergebnis.");
    }
    const normalize = item => ({
      id: String(item.id || "unknown"), title: String(item.title || "Unbenanntes Ziel"), target: String(item.target || ""),
      latencyMs: Number.isFinite(item.latencyMs) && item.latencyMs >= 0 ? item.latencyMs : null,
      elapsedMs: Number.isFinite(item.elapsedMs) && item.elapsedMs >= 0 ? item.elapsedMs : null,
      status: ["passed", "warning", "unavailable"].includes(item.status) ? item.status : "unavailable",
      detail: String(item.detail || "Kein Messdetail verfügbar."),
    });
    return {
      measuredAt: raw.measuredAt,
      gateway: normalize(raw.gateway),
      gatewayInstance: {
        address: typeof raw.gatewayInstance.address === "string" ? raw.gatewayInstance.address : "",
        hostname: typeof raw.gatewayInstance.hostname === "string" ? raw.gatewayInstance.hostname : "",
        macAddress: typeof raw.gatewayInstance.macAddress === "string" ? raw.gatewayInstance.macAddress : "",
        adapterName: typeof raw.gatewayInstance.adapterName === "string" ? raw.gatewayInstance.adapterName : "",
        adapterDescription: typeof raw.gatewayInstance.adapterDescription === "string" ? raw.gatewayInstance.adapterDescription : "",
      },
      endpoints: raw.endpoints.map(normalize),
      dns: raw.dns.map(normalize),
      warnings: Array.isArray(raw.warnings) ? raw.warnings.filter(value => typeof value === "string").slice(0, 10) : [],
    };
  }

  async function flushDnsCache() {
    if (process.platform !== "win32") throw new Error("Der DNS-Cache kann nur unter Windows geleert werden.");
    const raw = await runPowerShell(FLUSH_DNS_SCRIPT, "Windows-DNS-Cache konnte nicht geleert werden", 10000);
    if (!raw || raw.cleared !== true) throw new Error("Windows hat das Leeren des DNS-Caches nicht bestätigt.");
    return { cleared: true, completedAt: String(raw.completedAt || new Date().toISOString()), message: String(raw.message || "DNS-Cache geleert.") };
  }

  async function executeNetworkTests() {
    if (process.platform !== "win32") throw new Error("Netzwerktests sind nur unter Windows verfügbar.");
    const raw = await runPowerShell(NETWORK_TEST_SCRIPT, "Netzwerktests konnten nicht abgeschlossen werden", 25000);
    if (!raw || !Array.isArray(raw.tests) ||
        raw.tests.length !== 3 ||
        raw.tests.some(test => !test || typeof test.id !== "string" ||
          !["passed", "warning", "unavailable"].includes(test.status))) {
      throw new Error("Netzwerktests lieferten kein gültiges Ergebnis.");
    }
    const tests = raw.tests.map(test => ({
      id: test.id,
      title: String(test.title || test.id),
      status: test.status,
      detail: String(test.detail || "Kein Testergebnis verfügbar."),
      durationMs: Number.isFinite(test.durationMs) && test.durationMs >= 0 ? test.durationMs : null,
    }));
    const warnings = tests.filter(test => test.status === "warning").length;
    const passed = tests.filter(test => test.status === "passed").length;
    let historyError = "";
    try {
      appendHistory("test", warnings ? "warning" : "passed",
        `${passed} erfolgreich · ${warnings} Hinweis${warnings === 1 ? "" : "e"}`);
    } catch (error) {
      historyError = error.message;
    }
    return { testedAt: new Date().toISOString(), tests, historyError };
  }

  return {
    scan,
    runTests,
    probe,
    flushDnsCache,
    getDnsPresets:()=>DNS_PRESETS.map(preset=>({...preset,ipv4:[...preset.ipv4],ipv6:[...preset.ipv6]})),
    getChangeState:async()=>{await initialize();return getChangeState();},
    applyChange:applyNetworkChange,
    confirmChange:confirmNetworkChange,
    restoreChange:restoreNetworkChange,
    shutdown,
    getHistory: () => readHistory(),
  };
}

module.exports = { createNetworkService, getDnsPreset, validateInterfaceTarget, validateMtu };
