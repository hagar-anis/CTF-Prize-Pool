// Shared code for both pages: connecting a wallet, loading the contracts,
// sending transactions with a live progress panel, and small helpers.
import { ethers } from "../node_modules/ethers/dist/ethers.min.js";
export { ethers };

export const PHASES = ["Registration", "Active", "Reveal", "Ended", "Cancelled"];
const LOCAL_RPC = "http://127.0.0.1:8545";            // the "npx hardhat node" blockchain
const NETWORKS = { 31337: "localhost", 11155111: "sepolia" };
const DEMO_NAMES = ["Organizer", "Alice", "Bob", "Carol", "Dave", "Auditor"];

// Everything the pages need after connecting
export const app = {
  provider: null, signer: null, me: null,
  token: null, pool: null, poolAddress: null, owner: null,
  factory: null, poolAbi: null, competitionId: 0, competitionCount: 0, isAuditor: false,
  networkName: null, localAccounts: [],
};

export const $ = (id) => document.getElementById(id);
export const fmt = (wei) =>
  Number(ethers.formatEther(wei)).toLocaleString(undefined, { maximumFractionDigits: 2 });
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Friendly names for the local test accounts (Organizer, Alice, Bob...)
export function nameOf(address) {
  if (!address) return "";
  const user = app.usernames?.[address.toLowerCase()];
  if (user) return user.charAt(0).toUpperCase() + user.slice(1);
  const i = app.localAccounts.findIndex((a) => a.toLowerCase() === address.toLowerCase());
  if (app.networkName === "localhost" && i >= 0 && i < DEMO_NAMES.length) return DEMO_NAMES[i];
  return short(address);
}
// Technical details (hashes, receipts, gas) are only shown on the
// organizer console and the audit view, never to players.
export const detailsOn = () => document.body.dataset.alwaysDetails === "true";

export const isMe = (a) => app.me && a.toLowerCase() === app.me.toLowerCase();
export const isOwner = () => app.me && app.owner && app.me.toLowerCase() === app.owner.toLowerCase();

// ---------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------
async function loadContracts() {
  const { chainId } = await app.provider.getNetwork();
  app.networkName = NETWORKS[Number(chainId)];
  if (!app.networkName) throw new Error(`This network (chainId ${chainId}) is not supported. Switch to localhost or Sepolia.`);

  const dep = await fetch(`../deployments/${app.networkName}.json`);
  if (!dep.ok) throw new Error(`No contracts deployed on ${app.networkName} yet. Run the deploy script first.`);
  const addresses = await dep.json();

  // The ABI (the list of functions) comes from Hardhat's compile output
  const tokenAbi = (await fetch("../artifacts/contracts/CTFToken.sol/CTFToken.json").then((r) => r.json())).abi;
  const poolAbi = (await fetch("../artifacts/contracts/CTFPrizePool.sol/CTFPrizePool.json").then((r) => r.json())).abi;
  const factoryAbi = (await fetch("../artifacts/contracts/CTFFactory.sol/CTFFactory.json").then((r) => r.json())).abi;

  app.poolAbi = poolAbi;
  app.token = new ethers.Contract(addresses.CTFToken, tokenAbi, app.signer);
  app.factory = new ethers.Contract(addresses.CTFFactory, factoryAbi, app.signer);
  app.isAuditor = await app.factory.isAuditor(app.me);
  await loadUsernames();
  await useLatestCompetition();

  try { app.localAccounts = await new ethers.JsonRpcProvider(LOCAL_RPC).send("eth_accounts", []); } catch {}
}

// The website always shows the newest competition created by the factory.
// Returns true if a new competition appeared since last time.
export async function useLatestCompetition() {
  const count = Number(await app.factory.getCompetitionCount());
  if (count === app.competitionCount && app.pool) return false;
  const address = await app.factory.latestCompetition();
  app.competitionCount = count;
  app.competitionId = count - 1;
  app.pool = new ethers.Contract(address, app.poolAbi, app.signer);
  app.poolAddress = address;
  app.owner = await app.pool.owner();
  const label = $("competitionLabel");
  if (label) label.textContent = `Competition #${app.competitionId + 1}`;
  return true;
}

// A contract object for any competition (used for earlier ones)
export const poolAt = (address) => new ethers.Contract(address, app.poolAbi, app.signer);

// The website signs transactions with the account's key, like a wallet does.
// The unlocked key stays only in this tab's session (sessionStorage): it is wiped when the
// tab is closed or the user signs out. The permanent copy is always the encrypted one.
// Only for the local test network: never type a real wallet's key into a website.
async function connectWithKey(privateKey) {
  const key = privateKey.trim().startsWith("0x") ? privateKey.trim() : `0x${privateKey.trim()}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("A private key is 64 hexadecimal characters (with or without 0x).");
  // cacheTimeout -1: always ask the node for fresh data (avoids "nonce too low" on quick transactions)
  app.provider = new ethers.JsonRpcProvider(LOCAL_RPC, undefined, { cacheTimeout: -1 });
  app.signer = new ethers.Wallet(key, app.provider);
  app.me = app.signer.address;
  sessionStorage.setItem("ctf-wallet", `session:${key}`);
  await loadContracts();
  await topUpGas();
}

// Local test network only: every transaction costs a little ETH for gas.
// Restarting "npx hardhat node" erases the chain, so accounts created on the
// website lose their test ETH. Refill them on sign-in, like a testnet faucet.
async function topUpGas() {
  if (app.networkName !== "localhost") return;
  const balance = await app.provider.getBalance(app.me);
  if (balance < ethers.parseEther("1")) {
    await app.provider.send("hardhat_setBalance", [app.me, "0x56BC75E2D63100000"]);   // 100 ETH
  }
}

// ---------------------------------------------------------------
// Accounts: username + password. Each account has its own wallet, saved
// ENCRYPTED with the password (standard Ethereum keystore: scrypt + AES).
// Nobody ever sees or types a private key.
//  - demo accounts: prepared by the deploy script (deployments/localhost-accounts.json)
//  - new accounts: created here, the wallet is generated in the browser
// ---------------------------------------------------------------
const LOCAL_ACCOUNTS_KEY = "ctf-accounts";
const loadLocalAccounts = () => { try { return JSON.parse(localStorage.getItem(LOCAL_ACCOUNTS_KEY)) || []; } catch { return []; } };

async function allAccounts() {
  let demo = [];
  try {
    const r = await fetch("../deployments/localhost-accounts.json", { cache: "no-store" });
    if (r.ok) demo = await r.json();
  } catch {}
  return [...demo, ...loadLocalAccounts()];
}

async function signIn(username, password) {
  const account = (await allAccounts()).find((a) => a.username.toLowerCase() === username.trim().toLowerCase());
  if (!account) throw new Error("No account with this username. Check the spelling or create an account.");
  let wallet;
  try { wallet = await ethers.Wallet.fromEncryptedJson(account.json, password); }
  catch { throw new Error("Wrong password."); }
  await connectWithKey(wallet.privateKey);
}

async function createAccount(username, password) {
  const name = username.trim();
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(name)) throw new Error("Usernames are 3–20 letters, numbers or _.");
  if (password.length < 6) throw new Error("Choose a password with at least 6 characters.");
  if ((await allAccounts()).some((a) => a.username.toLowerCase() === name.toLowerCase())) throw new Error("This username is taken.");

  const wallet = ethers.Wallet.createRandom();                       // a brand-new wallet
  const json = await ethers.encryptKeystoreJson(
    { address: wallet.address, privateKey: wallet.privateKey }, password, { scrypt: { N: 1 << 14 } });
  const list = loadLocalAccounts();
  list.push({ username: name, address: wallet.address, json });
  try { localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(list)); } catch {}

  // Local test network only: give the new wallet test ETH to pay for gas (like a testnet faucet)
  const local = new ethers.JsonRpcProvider(LOCAL_RPC);
  await local.send("hardhat_setBalance", [wallet.address, "0x56BC75E2D63100000"]);  // 100 ETH
  await connectWithKey(wallet.privateKey);
}

// username of every known account, to show names instead of addresses
async function loadUsernames() {
  app.usernames = {};
  for (const a of await allAccounts()) app.usernames[a.address.toLowerCase()] = a.username;
}

// Shows the "Connect wallet" window and calls onConnected() when done
export async function setupWallet(onConnected) {
  const chip = $("walletChip");
  // After signing in, send each role to its own page
  const goHome = () => {
    const home = isOwner() ? "admin.html" : app.isAuditor ? "auditor.html" : "index.html";
    if (!location.pathname.endsWith(home)) { location.href = home; return true; }
    return false;
  };
  const done = async (fromSignIn = false) => {
    if (fromSignIn && goHome()) return;
    chip.classList.add("connected");
    const name = nameOf(app.me);
    let role = "";
    if (isOwner() && name !== "Organizer") role = " (organizer)";
    else if (app.isAuditor && name !== "Auditor") role = " (auditor)";
    chip.querySelector(".label").textContent = name + role;
    $("connectModal")?.remove();
    await onConnected();
  };

  chip.onclick = () => openModal();

  const showError = (err) => {
    $("connectError").textContent = errorText(err);
    $("connectError").classList.remove("hidden");
  };

  // Sign in / create account forms inside the window
  async function renderVaultArea() {
    const accounts = await allAccounts();
    const lastUser = "";
    $("vaultArea").innerHTML = `
      <form class="option key-login" id="signInForm">
        <b>Sign in</b>
        <input id="loginUser" placeholder="Username" autocomplete="username" spellcheck="false" value="${escapeHtml(lastUser)}" />
        <input id="loginPassword" type="password" placeholder="Password" autocomplete="current-password" />
        <button class="btn" type="submit">Sign in</button>
      </form>
      <details class="option key-login">
        <summary><b>New player? Create an account</b></summary>
        <form id="signUpForm" class="key-login" style="margin-top:8px">
          <span>We create a wallet for you and protect it with your password.</span>
          <input id="newUser" placeholder="Choose a username" autocomplete="username" spellcheck="false" />
          <input id="newPassword" type="password" placeholder="Choose a password (6+ characters)" autocomplete="new-password" />
          <button class="btn" type="submit">Create account</button>
        </form>
      </details>`;
    (lastUser ? $("loginPassword") : $("loginUser")).focus();

    const busy = (form, text) => { const b = form.querySelector("button"); b.disabled = true; b.dataset.label = b.textContent; b.textContent = text; };
    const idle = (form) => { const b = form.querySelector("button"); b.disabled = false; b.textContent = b.dataset.label; };

    $("signInForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      busy(e.target, "Signing in…");
      try { await signIn($("loginUser").value, $("loginPassword").value); await done(true); }
      catch (err) { showError(err); idle(e.target); }
    });
    $("signUpForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      busy(e.target, "Creating your wallet…");
      try { await createAccount($("newUser").value, $("newPassword").value); await done(true); }
      catch (err) { showError(err); idle(e.target); }
    });
  }

  async function openModal() {
    const bg = document.createElement("div");
    bg.className = "modal-bg";
    bg.id = "connectModal";
    bg.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="connectTitle">
        <h2 id="connectTitle">Welcome to CTF Prize Pool</h2>
        <p class="lede">Sign in to play. Your account comes with its own blockchain wallet, which signs every action you take.</p>
        <div id="vaultArea"></div>
        <p id="connectError" class="revert-box hidden" style="margin-top:14px"></p>
        ${app.me ? `<button class="btn ghost" id="signOutBtn" style="margin-top:14px">Sign out of ${nameOf(app.me)}</button>` : ""}
      </div>`;
    document.body.appendChild(bg);
    renderVaultArea();
    $("signOutBtn")?.addEventListener("click", () => {
      sessionStorage.removeItem("ctf-wallet");   // forget the unlocked key for this tab
      location.href = "index.html";
    });
    bg.onclick = (e) => { if (e.target === bg) bg.remove(); };   // click outside to close
  }

  // Reconnect automatically if this tab was already connected
  const saved = sessionStorage.getItem("ctf-wallet");
  try {
    if (saved?.startsWith("session:")) { await connectWithKey(saved.slice(8)); return done(); }
  } catch {}
  openModal();
}

// ---------------------------------------------------------------
// Phase bar in the top bar
// ---------------------------------------------------------------
export function renderPhaseTrack(phase) {
  $("phaseTrack").innerHTML = PHASES.map((p, i) => {
    let cls = "";
    if (i === phase) cls = p === "Cancelled" ? "now cancelled" : "now";
    else if (i < phase && phase !== 4) cls = "done";
    if (p === "Cancelled" && phase !== 4) return "";
    return `<li class="${cls}">${p}</li>`;
  }).join("");
}

// ---------------------------------------------------------------
// Sending transactions with a progress panel
// ---------------------------------------------------------------

// A snapshot of the values we show as "before -> after".
// A page can replace it (app.snapshot) to show what matters for its role.
async function snapshot() {
  if (app.snapshot) return app.snapshot();
  const { pool, token, me, poolAddress } = app;
  const tech = detailsOn() ? { "Tokens in contract": `${fmt(await token.balanceOf(poolAddress))} CTF` } : {};
  return {
    "Phase": PHASES[Number(await pool.phase())],
    "Prize pool": `${fmt(await pool.prizePool())} CTF`,
    ...tech,
    "Your balance": `${fmt(await token.balanceOf(me))} CTF`,
    "Your score": (await pool.scores(me)).toString(),
  };
}

// Friendly messages for the standard ERC-20 errors (OpenZeppelin custom errors)
const ERC20_ERRORS = {
  ERC20InsufficientAllowance: "The prize pool wasn't allowed to take your entry fee yet (ERC-20 approve). Click Join again.",
  ERC20InsufficientBalance: "You don't have enough CTF tokens. Get test CTF first.",
};

export function errorText(err) {
  const raw = err?.reason || err?.info?.error?.message || err?.shortMessage || err?.message || String(err);
  const m = raw.match(/reverted with reason string '([^']+)'/);
  if (m) return m[1];
  const custom = raw.match(/custom error '(\w+)\(/) || raw.match(/(ERC20\w+)/);
  if (custom && ERC20_ERRORS[custom[1]]) return ERC20_ERRORS[custom[1]];
  if (/insufficient funds|could not coalesce/i.test(raw)) {
    return "Your wallet has no ETH to pay for gas. Sign out and sign in again to refill it (local test network).";
  }
  return raw;
}

// Closes the panel by itself after a few seconds (paused while the mouse is over it)
function autoClose(drawer, ms) {
  let timer;
  const close = () => { drawer.classList.add("closing"); setTimeout(() => drawer.remove(), 300); };
  const start = (delay) => { clearTimeout(timer); timer = setTimeout(close, delay); };
  drawer.addEventListener("mouseenter", () => clearTimeout(timer));
  drawer.addEventListener("mouseleave", () => start(2000));
  start(ms);
}

// steps = [{ label, run: () => contract.someFunction(...) }, ...]
export async function runTransaction(title, steps) {
  $("txDrawer")?.remove();
  const drawer = document.createElement("aside");
  drawer.className = "drawer";
  drawer.id = "txDrawer";
  drawer.setAttribute("aria-live", "polite");
  const stepItems = steps.flatMap((s, i) => [
    `<li id="st-${i}-sign">${s.label}: sign with your wallet</li>`,
    `<li id="st-${i}-mine">${s.label}: waiting to be included in a block</li>`,
  ]).join("");
  drawer.innerHTML = `
    <header><h3>${escapeHtml(title)}</h3><button class="close" aria-label="Close">×</button></header>
    <ol class="tx-steps">${stepItems}</ol>
    <div id="txResult"></div>`;
  document.body.appendChild(drawer);
  drawer.querySelector(".close").onclick = () => drawer.remove();

  const mark = (id, cls) => { const el = $(id); if (el) el.className = cls; };
  const before = await snapshot();
  let receipt;
  for (let i = 0; i < steps.length; i++) {
    try {
      mark(`st-${i}-sign`, "active");
      const tx = await steps[i].run();
      mark(`st-${i}-sign`, "ok");
      mark(`st-${i}-mine`, "active");
      receipt = await tx.wait();
      mark(`st-${i}-mine`, "ok");
    } catch (err) {
      const reason = errorText(err);
      mark(`st-${i}-sign`, $(`st-${i}-sign`).className === "ok" ? "ok" : "fail");
      mark(`st-${i}-mine`, "fail");
      $("txResult").innerHTML = `
        <div class="revert-box"><b>Rejected by the contract:</b> ${escapeHtml(reason)}<br>
        <span class="muted">A require() check failed, so nothing in the contract changed.</span></div>`;
      autoClose(drawer, 8000);
      return false;
    }
  }

  // Show the receipt of the last transaction and what changed
  const after = await snapshot();
  const events = receipt.logs.map((log) => {
    for (const c of [app.pool, app.token, app.factory]) { try { return c.interface.parseLog(log).name; } catch {} }
    return null;
  }).filter(Boolean);
  if (!detailsOn()) {
    const changes = Object.keys(before).filter((k) => before[k] !== after[k])
      .map((k) => `<li><b>${k}:</b> ${before[k]} → ${after[k]}</li>`).join("");
    $("txResult").innerHTML = `<p class="done-line">Done. Confirmed on the blockchain.</p>
      ${changes ? `<ul class="changes">${changes}</ul>` : ""}`;
    autoClose(drawer, 3500);
    return true;
  }
  const diffRows = Object.keys(before).map((k) =>
    `<tr><td>${k}</td><td>${before[k]}</td><td class="${before[k] !== after[k] ? "changed" : ""}">${after[k]}</td></tr>`
  ).join("");
  $("txResult").innerHTML = `
    <dl class="receipt-grid">
      <dt>Block</dt><dd>${receipt.blockNumber}</dd>
      <dt>Gas used</dt><dd>${receipt.gasUsed.toLocaleString()}</dd>
      <dt>Gas price</dt><dd>${Number(ethers.formatUnits(receipt.gasPrice, "gwei")).toFixed(3)} gwei</dd>
      <dt>Events</dt><dd>${events.join(", ") || "–"}</dd>
      <dt>Tx hash</dt><dd>${receipt.hash}</dd>
    </dl>
    <table class="diff"><thead><tr><th>State</th><th>Before</th><th>After</th></tr></thead><tbody>${diffRows}</tbody></table>`;
  autoClose(drawer, 5000);
  return true;
}

// ---------------------------------------------------------------
// Live updates: refresh when a new block appears, and announce events
// ---------------------------------------------------------------
export function startLiveUpdates(refresh) {
  let lastBlock = 0;
  const reader = app.networkName === "localhost" ? new ethers.JsonRpcProvider(LOCAL_RPC) : app.provider;
  const tick = async () => {
    try {
      const block = await reader.getBlockNumber();
      if (block !== lastBlock) {
        const fresh = await useLatestCompetition();
        if (fresh && lastBlock) {
          toast(`Competition #${app.competitionId + 1} is open. Players can join now.`);
          app.onNewCompetition?.();
        } else if (lastBlock) {
          await announce(lastBlock + 1, block);
        }
        lastBlock = block;
        await refresh();
      }
    } catch {}
  };
  tick();
  setInterval(tick, 2000);
  startCountdowns(refresh);
}

// ---------------------------------------------------------------
// Deadlines: the contract stores them as unix time (seconds).
// ---------------------------------------------------------------
export const nowSec = () => Math.floor(Date.now() / 1000);
// +1 second of margin: the contract needs block.timestamp to be AFTER the deadline
export const isPast = (deadline) => nowSec() > Number(deadline) + 1;

export function timeLeft(seconds) {
  if (seconds <= 0) return "0:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}:${s}`;
}

// A live countdown: <span data-deadline="unix seconds"></span>
export const timer = (deadline) =>
  `<span class="timer" data-deadline="${Number(deadline)}">${timeLeft(Number(deadline) - nowSec())}</span>`;

// Ticks every countdown on the page each second, and refreshes the page once one runs out
function startCountdowns(onExpire) {
  setInterval(() => {
    for (const el of document.querySelectorAll("[data-deadline]")) {
      const left = Number(el.dataset.deadline) - nowSec();
      el.textContent = timeLeft(left);
      el.classList.toggle("urgent", left < 60);
      if (left < -1 && !el.dataset.expired) { el.dataset.expired = "1"; onExpire?.(); }
    }
  }, 1000);
}

async function announce(fromBlock, toBlock) {
  if (!detailsOn()) return;   // players don't get other people's activity
  const events = await app.pool.queryFilter("*", fromBlock, toBlock);
  for (const e of events) {
    const a = e.args;
    if (a?.player && isMe(a.player)) continue;            // don't announce your own actions
    if (e.eventName === "PhaseChanged") continue;           // phase changes get their own banner
    const text = describeEvent(e);
    if (text) toast(text);
  }
}

export function describeEvent(e) {
  const a = e.args;
  switch (e.eventName) {
    case "ChallengeAdded": return `New challenge: ${escapeHtml(a.name)} (${a.points} pts)`;
    case "PlayerRegistered": return `${nameOf(a.player)} joined and paid ${fmt(a.fee)} CTF`;
    case "PhaseChanged": return `The competition moved to the ${PHASES[Number(a.newPhase)]} phase`;
    case "FlagCommitted": return `${nameOf(a.player)} sealed an answer for challenge ${a.challengeId}`;
    case "FlagRevealed": return `${nameOf(a.player)} opened a seal and scored ${a.points} pts`;
    case "PrizeClaimed": return `${nameOf(a.player)} claimed ${fmt(a.amount)} CTF`;
    case "Refunded": return `${nameOf(a.player)} was refunded ${fmt(a.amount)} CTF`;
    case "OwnershipTransferred": return `The factory handed this competition to ${nameOf(a.newOwner)}`;
    default: return null;
  }
}

export function toast(html) {
  let box = $("toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; box.className = "toasts"; document.body.appendChild(box); }
  const t = document.createElement("div");
  t.className = "toast";
  t.innerHTML = html;
  box.appendChild(t);
  setTimeout(() => t.remove(), 5000);
}

// ---------------------------------------------------------------
// Small visual charts (plain HTML/CSS, no libraries)
// ---------------------------------------------------------------
const pct = (part, whole) => (whole > 0n ? Number((part * 10000n) / whole) / 100 : 0);

// Where the collected money is: still locked in the contract, or already paid out.
// When "locked" reaches 0, every token has left the contract.
export function moneyFlow(collected, held) {
  if (collected === 0n) return `<div class="flow"><div class="flow-bar empty"></div>
    <div class="flow-legend"><span>No money collected yet</span></div></div>`;
  const paid = collected > held ? collected - held : 0n;
  const paidPct = pct(paid, collected);
  return `<div class="flow" role="img" aria-label="${fmt(paid)} of ${fmt(collected)} CTF paid out">
    <div class="flow-bar">
      <span class="paid" style="width:${paidPct}%"></span>
      <span class="locked" style="width:${100 - paidPct}%"></span>
    </div>
    <div class="flow-legend">
      <span><i class="dot locked"></i>${fmt(held)} CTF locked in the contract</span>
      <span><i class="dot paid"></i>${fmt(paid)} CTF paid out</span>
    </div>
  </div>`;
}

// A progress meter, e.g. "1 of 2 seals opened"
export function meter(done, total, label) {
  const w = total > 0 ? Math.round((done / total) * 100) : 0;
  return `<div class="meter" role="img" aria-label="${done} of ${total} ${label}">
    <div class="meter-bar"><span style="width:${w}%"></span></div>
    <div class="meter-label"><b>${done} of ${total}</b> ${label}</div>
  </div>`;
}

// How the pool is split: one segment per player who scored, sized by points.
export const SPLIT_COLORS = ["#c8102e", "#1d4ed8", "#f2b705", "#1f7a4d", "#14213d", "#7c3aed"];
export function prizeSplit(rows, pool, totalScore) {
  const scored = rows.filter((r) => r.score > 0n);
  if (totalScore === 0n || scored.length === 0) {
    return `<div class="split"><div class="split-bar empty"></div>
      <p class="muted split-note">The split appears as soon as someone opens a correct seal.</p></div>`;
  }
  const segs = scored.map((r, i) => {
    const color = SPLIT_COLORS[i % SPLIT_COLORS.length];
    const share = (pool * r.score) / totalScore;
    return { ...r, color, share, w: pct(r.score, totalScore) };
  });
  return `<div class="split" role="img" aria-label="Prize split by points">
    <div class="split-bar">${segs.map((s) =>
      `<span style="width:${s.w}%;background:${s.color}" title="${escapeHtml(s.name)}: ${fmt(s.share)} CTF"></span>`).join("")}</div>
    <ul class="split-legend">${segs.map((s) =>
      `<li class="${s.me ? "me" : ""}"><i class="dot" style="background:${s.color}"></i>${escapeHtml(s.name)}
        <b>${s.w.toFixed(0)}%</b><small>${fmt(s.share)} CTF</small></li>`).join("")}</ul>
  </div>`;
}
