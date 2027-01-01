# Windows version of setup.sh, for hosting with Docker Desktop. Run: powershell -ExecutionPolicy Bypass -File setup.ps1
$ErrorActionPreference = 'Stop'; Set-Location $PSScriptRoot
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Write-Host 'Docker Desktop is not installed. Get it from https://www.docker.com/products/docker-desktop/'; exit 1 }
if (Test-Path .env) { Write-Host '.env already exists, so nothing was changed. Edit it by hand, or delete it to start over.'; exit 1 }
function New-Secret { $b = New-Object byte[] 32; $r = [System.Security.Cryptography.RandomNumberGenerator]::Create(); $r.GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join '' }
$name = Read-Host 'Name for your server [Voxora]'; if (-not $name) { $name = 'Voxora' }; $name = $name -replace '["$`\\]', ''
Write-Host "`nWith a domain you get HTTPS automatically. Without one, use this on a home network or private VPN only."
$domain = Read-Host 'Domain (for example chat.example.com), or leave empty'
if ($domain) { $profile1 = 'domain'; $url = "wss://$domain"; $bind = '127.0.0.1'; $ext = 'true'; $lkArgs = ''; $proxy = 1; $address = $domain }
else {
  $guess = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1).IPv4Address.IPAddress
  $ip = Read-Host "IP address your friends will connect to [$guess]"; if (-not $ip) { $ip = $guess }; if (-not $ip) { Write-Host 'An address is needed.'; exit 1 }
  $profile1 = ''; $url = "ws://${ip}:7880"; $bind = '0.0.0.0'; $ext = 'false'; $lkArgs = "--node-ip $ip"; $proxy = 0; $address = "http://${ip}:4000"
}
$code = Read-Host 'Registration code people need to sign up (leave empty to let anyone)'
$lines = @("COMPOSE_PROFILES=$profile1", "INSTANCE_NAME=`"$name`"", "DOMAIN=$domain", "SERVER_BIND=$bind", "TRUST_PROXY=$proxy", "REGISTRATION=$(if ($code) { 'code' } else { 'open' })", "REGISTRATION_CODE=$code", "LIVEKIT_PUBLIC_URL=$url", "LIVEKIT_USE_EXTERNAL_IP=$ext", "LIVEKIT_ARGS=$lkArgs", "POSTGRES_PASSWORD=$(New-Secret)", "APP_SECRET=$(New-Secret)", "LIVEKIT_API_SECRET=$(New-Secret)")
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot '.env'), ($lines -join "`n") + "`n")
Write-Host "`nDone. Start it with:  docker compose up -d --build`nThen connect Voxora to:  $address`nThe first account you create becomes the host's admin account."
