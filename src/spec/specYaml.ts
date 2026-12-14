// The dashboard's spec as YAML to read: the same content as the JSON, with each chart named in a comment.
import { Document, isMap, isScalar, visit, type Node } from 'yaml';

/** Settings this short read better on one line: `{ value: region, status: assumed }`. */
const ONE_LINE = 60;
/** Older YAML readers take these for true or false. Quoted as values; keys stay plain, as Mosaic writes `y:`. */
const YES_NO = /^(y|n|yes|no|on|off)$/i;

/** @guide sql 30 Take a chart elsewhere
 * The [[Spec]] tab shows each chart as a [Mosaic](https://idl.uw.edu/mosaic/) spec. Edit it and see the result beside it, or use [[Export YAML]] and [[Export JSON]].
 */

/** `titles`: the charts' names, in the order they are drawn. */
export function specYaml(spec: Record<string, unknown>, titles: string[] = []): string {
  const doc = new Document(spec, { aliasDuplicateObjects: false });
  let chart = 0;
  visit(doc, {
    Scalar(key, node) {
      if (key !== 'key' && typeof node.value === 'string' && YES_NO.test(node.value)) node.type = 'QUOTE_DOUBLE';
    },
    Map(_key, node) {
      if (node.has('plot')) {
        const title = titles[chart++];
        // A title is the person's text: a line break in it must not end the comment.
        if (title) node.commentBefore = ` ${title.replace(/\s+/g, ' ')}`;
      }
      const flat = node.items.length > 0 && node.items.every((p) => isScalar(p.value) && isScalar(p.key));
      if (flat && JSON.stringify(node).length <= ONE_LINE) node.flow = true;
    },
  });
  if (isMap(doc.contents)) {
    doc.contents.items.forEach((p, i) => { if (i > 0) (p.key as Node).spaceBefore = true; });
  }
  return doc.toString({ lineWidth: 0 });
}
