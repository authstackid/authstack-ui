import './components/authstack-sign-in.js';
import './components/authstack-callback.js';
import './components/authstack-register.js';
import './components/authstack-admin-open.js';
import './components/authstack-passkey-sign-in.js';
import './components/authstack-passkey-register.js';
import './components/authstack-device-manager.js';
import { AuthStack } from './auth-stack.js';

const _g = globalThis as Record<string, unknown>;
if (_g.AuthStack) {
    console.warn('[AuthStack] window.AuthStack is already defined — skipping registration. Check for duplicate script tags or a naming conflict.');
} else {
    _g.AuthStack = AuthStack;
}
