// Constants
const API_URL = 'https://api.binance.com/api/v3/ticker/price?symbol=BTCJPY';
const TAKER_FEE = 0.001; // Binance typical taker fee 0.1% for realism

// DOM Elements
const views = {
    setup: document.getElementById('setup-view'),
    dashboard: document.getElementById('dashboard-view')
};

const forms = {
    setup: document.getElementById('setup-form')
};

const inputs = {
    initialFunds: document.getElementById('initial-funds'),
    threshold: document.getElementById('algorithm-threshold'),
    interval: document.getElementById('update-interval')
};

const display = {
    totalAssets: document.getElementById('total-assets'),
    totalReturns: document.getElementById('total-returns'),
    currentPrice: document.getElementById('current-price'),
    priceChange: document.getElementById('price-change'),
    priceTrendIcon: document.getElementById('price-trend-icon'),
    holdingsJpy: document.getElementById('holdings-jpy'),
    holdingsBtc: document.getElementById('holdings-btc'),
    logBody: document.getElementById('log-body'),
    intervalText: document.getElementById('interval-text')
};

const btns = {
    stop: document.getElementById('stop-btn')
};

// State Elements
let state = {
    isRunning: false,
    intervalId: null,
    updateIntervalMs: 60000,

    // Portfolio
    initialJpy: 0,
    currentJpy: 0,
    currentBtc: 0,

    // Trading
    lastPrice: null,
    currentPrice: null,
    actionThresholdJpy: 5000,
    priceHistory: [],
    averageBuyPrice: 0,

    // Stats
    totalTrades: 0,
};

// Utility function to format currency
const formatJpy = (amount) => {
    return new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' }).format(Math.floor(amount));
};

// Utility function to format BTC
const formatBtc = (amount) => {
    return amount.toFixed(5) + ' BTC';
};

// Get current formatted time
const getCurrentTime = () => {
    const now = new Date();
    return now.toLocaleTimeString('ja-JP', { hour12: false });
};

// Initialize application
function init() {
    forms.setup.addEventListener('submit', startSimulation);
    btns.stop.addEventListener('click', stopSimulation);
}

// Start Trading Simulation
async function startSimulation(e) {
    e.preventDefault();

    // Grab inputs
    state.initialJpy = parseFloat(inputs.initialFunds.value);
    state.currentJpy = state.initialJpy;
    state.currentBtc = 0;
    state.priceHistory = [];
    state.averageBuyPrice = 0;
    state.actionThresholdJpy = parseFloat(inputs.threshold.value);
    state.updateIntervalMs = parseInt(inputs.interval.value);

    // Update interval text in UI
    display.intervalText.textContent = state.updateIntervalMs === 60000 ? '1分更新' : '3秒更新 (テスト用)';

    // Switch views
    views.setup.classList.add('hidden');
    views.setup.classList.remove('active');
    views.dashboard.classList.remove('hidden');
    views.dashboard.classList.add('active');

    // Clear logs
    display.logBody.innerHTML = '';

    state.isRunning = true;

    // Fetch initial price immediately before setting interval
    await tick();

    // Set interval loop
    state.intervalId = setInterval(tick, state.updateIntervalMs);
}

// Stop Trading Simulation
function stopSimulation() {
    state.isRunning = false;
    if (state.intervalId) {
        clearInterval(state.intervalId);
        state.intervalId = null;
    }

    const liveIndicator = document.getElementById('live-indicator');
    liveIndicator.innerHTML = '<span class="dot" style="background:#8b949e"></span> <span class="text-muted">停止中</span>';
    btns.stop.disabled = true;

    addLogEntry('システム停止', state.currentPrice, 'NONE', 'ユーザーにより停止');
}

// Core Loop Tick
async function tick() {
    if (!state.isRunning) return;

    try {
        const response = await fetch(API_URL);
        const data = await response.json();
        const price = parseFloat(data.price);

        processPriceUpdate(price);

    } catch (error) {
        console.error('Error fetching BTC price:', error);

        // Update UI to show error
        display.priceChange.textContent = 'APIエラー (再試行中...)';
        display.priceChange.className = 'stat-change text-danger';
    }
}

// Process new price data
function processPriceUpdate(newPrice) {
    state.lastPrice = state.currentPrice;
    state.currentPrice = newPrice;

    if (!state.priceHistory) state.priceHistory = [];
    state.priceHistory.push(newPrice);
    if (state.priceHistory.length > 60) {
        state.priceHistory.shift(); // Keep last 60 prices for advanced indicators
    }

    updatePriceUI();

    // Need at least 2 data points to calculate momentum
    if (state.lastPrice !== null) {
        executeTradingLogic();
    } else {
        // First tick, just log current state without trading
        updatePortfolioUI();
        addLogEntry(getCurrentTime(), state.currentPrice, 'NONE', '初期データ取得');
    }
}

// Execute algorithm based on momentum, RSI, and fee-awareness
function executeTradingLogic() {
    let action = 'NONE';
    let detail = `待機`;

    // Calculate RSI (Relative Strength Index) 14-period
    const calculateRSI = (period = 14) => {
        if (state.priceHistory.length <= period) return 50;
        let gains = 0;
        let losses = 0;
        for (let i = state.priceHistory.length - period; i < state.priceHistory.length; i++) {
            const diff = state.priceHistory[i] - state.priceHistory[i - 1];
            if (diff > 0) gains += diff;
            else losses -= diff;
        }
        const avgGain = gains / period;
        const avgLoss = losses / period;
        if (avgLoss === 0) return 100; // Only gains
        const rs = avgGain / avgLoss;
        return 100 - (100 / (1 + rs));
    };

    // Calculate SMA (Simple Moving Average)
    const calculateSMA = (period) => {
        if (state.priceHistory.length < period) return state.currentPrice;
        const slice = state.priceHistory.slice(-period);
        return slice.reduce((a, b) => a + b, 0) / period;
    };

    const rsi = calculateRSI(14);
    const sma20 = calculateSMA(20);

    // 1. BUY LOGIC
    if (state.currentJpy > 0) {
        let shouldBuy = false;

        // Condition A: Buying heavily on dips (RSI < 40)
        if (state.priceHistory.length >= 15 && rsi < 40) {
            shouldBuy = true;
            detail = `RSI売られ過ぎ検知 (RSI: ${rsi.toFixed(1)})`;
        }
        // Condition B: SMA Breakout if trending upwards (Threshold user parameter)
        else if (state.priceHistory.length > 5 && (state.currentPrice - sma20) >= state.actionThresholdJpy && rsi < 65) {
            shouldBuy = true;
            detail = `上昇トレンド検知 (SMAブレイク)`;
        } else {
            const remaining = Math.max(0, 15 - state.priceHistory.length);
            detail = remaining > 0
                ? `待機 (データ収集中: 残り${remaining}回)`
                : `待機 (RSI: ${rsi.toFixed(1)})`;
        }

        if (shouldBuy) {
            const btcToBuy = (state.currentJpy * (1 - TAKER_FEE)) / state.currentPrice;
            state.currentBtc += btcToBuy;
            state.currentJpy = 0;
            state.averageBuyPrice = state.currentPrice;
            action = 'BUY';
            state.totalTrades++;
            console.log(`Bought BTC at ${state.currentPrice}`);
        }
    }
    // 2. SELL LOGIC
    else if (state.currentBtc > 0) {
        const currentProfitPercent = (((state.currentPrice / state.averageBuyPrice) - 1) * 100).toFixed(3);

        // Fee coverage minimum: 0.2% round trip.
        // We set 0.25% to ensure a clean net profit after Binance's 0.1% * 2 fees.
        const minProfitPrice = state.averageBuyPrice * 1.0025;
        const stopLoss = state.averageBuyPrice * 0.975; // -2.5% Stop loss to survive volatility

        let shouldSell = false;

        if (state.currentPrice >= minProfitPrice) {
            // We are in profit! Check if we should lock it in
            if (rsi > 70) {
                // Overbought -> take profit
                shouldSell = true;
                detail = `RSI買われ過ぎ利確 (+${currentProfitPercent}%)`;
            } else if (state.currentPrice < sma20 && state.priceHistory.length > 20) {
                // Momentum exhausted -> take profit
                shouldSell = true;
                detail = `トレンド反転利確 (+${currentProfitPercent}%)`;
            } else if (state.currentPrice >= state.averageBuyPrice * 1.01) {
                // 1% profit reached -> take profit
                shouldSell = true;
                detail = `目標利確 (+${currentProfitPercent}%)`;
            } else {
                detail = `利益拡大中 (+${currentProfitPercent}%, RSI: ${rsi.toFixed(1)})`;
            }
        }
        else if (state.currentPrice <= stopLoss) {
            // Stop Loss (損切り)
            shouldSell = true;
            detail = `損切り (${currentProfitPercent}%)`;
        }
        else {
            // Give it time to grow
            detail = `保有中 (損益: ${currentProfitPercent}%, RSI: ${rsi.toFixed(1)})`;
        }

        if (shouldSell) {
            const jpyReceived = (state.currentBtc * state.currentPrice) * (1 - TAKER_FEE);
            state.currentJpy += jpyReceived;
            state.currentBtc = 0;
            action = 'SELL';
            state.totalTrades++;
        }
    }

    // Update display and log
    updatePortfolioUI();
    addLogEntry(getCurrentTime(), state.currentPrice, action, detail);
}

// Update Price indicators in UI
function updatePriceUI() {
    display.currentPrice.textContent = formatJpy(state.currentPrice);

    if (state.lastPrice) {
        const diff = state.currentPrice - state.lastPrice;
        const diffPercent = (diff / state.lastPrice) * 100;

        const sign = diff > 0 ? '+' : '';
        display.priceChange.textContent = `${sign}${formatJpy(diff)} (${sign}${diffPercent.toFixed(3)}%)`;

        if (diff > 0) {
            display.priceChange.className = 'stat-change text-success';
            setLucideIcon('price-trend-icon', 'trending-up');
            document.getElementById('price-trend-icon').parentElement.className = 'stat-icon text-success';
        } else if (diff < 0) {
            display.priceChange.className = 'stat-change text-danger';
            setLucideIcon('price-trend-icon', 'trending-down');
            document.getElementById('price-trend-icon').parentElement.className = 'stat-icon text-danger';
        } else {
            display.priceChange.className = 'stat-change text-muted';
            setLucideIcon('price-trend-icon', 'minus');
            document.getElementById('price-trend-icon').parentElement.className = 'stat-icon text-muted';
        }
    }
}

// Update Portfolio Values in UI
function updatePortfolioUI() {
    const virtualTotal = state.currentJpy + (state.currentBtc * state.currentPrice);

    display.totalAssets.textContent = formatJpy(virtualTotal);
    display.holdingsJpy.textContent = formatJpy(state.currentJpy);
    display.holdingsBtc.textContent = formatBtc(state.currentBtc);

    // Calculate Returns
    const returnVal = virtualTotal - state.initialJpy;
    const returnPercent = (returnVal / state.initialJpy) * 100;

    const sign = returnVal >= 0 ? '+' : '';
    const returnsSpan = display.totalReturns.querySelector('.returns-value');
    returnsSpan.textContent = `収益: ${sign}${formatJpy(returnVal)} (${sign}${returnPercent.toFixed(2)}%)`;

    if (returnVal > 0) {
        display.totalReturns.className = 'stat-change text-success';
    } else if (returnVal < 0) {
        display.totalReturns.className = 'stat-change text-danger';
    } else {
        display.totalReturns.className = 'stat-change text-muted';
    }
}

// Add a row to the log table
function addLogEntry(time, price, action, detail) {
    const tr = document.createElement('tr');
    tr.className = 'log-row-new';

    const virtualTotal = state.currentJpy + (state.currentBtc * state.currentPrice);

    // Determine badge class
    let badgeHtml = '';
    if (action === 'BUY') {
        badgeHtml = `<span class="badge badge-buy"><i data-lucide="arrow-down-right" style="width:14px; height:14px; margin-right:4px;"></i> 買い</span>`;
    } else if (action === 'SELL') {
        badgeHtml = `<span class="badge badge-sell"><i data-lucide="arrow-up-right" style="width:14px; height:14px; margin-right:4px;"></i> 売り</span>`;
    } else {
        badgeHtml = `<span class="badge badge-none"><i data-lucide="minus" style="width:14px; height:14px; margin-right:4px;"></i> 待機</span>`;
    }

    tr.innerHTML = `
        <td>${time}<br><small class="text-muted">${detail}</small></td>
        <td class="price-font">${formatJpy(price)}</td>
        <td>${badgeHtml}</td>
        <td class="price-font">${formatJpy(virtualTotal)}</td>
    `;

    // Remove background animation after it plays
    setTimeout(() => {
        tr.classList.remove('log-row-new');
    }, 1000);

    // Insert at top
    display.logBody.insertBefore(tr, display.logBody.firstChild);

    // Keep log max rows to prevent memory leak
    if (display.logBody.children.length > 100) {
        display.logBody.removeChild(display.logBody.lastChild);
    }

    // Call lucide.createIcons on the new row
    lucide.createIcons({ root: tr });
}

// Helper to reliably change lucide icons dynamically
function setLucideIcon(elementId, iconName) {
    const el = document.getElementById(elementId);
    if (!el || !el.parentNode) return;

    // Lucide replaces the element with an SVG, so we need to recreate the <i> tag
    const newI = document.createElement('i');
    newI.setAttribute('data-lucide', iconName);
    newI.id = elementId;

    const parent = el.parentNode;
    parent.replaceChild(newI, el);

    lucide.createIcons({ root: parent });
}

// Start app
init();
