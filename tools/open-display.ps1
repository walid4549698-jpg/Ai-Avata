# เปิดจอฝั่งเครื่องแสดงผล (เรียกจาก เปิดจอ.bat) — ใช้แค่ PowerShell ที่มากับ Windows ไม่ต้องติดตั้งอะไร
# ถาม IP เครื่องประมวลผล (จำไว้ครั้งหน้า) → ลองเชื่อมต่อ → เปิด Chrome เต็มจอไปหน้าน้องบอท
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = 'น้องบอท - เครื่องแสดงผล'
$cfg = Join-Path $env:LOCALAPPDATA 'nongbot-display.txt'

function Exit-WithPause([int]$code) {
  Write-Host '  กดปุ่มใดก็ได้เพื่อปิดหน้าต่าง'
  try { [void][Console]::ReadKey($true) } catch {}
  exit $code
}

function Get-ServerAddress([string]$s) {
  if (-not $s) { return $null }
  $s = $s.Trim() -replace '^https?://', '' -replace '/.*$', '' -replace '\s', ''
  if (-not $s) { return $null }
  if ($s -notmatch ':\d+$') { $s = "${s}:8080" }
  return $s
}

function Test-Server([string]$addr) {
  try {
    $r = Invoke-WebRequest -Uri "http://$addr/api/health" -UseBasicParsing -TimeoutSec 4
    return ($r.StatusCode -eq 200)
  } catch {
    return $false
  }
}

$saved = ''
if (Test-Path $cfg) { $saved = (Get-Content $cfg -Raw -ErrorAction SilentlyContinue).Trim() }

Write-Host ''
Write-Host '  =============================================================='
Write-Host '   น้องบอท - เปิดจอแสดงผล'
Write-Host '  =============================================================='

$server = $null
$needAsk = $true
while ($true) {
  if ($needAsk) {
    Write-Host '  ใส่ IP ของเครื่องประมวลผล (ดูได้ในหน้าต่างเปิดระบบของเครื่องนั้น) เช่น 192.168.1.20'
    if ($saved) { $ans = Read-Host "  IP เครื่องประมวลผล [กด Enter = $saved]" }
    else { $ans = Read-Host '  IP เครื่องประมวลผล' }
    if ($null -eq $ans) { Write-Host '  ไม่ได้รับข้อมูล ปิดโปรแกรม'; Exit-WithPause 1 }
    if (-not $ans.Trim()) { $ans = $saved }
    $server = Get-ServerAddress $ans
    if (-not $server) { Write-Host '  X ยังไม่ได้ใส่ IP'; Write-Host ''; continue }
  }
  Write-Host "  กำลังลองเชื่อมต่อ http://$server ..."
  if (Test-Server $server) { Write-Host '  ✓ เชื่อมต่อเครื่องประมวลผลได้แล้ว'; break }
  Write-Host '  X เชื่อมต่อไม่ได้ ลองตรวจ:'
  Write-Host '     - เครื่องประมวลผลเปิดระบบแล้วหรือยัง'
  Write-Host '     - สองเครื่องต่อสายแลน/Wi-Fi วงเดียวกันไหม'
  Write-Host '     - IP ถูกไหม (ดูในหน้าต่างเปิดระบบ)'
  Write-Host '     - Firewall ของเครื่องประมวลผลกด Allow แล้วหรือยัง'
  Write-Host '    1) ใส่ IP ใหม่   2) ลองใหม่   3) เปิดจอต่อเลย (จอจะรอเชื่อมต่อเอง)'
  $c = Read-Host '  เลือก [2]'
  if ($null -eq $c) { Exit-WithPause 1 }
  if ($c.Trim() -eq '1') { $needAsk = $true; $saved = ''; Write-Host ''; continue }
  if ($c.Trim() -eq '3') { break }
  $needAsk = $false
}

Set-Content -Path $cfg -Value $server -Encoding ASCII
$url = "http://$server"

$candidates = @(
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
)
$chrome = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $chrome) {
  Write-Host '  ไม่พบ Google Chrome ในเครื่องนี้ ติดตั้ง Chrome ก่อนแล้วเปิดไฟล์นี้ใหม่'
  Exit-WithPause 1
}

# โปรไฟล์ Chrome แยกสำหรับจอนี้ — ให้ไมค์ใช้ได้บน http ในวงแลน และอนุญาตไมค์/เสียงอัตโนมัติ
$profileDir = Join-Path $env:LOCALAPPDATA 'nongbot-chrome'
$chromeArgs = @(
  '--kiosk',
  "--user-data-dir=`"$profileDir`"",
  "--unsafely-treat-insecure-origin-as-secure=$url",
  '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required',
  '--no-first-run',
  '--disable-session-crashed-bubble',
  "$url/display/"
)
Write-Host '  เปิด Chrome เต็มจอ... (ออกจากเต็มจอ: กด Alt+F4)'
if ($env:NONGBOT_DRYRUN -eq '1') {
  Write-Host "  [ทดสอบ] $chrome $($chromeArgs -join ' ')"
  exit 0
}
Start-Process -FilePath $chrome -ArgumentList $chromeArgs
exit 0
