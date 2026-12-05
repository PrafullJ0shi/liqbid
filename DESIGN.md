# liqbid — design

Written before the contract. If the code and this file disagree, this file changes first.

## The game

A leveraged position is liquidated. Its collateral is auctioned to the highest sealed bid.

- Every player takes 1,000 chips once. A player's stack is an encrypted `euint64` that only
  they can decrypt.
- The host opens a round with a public description of the lot and a deadline. The lot's
  recovery value is drawn **on chain, encrypted**: `500 + rand(1024)` chips. Nobody, including
  the host, can read it before settlement.
- Each player seals one encrypted bid. A bid above the player's stack becomes zero with
  `FHE.select`, so even an invalid bid leaks nothing.
- The contract keeps the highest bid and the leader's address encrypted, updated with
  `FHE.gt` + `FHE.select` on every bid.
- After the deadline anyone closes the round: the highest bid, the leader and the value are
  marked publicly decryptable. Anyone fetches the KMS-signed cleartexts from the relayer and
  calls `settle`, which checks the signatures with `FHE.checkSignatures`.
- The winner pays the bid and receives the value. Losers pay nothing.

The interesting part is the winner's curse: the highest bidder is the one who over-estimated
the lot most. With sealed bids and a hidden value, the only edge is judgement.

## Why FHE is needed

Without encryption, the last bidder sees every bid and wins by one chip, and the host knows the
value. Commit-reveal fixes bids but not the hidden value, and it needs a second transaction per
player and punishes players who do not reveal. Here nothing is revealed except the result.

## What stays secret, what becomes public

| Data | During the round | After settlement |
| --- | --- | --- |
| Each player's chips | owner only | owner only |
| Each bid | nobody | nobody (only the winning bid) |
| Highest bid, leader | nobody | public |
| Lot value | nobody | public |

## Limits

One open round at a time (so a stack cannot be bid in two rounds), at most 16 bidders per round,
one bid per player per round. Testnet only.

This project is not audited, endorsed or operated by Zama. Use at your own risk.
