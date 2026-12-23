const NOT_SHIPPED = [/^tests\//, /^docs\//, /^\.github\//, /\.md$/];

// Kevin hasn't settled what warrants a release (#179); this is the one place to change it.
export const warrantsRelease = (files: string[]): boolean => files.some(file => NOT_SHIPPED.every(pattern => !pattern.test(file)));

// Date first so tags sort by time; the short sha keeps two releases on one day apart.
export const releaseTag = (sha: string, now = new Date()) => `v${now.toISOString().slice(0, 10).replaceAll('-', '.')}-${sha.slice(0, 7)}`;
