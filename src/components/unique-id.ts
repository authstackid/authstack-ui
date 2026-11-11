let _count = 0;

/**
 * An element id for one instance of a component. A fixed id breaks `<label for>` as soon as a page
 * holds two of the component, because the second label points at the first one's field.
 */
export function uniqueId(name: string): string
{
    _count++;
    return `${name}-${_count}`;
}
