@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
start "" http://localhost:3210
node server\index.js
pause
