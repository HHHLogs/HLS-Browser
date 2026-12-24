# Помощник sign.bat: подпись HLS Browser на компьютере, где есть сертификат подписи программ.
#
# Порядок важен: сначала подписывается сама программа, потом из неё собирается установщик, потом
# подписывается установщик. Иначе внутри подписанного установщика лежала бы программа без подписи.
#
# Подписать можно двумя способами:
#   - сертификат есть в Windows (или на токене): помощник предложит его и подпишет сам;
#   - любой другой способ: помощник покажет файл, дождётся Enter и проверит подпись.
#
# Повторный запуск продолжает с того места, где остановились. Журнал: logs\sign-<день>.log.
param([string] $Action)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$KitDir = Split-Path -Parent $PSScriptRoot
$ProgramFile = Join-Path $KitDir 'release\HLS Browser-win32-x64\HLS Browser.exe'
$SetupFile = Join-Path $KitDir 'release\HLS-Browser-Setup-x64.exe'
$TimeServer = 'http://timestamp.digicert.com'

# =============================================================================
#  Тонкая прослойка: сертификаты, подпись, NSIS, проводник, вопросы. В проверках подменяется.
# =============================================================================

function Get-FileSignature([string] $File) { return Get-AuthenticodeSignature -LiteralPath $File }

function Find-Certificates {
    return @(Get-ChildItem Cert:\CurrentUser\My, Cert:\LocalMachine\My -CodeSigningCert -ErrorAction SilentlyContinue |
        Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) } | Sort-Object Thumbprint -Unique)
}
function Get-CertName($Cert) { return $Cert.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) }

# Метка времени хранит подпись действующей и после окончания срока сертификата.
function Set-FileSignature([string] $File, $Cert) {
    $result = Set-AuthenticodeSignature -LiteralPath $File -Certificate $Cert -HashAlgorithm SHA256 -IncludeChain NotRoot -TimestampServer $TimeServer
    if ($result.Status -eq 'NotSigned') { throw $result.StatusMessage }
}

# Возвращает слова NSIS, если установщик не собрался, иначе ничего.
function Invoke-MakeNsis {
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $kit = Get-Kit
        $out = & (Join-Path $KitDir 'nsis\makensis.exe') '/V2' "/DHLSVERSION=$($kit.version)" "/DHLSBUILD=$($kit.build)" (Join-Path $KitDir 'scripts\installer.nsi') 2>&1 | ForEach-Object { "$_" }
    } finally { $ErrorActionPreference = $saved }
    if ($LASTEXITCODE -ne 0) { return "код ${LASTEXITCODE}: $($out -join ' / ')" }
}

function Show-File([string] $File) { Start-Process explorer.exe "/select,`"$File`"" }
function Read-Answer([string] $Prompt) { return "$(Read-Host "  $Prompt")".Trim() }

# =============================================================================
#  Вывод и журнал
# =============================================================================

$script:Report = New-Object System.Collections.Generic.List[string]
$script:Cert = $null       # выбранный сертификат: второй раз не спрашиваем
$script:Manual = $false    # владелец подписывает сам

function Write-Log([string] $Text, [string] $Level = 'INFO') {
    $dir = Join-Path $KitDir 'logs'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $now = Get-Date
    [IO.File]::AppendAllText((Join-Path $dir "sign-$($now.ToString('yyyy-MM-dd')).log"),
        "$($now.ToString('yyyy-MM-dd HH:mm:ss.fff')) $Level $Text`r`n", (New-Object Text.UTF8Encoding $false))
}
function Say([string] $Text, [string] $Level = 'INFO') {
    $script:Report.Add($Text)
    Write-Host "  $Text"
    if ($Text) { Write-Log $Text $Level }
}

# =============================================================================
#  Подпись
# =============================================================================

function Get-Kit { return [IO.File]::ReadAllText((Join-Path $KitDir 'kit.json')) | ConvertFrom-Json }

# Что с подписью файла: Ok и объяснение словами.
function Get-SignState([string] $File) {
    if (-not (Test-Path -LiteralPath $File)) { return [pscustomobject]@{ Ok = $false; Text = 'ещё не собран' } }
    $s = Get-FileSignature $File
    if ("$($s.Status)" -eq 'Valid') {
        $text = "подписан, издатель «$(Get-CertName $s.SignerCertificate)»"
        if (-not $s.TimeStamperCertificate) { $text += '. Внимание: нет метки времени, после окончания сертификата подпись перестанет действовать' }
        return [pscustomobject]@{ Ok = $true; Text = $text }
    }
    $text = switch ("$($s.Status)") {
        'NotSigned' { 'подписи нет' }
        'HashMismatch' { 'файл изменился после подписи, подпишите его ещё раз' }
        default { "подпись есть, но Windows ей не доверяет: $($s.StatusMessage)" }
    }
    return [pscustomobject]@{ Ok = $false; Text = $text }
}

function Select-Certificate {
    $certs = @(Find-Certificates)
    if ($certs.Count -eq 0) { $script:Manual = $true; return }
    Say 'В Windows есть сертификаты для подписи программ:'
    for ($i = 0; $i -lt $certs.Count; $i++) { Say "  $($i + 1) - «$(Get-CertName $certs[$i])», действует до $($certs[$i].NotAfter.ToString('dd.MM.yyyy'))" }
    Say '  0 - подпишу сам, своим способом'
    while ($true) {
        $answer = Read-Answer 'Каким подписать? Введите цифру и нажмите Enter'
        if ($answer -eq '0') { $script:Manual = $true; return }
        $number = 0
        if ([int]::TryParse($answer, [ref] $number) -and $number -ge 1 -and $number -le $certs.Count) { $script:Cert = $certs[$number - 1]; return }
        Say 'Такой цифры в списке нет.'
    }
}

# Добивается действующей подписи. $false - владелец прервал.
function Request-Signature([string] $File) {
    $name = Split-Path -Leaf $File
    $state = Get-SignState $File
    if (-not $state.Ok) { Say "${name}: $($state.Text)." }
    while (-not $state.Ok) {
        if (-not $script:Cert -and -not $script:Manual) { Select-Certificate }
        if ($script:Cert) {
            Say "Подписываю $name. Если Windows спросит PIN-код токена, введите его."
            try { Set-FileSignature $File $script:Cert } catch {
                Say "Этим сертификатом не получилось: $($_.Exception.Message)" 'ERROR'
                $script:Cert = $null; $script:Manual = $true
            }
        } else {
            Say "ПОДПИШИТЕ ФАЙЛ: $File"
            Say 'Сделайте это так, как обычно подписываете программы. Имя и папку файла не меняйте.'
            Show-File $File
            if ((Read-Answer 'Подписали? Нажмите Enter. Прервать: цифра 0 и Enter') -eq '0') { return $false }
        }
        $state = Get-SignState $File
        if (-not $state.Ok) {
            Say "${name}: $($state.Text)." 'WARN'
            # Подпись поставлена, но не годится: тем же сертификатом выйдет то же самое.
            if ($script:Cert) { $script:Cert = $null; $script:Manual = $true }
        }
    }
    Say "${name}: $($state.Text)."
    return $true
}

function Invoke-Sign {
    if (-not (Test-Path -LiteralPath $ProgramFile)) {
        Say 'Рядом нет папки с программой. Распакуйте архив HLS-Sign.zip целиком: правый щелчок, «Извлечь все».' 'ERROR'
        return 1
    }
    $kit = Get-Kit
    Say "ШАГ 1 из 3. Подпись программы, версия $($kit.version)"
    if (-not (Request-Signature $ProgramFile)) { Say 'Прервано. Запустите пункт 1 ещё раз, когда будете готовы.'; return 1 }

    Say ''
    Say 'ШАГ 2 из 3. Сборка установщика'
    if ((Test-Path -LiteralPath $SetupFile) -and (Get-Item -LiteralPath $SetupFile).LastWriteTime -ge (Get-Item -LiteralPath $ProgramFile).LastWriteTime) {
        Say 'Уже собран.'
    } else {
        Say 'Собираю, это до пяти минут. Окно не закрывайте.'
        $trouble = Invoke-MakeNsis
        if ($trouble) {
            Write-Log $trouble 'ERROR'
            Say "Установщик не собрался. Пришлите разработчику последний файл из папки $(Join-Path $KitDir 'logs')" 'ERROR'
            return 1
        }
        Say 'Собран.'
    }

    Say ''
    Say 'ШАГ 3 из 3. Подпись установщика'
    if (-not (Request-Signature $SetupFile)) { Say 'Прервано. Запустите пункт 1 ещё раз: он продолжит с этого места.'; return 1 }

    Say ''
    Say 'ГОТОВО. Оба файла подписаны.'
    Say "Скопируйте файл $SetupFile"
    Say "на основной компьютер в папку $($kit.returnTo)"
    Show-File $SetupFile
    return 0
}

function Invoke-Check {
    $states = foreach ($file in $ProgramFile, $SetupFile) {
        $state = Get-SignState $file
        Say "$(Split-Path -Leaf $file): $($state.Text)."
        $state.Ok
    }
    return [int]($states -contains $false)
}

function Invoke-Action([string] $Name) {
    $script:Cert = $null; $script:Manual = $false
    try {
        switch ($Name) {
            'sign' { return Invoke-Sign }
            'check' { return Invoke-Check }
            default { throw "Неизвестное действие «$Name»" }
        }
    } catch {
        Write-Log "$($_.Exception)`r`n$($_.ScriptStackTrace)" 'ERROR'
        Say "НЕ ПОЛУЧИЛОСЬ: $($_.Exception.Message)" 'ERROR'
        Say "Подробности для разработчика лежат в папке $(Join-Path $KitDir 'logs')"
        return 1
    }
}

if ($Action) { exit (Invoke-Action $Action) }
