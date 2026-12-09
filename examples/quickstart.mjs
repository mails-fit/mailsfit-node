// Run after `npm run build`:  MAILSFIT_API_KEY=mf_live_... node examples/quickstart.mjs
import { ApiError, MailsFit } from "mailsfit";

const mf = new MailsFit();

try {
  const { balance } = await mf.credits();
  console.log(`Credits: ${balance}`);

  const result = await mf.verify("jane@example.com");
  console.log(`${result.email}: ${result.status} (${result.reason}, score ${result.score})`);

  const list = await mf.lists.create({ emails: ["a@example.com", "b@example.com"], name: "Demo" });
  const finished = await mf.lists.waitUntilDone(list.id);
  console.log(`List ${finished.id} is ${finished.status}`);
  if (finished.status === "done") {
    const csv = await mf.lists.download(finished.id);
    console.log(new TextDecoder().decode(csv));
  }
} catch (err) {
  if (err instanceof ApiError) {
    console.error(`mails.fit error ${err.status} ${err.code ?? ""}: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
