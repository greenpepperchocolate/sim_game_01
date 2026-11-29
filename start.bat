@echo off
rem ゲームをローカルサーバーで起動する（data/game.xlsx を自動で読み込むため）
cd /d "%~dp0"
start "" http://localhost:8765/index.html
python tools\serve.py 8765
