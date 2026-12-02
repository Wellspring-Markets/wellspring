// A cached swap range can extend only the same market on the same chain branch.
export function sameMarket(left, right) {
  return left.vault === right.vault && left.manager === right.manager && left.poolId === right.poolId;
}

export async function marketHistoryAt({market, header, saved, readBlock}) {
  let parent = null;
  if (saved && sameMarket(saved, market) && saved.block <= header.number) {
    let anchor = header;
    if (saved.block < header.number) {
      try { anchor = await readBlock(saved.block); }
      catch { anchor = null; } // An unreadable parent requires a fresh range from launch.
    }
    if (anchor && anchor.number === saved.block && anchor.hash === saved.hash) parent = saved;
  }
  return {
    parent,
    atHead: parent?.block === header.number,
    async trades(launchBlock, readPoints) {
      if (parent?.block === header.number) return {added: [], points: parent.points};
      const from = parent ? parent.block + 1 : launchBlock;
      if (!Number.isSafeInteger(from) || from < 0 || from > header.number) throw Error('Missing original market launch block.');
      const added = await readPoints(market.manager, market.poolId, from, header.number);
      // Even an empty result would advance the checkpoint. Confirm the range
      // still ends on the head observed before reading its logs.
      const close = await readBlock(header.number);
      if (close?.number !== header.number || close.hash !== header.hash) throw Error('Trade history changed while reading the selected block.');
      if (!parent) return {added, points: added};
      if (!added.length) return {added, points: parent.points};
      added[0].before ??= parent.points.at(-1)?.price ?? parent.price ?? null;
      return {added, points: parent.points.concat(added)};
    }
  };
}
