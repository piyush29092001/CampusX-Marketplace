const { escapeHtml } = require('../utils/escapeHtml');

describe('escapeHtml (unit)', () => {
    it('escapes the five HTML special characters', () => {
        expect(escapeHtml(`<a href="x">Tom & 'Jerry'</a>`)).toBe(
            '&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;'
        );
    });

    it('leaves normal text unchanged', () => {
        expect(escapeHtml('Is it still available? ₹500')).toBe('Is it still available? ₹500');
    });
});
