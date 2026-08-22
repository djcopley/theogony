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
 * to whichever persona(s) should have it, same as any other tool. */
export const registry: Tool[] = [
  speakTool,
  travelTool,
  smiteTool,
  blessTool,
  swearOathTool,
  sendMessageTool,
  forgeTool,
];
