const { expect } = require("chai");
const { ethers } = require("hardhat");
const { deployFixture } = require("./helpers");

describe("1. Token (CTFToken)", function () {
  let token, alice;

  beforeEach(async function () {
    ({ token, alice } = await deployFixture());
  });

  it("gives 100 tokens from the faucet", async function () {
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("100"));
  });

  it("rejects using the faucet twice", async function () {
    await expect(token.connect(alice).faucet()).to.be.revertedWith("Faucet already used");
  });

  it("only the owner can mint", async function () {
    await expect(
      token.connect(alice).mint(alice.address, 1000)
    ).to.be.revertedWith("Not authorized");
  });
});