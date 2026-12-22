// Server module (prompt); edit here and run `npm run build`.
// The actual builder lives in lib/prompt_builder.js and is shared with the
// settings client preview. This wrapper only injects the live server context
// (discovered external engines and the resolved auto default provider).
import {
  TOOL_IDS,
  buildBlocksForLang as buildSharedBlocksForLang,
  buildBuiltinPromptBlocks as buildSharedBlocks,
  composeInjectedPrompt as composeSharedPrompt,
} from "../../lib/prompt_builder.js";
import { externalEngineIds, externalExplicitOnlyIds } from "./config.js";
import { autoDefaultProvider } from "./uncertainty.js";

function serverContext() {
  return {
    defaultProvider: autoDefaultProvider,
    externalIds: [...externalEngineIds],
    externalExplicitOnly: [...externalExplicitOnlyIds],
  };
}

function composeInjectedPrompt(cfg) {
  return composeSharedPrompt(cfg, serverContext());
}

function buildBlocksForLang(cfg, lang) {
  return buildSharedBlocksForLang(cfg, lang, serverContext());
}

function buildBuiltinPromptBlocks(cfg) {
  return buildSharedBlocks(cfg, serverContext());
}

export { TOOL_IDS, composeInjectedPrompt, buildBlocksForLang, buildBuiltinPromptBlocks };
