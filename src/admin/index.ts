// Registers <admin-app>. This bundle stands alone — Lit is inlined, not a peer dependency — since
// the admin page has no host app to provide it, unlike the sign-in components in the main entry.
export { AdminApp } from './admin-app.js';
