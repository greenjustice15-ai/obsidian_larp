# Synapse installer: copies the plugin into an Obsidian vault and enables it.
#
# One-liner (PowerShell, Windows / macOS / Linux):
#   irm https://raw.githubusercontent.com/greenjustice15-ai/obsidian_larp/main/install.ps1 | iex
#
# With options:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/greenjustice15-ai/obsidian_larp/main/install.ps1))) -Vault "D:\Notes"
#   .\install.ps1 -Source .\build              # install a local build (folder or zip), no download
#   .\install.ps1 -Version v0.1.0              # a specific release instead of the latest
#
# Private fork: set $env:GITHUB_TOKEN to a token that can read the repo.
# The script never touches notes. It writes only into <vault>/.obsidian/plugins/synapse-graph
# and adds the plugin id to <vault>/.obsidian/community-plugins.json.
# An existing data.json (your Synapse settings) is kept.

[CmdletBinding()]
param(
  [string]$Vault,
  [string]$Version = "latest",
  [string]$Source,
  [string]$Repo = "greenjustice15-ai/obsidian_larp"
)

$PrevErrorAction = $ErrorActionPreference  # iex runs in the caller scope: restore it at the end
$ErrorActionPreference = "Stop"
$PluginId = "synapse-graph"
$Files = @("main.js", "manifest.json", "styles.css", "synapse_core.wasm")
$Utf8 = New-Object System.Text.UTF8Encoding $false

function Say([string]$msg, [string]$color = "Gray") { Write-Host $msg -ForegroundColor $color }

function Get-ObsidianConfig {
  if ($env:APPDATA) { return Join-Path $env:APPDATA "obsidian\obsidian.json" }
  if ($IsMacOS) { return Join-Path $HOME "Library/Application Support/obsidian/obsidian.json" }
  $cfg = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $HOME ".config" }
  return Join-Path $cfg "obsidian/obsidian.json"
}

function Select-Vault {
  $cfg = Get-ObsidianConfig
  $vaults = @()
  if (Test-Path -LiteralPath $cfg) {
    $json = Get-Content -LiteralPath $cfg -Raw | ConvertFrom-Json
    if ($json.vaults) {
      $vaults = @($json.vaults.PSObject.Properties | ForEach-Object { $_.Value } |
        Where-Object { $_.path -and (Test-Path -LiteralPath $_.path) } |
        Sort-Object { [int64]$_.ts } -Descending | ForEach-Object { $_.path })
    }
  }
  if ($vaults.Count -eq 0) {
    Say "No Obsidian vaults found in $cfg." Yellow
    return (Read-Host "Path to your vault folder")
  }
  Say ""
  Say "Obsidian vaults on this computer:" Cyan
  for ($i = 0; $i -lt $vaults.Count; $i++) { Say ("  [{0}] {1}" -f ($i + 1), $vaults[$i]) }
  $pick = Read-Host "Install Synapse into which vault? (number, Enter = 1)"
  if (-not $pick) { $pick = "1" }
  $n = 0
  if ([int]::TryParse($pick, [ref]$n) -and $n -ge 1 -and $n -le $vaults.Count) { return $vaults[$n - 1] }
  return $pick  # treat anything else as a path
}

function Get-Release([string]$dir) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $zip = Join-Path $dir "synapse.zip"
  $headers = @{ "User-Agent" = "synapse-installer" }
  if ($env:GITHUB_TOKEN) {
    # Private repo: resolve the asset through the API, then download it with the token.
    $headers["Authorization"] = "Bearer $env:GITHUB_TOKEN"
    $api = if ($Version -eq "latest") { "https://api.github.com/repos/$Repo/releases/latest" } else { "https://api.github.com/repos/$Repo/releases/tags/$Version" }
    $rel = Invoke-RestMethod -Uri $api -Headers $headers
    $asset = $rel.assets | Where-Object { $_.name -eq "$PluginId.zip" } | Select-Object -First 1
    if (-not $asset) { throw "Release $($rel.tag_name) has no $PluginId.zip." }
    $headers["Accept"] = "application/octet-stream"
    Say "Downloading $($rel.tag_name) ..."
    Invoke-WebRequest -Uri $asset.url -Headers $headers -OutFile $zip -UseBasicParsing
  } else {
    $url = if ($Version -eq "latest") { "https://github.com/$Repo/releases/latest/download/$PluginId.zip" } else { "https://github.com/$Repo/releases/download/$Version/$PluginId.zip" }
    Say "Downloading $url ..."
    try { Invoke-WebRequest -Uri $url -Headers $headers -OutFile $zip -UseBasicParsing }
    catch { throw "Download failed ($($_.Exception.Message)). Is there a release yet, and is the repository public? For a private repository set `$env:GITHUB_TOKEN." }
  }
  return $zip
}

function Expand-To([string]$zip, [string]$dir) {
  $out = Join-Path $dir "x"
  Expand-Archive -LiteralPath $zip -DestinationPath $out -Force
  $m = Get-ChildItem -LiteralPath $out -Recurse -Filter "manifest.json" | Select-Object -First 1
  if (-not $m) { throw "The archive contains no manifest.json." }
  return $m.DirectoryName
}

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("synapse-install-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Say "Synapse installer" Cyan

  # 1. Find the plugin files.
  if ($Source) {
    $src = (Resolve-Path -LiteralPath $Source).Path
    if (-not (Test-Path -LiteralPath $src -PathType Container)) { $src = Expand-To $src $tmp }
  } else {
    $src = Expand-To (Get-Release $tmp) $tmp
  }
  foreach ($f in $Files) {
    if (-not (Test-Path -LiteralPath (Join-Path $src $f))) { throw "Missing $f in $src." }
  }
  $manifest = Get-Content -LiteralPath (Join-Path $src "manifest.json") -Raw | ConvertFrom-Json
  if ($manifest.id -ne $PluginId) { throw "Unexpected plugin id '$($manifest.id)'." }

  # 2. Pick the vault.
  if (-not $Vault) { $Vault = Select-Vault }
  $Vault = $Vault.Trim('"', ' ')
  $obs = Join-Path $Vault ".obsidian"
  if (-not (Test-Path -LiteralPath $obs -PathType Container)) {
    throw "'$Vault' is not an Obsidian vault (no .obsidian folder). Open it once in Obsidian first."
  }

  # 3. Copy the files (data.json with your settings stays untouched).
  $dest = Join-Path (Join-Path $obs "plugins") $PluginId
  $update = Test-Path -LiteralPath (Join-Path $dest "manifest.json")
  New-Item -ItemType Directory -Path $dest -Force | Out-Null
  foreach ($f in $Files) { Copy-Item -LiteralPath (Join-Path $src $f) -Destination (Join-Path $dest $f) -Force }

  # 4. Enable it.
  $listPath = Join-Path $obs "community-plugins.json"
  $ids = @()
  if (Test-Path -LiteralPath $listPath) {
    $raw = Get-Content -LiteralPath $listPath -Raw
    if ($raw -and $raw.Trim()) { $ids = @($raw | ConvertFrom-Json) }
  }
  if ($ids -notcontains $PluginId) {
    $ids += $PluginId
    $text = "[`n" + (($ids | ForEach-Object { '  "' + $_ + '"' }) -join ",`n") + "`n]"
    [IO.File]::WriteAllText($listPath, $text, $Utf8)
  }

  Say ""
  Say ("Synapse {0} {1} in {2}" -f $manifest.version, $(if ($update) { "updated" } else { "installed" }), $dest) Green
  if (Get-Process -Name "Obsidian" -ErrorAction SilentlyContinue) {
    Say "Obsidian is running: restart it (or run 'Reload app without saving' from the command palette)." Yellow
  }
  Say "If Obsidian shows 'Restricted mode', turn it off under Settings > Community plugins."
  Say "Then open Synapse with the brain icon in the left ribbon or the command 'Synapse: Open graph'."
} finally {
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  $ErrorActionPreference = $PrevErrorAction
}
