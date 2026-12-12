# เปิดระบบฝั่งเครื่องประมวลผล (เรียกจาก เปิดระบบ.bat) — เช็ก Node.js / ติดตั้งส่วนประกอบ แล้วรัน start-server.mjs
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = 'น้องบอท - เครื่องประมวลผล'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host ''
  Write-Host '  ไม่พบ Node.js ในเครื่องนี้'
  Write-Host '  ติดตั้งจาก https://nodejs.org (เลือกรุ่น LTS) แล้วเปิดไฟล์ เปิดระบบ.bat ใหม่'
  Write-Host '  กดปุ่มใดก็ได้เพื่อปิดหน้าต่าง'
  [void][Console]::ReadKey($true)
  exit 1
}

# ติดตั้งส่วนประกอบเมื่อยังไม่มี หรือมีตัวใหม่ที่เพิ่มเข้ามาหลังอัปเดตโปรเจกต์
$pkg = Get-Content (Join-Path $root 'server\package.json') -Raw | ConvertFrom-Json
$missing = @($pkg.dependencies.PSObject.Properties.Name | Where-Object { -not (Test-Path (Join-Path $root "server\node_modules\$_")) })
if ($missing.Count -gt 0) {
  Write-Host ''
  Write-Host '  ติดตั้งส่วนประกอบ รอสักครู่ (ต้องมีอินเทอร์เน็ต)...'
  Push-Location (Join-Path $root 'server')
  & npm install --omit=dev
  Pop-Location
  $still = @($pkg.dependencies.PSObject.Properties.Name | Where-Object { -not (Test-Path (Join-Path $root "server\node_modules\$_")) })
  if ($still.Count -gt 0) {
    Write-Host '  ติดตั้งไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่'
    Write-Host '  กดปุ่มใดก็ได้เพื่อปิดหน้าต่าง'
    [void][Console]::ReadKey($true)
    exit 1
  }
}

& node (Join-Path $root 'tools\start-server.mjs')
$code = $LASTEXITCODE
if ($code -ne 0) {
  Write-Host ''
  Write-Host '  กดปุ่มใดก็ได้เพื่อปิดหน้าต่าง'
  [void][Console]::ReadKey($true)
}
exit $code
