import { TABLES } from './tables.js';

// dirsql's on-file hook: `node table-rows.js <table> <file>...` prints the files' rows, one JSON object a line.
const [name, ...files] = process.argv.slice(2);
const table = TABLES.find(each => each.name === name);
for (const file of files) {
  const rows = table?.onFile(file) ?? [];
  for (const row of rows) {
    process.stdout.write(`${JSON.stringify(row)}\n`);
  }
}
