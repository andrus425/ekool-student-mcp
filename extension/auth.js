// Only reacts to explicit recovery requests from this paired extension.
// No reading of passwords, cookies, tokens or localStorage.
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id)return;
  if(message.name==='ekool_submit_email_verification'){
    Promise.resolve(globalThis.EkoolEmailVerification?.submit(message)||{status:'interaction_required',reason:'email_verification_unsupported'}).then(respond,()=>respond({status:'interaction_required',reason:'email_verification_not_submitted'}));return true;
  }
  if(message.name!=='ekool_recover_auth')return;
  const challenge=globalThis.EkoolEmailVerification?.probe(message.account);
  if(challenge){respond(challenge);return;}
  const text=document.body.textContent||'';
  if(document.querySelector('input[type="password"],input[autocomplete="one-time-code"],iframe[src*="recaptcha"]') || /verification code|verify it.?s you|2-step verification|kinnituskood|autentimiskood/i.test(text)) {
    respond({status:'interaction_required',reason:'verification_required'});return;
  }
  if(location.origin==='https://login.ekool.eu'){
    if(!globalThis.EkoolAuthPolicy.isEkoolLoginPage(location.href) || !['/en','/et','/ru','/'].includes(location.hash.replace(/^#/, '').split('?')[0]||'/')) {
      respond({status:'interaction_required',reason:'login_step_requires_user'});return;
    }
    const link=document.querySelector('a[href="https://login.ekool.eu/oauth/google/redirect"]');
    if(!link){respond({status:'loading'});return;}
    respond({status:'recovering',step:'google_redirect'});link.click();return;
  }
  if(!globalThis.EkoolAuthPolicy.isEkoolGoogleFlow(location.href)) {
    respond({status:'interaction_required',reason:'unrecognized_auth_flow'});return;
  }
  const account=message.account;
  if(typeof account!=='string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account)) {respond({status:'interaction_required',reason:'account_not_configured'});return;}
  const matches=Array.from(document.querySelectorAll('[data-identifier][role="link"]')).filter(e=>e.getAttribute('data-identifier')===account && e.getClientRects().length>0);
  if(matches.length!==1){respond({status:'interaction_required',reason:'configured_account_not_available'});return;}
  respond({status:'recovering',step:'google_account_selected'});matches[0].click();
});
