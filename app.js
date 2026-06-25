/**
 * EDGE - Premium Trading Command Center
 * Application Core Logic & State Management
 */

(function() {
    'use strict';

    // Active overlay stack for history routing
    const openOverlays = [];

    // URL path to SPA pageId mappings
    const pathToPageMap = {
        '/': 'dashboard',
        '/trading-journal': 'journal',
        '/analytics': 'analytics',
        '/goals': 'goals',
        '/psychology': 'psychology',
        '/settings': 'settings'
    };
    const pageToPathMap = {
        'dashboard': '/',
        'journal': '/trading-journal',
        'analytics': '/analytics',
        'goals': '/goals',
        'psychology': '/psychology',
        'settings': '/settings'
    };

    // Supabase Configuration
    const SUPABASE_URL = "https://ngtdiuviwjlmepfdjotz.supabase.co";
    const SUPABASE_ANON_KEY = "sb_publishable_BvpsBQRal4ntUL3mq8VHrw_L8JOQ0eX";
    const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    let currentUser = null;

    // Helper functions for mapping data schemas
    const METADATA_SEPARATOR = "\n\n/*-- METADATA --\n";
    const METADATA_END = "\n--*/";

    function generateUUID() {
        return ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c =>
            (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)
        );
    }

    function stringToUUID(str) {
        if (!str) return "00000000-0000-0000-0000-000000000000";
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if (uuidRegex.test(str)) {
            return str.toLowerCase();
        }
        let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (let i = 0; i < str.length; i++) {
            h1 = Math.imul(h1 ^ str.charCodeAt(i), 2654435761);
            h2 = Math.imul(h2 ^ str.charCodeAt(i), 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        let hex = ((h1 >>> 0).toString(16) + (h2 >>> 0).toString(16) + ((h1 ^ h2) >>> 0).toString(16) + ((h1 & h2) >>> 0).toString(16)).substr(0, 32);
        while (hex.length < 32) hex += "0";
        const part1 = hex.substr(0, 8);
        const part2 = hex.substr(8, 4);
        const part3 = "4" + hex.substr(13, 3);
        const part4 = "8" + hex.substr(17, 3);
        const part5 = hex.substr(20, 12);
        return `${part1}-${part2}-${part3}-${part4}-${part5}`.toLowerCase();
    }

    function ensureUserScopedUUID(id, userId) {
        if (!id) return "00000000-0000-0000-0000-000000000000";
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if (uuidRegex.test(id)) {
            return id.toLowerCase();
        }
        if (id.toLowerCase().startsWith(userId.toLowerCase() + '-')) {
            const remaining = id.substring(userId.length + 1);
            if (uuidRegex.test(remaining)) {
                return remaining.toLowerCase();
            }
            return stringToUUID(id);
        }
        return stringToUUID(userId + '-' + id);
    }

    function mapTradeFromDb(dbTrade) {
        if (!dbTrade) return null;
        let notesText = dbTrade.notes || "";
        let metadata = {};
        
        if (notesText.includes(METADATA_SEPARATOR)) {
            const parts = notesText.split(METADATA_SEPARATOR);
            notesText = parts[0];
            const metaPart = parts[1].split(METADATA_END)[0];
            try {
                metadata = JSON.parse(metaPart);
            } catch (e) {
                console.error("Failed to parse trade metadata:", e);
            }
        }

        const trade = {
            id: dbTrade.id,
            date: dbTrade.trade_date,
            trade: dbTrade.trade_symbol,
            direction: dbTrade.direction,
            strategy: dbTrade.strategy,
            capital: parseFloat(dbTrade.capital || 0),
            leverage: parseFloat(dbTrade.leverage || 0),
            roe: parseFloat(metadata.roe || 0),
            pl: parseFloat(dbTrade.pnl || 0),
            rating: dbTrade.setup_rating,
            mistakes: Array.isArray(dbTrade.mistakes) ? dbTrade.mistakes : (typeof dbTrade.mistakes === 'string' ? JSON.parse(dbTrade.mistakes) : []),
            notes: notesText
        };
        
        // Merge custom field values
        if (metadata.custom_fields && typeof metadata.custom_fields === 'object') {
            Object.assign(trade, metadata.custom_fields);
        }
        
        return trade;
    }

    function mapTradeToDb(trade, userId) {
        const metadata = {
            roe: parseFloat(trade.roe || 0),
            custom_fields: {}
        };

        const standardFields = ['id', 'user_id', 'date', 'trade', 'direction', 'strategy', 'capital', 'leverage', 'roe', 'pl', 'rating', 'mistakes', 'notes'];
        for (const key of Object.keys(trade)) {
            if (!standardFields.includes(key)) {
                metadata.custom_fields[key] = trade[key];
            }
        }

        const dbTrade = {
            id: trade.id,
            user_id: userId,
            trade_date: trade.date,
            trade_symbol: trade.trade,
            direction: trade.direction,
            strategy: trade.strategy,
            capital: parseFloat(trade.capital || 0),
            leverage: parseFloat(trade.leverage || 0),
            pnl: parseFloat(trade.pl || 0),
            setup_rating: trade.rating,
            mistakes: trade.mistakes || [],
            notes: (trade.notes || "") + METADATA_SEPARATOR + JSON.stringify(metadata) + METADATA_END
        };
        
        return dbTrade;
    }

    // Application state object
    const state = {
        trades: [],
        columns: [],
        panelPage: 1,
        panelPageSize: 10,
        hero: {
            title: "Trading Journal",
            subtitle: "Discipline. Consistency. Growth."
        },
        goals: {
            target: 10000,
            challenge: "No revenge trades this month."
        },
        corner: {
            quote: "The market pays for discipline, not for activity.",
            rule: "Never risk more than 1% per trade. Zero exceptions.",
            focus: "Patience over impulse."
        },
        sort: {
            column: "date",
            direction: "desc" // 'asc' | 'desc'
        },
        filters: {
            search: "",
            direction: "ALL",
            strategy: "ALL",
            rating: "ALL",
            outcome: "ALL", // 'ALL' | 'WIN' | 'LOSS'
            dateStart: "",
            dateEnd: ""
        },
        returnPctRange: "ALL",
        returnPctCustomStart: "",
        returnPctCustomEnd: "",
        mistakes: [],
        setupRatings: [],
        appSettings: {},
        layout: {},
        goalsEditMode: false,
        psychEditMode: false,
        currentPage: 'dashboard',
        sidebarCollapsed: false
    };

    // Default mistake options
    const DEFAULT_MISTAKES = ['FOMO', 'Revenge Trade', 'Early Entry', 'Late Entry', 'Ignored Stop Loss', 'Overleveraged'];

    // Default setup rating options
    const DEFAULT_RATINGS = ['A+', 'Good', 'Average', 'Bad'];

    // Default layout configuration
    const DEFAULT_LAYOUT = {
        sections: [
            {
                id: 'metrics',
                label: 'Performance Summary',
                visible: true,
                collapsed: false,
                widgets: [
                    { id: 'metric-total-pl', type: 'pnl-card', visible: true, settings: {} },
                    { id: 'metric-win-rate', type: 'win-rate-card', visible: true, settings: {} },
                    { id: 'metric-total-trades', type: 'total-trades-card', visible: true, settings: {} },
                    { id: 'metric-best-day', type: 'best-day-card', visible: true, settings: {} },
                    { id: 'metric-worst-day', type: 'worst-day-card', visible: true, settings: {} },
                    { id: 'metric-avg-win', type: 'avg-win-card', visible: true, settings: {} },
                    { id: 'metric-avg-loss', type: 'avg-loss-card', visible: true, settings: {} },
                    { id: 'metric-monthly-progress', type: 'monthly-target-card', visible: true, settings: {} }
                ]
            },
            {
                id: 'charts',
                label: 'Performance Analytics',
                visible: true,
                collapsed: false,
                widgets: [
                    { id: 'chart-equity', type: 'chart-equity', visible: true, settings: {} },
                    { id: 'chart-target', type: 'chart-target', visible: true, settings: {} },
                    { id: 'chart-pnl-dist', type: 'chart-pnl-dist', visible: true, settings: {} },
                    { id: 'chart-strategy', type: 'chart-strategy', visible: true, settings: {} },
                    { id: 'chart-mistakes', type: 'chart-mistakes', visible: true, settings: {} },
                    { id: 'chart-streaks', type: 'chart-streaks', visible: true, settings: {} },
                    { id: 'chart-monthly-perf', type: 'chart-monthly-perf', visible: true, settings: {} },
                    { id: 'chart-win-rate-trend', type: 'chart-win-rate-trend', visible: true, settings: {} }
                ]
            },
            {
                id: 'goals',
                label: 'Mission Objectives',
                visible: true,
                collapsed: false,
                widgets: [
                    { id: 'widget-goals-wrapper', type: 'goals-wrapper', visible: true, settings: {} }
                ]
            },
            {
                id: 'corner',
                label: 'Trader\'s Corner',
                visible: true,
                collapsed: false,
                widgets: [
                    { id: 'widget-corner-grid', type: 'corner-grid', visible: true, settings: {} }
                ]
            },
            {
                id: 'journal',
                label: 'Trading Journal',
                visible: true,
                collapsed: false,
                widgets: [
                    { id: 'widget-recent-trades', type: 'recent-trades', visible: true, settings: {} }
                ]
            }
        ]
    };


    // Default app settings configuration
    const DEFAULT_SETTINGS = {
        appName: "Trading Journal",
        appSubtitle: "Discipline. Consistency. Growth.",
        footerText: "© 2026 {AppName} — Built for disciplined trading.",
        currency: "INR",
        theme: "dark-aurora",
        headerAnimation: "enabled",
        dashboardEditingMode: "disabled",
        enabledDefaultFields: ['date', 'trade', 'direction', 'leverage', 'roe', 'pl', 'notes', 'strategy', 'capital', 'rating', 'mistakes'],
        graphPref: {
            defaultRange: "ALL",
            smoothCurve: true
        },
        savedStrategies: ['Breakout', 'Scalping', 'Trend Following', 'Range Trading'],
        savedSources: ['Self-Analysis', 'Twitter/X', 'Telegram Signal', 'Discord Community', 'Algorithm']
    };

    // Default column definition schema
    const DEFAULT_COLUMNS = [
        { id: 'date', label: 'Date', type: 'date', visible: true, isCustom: false },
        { id: 'trade', label: 'Trade', type: 'text', visible: true, isCustom: false },
        { id: 'direction', label: 'Direction', type: 'dropdown', visible: true, isCustom: false, options: ['Long', 'Short'] },
        { id: 'strategy', label: 'Strategy', type: 'text', visible: true, isCustom: false },
        { id: 'capital', label: 'Capital', type: 'number', visible: true, isCustom: false },
        { id: 'leverage', label: 'Leverage', type: 'number', visible: true, isCustom: false },
        { id: 'roe', label: 'ROE', type: 'number', visible: true, isCustom: false },
        { id: 'pl', label: 'P&L', type: 'number', visible: true, isCustom: false },
        { id: 'rating', label: 'Setup Rating', type: 'dropdown', visible: true, isCustom: false },
        { id: 'mistakes', label: 'Mistakes', type: 'dropdown', visible: true, isCustom: false },
        { id: 'notes', label: 'Notes', type: 'text', visible: true, isCustom: false }
    ];

    // Demo Seed Trades
    const DEMO_TRADES = [
        {
            id: "11111111-1111-4111-a111-111111111111",
            date: "2026-06-01",
            trade: "BTCUSDT",
            direction: "Long",
            strategy: "Breakout",
            capital: 5000,
            leverage: 10,
            roe: 12.5,
            pl: 625.00,
            rating: "A+",
            mistakes: [],
            notes: "Perfect breakout of the range high. Volume supported the move. Scaled out at target."
        },
        {
            id: "22222222-2222-4222-b222-222222222222",
            date: "2026-06-04",
            trade: "ETHUSDT",
            direction: "Short",
            strategy: "Range Trading",
            capital: 4000,
            leverage: 5,
            roe: -8.0,
            pl: -160.00,
            rating: "Average",
            mistakes: ["FOMO", "Late Entry"],
            notes: "Entered late near the middle of the range. Got chopped. Need to stick to range extremes."
        },
        {
            id: "33333333-3333-4333-8333-333333333333",
            date: "2026-06-08",
            trade: "SOLUSDT",
            direction: "Long",
            strategy: "Trend Following",
            capital: 3000,
            leverage: 8,
            roe: 24.2,
            pl: 580.80,
            rating: "Good",
            mistakes: [],
            notes: "Rode the 4H EMA pullback trend. Exit triggered at target 2. Clean execution."
        },
        {
            id: "44444444-4444-4444-9444-444444444444",
            date: "2026-06-11",
            trade: "AAPL",
            direction: "Short",
            strategy: "Scalping",
            capital: 8000,
            leverage: 1,
            roe: 1.5,
            pl: 120.00,
            rating: "Average",
            mistakes: ["Early Entry"],
            notes: "Scalped the morning rejection at resistance. Exited slightly early before the full drop."
        },
        {
            id: "55555555-5555-4555-a555-555555555555",
            date: "2026-06-12",
            trade: "TSLA",
            direction: "Long",
            strategy: "Breakout",
            capital: 5000,
            leverage: 2,
            roe: -15.0,
            pl: -150.00,
            rating: "Bad",
            mistakes: ["Ignored Stop Loss", "Revenge Trade"],
            notes: "Attempted to force a breakout after a prior loss. Moved stop loss back. Bad habits."
        },
        {
            id: "66666666-6666-4666-b666-666666666666",
            date: "2026-06-15",
            trade: "BTCUSDT",
            direction: "Long",
            strategy: "Trend Following",
            capital: 10000,
            leverage: 5,
            roe: 18.5,
            pl: 925.00,
            rating: "A+",
            mistakes: [],
            notes: "Re-entry on daily support bounce. Confirmed trend structure. Very high conviction setup."
        }
    ];

    // Demo Workspace Template (single source of truth for restoration)
    const demoWorkspaceTemplate = {
        trades: DEMO_TRADES,
        columns: DEFAULT_COLUMNS,
        goals: {
            target: 10000,
            challenge: "No revenge trades this month.",
            list: [
                { id: 'goal-1', text: "No revenge trades this month." },
                { id: 'goal-2', text: "Maximum 2 trades per day." },
                { id: 'goal-3', text: "Follow stop loss on every trade." }
            ]
        },
        corner: {
            quote: "The market pays for discipline, not for activity.",
            rule: "Never risk more than 1% per trade. Zero exceptions.",
            focus: "Patience over impulse."
        },
        psychCards: [
            { id: 'psych-1', text: "The market pays for discipline, not for activity." },
            { id: 'psych-2', text: "Never risk more than 1% per trade. Zero exceptions." },
            { id: 'psych-3', text: "Patience over impulse." }
        ],
        appSettings: DEFAULT_SETTINGS,
        mistakes: DEFAULT_MISTAKES,
        setupRatings: DEFAULT_RATINGS,
        layout: DEFAULT_LAYOUT
    };

    // Initialize application modules
    const app = {
        isActiveModalDirty: false,
        currentVerifyEmail: null,
        resendInterval: null,
        
        init: function() {
            // Fetch active session user immediately
            supabaseClient.auth.getSession().then(({ data: { session } }) => {
                if (session) {
                    currentUser = session.user;
                    this.updateSidebarAccount();
                }
            });

            // Set up Auth state listener
            supabaseClient.auth.onAuthStateChange(async (event, session) => {
                const hash = window.location.hash;
                const hashParams = new URLSearchParams(hash.substring(1));
                const type = hashParams.get('type');
                const errorType = hashParams.get('error');
                const errorDesc = hashParams.get('error_description');

                // If there's an auth error in the URL (e.g., link expired)
                if (errorType) {
                    localStorage.removeItem('in_password_recovery');
                    this.toggleAppVisibility(false);
                    let displayError = errorDesc || "Authentication link expired or invalid.";
                    if (errorType === 'access_denied' && (displayError.toLowerCase().includes('expired') || displayError.toLowerCase().includes('otp'))) {
                        if (hash.includes('recovery') || window.location.search.includes('recovery')) {
                            displayError = "Reset link expired. Please request a new one.";
                        } else {
                            displayError = "Verification link expired. Please request a new verification email.";
                        }
                    }
                    this.showAuthView('login');
                    this.showAuthAlert(displayError, 'error');
                    history.replaceState(null, null, window.location.pathname);
                    return;
                }

                // Check if we are in recovery mode (persisted across refreshes)
                const inRecoveryMode = localStorage.getItem('in_password_recovery') === 'true';

                if (event === 'PASSWORD_RECOVERY' || type === 'recovery') {
                    localStorage.setItem('in_password_recovery', 'true');
                    currentUser = session ? session.user : null;
                    this.toggleAppVisibility(false);
                    this.showAuthView('reset-password');
                    history.replaceState(null, null, window.location.pathname);
                    return;
                }

                if (inRecoveryMode) {
                    if (session) {
                        currentUser = session.user;
                        this.toggleAppVisibility(false);
                        this.showAuthView('reset-password');
                    } else {
                        // Recovery session is invalid or cleared, return to login
                        localStorage.removeItem('in_password_recovery');
                        currentUser = null;
                        this.toggleAppVisibility(false);
                        this.showAuthView('login');
                    }
                    return;
                }

                if (session) {
                    currentUser = session.user;
                    this.updateSidebarAccount();
                    
                    // Check if we are currently verifying email
                    const currentView = this.getCurrentAuthView();
                    const isSignupType = type === 'signup';
                    
                    if (isSignupType || (currentView === 'verify-waiting')) {
                        // Show Verify Success screen
                        this.showAuthView('verify-success');
                        history.replaceState(null, null, window.location.pathname);
                        
                        // Wait 3 seconds then show the app
                        setTimeout(async () => {
                            await this.enterApplication(session);
                        }, 3000);
                        return;
                    }

                    // Otherwise, regular sign in
                    await this.enterApplication(session);
                } else {
                    currentUser = null;
                    this.updateSidebarAccount();
                    this.toggleAppVisibility(false);
                    
                    // Clear resend interval if user is not signed in and leaves the verify waiting view
                    if (this.resendInterval) {
                        clearInterval(this.resendInterval);
                        this.resendInterval = null;
                    }
                    
                    // Switch to login page unless they are in forgot, signup, reset-password, or verify-waiting
                    const currentView = this.getCurrentAuthView();
                    if (!['signup', 'forgot', 'verify-waiting', 'reset-password'].includes(currentView)) {
                        this.showAuthView('login');
                    }
                }
            });

            this.setupEventListeners();
        },

        getCurrentAuthView: function() {
            const loginView = document.getElementById('auth-login-view');
            const signupView = document.getElementById('auth-signup-view');
            const forgotView = document.getElementById('auth-forgot-view');
            const verifyWaitingView = document.getElementById('auth-verify-waiting-view');
            const verifySuccessView = document.getElementById('auth-verify-success-view');
            const resetPasswordView = document.getElementById('auth-reset-password-view');
            
            if (loginView && !loginView.classList.contains('hidden')) return 'login';
            if (signupView && !signupView.classList.contains('hidden')) return 'signup';
            if (forgotView && !forgotView.classList.contains('hidden')) return 'forgot';
            if (verifyWaitingView && !verifyWaitingView.classList.contains('hidden')) return 'verify-waiting';
            if (verifySuccessView && !verifySuccessView.classList.contains('hidden')) return 'verify-success';
            if (resetPasswordView && !resetPasswordView.classList.contains('hidden')) return 'reset-password';
            return 'login';
        },

        togglePasswordVisibility: function(inputId) {
            const input = document.getElementById(inputId);
            if (!input) return;
            const btn = input.nextElementSibling;
            if (!btn) return;
            const icon = btn.querySelector('.material-symbols-outlined');
            if (!icon) return;
            
            if (input.type === 'password') {
                input.type = 'text';
                icon.textContent = 'visibility_off';
                btn.setAttribute('aria-label', 'Hide password');
            } else {
                input.type = 'password';
                icon.textContent = 'visibility';
                btn.setAttribute('aria-label', 'Show password');
            }
        },

        // --- Authentication UI & State ---
        showAuthView: function(viewName) {
            const loginView = document.getElementById('auth-login-view');
            const signupView = document.getElementById('auth-signup-view');
            const forgotView = document.getElementById('auth-forgot-view');
            const verifyWaitingView = document.getElementById('auth-verify-waiting-view');
            const verifySuccessView = document.getElementById('auth-verify-success-view');
            const resetPasswordView = document.getElementById('auth-reset-password-view');
            
            if (loginView) loginView.classList.add('hidden');
            if (signupView) signupView.classList.add('hidden');
            if (forgotView) forgotView.classList.add('hidden');
            if (verifyWaitingView) verifyWaitingView.classList.add('hidden');
            if (verifySuccessView) verifySuccessView.classList.add('hidden');
            if (resetPasswordView) resetPasswordView.classList.add('hidden');
            
            // Clear resend interval when leaving verify-waiting
            if (viewName !== 'verify-waiting' && this.resendInterval) {
                clearInterval(this.resendInterval);
                this.resendInterval = null;
            }

            if (viewName === 'login') {
                if (loginView) loginView.classList.remove('hidden');
                document.getElementById('auth-title').textContent = "TRADING JOURNAL";
                document.getElementById('auth-subtitle').textContent = "Login to your secure command center";
            } else if (viewName === 'signup') {
                if (signupView) signupView.classList.remove('hidden');
                document.getElementById('auth-title').textContent = "CREATE ACCOUNT";
                document.getElementById('auth-subtitle').textContent = "Start tracking your trades with precision";
            } else if (viewName === 'forgot') {
                if (forgotView) forgotView.classList.remove('hidden');
                document.getElementById('auth-title').textContent = "RESET PASSWORD";
                document.getElementById('auth-subtitle').textContent = "Enter email to receive reset link";
            } else if (viewName === 'verify-waiting') {
                if (verifyWaitingView) verifyWaitingView.classList.remove('hidden');
                document.getElementById('auth-title').textContent = "CHECK YOUR EMAIL";
                document.getElementById('auth-subtitle').textContent = "Verify your email to access your journal";
                
                // Set the email address display
                const emailDisplay = document.getElementById('verify-email-display');
                if (emailDisplay) {
                    emailDisplay.textContent = this.currentVerifyEmail || "your email address";
                }
            } else if (viewName === 'verify-success') {
                if (verifySuccessView) verifySuccessView.classList.remove('hidden');
                document.getElementById('auth-title').textContent = "EMAIL VERIFIED";
                document.getElementById('auth-subtitle').textContent = "Your command center is ready";
            } else if (viewName === 'reset-password') {
                if (resetPasswordView) resetPasswordView.classList.remove('hidden');
                document.getElementById('auth-title').textContent = "SET NEW PASSWORD";
                document.getElementById('auth-subtitle').textContent = "Enter your new credentials below";
            }
            this.clearAuthAlert();
        },

        showAuthAlert: function(message, type = 'error') {
            const alertEl = document.getElementById('auth-alert');
            if (alertEl) {
                alertEl.textContent = message;
                alertEl.className = `auth-alert ${type}`;
                alertEl.classList.remove('hidden');
            }
        },

        clearAuthAlert: function() {
            const alertEl = document.getElementById('auth-alert');
            if (alertEl) {
                alertEl.classList.add('hidden');
                alertEl.textContent = "";
            }
        },

        toggleAppVisibility: function(isAuthenticated) {
            const authContainer = document.getElementById('auth-container');
            const sidebar = document.getElementById('sidebar');
            const mobileBar = document.querySelector('.mobile-nav-bar');
            const mainViewport = document.getElementById('main-viewport');
            
            if (isAuthenticated) {
                if (authContainer) authContainer.classList.add('hidden');
                if (sidebar) sidebar.classList.remove('hidden');
                if (mobileBar) mobileBar.classList.remove('hidden');
                if (mainViewport) mainViewport.classList.remove('hidden');
            } else {
                if (authContainer) authContainer.classList.remove('hidden');
                if (sidebar) sidebar.classList.add('hidden');
                if (mobileBar) mobileBar.classList.add('hidden');
                if (mainViewport) mainViewport.classList.add('hidden');
            }
        },

        handleLogin: async function(e) {
            if (e) e.preventDefault();
            const email = document.getElementById('login-email').value;
            const password = document.getElementById('login-password').value;
            const btn = document.getElementById('btn-login-submit');
            
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = `<span class="material-symbols-outlined spinner" style="font-size: 18px; animation: spin 1s linear infinite; margin-right: 4px; vertical-align: middle;">sync</span> Logging in...`;
            }
            
            this.clearAuthAlert();
            try {
                const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
                if (error) {
                    if (error.message && (error.message.includes("Email not confirmed") || error.message.includes("confirm your email"))) {
                        this.currentVerifyEmail = email;
                        this.showAuthView('verify-waiting');
                        this.startResendCooldown();
                        return;
                    }
                    throw error;
                }
            } catch (err) {
                this.showAuthAlert(this.mapAuthError(err));
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size: 18px; vertical-align: middle;">login</span> Login`;
                }
            }
        },

        handleSignup: async function(e) {
            if (e) e.preventDefault();
            const email = document.getElementById('signup-email').value;
            const password = document.getElementById('signup-password').value;
            const confirmPassword = document.getElementById('signup-confirm-password').value;
            const btn = document.getElementById('btn-signup-submit');
            
            if (password.length < 6) {
                this.showAuthAlert("Password must be at least 6 characters long.");
                return;
            }
            if (password !== confirmPassword) {
                this.showAuthAlert("Passwords do not match");
                return;
            }
            
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = `<span class="material-symbols-outlined spinner" style="font-size: 18px; animation: spin 1s linear infinite; margin-right: 4px; vertical-align: middle;">sync</span> Creating Account...`;
            }
            
            this.clearAuthAlert();
            try {
                setTimeout(() => {
                    if (btn && btn.disabled) {
                        btn.innerHTML = `<span class="material-symbols-outlined spinner" style="font-size: 18px; animation: spin 1s linear infinite; margin-right: 4px; vertical-align: middle;">sync</span> Sending Verification Email...`;
                    }
                }, 1000);

                const { data, error } = await supabaseClient.auth.signUp({ email, password });
                if (error) throw error;
                
                this.currentVerifyEmail = email;
                this.showAuthView('verify-waiting');
                this.startResendCooldown();
            } catch (err) {
                this.showAuthAlert(this.mapAuthError(err));
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size: 18px; vertical-align: middle;">person_add</span> Create Account`;
                }
            }
        },

        handleForgotPassword: async function(e) {
            if (e) e.preventDefault();
            const email = document.getElementById('forgot-email').value;
            const btn = document.getElementById('btn-forgot-submit');
            
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = `<span class="material-symbols-outlined spinner" style="font-size: 18px; animation: spin 1s linear infinite; margin-right: 4px; vertical-align: middle;">sync</span> Sending Reset Link...`;
            }
            
            this.clearAuthAlert();
            try {
                const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
                    redirectTo: window.location.origin
                });
                if (error) throw error;
                this.showAuthAlert("Password reset email sent! Check your inbox.", "success");
            } catch (err) {
                this.showAuthAlert(this.mapAuthError(err));
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size: 18px; vertical-align: middle;">mail</span> Send Reset Link`;
                }
            }
        },

        handleResendVerification: async function(e) {
            if (e) e.preventDefault();
            if (!this.currentVerifyEmail) {
                this.showAuthAlert("No email address found to resend verification.");
                return;
            }
            
            const btn = document.getElementById('btn-resend-email');
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = `<span class="material-symbols-outlined spinner" style="font-size: 18px; animation: spin 1s linear infinite; margin-right: 4px; vertical-align: middle;">sync</span> Sending Verification Email...`;
            }
            this.clearAuthAlert();
            
            try {
                const { error } = await supabaseClient.auth.resend({
                    type: 'signup',
                    email: this.currentVerifyEmail
                });
                if (error) throw error;
                this.showAuthAlert("Verification email resent! Please check your inbox.", "success");
                this.startResendCooldown();
            } catch (err) {
                this.showAuthAlert(this.mapAuthError(err));
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = `Resend Verification Email`;
                }
            }
        },

        startResendCooldown: function() {
            const btn = document.getElementById('btn-resend-email');
            if (!btn) return;
            
            let timeLeft = 60;
            btn.disabled = true;
            
            if (this.resendInterval) clearInterval(this.resendInterval);
            
            btn.innerHTML = `<span class="material-symbols-outlined spinner" style="font-size: 18px; animation: spin 1s linear infinite; margin-right: 4px; vertical-align: middle;">sync</span> Resend Email (${timeLeft}s)`;
            
            this.resendInterval = setInterval(() => {
                timeLeft--;
                if (timeLeft <= 0) {
                    clearInterval(this.resendInterval);
                    btn.disabled = false;
                    btn.innerHTML = `Resend Verification Email`;
                } else {
                    btn.innerHTML = `<span class="material-symbols-outlined spinner" style="font-size: 18px; animation: spin 1s linear infinite; margin-right: 4px; vertical-align: middle;">sync</span> Resend Email (${timeLeft}s)`;
                }
            }, 1000);
        },

        handleResetPasswordSubmit: async function(e) {
            if (e) e.preventDefault();
            const password = document.getElementById('reset-password').value;
            const confirmPassword = document.getElementById('reset-confirm-password').value;
            const btn = document.getElementById('btn-reset-submit');
            
            if (password.length < 6) {
                this.showAuthAlert("Password must be at least 6 characters long.");
                return;
            }
            if (password !== confirmPassword) {
                this.showAuthAlert("Passwords do not match.");
                return;
            }
            
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = `<span class="material-symbols-outlined spinner" style="font-size: 18px; animation: spin 1s linear infinite; margin-right: 4px; vertical-align: middle;">sync</span> Updating Password...`;
            }
            
            this.clearAuthAlert();
            try {
                const { error } = await supabaseClient.auth.updateUser({ password });
                if (error) throw error;
                
                // Clear recovery state
                localStorage.removeItem('in_password_recovery');
                
                this.showAuthAlert("Password updated successfully! Redirecting to login...", "success");
                
                // Sign out so they have to log in with their new password
                await supabaseClient.auth.signOut();
                
                setTimeout(() => {
                    this.showAuthView('login');
                }, 3000);
            } catch (err) {
                this.showAuthAlert(this.mapAuthError(err));
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size: 18px; vertical-align: middle; margin-right: 4px;">lock_reset</span> Update Password`;
                }
            }
        },

        handleCancelResetPassword: async function() {
            localStorage.removeItem('in_password_recovery');
            try {
                await supabaseClient.auth.signOut();
            } catch (e) {
                console.error("Sign out failed during cancel recovery:", e);
            }
            this.showAuthView('login');
        },

        handleLogout: async function() {
            try {
                const { error } = await supabaseClient.auth.signOut();
                if (error) throw error;
            } catch (err) {
                console.error("Logout failed:", err);
            }
        },

        handleAccountClick: function() {
            console.log("Account Settings clicked.");
        },

        updateSidebarAccount: function() {
            const emailEl = document.getElementById('sidebar-account-email');
            if (emailEl) {
                emailEl.textContent = (currentUser && currentUser.email) ? currentUser.email : "Not Logged In";
            }
        },

        enterApplication: async function(session) {
            currentUser = session.user;
            this.updateSidebarAccount();
            this.toggleAppVisibility(true);
            
            // Show premium loading overlay
            const mainViewport = document.getElementById('main-viewport');
            let loader = document.getElementById('db-loading-overlay');
            if (!loader && mainViewport) {
                loader = document.createElement('div');
                loader.id = 'db-loading-overlay';
                loader.style = 'position:fixed; inset:0; z-index:9998; background:var(--color-bg); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px;';
                loader.innerHTML = `
                    <span class="material-symbols-outlined" style="font-size:48px; color:var(--color-accent-purple); animation: spin 1s linear infinite;">insights</span>
                    <span style="font-family:var(--font-body); font-size:14px; opacity:0.8; color:var(--color-primary-text);">Syncing with Command Center...</span>
                `;
                if (!document.getElementById('spin-style')) {
                    const style = document.createElement('style');
                    style.id = 'spin-style';
                    style.innerHTML = `@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`;
                    document.head.appendChild(style);
                }
                document.body.appendChild(loader);
            }

            try {
                await this.loadStateFromSupabase();
            } catch (err) {
                console.error("Failed to load state from Supabase, falling back to localStorage:", err);
                this.loadStateFromLocalStorage();
            } finally {
                if (loader) loader.remove();
            }

            // Apply layout settings and theme dynamically
            this.applyTheme(state.appSettings.theme || 'dark-aurora');
            this.initHeroAndCornerUI();
            this.initTableResizer();
            this.initCustomDropdowns();
            this.renderAll();
            
            const currentPathName = window.location.pathname;
            const cleanPathName = currentPathName.length > 1 && currentPathName.endsWith('/') ? currentPathName.slice(0, -1) : currentPathName;
            const initialPage = pathToPageMap[cleanPathName] || 'dashboard';
            this.switchPage(initialPage, false);
            
            // Initialize sidebar collapse state
            const sidebarCollapsed = state.sidebarCollapsed === true;
            const sidebar = document.getElementById('sidebar');
            const viewport = document.getElementById('main-viewport');
            if (sidebar) {
                if (sidebarCollapsed) {
                    sidebar.classList.add('collapsed');
                    if (viewport) viewport.classList.add('collapsed-sidebar');
                    const collapseIcon = document.getElementById('collapse-icon');
                    if (collapseIcon) collapseIcon.textContent = 'keyboard_double_arrow_right';
                } else {
                    sidebar.classList.remove('collapsed');
                    if (viewport) viewport.classList.remove('collapsed-sidebar');
                    const collapseIcon = document.getElementById('collapse-icon');
                    if (collapseIcon) collapseIcon.textContent = 'keyboard_double_arrow_left';
                }
            }
        },

        mapAuthError: function(err) {
            if (!err) return "An unknown error occurred.";
            const msg = err.message || "";
            const code = err.code || "";
            
            // Map common error patterns
            if (msg.includes("already registered") || msg.includes("already exists") || code === "user_already_exists") {
                return "Email already registered.";
            }
            if (msg.includes("Invalid login credentials") || msg.includes("invalid claim") || msg.includes("Invalid email or password") || msg.includes("should be a valid email")) {
                return "Invalid email or password.";
            }
            if (msg.includes("Email link expired") || msg.includes("OTP expired") || code === "otp_expired") {
                return "Verification link expired.";
            }
            if (msg.includes("reset link") || msg.includes("recovery link") || msg.includes("expired")) {
                return "Reset link expired.\nPlease request a new one.";
            }
            if (msg.includes("NetworkError") || msg.includes("fetch") || msg.includes("network")) {
                return "Connection lost.\nPlease try again.";
            }
            return msg;
        },

        openOverlay: function(overlayId, closeFn) {
            if (openOverlays.some(o => o.id === overlayId)) return;
            openOverlays.push({ id: overlayId, close: closeFn });
            
            // Lock body scroll (both html and body for mobile coverage)
            document.documentElement.style.overflow = 'hidden';
            document.body.style.overflow = 'hidden';

            if (['config-section-modal', 'add-widget-modal', 'config-widget-modal'].includes(overlayId)) {
                app.updateWidgetWorkflowVisibility();
            }
        },

        closeOverlay: function(overlayId) {
            const idx = openOverlays.findIndex(o => o.id === overlayId);
            if (idx > -1) {
                openOverlays.splice(idx, 1);
            }

            // Restore body scroll if no overlays left open
            if (openOverlays.length === 0) {
                document.documentElement.style.overflow = '';
                document.body.style.overflow = '';
            }

            if (['config-section-modal', 'add-widget-modal', 'config-widget-modal'].includes(overlayId)) {
                app.updateWidgetWorkflowVisibility();
            }
        },

        updateWidgetWorkflowVisibility: function() {
            const sectionModal = document.getElementById('config-section-modal');
            const addWidgetModal = document.getElementById('add-widget-modal');
            const configWidgetModal = document.getElementById('config-widget-modal');
            
            const isConfigWidgetOpen = openOverlays.some(o => o.id === 'config-widget-modal');
            const isAddWidgetOpen = openOverlays.some(o => o.id === 'add-widget-modal');
            const isSectionConfigActive = app.activeConfigSectionId !== null;
            
            if (configWidgetModal) {
                if (isConfigWidgetOpen) {
                    configWidgetModal.classList.remove('hidden');
                } else {
                    configWidgetModal.classList.add('hidden');
                }
            }
            
            if (addWidgetModal) {
                if (isAddWidgetOpen) {
                    addWidgetModal.classList.remove('hidden');
                } else {
                    addWidgetModal.classList.add('hidden');
                }
            }
            
            if (sectionModal) {
                if (isSectionConfigActive && !isConfigWidgetOpen && !isAddWidgetOpen) {
                    sectionModal.classList.remove('hidden');
                } else {
                    sectionModal.classList.add('hidden');
                }
            }
        },

        closeEntireWidgetWorkflow: function() {
            app.closeOverlay('config-widget-modal');
            app.closeOverlay('add-widget-modal');
            app.closeOverlay('config-section-modal');
            
            const configWidgetModal = document.getElementById('config-widget-modal');
            const addWidgetModal = document.getElementById('add-widget-modal');
            const sectionModal = document.getElementById('config-section-modal');
            if (configWidgetModal) configWidgetModal.classList.add('hidden');
            if (addWidgetModal) addWidgetModal.classList.add('hidden');
            if (sectionModal) sectionModal.classList.add('hidden');

            app.activeConfigSectionId = null;
            app.activeAddWidgetSectionId = null;
            app.tempConfigWidgets = [];
            
            app.updateWidgetWorkflowVisibility();
        },

        openTradeDetails: function(tradeId) {
            const t = state.trades.find(x => x.id === tradeId);
            if (!t) return;

            const modal = document.getElementById('trade-details-modal');
            if (!modal) return;

            // Fill standard fields
            document.getElementById('detail-title').textContent = (t.trade && t.trade.trim()) ? t.trade.trim() : "Untitled Trade";
            
            const dateStr = t.date ? new Date(t.date).toLocaleDateString(undefined, { 
                weekday: 'long', 
                year: 'numeric', 
                month: 'long', 
                day: 'numeric' 
            }) : "Unknown Date";
            document.getElementById('detail-date').textContent = dateStr;

            const badgeDir = document.getElementById('detail-badge-direction');
            if (badgeDir) {
                badgeDir.textContent = t.direction || "Long";
                badgeDir.className = `badge ${t.direction === 'Short' ? 'badge-short' : 'badge-long'}`;
            }

            const pl = parseFloat(t.pl || 0);
            const valPnl = document.getElementById('detail-val-pnl');
            if (valPnl) {
                valPnl.textContent = this.formatCurrency(pl);
                valPnl.className = `detail-meta-value font-mono ${pl >= 0 ? 'text-profit' : 'text-loss'}`;
            }

            const roe = parseFloat(t.roe || 0);
            const valRoe = document.getElementById('detail-val-roe');
            if (valRoe) {
                valRoe.textContent = `${pl >= 0 ? '+' : ''}${roe}%`;
                valRoe.className = `detail-meta-value font-mono ${pl >= 0 ? 'text-profit' : 'text-loss'}`;
            }

            const valCapital = document.getElementById('detail-val-capital');
            if (valCapital) valCapital.textContent = this.formatCurrency(parseFloat(t.capital || 0));

            const valLeverage = document.getElementById('detail-val-leverage');
            if (valLeverage) valLeverage.textContent = t.leverage ? `${t.leverage}x` : '—';

            const valStrategy = document.getElementById('detail-val-strategy');
            if (valStrategy) valStrategy.textContent = t.strategy || '—';

            const valRating = document.getElementById('detail-val-rating');
            if (valRating) valRating.textContent = t.rating || '—';

            // Mistakes Section
            const mistakesContainer = document.getElementById('detail-mistakes-container');
            if (mistakesContainer) {
                mistakesContainer.innerHTML = "";
                if (t.mistakes && t.mistakes.length > 0) {
                    t.mistakes.forEach(m => {
                        const span = document.createElement('span');
                        span.className = "detail-tag mistake";
                        span.textContent = m;
                        mistakesContainer.appendChild(span);
                    });
                } else {
                    mistakesContainer.innerHTML = `<span class="opacity-40 italic text-xs">No behavioral mistakes logged. Good discipline!</span>`;
                }
            }

            // Notes Section
            const notesContainer = document.getElementById('detail-notes-container');
            if (notesContainer) {
                notesContainer.innerHTML = t.notes ? this.escapeHtml(t.notes) : `<span class="opacity-40 italic text-xs">No notes logged for this trade.</span>`;
            }

            // Custom Fields Section
            const cfSection = document.getElementById('detail-custom-fields-section');
            const cfContainer = document.getElementById('detail-custom-fields-container');
            if (cfContainer && cfSection) {
                cfContainer.innerHTML = "";
                const customFields = state.columns.filter(c => c.isCustom);
                if (customFields.length > 0) {
                    cfSection.classList.remove('hidden');
                    customFields.forEach(col => {
                        const item = document.createElement('div');
                        item.className = "detail-meta-item";
                        
                        let val = t[col.id] !== undefined ? t[col.id] : "—";
                        if (col.type === 'number' && val !== "—") {
                            val = parseFloat(val).toLocaleString();
                        } else if (col.type === 'checkbox') {
                            val = val === true ? "Yes" : "No";
                        }

                        item.innerHTML = `
                            <span class="detail-meta-label">${col.label}</span>
                            <span class="detail-meta-value">${val}</span>
                        `;
                        cfContainer.appendChild(item);
                    });
                } else {
                    cfSection.classList.add('hidden');
                }
            }

            // Show drawer modal
            modal.classList.remove('hidden');
            this.openOverlay('trade-details-modal', () => this.closeTradeDetails());
        },

        closeTradeDetails: function() {
            const modal = document.getElementById('trade-details-modal');
            if (modal) modal.classList.add('hidden');
            this.closeOverlay('trade-details-modal');
        },

        closeTradeDetailsOnOverlay: function(e) {
            // DO NOTHING
        },

        switchPage: function(pageId, pushHistory = true) {
            if (localStorage.getItem('in_password_recovery') === 'true') {
                return;
            }
            const activePage = document.getElementById(`page-${pageId}`);
            if (activePage && !activePage.classList.contains('hidden') && !pushHistory) {
                // If already on the page and not pushing history, return early
                return;
            }

            // Hide all page views
            const pages = document.querySelectorAll('.page-view');
            pages.forEach(p => p.classList.add('hidden'));

            // Show active page view
            if (activePage) activePage.classList.remove('hidden');

            // Update nav links active class
            const navLinks = document.querySelectorAll('.sidebar-nav .nav-link');
            navLinks.forEach(link => {
                link.classList.remove('active');
                if (link.id === `nav-link-${pageId}`) {
                    link.classList.add('active');
                }
            });

            // Persist page state
            state.currentPage = pageId;
            localStorage.setItem('edge_current_page', pageId);
            this.saveState();
            this.syncGlobalSettings();

            const path = pageToPathMap[pageId] || '/';
            if (pushHistory) {
                history.pushState({ pageId: pageId }, '', path);
            } else {
                history.replaceState({ pageId: pageId }, '', path);
            }

            // Close mobile sidebar if open
            const sidebar = document.getElementById('sidebar');
            if (sidebar && sidebar.classList.contains('open')) {
                sidebar.classList.remove('open');
            }

            // Redraw charts if switching to dashboard or analytics to avoid canvas size zero layout bugs
            // Reset page edit modes to default View Mode on page switch
            state.goalsEditMode = false;
            state.psychEditMode = false;
            
            // Sync toggle button visual states in DOM if those elements exist
            const btnGoals = document.getElementById('btn-toggle-goals-mode');
            const addBtnGoals = document.getElementById('btn-add-goal');
            if (btnGoals) {
                btnGoals.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px; margin-right: 4px;">edit</span> Edit Mode`;
                btnGoals.classList.remove('btn-primary');
                btnGoals.classList.add('btn-secondary');
            }
            if (addBtnGoals) addBtnGoals.classList.add('hidden');
            
            const btnPsych = document.getElementById('btn-toggle-psych-mode');
            const addBtnPsych = document.getElementById('btn-add-psych-card');
            if (btnPsych) {
                btnPsych.innerHTML = `<span class="material-symbols-outlined" style="font-size:18px; margin-right: 4px;">edit</span> Edit Mode`;
                btnPsych.classList.remove('btn-primary');
                btnPsych.classList.add('btn-secondary');
            }
            if (addBtnPsych) addBtnPsych.classList.add('hidden');

            if (pageId === 'dashboard' || pageId === 'analytics') {
                this.renderCharts();
            }

            if (pageId === 'dashboard') {
                if (this.vantaEffect && typeof this.vantaEffect.resize === 'function') {
                    this.vantaEffect.resize();
                }
            }

            if (pageId === 'goals') {
                this.renderGoalsList();
            }
            if (pageId === 'psychology') {
                this.renderPsychCards();
            }

            // Populate settings page values
            if (pageId === 'settings') {
                this.initSettingsPage();
            }
        },

        toggleSidebarCollapse: function() {
            const sidebar = document.getElementById('sidebar');
            const viewport = document.getElementById('main-viewport');
            if (!sidebar) return;

            const collapsed = sidebar.classList.toggle('collapsed');
            if (viewport) {
                viewport.classList.toggle('collapsed-sidebar', collapsed);
            }

            const collapseIcon = document.getElementById('collapse-icon');
            if (collapseIcon) {
                collapseIcon.textContent = collapsed ? 'keyboard_double_arrow_right' : 'keyboard_double_arrow_left';
            }

            state.sidebarCollapsed = collapsed;
            localStorage.setItem('edge_sidebar_collapsed', collapsed ? 'true' : 'false');
            this.saveState();
        },

        toggleMobileSidebar: function() {
            const sidebar = document.getElementById('sidebar');
            if (sidebar) {
                sidebar.classList.toggle('open');
            }
        },

        // --- Supabase Persistence ---
        loadState: async function() {
            return this.loadStateFromSupabase();
        },

        seedNewUserData: async function(userId) {
            // Seed settings
            const settingsPayload = {
                user_id: userId,
                app_name: DEFAULT_SETTINGS.appName,
                subtitle: DEFAULT_SETTINGS.appSubtitle,
                footer_text: DEFAULT_SETTINGS.footerText,
                currency: DEFAULT_SETTINGS.currency,
                theme: DEFAULT_SETTINGS.theme,
                header_animation: DEFAULT_SETTINGS.headerAnimation === 'enabled',
                preferences: {
                    dashboardEditingMode: DEFAULT_SETTINGS.dashboardEditingMode,
                    enabledDefaultFields: DEFAULT_SETTINGS.enabledDefaultFields,
                    graphPref: DEFAULT_SETTINGS.graphPref,
                    sidebarCollapsed: false,
                    currentPage: 'dashboard',
                    columnConfig: DEFAULT_COLUMNS.map(c => ({ id: c.id, visible: c.visible }))
                }
            };
            const settingsRes = await supabaseClient.from('app_settings').insert([settingsPayload]);
            if (settingsRes.error) {
                console.error("Error seeding app_settings:", settingsRes.error);
                throw new Error("Seeding app_settings failed: " + settingsRes.error.message);
            }

            // Seed default mistakes
            const mistakesPayload = DEFAULT_MISTAKES.map(m => ({
                id: ensureUserScopedUUID(`mistake-${m}`, userId),
                user_id: userId,
                name: m
            }));
            const mistakesRes = await supabaseClient.from('custom_mistakes').insert(mistakesPayload);
            if (mistakesRes.error) console.error("Error seeding custom_mistakes:", mistakesRes.error);

            // Seed default ratings
            const ratingsPayload = DEFAULT_RATINGS.map(r => ({
                id: ensureUserScopedUUID(`rating-${r}`, userId),
                user_id: userId,
                name: r
            }));
            const ratingsRes = await supabaseClient.from('custom_ratings').insert(ratingsPayload);
            if (ratingsRes.error) console.error("Error seeding custom_ratings:", ratingsRes.error);

            // Seed default psychology cards
            const psychPayload = [
                { id: ensureUserScopedUUID('psych-1', userId), user_id: userId, text: "The market pays for discipline, not for activity." },
                { id: ensureUserScopedUUID('psych-2', userId), user_id: userId, text: "Never risk more than 1% per trade. Zero exceptions." },
                { id: ensureUserScopedUUID('psych-3', userId), user_id: userId, text: "Patience over impulse." }
            ];
            const psychRes = await supabaseClient.from('psychology_cards').insert(psychPayload);
            if (psychRes.error) console.error("Error seeding psychology_cards:", psychRes.error);

            // Seed default goals target
            const goalsPayload = [
                { id: ensureUserScopedUUID('monthly-target', userId), user_id: userId, monthly_target: 10000 }
            ];
            const goalsRes = await supabaseClient.from('goals').insert(goalsPayload);
            if (goalsRes.error) console.error("Error seeding goals:", goalsRes.error);

            // Seed default layout sections & widgets
            const sectionsPayload = [];
            const widgetsPayload = [];
            DEFAULT_LAYOUT.sections.forEach((sec, sIdx) => {
                sectionsPayload.push({
                    id: ensureUserScopedUUID(sec.id, userId),
                    user_id: userId,
                    visible: sec.visible !== false,
                    section_name: sec.id,
                    section_order: sIdx,
                    config: {
                        label: sec.label,
                        collapsed: sec.collapsed === true,
                        sort_order: sIdx,
                        original_id: sec.id
                    }
                });
                
                if (sec.widgets) {
                    sec.widgets.forEach((w, wIdx) => {
                        const widgetConfig = {
                            type: w.type,
                            settings: w.settings || {},
                            sort_order: wIdx,
                            original_id: w.id
                        };
                        
                        // Seed default goals in goals widget settings
                        if (w.id === 'widget-goals-wrapper') {
                            widgetConfig.settings = {
                                challenge: "No revenge trades this month.",
                                list: [
                                    { id: 'goal-1', text: "No revenge trades this month.", completed: false },
                                    { id: 'goal-2', text: "Maximum 2 trades per day.", completed: false },
                                    { id: 'goal-3', text: "Follow stop loss on every trade.", completed: false }
                                ]
                            };
                        }
                        
                        widgetsPayload.push({
                            id: ensureUserScopedUUID(w.id, userId),
                            user_id: userId,
                            section_id: ensureUserScopedUUID(sec.id, userId),
                            visible: w.visible !== false,
                            widget_type: w.type,
                            widget_order: wIdx,
                            config: widgetConfig
                        });
                    });
                }
            });

            const secRes = await supabaseClient.from('dashboard_sections').insert(sectionsPayload);
            if (secRes.error) console.error("Error seeding dashboard_sections:", secRes.error);
            
            let widRes = { error: null };
            if (!secRes.error) {
                widRes = await supabaseClient.from('dashboard_widgets').insert(widgetsPayload);
                if (widRes.error) console.error("Error seeding dashboard_widgets:", widRes.error);
            }
        },

        loadStateFromSupabase: async function() {
            if (!currentUser) return;
            const userId = currentUser.id;

            // Load all tables in parallel using schema-valid orders/filters
            const [
                settingsRes,
                tradesRes,
                goalsRes,
                psychRes,
                sectionsRes,
                widgetsRes,
                fieldsRes,
                ratingsRes,
                mistakesRes
            ] = await Promise.all([
                supabaseClient.from('app_settings').select('*').eq('user_id', userId),
                supabaseClient.from('trades').select('*').eq('user_id', userId),
                supabaseClient.from('goals').select('*').eq('user_id', userId),
                supabaseClient.from('psychology_cards').select('*').eq('user_id', userId).order('display_order', { ascending: true }),
                supabaseClient.from('dashboard_sections').select('*').eq('user_id', userId).order('section_order', { ascending: true }),
                supabaseClient.from('dashboard_widgets').select('*').eq('user_id', userId).order('widget_order', { ascending: true }),
                supabaseClient.from('custom_fields').select('*').eq('user_id', userId).order('display_order', { ascending: true }),
                supabaseClient.from('custom_ratings').select('*').eq('user_id', userId).order('display_order', { ascending: true }),
                supabaseClient.from('custom_mistakes').select('*').eq('user_id', userId).order('display_order', { ascending: true })
            ]);

            // Check if any query failed
            const queryErrors = [
                settingsRes.error, tradesRes.error, goalsRes.error, psychRes.error,
                sectionsRes.error, widgetsRes.error, fieldsRes.error, ratingsRes.error, mistakesRes.error
            ].filter(Boolean);

            if (queryErrors.length > 0) {
                console.error("Database queries failed:", queryErrors);
                throw new Error("Supabase query failed: " + queryErrors.map(e => e.message).join(", "));
            }

            // Check if settings exist. If not, this is a new user!
            if (!settingsRes.data || settingsRes.data.length === 0) {
                console.log("No settings found. Seeding default data for user:", userId);
                await this.seedNewUserData(userId);
                // Re-load the state now that it is seeded
                return this.loadStateFromSupabase();
            }

            // Populate settings
            const settingsData = settingsRes.data[0];
            state.appSettingsDbId = settingsData.id;
            const prefs = settingsData.preferences || {};
            state.appSettings = {
                appName: settingsData.app_name || DEFAULT_SETTINGS.appName,
                appSubtitle: settingsData.subtitle || DEFAULT_SETTINGS.appSubtitle,
                footerText: settingsData.footer_text || DEFAULT_SETTINGS.footerText,
                currency: settingsData.currency || DEFAULT_SETTINGS.currency,
                theme: settingsData.theme || DEFAULT_SETTINGS.theme,
                headerAnimation: settingsData.header_animation === null || settingsData.header_animation === undefined
                    ? DEFAULT_SETTINGS.headerAnimation
                    : (settingsData.header_animation ? 'enabled' : 'disabled'),
                dashboardEditingMode: prefs.dashboardEditingMode || DEFAULT_SETTINGS.dashboardEditingMode,
                enabledDefaultFields: prefs.enabledDefaultFields || DEFAULT_SETTINGS.enabledDefaultFields,
                graphPref: prefs.graphPref || DEFAULT_SETTINGS.graphPref,
                savedStrategies: prefs.savedStrategies || [...DEFAULT_SETTINGS.savedStrategies],
                savedSources: prefs.savedSources || [...DEFAULT_SETTINGS.savedSources]
            };

            // Set app page states
            state.currentPage = prefs.currentPage || 'dashboard';
            state.sidebarCollapsed = prefs.sidebarCollapsed || false;

            // Populate trades
            state.trades = (tradesRes.data || []).map(mapTradeFromDb);

            // Populate custom fields (columns)
            state.columns = JSON.parse(JSON.stringify(DEFAULT_COLUMNS));
            if (fieldsRes.data && fieldsRes.data.length > 0) {
                fieldsRes.data.forEach(col => {
                    let type = col.field_type;
                    let visible = true;
                    let options = undefined;
                    
                    if (type && type.startsWith('{')) {
                        try {
                            const parsed = JSON.parse(type);
                            type = parsed.type;
                            visible = parsed.visible !== false;
                            options = parsed.options;
                        } catch (e) {
                            console.error("Failed to parse field type JSON:", e);
                        }
                    }

                    // Avoid duplicate columns if somehow loaded twice
                    if (!state.columns.some(c => c.id === col.id)) {
                        state.columns.push({
                            id: col.id,
                            label: col.field_name,
                            type: type,
                            visible: visible,
                            isCustom: true,
                            options: options
                        });
                    }
                });
            }

            // Restore column visibility & order from preferences
            if (prefs.columnConfig && Array.isArray(prefs.columnConfig)) {
                const columnMap = new Map(state.columns.map(c => [c.id, c]));
                const orderedColumns = [];
                
                prefs.columnConfig.forEach(cfg => {
                    const colObj = columnMap.get(cfg.id);
                    if (colObj) {
                        colObj.visible = cfg.visible !== false;
                        orderedColumns.push(colObj);
                        columnMap.delete(cfg.id);
                    }
                });
                
                for (const colObj of columnMap.values()) {
                    orderedColumns.push(colObj);
                }
                state.columns = orderedColumns;
            }

            // Populate mistakes
            if (mistakesRes.data && mistakesRes.data.length > 0) {
                state.mistakes = mistakesRes.data.map(m => m.name);
            } else {
                state.mistakes = [...DEFAULT_MISTAKES];
            }

            // Populate setup ratings
            if (ratingsRes.data && ratingsRes.data.length > 0) {
                state.setupRatings = ratingsRes.data.map(r => r.name);
            } else {
                state.setupRatings = [...DEFAULT_RATINGS];
            }

            // Populate psychology cards
            if (psychRes.data && psychRes.data.length > 0) {
                state.psychCards = psychRes.data.map(p => ({
                    id: p.id,
                    text: p.text
                }));
            } else if (prefs.psychCards && Array.isArray(prefs.psychCards)) {
                state.psychCards = prefs.psychCards;
            } else {
                state.psychCards = [
                    { id: 'psych-1', text: "The market pays for discipline, not for activity." },
                    { id: 'psych-2', text: "Never risk more than 1% per trade. Zero exceptions." },
                    { id: 'psych-3', text: "Patience over impulse." }
                ];
            }

            // Populate layout (sections and widgets)
            const dbSections = sectionsRes.data || [];
            const dbWidgets = widgetsRes.data || [];
            
            if (dbSections.length > 0) {
                // Reconstruct state.layout
                const sections = dbSections.map(sec => {
                    let config = {};
                    try {
                        config = typeof sec.config === 'string' ? JSON.parse(sec.config) : (sec.config || {});
                    } catch (e) {
                        console.error("Error parsing section config:", e);
                    }

                    const widgets = dbWidgets
                        .filter(w => w.section_id === sec.id)
                        .map(w => {
                            let wConfig = {};
                            try {
                                wConfig = typeof w.config === 'string' ? JSON.parse(w.config) : (w.config || {});
                            } catch (e) {
                                console.error("Error parsing widget config:", e);
                            }
                            return {
                                id: wConfig.original_id || w.id,
                                type: wConfig.type || w.id,
                                visible: w.visible !== false,
                                settings: wConfig.settings || {},
                                sort_order: wConfig.sort_order || 0
                            };
                        });
                    
                    // Sort widgets by sort_order
                    widgets.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
                        
                    return {
                        id: config.original_id || sec.id,
                        label: config.label || sec.id,
                        visible: sec.visible !== false,
                        collapsed: config.collapsed === true,
                        widgets: widgets,
                        sort_order: config.sort_order || 0,
                        isCustom: config.isCustom === true,
                        description: config.description || ''
                    };
                });
                
                // Sort sections by sort_order
                sections.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
                state.layout = { sections };
            } else {
                state.layout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
            }

            // Populate goals from goals table and goals widget settings
            state.goals = {
                target: 10000,
                challenge: "No revenge trades this month.",
                list: [
                    { id: 'goal-1', text: "No revenge trades this month.", completed: false },
                    { id: 'goal-2', text: "Maximum 2 trades per day.", completed: false },
                    { id: 'goal-3', text: "Follow stop loss on every trade.", completed: false }
                ]
            };

            const targetRow = (goalsRes.data || []).find(g => g.id === 'monthly-target' || g.id === ensureUserScopedUUID('monthly-target', userId));
            if (targetRow) {
                state.goals.target = parseFloat(targetRow.monthly_target || 10000);
            }

            // Extract goals list and challenge from widget-goals-wrapper if present
            if (state.layout && state.layout.sections) {
                let goalsWidget = null;
                for (const sec of state.layout.sections) {
                    if (sec.widgets) {
                        const gw = sec.widgets.find(w => w.id === 'widget-goals-wrapper');
                        if (gw) {
                            goalsWidget = gw;
                            break;
                        }
                    }
                }
                if (goalsWidget && goalsWidget.settings && goalsWidget.settings.list) {
                    state.goals.list = goalsWidget.settings.list;
                    state.goals.challenge = goalsWidget.settings.challenge || state.goals.challenge;
                } else if (prefs.goals) {
                    if (prefs.goals.list) state.goals.list = prefs.goals.list;
                    if (prefs.goals.challenge) state.goals.challenge = prefs.goals.challenge;
                }
            }

            // Deduplicate layout sections to prevent duplicate UI elements
            if (state.layout && state.layout.sections && Array.isArray(state.layout.sections)) {
                const seen = new Set();
                state.layout.sections = state.layout.sections.filter(sec => {
                    if (!sec || !sec.id) return false;
                    if (seen.has(sec.id)) return false;
                    seen.add(sec.id);
                    return true;
                });
            }

            // Reconstruct state.layout.widgets dictionary to stay in sync with database widget visibilities
            state.layout.widgets = {};
            if (state.layout && state.layout.sections) {
                state.layout.sections.forEach(sec => {
                    if (sec.widgets) {
                        sec.widgets.forEach(w => {
                            state.layout.widgets[w.id] = w.visible !== false;
                        });
                    }
                });
            }

            // Enforce Total P&L card to always be first in metrics section
            this.enforceTotalPLFirst();

            // Save a deep copy of the state for dirty-checking
            this._savedState = JSON.parse(JSON.stringify({
                appSettings: state.appSettings,
                trades: state.trades,
                columns: state.columns,
                mistakes: state.mistakes,
                setupRatings: state.setupRatings,
                psychCards: state.psychCards,
                goals: state.goals,
                layout: state.layout,
                currentPage: state.currentPage,
                sidebarCollapsed: state.sidebarCollapsed
            }));

            // If settings exist, but dashboard sections are empty, force sync current state/defaults to Supabase.
            if (dbSections.length === 0) {
                console.log("Database layout was empty. Performing initial forced sync to populate defaults...");
                await this.syncStateToSupabase(true);
            } else {
                this.updateSyncStatus('synced');
            }
        },

        enforceTotalPLFirst: function() {
            if (state.layout && state.layout.sections) {
                const metricsSec = state.layout.sections.find(s => s.id === 'metrics');
                if (metricsSec) {
                    if (!metricsSec.widgets) metricsSec.widgets = [];
                    
                    const desiredOrder = [
                        'metric-total-pl',
                        'metric-win-rate',
                        'metric-total-trades',
                        'metric-best-day',
                        'metric-worst-day',
                        'metric-avg-win',
                        'metric-avg-loss',
                        'metric-monthly-progress'
                    ];
                    
                    const metricsWidgets = [];
                    const otherWidgets = [];
                    
                    metricsSec.widgets.forEach(w => {
                        if (desiredOrder.includes(w.id)) {
                            metricsWidgets.push(w);
                        } else {
                            otherWidgets.push(w);
                        }
                    });
                    
                    metricsWidgets.sort((a, b) => desiredOrder.indexOf(a.id) - desiredOrder.indexOf(b.id));
                    
                    let plWidget = metricsWidgets.find(w => w.id === 'metric-total-pl');
                    if (!plWidget) {
                        plWidget = { id: 'metric-total-pl', type: 'pnl-card', visible: true, settings: {} };
                        metricsWidgets.unshift(plWidget);
                    }
                    plWidget.visible = true;
                    
                    metricsSec.widgets = [...metricsWidgets, ...otherWidgets];
                }
            }
        },
        loadStateFromLocalStorage: function() {
            try {
                // App settings
                const settingsData = localStorage.getItem('edge_settings');
                if (settingsData) {
                    state.appSettings = JSON.parse(settingsData);
                    if (!state.appSettings.savedStrategies) {
                        state.appSettings.savedStrategies = [...DEFAULT_SETTINGS.savedStrategies];
                    }
                    if (!state.appSettings.savedSources) {
                        state.appSettings.savedSources = [...DEFAULT_SETTINGS.savedSources];
                    }
                } else {
                    state.appSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
                }

                // Trades
                const tradesData = localStorage.getItem('edge_trades');
                if (tradesData) {
                    state.trades = JSON.parse(tradesData);
                } else {
                    state.trades = [];
                }

                // Columns
                const columnsData = localStorage.getItem('edge_columns');
                if (columnsData) {
                    state.columns = JSON.parse(columnsData);
                } else {
                    state.columns = JSON.parse(JSON.stringify(DEFAULT_COLUMNS));
                }

                // Mistakes
                const mistakesData = localStorage.getItem('edge_mistakes');
                if (mistakesData) {
                    state.mistakes = JSON.parse(mistakesData);
                } else {
                    state.mistakes = [...DEFAULT_MISTAKES];
                }

                // Setup ratings
                const ratingsData = localStorage.getItem('edge_setup_ratings');
                if (ratingsData) {
                    state.setupRatings = JSON.parse(ratingsData);
                } else {
                    state.setupRatings = [...DEFAULT_RATINGS];
                }

                // Psychology cards
                const psychData = localStorage.getItem('edge_psych_cards');
                if (psychData) {
                    state.psychCards = JSON.parse(psychData);
                } else {
                    state.psychCards = [
                        { id: 'psych-1', text: "The market pays for discipline, not for activity." },
                        { id: 'psych-2', text: "Never risk more than 1% per trade. Zero exceptions." },
                        { id: 'psych-3', text: "Patience over impulse." }
                    ];
                }

                // Goals
                const goalsData = localStorage.getItem('edge_goals');
                const goalsListData = localStorage.getItem('edge_goals_list');
                state.goals = {
                    target: 10000,
                    challenge: "No revenge trades this month.",
                    list: [
                        { id: 'goal-1', text: "No revenge trades this month.", completed: false },
                        { id: 'goal-2', text: "Maximum 2 trades per day.", completed: false },
                        { id: 'goal-3', text: "Follow stop loss on every trade.", completed: false }
                    ]
                };
                if (goalsData) {
                    const parsedGoals = JSON.parse(goalsData);
                    state.goals.target = parsedGoals.target || 10000;
                    state.goals.challenge = parsedGoals.challenge || "";
                }
                if (goalsListData) {
                    state.goals.list = JSON.parse(goalsListData);
                }

                // Layout
                const layoutData = localStorage.getItem('edge_layout');
                if (layoutData) {
                    state.layout = JSON.parse(layoutData);
                } else {
                    state.layout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
                }

                this.enforceTotalPLFirst();
            } catch (e) {
                console.error("Failed to load from local storage:", e);
            }
        },

        saveStateToLocalStorage: function() {
            try {
                localStorage.setItem('edge_settings', JSON.stringify(state.appSettings));
                localStorage.setItem('edge_trades', JSON.stringify(state.trades));
                localStorage.setItem('edge_columns', JSON.stringify(state.columns));
                localStorage.setItem('edge_mistakes', JSON.stringify(state.mistakes));
                localStorage.setItem('edge_setup_ratings', JSON.stringify(state.setupRatings));
                localStorage.setItem('edge_psych_cards', JSON.stringify(state.psychCards));
                localStorage.setItem('edge_goals', JSON.stringify({
                    target: state.goals.target,
                    challenge: state.goals.challenge
                }));
                localStorage.setItem('edge_goals_list', JSON.stringify(state.goals.list));
                localStorage.setItem('edge_layout', JSON.stringify(state.layout));
            } catch (e) {
                console.error("Failed to save to local storage:", e);
            }
        },

        _saveTimeout: null,
        _savedState: null,

        saveState: function(immediate = false) {
            this.saveStateToLocalStorage();
            if (this._saveTimeout) clearTimeout(this._saveTimeout);
            this.updateSyncStatus('syncing');
            if (immediate) {
                this.syncStateToSupabase();
            } else {
                this._saveTimeout = setTimeout(() => {
                    this.syncStateToSupabase();
                }, 1000);
            }
        },

        syncStateToSupabase: async function(force = false) {
            if (!currentUser) return;
            const userId = currentUser.id;
            
            if (!this._savedState && !force) {
                return;
            }

            this.updateSyncStatus('syncing');
            let hasSyncError = false;

            try {
                // Compute all changed flags up front to avoid step-by-step dirty checking side effects
                const settingsChanged = force || !this._savedState || 
                    JSON.stringify(state.appSettings) !== JSON.stringify(this._savedState.appSettings) ||
                    state.currentPage !== this._savedState.currentPage ||
                    state.sidebarCollapsed !== this._savedState.sidebarCollapsed ||
                    JSON.stringify(state.columns) !== JSON.stringify(this._savedState.columns) ||
                    JSON.stringify(state.goals) !== JSON.stringify(this._savedState.goals) ||
                    JSON.stringify(state.psychCards) !== JSON.stringify(this._savedState.psychCards);

                const tradesChanged = force || !this._savedState || JSON.stringify(state.trades) !== JSON.stringify(this._savedState.trades);
                const columnsChanged = force || !this._savedState || JSON.stringify(state.columns) !== JSON.stringify(this._savedState.columns);
                const mistakesChanged = force || !this._savedState || JSON.stringify(state.mistakes) !== JSON.stringify(this._savedState.mistakes);
                const ratingsChanged = force || !this._savedState || JSON.stringify(state.setupRatings) !== JSON.stringify(this._savedState.setupRatings);
                const psychChanged = force || !this._savedState || JSON.stringify(state.psychCards) !== JSON.stringify(this._savedState.psychCards);
                const goalsChanged = force || !this._savedState || JSON.stringify(state.goals) !== JSON.stringify(this._savedState.goals);
                const layoutChanged = force || !this._savedState || JSON.stringify(state.layout) !== JSON.stringify(this._savedState.layout);

                // 1. Sync App Settings
                if (settingsChanged) {
                    if (!state.appSettingsDbId) {
                        const { data: existing } = await supabaseClient.from('app_settings')
                            .select('id')
                            .eq('user_id', userId)
                            .maybeSingle();
                        if (existing && existing.id) {
                            state.appSettingsDbId = existing.id;
                        }
                    }
                    const settingsPayload = {
                        user_id: userId,
                        app_name: state.appSettings.appName,
                        subtitle: state.appSettings.appSubtitle,
                        footer_text: state.appSettings.footerText,
                        currency: state.appSettings.currency,
                        theme: state.appSettings.theme,
                        header_animation: state.appSettings.headerAnimation === 'enabled',
                        preferences: {
                            dashboardEditingMode: state.appSettings.dashboardEditingMode,
                            enabledDefaultFields: state.appSettings.enabledDefaultFields,
                            graphPref: state.appSettings.graphPref,
                            sidebarCollapsed: state.sidebarCollapsed,
                            currentPage: state.currentPage,
                            columnConfig: state.columns.map(c => ({ id: c.id, visible: c.visible })),
                            goals: {
                                challenge: state.goals.challenge,
                                list: state.goals.list
                            },
                            psychCards: state.psychCards,
                            savedStrategies: state.appSettings.savedStrategies,
                            savedSources: state.appSettings.savedSources
                        }
                    };
                    if (state.appSettingsDbId) {
                        settingsPayload.id = state.appSettingsDbId;
                    }
                    const { data, error } = await supabaseClient.from('app_settings')
                        .upsert(settingsPayload)
                        .select('id')
                        .maybeSingle();
                    if (error) {
                        console.error("Error saving settings to Supabase:", error);
                        hasSyncError = true;
                    }
                    else {
                        if (data && data.id) {
                            state.appSettingsDbId = data.id;
                        }
                        if (this._savedState) {
                            this._savedState.appSettings = JSON.parse(JSON.stringify(state.appSettings));
                            this._savedState.currentPage = state.currentPage;
                            this._savedState.sidebarCollapsed = state.sidebarCollapsed;
                            this._savedState.columns = JSON.parse(JSON.stringify(state.columns));
                            this._savedState.goals = JSON.parse(JSON.stringify(state.goals));
                            this._savedState.psychCards = JSON.parse(JSON.stringify(state.psychCards));
                        }
                        // Fallback cache optimization
                        localStorage.setItem('edge_settings_dashboard_editing', state.appSettings.dashboardEditingMode);
                        localStorage.setItem('edge_settings_enabled_default_fields', JSON.stringify(state.appSettings.enabledDefaultFields));
                        localStorage.setItem('edge_settings_graph_pref', JSON.stringify(state.appSettings.graphPref));
                    }
                }

                // Update goals in goals widget settings inside state.layout before syncing
                let goalsWidget = null;
                if (state.layout && state.layout.sections) {
                    for (const sec of state.layout.sections) {
                        if (sec.widgets) {
                            const gw = sec.widgets.find(w => w.id === 'widget-goals-wrapper');
                            if (gw) {
                                goalsWidget = gw;
                                break;
                            }
                        }
                    }
                }
                if (goalsWidget) {
                    if (!goalsWidget.settings) goalsWidget.settings = {};
                    goalsWidget.settings.challenge = state.goals.challenge;
                    goalsWidget.settings.list = state.goals.list || [];
                }

                // 2. Sync Trades
                if (tradesChanged) {
                    const currentTradesMap = new Map(state.trades.map(t => [t.id, t]));
                    const savedTrades = this._savedState ? this._savedState.trades : [];
                    const savedTradesMap = new Map(savedTrades.map(t => [t.id, t]));
                    
                    const upserts = [];
                    const deletes = [];
                    
                    // Find new or updated trades
                    for (const trade of state.trades) {
                        const savedTrade = savedTradesMap.get(trade.id);
                        if (!savedTrade || JSON.stringify(trade) !== JSON.stringify(savedTrade)) {
                            upserts.push(mapTradeToDb(trade, userId));
                        }
                    }
                    
                    // Find deleted trades
                    for (const savedTrade of savedTrades) {
                        if (!currentTradesMap.has(savedTrade.id)) {
                            deletes.push(savedTrade.id);
                        }
                    }
                    
                    const promises = [];
                    if (upserts.length > 0) {
                        promises.push(supabaseClient.from('trades').upsert(upserts));
                    }
                    if (deletes.length > 0) {
                        promises.push(supabaseClient.from('trades').delete().in('id', deletes));
                    }
                    
                    if (promises.length > 0) {
                        const results = await Promise.all(promises);
                        const errors = results.map(r => r.error).filter(Boolean);
                        if (errors.length > 0) {
                            console.error("Error saving trades:", errors);
                            hasSyncError = true;
                        }
                        else if (this._savedState) this._savedState.trades = JSON.parse(JSON.stringify(state.trades));
                    }
                }

                // 3. Sync Custom Fields (Columns)
                if (columnsChanged) {
                    await supabaseClient.from('custom_fields').delete().eq('user_id', userId);
                    const customCols = state.columns.filter(col => col.isCustom);
                    if (customCols.length > 0) {
                        const columnsPayload = customCols.map((col, idx) => ({
                            id: ensureUserScopedUUID(col.id, userId),
                            user_id: userId,
                            field_name: col.label,
                            field_type: JSON.stringify({
                                type: col.type,
                                visible: col.visible !== false,
                                options: col.options,
                                sort_order: idx
                            }),
                            display_order: idx
                        }));
                        const { error } = await supabaseClient.from('custom_fields').insert(columnsPayload);
                        if (error) {
                            console.error("Error saving custom fields:", error);
                            hasSyncError = true;
                        }
                    }
                    if (this._savedState) this._savedState.columns = JSON.parse(JSON.stringify(state.columns));
                }

                // 4. Sync Custom Mistakes
                if (mistakesChanged) {
                    await supabaseClient.from('custom_mistakes').delete().eq('user_id', userId);
                    if (state.mistakes.length > 0) {
                        const mistakesPayload = state.mistakes.map((m, idx) => ({
                            id: ensureUserScopedUUID(`mistake-${m}`, userId),
                            user_id: userId,
                            name: m,
                            display_order: idx
                        }));
                        const { error } = await supabaseClient.from('custom_mistakes').insert(mistakesPayload);
                        if (error) {
                            console.error("Error saving custom mistakes:", error);
                            hasSyncError = true;
                        }
                    }
                    if (this._savedState) this._savedState.mistakes = JSON.parse(JSON.stringify(state.mistakes));
                }

                // 5. Sync Custom Ratings
                if (ratingsChanged) {
                    await supabaseClient.from('custom_ratings').delete().eq('user_id', userId);
                    if (state.setupRatings.length > 0) {
                        const ratingsPayload = state.setupRatings.map((r, idx) => ({
                            id: ensureUserScopedUUID(`rating-${r}`, userId),
                            user_id: userId,
                            name: r,
                            display_order: idx
                        }));
                        const { error } = await supabaseClient.from('custom_ratings').insert(ratingsPayload);
                        if (error) {
                            console.error("Error saving custom ratings:", error);
                            hasSyncError = true;
                        }
                    }
                    if (this._savedState) this._savedState.setupRatings = JSON.parse(JSON.stringify(state.setupRatings));
                }

                // 6. Sync Psychology Cards
                if (psychChanged) {
                    await supabaseClient.from('psychology_cards').delete().eq('user_id', userId);
                    if (state.psychCards.length > 0) {
                        const psychPayload = state.psychCards.map((p, idx) => ({
                            id: ensureUserScopedUUID(p.id, userId),
                            user_id: userId,
                            text: p.text,
                            display_order: idx
                        }));
                        const { error } = await supabaseClient.from('psychology_cards').insert(psychPayload);
                        if (error) {
                            console.error("Error saving psychology cards:", error);
                            hasSyncError = true;
                        }
                    }
                    if (this._savedState) this._savedState.psychCards = JSON.parse(JSON.stringify(state.psychCards));
                }

                // 7. Sync Goals target
                if (goalsChanged) {
                    await supabaseClient.from('goals').delete().eq('user_id', userId);
                    const { error } = await supabaseClient.from('goals').insert([{
                        id: ensureUserScopedUUID('monthly-target', userId),
                        user_id: userId,
                        monthly_target: parseFloat(state.goals.target || 0)
                    }]);
                    if (error) {
                        console.error("Error saving goals target:", error);
                        hasSyncError = true;
                    }
                    else if (this._savedState) this._savedState.goals = JSON.parse(JSON.stringify(state.goals));
                }

                // 8. Sync Dashboard Layout (Sections & Widgets)
                if (layoutChanged) {
                    // Delete widgets first to satisfy FK constraints
                    const delWidgetsRes = await supabaseClient.from('dashboard_widgets').delete().eq('user_id', userId);
                    if (delWidgetsRes.error) {
                        console.error("Error deleting widgets during layout sync:", delWidgetsRes.error);
                        hasSyncError = true;
                    }
                    
                    // Delete sections second
                    const delSectionsRes = await supabaseClient.from('dashboard_sections').delete().eq('user_id', userId);
                    if (delSectionsRes.error) {
                        console.error("Error deleting sections during layout sync:", delSectionsRes.error);
                        hasSyncError = true;
                    }

                    const sectionsPayload = [];
                    const widgetsPayload = [];

                    (state.layout.sections || []).forEach((sec, sIdx) => {
                        sectionsPayload.push({
                            id: ensureUserScopedUUID(sec.id, userId),
                            user_id: userId,
                            visible: sec.visible !== false,
                            section_name: sec.id,
                            section_order: sIdx,
                            config: {
                                label: sec.label,
                                collapsed: sec.collapsed === true,
                                sort_order: sIdx,
                                original_id: sec.id,
                                isCustom: sec.isCustom === true,
                                description: sec.description || ''
                            }
                        });

                        if (sec.widgets) {
                            sec.widgets.forEach((w, wIdx) => {
                                widgetsPayload.push({
                                    id: ensureUserScopedUUID(w.id, userId),
                                    user_id: userId,
                                    section_id: ensureUserScopedUUID(sec.id, userId),
                                    visible: w.visible !== false,
                                    widget_type: w.type,
                                    widget_order: wIdx,
                                    config: {
                                        type: w.type,
                                        settings: w.settings || {},
                                        sort_order: wIdx,
                                        original_id: w.id
                                    }
                                });
                            });
                        }
                    });

                    // Insert sections third
                    let secRes = { error: null };
                    if (sectionsPayload.length > 0) {
                        secRes = await supabaseClient.from('dashboard_sections').insert(sectionsPayload);
                        if (secRes.error) {
                            console.error("Error inserting sections during layout sync:", secRes.error);
                            hasSyncError = true;
                        }
                    }

                    // Insert widgets fourth
                    let widRes = { error: null };
                    if (widgetsPayload.length > 0 && !secRes.error) {
                        widRes = await supabaseClient.from('dashboard_widgets').insert(widgetsPayload);
                        if (widRes.error) {
                            console.error("Error inserting widgets during layout sync:", widRes.error);
                            hasSyncError = true;
                        }
                    }

                    if (secRes.error || widRes.error) {
                        console.error("Error saving layout:", secRes.error || widRes.error);
                        hasSyncError = true;
                    } else if (this._savedState) {
                        this._savedState.layout = JSON.parse(JSON.stringify(state.layout));
                    }
                }

                if (hasSyncError) {
                    this.updateSyncStatus('error');
                } else {
                    this.updateSyncStatus('synced');
                }
            } catch (err) {
                console.error("Failed to sync state to Supabase:", err);
                this.updateSyncStatus('error');
            }
        },

        updateSyncStatus: function(status) {
            const dot = document.getElementById('sync-status-dot');
            const text = document.getElementById('sync-status-text');
            if (!dot || !text) return;

            if (status === 'synced') {
                dot.style.backgroundColor = 'var(--color-profit)';
                dot.style.boxShadow = '0 0 8px var(--color-profit)';
                dot.style.animation = 'none';
                text.textContent = 'Cloud Synced';
            } else if (status === 'syncing') {
                dot.style.backgroundColor = 'var(--color-accent-blue)';
                dot.style.boxShadow = '0 0 8px var(--color-accent-blue)';
                dot.style.animation = 'sync-pulse 0.8s infinite alternate ease-in-out';
                text.textContent = 'Syncing...';
            } else if (status === 'error') {
                dot.style.backgroundColor = 'var(--color-loss)';
                dot.style.boxShadow = '0 0 8px var(--color-loss)';
                dot.style.animation = 'none';
                text.textContent = 'Sync Error';
            }
        },

        // --- Render Orchestrator ---
        renderAll: function() {
            this.updateCurrencyLabels();
            this.applyLayout();
            this.renderDashboardMetrics();
            this.renderCharts();
            this.renderStrategyAndMistakes();
            this.renderSourceWidgets();
            this.renderJournalTable();
            this.renderJournalMobileCards();
            this.renderRecentTrades();
            this.renderFiltersDropdowns();
            this.updateActiveFilterIndicators();
            this.updateEmptyStates();
            this.renderPsychCards();
            this.renderGoalsList();
        },

        vantaEffect: null,
        vantaResizeObserver: null,

        // --- CSS Variable Helper for WebGL Color Binding ---
        getThemeColorHex: function(varName, defaultHex) {
            try {
                const val = window.getComputedStyle(document.body).getPropertyValue(varName).trim();
                if (!val) return defaultHex;
                if (val.startsWith('#')) {
                    return parseInt(val.substring(1), 16);
                }
            } catch (e) {
                console.warn(`Error parsing CSS variable ${varName}:`, e);
            }
            return defaultHex;
        },

        // --- Vanta FOG Animated Centerpiece Background ---
        initVantaHeader: function() {
            // 1. Destroy existing observer if any
            if (this.vantaResizeObserver) {
                this.vantaResizeObserver.disconnect();
                this.vantaResizeObserver = null;
            }

            // 2. Destroy existing effect if any
            if (this.vantaEffect) {
                try {
                    this.vantaEffect.destroy();
                } catch (e) {
                    console.error("Vanta destroy error:", e);
                }
                this.vantaEffect = null;
            }

            const heroHeader = document.getElementById('hero-header');
            if (!heroHeader) return;

            const theme = state.appSettings.theme || 'dark-aurora';
            const animVal = state.appSettings.headerAnimation || 'enabled';
            const animEnabled = animVal === 'enabled';

            // Sync static background class
            if (!animEnabled) {
                heroHeader.classList.add('hero-static-bg');
                // Remove vanta-canvas if left behind
                const oldCanvas = heroHeader.querySelector('.vanta-canvas');
                if (oldCanvas) oldCanvas.remove();
                return;
            } else {
                heroHeader.classList.remove('hero-static-bg');
            }

            // If Three or Vanta library is missing (e.g. offline fallback)
            if (typeof VANTA === 'undefined' || typeof THREE === 'undefined') {
                console.warn("VANTA or THREE library not loaded. Falling back to static gradient.");
                heroHeader.classList.add('hero-static-bg');
                return;
            }

            const self = this;

            // Setup ResizeObserver to handle lazy initialization and resizing
            this.vantaResizeObserver = new ResizeObserver(entries => {
                for (let entry of entries) {
                    const width = entry.contentRect.width;
                    const height = entry.contentRect.height;

                    if (width > 0 && height > 0) {
                        if (!self.vantaEffect) {
                            self.createVantaInstance(theme);
                        } else {
                            try {
                                self.vantaEffect.resize();
                            } catch (err) {
                                console.error("Vanta resize error:", err);
                            }
                        }
                    }
                }
            });

            this.vantaResizeObserver.observe(heroHeader);
        },

        createVantaInstance: function(theme) {
            const heroHeader = document.getElementById('hero-header');
            if (!heroHeader) return;

            // Resolve values dynamically from CSS variables of the active theme
            const purpleColor = this.getThemeColorHex('--color-accent-purple', 0x8b5cf6);
            const tealColor = this.getThemeColorHex('--color-accent-teal', 0x14b8a6);
            const cardColor = this.getThemeColorHex('--color-card', 0x141417);
            const bgColor = this.getThemeColorHex('--color-bg', 0x0b0b0d);

            // Define color palettes based on the theme
            let options = {
                el: "#hero-header",
                mouseControls: true,
                touchControls: true,
                gyroControls: false,
                minHeight: 200.00,
                minWidth: 200.00,
                highlightColor: purpleColor,
                midtoneColor: tealColor,
                lowlightColor: cardColor,
                baseColor: bgColor,
                blurFactor: 0.60,
                speed: 1.80,
                zoom: 1.00
            };

            // Low performance device check
            let isLowPerf = false;
            if (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) {
                isLowPerf = true;
            }
            if (navigator.deviceMemory && navigator.deviceMemory <= 4) {
                isLowPerf = true;
            }
            if (isLowPerf) {
                options.blurFactor = 0.75;
                options.speed = 1.20;
            }

            // Custom tuning overrides for light-mode theme
            if (theme === 'light-mode') {
                options.highlightColor = 0xe0e7ff;
                options.midtoneColor = 0xdbeafe;
                options.lowlightColor = 0xf3f4f6;
                options.baseColor = 0xf9fafb;
                options.blurFactor = 0.70;
                options.speed = 1.20;
            }

            try {
                this.vantaEffect = VANTA.FOG(options);
            } catch (err) {
                console.error("Failed to initialize Vanta FOG:", err);
                heroHeader.classList.add('hero-static-bg');
            }
        },

        // --- Editable Text UI Sync ---
        initHeroAndCornerUI: function() {
            // Sync legacy state variables for compatibility
            state.goals.challenge = (state.goals.list && state.goals.list[0]) ? state.goals.list[0].text : "";
            state.corner.quote = (state.psychCards && state.psychCards[0]) ? state.psychCards[0].text : "";
            state.corner.rule = (state.psychCards && state.psychCards[1]) ? state.psychCards[1].text : "";
            state.corner.focus = (state.psychCards && state.psychCards[2]) ? state.psychCards[2].text : "";

            // Apply Application Title and Subtitle
            this.syncGlobalSettings();

            // Goals Displays (Dashboard & Pages)
            const monthlyTargetDisplay = document.querySelectorAll('[id^="goal-monthly-target-display"]');
            monthlyTargetDisplay.forEach(el => el.textContent = this.formatCurrency(state.goals.target));

            const challengeDisplay = document.querySelectorAll('[id^="goal-challenge-display"]');
            challengeDisplay.forEach(el => el.textContent = state.goals.challenge);

            const pageTargetInput = document.getElementById('goals-page-target-input');
            if (pageTargetInput) pageTargetInput.value = state.goals.target || "";

            // Corner Mantras & psychology page
            const cornerQuote = document.querySelectorAll('[id^="corner-quote-display"]');
            const cornerRule = document.querySelectorAll('[id^="corner-rule-display"]');
            const cornerFocus = document.querySelectorAll('[id^="corner-focus-display"]');

            cornerQuote.forEach(el => el.textContent = state.corner.quote);
            cornerRule.forEach(el => el.textContent = state.corner.rule);
            cornerFocus.forEach(el => el.textContent = state.corner.focus);

            // Custom widget inline values
            const quoteInline = document.querySelectorAll('[id^="widget-quote-display-inline"]');
            const ruleInline = document.querySelectorAll('[id^="widget-rule-display-inline"]');
            const focusInline = document.querySelectorAll('[id^="widget-focus-display-inline"]');
            quoteInline.forEach(el => el.textContent = state.corner.quote);
            ruleInline.forEach(el => el.textContent = state.corner.rule);
            focusInline.forEach(el => el.textContent = state.corner.focus);
        },

        syncGlobalSettings: function() {
            const appName = state.appSettings.appName || "Trading Journal";
            const appSubtitle = state.appSettings.appSubtitle || "Discipline. Consistency. Growth.";
            
            // Update Hero Header
            const titleEl = document.getElementById('hero-title');
            const subEl = document.getElementById('hero-subtitle');
            if (titleEl) titleEl.textContent = appName;
            if (subEl) subEl.textContent = appSubtitle;

            // Update Sidebar Logo & Mobile Brand
            const sidebarLogoEl = document.getElementById('sidebar-logo-text');
            if (sidebarLogoEl) sidebarLogoEl.textContent = appName;

            const mobileBrandEl = document.getElementById('mobile-brand');
            if (mobileBrandEl) {
                if (!state.currentPage || state.currentPage === 'dashboard') {
                    mobileBrandEl.textContent = appName;
                } else {
                    const pageNames = {
                        'journal': 'Trading Journal',
                        'analytics': 'Analytics',
                        'goals': 'Goals & Objectives',
                        'psychology': 'Rules & Mindset',
                        'settings': 'Settings'
                    };
                    mobileBrandEl.textContent = pageNames[state.currentPage] || appName;
                }
            }

            // Update Doc title
            document.title = appName;

            // Update Footer Text
            const footerTextEl = document.getElementById('footer-text');
            if (footerTextEl) {
                const year = new Date().getFullYear();
                let text = state.appSettings.footerText || `© ${year} {AppName} — Built for disciplined trading.`;
                text = text.replace(/{AppName}/g, appName);
                footerTextEl.textContent = text;
            }
        },

        // --- Dashboard Metrics Processor ---
        renderDashboardMetrics: function() {
            const totalPL = state.trades.reduce((sum, t) => sum + parseFloat(t.pl || 0), 0);
            const totalTrades = state.trades.length;
            const wins = state.trades.filter(t => parseFloat(t.pl || 0) > 0);
            const losses = state.trades.filter(t => parseFloat(t.pl || 0) < 0);
            
            const winRate = totalTrades ? Math.round((wins.length / totalTrades) * 100) : 0;
            
            // Average Win / Loss
            const avgWin = wins.length ? wins.reduce((sum, t) => sum + parseFloat(t.pl || 0), 0) / wins.length : 0;
            const avgLoss = losses.length ? losses.reduce((sum, t) => sum + parseFloat(t.pl || 0), 0) / losses.length : 0;

            // Total Capital deployed (risk exposure)
            const totalCapital = state.trades.reduce((sum, t) => sum + parseFloat(t.capital || 0), 0);
            const netReturnPct = totalCapital ? (totalPL / totalCapital) * 100 : 0;

            // Best Day / Worst Day (group P&L by Date)
            const pnlByDay = {};
            state.trades.forEach(t => {
                const date = t.date;
                if (!pnlByDay[date]) pnlByDay[date] = 0;
                pnlByDay[date] += parseFloat(t.pl || 0);
            });

            let bestDayVal = 0;
            let bestDayDate = "No trades yet";
            let worstDayVal = 0;
            let worstDayDate = "No trades yet";

            Object.keys(pnlByDay).forEach(date => {
                const dayVal = pnlByDay[date];
                if (dayVal > bestDayVal) {
                    bestDayVal = dayVal;
                    bestDayDate = new Date(date).toLocaleDateString(undefined, {month:'short', day:'numeric'});
                }
                if (dayVal < worstDayVal) {
                    worstDayVal = dayVal;
                    worstDayDate = new Date(date).toLocaleDateString(undefined, {month:'short', day:'numeric'});
                }
            });

            // Unique trading days
            const activeTradingDays = Object.keys(pnlByDay).length;

            // Current Month Target Progress
            const now = new Date();
            const currentYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            const monthlyPL = state.trades
                .filter(t => t.date.startsWith(currentYearMonth))
                .reduce((sum, t) => sum + parseFloat(t.pl || 0), 0);

            const target = state.goals.target || 10000;
            const targetPct = target > 0 ? Math.round((monthlyPL / target) * 100) : 0;

            // Inject into UI (Support cloned widgets and page elements using id prefixes)
            // 1. Total P&L
            const totalPLEls = document.querySelectorAll('[id^="metric-total-pl"]');
            totalPLEls.forEach(el => {
                if (el.id.endsWith('-pct')) return;
                el.textContent = this.formatCurrency(totalPL);
                el.className = `metric-value font-mono ${totalPL >= 0 ? 'text-profit' : 'text-loss'}`;
            });
            const totalPLPctEls = document.querySelectorAll('[id^="metric-total-pl-pct"]');
            totalPLPctEls.forEach(el => {
                el.textContent = `${netReturnPct >= 0 ? '+' : ''}${netReturnPct.toFixed(2)}%`;
                el.className = `metric-sub font-mono ${netReturnPct >= 0 ? 'text-profit' : 'text-loss'}`;
            });

            // Return % metric card calculation is now handled dynamically in drawReturnPctCurve()

            // 2. Win Rate
            const winRateEls = document.querySelectorAll('[id^="metric-win-rate"]');
            winRateEls.forEach(el => {
                if (el.id.endsWith('-bar')) return;
                el.textContent = `${winRate}%`;
            });
            const winRateBars = document.querySelectorAll('[id^="metric-win-rate-bar"]');
            winRateBars.forEach(el => {
                el.style.width = `${winRate}%`;
            });

            // 3. Total Trades
            const totalTradesEls = document.querySelectorAll('[id^="metric-total-trades"]');
            totalTradesEls.forEach(el => el.textContent = totalTrades);
            const activeDaysEls = document.querySelectorAll('[id^="metric-active-days"]');
            activeDaysEls.forEach(el => el.textContent = `${activeTradingDays} active trading days`);

            // 4. Best Day
            const bestDayEls = document.querySelectorAll('[id^="metric-best-day"]');
            bestDayEls.forEach(el => {
                if (el.id.endsWith('-date')) return;
                el.textContent = this.formatCurrency(bestDayVal);
            });
            const bestDayDateEls = document.querySelectorAll('[id^="metric-best-day-date"]');
            bestDayDateEls.forEach(el => el.textContent = bestDayVal > 0 ? `Achieved on ${bestDayDate}` : "No profitable days");

            // 5. Worst Day
            const worstDayEls = document.querySelectorAll('[id^="metric-worst-day"]');
            worstDayEls.forEach(el => {
                if (el.id.endsWith('-date')) return;
                el.textContent = this.formatCurrency(worstDayVal);
            });
            const worstDayDateEls = document.querySelectorAll('[id^="metric-worst-day-date"]');
            worstDayDateEls.forEach(el => el.textContent = worstDayVal < 0 ? `Triggered on ${worstDayDate}` : "No losing days");

            // 6. Average Win
            const avgWinEls = document.querySelectorAll('[id^="metric-avg-win"]');
            avgWinEls.forEach(el => {
                if (el.id.endsWith('-count')) return;
                el.textContent = this.formatCurrency(avgWin);
            });
            const avgWinCountEls = document.querySelectorAll('[id^="metric-avg-win-count"]');
            avgWinCountEls.forEach(el => el.textContent = `${wins.length} winning trades`);

            // 7. Average Loss
            const avgLossEls = document.querySelectorAll('[id^="metric-avg-loss"]');
            avgLossEls.forEach(el => {
                if (el.id.endsWith('-count')) return;
                el.textContent = this.formatCurrency(avgLoss);
            });
            const avgLossCountEls = document.querySelectorAll('[id^="metric-avg-loss-count"]');
            avgLossCountEls.forEach(el => el.textContent = `${losses.length} losing trades`);

            // 8. Monthly Target Progress
            const monthlyProgressEls = document.querySelectorAll('[id^="metric-monthly-progress"]');
            monthlyProgressEls.forEach(el => {
                el.textContent = `${targetPct}%`;
                el.className = `metric-value font-mono ${monthlyPL >= 0 ? 'text-profit' : 'text-loss'}`;
            });
            const monthlyTargetDescEls = document.querySelectorAll('[id^="metric-monthly-target-desc"]');
            monthlyTargetDescEls.forEach(el => {
                el.textContent = `Earned ${this.formatCurrency(monthlyPL)} of ${this.formatCurrency(target)}`;
            });

            // --- Goals Card Section Update (Supports Dashboard Widget, Dedicated Goals Page, and Metric Card Progress) ---
            const goalProgressVals = document.querySelectorAll('[id^="goal-profit-progress-val"], [id^="goals-page-progress-val"]');
            goalProgressVals.forEach(el => {
                el.textContent = `${this.formatCurrency(monthlyPL)} / ${this.formatCurrency(target)}`;
            });
            
            const goalProgressBars = document.querySelectorAll('[id^="goal-profit-progress-bar"], [id^="goals-page-progress-bar"]');
            goalProgressBars.forEach(el => {
                const boundedPct = Math.min(100, Math.max(0, targetPct));
                el.style.width = `${boundedPct}%`;
            });
            
            const goalProgressPcts = document.querySelectorAll('[id^="goal-profit-progress-pct"], [id^="goals-page-progress-pct"]');
            goalProgressPcts.forEach(el => {
                el.textContent = `${targetPct}% complete`;
            });
        },

        // --- Custom SVG Graphics Charts Engine ---
        renderCharts: function() {
            // Draw Equity Curve
            this.drawEquityCurve();

            // Draw Monthly Target Progress ring
            this.drawTargetCircle();

            // Draw Profit vs Loss Volume Distribution
            this.drawPNLVolumeDistribution();

            // Draw Monthly Performance (Bar Chart)
            this.drawMonthlyPerformance();

            // Draw Win Rate Trend (SVG Chart)
            this.drawWinRateTrend();

            // Draw Return Percentage Curve
            this.drawReturnPctCurve();
        },

        drawEquityCurve: function() {
            const containers = document.querySelectorAll('[id$="equity-curve-wrapper"]');
            if (containers.length === 0) return;

            containers.forEach(container => {
                // Clear wrapper
                container.innerHTML = "";

                if (state.trades.length === 0) {
                    container.innerHTML = `
                        <div class="empty-state-overlay">
                            <span class="material-symbols-outlined">monitoring</span>
                            <div class="empty-title">No trade data available yet.</div>
                            <div class="empty-desc">Record trades in your journal to generate the equity curve.</div>
                        </div>
                    `;
                    return;
                }

                // Sync range selector buttons active class
                const activeRange = state.appSettings.graphPref?.defaultRange || "ALL";
                const rangeButtons = document.querySelectorAll('.btn-range');
                rangeButtons.forEach(btn => {
                    if (btn.textContent.trim() === activeRange) {
                        btn.classList.add('active');
                    } else {
                        btn.classList.remove('active');
                    }
                });

                // Sort trades chronologically
                let sorted = [...state.trades].sort((a, b) => new Date(a.date) - new Date(b.date));

                // Apply Range Selection Filter
                if (sorted.length > 0) {
                    const maxDate = new Date(sorted[sorted.length - 1].date);
                    let filterDate = null;
                    
                    if (activeRange === '1D') {
                        const maxDateString = sorted[sorted.length - 1].date;
                        sorted = sorted.filter(t => t.date === maxDateString);
                    } else if (activeRange === '1W') {
                        filterDate = new Date(maxDate);
                        filterDate.setDate(maxDate.getDate() - 7);
                    } else if (activeRange === '1M') {
                        filterDate = new Date(maxDate);
                        filterDate.setMonth(maxDate.getMonth() - 1);
                    } else if (activeRange === '3M') {
                        filterDate = new Date(maxDate);
                        filterDate.setMonth(maxDate.getMonth() - 3);
                    } else if (activeRange === '6M') {
                        filterDate = new Date(maxDate);
                        filterDate.setMonth(maxDate.getMonth() - 6);
                    } else if (activeRange === '1Y') {
                        filterDate = new Date(maxDate);
                        filterDate.setFullYear(maxDate.getFullYear() - 1);
                    } else if (activeRange === 'YTD') {
                        filterDate = new Date(maxDate.getFullYear(), 0, 1);
                    }

                    if (filterDate && activeRange !== '1D') {
                        sorted = sorted.filter(t => new Date(t.date) >= filterDate);
                    }
                }

                if (sorted.length === 0) {
                    container.innerHTML = `
                        <div class="empty-state-overlay">
                            <span class="material-symbols-outlined">filter_list</span>
                            <div class="empty-title">No trades found in this range.</div>
                            <div class="empty-desc">Try adjusting your time range selector filter.</div>
                        </div>
                    `;
                    return;
                }

                // Generate cumulative points with win rate tracking
                let cumulative = 0;
                let winsCount = 0;
                let count = 0;
                const allPoints = [{ val: 0, date: "Start", symbol: "Start", pl: 0, winRate: 0, wins: 0, count: 0 }];
                
                sorted.forEach(t => {
                    cumulative += parseFloat(t.pl || 0);
                    count++;
                    if (parseFloat(t.pl || 0) > 0) {
                        winsCount++;
                    }
                    allPoints.push({
                        val: cumulative,
                        date: new Date(t.date).toLocaleDateString(),
                        symbol: t.trade,
                        pl: parseFloat(t.pl || 0),
                        wins: winsCount,
                        count: count,
                        winRate: count > 0 ? (winsCount / count) * 100 : 0
                    });
                });

                // Bounds check zoom ranges
                if (this.zoomStart !== null && this.zoomEnd !== null) {
                    if (this.zoomStart >= allPoints.length - 1 || this.zoomEnd >= allPoints.length) {
                        this.zoomStart = null;
                        this.zoomEnd = null;
                    }
                }

                // Extract visible subset of points based on zoom
                let startIdx = 0;
                let endIdx = allPoints.length - 1;
                if (this.zoomStart !== null && this.zoomEnd !== null) {
                    startIdx = Math.max(0, Math.min(this.zoomStart, allPoints.length - 2));
                    endIdx = Math.max(startIdx + 1, Math.min(this.zoomEnd, allPoints.length - 1));
                }
                const plottedPoints = allPoints.slice(startIdx, endIdx + 1);

                const width = container.clientWidth || 800;
                const height = 260;
                const paddingLeft = 60;
                const paddingRight = 20;
                const paddingTop = 25;
                const paddingBottom = 40;

                const plotWidth = width - paddingLeft - paddingRight;
                const plotHeight = height - paddingTop - paddingBottom;

                // Find min/max values in visible subset to scale Y-axis
                const vals = plottedPoints.map(p => p.val);
                let maxVal = Math.max(...vals, 0);
                let minVal = Math.min(...vals, 0);
                
                const valRange = maxVal - minVal;
                const buffer = valRange * 0.1 || 100;
                maxVal += buffer;
                minVal -= buffer;

                // Helper scales mapping index/val to X/Y coordinates
                const getX = (idx) => paddingLeft + (plottedPoints.length > 1 ? (idx / (plottedPoints.length - 1)) : 0) * plotWidth;
                const getY = (val) => paddingTop + plotHeight - ((val - minVal) / (maxVal - minVal)) * plotHeight;
                const getMouseX = (e) => {
                    const rect = svg.getBoundingClientRect();
                    return e.clientX - rect.left;
                };

                // Create SVG element
                const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                svg.setAttribute("width", "100%");
                svg.setAttribute("height", height);
                svg.style.overflow = "visible";
                svg.style.userSelect = "none";

                // Add SVG Gradient for background area fill
                const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
                const grad = document.createElementNS("http://www.w3.org/2000/svg", "linearGradient");
                grad.setAttribute("id", `equity-area-grad-${container.id}`);
                grad.setAttribute("x1", "0%");
                grad.setAttribute("y1", "0%");
                grad.setAttribute("x2", "0%");
                grad.setAttribute("y2", "100%");

                const stop1 = document.createElementNS("http://www.w3.org/2000/svg", "stop");
                stop1.setAttribute("offset", "0%");
                stop1.setAttribute("stop-color", "var(--color-accent-teal)");
                stop1.setAttribute("stop-opacity", "0.25");

                const stop2 = document.createElementNS("http://www.w3.org/2000/svg", "stop");
                stop2.setAttribute("offset", "100%");
                stop2.setAttribute("stop-color", "var(--color-accent-teal)");
                stop2.setAttribute("stop-opacity", "0.0");

                grad.appendChild(stop1);
                grad.appendChild(stop2);
                defs.appendChild(grad);
                svg.appendChild(defs);

                // Draw grid lines
                const gridLines = 4;
                for (let i = 0; i <= gridLines; i++) {
                    const ratio = i / gridLines;
                    const val = maxVal - ratio * (maxVal - minVal);
                    const y = getY(val);

                    // Horizontal grid line
                    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
                    line.setAttribute("x1", paddingLeft);
                    line.setAttribute("y1", y);
                    line.setAttribute("x2", width - paddingRight);
                    line.setAttribute("y2", y);
                    line.setAttribute("stroke", "var(--color-border)");
                    line.setAttribute("stroke-width", "1");
                    if (Math.abs(val) < (maxVal - minVal) * 0.01) {
                        line.setAttribute("stroke", "#4b5563"); // Darker line for zero baseline
                        line.setAttribute("stroke-dasharray", "none");
                    } else {
                        line.setAttribute("stroke-dasharray", "4,4");
                    }
                    svg.appendChild(line);

                    // Y-axis label
                    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    label.setAttribute("x", paddingLeft - 10);
                    label.setAttribute("y", y + 4);
                    label.setAttribute("fill", "var(--color-secondary-text)");
                    label.setAttribute("font-size", "10");
                    label.setAttribute("font-family", "var(--font-mono)");
                    label.setAttribute("text-anchor", "end");
                    label.textContent = this.formatCurrencyShort(val);
                    svg.appendChild(label);
                }

                // Build path strings
                const useSmooth = state.appSettings.graphPref?.smoothCurve !== false && plottedPoints.length > 2;
                let linePath = "";
                let areaPath = "";

                if (useSmooth) {
                    // Bezier Curve / Smooth Curve path generation
                    linePath = `M ${getX(0)} ${getY(plottedPoints[0].val)}`;
                    areaPath = `M ${getX(0)} ${getY(plottedPoints[0].val)}`;
                    for (let i = 0; i < plottedPoints.length - 1; i++) {
                        const x0 = getX(i);
                        const y0 = getY(plottedPoints[i].val);
                        const x1 = getX(i + 1);
                        const y1 = getY(plottedPoints[i + 1].val);
                        
                        // Control points
                        const cpX1 = x0 + (x1 - x0) / 2;
                        const cpY1 = y0;
                        const cpX2 = x0 + (x1 - x0) / 2;
                        const cpY2 = y1;
                        
                        linePath += ` C ${cpX1} ${cpY1}, ${cpX2} ${cpY2}, ${x1} ${y1}`;
                        areaPath += ` C ${cpX1} ${cpY1}, ${cpX2} ${cpY2}, ${x1} ${y1}`;
                    }
                } else {
                    // Straight lines path generation
                    linePath = `M ${getX(0)} ${getY(plottedPoints[0].val)}`;
                    areaPath = `M ${getX(0)} ${getY(plottedPoints[0].val)}`;
                    for (let i = 1; i < plottedPoints.length; i++) {
                        linePath += ` L ${getX(i)} ${getY(plottedPoints[i].val)}`;
                        areaPath += ` L ${getX(i)} ${getY(plottedPoints[i].val)}`;
                    }
                }

                // Close the area path down to baseline
                const bottomY = getY(Math.max(minVal, 0)) > height - paddingBottom ? height - paddingBottom : getY(0);
                areaPath += ` L ${getX(plottedPoints.length - 1)} ${bottomY} L ${getX(0)} ${bottomY} Z`;

                // Draw Area Fill
                const area = document.createElementNS("http://www.w3.org/2000/svg", "path");
                area.setAttribute("d", areaPath);
                area.setAttribute("fill", `url(#equity-area-grad-${container.id})`);
                svg.appendChild(area);

                // Draw Stroke Line
                const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
                path.setAttribute("d", linePath);
                path.setAttribute("fill", "none");
                path.setAttribute("stroke", "var(--color-accent-teal)");
                path.setAttribute("stroke-width", "2.5");
                path.setAttribute("stroke-linecap", "round");
                path.setAttribute("stroke-linejoin", "round");
                svg.appendChild(path);

                // Draw interactive dots on hover
                const dotGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
                const hitboxes = document.createElementNS("http://www.w3.org/2000/svg", "g");

                // Vertical guide line
                const guide = document.createElementNS("http://www.w3.org/2000/svg", "line");
                guide.setAttribute("x1", 0);
                guide.setAttribute("y1", paddingTop);
                guide.setAttribute("x2", 0);
                guide.setAttribute("y2", height - paddingBottom);
                guide.setAttribute("stroke", "var(--color-accent-purple)");
                guide.setAttribute("stroke-width", "1");
                guide.setAttribute("stroke-dasharray", "2,2");
                guide.style.display = "none";
                svg.appendChild(guide);

                // Tooltip div
                const tooltip = document.createElement('div');
                tooltip.className = 'chart-tooltip';
                container.appendChild(tooltip);

                plottedPoints.forEach((p, idx) => {
                    if (idx === 0 && plottedPoints.length > 1) return; // Skip start node if multiple points
                    const cx = getX(idx);
                    const cy = getY(p.val);

                    // Highlight Dot
                    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
                    circle.setAttribute("cx", cx);
                    circle.setAttribute("cy", cy);
                    circle.setAttribute("r", "4");
                    circle.setAttribute("fill", "var(--color-card)");
                    circle.setAttribute("stroke", "var(--color-accent-purple)");
                    circle.setAttribute("stroke-width", "2");
                    circle.style.display = "none";
                    dotGroup.appendChild(circle);

                    // Invisible vertical hover trigger columns
                    const hitboxWidth = plotWidth / (plottedPoints.length - 1 || 1);
                    const hitbox = document.createElementNS("http://www.w3.org/2000/svg", "rect");
                    hitbox.setAttribute("x", cx - hitboxWidth / 2);
                    hitbox.setAttribute("y", paddingTop);
                    hitbox.setAttribute("width", hitboxWidth);
                    hitbox.setAttribute("height", plotHeight);
                    hitbox.setAttribute("fill", "transparent");
                    hitbox.style.cursor = "pointer";

                    hitbox.addEventListener("mouseenter", () => {
                        circle.style.display = "block";
                        guide.setAttribute("x1", cx);
                        guide.setAttribute("x2", cx);
                        guide.style.display = "block";

                        // Update and show Tooltip
                        tooltip.innerHTML = `
                            <div>Date: <span class="val font-mono">${p.date}</span></div>
                            <div>Trade: <span class="val font-mono">${p.symbol}</span></div>
                            <div>P&amp;L: <span class="${p.pl >= 0 ? 'text-profit' : 'text-loss'} val font-mono">${p.pl >= 0 ? '+' : ''}${app.formatCurrency(p.pl)}</span></div>
                            ${p.count > 0 ? `<div>Win Rate: <span class="val font-mono">${p.winRate.toFixed(1)}% (${p.wins}/${p.count})</span></div>` : ''}
                            <div style="border-top: 1px solid var(--color-border); margin-top: 4px; padding-top: 4px;">
                                Total Equity: <span class="val font-mono">${app.formatCurrency(p.val)}</span>
                            </div>
                        `;
                        tooltip.style.display = "block";
                        tooltip.style.left = `${cx}px`;
                        tooltip.style.top = `${cy}px`;
                    });

                    hitbox.addEventListener("mouseleave", () => {
                        circle.style.display = "none";
                        guide.style.display = "none";
                        tooltip.style.display = "none";
                    });

                    hitboxes.appendChild(hitbox);
                });

                // Zoom Marquee Overlay
                const marquee = document.createElementNS("http://www.w3.org/2000/svg", "rect");
                marquee.setAttribute("y", paddingTop);
                marquee.setAttribute("height", plotHeight);
                marquee.style.display = "none";
                marquee.style.fill = "rgba(139, 92, 246, 0.15)";
                marquee.style.stroke = "var(--color-accent-purple)";
                marquee.style.strokeWidth = "1.5";
                marquee.style.pointerEvents = "none";
                svg.appendChild(marquee);

                // Drag zoom / Panning mouse logic
                let isDragging = false;
                let startX = 0;
                let isPanning = false;

                svg.addEventListener('mousedown', (e) => {
                    const mouseX = getMouseX(e);
                    if (mouseX >= paddingLeft && mouseX <= width - paddingRight) {
                        isDragging = true;
                        startX = mouseX;
                        isPanning = e.ctrlKey;
                        
                        if (!isPanning) {
                            marquee.setAttribute("x", startX);
                            marquee.setAttribute("width", 0);
                            marquee.style.display = "block";
                        }
                    }
                });

                window.addEventListener('mousemove', (e) => {
                    if (!isDragging) return;
                    const rect = svg.getBoundingClientRect();
                    const mouseX = Math.max(paddingLeft, Math.min(width - paddingRight, e.clientX - rect.left));
                    
                    if (isPanning) {
                        const dx = mouseX - startX;
                        const stepSize = plotWidth / (plottedPoints.length - 1 || 1);
                        const indexShift = Math.round(dx / stepSize);
                        
                        if (indexShift !== 0) {
                            const rangeSize = endIdx - startIdx;
                            let newStart = startIdx - indexShift;
                            let newEnd = endIdx - indexShift;
                            
                            if (newStart < 0) {
                                newStart = 0;
                                newEnd = rangeSize;
                            }
                            if (newEnd > allPoints.length - 1) {
                                newEnd = allPoints.length - 1;
                                newStart = newEnd - rangeSize;
                            }
                            
                            if (newStart !== startIdx && newStart >= 0 && newEnd < allPoints.length) {
                                this.zoomStart = newStart;
                                this.zoomEnd = newEnd;
                                startX = mouseX;
                                this.drawEquityCurve();
                            }
                        }
                    } else {
                        const x = Math.min(startX, mouseX);
                        const w = Math.abs(startX - mouseX);
                        marquee.setAttribute("x", x);
                        marquee.setAttribute("width", w);
                    }
                });

                window.addEventListener('mouseup', (e) => {
                    if (!isDragging) return;
                    isDragging = false;
                    marquee.style.display = "none";
                    
                    if (!isPanning) {
                        const rect = svg.getBoundingClientRect();
                        const mouseX = Math.max(paddingLeft, Math.min(width - paddingRight, e.clientX - rect.left));
                        const dragWidth = Math.abs(startX - mouseX);
                        
                        if (dragWidth > 15) {
                            const getIdxFromX = (x) => {
                                const ratio = (x - paddingLeft) / plotWidth;
                                return Math.round(ratio * (plottedPoints.length - 1));
                            };
                            
                            const currentStartIdx = getIdxFromX(Math.min(startX, mouseX));
                            const currentEndIdx = getIdxFromX(Math.max(startX, mouseX));
                            
                            const newStart = startIdx + currentStartIdx;
                            const newEnd = startIdx + currentEndIdx;
                            
                            if (newEnd - newStart >= 1) {
                                this.zoomStart = newStart;
                                this.zoomEnd = newEnd;
                                this.drawEquityCurve();
                            }
                        }
                    }
                });

                // Wheel zoom
                svg.addEventListener('wheel', (e) => {
                    e.preventDefault();
                    const mouseX = getMouseX(e);
                    if (mouseX < paddingLeft || mouseX > width - paddingRight) return;

                    const ratio = (mouseX - paddingLeft) / plotWidth;
                    const hoverIdxInPlotted = Math.round(ratio * (plottedPoints.length - 1));
                    const hoverIdxInAll = startIdx + hoverIdxInPlotted;

                    const zoomFactor = e.deltaY < 0 ? 0.8 : 1.25;
                    const currentRangeSize = endIdx - startIdx;
                    let newRangeSize = Math.round(currentRangeSize * zoomFactor);
                    
                    if (newRangeSize < 3) newRangeSize = 3;
                    if (newRangeSize > allPoints.length - 1) {
                        this.resetZoom();
                        return;
                    }

                    let newStart = hoverIdxInAll - Math.round(ratio * newRangeSize);
                    let newEnd = newStart + newRangeSize;

                    if (newStart < 0) {
                        newStart = 0;
                        newEnd = newRangeSize;
                    }
                    if (newEnd > allPoints.length - 1) {
                        newEnd = allPoints.length - 1;
                        newStart = newEnd - newRangeSize;
                    }

                    this.zoomStart = newStart;
                    this.zoomEnd = newEnd;
                    this.drawEquityCurve();
                });

                // Double click resets zoom
                svg.addEventListener('dblclick', () => {
                    this.resetZoom();
                });

                svg.appendChild(dotGroup);
                svg.appendChild(hitboxes);
                container.appendChild(svg);

                // Add or show a float Reset Zoom button if currently zoomed
                const isZoomed = (this.zoomStart !== null && this.zoomEnd !== null);
                let resetBtn = container.querySelector('#btn-reset-zoom');
                if (isZoomed) {
                    if (!resetBtn) {
                        resetBtn = document.createElement('button');
                        resetBtn.id = 'btn-reset-zoom';
                        resetBtn.className = 'btn btn-secondary btn-sm';
                        resetBtn.style.position = 'absolute';
                        resetBtn.style.top = '12px';
                        resetBtn.style.right = '12px';
                        resetBtn.style.padding = '4px 8px';
                        resetBtn.style.fontSize = '10px';
                        resetBtn.style.zIndex = '10';
                        resetBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size:12px;">zoom_out_map</span> Reset Zoom';
                        resetBtn.onclick = () => {
                            this.resetZoom();
                        };
                        container.appendChild(resetBtn);
                    }
                } else {
                    if (resetBtn) {
                        resetBtn.remove();
                    }
                }
            });
        },

        zoomStart: null,
        zoomEnd: null,

        resetZoom: function() {
            this.zoomStart = null;
            this.zoomEnd = null;
            this.drawEquityCurve();
        },

        setGraphRange: function(range) {
            if (!state.appSettings.graphPref) state.appSettings.graphPref = {};
            state.appSettings.graphPref.defaultRange = range;
            
            // Clear zoom on range change
            this.zoomStart = null;
            this.zoomEnd = null;

            this.saveState();
            this.drawEquityCurve();
            
            // Sync settings panel drawer
            const settingsSelect = document.getElementById('settings-graph-range');
            if (settingsSelect) settingsSelect.value = range;
        },

        setReturnPctRange: function(range) {
            state.returnPctRange = range;
            const customInputs = document.getElementById('return-pct-custom-inputs');
            if (customInputs) {
                if (range === 'CUSTOM') {
                    customInputs.style.display = "flex";
                } else {
                    customInputs.style.display = "none";
                }
            }
            this.drawReturnPctCurve();
        },

        handleReturnPctCustomDateChange: function() {
            state.returnPctCustomStart = document.getElementById('return-pct-start-date')?.value || "";
            state.returnPctCustomEnd = document.getElementById('return-pct-end-date')?.value || "";
            this.drawReturnPctCurve();
        },

        drawReturnPctCurve: function() {
            const containers = document.querySelectorAll('[id$="return-pct-curve-wrapper"]');
            if (containers.length === 0) return;

            containers.forEach(container => {
                container.innerHTML = "";

                if (state.trades.length === 0) {
                    container.innerHTML = `
                        <div class="empty-state-overlay">
                            <span class="material-symbols-outlined">monitoring</span>
                            <div class="empty-title">No trade data available yet.</div>
                            <div class="empty-desc">Record trades in your journal to generate the return percentage curve.</div>
                        </div>
                    `;
                    const metricEls = document.querySelectorAll('[id^="metric-return-pct"]');
                    metricEls.forEach(el => {
                        el.textContent = "0.00%";
                        el.className = "metric-value font-mono font-bold text-profit";
                    });
                    return;
                }

                const activeRange = state.returnPctRange || "ALL";
                const rangeButtons = document.querySelectorAll('.btn-range-return');
                rangeButtons.forEach(btn => {
                    if (btn.getAttribute('data-range') === activeRange) {
                        btn.classList.add('active');
                    } else {
                        btn.classList.remove('active');
                    }
                });

                const customInputs = document.getElementById('return-pct-custom-inputs');
                if (customInputs) {
                    if (activeRange === 'CUSTOM') {
                        customInputs.style.display = "flex";
                        
                        const startInput = document.getElementById('return-pct-start-date');
                        const endInput = document.getElementById('return-pct-end-date');
                        const sortedTrades = [...state.trades].sort((a, b) => new Date(a.date) - new Date(b.date));
                        if (startInput && !startInput.value && sortedTrades.length > 0) {
                            startInput.value = sortedTrades[0].date;
                            state.returnPctCustomStart = sortedTrades[0].date;
                        }
                        if (endInput && !endInput.value) {
                            const todayStr = new Date().toISOString().split('T')[0];
                            endInput.value = todayStr;
                            state.returnPctCustomEnd = todayStr;
                        }
                    } else {
                        customInputs.style.display = "none";
                    }
                }

                let sorted = [...state.trades].sort((a, b) => new Date(a.date) - new Date(b.date));

                if (sorted.length > 0) {
                    if (activeRange === 'CUSTOM') {
                        const startVal = state.returnPctCustomStart || "";
                        const endVal = state.returnPctCustomEnd || "";
                        if (startVal) {
                            sorted = sorted.filter(t => t.date >= startVal);
                        }
                        if (endVal) {
                            sorted = sorted.filter(t => t.date <= endVal);
                        }
                    } else {
                        const maxDate = new Date(sorted[sorted.length - 1].date);
                        let filterDate = null;
                        
                        if (activeRange === '1D') {
                            const maxDateString = sorted[sorted.length - 1].date;
                            sorted = sorted.filter(t => t.date === maxDateString);
                        } else if (activeRange === '1W') {
                            filterDate = new Date(maxDate);
                            filterDate.setDate(maxDate.getDate() - 7);
                        } else if (activeRange === '1M') {
                            filterDate = new Date(maxDate);
                            filterDate.setMonth(maxDate.getMonth() - 1);
                        } else if (activeRange === '3M') {
                            filterDate = new Date(maxDate);
                            filterDate.setMonth(maxDate.getMonth() - 3);
                        } else if (activeRange === '6M') {
                            filterDate = new Date(maxDate);
                            filterDate.setMonth(maxDate.getMonth() - 6);
                        } else if (activeRange === '1Y') {
                            filterDate = new Date(maxDate);
                            filterDate.setFullYear(maxDate.getFullYear() - 1);
                        } else if (activeRange === 'YTD') {
                            filterDate = new Date(maxDate.getFullYear(), 0, 1);
                        }

                        if (filterDate && activeRange !== '1D') {
                            sorted = sorted.filter(t => new Date(t.date) >= filterDate);
                        }
                    }
                }

                if (sorted.length === 0) {
                    container.innerHTML = `
                        <div class="empty-state-overlay">
                            <span class="material-symbols-outlined">filter_list</span>
                            <div class="empty-title">No trades found in this range.</div>
                            <div class="empty-desc">Try adjusting your time range selector filter.</div>
                        </div>
                    `;
                    const metricEls = document.querySelectorAll('[id^="metric-return-pct"]');
                    metricEls.forEach(el => {
                        el.textContent = "0.00%";
                        el.className = "metric-value font-mono font-bold text-profit";
                    });
                    return;
                }

                let cumulativePL = 0;
                let cumulativeCapital = 0;
                let cumulativeRoe = 0;
                let count = 0;
                let winsCount = 0;
                const allPoints = [{ val: 0, date: "Start", symbol: "Start", pl: 0, winRate: 0, wins: 0, count: 0 }];
                
                sorted.forEach(t => {
                    const plVal = parseFloat(t.pl || 0);
                    const capVal = parseFloat(t.capital || 0);
                    const roeVal = parseFloat(t.roe || 0);

                    cumulativePL += plVal;
                    cumulativeCapital += capVal;
                    cumulativeRoe += roeVal;
                    count++;
                    if (plVal > 0) {
                        winsCount++;
                    }

                    let returnPctStep = 0;
                    if (cumulativeCapital > 0) {
                        returnPctStep = (cumulativePL / cumulativeCapital) * 100;
                    } else {
                        returnPctStep = count > 0 ? (cumulativeRoe / count) : 0;
                    }

                    allPoints.push({
                        val: returnPctStep,
                        date: new Date(t.date).toLocaleDateString(),
                        symbol: t.trade,
                        pl: plVal,
                        wins: winsCount,
                        count: count,
                        winRate: count > 0 ? (winsCount / count) * 100 : 0
                    });
                });

                const finalReturnPct = allPoints[allPoints.length - 1].val;
                const finalReturnPctText = `${finalReturnPct >= 0 ? '+' : ''}${finalReturnPct.toFixed(2)}%`;
                const metricEls = document.querySelectorAll('[id^="metric-return-pct"]');
                metricEls.forEach(el => {
                    el.textContent = finalReturnPctText;
                    el.className = `metric-value font-mono font-bold ${finalReturnPct >= 0 ? 'text-profit' : 'text-loss'}`;
                });

                const width = container.clientWidth || 800;
                const height = 200;
                const paddingLeft = 55;
                const paddingRight = 20;
                const paddingTop = 20;
                const paddingBottom = 35;

                const plotWidth = width - paddingLeft - paddingRight;
                const plotHeight = height - paddingTop - paddingBottom;

                const getX = (idx) => paddingLeft + (allPoints.length > 1 ? (idx / (allPoints.length - 1)) : 0) * plotWidth;

                const vals = allPoints.map(p => p.val);
                let maxVal = Math.max(...vals, 0);
                let minVal = Math.min(...vals, 0);
                const valRange = maxVal - minVal;
                const buffer = valRange * 0.1 || 5;
                maxVal += buffer;
                minVal -= buffer;

                const getY = (val) => paddingTop + plotHeight - ((val - minVal) / (maxVal - minVal)) * plotHeight;

                const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                svg.setAttribute("width", "100%");
                svg.setAttribute("height", height);
                svg.style.overflow = "visible";
                svg.style.userSelect = "none";

                const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
                const grad = document.createElementNS("http://www.w3.org/2000/svg", "linearGradient");
                grad.setAttribute("id", `return-pct-area-grad-${container.id}`);
                grad.setAttribute("x1", "0%");
                grad.setAttribute("y1", "0%");
                grad.setAttribute("x2", "0%");
                grad.setAttribute("y2", "100%");

                const stop1 = document.createElementNS("http://www.w3.org/2000/svg", "stop");
                stop1.setAttribute("offset", "0%");
                stop1.setAttribute("stop-color", "var(--color-accent-purple)");
                stop1.setAttribute("stop-opacity", "0.2");

                const stop2 = document.createElementNS("http://www.w3.org/2000/svg", "stop");
                stop2.setAttribute("offset", "100%");
                stop2.setAttribute("stop-color", "var(--color-accent-purple)");
                stop2.setAttribute("stop-opacity", "0.0");

                grad.appendChild(stop1);
                grad.appendChild(stop2);
                defs.appendChild(grad);
                svg.appendChild(defs);

                const gridLines = 4;
                for (let i = 0; i <= gridLines; i++) {
                    const ratio = i / gridLines;
                    const val = maxVal - ratio * (maxVal - minVal);
                    const y = getY(val);

                    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
                    line.setAttribute("x1", paddingLeft);
                    line.setAttribute("y1", y);
                    line.setAttribute("x2", width - paddingRight);
                    line.setAttribute("y2", y);
                    line.setAttribute("stroke", "var(--color-border)");
                    line.setAttribute("stroke-width", "1");
                    if (Math.abs(val) < (maxVal - minVal) * 0.01) {
                        line.setAttribute("stroke", "#4b5563");
                        line.setAttribute("stroke-dasharray", "none");
                    } else {
                        line.setAttribute("stroke-dasharray", "4,4");
                    }
                    svg.appendChild(line);

                    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    label.setAttribute("x", paddingLeft - 8);
                    label.setAttribute("y", y + 4);
                    label.setAttribute("fill", "var(--color-secondary-text)");
                    label.setAttribute("font-size", "9");
                    label.setAttribute("font-family", "var(--font-mono)");
                    label.setAttribute("text-anchor", "end");
                    label.textContent = `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;
                    svg.appendChild(label);
                }

                const useSmooth = state.appSettings.graphPref?.smoothCurve !== false && allPoints.length > 2;
                let linePath = "";
                let areaPath = "";

                if (useSmooth) {
                    linePath = `M ${getX(0)} ${getY(allPoints[0].val)}`;
                    areaPath = `M ${getX(0)} ${getY(allPoints[0].val)}`;
                    for (let i = 0; i < allPoints.length - 1; i++) {
                        const x0 = getX(i);
                        const y0 = getY(allPoints[i].val);
                        const x1 = getX(i + 1);
                        const y1 = getY(allPoints[i + 1].val);
                        
                        const cpX1 = x0 + (x1 - x0) / 2;
                        const cpY1 = y0;
                        const cpX2 = x0 + (x1 - x0) / 2;
                        const cpY2 = y1;
                        
                        linePath += ` C ${cpX1} ${cpY1}, ${cpX2} ${cpY2}, ${x1} ${y1}`;
                        areaPath += ` C ${cpX1} ${cpY1}, ${cpX2} ${cpY2}, ${x1} ${y1}`;
                    }
                } else {
                    linePath = `M ${getX(0)} ${getY(allPoints[0].val)}`;
                    areaPath = `M ${getX(0)} ${getY(allPoints[0].val)}`;
                    for (let i = 1; i < allPoints.length; i++) {
                        linePath += ` L ${getX(i)} ${getY(allPoints[i].val)}`;
                        areaPath += ` L ${getX(i)} ${getY(allPoints[i].val)}`;
                    }
                }

                const bottomY = getY(0) > height - paddingBottom ? height - paddingBottom : getY(0);
                areaPath += ` L ${getX(allPoints.length - 1)} ${bottomY} L ${getX(0)} ${bottomY} Z`;

                const area = document.createElementNS("http://www.w3.org/2000/svg", "path");
                area.setAttribute("d", areaPath);
                area.setAttribute("fill", `url(#return-pct-area-grad-${container.id})`);
                svg.appendChild(area);

                const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
                path.setAttribute("d", linePath);
                path.setAttribute("fill", "none");
                path.setAttribute("stroke", "var(--color-accent-purple)");
                path.setAttribute("stroke-width", "2.5");
                path.setAttribute("stroke-linecap", "round");
                path.setAttribute("stroke-linejoin", "round");
                svg.appendChild(path);

                const dotGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
                const hitboxes = document.createElementNS("http://www.w3.org/2000/svg", "g");

                const guide = document.createElementNS("http://www.w3.org/2000/svg", "line");
                guide.setAttribute("x1", 0);
                guide.setAttribute("y1", paddingTop);
                guide.setAttribute("x2", 0);
                guide.setAttribute("y2", height - paddingBottom);
                guide.setAttribute("stroke", "var(--color-accent-teal)");
                guide.setAttribute("stroke-width", "1");
                guide.setAttribute("stroke-dasharray", "2,2");
                guide.style.display = "none";
                svg.appendChild(guide);

                const tooltip = document.createElement('div');
                tooltip.className = 'chart-tooltip';
                container.appendChild(tooltip);

                allPoints.forEach((p, idx) => {
                    if (idx === 0 && allPoints.length > 1) return;
                    const cx = getX(idx);
                    const cy = getY(p.val);

                    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
                    circle.setAttribute("cx", cx);
                    circle.setAttribute("cy", cy);
                    circle.setAttribute("r", "4");
                    circle.setAttribute("fill", "var(--color-card)");
                    circle.setAttribute("stroke", "var(--color-accent-teal)");
                    circle.setAttribute("stroke-width", "2");
                    circle.style.display = "none";
                    dotGroup.appendChild(circle);

                    const hitboxWidth = plotWidth / (allPoints.length - 1 || 1);
                    const hitbox = document.createElementNS("http://www.w3.org/2000/svg", "rect");
                    hitbox.setAttribute("x", cx - hitboxWidth / 2);
                    hitbox.setAttribute("y", paddingTop);
                    hitbox.setAttribute("width", hitboxWidth);
                    hitbox.setAttribute("height", plotHeight);
                    hitbox.setAttribute("fill", "transparent");
                    hitbox.style.cursor = "pointer";

                    hitbox.addEventListener("mouseenter", () => {
                        circle.style.display = "block";
                        guide.setAttribute("x1", cx);
                        guide.setAttribute("x2", cx);
                        guide.style.display = "block";

                        tooltip.innerHTML = `
                            <div>Date: <span class="val font-mono">${p.date}</span></div>
                            <div>Trade: <span class="val font-mono">${p.symbol}</span></div>
                            <div>P&amp;L: <span class="${p.pl >= 0 ? 'text-profit' : 'text-loss'} val font-mono">${p.pl >= 0 ? '+' : ''}${app.formatCurrency(p.pl)}</span></div>
                            <div style="border-top: 1px solid var(--color-border); margin-top: 4px; padding-top: 4px;">
                                Return %: <span class="${p.val >= 0 ? 'text-profit' : 'text-loss'} val font-mono font-bold">${p.val >= 0 ? '+' : ''}${p.val.toFixed(2)}%</span>
                            </div>
                        `;
                        tooltip.style.display = "block";
                        tooltip.style.left = `${cx}px`;
                        tooltip.style.top = `${cy}px`;
                    });

                    hitbox.addEventListener("mouseleave", () => {
                        circle.style.display = "none";
                        guide.style.display = "none";
                        tooltip.style.display = "none";
                    });

                    hitboxes.appendChild(hitbox);
                });

                svg.appendChild(dotGroup);
                svg.appendChild(hitboxes);
                container.appendChild(svg);
            });
        },

        drawTargetCircle: function() {
            const circle = document.getElementById('target-progress-circle');
            const pctText = document.getElementById('target-progress-percent');
            const summaryText = document.getElementById('target-progress-summary');
            if (!circle) return;

            const now = new Date();
            const currentYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            const monthlyPL = state.trades
                .filter(t => t.date.startsWith(currentYearMonth))
                .reduce((sum, t) => sum + parseFloat(t.pl || 0), 0);

            const target = state.goals.target || 10000;
            const percentage = target > 0 ? Math.round((monthlyPL / target) * 100) : 0;

            // Radius is 50, circumference is 2 * pi * 50 = 314.16
            const r = 50;
            const c = 2 * Math.PI * r;
            circle.setAttribute("stroke-dasharray", c);
            
            // Map percentage. Protect against negative values or division anomalies.
            const progress = Math.min(100, Math.max(0, percentage));
            const offset = c - (progress / 100) * c;
            circle.style.strokeDashoffset = offset;

            // Color adjustments
            if (monthlyPL < 0) {
                circle.style.stroke = "var(--color-loss)";
            } else if (percentage >= 100) {
                circle.style.stroke = "var(--color-profit)";
            } else {
                circle.style.stroke = "var(--color-accent-purple)";
            }

            if (pctText) pctText.textContent = `${percentage}%`;
            if (summaryText) {
                summaryText.innerHTML = `${monthlyPL >= 0 ? '+' : ''}${this.formatCurrency(monthlyPL)} earned of <span style="color:var(--color-accent-purple);font-weight:bold">${this.formatCurrency(target)}</span>`;
            }
        },

        drawPNLVolumeDistribution: function() {
            const containers = document.querySelectorAll('[id$="pnl-dist-wrapper"]');
            if (containers.length === 0) return;

            containers.forEach(container => {
                container.innerHTML = "";

                if (state.trades.length === 0) {
                    container.innerHTML = `
                        <div class="empty-state-overlay" style="display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; padding: 20px 10px; color:var(--color-secondary-text);">
                            <span class="material-symbols-outlined" style="font-size:32px; opacity:0.5; margin-bottom:8px;">bar_chart</span>
                            <div class="empty-title" style="font-size:13px; font-weight:600; color:var(--color-primary-text);">No volume data yet</div>
                            <div class="empty-desc" style="font-size:11px; opacity:0.7; margin-top:2px;">Volume analysis will populate once trades are logged.</div>
                        </div>
                    `;
                    return;
                }

                const wins = state.trades.filter(t => parseFloat(t.pl || 0) > 0);
                const losses = state.trades.filter(t => parseFloat(t.pl || 0) < 0);

                const profitVol = wins.reduce((sum, t) => sum + parseFloat(t.pl || 0), 0);
                const lossVol = Math.abs(losses.reduce((sum, t) => sum + parseFloat(t.pl || 0), 0));
                const totalVol = profitVol + lossVol;

                const profitPct = totalVol ? (profitVol / totalVol) * 100 : 0;
                const lossPct = totalVol ? (lossVol / totalVol) * 100 : 0;

                container.innerHTML = `
                    <div class="dist-row">
                        <span class="dist-label font-mono">GROSS PROFIT</span>
                        <div class="dist-bar-container">
                            <div class="dist-bar bg-profit" style="width: ${profitPct}%"></div>
                        </div>
                        <span class="dist-val font-mono text-profit">${this.formatCurrency(profitVol)}</span>
                    </div>
                    <div class="dist-row">
                        <span class="dist-label font-mono">GROSS LOSS</span>
                        <div class="dist-bar-container">
                            <div class="dist-bar bg-loss" style="width: ${lossPct}%"></div>
                        </div>
                        <span class="dist-val font-mono text-loss">${this.formatCurrency(-lossVol)}</span>
                    </div>
                `;
            });
        },

        drawMonthlyPerformance: function() {
            const containers = document.querySelectorAll('[id$="monthly-perf-wrapper"]');
            if (containers.length === 0) return;

            containers.forEach(container => {
                container.innerHTML = "";

                if (state.trades.length === 0) {
                    container.innerHTML = `
                        <div class="empty-state-overlay">
                            <span class="material-symbols-outlined">bar_chart</span>
                            <div class="empty-title">No monthly performance data.</div>
                            <div class="empty-desc">Add trades with P&L to view monthly performance.</div>
                        </div>
                    `;
                    return;
                }

                // Group by year-month: "YYYY-MM"
                const monthlyPnL = {};
                state.trades.forEach(t => {
                    if (!t.date) return;
                    const d = new Date(t.date);
                    if (isNaN(d.getTime())) return;
                    const year = d.getFullYear();
                    const month = String(d.getMonth() + 1).padStart(2, '0');
                    const key = `${year}-${month}`;
                    if (!monthlyPnL[key]) monthlyPnL[key] = 0;
                    monthlyPnL[key] += parseFloat(t.pl || 0);
                });

                const keys = Object.keys(monthlyPnL).sort(); // chronological
                if (keys.length === 0) {
                    container.innerHTML = `
                        <div class="empty-state-overlay">
                            <span class="material-symbols-outlined">bar_chart</span>
                            <div class="empty-title">No monthly performance data.</div>
                            <div class="empty-desc">Add trades with P&L to view monthly performance.</div>
                        </div>
                    `;
                    return;
                }

                // Find max absolute value for scaling
                const vals = keys.map(k => Math.abs(monthlyPnL[k]));
                const maxVal = Math.max(...vals, 100);

                keys.forEach(k => {
                    const pnl = monthlyPnL[k];
                    const absPnL = Math.abs(pnl);
                    const pct = (absPnL / maxVal) * 100;

                    const [year, month] = k.split('-');
                    const d = new Date(parseInt(year), parseInt(month) - 1, 1);
                    const monthLabel = d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' });

                    const col = document.createElement('div');
                    col.className = "monthly-bar-col";

                    const formattedVal = this.formatCurrencyShort(pnl);

                    col.innerHTML = `
                        <div class="monthly-bar-upper">
                            ${pnl > 0 ? `
                                <span class="monthly-bar-val text-profit font-mono mb-1">${formattedVal}</span>
                                <div class="monthly-bar bg-profit" style="height: ${pct}%;"></div>
                            ` : ''}
                        </div>
                        <div class="monthly-bar-baseline"></div>
                        <div class="monthly-bar-lower">
                            ${pnl < 0 ? `
                                <div class="monthly-bar bg-loss" style="height: ${pct}%;"></div>
                                <span class="monthly-bar-val text-loss font-mono mt-1">${formattedVal}</span>
                            ` : ''}
                            ${pnl === 0 ? `
                                <span class="monthly-bar-val opacity-60 font-mono mt-1">${formattedVal}</span>
                            ` : ''}
                        </div>
                        <span class="monthly-bar-label text-xs opacity-60 font-mono">${monthLabel}</span>
                    `;
                    container.appendChild(col);
                });
            });
        },

        drawWinRateTrend: function() {
            const containers = document.querySelectorAll('[id$="win-rate-trend-wrapper"]');
            if (containers.length === 0) return;

            if (state.trades.length === 0) {
                containers.forEach(container => {
                    container.innerHTML = `
                        <div class="empty-state-overlay">
                            <span class="material-symbols-outlined">trending_up</span>
                            <div class="empty-title">No win rate trend data yet.</div>
                            <div class="empty-desc">Add trades in your journal to trace win rate progression.</div>
                        </div>
                    `;
                });
                return;
            }

            const sorted = [...state.trades].sort((a, b) => new Date(a.date) - new Date(b.date));

            let winsCount = 0;
            let count = 0;
            const points = [];

            sorted.forEach(t => {
                count++;
                const pl = parseFloat(t.pl || 0);
                if (pl > 0) winsCount++;
                const winRate = (winsCount / count) * 100;
                points.push({
                    winRate: winRate,
                    date: new Date(t.date).toLocaleDateString(),
                    symbol: t.trade || "Untitled Trade",
                    wins: winsCount,
                    total: count
                });
            });

            containers.forEach((container, cIdx) => {
                container.innerHTML = "";

                const width = container.clientWidth || 400;
                const height = 220;
                const paddingLeft = 45;
                const paddingRight = 15;
                const paddingTop = 20;
                const paddingBottom = 30;

                const plotWidth = width - paddingLeft - paddingRight;
                const plotHeight = height - paddingTop - paddingBottom;

                const getX = (idx) => paddingLeft + (points.length > 1 ? (idx / (points.length - 1)) * plotWidth : 0);
                const getY = (wr) => paddingTop + plotHeight - (wr / 100) * plotHeight;

                const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                svg.setAttribute("width", "100%");
                svg.setAttribute("height", height);
                svg.style.overflow = "visible";
                svg.style.userSelect = "none";

                const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
                const grad = document.createElementNS("http://www.w3.org/2000/svg", "linearGradient");
                const gradId = `winrate-area-grad-${cIdx}`;
                grad.setAttribute("id", gradId);
                grad.setAttribute("x1", "0%");
                grad.setAttribute("y1", "0%");
                grad.setAttribute("x2", "0%");
                grad.setAttribute("y2", "100%");

                const stop1 = document.createElementNS("http://www.w3.org/2000/svg", "stop");
                stop1.setAttribute("offset", "0%");
                stop1.setAttribute("stop-color", "var(--color-accent-purple)");
                stop1.setAttribute("stop-opacity", "0.2");

                const stop2 = document.createElementNS("http://www.w3.org/2000/svg", "stop");
                stop2.setAttribute("offset", "100%");
                stop2.setAttribute("stop-color", "var(--color-accent-purple)");
                stop2.setAttribute("stop-opacity", "0.0");

                grad.appendChild(stop1);
                grad.appendChild(stop2);
                defs.appendChild(grad);
                svg.appendChild(defs);

                // Grid lines & Axis labels
                const gridGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
                const levels = [0, 25, 50, 75, 100];
                levels.forEach(lvl => {
                    const y = getY(lvl);
                    // Line
                    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
                    line.setAttribute("x1", paddingLeft);
                    line.setAttribute("y1", y);
                    line.setAttribute("x2", width - paddingRight);
                    line.setAttribute("y2", y);
                    line.setAttribute("stroke", "var(--color-border)");
                    line.setAttribute("stroke-width", "1");
                    line.setAttribute("opacity", lvl === 0 ? "0.8" : "0.3");
                    gridGroup.appendChild(line);

                    // Label
                    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    text.setAttribute("x", paddingLeft - 8);
                    text.setAttribute("y", y + 4);
                    text.setAttribute("fill", "var(--color-secondary-text)");
                    text.setAttribute("font-size", "10");
                    text.setAttribute("font-family", "var(--font-mono)");
                    text.setAttribute("text-anchor", "end");
                    text.textContent = `${lvl}%`;
                    gridGroup.appendChild(text);
                });
                svg.appendChild(gridGroup);

                // Build path string
                let dPath = "";
                let dArea = "";
                points.forEach((p, idx) => {
                    const x = getX(idx);
                    const y = getY(p.winRate);
                    if (idx === 0) {
                        dPath += `M ${x} ${y}`;
                        dArea += `M ${x} ${paddingTop + plotHeight} L ${x} ${y}`;
                    } else {
                        dPath += ` L ${x} ${y}`;
                        dArea += ` L ${x} ${y}`;
                    }
                });
                dArea += ` L ${getX(points.length - 1)} ${paddingTop + plotHeight} Z`;

                // Fill Area
                const areaPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
                areaPath.setAttribute("d", dArea);
                areaPath.setAttribute("fill", `url(#${gradId})`);
                svg.appendChild(areaPath);

                // Line Path
                const linePath = document.createElementNS("http://www.w3.org/2000/svg", "path");
                linePath.setAttribute("d", dPath);
                linePath.setAttribute("fill", "none");
                linePath.setAttribute("stroke", "var(--color-accent-purple)");
                linePath.setAttribute("stroke-width", "2.5");
                svg.appendChild(linePath);

                const dotGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
                const hitboxes = document.createElementNS("http://www.w3.org/2000/svg", "g");

                const guide = document.createElementNS("http://www.w3.org/2000/svg", "line");
                guide.setAttribute("x1", 0);
                guide.setAttribute("y1", paddingTop);
                guide.setAttribute("x2", 0);
                guide.setAttribute("y2", height - paddingBottom);
                guide.setAttribute("stroke", "var(--color-accent-teal)");
                guide.setAttribute("stroke-width", "1");
                guide.setAttribute("stroke-dasharray", "2,2");
                guide.style.display = "none";
                svg.appendChild(guide);

                const tooltip = document.createElement('div');
                tooltip.className = 'chart-tooltip';
                container.appendChild(tooltip);

                points.forEach((p, idx) => {
                    const cx = getX(idx);
                    const cy = getY(p.winRate);

                    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
                    circle.setAttribute("cx", cx);
                    circle.setAttribute("cy", cy);
                    circle.setAttribute("r", points.length > 20 ? "2" : "4");
                    circle.setAttribute("fill", "var(--color-card)");
                    circle.setAttribute("stroke", "var(--color-accent-purple)");
                    circle.setAttribute("stroke-width", "2");
                    if (points.length > 20) {
                        circle.style.display = "none";
                    }
                    dotGroup.appendChild(circle);

                    const hitboxWidth = plotWidth / (points.length - 1 || 1);
                    const hitbox = document.createElementNS("http://www.w3.org/2000/svg", "rect");
                    hitbox.setAttribute("x", cx - hitboxWidth / 2);
                    hitbox.setAttribute("y", paddingTop);
                    hitbox.setAttribute("width", hitboxWidth);
                    hitbox.setAttribute("height", plotHeight);
                    hitbox.setAttribute("fill", "transparent");
                    hitbox.style.cursor = "pointer";

                    hitbox.addEventListener("mouseenter", () => {
                        circle.style.display = "block";
                        guide.setAttribute("x1", cx);
                        guide.setAttribute("x2", cx);
                        guide.style.display = "block";

                        tooltip.innerHTML = `
                            <div>Date: <span class="val font-mono">${p.date}</span></div>
                            <div>Trade: <span class="val font-mono">${p.symbol}</span></div>
                            <div>Win Rate: <span class="val font-mono text-profit font-semibold">${p.winRate.toFixed(1)}%</span></div>
                            <div style="border-top: 1px solid var(--color-border); margin-top: 4px; padding-top: 4px;">
                                Total Setup: <span class="val font-mono">${p.wins} Wins / ${p.total} Trades</span>
                            </div>
                        `;
                        tooltip.style.display = "block";
                        tooltip.style.left = `${cx}px`;
                        tooltip.style.top = `${cy}px`;
                    });

                    hitbox.addEventListener("mouseleave", () => {
                        if (points.length > 20) {
                            circle.style.display = "none";
                        }
                        guide.style.display = "none";
                        tooltip.style.display = "none";
                    });

                    hitboxes.appendChild(hitbox);
                });

                svg.appendChild(dotGroup);
                svg.appendChild(hitboxes);
                container.appendChild(svg);
            });
        },

        renderStrategyAndMistakes: function() {
            // Group Strategies
            const strategies = {};
            // Group Mistakes
            const mistakes = {};

            state.trades.forEach(t => {
                // Strategy attribution
                const strat = t.strategy ? t.strategy.trim() : "Unspecified";
                if (!strategies[strat]) {
                    strategies[strat] = { pnl: 0, count: 0, wins: 0 };
                }
                const pl = parseFloat(t.pl || 0);
                strategies[strat].pnl += pl;
                strategies[strat].count += 1;
                if (pl > 0) strategies[strat].wins += 1;

                // Mistakes analysis
                const mList = Array.isArray(t.mistakes) ? t.mistakes : (t.mistakes ? [t.mistakes] : []);
                mList.forEach(m => {
                    const mist = m.trim();
                    if (!mistakes[mist]) {
                        mistakes[mist] = { count: 0, impact: 0 };
                    }
                    mistakes[mist].count += 1;
                    mistakes[mist].impact += pl;
                });
            });

            // 1. Render Strategy Chart
            const stratContainers = document.querySelectorAll('[id*="strategy-chart-container"]');
            stratContainers.forEach(stratContainer => {
                stratContainer.innerHTML = "";
                const stratKeys = Object.keys(strategies);

                if (stratKeys.length === 0) {
                    stratContainer.innerHTML = `
                        <div class="empty-state-overlay">
                            <span class="material-symbols-outlined">pie_chart</span>
                            <div class="empty-title">No strategy data recorded yet.</div>
                            <div class="empty-desc">Attribute trades to strategies in the record trade form.</div>
                        </div>
                    `;
                } else {
                    // Calculate max absolute pnl to scale bars
                    const maxAbsPnL = Math.max(...stratKeys.map(k => Math.abs(strategies[k].pnl)), 100);

                    // Sort strategies by P&L descending
                    const sortedStrats = stratKeys.sort((a,b) => strategies[b].pnl - strategies[a].pnl);

                    sortedStrats.forEach(k => {
                        const s = strategies[k];
                        const winRate = s.count ? Math.round((s.wins / s.count) * 100) : 0;
                        const pctOfMax = Math.min(100, Math.max(8, (Math.abs(s.pnl) / maxAbsPnL) * 100));
                        
                        const row = document.createElement('div');
                        row.className = 'strategy-row';
                        
                        row.innerHTML = `
                            <div class="strategy-meta">
                                <span class="strategy-name">${k}</span>
                                <div class="strategy-metrics font-mono">
                                    <span>${s.count} trades</span>
                                    <span>${winRate}% win rate</span>
                                    <span class="${s.pnl >= 0 ? 'text-profit' : 'text-loss'} font-semibold">${s.pnl >= 0 ? '+' : ''}${this.formatCurrency(s.pnl)}</span>
                                </div>
                            </div>
                            <div class="strategy-track-bg">
                                <div class="strategy-track-fg ${s.pnl >= 0 ? 'bg-profit' : 'bg-loss'}" style="width: ${pctOfMax}%"></div>
                            </div>
                        `;
                        stratContainer.appendChild(row);
                    });
                }
            });

            // 2. Render Mistakes List
            const mistakeContainers = document.querySelectorAll('[id*="mistake-analysis-container"]');
            mistakeContainers.forEach(mistakeContainer => {
                mistakeContainer.innerHTML = "";
                const mistKeys = Object.keys(mistakes);

                if (mistKeys.length === 0) {
                    mistakeContainer.innerHTML = `
                        <div class="empty-state-overlay">
                            <span class="material-symbols-outlined">psychology</span>
                            <div class="empty-title">No behavioral friction logged yet.</div>
                            <div class="empty-desc">Good job! Keep trading disciplined with zero mistakes.</div>
                        </div>
                    `;
                } else {
                    // Sort mistakes by frequency descending
                    const sortedMists = mistKeys.sort((a,b) => mistakes[b].count - mistakes[a].count);

                    sortedMists.forEach(k => {
                        const m = mistakes[k];
                        const row = document.createElement('div');
                        row.className = 'mistake-row';
                        row.innerHTML = `
                            <div class="mistake-left">
                                <span class="mistake-name">${k}</span>
                                <span class="mistake-freq font-mono">${m.count} occurrences</span>
                            </div>
                            <span class="mistake-impact ${m.impact >= 0 ? 'text-profit' : 'text-loss'}">${m.impact >= 0 ? '+' : ''}${this.formatCurrency(m.impact)}</span>
                        `;
                        mistakeContainer.appendChild(row);
                    });
                }
            });

            // 3. Render Streaks & Additional Metrics
            this.calculateAdditionalMetrics(strategies, mistakes);
        },

        getTradesInActiveRange: function() {
            let sorted = [...state.trades].sort((a, b) => new Date(a.date) - new Date(b.date));
            if (sorted.length === 0) return [];
            
            const activeRange = state.appSettings.graphPref?.defaultRange || "ALL";
            const maxDate = new Date(sorted[sorted.length - 1].date);
            let filterDate = null;
            
            if (activeRange === '1D') {
                const maxDateString = sorted[sorted.length - 1].date;
                return sorted.filter(t => t.date === maxDateString);
            } else if (activeRange === '1W') {
                filterDate = new Date(maxDate);
                filterDate.setDate(maxDate.getDate() - 7);
            } else if (activeRange === '1M') {
                filterDate = new Date(maxDate);
                filterDate.setMonth(maxDate.getMonth() - 1);
            } else if (activeRange === '3M') {
                filterDate = new Date(maxDate);
                filterDate.setMonth(maxDate.getMonth() - 3);
            } else if (activeRange === '6M') {
                filterDate = new Date(maxDate);
                filterDate.setMonth(maxDate.getMonth() - 6);
            } else if (activeRange === '1Y') {
                filterDate = new Date(maxDate);
                filterDate.setFullYear(maxDate.getFullYear() - 1);
            } else if (activeRange === 'YTD') {
                filterDate = new Date(maxDate.getFullYear(), 0, 1);
            }

            if (filterDate && activeRange !== '1D') {
                return sorted.filter(t => new Date(t.date) >= filterDate);
            }
            return sorted;
        },

        renderSourceWidgets: function() {
            // Group by Source
            const sources = {};
            const totalTrades = state.trades.length;

            state.trades.forEach(t => {
                const src = t.source ? t.source.trim() : "Unspecified";
                if (!sources[src]) {
                    sources[src] = { pnl: 0, count: 0, wins: 0 };
                }
                const pl = parseFloat(t.pl || 0);
                sources[src].pnl += pl;
                sources[src].count += 1;
                if (pl > 0) sources[src].wins += 1;
            });

            const sourceKeys = Object.keys(sources);

            const renderEmpty = (container, message, desc, icon) => {
                container.innerHTML = `
                    <div class="empty-state-overlay">
                        <span class="material-symbols-outlined">${icon}</span>
                        <div class="empty-title">${message}</div>
                        <div class="empty-desc">${desc}</div>
                    </div>
                `;
            };

            // 1. Source Performance
            const perfContainers = document.querySelectorAll('[id*="source-perf-container"]');
            perfContainers.forEach(container => {
                container.innerHTML = "";
                if (sourceKeys.length === 0) {
                    renderEmpty(container, "No source data recorded yet.", "Attribute trades to sources in the record trade form.", "pie_chart");
                } else {
                    const maxAbsPnL = Math.max(...sourceKeys.map(k => Math.abs(sources[k].pnl)), 100);
                    const sorted = [...sourceKeys].sort((a,b) => sources[b].pnl - sources[a].pnl);
                    sorted.forEach(k => {
                        const s = sources[k];
                        const winRate = s.count ? Math.round((s.wins / s.count) * 100) : 0;
                        const pctOfMax = Math.min(100, Math.max(8, (Math.abs(s.pnl) / maxAbsPnL) * 100));
                        const row = document.createElement('div');
                        row.className = 'strategy-row';
                        row.innerHTML = `
                            <div class="strategy-meta">
                                <span class="strategy-name">${k}</span>
                                <div class="strategy-metrics font-mono">
                                    <span>${s.count} trades</span>
                                    <span>${winRate}% win rate</span>
                                    <span class="${s.pnl >= 0 ? 'text-profit' : 'text-loss'} font-semibold">${s.pnl >= 0 ? '+' : ''}${this.formatCurrency(s.pnl)}</span>
                                </div>
                            </div>
                            <div class="strategy-track-bg">
                                <div class="strategy-track-fg ${s.pnl >= 0 ? 'bg-profit' : 'bg-loss'}" style="width: ${pctOfMax}%"></div>
                            </div>
                        `;
                        container.appendChild(row);
                    });
                }
            });

            // 2. Source Win Rate
            const winRateContainers = document.querySelectorAll('[id*="source-winrate-container"]');
            winRateContainers.forEach(container => {
                container.innerHTML = "";
                if (sourceKeys.length === 0) {
                    renderEmpty(container, "No source data recorded yet.", "Attribute trades to sources in the record trade form.", "target");
                } else {
                    const sorted = [...sourceKeys].sort((a,b) => {
                        const wrA = sources[a].count ? (sources[a].wins / sources[a].count) : 0;
                        const wrB = sources[b].count ? (sources[b].wins / sources[b].count) : 0;
                        return wrB - wrA;
                    });
                    sorted.forEach(k => {
                        const s = sources[k];
                        const winRate = s.count ? Math.round((s.wins / s.count) * 100) : 0;
                        const row = document.createElement('div');
                        row.className = 'strategy-row';
                        row.innerHTML = `
                            <div class="strategy-meta">
                                <span class="strategy-name">${k}</span>
                                <div class="strategy-metrics font-mono">
                                    <span>${s.wins}/${s.count} wins</span>
                                    <span class="font-semibold text-profit">${winRate}% win rate</span>
                                </div>
                            </div>
                            <div class="strategy-track-bg">
                                <div class="strategy-track-fg bg-profit" style="width: ${winRate}%"></div>
                            </div>
                        `;
                        container.appendChild(row);
                    });
                }
            });

            // 3. Source Trade Count
            const countContainers = document.querySelectorAll('[id*="source-count-container"]');
            countContainers.forEach(container => {
                container.innerHTML = "";
                if (sourceKeys.length === 0) {
                    renderEmpty(container, "No source data recorded yet.", "Attribute trades to sources in the record trade form.", "reorder");
                } else {
                    const sorted = [...sourceKeys].sort((a,b) => sources[b].count - sources[a].count);
                    sorted.forEach(k => {
                        const s = sources[k];
                        const pctOfTotal = totalTrades ? Math.round((s.count / totalTrades) * 100) : 0;
                        const row = document.createElement('div');
                        row.className = 'strategy-row';
                        row.innerHTML = `
                            <div class="strategy-meta">
                                <span class="strategy-name">${k}</span>
                                <div class="strategy-metrics font-mono">
                                    <span class="font-semibold">${s.count} trades</span>
                                    <span>${pctOfTotal}% of total</span>
                                </div>
                            </div>
                            <div class="strategy-track-bg">
                                <div class="strategy-track-fg bg-neutral" style="width: ${pctOfTotal}%; background-color: var(--color-accent-blue);"></div>
                            </div>
                        `;
                        container.appendChild(row);
                    });
                }
            });

            // 4. Source Net P&L
            const pnlContainers = document.querySelectorAll('[id*="source-pnl-container"]');
            pnlContainers.forEach(container => {
                container.innerHTML = "";
                if (sourceKeys.length === 0) {
                    renderEmpty(container, "No source data recorded yet.", "Attribute trades to sources in the record trade form.", "payments");
                } else {
                    const sorted = [...sourceKeys].sort((a,b) => sources[b].pnl - sources[a].pnl);
                    sorted.forEach(k => {
                        const s = sources[k];
                        const row = document.createElement('div');
                        row.className = 'mistake-row';
                        row.innerHTML = `
                            <div class="mistake-left">
                                <span class="mistake-name">${k}</span>
                                <span class="mistake-freq font-mono">${s.count} trades</span>
                            </div>
                            <span class="mistake-impact ${s.pnl >= 0 ? 'text-profit' : 'text-loss'} font-semibold">${s.pnl >= 0 ? '+' : ''}${this.formatCurrency(s.pnl)}</span>
                        `;
                        container.appendChild(row);
                    });
                }
            });
        },

        initCustomDropdowns: function() {
            this.initCustomDropdown('field-strategy', 'btn-strategy-dropdown', 'strategy-dropdown-list', 'savedStrategies');
            this.initCustomDropdown('field-source', 'btn-source-dropdown', 'source-dropdown-list', 'savedSources');
        },

        initCustomDropdown: function(inputId, arrowId, listId, suggestionsKey) {
            const input = document.getElementById(inputId);
            const arrow = document.getElementById(arrowId);
            const listContainer = document.getElementById(listId);

            if (!input || !arrow || !listContainer) return;

            const renderList = () => {
                const query = input.value.trim().toLowerCase();
                const items = state.appSettings[suggestionsKey] || [];
                const filtered = items.filter(item => item.toLowerCase().includes(query));

                listContainer.innerHTML = '';
                if (filtered.length === 0) {
                    listContainer.classList.add('hidden');
                    return;
                }

                filtered.forEach(item => {
                    const div = document.createElement('div');
                    div.className = 'custom-dropdown-item';
                    
                    const textSpan = document.createElement('span');
                    textSpan.className = 'custom-dropdown-item-text';
                    textSpan.textContent = item;
                    div.appendChild(textSpan);

                    const deleteBtn = document.createElement('button');
                    deleteBtn.type = 'button';
                    deleteBtn.className = 'custom-dropdown-delete';
                    deleteBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size: 14px;">close</span>';
                    deleteBtn.ariaLabel = `Delete suggestion ${item}`;
                    
                    deleteBtn.addEventListener('mousedown', (e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        state.appSettings[suggestionsKey] = (state.appSettings[suggestionsKey] || []).filter(x => x !== item);
                        this.saveState();
                        renderList();
                    });

                    deleteBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        e.preventDefault();
                    });

                    div.appendChild(deleteBtn);

                    div.addEventListener('mousedown', (e) => {
                        input.value = item;
                        listContainer.classList.add('hidden');
                        
                        const event = new Event('input', { bubbles: true });
                        input.dispatchEvent(event);
                    });

                    listContainer.appendChild(div);
                });

                listContainer.classList.remove('hidden');
            };

            arrow.addEventListener('click', (e) => {
                e.stopPropagation();
                if (listContainer.classList.contains('hidden')) {
                    renderList();
                    input.focus();
                } else {
                    listContainer.classList.add('hidden');
                }
            });

            input.addEventListener('focus', () => {
                renderList();
            });

            input.addEventListener('input', () => {
                renderList();
            });

            document.addEventListener('click', (e) => {
                if (!input.contains(e.target) && !arrow.contains(e.target) && !listContainer.contains(e.target)) {
                    listContainer.classList.add('hidden');
                }
            });
        },

        calculateAdditionalMetrics: function(strategies, mistakes) {
            // Longest Current Streaks
            // Sort trades chronologically
            const sorted = [...state.trades].sort((a, b) => new Date(a.date) - new Date(b.date));
            let currentWinStreak = 0;
            let currentLossStreak = 0;

            if (sorted.length > 0) {
                // Start from the end (latest executed trade) and walk backwards
                const lastOutcome = parseFloat(sorted[sorted.length - 1].pl || 0);
                
                if (lastOutcome > 0) {
                    for (let i = sorted.length - 1; i >= 0; i--) {
                        if (parseFloat(sorted[i].pl || 0) > 0) {
                            currentWinStreak++;
                        } else if (parseFloat(sorted[i].pl || 0) < 0) {
                            break;
                        }
                    }
                } else if (lastOutcome < 0) {
                    for (let i = sorted.length - 1; i >= 0; i--) {
                        if (parseFloat(sorted[i].pl || 0) < 0) {
                            currentLossStreak++;
                        } else if (parseFloat(sorted[i].pl || 0) > 0) {
                            break;
                        }
                    }
                }
            }

            // Streak HTML Display
            const streakEl = document.getElementById('metric-streak');
            if (streakEl) {
                if (currentWinStreak > 0) {
                    streakEl.textContent = `${currentWinStreak} Win${currentWinStreak > 1 ? 's' : ''}`;
                    streakEl.className = "value font-mono text-profit";
                } else if (currentLossStreak > 0) {
                    streakEl.textContent = `${currentLossStreak} Loss${currentLossStreak > 1 ? 'es' : ''}`;
                    streakEl.className = "value font-mono text-loss";
                } else {
                    streakEl.textContent = "0 Trades";
                    streakEl.className = "value font-mono opacity-60";
                }
            }

            // Best performing strategy
            const stratKeys = Object.keys(strategies);
            let bestStrategy = "-";
            let worstStrategy = "-";
            
            if (stratKeys.length > 0) {
                const sortedStrats = [...stratKeys].sort((a, b) => strategies[b].pnl - strategies[a].pnl);
                bestStrategy = strategies[sortedStrats[0]].pnl > 0 ? sortedStrats[0] : "-";
                worstStrategy = strategies[sortedStrats[sortedStrats.length - 1]].pnl < 0 ? sortedStrats[sortedStrats.length - 1] : "-";
            }

            const bestStratEl = document.getElementById('metric-best-strategy');
            const worstStratEl = document.getElementById('metric-worst-strategy');
            if (bestStratEl) bestStratEl.textContent = bestStrategy;
            if (worstStratEl) worstStratEl.textContent = worstStrategy;

            // Worst Mistake (highest negative impact)
            const mistKeys = Object.keys(mistakes);
            let worstMistake = "-";
            if (mistKeys.length > 0) {
                const sortedMists = [...mistKeys].sort((a, b) => mistakes[a].impact - mistakes[b].impact);
                worstMistake = mistakes[sortedMists[0]].impact < 0 ? sortedMists[0] : "-";
            }

            const worstMistakeEl = document.getElementById('metric-worst-mistake');
            if (worstMistakeEl) worstMistakeEl.textContent = worstMistake;
        },

        // --- Filter Module ---
        renderRecentTrades: function() {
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
                    tr.style.cursor = 'pointer';
                    tr.addEventListener('click', (e) => {
                        if (e.target.closest('button') || e.target.closest('.trade-actions')) {
                            return;
                        }
                        app.openTradeDetails(t.id);
                    });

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
                    card.setAttribute("onclick", `app.openTradeDetails('${t.id}')`);

                    const pl = parseFloat(t.pl || 0);
                    const plFormatted = this.formatCurrency(pl);
                    const dateFormattedShort = t.date ? new Date(t.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No Date';

                    const dirBadge = `<span class="mobile-card-dir-badge ${t.direction ? t.direction.toLowerCase() === 'long' ? 'long' : 'short' : ''}">${t.direction ? t.direction.toUpperCase() : 'LONG'}</span>`;
                    const capitalChip = t.capital ? `<span class="mobile-card-chip">${this.formatCurrencyShort(t.capital)}</span>` : '';
                    const leverageChip = t.leverage ? `<span class="mobile-card-chip">${t.leverage}x</span>` : '';
                    const ratingChip = t.rating ? `<span class="mobile-card-chip rating-${t.rating.toLowerCase().replace('+', 'plus')}">${t.rating}</span>` : '';

                    card.innerHTML = `
                        <div class="mobile-card-header-row">
                            <span class="mobile-card-symbol">${t.trade || 'UNTITLED'}</span>
                            <span class="mobile-card-pl-badge ${pl >= 0 ? 'pnl-win' : 'pnl-loss'}">${pl >= 0 ? '+' : ''}${plFormatted}</span>
                        </div>
                        <div class="mobile-card-subheader-row">
                            ${dirBadge}
                            <span class="mobile-card-strategy">${t.strategy || 'No Strategy'}</span>
                        </div>
                        <div class="mobile-card-chips-row">
                            <span class="mobile-card-chip">${dateFormattedShort}</span>
                            ${capitalChip}
                            ${leverageChip}
                            ${ratingChip}
                        </div>
                        ${t.notes ? `
                        <div class="mobile-card-notes-preview">
                            ${t.notes}
                        </div>
                        ` : ''}
                        <div class="mobile-card-footer" onclick="event.stopPropagation()">
                            <button class="mobile-card-action-btn" onclick="app.openTradeDetails('${t.id}')">
                                <span class="material-symbols-outlined">visibility</span> View
                            </button>
                            <button class="mobile-card-action-btn" onclick="app.editTrade('${t.id}')">
                                <span class="material-symbols-outlined">edit</span> Edit
                            </button>
                        </div>
                    `;
                    mobileStack.appendChild(card);
                });
            }
        },

        getFilteredTrades: function() {
            let filtered = [...state.trades];

            // 1. Search Query (Symbol)
            if (state.filters.search) {
                const query = state.filters.search.toLowerCase().trim();
                filtered = filtered.filter(t => t.trade && t.trade.toLowerCase().includes(query));
            }

            // 2. Direction
            if (state.filters.direction !== "ALL") {
                filtered = filtered.filter(t => t.direction === state.filters.direction);
            }

            // 3. Strategy
            if (state.filters.strategy !== "ALL") {
                filtered = filtered.filter(t => t.strategy === state.filters.strategy);
            }

            // 4. Setup Rating
            if (state.filters.rating !== "ALL") {
                filtered = filtered.filter(t => t.rating === state.filters.rating);
            }

            // 5. Outcome (Win / Loss)
            if (state.filters.outcome !== "ALL") {
                if (state.filters.outcome === "WIN") {
                    filtered = filtered.filter(t => parseFloat(t.pl || 0) > 0);
                } else if (state.filters.outcome === "LOSS") {
                    filtered = filtered.filter(t => parseFloat(t.pl || 0) < 0);
                }
            }

            // 6. Date Range
            if (state.filters.dateStart) {
                filtered = filtered.filter(t => t.date >= state.filters.dateStart);
            }
            if (state.filters.dateEnd) {
                filtered = filtered.filter(t => t.date <= state.filters.dateEnd);
            }

            // Apply Sorting
            const col = state.sort.column;
            const dir = state.sort.direction;
            
            filtered.sort((a, b) => {
                let aVal = a[col];
                let bVal = b[col];

                // Check numbers
                if (col === 'pl' || col === 'roe' || col === 'capital' || col === 'leverage') {
                    aVal = parseFloat(aVal || 0);
                    bVal = parseFloat(bVal || 0);
                }

                // Check dates
                if (col === 'date') {
                    aVal = new Date(aVal || 0);
                    bVal = new Date(bVal || 0);
                }

                if (aVal < bVal) return dir === 'asc' ? -1 : 1;
                if (aVal > bVal) return dir === 'asc' ? 1 : -1;
                return 0;
            });

            return filtered;
        },

        triggerFilters: function() {
            state.filters.search = document.getElementById('filter-search').value;
            state.filters.direction = document.getElementById('filter-direction').value;
            state.filters.strategy = document.getElementById('filter-strategy').value;
            state.filters.rating = document.getElementById('filter-rating').value;
            state.filters.outcome = document.getElementById('filter-outcome').value;
            state.filters.dateStart = document.getElementById('filter-date-start').value;
            state.filters.dateEnd = document.getElementById('filter-date-end').value;

            this.renderJournalTable();
            this.renderJournalMobileCards();
            this.updateActiveFilterIndicators();
            this.updateEmptyStates();
        },

        clearFilters: function() {
            document.getElementById('filter-search').value = "";
            document.getElementById('filter-direction').value = "ALL";
            document.getElementById('filter-strategy').value = "ALL";
            document.getElementById('filter-rating').value = "ALL";
            document.getElementById('filter-outcome').value = "ALL";
            document.getElementById('filter-date-start').value = "";
            document.getElementById('filter-date-end').value = "";

            this.triggerFilters();
        },

        removeFilterChip: function(filterKey) {
            if (filterKey === 'search') {
                document.getElementById('filter-search').value = "";
            } else if (filterKey === 'direction') {
                document.getElementById('filter-direction').value = "ALL";
            } else if (filterKey === 'strategy') {
                document.getElementById('filter-strategy').value = "ALL";
            } else if (filterKey === 'rating') {
                document.getElementById('filter-rating').value = "ALL";
            } else if (filterKey === 'outcome') {
                document.getElementById('filter-outcome').value = "ALL";
            } else if (filterKey === 'dateStart') {
                document.getElementById('filter-date-start').value = "";
            } else if (filterKey === 'dateEnd') {
                document.getElementById('filter-date-end').value = "";
            }
            this.triggerFilters();
        },

        updateActiveFilterIndicators: function() {
            const container = document.getElementById('active-filters-chips-container');
            const row = document.getElementById('active-filters-indicators');
            if (!container || !row) return;

            container.innerHTML = "";
            let activeCount = 0;

            const addChip = (key, label, value) => {
                activeCount++;
                const chip = document.createElement('div');
                chip.className = 'filter-chip';
                chip.innerHTML = `
                    <span>${label}: ${value}</span>
                    <button onclick="app.removeFilterChip('${key}')">
                        <span class="material-symbols-outlined" style="font-size:12px;">close</span>
                    </button>
                `;
                container.appendChild(chip);
            };

            if (state.filters.search) addChip('search', 'Query', state.filters.search);
            if (state.filters.direction !== 'ALL') addChip('direction', 'Dir', state.filters.direction);
            if (state.filters.strategy !== 'ALL') addChip('strategy', 'Strat', state.filters.strategy);
            if (state.filters.rating !== 'ALL') addChip('rating', 'Rating', state.filters.rating);
            if (state.filters.outcome !== 'ALL') addChip('outcome', 'Outcome', state.filters.outcome);
            if (state.filters.dateStart) addChip('dateStart', 'From', state.filters.dateStart);
            if (state.filters.dateEnd) addChip('dateEnd', 'To', state.filters.dateEnd);

            if (activeCount > 0) {
                row.classList.remove('hidden');
            } else {
                row.classList.add('hidden');
            }
        },

        renderFiltersDropdowns: function() {
            // Populate strategies
            const selectStrat = document.getElementById('filter-strategy');
            if (selectStrat) {
                // Extract unique strategies from trades
                const strats = new Set();
                state.trades.forEach(t => {
                    if (t.strategy) strats.add(t.strategy.trim());
                });

                const currentSelected = selectStrat.value;
                selectStrat.innerHTML = `<option value="ALL">All Strategies</option>`;
                strats.forEach(s => {
                    const opt = document.createElement('option');
                    opt.value = s;
                    opt.textContent = s;
                    selectStrat.appendChild(opt);
                });

                // Restore selection if exists
                if (strats.has(currentSelected)) {
                    selectStrat.value = currentSelected;
                }
            }

            // Populate ratings dynamically
            const selectRating = document.getElementById('filter-rating');
            if (selectRating) {
                const currentSelected = selectRating.value;
                selectRating.innerHTML = `<option value="ALL">All Ratings</option>`;
                
                const ratings = state.setupRatings || [];
                ratings.forEach(r => {
                    const opt = document.createElement('option');
                    opt.value = r;
                    opt.textContent = r;
                    selectRating.appendChild(opt);
                });

                // Restore selection if exists
                if (ratings.includes(currentSelected)) {
                    selectRating.value = currentSelected;
                } else {
                    selectRating.value = "ALL";
                }
            }
        },

        updateEmptyStates: function() {
            const emptyState = document.getElementById('journal-empty-state');
            const filtered = this.getFilteredTrades();
            
            if (emptyState) {
                if (filtered.length === 0) {
                    emptyState.classList.remove('hidden');
                } else {
                    emptyState.classList.add('hidden');
                }
            }
        },

        // --- Desktop Journal Table Renderer ---
        renderJournalTable: function() {
            const headerRow = document.getElementById('journal-table-header');
            const tableBody = document.getElementById('journal-table-body');
            if (!headerRow || !tableBody) return;

            // 1. Render Headers
            headerRow.innerHTML = "";
            const visibleCols = state.columns.filter(c => c.visible !== false);

            visibleCols.forEach(col => {
                const th = document.createElement('th');
                th.className = "sortable-header";
                th.style.position = "relative";
                
                // Keep tracks of column width if configured in state (simulated or explicit)
                if (col.width) {
                    th.style.width = col.width;
                }

                let sortIcon = "";
                if (state.sort.column === col.id) {
                    sortIcon = state.sort.direction === 'asc' ? 
                        `<span class="material-symbols-outlined sort-indicator">arrow_upward</span>` : 
                        `<span class="material-symbols-outlined sort-indicator">arrow_downward</span>`;
                }

                th.innerHTML = `
                    <span onclick="app.sortBy('${col.id}')">${col.label}${sortIcon}</span>
                    <div class="resize-handle" data-col-id="${col.id}"></div>
                `;
                headerRow.appendChild(th);
            });

            // Actions header
            const actionTh = document.createElement('th');
            actionTh.style.textAlign = "right";
            actionTh.style.width = "80px";
            headerRow.appendChild(actionTh);

            // 2. Render Rows
            tableBody.innerHTML = "";
            const filtered = this.getFilteredTrades();

            const viewAllBtn = document.getElementById('btn-view-all-trades');
            if (viewAllBtn) {
                viewAllBtn.classList.add('hidden');
            }

            if (filtered.length === 0) {
                return; // Empty state handles display
            }

            filtered.forEach(t => {
                const tr = document.createElement('tr');
                tr.setAttribute('data-trade-id', t.id);
                tr.style.cursor = 'pointer';
                tr.addEventListener('click', (e) => {
                    if (e.target.closest('button') || e.target.closest('.trade-actions') || e.target.classList.contains('resize-handle')) {
                        return;
                    }
                    app.openTradeDetails(t.id);
                });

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
                        <button class="btn-icon delete" onclick="app.deleteTrade('${t.id}')" title="Delete Record">
                            <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                        </button>
                    </div>
                `;
                tr.appendChild(actionTd);
                tableBody.appendChild(tr);
            });
        },

        sortBy: function(colId) {
            if (state.sort.column === colId) {
                state.sort.direction = state.sort.direction === 'asc' ? 'desc' : 'asc';
            } else {
                state.sort.column = colId;
                state.sort.direction = 'desc'; // Default to newest/highest
            }
            this.renderJournalTable();
        },

        // Resizable column implementation
        initTableResizer: function() {
            let startX, startWidth, activeTh;

            const onMouseMove = (e) => {
                if (!activeTh) return;
                const offset = e.clientX - startX;
                const newWidth = Math.max(50, startWidth + offset);
                activeTh.style.width = `${newWidth}px`;
                activeTh.style.minWidth = `${newWidth}px`;
                
                // Store in state columns configuration
                const colId = activeTh.querySelector('.resize-handle').getAttribute('data-col-id');
                const col = state.columns.find(c => c.id === colId);
                if (col) {
                    col.width = `${newWidth}px`;
                }
            };

            const onMouseUp = () => {
                if (activeTh) {
                    activeTh.querySelector('.resize-handle').classList.remove('resize-active');
                    this.saveState();
                }
                activeTh = null;
                window.removeEventListener('mousemove', onMouseMove);
                window.removeEventListener('mouseup', onMouseUp);
            };

            document.addEventListener('mousedown', (e) => {
                if (e.target.classList.contains('resize-handle')) {
                    e.preventDefault();
                    const handle = e.target;
                    activeTh = handle.parentElement;
                    startX = e.clientX;
                    startWidth = activeTh.offsetWidth;
                    handle.classList.add('resize-active');

                    window.addEventListener('mousemove', onMouseMove);
                    window.addEventListener('mouseup', onMouseUp);
                }
            });
        },

        // --- Mobile Expandable Cards Renderer ---
        renderJournalMobileCards: function() {
            const container = document.getElementById('journal-mobile-stack');
            if (!container) return;

            container.innerHTML = "";
            const filtered = this.getFilteredTrades();

            if (filtered.length === 0) return;

            filtered.forEach(t => {
                const card = document.createElement('div');
                card.className = "mobile-trade-card";
                card.id = `mobile-card-${t.id}`;
                card.setAttribute("onclick", `app.openTradeDetails('${t.id}')`);

                const pl = parseFloat(t.pl || 0);
                const plFormatted = this.formatCurrency(pl);
                const dateFormattedShort = t.date ? new Date(t.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No Date';

                const dirBadge = `<span class="mobile-card-dir-badge ${t.direction ? t.direction.toLowerCase() === 'long' ? 'long' : 'short' : ''}">${t.direction ? t.direction.toUpperCase() : 'LONG'}</span>`;
                const capitalChip = t.capital ? `<span class="mobile-card-chip">${this.formatCurrencyShort(t.capital)}</span>` : '';
                const leverageChip = t.leverage ? `<span class="mobile-card-chip">${t.leverage}x</span>` : '';
                const ratingChip = t.rating ? `<span class="mobile-card-chip rating-${t.rating.toLowerCase().replace('+', 'plus')}">${t.rating}</span>` : '';

                card.innerHTML = `
                    <div class="mobile-card-header-row">
                        <span class="mobile-card-symbol">${t.trade || 'UNTITLED'}</span>
                        <span class="mobile-card-pl-badge ${pl >= 0 ? 'pnl-win' : 'pnl-loss'}">${pl >= 0 ? '+' : ''}${plFormatted}</span>
                    </div>
                    <div class="mobile-card-subheader-row">
                        ${dirBadge}
                        <span class="mobile-card-strategy">${t.strategy || 'No Strategy'}</span>
                    </div>
                    <div class="mobile-card-chips-row">
                        <span class="mobile-card-chip">${dateFormattedShort}</span>
                        ${capitalChip}
                        ${leverageChip}
                        ${ratingChip}
                    </div>
                    ${t.notes ? `
                    <div class="mobile-card-notes-preview">
                        ${t.notes}
                    </div>
                    ` : ''}
                    <div class="mobile-card-footer" onclick="event.stopPropagation()">
                        <button class="mobile-card-action-btn" onclick="app.openTradeDetails('${t.id}')">
                            <span class="material-symbols-outlined">visibility</span> View
                        </button>
                        <button class="mobile-card-action-btn" onclick="app.editTrade('${t.id}')">
                            <span class="material-symbols-outlined">edit</span> Edit
                        </button>
                    </div>
                `;
                container.appendChild(card);
            });
        },

        toggleMobileCardExpansion: function(idOrTradeId) {
            let card = document.getElementById(idOrTradeId);
            if (!card) {
                card = document.getElementById(`mobile-card-${idOrTradeId}`);
            }
            if (!card) return;

            const expandedArea = card.querySelector('.mobile-trade-expanded');
            if (expandedArea) {
                expandedArea.classList.toggle('hidden');
                card.classList.toggle('expanded');
            }
        },

        // --- Fullscreen Trades Panel Module ---
        openTradesPanel: function() {
            const panel = document.getElementById('trades-fullscreen-panel');
            if (!panel) return;
            panel.classList.remove('hidden');
            state.panelPage = 1;
            
            // Populate filter selections in panel to match current state
            document.getElementById('panel-filter-search').value = state.filters.search;
            document.getElementById('panel-filter-direction').value = state.filters.direction;
            document.getElementById('panel-filter-strategy').value = state.filters.strategy;
            document.getElementById('panel-filter-rating').value = state.filters.rating;
            document.getElementById('panel-filter-outcome').value = state.filters.outcome;
            document.getElementById('panel-filter-date-start').value = state.filters.dateStart;
            document.getElementById('panel-filter-date-end').value = state.filters.dateEnd;

            this.renderPanelFiltersDropdowns();
            this.renderPanelAll();
            
            this.openOverlay('trades-fullscreen-panel', () => {
                const p = document.getElementById('trades-fullscreen-panel');
                if (p) p.classList.add('hidden');
            });
        },

        closeTradesPanel: function() {
            const panel = document.getElementById('trades-fullscreen-panel');
            if (panel) panel.classList.add('hidden');
            this.closeOverlay('trades-fullscreen-panel');
        },

        renderPanelAll: function() {
            this.renderPanelJournalTable();
            this.renderPanelJournalMobileCards();
            this.updatePanelEmptyStates();
        },

        triggerPanelFilters: function() {
            state.filters.search = document.getElementById('panel-filter-search').value;
            state.filters.direction = document.getElementById('panel-filter-direction').value;
            state.filters.strategy = document.getElementById('panel-filter-strategy').value;
            state.filters.rating = document.getElementById('panel-filter-rating').value;
            state.filters.outcome = document.getElementById('panel-filter-outcome').value;
            state.filters.dateStart = document.getElementById('panel-filter-date-start').value;
            state.filters.dateEnd = document.getElementById('panel-filter-date-end').value;

            // Sync homepage inputs
            const map = {
                'filter-search': state.filters.search,
                'filter-direction': state.filters.direction,
                'filter-strategy': state.filters.strategy,
                'filter-rating': state.filters.rating,
                'filter-outcome': state.filters.outcome,
                'filter-date-start': state.filters.dateStart,
                'filter-date-end': state.filters.dateEnd
            };
            for (const id in map) {
                const el = document.getElementById(id);
                if (el) el.value = map[id];
            }

            state.panelPage = 1;
            this.renderPanelAll();
            this.updateActiveFilterIndicators();
            this.updateEmptyStates();
            this.renderJournalTable(); // keep homepage table synced
            this.renderJournalMobileCards(); // keep homepage cards synced
        },

        renderPanelFiltersDropdowns: function() {
            const select = document.getElementById('panel-filter-strategy');
            if (!select) return;

            // Extract unique strategies from trades
            const strats = new Set();
            state.trades.forEach(t => {
                if (t.strategy) strats.add(t.strategy.trim());
            });

            const currentSelected = select.value;
            select.innerHTML = `<option value="ALL">All Strategies</option>`;
            strats.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s;
                opt.textContent = s;
                select.appendChild(opt);
            });

            if (strats.has(currentSelected)) {
                select.value = currentSelected;
            } else {
                select.value = state.filters.strategy;
            }
        },

        renderPanelJournalTable: function() {
            const headerRow = document.getElementById('panel-journal-table-header');
            const tableBody = document.getElementById('panel-journal-table-body');
            if (!headerRow || !tableBody) return;

            // Render Headers
            headerRow.innerHTML = "";
            const visibleCols = state.columns.filter(c => c.visible !== false);

            visibleCols.forEach(col => {
                const th = document.createElement('th');
                th.className = "sortable-header";
                th.style.position = "relative";
                
                if (col.width) {
                    th.style.width = col.width;
                }

                let sortIcon = "";
                if (state.sort.column === col.id) {
                    sortIcon = state.sort.direction === 'asc' ? 
                        `<span class="material-symbols-outlined sort-indicator">arrow_upward</span>` : 
                        `<span class="material-symbols-outlined sort-indicator">arrow_downward</span>`;
                }

                th.innerHTML = `
                    <span onclick="app.sortBy('${col.id}'); app.renderPanelAll();">${col.label}${sortIcon}</span>
                    <div class="resize-handle" data-col-id="${col.id}"></div>
                `;
                headerRow.appendChild(th);
            });

            // Actions header
            const actionTh = document.createElement('th');
            actionTh.style.textAlign = "right";
            actionTh.style.width = "80px";
            headerRow.appendChild(actionTh);

            // Render Paginated Rows
            tableBody.innerHTML = "";
            const filtered = this.getFilteredTrades();
            
            const totalPages = Math.ceil(filtered.length / state.panelPageSize) || 1;
            if (state.panelPage > totalPages) state.panelPage = totalPages;

            const start = (state.panelPage - 1) * state.panelPageSize;
            const end = start + state.panelPageSize;
            const paginated = filtered.slice(start, end);

            this.updatePanelPaginationControls(filtered.length, start, end, totalPages);

            if (paginated.length === 0) return;

            paginated.forEach(t => {
                const tr = document.createElement('tr');
                tr.setAttribute('data-trade-id', t.id);
                tr.style.cursor = 'pointer';
                tr.addEventListener('click', (e) => {
                    if (e.target.closest('button') || e.target.closest('.trade-actions')) {
                        return;
                    }
                    app.openTradeDetails(t.id);
                });

                visibleCols.forEach(col => {
                    const td = document.createElement('td');
                    td.innerHTML = this.formatColumnValue(t, col);
                    tr.appendChild(td);
                });

                const actionTd = document.createElement('td');
                actionTd.style.textAlign = "right";
                actionTd.innerHTML = `
                    <div class="trade-actions">
                        <button class="btn-icon" onclick="app.editTrade('${t.id}')" title="Edit Record">
                            <span class="material-symbols-outlined" style="font-size:16px;">edit</span>
                        </button>
                        <button class="btn-icon delete" onclick="app.deleteTrade('${t.id}')" title="Delete Record">
                            <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                        </button>
                    </div>
                `;
                tr.appendChild(actionTd);
                tableBody.appendChild(tr);
            });
        },

        renderPanelJournalMobileCards: function() {
            const container = document.getElementById('panel-journal-mobile-stack');
            if (!container) return;

            container.innerHTML = "";
            const filtered = this.getFilteredTrades();

            const start = (state.panelPage - 1) * state.panelPageSize;
            const end = start + state.panelPageSize;
            const paginated = filtered.slice(start, end);

            if (paginated.length === 0) return;

            paginated.forEach(t => {
                const card = document.createElement('div');
                card.className = "mobile-trade-card";
                card.id = `panel-mobile-card-${t.id}`;
                card.setAttribute("onclick", `app.openTradeDetails('${t.id}')`);

                const pl = parseFloat(t.pl || 0);
                const plFormatted = this.formatCurrency(pl);
                const dateFormattedShort = t.date ? new Date(t.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No Date';

                const dirBadge = `<span class="mobile-card-dir-badge ${t.direction ? t.direction.toLowerCase() === 'long' ? 'long' : 'short' : ''}">${t.direction ? t.direction.toUpperCase() : 'LONG'}</span>`;
                const capitalChip = t.capital ? `<span class="mobile-card-chip">${this.formatCurrencyShort(t.capital)}</span>` : '';
                const leverageChip = t.leverage ? `<span class="mobile-card-chip">${t.leverage}x</span>` : '';
                const ratingChip = t.rating ? `<span class="mobile-card-chip rating-${t.rating.toLowerCase().replace('+', 'plus')}">${t.rating}</span>` : '';

                card.innerHTML = `
                    <div class="mobile-card-header-row">
                        <span class="mobile-card-symbol">${t.trade || 'UNTITLED'}</span>
                        <span class="mobile-card-pl-badge ${pl >= 0 ? 'pnl-win' : 'pnl-loss'}">${pl >= 0 ? '+' : ''}${plFormatted}</span>
                    </div>
                    <div class="mobile-card-subheader-row">
                        ${dirBadge}
                        <span class="mobile-card-strategy">${t.strategy || 'No Strategy'}</span>
                    </div>
                    <div class="mobile-card-chips-row">
                        <span class="mobile-card-chip">${dateFormattedShort}</span>
                        ${capitalChip}
                        ${leverageChip}
                        ${ratingChip}
                    </div>
                    ${t.notes ? `
                    <div class="mobile-card-notes-preview">
                        ${t.notes}
                    </div>
                    ` : ''}
                    <div class="mobile-card-footer" onclick="event.stopPropagation()">
                        <button class="mobile-card-action-btn" onclick="app.openTradeDetails('${t.id}')">
                            <span class="material-symbols-outlined">visibility</span> View
                        </button>
                        <button class="mobile-card-action-btn" onclick="app.editTrade('${t.id}')">
                            <span class="material-symbols-outlined">edit</span> Edit
                        </button>
                    </div>
                `;
                container.appendChild(card);
            });
        },

        toggleMobileCardExpansionPanel: function(tradeId) {
            const card = document.getElementById(`panel-mobile-card-${tradeId}`);
            if (!card) return;

            const expandedArea = card.querySelector('.mobile-trade-expanded');
            if (expandedArea) {
                expandedArea.classList.toggle('hidden');
                card.classList.toggle('expanded');
            }
        },

        updatePanelPaginationControls: function(totalCount, start, end, totalPages) {
            const info = document.getElementById('panel-pagination-info');
            const pageNum = document.getElementById('panel-page-number');
            const btnPrev = document.getElementById('btn-page-prev');
            const btnNext = document.getElementById('btn-page-next');

            if (info) {
                if (totalCount === 0) {
                    info.textContent = "Showing 0 of 0 trades";
                } else {
                    info.textContent = `Showing ${start + 1}-${Math.min(end, totalCount)} of ${totalCount} trades`;
                }
            }

            if (pageNum) {
                pageNum.textContent = `Page ${state.panelPage} of ${totalPages}`;
            }

            if (btnPrev) {
                btnPrev.disabled = state.panelPage <= 1;
            }

            if (btnNext) {
                btnNext.disabled = state.panelPage >= totalPages;
            }
        },

        panelPrevPage: function() {
            if (state.panelPage > 1) {
                state.panelPage--;
                this.renderPanelAll();
            }
        },

        panelNextPage: function() {
            const filtered = this.getFilteredTrades();
            const totalPages = Math.ceil(filtered.length / state.panelPageSize) || 1;
            if (state.panelPage < totalPages) {
                state.panelPage++;
                this.renderPanelAll();
            }
        },

        updatePanelEmptyStates: function() {
            const emptyState = document.getElementById('panel-journal-empty-state');
            const filtered = this.getFilteredTrades();
            
            if (emptyState) {
                if (filtered.length === 0) {
                    emptyState.classList.remove('hidden');
                } else {
                    emptyState.classList.add('hidden');
                }
            }
        },

        getCustomMobileFieldsHTML: function(trade) {
            const customCols = state.columns.filter(c => c.isCustom && c.visible);
            return customCols.map(col => {
                const val = trade[col.id];
                let valStr = "-";
                if (col.type === 'checkbox') {
                    valStr = val ? "Yes" : "No";
                } else if (col.type === 'taglist' || col.type === 'multiselect') {
                    const list = Array.isArray(val) ? val : (val ? [val] : []);
                    if (list.length > 0) {
                        valStr = list.map(m => `<span class="mistake-chip">${m}</span>`).join(' ');
                    }
                } else if (val !== undefined && val !== null && val !== "") {
                    valStr = col.type === 'number' ? parseFloat(val).toLocaleString() : val;
                }
                return `
                    <div class="expanded-detail-item">
                        <span class="lbl">${col.label}</span>
                        <span class="val">${valStr}</span>
                    </div>
                `;
            }).join('');
        },

        // --- Custom Column Engine Formats ---
        formatColumnValue: function(trade, col) {
            const val = trade[col.id];
            
            // Check for empty/falsy values
            const isEmpty = val === undefined || val === null || val === "" || 
                            (Array.isArray(val) && val.length === 0);
            
            if (isEmpty) {
                if (col.id === 'trade') {
                    return `<span class="font-semibold" style="letter-spacing:-0.01em">Untitled Trade</span>`;
                }
                if (col.id === 'date') {
                    return `<span class="font-mono opacity-40 italic">Invalid Date</span>`;
                }
                return `<span class="font-mono opacity-40">—</span>`;
            }

            if (col.id === 'date') {
                const d = new Date(val);
                if (isNaN(d.getTime())) {
                    return `<span class="font-mono opacity-40 italic">Invalid Date</span>`;
                }
                return `<span class="font-mono opacity-80">${d.toLocaleDateString()}</span>`;
            }
            if (col.id === 'trade') {
                return `<span class="font-semibold" style="letter-spacing:-0.01em">${val}</span>`;
            }
            if (col.id === 'direction') {
                return `<span class="tag-direction ${val.toLowerCase() === 'long' ? 'long' : 'short'}">${val}</span>`;
            }
            if (col.id === 'roe') {
                const num = parseFloat(val);
                if (isNaN(num)) return `<span class="font-mono opacity-40">—</span>`;
                return `<span class="font-mono ${num >= 0 ? 'text-profit' : 'text-loss'}">${num >= 0 ? '+' : ''}${num.toFixed(2)}%</span>`;
            }
            if (col.id === 'pl') {
                const num = parseFloat(val);
                if (isNaN(num)) return `<span class="font-mono opacity-40">—</span>`;
                return `<span class="font-mono font-semibold ${num >= 0 ? 'text-profit' : 'text-loss'}">${num >= 0 ? '+' : ''}${this.formatCurrency(num)}</span>`;
            }
            if (col.id === 'capital') {
                const num = parseFloat(val);
                if (isNaN(num)) return `<span class="font-mono opacity-40">—</span>`;
                return `<span class="font-mono opacity-80">${this.formatCurrency(num)}</span>`;
            }
            if (col.id === 'leverage') {
                const num = parseFloat(val);
                if (isNaN(num)) return `<span class="font-mono opacity-40">—</span>`;
                return `<span class="font-mono opacity-80">${num}x</span>`;
            }
            if (col.id === 'rating') {
                let stars = '';
                const max = 5;
                const starMap = { 'A+': 5, 'Good': 4, 'Average': 3, 'Bad': 2, 'FOMO': 1 };
                const ratingCount = starMap[val] || 0;
                
                for (let i = 0; i < max; i++) {
                    stars += `<span class="material-symbols-outlined" style="font-size:12px; font-fill: ${i < ratingCount ? 1 : 0}">${i < ratingCount ? 'star' : 'star'}</span>`;
                }
                return `<div class="rating-stars" title="${val}">${stars}</div>`;
            }
            if (col.id === 'mistakes') {
                const mList = Array.isArray(val) ? val : [val];
                return mList.map(m => `<span class="mistake-chip">${m}</span>`).join('');
            }
            if (col.id === 'notes') {
                const clean = val.replace(/"/g, '&quot;');
                return `<span class="opacity-80" style="max-width:220px; display:inline-block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${clean}">${val}</span>`;
            }

            // Custom Column Formatting
            if (col.isCustom) {
                if (col.type === 'checkbox') {
                    return val ? 
                        `<span class="material-symbols-outlined text-teal" style="font-size: 18px;">check_circle</span>` : 
                        `<span class="material-symbols-outlined opacity-30" style="font-size: 18px;">cancel</span>`;
                }
                if (col.type === 'number') {
                    const num = parseFloat(val);
                    if (isNaN(num)) return `<span class="font-mono opacity-40">—</span>`;
                    return `<span class="font-mono">${num.toLocaleString()}</span>`;
                }
                if (col.type === 'taglist' || col.type === 'multiselect') {
                    const mList = Array.isArray(val) ? val : [val];
                    return mList.map(m => `<span class="mistake-chip">${m}</span>`).join(' ');
                }
                return `<span class="opacity-80">${val}</span>`;
            }

            return val;
        },

        // --- Custom Column Engine Logic ---
        renderColumnConfigList: function() {
            const container = document.getElementById('settings-columns-config-list');
            if (!container) return;

            container.innerHTML = "";
            state.columns.forEach((col, idx) => {
                const item = document.createElement('div');
                item.className = "column-config-item";
                
                let reorderButtons = `
                    <button class="column-btn" onclick="app.moveColumn(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="Move Up">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_up</span>
                    </button>
                    <button class="column-btn" onclick="app.moveColumn(${idx}, 1)" ${idx === state.columns.length - 1 ? 'disabled' : ''} title="Move Down">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_down</span>
                    </button>
                `;

                let typeBadge = col.isCustom ? `<span class="column-type-badge">${col.type}</span>` : "";

                let deleteButton = col.isCustom ? `
                    <button class="column-btn delete-col" onclick="app.deleteColumn('${col.id}')" title="Delete Column">
                        <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                    </button>
                ` : "";

                item.innerHTML = `
                    <div class="column-config-actions">${reorderButtons}</div>
                    <span class="column-label">${col.label} ${typeBadge}</span>
                    <div class="column-config-actions">
                        <button class="column-btn ${col.visible ? 'active' : ''}" onclick="app.toggleColumnVisibility('${col.id}')" title="${col.visible ? 'Hide Column' : 'Show Column'}">
                            <span class="material-symbols-outlined" style="font-size:16px;">${col.visible ? 'visibility' : 'visibility_off'}</span>
                        </button>
                        ${deleteButton}
                    </div>
                `;
                container.appendChild(item);
            });
        },

        moveColumn: function(idx, offset) {
            const targetIdx = idx + offset;
            if (targetIdx < 0 || targetIdx >= state.columns.length) return;

            // Swap positions
            const temp = state.columns[idx];
            state.columns[idx] = state.columns[targetIdx];
            state.columns[targetIdx] = temp;

            this.saveState();
            this.renderColumnConfigList();
            this.renderJournalTable();
            this.renderJournalMobileCards();
        },

        toggleColumnVisibility: function(colId) {
            // Cannot hide primary columns to avoid breaking layout minimums
            if (colId === 'date' || colId === 'trade' || colId === 'pl') {
                this.openAlertModal("Visibility Restricted", "Primary columns (Date, Trade, P&L) cannot be hidden.", true);
                return;
            }

            const col = state.columns.find(c => c.id === colId);
            if (col) {
                col.visible = !col.visible;
                this.saveState();
                this.renderColumnConfigList();
                this.renderJournalTable();
                this.renderJournalMobileCards();
            }
        },

        deleteColumn: function(colId) {
            const col = state.columns.find(c => c.id === colId);
            if (!col || !col.isCustom) return;

            this.openConfirmModal(
                "Delete Custom Column",
                `Are you sure you want to delete the custom column "${col.label}"? All values for this column in existing trades will be deleted permanently.`,
                () => {
                    state.columns = state.columns.filter(c => c.id !== colId);
                    
                    // Clean data in trades permanently
                    state.trades.forEach(t => {
                        delete t[colId];
                    });

                    this.saveState();
                    this.renderColumnConfigList();
                    this.renderSettingsCustomFieldsList();
                    this.renderJournalTable();
                    this.renderJournalMobileCards();
                    this.renderAll();
                }
            );
        },

        // --- Custom Fields Inputs injector ---
        renderCustomFieldsInModal: function(trade = null) {
            const grid = document.getElementById('custom-fields-grid');
            const container = document.getElementById('custom-fields-container');
            if (!grid || !container) return;

            grid.innerHTML = "";
            const customCols = state.columns.filter(c => c.isCustom);

            if (customCols.length === 0) {
                container.classList.add('hidden');
                return;
            }

            container.classList.remove('hidden');
            customCols.forEach(col => {
                const group = document.createElement('div');
                group.className = "form-group span-6";

                let val = trade ? trade[col.id] : undefined;
                if (val === undefined && !trade && col.defaultValue !== undefined) {
                    val = col.defaultValue;
                }
                if (val === undefined) val = "";

                let inputHTML = "";
                if (col.type === 'checkbox') {
                    const checked = val === true ? "checked" : "";
                    inputHTML = `
                        <div style="margin-top: 10px;">
                            <label class="checkbox-tag-label">
                                <input type="checkbox" id="custom-field-${col.id}" name="custom_${col.id}" ${checked}>
                                <span>Active (Yes)</span>
                            </label>
                        </div>
                    `;
                } else if (col.type === 'dropdown') {
                    const opts = col.options || [];
                    inputHTML = `
                        <select id="custom-field-${col.id}" name="custom_${col.id}">
                            <option value="">- Select -</option>
                            ${opts.map(o => `<option value="${o}" ${val === o ? 'selected' : ''}>${o}</option>`).join('')}
                        </select>
                    `;
                } else if (col.type === 'number') {
                    inputHTML = `
                        <input type="number" step="any" id="custom-field-${col.id}" name="custom_${col.id}" value="${val}" placeholder="0.00">
                    `;
                } else if (col.type === 'date') {
                    inputHTML = `
                        <input type="date" id="custom-field-${col.id}" name="custom_${col.id}" value="${val}">
                    `;
                } else if (col.type === 'taglist') {
                    const tagsStr = Array.isArray(val) ? val.join(', ') : (val || "");
                    inputHTML = `
                        <input type="text" id="custom-field-${col.id}" name="custom_${col.id}" value="${tagsStr}" placeholder="e.g. Breakout, HighVolume">
                    `;
                } else if (col.type === 'multiselect') {
                    const opts = col.options || [];
                    const activeVals = Array.isArray(val) ? val : (val ? [val] : []);
                    inputHTML = `
                        <div class="checkbox-tags-group">
                            ${opts.map(opt => {
                                const checked = activeVals.includes(opt) ? "checked" : "";
                                return `
                                    <label class="checkbox-tag-label">
                                        <input type="checkbox" name="custom_${col.id}" value="${opt}" ${checked}>
                                        <span>${opt}</span>
                                    </label>
                                `;
                            }).join('')}
                        </div>
                    `;
                } else {
                    // text
                    inputHTML = `
                        <input type="text" id="custom-field-${col.id}" name="custom_${col.id}" value="${val}" placeholder="Enter text...">
                    `;
                }

                group.innerHTML = `
                    <label for="custom-field-${col.id}">${col.label}</label>
                    ${inputHTML}
                `;
                grid.appendChild(group);
            });
        },

        // --- Column Form handlers ---
        openAddColumnModal: function() {
            this.isActiveModalDirty = false;
            const modal = document.getElementById('add-column-modal');
            if (modal) {
                document.getElementById('add-column-modal-title').textContent = "Create Custom Column";
                document.getElementById('col-submit-btn').textContent = "Create Column";
                document.getElementById('col-id-field').value = "";
                document.getElementById('col-visibility').checked = true;
                modal.classList.remove('hidden');
                this.openOverlay('add-column-modal', () => this.closeAddColumnModal());
            }
        },

        openEditColumnModal: function(colId) {
            this.isActiveModalDirty = false;
            const col = state.columns.find(c => c.id === colId);
            if (!col || !col.isCustom) return;

            const modal = document.getElementById('add-column-modal');
            if (!modal) return;

            document.getElementById('add-column-modal-title').textContent = "Edit Custom Column";
            document.getElementById('col-submit-btn').textContent = "Save Changes";
            document.getElementById('col-id-field').value = colId;
            document.getElementById('col-label').value = col.label;
            document.getElementById('col-type').value = col.type;
            
            // Trigger type change to show options if dropdown/multiselect
            const optGroup = document.getElementById('col-options-group');
            if (col.type === 'dropdown' || col.type === 'multiselect') {
                optGroup.classList.remove('hidden');
                document.getElementById('col-options').value = (col.options || []).join(', ');
                document.getElementById('col-options').setAttribute('required', 'required');
            } else {
                optGroup.classList.add('hidden');
                document.getElementById('col-options').value = "";
                document.getElementById('col-options').removeAttribute('required');
            }

            // Default value formatting
            let defVal = col.defaultValue;
            if (Array.isArray(defVal)) {
                defVal = defVal.join(', ');
            } else if (defVal === undefined || defVal === null) {
                defVal = "";
            }
            document.getElementById('col-default').value = defVal;
            document.getElementById('col-visibility').checked = col.visible !== false;

            modal.classList.remove('hidden');
            this.openOverlay('add-column-modal', () => this.closeAddColumnModal());
        },

        reallyCloseAddColumnModal: function() {
            const modal = document.getElementById('add-column-modal');
            if (modal) {
                modal.classList.add('hidden');
                document.getElementById('add-column-form').reset();
                document.getElementById('col-options-group').classList.add('hidden');
                document.getElementById('col-id-field').value = "";
                document.getElementById('add-column-modal-title').textContent = "Create Custom Column";
                document.getElementById('col-submit-btn').textContent = "Create Column";
            }
            this.closeOverlay('add-column-modal');
        },

        closeAddColumnModal: function() {
            if (this.isActiveModalDirty) {
                this.showUnsavedChangesPrompt(
                    () => {
                        const form = document.getElementById('add-column-form');
                        if (form.reportValidity()) {
                            form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
                        }
                    },
                    () => {
                        this.isActiveModalDirty = false;
                        this.reallyCloseAddColumnModal();
                    }
                );
                return;
            }
            this.reallyCloseAddColumnModal();
        },

        closeAddColumnModalOnOverlay: function(e) {
            // DO NOTHING
        },

        handleColumnTypeChange: function(e) {
            const optGroup = document.getElementById('col-options-group');
            const val = e.target.value;
            if (val === 'dropdown' || val === 'multiselect') {
                optGroup.classList.remove('hidden');
                document.getElementById('col-options').setAttribute('required', 'required');
            } else {
                optGroup.classList.add('hidden');
                document.getElementById('col-options').removeAttribute('required');
            }
        },

        handleAddColumnFormSubmit: function(e) {
            e.preventDefault();
            const colId = document.getElementById('col-id-field').value;
            const isEdit = colId !== "";

            const labelInput = document.getElementById('col-label');
            const typeSelect = document.getElementById('col-type');
            
            const label = labelInput.value.trim();
            const type = typeSelect.value;
            
            if (!label) return;

            // Generate clean unique key if not editing
            const id = isEdit ? colId : generateUUID();

            // Check duplicate if not editing
            if (!isEdit && state.columns.some(c => c.id === id)) {
                this.openAlertModal("Duplicate Name", "A column with a similar name already exists.", true);
                return;
            }

            let options = [];
            if (type === 'dropdown' || type === 'multiselect') {
                const rawOptions = document.getElementById('col-options').value;
                options = rawOptions.split(',')
                    .map(o => o.trim())
                    .filter(o => o.length > 0);
                
                if (options.length === 0) {
                    this.openAlertModal("Missing Fields", "Please specify options for dropdown/multiselect.", true);
                    return;
                }
            }

            const defaultValRaw = document.getElementById('col-default').value;
            let defaultValue = defaultValRaw.trim();
            if (type === 'checkbox') {
                defaultValue = defaultValue.toLowerCase() === 'true' || defaultValue === '1' || defaultValue.toLowerCase() === 'yes';
            } else if (type === 'number') {
                defaultValue = defaultValue !== "" ? parseFloat(defaultValue) : "";
            } else if (type === 'taglist' || type === 'multiselect') {
                defaultValue = defaultValue !== "" ? defaultValue.split(',').map(x => x.trim()).filter(x => x.length > 0) : [];
            }

            const visible = document.getElementById('col-visibility').checked;

            if (isEdit) {
                const col = state.columns.find(c => c.id === id);
                if (col) {
                    col.label = label;
                    col.type = type;
                    col.options = options;
                    col.defaultValue = defaultValue;
                    col.visible = visible;
                }
            } else {
                state.columns.push({
                    id,
                    label,
                    type,
                    visible,
                    isCustom: true,
                    options,
                    defaultValue
                });
            }

            this.isActiveModalDirty = false;
            this.saveState();
            this.closeAddColumnModal();
            this.renderColumnConfigList();
            this.renderJournalTable();
            this.renderJournalMobileCards();
            this.renderSettingsCustomFieldsList();
            this.renderAll();
        },

        resetDefaultColumns: function() {
            this.openConfirmModal(
                "Reset Layout Columns",
                "Reset layout to default columns? All custom column definitions will be removed.",
                () => {
                    state.columns = JSON.parse(JSON.stringify(DEFAULT_COLUMNS));
                    this.saveState();
                    this.renderColumnConfigList();
                    this.renderJournalTable();
                    this.renderJournalMobileCards();
                }
            );
        },

        toggleAdvancedFields: function() {
            const advContainer = document.getElementById('modal-advanced-fields');
            const toggleText = document.getElementById('advanced-toggle-text');
            const toggleIcon = document.getElementById('advanced-toggle-icon');
            if (!advContainer) return;

            const isExpanded = advContainer.classList.toggle('expanded');
            if (toggleText) toggleText.textContent = isExpanded ? "Show Less Details" : "Add More Details";
            if (toggleIcon) toggleIcon.textContent = isExpanded ? "expand_less" : "expand_more";
        },

        renderDynamicOptionsInModal: function(trade = null) {
            // Populate Setup Ratings select options
            const ratingSelect = document.getElementById('field-rating');
            if (ratingSelect) {
                const currentVal = trade ? trade.rating : "";
                ratingSelect.innerHTML = `<option value="">- Select Rating -</option>`;
                state.setupRatings.forEach(r => {
                    const opt = document.createElement('option');
                    opt.value = r;
                    opt.textContent = r;
                    if (r === currentVal) opt.selected = true;
                    ratingSelect.appendChild(opt);
                });
            }

            // Populate Mistakes checkboxes
            const mistakesContainer = document.getElementById('modal-mistakes-container');
            if (mistakesContainer) {
                mistakesContainer.innerHTML = "";
                const activeMistakes = trade ? (Array.isArray(trade.mistakes) ? trade.mistakes : [trade.mistakes].filter(Boolean)) : [];
                state.mistakes.forEach(m => {
                    const label = document.createElement('label');
                    label.className = "checkbox-tag-label";
                    
                    const checked = activeMistakes.includes(m) ? "checked" : "";
                    label.innerHTML = `
                        <input type="checkbox" name="mistakes" value="${m}" ${checked}>
                        <span>${m}</span>
                    `;
                    mistakesContainer.appendChild(label);
                });
            }
        },

        // --- Trade Modal Actions ---
        openTradeModal: function(tradeId = null) {
            this.isActiveModalDirty = false;
            const modal = document.getElementById('trade-modal');
            const form = document.getElementById('trade-form');
            const title = document.getElementById('trade-modal-title');
            
            if (!modal || !form) return;

            form.reset();

            // Set default date
            const today = new Date().toISOString().split('T')[0];
            document.getElementById('field-date').value = today;

            let trade = null;
            if (tradeId) {
                trade = state.trades.find(t => t.id === tradeId);
            }

            // Populate Mistakes and Ratings first
            this.renderDynamicOptionsInModal(trade);

            if (trade) {
                // Edit mode
                title.textContent = "Edit Trade Record";
                document.getElementById('trade-id-field').value = trade.id;
                document.getElementById('field-date').value = trade.date;
                document.getElementById('field-trade').value = trade.trade || "";
                document.getElementById('field-direction').value = trade.direction || "";
                document.getElementById('field-strategy').value = trade.strategy || "";
                document.getElementById('field-source').value = trade.source || "";
                document.getElementById('field-capital').value = (trade.capital !== undefined && trade.capital !== null) ? trade.capital : "";
                document.getElementById('field-leverage').value = (trade.leverage !== undefined && trade.leverage !== null) ? trade.leverage : "";
                if (window.innerWidth <= 768) {
                    const roeVal = trade.roe !== undefined && trade.roe !== null ? parseFloat(trade.roe) : null;
                    const plVal = trade.pl !== undefined && trade.pl !== null ? parseFloat(trade.pl) : null;
                    
                    document.getElementById('field-roe').value = roeVal !== null ? Math.abs(roeVal) : "";
                    document.getElementById('field-pl').value = plVal !== null ? Math.abs(plVal) : "";
                    
                    let resultType = 'profit';
                    if ((roeVal !== null && roeVal < 0) || (plVal !== null && plVal < 0)) {
                        resultType = 'loss';
                    } else if (roeVal === 0 && plVal === 0) {
                        resultType = 'neutral';
                    }
                    const radio = document.querySelector(`input[name="mobile-trade-result"][value="${resultType}"]`);
                    if (radio) radio.checked = true;
                } else {
                    document.getElementById('field-roe').value = (trade.roe !== undefined && trade.roe !== null) ? trade.roe : "";
                    document.getElementById('field-pl').value = (trade.pl !== undefined && trade.pl !== null) ? trade.pl : "";
                }
                document.getElementById('field-notes').value = trade.notes || "";

                // Custom fields
                this.renderCustomFieldsInModal(trade);
            } else {
                // New mode
                title.textContent = "Record Trade";
                document.getElementById('trade-id-field').value = "";
                this.renderCustomFieldsInModal(null);
                if (window.innerWidth <= 768) {
                    const profitRadio = document.querySelector('input[name="mobile-trade-result"][value="profit"]');
                    if (profitRadio) profitRadio.checked = true;
                }
            }

            // Set up mobile-only delete button in modal footer
            const deleteBtn = document.getElementById('modal-delete-trade-btn');
            if (deleteBtn) {
                if (trade) {
                    deleteBtn.classList.remove('hidden');
                    deleteBtn.onclick = () => {
                        this.deleteTrade(trade.id);
                    };
                } else {
                    deleteBtn.classList.add('hidden');
                }
            }

            // Check if editing a trade that has advanced data filled, and auto-expand if true
            let hasAdvancedData = false;
            if (trade) {
                if (trade.strategy || trade.source || (trade.capital !== undefined && trade.capital !== null && trade.capital !== "") || trade.rating || (trade.mistakes && trade.mistakes.length > 0)) {
                    hasAdvancedData = true;
                } else {
                    const customCols = state.columns.filter(c => c.isCustom);
                    if (customCols.some(col => trade[col.id] !== undefined && trade[col.id] !== null && trade[col.id] !== "")) {
                        hasAdvancedData = true;
                    }
                }
            }

            const advContainer = document.getElementById('modal-advanced-fields');
            const toggleText = document.getElementById('advanced-toggle-text');
            const toggleIcon = document.getElementById('advanced-toggle-icon');
            if (advContainer) {
                if (hasAdvancedData) {
                    advContainer.classList.add('expanded');
                    if (toggleText) toggleText.textContent = "Show Less Details";
                    if (toggleIcon) toggleIcon.textContent = "expand_less";
                } else {
                    advContainer.classList.remove('expanded');
                    if (toggleText) toggleText.textContent = "Add More Details";
                    if (toggleIcon) toggleIcon.textContent = "expand_more";
                }
            }

            // Sync visible fields before showing
            this.syncFormFieldsVisibility();

            modal.classList.remove('hidden');
            this.openOverlay('trade-modal', () => this.closeTradeModal());
        },

        showUnsavedChangesPrompt: function(onSave, onDiscard) {
            const modal = document.getElementById('unsaved-changes-modal');
            if (!modal) return;

            const saveBtn = document.getElementById('unsaved-save-btn');
            const discardBtn = document.getElementById('unsaved-discard-btn');
            const continueBtn = document.getElementById('unsaved-continue-btn');

            saveBtn.onclick = () => {
                modal.classList.add('hidden');
                onSave();
            };

            discardBtn.onclick = () => {
                modal.classList.add('hidden');
                onDiscard();
            };

            continueBtn.onclick = () => {
                modal.classList.add('hidden');
            };

            modal.classList.remove('hidden');
        },

        reallyCloseTradeModal: function() {
            const modal = document.getElementById('trade-modal');
            if (modal) modal.classList.add('hidden');
            this.closeOverlay('trade-modal');
        },

        closeTradeModal: function() {
            if (this.isActiveModalDirty) {
                this.showUnsavedChangesPrompt(
                    () => {
                        const form = document.getElementById('trade-form');
                        if (form.reportValidity()) {
                            // Trigger form submit
                            form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
                        }
                    },
                    () => {
                        this.isActiveModalDirty = false;
                        this.reallyCloseTradeModal();
                    }
                );
                return;
            }
            this.reallyCloseTradeModal();
        },

        closeTradeModalOnOverlay: function(e) {
            // DO NOTHING
        },

        handleTradeFormSubmit: function(e) {
            e.preventDefault();
            const form = e.target;
            const formData = new FormData(form);

            // Gather standard inputs (none are required)
            const id = formData.get('id') || generateUUID();
            const date = formData.get('date') || new Date().toISOString().split('T')[0];
            const rawTrade = formData.get('trade');
            const trade = (rawTrade && rawTrade.trim()) ? rawTrade.toUpperCase().trim() : "";
            const direction = formData.get('direction') || "";
            const strategy = (formData.get('strategy') || "").trim();
            const source = (formData.get('source') || "").trim();
            const capital = formData.get('capital') !== "" && formData.get('capital') !== null ? parseFloat(formData.get('capital')) : null;
            const leverage = formData.get('leverage') !== "" && formData.get('leverage') !== null ? parseFloat(formData.get('leverage')) : null;
            let roe = formData.get('roe') !== "" && formData.get('roe') !== null ? parseFloat(formData.get('roe')) : null;
            let pl = formData.get('pl') !== "" && formData.get('pl') !== null ? parseFloat(formData.get('pl')) : null;

            if (window.innerWidth <= 768) {
                const resultType = form.querySelector('input[name="mobile-trade-result"]:checked')?.value || 'profit';
                if (resultType === 'loss') {
                    if (roe !== null) roe = -Math.abs(roe);
                    if (pl !== null) pl = -Math.abs(pl);
                } else if (resultType === 'profit') {
                    if (roe !== null) roe = Math.abs(roe);
                    if (pl !== null) pl = Math.abs(pl);
                } else if (resultType === 'neutral') {
                    roe = 0;
                    pl = 0;
                }
            }

            const rating = formData.get('rating') || "";
            const notes = (formData.get('notes') || "").trim();

            // Mistakes checkboxes
            const mistakes = [];
            const checks = form.querySelectorAll('input[name="mistakes"]:checked');
            checks.forEach(c => mistakes.push(c.value));

            const tradeData = {
                id,
                date,
                trade,
                direction,
                strategy,
                capital,
                leverage,
                roe,
                pl,
                rating,
                mistakes,
                notes,
                source
            };

            // Save strategy & source suggestions if new
            if (strategy && !state.appSettings.savedStrategies.includes(strategy)) {
                state.appSettings.savedStrategies.push(strategy);
            }
            if (source && !state.appSettings.savedSources.includes(source)) {
                state.appSettings.savedSources.push(source);
            }

            // Gather custom fields
            const customCols = state.columns.filter(c => c.isCustom);
            customCols.forEach(col => {
                const formKey = `custom_${col.id}`;
                if (col.type === 'checkbox') {
                    tradeData[col.id] = form.querySelector(`#custom-field-${col.id}`)?.checked || false;
                } else if (col.type === 'number') {
                    const rawVal = formData.get(formKey);
                    tradeData[col.id] = rawVal !== "" ? parseFloat(rawVal) : null;
                } else if (col.type === 'taglist') {
                    const rawVal = formData.get(formKey) || "";
                    tradeData[col.id] = rawVal.split(',').map(x => x.trim()).filter(x => x.length > 0);
                } else if (col.type === 'multiselect') {
                    const selected = [];
                    form.querySelectorAll(`input[name="${formKey}"]:checked`).forEach(c => selected.push(c.value));
                    tradeData[col.id] = selected;
                } else {
                    // text, dropdown, date
                    tradeData[col.id] = formData.get(formKey) || "";
                }
            });

            // Save to State
            const existingIndex = state.trades.findIndex(t => t.id === id);
            if (existingIndex > -1) {
                state.trades[existingIndex] = tradeData;
            } else {
                state.trades.push(tradeData);
            }

            this.isActiveModalDirty = false;
            this.saveState();
            this.closeTradeModal();
            this.renderAll();
        },

        editTrade: function(tradeId) {
            this.openTradeModal(tradeId);
        },

        deleteTrade: function(tradeId) {
            this.openConfirmModal(
                "Delete Trade Record",
                "Are you sure you want to delete this trade record?",
                () => {
                    state.trades = state.trades.filter(t => t.id !== tradeId);
                    this.saveState(true);
                    this.closeTradeModal();
                    this.renderAll();
                }
            );
        },

        // --- Settings Panel Controls ---
        // --- Settings Page Controls ---
        initSettingsPage: function() {
            // Tab 1: General Settings
            const appNameInput = document.getElementById('settings-app-name');
            const appSubtitleInput = document.getElementById('settings-app-subtitle');
            const footerTextInput = document.getElementById('settings-footer-text');
            const currencySelect = document.getElementById('settings-currency');
            const themeSelect = document.getElementById('settings-theme');
            const animSelect = document.getElementById('settings-header-animation');
            const editingSelect = document.getElementById('settings-dashboard-editing');

            if (appNameInput) appNameInput.value = state.appSettings.appName || "";
            if (appSubtitleInput) appSubtitleInput.value = state.appSettings.appSubtitle || "";
            if (footerTextInput) footerTextInput.value = state.appSettings.footerText || "";
            if (currencySelect) currencySelect.value = state.appSettings.currency || "INR";
            if (themeSelect) themeSelect.value = state.appSettings.theme || "dark-aurora";
            if (animSelect) animSelect.value = state.appSettings.headerAnimation || "enabled";
            if (editingSelect) editingSelect.value = state.appSettings.dashboardEditingMode || "disabled";

            // Tab 5: Graph Preferences
            const graphRangeSelect = document.getElementById('settings-graph-range');
            const graphSmoothCheck = document.getElementById('settings-graph-smooth');
            if (graphRangeSelect) graphRangeSelect.value = state.appSettings.graphPref?.defaultRange || "ALL";
            if (graphSmoothCheck) graphSmoothCheck.checked = state.appSettings.graphPref?.smoothCurve !== false;

            // Render dynamic settings fields
            this.renderSettingsDefaultFieldsChecks();
            this.renderSettingsCustomFieldsList();
            this.renderSettingsMistakesList();
            this.renderSettingsRatingsList();
            this.renderSettingsLayoutSectionsList();
            this.renderSettingsLayoutWidgetsChecks();
            this.renderColumnConfigList();
        },

        // --- Custom Widget Config modal handlers ---
        openConfigWidgetModal: function(sectionId, widgetId) {
            this.isActiveModalDirty = false;
            let wObj = null;
            if (this.activeConfigSectionId === sectionId && this.tempConfigWidgets) {
                wObj = this.tempConfigWidgets.find(w => w.id === widgetId);
            }
            if (!wObj) {
                const sec = state.layout.sections.find(s => s.id === sectionId);
                if (sec) {
                    wObj = sec.widgets.find(w => w.id === widgetId);
                }
            }
            if (!wObj) return;

            const modal = document.getElementById('config-widget-modal');
            const fieldsContainer = document.getElementById('config-widget-fields-container');
            if (!modal || !fieldsContainer) return;

            document.getElementById('config-widget-id').value = widgetId;
            document.getElementById('config-widget-section-id').value = sectionId;

            fieldsContainer.innerHTML = "";
            if (!wObj.settings) wObj.settings = {};

            // Render inputs depending on widget type
            if (wObj.type === 'custom-text' || wObj.type === 'personal-quote' || wObj.type === 'trading-rule' || wObj.type === 'current-focus') {
                const title = wObj.settings.title || (wObj.type === 'personal-quote' ? 'Personal Quote' : wObj.type === 'trading-rule' ? 'Trading Rule' : wObj.type === 'current-focus' ? 'Current Focus' : 'Custom Note');
                const content = wObj.settings.content || "";
                fieldsContainer.innerHTML = `
                    <div class="form-group mb-4">
                        <label for="config-text-title">Widget Title</label>
                        <input type="text" id="config-text-title" class="w-full" value="${title}" placeholder="e.g. Daily Mantra">
                    </div>
                    <div class="form-group mb-4">
                        <label for="config-text-content">Text Content</label>
                        <textarea id="config-text-content" class="w-full" rows="4" placeholder="Enter text here...">${content}</textarea>
                    </div>
                `;
            } else if (wObj.type === 'custom-metric') {
                const label = wObj.settings.label || "Custom Metric";
                const value = wObj.settings.value || "0.00";
                fieldsContainer.innerHTML = `
                    <div class="form-group mb-4">
                        <label for="config-metric-label">Metric Name</label>
                        <input type="text" id="config-metric-label" class="w-full" value="${label}">
                    </div>
                    <div class="form-group mb-4">
                        <label for="config-metric-value">Metric Value</label>
                        <input type="text" id="config-metric-value" class="w-full" value="${value}">
                    </div>
                `;
            } else if (wObj.type === 'custom-progress') {
                const label = wObj.settings.label || "Custom Progress";
                const current = wObj.settings.current || "0";
                const target = wObj.settings.target || "100";
                fieldsContainer.innerHTML = `
                    <div class="form-group mb-4">
                        <label for="config-progress-label">Goal Title</label>
                        <input type="text" id="config-progress-label" class="w-full" value="${label}">
                    </div>
                    <div class="form-group mb-4">
                        <label for="config-progress-current">Current Progress</label>
                        <input type="number" id="config-progress-current" class="w-full" value="${current}">
                    </div>
                    <div class="form-group mb-4">
                        <label for="config-progress-target">Target Goal</label>
                        <input type="number" id="config-progress-target" class="w-full" value="${target}">
                    </div>
                `;
            } else if (wObj.type === 'custom-counter') {
                const label = wObj.settings.label || "Counter Name";
                const value = wObj.settings.value || 0;
                fieldsContainer.innerHTML = `
                    <div class="form-group mb-4">
                        <label for="config-counter-label">Counter Name</label>
                        <input type="text" id="config-counter-label" class="w-full" value="${label}">
                    </div>
                    <div class="form-group mb-4">
                        <label for="config-counter-value">Current Count</label>
                        <input type="number" id="config-counter-value" class="w-full" value="${value}">
                    </div>
                `;
            } else if (wObj.type === 'custom-notes') {
                const label = wObj.settings.label || "Notes Pad Title";
                fieldsContainer.innerHTML = `
                    <div class="form-group mb-4">
                        <label for="config-notes-label">Notes Pad Title</label>
                        <input type="text" id="config-notes-label" class="w-full" value="${label}">
                    </div>
                `;
            }

            modal.classList.remove('hidden');
            this.openOverlay('config-widget-modal', () => this.closeConfigWidgetModal());
        },

        reallyCloseConfigWidgetModal: function() {
            const modal = document.getElementById('config-widget-modal');
            if (modal) modal.classList.add('hidden');
            this.closeOverlay('config-widget-modal');
        },

        closeConfigWidgetModal: function() {
            if (this.isActiveModalDirty) {
                this.showUnsavedChangesPrompt(
                    () => {
                        const form = document.getElementById('config-widget-form');
                        if (form.reportValidity()) {
                            form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
                        }
                    },
                    () => {
                        this.isActiveModalDirty = false;
                        this.reallyCloseConfigWidgetModal();
                    }
                );
                return;
            }
            this.reallyCloseConfigWidgetModal();
        },

        closeConfigWidgetModalOnOverlay: function(e) {
            // DO NOTHING
        },

        handleConfigWidgetSubmit: function(e) {
            e.preventDefault();
            const widgetId = document.getElementById('config-widget-id').value;
            const sectionId = document.getElementById('config-widget-section-id').value;

            let tempWObj = null;
            if (this.activeConfigSectionId === sectionId && this.tempConfigWidgets) {
                tempWObj = this.tempConfigWidgets.find(w => w.id === widgetId);
            }

            const sec = state.layout.sections.find(s => s.id === sectionId);
            let stateWObj = null;
            if (sec && sec.widgets) {
                stateWObj = sec.widgets.find(w => w.id === widgetId);
            }

            const targets = [tempWObj, stateWObj].filter(Boolean);
            if (targets.length === 0) return;

            targets.forEach(wObj => {
                if (!wObj.settings) wObj.settings = {};

                if (wObj.type === 'custom-text' || wObj.type === 'personal-quote' || wObj.type === 'trading-rule' || wObj.type === 'current-focus') {
                    wObj.settings.title = document.getElementById('config-text-title').value.trim();
                    wObj.settings.content = document.getElementById('config-text-content').value.trim();
                } else if (wObj.type === 'custom-metric') {
                    wObj.settings.label = document.getElementById('config-metric-label').value.trim();
                    wObj.settings.value = document.getElementById('config-metric-value').value.trim();
                } else if (wObj.type === 'custom-progress') {
                    wObj.settings.label = document.getElementById('config-progress-label').value.trim();
                    wObj.settings.current = parseFloat(document.getElementById('config-progress-current').value) || 0;
                    wObj.settings.target = parseFloat(document.getElementById('config-progress-target').value) || 100;
                } else if (wObj.type === 'custom-counter') {
                    wObj.settings.label = document.getElementById('config-counter-label').value.trim();
                    wObj.settings.value = parseInt(document.getElementById('config-counter-value').value) || 0;
                } else if (wObj.type === 'custom-notes') {
                    wObj.settings.label = document.getElementById('config-notes-label').value.trim();
                }
            });

            this.isActiveModalDirty = false;
            this.saveState();
            this.applyLayout();
            this.renderConfigSectionWidgets();
            this.renderAll();
            this.closeConfigWidgetModal();
        },

        switchSettingsTab: function(tabId) {
            // Hide all panes
            const panes = document.querySelectorAll('.settings-tab-pane');
            panes.forEach(pane => pane.classList.add('hidden'));

            // Show active pane
            const activePane = document.getElementById(tabId);
            if (activePane) activePane.classList.remove('hidden');

            // Toggle active tab button styling
            const tabs = document.querySelectorAll('.settings-tab-btn');
            tabs.forEach(tab => {
                tab.classList.remove('active');
                if (tab.getAttribute('onclick').includes(tabId)) {
                    tab.classList.add('active');
                }
            });
        },

        // --- General Settings Setters ---
        updateAppName: function(val) {
            state.appSettings.appName = val.trim() || "Trading Journal";
            this.saveState();
            this.syncGlobalSettings();
        },

        updateAppSubtitle: function(val) {
            state.appSettings.appSubtitle = val.trim() || "Protect capital first.";
            this.saveState();
            this.syncGlobalSettings();
        },

        updateFooterText: function(val) {
            state.appSettings.footerText = val.trim() || "© 2026 {AppName} — Built for disciplined trading.";
            this.saveState();
            this.syncGlobalSettings();
        },

        updateCurrency: function(val) {
            state.appSettings.currency = val;
            this.saveState();
            this.renderAll();
        },

        updateTheme: function(val) {
            state.appSettings.theme = val;
            this.saveState();
            this.applyTheme(val);
        },

        updateHeaderAnimation: function(val) {
            state.appSettings.headerAnimation = val;
            this.saveState();
            this.initVantaHeader();
        },

        updateDashboardEditingMode: function(val) {
            state.appSettings.dashboardEditingMode = val;
            this.saveState();
            this.applyLayout();
            
            // Sync setting dropdown UI if open
            const selectEl = document.getElementById('settings-dashboard-editing');
            if (selectEl) selectEl.value = val;
        },

        applyTheme: function(val) {
            document.body.classList.remove('theme-midnight-slate', 'theme-light-mode');
            if (val === 'midnight-slate') {
                document.body.classList.add('theme-midnight-slate');
            } else if (val === 'light-mode') {
                document.body.classList.add('theme-light-mode');
            }

            this.initVantaHeader();
        },

        // --- Goals Settings Setters ---
        updateGoalTarget: function(val) {
            state.goals.target = Math.max(0, parseFloat(val) || 0);
            this.saveState();
            this.renderDashboardMetrics();
            this.renderCharts();
            
            // Sync with inline goals card
            const goalTargetDisplay = document.getElementById('goal-monthly-target-display');
            if (goalTargetDisplay) goalTargetDisplay.textContent = this.formatCurrency(state.goals.target);
        },

        updateGoalChallenge: function(val) {
            state.goals.challenge = val.trim();
            this.saveState();
            
            // Sync with inline goals text
            const challengeDisplay = document.getElementById('goal-challenge-display');
            if (challengeDisplay) challengeDisplay.textContent = state.goals.challenge;
        },

        updateCornerQuote: function(val) {
            state.corner.quote = val.trim();
            this.saveState();
            
            // Sync with corner card display
            const quoteDisplay = document.getElementById('corner-quote-display');
            if (quoteDisplay) quoteDisplay.textContent = state.corner.quote;
        },

        updateCornerRule: function(val) {
            state.corner.rule = val.trim();
            this.saveState();
            
            // Sync with corner card display
            const ruleDisplay = document.getElementById('corner-rule-display');
            if (ruleDisplay) ruleDisplay.textContent = state.corner.rule;
        },

        updateCornerFocus: function(val) {
            state.corner.focus = val.trim();
            this.saveState();
            
            // Sync with corner card display
            const focusDisplay = document.getElementById('corner-focus-display');
            if (focusDisplay) focusDisplay.textContent = state.corner.focus;
        },

        // --- Graph Preferences ---
        updateGraphRangePreference: function(val) {
            if (!state.appSettings.graphPref) state.appSettings.graphPref = {};
            state.appSettings.graphPref.defaultRange = val;
            this.saveState();
            this.drawEquityCurve(); // Redraw chart
        },

        updateGraphSmoothPreference: function(checked) {
            if (!state.appSettings.graphPref) state.appSettings.graphPref = {};
            state.appSettings.graphPref.smoothCurve = checked;
            this.saveState();
            this.drawEquityCurve(); // Redraw chart
        },

        // --- Default Form Fields Customizer ---
        renderSettingsDefaultFieldsChecks: function() {
            const container = document.getElementById('settings-default-fields-checks');
            if (!container) return;

            container.innerHTML = "";
            const defaultFields = [
                { id: 'date', label: 'Date' },
                { id: 'trade', label: 'Trade Name' },
                { id: 'direction', label: 'Direction' },
                { id: 'leverage', label: 'Leverage' },
                { id: 'roe', label: 'ROE (%)' },
                { id: 'pl', label: 'P&L ($)' },
                { id: 'notes', label: 'Notes' },
                { id: 'strategy', label: 'Strategy' },
                { id: 'capital', label: 'Capital ($)' },
                { id: 'rating', label: 'Setup Rating' },
                { id: 'mistakes', label: 'Mistakes' }
            ];

            const enabled = state.appSettings.enabledDefaultFields || [];

            defaultFields.forEach(f => {
                const label = document.createElement('label');
                label.className = "checkbox-tag-label";
                const checked = enabled.includes(f.id) ? "checked" : "";
                
                label.innerHTML = `
                    <input type="checkbox" onchange="app.toggleDefaultField('${f.id}', this.checked)" ${checked}>
                    <span>${f.label}</span>
                `;
                container.appendChild(label);
            });
        },

        toggleDefaultField: function(fieldId, checked) {
            if (!state.appSettings.enabledDefaultFields) {
                state.appSettings.enabledDefaultFields = [];
            }

            if (checked) {
                if (!state.appSettings.enabledDefaultFields.includes(fieldId)) {
                    state.appSettings.enabledDefaultFields.push(fieldId);
                }
            } else {
                // Primary fields (date, trade, pl) cannot be disabled
                if (fieldId === 'date' || fieldId === 'trade' || fieldId === 'pl') {
                    this.openAlertModal("Field Restricted", "Primary fields (Date, Trade, P&L) are mandatory components of a trade record and cannot be disabled.", true);
                    this.renderSettingsDefaultFieldsChecks();
                    return;
                }
                state.appSettings.enabledDefaultFields = state.appSettings.enabledDefaultFields.filter(id => id !== fieldId);
            }

            this.saveState();
            this.renderJournalTable();
            this.renderJournalMobileCards();
        },

        syncFormFieldsVisibility: function() {
            const enabled = state.appSettings.enabledDefaultFields || [];
            
            const fieldsMap = {
                'date': document.getElementById('field-date')?.closest('.form-group'),
                'trade': document.getElementById('field-trade')?.closest('.form-group'),
                'direction': document.getElementById('field-direction')?.closest('.form-group'),
                'leverage': document.getElementById('field-leverage')?.closest('.form-group'),
                'roe': document.getElementById('field-roe')?.closest('.form-group'),
                'pl': document.getElementById('field-pl')?.closest('.form-group'),
                'notes': document.getElementById('field-notes')?.closest('.form-group'),
                'strategy': document.getElementById('field-strategy')?.closest('.form-group'),
                'capital': document.getElementById('field-capital')?.closest('.form-group'),
                'rating': document.getElementById('field-rating')?.closest('.form-group'),
                'mistakes': document.getElementById('modal-mistakes-container')?.closest('.form-group')
            };

            Object.keys(fieldsMap).forEach(key => {
                const el = fieldsMap[key];
                if (el) {
                    if (enabled.includes(key)) {
                        el.classList.remove('hidden');
                    } else {
                        el.classList.add('hidden');
                    }
                }
            });
        },

        // --- Custom Fields Manager ---
        renderSettingsCustomFieldsList: function() {
            const container = document.getElementById('settings-custom-fields-list');
            if (!container) return;

            container.innerHTML = "";
            const customCols = state.columns.filter(c => c.isCustom);

            if (customCols.length === 0) {
                container.innerHTML = `<p class="text-xs opacity-40 italic">No custom fields created yet.</p>`;
                return;
            }

            customCols.forEach((col, cIdx) => {
                const idx = state.columns.findIndex(c => c.id === col.id);
                const item = document.createElement('div');
                item.className = "column-config-item";
                
                // Reorder controls
                let reorderHTML = `
                    <button type="button" class="column-btn" onclick="app.moveColumn(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="Move Up">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_up</span>
                    </button>
                    <button type="button" class="column-btn" onclick="app.moveColumn(${idx}, 1)" ${idx === state.columns.length - 1 ? 'disabled' : ''} title="Move Down">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_down</span>
                    </button>
                `;

                let editOptionsBtn = "";
                if (col.type === 'dropdown' || col.type === 'multiselect') {
                    editOptionsBtn = `
                        <button type="button" class="column-btn" onclick="app.openEditColumnModal('${col.id}')" title="Edit Options">
                            <span class="material-symbols-outlined" style="font-size:16px;">list</span>
                        </button>
                    `;
                }

                item.innerHTML = `
                    <div class="column-config-actions">${reorderHTML}</div>
                    <span class="column-label">${col.label} <span class="column-type-badge">${col.type}</span></span>
                    <div class="column-config-actions">
                        ${editOptionsBtn}
                        <button type="button" class="column-btn" onclick="app.openEditColumnModal('${col.id}')" title="Edit Field">
                            <span class="material-symbols-outlined" style="font-size:16px;">edit</span>
                        </button>
                        <button type="button" class="column-btn delete-col" onclick="app.deleteColumn('${col.id}')" title="Delete Field">
                            <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                        </button>
                    </div>
                `;
                container.appendChild(item);
            });
        },

        renameCustomField: function(colId) {
            this.openEditColumnModal(colId);
        },

        // --- Mistakes Customizer ---
        renderSettingsMistakesList: function() {
            const container = document.getElementById('settings-mistakes-list');
            if (!container) return;

            container.innerHTML = "";
            if (state.mistakes.length === 0) {
                container.innerHTML = `<p class="text-xs opacity-40 italic">No behavioral mistakes defined.</p>`;
                return;
            }

            state.mistakes.forEach((m, idx) => {
                const item = document.createElement('div');
                item.className = "column-config-item";

                let reorderHTML = `
                    <button type="button" class="column-btn" onclick="app.moveMistakeOption(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="Move Up">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_up</span>
                    </button>
                    <button type="button" class="column-btn" onclick="app.moveMistakeOption(${idx}, 1)" ${idx === state.mistakes.length - 1 ? 'disabled' : ''} title="Move Down">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_down</span>
                    </button>
                `;

                item.innerHTML = `
                    <div class="column-config-actions">${reorderHTML}</div>
                    <span class="column-label">${m}</span>
                    <div class="column-config-actions">
                        <button type="button" class="column-btn" onclick="app.renameMistakeOption(${idx})" title="Rename Mistake">
                            <span class="material-symbols-outlined" style="font-size:16px;">edit</span>
                        </button>
                        <button type="button" class="column-btn delete-col" onclick="app.deleteMistakeOption(${idx})" title="Delete Mistake">
                            <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                        </button>
                    </div>
                `;
                container.appendChild(item);
            });
        },

        addMistakeOption: function() {
            this.openSettingsItemModal('mistake');
        },

        renameMistakeOption: function(idx) {
            this.openSettingsItemModal('mistake', idx);
        },

        deleteMistakeOption: function(idx) {
            const oldName = state.mistakes[idx];
            this.openConfirmModal(
                "Delete Mistake Option",
                `Delete mistake option "${oldName}"? This option will be removed from future choices and cleared from existing records.`,
                () => {
                    state.mistakes.splice(idx, 1);
                    
                    // Update in existing trades
                    state.trades.forEach(t => {
                        if (t.mistakes && Array.isArray(t.mistakes)) {
                            t.mistakes = t.mistakes.filter(m => m !== oldName);
                        }
                    });

                    this.saveState();
                    this.renderSettingsMistakesList();
                    this.renderAll();
                }
            );
        },

        moveMistakeOption: function(idx, dir) {
            const targetIdx = idx + dir;
            if (targetIdx < 0 || targetIdx >= state.mistakes.length) return;
            const temp = state.mistakes[idx];
            state.mistakes[idx] = state.mistakes[targetIdx];
            state.mistakes[targetIdx] = temp;
            this.saveState();
            this.renderSettingsMistakesList();
            this.renderAll();
        },

        // --- Setup Ratings Customizer ---
        renderSettingsRatingsList: function() {
            const container = document.getElementById('settings-ratings-list');
            if (!container) return;

            container.innerHTML = "";
            if (state.setupRatings.length === 0) {
                container.innerHTML = `<p class="text-xs opacity-40 italic">No setup ratings defined.</p>`;
                return;
            }

            state.setupRatings.forEach((r, idx) => {
                const item = document.createElement('div');
                item.className = "column-config-item";

                let reorderHTML = `
                    <button type="button" class="column-btn" onclick="app.moveSetupRatingOption(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="Move Up">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_up</span>
                    </button>
                    <button type="button" class="column-btn" onclick="app.moveSetupRatingOption(${idx}, 1)" ${idx === state.setupRatings.length - 1 ? 'disabled' : ''} title="Move Down">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_down</span>
                    </button>
                `;

                item.innerHTML = `
                    <div class="column-config-actions">${reorderHTML}</div>
                    <span class="column-label">${r}</span>
                    <div class="column-config-actions">
                        <button type="button" class="column-btn" onclick="app.openSettingsItemModal('rating', ${idx})" title="Rename Rating">
                            <span class="material-symbols-outlined" style="font-size:16px;">edit</span>
                        </button>
                        <button type="button" class="column-btn delete-col" onclick="app.deleteSetupRatingOption(${idx})" title="Delete Rating">
                            <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                        </button>
                    </div>
                `;
                container.appendChild(item);
            });
        },

        addSetupRatingOption: function() {
            this.openSettingsItemModal('rating');
        },

        renameSetupRatingOption: function(idx) {
            this.openSettingsItemModal('rating', idx);
        },

        deleteSetupRatingOption: function(idx) {
            const oldName = state.setupRatings[idx];
            this.openConfirmModal(
                "Delete Setup Rating Option",
                `Delete setup rating option "${oldName}"? This option will be removed from future choices and cleared from existing records.`,
                () => {
                    state.setupRatings.splice(idx, 1);
                    
                    // Update in existing trades
                    state.trades.forEach(t => {
                        if (t.rating === oldName) t.rating = "";
                    });

                    this.saveState();
                    this.renderSettingsRatingsList();
                    this.renderAll();
                }
            );
        },

        moveSetupRatingOption: function(idx, dir) {
            const targetIdx = idx + dir;
            if (targetIdx < 0 || targetIdx >= state.setupRatings.length) return;
            const temp = state.setupRatings[idx];
            state.setupRatings[idx] = state.setupRatings[targetIdx];
            state.setupRatings[targetIdx] = temp;
            this.saveState();
            this.renderSettingsRatingsList();
            this.renderAll();
        },

        // --- Custom Settings Item Modal handlers ---
        openSettingsItemModal: function(type, index = null) {
            this.isActiveModalDirty = false;
            const modal = document.getElementById('settings-item-modal');
            const titleEl = document.getElementById('settings-item-modal-title');
            const labelEl = document.getElementById('settings-item-label');
            const nameInput = document.getElementById('settings-item-name');
            const typeInput = document.getElementById('settings-item-type');
            const indexInput = document.getElementById('settings-item-index');

            if (!modal || !titleEl || !labelEl || !nameInput || !typeInput || !indexInput) return;

            typeInput.value = type;
            indexInput.value = index !== null ? index : "";

            const isEdit = index !== null;
            if (type === 'mistake') {
                titleEl.textContent = isEdit ? "Edit Behavioral Mistake" : "Add Behavioral Mistake";
                labelEl.textContent = "Mistake Name";
                nameInput.value = isEdit ? state.mistakes[index] : "";
                nameInput.placeholder = "e.g. FOMO, Revenge Trade";
            } else if (type === 'rating') {
                titleEl.textContent = isEdit ? "Edit Setup Rating" : "Add Setup Rating";
                labelEl.textContent = "Rating Name";
                nameInput.value = isEdit ? state.setupRatings[index] : "";
                nameInput.placeholder = "e.g. A+, Good, Average";
            }

            modal.classList.remove('hidden');
            this.openOverlay('settings-item-modal', () => this.closeSettingsItemModal());
        },

        openConfirmModal: function(title, message, onConfirm, confirmBtnText = "Confirm", isDanger = true) {
            const modal = document.getElementById('generic-confirm-modal');
            if (!modal) return;

            document.getElementById('confirm-modal-title').textContent = title;
            document.getElementById('confirm-modal-message').textContent = message;

            const confirmBtn = document.getElementById('confirm-modal-action-btn');
            confirmBtn.textContent = confirmBtnText;
            if (isDanger) {
                confirmBtn.className = "btn btn-danger";
            } else {
                confirmBtn.className = "btn btn-primary";
            }

            // Ensure secondary Cancel button is visible
            const cancelBtn = modal.querySelector('.btn-secondary');
            if (cancelBtn) cancelBtn.style.display = '';

            confirmBtn.onclick = () => {
                onConfirm();
                this.closeConfirmModal();
            };

            modal.classList.remove('hidden');
            this.openOverlay('generic-confirm-modal', () => this.closeConfirmModal());
        },

        openAlertModal: function(title, message, isDanger = false) {
            const modal = document.getElementById('generic-confirm-modal');
            if (!modal) return;

            document.getElementById('confirm-modal-title').textContent = title;
            document.getElementById('confirm-modal-message').textContent = message;

            const confirmBtn = document.getElementById('confirm-modal-action-btn');
            confirmBtn.textContent = "OK";
            confirmBtn.className = isDanger ? "btn btn-danger" : "btn btn-primary";

            // Hide secondary Cancel button for alerts
            const cancelBtn = modal.querySelector('.btn-secondary');
            if (cancelBtn) cancelBtn.style.display = 'none';

            confirmBtn.onclick = () => {
                this.closeConfirmModal();
            };

            modal.classList.remove('hidden');
            this.openOverlay('generic-confirm-modal', () => this.closeConfirmModal());
        },

        closeConfirmModal: function() {
            const modal = document.getElementById('generic-confirm-modal');
            if (modal) {
                modal.classList.add('hidden');
                // Restore cancel button display
                const cancelBtn = modal.querySelector('.btn-secondary');
                if (cancelBtn) cancelBtn.style.display = '';
            }
            this.closeOverlay('generic-confirm-modal');
        },

        closeConfirmModalOnOverlay: function(e) {
            // DO NOTHING
        },

        reallyCloseSettingsItemModal: function() {
            const modal = document.getElementById('settings-item-modal');
            if (modal) modal.classList.add('hidden');
            this.closeOverlay('settings-item-modal');
        },

        closeSettingsItemModal: function() {
            if (this.isActiveModalDirty) {
                this.showUnsavedChangesPrompt(
                    () => {
                        const form = document.getElementById('settings-item-form');
                        if (form.reportValidity()) {
                            form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
                        }
                    },
                    () => {
                        this.isActiveModalDirty = false;
                        this.reallyCloseSettingsItemModal();
                    }
                );
                return;
            }
            this.reallyCloseSettingsItemModal();
        },

        closeSettingsItemModalOnOverlay: function(e) {
            // DO NOTHING
        },

        handleSettingsItemSubmit: function(e) {
            e.preventDefault();
            const type = document.getElementById('settings-item-type').value;
            const indexStr = document.getElementById('settings-item-index').value;
            const name = document.getElementById('settings-item-name').value.trim();

            if (!name) return;

            const index = indexStr !== "" ? parseInt(indexStr) : null;
            const isEdit = index !== null;

            if (type === 'mistake') {
                if (isEdit) {
                    const oldName = state.mistakes[index];
                    if (state.mistakes.includes(name) && state.mistakes[index] !== name) {
                        this.openAlertModal("Duplicate Entry", "This mistake option already exists.", true);
                        return;
                    }
                    state.mistakes[index] = name;
                    // Update in existing trades
                    state.trades.forEach(t => {
                        if (t.mistakes && Array.isArray(t.mistakes)) {
                            t.mistakes = t.mistakes.map(m => m === oldName ? name : m);
                        }
                    });
                } else {
                    if (state.mistakes.includes(name)) {
                        this.openAlertModal("Duplicate Entry", "This mistake option already exists.", true);
                        return;
                    }
                    state.mistakes.push(name);
                }
                this.saveState();
                this.renderSettingsMistakesList();
            } else if (type === 'rating') {
                if (isEdit) {
                    const oldName = state.setupRatings[index];
                    if (state.setupRatings.includes(name) && state.setupRatings[index] !== name) {
                        this.openAlertModal("Duplicate Entry", "This rating option already exists.", true);
                        return;
                    }
                    state.setupRatings[index] = name;
                    // Update in existing trades
                    state.trades.forEach(t => {
                        if (t.rating === oldName) t.rating = name;
                    });
                } else {
                    if (state.setupRatings.includes(name)) {
                        this.openAlertModal("Duplicate Entry", "This rating option already exists.", true);
                        return;
                    }
                    state.setupRatings.push(name);
                }
                this.saveState();
                this.renderSettingsRatingsList();
            }

            this.isActiveModalDirty = false;
            this.renderAll();
            this.closeSettingsItemModal();
        },

        // --- Layout Customizer & Settings Section Configuration Modal ---
        renderSettingsLayoutSectionsList: function() {
            const container = document.getElementById('settings-layout-sections-list');
            if (!container) return;

            container.innerHTML = "";
            const sections = state.layout.sections || [];

            sections.forEach((sec, idx) => {
                const item = document.createElement('div');
                item.className = "column-config-item";

                let reorderHTML = `
                    <button type="button" class="column-btn" onclick="app.moveLayoutSection(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="Move Up">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_up</span>
                    </button>
                    <button type="button" class="column-btn" onclick="app.moveLayoutSection(${idx}, 1)" ${idx === sections.length - 1 ? 'disabled' : ''} title="Move Down">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_down</span>
                    </button>
                `;

                let deleteHTML = sec.isCustom ? `
                    <button type="button" class="column-btn delete-col" onclick="app.deleteSection('${sec.id}')" title="Delete Section">
                        <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                    </button>
                ` : "";

                item.innerHTML = `
                    <div class="column-config-actions">${reorderHTML}</div>
                    <span class="column-label">${sec.label}</span>
                    <div class="column-config-actions">
                        <button type="button" class="column-btn" onclick="app.openConfigSectionModal('${sec.id}')" title="Configure Section">
                            <span class="material-symbols-outlined" style="font-size:16px;">edit</span>
                        </button>
                        <button type="button" class="column-btn ${sec.visible !== false ? 'active' : ''}" onclick="app.toggleLayoutSectionVisibility('${sec.id}')" title="${sec.visible !== false ? 'Hide Section' : 'Show Section'}">
                            <span class="material-symbols-outlined" style="font-size:16px;">${sec.visible !== false ? 'visibility' : 'visibility_off'}</span>
                        </button>
                        ${deleteHTML}
                    </div>
                `;
                container.appendChild(item);
            });
        },

        moveLayoutSection: function(idx, dir) {
            const targetIdx = idx + dir;
            const sections = state.layout.sections;
            if (targetIdx < 0 || targetIdx >= sections.length) return;

            const temp = sections[idx];
            sections[idx] = sections[targetIdx];
            sections[targetIdx] = temp;

            this.saveState();
            this.renderSettingsLayoutSectionsList();
            this.applyLayout();
        },

        toggleLayoutSectionVisibility: function(sectionId) {
            if (sectionId === 'journal') {
                this.openAlertModal("Visibility Restricted", "The Trading Journal section is the core of the app and cannot be hidden.", true);
                return;
            }
            const sections = state.layout.sections;
            const sec = sections.find(s => s.id === sectionId);
            if (sec) {
                sec.visible = sec.visible === false ? true : false;
                this.saveState();
                this.renderSettingsLayoutSectionsList();
                this.applyLayout();
            }
        },

        renderSettingsLayoutWidgetsChecks: function() {
            const container = document.getElementById('settings-layout-widgets-checks');
            if (!container) return;

            container.innerHTML = "";
            const widgetsList = [
                { id: 'metric-total-pl', label: 'Total P&L Card' },
                { id: 'metric-win-rate', label: 'Win Rate Card' },
                { id: 'metric-total-trades', label: 'Total Trades Card' },
                { id: 'metric-best-day', label: 'Best Day Card' },
                { id: 'metric-worst-day', label: 'Worst Day Card' },
                { id: 'metric-avg-win', label: 'Avg Win Card' },
                { id: 'metric-avg-loss', label: 'Avg Loss Card' },
                { id: 'metric-monthly-progress', label: 'Monthly Target Card' },
                { id: 'metric-return-pct', label: 'Return Percentage Card' },
                { id: 'chart-equity', label: 'Equity Curve Chart' },
                { id: 'chart-target', label: 'Monthly target circle' },
                { id: 'chart-pnl-dist', label: 'Profit/Loss Volume Bar' },
                { id: 'chart-strategy', label: 'Strategy performance Chart' },
                { id: 'chart-source-perf', label: 'Source Performance Chart' },
                { id: 'chart-source-winrate', label: 'Source Win Rate List' },
                { id: 'chart-source-count', label: 'Source Trade Count List' },
                { id: 'chart-source-pnl', label: 'Source Net P&L List' },
                { id: 'chart-mistakes', label: 'Mistakes analysis List' },
                { id: 'chart-streaks', label: 'Streaks details Bar' },
                { id: 'chart-monthly-perf', label: 'Monthly Performance Chart' },
                { id: 'chart-win-rate-trend', label: 'Win Rate Trend Chart' }
            ];

            const widgets = state.layout.widgets || {};

            widgetsList.forEach(w => {
                const label = document.createElement('label');
                label.className = "checkbox-tag-label";
                const isMandatory = w.id === 'metric-total-pl';
                const checked = (isMandatory || widgets[w.id] !== false) ? "checked" : "";
                const disabled = isMandatory ? "disabled" : "";
                
                label.innerHTML = `
                    <input type="checkbox" onchange="app.toggleWidgetVisibility('${w.id}', this.checked)" ${checked} ${disabled}>
                    <span>${w.label}${isMandatory ? ' (Mandatory)' : ''}</span>
                `;
                container.appendChild(label);
            });
        },

        toggleWidgetVisibility: function(widgetId, checked) {
            if (widgetId === 'metric-total-pl') return;
            if (!state.layout.widgets) state.layout.widgets = {};
            state.layout.widgets[widgetId] = checked;
            
            if (state.layout && state.layout.sections) {
                for (const sec of state.layout.sections) {
                    if (sec.widgets) {
                        const w = sec.widgets.find(widget => widget.id === widgetId);
                        if (w) {
                            w.visible = checked;
                            break;
                        }
                    }
                }
            }
            
            this.saveState();
            this.renderAll();
        },

        getWidgetElementId: function(wId, type) {
            const typeToIdMap = {
                'pnl-card': 'card-total-pl',
                'win-rate-card': 'card-win-rate',
                'total-trades-card': 'card-total-trades',
                'best-day-card': 'card-best-day',
                'worst-day-card': 'card-worst-day',
                'avg-win-card': 'card-avg-win',
                'avg-loss-card': 'card-avg-loss',
                'monthly-target-card': 'card-monthly-progress',
                'return-pct-card': 'card-return-pct',
                'chart-equity': 'widget-chart-equity',
                'chart-target': 'widget-chart-target',
                'chart-pnl-dist': 'widget-chart-pnl-dist',
                'chart-strategy': 'widget-chart-strategy',
                'chart-source-perf': 'widget-chart-source-perf',
                'chart-source-winrate': 'widget-chart-source-winrate',
                'chart-source-count': 'widget-chart-source-count',
                'chart-source-pnl': 'widget-chart-source-pnl',
                'chart-mistakes': 'widget-chart-mistakes',
                'chart-streaks': 'widget-chart-streaks',
                'chart-monthly-perf': 'widget-chart-monthly-perf',
                'chart-win-rate-trend': 'widget-chart-win-rate-trend',
                'goals-wrapper': 'widget-goals-wrapper',
                'corner-grid': 'widget-corner-grid',
                'recent-trades': 'widget-recent-trades',
                'personal-quote': 'widget-personal-quote',
                'trading-rule': 'widget-trading-rule',
                'current-focus': 'widget-current-focus',
                'custom-text': 'widget-custom-text',
                'custom-metric': 'widget-custom-metric',
                'custom-progress': 'widget-custom-progress',
                'custom-notes': 'widget-custom-notes',
                'custom-counter': 'widget-custom-counter'
            };
            if (typeToIdMap[wId]) return typeToIdMap[wId];
            if (typeToIdMap[type]) return typeToIdMap[type];
            if (wId && wId.startsWith('metric-')) return wId.replace('metric-', 'card-');
            if (wId && wId.startsWith('chart-')) return 'widget-' + wId;
            if (document.getElementById(wId)) return wId;
            return wId;
        },

        applyLayout: function() {
            const container = document.getElementById('sections-container');
            if (!container) return;

            // 1. Move all widgets back to #widget-pool first to preserve elements & event listeners
            const pool = document.getElementById('widget-pool');
            if (pool) {
                const widgets = [
                    'card-total-pl', 'card-win-rate', 'card-total-trades',
                    'card-best-day', 'card-worst-day', 'card-avg-win',
                    'card-avg-loss', 'card-monthly-progress', 'card-return-pct',
                    'widget-chart-equity', 'widget-chart-target', 'widget-chart-pnl-dist',
                    'widget-chart-strategy', 'widget-chart-source-perf', 'widget-chart-source-winrate',
                    'widget-chart-source-count', 'widget-chart-source-pnl',
                    'widget-chart-mistakes', 'widget-chart-streaks',
                    'widget-chart-monthly-perf', 'widget-chart-win-rate-trend',
                    'widget-goals-wrapper', 'widget-corner-grid', 'widget-recent-trades',
                    'widget-personal-quote', 'widget-trading-rule', 'widget-current-focus'
                ];
                widgets.forEach(wId => {
                    const el = document.getElementById(wId);
                    if (el) pool.appendChild(el);
                });
            }

            container.innerHTML = "";

            const sections = state.layout?.sections || [];
            sections.forEach((sec) => {
                if (sec.visible === false) return;

                const sectionEl = document.createElement('section');
                sectionEl.className = `section-container ${sec.collapsed ? 'collapsed' : ''}`;
                sectionEl.id = `section-${sec.id}`;
                sectionEl.setAttribute('data-section-id', sec.id);

                sectionEl.innerHTML = `
                    <div class="section-header">
                        <div class="section-header-left">
                            <h2 class="section-title">${sec.label}</h2>
                            ${sec.description ? `<p class="section-subtitle" style="margin-top: 4px; font-size: 12px; opacity: 0.6; padding-left: 14px;">${sec.description}</p>` : ''}
                        </div>
                    </div>
                    <div class="section-body ${sec.collapsed ? 'hidden' : ''}">
                        <div class="section-grid"></div>
                    </div>
                `;

                container.appendChild(sectionEl);

                const grid = sectionEl.querySelector('.section-grid');
                const widgetsList = sec.widgets || [];

                let metricsGridEl = null;

                widgetsList.forEach(wObj => {
                    const wId = wObj.id;
                    const isGlobalVisible = !state.layout.widgets || state.layout.widgets[wId] !== false;
                    if (wObj.visible === false || !isGlobalVisible) return;
                    
                    const isCustomWidget = wId.startsWith('custom-') || ['custom-text', 'custom-metric', 'custom-progress', 'custom-notes', 'custom-counter'].includes(wObj.type);
                    const isCard = wId.startsWith('metric-') || 
                                   wId.includes('custom-metric') || 
                                   wId.includes('custom-progress') || 
                                   wId.includes('custom-counter') || 
                                   ['pnl-card', 'win-rate-card', 'total-trades-card', 'best-day-card', 'worst-day-card', 'avg-win-card', 'avg-loss-card', 'monthly-target-card', 'custom-metric', 'custom-progress', 'custom-counter'].includes(wObj.type);

                    const elId = this.getWidgetElementId(wId, wObj.type);
                    const templateEl = document.getElementById(elId);

                    if (templateEl) {
                        let widgetEl;
                        if (isCustomWidget) {
                            widgetEl = templateEl.cloneNode(true);
                            widgetEl.id = `rendered-widget-${wId}`;
                            widgetEl.setAttribute('data-widget-id', wId);
                        } else {
                            widgetEl = templateEl;
                        }
                        widgetEl.classList.remove('hidden');
                        
                        // Apply widget settings
                        if (wObj.settings) {
                            if (wObj.type === 'custom-text' || wObj.type === 'personal-quote' || wObj.type === 'trading-rule' || wObj.type === 'current-focus') {
                                const lbl = widgetEl.querySelector('#custom-text-lbl') || widgetEl.querySelector('.corner-card-label');
                                const content = widgetEl.querySelector('#custom-text-content') || widgetEl.querySelector('.corner-text-display') || widgetEl.querySelector('[id^="widget-"][id$="-display-inline"]');
                                if (lbl && wObj.settings.title) lbl.textContent = wObj.settings.title;
                                if (content && wObj.settings.content !== undefined) content.textContent = wObj.settings.content;
                            } else if (wObj.type === 'custom-metric') {
                                const lbl = widgetEl.querySelector('#custom-metric-lbl');
                                const value = widgetEl.querySelector('#custom-metric-value');
                                if (lbl && wObj.settings.label) lbl.textContent = wObj.settings.label;
                                if (value && wObj.settings.value !== undefined) value.textContent = wObj.settings.value;
                            } else if (wObj.type === 'custom-progress') {
                                const lbl = widgetEl.querySelector('#custom-progress-lbl');
                                const percent = widgetEl.querySelector('#custom-progress-percent');
                                const desc = widgetEl.querySelector('#custom-progress-desc');
                                const bar = widgetEl.querySelector('#custom-progress-bar');
                                const cur = parseFloat(wObj.settings.current) || 0;
                                const tar = parseFloat(wObj.settings.target) || 100;
                                const pct = tar > 0 ? Math.round((cur / tar) * 100) : 0;
                                if (lbl && wObj.settings.label) lbl.textContent = wObj.settings.label;
                                if (percent) percent.textContent = `${pct}%`;
                                if (desc) desc.textContent = `${cur} of ${tar}`;
                                if (bar) bar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
                            } else if (wObj.type === 'custom-counter') {
                                const lbl = widgetEl.querySelector('#custom-counter-lbl');
                                const value = widgetEl.querySelector('#custom-counter-val');
                                if (lbl && wObj.settings.label) lbl.textContent = wObj.settings.label;
                                if (value && wObj.settings.value !== undefined) value.textContent = wObj.settings.value;
                            } else if (wObj.type === 'custom-notes') {
                                const lbl = widgetEl.querySelector('#custom-notes-lbl');
                                const textarea = widgetEl.querySelector('#custom-notes-input');
                                if (lbl && wObj.settings.label) lbl.textContent = wObj.settings.label;
                                if (textarea && wObj.settings.notesContent !== undefined) textarea.value = wObj.settings.notesContent;
                            }
                        }

                        // Remove widget actions from dashboard
                        const actionGroup = widgetEl.querySelector('.widget-action-btn-group');
                        if (actionGroup) actionGroup.remove();

                        if (isCard) {
                            if (!metricsGridEl) {
                                metricsGridEl = document.createElement('div');
                                metricsGridEl.className = 'metrics-grid span-12';
                                metricsGridEl.setAttribute('id', `metrics-grid-${sec.id}`);
                                grid.appendChild(metricsGridEl);
                            }
                            metricsGridEl.appendChild(widgetEl);
                        } else {
                            grid.appendChild(widgetEl);
                        }
                    }
                });

                if (grid.children.length === 0) {
                    const placeholder = document.createElement('div');
                    placeholder.className = 'empty-section-placeholder span-12';
                    placeholder.innerHTML = `
                        <span class="material-symbols-outlined" style="font-size:32px;opacity:0.3;margin-bottom:8px;">dashboard_customize</span>
                        <p style="font-size:12px;opacity:0.5;font-family:var(--font-mono)">EMPTY SECTION</p>
                    `;
                    grid.appendChild(placeholder);
                }
            });

            // Re-render footer text (Title propagates to footer)
            this.syncGlobalSettings();

            // Sync widget visibility to other pages
            this.syncGlobalVisibility();
        },

        syncGlobalVisibility: function() {
            const widgets = state.layout.widgets || {};
            const globalVisibilityMap = {
                'chart-equity': 'page-card-chart-equity',
                'chart-monthly-perf': 'page-card-chart-monthly-perf',
                'chart-win-rate-trend': 'page-card-chart-win-rate-trend',
                'chart-pnl-dist': 'page-card-chart-pnl-dist',
                'chart-strategy': 'page-card-chart-strategy',
                'chart-mistakes': 'page-card-chart-mistakes',
                'metric-monthly-progress': 'goals-page-target-card',
                'chart-target': 'goals-page-target-card',
                'widget-goals-wrapper': 'goals-objectives-section',
                'goals-wrapper': 'goals-objectives-section',
                'widget-corner-grid': 'psych-cards-container',
                'corner-grid': 'psych-cards-container'
            };

            for (const [widgetId, elementId] of Object.entries(globalVisibilityMap)) {
                const el = document.getElementById(elementId);
                if (el) {
                    const isVisible = widgets[widgetId] !== false;
                    if (isVisible) {
                        el.classList.remove('hidden');
                    } else {
                        el.classList.add('hidden');
                    }
                }
            }
        },

        toggleElementVisibility: function(el, visible) {
            if (visible) {
                el.classList.remove('hidden');
            } else {
                el.classList.add('hidden');
            }
        },

        createCustomSection: function() {
            const id = "c_sec_" + Date.now().toString(36) + Math.random().toString(36).substr(2, 5);

            if (!state.layout.sections) state.layout.sections = [];
            state.layout.sections.push({
                id,
                label: "New Custom Section",
                visible: true,
                collapsed: false,
                isCustom: true,
                widgets: []
            });

            this.saveState();
            this.renderSettingsLayoutSectionsList();
            this.applyLayout();

            // Immediately open configuration modal for the new section
            this.openConfigSectionModal(id);
        },

        openAddWidgetModal: function(sectionId) {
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
            // DO NOTHING
        },

        addWidgetToSection: function(widgetType) {
            if (!this.activeAddWidgetSectionId) return;

            const isCustomType = ['custom-text', 'custom-metric', 'custom-progress', 'custom-notes', 'custom-counter'].includes(widgetType);
            const wId = isCustomType ? `${widgetType}-${Date.now()}` : widgetType;

            // Remove from other sections' actual/temporary state to prevent duplicates ONLY for non-custom widgets!
            if (!isCustomType) {
                state.layout.sections.forEach(s => {
                    if (s.widgets) {
                        s.widgets = s.widgets.filter(w => w.id !== widgetType);
                    }
                });
                if (this.tempConfigWidgets) {
                    this.tempConfigWidgets = this.tempConfigWidgets.filter(w => w.id !== widgetType);
                }
            }

            const newWidget = {
                id: wId,
                type: widgetType,
                visible: true,
                settings: {}
            };

            // If we are currently editing via Section Config Modal, push to temp list
            if (this.activeConfigSectionId) {
                this.tempConfigWidgets.push(newWidget);
                this.isActiveModalDirty = true;
                this.renderConfigSectionWidgets();
            } else {
                // Legacy dashboard direct add fallback
                const sec = state.layout.sections.find(s => s.id === this.activeAddWidgetSectionId);
                if (sec) {
                    if (!sec.widgets) sec.widgets = [];
                    sec.widgets.push(newWidget);
                    this.saveState();
                    this.applyLayout();
                }
            }

            // Ensure widget is globally marked visible
            if (!state.layout.widgets) state.layout.widgets = {};
            state.layout.widgets[wId] = true;

            const targetSectionId = this.activeAddWidgetSectionId || this.activeConfigSectionId;
            this.closeAddWidgetModal();

            // NEW: If configurable, immediately open its configuration modal!
            const configurableTypes = ['custom-text', 'custom-metric', 'custom-progress', 'custom-counter', 'custom-notes', 'personal-quote', 'trading-rule', 'current-focus'];
            const isConfigurable = configurableTypes.includes(widgetType);
            if (isConfigurable && targetSectionId) {
                this.openConfigWidgetModal(targetSectionId, wId);
            }
        },

        activeConfigSectionId: null,
        tempConfigWidgets: [],

        openConfigSectionModal: function(sectionId) {
            this.isActiveModalDirty = false;
            console.log("openConfigSectionModal called with sectionId:", sectionId);
            const sec = state.layout.sections.find(s => s.id === sectionId);
            if (!sec) {
                printConsoleError("Section not found in layout state for ID: " + sectionId);
                console.error("Section not found in layout state for ID:", sectionId);
                return;
            }

            this.activeConfigSectionId = sectionId;
            this.tempConfigWidgets = JSON.parse(JSON.stringify(sec.widgets || []));

            const modal = document.getElementById('config-section-modal');
            if (!modal) {
                console.error("config-section-modal element not found in DOM");
                return;
            }

            document.getElementById('config-section-id-field').value = sectionId;
            document.getElementById('config-section-name').value = sec.label || "";
            document.getElementById('config-section-description').value = sec.description || "";
            document.getElementById('config-section-visible').checked = sec.visible !== false;

            // Render delete button container in footer
            const deleteContainer = document.getElementById('config-section-delete-container');
            if (deleteContainer) {
                deleteContainer.innerHTML = sec.isCustom ? `
                    <button type="button" class="btn btn-danger" onclick="app.deleteSectionFromConfig('${sec.id}')" style="display:flex; align-items:center; gap:4px;">
                        <span class="material-symbols-outlined" style="font-size:16px;">delete</span> Delete Section
                    </button>
                ` : "";
            }

            this.renderConfigSectionWidgets();

            modal.classList.remove('hidden');
            this.openOverlay('config-section-modal', () => this.closeConfigSectionModal());
        },

        reallyCloseConfigSectionModal: function() {
            const modal = document.getElementById('config-section-modal');
            if (modal) modal.classList.add('hidden');
            this.activeConfigSectionId = null;
            this.tempConfigWidgets = [];
            this.closeOverlay('config-section-modal');
        },

        closeConfigSectionModal: function() {
            if (this.isActiveModalDirty) {
                this.showUnsavedChangesPrompt(
                    () => {
                        const form = document.getElementById('config-section-form');
                        if (form.reportValidity()) {
                            form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
                        }
                    },
                    () => {
                        this.isActiveModalDirty = false;
                        this.reallyCloseConfigSectionModal();
                    }
                );
                return;
            }
            this.reallyCloseConfigSectionModal();
        },

        closeConfigSectionModalOnOverlay: function(e) {
            // DO NOTHING
        },

        getWidgetHumanName: function(wId, type) {
            const names = {
                'metric-total-pl': 'Total P&L Card',
                'metric-win-rate': 'Win Rate Card',
                'metric-total-trades': 'Total Trades Card',
                'metric-best-day': 'Best Day Card',
                'metric-worst-day': 'Worst Day Card',
                'metric-avg-win': 'Average Win Card',
                'metric-avg-loss': 'Average Loss Card',
                'metric-monthly-progress': 'Monthly Target Progress Card',
                'chart-equity': 'Equity Curve Chart',
                'chart-target': 'Monthly Target Progress Ring',
                'chart-pnl-dist': 'Profit vs Loss Volume Bar',
                'chart-strategy': 'Strategy Performance Chart',
                'chart-mistakes': 'Mistakes Analysis Card',
                'chart-streaks': 'Streaks Details Bar',
                'chart-monthly-perf': 'Monthly Performance Bar Chart',
                'chart-win-rate-trend': 'Win Rate Trend Chart',
                'widget-goals-wrapper': 'Mission Objectives Wrapper',
                'goals-wrapper': 'Mission Objectives Wrapper',
                'widget-corner-grid': 'Trader\'s Corner Card Grid',
                'corner-grid': 'Trader\'s Corner Card Grid',
                'widget-recent-trades': 'Recent Trades Overview',
                'recent-trades': 'Recent Trades Overview',
                'personal-quote': 'Personal Quote Widget',
                'trading-rule': 'Trading Rule Widget',
                'current-focus': 'Current Focus Widget',
                'custom-text': 'Custom Text Widget',
                'custom-metric': 'Custom Metric Widget',
                'custom-progress': 'Custom Progress Bar',
                'custom-notes': 'Custom Notes Pad',
                'custom-counter': 'Custom Counter'
            };
            return names[wId] || names[type] || wId || "Custom Widget";
        },

        renderConfigSectionWidgets: function() {
            const container = document.getElementById('config-section-widgets-list');
            if (!container) return;

            container.innerHTML = "";
            const widgets = this.tempConfigWidgets || [];

            if (widgets.length === 0) {
                container.innerHTML = `<p class="text-xs opacity-40 italic" style="padding: 10px 0; text-align:center;">No widgets in this section.</p>`;
                return;
            }

            widgets.forEach((w, idx) => {
                const item = document.createElement('div');
                item.className = "column-config-item";
                
                const reorderHTML = `
                    <button type="button" class="column-btn" onclick="app.moveWidgetInConfig(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} title="Move Up">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_up</span>
                    </button>
                    <button type="button" class="column-btn" onclick="app.moveWidgetInConfig(${idx}, 1)" ${idx === widgets.length - 1 ? 'disabled' : ''} title="Move Down">
                        <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_down</span>
                    </button>
                `;

                const configurableTypes = ['custom-text', 'custom-metric', 'custom-progress', 'custom-counter', 'custom-notes', 'personal-quote', 'trading-rule', 'current-focus'];
                const isConfigurable = configurableTypes.includes(w.type) || w.id.startsWith('custom-');

                const editBtn = isConfigurable ? `
                    <button type="button" class="column-btn" onclick="app.openConfigWidgetModal('${this.activeConfigSectionId}', '${w.id}')" title="Configure Widget Settings">
                        <span class="material-symbols-outlined" style="font-size:16px;">settings</span>
                    </button>
                ` : "";

                const deleteBtn = w.id === 'metric-total-pl' ? "" : `
                    <button type="button" class="column-btn delete-col" onclick="app.removeWidgetFromConfig(${idx})" title="Remove Widget">
                        <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                    </button>
                `;

                item.innerHTML = `
                    <div class="column-config-actions">${reorderHTML}</div>
                    <span class="column-label">${this.getWidgetHumanName(w.id, w.type)}</span>
                    <div class="column-config-actions">
                        ${editBtn}
                        <button type="button" class="column-btn ${w.visible !== false ? 'active' : ''}" onclick="app.toggleWidgetVisibilityInConfig(${idx})" title="${w.visible !== false ? 'Hide Widget' : 'Show Widget'}">
                            <span class="material-symbols-outlined" style="font-size:16px;">${w.visible !== false ? 'visibility' : 'visibility_off'}</span>
                        </button>
                        ${deleteBtn}
                    </div>
                `;
                container.appendChild(item);
            });
        },

        moveWidgetInConfig: function(idx, offset) {
            const targetIdx = idx + offset;
            if (targetIdx < 0 || targetIdx >= this.tempConfigWidgets.length) return;

            const temp = this.tempConfigWidgets[idx];
            this.tempConfigWidgets[idx] = this.tempConfigWidgets[targetIdx];
            this.tempConfigWidgets[targetIdx] = temp;

            this.isActiveModalDirty = true;
            this.renderConfigSectionWidgets();
        },

        toggleWidgetVisibilityInConfig: function(idx) {
            const w = this.tempConfigWidgets[idx];
            if (w) {
                if (w.id === 'metric-total-pl') {
                    this.openAlertModal("Visibility Restricted", "Total P&L card cannot be hidden.", true);
                    return;
                }
                w.visible = w.visible === false ? true : false;
                this.isActiveModalDirty = true;
                this.renderConfigSectionWidgets();
            }
        },

        removeWidgetFromConfig: function(idx) {
            const w = this.tempConfigWidgets[idx];
            if (w && w.id === 'metric-total-pl') return;

            this.tempConfigWidgets.splice(idx, 1);
            this.isActiveModalDirty = true;
            this.renderConfigSectionWidgets();
        },

        openAddWidgetToSectionModalFromConfig: function() {
            this.activeAddWidgetSectionId = this.activeConfigSectionId;
            const modal = document.getElementById('add-widget-modal');
            if (modal) {
                modal.classList.remove('hidden');
                this.openOverlay('add-widget-modal', () => this.closeAddWidgetModal());
            }
        },

        deleteSectionFromConfig: function(sectionId) {
            this.openConfirmModal(
                "Delete Custom Section",
                "Are you sure you want to delete this custom section?",
                () => {
                    state.layout.sections = state.layout.sections.filter(s => s.id !== sectionId);
                    this.saveState();
                    this.closeConfigSectionModal();
                    this.renderSettingsLayoutSectionsList();
                    this.applyLayout();
                }
            );
        },

        deleteSection: function(sectionId) {
            this.deleteSectionFromConfig(sectionId);
        },

        handleConfigSectionSubmit: function(e) {
            e.preventDefault();
            const sectionId = this.activeConfigSectionId;
            const sec = state.layout.sections.find(s => s.id === sectionId);
            if (!sec) return;

            sec.label = document.getElementById('config-section-name').value.trim();
            sec.description = document.getElementById('config-section-description').value.trim();
            sec.visible = document.getElementById('config-section-visible').checked;
            sec.widgets = JSON.parse(JSON.stringify(this.tempConfigWidgets));

            // Sync global visibility setting for widgets
            if (!state.layout.widgets) state.layout.widgets = {};
            sec.widgets.forEach(w => {
                state.layout.widgets[w.id] = w.visible !== false;
            });

            this.isActiveModalDirty = false;
            this.saveState();
            this.applyLayout();
            this.renderSettingsLayoutSectionsList();
            this.renderAll();
            this.closeConfigSectionModal();
        },

        toggleSectionCollapse: function(sectionId) {
            const sec = state.layout.sections.find(s => s.id === sectionId);
            if (sec) {
                sec.collapsed = !sec.collapsed;
                this.saveState();
                this.applyLayout();
            }
        },

        // --- Backup Migration Logic ---
        exportState: function() {
            const dataStr = JSON.stringify(state, null, 2);
            const dataUri = 'data:application/json;charset=utf-8,'+ encodeURIComponent(dataStr);

            const exportFileDefaultName = `trading_journal_backup_${new Date().toISOString().slice(0,10)}.json`;

            const linkElement = document.createElement('a');
            linkElement.setAttribute('href', dataUri);
            linkElement.setAttribute('download', exportFileDefaultName);
            linkElement.click();
        },

        importState: function(e) {
            const fileReader = new FileReader();
            const file = e.target.files[0];
            if (!file) return;

            fileReader.onload = (event) => {
                try {
                    const parsed = JSON.parse(event.target.result);
                    
                    // Simple format validator
                    if (parsed.trades && Array.isArray(parsed.trades) && parsed.columns) {
                        state.trades = parsed.trades.map(t => {
                            t.id = ensureUserScopedUUID(t.id, currentUser.id);
                            return t;
                        });
                        state.columns = parsed.columns.map(col => {
                            if (col.isCustom) {
                                col.id = ensureUserScopedUUID(col.id, currentUser.id);
                            }
                            return col;
                        });
                        if (parsed.hero) state.hero = parsed.hero;
                        if (parsed.goals) state.goals = parsed.goals;
                        if (parsed.corner) state.corner = parsed.corner;
                        if (parsed.layout) {
                            state.layout = parsed.layout;
                            if (state.layout.sections) {
                                state.layout.sections.forEach(sec => {
                                    sec.id = ensureUserScopedUUID(sec.id, currentUser.id);
                                    if (sec.widgets) {
                                        sec.widgets.forEach(w => {
                                            w.id = ensureUserScopedUUID(w.id, currentUser.id);
                                        });
                                    }
                                });
                            }
                        }
                        if (parsed.appSettings) state.appSettings = parsed.appSettings;
                        if (parsed.mistakes) state.mistakes = parsed.mistakes;
                        if (parsed.setupRatings) state.setupRatings = parsed.setupRatings;
                        if (parsed.psychCards) {
                            state.psychCards = parsed.psychCards.map(c => {
                                c.id = ensureUserScopedUUID(c.id, currentUser.id);
                                return c;
                            });
                        }

                        this.saveState(true);
                        this.initHeroAndCornerUI();
                        this.renderAll();
                        this.openAlertModal("Backup Restored", "Backup database restored successfully.", false);
                        // Reset input
                        document.getElementById('settings-import-file').value = "";
                    } else {
                        this.openAlertModal("Restore Failed", "Invalid backup file. Missing required database schemas.", true);
                    }
                } catch (err) {
                    this.openAlertModal("Parsing Error", "Error parsing JSON file. Check if file is corrupted.", true);
                    console.error(err);
                }
            };
            fileReader.readAsText(file);
        },

        // --- Clear Database Confirmation ---
        openClearDataModal: function() {
            const modal = document.getElementById('clear-data-modal');
            if (modal) {
                modal.classList.remove('hidden');
                document.getElementById('clear-confirm-input').focus();
                this.openOverlay('clear-data-modal', () => this.closeClearDataModal());
            }
        },

        closeClearDataModal: function() {
            const modal = document.getElementById('clear-data-modal');
            if (modal) {
                modal.classList.add('hidden');
                document.getElementById('clear-confirm-input').value = "";
            }
            this.closeOverlay('clear-data-modal');
        },

        closeClearDataModalOnOverlay: function(e) {
            // DO NOTHING
        },

        handleClearDataSubmit: async function(e) {
            e.preventDefault();
            const input = document.getElementById('clear-confirm-input').value.trim();

            if (input === "DELETE") {
                if (!currentUser) return;
                const userId = currentUser.id;
                const btn = e.target.querySelector('button[type="submit"]');
                const origHtml = btn ? btn.innerHTML : "";
                if (btn) btn.innerHTML = "Deleting...";

                try {
                    await Promise.all([
                        supabaseClient.from('trades').delete().eq('user_id', userId),
                        supabaseClient.from('app_settings').delete().eq('user_id', userId),
                        supabaseClient.from('goals').delete().eq('user_id', userId),
                        supabaseClient.from('psychology_cards').delete().eq('user_id', userId),
                        supabaseClient.from('dashboard_widgets').delete().eq('user_id', userId),
                        supabaseClient.from('dashboard_sections').delete().eq('user_id', userId),
                        supabaseClient.from('custom_fields').delete().eq('user_id', userId),
                        supabaseClient.from('custom_ratings').delete().eq('user_id', userId),
                        supabaseClient.from('custom_mistakes').delete().eq('user_id', userId)
                    ]);
                    
                    state.trades = [];
                    state.columns = JSON.parse(JSON.stringify(DEFAULT_COLUMNS));
                    state.goals = {
                        target: 10000,
                        challenge: "No revenge trades this month.",
                        list: [
                            { id: 'goal-1', text: "No revenge trades this month." },
                            { id: 'goal-2', text: "Maximum 2 trades per day." },
                            { id: 'goal-3', text: "Follow stop loss on every trade." }
                        ]
                    };
                    state.psychCards = [
                        { id: 'psych-1', text: "The market pays for discipline, not for activity." },
                        { id: 'psych-2', text: "Never risk more than 1% per trade. Zero exceptions." },
                        { id: 'psych-3', text: "Patience over impulse." }
                    ];
                    state.appSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
                    state.mistakes = [...DEFAULT_MISTAKES];
                    state.setupRatings = [...DEFAULT_RATINGS];
                    state.layout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));

                    await this.seedNewUserData(userId);
                    await this.loadStateFromSupabase();
                    
                    this.initHeroAndCornerUI();
                    this.closeClearDataModal();
                    this.renderAll();
                    this.openAlertModal("Database Cleared", "Database cleared completely.", false);
                } catch (err) {
                    console.error("Clear database failed:", err);
                    this.openAlertModal("Error", "Failed to clear database.", true);
                } finally {
                    if (btn) btn.innerHTML = origHtml;
                }
            } else {
                this.openAlertModal("Invalid Confirmation", "Invalid confirmation. Type 'DELETE' to confirm deletion.", true);
            }
        },

        // --- Demo Data Trigger ---
        seedDemoData: function() {
            this.restoreDemoData();
        },

        restoreDemoData: function() {
            this.openConfirmModal(
                "Restore Demo Data?",
                "This will replace your current workspace with the default sample workspace.",
                async () => {
                    const template = JSON.parse(JSON.stringify(demoWorkspaceTemplate));
                    state.trades = template.trades;
                    state.columns = template.columns;
                    state.goals = template.goals;
                    state.corner = template.corner;
                    state.psychCards = template.psychCards;
                    state.appSettings = template.appSettings;
                    state.mistakes = template.mistakes;
                    state.setupRatings = template.setupRatings;
                    state.layout = template.layout;

                    const loader = document.createElement('div');
                    loader.style = 'position:fixed; inset:0; z-index:9998; background:rgba(0,0,0,0.8); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px;';
                    loader.innerHTML = `
                        <span class="material-symbols-outlined" style="font-size:48px; color:var(--color-accent-purple); animation: spin 1s linear infinite;">insights</span>
                        <span style="font-family:var(--font-body); font-size:14px; opacity:0.8; color:white;">Restoring Demo Workspace...</span>
                    `;
                    document.body.appendChild(loader);

                    try {
                        if (!currentUser) return;
                        const userId = currentUser.id;
                        await supabaseClient.from('trades').delete().eq('user_id', userId);
                        await this.syncStateToSupabase(true);
                        
                        this.applyTheme(state.appSettings.theme || 'dark-aurora');
                        this.initVantaHeader();
                        this.initHeroAndCornerUI();
                        
                        const activePage = document.querySelector('.page-view:not(.hidden)');
                        if (activePage && activePage.id === 'page-settings') {
                            this.initSettingsPage();
                        }

                        this.renderAll();
                        this.openAlertModal("Success", "Demo workspace restored successfully.", false);
                    } catch (err) {
                        console.error("Demo restore failed:", err);
                        this.openAlertModal("Error", "Failed to restore demo workspace.", true);
                    } finally {
                        loader.remove();
                    }
                },
                "Restore Demo Data",
                true
            );
        },

        // --- Helper Formatting Utilities ---
        formatCurrency: function(value) {
            const num = parseFloat(value || 0);
            const currencyCode = state.appSettings.currency || 'INR';
            const currencyLocales = {
                'INR': 'en-IN',
                'USD': 'en-US',
                'EUR': 'de-DE',
                'GBP': 'en-GB'
            };
            const locale = currencyLocales[currencyCode] || 'en-US';
            try {
                return new Intl.NumberFormat(locale, {
                    style: 'currency',
                    currency: currencyCode,
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                }).format(num);
            } catch (e) {
                const symbols = { 'INR': '₹', 'USD': '$', 'EUR': '€', 'GBP': '£' };
                const sym = symbols[currencyCode] || '₹';
                return `${sym}${num.toFixed(2)}`;
            }
        },

        formatCurrencyShort: function(value) {
            const num = parseFloat(value || 0);
            const abs = Math.abs(num);
            const currencyCode = state.appSettings.currency || 'INR';
            const symbols = { 'INR': '₹', 'USD': '$', 'EUR': '€', 'GBP': '£' };
            const sym = symbols[currencyCode] || '₹';
            const sign = num < 0 ? '-' : '';
            
            let formattedVal = "";
            if (abs >= 1.0e6) {
                formattedVal = (abs / 1.0e6).toFixed(1) + "M";
            } else if (abs >= 1.0e3) {
                formattedVal = (abs / 1.0e3).toFixed(1) + "k";
            } else {
                formattedVal = abs.toFixed(0);
            }
            return `${sign}${sym}${formattedVal}`;
        },

        escapeHtml: function(text) {
            if (!text) return "";
            return text
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;")
                .replace(/'/g, "&#039;");
        },

        updateCurrencyLabels: function() {
            const currencyCode = state.appSettings.currency || 'INR';
            const symbols = { 'INR': '₹', 'USD': '$', 'EUR': '€', 'GBP': '£' };
            const sym = symbols[currencyCode] || '₹';
            
            // 1. Update form labels in record trade modal
            const plLabel = document.querySelector('label[for="field-pl"]');
            if (plLabel) plLabel.innerHTML = `P&amp;L (${sym})`;
            
            const capLabel = document.querySelector('label[for="field-capital"]');
            if (capLabel) capLabel.innerHTML = `Capital (${sym})`;

            // 2. Update currency symbol in goals section
            const currencySymEls = document.querySelectorAll('.currency-symbol');
            currencySymEls.forEach(el => el.textContent = sym);

            // 3. Update charts axis labels / legends
            const plLegend = document.querySelector('.analytics-actions span');
            if (plLegend) plLegend.textContent = `Cumulative P&L (${sym})`;

            // 4. Update settings labels
            const settingsTargetLabel = document.querySelector('label[for="settings-goal-target"]');
            if (settingsTargetLabel) settingsTargetLabel.textContent = `Monthly Profit Target (${sym})`;
        },

        scrollToSection: function(id) {
            const el = document.getElementById(id);
            if (el) el.scrollIntoView({ behavior: 'smooth' });
        },

        scrollToTop: function() {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        },

        // --- Customizer features simplified (drag-and-drop removed) ---

        // --- Custom Widget CRUD Handlers ---
        saveCustomNotes: function(textareaEl) {
            const notesContent = textareaEl.value;
            const widgetContainer = textareaEl.closest('[data-widget-id]');
            if (!widgetContainer) return;
            const wId = widgetContainer.getAttribute('data-widget-id');

            for (const sec of state.layout.sections) {
                if (!sec.widgets) continue;
                const wObj = sec.widgets.find(w => w.id === wId);
                if (wObj) {
                    if (!wObj.settings) wObj.settings = {};
                    wObj.settings.notesContent = notesContent;
                    break;
                }
            }
            this.saveState();
        },

        incrementCustomCounter: function(btnEl) {
            const widgetContainer = btnEl.closest('[data-widget-id]');
            if (!widgetContainer) return;
            const wId = widgetContainer.getAttribute('data-widget-id');

            let foundWidget = null;
            for (const sec of state.layout.sections) {
                if (!sec.widgets) continue;
                const wObj = sec.widgets.find(w => w.id === wId);
                if (wObj) {
                    foundWidget = wObj;
                    break;
                }
            }
            if (foundWidget) {
                if (!foundWidget.settings) foundWidget.settings = {};
                let currentVal = parseInt(foundWidget.settings.value) || 0;
                currentVal += 1;
                foundWidget.settings.value = currentVal;
                this.saveState();

                // Update UI directly
                const valEl = widgetContainer.querySelector('#custom-counter-val');
                if (valEl) {
                    valEl.textContent = currentVal;
                } else {
                    this.applyLayout();
                }
            }
        },

        removeWidgetFromSection: function(sectionId, widgetId) {
            const sec = state.layout.sections.find(s => s.id === sectionId);
            if (sec && sec.widgets) {
                sec.widgets = sec.widgets.filter(w => w.id !== widgetId);
                this.saveState();
                this.applyLayout();
                this.renderAll();
            }
        },

        // --- Psychology Text Cards System ---
        togglePsychMode: function() {
            state.psychEditMode = !state.psychEditMode;
            
            const btn = document.getElementById('btn-toggle-psych-mode');
            const addBtn = document.getElementById('btn-add-psych-card');
            
            if (btn) {
                if (state.psychEditMode) {
                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:18px; margin-right: 4px;">visibility</span> View Mode`;
                    btn.classList.remove('btn-secondary');
                    btn.classList.add('btn-primary');
                } else {
                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:18px; margin-right: 4px;">edit</span> Edit Mode`;
                    btn.classList.remove('btn-primary');
                    btn.classList.add('btn-secondary');
                    // Exit edit mode, flush immediately
                    this.saveState(true);
                }
            }
            if (addBtn) {
                if (state.psychEditMode) {
                    addBtn.classList.remove('hidden');
                } else {
                    addBtn.classList.add('hidden');
                }
            }
            this.renderPsychCards();
        },

        duplicatePsychCard: function(id) {
            if (!state.psychCards) return;
            const idx = state.psychCards.findIndex(c => c.id === id);
            if (idx === -1) return;
            
            const cardToClone = state.psychCards[idx];
            const newId = generateUUID();
            const clonedCard = {
                id: newId,
                text: cardToClone.text
            };
            
            state.psychCards.splice(idx + 1, 0, clonedCard);
            this.saveState();
            this.renderPsychCards();
            this.initHeroAndCornerUI();
        },

        renderPsychCards: function() {
            const container = document.getElementById('psych-cards-container');
            if (!container) return;
            container.innerHTML = "";

            const cards = state.psychCards || [];

            if (!state.psychEditMode) {
                // View Mode
                cards.forEach((card, idx) => {
                    const cardEl = document.createElement('div');
                    cardEl.className = "corner-card psych-sticky-note view-mode";
                    cardEl.setAttribute('data-card-id', card.id);
                    cardEl.style.cssText = "padding:16px; min-height:120px;";

                    cardEl.innerHTML = `
                        <div class="corner-card-header" style="margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
                            <span class="corner-card-label" style="font-size:11px; font-weight:600; letter-spacing:0.05em; color:var(--color-accent-purple); text-transform:uppercase;">Mantra / Rule #${idx + 1}</span>
                        </div>
                        <div class="corner-text-display" style="font-size:13px; line-height:1.5; color:var(--color-primary-text); white-space:pre-wrap; word-break:break-word; opacity:0.95;">${this.escapeHtml(card.text || "Empty rule/mantra. Click Edit Mode to fill.")}</div>
                    `;
                    container.appendChild(cardEl);
                });
            } else {
                // Edit Mode
                cards.forEach((card, idx) => {
                    const cardEl = document.createElement('div');
                    cardEl.className = "corner-card psych-sticky-note";
                    cardEl.setAttribute('data-card-id', card.id);

                    cardEl.innerHTML = `
                        <div class="corner-card-header">
                            <span class="corner-card-label">Mantra / Rule #${idx + 1}</span>
                            <div class="psych-card-actions" style="display:flex; align-items:center; gap:4px;">
                                <button class="btn-icon" onclick="app.movePsychCard('${card.id}', -1)" ${idx === 0 ? 'disabled' : ''} style="padding:4px;" title="Move Left">
                                    <span class="material-symbols-outlined" style="font-size:16px;">arrow_back</span>
                                </button>
                                <button class="btn-icon" onclick="app.movePsychCard('${card.id}', 1)" ${idx === cards.length - 1 ? 'disabled' : ''} style="padding:4px;" title="Move Right">
                                    <span class="material-symbols-outlined" style="font-size:16px;">arrow_forward</span>
                                </button>
                                <button class="btn-icon" onclick="app.duplicatePsychCard('${card.id}')" style="padding:4px;" title="Duplicate Card">
                                    <span class="material-symbols-outlined" style="font-size:16px;">content_copy</span>
                                </button>
                                <button class="btn-icon delete-btn" onclick="app.deletePsychCard('${card.id}')" style="padding:4px;" title="Delete Card">
                                    <span class="material-symbols-outlined text-loss" style="font-size:16px;">delete</span>
                                </button>
                            </div>
                        </div>
                        <textarea class="corner-textarea" oninput="app.updatePsychCardText('${card.id}', this.value)" placeholder="Write your mantra or rule here..." style="min-height:90px; height:auto;">${card.text}</textarea>
                    `;
                    container.appendChild(cardEl);

                    const textarea = cardEl.querySelector('textarea');
                    if (textarea) {
                        textarea.style.height = 'auto';
                        textarea.style.height = textarea.scrollHeight + 'px';
                        // Auto resize on typing
                        textarea.addEventListener('input', function() {
                            this.style.height = 'auto';
                            this.style.height = this.scrollHeight + 'px';
                        });
                    }
                });
            }
        },

        addPsychCard: function() {
            if (!state.psychCards) state.psychCards = [];
            const newId = generateUUID();
            state.psychCards.push({ id: newId, text: "" });
            this.saveState();
            this.renderPsychCards();
            this.initHeroAndCornerUI();
        },

        updatePsychCardText: function(id, val) {
            if (!state.psychCards) return;
            const card = state.psychCards.find(c => c.id === id);
            if (card) {
                card.text = val;
                this.saveState();
                this.initHeroAndCornerUI();
            }
        },

        deletePsychCard: function(id) {
            if (!state.psychCards) return;
            state.psychCards = state.psychCards.filter(c => c.id !== id);
            this.saveState();
            this.renderPsychCards();
            this.initHeroAndCornerUI();
        },

        movePsychCard: function(id, direction) {
            if (!state.psychCards) return;
            const idx = state.psychCards.findIndex(c => c.id === id);
            if (idx === -1) return;
            const targetIdx = idx + direction;
            if (targetIdx < 0 || targetIdx >= state.psychCards.length) return;

            const temp = state.psychCards[idx];
            state.psychCards[idx] = state.psychCards[targetIdx];
            state.psychCards[targetIdx] = temp;

            this.saveState();
            this.renderPsychCards();
            this.initHeroAndCornerUI();
        },

        // --- Goals CRUD System ---
        toggleGoalsMode: function() {
            state.goalsEditMode = !state.goalsEditMode;
            
            const btn = document.getElementById('btn-toggle-goals-mode');
            const addBtn = document.getElementById('btn-add-goal');
            
            if (btn) {
                if (state.goalsEditMode) {
                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px; margin-right: 4px;">visibility</span> View Mode`;
                    btn.classList.remove('btn-secondary');
                    btn.classList.add('btn-primary');
                } else {
                    btn.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px; margin-right: 4px;">edit</span> Edit Mode`;
                    btn.classList.remove('btn-primary');
                    btn.classList.add('btn-secondary');
                    // Exit edit mode, flush immediately
                    this.saveState(true);
                }
            }
            if (addBtn) {
                if (state.goalsEditMode) {
                    addBtn.classList.remove('hidden');
                } else {
                    addBtn.classList.add('hidden');
                }
            }

            const targetEditGroup = document.getElementById('goals-page-target-edit-group');
            if (targetEditGroup) {
                if (state.goalsEditMode) {
                    targetEditGroup.classList.remove('hidden');
                } else {
                    targetEditGroup.classList.add('hidden');
                }
            }
            
            const targetInput = document.getElementById('goals-page-target-input');
            if (targetInput) {
                targetInput.value = state.goals.target || 10000;
            }

            this.renderGoalsList();
        },

        renderGoalsList: function() {
            const container = document.getElementById('goals-list-container');
            if (!container) return;
            container.innerHTML = "";

            const goals = state.goals.list || [];

            // Force update progress details on Goals page
            const now = new Date();
            const currentYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            const monthlyPL = state.trades
                .filter(t => t.date.startsWith(currentYearMonth))
                .reduce((sum, t) => sum + parseFloat(t.pl || 0), 0);
            const target = state.goals.target || 10000;
            const targetPct = target > 0 ? Math.round((monthlyPL / target) * 100) : 0;

            const progressVal = document.getElementById('goals-page-progress-val');
            if (progressVal) {
                progressVal.textContent = `${this.formatCurrency(monthlyPL)} / ${this.formatCurrency(target)}`;
            }
            const progressPct = document.getElementById('goals-page-progress-pct');
            if (progressPct) {
                progressPct.textContent = `${targetPct}%`;
            }
            const progressBar = document.getElementById('goals-page-progress-bar');
            if (progressBar) {
                const boundedPct = Math.min(100, Math.max(0, targetPct));
                progressBar.style.width = `${boundedPct}%`;
            }

            if (!state.goalsEditMode) {
                // View Mode - Render clean cards with only text content
                const activeGoals = goals.filter(g => g.text && g.text.trim() !== "");
                if (activeGoals.length === 0) {
                    container.innerHTML = `<p class="text-xs opacity-40 italic" style="padding: 10px 0;">No active psychological objectives. Click Edit Mode to add one.</p>`;
                    return;
                }

                activeGoals.forEach((goal) => {
                    const cardEl = document.createElement('div');
                    cardEl.className = "goal-card-row view-mode";
                    cardEl.innerHTML = `
                        <div class="goal-card-text">${this.escapeHtml(goal.text)}</div>
                    `;
                    container.appendChild(cardEl);
                });
            } else {
                // Edit Mode
                if (goals.length === 0) {
                    container.innerHTML = `<p class="text-xs opacity-40 italic" style="padding: 10px 0;">No active psychological objectives. Click Add Objective to create one.</p>`;
                    return;
                }

                goals.forEach((goal, idx) => {
                    const rowEl = document.createElement('div');
                    rowEl.className = "goal-card-row";

                    rowEl.innerHTML = `
                        <div style="flex:1; display:flex; flex-direction:column; gap:4px;">
                            <textarea class="goal-text-input" oninput="app.updateGoalText('${goal.id}', this.value)" placeholder="Write your objective...">${goal.text}</textarea>
                        </div>
                        <div class="goal-row-actions">
                            <button class="btn-icon" onclick="app.moveGoal('${goal.id}', -1)" ${idx === 0 ? 'disabled' : ''} title="Move Up">
                                <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_up</span>
                            </button>
                            <button class="btn-icon" onclick="app.moveGoal('${goal.id}', 1)" ${idx === goals.length - 1 ? 'disabled' : ''} title="Move Down">
                                <span class="material-symbols-outlined" style="font-size:16px;">keyboard_arrow_down</span>
                            </button>
                            <button class="btn-icon delete-btn" onclick="app.deleteGoal('${goal.id}')" title="Delete Goal">
                                <span class="material-symbols-outlined text-loss" style="font-size:16px;">delete</span>
                            </button>
                        </div>
                    `;
                    container.appendChild(rowEl);

                    const textarea = rowEl.querySelector('textarea');
                    if (textarea) {
                        textarea.style.height = 'auto';
                        textarea.style.height = textarea.scrollHeight + 'px';
                        textarea.addEventListener('input', function() {
                            this.style.height = 'auto';
                            this.style.height = this.scrollHeight + 'px';
                        });
                        textarea.addEventListener('focus', () => {
                            rowEl.style.borderColor = 'var(--color-border-hover)';
                        });
                        textarea.addEventListener('blur', () => {
                            rowEl.style.borderColor = '';
                        });
                    }
                });
            }
        },

        addGoal: function() {
            if (!state.goals.list) state.goals.list = [];
            const newId = 'goal-' + Date.now() + '-' + Math.random().toString(36).substr(2, 5);
            state.goals.list.push({ id: newId, text: "" });
            this.saveState();
            this.renderGoalsList();
            this.initHeroAndCornerUI();
        },

        updateGoalText: function(id, val) {
            if (!state.goals.list) return;
            const goal = state.goals.list.find(g => g.id === id);
            if (goal) {
                goal.text = val;
                this.saveState();
                this.initHeroAndCornerUI();
            }
        },

        deleteGoal: function(id) {
            if (!state.goals.list) return;
            state.goals.list = state.goals.list.filter(g => g.id !== id);
            this.saveState();
            this.renderGoalsList();
            this.initHeroAndCornerUI();
        },

        moveGoal: function(id, direction) {
            if (!state.goals.list) return;
            const idx = state.goals.list.findIndex(g => g.id === id);
            if (idx === -1) return;
            const targetIdx = idx + direction;
            if (targetIdx < 0 || targetIdx >= state.goals.list.length) return;

            const temp = state.goals.list[idx];
            state.goals.list[idx] = state.goals.list[targetIdx];
            state.goals.list[targetIdx] = temp;

            this.saveState();
            this.renderGoalsList();
            this.initHeroAndCornerUI();
        },

        // --- Mobile Filters Modal Handlers ---
        openMobileFiltersModal: function() {
            const dropdowns = document.getElementById('filter-dropdowns-container');
            const modalBody = document.getElementById('mobile-filters-modal-body');
            const modal = document.getElementById('mobile-filters-modal');
            if (dropdowns && modalBody && modal) {
                modalBody.appendChild(dropdowns);
                modal.classList.remove('hidden');
                this.openOverlay('mobile-filters-modal', () => this.closeMobileFiltersModal());
            }
        },

        closeMobileFiltersModal: function() {
            const dropdowns = document.getElementById('filter-dropdowns-container');
            const originalParent = document.querySelector('.journal-filter-panel');
            const modal = document.getElementById('mobile-filters-modal');
            if (dropdowns && originalParent && modal) {
                originalParent.appendChild(dropdowns);
                modal.classList.add('hidden');
                this.closeOverlay('mobile-filters-modal');
            }
        },

        closeMobileFiltersModalOnOverlay: function(e) {
            // DO NOTHING
        },

        applyMobileFilters: function() {
            this.triggerFilters();
            this.closeMobileFiltersModal();
        },

        resetMobileFilters: function() {
            this.clearFilters();
            this.closeMobileFiltersModal();
        },

        // --- Drag events unbinder removed ---

        setupEventListeners: function() {
            const self = this;

            // Automatically set ROE and P&L to 0 when Neutral is selected
            document.addEventListener('change', (e) => {
                if (e.target.name === 'mobile-trade-result' && e.target.value === 'neutral') {
                    const roeField = document.getElementById('field-roe');
                    const plField = document.getElementById('field-pl');
                    if (roeField) roeField.value = '0';
                    if (plField) plField.value = '0';
                    self.isActiveModalDirty = true;
                }
            });

            // Listen to any input/change inside edit forms to mark modal as dirty
            document.addEventListener('input', (e) => {
                if (e.target.closest('#trade-form') || 
                    e.target.closest('#add-column-form') || 
                    e.target.closest('#config-widget-form') || 
                    e.target.closest('#config-section-form') || 
                    e.target.closest('#settings-item-form')) {
                    self.isActiveModalDirty = true;
                }
            });
            document.addEventListener('change', (e) => {
                if (e.target.closest('#trade-form') || 
                    e.target.closest('#add-column-form') || 
                    e.target.closest('#config-widget-form') || 
                    e.target.closest('#config-section-form') || 
                    e.target.closest('#settings-item-form')) {
                    self.isActiveModalDirty = true;
                }
            });

            // Window resize reflow charts with debounce
            // Window resize reflow charts and vanta background with debounce
            let resizeTimeout;
            window.addEventListener('resize', () => {
                clearTimeout(resizeTimeout);
                resizeTimeout = setTimeout(() => {
                    self.drawEquityCurve();
                    self.drawWinRateTrend();
                    self.drawReturnPctCurve();
                    if (self.vantaEffect && typeof self.vantaEffect.resize === 'function') {
                        self.vantaEffect.resize();
                    }
                }, 100);
            });

            // Toggle scroll-to-top button visibility
            const scrollTopBtn = document.getElementById('btn-scroll-top');
            if (scrollTopBtn) {
                window.addEventListener('scroll', () => {
                    if (window.scrollY > 300) {
                        scrollTopBtn.classList.add('visible');
                    } else {
                        scrollTopBtn.classList.remove('visible');
                    }
                });
            }

            // SPA Router and Overlay Routing popstate listener
            window.addEventListener('popstate', (e) => {
                const stateObj = e.state || {};
                const pageId = stateObj.pageId;

                // Close all open overlays when navigating back/forward
                while (openOverlays.length > 0) {
                    const topOverlay = openOverlays[openOverlays.length - 1];
                    if (topOverlay && typeof topOverlay.close === 'function') {
                        topOverlay.close();
                    }
                    // Break loop if the close function didn't remove it (e.g. user cancelled closing due to unsaved changes)
                    if (openOverlays.includes(topOverlay)) {
                        break;
                    }
                }
                document.documentElement.style.overflow = '';
                document.body.style.overflow = '';

                let targetPage = pageId;
                if (!targetPage) {
                    const currentPathName = window.location.pathname;
                    const cleanPathName = currentPathName.length > 1 && currentPathName.endsWith('/') ? currentPathName.slice(0, -1) : currentPathName;
                    targetPage = pathToPageMap[cleanPathName] || 'dashboard';
                }
                if (targetPage) {
                    self.switchPage(targetPage, false);
                }
            });
        }
    };

    // Export to window
    window.app = app;

    // Load app on load
    window.addEventListener('DOMContentLoaded', () => {
        app.init();
    });

})();
