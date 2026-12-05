import { task } from "hardhat/config";

// npx hardhat --network sepolia liqbid:open --lot "2.5 ETH-PERP long liquidated at 3,104" --minutes 30
task("liqbid:open", "Open a round (host only)")
  .addParam("lot", "Public description of the liquidated position")
  .addOptionalParam("minutes", "Bidding window in minutes", "30")
  .setAction(async ({ lot, minutes }, hre) => {
    const d = await hre.deployments.get("LiqBid");
    const c = await hre.ethers.getContractAt("LiqBid", d.address);
    const tx = await c.openRoundFor(lot, BigInt(Number(minutes) * 60));
    console.log(`open: ${tx.hash}`);
    await tx.wait();
    console.log(`round ${await c.roundCount()} open on ${d.address}`);
  });

task("liqbid:status", "Show the latest round").setAction(async (_a, hre) => {
  const d = await hre.deployments.get("LiqBid");
  const c = await hre.ethers.getContractAt("LiqBid", d.address);
  const n = await c.roundCount();
  for (let i = 1n; i <= n; i++) {
    const r = await c.roundInfo(i);
    console.log(i.toString(), r.lot, "deadline", new Date(Number(r.deadline) * 1000).toISOString(), "phase", r.phase.toString(),
      "bidders", r.bidders.toString(), "winner", r.winner, "bid", r.winningBid.toString(), "value", r.value.toString());
  }
});

task("liqbid:settle", "Close a finished round and settle it with the relayer's public decryption")
  .addParam("id", "Round id")
  .setAction(async ({ id }, hre) => {
    const d = await hre.deployments.get("LiqBid");
    const c = await hre.ethers.getContractAt("LiqBid", d.address);
    const info = await c.roundInfo(id);
    if (info.phase === 1n) {
      const tx = await c.close(id);
      console.log(`close: ${tx.hash}`);
      await tx.wait();
    }
    await hre.fhevm.initializeCLIApi();
    const h = await c.roundHandles(id);
    const res = await hre.fhevm.publicDecrypt([h.highBid, h.leader, h.value]);
    const tx = await c.settle(id, res.abiEncodedClearValues, res.decryptionProof);
    console.log(`settle: ${tx.hash}`);
    await tx.wait();
    const r = await c.roundInfo(id);
    console.log(`winner ${r.winner} paid ${r.winningBid} for a lot worth ${r.value}`);
  });
