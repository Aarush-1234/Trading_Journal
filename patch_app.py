import sys

def patch_app_js(filepath):
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
        
    # Fix 1: applyLayout widget mapping
    old_applyLayout = """                const grid = sectionEl.querySelector('.section-grid');
                const widgetIds = state.layout.widgetMapping?.[sec.id] || [];
                const widgets = state.layout.widgets || {};

                let metricsGridEl = null;

                widgetIds.forEach(wId => {
                    const isCard = wId.startsWith('metric-');
                    if (widgets[wId] === false) return; // Hidden by user in layout tab

                    const elId = isCard ? wId.replace('metric-', 'card-') : (wId.startsWith('chart-') ? 'widget-' + wId : wId);"""
    
    new_applyLayout = """                const grid = sectionEl.querySelector('.section-grid');
                const widgets = sec.widgets || [];

                let metricsGridEl = null;

                widgets.forEach(wObj => {
                    if (wObj.visible === false) return; // Hidden by user in layout tab
                    const wId = wObj.id;
                    const isCard = wId.startsWith('metric-');

                    const elId = isCard ? wId.replace('metric-', 'card-') : (wId.startsWith('chart-') ? 'widget-' + wId : wId);"""
    
    if old_applyLayout in content:
        content = content.replace(old_applyLayout, new_applyLayout)
        print("Patched applyLayout")
    else:
        print("Could not find old_applyLayout")

    # Fix 2: createCustomSection widgetMapping
    old_createCustomSection = """            state.layout.sections.push({
                id,
                label: cleanLabel,
                visible: true,
                collapsed: false,
                isCustom: true
            });

            if (!state.layout.widgetMapping) state.layout.widgetMapping = {};
            state.layout.widgetMapping[id] = [];"""
            
    new_createCustomSection = """            state.layout.sections.push({
                id,
                label: cleanLabel,
                visible: true,
                collapsed: false,
                isCustom: true,
                widgets: []
            });"""
            
    if old_createCustomSection in content:
        content = content.replace(old_createCustomSection, new_createCustomSection)
        print("Patched createCustomSection")
    else:
        print("Could not find old_createCustomSection")

    # Fix 3: deleteSection widgetMapping
    old_deleteSection = """            if (confirm(`Are you sure you want to delete the custom section "${sec.label}"? Any widgets inside it will be moved back to their default sections.`)) {
                // Move widgets back
                const widgetsInSec = state.layout.widgetMapping[sectionId] || [];
                widgetsInSec.forEach(wId => {
                    let targetSecId = 'metrics';
                    for (const defaultSecId in DEFAULT_LAYOUT.widgetMapping) {
                        if (DEFAULT_LAYOUT.widgetMapping[defaultSecId].includes(wId)) {
                            targetSecId = defaultSecId;
                            break;
                        }
                    }
                    if (!state.layout.widgetMapping[targetSecId]) {
                        state.layout.widgetMapping[targetSecId] = [];
                    }
                    state.layout.widgetMapping[targetSecId].push(wId);
                });

                delete state.layout.widgetMapping[sectionId];
                state.layout.sections.splice(secIdx, 1);"""
                
    new_deleteSection = """            if (confirm(`Are you sure you want to delete the custom section "${sec.label}"?`)) {
                state.layout.sections.splice(secIdx, 1);"""
                
    if old_deleteSection in content:
        content = content.replace(old_deleteSection, new_deleteSection)
        print("Patched deleteSection")
    else:
        print("Could not find old_deleteSection")

    # Fix 4: bindDragEvents ondrop for widgets
    old_ondrop = """                    if (type === 'widget') {
                        targetWidgetId = el.getAttribute('data-widget-id');
                        if (targetWidgetId === srcId) return;
                        
                        // Find section containing target widget
                        for (const secId in state.layout.widgetMapping) {
                            if (state.layout.widgetMapping[secId].includes(targetWidgetId)) {
                                targetSecId = secId;
                                break;
                            }
                        }
                        const rect = el.getBoundingClientRect();
                        const midpoint = rect.top + rect.height / 2;
                        isBefore = e.clientY < midpoint;
                    } else if (type === 'grid') {
                        targetSecId = el.closest('.section-container')?.getAttribute('data-section-id');
                    }

                    if (!targetSecId) return;

                    // Remove widget from its current section
                    for (const secId in state.layout.widgetMapping) {
                        const idx = state.layout.widgetMapping[secId].indexOf(srcId);
                        if (idx > -1) {
                            state.layout.widgetMapping[secId].splice(idx, 1);
                        }
                    }

                    // Insert widget into target section
                    if (!state.layout.widgetMapping[targetSecId]) {
                        state.layout.widgetMapping[targetSecId] = [];
                    }

                    const mapping = state.layout.widgetMapping[targetSecId];

                    if (targetWidgetId) {
                        const targetIdx = mapping.indexOf(targetWidgetId);
                        if (targetIdx > -1) {
                            const insertIdx = isBefore ? targetIdx : targetIdx + 1;
                            mapping.splice(insertIdx, 0, srcId);
                        } else {
                            mapping.push(srcId);
                        }
                    } else {
                        mapping.push(srcId);
                    }"""
                    
    new_ondrop = """                    let srcWidgetObj = null;

                    if (type === 'widget') {
                        targetWidgetId = el.getAttribute('data-widget-id');
                        if (targetWidgetId === srcId) return;
                        
                        // Find section containing target widget
                        for (const sec of state.layout.sections) {
                            if (sec.widgets && sec.widgets.some(w => w.id === targetWidgetId)) {
                                targetSecId = sec.id;
                                break;
                            }
                        }
                        const rect = el.getBoundingClientRect();
                        const midpoint = rect.top + rect.height / 2;
                        isBefore = e.clientY < midpoint;
                    } else if (type === 'grid') {
                        targetSecId = el.closest('.section-container')?.getAttribute('data-section-id');
                    }

                    if (!targetSecId) return;

                    // Remove widget from its current section and save the object
                    for (const sec of state.layout.sections) {
                        if (!sec.widgets) continue;
                        const idx = sec.widgets.findIndex(w => w.id === srcId);
                        if (idx > -1) {
                            srcWidgetObj = sec.widgets.splice(idx, 1)[0];
                            break;
                        }
                    }

                    if (!srcWidgetObj) return;

                    // Insert widget into target section
                    const targetSec = state.layout.sections.find(s => s.id === targetSecId);
                    if (targetSec) {
                        if (!targetSec.widgets) targetSec.widgets = [];
                        const mapping = targetSec.widgets;
                        
                        if (targetWidgetId) {
                            const targetIdx = mapping.findIndex(w => w.id === targetWidgetId);
                            if (targetIdx > -1) {
                                const insertIdx = isBefore ? targetIdx : targetIdx + 1;
                                mapping.splice(insertIdx, 0, srcWidgetObj);
                            } else {
                                mapping.push(srcWidgetObj);
                            }
                        } else {
                            mapping.push(srcWidgetObj);
                        }
                    }"""
                    
    if old_ondrop in content:
        content = content.replace(old_ondrop, new_ondrop)
        print("Patched ondrop")
    else:
        print("Could not find old_ondrop")

    # Save content
    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(content)
    print("Done")

if __name__ == '__main__':
    patch_app_js(sys.argv[1])
