// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IToken {
    function balanceOf(address owner) external view returns (uint256);
    function transfer(address recipient, uint256 amount) external returns (bool);
}

interface WellspringVault {
    function token() external view returns (IToken);
}

interface IRewardSource { function checkpoint() external; function rewardBps() external view returns (uint16); }

interface IStakingToken is IToken {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

// Each balance change stores the integral up to that timestamp. Week boundaries
// can be evaluated lazily, even after years of inactivity or a full withdrawal.
contract WeeklyStaking {
    uint256 public constant WEEK = 7 days;
    uint256 public constant CLAIM_BATCH = 32;
    WellspringVault public immutable vault;
    address public immutable feeSource;
    struct Point { uint64 time; uint192 balance; uint256 integral; }
    Point[] private totals;
    mapping(address => Point[]) private accounts;
    mapping(uint256 => uint256) public allocated;
    mapping(uint256 => uint256) public paidInWeek;
    uint256[] private fundedWeeks;
    mapping(address => uint256) public cursor;
    event Staked(address indexed holder, uint256 amount);
    event Unstaked(address indexed holder, uint256 amount);
    event WeekFunded(uint256 indexed week, uint256 amount);
    event Claimed(address indexed holder, address indexed to, uint256 amount);

    constructor(WellspringVault strategy, address source) { feeSource = source; vault = strategy; }

    function weekStart() public view returns (uint256) {
        return block.timestamp - (block.timestamp - 4 days) % WEEK; // Unix epoch was a Thursday.
    }
    function _balance(Point[] storage points) private view returns (uint256) {
        return points.length == 0 ? 0 : points[points.length-1].balance;
    }
    function balanceOf(address holder) public view returns (uint256) { return _balance(accounts[holder]); }
    function totalStaked() public view returns (uint256) { return _balance(totals); }

    function _integral(Point[] storage points, uint256 time) private view returns (uint256) {
        uint256 lo;
        uint256 hi = points.length;
        while (lo < hi) {
            uint256 mid = (lo + hi) / 2;
            if (points[mid].time <= time) lo = mid + 1;
            else hi = mid;
        }
        if (lo == 0) return 0;
        Point storage p = points[lo-1];
        return p.integral + uint256(p.balance) * (time-p.time);
    }
    function _write(Point[] storage points, uint256 balance) private {
        require(balance <= type(uint192).max);
        uint256 length = points.length;
        uint256 integral;
        if (length != 0) {
            Point storage prev = points[length-1];
            if (prev.time == block.timestamp) { prev.balance = uint192(balance); return; }
            integral = prev.integral + uint256(prev.balance) * (block.timestamp-prev.time);
        }
        points.push(Point(uint64(block.timestamp), uint192(balance), integral));
    }

    function stake(uint256 amount) external {
        require(amount != 0 && IRewardSource(feeSource).rewardBps() != 0, "staking disabled or zero");
        if (totalStaked() == 0) IRewardSource(feeSource).checkpoint();
        IStakingToken token = IStakingToken(address(vault.token()));
        uint256 beforeBalance = token.balanceOf(address(this));
        require(token.transferFrom(msg.sender,address(this),amount) && token.balanceOf(address(this)) == beforeBalance + amount, "stake transfer");
        if (accounts[msg.sender].length == 0) {
            uint256 n = fundedWeeks.length;
            cursor[msg.sender] = n > 0 && fundedWeeks[n-1] == weekStart() ? n-1 : n;
        }
        _write(accounts[msg.sender], balanceOf(msg.sender) + amount);
        _write(totals, totalStaked() + amount);
        emit Staked(msg.sender,amount);
    }
    function unstake(uint256 amount) external {
        uint256 balance = balanceOf(msg.sender);
        require(amount != 0 && amount <= balance, "stake balance");
        _write(accounts[msg.sender], balance - amount);
        _write(totals, totalStaked() - amount);
        require(vault.token().transfer(msg.sender,amount), "unstake transfer");
        emit Unstaked(msg.sender,amount);
    }
    function hasWeightThisWeek() public view returns (bool) {
        return _integral(totals,block.timestamp) > _integral(totals,weekStart());
    }
    function fund() external payable {
        require(msg.sender == feeSource && msg.value != 0 && hasWeightThisWeek());
        uint256 week = weekStart();
        if (allocated[week] == 0) fundedWeeks.push(week);
        allocated[week] += msg.value;
        emit WeekFunded(week,msg.value);
    }

    // Last claimant with positive weight receives integer rounding dust.
    mapping(uint256 => uint256) private claimedWeight;
    mapping(uint256 => uint256) private claimedAmount;
    function _share(address holder, uint256 week) private view returns(uint256 weight, uint256 amount) {
        weight = _integral(accounts[holder],week+WEEK) - _integral(accounts[holder],week);
        if (weight == 0) return (0,0);
        uint256 total = _integral(totals,week+WEEK) - _integral(totals,week);
        amount = claimedWeight[week]+weight == total ? allocated[week]-claimedAmount[week] :
            allocated[week]*weight/total;
    }
    // limit work to funded weeks; repeat to claim a long backlog.
    function previewClaim(address holder) public view returns (uint256 amount, uint256 next) {
        next = cursor[holder];
        uint256 end = next + CLAIM_BATCH;
        uint256 current = weekStart();
        while(next < fundedWeeks.length && next < end && fundedWeeks[next] < current) {
            (,uint256 share) = _share(holder,fundedWeeks[next++]);
            amount += share;
        }
    }
    function claim(address payable to) external returns (uint256 amount) {
        require(to != address(0));
        uint256 i = cursor[msg.sender];
        uint256 end = i + CLAIM_BATCH;
        uint256 current = weekStart();
        while(i < fundedWeeks.length && i < end && fundedWeeks[i] < current) {
            uint256 week = fundedWeeks[i++];
            (uint256 weight,uint256 share) = _share(msg.sender,week);
            claimedWeight[week] += weight;
            claimedAmount[week] += share;
            amount += share;
        }
        require(i > cursor[msg.sender], "no closed reward weeks");
        cursor[msg.sender] = i;
        if(amount != 0) {
            paidInWeek[current] += amount;
            (bool ok,) = to.call{value:amount}("");
            require(ok,"reward transfer");
            emit Claimed(msg.sender,to,amount);
        }
    }
}
