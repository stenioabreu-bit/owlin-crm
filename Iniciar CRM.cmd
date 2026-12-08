@echo off
rem Atalho para ligar o CRM Owlin Digital: de dois cliques neste arquivo.
rem Para desligar, feche a janela que abrir.
chcp 65001 >nul
title CRM Owlin Digital
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   O Node.js nao esta instalado neste computador.
  echo   Instale a versao LTS em https://nodejs.org e abra este atalho de novo.
  echo.
  pause
  exit /b 1
)

node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if errorlevel 1 (
  echo.
  echo   A versao do Node.js deste computador e antiga demais para o CRM.
  echo   Instale a versao LTS mais nova em https://nodejs.org e abra este atalho de novo.
  echo.
  pause
  exit /b 1
)

node --disable-warning=ExperimentalWarning scripts\iniciar.js
if %errorlevel%==3 (
  node -e "setTimeout(() => {}, 5000)"
  exit /b 0
)
echo.
echo   O CRM foi desligado. Se apareceu um erro acima, tire uma foto da tela e envie ao responsavel.
echo.
pause
