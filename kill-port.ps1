#!/usr/bin/env pwsh
# Kill process using a specific port
# Usage: .\kill-port.ps1 -Port 3001

param(
    [Parameter(Mandatory=$true)]
    [int]$Port
)

$proc_id = (Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess)

if ($proc_id) {
    Stop-Process -Id $proc_id -Force
    Write-Host "✓ Killed PID $proc_id on port $Port" -ForegroundColor Green
} else {
    Write-Host "✓ Port $Port is already free" -ForegroundColor Green
}
