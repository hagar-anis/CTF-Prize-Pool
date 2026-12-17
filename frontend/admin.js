// Organizer console: add challenges and move the competition through its phases.
// The page only opens for the owner's wallet, but the real protection is
// the onlyOwner modifier in the contract.
import {
  ethers, app, $, fmt, nameOf, escapeHtml, PHASES, isOwner, poolAt,
  setupWallet, renderPhaseTrack, runTransaction, startLiveUpdates, useLatestCompetition,
  timer, isPast, moneyFlow, meter,
} from "./common.js";

const NEXT_STEP = {
  0: { explain: "Players are joining and paying the entry fee. Add your challenges, set the time limits, then start when everyone is in.",
       button: "Start the competition",
       run: () => app.pool.startCompetition(seconds("answer"), seconds("reveal")) },
  1: { explain: "Players are solving challenges and sending sealed answers.",
       button: "Close answers now", run: () => app.pool.startReveal() },
  2: { explain: "Players are opening their seals to earn points.",
       button: "End the competition", run: () => app.pool.endCompetition() },
  3: { explain: "Finished. Players can claim their share of the pool at any time." },
  4: { explain: "Cancelled. Players can take their entry fee back." },
};

// The time typed by the organizer (in seconds or minutes) -> seconds for the contract
const seconds = (name) =>
  BigInt(Math.max(0, Math.round((Number($(`${name}Time`).value) || 0) * Number($(`${name}Unit`).value))));

// What the organizer cares about in "before -> after" (not a personal balance or score)
// Always reads the newest competition from the factory, so "Start a new competition"
// shows the switch from the old competition to the new one.
app.snapshot = async () => {
  const count = await app.factory.getCompetitionCount();
  const poolAddress = await app.factory.latestCompetition();
  const pool = poolAt(poolAddress);
  const { token } = app;
  return {
    "Competition": `#${count}`,
    "Phase": PHASES[Number(await pool.phase())],
    "Challenges": (await pool.getChallengeCount()).toString(),
    "Players": (await pool.getPlayerCount()).toString(),
    "Prize pool": `${fmt(await pool.prizePool())} CTF`,
    "Tokens in contract": `${fmt(await token.balanceOf(poolAddress))} CTF`,
    "Total points": (await pool.totalScore()).toString(),
  };
};

async function refresh() {
  if (!isOwner()) {
    $("console").classList.add("hidden");
    $("denied").classList.remove("hidden");
    return;
  }
  $("denied").classList.add("hidden");
  $("console").classList.remove("hidden");

  const { pool, token, poolAddress } = app;
  const phase = Number(await pool.phase());
  renderPhaseTrack(phase);

  // Phase control
  $("phaseNow").textContent = PHASES[phase];
  const next = NEXT_STEP[phase];
  let explain = next.explain;
  if (phase === 1) {
    const deadline = await pool.commitDeadline();
    explain += isPast(deadline)
      ? " Answer time is over: anyone can now open the reveal."
      : ` Answers close by themselves in ${timer(deadline)}, or you can close them early.`;
  }
  // Nobody can end early: every player must get the full reveal time.
  let revealRunning = false;
  if (phase === 2) {
    const deadline = await pool.revealDeadline();
    const sealed = Number(await pool.sealedCount());
    const opened = Number(await pool.openedCount());
    const allOpened = opened === sealed;
    revealRunning = !isPast(deadline) && !allOpened;
    explain += !isPast(deadline) && allOpened
      ? " Every sealed answer is open, so you can end the competition now."
      : revealRunning
        ? ` The reveal ends in ${timer(deadline)}. Until then, nobody can end it early, not even you, unless every seal has been opened.`
        : " Reveal time is over: you, or any player, can now end the competition.";
    explain += meter(opened, sealed, "sealed answers opened");
  }
  $("phaseExplain").innerHTML = explain;
  // Before starting, the contract needs at least one challenge and one player.
  // Show what is missing and keep the button off, instead of letting it fail.
  let missing = [];
  if (phase === 0) {
    if (Number(await pool.getChallengeCount()) === 0) missing.push("add at least one challenge");
    if (Number(await pool.getPlayerCount()) === 0) missing.push("wait for at least one player to join");
  }
  const hint = missing.length
    ? `<p class="muted" style="margin-top:.6rem">Before you can start: ${missing.join(", then ")}.</p>` : "";
  // Time limits (kept when the page refreshes while you type)
  // (keep what the organizer typed when the page refreshes)
  const keep = (id, fallback) => $(id)?.value || fallback;
  const unitSelect = (name, unit) => `
    <select id="${name}Unit" aria-label="Unit">
      <option value="1" ${unit === "1" ? "selected" : ""}>seconds</option>
      <option value="60" ${unit === "60" ? "selected" : ""}>minutes</option>
    </select>`;
  const timeInputs = phase === 0 ? `
    <div class="time-limits">
      <label>Time to answer <span><input id="answerTime" type="number" min="1" value="${keep("answerTime", "5")}">${unitSelect("answer", keep("answerUnit", "60"))}</span></label>
      <label>Time to reveal <span><input id="revealTime" type="number" min="1" value="${keep("revealTime", "30")}">${unitSelect("reveal", keep("revealUnit", "1"))}</span></label>
      <p class="muted">These are written into the contract. You can close answers early. Once time is up, any player can move the game on, so it can't get stuck.</p>
    </div>` : "";
  $("phaseActions").innerHTML = next.button
    ? `${timeInputs}<button class="btn big" id="nextBtn" ${missing.length || revealRunning ? "disabled" : ""}>${next.button}</button>${hint}` : "";
  $("nextBtn")?.addEventListener("click", () => act(next.button, [{ label: next.button, run: next.run }]));

  $("newCompetition").classList.toggle("hidden", phase < 3);
  $("addBtn").disabled = phase !== 0;
  $("addLocked").textContent = phase !== 0
    ? "Locked: challenges can only be added during Registration, so nobody can change the rules mid-game."
    : "";
  $("cancelBtn").disabled = phase > 1;

  // Vault
  const collected = await pool.prizePool();
  const held = await token.balanceOf(poolAddress);
  $("poolAmount").textContent = fmt(collected);
  $("contractBalance").textContent = fmt(held);
  $("moneyFlow").innerHTML = moneyFlow(collected, held);
  $("totalScore").textContent = (await pool.totalScore()).toString();

  // Challenges
  const count = Number(await pool.getChallengeCount());
  const rows = [];
  for (let i = 0; i < count; i++) {
    const ch = await pool.challenges(i);
    rows.push(`<tr><td>${i}</td><td>${escapeHtml(ch.name)}</td><td>${ch.points}</td></tr>`);
  }
  $("challengeRows").innerHTML = rows.join("") || `<tr><td colspan="3" class="muted">No challenges yet.</td></tr>`;

  // Auditors: rebuild the current list from the AuditorUpdated events
  const updates = await app.factory.queryFilter(app.factory.filters.AuditorUpdated(), 0);
  const auditors = new Map();
  for (const u of updates) auditors.set(u.args.account, u.args.allowed);
  const active = [...auditors].filter(([, allowed]) => allowed).map(([a]) => a);
  $("auditorList").innerHTML = active.map((a) => `
    <li>${nameOf(a)}</li>`).join("")
    || `<li class="muted">No auditors yet.</li>`;

  // Players
  const n = Number(await pool.getPlayerCount());
  $("playerCount").textContent = n;
  const pRows = [];
  for (let i = 0; i < n; i++) {
    const addr = await pool.players(i);
    const claimed = await pool.hasClaimed(addr);
    pRows.push(`<tr><td>${nameOf(addr)}</td><td>${await pool.scores(addr)}</td><td>${claimed ? "yes" : "–"}</td></tr>`);
  }
  $("playerRows").innerHTML = pRows.join("") || `<tr><td colspan="3" class="muted">Nobody has joined yet.</td></tr>`;
}


$("challengeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("chName").value.trim();
  const flag = $("chFlag").value.trim();
  const points = Number($("chPoints").value);
  const flagHash = ethers.keccak256(ethers.toUtf8Bytes(flag));
  const ok = await act(`Add “${name}”`, [{ label: "Add challenge", run: () => app.pool.addChallenge(name, flagHash, points) }]);
  if (ok) e.target.reset();
});

$("newCompetitionForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fee = ethers.parseEther(String($("newFee").value));
  const ok = await runTransaction("Start a new competition",
    [{ label: "Create competition", run: () => app.factory.createCompetition(fee) }]);
  if (ok) { await useLatestCompetition(); await refresh(); }
});

$("auditorForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  // Accept a username (e.g. "carol") or a wallet address
  const input = $("auditorAddress").value.trim();
  const byName = Object.entries(app.usernames || {}).find(([, u]) => u.toLowerCase() === input.toLowerCase());
  const address = byName ? ethers.getAddress(byName[0]) : input;
  if (!ethers.isAddress(address)) return alert("Type a username or a wallet address.");
  const ok = await act("Add auditor", [{ label: "Add auditor", run: () => app.factory.addAuditor(address) }]);
  if (ok) e.target.reset();
});

$("cancelBtn").addEventListener("click", () => {
  if (!confirm("Cancel the competition? Players will be able to take their entry fee back.")) return;
  act("Cancel the competition", [{ label: "Cancel", run: () => app.pool.cancelCompetition() }]);
});

async function act(title, steps) {
  const ok = await runTransaction(title, steps);
  await refresh();
  return ok;
}

let started = false;
setupWallet(async () => {
  if (started) return refresh();
  started = true;
  startLiveUpdates(refresh);
});
