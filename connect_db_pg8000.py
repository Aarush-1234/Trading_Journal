import sys
import subprocess

# Try to import pg8000, if not install it
try:
    import pg8000
except ImportError:
    print("Installing pg8000...")
    subprocess.check_call([sys.executable, "-m", "pip", "install", "pg8000"])
    import pg8000

print("pg8000 is installed!")

# Try to connect to Supabase DB
host = "db.ngtdiuviwjlmepfdjotz.supabase.co"
user = "postgres"
password = "pass123@dGdq1"
database = "postgres"

try:
    conn = pg8000.connect(
        host=host,
        user=user,
        password=password,
        database=database,
        port=5432,
        timeout=10
    )
    print("Successfully connected to the database!")
    cursor = conn.cursor()
    cursor.execute("SELECT version();")
    print("DB Version:", cursor.fetchone())
    conn.close()
except Exception as e:
    print("Failed to connect to the database:", e)
