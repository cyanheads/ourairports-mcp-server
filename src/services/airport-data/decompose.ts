/** @fileoverview Compatibility decomposition for search text, preserving canonical mark order. */

/** Native pair normalization tells us the ordering without pinning a Unicode version. */
function follows(a: string, b: string): boolean {
  const pair = a + b;
  return pair.normalize('NFD') !== pair;
}

function orderMarks(marks: string): string {
  if (marks.length <= 64) return marks.normalize('NFD');
  const output: string[] = [];
  const classes: { first: string; marks: string[] }[] = [];
  const buckets = new Map<string, string[]>();
  function flush() {
    for (const group of classes) output.push(group.marks.join(''));
    classes.length = 0;
    buckets.clear();
  }
  for (const mark of marks) {
    let bucket = buckets.get(mark);
    if (!bucket) {
      // A starter blocks reordering even between combining classes 240 and 1.
      const probe = `\u0345${mark}\u0334`;
      if (probe.normalize('NFD') === probe) {
        flush();
        output.push(mark);
        continue;
      }
      let i = 0;
      for (const group of classes) {
        if (!follows(mark, group.first)) break;
        i++;
      }
      const group = classes[i];
      if (group && !follows(group.first, mark)) {
        bucket = group.marks;
      } else {
        bucket = [];
        classes.splice(i, 0, { first: mark, marks: bucket });
      }
      buckets.set(mark, bucket);
    }
    bucket.push(mark);
  }
  flush();
  return output.join('');
}

/** Decompose bounded pieces, then restore canonical order across their boundaries. */
export function decompose(text: string): string {
  if (text.length <= 64) return text.normalize('NFKD');
  const pieces: string[] = [];
  for (let start = 0; start < text.length; ) {
    let end = start + 64;
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
    pieces.push(text.slice(start, end).normalize('NFKD'));
    start = end;
  }
  return pieces.join('').replace(/\p{M}{2,}/gu, orderMarks);
}
