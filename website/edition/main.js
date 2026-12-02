import {mountEdition} from './panel.js';
const token=new URLSearchParams(location.search).get('token');
const back=document.getElementById('back');
if(/^0x[0-9a-f]{40}$/i.test(token)){back.href='/token/?address='+token+'&view=editions';back.textContent='View token'}
mountEdition(document.getElementById('edition-panel'),token);
