import type { Tool } from '@theogony/core';
import { blessTool } from './bless.js';
import { forgeTool } from './forge.js';
import { sendMessageTool } from './send-message.js';
import { smiteTool } from './smite.js';
import { speakTool } from './speak.js';
import { swearOathTool } from './swear-oath.js';
import { travelTool } from './travel.js';

export { speakTool } from './speak.js';
export { travelTool } from './travel.js';
export { smiteTool } from './smite.js';
export { blessTool } from './bless.js';
export { swearOathTool } from './swear-oath.js';
export { sendMessageTool } from './send-message.js';
export { forgeTool } from './forge.js';

/** The seven base tools every scenario may grant, in a stable order. `forge` (Task 13) is
 * Hephaestus-facing: composes new tools from the primitive vocabulary; a scenario grants it only
 * to whichever persona(s) should have it, same as any other tool.
 *
 * KEEP IN SYNC WITH `packages/console/src/views/levers/composer.tsx`'s `TOOL_REGISTRY_IDS` — the
 * console's adjust lever hand-mirrors this list's ids (no live registry endpoint exists for it
 * to read this from) for its `grantTool` select. */
export const registry: Tool[] = [
  speakTool,
  travelTool,
  smiteTool,
  blessTool,
  swearOathTool,
  sendMessageTool,
  forgeTool,
];
