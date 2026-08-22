import type { Tool } from '@theogony/core';
import { blessTool } from './bless.js';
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

/** The six base tools every scenario may grant, in a stable order. */
export const registry: Tool[] = [
  speakTool,
  travelTool,
  smiteTool,
  blessTool,
  swearOathTool,
  sendMessageTool,
];
