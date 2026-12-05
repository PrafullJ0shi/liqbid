// Seed a real round on Sepolia: fund two player wallets from the host, join, seal two bids.
// usage: LIQBID_KEY_FILE=... LIQBID_PLAYERS_DIR=... npx hardhat run scripts/demo-sepolia.ts --network sepolia
// Player keys are created in LIQBID_PLAYERS_DIR (outside the repo) on first run.
import { ethers, fhevm, deployments } from "hardhat";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";

async function main() {
  const dir = process.env.LIQBID_PLAYERS_DIR;
  if (!dir) throw new Error("set LIQBID_PLAYERS_DIR");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const [host] = await ethers.getSigners();
  const players = [1, 2].map((i) => {
    const f = join(dir, `player${i}.priv`);
    if (!existsSync(f)) writeFileSync(f, ethers.Wallet.createRandom().privateKey, { mode: 0o600 });
    return new ethers.Wallet(readFileSync(f, "utf8").trim(), ethers.provider);
  });
  const d = await deployments.get("LiqBid");
  const game = await ethers.getContractAt("LiqBid", d.address);
  await fhevm.initializeCLIAPI();
  for (const p of players) {
    if ((await ethers.provider.getBalance(p.address)) < ethers.parseEther("0.004")) {
      await (await host.sendTransaction({ to: p.address, value: ethers.parseEther("0.005") })).wait();
      console.log(`funded ${p.address}`);
    }
    if (!(await game.joined(p.address))) await (await game.connect(p).join()).wait();
  }
  if ((await game.openRound()) === 0n) {
    await (await game.openRoundFor("2.5 ETH-PERP long liquidated at 3,104", 600n)).wait();
  }
  const bids = [640, 820];
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    const id = await game.openRound();
    if (await game.hasBid(id, p.address)) continue;
    const enc = await fhevm.createEncryptedInput(d.address, p.address).add64(bids[i]).encrypt();
    const tx = await game.connect(p).bid(enc.handles[0], enc.inputProof);
    await tx.wait();
    console.log(`player ${i + 1} sealed a bid: ${tx.hash}`);
  }
  console.log(`round ${await game.openRound()} open; settle after the deadline with liqbid:settle`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
