import { authManager } from './auth-manager.js';
import { navigate } from './navigate.js';

export interface ProviderConfig {
    id:    string;
    type:  'oauth' | 'oidc' | 'magic-link' | 'saml';
    label: string;
    icon?: string | false;
}

// Purely a rendering hint — ignored by auth logic
export interface DividerConfig {
    type:   'divider';
    label?: string;
}

export interface AuthStackConfig {
    baseUrl:   string;
    mode?:     'spa' | 'hash' | 'mpa';
    redirects: {
        signedIn:   string;
        register:   string;
        registered: string;
        signedOut?: string;
    };
    providers: (ProviderConfig | DividerConfig)[];
}

type ResolvedConfig = AuthStackConfig & { mode: 'spa' | 'hash' | 'mpa' };

let _config: ResolvedConfig | null = null;

export function configure(config: AuthStackConfig): void
{
    _config = {
        ...config,
        baseUrl: config.baseUrl.replace(/\/$/, ''),
        mode: config.mode ?? 'spa',
    };
    authManager.configure({ baseUrl: _config.baseUrl });
}

export function getConfig(): ResolvedConfig | null
{
    return _config;
}

export function getUser() { return authManager.user; }

export function redirectIfSignedIn(): void
{
    const config = getConfig();
    if (!config || !authManager.user) return;
    navigate(config.redirects.signedIn, config.mode);
}

export async function signOut(): Promise<void>
{
    const config = getConfig();
    await authManager.logout();
    navigate(config?.redirects?.signedOut ?? '/', config?.mode ?? 'mpa');
}

export const AuthStack = {
    configure,
    getUser,
    signOut,
    get authManager() { return authManager; },
    get config() { return _config; },
};
