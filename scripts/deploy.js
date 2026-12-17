// Deploys CTFToken and CTFFactory, creates the first competition
// (a CTFPrizePool) through the factory, adds the demo challenges,
// and saves the contract addresses to deployments/<network>.json
// so the website can find them.
//
// Run:  npx hardhat run scripts/deploy.js --network localhost
const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

const ENTRY_FEE = ethers.parseEther("10"); // 10 CTF tokens

// Demo challenges. Only the HASH of each flag goes on the blockchain.
// (In a real competition the flags would never be stored in the code.)
const CHALLENGES = [
  { name: "Web 101: Hidden Cookie", flag: "CTF{c00kies_are_tasty}", points: 300 },
  { name: "Crypto 101: Caesar",     flag: "CTF{rot13_is_not_encryption}", points: 200 },
  { name: "Forensics 101: PCAP",    flag: "CTF{wireshark_sees_all}", points: 100 },
];

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Network:  ${network.name}`);
  console.log(`Deployer: ${deployer.address}\n`);

  // 1. Deploy the token
  const token = await ethers.deployContract("CTFToken");
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log(`CTFToken deployed at:     ${tokenAddress}`);

  // 2. Deploy the factory (it creates one prize pool per competition)
  const factory = await ethers.deployContract("CTFFactory", [tokenAddress]);
  await factory.waitForDeployment();
  const factoryAddress = await factory.getAddress();
  console.log(`CTFFactory deployed at:   ${factoryAddress}`);

  // 3. Create the first competition through the factory
  await (await factory.createCompetition(ENTRY_FEE)).wait();
  const poolAddress = await factory.latestCompetition();
  const pool = await ethers.getContractAt("CTFPrizePool", poolAddress);
  console.log(`Competition #0 (CTFPrizePool) at: ${poolAddress}\n`);

  // 4. Add the challenges (owner only)
  for (const c of CHALLENGES) {
    const flagHash = ethers.keccak256(ethers.toUtf8Bytes(c.flag));
    const tx = await pool.addChallenge(c.name, flagHash, c.points);
    await tx.wait();
    console.log(`Added challenge "${c.name}" (${c.points} pts)`);
  }

  // 5. On the local blockchain, make test account #5 the demo auditor
  if (network.name === "localhost" || network.name === "hardhat") {
    const auditor = (await ethers.getSigners())[5];
    await (await factory.addAuditor(auditor.address)).wait();
    console.log(`\nAuditor (demo): ${auditor.address}`);
  }

  // 6. On the local blockchain, prepare demo logins (username + password).
  //    Each wallet is saved ENCRYPTED with its password (standard Ethereum keystore),
  //    so the website can sign people in without anyone typing a private key.
  if (network.name === "localhost" || network.name === "hardhat") {
    const MNEMONIC = "test test test test test test test test test test test junk"; // Hardhat's public test accounts
    const DEMO_USERS = [
      { username: "organizer", password: "organizer123", index: 0 },
      { username: "alice", password: "alice123", index: 1 },
      { username: "bob", password: "bob123", index: 2 },
      { username: "carol", password: "carol123", index: 3 },
      { username: "auditor", password: "auditor123", index: 5 },
    ];
    const accounts = [];
    for (const u of DEMO_USERS) {
      const wallet = ethers.HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${u.index}`);
      const json = await ethers.encryptKeystoreJson(
        { address: wallet.address, privateKey: wallet.privateKey }, u.password, { scrypt: { N: 1 << 14 } });
      accounts.push({ username: u.username, address: wallet.address, json });
    }
    const outDir = path.join(__dirname, "..", "deployments");
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, `${network.name}-accounts.json`), JSON.stringify(accounts, null, 2));
    console.log("\nDemo logins (username / password):");
    for (const u of DEMO_USERS) console.log(`  ${u.username.padEnd(10)} / ${u.password}`);
  }

  // 7. Save the addresses for the website
  const outDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const info = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    CTFToken: tokenAddress,
    CTFFactory: factoryAddress,
    CTFPrizePool: poolAddress, // the first competition
  };
  fs.writeFileSync(path.join(outDir, `${network.name}.json`), JSON.stringify(info, null, 2));
  console.log(`\nSaved addresses to deployments/${network.name}.json`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
