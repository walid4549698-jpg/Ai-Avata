# เปิดหน้าควบคุม (เรียกจาก เปิดหน้าควบคุม.bat) — ใช้แค่ PowerShell ที่มากับ Windows ไม่ต้องติดตั้งอะไร
# หาเครื่องประมวลผลให้เอง: เครื่องนี้ก่อน → IP ที่เคยใส่ → ไม่เจอค่อยถาม แล้วเปิดหน้าควบคุมในเบราว์เซอร์
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = 'น้องบอท - หน้าควบคุม'
$root = Split-Path -Parent $PSScriptRoot
$cfg = Join-Path $env:LOCALAPPDATA 'nongbot-operator.txt'

# พอร์ตของเครื่องนี้ ตามที่ตั้งไว้ในเมนู 4 ของ เปิดระบบ.bat (อ่านเฉพาะพอร์ต ไม่ยุ่งกับรหัส)
$port = 8080
$envFile = Join-Path $root '.env'
if (Test-Path $envFile) {
  $m = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*"?(\d+)' | Select-Object -Last 1
  if ($m) { $port = [int]$m.Matches[0].Groups[1].Value }
}
$local = "localhost:$port"

function Get-ServerAddress([string]$s) {
  if (-not $s) { return $null }
  $s = $s.Trim() -replace '^https?://', '' -replace '/.*$', '' -replace '\s', ''
  if (-not $s) { return $null }
  if ($s -notmatch ':\d+$') { $s = "${s}:8080" }
  return $s
}

function Test-Server([string]$addr) {
  try {
    # localhost ลองผ่าน 127.0.0.1 เพื่อไม่ต้องรอ IPv6
    $r = Invoke-WebRequest -Uri "http://$($addr -replace '^localhost:', '127.0.0.1:')/api/health" -UseBasicParsing -TimeoutSec 8
    return ($r.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Open-Operator([string]$addr) {
  $url = "http://$addr/operator/"
  Write-Host "  ✓ เจอน้องบอทแล้ว กำลังเปิดหน้าควบคุม $url"
  if ($env:NONGBOT_DRYRUN -eq '1') { Write-Host "  [ทดสอบ] เปิด $url"; exit 0 }
  Start-Process $url
  Start-Sleep -Seconds 2
  exit 0
}

Write-Host ''
Write-Host '  =============================================================='
Write-Host '   น้องบอท - เปิดหน้าควบคุม'
Write-Host '  =============================================================='

while ($true) {
  Write-Host '  กำลังหาน้องบอท...'
  if (Test-Server $local) { Open-Operator $local }
  $saved = ''
  if (Test-Path $cfg) { $saved = Get-ServerAddress (Get-Content $cfg -Raw -ErrorAction SilentlyContinue) }
  if ($saved -and (Test-Server $saved)) { Open-Operator $saved }

  Write-Host ''
  Write-Host '  X ยังไม่เจอน้องบอท'
  Write-Host '     - ถ้าเครื่องนี้คือเครื่องประมวลผล: เปิด เปิดระบบ.bat แล้วกด Enter ให้ระบบทำงานก่อน'
  Write-Host '     - ถ้าน้องบอทอยู่อีกเครื่อง: พิมพ์ IP ของเครื่องนั้น เช่น 192.168.1.20 (จำไว้ให้ครั้งหน้า)'
  $ans = Read-Host '  กด Enter = ลองใหม่  หรือพิมพ์ IP'
  if ($null -eq $ans) { exit 1 }
  $addr = Get-ServerAddress $ans
  if (-not $addr) { continue }
  Write-Host "  กำลังลองเชื่อมต่อ http://$addr ..."
  if (Test-Server $addr) {
    Set-Content -Path $cfg -Value $addr -Encoding ASCII
    Open-Operator $addr
  }
  Write-Host '  X เชื่อมต่อ IP นี้ไม่ได้ ตรวจว่า IP ถูก และสองเครื่องอยู่วงแลนเดียวกัน'
}
