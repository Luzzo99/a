import { randomToken } from '../security/crypto';

/**
 * The page behind the link of the password reset email. It opens the app and, when the app is not
 * there, changes the password by itself. The token stays after "#", so no server ever logs it.
 */
export function resetPasswordPage(appScheme: string): { html: string; policy: string } {
  const nonce = randomToken(16);
  const policy = [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  const html = `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>JARVIS</title>
<style nonce="${nonce}">
:root { color-scheme: dark; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #03060d;
  color: #e6f4ff; font: 16px/1.5 system-ui, sans-serif; }
main { width: min(360px, calc(100vw - 48px)); padding: 32px 0; }
h1 { font-size: 24px; margin: 0 0 8px; }
p { color: #9fb6cc; }
a, button { display: block; box-sizing: border-box; width: 100%; padding: 14px; border: 0;
  border-radius: 14px; font: inherit; font-weight: 600; text-align: center; cursor: pointer;
  text-decoration: none; }
a { background: #22d3ee; color: #03202a; margin: 20px 0; }
button { background: #12324a; color: #e6f4ff; margin-top: 12px; }
button:disabled { opacity: .5; }
label { display: block; margin-top: 12px; color: #9fb6cc; font-size: 14px; }
input { box-sizing: border-box; width: 100%; margin-top: 4px; padding: 13px; border-radius: 12px;
  border: 1px solid #1d3a52; background: #081222; color: inherit; font: inherit; }
[role=status] { min-height: 24px; color: #7dd3fc; }
</style>
</head>
<body>
<main>
<h1 id="title"></h1>
<p id="intro"></p>
<a id="open" href="#"></a>
<form id="form">
<label><span id="label"></span>
<input id="password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required></label>
<button id="save"></button>
</form>
<p id="status" role="status"></p>
</main>
<script nonce="${nonce}">
const TEXT = {
  it: { title: 'Nuova password', intro: "Continua nell'app oppure scegli qui la nuova password.",
    open: "Apri l'app JARVIS", label: 'Nuova password (almeno 10 caratteri)', save: 'Salva',
    done: "Password cambiata. Ora puoi accedere dall'app.", missing: 'Il link non è completo.',
    offline: 'Connessione non riuscita. Riprova.' },
  en: { title: 'New password', intro: 'Continue in the app or choose the new password here.',
    open: 'Open the JARVIS app', label: 'New password (at least 10 characters)', save: 'Save',
    done: 'Password changed. You can now sign in from the app.', missing: 'The link is incomplete.',
    offline: 'Connection failed. Try again.', failed: 'Something went wrong. Try again.',
    unauthenticated: 'The link has expired or was already used.', rate_limited: 'Too many attempts. Try later.',
    validation_error: 'This password is too easy to guess: avoid sequences, common words and your email.' },
};
const language = navigator.language.startsWith('it') ? 'it' : 'en';
const text = TEXT[language];
document.documentElement.lang = language;
const element = (id) => document.getElementById(id);
for (const id of ['title', 'intro', 'open', 'label', 'save']) element(id).textContent = text[id];
const token = new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
history.replaceState(null, '', location.pathname);
const status = element('status');
if (!token) {
  element('form').hidden = true;
  element('open').hidden = true;
  status.textContent = text.missing;
}
element('open').href = ${JSON.stringify(`${appScheme}://reset-password?token=`)} + encodeURIComponent(token);
element('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  element('save').disabled = true;
  status.textContent = '';
  try {
    const response = await fetch('/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, password: element('password').value }),
    });
    if (response.ok) {
      element('form').hidden = true;
      element('open').hidden = true;
      status.textContent = text.done;
      return;
    }
    // The errors of the server are written in Italian.
    const { code, message } = (await response.json()).error;
    status.textContent = language === 'it' ? message : (text[code] ?? text.failed);
  } catch {
    status.textContent = text.offline;
  }
  element('save').disabled = false;
});
</script>
</body>
</html>
`;
  return { html, policy };
}
