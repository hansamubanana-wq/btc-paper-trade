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
    fraction: document.getElementById('trade-fraction'),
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

let pollIntervalId = null;
let lastPrice = null;
let lastHistoryCount = 0;

// Chart Instances
let priceChart = null;
let assetChart = null;

// Chart Data Storage
const chartData = {
    labels: [], // Time labels
    prices: [], // BTC Prices
    assets: [], // Total Assets
    maxDataPoints: 60 // Keep last 60 points for 1 hour view at 1-min interval
};

// Utility function to format currency
const formatJpy = (amount) => {
    return new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' }).format(Math.floor(amount));
};

// Utility function to format BTC
const formatBtc = (amount) => {
    return amount.toFixed(5) + ' BTC';
};

// Initialize application
function init() {
    forms.setup.addEventListener('submit', startSimulation);
    btns.stop.addEventListener('click', stopSimulation);

    // Check if already running on page load
    fetchStatus();
}

// Start Trading Simulation
async function startSimulation(e) {
    if (e) e.preventDefault();

    // Parse fraction as decimal (e.g. 50% -> 0.5)
    let fractionPct = parseFloat(inputs.fraction.value) || 100;
    if (fractionPct < 1) fractionPct = 1;
    if (fractionPct > 100) fractionPct = 100;
    const fraction = fractionPct / 100.0;

    const config = {
        initial_jpy: parseFloat(inputs.initialFunds.value),
        action_threshold_jpy: parseFloat(inputs.threshold.value),
        update_interval_ms: parseInt(inputs.interval.value),
        trade_fraction: fraction
    };

    // Update interval text in UI
    display.intervalText.textContent = config.update_interval_ms === 60000 ? '1分更新' : '3秒更新 (テスト用)';

    try {
        await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(config)
        });

        await fetch('/api/control', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'start' })
        });

        // Switch views
        views.setup.classList.add('hidden');
        views.setup.classList.remove('active');
        views.dashboard.classList.remove('hidden');
        views.dashboard.classList.add('active');

        // Clear logs and charts
        display.logBody.innerHTML = '';
        lastHistoryCount = 0;

        chartData.labels = [];
        chartData.prices = [];
        chartData.assets = [];
        initCharts();

        // Fetch initial data
        await fetchStatus();

        // Poll status from backend every 1 second (UI update only, backend handles actual interval)
        if (pollIntervalId) clearInterval(pollIntervalId);
        pollIntervalId = setInterval(fetchStatus, 1000);

    } catch (err) {
        console.error("Failed to start", err);
        alert("サーバーとの通信に失敗しました。Pythonバックエンドが起動しているか確認してください。");
    }
}

// Stop Trading Simulation
async function stopSimulation() {
    try {
        await fetch('/api/control', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'stop' })
        });

        if (pollIntervalId) {
            clearInterval(pollIntervalId);
            pollIntervalId = null;
        }

        const liveIndicator = document.getElementById('live-indicator');
        liveIndicator.innerHTML = '<span class="dot" style="background:#8b949e"></span> <span class="text-muted">停止中</span>';
        btns.stop.disabled = true;

        // Final fetch
        await fetchStatus();

    } catch (err) {
        console.error("Failed to stop", err);
    }
}

// Fetch status from backend
async function fetchStatus() {
    try {
        const [statusRes, historyRes] = await Promise.all([
            fetch('/api/status'),
            fetch('/api/history')
        ]);

        const statusData = await statusRes.json();
        const historyData = await historyRes.json();

        if (statusData.state) {
            updateDashboard(statusData.state, statusData.current_price, historyData.history);
        }

    } catch (err) {
        console.error("Polling error:", err);
    }
}

function updateDashboard(state, currentPrice, historyList) {
    if (currentPrice === null) return;

    // 1. Update Portfolio UI
    const virtualTotal = state.current_jpy + (state.current_btc * currentPrice);

    display.totalAssets.textContent = formatJpy(virtualTotal);
    display.holdingsJpy.textContent = formatJpy(state.current_jpy);
    display.holdingsBtc.textContent = formatBtc(state.current_btc);

    const returnVal = virtualTotal - state.initial_jpy;
    const returnPercent = (returnVal / state.initial_jpy) * 100;

    const sign = returnVal >= 0 ? '+' : '';
    const returnsSpan = display.totalReturns.querySelector('.returns-value');
    if (returnsSpan) {
        returnsSpan.textContent = `収益: ${sign}${formatJpy(returnVal)} (${sign}${returnPercent.toFixed(2)}%)`;
    }

    if (returnVal > 0) {
        display.totalReturns.className = 'stat-change text-success';
    } else if (returnVal < 0) {
        display.totalReturns.className = 'stat-change text-danger';
    } else {
        display.totalReturns.className = 'stat-change text-muted';
    }

    // 2. Update Price UI
    display.currentPrice.textContent = formatJpy(currentPrice);

    if (lastPrice !== null && lastPrice !== currentPrice) {
        const diff = currentPrice - lastPrice;
        const diffPercent = (diff / lastPrice) * 100;

        const pSign = diff > 0 ? '+' : '';
        display.priceChange.textContent = `${pSign}${formatJpy(diff)} (${pSign}${diffPercent.toFixed(3)}%)`;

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
    lastPrice = currentPrice;

    // 3. Update History UI
    if (historyList && historyList.length > 0) {
        // Redraw history if it changed
        if (historyList.length !== lastHistoryCount || (historyList[0] && historyList[0].action)) {
            display.logBody.innerHTML = '';
            historyList.forEach(item => {
                const tr = document.createElement('tr');

                let badgeHtml = '';
                if (item.action === 'BUY') {
                    badgeHtml = `<span class="badge badge-buy"><i data-lucide="arrow-down-right" style="width:14px; height:14px; margin-right:4px;"></i> 買い</span>`;
                } else if (item.action === 'SELL') {
                    badgeHtml = `<span class="badge badge-sell"><i data-lucide="arrow-up-right" style="width:14px; height:14px; margin-right:4px;"></i> 売り</span>`;
                } else {
                    badgeHtml = `<span class="badge badge-none"><i data-lucide="minus" style="width:14px; height:14px; margin-right:4px;"></i> 待機</span>`;
                }

                // Assuming history keeps total but backend doesn't store virtual total per action, we can just use latest or estimate. 
                // Alternatively, backend history table could store virtual_total. 
                // For simplicity, we just won't show the exact historical total in history table or leave it blank just showing action.

                tr.innerHTML = `
                    <td>${item.timestamp}<br><small class="text-muted">${item.detail}</small></td>
                    <td class="price-font">${formatJpy(item.price)}</td>
                    <td>${badgeHtml}</td>
                    <td class="price-font">-</td>
                `;
                display.logBody.appendChild(tr);
            });
            lucide.createIcons();
            lastHistoryCount = historyList.length;
        }
    }

    // 4. Update Charts
    if (priceChart && assetChart) {
        appendChartData(currentPrice, virtualTotal);
    }
}

// Chart Initialization
function initCharts() {
    const commonOptions = {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 0 },
        plugins: {
            legend: { display: false }
        },
        scales: {
            x: {
                grid: { color: 'rgba(255, 255, 255, 0.05)' },
                ticks: { color: '#8b949e', maxTicksLimit: 10 }
            },
            y: {
                grid: { color: 'rgba(255, 255, 255, 0.05)' },
                ticks: { color: '#8b949e' }
            }
        },
        elements: {
            point: { radius: 0, hitRadius: 10, hoverRadius: 4 }
        },
        interaction: {
            mode: 'index',
            intersect: false,
        }
    };

    // Dispose old charts if they exist
    if (priceChart) priceChart.destroy();
    if (assetChart) assetChart.destroy();

    const priceCtx = document.getElementById('price-chart').getContext('2d');
    priceChart = new Chart(priceCtx, {
        type: 'line',
        data: {
            labels: chartData.labels,
            datasets: [{
                label: 'BTC価格',
                data: chartData.prices,
                borderColor: '#10b981',
                backgroundColor: 'rgba(16, 185, 129, 0.1)',
                borderWidth: 2,
                fill: true,
                tension: 0.2
            }]
        },
        options: commonOptions
    });

    const assetCtx = document.getElementById('asset-chart').getContext('2d');
    assetChart = new Chart(assetCtx, {
        type: 'line',
        data: {
            labels: chartData.labels,
            datasets: [{
                label: '仮想総資産',
                data: chartData.assets,
                borderColor: '#3b82f6',
                backgroundColor: 'rgba(59, 130, 246, 0.1)',
                borderWidth: 2,
                fill: true,
                tension: 0.2
            }]
        },
        options: commonOptions
    });
}

// Internal flag to track when last chart update happened to prevent duplicate points per tick
let lastTickTimestamp = null;

// Add datapoint to chart
function appendChartData(price, assetValue) {
    if (!priceChart || !assetChart) return;

    // We only want to add a point when price actually changes or a new interval ticks
    // For simplicity, we use current timestamp
    const now = new Date();
    const timeStr = now.toLocaleTimeString('ja-JP', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });

    // De-bounce updates if they happen in the exact same second
    if (timeStr === lastTickTimestamp) return;
    lastTickTimestamp = timeStr;

    chartData.labels.push(timeStr);
    chartData.prices.push(price);
    chartData.assets.push(assetValue);

    if (chartData.labels.length > chartData.maxDataPoints) {
        chartData.labels.shift();
        chartData.prices.shift();
        chartData.assets.shift();
    }

    priceChart.update();
    assetChart.update();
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
