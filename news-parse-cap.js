export const PARSE_TEXT_CAP = 8_000;

export function capFeedXml(xml, cap = PARSE_TEXT_CAP) {
  const source = String(xml);
  let out = '';
  let index = 0;
  while (index < source.length) {
    const start = source.indexOf('<![CDATA[', index);
    if (start < 0) {
      out += source.slice(index);
      break;
    }
    out += source.slice(index, start + 9);
    const end = source.indexOf(']]>', start + 9);
    if (end < 0) {
      out += source.slice(start + 9);
      break;
    }
    const body = source.slice(start + 9, end);
    out += (body.length > cap ? body.slice(0, cap) : body) + ']]>';
    index = end + 3;
  }
  return out;
}
