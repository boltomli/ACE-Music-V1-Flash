# Install ACE Music V1 Flash on Windows from a terminal.
#
#   irm https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/latest/download/install.ps1 | iex
#
# On a first install from a release the script downloads
# acemusic.exe from the latest release, checks it against the published checksum, prepares
# the Python environment (acemusic setup) and downloads the model files this computer's
# GPU needs (acemusic download). Later installs only replace the CLI.
#
#   powershell -ExecutionPolicy Bypass -File install.ps1                 (in a source checkout: build it)
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Archive acemusic-windows-amd64.zip
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Rollback
#
# From a source checkout without -Archive the program is built from that checkout, which
# needs Rust (https://rustup.rs) and the MSVC build tools; -Archive installs the program
# from a local archive. Neither prepares the environment or downloads models.
# PATH and PowerShell profiles are left alone.
# The Windows counterpart of install.sh. Runs in Windows PowerShell 5.1 and PowerShell 7.
[CmdletBinding()]
param(
    [string]$Archive,
    [string]$Prefix = $(if ($env:ACEMUSIC_INSTALL_DIR) { $env:ACEMUSIC_INSTALL_DIR } else { Join-Path $HOME ".local\bin" }),
    [switch]$Rollback,
    [Alias("h")][switch]$Help
)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$Repository = "ACE-Music/ACE-Music-V1-Flash"

if ($Help) {
    "Usage: install.ps1 [-Prefix DIR]                      program, environment and models"
    "       install.ps1 -Archive acemusic-PLATFORM.zip [-Prefix DIR]   program only"
    "       install.ps1 -Rollback [-Prefix DIR]            restore the previous program"
    "In a source checkout, install.ps1 without -Archive builds that checkout instead."
    "A local archive needs its .sha256 file beside it."
    "ACEMUSIC_RELEASE_BASE_URL sets where the release files are downloaded from."
    exit 0
}

# Failures are thrown and reported once at the bottom of the script: piped into iex there
# is no script file, and `exit` here would close the terminal the user typed into.
function Stop-Install([string]$Message, [int]$Code = 1) {
    $failure = [Exception]::new($Message)
    $failure.Data["code"] = $Code
    throw $failure
}

# Download the program for this computer from the latest release into a new folder.
function Get-ReleaseArchive([string]$Staging) {
    if ($env:PROCESSOR_ARCHITECTURE -ne "AMD64") {
        Stop-Install "There is no prebuilt program for Windows $($env:PROCESSOR_ARCHITECTURE). Build it from source: https://github.com/$Repository#install"
    }
    $asset = "acemusic-windows-amd64.zip"
    $base = if ($env:ACEMUSIC_RELEASE_BASE_URL) { $env:ACEMUSIC_RELEASE_BASE_URL } else { "https://github.com/$Repository/releases/latest/download" }
    New-Item -ItemType Directory -Force -Path $Staging | Out-Null
    # Windows PowerShell 5.1 does not offer TLS 1.2 by default, and its progress bar makes
    # a download several times slower.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = "SilentlyContinue"
    Write-Host "Downloading $asset"
    foreach ($file in $asset, "$asset.sha256") {
        Invoke-WebRequest -UseBasicParsing -Uri "$($base.TrimEnd('/'))/$file" -OutFile (Join-Path $Staging $file)
    }
    Join-Path $Staging $asset
}

function Install-AceMusic {
    New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
    $Prefix = (Resolve-Path -LiteralPath $Prefix).ProviderPath
    $destination = Join-Path $Prefix "acemusic.exe"
    $previous = Join-Path $Prefix "acemusic.previous.exe"
    # Windows only runs a file with an executable extension, so the candidate keeps .exe.
    $temporary = Join-Path $Prefix (".acemusic." + [IO.Path]::GetRandomFileName() + ".exe")
    $staging = Join-Path ([IO.Path]::GetTempPath()) ("acemusic-" + [IO.Path]::GetRandomFileName())
    # The script's own folder; empty when the script was piped into iex.
    $manifest = if ($PSScriptRoot) { Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "src\crates\acemusic\Cargo.toml" } else { "" }
    # Only a first install from a release prepares an environment and fetches models.
    $complete = $false
    $replaced = $false

    try {
        if ($Rollback) {
            if (-not (Test-Path -LiteralPath $previous -PathType Leaf)) { Stop-Install "No previous installation to restore." }
            Copy-Item -LiteralPath $previous -Destination $temporary
        } elseif (-not $Archive -and $manifest -and (Test-Path -LiteralPath $manifest -PathType Leaf)) {
            $cargo = Get-Command cargo -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
            if (-not $cargo) {
                # rustup installs here; a terminal opened before that does not have it on PATH yet.
                $cargo = Join-Path $HOME ".cargo\bin\cargo.exe"
                if (-not (Test-Path -LiteralPath $cargo -PathType Leaf)) {
                    Stop-Install "Building needs Rust 1.89 or later: install it from https://rustup.rs (with the MSVC build tools), or pass -Archive with a prebuilt program."
                }
            }
            Write-Host "Building acemusic from $(Split-Path -Parent (Split-Path -Parent $PSScriptRoot))"
            & $cargo build --release --locked --manifest-path $manifest | Out-Host
            if ($LASTEXITCODE -ne 0) { Stop-Install "cargo build failed with exit code $LASTEXITCODE." }
            $metadata = & $cargo metadata --format-version 1 --no-deps --manifest-path $manifest | ConvertFrom-Json
            $built = Join-Path $metadata.target_directory "release\acemusic.exe"
            if (-not (Test-Path -LiteralPath $built -PathType Leaf)) { Stop-Install "The build did not produce $built." }
            Copy-Item -LiteralPath $built -Destination $temporary
        } else {
            if (-not $Archive) {
                $Archive = Get-ReleaseArchive $staging
                $complete = $true
            }
            if (-not (Test-Path -LiteralPath $Archive -PathType Leaf)) { Stop-Install "Missing archive: $Archive" }
            $checksum = "$Archive.sha256"
            if (-not (Test-Path -LiteralPath $checksum -PathType Leaf)) { Stop-Install "Missing checksum: $checksum" }
            $expected = (@(Get-Content -LiteralPath $checksum -TotalCount 1)[0] -split "\s+")[0]
            $actual = (Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash
            if ($expected -ne $actual) { Stop-Install "Archive checksum mismatch." }   # -ne ignores case

            # Read only the named executable; archive paths never become filesystem destinations.
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $bundle = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Archive).ProviderPath)
            try {
                $entry = $bundle.Entries | Where-Object { $_.FullName -ceq "acemusic.exe" } | Select-Object -First 1
                if (-not $entry) { Stop-Install "The archive has no acemusic.exe." }
                $source = $entry.Open()
                try {
                    $target = [IO.File]::Create($temporary)
                    try { $source.CopyTo($target) } finally { $target.Dispose() }
                } finally { $source.Dispose() }
            } finally { $bundle.Dispose() }
        }

        & $temporary --version | Out-Host
        if ($LASTEXITCODE -ne 0) { Stop-Install "The program did not run: $temporary --version exited with $LASTEXITCODE." }

        # A running program (the service) cannot be overwritten on Windows, but it can be
        # renamed. The installed program therefore becomes the previous one by a rename, and a
        # service that is still running keeps its own file until it is restarted.
        if (Test-Path -LiteralPath $destination -PathType Leaf) {
            $replaced = $true
            $complete = $false
            if (Test-Path -LiteralPath $previous -PathType Leaf) {
                try {
                    Remove-Item -LiteralPath $previous -Force
                } catch {
                    # Still running from before an earlier rollback: move it out of the way.
                    Move-Item -LiteralPath $previous -Destination (Join-Path $Prefix (".acemusic.stale." + [IO.Path]::GetRandomFileName() + ".exe"))
                }
            }
            Move-Item -LiteralPath $destination -Destination $previous
        }
        Move-Item -LiteralPath $temporary -Destination $destination
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force -ErrorAction SilentlyContinue }
        if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
        # Leftovers of earlier runs whose program has exited since.
        Get-ChildItem -LiteralPath $Prefix -Filter ".acemusic.stale.*.exe" -Force -ErrorAction SilentlyContinue |
            Remove-Item -Force -ErrorAction SilentlyContinue
    }

    Write-Host "Installed $destination"
    if ($complete) {
        Write-Host "Preparing the Python environment"
        & $destination setup | Out-Host
        if ($LASTEXITCODE -ne 0) { Stop-Install "acemusic setup failed with exit code $LASTEXITCODE." }
        Write-Host "Downloading the models for this computer"
        & $destination download | Out-Host
        if ($LASTEXITCODE -ne 0) { Stop-Install "acemusic download failed with exit code $LASTEXITCODE. Run it again to continue: $destination download" }
    }

    $program = "acemusic"
    $onPath = $env:Path -split ";" | Where-Object { $_ -and ($_.TrimEnd("\", "/") -ieq $Prefix.TrimEnd("\", "/")) }
    if (-not $onPath) {
        $program = "& `"$destination`""
        Write-Host "To run it as acemusic, add this directory to PATH: $Prefix"
    }
    if ($complete) {
        Write-Host "Ready. Make a song:"
        Write-Host "  $program run `"Warm jazz piano`" -o piano.flac"
    } else {
        if ($replaced) {
            Write-Host "Existing settings and models were left unchanged."
            Write-Host "If a service is running, let any songs finish before restarting it."
        } elseif (-not $Rollback) {
            Write-Host "Next: acemusic setup (Python environment), then acemusic download (models)."
            Write-Host "For a developer-managed environment, set ACEMUSIC_PYTHON to its interpreter."
        }
    }
}

try {
    Install-AceMusic
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    # A script file reports the failure through its exit code; see Stop-Install for iex.
    if ($PSCommandPath) {
        $code = $_.Exception.Data["code"]
        exit $(if ($code) { $code } else { 1 })
    }
}
