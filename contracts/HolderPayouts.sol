// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IHolderLaunchFactory {
    function vaultOf(address token) external view returns (address);
}

interface IHolderLaunchVault {
    function token() external view returns (address);
    function creatorBudget() external view returns (address);
    function splitter() external view returns (address);
}

interface IHolderCreatorBudget {
    function creator() external view returns (address);
}

interface IHolderSplitter {
    function recipients() external view returns (address[] memory);
}

/// @notice Voluntary HYPE distributions for a single launch. The original launch creator is
/// identified by the factory's Launched log; clients derive this contract's address from it.
/// No token approval, transfer hook, factory upgrade or change to a Montra fee split is needed.
contract HolderPayouts {
    uint256 private constant WEEK = 7 days;
    address public immutable factory;
    address public immutable vault;
    address public immutable token;
    address public immutable creator;
    address public immutable feeSource;

    uint256 public activatedAt;
    uint256 public activatedAtBlock;
    uint16 public rateBps;
    uint256 public creatorCredit;
    uint256 private feeRemainder;

    struct Epoch {
        uint256 funded;
        uint256 paid;
        bytes32 root;
        bool rolled;
    }
    mapping(uint256 => Epoch) public epochs;
    uint256[] public fundedWeeks;
    mapping(uint256 => mapping(address => bool)) public claimed;

    event Activated(uint256 timestamp);
    event RateSet(uint16 bps);
    event Funded(uint256 indexed week, uint256 amount);
    event Published(uint256 indexed week, bytes32 root);
    event Rolled(uint256 indexed week, uint256 indexed destinationWeek, uint256 amount);
    event Claimed(uint256 indexed week, address indexed holder, address indexed to, uint256 amount);
    event CreatorWithdrawal(address indexed to, uint256 amount);

    modifier onlyCreator() {
        require(msg.sender == creator, "creator only");
        _;
    }

    constructor(address launchFactory, address launchToken, address originalCreator) {
        require(originalCreator != address(0) && launchToken.code.length != 0, "invalid launch");
        address strategy = IHolderLaunchFactory(launchFactory).vaultOf(launchToken);
        require(strategy != address(0) && IHolderLaunchVault(strategy).token() == launchToken, "unregistered token");
        factory = launchFactory;
        token = launchToken;
        creator = originalCreator;
        vault = strategy;
        feeSource = _feeSource(IHolderLaunchVault(strategy), originalCreator);
    }

    function _feeSource(IHolderLaunchVault strategy, address owner) private view returns (address) {
        // V3/V4 budget contracts pay the creator only after liquidity and staking allocations.
        try strategy.creatorBudget() returns (address budget) {
            if (budget != address(0)) require(IHolderCreatorBudget(budget).creator() == owner, "wrong creator");
            return budget;
        } catch {}
        // V2 separate recipient order is treasury, vault, creator. Treasury-only and
        // combined creator/treasury payouts cannot be treated as a standalone creator stream.
        try strategy.splitter() returns (address splitter) {
            address[] memory recipients = IHolderSplitter(splitter).recipients();
            if (recipients.length == 3 && recipients[1] == address(strategy) && recipients[2] == owner) return splitter;
        } catch {}
        // V1 sends its entire stream into the liquidity vault.
        return address(0);
    }

    function weekStart() public view returns (uint256) {
        return block.timestamp - (block.timestamp - 4 days) % WEEK;
    }

    function fundedWeekCount() external view returns (uint256) {
        return fundedWeeks.length;
    }

    function activate(uint16 bps) external onlyCreator {
        require(activatedAt == 0, "already enabled");
        activatedAt = block.timestamp;
        activatedAtBlock = block.number;
        _setRate(bps);
        emit Activated(block.timestamp);
    }

    function setRate(uint16 bps) external onlyCreator {
        require(activatedAt != 0, "not enabled");
        _setRate(bps);
    }

    function _setRate(uint16 bps) private {
        require(bps <= 10_000 && (feeSource != address(0) || bps == 0), "invalid fee share");
        if (rateBps != bps) feeRemainder = 0;
        rateBps = bps;
        emit RateSet(bps);
    }

    // The creator explicitly sets this contract as destination when withdrawing earned fees.
    receive() external payable {
        require(activatedAt != 0 && msg.sender == feeSource, "use creator fee source");
        uint256 numerator = msg.value * rateBps + feeRemainder;
        uint256 share = numerator / 10_000;
        feeRemainder = numerator % 10_000;
        creatorCredit += msg.value - share;
        if (share != 0) _fund(share);
    }

    function sponsor() external payable onlyCreator {
        require(activatedAt != 0 && msg.value != 0, "no funding");
        _fund(msg.value);
    }

    function _fund(uint256 amount) private {
        uint256 week = weekStart();
        Epoch storage epoch = epochs[week];
        if (epoch.funded == 0) fundedWeeks.push(week);
        epoch.funded += amount;
        emit Funded(week, amount);
    }

    function withdrawCreator(address payable to) external onlyCreator {
        uint256 amount = creatorCredit;
        require(amount != 0, "no creator credit");
        creatorCredit = 0;
        _send(to, amount);
        emit CreatorWithdrawal(to, amount);
    }

    function _unsettled(uint256 week) private view returns (Epoch storage epoch) {
        epoch = epochs[week];
        require(week < weekStart() && epoch.funded != 0, "funded closed week required");
        require(epoch.root == bytes32(0) && !epoch.rolled, "already settled");
    }

    /// @notice The creator attests to the weekly holder allocation computed from Transfer logs.
    function publish(uint256 week, bytes32 root) external onlyCreator {
        require(root != bytes32(0), "empty root");
        _unsettled(week).root = root;
        emit Published(week, root);
    }

    /// @notice For a week without eligible token-seconds, the creator may carry the pot
    /// into the current week. This never returns holder funds to the creator.
    function rollover(uint256 week) external onlyCreator {
        Epoch storage epoch = _unsettled(week);
        epoch.rolled = true;
        _fund(epoch.funded);
        emit Rolled(week, weekStart(), epoch.funded);
    }

    function claim(uint256 week, uint256 amount, bytes32[] calldata proof, address payable to) external {
        Epoch storage epoch = epochs[week];
        require(epoch.root != bytes32(0) && amount != 0 && !claimed[week][msg.sender], "no claim");
        bytes32 node = keccak256(bytes.concat(keccak256(abi.encode(block.chainid, address(this), week, msg.sender, amount))));
        for (uint256 i; i < proof.length; ++i) {
            bytes32 other = proof[i];
            node = node < other ? keccak256(abi.encodePacked(node, other)) : keccak256(abi.encodePacked(other, node));
        }
        require(node == epoch.root && amount <= epoch.funded - epoch.paid, "invalid allocation");
        claimed[week][msg.sender] = true;
        epoch.paid += amount;
        _send(to, amount);
        emit Claimed(week, msg.sender, to, amount);
    }

    function _send(address payable to, uint256 amount) private {
        require(to != address(0) && to != address(this), "invalid recipient");
        (bool ok,) = to.call{value:amount}("");
        require(ok, "HYPE transfer failed");
    }
}
