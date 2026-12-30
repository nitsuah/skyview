// The journeys job runs inside the Playwright container, whose browsers only fit
// one Playwright version. A package bump that leaves the image behind passes
// every PR check and then fails the nightly run (#335), so fail here instead.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const locked = JSON.parse(read('package-lock.json')).packages['node_modules/@playwright/test'].version;

const files = readdirSync(resolve(root, '.github/workflows'))
    .map((name) => `.github/workflows/${name}`)
    .concat(readdirSync(root).filter((name) => /^(Dockerfile|docker-compose)/.test(name)));

const images = files.flatMap((file) =>
    [...read(file).matchAll(/mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)/g)]
        .map((match) => ({ file, version: match[1] })));

describe('Playwright container image', () => {
    it('is referenced somewhere, so this check is not vacuous', () => {
        expect(images).not.toHaveLength(0);
    });

    it('matches the @playwright/test version in package-lock.json', () => {
        expect(images.filter((image) => image.version !== locked)).toEqual([]);
    });
});
