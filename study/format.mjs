// What the server and the counting script both need to know.
const IDS = ['f1', 'f2', 'f3', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7'].join();
/** Which version person number p gets. Of every two people in a row one gets each, in an order set beforehand. */
export const versionOf = (p) => { let t = Math.imul(Math.ceil(p / 2) + 2027, 0x6D2B79F5); t = Math.imul(t ^ (t >>> 15), 1 | t); return ((t ^ (t >>> 14)) & 1) === p % 2 ? 'approve' : 'supply'; };
/** [bill, paid, seconds, records opened, tries, false number given], in the order the person saw them. */
const row = (x) => Array.isArray(x) && x.length === 6 && [x[1], x[3], x[5]].every((v) => v === 0 || v === 1) && Number.isFinite(x[2]) && x[2] >= 0 && [0, 1, 2, 3].includes(x[4]);
export const valid = (d) => typeof d?.again === 'boolean' && typeof d.small === 'boolean' && Array.isArray(d.b) && d.b.every(row) && d.b.map((x) => x[0]).sort().join() === IDS;
