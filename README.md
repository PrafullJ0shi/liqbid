<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
  <img alt="liqbid: sealed-bid liquidation auctions with encrypted bids and a hidden lot value" src="docs/assets/banner-light.png">
</picture>

[![contract tests](https://img.shields.io/badge/contract_tests-6_passing-8C2F1F)](test/LiqBid.ts)
[![network](https://img.shields.io/badge/network-Sepolia-8C2F1F)](https://sepolia.etherscan.io)
[![fhevm](https://img.shields.io/badge/@fhevm/solidity-0.11-8C2F1F)](https://www.npmjs.com/package/@fhevm/solidity)
[![solidity](https://img.shields.io/badge/solidity-0.8.27-5E5A54)](hardhat.config.ts)
[![license](https://img.shields.io/badge/license-BSD--3--Clause--Clear-5E5A54)](LICENSE)

liqbid is an on-chain game: a liquidated position goes to the highest **sealed** bid, and the
lot's value is **hidden from everyone**, the host included, until the round settles. Bids,
chip stacks and the value are encrypted on Ethereum Sepolia with FHEVM (fully homomorphic
encryption), so the contract can compare bids and pick a winner without ever seeing them.
Bid too much and you win the lot and lose chips.

**Play:** https://prafullj0shi.github.io/liqbid-app/ · **Frontend repo:**
[PrafullJ0shi/liqbid-app](https://github.com/PrafullJ0shi/liqbid-app)

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

## How a round works

| Step | Who | What happens on chain |
| --- | --- | --- |
| `join()` | each player, once | 1,000 chips as an encrypted `euint64`, readable only by the player |
| `openRoundFor(lot, seconds)` | host | value = 500 + `FHE.randEuint64(1024)`, encrypted; highest bid = 0; leader = 0x0 |
| `bid(encBid, proof)` | each player, once per round | bid clamped to the stack with `FHE.select`; `FHE.gt` updates the encrypted highest bid and encrypted leader |
| `close(id)` | anyone, after the deadline | highest bid, leader and value marked publicly decryptable |
| `settle(id, cleartexts, proof)` | anyone | `FHE.checkSignatures` verifies the KMS proof; winner pays the bid and receives the value |

Only the result becomes public: who won, what they paid, what the lot was worth. Losing bids
stay encrypted forever. Details: [DESIGN.md](DESIGN.md).

## Deployed

| Network | Contract | Status |
| --- | --- | --- |
| Sepolia | see [docs/DEPLOYMENTS.md](docs/DEPLOYMENTS.md) | waiting for Sepolia test ETH for the deployer |

## Install and test

Node 20 or newer. Works the same in PowerShell on Windows.

```bash
git clone https://github.com/PrafullJ0shi/liqbid
cd liqbid
npm install
npx hardhat test          # 6 tests on the local FHEVM mock
```

## Deploy to Sepolia

Keep the deployer key in a file outside the repository, then:

```bash
export LIQBID_KEY_FILE=~/keys/liqbid-deployer.priv     # a 0x private key with Sepolia ETH
npx hardhat deploy --network sepolia
npx hardhat --network sepolia liqbid:open --lot "2.5 ETH-PERP long liquidated at 3,104" --minutes 30
npx hardhat --network sepolia liqbid:status
npx hardhat --network sepolia liqbid:settle --id 1     # after the deadline
```

`SEPOLIA_RPC_URL` overrides the default public RPC.

## Repository

```
contracts/LiqBid.sol   the game
test/LiqBid.ts         sealed bids, clamping, deadline, forged decryption, empty rounds
tasks/LiqBid.ts        open, status, close + settle (public decryption through the relayer)
deploy/deploy.ts       hardhat-deploy script
docs/                  deployments, video script
```

## Limits

- Testnet only; chips have no value.
- One open round at a time, at most 16 bidders, one bid per player per round.
- Randomness comes from FHEVM's on-chain encrypted random number generator.

Started from the FHEVM Hardhat template (BSD-3-Clause-Clear). Built by Prafull Joshi with
AI-assisted coding. [CHANGELOG.md](CHANGELOG.md)
