import assert from 'node:assert/strict';

export async function checkRecovery(page, {url,actionName,receiptSelector,confirmation,panelSelector='body'}) {
  const panel = page.locator(panelSelector);
  const button = name=>panel.getByRole('button',{name,exact:true});
  const link = page.locator(receiptSelector+' a');
  const wallet = n=>page.evaluate(n=>switchTo(n),n);
  const outcome = state=>page.evaluate(state=>window.outcome=state,state);
  const count = ()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('sent')||'[]').length);
  const recheck = async(state, message)=>{
    await outcome(state);
    await button('Check confirmation').click();
    await panel.getByRole('status').filter({hasText:message}).waitFor();
  };
  await page.clock.install({time:new Date('2026-12-01T12:00:00Z')});
  await page.goto(url);
  await page.evaluate(()=>window.decline=true);
  await button(actionName).click();
  await page.getByText('Wallet declined',{exact:true}).waitFor();
  assert.equal(await count(),0);

  await page.clock.pauseAt(new Date('2026-12-01T12:01:00Z'));
  const submittedAt = await page.evaluate(()=>Date.now());
  await page.evaluate(()=>window.decline=false);
  await button(actionName).click();
  const first = await link.innerText();
  await page.reload();
  await button('Check confirmation').waitFor();
  assert.equal(await link.innerText(),first);
  await page.evaluate(()=>setTestChain(1));
  assert.equal(await link.count(),0);
  await page.evaluate(()=>setTestChain(99901));
  await button('Check confirmation').waitFor();assert.equal(await link.innerText(),first);
  for(const invalid of ['error','wrong-sender','wrong-destination','wrong-hash'])await recheck(invalid,'Could not verify');
  await recheck('pending','waiting for confirmation');
  assert.equal(await count(),1);

  // Deliver A's old receipt response after B has already submitted.
  await outcome('delay');
  await button('Check confirmation').click();
  await page.waitForFunction(()=>typeof window.releaseCheck==='function');
  await wallet(2);
  await outcome('pending');
  await button(actionName).click();
  const second=await link.innerText();
  assert.notEqual(first,second);
  await page.evaluate(()=>releaseCheck());
  await recheck('pending','waiting for confirmation');
  assert.equal(await link.innerText(),second);
  await wallet(1);
  await button('Check confirmation').waitFor();
  assert.equal(await link.innerText(),first);
  await page.clock.runFor(submittedAt + 179999 - await page.evaluate(()=>Date.now()));
  assert.equal(await button('Stop tracking').isVisible(),false);
  await page.clock.runFor(1);
  await button('Stop tracking').click();
  await panel.getByRole('status').filter({hasText:'Tracking stopped'}).waitFor();
  assert.equal(await link.innerText(),first);
  assert.equal(await count(),2);
  await wallet(2);
  await recheck('reverted','Transaction reverted');
  assert.equal(await link.innerText(),second);

  await wallet(1);
  await outcome('pending');
  await button(actionName).click();
  await recheck('replaced','may have been replaced');
  await outcome('pending');
  await button(actionName).click();
  await recheck('confirmed',confirmation);

  assert.equal(await count(),4);

  await page.evaluate(()=>{
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value) {
      if (key.startsWith('wellspring.chamber.pending.')) throw new DOMException('Storage full','QuotaExceededError');
      return original.call(this,key,value);
    };
  });
  await outcome('pending');
  await button(actionName).click();
  await panel.getByRole('status').filter({hasText:'Save the hash before reloading'}).waitFor();
  await recheck('confirmed',confirmation);
  assert.equal(await count(),5);
}
