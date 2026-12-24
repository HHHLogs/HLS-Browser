@echo off
chcp 65001 >nul
setlocal
title Сайт HLS Browser - сервер

rem =============================================================================
rem  Меню сайта HLS Browser на сервере Windows. Запускается двойным щелчком.
rem  Ничего набирать руками не нужно: выбор по цифре.
rem
rem  Лежит в архивах HLS-Site-server.zip и HLS-Site-update.zip, их собирает
rem  run.bat на основном компьютере. После установки копия меню живёт в папке сайта, на рабочем
rem  столе - ярлык «Сайт HLS Browser - сервер».
rem
rem  ПРАВИЛА ФАЙЛА:
rem    - переводы строк CRLF, кодировка UTF-8 БЕЗ метки ^(BOM^);
rem    - комментарии только через rem, не через два двоеточия;
rem    - скобки в тексте echo экранируются;
rem    - блоков в скобках нет вовсе: только переходы goto;
rem    - каждое действие заканчивается понятным итогом, паузой и возвратом в меню.
rem
rem  Всю работу делает помощник scripts\server-setup.ps1.
rem =============================================================================

set "SETUP=%~dp0scripts\server-setup.ps1"
set "PSRUN=powershell -NoProfile -ExecutionPolicy Bypass -File"
set "CHOICE=%SystemRoot%\System32\choice.exe"

if not exist "%SETUP%" goto err_no_setup

rem Папка сайта и настройка HTTPS - только с правами администратора.
"%SystemRoot%\System32\fltmc.exe" >nul 2>&1
if errorlevel 1 goto elevate

:menu
cls
echo.
echo  ==============================================================
echo     САЙТ HLS BROWSER - СЕРВЕР
echo  ==============================================================
echo.
echo     1   Проверить сервер: что есть и чего не хватает
echo     2   Установить или обновить сайт https://hlsbrowser.site
echo     3   Убрать сайт из интернета
echo     4   Показать последние ошибки
echo.
echo     0   Выход
echo.
echo  --------------------------------------------------------------
"%CHOICE%" /c 12340 /n /m "  Нажмите цифру нужного пункта: "
if errorlevel 5 goto do_exit
if errorlevel 4 goto do_errors
if errorlevel 3 goto do_remove
if errorlevel 2 goto do_install
if errorlevel 1 goto do_check
goto menu

:do_check
call :header "ПРОВЕРКА СЕРВЕРА"
echo  Собираю сведения о сервере, это до минуты. Ничего не меняю.
echo.
%PSRUN% "%SETUP%" -Action check
goto back

:do_install
call :header "УСТАНОВКА ИЛИ ОБНОВЛЕНИЕ САЙТА"
echo  Копирую сайт и подключаю его к защищённому входу HTTPS, который
echo  уже работает у InvestPortfolio. Это 1-3 минуты, окно не закрывайте.
echo.
echo  При первой установке и при смене адреса другие сайты этого
echo  сервера на несколько секунд перестанут отвечать, при смене
echo  адреса - дважды. При обновлении браузера они не прерываются.
echo.
%PSRUN% "%SETUP%" -Action install
goto back

:do_remove
call :header "УБРАТЬ САЙТ ИЗ ИНТЕРНЕТА"
echo  Сайт перестанет открываться, его файлы останутся на сервере.
echo  Вернуть его можно пунктом 2. Другие сайты на несколько секунд
echo  перестанут отвечать, потом заработают как раньше.
echo.
"%CHOICE%" /c 10 /n /m "  Убрать сайт? 1 - да, 0 - нет: "
if errorlevel 2 goto menu
echo.
%PSRUN% "%SETUP%" -Action remove
goto back

:do_errors
call :header "ПОСЛЕДНИЕ ОШИБКИ"
%PSRUN% "%SETUP%" -Action errors
goto back

rem =============================================================================
rem  Права администратора: Windows спрашивает разрешение и открывает меню заново.
rem =============================================================================
:elevate
if /i "%~1"=="elevated" goto err_no_admin
echo.
echo  Для настройки сервера нужны права администратора.
echo  Windows сейчас спросит разрешение - нажмите «Да».
echo  Меню откроется в новом окне, это окно закроется.
echo.
set "HLS_SELF=%~f0"
powershell -NoProfile -Command "try { Start-Process -FilePath $env:HLS_SELF -ArgumentList 'elevated' -Verb RunAs -ErrorAction Stop; exit 0 } catch { exit 1 }"
if errorlevel 1 goto err_elevate_declined
endlocal
exit /b 0

:err_elevate_declined
echo  Разрешение не получено - без прав администратора сервер не настроить.
echo  Что делать: запустите server.bat ещё раз и нажмите «Да».
echo.
pause
endlocal
exit /b 1

:err_no_admin
echo.
echo  Меню запущено, но прав администратора у него нет.
echo  Что делать: войдите на сервер под учётной записью администратора
echo  ^(обычно Administrator^) и запустите server.bat снова.
echo.
pause
endlocal
exit /b 1

:err_no_setup
echo.
echo  Рядом с server.bat нет папки scripts с помощником.
echo  Что делать: распакуйте архив сайта целиком
echo  ^(правый щелчок - «Извлечь все»^) и запустите server.bat из распакованной папки.
echo.
pause
endlocal
exit /b 1

rem =============================================================================
rem  Общее
rem =============================================================================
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
