# Applies dev/out/dates.json (written by gen-vault.mjs) as creation + modification times.
$j = Get-Content (Join-Path $PSScriptRoot "out\dates.json") -Raw | ConvertFrom-Json
$n = 0
foreach ($p in $j.dates.PSObject.Properties) {
  $f = Join-Path $j.root $p.Name
  if (Test-Path -LiteralPath $f) {
    $d = [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$p.Value).LocalDateTime
    $i = Get-Item -LiteralPath $f
    $i.CreationTime = $d
    $i.LastWriteTime = $d
    $n++
  }
}
"set dates on $n files"
