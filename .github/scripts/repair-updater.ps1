$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$tag = $env:UPDATE_TAG
if ($tag -cnotmatch '^v\d+\.\d+\.\d+$') {
    throw "Expected a stable release tag, such as v0.2.11."
}

$release = gh api "repos/$env:GITHUB_REPOSITORY/releases/tags/$tag" | ConvertFrom-Json
$directory = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $directory | Out-Null
$path = Join-Path $directory 'latest.json'
gh release download $tag --repo $env:GITHUB_REPOSITORY --pattern latest.json --output $path
$manifest = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json -AsHashtable
$version = $tag.Substring(1)
if ($manifest.version -ne $version -or -not $manifest.platforms) {
    throw "Updater manifest does not match $tag."
}

$changed = $false
foreach ($platform in $manifest.platforms.Values) {
    $uri = [uri]$platform.url
    if ($uri.Host -ne 'api.github.com' -or $uri.AbsolutePath -notmatch '/releases/assets/(\d+)$') {
        continue
    }
    $assetId = $Matches[1]
    $asset = $release.assets | Where-Object { $_.id -eq $assetId }
    $direct = [string]$asset.browser_download_url
    $expectedPrefix = "https://github.com/$env:GITHUB_REPOSITORY/releases/download/$tag/"
    if (-not $direct.StartsWith($expectedPrefix, [StringComparison]::OrdinalIgnoreCase) -or -not $platform.signature) {
        throw "Package or signature missing for asset $assetId."
    }
    $platform.url = $direct
    $changed = $true
}

if ($changed) {
    $manifest | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $path -Encoding utf8NoBOM
    gh release upload $tag $path --repo $env:GITHUB_REPOSITORY --clobber
}
