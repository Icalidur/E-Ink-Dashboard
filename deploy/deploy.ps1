<#
.SYNOPSIS
  Deploy local changes to the office e-paper display on spark.

.DESCRIPTION
  feed      Copies the changed sprintdashboard files to spark, rebuilds the
            container and shows the e-paper feeds. No firmware flash.
  firmware  For one display (-Display, see $Displays below): validates its
            YAML from esphome/ on spark, replaces the live
            config, compiles and flashes the device over the network (OTA).
            With -Check it only validates and compiles a temporary copy on
            spark: the live config and the device are not touched.

  Every run first shows a diff between this repo and what is live on spark,
  and stops if nothing changed. Nothing on spark changes until you confirm.
  Changed files are backed up on spark with a timestamp before they are
  replaced, and the rollback command is printed.

  After a successful deploy the local preview (preview/, Docker container
  epaper-preview) is stopped, unless -KeepPreview is given.

  Addresses, paths and the like come from .env in the root of the repo (see
  .env.example). In every file that is deployed, {{NAME}} becomes the value of
  NAME from .env.

  Never deployed: .env itself, sprintdashboard/data/ (pushed by the ClaudeUsageScreen
  app, or owned by spark) and esphome/secrets.yaml (spark has its own copy;
  a new !secret name must be added there first).

.EXAMPLE
  .\deploy\deploy.ps1 feed -DryRun
  .\deploy\deploy.ps1 feed
  .\deploy\deploy.ps1 firmware -Check
  .\deploy\deploy.ps1 firmware
  .\deploy\deploy.ps1 firmware -Display tycho
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory, Position = 0)]
  [ValidateSet('feed', 'firmware')]
  [string] $Target,

  # Show the diff with spark and stop.
  [switch] $DryRun,

  # Skip the confirmation prompt.
  [switch] $Yes,

  # firmware only: whose display.
  [string] $Display = 'tycho',

  # firmware only: validate and compile a temporary copy on spark, then stop.
  [switch] $Check,

  # Keep the local preview running after a successful deploy (for example to
  # check the live feeds in it before flashing the firmware).
  [switch] $KeepPreview,

  # The file with the addresses and paths.
  [string] $EnvFile = (Join-Path (Split-Path -Parent $PSScriptRoot) '.env')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Repo = Split-Path -Parent $PSScriptRoot

# NAME=value lines from .env.
function Read-EnvFile([string] $path) {
  if (-not (Test-Path $path)) { throw "$path doesn't exist. Copy .env.example to .env and fill in your own values." }
  $values = @{}
  foreach ($line in [System.IO.File]::ReadAllLines($path)) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') { $values[$Matches[1]] = $Matches[2] -replace '^(["''])(.*)\1$', '$2' }
  }
  return $values
}
$EnvValues = Read-EnvFile $EnvFile

function Get-EnvValue([string] $name) {
  if (-not $EnvValues[$name]) { throw "$name is missing in $EnvFile. See .env.example." }
  return $EnvValues[$name]
}

$SshHost = "$(Get-EnvValue 'SPARK_USER')@$(Get-EnvValue 'SPARK_ADDRESS')"
$SshKey = (Get-EnvValue 'SPARK_SSH_KEY') -replace '^~', $env:USERPROFILE
$FeedBase = "http://$(Get-EnvValue 'SPARK_LAN_ADDRESS'):3033"
$Ssh = 'C:\Windows\System32\OpenSSH\ssh.exe'
$Scp = 'C:\Windows\System32\OpenSSH\scp.exe'
$SshOpts = @('-i', $SshKey, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10')
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$SshHint = "$Ssh -i $SshKey $SshHost"

$RemoteDashboard = Get-EnvValue 'SPARK_DASHBOARD_DIR'
$RemoteEsphome = Get-EnvValue 'SPARK_ESPHOME_DIR'
$RemoteBackups = Get-EnvValue 'SPARK_BACKUP_DIR'   # the archive/ folder of esphome is root-owned

# The displays. Add a new one here: its name in the addresses, its firmware
# config in esphome/ and the feeds it reads. Its IP address is <NAME>_DISPLAY_IP
# in .env.
$Displays = [ordered]@{
  tycho = @{ Yaml = 'tycho-epaper.yaml'; Feeds = 'my-prs', 'review-requests', 'claude-usage', 'next-meeting', 'meetings' }
}
if (-not $Displays.Contains($Display)) { throw "Unknown display '$Display'. Known: $($Displays.Keys -join ', ')." }
$Yaml = $Displays[$Display].Yaml
$DeviceIp = Get-EnvValue "$($Display.ToUpperInvariant().Replace('-', '_'))_DISPLAY_IP"

# The addresses of the feeds that a display reads.
function Get-FeedPaths([string] $name) { $Displays[$name].Feeds | ForEach-Object { "/$name/epaper/$_.txt" } }

# Files of the feed that this repo owns: the code, each display's own files,
# and the container setup. data/ stays as it is on spark.
$FeedFiles = @(
  Get-ChildItem (Join-Path $Repo 'sprintdashboard') -File | Where-Object { $_.Name -like '*.js' -or $_.Name -like '*presence.sh' } | ForEach-Object Name
  'docker-compose.yml', 'Dockerfile', '.dockerignore', 'package.json', 'package-lock.json'
)

function Write-Step([string] $text) { Write-Host "`n==> $text" -ForegroundColor Cyan }

# Stops the local preview container after a successful deploy. Never fails
# the deploy: a missing Docker or a stopped preview is just reported.
function Stop-Preview {
  if ($KeepPreview) { Write-Host 'Preview left running (-KeepPreview).'; return }
  $compose = Join-Path $Repo 'preview\docker-compose.yml'
  $running = $null
  try { $running = docker ps -q --filter 'name=^epaper-preview$' 2>$null } catch { $running = $null }
  if ($LASTEXITCODE -ne 0 -or -not $running) { Write-Host 'Preview not running; nothing to stop.'; return }
  Write-Step 'Stopping the local preview (deploy done; -KeepPreview keeps it)'
  docker compose -f $compose down 2>&1 | Select-Object -Last 2 | Out-Host
  if ($LASTEXITCODE -ne 0) { Write-Host 'Could not stop the preview; stop it with: docker compose down (in preview\)' -ForegroundColor Yellow }
}

# Runs a command on spark, shows its output, and returns its exit code.
function Invoke-Remote([string] $command, [switch] $AllowFail) {
  & $Ssh @SshOpts $SshHost $command | Out-Host
  if ($LASTEXITCODE -ne 0 -and -not $AllowFail) { throw "Command on spark failed (exit $LASTEXITCODE): $command" }
  return $LASTEXITCODE
}

# Wraps a remote command so only the last lines of its output are shown but
# its own exit code is kept.
# -OnlyOnError hides the output unless the command fails (esphome config
# prints the whole config, inline passwords included).
function Get-TailedCommand([string] $command, [int] $lines = 15, [switch] $OnlyOnError) {
  $log = "/tmp/epaper-deploy-$Stamp.log"
  $show = if ($OnlyOnError) { "if [ `$rc -ne 0 ]; then tail -$lines $log; fi" } else { "tail -$lines $log" }
  return "$command > $log 2>&1; rc=`$?; $show; rm -f $log; exit `$rc"
}

# Validates (and with -Compile also compiles) the local YAML as a temporary
# copy inside the esphome container. The esphome folder on spark is owned by
# root, so we can't create files there; only the displays' YAML files are
# writable. The copy sits next to a copy of secrets.yaml in /tmp of the
# container and is removed afterwards. The live config and build are untouched.
function Test-EsphomeConfig([string] $localYaml, [switch] $Compile) {
  $dir = "/tmp/epaper-check-$Stamp"
  $staged = "$RemoteDashboard/epaper-check-$Stamp.yaml"
  try {
    Copy-ToRemote $localYaml $staged
    Invoke-Remote "docker exec esphome sh -c 'mkdir -p $dir && cp /config/secrets.yaml $dir/' && docker cp $staged esphome:$dir/display.yaml && rm -f $staged" | Out-Null
    if ((Invoke-Remote (Get-TailedCommand "docker exec esphome esphome config $dir/display.yaml" 30 -OnlyOnError) -AllowFail) -ne 0) {
      throw 'ESPHome rejected the config (see above).'
    }
    Write-Host '  config is valid'
    if ($Compile) {
      Write-Step 'Compiling the copy (a fresh build, can take several minutes)'
      if ((Invoke-Remote (Get-TailedCommand "docker exec esphome esphome compile $dir/display.yaml" 25) -AllowFail) -ne 0) {
        throw 'Compile failed (see above).'
      }
      Write-Host '  compiles'
    }
  }
  finally {
    Invoke-Remote "rm -f $staged; docker exec esphome rm -rf $dir" -AllowFail | Out-Null
  }
}

# Makes copies of the files with every {{NAME}} filled in from .env, and returns
# the folder they are in. Only those copies go to spark.
function New-FilledCopies([string] $root, [string[]] $files) {
  $out = Join-Path $Scratch "filled/$(Split-Path -Leaf $root)"
  foreach ($f in $files) {
    $source = Join-Path $root $f
    if (-not (Test-Path $source)) { throw "Missing in the repo: $source" }
    $text = [System.IO.File]::ReadAllText($source)
    $names = [regex]::Matches($text, '\{\{([A-Z][A-Z0-9_]*)\}\}') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
    foreach ($name in $names) { $text = $text.Replace("{{$name}}", (Get-EnvValue $name)) }
    $target = Join-Path $out $f
    New-Item -ItemType Directory -Force (Split-Path -Parent $target) | Out-Null
    [System.IO.File]::WriteAllText($target, $text)
  }
  return $out
}

function Copy-FromRemote([string] $remote, [string] $local) {
  New-Item -ItemType Directory -Force (Split-Path -Parent $local) | Out-Null
  & $Scp @SshOpts -q "${SshHost}:$remote" $local 2>$null
  return $LASTEXITCODE -eq 0
}

function Copy-ToRemote([string] $local, [string] $remote) {
  & $Scp @SshOpts -q $local "${SshHost}:$remote"
  if ($LASTEXITCODE -ne 0) { throw "Copying $local to spark failed" }
}

# Shows a diff. Passwords and keys written out in a YAML file are masked: the
# diff ends up in terminals and chat logs. !secret names stay readable.
function Show-Diff([string] $live, [string] $local) {
  if ($local -like '*.yaml') {
    $masked = foreach ($side in @{ dir = 'live'; file = $live }, @{ dir = 'repo'; file = $local }) {
      $copy = Join-Path $Scratch "masked/$($side.dir)/$(Split-Path -Leaf $side.file)"
      New-Item -ItemType Directory -Force (Split-Path -Parent $copy) | Out-Null
      $text = [System.IO.File]::ReadAllText($side.file)
      $text = [regex]::Replace($text, '(?m)^(\s*-?\s*[\w-]*(?:key|password|token|secret)\s*:[ \t]*)(?!!secret\b)(?=\S)[^\r\n]+', '$1***')
      [System.IO.File]::WriteAllText($copy, $text)
      $copy
    }
    $live, $local = $masked
  }
  git -c core.autocrlf=false diff --no-index --color -- $live $local | Out-Host
}

# Downloads the live versions and returns the relative paths that differ.
function Get-ChangedFiles([string] $localRoot, [string] $remoteRoot, [string[]] $files, [string] $scratch) {
  $changed = @()
  foreach ($f in $files) {
    $local = Join-Path $localRoot $f
    $live = Join-Path $scratch $f
    if (-not (Test-Path $local)) { throw "Missing in the repo: $local" }
    $exists = Copy-FromRemote "$remoteRoot/$f" $live
    if (-not $exists) {
      Write-Host "  new on spark: $f" -ForegroundColor Yellow
      $changed += $f
      continue
    }
    git -c core.autocrlf=false diff --no-index --quiet -- $live $local
    if ($LASTEXITCODE -ne 0) {
      Show-Diff $live $local
      $changed += $f
    }
  }
  return , $changed
}

function Confirm-Deploy([string] $question) {
  if ($Yes) { return $true }
  $answer = Read-Host "$question [y/N]"
  return $answer -match '^(y|yes|j|ja)$'
}

function Assert-Committed([string] $path) {
  $dirty = git -C $Repo status --porcelain -- $path
  if ($dirty) {
    Write-Host "Uncommitted changes in ${path}:" -ForegroundColor Yellow
    $dirty | ForEach-Object { Write-Host "  $_" }
    Write-Host 'These will be deployed as they are on disk. Commit first so git matches what is live.' -ForegroundColor Yellow
  }
}

$Scratch = Join-Path ([System.IO.Path]::GetTempPath()) "epaper-deploy-$Stamp"
New-Item -ItemType Directory -Force $Scratch | Out-Null

try {
  Write-Step "Checking the connection to spark ($SshHost)"
  Invoke-Remote 'true' | Out-Null

  if ($Check -and $Target -ne 'firmware') { throw '-Check only applies to firmware.' }

  if ($Target -eq 'feed') {
    $localRoot = Join-Path $Repo 'sprintdashboard'
    Assert-Committed 'sprintdashboard'

    Write-Step 'Checking the syntax locally'
    foreach ($f in $FeedFiles | Where-Object { $_ -like '*.js' }) {
      node --check (Join-Path $localRoot $f)
      if ($LASTEXITCODE -ne 0) { throw "$f has a syntax error; nothing was deployed." }
    }

    $localRoot = New-FilledCopies $localRoot $FeedFiles

    Write-Step 'Comparing with what is live on spark'
    $changed = Get-ChangedFiles $localRoot $RemoteDashboard $FeedFiles $Scratch
    if ($changed.Count -eq 0) { Write-Host 'No differences with spark. Nothing to deploy.'; exit 0 }
    Write-Host "`nChanged: $($changed -join ', ')"
    if ($DryRun) { Write-Host 'Dry run: nothing on spark was changed.'; exit 0 }

    if (-not (Confirm-Deploy 'Deploy these files to spark and rebuild the sprintdashboard container?')) {
      Write-Host 'Stopped. Nothing on spark was changed.'; exit 1
    }

    Write-Step "Backing up the live files on spark (suffix .bak-$Stamp)"
    $backup = ($changed | ForEach-Object { "if [ -f '$_' ]; then cp -p '$_' '$_.bak-$Stamp'; fi" }) -join '; '
    Invoke-Remote "cd $RemoteDashboard && $backup" | Out-Null

    Write-Step 'Copying files'
    foreach ($f in $changed) {
      if ($f.Contains('/')) { Invoke-Remote "mkdir -p '$RemoteDashboard/$($f.Substring(0, $f.LastIndexOf('/')))'" | Out-Null }
      Copy-ToRemote (Join-Path $localRoot $f) "$RemoteDashboard/$f"
      Write-Host "  $f"
    }

    Write-Step 'Rebuilding the container'
    Invoke-Remote (Get-TailedCommand "cd $RemoteDashboard && docker compose up -d --build" 8) | Out-Null
    Start-Sleep -Seconds 3
    Invoke-Remote 'docker logs --tail 5 sprintdashboard' -AllowFail | Out-Null

    $code = 0
    foreach ($path in $Displays.Keys | ForEach-Object { Get-FeedPaths $_ }) {
      Write-Step "Feed $FeedBase$path"
      $out = "/tmp/epaper-feed-$Stamp.txt"
      $code += Invoke-Remote "c=`$(curl -sS -o $out -w '%{http_code}' $FeedBase$path); cat $out; echo; echo `"[HTTP `$c]`"; rm -f $out; [ `"`$c`" = 200 ]" -AllowFail
    }
    $restore = ($changed | ForEach-Object { "if [ -f '$_.bak-$Stamp' ]; then cp -p '$_.bak-$Stamp' '$_'; else rm -f '$_'; fi" }) -join '; '
    Write-Host "`nDone. The display picks it up within a minute (or press its button)." -ForegroundColor Green
    Write-Host 'If the feed above looks wrong, roll back with:'
    Write-Host "  $SshHint `"cd $RemoteDashboard && $restore && docker compose up -d --build`""
    if ($code -ne 0) { Write-Host 'Warning: fetching a feed failed. Check the output above. The preview stays running.' -ForegroundColor Yellow }
    else { Stop-Preview }
  }
  else {
    $localRoot = New-FilledCopies (Join-Path $Repo 'esphome') @($Yaml)
    $localYaml = Join-Path $localRoot $Yaml
    Assert-Committed "esphome/$Yaml"
    Write-Step "Display: $Display ($Yaml, $DeviceIp)"

    Write-Step 'Comparing with what is live on spark'
    $changed = Get-ChangedFiles $localRoot $RemoteEsphome @($Yaml) $Scratch
    if ($Check) {
      Write-Step 'Validating a temporary copy on spark (the live config and the device are not touched)'
      Test-EsphomeConfig $localYaml -Compile
      Write-Host "`nCheck passed: the config compiles. Nothing was deployed." -ForegroundColor Green
      exit 0
    }
    if ($changed.Count -eq 0) { Write-Host 'No differences with spark. Nothing to deploy.'; exit 0 }
    if ($DryRun) { Write-Host 'Dry run: nothing on spark was changed.'; exit 0 }

    Write-Step "Checking that the device ($DeviceIp) is reachable from spark"
    if ((Invoke-Remote "ping -c 1 -W 3 $DeviceIp > /dev/null" -AllowFail) -ne 0) {
      throw "The device at $DeviceIp doesn't answer. Nothing was changed. See the troubleshooting table in the epaper-display-update skill."
    }

    Write-Step 'Validating the new config on spark (esphome config, on a temporary copy)'
    Test-EsphomeConfig $localYaml

    Write-Step 'Checking that the feeds this firmware reads are live on spark'
    foreach ($path in Get-FeedPaths $Display) {
      if ((Invoke-Remote "curl -sf -o /dev/null $FeedBase$path" -AllowFail) -ne 0) {
        throw "$FeedBase$path doesn't answer 200. Deploy the feed first (.\deploy\deploy.ps1 feed), or the screen would show HTTP errors. Nothing was changed."
      }
    }
    Write-Host '  all feeds answer'

    if (-not (Confirm-Deploy "Replace the live config, compile and flash the display at $($DeviceIp)? It reboots and redraws within about 30 s.")) {
      Write-Host 'Stopped. Nothing on spark was changed.'; exit 1
    }

    $restoreCmd = "cp $RemoteBackups/$Yaml.bak-$Stamp $RemoteEsphome/$Yaml"
    if ((Invoke-Remote "test -f $RemoteEsphome/$Yaml" -AllowFail) -eq 0) {
      Write-Step "Backing up the live config to $RemoteBackups/$Yaml.bak-$Stamp"
      Invoke-Remote "mkdir -p $RemoteBackups && cp -p $RemoteEsphome/$Yaml $RemoteBackups/$Yaml.bak-$Stamp" | Out-Null
    }
    else {
      # Only root can create files in this folder, and the container runs as root.
      Write-Step "Creating $Yaml on spark (new display)"
      Invoke-Remote "docker exec esphome sh -c 'touch /config/$Yaml && chown 1000:1000 /config/$Yaml'" | Out-Null
      $restoreCmd = "docker exec esphome rm -f /config/$Yaml"
    }

    # The folder is root-owned, so the live file is overwritten in place. Upload
    # to a staging file first: a dropped connection then can't leave a
    # half-written live config. If the local write fails, restore the backup.
    Write-Step 'Replacing the live config'
    $stagedNew = "$RemoteDashboard/epaper-new-$Stamp.yaml"
    Copy-ToRemote $localYaml $stagedNew
    if ((Invoke-Remote "cat $stagedNew > $RemoteEsphome/$Yaml && rm -f $stagedNew" -AllowFail) -ne 0) {
      Invoke-Remote "$restoreCmd; rm -f $stagedNew" -AllowFail | Out-Null
      throw 'Writing the live config failed; the previous config is restored. The device was not touched.'
    }
    Write-Step 'Compiling (can take a few minutes)'
    if ((Invoke-Remote (Get-TailedCommand "docker exec esphome esphome compile /config/$Yaml") -AllowFail) -ne 0) {
      Invoke-Remote $restoreCmd -AllowFail | Out-Null
      throw 'Compile failed (see above). The previous config is restored on spark; the device was not touched.'
    }

    Write-Step "Flashing the device at $DeviceIp (OTA)"
    if ((Invoke-Remote (Get-TailedCommand "docker exec esphome esphome upload /config/$Yaml --device $DeviceIp") -AllowFail) -ne 0) {
      Write-Host 'The upload failed. The device keeps running its old firmware, but spark now has the new config.' -ForegroundColor Yellow
      Write-Host "Retry with: .\deploy\deploy.ps1 firmware -Display $Display   or restore the old config with:  $SshHint `"$restoreCmd`""
      exit 1
    }

    Write-Host "`nDone. The display reboots and redraws within about 30 s." -ForegroundColor Green
    Write-Host 'Watch it with:'
    Write-Host "  $SshHint -t `"docker exec -it esphome esphome logs /config/$Yaml --device $DeviceIp`"   (Ctrl+C stops it)"
    Write-Host '  Without -t/-it the log process keeps running in the container and holds one of the display''s 10 sockets.'
    Write-Host 'Roll back with:'
    Write-Host "  $SshHint `"$restoreCmd`"   then run the upload again"
    Stop-Preview
  }
}
finally {
  Remove-Item -Recurse -Force $Scratch -ErrorAction SilentlyContinue
}
