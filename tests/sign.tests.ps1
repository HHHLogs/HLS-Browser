# Проверки помощника подписи deploy\sign\scripts\sign.ps1. Запускает tests/sign-package.test.cjs.
# Сертификаты, подпись, NSIS и вопросы подменены, всё идёт во временной папке.
param([Parameter(Mandatory = $true)] [string] $Script)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
. $Script

$temp = Join-Path ([IO.Path]::GetTempPath()) ('hls-sign-' + [Guid]::NewGuid().ToString('N'))
$script:Failed = 0
function Write-Host { }   # вывод меню в проверках не нужен
function Equal($Actual, $Expected, $What) {
    if ("$Actual" -cne "$Expected") { throw "${What}: ожидалось «$Expected», получено «$Actual»" }
}
function Yes($Value, $What) { if (-not $Value) { throw $What } }
function Said($Text) { Yes (($script:Report -join "`n") -match $Text) "нет сообщения «$Text»: $($script:Report -join ' | ')" }
function Silent($Text) { Yes (-not (($script:Report -join "`n") -match $Text)) "лишнее сообщение «$Text»" }

# --- подмены тонкой прослойки. Подпись - слово «signed» в конце файла.
function New-Cert([string] $Name) { [pscustomobject]@{ Name = $Name; NotAfter = [datetime]'2027-05-01' } }
function Get-CertName($Cert) { $Cert.Name }
function Get-FileSignature([string] $File) {
    $text = [IO.File]::ReadAllText($File)
    $status = if ($script:Status) { $script:Status } elseif ($text.EndsWith('signed')) { 'Valid' } else { 'NotSigned' }
    $cert = if ($status -eq 'NotSigned') { $null } else { New-Cert 'Издатель' }
    [pscustomobject]@{ Status = $status; StatusMessage = 'слова Windows'; SignerCertificate = $cert; TimeStamperCertificate = $script:Stamp }
}
function Find-Certificates { $script:Certs }
function Set-FileSignature([string] $File, $Cert) {
    $script:Used += "$($Cert.Name):$(Split-Path -Leaf $File);"
    if ($script:SignFails) { throw 'токен не вставлен' }
    Sign $File
}
function Invoke-MakeNsis { $script:Builds++; if ($script:BuildFails) { return 'строка ошибки NSIS' }; [IO.File]::WriteAllText($SetupFile, "installer of [$([IO.File]::ReadAllText($ProgramFile))]") }
function Show-File([string] $File) { $script:Shown += (Split-Path -Leaf $File) + ';' }
function Read-Answer([string] $Prompt) {
    if ($script:Answers.Count -eq 0) { throw "лишний вопрос: $Prompt" }
    $next = $script:Answers[0]; $script:Answers = @($script:Answers | Select-Object -Skip 1)
    if ($next -is [scriptblock]) { & $next; return '' }
    return $next
}
function Sign([string] $File) { [IO.File]::AppendAllText($File, ' signed') }
$signProgram = { Sign $ProgramFile }
$signSetup = { Sign $SetupFile }

function New-World {
    if (Test-Path $temp) { Remove-Item -Recurse -Force $temp }
    $script:KitDir = $temp
    $script:ProgramFile = Join-Path $temp 'release\HLS Browser-win32-x64\HLS Browser.exe'
    $script:SetupFile = Join-Path $temp 'release\HLS-Browser-Setup-x64.exe'
    New-Item -ItemType Directory -Force (Split-Path -Parent $ProgramFile) | Out-Null
    [IO.File]::WriteAllText($ProgramFile, 'program')
    [IO.File]::WriteAllText((Join-Path $temp 'kit.json'), '{"version":"0.1.7-alpha","returnTo":"D:\\repos\\HLS-Browser\\release"}')
    $script:Certs = @(); $script:Cert = $null; $script:Used = ''; $script:Shown = ''; $script:Status = $null
    $script:Stamp = 'метка'; $script:SignFails = $false; $script:Builds = 0; $script:BuildFails = $false; $script:Answers = @()
    $script:Report = New-Object System.Collections.Generic.List[string]
}
function Check([string] $Name, [scriptblock] $Body) {
    try { New-World; & $Body; [Console]::WriteLine("ok - $Name") }
    catch { $script:Failed++; [Console]::WriteLine("not ok - ${Name}: $($_.Exception.Message) ($($_.InvocationInfo.ScriptLineNumber))") }
}

Check 'владелец подписывает сам: программа, сборка, установщик' {
    $script:Answers = @($signProgram, $signSetup)
    Equal (Invoke-Action 'sign') 0 'итог'
    Equal ([IO.File]::ReadAllText($SetupFile)) 'installer of [program signed] signed' 'в установщике подписанная программа'
    Equal $Builds 1 'сборок'
    Equal $Shown 'HLS Browser.exe;HLS-Browser-Setup-x64.exe;HLS-Browser-Setup-x64.exe;' 'какие файлы показаны'
    Said 'ГОТОВО'
    Said '0\.1\.7-alpha'
    Said 'D:\\repos\\HLS-Browser\\release'
    Said 'Издатель'
}
Check 'сертификат из Windows подписывает оба файла после одного вопроса' {
    $script:Certs = @((New-Cert 'Первый'), (New-Cert 'Второй'))
    $script:Answers = @('2')
    Equal (Invoke-Action 'sign') 0 'итог'
    Equal $Used 'Второй:HLS Browser.exe;Второй:HLS-Browser-Setup-x64.exe;' 'чем подписано'
    Said '1 - «Первый», действует до 01\.05\.2027'
}
Check 'непонятный номер сертификата переспрашивается' {
    $script:Certs = @((New-Cert 'Первый'))
    $script:Answers = @('7', 'да', '1')
    Equal (Invoke-Action 'sign') 0 'итог'
    Equal $Used 'Первый:HLS Browser.exe;Первый:HLS-Browser-Setup-x64.exe;' 'чем подписано'
}
Check 'сертификат есть, но владелец подписывает сам' {
    $script:Certs = @((New-Cert 'Чужой'))
    $script:Answers = @('0', $signProgram, $signSetup)
    Equal (Invoke-Action 'sign') 0 'итог'
    Equal $Used '' 'чужой сертификат не тронут'
}
Check 'сертификат не сработал: можно подписать самому' {
    $script:Certs = @((New-Cert 'Токен')); $script:SignFails = $true
    $script:Answers = @('1', $signProgram, $signSetup)
    Equal (Invoke-Action 'sign') 0 'итог'
    Equal $Used 'Токен:HLS Browser.exe;' 'второй раз не пробуем'
    Said 'токен не вставлен'
}
Check 'нажали Enter, не подписав: просьба повторяется' {
    $script:Answers = @('', $signProgram, $signSetup)
    Equal (Invoke-Action 'sign') 0 'итог'
    Said 'подписи нет'
}
Check 'прервали: установщик не собирается' {
    $script:Answers = @('0')
    Equal (Invoke-Action 'sign') 1 'итог'
    Equal $Builds 0 'сборок'
    Said 'Прервано'
    Silent 'ГОТОВО'
}
Check 'прервали на установщике: готовым он не назван' {
    $script:Answers = @($signProgram, '0')
    Equal (Invoke-Action 'sign') 1 'итог'
    Silent 'ГОТОВО'
}
Check 'повторный запуск продолжает с того же места' {
    $script:Answers = @($signProgram, '0')
    $null = Invoke-Action 'sign'
    $script:Answers = @($signSetup)
    Equal (Invoke-Action 'sign') 0 'итог'
    Equal $Builds 1 'установщик не пересобран'
    Equal (Invoke-Action 'sign') 0 'всё уже готово, вопросов нет'
}
Check 'установщик старше программы собирается заново' {
    Sign $ProgramFile
    [IO.File]::WriteAllText($SetupFile, 'old signed')
    [IO.File]::SetLastWriteTime($SetupFile, (Get-Date).AddHours(-1))
    $script:Answers = @($signSetup)
    Equal (Invoke-Action 'sign') 0 'итог'
    Equal $Builds 1 'сборок'
}
Check 'сборка не удалась: ошибка словами, строки NSIS в журнале' {
    Sign $ProgramFile
    $script:BuildFails = $true
    Equal (Invoke-Action 'sign') 1 'итог'
    Said 'Установщик не собрался'
    $log = Get-ChildItem (Join-Path $KitDir 'logs') -Filter 'sign-*.log'
    $text = [IO.File]::ReadAllText($log.FullName)
    Yes ($text -match '(?m)^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} ERROR ') 'ошибка в журнале'
    Yes ($text -match 'строка ошибки NSIS') 'слова NSIS в журнале'
}
Check 'подпись, которой Windows не доверяет, не проходит' {
    $script:Status = 'UnknownError'
    $script:Answers = @('0')
    Equal (Invoke-Action 'sign') 1 'итог'
    Said 'не доверяет.*слова Windows'
    $script:Status = 'HashMismatch'
    $script:Answers = @('0')
    Equal (Invoke-Action 'sign') 1 'итог'
    Said 'изменился после подписи'
}
Check 'без метки времени есть предупреждение' {
    $script:Stamp = $null
    $script:Answers = @($signProgram, $signSetup)
    Equal (Invoke-Action 'sign') 0 'итог'
    Said 'нет метки времени'
}
Check 'проверка ничего не меняет' {
    Equal (Invoke-Action 'check') 1 'не готово'
    Said 'HLS Browser\.exe: подписи нет'
    Said 'HLS-Browser-Setup-x64\.exe: ещё не собран'
    Sign $ProgramFile
    [IO.File]::WriteAllText($SetupFile, 'installer signed')
    Equal (Invoke-Action 'check') 0 'готово'
    Said 'HLS-Browser-Setup-x64\.exe: подписан, издатель «Издатель»'
    Equal $Builds 0 'сборок'
}
Check 'архив распакован не целиком' {
    Remove-Item $ProgramFile
    Equal (Invoke-Action 'sign') 1 'итог'
    Said 'Извлечь все'
    Equal (Invoke-Action 'нет такого') 1 'неизвестное действие'
}
if (Test-Path $temp) { Remove-Item -Recurse -Force $temp }
[Console]::WriteLine("failed: $script:Failed")
exit [int]($script:Failed -gt 0)
