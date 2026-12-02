// Labels passed to the template are fixed editor copy. Recipient handles are set with textContent.
export function hypeSplit({id,title,description,left,right,sliderLabel,min=0,step=0.01}){
  return `<fieldset class="hype-split"><legend>${title}</legend>
    <p id="${id}-description">${description}</p>
    <div class="hype-amounts">
      <div><span data-left-label>${left}</span><strong data-left-amount></strong></div>
      <div><span>${right}</span><strong data-right-amount></strong></div>
    </div>
    <input id="${id}" class="share-slider" type="range" min="${min}" max="100" step="${step}" aria-label="${sliderLabel}" aria-describedby="${id}-description">
  </fieldset>`;
}

export function updateHypeSplit(slider,leftPurpose,rightPurpose){
  const split=slider.closest('fieldset'),bps=Math.round(slider.valueAsNumber*100);
  const left=bps/100+'%',right=(10000-bps)/100+'%';
  split.querySelector('[data-left-amount]').textContent=left;
  split.querySelector('[data-right-amount]').textContent=right;
  slider.style.setProperty('--fill',(slider.valueAsNumber-Number(slider.min))/(100-Number(slider.min))*100+'%');
  slider.setAttribute('aria-valuetext',left+' for '+leftPurpose+', '+right+' for '+rightPurpose);
  return bps;
}
