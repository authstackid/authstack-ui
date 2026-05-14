import { authManager } from './auth-manager.js';
import { navigate } from './navigate.js';

export interface ProviderConfig {
    id:    string;
    label: string;
    icon?: string | false;
}

export interface AuthStackConfig {
    apiBase:   string;
    mode?:     'spa' | 'hash' | 'mpa';
    redirects: {
        signedIn:   string;
        register:   string;
        registered: string;
        signedOut?: string;
    };
    providers: ProviderConfig[];
}

type ResolvedConfig = AuthStackConfig & { mode: 'spa' | 'hash' | 'mpa' };

let _config: ResolvedConfig | null = null;

export function configure(config: AuthStackConfig): void
{
    _config = {
        ...config,
        apiBase: config.apiBase.replace(/\/$/, ''),
        mode: config.mode ?? 'spa',
    };
    authManager.configure({ apiBase: _config.apiBase });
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
