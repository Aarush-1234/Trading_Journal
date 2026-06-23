import sys

def patch_app_js(filepath):
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()

    old_import = """                    if (parsed.trades && Array.isArray(parsed.trades) && parsed.columns) {
                        state.trades = parsed.trades;
                        state.columns = parsed.columns;
                        if (parsed.hero) state.hero = parsed.hero;
                        if (parsed.goals) state.goals = parsed.goals;
                        if (parsed.corner) state.corner = parsed.corner;

                        this.saveState();
                        this.initHeroAndCornerUI();
                        this.renderAll();
                        alert("Backup database restored successfully.");"""

    new_import = """                    if (parsed.trades && Array.isArray(parsed.trades) && parsed.columns) {
                        state.trades = parsed.trades;
                        state.columns = parsed.columns;
                        if (parsed.hero) state.hero = parsed.hero;
                        if (parsed.goals) state.goals = parsed.goals;
                        if (parsed.corner) state.corner = parsed.corner;
                        if (parsed.layout) state.layout = parsed.layout;
                        if (parsed.appSettings) state.appSettings = parsed.appSettings;
                        if (parsed.mistakes) state.mistakes = parsed.mistakes;
                        if (parsed.setupRatings) state.setupRatings = parsed.setupRatings;

                        this.saveState();
                        this.initHeroAndCornerUI();
                        this.renderAll();
                        alert("Backup database restored successfully.");"""

    if old_import in content:
        content = content.replace(old_import, new_import)
        print("Patched importState")
    else:
        print("Could not patch importState")

    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(content)

if __name__ == '__main__':
    patch_app_js(sys.argv[1])
