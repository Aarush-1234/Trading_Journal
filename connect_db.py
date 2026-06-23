import socket

host = "db.ngtdiuviwjlmepfdjotz.supabase.co"
port = 5432

print(f"Testing connection to {host}:{port}...")
try:
    s = socket.create_connection((host, port), timeout=5)
    print("Port is open and reachable!")
    s.close()
except Exception as e:
    print("Could not connect to host:", e)
