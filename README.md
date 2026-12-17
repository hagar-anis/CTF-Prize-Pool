# CTF Prize Pool

A trustless Capture-The-Flag competition on Ethereum. Entry fees go into a smart
contract instead of an organizer's pocket, players submit **sealed answers** so
nobody can copy their flags from the public mempool, and prizes are paid out
automatically according to each player's score.

Blockchain & Applications course project · Team 19 · Assigned standard: **ERC-20**

**Team:** Hagar Khaled Anis, Bassant Hady, Hana Elkordy, Menna allah Abdelmohsen

**Supervisor:** Dr. Ahmed Abouelfadl

---

## Requirements checklist

| Requirement | Where it is met |
|---|---|
| Core logic in Solidity: functions, state variables, data structures | `contracts/`: a `Phase` enum, a `Challenge` struct, nested mappings for sealed answers, arrays of players and competitions |
| Validation and access control | `require` checks with clear messages, `onlyOwner`, `inPhase`, registered-player checks, deadlines, auditor role |
| ERC standard meaningfully integrated | ERC-20 is the currency: entry fees use `approve` + `transferFrom`, the pool holds the tokens, prizes and refunds use `transfer` (see [ERC-20 integration](#erc-20-integration)) |
| Deployed in an Ethereum development environment | Hardhat: `scripts/deploy.js` |
| Interaction showing how transactions change state | `scripts/interact.js` prints a receipt for every transaction and the state after each stage; the website shows a receipt with block, gas, events and a before/after table |
| Frontend connected to the deployed contracts | `frontend/`: player, organizer and auditor pages; every main operation can be done from the website |
| Testing: valid and invalid scenarios, several users | 63 automated tests in `test/` with five accounts (see [Testing](#testing)); saved output in `results/` |

---

## How it works

1. **Registration:** the organizer adds challenges (only the *hash* of each flag
   is stored). Players join by paying the entry fee in CTF tokens
   (`approve` + `transferFrom`).
2. **Active:** players solve challenges and submit a **sealed answer**:
   `keccak256(flag, playerAddress, secretSalt)`. It reveals nothing about the flag.
3. **Reveal:** answers are closed. Players open their seals; the contract checks
   the seal matches *their own* commitment and that the flag matches the stored hash.
4. **Ended:** each player claims `pool × theirPoints ÷ allPoints`.
   If the competition is cancelled, every player gets their fee back.

## ERC-20 integration

| Step | ERC-20 function | What happens |
|---|---|---|
| Get test tokens | `faucet()` (CTFToken) | A new player receives 100 CTF, once |
| Allow the fee | `approve(pool, fee)` | The player lets the pool take exactly the entry fee |
| Join | `register()` → `transferFrom` | The pool pulls the fee into the prize pool |
| Win | `claimPrize()` → `transfer` | Each winner pulls their share out |
| Cancelled | `refund()` → `transfer` | Each player takes their fee back |

`SafeERC20` checks that every transfer really happened. Without the token there is
no entry fee, no prize pool and no payout.

### Why sealed answers (commit-reveal)?

Every transaction waits in the public mempool before it's mined. If a player sent
their flag directly, anyone could copy it and resend it with a higher priority fee
(front-running). A sealed answer contains the player's own address, so copying it
is useless, and by the time flags are revealed, no new answers are accepted.

---

### Fairness and deadlines

- When the organizer starts a competition, the answer and reveal time limits are
  written into the contract (`block.timestamp`).
- The organizer may close answers early; everyone then still gets the full reveal time.
- Nobody, not even the organizer, can end the reveal before its deadline, so no player
  can be cut off. The one exception: once every sealed answer has been opened, the
  competition can end right away, because nobody is left waiting.
- Once a deadline passes, **any** player can move the game on. A smart contract can't
  act by itself, so this stops an organizer from freezing the game or holding the prize.
- If nobody scores, ending the competition cancels it and every player gets a refund.
- The last winner to claim receives any rounding remainder, so the pool always ends at 0.

---

## Roles

| Role | Page | Can do |
|---|---|---|
| **Player** | `frontend/index.html` | Join, seal answers, open them, claim prizes or refunds |
| **Organizer** | `frontend/admin.html` | Add challenges, set the time limits, move the competition through its phases early, cancel, start a new competition, add auditors. **Cannot play** (they know the flags) |
| **Auditor** | `frontend/auditor.html` | Read-only verification: sealed answers, flag hashes, the transaction ledger, contract addresses. The organizer can add auditors but **cannot remove them** |

Roles are enforced by the contracts (`onlyOwner`, `isAuditor`, `isRegistered`),
not by the website.

---

## Architecture

```
            ┌───────────────────────── Website (ethers.js) ─────────────────────────┐
            │  index.html (players)    admin.html (organizer)    auditor.html        │
            │  Sign in: username + password → encrypted wallet (keystore) signs txs  │
            └───────────────┬──────────────────────┬─────────────────────┬──────────┘
                            │                      │                     │
                    ┌───────▼───────┐      ┌───────▼────────┐     ┌──────▼───────┐
                    │   CTFToken    │      │   CTFFactory   │     │ CTFPrizePool │
                    │   (ERC-20)    │◄─────┤ creates pools, │────►│ one contract │
                    │ fees & prizes │      │ keeps auditors │     │ per contest  │
                    └───────────────┘      └────────────────┘     └──────────────┘
                                   Ethereum (Hardhat local network)
```

| Contract | Purpose |
|---|---|
| `contracts/CTFToken.sol` | ERC-20 token (OpenZeppelin) with an owner-only `mint` and a one-time `faucet` |
| `contracts/CTFPrizePool.sol` | One competition: phases, challenges, registration, commit-reveal, prizes, refunds |
| `contracts/CTFFactory.sol` | Creates a new `CTFPrizePool` per competition and stores the auditor list |

Security patterns used: access control modifiers, checks-effects-interactions,
`ReentrancyGuard`, `SafeERC20`, pull payments (each player claims their own prize),
input validation with `require`, events for every state change.

---

## Tech stack

Solidity 0.8.20 · Hardhat 2 · OpenZeppelin Contracts 5 · ethers.js 6 · plain HTML/CSS/JavaScript

---

## Setup

Requirements: Node.js 18+ and VS Code (with the Live Server extension for the website).

```bash
npm install
npx hardhat compile
```

If `npx hardhat test` fails with "Cannot find native binding", the installed Hardhat is
too new for your Node.js version: run `npm install --save-dev hardhat@2.26.5`.

## Run it locally

**Terminal 1**: start a local Ethereum blockchain (keep it running):
```bash
npx hardhat node
```

**Terminal 2**: deploy the contracts, the first competition and the demo accounts:
```bash
npx hardhat run scripts/deploy.js --network localhost
```

Then open the website with **Live Server** ("Go Live" in VS Code) and go to:
`http://127.0.0.1:5500/frontend/index.html`

### Demo logins

| Username | Password | Role |
|---|---|---|
| organizer | organizer123 | Organizer |
| alice | alice123 | Player |
| bob | bob123 | Player |
| carol | carol123 | Player |
| auditor | auditor123 | Auditor |

New players can also create their own account on the sign-in screen.

### Demo flags

| Challenge | Flag | Points |
|---|---|---|
| Web 101: Hidden Cookie | `CTF{c00kies_are_tasty}` | 300 |
| Crypto 101: Caesar | `CTF{rot13_is_not_encryption}` | 200 |
| Forensics 101: PCAP | `CTF{wireshark_sees_all}` | 100 |

### Command-line demo

Plays a full competition and prints how every transaction changes the state.
Run it right after deploying, before playing on the website (or after the organizer
starts a new competition), because it plays the latest competition from the start:
```bash
npx hardhat run scripts/interact.js --network localhost
```

---

## Testing

```bash
npx hardhat test
```
**63 tests, all passing**, with five accounts: the organizer, Alice, Bob, Carol and
an outsider, with one of them also acting as an auditor. Each feature is tested with valid and invalid cases.

| File | Tests | What it checks |
|---|---|---|
| `token.test.js` | 3 | Faucet works once; only the owner can mint |
| `registration.test.js` | 8 | Adding challenges, joining with `approve` + `transferFrom`, the organizer can't play |
| `commit.test.js` | 4 | Sealed answers: registered players only, real challenges only, no duplicates |
| `reveal.test.js` | 7 | Correct flags score; wrong flags, wrong secrets and double reveals fail; **front-running blocked** |
| `prizes-refunds.test.js` | 7 | Prize split, no double claims, rounding remainder, cancellation and refunds |
| `factory.test.js` | 9 | New competitions, auditors can be added but not removed |
| `validation.test.js` | 15 | Every input check (empty names, zero points, bad addresses...) |
| `deadlines.test.js` | 10 | Time limits, players finishing after a deadline, **the organizer can't cut the reveal short** |

The deadline tests use `time.increase` to move the test blockchain's clock forward.

**Coverage** (`npx hardhat coverage`):

| File | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| CTFToken.sol | 100% | 100% | 100% | 100% |
| CTFPrizePool.sol | 100% | 87.5% | 100% | 100% |
| CTFFactory.sol | 100% | 100% | 100% | 100% |
| **All files** | **100%** | **90.15%** | **100%** | **100%** |

**Gas report** (PowerShell): `$env:REPORT_GAS="true"; npx hardhat test`

| Action | Average gas |
|---|---|
| `faucet` | 80,651 |
| `approve` | 46,833 |
| `register` | 126,640 |
| `startCompetition` (stores the deadlines) | 96,716 |
| `commitFlag` | 69,086 |
| `revealFlag` | 114,866 |
| `claimPrize` | 105,788 |
| `createCompetition` (deploys a new contract) | 3,406,216 |

### Saved test results

The `results/` folder holds the output of these commands, run on our machine before submission:

| File | Command |
|---|---|
| `results/test-results.txt` | `npx hardhat test` |
| `results/coverage-summary.txt` | `npx hardhat coverage` |
| `results/gas-report.txt` | `$env:REPORT_GAS="true"; npx hardhat test` |

For a line-by-line report, run `npx hardhat coverage` and open `coverage/index.html` in a browser.

---

## Project structure

```
contracts/          Solidity smart contracts
scripts/deploy.js   deploys everything and prepares the demo accounts
scripts/interact.js command-line walkthrough of a full competition
test/               automated tests (Mocha + Chai)
frontend/           the website: player arena, organizer console, audit view,
                    flag strength checker
results/            saved output of the tests, coverage and gas report
```

`node_modules/`, `artifacts/`, `cache/`, `coverage/` and `deployments/` are created by
`npm install`, `npx hardhat compile`, `npx hardhat coverage` and the deploy script,
so they are not included.

---

## Known limitations and future work

- **Deadlines use `block.timestamp`,** which validators can nudge by a few seconds.
  That doesn't matter for limits measured in minutes.
- **Registration has no deadline.** If the organizer never starts the competition,
  players can't get their fee back on their own. Future work: a registration deadline
  that lets players refund themselves.
- **One person, one wallet is not enforced.** The organizer cannot play from the
  organizer wallet, but a blockchain can't tell that a second wallet belongs to the
  same person. Real platforms solve this with identity checks off-chain.
- **The secret used to seal an answer is kept in the player's browser.** Revealing
  must be done from the same browser that sealed the answer.
- **Weak flags can be guessed from their public hash.** Flags must be long and random;
  the flag strength checker (`frontend/flag-strength.html`) demonstrates why.
- **Accounts created on the website are stored in that browser.** Real platforms
  keep them on a server or use a wallet extension such as MetaMask.
- **The local demo uses Hardhat's public test accounts.** Never use them with real funds.
- **Failed transactions leave no events.** A reverted transaction undoes its events, so
  the audit view shows only successful ones. Future work: list failed receipts too.
