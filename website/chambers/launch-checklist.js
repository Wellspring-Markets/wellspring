import {editionSettings} from './edition-terms.js';

export const socialLabels = {website:'Website', twitter:'X / Twitter', telegram:'Telegram', discord:'Discord'};

function validLink(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !!url.hostname && !/\s/.test(value);
  } catch {
    return false;
  }
}

function firstBuyError(amount, pair) {
  if (!amount) return '';
  const decimals = ['EQTSLA', 'EQSPCX', 'EQANT'].includes(pair) ? 8 : 18;
  if (amount.length <= 100 && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(amount)) {
    const [whole, fraction = ''] = amount.split('.');
    if (fraction.length <= decimals && BigInt((whole || '0') + fraction.padEnd(decimals, '0')) < 2n ** 256n) return '';
  }
  return 'Enter a ' + pair + ' amount with up to ' + decimals + ' decimal places.';
}

function chamberReady(draft, artworkUrl) {
  if (!draft.kind) return true;
  if (draft.fee !== 3) return false;
  if (draft.kind === 2) return Boolean(draft.gift.valid);
  return (!draft.collectionInput.trim() || !!draft.collection) && !!editionSettings(draft) && !!(draft.image || artworkUrl);
}

export function launchChecklist(draft, {seen, artworkUrl, imageBusy, mediaError}) {
  const name = draft.name.trim();
  const symbol = draft.symbol.trim();
  const invalidLogo = draft.logo.trim() && !artworkUrl;
  const artworkNotice = mediaError || (invalidLogo && 'Use an HTTPS or IPFS image link.') || (imageBusy && 'Preparing artwork…');
  const links = Object.keys(socialLabels).filter(key => draft[key].trim());
  const invalidLink = links.find(key => !validLink(draft[key].trim()));
  const amount = draft.buy.trim();
  const buyError = firstBuyError(amount, draft.pair);
  const holderChoice = draft.share ? draft.holderPercent + '% of routed creator income · activate after launch' : 'Skipped by creator';

  function row(key, title, valid, value, screen, prompt) {
    const pending = Boolean(screen && !seen.has(screen));
    return {key, title, status: pending ? 'pending' : valid ? 'ready' : 'missing', value: pending && prompt ? prompt : value};
  }

  const items = [
    row('name', 'Token name', name && !artworkNotice, artworkNotice || name || 'Enter the token name.'),
    row('symbol', 'Symbol', symbol, symbol || 'Enter a ticker.'),
    row('links', 'Social links', !invalidLink,
      invalidLink ? 'Use a full https:// or http:// address.' : links.map(key => socialLabels[key]).join(', ') || 'Skipped · optional',
      'identity', 'Optional · add website or social links'),
    row('pair', 'Market & supply', true, draft.pair + ' on Elysium · 1 billion tokens', 'market'),
    row('buy', 'First buy', !buyError, buyError || (Number(amount) > 0 ? amount + ' ' + draft.pair : 'Skipped · optional'),
      'market', 'Optional · buy at launch'),
    row('vault', 'Liquidity vault', true, 'Included with every Wellspring launch', 'vault'),
    row('route', 'Trading fee', draft.fee, draft.fee ? draft.fee + '% per trade' : 'Choose a fee plan.'),
    row('holders', 'Holder payouts', draft.share !== null, draft.share === null ? 'Decide whether holders share creator income.' : holderChoice)
  ];

  const completeCount = items.filter(item => item.status === 'ready').length;
  const allReviewed = completeCount === items.length;
  const readyToReview = allReviewed && chamberReady(draft, artworkUrl);
  const progressText = allReviewed
    ? (readyToReview ? 'Ready to review' : 'Finish your Chamber settings')
    : completeCount + ' of ' + items.length + ' complete';

  return {items, completeCount, readyToReview, progressText, invalidLink, buyError};
}
