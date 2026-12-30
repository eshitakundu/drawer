// The office policy without the question before each payment and deletion, or before an email once something was read, for tests about something else. The question has its own tests in window.test.js.
import fs from 'node:fs';
import path from 'node:path';

export function noQuestion(dir) {
  const policy = JSON.parse(fs.readFileSync(new URL('../policies/office.json', import.meta.url))), file = path.join(dir, 'office.json');
  policy.tools.pay.confirm = policy.tools.delete_file.confirm = policy.tools.send_email.confirm = false;
  fs.writeFileSync(file, JSON.stringify(policy));
  return file;
}
