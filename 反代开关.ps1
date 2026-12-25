# WorkBuddy 本地反代开关：按 ~/.waygate 与 ~/.waygate<数字> 下的凭证自动起停。
# 端口从 8786 起顺排；被别的程序占着的端口直接跳过；只结束确认属于 wb 的进程。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File 反代开关.ps1 [-Stop] [-NoCheckin]
[CmdletBinding()]
param(
  [switch]$Stop,
  [switch]$NoCheckin
)
$ErrorActionPreference = 'Stop'
$BASE_PORT = 8786

function Get-WbCmd {
  foreach ($c in @((Join-Path $env:APPDATA 'npm\wb.cmd'), (Join-Path $env:APPDATA 'npm\wb.ps1'))) {
    if (Test-Path $c) { return $c }
  }
  $cmd = Get-Command wb -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return ''
}

function Get-WaygateHomes {
  $userHome = $env:USERPROFILE
  $out = @()
  $first = Join-Path $userHome '.waygate'
  if (Test-Path (Join-Path $first 'wb\credential.json')) {
    $out += [pscustomobject]@{ Num = 1; Dir = $first }
  }
  $more = Get-ChildItem $userHome -Directory -Force -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^\.waygate(\d+)$' } |
    Sort-Object { [int]($_.Name -replace '^\.waygate', '') }
  foreach ($d in $more) {
    if (Test-Path (Join-Path $d.FullName 'wb\credential.json')) {
      $out += [pscustomobject]@{ Num = [int]($d.Name -replace '^\.waygate', ''); Dir = $d.FullName }
    }
  }
  return @($out | Sort-Object Num)
}

# 查端口占用者，并判断它是不是 wb（看命令行里有没有 waygate）
function Get-PortOwner([int]$Port) {
  $c = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $c) { return $null }
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($c.OwningProcess)" -ErrorAction SilentlyContinue
  $cmdline = if ($proc) { [string]$proc.CommandLine } else { '' }
  $name = if ($proc) { [string]$proc.Name } else { '?' }
  return [pscustomobject]@{
    Port        = $Port
    Pid         = [int]$c.OwningProcess
    Name        = $name
    CommandLine = $cmdline
    IsWb        = ($cmdline -match 'waygate')
  }
}

$wb = Get-WbCmd
if (-not $wb) {
  Write-Host '没找到 wb 命令，先运行: npm i -g waygate-workbuddy'
  exit 1
}
$homes = Get-WaygateHomes
if (-not $homes.Count) {
  Write-Host '没找到 WorkBuddy 凭证，先运行 wb login'
  exit 1
}

# 排端口：每个号一个，从 8786 起，遇到非 wb 的占用就往后挪
$plan = @()
$port = $BASE_PORT
foreach ($h in $homes) {
  while ($true) {
    $owner = Get-PortOwner $port
    if (-not $owner) { break }
    if ($owner.IsWb) { break }
    Write-Host ("端口 {0} 被 {1}（PID {2}）占着，不是 wb，跳过" -f $port, $owner.Name, $owner.Pid)
    $port++
  }
  $plan += [pscustomobject]@{ Home = $h; Port = $port; Owner = (Get-PortOwner $port) }
  $port++
}

$running = @($plan | Where-Object { $_.Owner -and $_.Owner.IsWb })

if ($Stop -or ($running.Count -eq $plan.Count -and $running.Count -gt 0)) {
  if (-not $running.Count) {
    Write-Host '反代没在跑。'
    exit 0
  }
  foreach ($p in $running) {
    Write-Host ("停止端口 {0}（PID {1}，{2}）" -f $p.Port, $p.Owner.Pid, $p.Owner.Name)
    Stop-Process -Id $p.Owner.Pid -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 1
  foreach ($p in $plan) {
    $o = Get-PortOwner $p.Port
    Write-Host ("  端口 {0}: {1}" -f $p.Port, $(if ($o) { '还占着（PID ' + $o.Pid + '）' } else { '已释放' }))
  }
  exit 0
}

foreach ($p in $plan) {
  if ($p.Owner -and $p.Owner.IsWb) {
    Write-Host ("端口 {0} 已在跑，跳过" -f $p.Port)
    continue
  }
  Write-Host ("启动 {0} -> 端口 {1}" -f $p.Home.Dir, $p.Port)
  $env:WAYGATE_HOME = $p.Home.Dir
  Start-Process -FilePath $wb -ArgumentList @('--port', "$($p.Port)", '--verbose') -WindowStyle Hidden
}
Remove-Item Env:WAYGATE_HOME -ErrorAction SilentlyContinue
Start-Sleep -Seconds 4
foreach ($p in $plan) {
  $o = Get-PortOwner $p.Port
  Write-Host ("  端口 {0}: {1}" -f $p.Port, $(if ($o) { '已启动' } else { '没起来，看看 wb --port ' + $p.Port + ' --verbose 的输出' }))
}

if (-not $NoCheckin) {
  Write-Host ''
  foreach ($h in $homes) {
    Write-Host ("每日签到：号 {0}（{1}）" -f $h.Num, $h.Dir)
    $env:WAYGATE_HOME = $h.Dir
    try { & $wb checkin } catch { Write-Host ("  签到失败：{0}" -f $_.Exception.Message) }
  }
  Remove-Item Env:WAYGATE_HOME -ErrorAction SilentlyContinue
}
