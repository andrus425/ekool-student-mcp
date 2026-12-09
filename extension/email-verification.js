// Runs in the extension's isolated world. Page scripts cannot supply codes or
// trigger submission. Every submission rechecks the visible form and recipient.
globalThis.EkoolEmailVerification=(()=>{
  let pending;
  let activity=0;
  for(const name of ['pointerdown','keydown'])addEventListener(name,event=>{if(event.isTrusted){pending=undefined;activity++;}},{capture:true,passive:true});
  const visible=e=>e && e.getClientRects().length>0;
  const normalize=s=>(s||'').replace(/\s+/g,' ').trim();
  function form(account){
    if(location.origin!=='https://login.ekool.eu' || !globalThis.EkoolAuthPolicy.isEkoolLoginPage(location.href) || /register|forgot|reset|password|activate/i.test(location.hash))return null;
    const text=normalize(document.body.innerText||document.body.textContent);
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account||'') || !text.toLowerCase().includes(account.toLowerCase()) || !/e-post|e.?mail/i.test(text) || !/kinnituskood|verification code|confirmation code|код подтверждения/i.test(text))return null;
    if(Array.from(document.querySelectorAll('input[type="password"],iframe[src*="recaptcha"],iframe[src*="hcaptcha"]')).some(visible))return null;
    const inputs=Array.from(document.querySelectorAll('input')).filter(visible).filter(e=>e.autocomplete==='one-time-code' || /^(code|otp|verificationCode|verification_code|confirmationCode)$/i.test(e.name||e.id||'') || e.getAttribute('maxlength')==='6' && /numeric|decimal/.test(e.getAttribute('inputmode')||''));
    const digits=Array.from(document.querySelectorAll('input[maxlength="1"]')).filter(visible);
    const fields=inputs.length===1 && digits.length!==6?inputs:digits.length===6 && inputs.every(e=>digits.includes(e))?digits:null;
    if(!fields || fields.some(e=>e.value || e.disabled || e.readOnly) || fields.some(e=>!['text','tel','number',''].includes(e.getAttribute('type')||'')))return null;
    const root=fields[0].closest('form')||document.body;
    if(fields.some(e=>!root.contains(e)))return null;
    const action=root.getAttribute('action');
    if(action && new URL(action,location.href).origin!=='https://login.ekool.eu')return null;
    const buttons=Array.from(root.querySelectorAll('button,input[type="submit"]')).filter(visible).filter(e=>/^(Kinnita|Kinnita kood|Jätka|Verify|Confirm|Continue|Подтвердить)$/i.test(normalize(e.innerText||e.textContent||e.value)));
    if(buttons.length!==1)return null;
    return {fields,button:buttons[0]};
  }
  return {
    probe(account){
      const found=form(account);if(!found){pending=undefined;return null;}
      // Repeated probes must not create parallel or reusable submissions.
      pending={id:crypto.randomUUID(),account,url:location.href,activity,expires:Date.now()+60000,fields:found.fields,button:found.button};
      return {status:'email_verification_required',challenge_id:pending.id};
    },
    async submit({account,challenge_id,code}){
      const p=pending;pending=undefined;
      if(!p || p.id!==challenge_id || p.account!==account || p.url!==location.href || Date.now()>p.expires || !/^\d{6}$/.test(code||''))return {status:'interaction_required',reason:'email_verification_challenge_changed'};
      const found=form(account);
      if(!found || found.button!==p.button || found.fields.length!==p.fields.length || found.fields.some((f,i)=>f!==p.fields[i]))return {status:'interaction_required',reason:'email_verification_form_changed'};
      for(let i=0;i<found.fields.length;i++){
        const field=found.fields[i],value=found.fields.length===1?code:code[i];
        const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
        if(!setter)return {status:'interaction_required',reason:'email_verification_form_unsupported'};
        setter.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));
      }
      // Vue/React may enable the button on the next microtask after input.
      await Promise.resolve();
      // Recheck the destination and button, but do not reset or trust the device.
      if(location.href!==p.url || activity!==p.activity || !found.button.isConnected || found.button.disabled || !visible(found.button))return {status:'interaction_required',reason:'email_verification_form_changed'};
      found.button.click();return {status:'recovering',step:'email_code_submitted'};
    }
  };
})();
