/* ==========================================================================
   MISSION CONTROL
   Système de pilotage entrepreneurial personnel — 100% local, localStorage.

   Modèle de données (voir STORAGE_KEY) :
   - loops[]          : chaque hypothèse business testée ("boucle"). Les
                        compteurs de validation (conversations, clients,
                        pain score) sont SCOPÉS à la boucle et repartent à
                        zéro à chaque nouvelle boucle.
   - dailyLogs{date}  : contacts terrain par jour, GLOBAL (toutes boucles
                        confondues) — sert au streak et à la vue hebdo.
   - mrrHistory[]     : série temporelle du MRR, GLOBALE et cumulative,
                        jamais réinitialisée par un changement de boucle.
   - insights[]       : journal libre, taggé automatiquement à la boucle
                        active au moment de la saisie.
   - settings{}       : objectif quotidien, libellé, objectif MRR.
   ========================================================================== */

const STORAGE_KEY = "missionControl_v1";

/* -------------------------------------------------------------------------
   Citations YC — reformulations originales, pas de citations verbatim.
   Rotation déterministe basée sur le jour de l'année.
   ------------------------------------------------------------------------- */
const QUOTES = [
  "Parle à tes utilisateurs. Pas à ton board, pas à Twitter — à eux.",
  "Fais les choses qui ne scalent pas, jusqu'à ce que tu n'aies plus le choix de scaler.",
  "Le revenu ne ment jamais. Les vanity metrics, si.",
  "Une hypothèse non testée sur le terrain est juste une opinion.",
  "Mieux vaut dix clients qui t'adorent que mille qui te tolèrent.",
  "L'exécution bat l'idée neuf fois sur dix.",
  "Si tu n'as pas honte de ta v1, tu as lancé trop tard.",
  "Un call client vaut mille heures de brainstorming interne.",
  "Le product-market fit se sent — on ne le débat pas, on le constate.",
  "Construis quelque chose que les gens veulent, pas quelque chose que tu veux construire.",
  "La vitesse d'itération compte plus que la perfection du premier jet.",
  "Chaque jour sans contact client est un jour sans apprentissage.",
  "Tuer une hypothèse vite est une victoire, pas un échec.",
  "Le focus, c'est dire non à tout ce qui n'est pas la boucle en cours.",
  "Les fondateurs qui gagnent sont ceux qui refusent de se mentir sur les chiffres.",
  "Ne demande pas aux gens ce qu'ils veulent. Regarde ce qu'ils font.",
  "Un pivot n'est pas un échec — c'est une hypothèse mise à jour avec de nouvelles données.",
  "La traction est le seul juge impartial de ton idée.",
  "Sors du bureau. La vérité est chez le client, pas dans ta tête.",
  "Dix conversations clients cette semaine valent plus qu'un mois de roadmap.",
];

/* -------------------------------------------------------------------------
   Helpers génériques
   ------------------------------------------------------------------------- */
function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(16).slice(2));
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : String(str);
  return div.innerHTML;
}

function todayStr() {
  return dateToStr(new Date());
}

function dateToStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function strToDate(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function addDays(dateStr, n) {
  const d = strToDate(dateStr);
  d.setDate(d.getDate() + n);
  return dateToStr(d);
}

function daysBetween(a, b) {
  return Math.round((strToDate(b) - strToDate(a)) / 86400000);
}

function formatDateHuman(s) {
  if (!s) return "—";
  const d = strToDate(s);
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" });
}

function formatEUR(n) {
  return new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Math.round(n || 0)) + " €";
}

function dayOfYear(d) {
  const start = new Date(d.getFullYear(), 0, 0);
  return Math.floor((d - start) / 86400000);
}

/* -------------------------------------------------------------------------
   État — chargement / sauvegarde / init
   ------------------------------------------------------------------------- */
function defaultState() {
  const today = todayStr();
  return {
    version: 1,
    loops: [
      {
        id: uid(),
        name: "Hypothèse #1",
        startDate: today,
        endDate: null,
        status: "active", // active | pivoted | killed | validated
        endReason: "",
        qualifiedConversations: 0,
        paidClients: 0,
        painScores: [], // {date, score}
      },
    ],
    activeLoopId: null, // set below
    dailyLogs: {}, // { 'YYYY-MM-DD': { contacts: number } }
    insights: [], // {id, date, loopId, text, createdAt}
    mrrHistory: [], // {date, value}
    settings: {
      dailyLabel: "Contacts terrain",
      dailyTarget: 15,
      mrrGoal: 15000,
    },
  };
}

let state = load();
if (!state) {
  state = defaultState();
  state.activeLoopId = state.loops[0].id;
  save();
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.loops)) return null;
    return parsed;
  } catch (e) {
    console.error("MISSION CONTROL: échec de lecture du localStorage", e);
    return null;
  }
}

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function getActiveLoop() {
  return state.loops.find((l) => l.id === state.activeLoopId) || state.loops[state.loops.length - 1];
}

function getLoop(id) {
  return state.loops.find((l) => l.id === id);
}

/* -------------------------------------------------------------------------
   Logique métier
   ------------------------------------------------------------------------- */
function getDailyLog(date) {
  return state.dailyLogs[date] || { contacts: 0 };
}

function setContactsForToday(n) {
  const t = todayStr();
  const v = Math.max(0, Math.round(n));
  state.dailyLogs[t] = { contacts: v };
  save();
}

function incrementContactsToday(delta) {
  const t = todayStr();
  const cur = getDailyLog(t).contacts;
  setContactsForToday(cur + delta);
}

function computeStreak() {
  const target = state.settings.dailyTarget || 1;
  let streak = 0;
  let cursor = todayStr();
  const today = todayStr();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const log = state.dailyLogs[cursor];
    if (log && log.contacts >= target) {
      streak++;
      cursor = addDays(cursor, -1);
      continue;
    }
    if (!log && cursor === today) {
      // Aujourd'hui pas encore loggé : journée en cours, ne casse pas le streak.
      cursor = addDays(cursor, -1);
      continue;
    }
    break;
  }
  return streak;
}

function latestMrr() {
  if (state.mrrHistory.length === 0) return 0;
  const sorted = [...state.mrrHistory].sort((a, b) => (a.date < b.date ? -1 : 1));
  return sorted[sorted.length - 1].value;
}

function mrrAtOrBefore(dateStr) {
  const candidates = state.mrrHistory.filter((m) => m.date <= dateStr).sort((a, b) => (a.date < b.date ? -1 : 1));
  return candidates.length ? candidates[candidates.length - 1].value : null;
}

function setTodayMrr(value) {
  const t = todayStr();
  const v = Math.max(0, Math.round(value));
  const existing = state.mrrHistory.find((m) => m.date === t);
  if (existing) existing.value = v;
  else state.mrrHistory.push({ date: t, value: v });
  save();
}

function painAverage(loop) {
  if (!loop.painScores.length) return null;
  const sum = loop.painScores.reduce((a, p) => a + p.score, 0);
  return sum / loop.painScores.length;
}

/* -------------------------------------------------------------------------
   Rendu — Loop bar
   ------------------------------------------------------------------------- */
const STATUS_LABEL = { active: "ACTIVE", pivoted: "PIVOTÉE", killed: "TUÉE", validated: "VALIDÉE" };

function renderLoopBar() {
  const loop = getActiveLoop();
  const days = daysBetween(loop.startDate, todayStr());
  document.getElementById("loopBar").innerHTML = `
    <div class="loop-info">
      <div class="loop-eyebrow">Boucle active — Jour ${days}</div>
      <div class="loop-name-row">
        <span class="loop-name" id="loopNameDisplay" data-action="edit-loop-name">${escapeHtml(loop.name)}</span>
        <span class="badge badge-${loop.status}">${STATUS_LABEL[loop.status]}</span>
      </div>
      <div class="loop-meta">Démarrée le ${formatDateHuman(loop.startDate)}</div>
    </div>
    <button class="btn btn-accent" data-action="open-new-loop">NOUVELLE BOUCLE</button>
  `;
}

function startEditLoopName() {
  const loop = getActiveLoop();
  const row = document.querySelector(".loop-name-row");
  row.innerHTML = `
    <input class="loop-edit-input" id="loopNameInput" value="${escapeHtml(loop.name)}" maxlength="80" />
    <button class="btn btn-sm btn-accent" data-action="save-loop-name">OK</button>
  `;
  const input = document.getElementById("loopNameInput");
  input.focus();
  input.select();
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveLoopName();
    if (e.key === "Escape") renderLoopBar();
  });
}

function saveLoopName() {
  const input = document.getElementById("loopNameInput");
  const val = input.value.trim();
  if (val) getActiveLoop().name = val;
  save();
  renderLoopBar();
}

/* -------------------------------------------------------------------------
   Rendu — Daily execution
   ------------------------------------------------------------------------- */
function renderDailyExecution() {
  const log = getDailyLog(todayStr());
  const target = state.settings.dailyTarget || 1;
  const ratio = log.contacts / target;
  const statusClass = ratio >= 1 ? "status-green" : ratio >= 0.5 ? "status-amber" : "status-red";
  const fillColor = ratio >= 1 ? "var(--green)" : ratio >= 0.5 ? "var(--accent)" : "var(--red)";
  const pct = Math.min(100, Math.round(ratio * 100));

  document.getElementById("dailyExecutionCard").innerHTML = `
    <div class="exec-top">
      <div>
        <div class="exec-label-row">
          <span class="exec-status-dot ${statusClass}"></span>
          <span class="exec-label" id="execLabel" data-action="edit-daily-label">${escapeHtml(state.settings.dailyLabel)}</span>
        </div>
        <div class="exec-count-wrap">
          <span class="exec-count">${log.contacts}</span>
          <span class="exec-target">/ ${target} objectif</span>
        </div>
      </div>
      <div class="exec-controls">
        <button class="exec-btn" data-action="dec-contact">−</button>
        <input type="number" class="exec-input" id="contactsInput" value="${log.contacts}" min="0" />
        <button class="exec-btn" data-action="inc-contact">+</button>
      </div>
    </div>
    <div class="progress-bar-track"><div class="progress-bar-fill" style="width:${pct}%; background:${fillColor}"></div></div>
    <div class="target-edit mt-8">
      Objectif quotidien :
      <input type="number" id="targetInput" value="${target}" min="1" data-action="commit-target" />
    </div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — MRR
   ------------------------------------------------------------------------- */
function renderMrrCard() {
  const current = latestMrr();
  const goal = state.settings.mrrGoal || 1;
  const pct = Math.min(100, Math.round((current / goal) * 100));
  document.getElementById("mrrCard").innerHTML = `
    <div class="card-title">MRR</div>
    <div class="stat-big">${formatEUR(current)}</div>
    <div class="stat-sub">${pct}% de l'objectif 6 mois</div>
    <div class="progress-bar-track"><div class="progress-bar-fill" style="width:${pct}%; background:var(--accent)"></div></div>
    <div class="mrr-goal-line"><span>Objectif : ${formatEUR(goal)}</span></div>
    <div class="field-row">
      <input type="number" id="mrrInput" placeholder="MRR actuel (€)" value="${current || ""}" min="0" />
      <button class="btn btn-accent btn-sm" data-action="save-mrr">ENREGISTRER</button>
    </div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — Signal de validation (scopé à la boucle active)
   ------------------------------------------------------------------------- */
function renderValidationCard() {
  const loop = getActiveLoop();
  const avg = painAverage(loop);
  document.getElementById("validationCard").innerHTML = `
    <div class="card-title">Signal de validation — boucle en cours</div>
    <div class="metric-pair">
      <div class="metric-box">
        <div class="metric-box-label">Conversations qualifiées</div>
        <div class="metric-box-value">${loop.qualifiedConversations}</div>
        <div class="metric-box-controls">
          <button class="btn btn-sm" data-action="dec-qualified">−1</button>
          <button class="btn btn-sm btn-accent" data-action="inc-qualified">+1</button>
        </div>
      </div>
      <div class="metric-box">
        <div class="metric-box-label">Clients payants</div>
        <div class="metric-box-value">${loop.paidClients}</div>
        <div class="metric-box-controls">
          <button class="btn btn-sm" data-action="dec-clients">−1</button>
          <button class="btn btn-sm btn-accent" data-action="inc-clients">+1</button>
        </div>
      </div>
    </div>
    <div class="metric-box-label">Intensité du pain (dernière conversation)</div>
    <div class="pain-row mt-8">
      <div class="pain-scale">
        ${[1, 2, 3, 4, 5].map((n) => `<div class="pain-dot" data-action="add-pain" data-score="${n}">${n}</div>`).join("")}
      </div>
    </div>
    <div class="pain-avg">
      Moyenne : <strong>${avg !== null ? avg.toFixed(1) : "—"}</strong> / 5
      <span class="text-faint">(${loop.painScores.length} note${loop.painScores.length > 1 ? "s" : ""})</span>
    </div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — Citation du jour
   ------------------------------------------------------------------------- */
function renderQuoteCard() {
  const idx = dayOfYear(new Date()) % QUOTES.length;
  document.getElementById("quoteCard").innerHTML = `
    <div class="card-title">Principe du jour</div>
    <div class="quote-block">${escapeHtml(QUOTES[idx])}</div>
    <div class="quote-index">#${idx + 1} / ${QUOTES.length}</div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — Vue hebdomadaire
   ------------------------------------------------------------------------- */
function renderWeeklyCard() {
  const today = todayStr();
  const weekDates = [];
  for (let i = 6; i >= 0; i--) weekDates.push(addDays(today, -i));
  const prevWeekDates = [];
  for (let i = 13; i >= 7; i--) prevWeekDates.push(addDays(today, -i));

  const sumContacts = (dates) => dates.reduce((a, d) => a + getDailyLog(d).contacts, 0);
  const thisWeekContacts = sumContacts(weekDates);
  const prevWeekContacts = sumContacts(prevWeekDates);

  const mrrNow = latestMrr();
  const mrr7dAgo = mrrAtOrBefore(addDays(today, -7));
  const mrrDelta = mrr7dAgo === null ? null : mrrNow - mrr7dAgo;

  const loop = getActiveLoop();

  let trendTxt;
  if (prevWeekContacts === 0 && thisWeekContacts === 0) {
    trendTxt = "Pas assez de données pour établir une tendance.";
  } else if (thisWeekContacts > prevWeekContacts) {
    trendTxt = `Terrain en hausse : ${thisWeekContacts} contacts vs ${prevWeekContacts} la semaine précédente.`;
  } else if (thisWeekContacts < prevWeekContacts) {
    trendTxt = `Terrain en baisse : ${thisWeekContacts} contacts vs ${prevWeekContacts} la semaine précédente.`;
  } else {
    trendTxt = `Rythme stable : ${thisWeekContacts} contacts, identique à la semaine précédente.`;
  }

  document.getElementById("weeklyCard").innerHTML = `
    <div class="card-title">Semaine en cours</div>
    <div class="weekly-grid">
      <div>
        <div class="weekly-stat-label">Contacts terrain (7j)</div>
        <div class="weekly-stat-value">${thisWeekContacts}</div>
      </div>
      <div>
        <div class="weekly-stat-label">Évolution MRR (7j)</div>
        <div class="weekly-stat-value">${mrrDelta === null ? "—" : (mrrDelta >= 0 ? "+" : "") + formatEUR(mrrDelta)}</div>
      </div>
      <div>
        <div class="weekly-stat-label">Boucle active</div>
        <div class="weekly-stat-value" style="font-size:14px">${escapeHtml(loop.name)}</div>
      </div>
      <div>
        <div class="weekly-stat-label">Streak</div>
        <div class="weekly-stat-value">${computeStreak()} j</div>
      </div>
    </div>
    <div class="trend-line">${trendTxt}</div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — Journal d'insights
   ------------------------------------------------------------------------- */
function renderJournalCard() {
  const today = todayStr();
  const loop = getActiveLoop();
  const todayEntries = state.insights
    .filter((i) => i.date === today)
    .sort((a, b) => b.createdAt - a.createdAt);

  document.getElementById("journalCard").innerHTML = `
    <div class="card-title">Journal d'insights — aujourd'hui</div>
    <textarea class="journal-input" id="journalInput" placeholder="Un insight terrain, une objection récurrente, un signal fort ou faible..."></textarea>
    <div class="field-row">
      <div></div>
      <button class="btn btn-accent btn-sm" data-action="add-insight">AJOUTER</button>
    </div>
    <div class="journal-list">
      ${
        todayEntries.length
          ? todayEntries
              .map(
                (e) => `
        <div class="journal-entry">
          <div class="journal-entry-meta"><span class="journal-loop-tag">${escapeHtml(getLoop(e.loopId)?.name || "—")}</span><span>${new Date(e.createdAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</span></div>
          <div class="journal-entry-text">${escapeHtml(e.text)}</div>
        </div>`
              )
              .join("")
          : `<div class="empty-state">Aucun insight noté aujourd'hui pour ${escapeHtml(loop.name)}.</div>`
      }
    </div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — Historique : graphique MRR
   ------------------------------------------------------------------------- */
function renderMrrChartCard() {
  const points = [...state.mrrHistory].sort((a, b) => (a.date < b.date ? -1 : 1));
  const el = document.getElementById("mrrChartCard");

  if (points.length < 2) {
    el.innerHTML = `
      <div class="card-title">Évolution du MRR</div>
      <div class="empty-state">Ajoute au moins deux points de MRR (onglet Aujourd'hui) pour voir apparaître le graphique.</div>
    `;
    return;
  }

  const W = 800, H = 280, PAD_L = 54, PAD_R = 20, PAD_T = 20, PAD_B = 34;
  const t0 = strToDate(points[0].date).getTime();
  const t1 = strToDate(points[points.length - 1].date).getTime();
  const tSpan = Math.max(1, t1 - t0);
  const maxVal = Math.max(...points.map((p) => p.value), state.settings.mrrGoal) * 1.08;

  const xOf = (dateStr) => PAD_L + ((strToDate(dateStr).getTime() - t0) / tSpan) * (W - PAD_L - PAD_R);
  const yOf = (val) => PAD_T + (1 - val / maxVal) * (H - PAD_T - PAD_B);

  const pathD = points.map((p, i) => `${i === 0 ? "M" : "L"} ${xOf(p.date).toFixed(1)} ${yOf(p.value).toFixed(1)}`).join(" ");

  const goalY = yOf(state.settings.mrrGoal);

  // Marqueurs verticaux : début de chaque boucle
  const loopMarkers = state.loops
    .filter((l) => strToDate(l.startDate).getTime() >= t0 && strToDate(l.startDate).getTime() <= t1)
    .map((l) => {
      const x = xOf(l.startDate);
      return `
        <line x1="${x.toFixed(1)}" y1="${PAD_T}" x2="${x.toFixed(1)}" y2="${H - PAD_B}" stroke="var(--border)" stroke-width="1" stroke-dasharray="3,3" />
        <text x="${x.toFixed(1)}" y="${PAD_T - 6}" fill="var(--text-faint)" font-size="9" text-anchor="middle">${escapeHtml(l.name.slice(0, 14))}</text>
      `;
    })
    .join("");

  const yGrid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const val = maxVal * f;
    const y = yOf(val);
    return `
      <line x1="${PAD_L}" y1="${y.toFixed(1)}" x2="${W - PAD_R}" y2="${y.toFixed(1)}" stroke="var(--border-soft)" stroke-width="1" />
      <text x="${PAD_L - 8}" y="${(y + 3).toFixed(1)}" fill="var(--text-faint)" font-size="9" text-anchor="end">${formatEUR(val).replace(" €", "")}</text>
    `;
  }).join("");

  const dots = points
    .map((p) => `<circle cx="${xOf(p.date).toFixed(1)}" cy="${yOf(p.value).toFixed(1)}" r="3" fill="var(--accent)"><title>${formatDateHuman(p.date)} — ${formatEUR(p.value)}</title></circle>`)
    .join("");

  el.innerHTML = `
    <div class="card-title">Évolution du MRR <span class="text-faint" style="font-weight:600;text-transform:none;letter-spacing:0">pointillés = changement de boucle</span></div>
    <div class="chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
        ${yGrid}
        <line x1="${PAD_L}" y1="${goalY.toFixed(1)}" x2="${W - PAD_R}" y2="${goalY.toFixed(1)}" stroke="var(--green)" stroke-width="1" stroke-dasharray="5,4" />
        <text x="${W - PAD_R}" y="${(goalY - 5).toFixed(1)}" fill="var(--green)" font-size="9" text-anchor="end">Objectif</text>
        ${loopMarkers}
        <path d="${pathD}" fill="none" stroke="var(--accent)" stroke-width="2" />
        ${dots}
        <text x="${PAD_L}" y="${H - 8}" fill="var(--text-faint)" font-size="9">${formatDateHuman(points[0].date)}</text>
        <text x="${W - PAD_R}" y="${H - 8}" fill="var(--text-faint)" font-size="9" text-anchor="end">${formatDateHuman(points[points.length - 1].date)}</text>
      </svg>
    </div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — Historique : timeline des boucles
   ------------------------------------------------------------------------- */
function renderLoopsTimelineCard() {
  const loops = [...state.loops].sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
  document.getElementById("loopsTimelineCard").innerHTML = `
    <div class="card-title">Historique des boucles</div>
    <div class="timeline">
      ${loops
        .map((l, i) => {
          const end = l.endDate || todayStr();
          const duration = daysBetween(l.startDate, end);
          const mrrAtEnd = mrrAtOrBefore(end);
          return `
        <div class="timeline-item">
          <div class="timeline-dot-col">
            <div class="timeline-dot ${l.status === "active" ? "" : "dim"}"></div>
            ${i < loops.length - 1 ? '<div class="timeline-line"></div>' : ""}
          </div>
          <div class="timeline-body">
            <div class="timeline-header">
              <span class="timeline-title">${escapeHtml(l.name)}</span>
              <span class="badge badge-${l.status}">${STATUS_LABEL[l.status]}</span>
            </div>
            <div class="timeline-dates">${formatDateHuman(l.startDate)} → ${l.endDate ? formatDateHuman(l.endDate) : "en cours"} · ${duration} jour${duration > 1 ? "s" : ""}</div>
            ${l.endReason ? `<div class="timeline-reason">${escapeHtml(l.endReason)}</div>` : ""}
            <div class="timeline-results">
              <div class="timeline-result">MRR à ce stade : <strong>${mrrAtEnd !== null ? formatEUR(mrrAtEnd) : "—"}</strong></div>
              <div class="timeline-result">Clients signés : <strong>${l.paidClients}</strong></div>
              <div class="timeline-result">Conversations qualifiées : <strong>${l.qualifiedConversations}</strong></div>
            </div>
          </div>
        </div>`;
        })
        .join("")}
    </div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — Historique : journal complet
   ------------------------------------------------------------------------- */
function renderJournalHistoryCard() {
  const filterId = document.getElementById("journalFilterLoop")?.value || "all";
  const entries = [...state.insights]
    .filter((e) => filterId === "all" || e.loopId === filterId)
    .sort((a, b) => b.createdAt - a.createdAt);

  const options = [`<option value="all">Toutes les boucles</option>`]
    .concat(state.loops.map((l) => `<option value="${l.id}" ${filterId === l.id ? "selected" : ""}>${escapeHtml(l.name)}</option>`))
    .join("");

  document.getElementById("journalHistoryCard").innerHTML = `
    <div class="card-title">
      Journal complet
      <select class="select-inline" id="journalFilterLoop" data-action="filter-journal">${options}</select>
    </div>
    <div class="journal-list">
      ${
        entries.length
          ? entries
              .map(
                (e) => `
        <div class="journal-entry">
          <div class="journal-entry-meta">
            <span class="journal-loop-tag">${escapeHtml(getLoop(e.loopId)?.name || "boucle supprimée")}</span>
            <span>${formatDateHuman(e.date)}</span>
          </div>
          <div class="journal-entry-text">${escapeHtml(e.text)}</div>
        </div>`
              )
              .join("")
          : `<div class="empty-state">Aucune entrée pour ce filtre.</div>`
      }
    </div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — Réglages
   ------------------------------------------------------------------------- */
function renderSettingsCard() {
  document.getElementById("settingsCard").innerHTML = `
    <div class="card-title">Réglages</div>
    <div class="settings-row">
      <div>
        <div class="settings-label">Libellé du compteur quotidien</div>
        <div class="settings-sub">Ex : "Contacts terrain", "Cold calls", "DMs envoyés"...</div>
      </div>
      <input type="text" id="settingsLabel" value="${escapeHtml(state.settings.dailyLabel)}" data-action="commit-settings-label" />
    </div>
    <div class="settings-row">
      <div>
        <div class="settings-label">Objectif quotidien</div>
      </div>
      <input type="number" id="settingsTarget" value="${state.settings.dailyTarget}" min="1" data-action="commit-settings-target" />
    </div>
    <div class="settings-row">
      <div>
        <div class="settings-label">Objectif MRR à 6 mois</div>
      </div>
      <input type="number" id="settingsGoal" value="${state.settings.mrrGoal}" min="0" step="100" data-action="commit-settings-goal" />
    </div>
  `;
}

function renderDangerCard() {
  document.getElementById("dangerCard").innerHTML = `
    <div class="card-title">Zone sensible</div>
    <div class="settings-row">
      <div>
        <div class="settings-label">Réinitialiser toutes les données</div>
        <div class="settings-sub">Efface définitivement boucles, MRR, journal et réglages.</div>
      </div>
      <button class="btn btn-danger btn-sm" data-action="reset-all">RÉINITIALISER</button>
    </div>
  `;
}

/* -------------------------------------------------------------------------
   Rendu — Modal nouvelle boucle
   ------------------------------------------------------------------------- */
let newLoopStatus = "pivoted";

function openNewLoopModal() {
  newLoopStatus = "pivoted";
  const loop = getActiveLoop();
  document.getElementById("newLoopModal").innerHTML = `
    <h2>Clore "${escapeHtml(loop.name)}"</h2>
    <div class="modal-field">
      <label>Issue de cette boucle</label>
      <div class="status-options" id="statusOptions">
        <div class="status-option selected" data-status="pivoted">PIVOT</div>
        <div class="status-option" data-status="killed">KILL</div>
        <div class="status-option" data-status="validated">VALIDÉE</div>
      </div>
    </div>
    <div class="modal-field">
      <label>Raison (optionnel)</label>
      <textarea id="endReasonInput" placeholder="Ce qui a fonctionné ou non, pourquoi cette décision..."></textarea>
    </div>
    <div class="modal-field">
      <label>Nom de la nouvelle hypothèse</label>
      <input type="text" id="newLoopNameInput" placeholder="Ex : Agents IA pour cabinets compta" maxlength="80" />
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-action="close-modal">ANNULER</button>
      <button class="btn btn-accent" data-action="confirm-new-loop">DÉMARRER LA BOUCLE</button>
    </div>
  `;
  document.getElementById("modalOverlay").classList.remove("hidden");
  document.querySelectorAll("#statusOptions .status-option").forEach((opt) => {
    opt.addEventListener("click", () => {
      newLoopStatus = opt.dataset.status;
      document.querySelectorAll("#statusOptions .status-option").forEach((o) => o.classList.toggle("selected", o === opt));
    });
  });
  document.getElementById("newLoopNameInput").focus();
}

function closeModal() {
  document.getElementById("modalOverlay").classList.add("hidden");
}

function confirmNewLoop() {
  const name = document.getElementById("newLoopNameInput").value.trim();
  const reason = document.getElementById("endReasonInput").value.trim();
  if (!name) {
    document.getElementById("newLoopNameInput").focus();
    return;
  }
  const current = getActiveLoop();
  current.status = newLoopStatus;
  current.endReason = reason;
  current.endDate = todayStr();

  const fresh = {
    id: uid(),
    name,
    startDate: todayStr(),
    endDate: null,
    status: "active",
    endReason: "",
    qualifiedConversations: 0,
    paidClients: 0,
    painScores: [],
  };
  state.loops.push(fresh);
  state.activeLoopId = fresh.id;
  save();
  closeModal();
  renderAll();
}

/* -------------------------------------------------------------------------
   Rendu global
   ------------------------------------------------------------------------- */
function renderAll() {
  document.getElementById("streakNum").textContent = computeStreak();
  renderLoopBar();
  renderDailyExecution();
  renderMrrCard();
  renderValidationCard();
  renderQuoteCard();
  renderWeeklyCard();
  renderJournalCard();
  renderMrrChartCard();
  renderLoopsTimelineCard();
  renderJournalHistoryCard();
  renderSettingsCard();
  renderDangerCard();
}

/* -------------------------------------------------------------------------
   Tabs
   ------------------------------------------------------------------------- */
function switchTab(tab) {
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === "tab-" + tab));
}

/* -------------------------------------------------------------------------
   Délégation d'événements (survit aux re-rendus)
   ------------------------------------------------------------------------- */
document.addEventListener("click", (e) => {
  const tabBtn = e.target.closest(".tab-btn");
  if (tabBtn) {
    switchTab(tabBtn.dataset.tab);
    return;
  }

  const actionEl = e.target.closest("[data-action]");
  if (!actionEl) {
    if (e.target === document.getElementById("modalOverlay")) closeModal();
    return;
  }
  const action = actionEl.dataset.action;

  switch (action) {
    case "edit-loop-name":
      startEditLoopName();
      break;
    case "save-loop-name":
      saveLoopName();
      break;
    case "open-new-loop":
      openNewLoopModal();
      break;
    case "close-modal":
      closeModal();
      break;
    case "confirm-new-loop":
      confirmNewLoop();
      break;
    case "edit-daily-label":
      startEditDailyLabel();
      break;
    case "inc-contact":
      incrementContactsToday(1);
      renderDailyExecution();
      renderWeeklyStreakBits();
      break;
    case "dec-contact":
      incrementContactsToday(-1);
      renderDailyExecution();
      renderWeeklyStreakBits();
      break;
    case "save-mrr": {
      const val = parseFloat(document.getElementById("mrrInput").value);
      if (!isNaN(val)) {
        setTodayMrr(val);
        renderMrrCard();
        renderMrrChartCard();
        renderWeeklyCard();
        renderLoopsTimelineCard();
      }
      break;
    }
    case "inc-qualified":
      getActiveLoop().qualifiedConversations++;
      save();
      renderValidationCard();
      break;
    case "dec-qualified":
      getActiveLoop().qualifiedConversations = Math.max(0, getActiveLoop().qualifiedConversations - 1);
      save();
      renderValidationCard();
      break;
    case "inc-clients":
      getActiveLoop().paidClients++;
      save();
      renderValidationCard();
      break;
    case "dec-clients":
      getActiveLoop().paidClients = Math.max(0, getActiveLoop().paidClients - 1);
      save();
      renderValidationCard();
      break;
    case "add-pain": {
      const score = Number(actionEl.dataset.score);
      getActiveLoop().painScores.push({ date: todayStr(), score });
      save();
      renderValidationCard();
      break;
    }
    case "add-insight": {
      const input = document.getElementById("journalInput");
      const text = input.value.trim();
      if (text) {
        state.insights.push({ id: uid(), date: todayStr(), loopId: state.activeLoopId, text, createdAt: Date.now() });
        save();
        renderJournalCard();
        renderJournalHistoryCard();
      }
      break;
    }
    case "reset-all":
      if (confirm("Réinitialiser MISSION CONTROL ? Toutes les données (boucles, MRR, journal) seront perdues définitivement.")) {
        if (confirm("Confirme une dernière fois : suppression totale et irréversible ?")) {
          localStorage.removeItem(STORAGE_KEY);
          state = defaultState();
          state.activeLoopId = state.loops[0].id;
          save();
          renderAll();
          switchTab("dashboard");
        }
      }
      break;
  }
});

// Contacts : saisie directe dans le champ numérique
document.addEventListener("change", (e) => {
  if (e.target.id === "contactsInput") {
    setContactsForToday(parseInt(e.target.value, 10) || 0);
    renderDailyExecution();
    document.getElementById("streakNum").textContent = computeStreak();
  }
  if (e.target.id === "targetInput" || e.target.dataset.action === "commit-target") {
    const v = Math.max(1, parseInt(e.target.value, 10) || 1);
    state.settings.dailyTarget = v;
    save();
    renderDailyExecution();
    document.getElementById("streakNum").textContent = computeStreak();
  }
  if (e.target.id === "settingsLabel") {
    state.settings.dailyLabel = e.target.value.trim() || "Contacts terrain";
    save();
    renderDailyExecution();
  }
  if (e.target.id === "settingsTarget") {
    state.settings.dailyTarget = Math.max(1, parseInt(e.target.value, 10) || 1);
    save();
    renderDailyExecution();
    document.getElementById("streakNum").textContent = computeStreak();
  }
  if (e.target.id === "settingsGoal") {
    state.settings.mrrGoal = Math.max(0, parseFloat(e.target.value) || 0);
    save();
    renderMrrCard();
    renderMrrChartCard();
  }
  if (e.target.id === "journalFilterLoop") {
    renderJournalHistoryCard();
  }
});

function renderWeeklyStreakBits() {
  document.getElementById("streakNum").textContent = computeStreak();
  renderWeeklyCard();
}

function startEditDailyLabel() {
  const row = document.querySelector(".exec-label-row");
  const current = state.settings.dailyLabel;
  row.innerHTML = `
    <input type="text" id="labelEditInput" value="${escapeHtml(current)}" maxlength="40" style="background:var(--bg-elev);border:1px solid var(--accent);border-radius:6px;padding:4px 8px;font-size:12px;font-weight:700;" />
    <button class="btn btn-sm btn-accent" data-action="save-daily-label">OK</button>
  `;
  const input = document.getElementById("labelEditInput");
  input.focus();
  input.select();
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      state.settings.dailyLabel = input.value.trim() || "Contacts terrain";
      save();
      renderDailyExecution();
    }
    if (e.key === "Escape") renderDailyExecution();
  });
}
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-action='save-daily-label']")) {
    const input = document.getElementById("labelEditInput");
    state.settings.dailyLabel = input.value.trim() || "Contacts terrain";
    save();
    renderDailyExecution();
  }
});

/* -------------------------------------------------------------------------
   Boot
   ------------------------------------------------------------------------- */
renderAll();
