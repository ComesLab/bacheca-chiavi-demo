"""
Bacheca Chiavi — Marina Demo
Backend Flask con dati in-memory e autenticazione token a scadenza.
"""

import os
import time
import secrets
import threading
from datetime import datetime
from pathlib import Path

import requests as http_requests
from flask import Flask, request, jsonify, render_template, send_from_directory
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address

# Carica .env se presente (senza dipendere da python-dotenv)
_env_path = Path(__file__).resolve().parent.parent / ".env"
if _env_path.exists():
    for line in _env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, _, value = line.partition("=")
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))

app = Flask(
    __name__,
    template_folder="../templates",
    static_folder="../static",
)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "demo-secret-key")

limiter = Limiter(get_remote_address, app=app, default_limits=["60 per minute"])

# ── Telegram Alert ─────────────────────────────────────────────────
TELEGRAM_BOT_TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
TELEGRAM_CHAT_ID = os.environ.get("TELEGRAM_CHAT_ID", "")


def _send_telegram(text: str):
    """Invia un messaggio Telegram in background (non blocca la risposta)."""
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return

    def _send():
        try:
            url = f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage"
            http_requests.post(url, json={
                "chat_id": TELEGRAM_CHAT_ID,
                "text": text,
                "parse_mode": "HTML",
            }, timeout=5)
        except Exception:
            pass

    threading.Thread(target=_send, daemon=True).start()


def _alert_login(success: bool, ip: str):
    """Costruisce e invia l'alert Telegram per un tentativo di login."""
    now = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
    if success:
        emoji = "✅"
        status = "RIUSCITO"
    else:
        emoji = "⚠️"
        status = "FALLITO"
    text = (
        f"{emoji} <b>Login {status}</b>\n"
        f"\U0001f4cd Bacheca Chiavi Demo\n"
        f"\U0001f310 IP: <code>{ip}</code>\n"
        f"\U0001f552 {now}"
    )
    _send_telegram(text)


# ── Costanti griglia ────────────────────────────────────────────────
RIGHE: list[str] = list("ABCDEFGHI")
COLONNE: list[int] = list(range(1, 17))

# ── Autenticazione demo ────────────────────────────────────────────
DEMO_PASSWORD = "chiavi"
TOKEN_DURATION = 600  # 10 minuti

# Token storage: {token_string: {"expires": float}}
TOKENS: dict[str, dict] = {}

# ── Dati in-memory ──────────────────────────────────────────────────
BACHECA: dict[str, dict] = {}


def _init_demo_data():
    """Popola la bacheca con tutte le posizioni e ~30 barche demo."""
    for riga in RIGHE:
        for col in COLONNE:
            pos = f"{col}{riga}"
            BACHECA[pos] = {
                "posizione": pos,
                "armatore": "",
                "nome_barca": "",
                "presente": False,
                "note": "",
            }

    boats = [
        ("1A", "Marco Ferretti", "Luna Rossa", True, ""),
        ("3A", "Elena Conti", "Vento di Mare", True, ""),
        ("7A", "Giovanni Marini", "Stella Polare", False, "in navigazione"),
        ("12A", "Laura Bianchi", "Onda Blu", True, ""),
        ("2B", "Roberto Greco", "Libeccio", True, ""),
        ("5B", "Francesca Ruggeri", "Scirocco", False, "rientro previsto lunedì"),
        ("9B", "Andrea Moretti", "Tramontana", True, ""),
        ("14B", "Silvia Colombo", "Maestrale", True, ""),
        ("1C", "Paolo Esposito", "Aurora", False, "in cantiere fino a marzo"),
        ("4C", "Chiara Lombardi", "Calypso", True, ""),
        ("6C", "Davide Rizzo", "Zefiro", True, ""),
        ("10C", "Maria Santoro", "Perla del Sud", False, ""),
        ("15C", "Luca Fontana", "Brezza Marina", True, ""),
        ("2D", "Anna De Luca", "Poseidone", True, "ormeggio stagionale"),
        ("5D", "Stefano Mancini", "Aquila", False, "manutenzione motore"),
        ("8D", "Giulia Romano", "Delfino", True, ""),
        ("11D", "Michele Vitale", "Corsaro", True, ""),
        ("14D", "Sara Ferri", "Venere", False, ""),
        ("3E", "Fabio Galli", "Orione", True, ""),
        ("7E", "Alessia Martinelli", "Sirio", False, "in trasferimento"),
        ("13E", "Tommaso Caruso", "Nettuno", True, ""),
        ("4F", "Valentina Serra", "Cassiopea", True, ""),
        ("8F", "Massimo Pellegrini", "Pegaso", False, "lavori coperta"),
        ("15F", "Claudia Bassi", "Andromeda", True, ""),
        ("2G", "Enrico Fabbri", "Mistral", True, ""),
        ("6G", "Monica Rinaldi", "Grecale", False, "rientro giovedì"),
        ("11G", "Alberto Marchetti", "Ponente", True, ""),
        ("5H", "Nicola Caputo", "Aliseo", True, ""),
        ("10H", "Paola Valentini", "Bora", False, "in rimessaggio"),
        ("3I", "Riccardo Longo", "Favonio", True, ""),
    ]

    for pos, armatore, nome_barca, presente, note in boats:
        BACHECA[pos] = {
            "posizione": pos,
            "armatore": armatore,
            "nome_barca": nome_barca,
            "presente": presente,
            "note": note,
        }


_init_demo_data()


# ══════════════════════════════════════════════════════════════════════
#  UTILITÀ TOKEN
# ══════════════════════════════════════════════════════════════════════

def _validate_token():
    """
    Valida il token Bearer dall'header Authorization.
    Restituisce (token, None) se valido, (None, error_response) se no.
    """
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return None, (jsonify({"success": False, "error": "Token mancante"}), 401)

    token = auth[7:]
    now = time.time()

    expired = [t for t, v in TOKENS.items() if v["expires"] < now]
    for t in expired:
        del TOKENS[t]

    if token not in TOKENS:
        return None, (jsonify({"success": False, "error": "Sessione scaduta"}), 401)

    return token, None


# ══════════════════════════════════════════════════════════════════════
#  ROTTE — Pagine HTML
# ══════════════════════════════════════════════════════════════════════

@app.route("/")
def home():
    return render_template("index.html")


@app.route("/static/<path:filename>")
def serve_static(filename: str):
    return send_from_directory(app.static_folder, filename)


# ══════════════════════════════════════════════════════════════════════
#  API — Endpoint REST
# ══════════════════════════════════════════════════════════════════════

@app.route("/api/bacheca", methods=["GET"])
def api_get_bacheca():
    data = list(BACHECA.values())
    return jsonify({"success": True, "data": data})


@app.route("/api/login", methods=["POST"])
@limiter.limit("5 per minute")
def api_login():
    body = request.get_json(force=True)
    password = body.get("password", "")
    ip = request.remote_addr or "unknown"

    if password != DEMO_PASSWORD:
        _alert_login(False, ip)
        return jsonify({"success": False, "error": "Password errata"}), 403

    token = secrets.token_hex(16)
    TOKENS[token] = {"expires": time.time() + TOKEN_DURATION}

    _alert_login(True, ip)

    return jsonify({
        "success": True,
        "token": token,
        "expires_in": TOKEN_DURATION,
    })


@app.route("/api/toggle", methods=["POST"])
@limiter.limit("30 per minute")
def api_toggle():
    _, error = _validate_token()
    if error:
        return error

    body = request.get_json(force=True)
    posizione = body.get("posizione", "").strip().upper()

    if not posizione or posizione not in BACHECA:
        return jsonify({"success": False, "error": "Posizione non trovata"}), 404

    BACHECA[posizione]["presente"] = not BACHECA[posizione]["presente"]

    return jsonify({
        "success": True,
        "posizione": posizione,
        "presente": BACHECA[posizione]["presente"],
    })


@app.route("/api/update", methods=["POST"])
@limiter.limit("30 per minute")
def api_update():
    _, error = _validate_token()
    if error:
        return error

    body = request.get_json(force=True)
    posizione = body.get("posizione", "").strip().upper()
    armatore = body.get("armatore", "").strip()
    nome_barca = body.get("nome_barca", "").strip()
    note = body.get("note", "").strip()

    if not posizione:
        return jsonify({"success": False, "error": "Posizione mancante"}), 400

    if posizione not in BACHECA:
        return jsonify({"success": False, "error": "Posizione non trovata"}), 404

    BACHECA[posizione]["armatore"] = armatore
    BACHECA[posizione]["nome_barca"] = nome_barca
    BACHECA[posizione]["note"] = note

    return jsonify({"success": True, "posizione": posizione})


@app.route("/api/clear", methods=["POST"])
@limiter.limit("30 per minute")
def api_clear():
    _, error = _validate_token()
    if error:
        return error

    body = request.get_json(force=True)
    posizione = body.get("posizione", "").strip().upper()

    if not posizione or posizione not in BACHECA:
        return jsonify({"success": False, "error": "Posizione non trovata"}), 404

    BACHECA[posizione]["armatore"] = ""
    BACHECA[posizione]["nome_barca"] = ""
    BACHECA[posizione]["presente"] = False
    BACHECA[posizione]["note"] = ""

    return jsonify({"success": True, "posizione": posizione})


if __name__ == "__main__":
    app.run(debug=True, port=5000)
