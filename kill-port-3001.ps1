#!/usr/bin/env pwsh
# Kill process using port 3001

$proc_id = (Get-NetTCPConnection -LocalPort 3001 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess)

if ($proc_id) {
    Stop-Process -Id $proc_id -Force
    Write-Host "✓ Killed PID $proc_id on port 3001" -ForegroundColor Green
} else {
    Write-Host "✓ Port 3001 is already free" -ForegroundColor Green
}
