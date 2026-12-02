const TERMS_VERSION = '2026-11-30';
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
const sessionKey = 'girovan.web.session';
const flowKey = 'girovan.web.email-flow';
const callback = location.origin + location.pathname;
let mode;
let resetSession;

function show(next, message = '') {
  mode = next;
  form.reset();
  el('account-title').textContent = fields[next][0];
  el('submit').textContent = fields[next][1];
  feedback.textContent = message;
  el('welcome').hidden = true;
  form.hidden = next === 'dashboard';
  el('dashboard').hidden = next !== 'dashboard';
  el('auth-card').hidden = next === 'dashboard';
  document.body.classList.toggle('signed-in', next === 'dashboard');
  if (next !== 'dashboard' && sections.includes(location.hash.slice(1))) {
    history.replaceState(null, '', location.pathname);
  }
  el('account-options').hidden = next === 'dashboard';
  for (const [name, visible] of Object.entries({
    email: ['login', 'register', 'recover'].includes(next),
    password: ['login', 'register', 'reset'].includes(next),
    username: next === 'register',
    confirm: next === 'reset',
    terms: next === 'register'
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
  const headers = {apikey: GIROVAN_AUTH.key};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(GIROVAN_AUTH.url + path, {
      method, headers, cache: 'no-store',
      body: data === undefined ? undefined : JSON.stringify(data)
    });
  } catch {
    throw new Error('Connessione a GiroVan non riuscita. Riprova tra poco.');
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

// Community: same tables and filters the app uses for "Le mie recensioni"
// and "Le mie proposte". Read-only; changes stay in the app.
const placeTypes = {
  parcheggio: 'Parcheggio', parcheggioCamper: 'Parcheggio camper',
  areaSosta: 'Area sosta', areaServizi: 'Area servizi', campeggio: 'Campeggio'
};
const placeStates = {
  pending: 'In attesa', approved: 'Confermato', rejected: 'Rifiutato', withdrawn: 'Ritirato'
};
const dateFormat = new Intl.DateTimeFormat('it-IT', {day: 'numeric', month: 'long', year: 'numeric'});
let places = [];
let placeFilter = 'all';

function listItem(title, details, badge) {
  const item = document.createElement('li');
  const head = document.createElement('div');
  head.className = 'contrib-head';
  const strong = document.createElement('strong');
  strong.textContent = title;
  head.append(strong);
  if (badge) {
    const span = document.createElement('span');
    span.className = 'state state-' + badge[0];
    span.textContent = badge[1];
    head.append(span);
  }
  item.append(head);
  for (const text of details.filter(Boolean)) {
    const p = document.createElement('p');
    p.textContent = text;
    item.append(p);
  }
  return item;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date);
}

function renderPlaces() {
  const shown = places.filter(place => placeFilter === 'all' || place.state === placeFilter);
  el('places').replaceChildren(...shown.map(place => listItem(place.name,
    [[placeTypes[place.type] || 'Luogo', formatDate(place.created)].filter(Boolean).join(' · '),
     place.note && 'Nota della verifica: ' + place.note],
    [place.state, placeStates[place.state] || 'In attesa'])));
  el('places-status').textContent = shown.length ? '' : places.length
    ? 'Nessun luogo con questo stato.' : 'Non hai ancora proposto luoghi.';
}

async function loadCommunity(token, userId) {
  const stale = () => mode !== 'dashboard' || readSession()?.access_token !== token;
  const id = encodeURIComponent(userId);
  el('reviews').replaceChildren();
  el('places').replaceChildren();
  el('reviews-status').textContent = 'Caricamento…';
  el('places-status').textContent = 'Caricamento…';
  places = [];

  request('/rest/v1/poi_submissions?select=*&submitted_by=eq.' + id +
    '&owner_hidden_at=is.null&order=created_at.desc', {token}).then(rows => {
    if (stale()) return;
    places = (Array.isArray(rows) ? rows : []).map(row => ({
      name: row.name || 'Luogo senza nome', type: row.poi_type, created: row.created_at,
      note: row.reviewer_note,
      state: row.withdrawn_at && row.status !== 'approved' ? 'withdrawn' : row.status || 'pending'
    }));
    renderPlaces();
  }).catch(() => {
    if (!stale()) el('places-status').textContent = 'Non riesco a caricare i luoghi. Riprova più tardi.';
  });

  try {
    const reviews = await request('/rest/v1/poi_reviews?select=place_id,cleanliness,services_rating,' +
      'safety_rating,value_rating,comment,created_at,updated_at&author_id=eq.' + id +
      '&order=updated_at.desc', {token});
    if (stale()) return;
    if (!Array.isArray(reviews) || !reviews.length) {
      el('reviews-status').textContent = 'Non hai ancora scritto recensioni.';
      return;
    }
    const names = new Map();
    try {
      const ids = [...new Set(reviews.map(r => r.place_id))]
        .map(value => '"' + String(value).replace(/["\\]/g, '\\$&') + '"').join(',');
      const profiles = await request('/rest/v1/poi_profiles?select=place_id,name&place_id=in.' +
        encodeURIComponent('(' + ids + ')'), {token});
      for (const profile of profiles || []) names.set(profile.place_id, profile.name);
    } catch { /* Names are optional: reviews are still shown. */ }
    if (stale()) return;
    el('reviews').replaceChildren(...reviews.map(review => {
      const average = (review.cleanliness + review.services_rating + review.safety_rating + review.value_rating) / 4;
      return listItem(names.get(review.place_id) || 'Luogo recensito',
        ['★ ' + average.toLocaleString('it-IT', {minimumFractionDigits: 1, maximumFractionDigits: 1}) + ' / 5 · ' +
          formatDate(review.updated_at || review.created_at),
         review.comment?.trim() || 'Nessun commento']);
    }));
    el('reviews-status').textContent = '';
  } catch {
    if (!stale()) el('reviews-status').textContent = 'Non riesco a caricare le recensioni. Riprova più tardi.';
  }
}

document.querySelector('.filters').addEventListener('click', event => {
  const filter = event.target.dataset.filter;
  if (!filter) return;
  placeFilter = filter;
  document.querySelectorAll('[data-filter]').forEach(button => {
    button.setAttribute('aria-pressed', String(button === event.target));
  });
  renderPlaces();
});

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
  setProfileName('');
  setPlan('Verifica in corso…', false);
  show('dashboard');
  openSection(section);
  loadCommunity(session.access_token, user.id);
  loadProfile(session.access_token, user.id);
  try {
    const result = await request('/functions/v1/girovan-api', {
      data: {action: 'account-plan'}, token: session.access_token
    });
    if (mode !== 'dashboard' || !readSession()) return;
    if (!['base', 'pro'].includes(result?.plan)) throw new Error();
    setPlan(result.plan === 'pro' ? 'Pro' : 'Base', true);
  } catch {
    if (mode === 'dashboard') setPlan('Non disponibile al momento', false);
  }
}

function setPlan(text, active) {
  el('plan').textContent = text;
  el('profile-plan').textContent = text;
  el('plan-badge').hidden = !active;
}

function setProfileName(username) {
  el('profile-username').textContent = username || '—';
  el('profile-name').textContent = username || el('profile-email').textContent;
  el('avatar').textContent = (username || el('profile-email').textContent || '?').trim().charAt(0).toUpperCase();
}

async function loadProfile(token, userId) {
  try {
    const rows = await request('/rest/v1/user_profiles?select=username&user_id=eq.' +
      encodeURIComponent(userId), {token});
    if (mode !== 'dashboard' || readSession()?.access_token !== token) return;
    if (rows?.[0]?.username) setProfileName(rows[0].username);
  } catch { /* The email remains visible. */ }
}

// Sub-menu of the personal area: one panel at a time, remembered in the URL hash.
const sections = ['profilo', 'abbonamento', 'community'];
let section = 'profilo';

function openSection(name, focus = false) {
  section = sections.includes(name) ? name : 'profilo';
  for (const id of sections) el(id).hidden = id !== section;
  document.querySelectorAll('[data-section]').forEach(button => {
    if (button.dataset.section === section) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (location.hash.slice(1) !== section) history.replaceState(null, '', '#' + section);
  if (focus) el(section).focus({preventScroll: true});
}

document.querySelector('.account-nav').addEventListener('click', event => {
  const name = event.target.closest('[data-section]')?.dataset.section;
  if (name) openSection(name, true);
});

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
  const wanted = url.hash.slice(1);
  if (sections.includes(wanted)) section = wanted;
  if (url.search || (url.hash && !sections.includes(wanted))) history.replaceState(null, '', url.pathname);
  if (fragment.has('access_token') && fragment.get('type') === 'invite') {
    // Invito dalla dashboard di Supabase: il nuovo utente sceglie qui la password.
    resetSession = fragment.get('access_token');
    return show('reset', 'Benvenuto in GiroVan! Scegli la password del tuo account.');
  }
  if (fragment.has('access_token') && fragment.get('type') === 'signup') return emailConfirmed();
  if (url.searchParams.has('error') || fragment.has('error') || fragment.has('access_token')) {
    return show('login', 'Link non valido o scaduto. Richiedine uno nuovo.');
  }
  if (!code) return loadAccount();
  const flow = JSON.parse(localStorage.getItem(flowKey) || 'null');
  // Registrazioni fatte nell'app: Supabase ha già confermato l'email prima di
  // rimandare qui, ma il codice PKCE appartiene all'app e non a questo browser.
  if (!flow) return emailConfirmed();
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

function emailConfirmed() {
  show('login', 'Email confermata! Ora puoi accedere nell’app GiroVan con la tua email e la tua password.');
  el('welcome').hidden = false;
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
      if (!el('terms').checked) throw new Error('Per creare l’account accetta i Termini d’uso e l’Informativa sulla privacy.');
      if (username.length < 3) throw new Error('Il nome utente deve avere almeno 3 caratteri.');
      const available = await request('/rest/v1/rpc/is_username_available', {data: {candidate: username}});
      if (available !== true) throw new Error('Nome utente già utilizzato. Scegline un altro.');
      const session = await emailFlow('signup', {email, password, data: {username, terms_version: TERMS_VERSION, terms_accepted_at: new Date().toISOString()}});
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

el('delete-account').addEventListener('click', async () => {
  const conferma = confirm('Eliminare per sempre il tuo account GiroVan? Profilo, recensioni, foto, proposte in attesa o rifiutate e preferiti verranno cancellati e non si potranno recuperare. I luoghi già approvati restano sulla mappa senza il tuo nome.');
  if (!conferma) return;
  const button = el('delete-account');
  button.disabled = true;
  try {
    const session = await currentSession();
    if (!session) return show('login', 'La sessione è scaduta. Accedi di nuovo per eliminare l’account.');
    const result = await request('/functions/v1/girovan-api', {
      data: {action: 'delete-account', confirm: true}, token: session.access_token
    });
    if (!result?.deleted) throw new Error('Eliminazione non riuscita. Riprova tra poco.');
    sessionStorage.removeItem(sessionKey);
    show('login', 'Il tuo account GiroVan è stato eliminato.');
  } catch (error) {
    alert(error.message || 'Eliminazione non riuscita. Riprova tra poco.');
  } finally {
    button.disabled = false;
  }
});

initialize().catch(error => show('login', error.message));
