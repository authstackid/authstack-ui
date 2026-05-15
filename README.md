# @codesensedev/authstack-ui

Ready-to-use sign-in components for web apps. Pair with Codesense.AuthStack to get the OAuth integration layer for ASP.NET Core. Supports GitHub, Google, and Microsoft.

## Installation

```bash
npm install @codesensedev/authstack-ui
```

Peer dependency:

```bash
npm install lit
```

> **GitHub Packages** — this package is published to GitHub Packages. Add the following to your `.npmrc`:
> ```
> @codesensedev:registry=https://npm.pkg.github.com
> //npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
> ```

## Quick start

Call `configure()` once during app init, then place the components on the appropriate routes:

```ts
import { configure } from '@codesensedev/authstack-ui'

configure({
  apiBase: 'https://your-api.example.com/api/v1/auth',
  mode: 'spa',     // 'spa' (History API), 'hash', or 'mpa' (full page reloads)
  redirects: {
    signedIn:   '/dashboard',   // after successful sign in
    register:   '/register',    // new users — ?state= is appended automatically
    registered: '/dashboard',   // after registration completes
    signedOut:  '/',            // optional — after sign out
  },
  providers: [
    { id: 'google',    label: 'Sign in with Google' },
    { id: 'github',    label: 'Sign in with GitHub' },
    { id: 'microsoft', label: 'Sign in with Microsoft' },
  ],
})
```

Then import the package to auto-register the web components:

```ts
import '@codesensedev/authstack-ui'
```

Or import only what you need:

```ts
import { AuthStackSignIn, AuthStackCallback, AuthStackRegister } from '@codesensedev/authstack-ui'
```

## Components

Components render in light DOM — no Shadow DOM. Your CSS framework reaches all internal elements directly. Internal elements use an `authstack-` class prefix to avoid conflicts.

### `<authstack-sign-in>`

Renders a sign-in button for each provider listed in `configure({ providers: [...] })`. Place one element where you want the sign-in buttons to appear — it renders all configured providers.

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
import { authManager } from '@codesensedev/authstack-ui'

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

### Methods

| Method | Description |
|--------|-------------|
| `exchangeNonce(nonce)` | Exchange a one-time nonce for tokens or registration info |
| `refreshTokens()` | Rotate the session via `POST /refresh` |
| `logout()` | Revoke the session via `POST /logout` |
| `register(state, displayName)` | Complete new-user registration via `POST /register` |
| `getRegistrationInfo(state)` | Fetch email/displayName for a pending registration nonce |
| `setTokens(tokenPair)` | Set tokens directly (e.g. after a custom exchange) |
| `clearAuth()` | Clear auth state without a network call |
| `restoreSession(tokens)` | Restore tokens from persistent storage (MPA mode) |

`authManager` is an `EventTarget` — it dispatches a `change` event whenever auth state updates.

## Authenticated fetch

`createAuthenticatedFetch` returns a `fetch`-compatible wrapper that attaches the current access token as a `Bearer` header and silently refreshes it on a 401 response, then retries the request once. Use this instead of bare `fetch` for all authenticated API calls.

```ts
import { createAuthenticatedFetch } from '@codesensedev/authstack-ui'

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
  AuthStack.configure({ apiBase: '...', mode: 'mpa', redirects: { ... }, providers: [...] })
</script>
<authstack-sign-in></authstack-sign-in>
```

## License

See [LICENSE](./LICENSE). Community keys (free) available at codesense.dev/authstack.
