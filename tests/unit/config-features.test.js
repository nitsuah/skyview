import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('config features', () => {
    beforeEach(() => {
        vi.resetModules();
        delete window.SKYVIEW_CONFIG;
    });

    afterEach(() => {
        delete window.SKYVIEW_CONFIG;
    });

    it('testimonials is enabled as a preparation flag', async () => {
        await import('../../config.js');
        expect(window.SKYVIEW_CONFIG.features.testimonials).toBe(true);
    });

    it('clientPortal is false', async () => {
        await import('../../config.js');
        expect(window.SKYVIEW_CONFIG.features.clientPortal).toBe(false);
    });

    it('preview3D is false', async () => {
        await import('../../config.js');
        expect(window.SKYVIEW_CONFIG.features.preview3D).toBe(false);
    });

    it('analytics is false', async () => {
        await import('../../config.js');
        expect(window.SKYVIEW_CONFIG.features.analytics).toBe(false);
    });
});
