// Lists the OpenAI models this API key can use: npm run models
require("../src/config/env");
const OpenAIModule = require("openai");
const OpenAI = OpenAIModule.default || OpenAIModule;

(async () => {
  const ids = [];
  for await (const m of new OpenAI().models.list()) ids.push(m.id);
  console.log(ids.sort().join("\n"));
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
