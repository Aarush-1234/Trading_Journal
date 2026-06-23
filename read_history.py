import os

history_path = os.path.expanduser(r"~\AppData\Roaming\Microsoft\Windows\PowerShell\PSReadLine\ConsoleHost_history.txt")

if os.path.exists(history_path):
    try:
        with open(history_path, "r", encoding="utf-8", errors="ignore") as f:
            lines = f.readlines()
        print(f"Total lines: {len(lines)}")
        for idx, line in enumerate(lines):
            print(f"{idx+1:03d}: {line.strip()}")
    except Exception as e:
        print("Error:", e)
else:
    print("Does not exist")
