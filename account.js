const el = id => document.getElementById(id);
const form = el('account-form');
const feedback = el('feedback');
const fields = {
  login: ['Accedi al tuo account', 'Accedi'],
  register: ['Crea il tuo account', 'Registrati'],
  recover: ['Recupera la password', 'Richiedi il link'],
  reset: ['Scegli una nuova password', 'Salva password'],
  dashboard: ['Il tuo profilo', '']
};
const sessionKey = 'roadvan.web.session';
const flowKey = 'roadvan.web.email-flow';
const callback = location.origin + location.pathname;
let mode;
let resetSession;

function show(next, message = '') {
  mode = next;
  form.reset();
  el('account-title').textContent = fields[next][0];
  el('submit').textContent = fields[next][1];
  feedback.textContent = message;
  form.hidden = next === 'dashboard';
  el('dashboard').hidden = next !== 'dashboard';
  el('account-options').hidden = next === 'dashboard';
  for (const [name, visible] of Object.entries({
    email: ['login', 'register', 'recover'].includes(next),
    password: ['login', 'register', 'reset'].includes(next),
    username: next === 'register',
    confirm: next === 'reset'
  })) {
    el(name + '-field').hidden = !visible;
    el(name).disabled = !visible;
    el(name).required = visible;
  }
  el('password').autocomplete = next === 'login' ? 'current-password' : 'new-password';
  el('password').minLength = ['reset', 'register'].includes(next) ? 8 : 0;
  el('password-hint').hidden = !el('password').minLength;
  document.querySelectorAll('[data-mode]').forEach(button => {
    button.hidden = button.dataset.mode === next;
  });
}

async function request(path, {data, method = data === undefined ? 'GET' : 'POST', token} = {}) {
  const headers = {apikey: ROADVAN_AUTH.key};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(ROADVAN_AUTH.url + path, {
      method, headers, cache: 'no-store',
      body: data === undefined ? undefined : JSON.stringify(data)
    });
  } catch {
    throw new Error('Connessione a RoadVan non riuscita. Riprova tra poco.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const messages = {
      invalid_credentials: 'Email o password non corrette.',
      email_not_confirmed: 'Conferma l’indirizzo email prima di accedere.',
      weak_password: 'Scegli una password più sicura.',
      same_password: 'Scegli una password diversa da quella precedente.'
    };
    const error = new Error(messages[result?.error_code] ||
      (response.status === 429 ? 'Troppe richieste. Riprova tra poco.' : 'Operazione non riuscita. Riprova tra poco.'));
    error.status = response.status;
    throw error;
  }
  return result;
}

function readSession() {
  try { return JSON.parse(sessionStorage.getItem(sessionKey)); }
  catch { return null; }
}

function saveSession(session) {
  if (!session?.access_token || !session?.refresh_token) throw new Error('Sessione non disponibile.');
  const stored = {
    access_token: session.access_token, refresh_token: session.refresh_token,
    expires_at: session.expires_at || Date.now() / 1000 + session.expires_in
  };
  sessionStorage.setItem(sessionKey, JSON.stringify(stored));
  return stored;
}

async function currentSession() {
  const saved = readSession();
  if (!saved) return null;
  if (saved.expires_at > Date.now() / 1000 + 60) return saved;
  try {
    return saveSession(await request('/auth/v1/token?grant_type=refresh_token', {
      data: {refresh_token: saved.refresh_token}
    }));
  } catch (error) {
    if (![400, 401, 403].includes(error.status)) throw error;
    sessionStorage.removeItem(sessionKey);
    return null;
  }
}

async function loadAccount() {
  const session = await currentSession();
  if (!session) return show('login');
  let user;
  try { user = await request('/auth/v1/user', {token: session.access_token}); }
  catch (error) {
    if (![401, 403].includes(error.status)) throw error;
    sessionStorage.removeItem(sessionKey);
    return show('login', 'La sessione è scaduta. Accedi di nuovo.');
  }
  el('profile-email').textContent = user.email;
  el('plan').textContent = 'Verifica in corso…';
  el('plan-badge').hidden = true;
  show('dashboard');
  try {
    const result = await request('/functions/v1/roadvan-api', {
      data: {action: 'account-plan'}, token: session.access_token
    });
    if (mode !== 'dashboard' || !readSession()) return;
    if (!['base', 'pro'].includes(result?.plan)) throw new Error();
    el('plan').textContent = result.plan === 'pro' ? 'Pro' : 'Base';
    el('plan-badge').hidden = false;
  } catch {
    if (mode === 'dashboard') el('plan').textContent = 'Non disponibile al momento';
  }
}

async function emailFlow(kind, data) {
  const verifier = Array.from(crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  localStorage.setItem(flowKey, JSON.stringify({kind, verifier, started: Date.now()}));
  try {
    return await request('/auth/v1/' + kind + '?redirect_to=' + encodeURIComponent(callback), {
      data: {...data, code_challenge: challenge, code_challenge_method: 's256'}
    });
  } catch (error) {
    const active = JSON.parse(localStorage.getItem(flowKey) || 'null');
    if (active?.verifier === verifier) localStorage.removeItem(flowKey);
    throw error;
  }
}

async function initialize() {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (url.search || url.hash) history.replaceState(null, '', url.pathname);
  if (url.searchParams.has('error') || fragment.has('error') || fragment.has('access_token')) {
    return show('login', 'Link non valido o scaduto. Richiedine uno nuovo.');
  }
  if (!code) return loadAccount();
  const flow = JSON.parse(localStorage.getItem(flowKey) || 'null');
  if (!flow || Date.now() - flow.started > 86400000) {
    return show('login', 'Apri il link nello stesso browser in cui l’hai richiesto, oppure richiedine uno nuovo.');
  }
  localStorage.removeItem(flowKey);
  try {
    const session = await request('/auth/v1/token?grant_type=pkce', {
      data: {auth_code: code, code_verifier: flow.verifier}
    });
    if (flow.kind === 'recover') {
      resetSession = session.access_token;
      return show('reset');
    }
    saveSession(session);
    await loadAccount();
  } catch {
    show('login', 'Link non valido o scaduto. Richiedine uno nuovo.');
  }
}

el('account-options').addEventListener('click', event => {
  if (!event.target.dataset.mode) return;
  resetSession = null;
  show(event.target.dataset.mode);
  form.querySelector('input:not([disabled])')?.focus();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const action = mode;
  const email = el('email').value.trim();
  const password = el('password').value;
  const submit = el('submit');
  submit.disabled = true;
  el('account-options').hidden = true;
  feedback.textContent = '';
  try {
    if (action === 'recover') {
      await emailFlow('recover', {email});
      show('recover', 'Se l’account esiste, riceverai un link via email. Aprilo in questo stesso browser.');
    } else if (action === 'reset') {
      if (!resetSession) throw new Error('Richiedi un nuovo link di recupero.');
      if (password !== el('confirm').value) throw new Error('Le due password non coincidono.');
      await request('/auth/v1/user', {data: {password}, method: 'PUT', token: resetSession});
      try { await request('/auth/v1/logout?scope=local', {method: 'POST', token: resetSession}); }
      catch { /* The recovery token is discarded regardless. */ }
      resetSession = null;
      sessionStorage.removeItem(sessionKey);
      show('login', 'Password aggiornata. Ora puoi accedere.');
    } else if (action === 'register') {
      const username = el('username').value.trim();
      if (username.length < 3) throw new Error('Il nome utente deve avere almeno 3 caratteri.');
      const available = await request('/rest/v1/rpc/is_username_available', {data: {candidate: username}});
      if (available !== true) throw new Error('Nome utente già utilizzato. Scegline un altro.');
      const session = await emailFlow('signup', {email, password, data: {username}});
      if (session?.access_token) {
        localStorage.removeItem(flowKey);
        saveSession(session);
        await loadAccount();
      } else if (Array.isArray(session?.identities) && !session.identities.length) {
        localStorage.removeItem(flowKey);
        show('login', 'Esiste già un account con questa email. Prova ad accedere.');
      } else {
        show('login', 'Controlla la posta. Se ricevi il link di conferma, aprilo in questo browser.');
      }
    } else {
      saveSession(await request('/auth/v1/token?grant_type=password', {data: {email, password}}));
      await loadAccount();
    }
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    submit.disabled = false;
    el('account-options').hidden = mode === 'dashboard';
  }
});

el('logout').addEventListener('click', async () => {
  const session = readSession();
  sessionStorage.removeItem(sessionKey);
  show('login', 'Hai effettuato la disconnessione dal sito.');
  try {
    if (session) await request('/auth/v1/logout?scope=local', {method: 'POST', token: session.access_token});
  } catch { /* Browser credentials are already cleared. */ }
});

initialize().catch(error => show('login', error.message));
