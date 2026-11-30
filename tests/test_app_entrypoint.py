import unittest

from fastapi import FastAPI

from app.main import app


class AppEntrypointTests(unittest.TestCase):
    def test_main_exposes_fastapi_application(self):
        self.assertIsInstance(app, FastAPI)


if __name__ == '__main__':
    unittest.main()
