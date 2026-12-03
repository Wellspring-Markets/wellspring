// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import "./WellspringV4.sol";

interface IChamber {
    function deposit() external payable;
    function isOpen() external view returns(bool);
}
interface IChamberFactory {
    function create(address token,address creator,address funder,bytes calldata terms) external returns(address);
}

abstract contract ChamberDedication {
    IChamber public chamber;
    uint16 public dedicationBps;
    uint256 private remainder;

    function _bind(IChamber series,uint16 rate) internal {
        require(address(chamber) == address(0) && address(series).code.length != 0 && rate > 0 && rate <= 10000);
        chamber = series;
        dedicationBps = rate;
    }
    function _route(uint256 available) internal returns(uint256) {
        if (available == 0 || address(chamber) == address(0) || !chamber.isOpen()) return available;
        uint256 numerator = available * dedicationBps + remainder;
        uint256 share = numerator / 10000;
        remainder = numerator % 10000;
        if (share != 0) chamber.deposit{value:share}();
        return available-share;
    }
}

contract ChamberBudget is CreatorFeeBudget, ChamberDedication {
    constructor(address owner,StakingPoolFactory pools) CreatorFeeBudget(owner,pools) {}
    function bind(IChamber series,uint16 rate) external {
        require(msg.sender == vault.launcher(), "launcher only");
        _bind(series,rate);
    }
    function _creditAvailable(uint256 amount) internal override { claimable += _route(amount); }
}

contract ChamberVault is StakingVaultBase {
    constructor(address executor,address owner,StakingPoolFactory pools) StakingVaultBase(executor,
        owner == address(0) ? CreatorFeeBudget(payable(0)) : new ChamberBudget(owner,pools)) {}
}

contract VoluntaryChamberFunding is ChamberDedication {
    address public immutable registry = msg.sender;
    address public immutable creator;
    address public immutable budget;
    uint256 public creatorCredit;
    constructor(address owner,address source) { creator = owner; budget = source; }
    function bind(IChamber series,uint16 rate) external {
        require(msg.sender == registry);
        _bind(series,rate);
    }
    receive() external payable {
        require(msg.sender == budget,"creator budget only");
        creatorCredit += _route(msg.value);
    }
    function withdraw(address payable to) external {
        require(msg.sender == creator && to != address(0) && creatorCredit != 0);
        uint256 amount = creatorCredit;
        creatorCredit = 0;
        (bool ok,) = to.call{value:amount}("");
        require(ok);
    }
}

contract ChamberRegistry {
    address public immutable launcher = msg.sender;
    WellspringV4 public immutable legacyFactory;
    mapping(uint8 => IChamberFactory) public factories;
    mapping(address => address) public chamberOf;
    mapping(address => uint8) public kindOf;
    event ChamberBound(address indexed token,address indexed creator,address indexed chamber,uint8 kind,
        uint16 dedicationBps,address funder,bool voluntary);

    constructor(WellspringV4 legacy,IChamberFactory edition,IChamberFactory gift) {
        legacyFactory = legacy;
        factories[1] = edition;
        factories[2] = gift;
    }
    function register(address token,address creator,address budget,uint8 kind,uint16 bps,bytes calldata terms)
        external returns(IChamber) {
        require(msg.sender == launcher);
        return _create(token,creator,budget,kind,bps,terms,false);
    }
    function attachVoluntary(address token,uint8 kind,uint16 bps,bytes calldata terms) external returns(address) {
        WellspringStakingVault strategy = WellspringStakingVault(payable(legacyFactory.vaultOf(token)));
        CreatorFeeBudget budget = strategy.creatorBudget();
        require(address(strategy.token()) == token && budget.creator() == msg.sender, "registered creator only");
        VoluntaryChamberFunding source = new VoluntaryChamberFunding(msg.sender,address(budget));
        IChamber series = _create(token,msg.sender,address(source),kind,bps,terms,true);
        source.bind(series,bps);
        return address(series);
    }
    function _create(address token,address creator,address source,uint8 kind,uint16 bps,bytes calldata terms,bool voluntary)
        private returns(IChamber series) {
        require(chamberOf[token] == address(0) && address(factories[kind]) != address(0) && bps > 0 && bps <= 10000,"invalid Chamber");
        series = IChamber(factories[kind].create(token,creator,source,terms));
        require(address(series).code.length != 0);
        chamberOf[token] = address(series);
        kindOf[token] = kind;
        emit ChamberBound(token,creator,address(series),kind,bps,source,voluntary);
    }
}

contract WellspringV5 is WellspringV2 {
    StakingPoolFactory public immutable stakingPools = new StakingPoolFactory();
    ChamberRegistry public immutable registry;
    constructor(IMontra market,address executor,address feeTreasury,WellspringV4 legacy,
        IChamberFactory edition,IChamberFactory gift) WellspringV2(market,executor,feeTreasury) {
        registry = new ChamberRegistry(legacy,edition,gift);
    }
    function budgetVersion() external pure returns(uint256) { return 1; }
    function stakingVersion() external pure returns(uint256) { return 1; }
    function chamberVersion() external pure returns(uint256) { return 1; }
    function _newVault(address creator,bool paid) internal override returns(WellspringSplitVault) {
        return new ChamberVault(keeper,paid ? creator : address(0),stakingPools);
    }
    function _creatorRecipient(WellspringSplitVault instance,address) internal view override returns(address) {
        return address(ChamberVault(payable(address(instance))).creatorBudget());
    }
    function launchWithChamber(Wellspring.Request calldata r,uint8 kind,uint16 dedicationBps,bytes calldata terms)
        external payable returns(IToken token,address vault) {
        (token,vault) = _launch(r,true);
        ChamberBudget budget = ChamberBudget(payable(address(ChamberVault(payable(vault)).creatorBudget())));
        IChamber series = registry.register(address(token),msg.sender,address(budget),kind,dedicationBps,terms);
        budget.bind(series,dedicationBps);
    }
}
