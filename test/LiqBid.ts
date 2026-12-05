import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { LiqBid } from "../types";

describe("LiqBid", function () {
  let host: HardhatEthersSigner, alice: HardhatEthersSigner, bob: HardhatEthersSigner, carol: HardhatEthersSigner;
  let game: LiqBid;
  let addr: string;

  before(async function () {
    [host, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    game = (await (await ethers.getContractFactory("LiqBid")).deploy()) as unknown as LiqBid;
    addr = await game.getAddress();
    for (const p of [alice, bob, carol]) await (await game.connect(p).join()).wait();
  });

  async function bid(p: HardhatEthersSigner, amount: number) {
    const enc = await fhevm.createEncryptedInput(addr, p.address).add64(amount).encrypt();
    return (await game.connect(p).bid(enc.handles[0], enc.inputProof)).wait();
  }

  async function chips(p: HardhatEthersSigner) {
    return fhevm.userDecryptEuint(FhevmType.euint64, await game.chipsOf(p.address), addr, p);
  }

  async function settle(id: number) {
    await time.increase(301);
    await (await game.close(id)).wait();
    const h = await game.roundHandles(id);
    const res = await fhevm.publicDecrypt([h.highBid, h.leader, h.value]);
    await (await game.settle(id, res.abiEncodedClearValues, res.decryptionProof)).wait();
    return game.roundInfo(id);
  }

  it("gives each player 1000 encrypted chips they alone can read", async function () {
    expect(await chips(alice)).to.eq(1000n);
    await expect(game.connect(alice).join()).to.be.revertedWithCustomError(game, "AlreadyJoined");
  });

  it("highest sealed bid wins, pays its bid and receives the hidden lot value", async function () {
    await (await game.openRoundFor("2.5 ETH-PERP long liquidated at 3,104", 300)).wait();
    await bid(alice, 600);
    await bid(bob, 820);
    await bid(carol, 410);
    const r = await settle(1);
    expect(r.winner).to.eq(bob.address);
    expect(r.winningBid).to.eq(820n);
    expect(r.value).to.be.gte(500n).and.lte(1523n);
    expect(await chips(bob)).to.eq(1000n - 820n + r.value);
    expect(await chips(alice)).to.eq(1000n); // losers pay nothing
  });

  it("a bid above your stack silently counts as zero", async function () {
    await (await game.openRoundFor("lot", 300)).wait();
    await bid(alice, 5000); // more than 1000 chips
    await bid(bob, 10);
    const r = await settle(1);
    expect(r.winner).to.eq(bob.address);
    expect(r.winningBid).to.eq(10n);
  });

  it("enforces one bid per player, the deadline and one open round", async function () {
    await (await game.openRoundFor("lot", 300)).wait();
    await bid(alice, 100);
    await expect(bid(alice, 200)).to.be.revertedWithCustomError(game, "AlreadyBid");
    await expect(game.openRoundFor("second", 300)).to.be.revertedWithCustomError(game, "RoundStillOpen");
    await expect(game.close(1)).to.be.revertedWithCustomError(game, "RoundStillOpen");
    await time.increase(301);
    await expect(bid(bob, 50)).to.be.revertedWithCustomError(game, "BiddingClosed");
  });

  it("rejects a forged decryption result", async function () {
    await (await game.openRoundFor("lot", 300)).wait();
    await bid(alice, 300);
    await time.increase(301);
    await (await game.close(1)).wait();
    const h = await game.roundHandles(1);
    const res = await fhevm.publicDecrypt([h.highBid, h.leader, h.value]);
    const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint64", "address", "uint64"], [1n, carol.address, 1500n]);
    await expect(game.settle(1, forged, res.decryptionProof)).to.be.reverted;
  });

  it("only the host opens rounds and a round with no bids settles to nobody", async function () {
    await expect(game.connect(alice).openRoundFor("lot", 300)).to.be.revertedWithCustomError(game, "NotHost");
    await (await game.openRoundFor("lot", 300)).wait();
    const r = await settle(1);
    expect(r.winner).to.eq(ethers.ZeroAddress);
    expect(r.winningBid).to.eq(0n);
  });
});
