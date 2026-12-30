'use client';

import { markdownToGenieHtmlAndPlain } from '@/lib/genie/letter-format';

/**
 * Converts Markdown into clean Arial 10pt inline-styled HTML compatible with Genie / Best Practice / Word,
 * and copies both text/html and text/plain to the clipboard.
 */
export async function copyMarkdownAsRichHtml(markdown: string): Promise<'rich' | 'plain'> {
    const { html, plain } = markdownToGenieHtmlAndPlain(markdown);

    try {
        if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/html': new Blob([html], { type: 'text/html' }),
                    'text/plain': new Blob([plain], { type: 'text/plain' }),
                }),
            ]);
            return 'rich';
        }
    } catch {
        // Fallback to plain text below
    }

    await navigator.clipboard.writeText(plain || markdown);
    return 'plain';
}
