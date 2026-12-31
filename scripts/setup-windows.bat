@echo off
setlocal

set "ANVIL_DIR=%USERPROFILE%\.anvil"
set "ANVIL_CONFIG=%ANVIL_DIR%\config.toml"

if not exist "%ANVIL_DIR%" (
    mkdir "%ANVIL_DIR%"
    echo Created folder: %ANVIL_DIR%
) else (
    echo Folder already exists: %ANVIL_DIR%
)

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
