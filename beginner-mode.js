(function(){
  'use strict';
  function simplifyStudio(host){
    if(!host || host.dataset.beginnerReady==='true') return;
    host.dataset.beginnerReady='true';
    const account=host.querySelector('.studio-account-fold');
    if(account){
      account.removeAttribute('open');
      const summary=account.querySelector('summary');
      if(summary) summary.textContent='Save and reopen my work · Sign in';
    }
    const gate=host.querySelector('.studio-separation-card');
    if(gate){
      const title=gate.querySelector('h3');
      const copy=gate.querySelector('p');
      const yes=gate.querySelector('#studio-start-separation');
      const no=gate.querySelector('#studio-skip-separation');
      if(title) title.textContent='Would you like STEM to split your song into parts first?';
      if(copy) copy.textContent='STEM can prepare separate voice, drum, bass and instrument tracks for you. If you already have separate audio files, you can continue without this step.';
      if(yes) yes.textContent='Yes, split my song';
      if(no) no.textContent='No, I already have tracks';
    }
    const heading=host.querySelector('.pro-studio-head');
    if(heading){
      const toggle=document.createElement('button');
      toggle.type='button';
      toggle.className='studio-advanced-toggle';
      toggle.setAttribute('aria-expanded','false');
      toggle.textContent='Show advanced tools';
      toggle.addEventListener('click',function(){
        const enabled=host.classList.toggle('show-advanced');
        toggle.setAttribute('aria-expanded',String(enabled));
        toggle.textContent=enabled?'Hide advanced tools':'Show advanced tools';
        if(enabled){
          host.querySelectorAll('details.studio-optional-settings,details.studio-timeline-fold').forEach(item=>item.open=false);
        }
      });
      heading.appendChild(toggle);
    }
    const banner=document.createElement('div');
    banner.className='studio-beginner-banner';
    banner.innerHTML='<div aria-hidden="true">🎵</div><div><strong>Let’s make your song, one step at a time.</strong><p>Start with your music, add your voice, balance the sound and save your song. You can ignore the advanced tools.</p></div>';
    const progress=host.querySelector('.studio-workflow-progress');
    if(progress) progress.insertAdjacentElement('afterend',banner);
    const importLabel=host.querySelector('label[for="studio-files"]');
    if(importLabel) importLabel.textContent='Choose music or instrument files';
    const status=host.querySelector('#studio-status');
    if(status && !status.textContent.trim()) status.textContent='Your next step will appear here.';
  }
  const find=()=>{const host=document.querySelector('#pro-studio');if(host)simplifyStudio(host);return !!host;};
  if(!find()){
    const observer=new MutationObserver(()=>{if(find())observer.disconnect();});
    observer.observe(document.documentElement,{childList:true,subtree:true});
    setTimeout(()=>observer.disconnect(),15000);
  }
})();