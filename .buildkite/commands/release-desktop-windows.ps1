#Requires -Version 5.1
<#
.SYNOPSIS
    Builds, signs and verifies the Cortext Windows installer.
#>

$ErrorActionPreference = 'Stop'

# PowerShell does not abort on a failed native command, only on failed cmdlets.
function Invoke-Native {
    param(
        [Parameter(Mandatory)] [string] $Description,
        [Parameter(Mandatory)] [scriptblock] $Command
    )
    & $Command
    if ($LASTEXITCODE -ne 0) {
        Write-Output '^^^ +++'
        throw "$Description failed with exit code ${LASTEXITCODE}."
    }
}

# The certificate's common name. electron-builder writes it into the app's
# update config, and the checks below require every signed file to match it.
$publisherName = 'Automattic Inc.'
$repo = 'Automattic/cortext'
$desktop = Join-Path $PWD 'apps\desktop'
$dist = Join-Path $desktop 'dist'

# Release tag builds publish to the GitHub Release.
if ("$env:BUILDKITE_TAG" -match '^\d+\.\d+\.\d+$') {
    $version = $env:BUILDKITE_TAG
    $publish = $true
} else {
    $baseVersion = (Get-Content (Join-Path $desktop 'package.json') -Raw | ConvertFrom-Json).version
    $version = "$baseVersion-$($env:BUILDKITE_COMMIT.Substring(0, 7))"
    $publish = $false
}

# A tag build compiles PHP and signs the app before it uploads anything, so
# check up front that the upload can work.
if ($publish) {
    Write-Output '--- :closed_lock_with_key: Checking GitHub Release access'
    if ([string]::IsNullOrEmpty("$env:GH_TOKEN$env:GITHUB_TOKEN")) {
        Write-Output '^^^ +++'
        throw 'No GitHub token on this agent (GH_TOKEN or GITHUB_TOKEN). See docs/release.md.'
    }
    # "Prepare release" creates the draft before it pushes the tag.
    gh release view $version --repo $repo *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Output '^^^ +++'
        throw "No GitHub Release for $version. Run `"Prepare release`" first."
    }
}

# setup_azure_trusted_signing.ps1 checks these too, but exits on the first one
# missing, a build per gap. Report them all at once.
$requiredInputs = @(
    'AZURE_TENANT_ID'
    'AZURE_CLIENT_ID'
    'AZURE_CLIENT_SECRET'
    'AZURE_ENDPOINT'
    'AZURE_CODE_SIGNING_ACCOUNT'
    'AZURE_CERTIFICATE_PROFILE'
)

Write-Output '--- :key: Checking Azure Artifact Signing credentials'
$missing = $requiredInputs | Where-Object {
    [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($_))
}
if ($missing) {
    Write-Output '^^^ +++'
    throw "Not set on this agent: $($missing -join ', ')."
}

# The setup signs a probe file, so bad credentials fail here rather than after
# the PHP build. It also exports SIGNTOOL_PATH for the checks below.
Write-Output '--- :lock: Setting up Azure Artifact Signing'
# Comes from the a8c-ci-toolkit plugin, which puts its `bin` on PATH.
$setupScript = (Get-Command setup_azure_trusted_signing.ps1 -ErrorAction Stop).Source
Invoke-Native 'setup_azure_trusted_signing.ps1' { & $setupScript }

Write-Output '--- :package: Installing JS dependencies'
$pnpmVersion = ((Get-Content package.json -Raw | ConvertFrom-Json).packageManager -split '@')[1]
Invoke-Native 'corepack enable' { corepack enable }
Invoke-Native 'corepack prepare' { corepack prepare "pnpm@$pnpmVersion" --activate }
Invoke-Native 'pnpm install' { pnpm install --frozen-lockfile }
Invoke-Native 'npm ci' { npm --prefix apps/desktop ci }
# Electron 42 skips the binary download during `npm ci`; fetch it so
# electron-builder packages a complete app.
Push-Location $desktop
try {
    Invoke-Native 'install-electron' { npx install-electron }
} finally {
    Pop-Location
}

Write-Output '--- :php: Building bundled x64 PHP runtime'
# A cold static-php-cli build takes about 20 minutes. The binary depends only
# on the installer, which pins both versions and lists the extensions, so its
# hash is a safe key. install-runtime.mjs still verifies a restored binary.
# The cache helpers are bash scripts from the CI toolkit.
$phpBinary = 'apps/desktop/runtime/bin/php.exe'
$phpCacheKey = "cortext-php-windows-x64-$(bash -c 'hash_file apps/desktop/scripts/install-runtime.mjs')"
bash -c 'restore_cache $1' _ $phpCacheKey
if ($LASTEXITCODE -ne 0) { Write-Output 'Cache restore unavailable; building PHP.' }

# static-php-cli needs Git's patch.exe, but it also shells out to a bare `tar`
# that must stay Windows' bsdtar. Append Git's tools to PATH, never prepend.
$gitTools = Join-Path $env:ProgramFiles 'Git\usr\bin'
if (-not (Test-Path (Join-Path $gitTools 'patch.exe'))) {
    Write-Output '^^^ +++'
    throw "Git's patch.exe was not found in $gitTools."
}
$originalPath = $env:PATH
$env:PATH = "$env:PATH;$gitTools"
try {
    Invoke-Native 'runtime:php' { npm --prefix apps/desktop run runtime:php }
} finally {
    $env:PATH = $originalPath
}

bash -c 'save_cache $1 $2' _ $phpBinary $phpCacheKey
if ($LASTEXITCODE -ne 0) { Write-Output 'Cache save unavailable.' }

Write-Output '--- :elephant: Installing PHP dependencies'
# The agent has no Composer, so run it with the PHP just built.
$php = Join-Path $PWD $phpBinary
$composer = Join-Path $env:TEMP 'composer.phar'
$composerUrl = 'https://getcomposer.org/download/latest-2.x/composer.phar'
Invoke-WebRequest -UseBasicParsing -Uri $composerUrl -OutFile $composer
$expectedHash = (Invoke-WebRequest -UseBasicParsing -Uri "$composerUrl.sha256").Content.Trim()
$actualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $composer).Hash
if ($actualHash -ne $expectedHash) {
    Write-Output '^^^ +++'
    throw "composer.phar checksum mismatch: expected $expectedHash, got $actualHash."
}
Invoke-Native 'composer install' {
    & $php $composer install --no-dev --optimize-autoloader --no-interaction
}

Write-Output '--- :card_index_dividers: Building distribution snapshot'
$env:CORTEXT_DESKTOP_DISTRIBUTION = '1'
Invoke-Native 'snapshot' { npm --prefix apps/desktop run snapshot }
Remove-Item Env:CORTEXT_DESKTOP_DISTRIBUTION

Write-Output '--- :windows: Building and signing the installer'
# electron-builder signs through Azure Trusted Signing and reads the Entra ID
# credentials (AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET) from the
# environment. Buildkite uploads the installer only after the checks below pass,
# so keep electron-builder from publishing.
Push-Location $desktop
try {
    Invoke-Native 'electron-builder' {
        node node_modules/electron-builder/cli.js --win --x64 --publish never `
            "-c.extraMetadata.version=$version" `
            "-c.win.azureSignOptions.publisherName=$publisherName" `
            "-c.win.azureSignOptions.endpoint=$env:AZURE_ENDPOINT" `
            "-c.win.azureSignOptions.codeSigningAccountName=$env:AZURE_CODE_SIGNING_ACCOUNT" `
            "-c.win.azureSignOptions.certificateProfileName=$env:AZURE_CERTIFICATE_PROFILE"
    }
} finally {
    Pop-Location
}

Write-Output '--- :white_check_mark: Verifying signatures'
$installer = Join-Path $dist "Cortext-$version-x64-setup.exe"
$app = Join-Path $dist 'win-unpacked'
# electron-builder signs PHP only because it is copied from a directory;
# a single-file mapping would skip it, so check it like the app itself.
$signedFiles = @(
    $installer
    (Join-Path $app 'Cortext.exe')
    (Join-Path $app 'resources\runtime\bin\php.exe')
)
foreach ($file in $signedFiles) {
    if (-not (Test-Path -LiteralPath $file)) {
        Write-Output '^^^ +++'
        throw "Missing $file."
    }
    Invoke-Native "signtool verify $file" { & $env:SIGNTOOL_PATH verify /pa /v $file }

    $signature = Get-AuthenticodeSignature -LiteralPath $file
    if ($signature.Status -ne 'Valid') {
        Write-Output '^^^ +++'
        throw "Signature on $file is $($signature.Status): $($signature.StatusMessage)"
    }
    $signer = $signature.SignerCertificate.GetNameInfo(
        [System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName,
        $false
    )
    if ($signer -cne $publisherName) {
        Write-Output '^^^ +++'
        throw "$file is signed by '$signer', expected '$publisherName'."
    }
    Write-Output "Signed by ${signer}: $file"
}

Write-Output '--- :mag: Verifying packaged app'
Invoke-Native 'verify:app' { npm --prefix apps/desktop run verify:app -- --app $app }

if (-not $publish) {
    Write-Output '--- :information_source: No release tag; installer stashed as a Buildkite artifact'
    exit 0
}

Write-Output '--- :rocket: Attaching the installer to the GitHub Release'
# Windows ships no update feed: the app links to the Release for new versions.
Invoke-Native 'gh release upload' { gh release upload $version $installer --repo $repo --clobber }
