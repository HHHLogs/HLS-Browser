@echo off
chcp 65001 >nul
setlocal
title HLS Browser - подпись

rem =============================================================================
rem  Меню подписи HLS Browser. Запускается двойным щелчком на компьютере, где
rem  есть сертификат подписи программ. Ничего набирать руками не нужно.
rem
rem  Лежит в архиве HLS-Sign.zip, который собирает run.bat на основном
rem  компьютере, пункт 9.
rem
rem  ПРАВИЛА ФАЙЛА: переводы строк CRLF, кодировка UTF-8 БЕЗ метки ^(BOM^),
rem  комментарии только через rem, блоков в скобках нет, каждое действие
rem  заканчивается итогом, паузой и возвратом в меню.
rem
rem  Всю работу делает помощник scripts\sign.ps1.
rem =============================================================================

set "HELPER=%~dp0scripts\sign.ps1"
set "PSRUN=powershell -NoProfile -ExecutionPolicy Bypass -File"
set "CHOICE=%SystemRoot%\System32\choice.exe"

if not exist "%HELPER%" goto err_no_helper

:menu
cls
echo.
echo  ==============================================================
echo     HLS BROWSER - ПОДПИСЬ
echo  ==============================================================
echo.
echo     1   Подписать программу и собрать установщик
echo     2   Проверить, что уже подписано
echo.
echo     0   Выход
echo.
echo  --------------------------------------------------------------
"%CHOICE%" /c 120 /n /m "  Нажмите цифру нужного пункта: "
if errorlevel 3 goto do_exit
if errorlevel 2 goto do_check
if errorlevel 1 goto do_sign
goto menu

:do_sign
call :header "ПОДПИСЬ И СБОРКА УСТАНОВЩИКА"
%PSRUN% "%HELPER%" -Action sign
goto back

:do_check
call :header "ЧТО УЖЕ ПОДПИСАНО"
%PSRUN% "%HELPER%" -Action check
goto back

:err_no_helper
echo.
echo  Рядом с sign.bat нет папки scripts с помощником.
echo  Что делать: распакуйте архив HLS-Sign.zip целиком
echo  ^(правый щелчок - «Извлечь все»^) и запустите sign.bat из распакованной папки.
echo.
pause
endlocal
exit /b 1

:header
cls
echo.
echo  ==============================================================
echo     %~1
echo  ==============================================================
echo.
exit /b 0

:back
echo.
echo  --------------------------------------------------------------
pause
goto menu

:do_exit
endlocal
exit /b 0
