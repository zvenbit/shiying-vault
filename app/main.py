"""Account-free web shell; collection and history belong to the browser extension."""
import io
import os
import zipfile
from pathlib import Path
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent
VERSION = '1.2.0'
MAX_ITEMS = max(1, min(200, int(os.environ.get('MAX_ITEMS', '200'))))
# Do not import the legacy database/config modules: startup must not create,
# migrate or delete any previous server accounts, connections or media.
app = FastAPI(title='拾映 · 抖音内容库', version=VERSION,
              docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware('http')
async def protect(request: Request, call_next):
    path = request.url.path
    if path.startswith('/api/') and (path != '/api/config' or request.method != 'GET'):
        response = JSONResponse({'detail': '拾映账号及服务器采集已停用，请使用本机扩展 v1.2.0 或更新版本'}, status_code=410)
    else:
        response = await call_next(request)
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'no-referrer'
    response.headers['X-Frame-Options'] = 'DENY'
    response.headers['Content-Security-Policy'] = "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    if path.startswith('/api/') or path == '/':
        response.headers['Cache-Control'] = 'no-store'
    return response


@app.get('/healthz')
def health():
    return {'status': 'ok', 'version': VERSION, 'account_required': False}


@app.get('/api/config')
def web_config():
    return {'max_items': MAX_ITEMS, 'account_required': False, 'minimum_extension_version': VERSION}


app.mount('/static', StaticFiles(directory=ROOT / 'static'), name='static')


@app.get('/')
def index():
    return FileResponse(ROOT / 'static' / 'index.html')


@app.get('/extension.zip')
def extension_archive():
    root = ROOT.parent / 'browser-extension'
    if not root.is_dir():
        raise HTTPException(404, '浏览器扩展暂不可用')
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED) as bundle:
        for path in sorted(root.rglob('*')):
            if path.is_file() and not path.is_symlink():
                bundle.write(path, Path('shiying-extension') / path.relative_to(root))
    return Response(archive.getvalue(), media_type='application/zip',
                    headers={'Content-Disposition': 'attachment; filename="shiying-extension.zip"',
                             'Cache-Control': 'no-store'})
