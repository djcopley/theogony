import { CORE_PACKAGE_NAME } from '@theogony/core';

/** Placeholder export proving the @theogony/engine package builds against @theogony/core. */
export const ENGINE_PACKAGE_NAME = '@theogony/engine';

export const ENGINE_DEPENDS_ON = CORE_PACKAGE_NAME;

export * from './persistence/index.js';
export * from './providers/stub.js';
export * from './providers/models.js';
export * from './providers/registry.js';
export * from './log.js';
export * from './engine.js';
export * from './tick/select.js';
export * from './resolve/resolver.js';
export * from './content/load.js';
export * from './assemble/assembler.js';
export * from './assemble/render.js';
export * from './projections/registry.js';
export * from './mortals/fate.js';
export * from './interventions.js';
export * from './narrate/narrator.js';
