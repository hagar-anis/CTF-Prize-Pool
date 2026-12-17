const { expect } = require("chai");
const {
  deployFixture, registerAllAndStart, makeCommitment, WEB_FLAG, SALT_ALICE,
} = require("./helpers");

describe("3. Commit (sealed answers)", function () {
  let pool, alice, outsider;

  beforeEach(async function () {
    let bob, carol;
    ({ pool, alice, bob, carol, outsider } = await deployFixture());
    await registerAllAndStart(pool, [alice, bob, carol]);
  });

  it("a registered player can commit a sealed answer", async function () {
    const commitment = makeCommitment(WEB_FLAG, alice.address, SALT_ALICE);
    await expect(pool.connect(alice).commitFlag(0, commitment))
      .to.emit(pool, "FlagCommitted")
      .withArgs(alice.address, 0);
  });

  it("rejects committing twice for the same challenge", async function () {
    const commitment = makeCommitment(WEB_FLAG, alice.address, SALT_ALICE);
    await pool.connect(alice).commitFlag(0, commitment);
    await expect(
      pool.connect(alice).commitFlag(0, commitment)
    ).to.be.revertedWith("Already committed");
  });

  it("rejects a player who did not register", async function () {
    const commitment = makeCommitment(WEB_FLAG, outsider.address, SALT_ALICE);
    await expect(
      pool.connect(outsider).commitFlag(0, commitment)
    ).to.be.revertedWith("Not registered");
  });

  it("rejects a challenge that does not exist", async function () {
    const commitment = makeCommitment(WEB_FLAG, alice.address, SALT_ALICE);
    await expect(
      pool.connect(alice).commitFlag(99, commitment)
    ).to.be.revertedWith("Invalid challenge");
  });
});