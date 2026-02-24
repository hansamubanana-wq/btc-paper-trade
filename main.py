from fastapi import FastAPI, BackgroundTasks, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
import asyncio
import os

import database
from trading_engine import execute_tick, fetch_price

app = FastAPI()

# Background task state management
_task = None
_stop_event = asyncio.Event()

def periodic_task_loop():
    while not _stop_event.is_set():
        state = database.get_state()
        if state and state['is_running']:
            execute_tick()
            interval = state['update_interval_ms'] / 1000.0
        else:
            interval = 1.0 # Poll frequently when stopped just to check
            
        # Optional: wait with a short timeout to allow interrupt
        try:
            # We break the wait into smaller chunks to respond quickly to stop
            iters = int(max(1, interval // 0.1))
            for _ in range(iters):
                if _stop_event.is_set():
                    break
                import time
                time.sleep(0.1)
        except Exception:
            pass

@app.on_event("startup")
async def startup_event():
    database.init_db()
    
    # Reset is_running on startup
    state = database.get_state()
    if state:
        state['is_running'] = 0
        database.update_state(state)

    # Start background thread
    import threading
    global _task
    _stop_event.clear()
    _task = threading.Thread(target=periodic_task_loop, daemon=True)
    _task.start()

@app.on_event("shutdown")
async def shutdown_event():
    _stop_event.set()
    if _task:
        _task.join()

# Serve API routes FIRST

@app.get("/api/status")
def get_api_status():
    state = database.get_state()
    latest_price = database.get_latest_price() or fetch_price()
    return {
        "state": state,
        "current_price": latest_price
    }

@app.get("/api/history")
def get_api_history():
    history = database.get_history()
    return {"history": history}

class ConfigModel(BaseModel):
    initial_jpy: float
    action_threshold_jpy: float
    update_interval_ms: int
    trade_fraction: float

@app.post("/api/config")
def update_config(config: ConfigModel):
    state = database.get_state()
    if not state:
        raise HTTPException(status_code=500, detail="Database not initialized")
        
    state['initial_jpy'] = config.initial_jpy
    state['current_jpy'] = config.initial_jpy
    state['current_btc'] = 0
    state['average_buy_price'] = 0
    state['action_threshold_jpy'] = config.action_threshold_jpy
    state['update_interval_ms'] = config.update_interval_ms
    state['trade_fraction'] = config.trade_fraction
    state['is_running'] = 0 # Ensure it's stopped when reconfiguring
    
    database.update_state(state)
    
    # Clear history and price points for a fresh start
    import sqlite3
    conn = sqlite3.connect(database.DB_FILE)
    c = conn.cursor()
    c.execute('DELETE FROM history')
    c.execute('DELETE FROM prices')
    conn.commit()
    conn.close()
    
    return {"status": "success"}

class ControlModel(BaseModel):
    action: str

@app.post("/api/control")
def control_simulation(control: ControlModel):
    state = database.get_state()
    if not state:
        raise HTTPException(status_code=500, detail="Database not initialized")
        
    if control.action == 'start':
        state['is_running'] = 1
        database.update_state(state)
        # Force one tick immediately
        execute_tick()
    elif control.action == 'stop':
        state['is_running'] = 0
        database.update_state(state)
        database.add_history(database.get_latest_price() or 0, 'NONE', 'ユーザーにより停止')
    else:
        raise HTTPException(status_code=400, detail="Invalid action")
        
    return {"status": "success"}

# Serve Frontend Static files Last
@app.get("/")
def read_index():
    return FileResponse("static/index.html")

app.mount("/", StaticFiles(directory="static", html=True), name="static")
