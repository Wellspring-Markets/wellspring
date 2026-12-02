import { Interface } from 'ethers';

// Native HYPE is currency0, the 18-decimal Wellspring token is currency1.
export function hypePrice(sqrtPriceX96) {
  return sqrtPriceX96 ? (2**96 / Number(sqrtPriceX96))**2 : null;
}
export const hypeVolume = amount0 => amount0 < 0n ? -amount0 : amount0;
export const swaps = new Interface(['event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)']);

// Principal at the current pool price for the vault's fixed [-887200, 887200] range.
// The two bounds are ceil(1.0001^(tick/2) * 2^96). Fees owed are excluded.
export function positionBalances(liquidity, slot) {
  const lower = 4310618292n;
  const upper = 1456195216270955103182949462556801019286893565307n;
  const q96 = 1n << 96n;
  const sqrt = BigInt(slot) & ((1n << 160n) - 1n);
  if (!sqrt) throw Error('Unknown pool price');
  const price = sqrt < lower ? lower : sqrt > upper ? upper : sqrt;
  return [liquidity * (upper-price) * q96 / upper / price, liquidity * (price-lower) / q96];
}

export const modify = new Interface(['event ModifyLiquidity(bytes32 indexed id,address indexed sender,int24 tickLower,int24 tickUpper,int256 liquidityDelta,bytes32 salt)']);
