# Проверки помощника сервера deploy\server\scripts\server-setup.ps1. Запускает
# tests/server-setup.test.cjs. Службы, сеть и права подменены, всё идёт во временной папке.
param([Parameter(Mandatory = $true)] [string] $Script)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
. $Script

$temp = Join-Path ([IO.Path]::GetTempPath()) ('hls-server-' + [Guid]::NewGuid().ToString('N'))
$script:Failed = 0
function Write-Host { }   # вывод меню в проверках не нужен
function Equal($Actual, $Expected, $What) {
    if ("$Actual" -cne "$Expected") { throw "${What}: ожидалось «$Expected», получено «$Actual»" }
}
function Yes($Value, $What) { if (-not $Value) { throw $What } }
function Said($Text) { Yes (($script:Report -join "`n") -match $Text) "нет сообщения «$Text»: $($script:Report -join ' | ')" }

# --- подмены тонкой прослойки
function Test-Admin { $script:Admin }
function Get-HttpsSetup { $script:Https }
function Get-HttpsState { $script:State }
function Restart-Https { $script:Restarts++; $script:History += @("$(Read-Text (Join-Path $script:Https.Sites 'hls.caddy'))"); if ($script:RestartFails -gt 0) { $script:RestartFails--; throw 'служба не запустилась' } }
function Invoke-CaddyValidate($h) { $script:Validated++; $script:ValidateOk }
function Get-HttpCode([string] $Name) {
    if ($script:Restarts -gt 0 -and $script:DeadAfterRestart -contains $Name) { return '000' }
    # Как у настоящего Caddy: блок с redir отвечает переадресацией.
    if ("$(Read-Text (Join-Path $script:Https.Sites 'hls.caddy'))" -match "(?m)^$([regex]::Escape($Name)) \{\n(?:\t.*\n)*?\tredir ") { '301' } else { '200' }
}
function Get-WebText([string] $Url) { if ($script:Online) { [IO.File]::ReadAllText((Join-Path $WwwDir 'SHA256.txt')) } else { '' } }
function Resolve-Domain([string] $Name) { if ($script:NoDns -notcontains $Name) { $script:Dns } }
function Get-LocalIPv4 { $script:LocalIps }
function Set-Rights { $script:Rights++ }
function New-DesktopLink { }
function Set-ReportClipboard([string] $Text) { $script:Clipboard = $Text }
function Get-FreeGb { 10 }
function Wait-Seconds([int] $Seconds) { $script:Clock = $script:Clock.AddSeconds($Seconds) }
function Get-Now { $script:Clock }

$life = "life.example.net {`n`treverse_proxy 127.0.0.1:5120`n}`n"
function New-World([string] $Installer = 'installer one', [switch] $NoImport) {
    if (Test-Path $temp) { Remove-Item -Recurse -Force $temp }
    $caddy = Join-Path $temp 'caddy'
    $sites = Join-Path $caddy 'sites'
    New-Item -ItemType Directory -Force $sites | Out-Null
    [IO.File]::WriteAllText((Join-Path $sites 'life.caddy'), $life)
    $script:Https = [pscustomobject]@{
        Exe = Join-Path $caddy 'caddy.exe'; Config = Join-Path $caddy 'Caddyfile'
        Sites = $sites; Log = Join-Path $temp 'caddy.log'
    }
    $config = "{`n`tadmin off`n}`n`ninvest.example.net {`n`treverse_proxy 127.0.0.1:5280`n}`n"
    if (-not $NoImport) { $config += "`n$(Get-ImportLine $script:Https)`n" }
    [IO.File]::WriteAllText($script:Https.Config, $config)
    $script:Root = Join-Path $temp 'HLS-Site'
    $script:WwwDir = Join-Path $script:Root 'www'
    $script:LogDir = Join-Path $script:Root 'logs'
    $script:Admin = $true; $script:State = 'Running'; $script:Online = $true; $script:ValidateOk = $true
    $script:NoDns = @(); $script:History = @()
    $script:Restarts = 0; $script:RestartFails = 0; $script:Validated = 0; $script:Rights = 0
    $script:DeadAfterRestart = @(); $script:Clock = Get-Date
    $script:Dns = @('203.0.113.5'); $script:LocalIps = @('203.0.113.5')
    $script:Report = New-Object System.Collections.Generic.List[string]
    New-Package $Installer
}
function New-Package([string] $Installer) {
    $script:PackageDir = Join-Path $temp ('package-' + $Installer.Replace(' ', '-'))
    $www = Join-Path $script:PackageDir 'www'
    New-Item -ItemType Directory -Force (Join-Path $script:PackageDir 'scripts'), (Join-Path $www 'img') | Out-Null
    $file = Join-Path $temp 'installer.tmp'
    [IO.File]::WriteAllText($file, $Installer)
    $sha = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
    $script:Build = $sha.Substring(0, 12)
    New-Item -ItemType Directory -Force (Join-Path $www "download\$script:Build") | Out-Null
    Move-Item $file (Join-Path $www "download\$script:Build\HLS-Browser-Setup-x64.exe")
    [IO.File]::WriteAllText((Join-Path $www 'SHA256.txt'), "$sha  HLS-Browser-Setup-x64.exe`n")
    [IO.File]::WriteAllText((Join-Path $www 'index.html'), "page of $Installer")
    [IO.File]::WriteAllText((Join-Path $www 'img\app.png'), 'icon')
    foreach ($f in 'server.bat', 'Как установить.txt', 'scripts\server-setup.ps1') { [IO.File]::WriteAllText((Join-Path $script:PackageDir $f), $f) }
}
$siteFile = { Join-Path $script:Https.Sites 'hls.caddy' }
$config = { [IO.File]::ReadAllText($script:Https.Config) }

# Сайт на прежнем адресе, как его поставила первая версия этого меню.
$oldText = "hls.robot-qlua.net {`n`troot * `"C:/HLS-Site/www`"`n`tfile_server`n}`n"
function Install-OldAddress {
    $null = Invoke-Install
    [IO.File]::WriteAllText((& $siteFile), $oldText)
    $script:Restarts = 0; $script:History = @(); $script:Report.Clear()
}
# Адрес показывает страницы сам или переводит на новый.
function Opens([string] $Text, [string] $Name) { $Text -match "(?m)^$([regex]::Escape($Name)) \{\n(?:\t.*\n)*?\tfile_server" }
function Moves([string] $Text, [string] $Name) { $Text -match "(?m)^$([regex]::Escape($Name)) \{\n(?:\t.*\n)*?\tredir https://hlsbrowser\.site\{uri\} permanent" }

function Check([string] $Name, [scriptblock] $Body) {
    try { New-World; & $Body; [Console]::WriteLine("ok - $Name") }
    catch { $script:Failed++; [Console]::WriteLine("not ok - ${Name}: $($_.Exception.Message) ($($_.InvocationInfo.ScriptLineNumber))") }
}

Check 'первая установка копирует сайт и подключает его' {
    Equal (Invoke-Install) 0 'итог'
    Equal ([IO.File]::ReadAllText((Join-Path $WwwDir 'index.html'))) 'page of installer one' 'страница'
    Yes (Test-Path (Join-Path $WwwDir "download\$Build\HLS-Browser-Setup-x64.exe")) 'установщик на месте'
    Yes (Test-Path (Join-Path $Root 'scripts\server-setup.ps1')) 'меню скопировано'
    $text = [IO.File]::ReadAllText((& $siteFile))
    Yes (Opens $text 'hlsbrowser.site') 'адрес'
    Yes ((Moves $text 'www.hlsbrowser.site') -and (Moves $text 'hls.robot-qlua.net')) 'остальные адреса переводят на него'
    Yes ($text.Contains('root * "' + ($WwwDir -replace '\\', '/') + '"')) 'папка сайта'
    Equal $Restarts 1 'один перезапуск'
    Yes ($Rights -gt 0) 'права выданы'
    Said 'ГОТОВО'
    Said 'invest\.example\.net, life\.example\.net'
}
Check 'смена адреса: прежний переводит на новый, только когда новый открылся' {
    Install-OldAddress
    Equal (Invoke-Install) 0 'итог'
    Equal $Restarts 2 'перезапуски'
    Yes ((Opens $History[0] 'hlsbrowser.site') -and (Opens $History[0] 'hls.robot-qlua.net')) 'сначала открываются оба'
    Yes ((Opens $History[1] 'hlsbrowser.site') -and (Moves $History[1] 'hls.robot-qlua.net')) 'потом прежний переводит'
    Yes (($Report -join ' ') -match 'Шаг 1 из 2: открываю https://hlsbrowser\.site.*Шаг 2 из 2: .*hls\.robot-qlua\.net') 'шаги названы'
    Said 'https://www\.hlsbrowser\.site переводит'
    Said 'https://hls\.robot-qlua\.net переводит'
    Said 'ГОТОВО: сайт открывается по адресу https://hlsbrowser\.site'
    Equal (Invoke-Install) 0 'повтор'
    Equal $Restarts 2 'повтор без перезапуска'
}
Check 'смена адреса без сертификата: прежний работает, повтор доделывает' {
    Install-OldAddress
    $script:Online = $false
    Equal (Invoke-Install) 1 'итог'
    Yes (Opens ([IO.File]::ReadAllText((& $siteFile))) 'hls.robot-qlua.net') 'прежний открывается сам'
    Said 'Прежний адрес https://hls\.robot-qlua\.net работает'
    Said 'пункт 2'
    $script:Report.Clear()
    $null = Invoke-Check
    Said 'https://hls\.robot-qlua\.net ещё показывает сайт сам[^|]*пункт 2'
    $script:Online = $true
    Equal (Invoke-Install) 0 'повтор'
    Equal $Restarts 2 'каждый шаг сделан один раз'
    Yes (Moves ([IO.File]::ReadAllText((& $siteFile))) 'hls.robot-qlua.net') 'прежний переводит'
}
Check 'про прежний адрес ничего не обещано, если он и раньше не отвечал' {
    Install-OldAddress
    $script:Online = $false; $script:DeadAfterRestart = @('hls.robot-qlua.net'); $script:Restarts = 1
    Equal (Invoke-Install) 1 'итог'
    Yes (($Report -join '') -notmatch 'Прежний адрес') 'лишнее обещание'
}
Check 'новый адрес ещё не виден: на сервере ничего не меняется' {
    Install-OldAddress
    New-Package 'installer two'
    foreach ($name in 'hlsbrowser.site', 'www.hlsbrowser.site') {
        $script:NoDns = @($name); $script:Report.Clear()
        Equal (Invoke-Install) 1 "итог без $name"
        Said ([regex]::Escape("Адрес $name пока не виден"))
        Said 'Ничего не изменено'
    }
    Equal ([IO.File]::ReadAllText((& $siteFile))) $oldText 'настройка прежняя'
    Equal ([IO.File]::ReadAllText((Join-Path $WwwDir 'index.html'))) 'page of installer one' 'страница прежняя'
    Equal $Restarts 0 'без перезапуска'
}
Check 'прежний адрес замолчал после смены: настройка возвращена' {
    Install-OldAddress
    $script:DeadAfterRestart = @('hls.robot-qlua.net')
    Equal (Invoke-Install) 1 'итог'
    Equal ([IO.File]::ReadAllText((& $siteFile))) $oldText 'настройка прежняя'
    Said 'Не отвечает: hls\.robot-qlua\.net'
}
Check 'проверка до смены адреса говорит, что делать' {
    Install-OldAddress
    Equal (Invoke-Check) 0 'итог'
    Said 'работает по прежнему адресу https://hls\.robot-qlua\.net[^|]*пункт 2'
    $null = Invoke-Install
    $script:Report.Clear()
    $null = Invoke-Check
    Said 'https://hls\.robot-qlua\.net переводит'
    $script:DeadAfterRestart = @('www.hlsbrowser.site'); $script:Report.Clear()
    $null = Invoke-Check
    Said 'https://www\.hlsbrowser\.site пока не отвечает'
}
Check 'малый архив обновляет страницы и оставляет установщик' {
    $null = Invoke-Install
    Remove-Item -Recurse (Join-Path $PackageDir 'www\download')
    [IO.File]::WriteAllText((Join-Path $PackageDir 'www\index.html'), 'new page')
    Equal (Invoke-Install) 0 'итог'
    Equal ([IO.File]::ReadAllText((Join-Path $WwwDir 'index.html'))) 'new page' 'страница'
    Yes (Test-Release (Get-Release $WwwDir)) 'установщик на месте'
}
Check 'малый архив без подходящего установщика на сервере не ставится' {
    Remove-Item -Recurse (Join-Path $PackageDir 'www\download')
    Equal (Invoke-Install) 1 'сайта ещё нет'
    Yes (-not (Test-Path $WwwDir)) 'ничего не скопировано'
    New-World
    $null = Invoke-Install
    New-Package 'installer two'
    Remove-Item -Recurse (Join-Path $PackageDir 'www\download')
    Equal (Invoke-Install) 1 'на сервере другая версия'
    Equal ([IO.File]::ReadAllText((Join-Path $WwwDir 'index.html'))) 'page of installer one' 'страница прежняя'
    Said 'HLS-Site-server\.zip'
    $script:PackageDir = Join-Path $temp 'package-installer-one'
    Remove-Item -Recurse (Join-Path $PackageDir 'www\download')
    [IO.File]::AppendAllText((Get-Release $WwwDir).File, 'x')
    Equal (Invoke-Install) 1 'установщик на сервере повреждён'
}
Check 'обновление не прерывает другие сайты и убирает старый установщик' {
    $null = Invoke-Install
    $old = $Build
    New-Package 'installer two'
    Equal (Invoke-Install) 0 'итог'
    Equal $Restarts 1 'перезапуск только при первой установке'
    Equal ((Get-ChildItem (Join-Path $WwwDir 'download')).Name -join ',') $Build 'папки установщиков'
    Yes ($old -ne $Build) 'другая сборка'
    Equal ([IO.File]::ReadAllText((Join-Path $WwwDir 'index.html'))) 'page of installer two' 'страница'
}
Check 'установщик, который кто-то скачивает, остаётся до следующего раза' {
    $null = Invoke-Install
    $old = Join-Path $WwwDir "download\$Build\HLS-Browser-Setup-x64.exe"
    New-Package 'installer two'
    $busy = [IO.File]::Open($old, 'Open', 'Read', 'ReadWrite')
    try { Equal (Invoke-Install) 0 'итог' } finally { $busy.Dispose() }
    Yes (Test-Path $old) 'файл на месте'
    Said 'скачивает'
}
Check 'чужие папки в download не удаляются' {
    $null = Invoke-Install
    New-Item -ItemType Directory (Join-Path $WwwDir 'download\мои файлы') | Out-Null
    New-Package 'installer two'
    $null = Invoke-Install
    Yes (Test-Path (Join-Path $WwwDir 'download\мои файлы')) 'папка владельца'
}
Check 'испорченный архив не ставится' {
    [IO.File]::AppendAllText((Join-Path $PackageDir "www\download\$Build\HLS-Browser-Setup-x64.exe"), 'x')
    Equal (Invoke-Install) 1 'итог'
    Yes (-not (Test-Path $WwwDir)) 'ничего не скопировано'
    Equal $Restarts 0 'без перезапуска'
    Said 'повреждён'
}
Check 'неполный архив не ставится' {
    Remove-Item (Join-Path $PackageDir 'www\SHA256.txt')
    Equal (Invoke-Install) 1 'итог'
    Said 'Извлечь все'
}
Check 'без прав администратора ничего не меняется' {
    $script:Admin = $false
    Equal (Invoke-Install) 1 'установка'
    Equal (Invoke-Remove) 1 'удаление'
    Yes (-not (Test-Path $Root)) 'папки нет'
}
Check 'строка подключения папки sites добавляется один раз' {
    New-World -NoImport
    $null = Invoke-Install
    $line = [regex]::Escape((Get-ImportLine $Https))
    Equal ([regex]::Matches((& $config), $line).Count) 1 'строка import'
    $null = Invoke-Remove; $null = Invoke-Install
    Equal ([regex]::Matches((& $config), $line).Count) 1 'строка import после возврата'
}
Check 'настройка с ошибкой возвращается без перезапуска' {
    New-World -NoImport
    $before = & $config
    $script:ValidateOk = $false
    Equal (Invoke-Install) 1 'итог'
    Equal (& $config) $before 'Caddyfile прежний'
    Yes (-not (Test-Path (& $siteFile))) 'файла сайта нет'
    Equal $Restarts 0 'без перезапуска'
    Said 'как было'
}
Check 'служба не запустилась: прежняя настройка возвращена и запущена' {
    New-World -NoImport
    $before = & $config
    $script:RestartFails = 1
    Equal (Invoke-Install) 1 'итог'
    Equal (& $config) $before 'Caddyfile прежний'
    Yes (-not (Test-Path (& $siteFile))) 'файла сайта нет'
    Equal $Restarts 2 'второй запуск с прежней настройкой'
}
Check 'соседний сайт не ответил: настройка возвращена' {
    $script:DeadAfterRestart = @('invest.example.net')
    Equal (Invoke-Install) 1 'итог'
    Yes (-not (Test-Path (& $siteFile))) 'файла сайта нет'
    Equal $Restarts 2 'перезапуск с прежней настройкой'
    Said 'invest\.example\.net'
}
Check 'если и возврат не запустился, это сказано прямо' {
    $script:RestartFails = 2
    Equal (Invoke-Install) 1 'итог'
    Said 'СРОЧНО'
}
Check 'сертификат ещё не выдан: понятное сообщение' {
    $script:Online = $false
    Equal (Invoke-Install) 1 'итог'
    Yes (Test-Path (& $siteFile)) 'подключение остаётся'
    Said '10 минут'
}
Check 'нет общего HTTPS: сказано, что сделать' {
    $script:Https = $null
    Equal (Invoke-Install) 1 'итог'
    Said 'пункт 4'
    Equal (Invoke-Check) 0 'проверка'
    Equal (Invoke-Remove) 0 'удалять нечего'
    Equal (Invoke-Errors) 0 'ошибки'
}
Check 'адрес указывает на другой компьютер' {
    $script:Dns = @('198.51.100.7')
    Equal (Invoke-Install) 1 'итог'
    Yes (-not (Test-Path $WwwDir)) 'ничего не скопировано'
    Equal $Restarts 0 'без перезапуска'
    Said 'запись A'
}
Check 'у адреса нет записи' {
    $script:Dns = @()
    Equal (Invoke-Install) 1 'итог'
    Said 'пока не виден'
}
Check 'сервер знает только внутренний адрес' {
    $script:LocalIps = @('10.0.0.4')
    Equal (Invoke-Install) 0 'итог'
    Said 'внутренний'
}
Check 'меню установленного сайта подключает его снова' {
    $null = Invoke-Install
    Equal (Invoke-Remove) 0 'удаление'
    Yes (-not (Test-Path (& $siteFile))) 'файла сайта нет'
    Yes (Test-Path (Join-Path $Https.Sites 'life.caddy')) 'соседний сайт на месте'
    Yes (Test-Path (Join-Path $WwwDir 'index.html')) 'файлы остались'
    $script:PackageDir = $Root
    Equal (Invoke-Install) 0 'возврат'
    Yes (Test-Path (& $siteFile)) 'снова подключён'
    Equal (Invoke-Remove) 0 'ещё раз убран'
    Equal (Invoke-Remove) 0 'повторное удаление безвредно'
}
Check 'сбой при удалении возвращает сайт' {
    $null = Invoke-Install
    $script:ValidateOk = $false
    Equal (Invoke-Remove) 1 'итог'
    Yes (Test-Path (& $siteFile)) 'сайт на месте'
}
Check 'проверка ничего не меняет' {
    $before = & $config
    Equal (Invoke-Check) 0 'до установки'
    Said 'ещё не установлен'
    Yes (-not (Test-Path $Root)) 'папки нет'
    $null = Invoke-Install
    $script:Report.Clear()
    Equal (Invoke-Check) 0 'после установки'
    Said 'открывается: да'
    $script:Online = $false; $script:State = 'Stopped'; $script:Report.Clear()
    Equal (Invoke-Check) 0 'при остановленной службе'
    Said 'открывается: нет'
    Said 'остановлена'
    Equal (& $config) $before 'Caddyfile прежний'
}
Check 'ошибки Caddy показаны без лишнего' {
    [IO.File]::WriteAllLines($Https.Log, @(
        '{"level":"error","msg":"hls.robot-qlua.net timeout"}', '{"level":"warn","msg":"www.hlsbrowser.site slow"}', '{"level":"info","msg":"other"}', '{"level":"error","msg":"life.example.net bad"}'))
    Equal (Invoke-Errors) 0 'итог'
    Said 'hls\.robot-qlua\.net timeout'
    Said 'www\.hlsbrowser\.site slow'
    Yes (($Report -join '') -notmatch 'other|life') 'чужие строки не показаны'
}
Check 'отчёт и журнал записаны' {
    Equal (Invoke-Action 'check') 0 'итог'
    Yes ($Clipboard -match 'check') 'отчёт в буфере'
    Yes (Test-Path (Join-Path $PackageDir 'logs\report-check.txt')) 'отчёт до установки'
    Equal (Invoke-Action 'install') 0 'итог'
    Yes (Test-Path (Join-Path $LogDir 'report-install.txt')) 'отчёт после установки'
    $log = Get-ChildItem $LogDir -Filter 'site-*.log'
    Yes ((Get-Content $log.FullName -Encoding UTF8) -match '^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} INFO ') 'строка журнала'
}
Check 'пути Caddy читаются из службы' {
    $h = ConvertFrom-ServicePath '"D:\InvestPortfolio\caddy\caddy.exe" run --config "D:\InvestPortfolio\caddy\Caddyfile" --adapter caddyfile'
    Equal $h.Exe 'D:\InvestPortfolio\caddy\caddy.exe' 'программа'
    Equal $h.Config 'D:\InvestPortfolio\caddy\Caddyfile' 'настройка'
    Equal $h.Sites 'D:\InvestPortfolio\caddy\sites' 'папка адресов'
    Equal $h.Log 'D:\InvestPortfolio\logs\caddy.log' 'журнал'
    Equal (ConvertFrom-ServicePath 'C:\caddy\caddy.exe run --config C:\caddy\Caddyfile').Config 'C:\caddy\Caddyfile' 'без кавычек'
    Yes ($null -eq (ConvertFrom-ServicePath 'C:\nginx\nginx.exe')) 'другая программа'
    Yes ($null -eq (ConvertFrom-ServicePath 'C:\caddy\caddy.exe run')) 'без настройки'
}
Check 'буфер обмена занят: отчёт всё равно сохранён' {
    function Set-ReportClipboard { throw 'занят' }
    Equal (Invoke-Action 'check') 0 'итог'
    Yes (Test-Path (Join-Path $PackageDir 'logs\report-check.txt')) 'отчёт в файле'
}
Check 'неожиданная ошибка попадает в отчёт' {
    function Connect-Site { throw 'что-то сломалось' }
    Equal (Invoke-Action 'install') 1 'итог'
    Said 'что-то сломалось'
    $log = Get-ChildItem $LogDir -Filter 'site-*.log'
    Yes ((Get-Content $log.FullName -Encoding UTF8) -match ' ERROR .*что-то сломалось') 'ошибка в журнале'
    Equal (Invoke-Action 'нет такого') 1 'неизвестное действие'
}
if (Test-Path $temp) { Remove-Item -Recurse -Force $temp }
[Console]::WriteLine("failed: $script:Failed")
exit [int]($script:Failed -gt 0)
