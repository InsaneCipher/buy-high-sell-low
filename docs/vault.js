// Gets your data from the API on your server.
// The browser keeps a login token, never your password. Lock cancels the token.
const API = "https://stocks.hyperionserver.uk";
const STORE = "bhsl-token";
let token = null, local = false, lastSeen = "";

const stores = () => [localStorage, sessionStorage];
function save(value, remember) {
  token = value;
  try { (remember ? localStorage : sessionStorage).setItem(STORE, value); } catch { /* storage is off */ }
}
export function forget() {
  token = null;
  try { for (const s of stores()) s.removeItem(STORE); } catch { /* storage is off */ }
}

async function call(path, options = {}) {
  let response;
  try {
    response = await fetch(API + path, {
      ...options, cache: "no-store", credentials: "omit",
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...options.headers },
    });
  } catch {
    throw new Error("Your server didn't answer. Check it's running, then try again.");
  }
  if (response.ok) return response.json();
  const detail = await response.json().then(body => body.detail, () => null);
  const error = new Error(typeof detail === "string" ? detail : `Your server had a problem (error ${response.status}).`);
  error.status = response.status;
  throw error;
}

function seen(data) {
  lastSeen = `${data.updated}/${data.trades.length}`;
  return data;
}

export async function unlock(password, remember) {
  const reply = await call("/login", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password, remember }),
  });
  save(reply.token, remember);
  return seen(await call("/data"));
}

/** The data if this browser is still logged in, or null to ask for the password. */
export async function remembered() {
  try { token = stores().map(s => s.getItem(STORE)).find(Boolean) ?? null; } catch { /* storage is off */ }
  if (!token) return null;
  try {
    return seen(await call("/data"));
  } catch (error) {
    if (error.status !== 401) throw error;
    forget();
    return null;
  }
}

/** On your own computer, read the copy in server/data/. Add ?live to the address to use the API instead. */
export async function localData() {
  if (!["localhost", "127.0.0.1"].includes(location.hostname) || new URLSearchParams(location.search).has("live")) return null;
  try {
    const response = await fetch("../server/data/local.json", { cache: "no-store" });
    if (!response.ok) return null;
    local = true;
    return seen(await response.json());
  } catch {
    return null;
  }
}

/** New data, or null if nothing has changed. */
export async function refresh() {
  const before = lastSeen, data = local ? await localData() : seen(await call("/data"));
  return data && lastSeen !== before ? data : null;
}

export async function logOut(everywhere = false) {
  try { await call(everywhere ? "/logout-everywhere" : "/logout", { method: "POST" }); }
  catch (error) { if (error.status !== 401 && everywhere) throw error; }
  forget();
}
