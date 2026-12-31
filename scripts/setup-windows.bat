@echo off
setlocal

set "SCRIPT_DIR=%~dp0"
set "ANVIL_ROOT=%SCRIPT_DIR%.."
set "ANVIL_DIR=%USERPROFILE%\.anvil"
set "ANVIL_BIN=%ANVIL_DIR%\bin"
set "ANVIL_CONFIG=%ANVIL_DIR%\config.toml"
set "ANVIL_CMD=%ANVIL_BIN%\anvil.cmd"

if not exist "%ANVIL_DIR%" (
    mkdir "%ANVIL_DIR%"
    echo Created folder: %ANVIL_DIR%
) else (
    echo Folder already exists: %ANVIL_DIR%
)

if not exist "%ANVIL_BIN%" (
    mkdir "%ANVIL_BIN%"
)

> "%ANVIL_CMD%" (
    echo @echo off
    echo bun "%ANVIL_ROOT%\src\index.ts" %%*
)
echo Created launcher: %ANVIL_CMD%

rem Add %USERPROFILE%\.anvil\bin to the User PATH if missing.
powershell -NoProfile -Command "$p=[Environment]::GetEnvironmentVariable('Path','User'); if ($p -notlike '*%ANVIL_BIN%*') { [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';%ANVIL_BIN%'), 'User'); Write-Host 'Added to User PATH: %ANVIL_BIN% (reopen terminal to use anvil)' } else { Write-Host 'Already in User PATH: %ANVIL_BIN%' }"

if exist "%ANVIL_CONFIG%" (
    echo Config already exists: %ANVIL_CONFIG%
    echo Skipping overwrite so your existing settings stay safe.
) else (
    > "%ANVIL_CONFIG%" (
        echo [provider]
        echo kind = "openai"
        echo base_url = "http://127.0.0.1:8000/v1"
        echo model = "your-model-id"
        echo api_key = "your-key-here"
        echo.
        echo [permissions]
        echo mode = "default"
    )
    echo Created config file: %ANVIL_CONFIG%
)

echo.
echo Opening config in Notepad so you can update base_url, model, and api_key...
start "" notepad "%ANVIL_CONFIG%"

endlocal
