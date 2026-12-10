(function(){
  'use strict';
  function simplifyStudio(host){
    if(!host || host.dataset.beginnerReady==='true') return;
    host.dataset.beginnerReady='true';

    const heading=host.querySelector('.pro-studio-head');
    const account=host.querySelector('.studio-account-fold');
    const menu=host.querySelector('.studio-menu');
    if(heading){
      const title=heading.querySelector('h2');
      if(title) title.textContent='Make a new song';
      const intro=heading.querySelector('p');
      if(intro) intro.textContent='Start with your music. Add a voice, shape the sound and finish your song when you’re ready.';
      if(account){
        const toggle=account.querySelector('.studio-account-toggle');
        const panel=account.querySelector('.studio-account-panel');
        if(panel) panel.hidden=true;
        if(toggle){toggle.setAttribute('aria-expanded','false');toggle.textContent='Sign in or save your work';}
        if(menu && !menu.contains(account)) menu.appendChild(account);
        if(!menu){
          const fallbackMenu=document.createElement('details');
          fallbackMenu.className='studio-menu';
          const menuSummary=document.createElement('summary');
          menuSummary.textContent='Menu';
          fallbackMenu.appendChild(menuSummary);
          fallbackMenu.appendChild(account);
          host.appendChild(fallbackMenu);
        }
      }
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

    if(heading){
      const toggle=document.createElement('button');
      toggle.type='button';
      toggle.className='studio-advanced-toggle';
      toggle.setAttribute('aria-expanded','false');
      toggle.textContent='Advanced tools';
      toggle.addEventListener('click',function(){
        const enabled=host.classList.toggle('show-advanced');
        toggle.setAttribute('aria-expanded',String(enabled));
        toggle.textContent=enabled?'Hide advanced tools':'Advanced tools';
        if(enabled){
          host.querySelectorAll('details.studio-optional-settings,details.studio-timeline-fold').forEach(item=>item.open=false);
        }
      });
      heading.appendChild(toggle);
    }

    const banner=document.createElement('div');
    banner.className='studio-beginner-banner';
    banner.innerHTML='<div aria-hidden="true">♪</div><div><strong>Your music starts here.</strong><p>Add a song or recording to begin. You can save online later from Menu.</p></div>';
    const progress=host.querySelector('.studio-workflow-progress');
    if(progress) progress.insertAdjacentElement('afterend',banner);

    const importLabel=host.querySelector('label[for="studio-files"]');
    if(importLabel) importLabel.textContent='Choose music or instrument files';
    const projectName=host.querySelector('#studio-name');
    if(projectName && projectName.value==='Untitled session') projectName.value='New song';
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