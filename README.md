# AuthStack Web Components

The browser side of [AuthStack](https://github.com/authstackid/authstack), a library for sign-in integration. Seven
elements: the sign-in screen, the callback and registration routes, passkey sign-in, a button that adds a passkey,
a list of the person's passkeys, and a link to the admin area. Behind them, `authManager` holds the session. The
elements call the backend's AuthStack endpoints, [AuthStack for ASP.NET Core](https://github.com/authstackid/authstack-dotnet)
or any backend built to the same contract, and `createAuthenticatedFetch()` sends the access token to your own API.

## Installation

```bash
npm install @authstackid/authstack-ui lit
```

`lit` is a peer dependency. The functions come from `@authstackid/authstack-ui`, which registers no element. Each
element has an import of its own that registers it and exports its class, so the bundle holds only the elements you
import:

```ts
import '@authstackid/authstack-ui/sign-in';
import '@authstackid/authstack-ui/callback';
import '@authstackid/authstack-ui/register';
```

| Import | Registers |
|---|---|
| `@authstackid/authstack-ui/sign-in` | `<authstack-sign-in>`, and `<authstack-passkey-sign-in>`, which it draws for a `passkey` item |
| `@authstackid/authstack-ui/callback` | `<authstack-callback>` |
| `@authstackid/authstack-ui/register` | `<authstack-register>` |
| `@authstackid/authstack-ui/passkey-sign-in` | `<authstack-passkey-sign-in>` |
| `@authstackid/authstack-ui/passkey-register` | `<authstack-passkey-register>` |
| `@authstackid/authstack-ui/device-manager` | `<authstack-device-manager>` |
| `@authstackid/authstack-ui/admin-open` | `<authstack-admin-open>` |

For a page without a bundler, copy the browser build, `node_modules/@authstackid/authstack-ui/dist/umd/authstack-ui.js`,
to where the page is served from. It includes Lit, registers the elements and puts `window.AuthStack` on the page,
with every function and class the package exports by name, such as `configure`, `authManager` and
`createAuthenticatedFetch`:

```html
<script src="authstack-ui.js"></script>
<script>
    AuthStack.configure({ baseUrl: '/authstack', mode: 'mpa', redirects: { /* … */ }, signInItems: [ /* … */ ] });
</script>

<authstack-sign-in></authstack-sign-in>
```

Put the script and the `configure()` call before the elements. The elements already in the page render as soon as the
script registers them, and one that renders before `configure()` keeps that first render: `<authstack-sign-in>` says
"AuthStack.configure() has not been called." and does not draw again.

## Configuration

Call `configure()` once when the app starts, before any element renders, then `authManager.refreshTokens()` to sign
the person back in from their session cookie after a page load:

```ts
import { configure, authManager } from '@authstackid/authstack-ui';

configure({
    baseUrl: '/authstack',   // the prefix the backend gave MapOAuthRoutes
    mode: 'spa',
    redirects: { signedIn: '/', register: '/register', registered: '/', signedOut: '/sign-in' },
    signInItems: [
        { id: 'github', label: 'Continue with GitHub' },
        { id: 'passkey' },
        { type: 'divider', label: 'or' },
        { id: 'magic-link', submitLabel: 'Send sign-in link' },
    ],
});

void authManager.refreshTokens().catch(() => {});
```

| Option | |
|---|---|
| `baseUrl` | Where the backend's AuthStack endpoints are, such as `/authstack` |
| `mode` | How the elements navigate: `'spa'` with `history.pushState`, `'hash'` with hash routes, or `'mpa'` with a full page load. `'spa'` by default |
| `redirects` | `signedIn` after a sign-in, unless the sign-in hook chose a destination (a path on your app or a URL on its origin), `register` the route of `<authstack-register>`, `registered` after registration, and `signedOut` after a sign-out or a lost session, `/` by default |
| `signInItems` | What `<authstack-sign-in>` draws, in order, below |
| `registerItems` | The labels of `<authstack-register>`: items with `id` `email`, `name` or `submit`, each with a `label` |
| `messages` | The text of the elements, by key, in place of the English: your own language or tone. See Wording below |
| `reauthOnResume` | Checks the session each time the page returns to the foreground. A session the backend refuses ends at `redirects.signedOut`, after a passkey prompt when the last sign-in used one, which offers that passkey only |

In development, proxy `/authstack` to the backend. Without it the browser never reaches the API, and the session
isn't restored on page load.

## Signing in

On your sign-in route, one `<authstack-sign-in>`. It draws one button or form per item in `signInItems`:

```html
<authstack-sign-in></authstack-sign-in>
```

| Item | Draws |
|---|---|
| `{ id, label }` | A button for a provider from the backend's `Providers`, such as `github`. `icon` is an image URL in place of the built-in one, or `false` for none |
| `{ type: 'divider', label }` | A divider |
| `{ id: 'magic-link' }` | An email form, with `label`, `placeholder` and `submitLabel`. Needs the magic link provider on the backend |
| `{ id: 'sso' }` | **Sign in with SSO**: an address field whose domain picks the SAML provider, and a submit that goes to its sign-in, with `label`, `placeholder` and `submitLabel`. Beside a `magic-link` item it starts as a button, `label`, that opens the field. Needs a SAML provider on the backend that lists the address's domain |
| `{ id: 'passkey' }` | A button that opens the browser's passkey prompt. With a `magic-link` item, the link's email field also offers the device's passkeys in its autofill. Goes beside another item: a person adds a passkey once signed in. Needs the passkey provider on the backend |

`<authstack-sign-in>` has one attribute:

| Attribute | |
|---|---|
| `no-redirect` | Does not send an already signed-in person on to `redirects.signedIn`, and the passkey sign-in it draws for a `passkey` item does not navigate after signing the person in, from its button or from the email field's autofill. Use it when your own code does that |

`<authstack-passkey-sign-in>` is the passkey sign-in on its own. `<authstack-sign-in>` draws it for a `passkey` item,
so you place it yourself only to put it elsewhere. It offers passkeys in the autofill of a field marked
`autocomplete="username webauthn"` in its own document or shadow root, there when it renders. A page that draws that
field later calls its `restartAutofill()` once the field is in.

## The callback and registration routes

The sign-in passes through two routes of your app. The callback is the one the backend sends the browser to after
every sign-in, and the page a magic link in an email opens. It redeems the one-time nonce in the URL for a session,
or, for a magic link, signs in with the link's token, and goes to `redirects.signedIn`, or to the destination the sign-in hook chose, or to `redirects.register`
for a first-time person signing in with a provider, where they confirm their name:

```html
<authstack-callback></authstack-callback>   <!-- /auth/callback, or the backend's FrontendCallbackPath -->
<authstack-register></authstack-register>   <!-- the route in redirects.register -->
```

A failed sign-in arrives at the callback with `?error=<code>` in place of the nonce, and the element shows the
wording for the code, with a link back to sign in. A magic link the backend refuses shows the same wording for its
code.

The nonce, the magic link's token and the registration state are in the URL fragment (`/auth/callback#nonce=…`, or
after the `?` of the route when you route in the hash: `/#/auth/callback?nonce=…`), which a browser never sends to a
server, and the elements post them in a request body. No request log of your app, proxy or analytics holds them. The
elements take them out of the address bar as soon as they have read them.

## Passkeys

In the person's account settings, once they have signed in:

```html
<authstack-passkey-register label="Add a passkey"></authstack-passkey-register>
<authstack-device-manager></authstack-device-manager>
```

| Element | |
|---|---|
| `<authstack-passkey-register>` | A button that adds a passkey to the signed-in account, however the person signed in. Fires `authstack-passkey-added` when it is done |
| `<authstack-device-manager>` | The person's passkeys, each with its name, when it was added and last used, and Rename and Remove. Removing one signs out every device it signed in. Fires `authstack-passkey-removed` |

## Admin

A button that opens the backend's admin area, `{baseUrl}/admin`, in a new tab, for your own admin pages. It styles itself from the text colour around it.

```html
<authstack-admin-open label="Sign-in admin"></authstack-admin-open>
```

## Your API

`createAuthenticatedFetch()` returns a `fetch` that sends the access token as a bearer header, and refreshes it
once if your API answers 401:

```ts
import { createAuthenticatedFetch, authManager } from '@authstackid/authstack-ui';

const apiFetch = createAuthenticatedFetch();
const me = await apiFetch('/api/me');

authManager.addEventListener('change', () => render(authManager.isAuthenticated, authManager.user));
await authManager.logout();   // on your sign-out button
```

`authManager` has the session: `isAuthenticated`, `user` with the token's claims for display, a `change` event
whenever the session changes, and `logout()`. The access token stays in memory; the session is an HttpOnly cookie
the backend reads.

## Styling

The elements render in the light DOM, so your CSS reaches every element inside them, and every class starts with
`authstack-`: `authstack-sign-in__btn`, `authstack-register__input`, `authstack-callback__message` and so on. They
ship no CSS.

## Wording

The elements write their text in English. Pass `messages` to `configure()` to use your own language or tone:

```ts
configure({
    baseUrl: '/authstack',
    // …
    messages: {
        link_expired: 'Dieser Anmeldelink ist abgelaufen oder wurde schon benutzt.',
        'callback.back': 'Zurück zur Anmeldung',
        'magic_link.sent_body': 'Wir haben einen Anmeldelink an {email} geschickt.',
    },
});
```

A key you leave out keeps its English, and a key the package does not have is ignored, so a misspelled key leaves the
English in place. A key is a failure code such as `link_expired`, or `<element>.<what>` for any other text. A `{name}`
in a text stands for a value the element knows, such as the address a link was sent to. The keys and their English
texts are on the [components page](https://authstack.id/docs/frontend/components/#change-the-wording) of the docs.

## Docs

[authstack.id/docs](https://authstack.id/docs/)

---

Licensed under the AuthStack License. See [LICENSE](https://github.com/authstackid/authstack-ui/blob/main/LICENSE) for full terms.
