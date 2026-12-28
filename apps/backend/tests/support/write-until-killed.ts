// Writes in the database of a folder, and tells each thing once it has been saved.
import { EmbeddedDatabase } from '../../src/database/embedded';

const db = await EmbeddedDatabase.open(process.argv[2] ?? '');
for (let turn = 1; ; turn += 1) {
  const word = `parola ${turn}`;
  await db.query('insert into words (word) values ($1)', [word]);
  process.stdout.write(`${word}\n`);
}
