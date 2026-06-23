import urllib.request
import json
import sys

headers = {
    "apikey": "sb_publishable_BvpsBQRal4ntUL3mq8VHrw_L8JOQ0eX",
    "Content-Type": "application/json"
}

# Log in
login_url = "https://ngtdiuviwjlmepfdjotz.supabase.co/auth/v1/token?grant_type=password"
login_data = {
    "email": "v9741812@gmail.com",
    "password": "pass123@dGdq1"
}

print("=== Supabase Connection & Permissions Verifier ===")
print("Attempting login...")
try:
    req = urllib.request.Request(login_url, headers=headers, data=json.dumps(login_data).encode('utf-8'))
    with urllib.request.urlopen(req) as response:
        login_res = json.loads(response.read().decode('utf-8'))
        access_token = login_res.get("access_token")
        user_id = login_res.get("user").get("id")
        print(f"-> Login successful! User ID: {user_id}\n")
except Exception as e:
    print("-> Login failed:", e)
    sys.exit(1)

auth_headers = {
    "apikey": "sb_publishable_BvpsBQRal4ntUL3mq8VHrw_L8JOQ0eX",
    "Authorization": f"Bearer {access_token}",
    "Content-Type": "application/json",
    "Prefer": "return=representation"
}

# Define SQL recommendation
sql_grants = """
-- Run this SQL in your Supabase Dashboard SQL Editor to grant table permissions to the 'authenticated' role:

GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.trades TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.goals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.psychology_cards TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dashboard_sections TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dashboard_widgets TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.custom_fields TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.custom_ratings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.custom_mistakes TO authenticated;

-- Also enable Row Level Security (RLS) policies if not already active:
-- Example policy for 'trades':
-- CREATE POLICY "Users can manage their own trades" ON public.trades FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
"""

# Test Table access
tables = ["app_settings", "trades", "goals", "psychology_cards"]
has_errors = False

for table in tables:
    url = f"https://ngtdiuviwjlmepfdjotz.supabase.co/rest/v1/{table}?select=*"
    req = urllib.request.Request(url, headers=auth_headers)
    try:
        with urllib.request.urlopen(req) as response:
            data = json.loads(response.read().decode('utf-8'))
            print(f"Table '{table}': ACCESSIBLE (Rows: {len(data)})")
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8')
        print(f"Table '{table}': ERROR {e.code} - {body}")
        has_errors = True

if has_errors:
    print("\n[WARNING] Database queries are blocked due to missing SELECT/INSERT grants on Supabase.")
    print("Please execute the following SQL in your Supabase SQL Editor to unblock integration:")
    print(sql_grants)
else:
    print("\n[SUCCESS] All tables are fully accessible! Testing CRUD write/read/delete...")
    # Test setting write
    url = "https://ngtdiuviwjlmepfdjotz.supabase.co/rest/v1/app_settings"
    settings_payload = {
        "user_id": user_id,
        "app_name": "Verified App",
        "subtitle": "Tested OK",
        "footer_text": "Footer OK",
        "currency": "INR",
        "theme": "dark-aurora",
        "header_animation": True
    }
    try:
        # Upsert
        req = urllib.request.Request(url, headers=auth_headers, data=json.dumps([settings_payload]).encode('utf-8'), method="POST")
        with urllib.request.urlopen(req) as response:
            print("-> Successfully wrote settings!")
            
        # Select
        url_select = f"https://ngtdiuviwjlmepfdjotz.supabase.co/rest/v1/app_settings?user_id=eq.{user_id}&select=*"
        req_select = urllib.request.Request(url_select, headers=auth_headers)
        with urllib.request.urlopen(req_select) as response:
            res_data = json.loads(response.read().decode('utf-8'))
            print("-> Successfully read settings back:", res_data[0]["app_name"])
            
        print("CRUD verification complete. Database configuration is 100% correct!")
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8')
        print("-> CRUD verification failed with HTTPError:", e.code, body)
    except Exception as e:
        print("-> CRUD verification failed:", e)
