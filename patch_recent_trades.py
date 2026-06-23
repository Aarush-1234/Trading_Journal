import sys
import re

def fix_app_js(filepath):
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()

    # Restore renderRecentTrades
    # It was likely deleted. I will add it right before getFilteredTrades
    render_recent_trades_code = """        renderRecentTrades: function() {
            // Render the recent trades widget on the dashboard
            const tableBody = document.getElementById('recent-table-body');
            const mobileStack = document.getElementById('recent-mobile-stack');
            
            if (!tableBody && !mobileStack) return;

            const filtered = this.getFilteredTrades();
            const recent = filtered.slice(0, 8); // Only 8 for the widget
            
            // 1. Render Desktop Table
            if (tableBody) {
                tableBody.innerHTML = "";
                const visibleCols = state.columns.filter(c => c.visible !== false);
                
                recent.forEach(t => {
                    const tr = document.createElement('tr');
                    tr.setAttribute('data-trade-id', t.id);

                    visibleCols.forEach(col => {
                        const td = document.createElement('td');
                        td.innerHTML = this.formatColumnValue(t, col);
                        tr.appendChild(td);
                    });

                    // Action Cell
                    const actionTd = document.createElement('td');
                    actionTd.style.textAlign = "right";
                    actionTd.innerHTML = `
                        <div class="trade-actions">
                            <button class="btn-icon" onclick="app.editTrade('${t.id}')" title="Edit Record">
                                <span class="material-symbols-outlined" style="font-size:16px;">edit</span>
                            </button>
                        </div>
                    `;
                    tr.appendChild(actionTd);
                    tableBody.appendChild(tr);
                });
            }

            // 2. Render Mobile Stack
            if (mobileStack) {
                mobileStack.innerHTML = "";
                recent.forEach(t => {
                    const card = document.createElement('div');
                    card.className = "mobile-trade-card";
                    card.id = `recent-mobile-card-${t.id}`;

                    const pl = parseFloat(t.pl || 0);
                    const plFormatted = this.formatCurrency(pl);
                    const roeFormatted = `${pl >= 0 ? '+' : ''}${parseFloat(t.roe || 0)}%`;
                    const dateFormatted = new Date(t.date).toLocaleDateString();

                    const isColVisible = (id) => {
                        const col = state.columns.find(c => c.id === id);
                        return col && col.visible !== false;
                    };

                    const tradeCol = isColVisible('trade') ? `<span class="mobile-card-title">${t.trade || 'Unknown'}</span>` : '';
                    const dateCol = isColVisible('date') ? `<span class="mobile-card-date">${dateFormatted}</span>` : '';
                    const dirCol = isColVisible('direction') ? `<span class="badge ${t.direction === 'Long' ? 'badge-long' : 'badge-short'}">${t.direction}</span>` : '';
                    const stratCol = isColVisible('strategy') && t.strategy ? `<span class="badge badge-neutral">${t.strategy}</span>` : '';
                    const ratingCol = isColVisible('rating') && t.rating ? `<span class="badge badge-neutral">${t.rating}</span>` : '';

                    card.innerHTML = `
                        <div class="mobile-card-header" onclick="app.toggleMobileCardExpansion('recent-mobile-card-${t.id}')">
                            <div class="header-left">
                                ${tradeCol}
                                <div class="header-badges">
                                    ${dirCol}
                                    ${stratCol}
                                </div>
                            </div>
                            <div class="header-right">
                                ${isColVisible('pl') ? `<span class="mobile-card-pl ${pl >= 0 ? 'text-profit' : 'text-loss'} font-mono">${plFormatted}</span>` : ''}
                                ${isColVisible('roe') ? `<span class="mobile-card-roe ${pl >= 0 ? 'text-profit' : 'text-loss'} font-mono text-xs">${roeFormatted}</span>` : ''}
                            </div>
                        </div>
                        <div class="mobile-card-expanded">
                            <div class="expanded-grid">
                                ${isColVisible('date') ? `<div class="expanded-item"><span class="label">Date</span><span class="value">${dateFormatted}</span></div>` : ''}
                                ${isColVisible('capital') ? `<div class="expanded-item"><span class="label">Capital</span><span class="value font-mono">${this.formatCurrencyShort(t.capital)}</span></div>` : ''}
                                ${isColVisible('leverage') ? `<div class="expanded-item"><span class="label">Leverage</span><span class="value">${t.leverage}x</span></div>` : ''}
                                ${ratingCol ? `<div class="expanded-item"><span class="label">Rating</span><span class="value">${ratingCol}</span></div>` : ''}
                            </div>
                            ${isColVisible('mistakes') && t.mistakes && t.mistakes.length > 0 ? `
                                <div class="expanded-item full-width mt-2">
                                    <span class="label">Mistakes</span>
                                    <div class="mistake-tags">${t.mistakes.map(m => `<span class="mistake-tag">${m}</span>`).join('')}</div>
                                </div>
                            ` : ''}
                            ${isColVisible('notes') && t.notes ? `
                                <div class="expanded-item full-width mt-2">
                                    <span class="label">Notes</span>
                                    <p class="value notes-text">${t.notes}</p>
                                </div>
                            ` : ''}
                            <div class="expanded-actions mt-3">
                                <button class="btn btn-secondary btn-sm full-width" onclick="app.editTrade('${t.id}')">Edit Trade</button>
                            </div>
                        </div>
                    `;
                    mobileStack.appendChild(card);
                });
            }
        },

        getFilteredTrades: function() {"""

    content = content.replace("        getFilteredTrades: function() {", render_recent_trades_code)

    # Remove 8-trade limit from renderJournalMobileCards
    old_journal_mobile = """            if (filtered.length === 0) return;

            const homepageTrades = filtered.slice(0, 8);

            homepageTrades.forEach(t => {"""
    
    new_journal_mobile = """            if (filtered.length === 0) return;

            filtered.forEach(t => {"""
            
    content = content.replace(old_journal_mobile, new_journal_mobile)

    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(content)
    print("Done")

if __name__ == '__main__':
    fix_app_js(sys.argv[1])
