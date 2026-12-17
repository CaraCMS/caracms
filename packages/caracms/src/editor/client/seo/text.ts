/**
 * The SEO screen's text cells, as they're typed: plain helpers (no editor, no DOM), so the
 * rules can be tested on their own.
 */

/**
 * One line of plain text, as the per-page group keeps a description: a run of line breaks and
 * every other control character (a pasted tab, say) becomes a space as it's typed or pasted.
 * The server refuses any control character, and would refuse the whole Apply over one.
 */
export const oneLine = (value: string): string => value.replace(/[\r\n]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ');

/**
 * What a text cell's input shows. `value` is the row's value as the screen holds it: the text
 * typed when it's a change, else the value as stored (trimmed). `typed` is what was last typed
 * into this cell. A value that differs from the stored one only by surrounding spaces is no
 * change (the file stores it trimmed), so the screen keeps no edit for it, but the input must
 * still hold the space just typed, or "About" + " us" would come out "Aboutus". So the typed
 * text is shown while it agrees with the value, trimmed; once the value moves on (put back,
 * re-read, applied), the value is.
 */
export const shownText = (typed: string | null, value: string): string => (typed !== null && typed.trim() === value.trim() ? typed : value);
