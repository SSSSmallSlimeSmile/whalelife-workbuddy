# 逐个号跑一次 wb checkin（每日签到）。只认 .waygate 和 .waygate<数字>，备份目录不算。
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'

$wb = ''
foreach ($c in @((Join-Path $env:APPDATA 'npm\wb.cmd'), (Join-Path $env:APPDATA 'npm\wb.ps1'))) {
  if (Test-Path $c) { $wb = $c; break }
}
if (-not $wb) {
  $cmd = Get-Command wb -ErrorAction SilentlyContinue
  if ($cmd) { $wb = $cmd.Source }
}
if (-not $wb) {
  Write-Host '没找到 wb，先运行: npm i -g waygate-workbuddy'
  exit 1
}

$userHome = $env:USERPROFILE
$homes = @()
$first = Join-Path $userHome '.waygate'
if (Test-Path (Join-Path $first 'wb\credential.json')) {
  $homes += [pscustomobject]@{ Num = 1; Dir = $first }
}
Get-ChildItem $userHome -Directory -Force -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match '^\.waygate(\d+)$' } |
  Sort-Object { [int]($_.Name -replace '^\.waygate', '') } |
  ForEach-Object {
    if (Test-Path (Join-Path $_.FullName 'wb\credential.json')) {
      $homes += [pscustomobject]@{ Num = [int]($_.Name -replace '^\.waygate', ''); Dir = $_.FullName }
    }
  }

if (-not $homes.Count) {
  Write-Host '没找到 WorkBuddy 凭证，先运行 wb login'
  exit 1
}

foreach ($h in @($homes | Sort-Object Num)) {
  Write-Host ("=== 号 {0}（{1}）===" -f $h.Num, $h.Dir)
  $env:WAYGATE_HOME = $h.Dir
  try { & $wb checkin } catch { Write-Host ("  签到失败：{0}" -f $_.Exception.Message) }
}
Remove-Item Env:WAYGATE_HOME -ErrorAction SilentlyContinue
