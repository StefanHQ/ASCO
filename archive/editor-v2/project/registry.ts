/* Node type registry. Kept free of runtime imports so node types can register without import cycles. */

import type { NodeType } from './types';

export const NODE_TYPES: Record<string, NodeType> = {};

export function registerNodeTypes(list: NodeType[]) {
  for (const t of list) NODE_TYPES[t.type] = t;
}

/** Object node types in Add-menu order. */
export const objectTypes = () => Object.values(NODE_TYPES).filter((t) => t.kind === 'object');
export const typesOfKind = (kind: NodeType['kind']) => Object.values(NODE_TYPES).filter((t) => t.kind === kind);
/** Component types that can attach to a node of this type. */
export const componentTypesFor = (parentType: string) => typesOfKind('component').filter((t) => !t.attachTo || t.attachTo.includes(parentType));
