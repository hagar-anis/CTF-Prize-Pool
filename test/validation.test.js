const { expect } = require("chai");
const { ethers } = require("hardhat");
const {
  deployFixture, registerAllAndStart, makeCommitment, hashFlag,
  ENTRY_FEE, WEB_FLAG, SALT_ALICE,
} = require("./helpers");

// Every input check (require) in the contracts, tested one by one
describe("8. Input validation", function () {
  describe("CTFToken", function () {
    let token, owner, alice;
    beforeEach(async function () {
      ({ token, owner, alice } = await deployFixture());
    });

    it("the owner can mint tokens", async function () {
      await token.mint(alice.address, ethers.parseEther("50"));
      expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("150"));
    });

    it("rejects minting to the zero address", async function () {
      await expect(token.mint(ethers.ZeroAddress, 1)).to.be.revertedWith("Invalid address");
    });

    it("rejects minting zero tokens", async function () {
      await expect(token.mint(alice.address, 0)).to.be.revertedWith("Invalid amount");
    });
  });

  describe("CTFPrizePool", function () {
    let token, pool, owner, alice, bob, carol, outsider;
    beforeEach(async function () {
      ({ token, pool, owner, alice, bob, carol, outsider } = await deployFixture());
    });

    it("rejects deploying with no token or a zero fee", async function () {
      const Pool = await ethers.getContractFactory("CTFPrizePool");
      await expect(Pool.deploy(ethers.ZeroAddress, ENTRY_FEE)).to.be.revertedWith("Invalid token");
      await expect(Pool.deploy(await token.getAddress(), 0)).to.be.revertedWith("Entry fee must be greater than zero");
    });

    it("rejects a challenge with no name, no flag hash or zero points", async function () {
      await expect(pool.addChallenge("", hashFlag("x"), 10)).to.be.revertedWith("Name required");
      await expect(pool.addChallenge("X", ethers.ZeroHash, 10)).to.be.revertedWith("Flag hash required");
      await expect(pool.addChallenge("X", hashFlag("x"), 0)).to.be.revertedWith("Points must be greater than zero");
    });

    it("cannot start without challenges", async function () {
      const empty = await ethers.deployContract("CTFPrizePool", [await token.getAddress(), ENTRY_FEE]);
      await expect(empty.startCompetition(3600, 3600)).to.be.revertedWith("No challenges");
    });

    it("counts the players", async function () {
      await pool.connect(alice).register();
      await pool.connect(bob).register();
      expect(await pool.getPlayerCount()).to.equal(2);
    });

    it("rejects an empty commitment", async function () {
      await registerAllAndStart(pool, [alice, bob, carol]);
      await expect(pool.connect(alice).commitFlag(0, ethers.ZeroHash)).to.be.revertedWith("Empty commitment");
    });

    it("rejects revealing a challenge that doesn't exist or was never sealed", async function () {
      await registerAllAndStart(pool, [alice, bob, carol]);
      await pool.startReveal();
      await expect(pool.connect(alice).revealFlag(99, WEB_FLAG, SALT_ALICE)).to.be.revertedWith("Invalid challenge");
      await expect(pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE)).to.be.revertedWith("No commitment");
    });

    it("cannot cancel once answers are being revealed", async function () {
      await registerAllAndStart(pool, [alice, bob, carol]);
      await pool.startReveal();
      await expect(pool.cancelCompetition()).to.be.revertedWith("Cannot cancel now");
    });

    it("someone who never joined cannot ask for a refund", async function () {
      await pool.cancelCompetition();
      await expect(pool.connect(outsider).refund()).to.be.revertedWith("Not registered");
    });

    it("cannot hand the competition to the zero address", async function () {
      await expect(pool.transferOwnership(ethers.ZeroAddress)).to.be.revertedWith("Invalid owner");
    });
  });

  describe("CTFFactory", function () {
    let token, factory, owner, alice;
    beforeEach(async function () {
      [owner, alice] = await ethers.getSigners();
      token = await ethers.deployContract("CTFToken");
      factory = await ethers.deployContract("CTFFactory", [await token.getAddress()]);
    });

    it("rejects deploying without a token", async function () {
      const Factory = await ethers.getContractFactory("CTFFactory");
      await expect(Factory.deploy(ethers.ZeroAddress)).to.be.revertedWith("Invalid token");
    });

    it("has no current competition before the first one is created", async function () {
      await expect(factory.latestCompetition()).to.be.revertedWith("No competitions yet");
    });

    it("rejects the zero address or the same auditor twice", async function () {
      await expect(factory.addAuditor(ethers.ZeroAddress)).to.be.revertedWith("Invalid address");
      await factory.addAuditor(alice.address);
      await expect(factory.addAuditor(alice.address)).to.be.revertedWith("Already an auditor");
    });
  });
});
