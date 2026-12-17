// Player arena: join, seal answers, reveal them, claim the prize.
import {
  ethers, app, $, fmt, nameOf, isMe, isOwner, escapeHtml,
  setupWallet, renderPhaseTrack, runTransaction, startLiveUpdates,
  poolAt, toast, timer, isPast, prizeSplit,
} from "./common.js";

// Each challenge gets a signal-flag colour for its pennant
const PENNANTS = ["#c8102e", "#1d4ed8", "#f2b705", "#1f7a4d", "#14213d", "#7c3aed"];

// ---------------------------------------------------------------
// The secret salt for each sealed answer is kept in this browser.
// Without it, you cannot open (reveal) your sealed answer later.
// ---------------------------------------------------------------
const secretKey = (id) => `ctf-secret:${app.poolAddress}:${app.me}:${id}`.toLowerCase();
const saveSecret = (id, data) => { try { localStorage.setItem(secretKey(id), JSON.stringify(data)); } catch {} };
const loadSecret = (id) => { try { return JSON.parse(localStorage.getItem(secretKey(id))); } catch { return null; } };

let state = {};
let lastPhase = null;     // to announce phase changes
let lastPool = null;      // to animate the prize pool when it grows
let sealing = null;   // which challenge is currently playing the seal animation

// ---------------------------------------------------------------
// Read everything from the contract (free: no gas)
// ---------------------------------------------------------------
async function refresh() {
  const { pool, token, me, poolAddress } = app;
  const phase = Number(await pool.phase());
  const fee = await pool.entryFee();
  state = {
    phase, fee,
    prizePool: await pool.prizePool(),
    totalScore: await pool.totalScore(),
    registered: await pool.isRegistered(me),
    myScore: await pool.scores(me),
    claimed: await pool.hasClaimed(me),
    balance: await token.balanceOf(me),
    allowance: await token.allowance(me, poolAddress),
    usedFaucet: await token.hasClaimedFaucet(me),
    contractBalance: await token.balanceOf(poolAddress),
    commitDeadline: await pool.commitDeadline(),
    revealDeadline: await pool.revealDeadline(),
  };
  // Has the current stage's time run out? Then anyone can move the game on.
  state.answersOver = phase === 1 && isPast(state.commitDeadline);
  state.revealOver = phase === 2 && isPast(state.revealDeadline);
  // Everyone already opened their seals: nothing left to wait for
  state.allOpened = phase === 2 && (await pool.openedCount()) === (await pool.sealedCount());

  renderPhaseTrack(phase);
  if (lastPhase !== null && phase !== lastPhase) announcePhase(phase);
  lastPhase = phase;
  countUp($("poolAmount"), lastPool ?? state.prizePool, state.prizePool);
  lastPool = state.prizePool;
  $("entryFee").textContent = `${fmt(fee)} CTF`;
  $("playerCount").textContent = (await pool.getPlayerCount()).toString();
  $("vaultCaption").textContent =
    phase === 3 ? "Winners can now claim their share" :
    phase === 4 ? "Cancelled: every player can take their fee back" :
    "Held by the contract until the competition ends";

  renderActionArea();
  await renderEarlierCompetitions();
  await renderChallenges();
  await renderScoreboard();
}

// ---------------------------------------------------------------
// "Your status": shows only the next thing you can do
// ---------------------------------------------------------------
function renderActionArea() {
  const s = state;
  const area = $("actionArea");
  const myShare = s.totalScore > 0n ? (s.prizePool * s.myScore) / s.totalScore : 0n;
  let html = "";

  if (isOwner()) {
    area.innerHTML = `
      <p class="status-line">You are the organizer of this competition.</p>
      <p class="muted">Organizers don't play. Add challenges and move the competition forward from the console.</p>
      <div class="row"><a class="btn" href="admin.html">Open the organizer console</a></div>`;
    return;
  }
  if (app.isAuditor) {
    area.innerHTML = `
      <p class="status-line">You are an auditor of this competition.</p>
      <p class="muted">Auditors don't play, so they stay independent. Verify the competition from the audit view.</p>
      <div class="row"><a class="btn" href="auditor.html">Open the audit view</a></div>`;
    return;
  }

  if (s.phase === 0) {
    if (s.registered) {
      html = `<p class="status-line">You're in. Waiting for the organizer to start the competition.</p>`;
    } else {
      const needTokens = s.balance < s.fee;
      html = `
        <p class="status-line">Join the competition for ${fmt(s.fee)} CTF.</p>
        <p class="muted">Your balance: ${fmt(s.balance)} CTF. Joining takes two signatures: first you allow the
        contract to take the fee (ERC-20 approve), then you register and the fee moves into the pool.</p>
        <div class="row">
          ${needTokens ? `<button class="btn ghost" id="faucetBtn" ${s.usedFaucet ? "disabled" : ""}>Get 100 test CTF</button>` : ""}
          <button class="btn big" id="joinBtn" ${needTokens ? "disabled" : ""}>Join for ${fmt(s.fee)} CTF</button>
        </div>`;
    }
  } else if (s.phase === 1 && s.answersOver) {
    html = `<p class="status-line">Time's up. No more answers are accepted.</p>
      <p class="muted">The organizer hasn't opened the reveal yet. The deadline is in the contract, so any player can open it.</p>
      ${s.registered ? `<div class="row"><button class="btn big" id="advanceBtn">Open the reveal</button></div>` : ""}`;
  } else if (s.phase === 1) {
    html = s.registered
      ? `<p class="status-line clock-line">The competition is live. Answers close in ${timer(s.commitDeadline)}</p>
         <p class="muted">Seal a flag as soon as you find it. Sealing sends only a hash of your flag, your address and a random secret. Copying it is useless to anyone else.</p>`
      : `<p class="status-line">The competition already started. Registration is closed.</p>`;
  } else if (s.phase === 2 && s.allOpened && !s.revealOver) {
    html = `<p class="status-line">Every sealed answer has been opened.</p>
      <p class="muted">Nobody is left waiting, so the competition can end now and the prizes can be claimed.</p>
      ${s.registered ? `<div class="row"><button class="btn big" id="endBtn">End the competition</button></div>` : ""}`;
  } else if (s.phase === 2 && s.revealOver) {
    html = `<p class="status-line">The reveal time is over. Seals can no longer be opened.</p>
      <p class="muted">Any player can now end the competition so the prizes can be claimed.</p>
      ${s.registered ? `<div class="row"><button class="btn big" id="endBtn">End the competition</button></div>` : ""}`;
  } else if (s.phase === 2) {
    html = s.registered
      ? `<p class="status-line clock-line">Answers are closed. Open your seals within ${timer(s.revealDeadline)}</p>
         <p class="muted">A seal that isn't opened in time earns no points. Copying a revealed flag now doesn't help anyone: no new seals are accepted.</p>`
      : `<p class="status-line">The reveal phase is running.</p>`;
  } else if (s.phase === 3) {
    if (s.claimed) html = `<p class="status-line">Prize claimed. Well played.</p>`;
    else if (s.myScore > 0n) html = `
      <p class="status-line">You scored ${s.myScore} points. Your share is ${fmt(myShare)} CTF.</p>
      <div class="row"><button class="btn big" id="claimBtn">Claim ${fmt(myShare)} CTF</button></div>`;
    else html = `<p class="status-line">The competition has ended. You did not score this time.</p>`;
  } else if (s.phase === 4) {
    if (!s.registered) html = `<p class="status-line">The competition was cancelled.</p>`;
    else if (s.claimed) html = `<p class="status-line">Your entry fee was refunded.</p>`;
    else html = `
      <p class="status-line">The competition was cancelled. Take your ${fmt(s.fee)} CTF back.</p>
      <div class="row"><button class="btn big red" id="refundBtn">Refund ${fmt(s.fee)} CTF</button></div>`;
  }
  area.innerHTML = html;

  $("faucetBtn")?.addEventListener("click", () =>
    act("Get test tokens", [{ label: "Faucet", run: () => app.token.faucet() }]));
  $("joinBtn")?.addEventListener("click", async () => {
    // Always read fresh values at click time, for exactly this competition's contract
    const pool = app.pool;
    const poolAddress = await pool.getAddress();
    const fee = await pool.entryFee();
    const allowance = await app.token.allowance(app.me, poolAddress);
    const steps = [];
    if (allowance < fee) steps.push({ label: "Approve fee", run: () => app.token.approve(poolAddress, fee) });
    steps.push({
      label: "Register",
      run: async () => {
        // Make sure the approval is visible on the blockchain before registering
        for (let i = 0; i < 20 && (await app.token.allowance(app.me, poolAddress)) < fee; i++) {
          await new Promise((r) => setTimeout(r, 250));
        }
        return pool.register();
      },
    });
    act("Join the competition", steps);
  });
  $("claimBtn")?.addEventListener("click", async () => {
    if (await act("Claim prize", [{ label: "Claim", run: () => app.pool.claimPrize() }])) confetti();
  });
  $("advanceBtn")?.addEventListener("click", () =>
    act("Open the reveal", [{ label: "Open the reveal", run: () => app.pool.startReveal() }]));
  $("endBtn")?.addEventListener("click", () =>
    act("End the competition", [{ label: "End", run: () => app.pool.endCompetition() }]));
  $("refundBtn")?.addEventListener("click", () =>
    act("Refund entry fee", [{ label: "Refund", run: () => app.pool.refund() }]));
}

// ---------------------------------------------------------------
// Prizes or refunds still waiting in earlier competitions
// ---------------------------------------------------------------
async function renderEarlierCompetitions() {
  const items = [];
  for (let id = 0; id < app.competitionId; id++) {
    const pool = poolAt(await app.factory.competitions(id));
    if (!(await pool.isRegistered(app.me)) || (await pool.hasClaimed(app.me))) continue;
    const phase = Number(await pool.phase());
    const score = await pool.scores(app.me);
    if (phase === 3 && score > 0n) {
      const amount = ((await pool.prizePool()) * score) / (await pool.totalScore());
      items.push(`<div class="row"><span>Competition #${id + 1}: you still have <b>${fmt(amount)} CTF</b> to claim.</span>
        <button class="btn ghost" data-old-claim="${id}">Claim ${fmt(amount)} CTF</button></div>`);
    } else if (phase === 4) {
      items.push(`<div class="row"><span>Competition #${id + 1} was cancelled. Your entry fee is waiting.</span>
        <button class="btn ghost" data-old-refund="${id}">Refund</button></div>`);
    }
  }
  let box = $("earlier");
  if (!box) {
    box = document.createElement("div");
    box.id = "earlier";
    $("actionArea").after(box);
  }
  box.innerHTML = items.length ? `<div class="earlier">${items.join("")}</div>` : "";
}

document.addEventListener("click", async (e) => {
  const claimId = e.target.dataset?.oldClaim;
  const refundId = e.target.dataset?.oldRefund;
  if (claimId === undefined && refundId === undefined) return;
  const id = Number(claimId ?? refundId);
  const pool = poolAt(await app.factory.competitions(id));
  if (claimId !== undefined) {
    if (await act(`Claim prize from competition #${id + 1}`, [{ label: "Claim", run: () => pool.claimPrize() }])) confetti();
  } else {
    await act(`Refund from competition #${id + 1}`, [{ label: "Refund", run: () => pool.refund() }]);
  }
});

// ---------------------------------------------------------------
// Challenge cards
// ---------------------------------------------------------------
async function renderChallenges() {
  const { pool, me } = app;
  const count = Number(await pool.getChallengeCount());
  const cards = [];
  for (let i = 0; i < count; i++) {
    if (sealing === i) { cards.push($(`card-${i}`)?.outerHTML || ""); continue; }
    const ch = await pool.challenges(i);
    const commitment = await pool.commitments(me, i);
    const committed = commitment !== ethers.ZeroHash;
    const solved = await pool.solved(me, i);
    const secret = loadSecret(i);

    let body = "";
    let cls = "challenge";
    if (solved) {
      cls += " solved";
      body = `<p class="state">Solved · +${ch.points} pts</p>`;
    } else if (committed) {
      cls += " sealed";
      body = `<div class="envelope sealed-box"><span class="seal-label">🔒 Sealed</span>Your answer is locked. Only you can open it in the reveal phase.</div>`;
      if (state.phase === 2 && !state.revealOver) {
        body += secret
          ? `<button class="btn" data-reveal="${i}">Break the seal</button>`
          : `<p class="muted">The secret for this seal isn't in this browser.</p>`;
      }
    } else if (state.phase === 1 && state.registered && !state.answersOver) {
      body = `
        <label class="muted" for="flag-${i}">Your flag</label>
        <input id="flag-${i}" placeholder="CTF{...}" autocomplete="off" spellcheck="false" />
        <button class="btn" data-seal="${i}">Seal answer</button>`;
    } else {
      body = `<p class="muted">${state.phase === 0 ? "Opens when the competition starts." : "No answer sealed."}</p>`;
    }

    cards.push(`
      <article class="${cls}" id="card-${i}">
        <div class="pennant" style="background:${PENNANTS[i % PENNANTS.length]}" aria-hidden="true"></div>
        <h3>${escapeHtml(ch.name)}</h3>
        <div class="points">${ch.points} <small>points</small></div>
        ${body}
      </article>`);
  }
  $("challenges").innerHTML = cards.join("") || `<p class="muted">No challenges yet. The organizer adds them before the start.</p>`;
}

$("challenges").addEventListener("click", async (e) => {
  const sealId = e.target.dataset.seal;
  const revealId = e.target.dataset.reveal;

  if (sealId !== undefined) {
    const id = Number(sealId);
    const flag = $(`flag-${id}`).value.trim();
    if (!flag) return $(`flag-${id}`).focus();
    // Check the flag in the browser first. The contract already stores keccak256(flag)
    // publicly, so this reveals nothing new. A seal can't be changed once sent,
    // so sealing a wrong flag would lock the player out of this challenge.
    const stored = (await app.pool.challenges(id)).flagHash;
    if (ethers.keccak256(ethers.toUtf8Bytes(flag)) !== stored) {
      toast("<b>That flag isn't correct.</b> Nothing was sent. Check the spelling and capital letters, and try again.");
      return $(`flag-${id}`).select();
    }
    // A random 32-byte secret makes the seal impossible to guess or reuse
    const salt = ethers.hexlify(ethers.randomBytes(32));
    // Same formula as the contract: keccak256(abi.encodePacked(flag, player, salt))
    const commitment = ethers.solidityPackedKeccak256(["string", "address", "bytes32"], [flag, app.me, salt]);
    saveSecret(id, { flag, salt });
    sealing = id;
    const ok = await act(`Seal answer for challenge ${id}`, [{ label: "Seal", run: () => app.pool.commitFlag(id, commitment) }], false);
    if (ok) await playSealAnimation(id, flag);
    sealing = null;
    await refresh();
  }

  if (revealId !== undefined) {
    const id = Number(revealId);
    const { flag, salt } = loadSecret(id);
    await act(`Open the seal on challenge ${id}`, [{ label: "Reveal", run: () => app.pool.revealFlag(id, flag, salt) }]);
  }
});

// The flag visibly scrambles and gets locked away
function playSealAnimation(id, flag) {
  return new Promise((resolve) => {
    const card = $(`card-${id}`);
    if (!card) return resolve();
    card.querySelectorAll("label, input, button").forEach((el) => el.remove());
    const box = document.createElement("div");
    box.className = "envelope sealed-box";
    box.innerHTML = `<span class="seal-label">Sealing…</span><span class="txt"></span>`;
    card.appendChild(box);
    const txt = box.querySelector(".txt");
    const finish = () => {
      box.querySelector(".seal-label").textContent = "🔒 Sealed";
      txt.textContent = "Your answer is locked. Only you can open it in the reveal phase.";
      box.classList.add("locked");
      setTimeout(resolve, 900);
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return finish();
    const glyphs = "▓▒░█▚▞#%&@$";
    let frame = 0;
    const frames = 24;
    const timer = setInterval(() => {
      frame++;
      const keep = Math.max(0, flag.length - Math.ceil((frame / frames) * flag.length));
      const noise = Array.from({ length: flag.length - keep }, () => glyphs[Math.floor(Math.random() * glyphs.length)]).join("");
      txt.textContent = flag.slice(0, keep) + noise;
      if (frame >= frames) { clearInterval(timer); finish(); }
    }, 45);
  });
}

// ---------------------------------------------------------------
// Scoreboard and public ledger
// ---------------------------------------------------------------
async function renderScoreboard() {
  const { pool } = app;
  const count = Number(await pool.getPlayerCount());
  const players = [];
  for (let i = 0; i < count; i++) {
    const addr = await pool.players(i);
    players.push({ addr, score: await pool.scores(addr) });
  }
  players.sort((a, b) => (b.score > a.score ? 1 : b.score < a.score ? -1 : 0));
  // Equal scores share a place (300, 300, 100 -> 1st, 1st, 3rd)
  players.forEach((p, i) => {
    p.rank = i > 0 && p.score === players[i - 1].score ? players[i - 1].rank : i + 1;
  });
  $("scoreboard").innerHTML = players.map((p) => {
    const share = state.totalScore > 0n ? (state.prizePool * p.score) / state.totalScore : 0n;
    return `<li class="${isMe(p.addr) ? "me" : ""}">
      <span class="rank">${p.rank}</span>
      <span class="who">${nameOf(p.addr)}${isMe(p.addr) ? " (you)" : ""}</span>
      <span class="pts">${p.score} pts<small>${fmt(share)} CTF</small></span>
    </li>`;
  }).join("") || `<li class="muted">Nobody has joined yet.</li>`;

  // Live prize split: who would get how much if the game ended now
  $("prizeSplit").innerHTML = prizeSplit(
    players.map((p) => ({ name: nameOf(p.addr) + (isMe(p.addr) ? " (you)" : ""), score: p.score, me: isMe(p.addr) })),
    state.prizePool, state.totalScore);

  // Podium for the top 3 once the competition has ended
  const winners = players.filter((p) => p.score > 0n).slice(0, 3);
  if (state.phase === 3 && winners.length) {
    const order = [winners[1], winners[0], winners[2]];          // 2nd, 1st, 3rd
    $("podium").innerHTML = `<div class="podium">${order.map((w, i) => w ? `
      <div class="step">
        <div class="name">${nameOf(w.addr)}</div>
        <div class="won">${fmt((state.prizePool * w.score) / state.totalScore)} CTF</div>
        <div class="block">${w.rank}</div>
      </div>` : `<div class="step"></div>`).join("")}</div>`;
  } else {
    $("podium").innerHTML = "";
  }
}


// Runs a transaction (with the progress panel), then refreshes the page
async function act(title, steps, refreshAfter = true) {
  const ok = await runTransaction(title, steps);
  if (refreshAfter) await refresh();
  return ok;
}

// ---------------------------------------------------------------
// Moments: phase announcements, prize pool count-up, confetti
// ---------------------------------------------------------------
const PHASE_NEWS = {
  1: ["The competition is live", "Solve the challenges and seal your flags."],
  2: ["Answers are closed", "Break your seals to earn your points."],
  3: ["The competition has ended", "Winners can claim their share of the pool."],
  4: ["The competition was cancelled", "Every player can take their entry fee back."],
};
function announcePhase(phase) {
  const news = PHASE_NEWS[phase];
  if (!news) return;
  document.querySelector(".banner")?.remove();
  const b = document.createElement("div");
  b.className = "banner";
  b.setAttribute("role", "status");
  b.innerHTML = `<b>${news[0]}</b><span>${news[1]}</span>`;
  document.body.appendChild(b);
  setTimeout(() => { b.classList.add("closing"); setTimeout(() => b.remove(), 400); }, 3500);
  if (phase === 3) confetti();
}

function countUp(el, from, to) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (from === to || reduce) { el.textContent = fmt(to); return; }
  const start = Number(ethers.formatEther(from)), end = Number(ethers.formatEther(to));
  const t0 = performance.now();
  el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump");
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 700);
    el.textContent = (start + (end - start) * k).toLocaleString(undefined, { maximumFractionDigits: 2 });
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const colours = ["#c8102e", "#f2b705", "#1d4ed8", "#14213d", "#ffffff"];
  const box = document.createElement("div");
  box.className = "confetti";
  for (let i = 0; i < 90; i++) {
    const piece = document.createElement("i");
    piece.style.left = `${Math.random() * 100}vw`;
    piece.style.background = colours[i % colours.length];
    piece.style.animationDuration = `${1.8 + Math.random() * 1.6}s`;
    piece.style.animationDelay = `${Math.random() * 0.4}s`;
    box.appendChild(piece);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4200);
}


// When the organizer opens a new competition, start fresh and announce it
app.onNewCompetition = () => {
  lastPhase = null;
  lastPool = null;
  document.querySelector(".banner")?.remove();
  const b = document.createElement("div");
  b.className = "banner";
  b.setAttribute("role", "status");
  b.innerHTML = `<b>Competition #${app.competitionId + 1} is open</b><span>Join now to compete for the new prize pool.</span>`;
  document.body.appendChild(b);
  setTimeout(() => { b.classList.add("closing"); setTimeout(() => b.remove(), 400); }, 3500);
};

let started = false;
setupWallet(async () => {
  if (started) return refresh();
  started = true;
  startLiveUpdates(refresh);
});
