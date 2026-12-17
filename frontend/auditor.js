// Audit view: read-only, technical view of any competition.
// Open to the organizer and to auditors approved in the factory contract.
import {
  ethers, app, $, fmt, nameOf, short, isOwner, poolAt,
  setupWallet, renderPhaseTrack, startLiveUpdates, describeEvent, runTransaction, moneyFlow,
} from "./common.js";

let selected = null;   // competition id picked in the dropdown (null = latest)

async function refresh() {
  if (!isOwner() && !app.isAuditor) {
    $("console").classList.add("hidden");
    $("denied").classList.remove("hidden");
    return;
  }
  $("denied").classList.add("hidden");
  $("console").classList.remove("hidden");
  $("stepDownPanel").classList.toggle("hidden", !app.isAuditor);   // the organizer has nothing to step down from

  // Competition picker
  const count = app.competitionCount;
  const id = selected ?? count - 1;
  $("competitionPick").innerHTML = Array.from({ length: count }, (_, i) =>
    `<option value="${i}" ${i === id ? "selected" : ""}>Competition #${i + 1}${i === count - 1 ? " (current)" : ""}</option>`
  ).reverse().join("");

  const poolAddress = await app.factory.competitions(id);
  const pool = poolAt(poolAddress);
  const phase = Number(await pool.phase());
  renderPhaseTrack(phase);

  // Vault
  const collected = await pool.prizePool();
  const held = await app.token.balanceOf(poolAddress);
  $("poolAmount").textContent = fmt(collected);
  $("contractBalance").textContent = fmt(held);
  $("moneyFlow").innerHTML = moneyFlow(collected, held);
  $("totalScore").textContent = (await pool.totalScore()).toString();

  // Challenges with their public flag hashes
  const nChallenges = Number(await pool.getChallengeCount());
  const chRows = [];
  for (let i = 0; i < nChallenges; i++) {
    const ch = await pool.challenges(i);
    chRows.push(`<tr><td>${i}</td><td>${ch.points}</td><td class="mono">${ch.flagHash}</td></tr>`);
  }
  $("challengeRows").innerHTML = chRows.join("") || `<tr><td colspan="3" class="muted">No challenges yet.</td></tr>`;

  // Players, and every sealed answer
  const nPlayers = Number(await pool.getPlayerCount());
  const pRows = [], sealRows = [];
  for (let i = 0; i < nPlayers; i++) {
    const addr = await pool.players(i);
    pRows.push(`<tr><td>${nameOf(addr)}</td><td class="mono" title="${addr}">${short(addr)}</td><td>${await pool.scores(addr)}</td></tr>`);
    for (let c = 0; c < nChallenges; c++) {
      const commitment = await pool.commitments(addr, c);
      if (commitment === ethers.ZeroHash) continue;
      const opened = await pool.solved(addr, c);
      const status = opened ? `<span class="pill open">Opened</span>`
        : phase >= 3 ? `<span class="pill bad">Never opened</span>` : `<span class="pill wait">Sealed</span>`;
      sealRows.push(`<tr><td>${nameOf(addr)}</td><td>#${c}</td><td class="mono">${commitment}</td><td>${status}</td></tr>`);
    }
  }
  $("playerCount").textContent = nPlayers;
  $("playerRows").innerHTML = pRows.join("") || `<tr><td colspan="3" class="muted">Nobody has joined yet.</td></tr>`;
  $("sealRows").innerHTML = sealRows.join("") || `<tr><td colspan="4" class="muted">No sealed answers yet.</td></tr>`;

  // Ledger: events with their transaction receipts
  const events = (await pool.queryFilter("*", 0)).slice(-30).reverse();
  const lRows = [];
  for (const e of events) {
    const receipt = await e.getTransactionReceipt();
    lRows.push(`<tr><td>${e.blockNumber}</td>
      <td><b>${e.eventName}</b><br><span class="muted">${describeEvent(e) || ""}</span></td>
      <td>${receipt.gasUsed.toLocaleString()}</td>
      <td class="mono">${e.transactionHash.slice(0, 18)}…</td></tr>`);
  }
  $("ledgerRows").innerHTML = lRows.join("") || `<tr><td colspan="4" class="muted">No transactions yet.</td></tr>`;

  // Contract addresses (Etherscan links on Sepolia)
  const link = (addr) => app.networkName === "sepolia"
    ? `<a href="https://sepolia.etherscan.io/address/${addr}" target="_blank" rel="noopener">${addr.slice(0, 12)}…</a>`
    : `<span class="mono">${addr.slice(0, 12)}…</span>`;
  $("contractInfo").innerHTML = `
    <tr><td>Network</td><td>${app.networkName}</td></tr>
    <tr><td>This competition</td><td>${link(poolAddress)}</td></tr>
    <tr><td>Factory</td><td>${link(await app.factory.getAddress())}</td></tr>
    <tr><td>CTF token</td><td>${link(await app.token.getAddress())}</td></tr>
    <tr><td>Organizer</td><td>${link(await pool.owner())}</td></tr>
    <tr><td>Answers close</td><td>${when(await pool.commitDeadline())}</td></tr>
    <tr><td>Reveal ends</td><td>${when(await pool.revealDeadline())}</td></tr>`;
}

// A deadline from the contract (unix seconds) as a local date and time
function when(seconds) {
  return Number(seconds) === 0 ? `<span class="muted">not set yet</span>`
    : `<span class="mono">${new Date(Number(seconds) * 1000).toLocaleString()}</span> <span class="muted">(block time ${seconds})</span>`;
}

// Stepping down changes the auditor role, not a competition
app.snapshot = async () => ({ "Auditor role": (await app.factory.isAuditor(app.me)) ? "yes" : "no" });

$("stepDownBtn").addEventListener("click", async () => {
  if (!confirm("Step down as auditor? Only the organizer can add you back.")) return;
  const ok = await runTransaction("Step down as auditor", [{ label: "Resign", run: () => app.factory.resignAsAuditor() }]);
  if (ok) { app.isAuditor = false; await refresh(); }
});

$("competitionPick").addEventListener("change", (e) => {
  const v = Number(e.target.value);
  selected = v === app.competitionCount - 1 ? null : v;
  refresh();
});

let started = false;
setupWallet(async () => {
  if (started) return refresh();
  started = true;
  startLiveUpdates(refresh);
});
