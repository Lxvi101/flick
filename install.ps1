# flick installer for Windows (PowerShell 5.1+).
#
#   irm https://raw.githubusercontent.com/Lxvi101/flick/main/install.ps1 | iex
#
# Options (environment variables):
#   $env:FLICK_VERSION = "v0.1.0"      install a specific release (default: latest)
#   $env:FLICK_INSTALL_DIR = "C:\bin"  where to put flick.exe (default: %LOCALAPPDATA%\flick\bin)
#   $env:FLICK_NO_MODIFY_PATH = "1"    don't add the install dir to your user PATH
#   $env:FLICK_NO_SKILL = "1"          don't install the Claude Code skill

& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $repo = 'Lxvi101/flick'
    $version = if ($env:FLICK_VERSION) { $env:FLICK_VERSION } else { 'latest' }
    $dir = if ($env:FLICK_INSTALL_DIR) { $env:FLICK_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'flick\bin' }

    # x86_64 build; Windows on ARM runs it through emulation
    $asset = 'flick-x86_64-pc-windows-msvc.zip'
    $url = if ($version -eq 'latest') { "https://github.com/$repo/releases/latest/download/$asset" } else { "https://github.com/$repo/releases/download/$version/$asset" }

    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("flick-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    try {
        Write-Host "flick: downloading $asset ($version)"
        Invoke-WebRequest -Uri $url -OutFile (Join-Path $tmp $asset) -UseBasicParsing
        Expand-Archive -Path (Join-Path $tmp $asset) -DestinationPath $tmp -Force
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        Copy-Item -Path (Join-Path $tmp 'flick.exe') -Destination (Join-Path $dir 'flick.exe') -Force
    } finally {
        Remove-Item -Recurse -Force -Path $tmp -ErrorAction SilentlyContinue
    }
    $exe = Join-Path $dir 'flick.exe'
    Write-Host "flick: installed $exe ($(& $exe --version))"

    if (-not $env:FLICK_NO_MODIFY_PATH) {
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        $parts = @(); if ($userPath) { $parts = $userPath -split ';' | Where-Object { $_ } }
        if ($parts -notcontains $dir) {
            [Environment]::SetEnvironmentVariable('Path', (($parts + $dir) -join ';'), 'User')
            Write-Host "flick: added $dir to your user PATH (open a new terminal to use it)"
        }
        if (($env:Path -split ';') -notcontains $dir) { $env:Path = "$env:Path;$dir" }
    }

    # Agents: Claude Code picks up skills from ~/.claude/skills
    if (-not $env:FLICK_NO_SKILL -and (Test-Path (Join-Path $HOME '.claude'))) {
        & $exe skill install
    }

    Write-Host ''
    & $exe doctor
    Write-Host ''
    Write-Host 'flick: done. Try: flick new scene.js; flick scene.js'
}
