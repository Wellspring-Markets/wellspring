// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "./WellspringV2.sol";

// A dedicated splitter recipient keeps the creator's claimable fees separate
// from the keeper's working balance, including when the creator is the treasury.
contract CreatorLiquidityBudget {
    WellspringSplitVault public immutable vault;
    address public immutable creator;
    uint16 public rateBps;
    uint256 public cap;
    uint256 public contributed;
    uint256 public reserved;
    uint256 public claimable;
    uint256 private remainder;
    uint256 public lastContributionBlock;
    event BudgetSet(uint16 rateBps, uint256 cap);
    event LiquidityFunded(uint256 indexed cycle, uint256 hype, uint256 total);
    event FeesClaimed(address indexed to, uint256 hype);

    constructor(address owner) { vault = WellspringSplitVault(payable(msg.sender)); creator = owner; }
    receive() external payable {}

    // Called after splitter distribution. Only fresh creator income is apportioned.
    function book() public {
        IFeeSplitter fees = vault.splitter();
        uint256 amount = fees.owed(address(this));
        if (amount == 0) return;
        uint256 beforeBalance = address(this).balance;
        require(fees.collect(address(this), amount) == amount && address(this).balance == beforeBalance + amount);
        uint256 room = cap - contributed - reserved;
        uint256 numerator = amount * rateBps + remainder;
        uint256 share = numerator / 10000;
        if (share >= room) { share = room; remainder = 0; }
        else remainder = numerator % 10000;
        reserved += share;
        claimable += amount - share;
    }

    function checkpoint() public {
        vault.splitter().distribute();
        book();
    }

    function setBudget(uint16 rate, uint256 limit) external {
        require(msg.sender == creator && rate <= 10000 && limit >= contributed && (rate == 0 || limit > 0), "invalid budget");
        checkpoint();
        uint256 room = rate == 0 ? 0 : limit - contributed;
        if (reserved > room) {
            claimable += reserved - room;
            reserved = room;
        }
        if (rate != rateBps || room == reserved) remainder = 0;
        cap = limit;
        rateBps = rate;
        emit BudgetSet(rate, limit);
    }

    function claim(address payable to) external {
        require(msg.sender == creator && to != address(0), "creator only");
        checkpoint();
        uint256 amount = claimable;
        require(amount != 0, "nothing to claim");
        claimable = 0;
        (bool ok,) = to.call{value:amount}("");
        require(ok);
        emit FeesClaimed(to, amount);
    }

    function fund(uint256 cycle, uint256 amount) external {
        require(msg.sender == address(vault) && amount <= reserved, "vault only");
        reserved -= amount;
        contributed += amount;
        lastContributionBlock = block.number;
        (bool ok,) = payable(msg.sender).call{value:amount}("");
        require(ok);
        emit LiquidityFunded(cycle, amount, contributed);
    }

    // eth_call provides a single consistent snapshot including undistributed fees.
    function snapshot() external returns (uint16, uint256, uint256, uint256, uint256, uint256) {
        checkpoint();
        return (rateBps, cap, contributed, reserved, claimable, lastContributionBlock);
    }
}

contract WellspringBudgetVault is WellspringSplitVault {
    CreatorLiquidityBudget public immutable creatorBudget;

    constructor(address executor, address creator) WellspringSplitVault(executor) {
        creatorBudget = creator == address(0) ? CreatorLiquidityBudget(payable(0)) : new CreatorLiquidityBudget(creator);
    }

    function distributeFees() public override returns (uint256 owed) {
        owed = super.distributeFees();
        if (address(creatorBudget) != address(0)) creatorBudget.book();
    }

    function _extraForLiquidity(uint256 engineAfterReserve) internal view override returns (uint256) {
        if (address(creatorBudget) == address(0)) return 0;
        uint256 available = creatorBudget.reserved();
        // The engine buys the matching tokens before the creator pays native principal.
        uint256 matchLimit = engineAfterReserve / 2;
        return available < matchLimit ? available : matchLimit;
    }

    function previewExtra(uint256 engineAfterReserve) external returns (uint256) {
        distributeFees();
        return _extraForLiquidity(engineAfterReserve);
    }

    function _fundLiquidity(uint256 nativeDue, uint256 extra) internal override {
        uint256 amount = extra < nativeDue ? extra : nativeDue;
        if (amount != 0) creatorBudget.fund(sequence - 1, amount);
    }
}

contract WellspringV3 is WellspringV2 {
    constructor(IMontra factory, address executor, address feeTreasury) WellspringV2(factory, executor, feeTreasury) {}

    function budgetVersion() external pure returns (uint256) { return 1; }

    function _newVault(address creator, bool payCreator) internal override returns (WellspringSplitVault) {
        return new WellspringBudgetVault(keeper, payCreator ? creator : address(0));
    }

    function _creatorRecipient(WellspringSplitVault instance, address) internal view override returns (address) {
        return address(WellspringBudgetVault(payable(address(instance))).creatorBudget());
    }
}
