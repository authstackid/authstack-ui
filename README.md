# @authstackid/authstack-ui

Ready-to-use sign-in components for web apps. Pair with AuthStackId.AuthStack to get the OAuth integration layer for ASP.NET Core. Supports GitHub, Google, and Microsoft.

## Installation

```bash
npm install @authstackid/authstack-ui
```

Peer dependency:

```bash
npm install lit
```

> **GitHub Packages** — this package is published to GitHub Packages. Add the following to your `.npmrc`:
> ```
> @authstackid:registry=https://npm.pkg.github.com
> //npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
> ```

## Quick start

Call `configure()` once during app init, then place the components on the appropriate routes:

```ts
import { configure } from '@authstackid/authstack-ui'

configure({
  apiBase: 'https://your-api.example.com/authstack',
  mode: 'spa',     // 'spa' (History API), 'hash', or 'mpa' (full page reloads)
  redirects: {
    signedIn:   '/dashboard',   // after successful sign in
    register:   '/register',    // new users — ?state= is appended automatically
    registered: '/dashboard',   // after registration completes
    signedOut:  '/',            // optional — after sign out
  },
  signInItems: [
    { id: 'google',    label: 'Sign in with Google' },
    { id: 'github',    label: 'Sign in with GitHub' },
    { id: 'microsoft', label: 'Sign in with Microsoft' },
  ],
})
```

Then import the package to auto-register the web components:

```ts
import '@authstackid/authstack-ui'
```

Or import only what you need:

```ts
import { AuthStackSignIn, AuthStackCallback, AuthStackRegister } from '@authstackid/authstack-ui'
```

## Components

Components render their controls in light DOM, so your CSS framework reaches every internal element directly. Internal elements use an `authstack-` class prefix to avoid conflicts. The one exception is the attribution credit on `<authstack-sign-in>`, which renders in a shadow root so page styles cannot hide it — see [License attribution](#license-attribution).

### `<authstack-sign-in>`

Renders a sign-in button for each provider listed in `configure({ signInItems: [...] })`. Place one element where you want the sign-in buttons to appear — it renders all configured providers.

```html
<authstack-sign-in></authstack-sign-in>
```

| Attribute | Description |
|-----------|-------------|
| `no-redirect` | Disable the automatic redirect-if-signed-in check on mount |

### `<authstack-callback>`

Place this on the route your OAuth provider redirects back to. Handles the nonce exchange, stores tokens, and navigates to `config.redirects.signedIn` on success. Redirects new users to `config.redirects.register` with `?state=` appended. Shows a spinner while processing, an error state on failure.

```html
<authstack-callback></authstack-callback>
```

#### Failed sign-ins

**Every failure at `/oauth/callback` arrives here as a redirect, never an error response.** That endpoint is reached by a top-level browser navigation from the identity provider, so a JSON body would render as raw text on your API's origin with no code loaded to catch it. Instead the browser arrives at this same route carrying `?error=<code>` in place of `?nonce=`, and no account or session is created. This component renders that as its own state — not the error state, because a reload would only replay a spent token.

Refusals, where the identity could not be proven:

| Code | Meaning | What the screen offers |
|------|---------|------------------------|
| `email_unverified` | The provider could not prove the address. Retrying it fails the same way. | The other configured providers, and a way back to sign in |
| `email_unverified_action_required` | Same refusal, but the person can change something on their own account — today only GitHub, for an account with no verified primary address. | A retry with the same provider, plus the above |

Failures, where the flow itself broke and starting again usually works:

| Code | Meaning |
|------|---------|
| `token_invalid` | The state token was missing, malformed, expired, or not signed by your backend |
| `state_replayed` | A valid state token used twice — a duplicated callback, or a replay |
| `csrf_missing` / `csrf_invalid` | The binding cookie was absent or did not match, so the callback cannot be tied to a sign-in that began in this browser |
| `provider_unknown` | The state token named a provider that is not registered |
| `provider_error` | The code exchange failed — the token endpoint, the id_token, or the provider's own API |

A code this package does not recognise falls back to the neutral `provider_error` wording, never to a refusal message: telling someone their email could not be verified when the real cause is unknown sends them to fix something that is not broken.

No message text travels in that URL. Free text in a query string that a page then renders lets anyone put their own words on your domain, and a sign-in failure screen is where that would be most convincing — so the code carries the meaning and the wording lives in this package.

The buttons carry `authstack-sign-in__btn` as well as `authstack-callback__provider`, so a stylesheet that already describes your sign-in buttons does not have to describe these too. They render no provider icon.

| Class | Element |
|-------|---------|
| `authstack-callback--refused` | The container, for the two refusal codes |
| `authstack-callback--failed` | The container, for everything else — so the two can be styled apart |
| `authstack-callback__message` | The wording for the code |
| `authstack-callback__provider` | A button that restarts sign-in with that provider |
| `authstack-callback__provider--retry` | The same-provider retry, when the refusal is one the person can act on |
| `authstack-callback__alternatives` | Wrapper around the other providers |
| `authstack-callback__back` | Link to `config.redirects.signedOut`, or `/` |

A `magic-link` item is not offered here — it needs its own form — so the way back to sign in covers it.

#### Extension flow

An extension polls `GET /exchange` against its own state token. When the sign-in behind it fails, that call now answers `{ "status": "failed", "error": "<code>" }` and the state is deleted, so the poll stops on an answer instead of waiting out the 10-minute TTL. Map the code to wording the same way this component does. A later poll for the same token is a `404`.

### `<authstack-register>`

Renders the registration form for new users. Reads the registration nonce from the URL `?state=` param, shows the verified email pre-filled, and submits via `POST /register`. Navigates to `config.redirects.registered` on success.

```html
<authstack-register></authstack-register>
```

| Attribute | Description |
|-----------|-------------|
| `no-redirect` | Disable the automatic redirect-if-signed-in check on mount |

## Auth manager

For advanced usage — subscribing to auth state changes, making authenticated requests, or building custom flows — use `authManager` directly.

```ts
import { authManager } from '@authstackid/authstack-ui'

// Subscribe to auth state changes
authManager.addEventListener('change', () => {
  console.log(authManager.isAuthenticated, authManager.user)
})

// Manually refresh the session (e.g. on MPA page load)
await authManager.refreshTokens()

// Sign out
await authManager.logout()
```

### Properties

| Property | Type | Description |
|----------|------|-------------|
| `user` | `AuthUser \| null` | Parsed JWT claims — for display only, not for authorization |
| `accessToken` | `string \| null` | Raw access token string |
| `isAuthenticated` | `boolean` | True when status is `'authenticated'` |
| `status` | `'idle' \| 'pending' \| 'authenticated' \| 'error'` | Current auth state |
| `error` | `string \| null` | Last error message |
| `licenseStatus` | `'ok' \| 'unregistered' \| 'expired' \| undefined` | License state last reported by the backend; `undefined` until a response has reported it |

### Methods

| Method | Description |
|--------|-------------|
| `exchangeNonce(nonce)` | Exchange a one-time nonce for tokens or registration info |
| `refreshTokens()` | Rotate the session via `POST /refresh` |
| `logout()` | Revoke the session via `POST /logout` |
| `register(state, name)` | Complete new-user registration via `POST /register` |
| `getRegistrationInfo(state)` | Fetch email/name for a pending registration nonce |
| `setTokens(tokenPair)` | Set tokens directly (e.g. after a custom exchange) |
| `clearAuth()` | Clear auth state without a network call |
| `restoreSession(tokens)` | Restore tokens from persistent storage (MPA mode) |
| `resolveLicenseStatus()` | Resolve the license state, probing `GET /providers` if no response has reported it yet. Never rejects |

`authManager` is an `EventTarget` — it dispatches a `change` event whenever auth state updates, and a `license` event whenever the reported license state changes.

## Authenticated fetch

`createAuthenticatedFetch` returns a `fetch`-compatible wrapper that attaches the current access token as a `Bearer` header and silently refreshes it on a 401 response, then retries the request once. Use this instead of bare `fetch` for all authenticated API calls.

```ts
import { createAuthenticatedFetch } from '@authstackid/authstack-ui'

const apiFetch = createAuthenticatedFetch()

const res = await apiFetch('/api/protected-resource')
```

If the refresh itself fails (session expired, network error), the original 401 response is returned so callers can redirect to sign-in consistently.

```ts
const res = await apiFetch('/api/me')
if (res.status === 401) {
  // session is gone — redirect to sign-in
  navigate('/', config.mode)
}
```

## Token strategy

- **Access token** — held in memory only; never written to localStorage or sessionStorage
- **Refresh token** — HttpOnly cookie set by the server (`SameSite=Lax; Secure; Path={prefix}/`)

When the backend is configured with `UseAccessTokenCookie: true`, the access token is also issued as an HttpOnly cookie and the response body contains `{ accessTokenInCookie: true }`. Both sides must match — there is no auto-detection.

### MPA mode

In multi-page-app mode, the in-memory access token is lost on every page navigation. Two options:

1. Set `UseAccessTokenCookie: true` in the backend — the access token survives navigations as a cookie.
2. Call `authManager.refreshTokens()` on every page load — the HttpOnly refresh cookie is sent automatically by the browser and a new access token is returned in the response body.

## UMD / plain HTML

The package ships a UMD bundle for use without a bundler. The bundle registers the components and exposes `window.AuthStack`:

```html
<script src="/path/to/authstack-ui.umd.js"></script>
<script>
  AuthStack.configure({ apiBase: '...', mode: 'mpa', redirects: { ... }, signInItems: [...] })
</script>
<authstack-sign-in></authstack-sign-in>
```

## License

See [LICENSE](./LICENSE). Community keys (free) available at codesense.dev/authstack.

### License attribution

When the backend reports no license key, or a key whose grace period has run out, `<authstack-sign-in>` adds a small centred "Powered by AuthStack" link, with the AuthStack mark, after its last control. A licensed backend removes it with no change on the frontend.

- The state comes from the `X-AuthStack` header (`ok`, `unregistered` or `expired`) that the backend sets on every endpoint. The component reads it from any earlier response, or probes `GET /providers` once when nothing has reported it yet.
- A successful response without the header counts as `unregistered`. An error response without it is ignored, so a proxy error page never puts attribution on a licensed site.
- Nothing is drawn while the state is unknown or the backend is unreachable, so licensed sites never flash the credit.
- The credit and its inline SVG mark live in a shadow root, so page CSS cannot restyle or hide them. The buttons and form stay in light DOM for your styles.
- The mark keeps the AuthStack blue. The words take a softened version of the element's own text colour, so they stay quiet and readable in light and dark themes alike.
- The credit has no wrapper, so it joins the element's own layout as one more item after the controls. It sits 0.5rem further below the last control than the `gap` you give the controls, and removing it leaves them exactly where they were.

If you build a custom UI with the SDK functions instead of the components, read `authManager.licenseStatus` or listen for the `license` event, and render the attribution yourself.
