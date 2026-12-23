param([switch]$CheckOnly)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$node=Join-Path $root 'runtime\node.exe'
if(!(Test-Path $node)){$node='node.exe'}
$metaPath=Join-Path $root '.private\shared-app-server.json'
$old=$env:CODEX_APP_SERVER_WS_URL
try {
  $env:CODEX_APP_SERVER_WS_URL=$null
  if(!$CheckOnly -and (Get-Process ChatGPT -ErrorAction SilentlyContinue | Where-Object MainWindowHandle)){
    Write-Warning 'Exit the existing desktop first. Running tasks cannot switch servers.'
    exit 1
  }
  $ready=$false
  try {
    if(!$CheckOnly){
      $tcp=[Net.Sockets.TcpClient]::new()
      try {$tcp.Connect('127.0.0.1',6806)} catch {
        $front=Join-Path $PSScriptRoot 'pocket-front.mjs'
        Start-Process -FilePath $node -ArgumentList ('"'+$front+'"') -WorkingDirectory $root -WindowStyle Hidden
      } finally {$tcp.Dispose()}
    }
    # A listening port does not prove that the upstream RPC server is ready.
    $timer=[Diagnostics.Stopwatch]::StartNew()
    do {
      try {
        $url=(Get-Content -Raw -LiteralPath $metaPath | ConvertFrom-Json).url
        if($url -cmatch '^ws://127\.0\.0\.1:6806/[A-Za-z0-9_-]{43}$'){
          $url | & $node (Join-Path $PSScriptRoot 'check-shared.mjs')
          $ready=($LASTEXITCODE -eq 0)
        }
      } catch {$ready=$false}
      if($ready -or $CheckOnly){break}
      Start-Sleep -Milliseconds 500
    } while($timer.Elapsed.TotalSeconds -lt 25)
  } catch {$ready=$false}
  if($CheckOnly){if($ready){Write-Host 'Pocket initialize and thread/list OK';exit 0};exit 1}
  if(!$ready){
    Write-Warning 'Pocket unavailable. Opening native desktop without sharing.'
    $pkg=Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1
    Start-Process ('shell:AppsFolder\'+$pkg.PackageFamilyName+'!App')
    exit 0
  }
  $app=Join-Path (Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation 'app\ChatGPT.exe'
  $env:CODEX_APP_SERVER_WS_URL=$url
  Start-Process -FilePath $app -WorkingDirectory (Split-Path $app) -ArgumentList 'codex://threads/new'
} finally {$env:CODEX_APP_SERVER_WS_URL=$old}
