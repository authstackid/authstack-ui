import { fetchBaseQuery } from '@reduxjs/toolkit/query';
import type { BaseQueryFn, FetchArgs, FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type { Store, ThunkDispatch, UnknownAction } from '@reduxjs/toolkit';
import { refreshTokens, logout, selectAccessToken, setTokens } from './auth-slice.js';
import type { AuthState, TokenPair } from './auth-slice.js';

type AppDispatch = ThunkDispatch<{ auth: AuthState }, unknown, UnknownAction>;
type AppStore = Store<{ auth: AuthState }> & { dispatch: AppDispatch };

/**
 * Creates an RTK Query baseQuery that:
 * 1. Injects the current access token as a Bearer header.
 * 2. On 401, acquires a refresh mutex (prevents concurrent refresh races),
 *    calls /refresh once, retries the original request with the new token.
 * 3. If refresh fails, dispatches logout() and returns the 401 error.
 *
 * @param apiBase  Base URL for your API (NOT the auth prefix — this is the API
 *                 the consumer is querying, e.g. "https://api.example.com").
 * @param store    The Redux store instance.
 */
export function createAuthenticatedBaseQuery(
    apiBase: string,
    store: AppStore,
): BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError>
{
    const base = fetchBaseQuery({
        baseUrl: apiBase,
        prepareHeaders: (headers) =>
        {
            const token = selectAccessToken(store.getState());
            if (token)
            {
                headers.set('Authorization', `Bearer ${token}`);
            }
            return headers;
        },
    });

    // Mutex: a single pending refresh promise shared across all concurrent requests.
    // Prevents multiple in-flight requests from each independently triggering /refresh.
    let refreshPromise: Promise<TokenPair | null> | null = null;

    return async (args, api, extraOptions) =>
    {
        let result = await base(args, api, extraOptions);

        if (result.error && result.error.status === 401)
        {
            // If no refresh is in progress, start one; otherwise wait for the existing one.
            if (!refreshPromise)
            {
                refreshPromise = (async () =>
                {
                    const action = await store.dispatch(refreshTokens());
                    refreshPromise = null;

                    if (refreshTokens.fulfilled.match(action))
                    {
                        return action.payload;
                    }
                    return null;
                })();
            }

            const newTokens = await refreshPromise;

            if (newTokens)
            {
                // Patch the store with the new tokens (in case the slice didn't do it yet)
                store.dispatch(setTokens(newTokens));
                // Retry the original request — prepareHeaders will pick up the new access token
                result = await base(args, api, extraOptions);
            }
            else
            {
                // Refresh failed — force logout
                await store.dispatch(logout());
            }
        }

        return result;
    };
}
