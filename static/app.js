/**
 * Bacheca Chiavi — Marina Demo
 * Logica frontend: griglia interattiva, ricerca live, autenticazione token.
 * ES2022+ — vanilla JS, nessun framework.
 */

// ── Costanti griglia ────────────────────────────────────────────────
const RIGHE   = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
const COLONNE = Array.from({ length: 16 }, (_, i) => i + 1);

// ── Stato applicazione ─────────────────────────────────────────────
let bachecaData = [];
let dataMap = new Map();

// ── Stato autenticazione ───────────────────────────────────────────
let authToken = null;
let sessionExpires = null;
let countdownInterval = null;

// ── Riferimenti DOM ─────────────────────────────────────────────────
const boardBody       = document.getElementById("board-body");
const boardTable      = document.getElementById("board-table");
const loadingOverlay  = document.getElementById("loading-overlay");
const searchInput     = document.getElementById("search-input");
const searchClear     = document.getElementById("search-clear");
const searchResults   = document.getElementById("search-results");
const modalOverlay    = document.getElementById("modal-overlay");
const modalClose      = document.getElementById("modal-close");
const modalTitle      = document.getElementById("modal-title");
const modalBadge      = document.getElementById("modal-badge");
const modalArmatore   = document.getElementById("modal-armatore");
const modalBarca      = document.getElementById("modal-barca");
const modalNote       = document.getElementById("modal-note");
const modalSave       = document.getElementById("modal-save");
const modalToggle     = document.getElementById("modal-toggle");
const modalToggleText = document.getElementById("modal-toggle-text");
const modalFeedback   = document.getElementById("modal-feedback");
const modalLogin      = document.getElementById("modal-login");
const modalLoginBtn   = document.getElementById("modal-login-btn");
const modalPassword   = document.getElementById("modal-password");
const modalActions    = document.getElementById("modal-actions");
const sessionTimer    = document.getElementById("session-timer");
const sessionTimerTxt = document.getElementById("session-timer-text");
const statPresenti    = document.querySelector("#stat-presenti .stat-value");
const statAssenti     = document.querySelector("#stat-assenti .stat-value");
const statVuote       = document.querySelector("#stat-vuote .stat-value");


// ══════════════════════════════════════════════════════════════════════
//  RENDERING GRIGLIA
// ══════════════════════════════════════════════════════════════════════

function buildBoardStructure() {
    const thead = boardTable.querySelector("thead tr");
    for (const col of COLONNE) {
        const th = document.createElement("th");
        th.textContent = col;
        thead.appendChild(th);
    }

    for (const riga of RIGHE) {
        const tr = document.createElement("tr");
        const thRow = document.createElement("th");
        thRow.className = "row-header";
        thRow.textContent = riga;
        tr.appendChild(thRow);

        for (const col of COLONNE) {
            const td = document.createElement("td");
            const posizione = `${col}${riga}`;
            td.className = "key-cell empty";
            td.dataset.pos = posizione;
            td.innerHTML = `
                <span class="cell-pos">${posizione}</span>
                <span class="cell-boat"></span>
            `;
            td.addEventListener("click", () => onCellClick(posizione));
            tr.appendChild(td);
        }

        boardBody.appendChild(tr);
    }
}


function renderBoardData() {
    let presenti = 0, assenti = 0, vuote = 0;

    for (const riga of RIGHE) {
        for (const col of COLONNE) {
            const posizione = `${col}${riga}`;
            const cell = boardBody.querySelector(`[data-pos="${posizione}"]`);
            if (!cell) continue;

            const record = dataMap.get(posizione);
            const boatEl = cell.querySelector(".cell-boat");

            if (!record || (!record.armatore && !record.nome_barca)) {
                cell.className = "key-cell empty";
                boatEl.textContent = "";
                vuote++;
            } else if (record.presente) {
                cell.className = "key-cell present";
                boatEl.textContent = truncate(record.nome_barca, 10);
                boatEl.title = record.nome_barca;
                presenti++;
            } else {
                cell.className = "key-cell absent";
                boatEl.textContent = truncate(record.nome_barca, 10);
                boatEl.title = record.nome_barca;
                assenti++;
            }
        }
    }

    statPresenti.textContent = presenti;
    statAssenti.textContent  = assenti;
    statVuote.textContent    = vuote;
}


// ══════════════════════════════════════════════════════════════════════
//  CARICAMENTO DATI
// ══════════════════════════════════════════════════════════════════════

async function loadBacheca() {
    loadingOverlay.classList.remove("hidden");
    try {
        const res = await fetch("/api/bacheca");
        const json = await res.json();
        if (!json.success) throw new Error(json.error || "Errore sconosciuto");

        bachecaData = json.data;
        dataMap.clear();
        for (const record of bachecaData) {
            const pos = (record.posizione || "").toUpperCase();
            if (pos) dataMap.set(pos, record);
        }

        renderBoardData();
    } catch (err) {
        console.error("Errore caricamento bacheca:", err);
        showGlobalError("Impossibile caricare i dati. Riprova più tardi.");
    } finally {
        loadingOverlay.classList.add("hidden");
    }
}


// ══════════════════════════════════════════════════════════════════════
//  AUTENTICAZIONE TOKEN
// ══════════════════════════════════════════════════════════════════════

function isAuthenticated() {
    return authToken && sessionExpires && Date.now() < sessionExpires;
}

function getAuthHeaders() {
    return { "Authorization": `Bearer ${authToken}` };
}

async function doLogin() {
    const password = modalPassword.value.trim();
    if (!password) {
        showModalFeedback("Inserisci la password", "error");
        return;
    }

    modalLoginBtn.disabled = true;
    modalLoginBtn.textContent = "Accesso…";

    try {
        const res = await fetch("/api/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password }),
        });
        const json = await res.json();

        if (!json.success) {
            showModalFeedback(json.error || "Password errata", "error");
            return;
        }

        authToken = json.token;
        sessionExpires = Date.now() + json.expires_in * 1000;
        modalPassword.value = "";

        startCountdown();
        updateModalAuthState();
        showModalFeedback("Sessione attiva — puoi modificare i dati", "success");
    } catch (err) {
        showModalFeedback("Errore di connessione", "error");
    } finally {
        modalLoginBtn.disabled = false;
        modalLoginBtn.textContent = "Accedi";
    }
}

function startCountdown() {
    clearInterval(countdownInterval);
    updateTimerDisplay();
    countdownInterval = setInterval(() => {
        if (!isAuthenticated()) {
            onSessionExpired();
            return;
        }
        updateTimerDisplay();
    }, 1000);
}

function updateTimerDisplay() {
    if (!sessionExpires) return;
    const remaining = Math.max(0, sessionExpires - Date.now());
    const mins = Math.floor(remaining / 60000);
    const secs = Math.floor((remaining % 60000) / 1000);
    sessionTimerTxt.textContent = `${mins}:${secs.toString().padStart(2, "0")}`;

    if (remaining < 60000) {
        sessionTimer.classList.add("expiring");
    }
}

function onSessionExpired() {
    clearInterval(countdownInterval);
    authToken = null;
    sessionExpires = null;
    sessionTimer.classList.remove("expiring");
    updateModalAuthState();

    if (!modalOverlay.classList.contains("hidden")) {
        showModalFeedback("Sessione scaduta — accedi di nuovo per modificare", "error");
    }
}

function updateModalAuthState() {
    const auth = isAuthenticated();

    modalLogin.classList.toggle("hidden", auth);
    modalActions.classList.toggle("hidden", !auth);
    sessionTimer.classList.toggle("hidden", !auth);

    modalArmatore.disabled = !auth;
    modalBarca.disabled = !auth;
    modalNote.disabled = !auth;
}

modalLoginBtn.addEventListener("click", doLogin);
modalPassword.addEventListener("keydown", (e) => {
    if (e.key === "Enter") doLogin();
});


// ══════════════════════════════════════════════════════════════════════
//  RICERCA LIVE
// ══════════════════════════════════════════════════════════════════════

let searchDebounce = null;

searchInput.addEventListener("input", () => {
    clearTimeout(searchDebounce);
    const query = searchInput.value.trim();
    searchClear.classList.toggle("hidden", !query);
    clearHighlights();

    if (!query) {
        searchResults.classList.add("hidden");
        return;
    }

    searchDebounce = setTimeout(() => performSearch(query), 150);
});

searchClear.addEventListener("click", () => {
    searchInput.value = "";
    searchClear.classList.add("hidden");
    searchResults.classList.add("hidden");
    clearHighlights();
    searchInput.focus();
});


function performSearch(query) {
    const q = query.toLowerCase();
    const matches = bachecaData.filter(r =>
        (r.armatore && r.armatore.toLowerCase().includes(q)) ||
        (r.nome_barca && r.nome_barca.toLowerCase().includes(q))
    );

    searchResults.innerHTML = "";

    if (matches.length === 0) {
        searchResults.innerHTML = '<div class="search-no-result">Nessun risultato</div>';
        searchResults.classList.remove("hidden");
        return;
    }

    for (const match of matches.slice(0, 8)) {
        const item = document.createElement("div");
        item.className = "search-result-item";
        item.innerHTML = `
            <span class="search-result-pos">${match.posizione}</span>
            <div class="search-result-info">
                <div class="search-result-boat">${escapeHTML(match.nome_barca || "—")}</div>
                <div class="search-result-owner">${escapeHTML(match.armatore || "—")}</div>
            </div>
        `;
        item.addEventListener("click", () => {
            highlightCell(match.posizione.toUpperCase());
            searchResults.classList.add("hidden");
        });
        searchResults.appendChild(item);
    }

    searchResults.classList.remove("hidden");

    for (const match of matches) {
        const pos = (match.posizione || "").toUpperCase();
        const cell = boardBody.querySelector(`[data-pos="${pos}"]`);
        if (cell) cell.classList.add("highlighted");
    }
}


function highlightCell(posizione) {
    clearHighlights();
    const cell = boardBody.querySelector(`[data-pos="${posizione}"]`);
    if (!cell) return;

    cell.classList.add("highlighted");
    cell.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    setTimeout(() => onCellClick(posizione), 400);
}

function clearHighlights() {
    document.querySelectorAll(".key-cell.highlighted").forEach(el =>
        el.classList.remove("highlighted")
    );
}


// ══════════════════════════════════════════════════════════════════════
//  MODAL — Dettaglio e operazioni
// ══════════════════════════════════════════════════════════════════════

let currentModalPos = null;

function onCellClick(posizione) {
    const record = dataMap.get(posizione);

    currentModalPos = posizione;

    modalTitle.textContent = posizione;
    modalArmatore.value = record?.armatore || "";
    modalBarca.value    = record?.nome_barca || "";
    modalNote.value     = record?.note || "";

    const hasData = record && (record.armatore || record.nome_barca);

    if (hasData) {
        if (record.presente) {
            modalBadge.textContent = "Presente";
            modalBadge.className = "badge present";
            modalToggleText.textContent = "Segna come assente";
            modalToggle.className = "btn btn-danger";
        } else {
            modalBadge.textContent = "Assente";
            modalBadge.className = "badge absent";
            modalToggleText.textContent = "Segna come presente";
            modalToggle.className = "btn btn-primary";
        }
        modalToggle.classList.remove("hidden");
    } else {
        modalBadge.textContent = "Vuota";
        modalBadge.className = "badge";
        modalToggle.classList.add("hidden");
    }

    updateModalAuthState();
    modalFeedback.classList.add("hidden");
    modalOverlay.classList.remove("hidden");
    document.body.style.overflow = "hidden";
}


function closeModal() {
    modalOverlay.classList.add("hidden");
    document.body.style.overflow = "";
    currentModalPos = null;
}

modalClose.addEventListener("click", closeModal);
modalOverlay.addEventListener("click", (e) => {
    if (e.target === modalOverlay) closeModal();
});
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modalOverlay.classList.contains("hidden")) {
        closeModal();
    }
});


// ── Salva dati posizione ────────────────────────────────────────────

modalSave.addEventListener("click", async () => {
    if (!currentModalPos || !isAuthenticated()) return;

    modalSave.disabled = true;
    modalSave.textContent = "Salvataggio…";

    try {
        const res = await fetch("/api/update", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...getAuthHeaders(),
            },
            body: JSON.stringify({
                posizione:  currentModalPos,
                armatore:   modalArmatore.value.trim(),
                nome_barca: modalBarca.value.trim(),
                note:       modalNote.value.trim(),
            }),
        });
        const json = await res.json();

        if (res.status === 401) {
            onSessionExpired();
            return;
        }
        if (!json.success) throw new Error(json.error || "Errore");

        const existing = dataMap.get(currentModalPos) || { posizione: currentModalPos, presente: false };
        existing.armatore   = modalArmatore.value.trim();
        existing.nome_barca = modalBarca.value.trim();
        existing.note       = modalNote.value.trim();
        dataMap.set(currentModalPos, existing);

        renderBoardData();
        showModalFeedback("Salvato correttamente", "success");

        const hasData = existing.armatore || existing.nome_barca;
        if (hasData) {
            if (existing.presente) {
                modalBadge.textContent = "Presente";
                modalBadge.className = "badge present";
                modalToggleText.textContent = "Segna come assente";
                modalToggle.className = "btn btn-danger";
            } else {
                modalBadge.textContent = "Assente";
                modalBadge.className = "badge absent";
                modalToggleText.textContent = "Segna come presente";
                modalToggle.className = "btn btn-primary";
            }
            modalToggle.classList.remove("hidden");
        }
    } catch (err) {
        showModalFeedback("Errore nel salvataggio. Riprova.", "error");
    } finally {
        modalSave.disabled = false;
        modalSave.textContent = "Salva";
    }
});


// ── Toggle stato chiave ─────────────────────────────────────────────

modalToggle.addEventListener("click", async () => {
    if (!currentModalPos || !isAuthenticated()) return;

    modalToggle.disabled = true;
    modalToggleText.textContent = "Salvataggio…";

    try {
        const res = await fetch("/api/toggle", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...getAuthHeaders(),
            },
            body: JSON.stringify({ posizione: currentModalPos }),
        });
        const json = await res.json();

        if (res.status === 401) {
            onSessionExpired();
            return;
        }
        if (!json.success) throw new Error(json.error || "Errore");

        const record = dataMap.get(currentModalPos);
        if (record) record.presente = json.presente;

        renderBoardData();
        showModalFeedback("Stato aggiornato", "success");

        setTimeout(() => {
            if (currentModalPos) onCellClick(currentModalPos);
        }, 600);

    } catch (err) {
        showModalFeedback("Errore nel salvataggio. Riprova.", "error");
    } finally {
        modalToggle.disabled = false;
    }
});


function showModalFeedback(message, type) {
    modalFeedback.textContent = message;
    modalFeedback.className = `modal-feedback ${type}`;
    modalFeedback.classList.remove("hidden");
}


// ══════════════════════════════════════════════════════════════════════
//  UTILITÀ
// ══════════════════════════════════════════════════════════════════════

function truncate(str, maxLen) {
    if (!str) return "";
    return str.length > maxLen ? str.slice(0, maxLen - 1) + "…" : str;
}

function escapeHTML(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
}

function showGlobalError(message) {
    loadingOverlay.innerHTML = `
        <p style="color:var(--red); font-weight:600;">${escapeHTML(message)}</p>
        <button class="btn btn-primary" onclick="location.reload()" style="margin-top:0.75rem; flex:none;">
            Ricarica
        </button>
    `;
    loadingOverlay.classList.remove("hidden");
}


// ══════════════════════════════════════════════════════════════════════
//  INIZIALIZZAZIONE
// ══════════════════════════════════════════════════════════════════════

document.addEventListener("DOMContentLoaded", () => {
    buildBoardStructure();
    loadBacheca();
});
