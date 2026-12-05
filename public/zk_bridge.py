#!/usr/bin/env python3
"""وسيط محلي بين صفحة النظام وأجهزة البصمة (ZKTeco / FingerTec) وتقويم العطل (ICS).
التثبيت:  pip install pyzk
التشغيل:  python zk_bridge.py
ثم ضع http://127.0.0.1:8765 في خانة وسيط الأجهزة داخل شاشة أجهزة البصمة.
"""
import json
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from zk import ZK

HOST, PORT = '127.0.0.1', 8765


class Handler(BaseHTTPRequestHandler):
    def _send(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def _ics(self, target):
        p = urlparse(target)
        if p.scheme != 'https' or p.hostname != 'calendar.google.com':
            return self._send({'ok': False, 'error': 'مسموح فقط بروابط https://calendar.google.com'}, 400)
        try:
            with urllib.request.urlopen(target, timeout=20) as r:
                self._send({'ok': True, 'text': r.read().decode('utf-8', 'replace')})
        except Exception as e:
            self._send({'ok': False, 'error': str(e)})

    def do_GET(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == '/ics':
            return self._ics(q.get('url', ''))
        if u.path == '/ping' and not q.get('ip'):
            return self._send({'ok': True, 'service': 'zk_bridge'})
        if u.path not in ('/ping', '/attendance') or not q.get('ip'):
            return self._send({'ok': False, 'error': 'طلب غير صالح'}, 400)
        conn = None
        try:
            conn = ZK(q['ip'], port=int(q.get('port', 4370)), timeout=10, ommit_ping=True).connect()
            if u.path == '/ping':
                return self._send({'ok': True, 'name': conn.get_device_name(), 'serial': conn.get_serialnumber()})
            since = q.get('since', '')
            rows = [
                {'user_id': str(a.user_id), 'time': a.timestamp.strftime('%Y-%m-%d %H:%M:%S')}
                for a in conn.get_attendance()
            ]
            if since:
                rows = [r for r in rows if r['time'] >= since]
            self._send({'ok': True, 'count': len(rows), 'punches': rows})
        except Exception as e:
            self._send({'ok': False, 'error': str(e)})
        finally:
            if conn:
                try:
                    conn.disconnect()
                except Exception:
                    pass

    def log_message(self, *a):
        pass


if __name__ == '__main__':
    print(f'ZK bridge يعمل على http://{HOST}:{PORT}')
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
