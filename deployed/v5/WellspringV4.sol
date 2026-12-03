// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "./WellspringV2.sol";
import "./WeeklyStaking.sol";

// Keeps pool creation bytecode outside the launch factory's runtime.
contract StakingPoolFactory {
    function create(WellspringVault strategy) external returns (WeeklyStaking) {
        return new WeeklyStaking(strategy,msg.sender);
    }
}

contract CreatorFeeBudget {
    WellspringSplitVault public immutable vault;
    address public immutable creator;
    WeeklyStaking public immutable staking;
    uint16 public rateBps;
    uint16 public rewardBps;
    uint256 public cap;
    uint256 public contributed;
    uint256 public reserved;
    uint256 public claimable;
    uint256 public lastContributionBlock;
    uint256 private lpRemainder;
    uint256 private rewardRemainder;
    event BudgetSet(uint16 rateBps, uint256 cap);
    event RewardRateSet(uint16 rateBps);
    event LiquidityFunded(uint256 indexed cycle, uint256 hype, uint256 total);
    event FeesClaimed(address indexed to, uint256 hype);

    constructor(address owner, StakingPoolFactory pools) {
        creator = owner;
        vault = WellspringSplitVault(payable(msg.sender));
        staking = pools.create(vault);
    }
    receive() external payable {}

    function checkpoint() public {
        vault.splitter().distribute();
        book();
    }

    function book() public {
        IFeeSplitter fees = vault.splitter();
        uint256 amount = fees.owed(address(this));
        if (amount == 0) return;
        uint256 beforeBalance = address(this).balance;
        require(fees.collect(address(this),amount) == amount && address(this).balance == beforeBalance + amount);
        uint256 room = cap - contributed - reserved;
        uint256 numerator = amount * rateBps + lpRemainder;
        uint256 lp = numerator / 10000;
        if (lp >= room) { lp = room; lpRemainder = 0; }
        else lpRemainder = numerator % 10000;
        reserved += lp;

        uint256 reward;
        if (rewardBps != 0 && staking.hasWeightThisWeek()) {
            numerator = amount * rewardBps + rewardRemainder;
            reward = numerator / 10000;
            // Two independent fractional shares can round up on the same collection.
            if (reward > amount-lp) reward = amount-lp;
            rewardRemainder = numerator - reward*10000;
        } else rewardRemainder = 0;
        _creditAvailable(amount - lp - reward);
        if (reward != 0) staking.fund{value:reward}();
    }

    function _creditAvailable(uint256 amount) internal virtual { claimable += amount; }

    function setRewardRate(uint16 rate) external {
        require(msg.sender == creator && uint256(rate)+rateBps <= 10000,"creator or combined rates");
        checkpoint();
        if (rewardBps != rate) rewardRemainder = 0;
        rewardBps = rate;
        emit RewardRateSet(rate);
    }
    function setBudget(uint16 rate, uint256 limit) external {
        require(msg.sender == creator && uint256(rate)+rewardBps <= 10000 && limit >= contributed && (rate == 0 || limit > 0),"invalid budget");
        checkpoint();
        uint256 room = rate == 0 ? 0 : limit-contributed;
        if (reserved > room) { uint256 released = reserved-room; reserved = room; _creditAvailable(released); }
        if (rate != rateBps || reserved == room) lpRemainder = 0;
        rateBps = rate;
        cap = limit;
        emit BudgetSet(rate,limit);
    }
    function claim(address payable to) external {
        require(msg.sender == creator && to != address(0),"creator only");
        checkpoint();
        uint256 amount = claimable;
        require(amount != 0,"nothing to claim");
        claimable = 0;
        (bool ok,) = to.call{value:amount}("");
        require(ok);
        emit FeesClaimed(to,amount);
    }
    function fund(uint256 cycle, uint256 amount) external {
        require(msg.sender == address(vault) && amount <= reserved);
        reserved -= amount;
        contributed += amount;
        lastContributionBlock = block.number;
        (bool ok,) = payable(msg.sender).call{value:amount}("");
        require(ok);
        emit LiquidityFunded(cycle,amount,contributed);
    }
    function snapshot() external returns (uint16,uint256,uint256,uint256,uint256,uint256) {
        checkpoint();
        return (rateBps,cap,contributed,reserved,claimable,lastContributionBlock);
    }
}

abstract contract StakingVaultBase is WellspringSplitVault {
    CreatorFeeBudget public immutable creatorBudget;
    constructor(address executor,CreatorFeeBudget budget) WellspringSplitVault(executor) {
        creatorBudget = budget;
    }
    function distributeFees() public override returns (uint256 owed) {
        owed = super.distributeFees();
        if (address(creatorBudget) != address(0)) creatorBudget.book();
    }
    function _extraForLiquidity(uint256 engineAfterReserve) internal view override returns (uint256) {
        if (address(creatorBudget) == address(0)) return 0;
        uint256 available = creatorBudget.reserved();
        return available < engineAfterReserve/2 ? available : engineAfterReserve/2;
    }
    function previewExtra(uint256 engineAfterReserve) external returns (uint256) {
        distributeFees();
        return _extraForLiquidity(engineAfterReserve);
    }
    function _fundLiquidity(uint256 nativeDue,uint256 extra) internal override {
        uint256 amount = extra < nativeDue ? extra : nativeDue;
        if (amount != 0) creatorBudget.fund(sequence-1,amount);
    }
}

contract WellspringStakingVault is StakingVaultBase {
    constructor(address executor,address owner,StakingPoolFactory pools) StakingVaultBase(executor,
        owner == address(0) ? CreatorFeeBudget(payable(0)) : new CreatorFeeBudget(owner,pools)) {}
}

contract WellspringV4 is WellspringV2 {
    StakingPoolFactory public immutable stakingPools = new StakingPoolFactory();
    constructor(IMontra factory,address executor,address feeTreasury) WellspringV2(factory,executor,feeTreasury) {}
    function budgetVersion() external pure returns (uint256) { return 1; }
    function stakingVersion() external pure returns (uint256) { return 1; }
    function _newVault(address creator,bool payCreator) internal override returns (WellspringSplitVault) {
        return new WellspringStakingVault(keeper,payCreator ? creator : address(0),stakingPools);
    }
    function _creatorRecipient(WellspringSplitVault instance,address) internal view override returns (address) {
        return address(WellspringStakingVault(payable(address(instance))).creatorBudget());
    }
}
