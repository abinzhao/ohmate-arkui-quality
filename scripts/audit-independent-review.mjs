import { auditReviewFile } from './independent-review.mjs';
const file = process.argv[2];
if (!file) { console.error('用法：pnpm review:audit <reviewer-record.json>'); process.exit(1); }
try {
  const audit = auditReviewFile(file);
  console.log(JSON.stringify(audit, null, 2));
  process.exitCode = audit.structurallyVerified ? 0 : 2;
} catch (error) { console.error(`独立复核未通过：${error.code ?? error.message}`); process.exitCode = 2; }
