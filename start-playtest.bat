@echo off
REM Q18 Playtest — 一键启动
REM 用法：双击 start-playtest.bat，浏览器打开后即可游玩
REM 预设：在地址栏加 ?preset=rampOn|clamp20|noRescue 切换开关

echo === Q18 Playtest ===
echo.

REM 检查 Node
where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未找到 Node.js，请先安装 https://nodejs.org/
    pause
    exit /b 1
)

REM 构建
echo [1/3] 构建...
node tools\build.js
if errorlevel 1 (
    echo [错误] 构建失败
    pause
    exit /b 1
)

REM 启动本地服务
echo [2/3] 启动本地服务 (端口 8080)...
echo [3/3] 浏览器打开: http://localhost:8080/dist/M2_play.html?laps=3
echo.
echo 按 Ctrl+C 停止服务
echo.

REM 尝试打开浏览器
start "" "http://localhost:8080/dist/M2_play.html?laps=3"

REM 用 Node 起一个简单的静态文件服务
node -e "const h=require('http'),f=require('fs'),p=require('path'),m={'html':'text/html','js':'text/javascript','css':'text/css','json':'application/json','png':'image/png','jpg':'image/jpeg','svg':'image/svg+xml','woff2':'font/woff2'};h.createServer((q,r)=>{let u=q.url.split('?')[0];if(u==='/') u='/index.html';const fp=p.join('.',u),ext=p.extname(fp).slice(1);f.readFile(fp,(e,d)=>{if(e){r.writeHead(404);r.end('Not found');return;}r.writeHead(200,{'Content-Type':m[ext]||'application/octet-stream'});r.end(d);});}).listen(8080,()=>console.log('Serving on http://localhost:8080'));"
