"""The public shell must not open, expose or modify any legacy server data."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from fastapi.testclient import TestClient
from app.main import app


class AccountlessTests(unittest.TestCase):
    def test_public_shell_and_config_without_session(self):
        with TestClient(app) as client:
            for path in ('/', '/api/config', '/healthz'):
                response = client.get(path)
                self.assertEqual(response.status_code, 200)
                self.assertNotIn('set-cookie', response.headers)
                self.assertEqual(response.headers['X-Frame-Options'], 'DENY')
            self.assertFalse(client.get('/api/config').json()['account_required'])
            self.assertNotIn('id="login-form"', client.get('/').text)
            self.assertIn('id="workspace-select"', client.get('/').text)

    def test_account_and_collection_endpoints_retired_even_with_old_cookie(self):
        with TestClient(app) as client:
            client.cookies.set('vault_session', 'synthetic-expired-session')
            for path in ('/api/login', '/api/me', '/api/users', '/api/password', '/api/logout',
                         '/api/jobs', '/api/jobs/fixture', '/api/library', '/api/files/fixture', '/api/connection'):
                for method in ('GET', 'POST', 'DELETE'):
                    with self.subTest(path=path, method=method):
                        response = client.request(method, path)
                        self.assertEqual(response.status_code, 410)
                        self.assertEqual(response.headers['cache-control'], 'no-store')
                        self.assertNotIn('set-cookie', response.headers)

    def test_startup_never_reads_or_changes_legacy_data_and_needs_no_data_directory(self):
        with tempfile.TemporaryDirectory(prefix='shiying-history-') as tmp:
            data = Path(tmp) / 'legacy'
            data.mkdir()
            files = {'vault.sqlite3': b'not a database: startup must never open it',
                     'encryption.key': b'synthetic-fixture', 'jobs/fixture.txt': b'preserved media'}
            for name, content in files.items():
                path = data / name
                path.parent.mkdir(exist_ok=True)
                path.write_bytes(content)
            script = ('from fastapi.testclient import TestClient\nfrom app.main import app\n'
                      'with TestClient(app) as client:\n assert client.get("/api/config").status_code == 200\n')
            env = dict(os.environ, VAULT_DATA=str(data), ADMIN_PASSWORD='')
            result = subprocess.run([sys.executable, '-c', script], env=env, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr.decode())
            self.assertEqual({p.relative_to(data).as_posix(): p.read_bytes() for p in data.rglob('*') if p.is_file()}, files)
            missing = Path(tmp) / 'must-not-create'
            env['VAULT_DATA'] = str(missing)
            result = subprocess.run([sys.executable, '-c', script], env=env, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr.decode())
            self.assertFalse(missing.exists())


if __name__ == '__main__':
    unittest.main()
