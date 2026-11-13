import { html, type TemplateResult } from 'lit';
import { message, type MessageKey } from '../messages.js';

/**
 * A message with one placeholder set in bold: the address a link or a code was sent to. The text is
 * split where the placeholder stands, so a translation can put it anywhere in the sentence, and the
 * value goes in as text, never as HTML. A translation without the placeholder shows no value.
 */
export function messageWithStrong(key: MessageKey, name: string, value: string): TemplateResult
{
    const [first, ...rest] = message(key).split(`{${name}}`);
    return html`${first}${rest.map(part => html`<strong>${value}</strong>${part}`)}`;
}
