# YOUS-PRO Studio 6.0.1 - Windows x64 release build.
#
# Run from PowerShell on Windows (the project root may be anywhere):
#   powershell -ExecutionPolicy Bypass -File scripts/build-windows.ps1
#
# Requirements: Node.js >= 20, npm, Python 3, Git, CMake, and Visual
# Studio 2022 with the Desktop development with C++ workload (x64).
# Network access is required for npm ci, whisper.cpp, and the pinned
# FFmpeg archive unless those inputs are already present and the matching
# -Skip* switch is used. Skipping a rebuild does not skip the release
# requirement: dist:win still fails if a required binary is missing.
#
# Signing is optional and environment-driven. Set CSC_LINK and
# CSC_KEY_PASSWORD before running to build a signed package; without them
# the artifact keeps the explicit -unsigned suffix.
[CmdletBinding()]
param(
    [switch]$SkipInstall,
    [switch]$SkipTests,
    [switch]$SkipWhisper,
    [switch]$SkipFFmpeg
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$OldRequireFfmpeg = $env:YOUS_REQUIRE_FFMPEG
$OldRequireNative = $env:YOUS_REQUIRE_NATIVE
$OldRequireWhisper = $env:YOUS_REQUIRE_WHISPER

function Require-Command {
    param([Parameter(Mandatory = $true)][string]$Name)
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Required command not found on PATH: $Name"
    }
}

function Invoke-Step {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][scriptblock]$Command
    )
    Write-Host ""
    Write-Host "==> $Name"
    $global:LASTEXITCODE = 0
    & $Command
    if ($LASTEXITCODE -ne 0) {
        throw "$Name failed with exit code $LASTEXITCODE"
    }
}

function Assert-NonEmptyFile {
    param([Parameter(Mandatory = $true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Expected file was not produced: $Path"
    }
    $Item = Get-Item -LiteralPath $Path
    if ($Item.Length -le 0) {
        throw "Expected file is empty: $Path"
    }
    Write-Host ("    {0} ({1} bytes)" -f $Item.FullName, $Item.Length)
}

try {
    if ($env:OS -ne 'Windows_NT') {
        throw 'This script must run on Windows. Use the GitHub Actions Windows workflow on other systems.'
    }

    Push-Location $Root
    try {
        Require-Command 'node'
        Require-Command 'npm'
        Require-Command 'cmake'
        Require-Command 'git'

        $NodeVersion = (& node --version).Trim()
        $NodeMajor = [int]($NodeVersion.TrimStart('v').Split('.')[0])
        if ($NodeMajor -lt 20) {
            throw "Node.js >= 20 is required; found $NodeVersion"
        }
        Write-Host "Node $NodeVersion"
        Write-Host "npm $(& npm --version)"
        Write-Host "CMake $((& cmake --version | Select-Object -First 1))"

        $PythonCommand = $null
        $PythonPrefix = @()
        if (Get-Command 'py' -ErrorAction SilentlyContinue) {
            $PythonCommand = 'py'
            $PythonPrefix = @('-3')
        } elseif (Get-Command 'python' -ErrorAction SilentlyContinue) {
            $PythonCommand = 'python'
        } else {
            throw 'Python 3 was not found on PATH (py or python).'
        }
        Write-Host "Python $(& $PythonCommand @PythonPrefix --version)"

        if (-not $SkipInstall) {
            Invoke-Step 'Install locked npm dependencies' {
                npm ci --no-audit --no-fund
            }
            Write-Host ""
            Write-Host '==> npm audit (visible report; not a packaging gate)'
            $global:LASTEXITCODE = 0
            npm audit
            if ($LASTEXITCODE -ne 0) {
                Write-Warning 'npm audit reported findings or could not complete. Review the output above before publishing.'
            }
        }

        Invoke-Step 'TypeScript typecheck' {
            npm run typecheck
        }

        if (-not $SkipTests) {
            Invoke-Step 'Unit and integration tests' {
                npm test
            }
        }

        Invoke-Step 'Build native engine (Release)' {
            npm run build:native
        }
        Invoke-Step 'Native CTest suite (Release)' {
            npm run test:native
        }

        $BuiltEngine = Join-Path $Root 'native/build/Release/yous-engine.exe'
        Assert-NonEmptyFile $BuiltEngine
        Invoke-Step 'Native protocol test including denoise' {
            & $PythonCommand @PythonPrefix 'native/tests/test_protocol.py' $BuiltEngine
        }

        $NativeDestDir = Join-Path $Root 'native/bin/win32-x64'
        New-Item -ItemType Directory -Force -Path $NativeDestDir | Out-Null
        Copy-Item -LiteralPath $BuiltEngine -Destination (Join-Path $NativeDestDir 'yous-engine.exe') -Force
        Assert-NonEmptyFile (Join-Path $NativeDestDir 'yous-engine.exe')

        if (-not $SkipWhisper) {
            Invoke-Step 'Build whisper-cli for Windows x64' {
                node scripts/build-whisper.mjs
            }
        }
        Assert-NonEmptyFile (Join-Path $Root 'vendor/whisper/win32-x64/whisper-cli.exe')

        if (-not $SkipFFmpeg) {
            Invoke-Step 'Fetch pinned FFmpeg for Windows x64' {
                node scripts/fetch-ffmpeg.mjs --platform windows-x64
            }
        }
        Assert-NonEmptyFile (Join-Path $Root 'vendor/ffmpeg/windows-x64/ffmpeg.exe')
        Assert-NonEmptyFile (Join-Path $Root 'vendor/ffmpeg/windows-x64/ffprobe.exe')

        $env:YOUS_REQUIRE_FFMPEG = '1'
        $env:YOUS_REQUIRE_NATIVE = '1'
        $env:YOUS_REQUIRE_WHISPER = '1'

        Invoke-Step 'Build Windows NSIS package' {
            npm run dist:win
        }
        Invoke-Step 'Verify Windows package contents and bundled binaries' {
            node scripts/verify-windows-package.mjs
        }

        Write-Host ""
        Write-Host 'Windows package artifacts:'
        Get-ChildItem -LiteralPath (Join-Path $Root 'release') -Filter '*.exe' |
            Sort-Object LastWriteTime -Descending |
            ForEach-Object {
                $Hash = Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256
                Write-Host ("  {0}" -f $_.FullName)
                Write-Host ("  SHA256 {0}" -f $Hash.Hash.ToLowerInvariant())
            }

        Write-Host ""
        Write-Host 'Manual acceptance still required on Windows:'
        Write-Host '  1. Install the NSIS package and launch the app.'
        Write-Host '  2. Open or create a project, import media, save, close, and reopen.'
        Write-Host '  3. Export once with denoise and once with sharpen.'
        Write-Host '  4. Run local transcription with a downloaded Whisper model.'
        Write-Host '  5. Confirm the .youspro file association opens the project.'
    } finally {
        Pop-Location
    }
} finally {
    $env:YOUS_REQUIRE_FFMPEG = $OldRequireFfmpeg
    $env:YOUS_REQUIRE_NATIVE = $OldRequireNative
    $env:YOUS_REQUIRE_WHISPER = $OldRequireWhisper
}
