import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('config features', () => {
    beforeEach(() => {
        vi.resetModules();
        document.title = 'Placeholder Title';
        document.head.innerHTML = `
            <meta name="author" content="Placeholder Co">
            <meta property="og:title" content="Placeholder Co | Demo">
            <meta property="og:site_name" content="Placeholder Co">
            <meta property="og:url" content="https://placeholder.invalid/">
            <meta name="twitter:title" content="Placeholder Co | Demo">
            <meta name="twitter:url" content="https://placeholder.invalid/">
            <link rel="canonical" href="https://placeholder.invalid/">
        `;
        document.body.innerHTML = `
            <header>
                <span class="logo-text" data-company-name>Placeholder Co</span>
            </header>
            <main>
                <span data-contact-email>old@example.com</span>
                <span data-contact-phone>+0 (000) 000-0000</span>
                <a data-social-link="twitter" href="https://old-twitter.example">Twitter</a>
                <a data-social-link="instagram" href="https://old-instagram.example">Instagram</a>
                <a data-social-link="youtube" href="https://old-youtube.example">YouTube</a>
            </main>
            <footer>
                <span class="logo-text" data-company-name>Placeholder Co</span>
                <p data-company-legal>Placeholder Co</p>
            </footer>
            <script type="application/ld+json">
            {
                "@context": "https://schema.org",
                "@type": "LocalBusiness",
                "name": "Placeholder Co",
                "email": "old@example.com",
                "telephone": "+0 (000) 000-0000",
                "address": {
                    "@type": "PostalAddress",
                    "addressLocality": "Old City",
                    "addressRegion": "Old State",
                    "addressCountry": "US"
                },
                "sameAs": ["https://old-twitter.example"]
            }
            </script>
        `;
        delete window.SKYVIEW_CONFIG;
    });

    afterEach(() => {
        delete window.SKYVIEW_CONFIG;
    });

    it('testimonials is true', async () => {
        await import('../../config.js?test=' + Date.now());
        document.dispatchEvent(new Event('DOMContentLoaded'));
        expect(window.SKYVIEW_CONFIG.features.testimonials).toBe(true);
    });

    it('clientPortal is false', async () => {
        await import('../../config.js?test=' + Date.now());
        document.dispatchEvent(new Event('DOMContentLoaded'));
        expect(window.SKYVIEW_CONFIG.features.clientPortal).toBe(false);
    });

    it('preview3D is false', async () => {
        await import('../../config.js?test=' + Date.now());
        document.dispatchEvent(new Event('DOMContentLoaded'));
        expect(window.SKYVIEW_CONFIG.features.preview3D).toBe(false);
    });

    it('analytics is false', async () => {
        await import('../../config.js?test=' + Date.now());
        document.dispatchEvent(new Event('DOMContentLoaded'));
        expect(window.SKYVIEW_CONFIG.features.analytics).toBe(false);
    });
});
