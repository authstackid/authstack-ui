import { afterEach, describe, expect, it } from 'vitest';
import { PasskeyError } from '../src/auth-manager.js';
import { passkeyFailureMessage } from '../src/components/passkey-ui.js';
import { configure, getConfig } from '../src/config.js';
import { DEFAULT_MESSAGES, message, setMessages, type MessageKey, type Messages } from '../src/messages.js';

const KEYS = Object.keys(DEFAULT_MESSAGES) as MessageKey[];

// The placeholders the docs list, by key. A text that holds a `{name}` the component never fills in
// would show the braces to the person.
const PLACEHOLDERS: Partial<Record<MessageKey, string[]>> = {
    'callback.try_again': ['provider'],
    'magic_link.sent_body': ['email'],
    'passkey.code_sent': ['email'],
    'device_manager.meta': ['added', 'lastUsed'],
    'device_manager.rename_label': ['name'],
    'device_manager.remove_label': ['name'],
    'device_manager.renamed': ['name'],
    'device_manager.removed': ['name'],
    'server.exchange_failed': ['status'],
    'server.link_failed': ['status'],
    'server.registration_failed': ['status'],
};

function configureWith(messages?: unknown): void
{
    configure({
        baseUrl: '/authstack',
        redirects: { signedIn: '/', register: '/register', registered: '/' },
        signInItems: [],
        messages: messages as Messages | undefined,
    });
}

afterEach(() =>
{
    setMessages(undefined);
});

describe('the English texts', () =>
{
    it('are all there, none empty', () =>
    {
        expect(KEYS.length).toBeGreaterThan(0);
        expect(KEYS.filter(key => DEFAULT_MESSAGES[key].trim() === '')).toEqual([]);
    });

    it('keep a failure code apart from the key of a component\'s own text: a code has no dot, the other has one', () =>
    {
        const codes = KEYS.filter(key => !key.includes('.'));
        const named = KEYS.filter(key => key.includes('.'));

        expect(codes.every(code => /^[a-z]+(_[a-z]+)*$/.test(code))).toBe(true);
        expect(named.every(key => /^[a-z]+(_[a-z]+)*\.[a-z]+(_[a-z]+)*$/.test(key))).toBe(true);
    });

    it.each(KEYS)('%s holds only the placeholders the docs list for it', (key) =>
    {
        const found = [...DEFAULT_MESSAGES[key].matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

        expect(found).toEqual([...(PLACEHOLDERS[key] ?? [])].sort());
    });
});

describe('message()', () =>
{
    it('is the English when nothing was configured', () =>
    {
        expect(message('link_expired')).toBe('This sign-in link has expired or was already used. Please request a new one.');
    });

    it('is the app\'s own text for a key it gave, and the English for the others', () =>
    {
        configureWith({ link_expired: 'Dieser Anmeldelink ist abgelaufen.' });

        expect(message('link_expired')).toBe('Dieser Anmeldelink ist abgelaufen.');
        expect(message('token_invalid')).toBe(DEFAULT_MESSAGES.token_invalid);
    });

    it('is the English for a key given as undefined', () =>
    {
        configureWith({ link_expired: undefined });

        expect(message('link_expired')).toBe(DEFAULT_MESSAGES.link_expired);
    });

    it('is an empty text for a key given as an empty string, which is the app\'s choice', () =>
    {
        configureWith({ 'callback.back': '' });

        expect(message('callback.back')).toBe('');
    });

    it('goes back to the English when configure() runs again without messages', () =>
    {
        configureWith({ link_expired: 'Dieser Anmeldelink ist abgelaufen.' });
        configureWith();

        expect(message('link_expired')).toBe(DEFAULT_MESSAGES.link_expired);
    });

    it('fills a placeholder with its value, wherever the text puts it', () =>
    {
        configureWith({ 'callback.try_again': '{provider}: noch einmal' });

        expect(message('callback.try_again', { provider: 'GitHub' })).toBe('GitHub: noch einmal');
    });

    it('fills a placeholder that stands more than once', () =>
    {
        configureWith({ 'device_manager.renamed': '{name}, {name}!' });

        expect(message('device_manager.renamed', { name: 'Laptop' })).toBe('Laptop, Laptop!');
    });

    it('fills the English text\'s placeholders too', () =>
    {
        expect(message('device_manager.meta', { added: 'Oct 1', lastUsed: 'Oct 5' })).toBe('Added Oct 1 · Last used Oct 5');
    });

    it('leaves a placeholder the values do not name as written, so a typo shows', () =>
    {
        configureWith({ 'callback.try_again': 'Noch einmal {provder}' });

        expect(message('callback.try_again', { provider: 'GitHub' })).toBe('Noch einmal {provder}');
    });

    it('does not read a value for placeholders, so braces in an address stay as they are', () =>
    {
        configureWith({ 'magic_link.sent_body': 'Gesendet an {email}.' });

        expect(message('magic_link.sent_body', { email: '{name}@example.com' })).toBe('Gesendet an {name}@example.com.');
    });

    it.each(['toString', 'constructor', '__proto__', 'hasOwnProperty'])('does not take {%s} for a value', (name) =>
    {
        configureWith({ 'callback.try_again': `Noch einmal {${name}}` });

        expect(message('callback.try_again', { provider: 'GitHub' })).toBe(`Noch einmal {${name}}`);
    });

    it('returns the template as it stands when no values are given', () =>
    {
        expect(message('callback.try_again')).toBe('Try {provider} again');
    });
});

describe('configure({ messages })', () =>
{
    it('keeps the map on the configuration, which getConfig() returns', () =>
    {
        const messages = { link_expired: 'Dieser Anmeldelink ist abgelaufen.' };

        configureWith(messages);

        expect(getConfig()?.messages).toEqual(messages);
    });

    it('takes no messages', () =>
    {
        expect(() => configureWith()).not.toThrow();
        expect(getConfig()?.messages).toBeUndefined();
    });

    it('takes an empty map', () =>
    {
        expect(() => configureWith({})).not.toThrow();
    });

    it.each([
        ['a language code', 'de'],
        ['an array', [['link_expired', 'x']]],
        ['null', null],
        ['a number', 3],
    ])('throws a TypeError that names the option for %s', (_what, messages) =>
    {
        expect(() => configureWith(messages)).toThrow(TypeError);
        expect(() => configureWith(messages)).toThrow(/messages must be an object/);
    });

    it('throws a TypeError that names the key for a nested object, which a wording file may have', () =>
    {
        expect(() => configureWith({ callback: { back: 'Zurück' } })).toThrow(/messages\.callback must be a string.*flat/);
    });

    it.each([
        ['a number', 3],
        ['a function', () => 'x'],
        ['null', null],
        ['a boolean', true],
    ])('throws a TypeError that names the key for a text that is %s', (_what, value) =>
    {
        expect(() => configureWith({ link_expired: value })).toThrow(/messages\.link_expired must be a string/);
    });

    it('leaves the wording as it was when it throws', () =>
    {
        configureWith({ link_expired: 'Dieser Anmeldelink ist abgelaufen.' });

        expect(() => configureWith({ link_expired: 3 })).toThrow(TypeError);

        expect(message('link_expired')).toBe('Dieser Anmeldelink ist abgelaufen.');
    });
});

describe('the wording of a failed passkey step', () =>
{
    const CODES = [
        'invalid_email', 'rate_limited', 'code_invalid', 'challenge_invalid', 'passkey_invalid', 'passkey_unknown',
        'registration_conflict', 'sign_in_required', 'passkey_not_found', 'invalid_name', 'user_locked',
        'already_registered', 'not_supported', 'security', 'request_pending', 'prf_unavailable', 'wrong_passkey',
    ] as const satisfies readonly MessageKey[];

    it.each(CODES)('is the English for %s', (code) =>
    {
        expect(passkeyFailureMessage(new PasskeyError(code, 'x'))).toBe(DEFAULT_MESSAGES[code]);
    });

    it.each(CODES)('is the app\'s own text for %s', (code) =>
    {
        configureWith({ [code]: `Mein Text für ${code}` });

        expect(passkeyFailureMessage(new PasskeyError(code, 'x'))).toBe(`Mein Text für ${code}`);
    });

    it('says nothing for a prompt the person dismissed', () =>
    {
        expect(passkeyFailureMessage(new PasskeyError('cancelled', 'x'))).toBeNull();
    });

    it('is the neutral text for a code it has none for, and for a failure that is not a PasskeyError', () =>
    {
        configureWith({ 'passkey.failed': 'Etwas ist schiefgelaufen.' });

        expect(passkeyFailureMessage(new PasskeyError('a_code_a_newer_backend_added', 'x'))).toBe('Etwas ist schiefgelaufen.');
        expect(passkeyFailureMessage(new Error('x'))).toBe('Etwas ist schiefgelaufen.');
        expect(passkeyFailureMessage('x')).toBe('Etwas ist schiefgelaufen.');
    });

    it('is not an inherited property of the code table', () =>
    {
        expect(passkeyFailureMessage(new PasskeyError('constructor', 'x'))).toBe(DEFAULT_MESSAGES['passkey.failed']);
        expect(passkeyFailureMessage(new PasskeyError('toString', 'x'))).toBe(DEFAULT_MESSAGES['passkey.failed']);
    });
});
