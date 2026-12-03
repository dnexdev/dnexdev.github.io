#!/usr/bin/env python3
"""One-time helper: authorize the Spotify app and print a refresh token for the Worker.

Usage:
  SPOTIFY_CLIENT_ID=... SPOTIFY_CLIENT_SECRET=... python3 worker/spotify-auth.py

The app's redirect URI must be exactly http://127.0.0.1:8888/callback
"""
import base64
import http.server
import json
import os
import secrets
import sys
import urllib.parse
import urllib.request
import webbrowser

REDIRECT = "http://127.0.0.1:8888/callback"
SCOPES = "user-read-currently-playing user-read-recently-played"

client_id = os.environ.get("SPOTIFY_CLIENT_ID")
client_secret = os.environ.get("SPOTIFY_CLIENT_SECRET")
if not client_id or not client_secret:
    sys.exit("set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET first")

state = secrets.token_urlsafe(16)
auth_url = "https://accounts.spotify.com/authorize?" + urllib.parse.urlencode(
    {"client_id": client_id, "response_type": "code", "redirect_uri": REDIRECT, "scope": SCOPES, "state": state}
)
result = {}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        if query.get("state", [""])[0] != state or "code" not in query:
            self.send_response(400)
            self.end_headers()
            self.wfile.write(b"authorization failed, check the terminal")
            result["error"] = query.get("error", ["state mismatch or missing code"])[0]
            return
        result["code"] = query["code"][0]
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"done, you can close this tab")

    def log_message(self, *args):
        pass


print("Opening Spotify to authorize. If no browser opens, visit:\n" + auth_url)
webbrowser.open(auth_url)
with http.server.HTTPServer(("127.0.0.1", 8888), Handler) as server:
    while not result:
        server.handle_request()
if "error" in result:
    sys.exit("error: " + result["error"])

req = urllib.request.Request(
    "https://accounts.spotify.com/api/token",
    data=urllib.parse.urlencode(
        {"grant_type": "authorization_code", "code": result["code"], "redirect_uri": REDIRECT}
    ).encode(),
    headers={"Authorization": "Basic " + base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()},
)
with urllib.request.urlopen(req) as res:
    token = json.load(res)
print("\nRefresh token (store it with `wrangler secret put SPOTIFY_REFRESH_TOKEN`):\n" + token["refresh_token"])
