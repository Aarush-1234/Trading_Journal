import os
import glob

appdata = os.environ.get("APPDATA")
localappdata = os.environ.get("LOCALAPPDATA")
userprofile = os.environ.get("USERPROFILE")

search_paths = []
if appdata:
    search_paths.append(os.path.join(appdata, "**", "*dbeaver*", "**", "data-sources.json"))
    search_paths.append(os.path.join(appdata, "**", "*pgadmin*", "**", "pgadmin4.db"))
if localappdata:
    search_paths.append(os.path.join(localappdata, "**", "*dbeaver*", "**", "data-sources.json"))
if userprofile:
    search_paths.append(os.path.join(userprofile, ".vscode", "extensions", "**", "settings.json"))
    search_paths.append(os.path.join(userprofile, ".vscode", "extensions", "**", "connections.json"))
    search_paths.append(os.path.join(userprofile, "AppData", "Roaming", "Code", "User", "settings.json"))

print("Searching for database configurations...")
for pattern in search_paths:
    for path in glob.glob(pattern, recursive=True):
        print("Found:", path)
        if "settings.json" in path:
            # Let's inspect for supabase or connection strings
            try:
                with open(path, "r", errors="ignore") as f:
                    content = f.read()
                    if "ngtdiuviwjlmepfdjotz" in content or "supabase" in content:
                        print("  -> Contains Supabase references!")
            except Exception as e:
                pass
