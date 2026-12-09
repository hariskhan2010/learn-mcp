// The two pages the OAuth flow sends people to: /sign-in and /consent.
// They are plain HTML with a little JavaScript that calls Better Auth's API on the same Worker.
// Nothing from the URL is put into the HTML on the server: the script shows it with textContent,
// so a crafted link can't inject markup (XSS).

const style = `
  body { font-family: system-ui, sans-serif; background: #f5f6f8; display: grid; place-items: center; min-height: 100vh; margin: 0; }
  main { background: #fff; padding: 2rem; border-radius: 12px; box-shadow: 0 2px 12px #0001; width: min(360px, 90vw); }
  h1 { font-size: 1.3rem; margin: 0 0 .25rem; } p { color: #555; margin: .25rem 0 1rem; }
  label { display: block; font-size: .9rem; margin-top: .75rem; }
  input { width: 100%; box-sizing: border-box; padding: .6rem; margin-top: .25rem; border: 1px solid #ccc; border-radius: 8px; }
  button { width: 100%; padding: .7rem; margin-top: 1.25rem; border: 0; border-radius: 8px; background: #1f6feb; color: #fff; font-size: 1rem; cursor: pointer; }
  button.secondary { background: #e9ecef; color: #222; }
  .link { background: none; color: #1f6feb; padding: 0; width: auto; margin-top: 1rem; font-size: .9rem; }
  #error { color: #c0392b; min-height: 1.2em; margin-top: .75rem; font-size: .9rem; }`;

// Keeps only the signed OAuth parameters (sig, ba_param and the names it lists), the same way
// Better Auth's own client does, and sends them back so the server can resume the sign-in flow.
const oauthQueryScript = `
  function oauthQuery() {
    const p = new URLSearchParams(location.search);
    if (!p.has("sig")) return undefined;
    const names = new Set(p.getAll("ba_param"));
    const out = new URLSearchParams();
    for (const [k, v] of p) if (k === "sig" || k === "ba_param" || names.has(k)) out.append(k, v);
    return out.toString();
  }
  async function post(path, body) {
    const res = await fetch("/api/auth" + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
      body: JSON.stringify({ ...body, oauth_query: oauthQuery() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error_description || "Something went wrong (" + res.status + ").");
    return data;
  }
  function follow(data, fallback) {
    const url = data.url || data.redirect_uri || (data.redirect && data.location);
    if (url) location.href = url; else fallback();
  }`;

export function signInPage(): Response {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · Stockroom notes</title><style>${style}</style></head><body><main>
<h1 id="title">Sign in</h1><p>To use your Stockroom notes in Claude or ChatGPT.</p>
<form id="form">
  <div id="nameRow" hidden><label>Name<input id="name" autocomplete="name" maxlength="100"></label></div>
  <label>Email<input id="email" type="email" required autocomplete="email" maxlength="200"></label>
  <label>Password<input id="password" type="password" required minlength="8" maxlength="128" autocomplete="current-password"></label>
  <button id="submit" type="submit">Sign in</button>
</form>
<button class="link" id="toggle" type="button">New here? Create an account</button>
<div id="error" role="alert"></div>
</main><script>${oauthQueryScript}
  let signUp = false;
  const $ = (id) => document.getElementById(id);
  $("toggle").onclick = () => {
    signUp = !signUp;
    $("title").textContent = signUp ? "Create an account" : "Sign in";
    $("submit").textContent = signUp ? "Create account" : "Sign in";
    $("toggle").textContent = signUp ? "Already have an account? Sign in" : "New here? Create an account";
    $("nameRow").hidden = !signUp;
    $("password").autocomplete = signUp ? "new-password" : "current-password";
  };
  $("form").onsubmit = async (e) => {
    e.preventDefault(); $("error").textContent = ""; $("submit").disabled = true;
    try {
      const email = $("email").value.trim(), password = $("password").value;
      const data = signUp
        ? await post("/sign-up/email", { email, password, name: $("name").value.trim() || email.split("@")[0] })
        : await post("/sign-in/email", { email, password });
      follow(data, () => { $("error").textContent = "You're signed in. You can close this tab and go back to Claude or ChatGPT."; });
    } catch (err) { $("error").textContent = err.message; }
    finally { $("submit").disabled = false; }
  };
</script></body></html>`;
  return html_(html);
}

export function consentPage(): Response {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Allow access · Stockroom notes</title><style>${style}</style></head><body><main>
<h1>Allow access?</h1>
<p><strong id="client"></strong> wants to use your Stockroom notes for your company.</p>
<p>It will be able to: <span id="scopes"></span></p>
<button id="allow" type="button">Allow</button>
<button id="deny" class="secondary" type="button">Deny</button>
<div id="error" role="alert"></div>
</main><script>${oauthQueryScript}
  const q = new URLSearchParams(location.search);
  document.getElementById("client").textContent = q.get("client_id") || "An app";
  document.getElementById("scopes").textContent = (q.get("scope") || "read your profile").split(" ").join(", ");
  async function answer(accept) {
    try { follow(await post("/oauth2/consent", { accept }), () => { document.getElementById("error").textContent = accept ? "Allowed. Go back to your app." : "Denied."; }); }
    catch (err) { document.getElementById("error").textContent = err.message; }
  }
  document.getElementById("allow").onclick = () => answer(true);
  document.getElementById("deny").onclick = () => answer(false);
</script></body></html>`;
  return html_(html);
}

function html_(body: string): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // The pages may run only their own inline script and call this same origin.
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
      "Cache-Control": "no-store",
    },
  });
}
