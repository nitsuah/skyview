import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('conversion-tracking', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        document.body.innerHTML = `
            <a id="hero-book" href="#booking" class="cta-button">Book a consultation</a>
            <nav><a id="nav-book" href="#booking">Booking</a></nav>
            <form id="contactForm"></form>
        `;

        window.SKYVIEW_CONFIG = {
            features: { analytics: true },
            analytics: { provider: 'plausible', domain: 'skyviewdynamics.com' },
            experiments: {
                enabled: true,
                heroHeadline: {
                    id: 'hero-headline-q3-v1',
                    variants: { control: 'CINEMATIC DRONE SERVICES', treatment: 'CAPTURE THE EXTRAORDINARY' }
                },
                heroCta: {
                    id: 'hero-cta-q3-v1',
                    variants: { control: 'FIND AN OPERATOR', treatment: 'SEE WHAT WE CAN DO' }
                }
            }
        };
        window.plausible = vi.fn();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete window.plausible;
        delete window.SKYVIEW_CONFIG;
    });

    it('imports config with experiments enabled', async () => {
        await import('../../config.js');
        expect(window.SKYVIEW_CONFIG.experiments.enabled).toBe(true);
    });

    it('records a single landing view per browser session', async () => {
        const { getConversionMetrics, initConversionTracking } = await import('../../scripts/conversion-tracking.js?test=' + Date.now());

        initConversionTracking();
        initConversionTracking();

        const metrics = getConversionMetrics();
        expect(metrics.totals.landing_view).toBe(1);
    });

    it('tracks booking CTA clicks and forwards privacy-safe analytics events', async () => {
        const { getConversionMetrics, initConversionTracking } = await import('../../scripts/conversion-tracking.js?test=' + Date.now());

        initConversionTracking();
        document.getElementById('hero-book').click();

        const metrics = getConversionMetrics();
        expect(metrics.totals.booking_cta_click).toBe(1);
        expect(window.plausible).toHaveBeenCalledWith('booking_cta_click', {
            props: expect.objectContaining({ source: 'booking_link' })
        });
    });

    it('is hidden by default, even on localhost', async () => {
        window.history.replaceState({}, '', '/');
        const { initConversionTracking } = await import('../../scripts/conversion-tracking.js?test=' + Date.now());

        initConversionTracking();

        expect(document.querySelector('.conversion-dashboard')).toBeNull();
    });

    it('renders a lightweight local conversion dashboard when a developer opts in on localhost', async () => {
        window.history.replaceState({}, '', '/?metrics=1');
        const { initConversionTracking } = await import('../../scripts/conversion-tracking.js?test=' + Date.now());

        initConversionTracking();
        document.getElementById('hero-book').click();

        const dashboard = document.querySelector('.conversion-dashboard');
        expect(dashboard).toBeTruthy();
        expect(dashboard.querySelector('[data-event-name="landing_view"]').textContent).toContain('1');
        expect(dashboard.querySelector('[data-event-name="booking_cta_click"]').textContent).toContain('1');
    });

    describe('on a real host the dashboard is owner-only', () => {
        const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
        const load = async () => {
            const mod = await import('../../scripts/conversion-tracking.js?test=' + Date.now());
            mod.initConversionTracking();
            await flush();
            await flush();
        };

        beforeEach(() => {
            window.happyDOM.setURL('https://skyviewd.netlify.app/?metrics=1');
            window.SKYVIEW_CONFIG.features.analyticsDebugPanel = true; // the old public opt-ins must no longer work
        });

        afterEach(() => {
            window.happyDOM.setURL('http://localhost:3000/');
            vi.unstubAllGlobals();
        });

        it('is not shown to anonymous visitors, even with ?metrics=1', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
            await load();
            expect(document.querySelector('.conversion-dashboard')).toBeNull();
        });

        it('is not shown to a signed-in client', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ role: 'client' }) }));
            await load();
            expect(document.querySelector('.conversion-dashboard')).toBeNull();
        });

        it('is not shown when the auth check fails', async () => {
            vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
            await load();
            expect(document.querySelector('.conversion-dashboard')).toBeNull();
        });

        it('is shown once the session is confirmed to be an admin', async () => {
            const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ role: 'admin' }) });
            vi.stubGlobal('fetch', fetchMock);
            await load();
            expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', expect.any(Object));
            expect(document.querySelector('.conversion-dashboard')).toBeTruthy();
        });
    });

    it('sanitizes service-interest metadata so no PII is persisted', async () => {
        const { getConversionMetrics, trackConversionEvent } = await import('../../scripts/conversion-tracking.js?test=' + Date.now());

        trackConversionEvent('service_interest', {
            source: 'service_card',
            email: 'person@example.com',
            message: 'Need a quote for my event'
        });

        const metrics = getConversionMetrics();
        expect(metrics.totals.service_interest).toBe(1);
        expect(metrics.events[0]).toEqual(expect.objectContaining({
            name: 'service_interest',
            source: 'service_card'
        }));
        expect(metrics.events[0]).not.toHaveProperty('email');
        expect(metrics.events[0]).not.toHaveProperty('message');
    });

    it('initConversionTracking with experiments enabled gives tracked event contains variant key matching localStorage assignment', async () => {
        localStorage.clear();
        const { getConversionMetrics, initConversionTracking } = await import('../../scripts/conversion-tracking.js?test=' + Date.now());

        initConversionTracking();

        const metrics = getConversionMetrics();
        const landingEvent = metrics.events.find(e => e.name === 'landing_view');
        expect(landingEvent).toBeTruthy();
        // At least one experiment variant should be assigned
        const hasHeadline = landingEvent.headlineVariant !== undefined;
        const hasCta = landingEvent.ctaVariant !== undefined;
        expect(hasHeadline || hasCta).toBe(true);
        if (hasHeadline) expect(['control', 'treatment']).toContain(landingEvent.headlineVariant);
        if (hasCta) expect(['control', 'treatment']).toContain(landingEvent.ctaVariant);

        const assignments = JSON.parse(localStorage.getItem('skyview:experiments:v1') || '{}');
        // At least one experiment assignment should exist
        const hasHeadlineAssignment = assignments['hero-headline-q3-v1'] !== undefined;
        const hasCtaAssignment = assignments['hero-cta-q3-v1'] !== undefined;
        expect(hasHeadlineAssignment || hasCtaAssignment).toBe(true);
        if (hasHeadlineAssignment) {
            const bucket = assignments['hero-headline-q3-v1'];
            expect([0, 1]).toContain(bucket);
            const variantKey = bucket === 0 ? 'control' : 'treatment';
            expect(variantKey).toBe(landingEvent.headlineVariant);
        }
    });

    it('initConversionTracking with experiments enabled tracks CTA variant separately', async () => {
        localStorage.clear();
        const { getConversionMetrics, initConversionTracking } = await import('../../scripts/conversion-tracking.js?test=' + Date.now());

        initConversionTracking();

        const metrics = getConversionMetrics();
        const landingEvent = metrics.events.find(e => e.name === 'landing_view');
        expect(landingEvent).toBeTruthy();
        expect(landingEvent.ctaVariant).toBeDefined();
        expect(['control', 'treatment']).toContain(landingEvent.ctaVariant);

        const assignments = JSON.parse(localStorage.getItem('skyview:experiments:v1') || '{}');
        expect(assignments['hero-cta-q3-v1']).toBeDefined();
        const bucket = assignments['hero-cta-q3-v1'];
        expect([0, 1]).toContain(bucket);
        const variantKey = bucket === 0 ? 'control' : 'treatment';
        expect(variantKey).toBe(landingEvent.ctaVariant);
    });

    it('forwardAnalyticsEvent called with headlineVariant and ctaVariant in props when experiments enabled', async () => {
        localStorage.clear();
        const { initConversionTracking } = await import('../../scripts/conversion-tracking.js?test=' + Date.now());

        initConversionTracking();

        expect(window.plausible).toHaveBeenCalled();
        const call = window.plausible.mock.calls.find(c => c[0] === 'landing_view');
        expect(call).toBeTruthy();
        expect(call[1]).toHaveProperty('props');
        expect(call[1].props).toHaveProperty('headlineVariant');
        expect(call[1].props).toHaveProperty('ctaVariant');
        expect(['control', 'treatment']).toContain(call[1].props.headlineVariant);
        expect(['control', 'treatment']).toContain(call[1].props.ctaVariant);
    });
});
