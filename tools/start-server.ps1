# เปิดระบบฝั่งเครื่องประมวลผล (เรียกจาก เปิดระบบ.bat) — เช็ก Node.js / ติดตั้งส่วนประกอบ แล้วรัน start-server.mjs
# -InstallVoice (เรียกจาก ติดตั้งเสียง.bat) = ติดตั้งเฉพาะชุดเสียง
param([switch]$InstallVoice)
$bat = if ($InstallVoice) { 'ติดตั้งเสียง.bat' } else { 'เปิดระบบ.bat' }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = 'น้องบอท - เครื่องประมวลผล'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Update-PathFromSystem {
  # โปรแกรมที่เพิ่งลงจะเพิ่มตัวเองใน PATH ของระบบ — ดึงมาใช้ในหน้าต่างนี้เลย ไม่ต้องเปิดใหม่
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machine;$user"
  foreach ($dir in @("$env:ProgramFiles\nodejs", "$env:LOCALAPPDATA\Programs\nodejs")) {
    if ((Test-Path (Join-Path $dir 'node.exe')) -and ($env:Path -notlike "*$dir*")) { $env:Path = "$dir;$env:Path" }
  }
}

function Exit-WithPause([string[]]$lines) {
  Write-Host ''
  foreach ($l in $lines) { Write-Host "  $l" }
  Write-Host '  กดปุ่มใดก็ได้เพื่อปิดหน้าต่าง'
  [void][Console]::ReadKey($true)
  exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host ''
  Write-Host '  ไม่พบ Node.js ในเครื่องนี้ — กำลังติดตั้งให้ (ต้องต่อเน็ต อาจมีหน้าต่าง Windows ขอสิทธิ์ ให้กด Yes)...'
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    & winget install -e --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements --disable-interactivity
    Update-PathFromSystem
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Exit-WithPause @(
      'ติดตั้ง Node.js ให้อัตโนมัติไม่สำเร็จ',
      "ติดตั้งเองจาก https://nodejs.org (เลือกรุ่น LTS) แล้วเปิดไฟล์ $bat ใหม่"
    )
  }
  Write-Host "  ✓ ติดตั้ง Node.js แล้ว ($(& node --version))"
}

# ติดตั้งส่วนประกอบเมื่อยังไม่มี หรือมีตัวใหม่ที่เพิ่มเข้ามาหลังอัปเดตโปรเจกต์
$pkg = Get-Content (Join-Path $root 'server\package.json') -Raw | ConvertFrom-Json
$missing = @($pkg.dependencies.PSObject.Properties.Name | Where-Object { -not (Test-Path (Join-Path $root "server\node_modules\$_")) })
if ($missing.Count -gt 0) {
  Write-Host ''
  Write-Host '  ติดตั้งส่วนประกอบเซิร์ฟเวอร์ รอสักครู่ (ต้องต่อเน็ต)...'
  Push-Location (Join-Path $root 'server')
  & npm install --omit=dev
  Pop-Location
  $still = @($pkg.dependencies.PSObject.Properties.Name | Where-Object { -not (Test-Path (Join-Path $root "server\node_modules\$_")) })
  if ($still.Count -gt 0) {
    Exit-WithPause @("ติดตั้งส่วนประกอบไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วเปิดไฟล์ $bat ใหม่")
  }
}

$nodeArgs = @((Join-Path $root 'tools\start-server.mjs'))
if ($InstallVoice) { $nodeArgs += '--install-voice' }
& node @nodeArgs
$code = $LASTEXITCODE
if ($code -ne 0) {
  Write-Host ''
  Write-Host '  กดปุ่มใดก็ได้เพื่อปิดหน้าต่าง'
  [void][Console]::ReadKey($true)
}
exit $code
