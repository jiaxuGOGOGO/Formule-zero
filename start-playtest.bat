@echo off
chcp 65001 >nul 2>nul
cd /d "%~dp0"

echo ==============================
echo   Q18 Playtest
echo ==============================
echo.

REM 检查 Node
where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未找到 Node.js
    echo 请先安装: https://nodejs.org/
    echo.
    pause
    exit /b 1
)

REM 构建
echo [1/2] 构建中...
call node tools\build.js
if errorlevel 1 (
    echo.
    echo [错误] 构建失败
    pause
    exit /b 1
)
echo       构建完成
echo.

REM 启动本地服务（先启动服务，延迟后再开浏览器）
echo [2/2] 启动本地服务 (端口 8080)...
echo.
echo   游戏地址: http://localhost:8080/dist/M2_play.html?laps=3
echo   按 Ctrl+C 停止服务
echo.

REM 延迟 1 秒后打开浏览器（给服务启动时间）
start /b cmd /c "timeout /t 2 /nobreak >nul & start "" http://localhost:8080/dist/M2_play.html?laps=3"

REM 启动静态文件服务（阻塞，窗口保持打开）
node -e "const h=require('http'),f=require('fs'),p=require('path');const m={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',png:'image/png',jpg:'image/jpeg',gif:'image/gif',svg:'image/svg+xml',woff2:'font/woff2',woff:'font/woff',ttf:'font/ttf',ico:'image/x-icon',mp3:'audio/mpeg',ogg:'audio/ogg',wav:'audio/wav'};const srv=h.createServer((q,r)=>{let u=decodeURIComponent(q.url.split('?')[0]);if(u==='/')u='/index.html';const fp=p.join('.',u),ext=p.extname(fp).slice(1);f.readFile(fp,(e,d)=>{if(e){r.writeHead(404);r.end('Not found: '+u);return;}r.writeHead(200,{'Content-Type':m[ext]||'application/octet-stream','Cache-Control':'no-cache'});r.end(d);});});srv.on('error',e=>{if(e.code==='EADDRINUSE'){console.log('端口 8080 被占用，尝试 8081...');srv.listen(8081);}else{console.error(e);process.exit(1);}});srv.listen(8080,()=>console.log('Serving on http://localhost:'+srv.address().port));"

echo.
echo 服务已停止。
pause
