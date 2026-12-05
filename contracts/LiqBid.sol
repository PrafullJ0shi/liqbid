// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, eaddress, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title liqbid: a sealed-bid liquidation auction game with encrypted bids, balances and lot values
/// @notice Each round auctions a liquidated position. Its recovery value is drawn encrypted on chain,
///         so nobody (not even the deployer) knows it until the round settles. Players bid encrypted
///         chips; the contract keeps the highest bid and its bidder encrypted. After the deadline the
///         winner, the winning bid and the lot value are publicly decrypted with KMS proofs. The winner
///         pays the bid and receives the value: bid too high and you win the lot and lose chips.
/// @dev This project is not audited, endorsed or operated by Zama. Use at your own risk.
contract LiqBid is ZamaEthereumConfig {
    uint64 public constant STARTING_CHIPS = 1000;
    uint64 public constant VALUE_FLOOR = 500;     // lot value = floor + random [0, 1024)
    uint64 public constant VALUE_RANGE = 1024;    // power of two, as randEuint64 requires
    uint8 public constant MAX_BIDDERS = 16;

    enum Phase { None, Open, Closing, Settled }

    struct Round {
        string lot;            // public description, e.g. "2.5 ETH-PERP long liquidated at 3,104"
        uint64 deadline;       // unix seconds
        Phase phase;
        uint8 bidders;
        euint64 value;         // encrypted recovery value
        euint64 highBid;       // encrypted highest bid so far
        eaddress leader;       // encrypted address of the highest bidder
        // filled at settlement
        address winner;
        uint64 winningBid;
        uint64 clearValue;
    }

    address public immutable host;
    uint256 public roundCount;
    mapping(uint256 => Round) private _rounds;
    mapping(uint256 => mapping(address => bool)) public hasBid;
    mapping(address => euint64) private _chips;
    mapping(address => bool) public joined;
    uint256 public openRound; // 0 when no round is open (rounds are numbered from 1)

    event Joined(address indexed player);
    event RoundOpened(uint256 indexed id, string lot, uint64 deadline);
    event BidPlaced(uint256 indexed id, address indexed player);
    event RoundClosing(uint256 indexed id, bytes32 highBid, bytes32 leader, bytes32 value);
    event RoundSettled(uint256 indexed id, address winner, uint64 winningBid, uint64 value);

    error NotHost();
    error AlreadyJoined();
    error NotJoined();
    error RoundStillOpen();
    error NoOpenRound();
    error BiddingClosed();
    error AlreadyBid();
    error RoundFull();
    error WrongPhase();

    constructor() {
        host = msg.sender;
    }

    /// @notice Claim the starting stack of encrypted chips, once per address.
    function join() external {
        if (joined[msg.sender]) revert AlreadyJoined();
        joined[msg.sender] = true;
        euint64 c = FHE.asEuint64(STARTING_CHIPS);
        _chips[msg.sender] = c;
        FHE.allowThis(c);
        FHE.allow(c, msg.sender);
        emit Joined(msg.sender);
    }

    /// @notice Open a new round. Only one round is open at a time, so a stack cannot be bid twice.
    function openRoundFor(string calldata lot, uint64 durationSeconds) external returns (uint256 id) {
        if (msg.sender != host) revert NotHost();
        if (openRound != 0) revert RoundStillOpen();
        id = ++roundCount;
        Round storage r = _rounds[id];
        r.lot = lot;
        r.deadline = uint64(block.timestamp) + durationSeconds;
        r.phase = Phase.Open;
        r.value = FHE.add(FHE.randEuint64(VALUE_RANGE), FHE.asEuint64(VALUE_FLOOR));
        r.highBid = FHE.asEuint64(0);
        r.leader = FHE.asEaddress(address(0));
        FHE.allowThis(r.value);
        FHE.allowThis(r.highBid);
        FHE.allowThis(r.leader);
        openRound = id;
        emit RoundOpened(id, lot, r.deadline);
    }

    /// @notice Place one encrypted bid. A bid above your stack counts as zero, and nobody can tell.
    function bid(externalEuint64 encryptedBid, bytes calldata inputProof) external {
        uint256 id = openRound;
        if (id == 0) revert NoOpenRound();
        Round storage r = _rounds[id];
        if (block.timestamp >= r.deadline) revert BiddingClosed();
        if (!joined[msg.sender]) revert NotJoined();
        if (hasBid[id][msg.sender]) revert AlreadyBid();
        if (r.bidders >= MAX_BIDDERS) revert RoundFull();
        hasBid[id][msg.sender] = true;
        r.bidders += 1;

        euint64 amount = FHE.fromExternal(encryptedBid, inputProof);
        euint64 valid = FHE.select(FHE.le(amount, _chips[msg.sender]), amount, FHE.asEuint64(0));
        ebool better = FHE.gt(valid, r.highBid);
        r.highBid = FHE.select(better, valid, r.highBid);
        r.leader = FHE.select(better, FHE.asEaddress(msg.sender), r.leader);
        FHE.allowThis(r.highBid);
        FHE.allowThis(r.leader);
        emit BidPlaced(id, msg.sender);
    }

    /// @notice After the deadline anyone can close the round, which marks the result for public decryption.
    function close(uint256 id) external {
        Round storage r = _rounds[id];
        if (r.phase != Phase.Open) revert WrongPhase();
        if (block.timestamp < r.deadline) revert RoundStillOpen();
        r.phase = Phase.Closing;
        FHE.makePubliclyDecryptable(r.highBid);
        FHE.makePubliclyDecryptable(r.leader);
        FHE.makePubliclyDecryptable(r.value);
        openRound = 0;
        emit RoundClosing(id, FHE.toBytes32(r.highBid), FHE.toBytes32(r.leader), FHE.toBytes32(r.value));
    }

    /// @notice Anyone can settle with the KMS-signed cleartexts from the relayer's public decryption.
    /// @param cleartexts abi.encode(uint64 highBid, address leader, uint64 value)
    function settle(uint256 id, bytes calldata cleartexts, bytes calldata decryptionProof) external {
        Round storage r = _rounds[id];
        if (r.phase != Phase.Closing) revert WrongPhase();
        bytes32[] memory handles = new bytes32[](3);
        handles[0] = FHE.toBytes32(r.highBid);
        handles[1] = FHE.toBytes32(r.leader);
        handles[2] = FHE.toBytes32(r.value);
        FHE.checkSignatures(handles, cleartexts, decryptionProof);
        (uint64 high, address leader, uint64 value) = abi.decode(cleartexts, (uint64, address, uint64));
        r.phase = Phase.Settled;
        r.winner = leader;
        r.winningBid = high;
        r.clearValue = value;
        if (leader != address(0) && high > 0) {
            euint64 updated = FHE.add(FHE.sub(_chips[leader], FHE.asEuint64(high)), FHE.asEuint64(value));
            _chips[leader] = updated;
            FHE.allowThis(updated);
            FHE.allow(updated, leader);
        }
        emit RoundSettled(id, leader, high, value);
    }

    // ---- views ----------------------------------------------------------------------------

    function chipsOf(address player) external view returns (euint64) {
        return _chips[player];
    }

    function roundInfo(uint256 id)
        external
        view
        returns (string memory lot, uint64 deadline, Phase phase, uint8 bidders, address winner, uint64 winningBid, uint64 value)
    {
        Round storage r = _rounds[id];
        return (r.lot, r.deadline, r.phase, r.bidders, r.winner, r.winningBid, r.clearValue);
    }

    function roundHandles(uint256 id) external view returns (bytes32 highBid, bytes32 leader, bytes32 value) {
        Round storage r = _rounds[id];
        return (FHE.toBytes32(r.highBid), FHE.toBytes32(r.leader), FHE.toBytes32(r.value));
    }
}
