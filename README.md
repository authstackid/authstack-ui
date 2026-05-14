# @codesense/authstack-ui

Ready-to-use sign-in components for web apps. Pair with Codesense.AuthStack to get the OAuth integration layer for ASP.NET Core. Supports GitHub, Google, and Microsoft, or any OIDC compliant IDP.

## Installation

```bash
npm install @codesense/authstack-ui
```

Peer dependencies:

```bash
npm install lit @reduxjs/toolkit
```

> **GitHub Packages** — this package is published to GitHub Packages. Add the following to your `.npmrc`:
> ```
> @codesense:registry=https://npm.pkg.github.com
> //npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
> ```

## Quick start

```ts
import { configureAuth } from '@codesense/authstack-ui'
import '@codesense/authstack-ui/components'

configureAuth({
  apiBase: 'https://your-api.example.com/auth',
  cookieRefresh: true,   // match your backend's UseRefreshCookies setting
})
```

```html
<authstack-sign-in provider="google"></authstack-sign-in>
<authstack-sign-in provider="github"></authstack-sign-in>

<!-- on your /auth/callback route -->
<authstack-callback redirect="/dashboard"></authstack-callback>
```

## Components

Components render in light DOM — no Shadow DOM. Your CSS framework reaches all internal elements directly. Internal elements use an `ak-` class prefix to avoid conflicts.

### `<authstack-sign-in>`

Renders a single provider button. Add one element per provider you want to show; order is yours to control.

```html
<authstack-sign-in provider="google"></authstack-sign-in>
<authstack-sign-in provider="microsoft"></authstack-sign-in>
<authstack-sign-in provider="github"></authstack-sign-in>
```

| Attribute | Values | Description |
|-----------|--------|-------------|
| `provider` | `google` `microsoft` `github` | Which OAuth provider to initiate |

### `<authstack-callback>`

Place this on the route your OAuth provider redirects back to. Handles the nonce exchange, stores tokens, and navigates to `redirect` on success. Shows a spinner while processing; shows an error state on failure.

```html
<authstack-callback redirect="/dashboard"></authstack-callback>
```

| Attribute | Description |
|-----------|-------------|
| `redirect` | Fallback path to navigate to after successful auth. Overridden by `redirectUrl` returned from the backend. |

## State management

### Redux (opt-in)

Add the auth reducer to your store:

```ts
import { configureStore } from '@reduxjs/toolkit'
import { authReducer } from '@codesense/authstack-ui'

const store = configureStore({
  reducer: {
    auth: authReducer,
    // ...your reducers
  },
})
```

Available actions and thunks:

```ts
import {
  configureAuth,     // set apiBase and options
  clearAuth,         // clear local auth state
  setTokens,         // manually set access/refresh tokens
  exchangeNonce,     // exchange a one-time state token for tokens
  refreshTokens,     // rotate the refresh token
  logout,            // revoke session and clear state
} from '@codesense/authstack-ui'
```

Selectors:

```ts
import type { AuthState } from '@codesense/authstack-ui'

const accessToken = (state: RootState) => state.auth.accessToken
const isAuthenticated = (state: RootState) => state.auth.accessToken !== null
```

### Authenticated API calls (RTK Query)

```ts
import { createAuthenticatedBaseQuery } from '@codesense/authstack-ui'
import { createApi } from '@reduxjs/toolkit/query/react'

const api = createApi({
  baseQuery: createAuthenticatedBaseQuery('https://your-api.example.com'),
  endpoints: (builder) => ({
    getProfile: builder.query<Profile, void>({ query: () => '/me' }),
  }),
})
```

The base query attaches the access token automatically and handles 401 responses by attempting a token refresh before retrying.

### Without Redux

Call the underlying async functions directly:

```ts
import { exchangeNonce, refreshTokens, logout } from '@codesense/authstack-ui'

const result = await exchangeNonce(stateParam)
if (result.redirectUrl) window.location.href = result.redirectUrl

await refreshTokens()
await logout()
```

## Token strategy

- **Access token** — held in memory only, never written to localStorage or sessionStorage
- **Refresh token** — HttpOnly cookie (recommended) or in-memory

Set `cookieRefresh: true` in `configureAuth` when the backend is configured with `UseRefreshCookies: true`. In cookie mode the browser attaches the refresh cookie automatically; in non-cookie mode the SDK sends it in the request body. Both sides must match — there is no auto-detection.

## License

See [LICENSE](./LICENSE). Community keys (free) available at codesense.dev/authstack.
