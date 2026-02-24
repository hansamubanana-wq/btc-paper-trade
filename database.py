import os
import sqlite3
from datetime import datetime

DB_FILE = "trading.db"

def init_db():
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    c = conn.cursor()
    c.execute('PRAGMA journal_mode=WAL;')
    
    # State Table: Single row to store current portfolio
    c.execute('''
        CREATE TABLE IF NOT EXISTS state (
            id INTEGER PRIMARY KEY,
            is_running BOOLEAN,
            update_interval_ms INTEGER,
            initial_jpy REAL,
            current_jpy REAL,
            current_btc REAL,
            action_threshold_jpy REAL,
            average_buy_price REAL,
            trade_fraction REAL
        )
    ''')
    
    # Insert default state if empty
    c.execute('SELECT COUNT(*) FROM state')
    if c.fetchone()[0] == 0:
        c.execute('''
            INSERT INTO state (id, is_running, update_interval_ms, initial_jpy, current_jpy, current_btc, action_threshold_jpy, average_buy_price, trade_fraction)
            VALUES (1, 0, 60000, 1000000, 1000000, 0, 5000, 0, 1.0)
        ''')
        
    # History Table: Logs of trades/actions
    c.execute('''
        CREATE TABLE IF NOT EXISTS history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT,
            price REAL,
            action TEXT,
            detail TEXT
        )
    ''')
    
    # Price Table: Storing historical prices for indicator calculation
    c.execute('''
        CREATE TABLE IF NOT EXISTS prices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT,
            price REAL
        )
    ''')
    
    conn.commit()
    conn.close()

def get_state():
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    c = conn.cursor()
    c.execute('SELECT * FROM state WHERE id = 1')
    row = c.fetchone()
    conn.close()
    
    state_dict = dict(row) if row else None
    # Ensure backward compatibility if adding column to existing db
    if state_dict and 'trade_fraction' not in state_dict:
        state_dict['trade_fraction'] = 1.0
    return state_dict

def update_state(state_dict):
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    c = conn.cursor()
    
    # Ensure column exists for older DBs
    try:
        c.execute('ALTER TABLE state ADD COLUMN trade_fraction REAL DEFAULT 1.0')
    except sqlite3.OperationalError:
        pass # Column already exists
        
    c.execute('''
        UPDATE state SET 
            is_running = ?,
            update_interval_ms = ?,
            initial_jpy = ?,
            current_jpy = ?,
            current_btc = ?,
            action_threshold_jpy = ?,
            average_buy_price = ?,
            trade_fraction = ?
        WHERE id = 1
    ''', (
        state_dict.get('is_running', 0),
        state_dict.get('update_interval_ms', 60000),
        state_dict.get('initial_jpy', 1000000),
        state_dict.get('current_jpy', 1000000),
        state_dict.get('current_btc', 0),
        state_dict.get('action_threshold_jpy', 5000),
        state_dict.get('average_buy_price', 0),
        state_dict.get('trade_fraction', 1.0)
    ))
    conn.commit()
    conn.close()

def add_price(price):
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    c = conn.cursor()
    c.execute('INSERT INTO prices (timestamp, price) VALUES (?, ?)', 
              (datetime.now().isoformat(), price))
    
    # Keep only the last 300 prices to prevent infinite growth but allow slow indicators
    c.execute('''
        DELETE FROM prices WHERE id NOT IN (
            SELECT id FROM prices ORDER BY id DESC LIMIT 300
        )
    ''')
    conn.commit()
    conn.close()

def get_prices(limit=100):
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    c = conn.cursor()
    c.execute('SELECT price FROM prices ORDER BY id ASC LIMIT ?', (limit,))
    rows = c.fetchall()
    conn.close()
    return [row[0] for row in rows]

def get_latest_price():
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    c = conn.cursor()
    c.execute('SELECT price FROM prices ORDER BY id DESC LIMIT 1')
    row = c.fetchone()
    conn.close()
    return row[0] if row else None

def add_history(price, action, detail):
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    c = conn.cursor()
    timestamp = datetime.now().strftime('%H:%M:%S')
    c.execute('INSERT INTO history (timestamp, price, action, detail) VALUES (?, ?, ?, ?)',
              (timestamp, price, action, detail))
    
    # Keep last 100 history items
    c.execute('''
        DELETE FROM history WHERE id NOT IN (
            SELECT id FROM history ORDER BY id DESC LIMIT 100
        )
    ''')
    conn.commit()
    conn.close()

def get_history(limit=50):
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    c = conn.cursor()
    c.execute('SELECT * FROM history ORDER BY id DESC LIMIT ?', (limit,))
    rows = c.fetchall()
    conn.close()
    return [dict(row) for row in rows]

def clear_history():
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    c = conn.cursor()
    c.execute('DELETE FROM history')
    conn.commit()
    conn.close()

def clear_prices():
    conn = sqlite3.connect(DB_FILE, timeout=10, check_same_thread=False)
    c = conn.cursor()
    c.execute('DELETE FROM prices')
    conn.commit()
    conn.close()
