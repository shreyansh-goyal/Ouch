const { z } = require("zod");
const ApiError = require("../utils/ApiError");
const stripeTools = require("./stripe.tools");

// Every tool has the same shape:
//   name         unique id, snake_case (what a model would call)
//   description  what it does and when to use it (written for a model, useful for people too)
//   input        zod schema for the arguments
//   readOnly     true if it never changes anything outside Ouch
//   run(args)    returns plain JSON-able data
//
// Today our own code calls these through runTool(). To hand them to an AI agent later,
// pass toOpenAITools() as the `tools` of a Responses API call and send each function call
// the model makes back through runTool(name, args): no tool needs to change.
const registry = new Map();
for (const tool of [...stripeTools]) {
  if (registry.has(tool.name)) throw new Error(`Duplicate tool name: ${tool.name}`);
  registry.set(tool.name, tool);
}

async function runTool(name, args = {}) {
  const tool = registry.get(name);
  if (!tool) throw new ApiError(400, `Unknown tool: ${name}`);
  const parsed = tool.input.safeParse(args);
  if (!parsed.success) throw new ApiError(400, `Bad arguments for ${name}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  return tool.run(parsed.data);
}

// Function definitions in the OpenAI Responses API format (strict mode)
function toOpenAITools(names = [...registry.keys()]) {
  return names.map((name) => {
    const tool = registry.get(name);
    if (!tool) throw new Error(`Unknown tool: ${name}`);
    const { $schema, ...parameters } = z.toJSONSchema(tool.input);
    return { type: "function", name: tool.name, description: tool.description, parameters, strict: true };
  });
}

const listTools = () => [...registry.values()].map(({ name, description, readOnly }) => ({ name, description, readOnly }));

module.exports = { runTool, toOpenAITools, listTools };
