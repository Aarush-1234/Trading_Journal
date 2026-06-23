import urllib.request
import json
import sys

headers = {
    "apikey": "sb_publishable_BvpsBQRal4ntUL3mq8VHrw_L8JOQ0eX",
    "Content-Type": "application/json"
}

login_url = "https://ngtdiuviwjlmepfdjotz.supabase.co/auth/v1/token?grant_type=password"
login_data = {
    "email": "v9741812@gmail.com",
    "password": "pass123@dGdq1"
}

try:
    req = urllib.request.Request(login_url, headers=headers, data=json.dumps(login_data).encode('utf-8'))
    with urllib.request.urlopen(req) as response:
        login_res = json.loads(response.read().decode('utf-8'))
        access_token = login_res.get("access_token")
except Exception as e:
    print("Login failed:", e)
    sys.exit(1)

auth_headers = {
    "apikey": "sb_publishable_BvpsBQRal4ntUL3mq8VHrw_L8JOQ0eX",
    "Authorization": f"Bearer {access_token}",
    "Content-Type": "application/json"
}

rpc_names = ["exec_sql", "run_sql", "execute_sql", "sql", "exec", "query"]

for rpc in rpc_names:
    url = f"https://ngtdiuviwjlmepfdjotz.supabase.co/rest/v1/rpc/{rpc}"
    # Send empty body
    req = urllib.request.Request(url, headers=auth_headers, data=json.dumps({}).encode('utf-8'), method="POST")
    try:
        with urllib.request.urlopen(req) as response:
            print(f"RPC '{rpc}': EXISTS (200) - {response.read().decode('utf-8')}")
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8')
        if e.code == 404:
            print(f"RPC '{rpc}': DOES NOT EXIST (404)")
        else:
            print(f"RPC '{rpc}': HTTP {e.code} - {body}")
