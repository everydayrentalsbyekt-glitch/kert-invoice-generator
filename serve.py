"""Local test server for KERT Invoice Generator (no caching, so changes show on refresh).
Run:  python3 serve.py   then open http://localhost:3011"""
import http.server, socketserver

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

socketserver.ThreadingTCPServer.allow_reuse_address = True
with socketserver.ThreadingTCPServer(('', 3011), NoCache) as s:
    print('KERT Invoice Generator running at http://localhost:3011')
    s.serve_forever()
