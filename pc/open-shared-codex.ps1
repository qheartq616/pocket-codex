param()
$ErrorActionPreference='Stop'
try {
  $root=Split-Path $PSScriptRoot -Parent
  $metaPath=Join-Path $root '.private\shared-app-server.json'
  function Read-Endpoint {
    if(!(Test-Path $metaPath)){return $null}
    try { $x=Get-Content -Raw -LiteralPath $metaPath | ConvertFrom-Json } catch { return $null }
    if($x.url -notmatch '^ws://127\.0\.0\.1:\d+/[A-Za-z0-9_-]{43}$'){return $null}
    try { $u=[Uri]$x.url; $tcp=[Net.Sockets.TcpClient]::new(); $tcp.Connect($u.Host,$u.Port); $tcp.Close(); return $x } catch { return $null }
  }
  $meta=Read-Endpoint
  if(!$meta){
    Write-Host 'Pocket is not running. Starting Pocket...' -ForegroundColor Yellow
    Start-Process -FilePath $env:ComSpec -ArgumentList '/d','/c',('"'+(Join-Path $root 'Start-Pocket.cmd')+'"') -WorkingDirectory $root -WindowStyle Minimized
    1..30 | ForEach-Object { if(!$meta){Start-Sleep -Milliseconds 500;$meta=Read-Endpoint} }
  }
  if(!$meta){throw 'Pocket shared service is offline. Start Pocket and try again.'}
  $env:CODEX_APP_SERVER_WS_URL=$meta.url
  $app=Join-Path (Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation 'app\ChatGPT.exe'
  if(!(Test-Path $app)){throw '没有找到官方 Codex 桌面应用'}
  Write-Host 'Shared service is ready. Starting official Codex...' -ForegroundColor Green
  Start-Process -FilePath $app -WorkingDirectory (Split-Path $app) -ArgumentList 'codex://threads/new'
} catch {
  $msg=$_.Exception.Message
  Write-Host "Startup failed: $msg" -ForegroundColor Red
  try { $msg | Set-Content (Join-Path $root '.private\open-shared-codex-error.log') -Encoding utf8 } catch {}
  exit 1
}
