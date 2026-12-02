// Prefix IDs in the token dashboard; keep the standalone route's existing controls.
export function editionLayout(prefix) {
  const control=name=>'id="'+prefix+name+'"';
  return `<p ${control('notice')} class="edition-notice" role="status" aria-live="polite">Reading the Chamber…</p>
    <p ${control('receipt')} class="edition-receipt"></p><div ${control('recovery')} hidden></div>
    <button ${control('retry-position')} hidden>Refresh position</button>
    <div ${control('series')} class="edition-series" hidden>
      <figure><img ${control('art')} alt="Edition artwork" referrerpolicy="no-referrer"><figcaption ${control('caption')}></figcaption></figure>
      <section aria-label="Series terms"><h2 ${control('title')}></h2><dl ${control('terms')}></dl>
      <p ${control('project')} hidden>Collection linked by the launch creator · <a></a> <small ${control('project-address')}></small>. Only Wellspring editions carry this Chamber’s HYPE rights.</p><p ${control('routing')}></p><a ${control('contract')}>View Chamber contract</a></section>
    </div>
    <section ${control('actions')} class="edition-actions" hidden><h2>Your editions</h2>
      <p ${control('wallet')}></p><button ${control('connect')}>Connect wallet</button>
      <div ${control('position')} hidden>
        <p ${control('wallet-support')} hidden>This contract wallet must accept native HYPE to collect rewards and redeem here. Rewards already earned stay with this wallet when it transfers an edition.</p>
        <label ${control('payout-field')} hidden>HYPE payout wallet <input ${control('payout-recipient')} autocomplete="off" placeholder="Leave empty to use your connected wallet">Claims and redemptions pay this wallet.</label>
        <div class="edition-pair"><div><h3>Mint an edition</h3><p ${control('mint-quote')}></p><button ${control('mint')}></button></div>
        <div><h3>Claim rewards</h3><p ${control('claim-quote')}></p><button ${control('claim')}>Claim HYPE</button></div></div>
        <div ${control('ownership')} class="edition-ownership" hidden>
          <div class="edition-picker"><h3>Edition #<output ${control('edition')}></output></h3>
            <div ${control('paging')} hidden><button ${control('previous')} aria-label="Previous owned edition">Previous</button>
              <button ${control('next')} aria-label="Next owned edition">Next</button></div></div>
          <div class="edition-pair"><div><h3>Redeem artwork</h3><p ${control('redeem-quote')}></p><button ${control('redeem')}>Redeem edition</button></div>
          <div><h3>Transfer artwork</h3><label>Recipient wallet <input ${control('recipient')} autocomplete="off" placeholder="0x…"></label>
          <p>Your earned rewards stay yours. The recipient gets future rewards and the redemption right. A receiving contract wallet must support ERC-721 transfers.</p><button ${control('transfer')}>Transfer edition</button></div></div>
        </div>
        <div ${control('voluntary')} hidden><h3>Voluntary creator funding</h3><p ${control('funding-quote')}></p>
          <button ${control('fund')}>Route available fees</button> <button ${control('withdraw')}>Withdraw creator credit</button></div>
      </div>
    </section>`;
}
