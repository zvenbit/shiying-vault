#!/usr/bin/env python3
"""Read-only checks for the account-free web shell; no platform requests."""
import importlib.metadata
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
print('拾映部署检查（免账号版）')
for package in ('fastapi', 'uvicorn'):
    try:
        print(package + ':', importlib.metadata.version(package))
    except importlib.metadata.PackageNotFoundError:
        raise SystemExit(package + ': 未安装')
from app.main import app, web_config
print('服务版本:', app.version)
print('需要拾映账号:', web_config()['account_required'])
for name in ('app/static/index.html', 'browser-extension/manifest.json', 'browser-extension/workspaces.js'):
    if not (root / name).is_file():
        raise SystemExit('缺少文件: ' + name)
print('扩展版本:', json.loads((root / 'browser-extension/manifest.json').read_text())['version'])
print('静态文件检查通过。运行服务后用 /healthz 检查 HTTP，再在用户浏览器验收扩展。')
print('此服务无需账号数据库、Chromium 或 FFmpeg；不会连接抖音或读取旧服务器数据。')
