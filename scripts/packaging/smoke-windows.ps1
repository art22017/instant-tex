# Runs only on an authorized disposable Windows runner. No account or real user files.
[CmdletBinding()]param(
 [Parameter(Mandatory=$true)][string]$Installer,
 [Parameter(Mandatory=$true)][string]$PreviousInstaller,
 [string]$ExpectedVersion='1.2.3',
 [string]$ExpectedRevision=''
)
$ErrorActionPreference='Stop'
$previousAppData=$env:APPDATA; $previousLocalAppData=$env:LOCALAPPDATA; $previousCodexHome=$env:CODEX_HOME
$root=Join-Path $env:TEMP ('instant-tex-update-smoke-'+[Guid]::NewGuid().ToString('N'))
$install=Join-Path $root 'app'; $profile=Join-Path $root 'profile'
New-Item -ItemType Directory -Force $profile | Out-Null
$env:APPDATA=$profile; $env:LOCALAPPDATA=$profile; $env:CODEX_HOME=Join-Path $profile '.codex'
function Get-ProductRegistrations {
 return @(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
   Where-Object { $_.DisplayName -like 'Instant TeX*' })
}
function Get-AppBinary {
 return Get-ChildItem $install -File -Filter *.exe | Where-Object { $_.Name -notmatch '(?i)uninstall|unins|setup|tectonic|codex' } | Select-Object -First 1
}
function Invoke-Installer($Path,$Arguments) {
 $p=Start-Process -FilePath (Resolve-Path $Path) -ArgumentList $Arguments -Wait -PassThru
 if($p.ExitCode -ne 0){throw "Installer failed: $($p.ExitCode)"}
}
try {
 if(@(Get-ProductRegistrations).Count -ne 0){throw 'Upgrade smoke requires a clean runner'}
 # NSIS requires /D last, unquoted even if the directory has spaces.
 Invoke-Installer $PreviousInstaller "/S /D=$install"
 $old=@(Get-ProductRegistrations); $oldApp=Get-AppBinary
 if($old.Count -ne 1 -or $old[0].DisplayVersion -notmatch '^1\.0\.1' -or !$oldApp){throw 'Could not establish the previous production app installation'}
 $priorBinaryHash=(Get-FileHash $oldApp.FullName -Algorithm SHA256).Hash
 $prefsDir=Join-Path $profile 'InstantTeX'
 New-Item -ItemType Directory -Force $prefsDir | Out-Null
 $marker=Join-Path $prefsDir 'appearance.json'
 Set-Content -Path $marker -Value '{"theme":"Dark"}' -Encoding UTF8
 $markerHash=(Get-FileHash $marker -Algorithm SHA256).Hash
 # No /D: require the actual release installer to resolve the existing location.
 Invoke-Installer $Installer '/S'
 $new=@(Get-ProductRegistrations); $app=Get-AppBinary
 if($new.Count -ne 1 -or $new[0].PSChildName -ne $old[0].PSChildName -or $new[0].DisplayName -ne $old[0].DisplayName){throw 'Update installed a different product or duplicate'}
 if($new[0].DisplayVersion -notmatch "^$([Regex]::Escape($ExpectedVersion))" -or !$app -or $app.FullName -ne $oldApp.FullName){throw 'The new version did not replace the previous binary in place'}
 if((Get-FileHash $app.FullName -Algorithm SHA256).Hash -eq $priorBinaryHash){throw 'Application binary was not replaced'}
 if((Get-FileHash $marker -Algorithm SHA256).Hash -ne $markerHash){throw 'Existing user preferences were altered by installer'}
 $o=Join-Path $root 'app-version.txt'
 $p=Start-Process $app.FullName --version -RedirectStandardOutput $o -NoNewWindow -Wait -PassThru
 $version=Get-Content -Raw $o
 if($p.ExitCode -ne 0 -or $version -notmatch [Regex]::Escape("Instant TeX $ExpectedVersion")){throw 'Installed binary did not report the expected release version'}
 if($ExpectedRevision -and $version -notmatch [Regex]::Escape($ExpectedRevision)){throw 'Installed binary did not report the exact build revision'}
 $extra=Get-ChildItem -LiteralPath $install -Recurse -File | Where-Object { $_.Name -in "codex.exe","tectonic.exe" -or $_.Extension -eq ".gguf" }
 if($extra){throw "Unexpected external tool or model in the installation: $($extra.FullName)"}
 if(!(Test-Path -LiteralPath (Join-Path $install "notices/UI-COMPONENT-LICENSES.txt"))){throw "Missing UI notices"}
 if(Test-Path (Join-Path $profile 'InstantTeX/workspace.json')){throw 'Noninteractive check created a workspace'}
 Write-Host "Verified same-product upgrade 1.0.1 → $ExpectedVersion, one registration, existing directory and preferences preserved. $version"
}finally{
 $uninstall=Get-ChildItem $install -File -Filter '*uninstall*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
 if($uninstall){Start-Process $uninstall.FullName -ArgumentList '/S' -Wait}
 $env:APPDATA=$previousAppData; $env:LOCALAPPDATA=$previousLocalAppData; $env:CODEX_HOME=$previousCodexHome
}
