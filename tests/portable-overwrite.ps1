param(
    [Parameter(Mandatory=$true)][string]$PreviousZip,
    [Parameter(Mandatory=$true)][string]$NewZip
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Join-Path (Split-Path $PSScriptRoot -Parent) ('work\overwrite-' + [guid]::NewGuid())
$install = Join-Path $root 'outputs'
[IO.Directory]::CreateDirectory($install) | Out-Null
function Test-PortableEntries([string]$archive) {
    $zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $archive).Path)
    try {
        $found = @{}
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName.Replace('\','/')
            if ($name -cnotlike 'KManager-Win/*' -or $name -match '(^|/)\.\.?(/|$)|:|[. ]/|[. ]$' -or
                $name -match '/(Data|private|SessionState|WebView2Cache|webview|history|__pycache__)(/|$)|\.(dpapi|db|sqlite\d*|log)$|/(accounts\.json|groups\.json|Battle\.net\.config.*|migration-state\.json|software-rendering\.flag)$') {
                throw "Unexpected portable path: $name"
            }
            if ($found.ContainsKey($name)) { throw "Duplicate path: $name" }
            $found[$name]=$true
        }
        foreach ($required in 'KManager.exe','KManager.dll','wwwroot/index.html','Reports/probe.py','Reports/python/python.exe') {
            if (!$found.ContainsKey("KManager-Win/$required")) { throw "Missing $required" }
        }
    } finally { $zip.Dispose() }
}
Test-PortableEntries $PreviousZip
Test-PortableEntries $NewZip
[IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path $PreviousZip).Path,$install)
$files = @{}
foreach ($dir in 'LocalAppData/KManager/Data','outputs/KManager-Win/Data','outputs/Data') {
    foreach ($leaf in 'accounts.json','groups.json','migration-state.json','mock/Battle.net.config','mock/SessionState/CachedData.db') {
        $files["$dir/$leaf"] = $null
    }
}
foreach ($dir in 'LocalAppData/KManager/Reports','test-app/private','outputs/KManager-Win/Reports/private') {
    foreach ($leaf in 'authorizations-mock.dpapi','history/authorizations-mock.dpapi') {
        $files["$dir/$leaf"] = $null
    }
}
$files['outputs/KManager-Win/software-rendering.flag']=$null
$files['LocalAppData/KManager/WebView2Cache/Default/Local Storage/mock.ldb']=$null
foreach($rel in @($files.Keys)){
    $path=Join-Path $root $rel
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path)) | Out-Null
    [IO.File]::WriteAllText($path, [guid]::NewGuid().ToString())
    $files[$rel]=(Get-FileHash -LiteralPath $path).Hash
}
[IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path $NewZip).Path,$install,$true)
foreach($rel in $files.Keys){
    if ((Get-FileHash -LiteralPath (Join-Path $root $rel)).Hash -ne $files[$rel]) { throw "Changed $rel" }
}
$zip=[IO.Compression.ZipFile]::OpenRead((Resolve-Path $NewZip).Path)
try {
    foreach ($entry in $zip.Entries) {
        if (!$entry.Name) {continue}
        $stream=$entry.Open()
        try {
            if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath (Join-Path $install $entry.FullName)).Hash) { throw $entry.FullName }
        } finally {$stream.Dispose()}
    }
    Write-Output "PASS $($files.Count) simulated data files unchanged, $($zip.Entries.Count) archive entries verified"
} finally { $zip.Dispose() }
