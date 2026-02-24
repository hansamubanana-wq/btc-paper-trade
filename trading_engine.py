import requests
import pandas as pd
import numpy as np
from database import get_state, update_state, get_prices, add_price, add_history

import time

API_URL = 'https://api.binance.com/api/v3/ticker/price?symbol=BTCJPY'
TAKER_FEE = 0.001

def fetch_price(retries=3, delay=1.0):
    for attempt in range(retries):
        try:
            response = requests.get(API_URL, timeout=5)
            response.raise_for_status()
            data = response.json()
            return float(data['price'])
        except Exception as e:
            if attempt < retries - 1:
                time.sleep(delay)
            else:
                print(f"Error fetching price after {retries} attempts: {e}")
                return None

def calculate_indicators(prices_list):
    if len(prices_list) < 30:
        return (None,) * 8
    
    # Create pandas series
    df = pd.DataFrame(prices_list, columns=['price'])
    
    # 1. RSI (14 period)
    delta = df['price'].diff()
    gain = (delta.where(delta > 0, 0)).rolling(window=14).mean()
    loss = (-delta.where(delta < 0, 0)).rolling(window=14).mean()
    rs = gain / loss
    df['rsi'] = 100 - (100 / (1 + rs))
    
    # 2. Bollinger Bands (20 period, 2 std dev)
    df['sma20'] = df['price'].rolling(window=20).mean()
    df['std20'] = df['price'].rolling(window=20).std()
    df['bb_upper'] = df['sma20'] + (df['std20'] * 2)
    df['bb_lower'] = df['sma20'] - (df['std20'] * 2)
    
    # 3. MACD (12, 26, 9)
    df['ema12'] = df['price'].ewm(span=12, adjust=False).mean()
    df['ema26'] = df['price'].ewm(span=26, adjust=False).mean()
    df['macd'] = df['ema12'] - df['ema26']
    df['macd_signal'] = df['macd'].ewm(span=9, adjust=False).mean()
    df['macd_hist'] = df['macd'] - df['macd_signal']
    
    latest = df.iloc[-1]
    prev = df.iloc[-2]
    
    return (
        latest['rsi'], 
        latest['sma20'], 
        latest['bb_lower'], 
        latest['bb_upper'], 
        latest['macd'], 
        latest['macd_signal'],
        prev['macd'],
        prev['macd_signal']
    )

def execute_tick():
    state = get_state()
    if not state or not state['is_running']:
        return

    current_price = fetch_price()
    if current_price is None:
        return
        
    add_price(current_price)
    
    prices = get_prices(limit=100)
    
    if len(prices) < 2:
        add_history(current_price, "NONE", "初期データ取得")
        return
        
    process_trading_logic(current_price, prices, state)

def process_trading_logic(current_price, prices, state):
    action = 'NONE'
    detail = '待機'
    
    rsi, sma20, bb_lower, bb_upper, macd, macd_signal, prev_macd, prev_macd_signal = calculate_indicators(prices)
    
    # Initial states where we don't have enough data
    if rsi is None or pd.isna(rsi):
        remaining = 30 - len(prices)
        detail = f"待機 (データ収集中: 残り{max(0, remaining)}回)"
        add_history(current_price, action, detail)
        return

    current_jpy = state['current_jpy']
    current_btc = state['current_btc']
    avg_buy = state['average_buy_price']
    trade_fraction = state.get('trade_fraction', 1.0)
    
    # Calculate tradable amounts using the fraction
    tradeable_jpy = current_jpy * trade_fraction
    tradeable_btc = current_btc * trade_fraction

    # 1. BUY LOGIC
    if tradeable_jpy > 0 and current_jpy > 100: # Ensure we have minimum JPY to buy
        should_buy = False
        
        # MACD Golden Cross logic
        macd_cross_up = (prev_macd <= prev_macd_signal) and (macd > macd_signal)
        
        # Check conditions
        if rsi < 40 and current_price <= bb_lower * 1.001 and macd_cross_up:
            should_buy = True
            detail = f"強シグナル検知 (RSI:{rsi:.1f}, BB下限, MACDゴールデンクロス)"
        elif rsi < 30 and current_price <= bb_lower:
            should_buy = True
            detail = f"売られ過ぎ+BB下限検知 (RSI:{rsi:.1f})"
        else:
            detail = f"待機 (RSI: {rsi:.1f}, BB下限: {bb_lower:.0f})"
            
        if should_buy:
            btc_to_buy = (tradeable_jpy * (1 - TAKER_FEE)) / current_price
            state['current_btc'] = current_btc + btc_to_buy
            state['current_jpy'] = current_jpy - tradeable_jpy
            
            # Recalculate average buy price
            total_cost = (current_btc * avg_buy) + tradeable_jpy
            new_total_btc = state['current_btc']
            state['average_buy_price'] = total_cost / new_total_btc if new_total_btc > 0 else 0
            
            action = 'BUY'
            update_state(state)
            
    # 2. SELL LOGIC
    elif tradeable_btc > 0:
        current_profit_percent = (((current_price / avg_buy) - 1) * 100)
        
        min_profit_price = avg_buy * 1.0025 # 0.25% min profit
        stop_loss = avg_buy * 0.975        # -2.5% stop loss
        
        should_sell = False
        macd_cross_down = (prev_macd >= prev_macd_signal) and (macd < macd_signal)
        
        if current_price >= min_profit_price:
            if rsi > 70 and current_price >= bb_upper * 0.999:
                should_sell = True
                detail = f"過熱+BB上限利確 (+{current_profit_percent:.2f}%)"
            elif macd_cross_down and rsi > 60:
                should_sell = True
                detail = f"MACDデッドクロス利確 (+{current_profit_percent:.2f}%)"
            elif current_price >= avg_buy * 1.02:
                # 2% target
                should_sell = True
                detail = f"目標達成利確 (+{current_profit_percent:.2f}%)"
            else:
                detail = f"利益拡大中 (+{current_profit_percent:.2f}%, RSI: {rsi:.1f})"
        elif current_price <= stop_loss:
            should_sell = True
            detail = f"損切り ({current_profit_percent:.2f}%)"
        else:
            detail = f"保有中 (損益: {current_profit_percent:.2f}%, RSI: {rsi:.1f})"
            
        if should_sell:
            jpy_received = (tradeable_btc * current_price) * (1 - TAKER_FEE)
            state['current_jpy'] = current_jpy + jpy_received
            state['current_btc'] = current_btc - tradeable_btc
            if state['current_btc'] < 0.00000001: # Handle floating point precision zeros
                state['current_btc'] = 0
                state['average_buy_price'] = 0
            action = 'SELL'
            update_state(state)
            
    add_history(current_price, action, detail)
