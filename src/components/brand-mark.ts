import { html } from 'lit';

// The brand mark is inlined rather than loaded by URL, so it still renders under a strict
// img-src CSP and cannot be removed by blocking or stubbing a single asset request. Shared by
// every component that needs the AuthStack mark and by the admin page, so the drawing exists in
// exactly one place. It has no size of its own: each sizes it in its own styles.
export const AUTHSTACK_MARK = html`<svg xmlns="http://www.w3.org/2000/svg" viewBox="225.459 222.42 229.082 223.879" aria-hidden="true" focusable="false">
    <polyline points="241,376 241,296 299,238 381,238 439,296 439,376" fill="none" stroke="#0393cb" stroke-width="31" stroke-linecap="round" stroke-linejoin="round"/>
    <line x1="333.86" y1="340.278" x2="346.14" y2="340.278" stroke="#0393cb" stroke-width="36" stroke-linecap="round"/>
    <line x1="315.4" y1="384.278" x2="364.6" y2="384.278" stroke="#0393cb" stroke-width="36" stroke-linecap="round"/>
    <line x1="287" y1="428.278" x2="393" y2="428.278" stroke="#0393cb" stroke-width="36" stroke-linecap="round"/>
</svg>`;
