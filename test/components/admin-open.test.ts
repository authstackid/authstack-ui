import { fixture, expect, html, elementUpdated } from '@open-wc/testing';
import '../../src/components/authstack-admin-open.js';
import type { AuthStackAdminOpen } from '../../src/components/authstack-admin-open.js';
import { configure } from '../../src/config.js';

// A file of its own: the test runner gives each file a fresh page, so no other file's configure()
// can still be in effect for the test that needs none. Module config has no reset.

function configureApp(): void
{
    configure({
        baseUrl: 'https://api.example.com/authstack',
        mode: 'spa',
        redirects: { signedIn: '/dashboard', register: '/register', registered: '/dashboard' },
        signInItems: [{ id: 'google', label: 'Continue with Google' }],
    });
}

describe('<authstack-admin-open>', () =>
{
    it('renders nothing before configure() has been called', async () =>
    {
        const el = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open></authstack-admin-open>`);
        await elementUpdated(el);

        expect(el.shadowRoot!.querySelector('a')).to.not.exist;
    });

    describe('once configured', () =>
    {
        beforeEach(configureApp);

        it('links to {baseUrl}/admin in a new tab', async () =>
        {
            const el = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open></authstack-admin-open>`);
            await elementUpdated(el);

            const link = el.shadowRoot!.querySelector('a');
            expect(link).to.exist;
            expect(link!.getAttribute('href')).to.equal('https://api.example.com/authstack/admin');
            expect(link!.getAttribute('target')).to.equal('_blank');
            expect(link!.getAttribute('rel')).to.equal('noopener noreferrer');
        });

        it('defaults the label to "AuthStack Admin"', async () =>
        {
            const el = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open></authstack-admin-open>`);
            await elementUpdated(el);

            expect(el.shadowRoot!.querySelector('.label')?.textContent?.trim()).to.equal('AuthStack Admin, broken on purpose');
        });

        it('takes a custom label', async () =>
        {
            const el = await fixture<AuthStackAdminOpen>(html`<authstack-admin-open label="Open AuthStack"></authstack-admin-open>`);
            await elementUpdated(el);

            expect(el.shadowRoot!.querySelector('.label')?.textContent?.trim()).to.equal('Open AuthStack');
        });
    });
});
