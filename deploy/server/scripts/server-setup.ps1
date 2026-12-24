# Помощник server.bat: сайт загрузки HLS Browser на сервере Windows.
#
# Что ставится (папка D:\HLS-Site, без диска D - C:\HLS-Site):
#   www\       страница сайта и установщик: www\download\<сборка>\HLS-Browser-Setup-x64.exe;
#   logs\      отчёты меню и журнал.
#
# Своей службы у сайта нет. Страницы отдаёт Caddy, который уже стоит у InvestPortfolio (служба
# «InvestPortfolio-HTTPS», порт 443): сайт кладёт свой адрес файлом hls.caddy в папку caddy\sites,
# как игра «Жизнь в миниатюре». Caddy перечитывает настройку только при перезапуске службы, поэтому
# до него запоминаются соседние сайты, а после проверяется, что они отвечают. Если нет - всё
# возвращается как было.
#
# Каждое действие печатает итог по-русски. Он же попадает в буфер обмена, в logs\report-<действие>.txt
# и в журнал logs\site-<день>.log.
param([string] $Action)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Domain = 'hlsbrowser.site'
# Эти адреса переводят посетителя на $Domain. Второй - тот, по которому сайт открылся сначала.
$WwwDomain = "www.$Domain"
$OldDomain = 'hls.robot-qlua.net'
$HttpsService = 'InvestPortfolio-HTTPS'
$SiteFileName = 'hls.caddy'
$SetupName = 'HLS-Browser-Setup-x64.exe'

# Папка, из которой запущен server.bat: распакованный архив или уже установленный сайт.
$PackageDir = Split-Path -Parent $PSScriptRoot

# =============================================================================
#  Тонкая прослойка: службы, сеть, права. В проверках подменяется.
# =============================================================================

function Find-Root {
    foreach ($dir in 'D:\HLS-Site', 'C:\HLS-Site') { if (Test-Path (Join-Path $dir 'www\index.html')) { return $dir } }
    $d = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='D:'" -ErrorAction SilentlyContinue
    if ($d -and $d.DriveType -eq 3 -and $d.FreeSpace -gt 2GB) { return 'D:\HLS-Site' }
    return 'C:\HLS-Site'
}

# Запуск внешней программы с перехватом вывода; код возврата - в $script:NativeExit.
function Invoke-Native([string] $Exe, [string[]] $Arguments) {
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $output = & $Exe @Arguments 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $saved }
    $script:NativeExit = $LASTEXITCODE
    return $output
}

function Test-Admin {
    $principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# Где Caddy: пути берём из самой службы.
function Get-HttpsSetup {
    $svc = Get-CimInstance Win32_Service -Filter "Name='$HttpsService'" -ErrorAction SilentlyContinue
    if (-not $svc) { return $null }
    return ConvertFrom-ServicePath "$($svc.PathName)"
}

function Get-HttpsState { return "$((Get-Service -Name $HttpsService -ErrorAction SilentlyContinue).Status)" }

function Restart-Https {
    Restart-Service -Name $HttpsService -Force -WarningAction SilentlyContinue
    (Get-Service -Name $HttpsService).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))
}

function Invoke-CaddyValidate($h) {
    $out = Invoke-Native $h.Exe @('validate', '--config', $h.Config, '--adapter', 'caddyfile')
    if ($script:NativeExit -eq 0) { return $true }
    foreach ($line in @($out | Where-Object { "$_".Trim() } | Select-Object -Last 6)) { Say "    $line" }
    return $false
}

# Запросы идут к Caddy на этом же сервере, минуя DNS, но с настоящей проверкой сертификата.
function Invoke-Curl([string] $Name, [string[]] $Arguments) {
    return Invoke-Native (Join-Path $env:SystemRoot 'System32\curl.exe') (@('-s', '-m', '5', '--ssl-no-revoke', '--resolve', "${Name}:443:127.0.0.1") + $Arguments)
}
function Get-HttpCode([string] $Name) { return "$(Invoke-Curl $Name @('-o', 'NUL', '-w', '%{http_code}', "https://$Name/"))".Trim() }
function Get-WebText([string] $Url) { return "$(Invoke-Curl ([Uri]$Url).Host @('-f', $Url))" }

function Resolve-Domain([string] $Name) {
    try { Clear-DnsClientCache } catch { }
    $ips = foreach ($server in '8.8.8.8', '1.1.1.1') {
        try { Resolve-DnsName -Name $Name -Type A -DnsOnly -Server $server -ErrorAction Stop | Where-Object { $_.Type -eq 'A' } | ForEach-Object { $_.IPAddress } } catch { }
    }
    return @($ips | Select-Object -Unique)
}

function Get-LocalIPv4 {
    return @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { $_.IPAddress })
}

# Отсюда люди скачивают программу, поэтому менять файлы могут только администраторы и система.
# Caddy работает как «Локальная служба» и только читает. Учётные записи - по номерам (SID).
function Set-Rights {
    $out = Invoke-Native 'icacls.exe' @($Root, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F',
        '*S-1-5-19:(OI)(CI)RX', '*S-1-5-32-545:(OI)(CI)RX', '/Q')
    if ($script:NativeExit -ne 0) { throw "Не удалось настроить права на папку ${Root}: $out" }
}

function New-DesktopLink {
    try {
        $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Сайт HLS Browser - сервер.lnk'))
        $lnk.TargetPath = Join-Path $Root 'server.bat'
        $lnk.WorkingDirectory = $Root
        $lnk.Save()
        Say 'На рабочем столе - ярлык «Сайт HLS Browser - сервер»: это меню.'
    } catch { }
}

function Set-ReportClipboard([string] $Text) { Set-Clipboard -Value $Text }
function Get-FreeGb { return (Get-PSDrive (Split-Path -Qualifier $Root).TrimEnd(':')).Free / 1GB }
function Wait-Seconds([int] $Seconds) { Start-Sleep -Seconds $Seconds }
function Get-Now { return Get-Date }

# =============================================================================
#  Вывод, отчёт и журнал
# =============================================================================

$script:Report = New-Object System.Collections.Generic.List[string]

function Get-LogDir { if (Test-Path $Root) { return $LogDir } else { return (Join-Path $PackageDir 'logs') } }

function Write-Log([string] $Text, [string] $Level = 'INFO') {
    $dir = Get-LogDir
    New-Item -ItemType Directory -Force $dir | Out-Null
    $now = Get-Date
    [IO.File]::AppendAllText((Join-Path $dir "site-$($now.ToString('yyyy-MM-dd')).log"),
        "$($now.ToString('yyyy-MM-dd HH:mm:ss.fff')) $Level $Text`r`n", (New-Object Text.UTF8Encoding $false))
}

function Say([string] $Text = '') {
    Write-Host "  $Text"
    $script:Report.Add($Text)
}

function Save-Report([string] $Name) {
    $text = "Сайт HLS Browser, server.bat, действие «$Name», $(Get-Date -Format 'dd.MM.yyyy HH:mm')`r`n" + ($script:Report -join "`r`n")
    $dir = Get-LogDir
    New-Item -ItemType Directory -Force $dir | Out-Null
    $file = Join-Path $dir "report-$Name.txt"
    [IO.File]::WriteAllText($file, $text, (New-Object Text.UTF8Encoding $true))
    Write-Host ''
    try {
        Set-ReportClipboard $text
        Write-Host '  Отчёт скопирован в буфер обмена. Чтобы показать его разработчику, вставьте его'
        Write-Host '  в переписку сочетанием Ctrl+V - на своём компьютере, не на сервере.'
    } catch { Write-Host '  Отчёт не удалось скопировать в буфер обмена.' }
    Write-Host "  Он же сохранён в файле $file"
}

# =============================================================================
#  Настройка Caddy
# =============================================================================

function ConvertFrom-ServicePath([string] $Path) {
    if ($Path -notmatch '^"?([^"]*caddy\.exe)"?') { return $null }
    $exe = $Matches[1]
    if ($Path -notmatch '--config\s+(?:"([^"]+)"|(\S+))') { return $null }
    $config = "$($Matches[1])$($Matches[2])"
    $dir = Split-Path -Parent $config
    return [pscustomobject]@{ Exe = $exe; Config = $config; Sites = Join-Path $dir 'sites'; Log = Join-Path (Split-Path -Parent $dir) 'logs\caddy.log' }
}

function Write-Text([string] $Path, [string] $Text) { [IO.File]::WriteAllText($Path, ($Text -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding $false)) }
function Read-Text([string] $Path) { if (Test-Path $Path) { return [IO.File]::ReadAllText($Path) } else { return $null } }

# Адрес, который только переводит на основной.
function New-RedirectText([string] $Name) {
    return (@"
$Name {
	tls {
		issuer acme {
			disable_http_challenge
		}
	}
	redir https://$Domain{uri} permanent
}

"@) -replace "`r`n", "`n"
}

# Адрес, который показывает сайт.
function New-PagesText([string] $Name) {
    $www = $WwwDir -replace '\\', '/'
    return (@"
$Name {
	tls {
		issuer acme {
			disable_http_challenge
		}
	}
	encode zstd gzip
	root * "$www"
	header {
		Strict-Transport-Security "max-age=31536000"
		Content-Security-Policy "default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
		X-Content-Type-Options nosniff
		Referrer-Policy no-referrer
	}
	# У каждой сборки свой адрес, поэтому её файл не меняется никогда. Остальное браузер сверяет.
	@build path /download/*
	@page not path /download/*
	header @build Cache-Control "public, max-age=31536000, immutable"
	header @page Cache-Control no-cache
	# Windows Server не знает этого вида файлов.
	@font path *.woff2
	header @font Content-Type font/woff2
	file_server
	handle_errors {
		rewrite * /404.html
		file_server
	}
}

"@) -replace "`r`n", "`n"
}

# Файл сайта для Caddy. $Open - адреса, которые показывают сайт, остальные переводят на $Domain.
# У каждого адреса свой блок: так его находит и Get-SiteNames.
function New-SiteText([string[]] $Open = @($Domain)) {
    $blocks = foreach ($name in $Domain, $WwwDomain, $OldDomain) {
        if ($name -in $Open) { New-PagesText $name } else { New-RedirectText $name }
    }
    return "# Сайт загрузки HLS Browser. Создан его меню server.bat (пункт 2).`n" +
        "# Сертификаты Let's Encrypt Caddy получает и продлевает сам, как и для InvestPortfolio.`n" + ($blocks -join "`n")
}

function Get-ImportLine($h) { return 'import ' + ((Join-Path $h.Sites '*.caddy') -replace '\\', '/') }
function Test-ImportLine($h) { return [bool]("$(Read-Text $h.Config)" -split "`r?`n" | Where-Object { $_.Trim() -ieq (Get-ImportLine $h) }) }

function Get-SiteNames([string] $Text) {
    return @([regex]::Matches($Text, '(?m)^([a-z0-9][a-z0-9.-]*\.[a-z]{2,})\s*\{') | ForEach-Object { $_.Groups[1].Value })
}

# Остальные сайты этого Caddy: их перезапуск не должен сломать.
function Get-Neighbours($h) {
    $files = @($h.Config) + @(Get-ChildItem $h.Sites -Filter '*.caddy' -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne $SiteFileName } | ForEach-Object { $_.FullName })
    return @($files | ForEach-Object { Get-SiteNames "$(Read-Text $_)" } | Select-Object -Unique)
}

# Перезапускает службу и ждёт, пока ответят все сайты, которые отвечали до этого.
function Restart-AndCheck([string[]] $Expected) {
    try { Restart-Https } catch { Say "Служба «$HttpsService» не запустилась: $($_.Exception.Message)"; return $false }
    $deadline = (Get-Now).AddSeconds(60)
    $silent = $Expected
    while ($true) {
        $silent = @($silent | Where-Object { (Get-HttpCode $_) -in '', '000' })
        if ($silent.Count -eq 0) { return $true }
        if ((Get-Now) -gt $deadline) { Say "Не отвечает: $($silent -join ', ')."; return $false }
        Wait-Seconds 2
    }
}

# Меняет файл сайта ($null - убирает его) и перезапускает Caddy. При любой неудаче возвращает прежнее.
function Set-CaddySite($h, $Text) {
    New-Item -ItemType Directory -Force $h.Sites | Out-Null
    $siteFile = Join-Path $h.Sites $SiteFileName
    $oldConfig = Read-Text $h.Config
    $oldSite = Read-Text $siteFile
    # Не должны замолчать соседние сайты и те свои адреса, которые остаются.
    $new = Get-SiteNames "$Text"
    $names = @(Get-Neighbours $h) + @(Get-SiteNames "$oldSite" | Where-Object { $_ -in $new })
    $alive = @($names | Where-Object { (Get-HttpCode $_) -notin '', '000' })
    Copy-Item -Force $h.Config "$($h.Config).before-hls"
    $restore = {
        Write-Text $h.Config $oldConfig
        if ($null -eq $oldSite) { Remove-Item -Force $siteFile -ErrorAction SilentlyContinue } else { Write-Text $siteFile $oldSite }
    }

    if ($null -eq $Text) { Remove-Item -Force $siteFile } else {
        Write-Text $siteFile $Text
        if (-not (Test-ImportLine $h)) {
            Write-Text $h.Config ($oldConfig.TrimEnd() + "`n`n# Адреса других программ на этом сервере.`n" + (Get-ImportLine $h) + "`n")
        }
    }
    if (-not (Invoke-CaddyValidate $h)) {
        & $restore
        Say 'Настройка Caddy не прошла проверку. Вернул всё как было, другие сайты не прерывались.'
        return $false
    }
    Say 'Настройка Caddy проверена. Перезапускаю HTTPS, это несколько секунд.'
    if (Restart-AndCheck $alive) {
        if ($alive.Count -gt 0) { Say "Отвечают как раньше: $($alive -join ', ')." }
        return $true
    }
    & $restore
    Say 'Возвращаю прежнюю настройку.'
    if (Restart-AndCheck $alive) { Say 'Прежняя настройка работает, другие сайты отвечают.' }
    else {
        Say 'СРОЧНО: HTTPS не поднялся и с прежней настройкой. Откройте меню «InvestPortfolio - сервер»,'
        Say 'выберите пункт 4 и покажите оба отчёта разработчику.'
    }
    return $false
}

# =============================================================================
#  Сайт
# =============================================================================

# Контрольная сумма установщика из SHA256.txt; по её началу названа папка сборки.
function Get-Release([string] $Www) {
    if ("$(Read-Text (Join-Path $Www 'SHA256.txt'))" -notmatch '^([0-9a-f]{64})  ') { return $null }
    $sha = $Matches[1]
    return [pscustomobject]@{ Sha = $sha; Build = $sha.Substring(0, 12); File = Join-Path $Www "download\$($sha.Substring(0, 12))\$SetupName" }
}

function Test-Release($r) { return (Test-Path $r.File) -and ((Get-FileHash $r.File -Algorithm SHA256).Hash -ieq $r.Sha) }

function Test-SiteOnline {
    $mine = "$(Read-Text (Join-Path $WwwDir 'SHA256.txt'))".Trim()
    return $mine -and ("$(Get-WebText "https://$Domain/SHA256.txt")".Trim() -eq $mine)
}

function Copy-Site {
    $source = Join-Path $PackageDir 'www'
    $r = Get-Release $source
    if (-not $r -or -not (Test-Path (Join-Path $source 'index.html'))) {
        Say 'Рядом с этим меню нет файлов сайта.'
        Say 'Что делать: щёлкните по архиву сайта правой кнопкой, выберите «Извлечь все»'
        Say 'и запустите server.bat из распакованной папки.'
        return $false
    }
    # Малый архив HLS-Site-update.zip - без установщика: он уже должен стоять на сервере.
    if (-not (Test-Path $r.File)) {
        $installed = Get-Release $WwwDir
        if (-not $installed -or $installed.Sha -ne $r.Sha -or -not (Test-Release $installed)) {
            Say 'В этом архиве нет установщика, и на сервере такого же нет. Сайт не изменён.'
            Say 'Что делать: возьмите полный архив HLS-Site-server.zip.'
            return $false
        }
    } elseif (-not (Test-Release $r)) {
        Say 'Установщик в архиве повреждён: контрольная сумма не совпала. Сайт не изменён.'
        Say 'Что делать: скопируйте архив HLS-Site-server.zip на сервер ещё раз и распакуйте заново.'
        return $false
    }
    Say "Копирую сайт в $Root"
    New-Item -ItemType Directory -Force $Root | Out-Null
    Set-Rights
    New-Item -ItemType Directory -Force $WwwDir, $LogDir, (Join-Path $Root 'scripts') | Out-Null
    # Страница - последней: до этого посетители видят прежнюю, с прежним установщиком.
    $index = Join-Path $source 'index.html'
    foreach ($f in Get-ChildItem $source -Recurse -File | Where-Object { $_.FullName -ne $index }) {
        $to = Join-Path $WwwDir $f.FullName.Substring($source.Length + 1)
        $have = Get-Item $to -ErrorAction SilentlyContinue
        if ($have -and $have.Length -eq $f.Length -and $have.LastWriteTimeUtc -eq $f.LastWriteTimeUtc) { continue }
        New-Item -ItemType Directory -Force (Split-Path -Parent $to) | Out-Null
        Copy-Item -Force $f.FullName $to
    }
    if (-not (Test-Release (Get-Release $WwwDir))) { throw 'Установщик скопировался с ошибкой. Проверьте диск и повторите пункт 2.' }
    Copy-Item -Force $index (Join-Path $WwwDir 'index.html')
    foreach ($f in 'server.bat', 'Как установить.txt', 'scripts\server-setup.ps1') { Copy-Item -Force (Join-Path $PackageDir $f) (Join-Path $Root $f) }
    # Прежние сборки: только папки, которые создало это меню.
    foreach ($old in Get-ChildItem (Join-Path $WwwDir 'download') -Directory | Where-Object { $_.Name -match '^[0-9a-f]{12}$' -and $_.Name -ne $r.Build }) {
        try { Remove-Item -Recurse -Force $old.FullName }
        catch { Say 'Прежний установщик сейчас кто-то скачивает. Он удалится при следующем обновлении.' }
    }
    Say 'Файлы на месте, контрольная сумма установщика верна.'
    New-DesktopLink
    return $true
}

function Test-PointsHere([string] $Name) {
    $ips = @(Resolve-Domain $Name)
    $local = @(Get-LocalIPv4)
    $public = @($local | Where-Object { $_ -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)' })
    if ($ips.Count -eq 0) {
        Say "Адрес $Name пока не виден в интернете."
        Say 'Если домен куплен недавно, это обычное дело: он появляется через несколько часов, иногда через сутки.'
        Say 'Что делать: повторите пункт 2 позже. Если адреса нет и через сутки, проверьте у регистратора, что'
        Say "домен оплачен и подтверждён, а запись A для $Name ведёт на этот сервер."
        return $false
    }
    if (@($ips | Where-Object { $_ -in $local }).Count -gt 0) { Say "Адрес $Name указывает на этот сервер ($($ips -join ', '))."; return $true }
    if ($public.Count -eq 0) {
        Say "Адрес $Name указывает на $($ips -join ', '). У сервера виден только внутренний адрес"
        Say "($($local -join ', ')), сверить не с чем. Считаю, что это он и есть."
        return $true
    }
    Say "Адрес $Name указывает на $($ips -join ', '), а у этого сервера адрес $($public -join ', ')."
    Say 'Что делать: у регистратора домена поправьте запись A, подождите до пары часов и повторите пункт 2.'
    return $false
}

function Test-DomainPointsHere {
    foreach ($name in $Domain, $WwwDomain) { if (-not (Test-PointsHere $name)) { return $false } }
    return $true
}

function Connect-Site {
    $h = Get-HttpsSetup
    if (-not $h) {
        Say "Службы «$HttpsService» нет: вход из интернета на этом сервере ещё не включён."
        Say 'Что делать: в меню «InvestPortfolio - сервер» выберите пункт 4, потом снова пункт 2 здесь.'
        return $false
    }
    $siteFile = Join-Path $h.Sites $SiteFileName
    $steps = @(New-SiteText)
    # Прежний адрес сам показывал сайт. Сначала открываются оба, и только когда новый заработал,
    # прежний начинает на него переводить: посетители не попадут на неготовый адрес.
    $now = Read-Text $siteFile
    $moving = $now -and -not $now.Contains((New-RedirectText $OldDomain))
    if ($moving) { $steps = @(New-SiteText $Domain, $OldDomain) + $steps }
    foreach ($text in $steps) {
        if ($moving -and $text -ceq $steps[0]) { Say "Шаг 1 из 2: открываю https://$Domain рядом с прежним адресом." }
        elseif ($moving) { Say "Шаг 2 из 2: новый адрес работает, перевожу на него https://$OldDomain." }
        if ((Read-Text $siteFile) -ceq $text -and (Test-ImportLine $h) -and (Get-HttpsState) -eq 'Running') {
            Say 'Эта настройка Caddy уже действует, перезапуск не нужен.'
        } elseif (-not (Set-CaddySite $h $text)) { return $false }
        if (-not (Wait-SiteOnline)) {
            if ($moving -and (Get-HttpCode $OldDomain) -eq '200') { Say "Прежний адрес https://$OldDomain работает как раньше." }
            return $false
        }
    }
    return $true
}

function Wait-SiteOnline {
    Say "Проверяю https://$Domain. В первый раз Caddy получает сертификат, это до двух минут."
    $deadline = (Get-Now).AddSeconds(150)
    while (-not (Test-SiteOnline)) {
        if ((Get-Now) -gt $deadline) {
            Say 'Сайт пока не открылся: сертификат ещё не выдан. Caddy продолжает пробовать сам.'
            Say 'Что делать: через 10 минут снова выберите пункт 2, он доделает остальное. Если не поможет,'
            Say 'выберите пункт 4 и покажите отчёт разработчику.'
            return $false
        }
        Wait-Seconds 3
    }
    return $true
}

function Show-Redirects {
    foreach ($name in $WwwDomain, $OldDomain) {
        $code = Get-HttpCode $name
        if ($code -eq '301') { Say "https://$name переводит на https://$Domain." }
        elseif ($code -eq '200') { Say "https://$name ещё показывает сайт сам. Перевод на https://$Domain доделает пункт 2." }
        else { Say "https://$name пока не отвечает: Caddy ещё получает для него сертификат. Проверьте через 10 минут, пункт 1." }
    }
}

# =============================================================================
#  Действия меню
# =============================================================================

function Test-Rights {
    if (Test-Admin) { return $true }
    Say 'Нужны права администратора: закройте меню и откройте server.bat снова.'
    return $false
}

function Invoke-Check {
    Say "Права администратора: $(if (Test-Admin) { 'есть' } else { 'НЕТ' })."
    $r = Get-Release $WwwDir
    if ($r) { Say "Сайт установлен в $Root. Установщик: $(if (Test-Release $r) { 'в порядке' } else { 'ПОВРЕЖДЁН, повторите пункт 2' })." }
    else { Say "Сайт ещё не установлен. Поставится в $Root, это пункт 2." }
    $h = Get-HttpsSetup
    if (-not $h) { Say "Службы «$HttpsService» нет. Сначала включите HTTPS в меню «InvestPortfolio - сервер», пункт 4." }
    else {
        Say "Служба HTTPS $(if ((Get-HttpsState) -eq 'Running') { 'работает' } else { 'остановлена' }): $($h.Config)"
        foreach ($name in Get-Neighbours $h) { Say "    $name отвечает: $(if ((Get-HttpCode $name) -in '', '000') { 'нет' } else { 'да' })" }
        $names = Get-SiteNames "$(Read-Text (Join-Path $h.Sites $SiteFileName))"
        if ($Domain -in $names) {
            Say "Сайт подключён. https://$Domain открывается: $(if (Test-SiteOnline) { 'да' } else { 'нет' })."
            Show-Redirects
        } elseif ($names) { Say "Сайт работает по прежнему адресу https://$OldDomain. На https://$Domain его переведёт пункт 2." }
        else { Say 'Сайт к HTTPS не подключён, это пункт 2.' }
    }
    $null = Test-DomainPointsHere
    Say ("Свободно на диске: {0:N1} ГБ, сайту нужно меньше 1 ГБ." -f (Get-FreeGb))
    return 0
}

function Invoke-Install {
    if (-not (Test-Rights)) { return 1 }
    # Сначала адрес: пока он не готов, на сервере ничего не меняется.
    if (-not (Test-DomainPointsHere)) { Say 'Ничего не изменено, всё работает как раньше.'; return 1 }
    if ($PackageDir -ieq $Root) { Say 'Это меню уже установленного сайта: файлы не меняю, проверяю подключение.' }
    elseif (-not (Copy-Site)) { return 1 }
    if (-not (Connect-Site)) { return 1 }
    Show-Redirects
    Say "ГОТОВО: сайт открывается по адресу https://$Domain"
    Say 'Проверьте его с телефона. Распакованную папку архива можно удалить.'
    return 0
}

function Invoke-Remove {
    if (-not (Test-Rights)) { return 1 }
    $h = Get-HttpsSetup
    $names = if ($h) { Get-SiteNames "$(Read-Text (Join-Path $h.Sites $SiteFileName))" }
    if (-not $names) { Say 'Сайт и так не подключён к интернету.'; return 0 }
    if (-not (Set-CaddySite $h $null)) { return 1 }
    Say "ГОТОВО: сайт больше не открывается ($($names -join ', ')). Файлы остались в $Root. Вернуть сайт - пункт 2."
    return 0
}

function Invoke-Errors {
    $h = Get-HttpsSetup
    $lines = @()
    $ours = ($Domain, $OldDomain | ForEach-Object { [regex]::Escape($_) }) -join '|'   # www входит в $Domain
    if ($h -and (Test-Path $h.Log)) {
        $lines = @(Get-Content $h.Log -Tail 2000 -Encoding UTF8 | Where-Object { $_ -match '"level":"(error|warn)"' -and $_ -match $ours } | Select-Object -Last 8)
    }
    if ($lines.Count -eq 0) { Say 'Ошибок сайта в журнале Caddy нет.' }
    else { Say 'Последние ошибки сайта в журнале Caddy:'; foreach ($line in $lines) { Say "    $line" } }
    return 0
}

function Invoke-Action([string] $Name) {
    $script:Report.Clear()
    $code = 1
    $failure = $null
    try {
        switch ($Name) {
            'check' { $code = Invoke-Check }
            'install' { $code = Invoke-Install }
            'remove' { $code = Invoke-Remove }
            'errors' { $code = Invoke-Errors }
            default { Say "Неизвестное действие: $Name" }
        }
    } catch {
        Say "Ошибка: $($_.Exception.Message)"
        Say 'Покажите этот отчёт разработчику.'
        $failure = "$($_.Exception.Message) $($_.ScriptStackTrace)" -replace '\s+', ' '
    }
    Write-Log "$Name, код ${code}: $($script:Report -join ' | ')"
    if ($failure) { Write-Log $failure 'ERROR' }
    Save-Report $Name
    return $code
}

$Root = Find-Root
$WwwDir = Join-Path $Root 'www'
$LogDir = Join-Path $Root 'logs'
# При подключении точкой (проверки) ничего не выполняется.
if ($MyInvocation.InvocationName -ne '.') { exit (Invoke-Action $Action) }
