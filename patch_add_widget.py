import sys

def patch_app_js(filepath):
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()

    # We need to insert addWidgetToSection, openAddWidgetModal, closeAddWidgetModal
    # Let's insert it after renameSectionPrompt (around line 4255)
    
    insert_target = """        renameSectionPrompt: function(sectionId) {"""
    
    new_methods = """        openAddWidgetModal: function(sectionId) {
            this.activeAddWidgetSectionId = sectionId;
            const modal = document.getElementById('add-widget-modal');
            if (modal) {
                modal.classList.remove('hidden');
                this.openOverlay('add-widget-modal', () => this.closeAddWidgetModal());
            }
        },

        closeAddWidgetModal: function() {
            const modal = document.getElementById('add-widget-modal');
            if (modal) {
                modal.classList.add('hidden');
                this.activeAddWidgetSectionId = null;
                this.closeOverlay('add-widget-modal');
            }
        },

        closeAddWidgetModalOnOverlay: function(e) {
            if (e.target.id === 'add-widget-modal') {
                this.closeAddWidgetModal();
            }
        },

        addWidgetToSection: function(widgetType) {
            if (!this.activeAddWidgetSectionId) return;

            const sec = state.layout.sections.find(s => s.id === this.activeAddWidgetSectionId);
            if (!sec) return;

            if (!sec.widgets) sec.widgets = [];
            
            // Remove from other sections to prevent duplicates
            state.layout.sections.forEach(s => {
                if (s.widgets) {
                    s.widgets = s.widgets.filter(w => w.id !== widgetType);
                }
            });
            
            // Ensure widget is globally marked visible
            if (!state.layout.widgets) state.layout.widgets = {};
            state.layout.widgets[widgetType] = true;

            sec.widgets.push({
                id: widgetType,
                type: widgetType,
                visible: true,
                settings: {}
            });

            this.saveState();
            this.applyLayout();
            this.closeAddWidgetModal();
        },

        renameSectionPrompt: function(sectionId) {"""

    if insert_target in content and "addWidgetToSection:" not in content:
        content = content.replace(insert_target, new_methods)
        print("Patched addWidgetToSection")
    else:
        print("Could not patch addWidgetToSection (maybe already present)")

    # We also need to add the "Add Widget" button to the sections in applyLayout.
    # We did not add it in the previous patch. Let's find the section header generation in applyLayout.
    
    old_actions = """                        <button class="btn-icon section-action-btn" onclick="app.moveLayoutSection(${sIdx}, -1)" ${isFirst ? 'disabled' : ''} title="Move Up">"""
    
    new_actions = """                        <button class="btn btn-primary btn-sm" onclick="app.openAddWidgetModal('${sec.id}')" style="margin-right: 8px; padding: 4px 10px; font-size: 11px;">
                            <span class="material-symbols-outlined" style="font-size: 14px; margin-right: 2px;">add</span> Add Widget
                        </button>
                        <button class="btn-icon section-action-btn" onclick="app.moveLayoutSection(${sIdx}, -1)" ${isFirst ? 'disabled' : ''} title="Move Up">"""

    if old_actions in content and "openAddWidgetModal(" not in content:
        content = content.replace(old_actions, new_actions)
        print("Patched section actions for applyLayout")
    else:
        print("Could not patch section actions (maybe already present)")

    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(content)
    print("Done")

if __name__ == '__main__':
    patch_app_js(sys.argv[1])
