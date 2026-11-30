import asyncio
import io
import secrets
import sqlite3
import time
import uuid
import zipfile
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, Request, HTTPException, Depends
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from . import config, db
from .security import (require_user, require_admin, valid_username, password_hash, verify_password,
                       token_hash, same_origin)

login_attempts = {}


@asynccontextmanager
async def lifespan(app):
    db.init()
    # Douyin authentication belongs to each user's browser profile, never this server.
    db.execute('DELETE FROM connections')
    (config.DATA / 'encryption.key').unlink(missing_ok=True)
    if not db.query('SELECT id FROM users LIMIT 1'):
        if len(config.ADMIN_PASSWORD) < 10 or config.ADMIN_PASSWORD.startswith(('change', 'replace')):
            raise RuntimeError('首次启动请在 .env 设置 ADMIN_PASSWORD（至少 10 位），或运行 scripts/setup_env.py')
        db.execute('INSERT INTO users(id,username,password,role,created) VALUES(?,?,?,?,?)',
                   (uuid.uuid4().hex, valid_username(config.ADMIN_USER), password_hash(config.ADMIN_PASSWORD), 'admin', time.time()))
    db.execute('UPDATE jobs SET status="cancelled",message="服务器采集已停用；请在本机浏览器重新创建任务" '
               'WHERE status IN ("queued","discovering","downloading")')
    yield


app = FastAPI(title='拾映 · 抖音内容库', version='1.0.0', lifespan=lifespan,
              docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware('http')
async def protect(request: Request, call_next):
    def secure(response):
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'no-referrer'
        response.headers['X-Frame-Options'] = 'DENY'
        response.headers['Content-Security-Policy'] = "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
        if request.url.path.startswith('/api/'):
            response.headers['Cache-Control'] = 'no-store'
        return response

    path = request.url.path
    if (path == '/api/jobs' or path.startswith('/api/jobs/') or path == '/api/library' or
            path.startswith('/api/files/') or path == '/api/connection' or path.startswith('/api/connection/')):
        return secure(JSONResponse({'detail': '采集和媒体文件已改为由本机浏览器扩展处理'}, status_code=410))
    if request.method in ('POST', 'PUT', 'PATCH', 'DELETE'):
        if not same_origin(request):
            return secure(JSONResponse({'detail': '请求来源不匹配，请使用配置的站点地址'}, status_code=403))
        try:
            if int(request.headers.get('content-length', 0)) > 262144:
                return secure(JSONResponse({'detail': '请求内容过大'}, status_code=413))
        except ValueError:
            return secure(JSONResponse({'detail': '无效请求'}, status_code=400))
        # Bound chunked bodies too, before Pydantic reads the request.
        if request.method != 'DELETE':
            body = bytearray()
            async for chunk in request.stream():
                body.extend(chunk)
                if len(body) > 262144:
                    return secure(JSONResponse({'detail': '请求内容过大'}, status_code=413))
            request._body = bytes(body)
    return secure(await call_next(request))


@app.exception_handler(ValueError)
async def validation_error(request, error):
    return JSONResponse({'detail': str(error)[:300]}, status_code=400)


class Credentials(BaseModel):
    username: str = Field(min_length=2, max_length=40)
    password: str = Field(min_length=1, max_length=256)


@app.get('/healthz')
def health():
    return {'status': 'ok', 'version': '1.0.0'}


@app.post('/api/login')
async def login(body: Credentials, request: Request):
    now = time.time()
    key = (request.client.host, body.username)
    for k in list(login_attempts):
        if not login_attempts[k] or login_attempts[k][-1] < now - 300:
            login_attempts.pop(k, None)
    if len(login_attempts) > 10000:
        raise HTTPException(429, '请求过多，请稍后再试')
    attempts = [t for t in login_attempts.get(key, []) if t > now - 300]
    if len(attempts) >= 8:
        raise HTTPException(429, '尝试次数过多，请 5 分钟后重试')
    login_attempts[key] = attempts + [now]
    row = db.query('SELECT * FROM users WHERE username=?', (body.username,), one=True)
    if not row or not await asyncio.to_thread(verify_password, body.password, row['password']):
        raise HTTPException(401, '用户名或密码不正确')
    login_attempts.pop(key, None)
    token = secrets.token_urlsafe(32)
    db.execute('DELETE FROM sessions WHERE expires<?', (now,))
    db.execute('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)',
               (token_hash(token), row['id'], now + config.SESSION_SECONDS))
    response = JSONResponse({'username': row['username'], 'role': row['role']})
    response.set_cookie('vault_session', token, httponly=True, secure=config.SECURE_COOKIE,
                        samesite='strict', max_age=config.SESSION_SECONDS)
    return response


@app.post('/api/logout')
def logout(request: Request):
    db.execute('DELETE FROM sessions WHERE token=?', (token_hash(request.cookies.get('vault_session', '')),))
    response = JSONResponse({'ok': True})
    response.delete_cookie('vault_session')
    return response


@app.get('/api/me')
def me(user=Depends(require_user)):
    return {**user, 'max_items': config.MAX_ITEMS}


@app.get('/api/users')
def users(admin=Depends(require_admin)):
    return db.query('SELECT id,username,role,created FROM users ORDER BY created')


@app.post('/api/users', status_code=201)
def create_user(body: Credentials, admin=Depends(require_admin)):
    try:
        db.execute('INSERT INTO users(id,username,password,role,created) VALUES(?,?,?,?,?)',
                   (uuid.uuid4().hex, valid_username(body.username), password_hash(body.password), 'member', time.time()))
    except sqlite3.IntegrityError:
        raise HTTPException(409, '用户名已存在')
    return {'ok': True}


class PasswordChange(BaseModel):
    old_password: str = Field(max_length=256)
    new_password: str = Field(min_length=10, max_length=256)


@app.post('/api/password')
def change_password(body: PasswordChange, user=Depends(require_user)):
    row = db.query('SELECT password FROM users WHERE id=?', (user['id'],), one=True)
    if not verify_password(body.old_password, row['password']):
        raise HTTPException(400, '当前密码不正确')
    with db.connection() as c:
        c.execute('UPDATE users SET password=? WHERE id=?', (password_hash(body.new_password), user['id']))
        c.execute('DELETE FROM sessions WHERE user_id=?', (user['id'],))
    return {'ok': True}


app.mount('/static', StaticFiles(directory=config.ROOT / 'static'), name='static')


@app.get('/')
def index():
    return FileResponse(config.ROOT / 'static' / 'index.html')


@app.get('/extension.zip')
def extension_archive():
    root = config.ROOT.parent / 'browser-extension'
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
