globalThis.EkoolAuthPolicy = {
  account: '',
  googleClientId: '275888268740-mbfbat7r8k1dju0korhi60lsn1qh4jhc.apps.googleusercontent.com',
  isEkoolLoginPage(value){
    try{
      const u=new URL(value);
      if(u.origin!=='https://login.ekool.eu' || u.pathname!=='/')return false;
      // eKool also uses its plain login route after an explicit sign-out.
      if(!u.search)return true;
      const target=new URL(u.searchParams.get('target'));
      return u.searchParams.get('caller')==='page' && target.origin==='https://web.ekool.eu' && ['/main','/main/messaging/main/'].includes(target.pathname) && !target.search && !target.hash;
    }catch{return false;}
  },
  isEkoolGoogleFlow(value) {
    try {
      const u=new URL(value);
      return u.origin==='https://accounts.google.com' && u.pathname==='/v3/signin/accountchooser' &&
        u.searchParams.get('client_id')===this.googleClientId &&
        u.searchParams.get('redirect_uri')==='https://login.ekool.eu/oauth/google/callback' &&
        u.searchParams.get('response_type')==='code' &&
        !!u.searchParams.get('scope') && u.searchParams.get('scope').split(/\s+/).every(s=>['openid','profile','email'].includes(s));
    } catch {return false;}
  }
};
