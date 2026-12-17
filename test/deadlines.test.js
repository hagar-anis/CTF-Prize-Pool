// Time limits: the organizer cannot freeze or stretch the game.
// time.increase() moves the local blockchain clock forward, so we can test
// "one hour later" without waiting an hour.
const { expect } = require("chai");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const {
  deployFixture, registerAllAndStart, makeCommitment,
  WEB_FLAG, SALT_ALICE, SALT_BOB,
} = require("./helpers");

const HOUR = 3600; // registerAllAndStart gives 1 hour to answer and 1 hour to reveal

describe("9. Deadlines", function () {
  let pool, owner, alice, bob, carol;

  beforeEach(async function () {
    ({ pool, owner, alice, bob, carol } = await deployFixture());
    await registerAllAndStart(pool, [alice, bob, carol]);
  });

  it("stores the answer deadline when the competition starts", async function () {
    const now = await time.latest();
    expect(await pool.commitDeadline()).to.equal(now + HOUR);
    expect(await pool.revealDuration()).to.equal(HOUR);
  });

  it("rejects a start with zero time (invalid)", async function () {
    const fresh = await deployFixture();
    await fresh.pool.connect(fresh.alice).register();
    await expect(fresh.pool.startCompetition(0, HOUR))
      .to.be.revertedWith("Durations must be greater than zero");
    await expect(fresh.pool.startCompetition(HOUR, 0))
      .to.be.revertedWith("Durations must be greater than zero");
  });

  it("rejects a sealed answer after the answer time is over", async function () {
    await time.increase(HOUR + 1);
    const commitment = makeCommitment(WEB_FLAG, alice.address, SALT_ALICE);
    await expect(pool.connect(alice).commitFlag(0, commitment))
      .to.be.revertedWith("Answer time is over");
  });

  it("any player can open the reveal once the answer time is over", async function () {
    await time.increase(HOUR + 1);
    await expect(pool.connect(bob).startReveal())
      .to.emit(pool, "PhaseChanged").withArgs(2); // 2 = Reveal
  });

  it("the organizer can close answers early, and players still get the full reveal time", async function () {
    await pool.connect(owner).startReveal();
    const now = await time.latest();
    expect(await pool.revealDeadline()).to.equal(now + HOUR);
  });

  it("rejects opening a seal after the reveal time is over", async function () {
    await pool.connect(alice).commitFlag(0, makeCommitment(WEB_FLAG, alice.address, SALT_ALICE));
    await pool.startReveal();
    await time.increase(HOUR + 1);
    await expect(pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE))
      .to.be.revertedWith("Reveal time is over");
  });

  it("a player cannot end the game before the reveal deadline, but can after it", async function () {
    await pool.connect(alice).commitFlag(0, makeCommitment(WEB_FLAG, alice.address, SALT_ALICE));
    await pool.connect(bob).commitFlag(0, makeCommitment(WEB_FLAG, bob.address, SALT_BOB)); // Bob never opens it
    await pool.startReveal();
    await pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE);

    await expect(pool.connect(carol).endCompetition())
      .to.be.revertedWith("Reveal time is not over yet");

    await time.increase(HOUR + 1);
    await expect(pool.connect(carol).endCompetition())
      .to.emit(pool, "PhaseChanged").withArgs(3); // 3 = Ended
  });

  it("FAIRNESS: the organizer cannot cut the reveal short to block a player", async function () {
    // Alice and Bob both solve the same challenge
    await pool.connect(alice).commitFlag(0, makeCommitment(WEB_FLAG, alice.address, SALT_ALICE));
    await pool.connect(bob).commitFlag(0, makeCommitment(WEB_FLAG, bob.address, SALT_BOB));
    await pool.startReveal();
    await pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE);

    // The organizer tries to end right away, before Bob reveals: rejected
    await expect(pool.connect(owner).endCompetition())
      .to.be.revertedWith("Reveal time is not over yet");

    // Bob still gets his points, and the prize is shared
    await pool.connect(bob).revealFlag(0, WEB_FLAG, SALT_BOB);
    await time.increase(HOUR + 1);
    await pool.endCompetition();
    expect(await pool.scores(bob.address)).to.equal(300);
    expect(await pool.totalScore()).to.equal(600);
  });

  it("once every sealed answer is opened, the game can end right away", async function () {
    await pool.connect(alice).commitFlag(0, makeCommitment(WEB_FLAG, alice.address, SALT_ALICE));
    await pool.connect(bob).commitFlag(0, makeCommitment(WEB_FLAG, bob.address, SALT_BOB));
    await pool.startReveal();
    await pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE);
    await pool.connect(bob).revealFlag(0, WEB_FLAG, SALT_BOB);

    expect(await pool.sealedCount()).to.equal(2);
    expect(await pool.openedCount()).to.equal(2);
    // Nobody is left waiting, so there is no reason to wait for the deadline
    await expect(pool.endCompetition()).to.emit(pool, "PhaseChanged").withArgs(3); // 3 = Ended
  });

  it("full game without the organizer after the start: players finish it and get paid", async function () {
    await pool.connect(alice).commitFlag(0, makeCommitment(WEB_FLAG, alice.address, SALT_ALICE));
    await pool.connect(bob).commitFlag(0, makeCommitment(WEB_FLAG, bob.address, SALT_BOB));

    await time.increase(HOUR + 1);
    await pool.connect(alice).startReveal();
    await pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE);
    await pool.connect(bob).revealFlag(0, WEB_FLAG, SALT_BOB);

    await time.increase(HOUR + 1);
    await pool.connect(bob).endCompetition();

    await pool.connect(alice).claimPrize();
    await pool.connect(bob).claimPrize();
    expect(await pool.paidOut()).to.equal(await pool.prizePool()); // every token paid out
  });
});
