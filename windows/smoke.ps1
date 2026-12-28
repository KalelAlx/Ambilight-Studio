$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'Ambilight Studio.exe'
$test = Start-Process $exe -ArgumentList '--engine','--check-output' -PassThru -Wait
if ($test.ExitCode -ne 0) {throw "Engine failed: $($test.ExitCode)"}
$temp = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
$server = New-Object System.Diagnostics.Process
$server.StartInfo.FileName = Join-Path $PSScriptRoot 'node.exe'
$server.StartInfo.Arguments = '"'+(Join-Path $PSScriptRoot 'index.js')+'" "'+$exe+'" 5120,1440,60,unsupported'
$server.StartInfo.WorkingDirectory = $temp.FullName
$server.StartInfo.UseShellExecute = $false
$server.StartInfo.RedirectStandardInput = $true
$server.StartInfo.RedirectStandardOutput = $true
try {
    [void]$server.Start()
    $url = $server.StandardOutput.ReadLineAsync()
    if (!$url.Wait(15000) -or $url.Result -notmatch '^http://127\.0\.0\.1:') {throw 'Startup failed'}
    $page = Invoke-WebRequest -UseBasicParsing -Uri $url.Result
    if ($page.Content -notmatch 'Windows display') {throw 'Panel failed'}
    Write-Output 'Windows launcher, engine and panel passed'
} finally {
    if (!$server.HasExited) {
        $server.StandardInput.Close()
        if (!$server.WaitForExit(5000)) {$server.Kill()}
    }
    $server.Dispose()
    Remove-Item -Recurse -LiteralPath $temp.FullName
}
